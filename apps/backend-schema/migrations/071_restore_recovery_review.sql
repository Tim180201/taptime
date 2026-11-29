-- T-055c / D-162. The authenticated reviewer appends a resolution, never changes
-- a device envelope. No production deletion before the retention work in T-016.
CREATE TABLE taptime_server.restore_recovery_resolutions (
  organization_id uuid NOT NULL,
  evidence_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  actor_membership_id uuid NOT NULL,
  command_id uuid NOT NULL,
  request_payload jsonb NOT NULL,
  resolution text NOT NULL CHECK(resolution IN ('no_time_record_change','adjust_existing_time_record','create_recovered_time_record','completeness_unconfirmed')),
  reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 500),
  time_record_id uuid,
  revision_number bigint,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(organization_id,evidence_id), UNIQUE(organization_id,command_id),
  FOREIGN KEY(organization_id,evidence_id) REFERENCES taptime_server.restore_recovery_evidence(organization_id,id),
  FOREIGN KEY(organization_id,actor_user_id,actor_membership_id) REFERENCES taptime_server.memberships(organization_id,user_id,id),
  FOREIGN KEY(organization_id,time_record_id,revision_number) REFERENCES taptime_server.time_record_revisions(organization_id,time_record_id,revision_number),
  CHECK((resolution IN ('no_time_record_change','completeness_unconfirmed') AND time_record_id IS NULL AND revision_number IS NULL)
    OR (resolution IN ('adjust_existing_time_record','create_recovered_time_record') AND time_record_id IS NOT NULL AND revision_number IS NOT NULL))
);
ALTER TABLE taptime_server.restore_recovery_resolutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE taptime_server.restore_recovery_resolutions FORCE ROW LEVEL SECURITY;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON taptime_server.restore_recovery_resolutions
  FOR EACH STATEMENT EXECUTE FUNCTION taptime_server.reject_restore_operation_change_v1();
REVOKE ALL ON taptime_server.restore_recovery_resolutions FROM PUBLIC;
GRANT SELECT ON taptime_server.restore_recovery_resolutions TO taptime_time_review_read_function_owner,
  taptime_offline_event_function_owner,taptime_lock_screen_owner;
GRANT SELECT,INSERT ON taptime_server.restore_recovery_resolutions TO taptime_time_review_write_function_owner;
GRANT SELECT ON taptime_server.restore_recovery_evidence,taptime_server.restore_recovery_operations,
  taptime_server.offline_review_restore_references TO taptime_time_review_read_function_owner;
GRANT SELECT ON taptime_server.restore_recovery_evidence TO taptime_time_review_write_function_owner;

-- Narrow actor-bound check; callers hold the same person lock as the recovery ingress.
CREATE FUNCTION taptime_server.has_open_restore_recovery_v1() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $open$
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_server_lifecycle'
    THEN RAISE EXCEPTION 'Recovery state authority rejected' USING ERRCODE='42501'; END IF;
  RETURN EXISTS(SELECT FROM taptime_server.restore_recovery_evidence e
    WHERE e.organization_id=nullif(current_setting('app.organization_id',true),'')::uuid
      AND e.user_id=nullif(current_setting('app.user_id',true),'')::uuid
      AND e.membership_id=nullif(current_setting('app.membership_id',true),'')::uuid
      AND NOT EXISTS(SELECT FROM taptime_server.restore_recovery_resolutions r WHERE r.organization_id=e.organization_id AND r.evidence_id=e.id));
END $open$;
ALTER FUNCTION taptime_server.has_open_restore_recovery_v1() OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.has_open_restore_recovery_v1() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.has_open_restore_recovery_v1() TO taptime_server_lifecycle;

-- v1-v4 stay byte-for-byte unchanged. Recovery and restore references exist only in v5.
CREATE FUNCTION taptime_server.read_time_review_items_v5(
  requested_organization_id uuid, requested_actor_user_id uuid, requested_membership_id uuid,
  requested_after_recorded_at timestamptz, requested_after_work_event_id uuid, requested_limit integer
) RETURNS TABLE(review_item_id uuid,source_family text,employee_user_id uuid,employee_membership_id uuid,
  employee_display_name text,target_type text,target_id uuid,target_display_name text,trigger_type text,
  occurred_at timestamptz,recorded_at timestamptz,review_reason text,device_sequence bigint,predecessor_blocked boolean,
  restore_reference jsonb,recovery jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $items$
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_time_review_reader'
    OR NOT EXISTS(SELECT FROM taptime_server.has_time_management_authority_v1(requested_organization_id,requested_actor_user_id,requested_membership_id,NULL))
    OR requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 101
    OR (requested_after_recorded_at IS NULL)<>(requested_after_work_event_id IS NULL)
  THEN RAISE EXCEPTION 'Time target capability rejected' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT * FROM (
    SELECT old.*,CASE WHEN o.id IS NULL THEN NULL ELSE jsonb_build_object('operationId',o.id,
      'activatedAt',to_char(o.activated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) END AS restore_reference,NULL::jsonb AS recovery
    FROM taptime_server.read_time_review_items_v4(requested_organization_id,requested_actor_user_id,requested_membership_id,
      requested_after_recorded_at,requested_after_work_event_id,requested_limit) old
    LEFT JOIN taptime_server.offline_review_restore_references ref ON ref.organization_id=requested_organization_id AND ref.work_event_id=old.review_item_id
    LEFT JOIN taptime_server.restore_recovery_operations o ON o.id=ref.operation_id
    UNION ALL
    SELECT e.id,'restore_recovery',e.user_id,e.membership_id,coalesce(m.display_name,''),
      coalesce(e.envelope#>>'{evidence,workEvent,target,targetType}','break'),t.target_id,
      CASE WHEN e.envelope#>>'{evidence,workEvent,subject,type}'='break' THEN 'Pause'
        ELSE coalesce(t.display_name,'Arbeitsziel nicht mehr vorhanden') END,
      CASE WHEN e.envelope#>>'{evidence,workEvent,trigger,type}'='manual' THEN 'manual' ELSE 'nfc' END,
      (e.envelope#>>'{evidence,workEvent,occurredAt}')::timestamptz,e.recorded_at,e.reason,e.device_sequence,false,
      jsonb_build_object('operationId',o.id,'activatedAt',to_char(o.activated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      jsonb_build_object('evidenceDigest',e.evidence_digest,'deviceId',encode(e.binding_digest,'hex'),
        'localState',e.envelope->>'localState','state',CASE WHEN r.evidence_id IS NULL THEN 'open' ELSE 'completeness_unconfirmed' END,
        'closedAt',to_char(r.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'closureReason',r.reason,
        'serverContext',(SELECT jsonb_build_object('startedAt',to_char(record.effective_started_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'stoppedAt',to_char(record.effective_stopped_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'targetDisplayName',target.display_name)
          FROM taptime_server.effective_time_records_v2 record JOIN taptime_server.work_targets target
            ON target.organization_id=record.organization_id AND target.target_type=record.target_type AND target.target_id=record.target_id
          WHERE record.organization_id=e.organization_id AND record.user_id=e.user_id
            AND record.effective_started_at <= (e.envelope#>>'{evidence,workEvent,occurredAt}')::timestamptz
            AND (record.effective_stopped_at IS NULL OR record.effective_stopped_at > (e.envelope#>>'{evidence,workEvent,occurredAt}')::timestamptz)
          ORDER BY record.effective_started_at DESC,record.time_record_id LIMIT 1))
    FROM taptime_server.restore_recovery_evidence e
    JOIN taptime_server.memberships m ON m.organization_id=e.organization_id AND m.id=e.membership_id AND m.user_id=e.user_id
    JOIN taptime_server.restore_recovery_operations o ON o.id=e.operation_id
    LEFT JOIN taptime_server.restore_recovery_resolutions r ON r.organization_id=e.organization_id AND r.evidence_id=e.id
    LEFT JOIN taptime_server.work_targets t ON t.organization_id=e.organization_id
      AND t.target_type=e.envelope#>>'{evidence,workEvent,target,targetType}' AND t.target_id=(e.envelope#>>'{evidence,workEvent,target,targetId}')::uuid
    WHERE e.organization_id=requested_organization_id AND (r.evidence_id IS NULL OR r.resolution='completeness_unconfirmed')
      AND EXISTS(SELECT FROM taptime_server.has_time_management_authority_v1(requested_organization_id,requested_actor_user_id,requested_membership_id,e.user_id))
      AND (requested_after_recorded_at IS NULL OR (e.recorded_at,e.id)>(requested_after_recorded_at,requested_after_work_event_id))
  ) combined ORDER BY combined.recorded_at,combined.review_item_id LIMIT requested_limit;
END $items$;
ALTER FUNCTION taptime_server.read_time_review_items_v5(uuid,uuid,uuid,timestamptz,uuid,integer) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_time_review_items_v5(uuid,uuid,uuid,timestamptz,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_time_review_items_v5(uuid,uuid,uuid,timestamptz,uuid,integer) TO taptime_time_review_reader;

CREATE FUNCTION taptime_server.resolve_restore_review_v1(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $resolve$
DECLARE
  org uuid:=nullif(current_setting('app.organization_id',true),'')::uuid;
  actor uuid:=nullif(current_setting('app.user_id',true),'')::uuid;
  member uuid:=nullif(current_setting('app.membership_id',true),'')::uuid;
  command uuid:=(request->>'commandId')::uuid;
  e taptime_server.restore_recovery_evidence%ROWTYPE;
  prior taptime_server.restore_recovery_resolutions%ROWTYPE;
  record taptime_server.effective_time_records_v2%ROWTYPE;
  choice jsonb:=request->'resolution';
  kind text:=choice->>'type';
  start_at timestamptz:=(choice->>'startedAt')::timestamptz;
  stop_at timestamptz:=(choice->>'stoppedAt')::timestamptz;
  target_kind text;
  target uuid;
  resulting_id uuid;
  resulting_revision bigint;
  request_hash text:=encode(sha256(convert_to(request::text,'UTF8')),'hex');
  correction record;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_time_review_writer'
    OR member IS DISTINCT FROM (request->>'expectedMembershipId')::uuid
    OR org IS NULL OR actor IS NULL OR member IS NULL THEN RETURN jsonb_build_object('status','authority_rejected'); END IF;
  SELECT * INTO e FROM taptime_server.restore_recovery_evidence WHERE organization_id=org AND id=(request->>'evidenceId')::uuid;
  IF NOT FOUND OR NOT EXISTS(SELECT FROM taptime_server.has_time_management_authority_v1(org,actor,member,e.user_id))
    THEN RETURN jsonb_build_object('status','authority_rejected'); END IF;
  IF command IS NULL OR request->>'expectedEvidenceDigest' IS NULL OR kind IS NULL
    OR kind NOT IN ('no_time_record_change','adjust_existing_time_record','create_recovered_time_record','completeness_unconfirmed')
    THEN RETURN jsonb_build_object('status','invalid_evidence'); END IF;
  IF request->>'reason' IS NULL OR char_length(request->>'reason') NOT BETWEEN 1 AND 500
    OR request->>'reason' !~ U&'[^\0001-\0020\007f-\00a0\1680\2000-\200f\2028-\202f\205f\2060-\206f\3000\feff]'
    THEN RETURN jsonb_build_object('status','reason_required'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text||chr(31)||e.user_id::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text||chr(30)||command::text,0));
  -- Scope may have changed while waiting for the person lock.
  IF NOT EXISTS(SELECT FROM taptime_server.has_time_management_authority_v1(org,actor,member,e.user_id))
    THEN RETURN jsonb_build_object('status','authority_rejected'); END IF;
  SELECT * INTO prior FROM taptime_server.restore_recovery_resolutions WHERE organization_id=org AND command_id=command;
  IF FOUND THEN
    IF prior.actor_membership_id<>member OR prior.request_payload IS DISTINCT FROM request
      THEN RETURN jsonb_build_object('status','command_id_conflict'); END IF;
    RETURN jsonb_build_object('status','committed','evidenceId',prior.evidence_id,'resolution',prior.resolution,
      'timeRecordId',prior.time_record_id,'revisionNumber',prior.revision_number,'idempotentRetry',true);
  END IF;
  IF e.evidence_digest IS DISTINCT FROM request->>'expectedEvidenceDigest'
    OR EXISTS(SELECT FROM taptime_server.restore_recovery_resolutions WHERE organization_id=org AND evidence_id=e.id)
    THEN RETURN jsonb_build_object('status','conflict'); END IF;
  IF EXISTS(SELECT FROM taptime_server.time_review_command_receipts WHERE organization_id=org AND command_id=command)
    OR EXISTS(SELECT FROM taptime_server.time_supplement_command_receipts WHERE organization_id=org AND command_id=command)
    OR EXISTS(SELECT FROM taptime_server.offline_skip_resolutions WHERE organization_id=org AND command_id=command)
    THEN RETURN jsonb_build_object('status','command_id_conflict'); END IF;
  IF kind IN ('adjust_existing_time_record','create_recovered_time_record') THEN
    IF start_at IS NULL OR stop_at IS NULL OR NOT isfinite(start_at) OR NOT isfinite(stop_at)
      OR start_at>=stop_at OR stop_at>transaction_timestamp() OR stop_at-start_at>interval '24 hours'
      THEN RETURN jsonb_build_object('status','invalid_interval'); END IF;
    IF EXISTS(SELECT FROM taptime_server.memberships m WHERE m.organization_id=org AND m.user_id=e.user_id AND m.revoked_at IS NOT NULL
      AND (stop_at>m.revoked_at OR (e.envelope#>>'{evidence,workEvent,occurredAt}')::timestamptz>m.revoked_at))
      THEN RETURN jsonb_build_object('status','after_departure'); END IF;
    IF kind='adjust_existing_time_record' THEN
      SELECT * INTO record FROM taptime_server.effective_time_records_v2 WHERE organization_id=org AND time_record_id=(choice->>'timeRecordId')::uuid;
      IF NOT FOUND OR record.user_id<>e.user_id OR record.status<>'stopped' THEN RETURN jsonb_build_object('status','invalid_evidence'); END IF;
      SELECT * INTO correction FROM taptime_server.correct_time_record_v1(org,actor,member,command,request_hash,record.time_record_id,
        (choice->>'expectedBaseRowVersion')::bigint,(choice->>'expectedRevisionNumber')::bigint,start_at,stop_at,request->>'reason');
      IF correction.result_status<>'committed' THEN RETURN jsonb_build_object('status',correction.result_status); END IF;
      resulting_id:=correction.time_record_id; resulting_revision:=correction.revision_number;
    ELSE
      SELECT t.target_type,t.target_id INTO target_kind,target FROM taptime_server.work_targets t WHERE t.organization_id=org
        AND t.target_type=e.envelope#>>'{evidence,workEvent,target,targetType}' AND t.target_id=(e.envelope#>>'{evidence,workEvent,target,targetId}')::uuid;
      IF NOT FOUND THEN RETURN jsonb_build_object('status','invalid_evidence'); END IF;
      IF EXISTS(SELECT FROM taptime_server.effective_time_records_v2 r WHERE r.organization_id=org AND r.user_id=e.user_id
        AND r.effective_started_at<stop_at AND (r.effective_stopped_at IS NULL OR r.effective_stopped_at>start_at))
        THEN RETURN jsonb_build_object('status','conflict'); END IF;
      resulting_id:=gen_random_uuid(); resulting_revision:=1;
      INSERT INTO taptime_server.time_record_revisions(organization_id,time_record_id,revision_number,user_id,target_type,target_customer_id,
        effective_started_at,effective_stopped_at,base_row_version,actor_user_id,actor_membership_id,reason,command_id,request_hash)
        VALUES(org,resulting_id,1,e.user_id,target_kind,target,start_at,stop_at,0,actor,member,request->>'reason',command,request_hash);
    END IF;
  ELSIF choice IS DISTINCT FROM jsonb_build_object('type',kind) THEN RETURN jsonb_build_object('status','invalid_evidence');
  END IF;
  INSERT INTO taptime_server.restore_recovery_resolutions(organization_id,evidence_id,actor_user_id,actor_membership_id,command_id,
    request_payload,resolution,reason,time_record_id,revision_number)
    VALUES(org,e.id,actor,member,command,request,kind,request->>'reason',resulting_id,resulting_revision);
  INSERT INTO taptime_server.audit_events(id,organization_id,actor_user_id,event_type,entity_type,entity_id,occurred_at,correlation_id,payload)
    VALUES(gen_random_uuid(),org,actor,'TimeReviewAdjudicated','TimeReviewCommand',command,transaction_timestamp(),command::text,
      jsonb_build_object('sourceFamily','restore_recovery','evidenceId',e.id,'operationId',e.operation_id,'resolution',kind,
        'timeRecordId',resulting_id,'revisionNumber',resulting_revision,'reason',request->>'reason'));
  RETURN jsonb_build_object('status','committed','evidenceId',e.id,'resolution',kind,'timeRecordId',resulting_id,
    'revisionNumber',resulting_revision,'idempotentRetry',false);
END $resolve$;
ALTER FUNCTION taptime_server.resolve_restore_review_v1(jsonb) OWNER TO taptime_time_review_write_function_owner;
REVOKE ALL ON FUNCTION taptime_server.resolve_restore_review_v1(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.resolve_restore_review_v1(jsonb) TO taptime_time_review_writer;

-- The following definitions come from 070; only the open-case predicates change.

CREATE OR REPLACE FUNCTION taptime_server.has_offline_review_predecessor_v1(
  requested_organization_id uuid,
  requested_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $predecessor$
BEGIN
  IF pg_catalog.current_setting('role', true) <> 'taptime_offline_event_ingestor'
    OR requested_organization_id IS NULL
    OR requested_user_id IS NULL
    OR requested_organization_id <> NULLIF(
      pg_catalog.current_setting('app.organization_id', true), ''
    )::uuid
    OR requested_user_id <> NULLIF(
      pg_catalog.current_setting('app.user_id', true), ''
    )::uuid
  THEN
    RAISE EXCEPTION 'Offline review predecessor capability rejected'
      USING ERRCODE = '42501';
  END IF;

  RETURN EXISTS (SELECT FROM taptime_server.restore_recovery_evidence e
    WHERE e.organization_id=requested_organization_id AND e.user_id=requested_user_id AND NOT EXISTS(SELECT FROM taptime_server.restore_recovery_resolutions resolution
      WHERE resolution.organization_id=e.organization_id AND resolution.evidence_id=e.id)) OR EXISTS (
    SELECT 1
    FROM taptime_server.offline_event_reconciliations AS reconciliation
    LEFT JOIN taptime_server.offline_review_adjudications AS adjudication
      ON adjudication.organization_id = reconciliation.organization_id
     AND adjudication.work_event_id = reconciliation.work_event_id
    WHERE reconciliation.organization_id = requested_organization_id
      AND reconciliation.user_id = requested_user_id
      AND reconciliation.result_status = 'review_pending'
      AND reconciliation.review_reason <> 'business_engine_escalation'
      AND adjudication.work_event_id IS NULL
  );
END
$predecessor$;

CREATE OR REPLACE FUNCTION taptime_server.issue_lock_screen_capability_v1(requested_entry uuid, requested_installation uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $issue$
DECLARE
  org uuid := nullif(current_setting('app.organization_id',true),'')::uuid;
  person uuid := nullif(current_setting('app.user_id',true),'')::uuid;
  member uuid := nullif(current_setting('app.membership_id',true),'')::uuid;
  secret_bytes bytea;
  issued timestamptz;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_server_lifecycle' THEN RETURN jsonb_build_object('status','unauthorized'); END IF;
  PERFORM 1 FROM taptime_server.memberships WHERE organization_id=org AND user_id=person AND id=member AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','unauthorized'); END IF;
  PERFORM 1 FROM taptime_server.organizations WHERE id=org AND status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','unauthorized'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text||chr(31)||person::text,0));
  IF EXISTS(SELECT FROM taptime_server.restore_recovery_evidence e WHERE e.organization_id=org AND e.user_id=person AND NOT EXISTS(SELECT FROM taptime_server.restore_recovery_resolutions resolution
      WHERE resolution.organization_id=e.organization_id AND resolution.evidence_id=e.id))
    THEN RETURN jsonb_build_object('status','unauthorized'); END IF;
  PERFORM 1 FROM taptime_server.time_entries WHERE organization_id=org AND user_id=person AND id=requested_entry AND status='started';
  IF NOT FOUND OR (requested_installation IS NOT NULL AND NOT EXISTS (
    SELECT FROM taptime_server.offline_installations WHERE organization_id=org AND user_id=person AND membership_id=member AND id=requested_installation
  )) THEN RETURN jsonb_build_object('status','unauthorized'); END IF;
  issued := date_trunc('milliseconds',clock_timestamp());
  DELETE FROM taptime_server.lock_screen_capabilities WHERE expires_at < issued-interval '7 days';
  UPDATE taptime_server.lock_screen_capabilities SET revoked_at=issued
    WHERE time_entry_id=requested_entry AND installation_id IS NOT DISTINCT FROM requested_installation AND revoked_at IS NULL;
  secret_bytes := taptime_crypto.gen_random_bytes(32);
  INSERT INTO taptime_server.lock_screen_capabilities(organization_id,user_id,membership_id,time_entry_id,installation_id,key_sha256,issued_at,expires_at)
    VALUES(org,person,member,requested_entry,requested_installation,sha256(secret_bytes),issued,issued+interval '24 hours');
  RETURN jsonb_build_object('status','issued','capability',rtrim(translate(encode(secret_bytes,'base64'),'+/','-_'),'='),
    'expiresAt',to_char((issued+interval '24 hours') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'state',taptime_server.lock_screen_state_v1(org,person,requested_entry));
END
$issue$;

CREATE OR REPLACE FUNCTION taptime_server.perform_lock_screen_action_v1(requested_key_sha256 bytea, requested_action text, requested_command uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $perform$
DECLARE
  capability taptime_server.lock_screen_capabilities%ROWTYPE;
  previous taptime_server.lock_screen_commands%ROWTYPE;
  member_role text;
  instant timestamptz;
  state jsonb;
  envelope jsonb;
  result_status text;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_server_lifecycle'
    OR requested_key_sha256 IS NULL OR octet_length(requested_key_sha256)<>32 OR requested_command IS NULL
    OR requested_action IS NULL OR requested_action NOT IN ('pause','resume','stop')
  THEN RETURN jsonb_build_object('status','unauthorized'); END IF;
  SELECT * INTO capability FROM taptime_server.lock_screen_capabilities WHERE key_sha256=requested_key_sha256;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','unauthorized'); END IF;
  SELECT role INTO member_role FROM taptime_server.memberships
    WHERE organization_id=capability.organization_id AND user_id=capability.user_id AND id=capability.membership_id AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','unauthorized'); END IF;
  PERFORM 1 FROM taptime_server.organizations WHERE id=capability.organization_id AND status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','unauthorized'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(capability.organization_id::text||chr(31)||capability.user_id::text,0));
  IF EXISTS(SELECT FROM taptime_server.restore_recovery_evidence e WHERE e.organization_id=capability.organization_id AND e.user_id=capability.user_id AND NOT EXISTS(SELECT FROM taptime_server.restore_recovery_resolutions resolution
      WHERE resolution.organization_id=e.organization_id AND resolution.evidence_id=e.id))
    THEN RETURN jsonb_build_object('status','unauthorized'); END IF;
  SELECT * INTO capability FROM taptime_server.lock_screen_capabilities WHERE key_sha256=requested_key_sha256 FOR UPDATE;
  instant := date_trunc('milliseconds',clock_timestamp());
  IF NOT FOUND OR capability.revoked_at IS NOT NULL OR capability.expires_at<=instant THEN RETURN jsonb_build_object('status','unauthorized'); END IF;
  IF capability.rate_window_started_at IS NULL OR capability.rate_window_started_at<=instant-interval '1 minute' THEN
    capability.rate_window_started_at:=instant; capability.rate_count:=0;
  END IF;
  IF capability.rate_count>=10 THEN RETURN jsonb_build_object('status','rate_limited','retryAfterSeconds',
    greatest(1,ceil(extract(epoch FROM (capability.rate_window_started_at+interval '1 minute'-instant)))::integer)); END IF;
  UPDATE taptime_server.lock_screen_capabilities SET last_used_at=instant,rate_window_started_at=capability.rate_window_started_at,
    rate_count=capability.rate_count+1 WHERE id=capability.id;
  -- Ignore all incoming tenant GUCs: authority comes only from the key's immutable binding.
  PERFORM set_config('app.organization_id',capability.organization_id::text,true),set_config('app.user_id',capability.user_id::text,true),
    set_config('app.membership_id',capability.membership_id::text,true),set_config('app.membership_role',member_role,true),
    set_config('app.correlation_id',requested_command::text,true);
  state:=taptime_server.lock_screen_state_v1(capability.organization_id,capability.user_id,capability.time_entry_id);
  envelope:=jsonb_build_object('state',state,'actor',jsonb_build_object('organization_id',capability.organization_id,
    'user_id',capability.user_id,'membership_id',capability.membership_id,'membership_role',member_role));
  SELECT * INTO previous FROM taptime_server.lock_screen_commands WHERE organization_id=capability.organization_id
    AND user_id=capability.user_id AND command_id=requested_command;
  IF FOUND THEN
    IF previous.action<>requested_action OR previous.time_entry_id<>capability.time_entry_id THEN RETURN jsonb_build_object('status','command_id_conflict'); END IF;
    IF previous.result_status IS NULL THEN RAISE EXCEPTION 'Incomplete lock screen command'; END IF;
    RETURN envelope||jsonb_build_object('status',previous.result_status,'idempotentRetry',true,'events',previous.events);
  END IF;
  -- A stale stop can NEVER become a new start, even if another entry now runs.
  result_status:=CASE WHEN state->>'status'='stopped'
    OR (requested_action='pause' AND state->>'status'<>'running')
    OR (requested_action='resume' AND state->>'status'<>'paused') THEN 'state_changed' ELSE NULL END;
  INSERT INTO taptime_server.lock_screen_commands(organization_id,user_id,command_id,capability_id,time_entry_id,action,result_status)
    VALUES(capability.organization_id,capability.user_id,requested_command,capability.id,capability.time_entry_id,requested_action,result_status);
  RETURN envelope||jsonb_build_object('status',coalesce(result_status,'prepared'),'idempotentRetry',false,'events','[]'::jsonb);
END
$perform$;

CREATE FUNCTION taptime_server.read_review_days_v2(
  requested_ids uuid[], after_review_id uuid, after_kind integer,
  after_started_at timestamptz, after_record_id uuid, requested_limit integer
)
RETURNS TABLE (
  review_item_id uuid, row_kind integer, window_started_at timestamptz, window_ended_at timestamptz,
  time_record_id uuid, target_display_name text, started_at timestamptz, stopped_at timestamptz,
  cursor_started_at text, cursor_record_id uuid
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $days$
DECLARE
  org uuid := nullif(current_setting('app.organization_id',true),'')::uuid;
  actor uuid := nullif(current_setting('app.user_id',true),'')::uuid;
  member uuid := nullif(current_setting('app.membership_id',true),'')::uuid;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_time_review_reader'
    OR NOT EXISTS (SELECT 1 FROM taptime_server.has_time_management_authority_v1(org,actor,member,NULL))
  THEN RAISE EXCEPTION 'Time target capability rejected' USING ERRCODE='42501'; END IF;
  IF requested_ids IS NULL OR cardinality(requested_ids) NOT BETWEEN 1 AND 20
    OR array_ndims(requested_ids) <> 1 OR array_position(requested_ids,NULL) IS NOT NULL
    OR (SELECT count(DISTINCT id) FROM unnest(requested_ids) id) <> cardinality(requested_ids)
    OR requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 51
    OR num_nonnulls(after_review_id,after_kind,after_started_at,after_record_id) NOT IN (0,4)
    OR (after_review_id IS NOT NULL AND (NOT after_review_id=ANY(requested_ids) OR after_kind NOT BETWEEN 0 AND 2))
  THEN RAISE EXCEPTION 'Invalid review day page' USING ERRCODE='22023'; END IF;

  RETURN QUERY
  WITH unresolved AS (
    SELECT event.id, reconciliation.user_id, event.occurred_at,
      COALESCE(event.target_type,'break') AS target_type, event.target_customer_id AS target_id
    FROM taptime_server.offline_event_reconciliations reconciliation
    JOIN taptime_server.work_events event ON event.organization_id=reconciliation.organization_id AND event.id=reconciliation.work_event_id
    WHERE reconciliation.organization_id=org AND reconciliation.work_event_id=ANY(requested_ids)
      AND reconciliation.result_status='review_pending'
      AND NOT EXISTS (SELECT 1 FROM taptime_server.offline_review_adjudications adjudication
        WHERE adjudication.organization_id=org AND adjudication.work_event_id=reconciliation.work_event_id)
    UNION ALL
    SELECT event.id,event.triggered_by_user_id,event.occurred_at,COALESCE(event.target_type,'break'),event.target_customer_id
    FROM taptime_server.work_events event
    WHERE event.organization_id=org AND event.id=ANY(requested_ids)
      AND (EXISTS (SELECT 1 FROM taptime_server.canonical_decisions decision
        WHERE decision.organization_id=org AND decision.work_event_id=event.id
          AND decision.actor_user_id=event.triggered_by_user_id AND decision.decision_type='escalation_required')
        OR (EXISTS (SELECT 1 FROM taptime_server.audit_events audit WHERE audit.organization_id=org AND audit.work_event_id=event.id
          AND audit.event_type='LifecycleDeferred' AND audit.entity_type='WorkEvent')
          AND NOT EXISTS (SELECT 1 FROM taptime_server.canonical_decisions decision WHERE decision.organization_id=org AND decision.work_event_id=event.id)))
      AND NOT EXISTS (SELECT 1 FROM taptime_server.offline_event_reconciliations reconciliation
        WHERE reconciliation.organization_id=org AND reconciliation.work_event_id=event.id)
      AND NOT EXISTS (SELECT 1 FROM taptime_server.offline_review_adjudications adjudication
        WHERE adjudication.organization_id=org AND adjudication.work_event_id=event.id)
    UNION ALL
    SELECT skipped.work_event_id,skipped.user_id,skipped.occurred_at,COALESCE(item.target_type,'break'),item.target_customer_id
    FROM taptime_server.offline_skipped_sequences skipped
    JOIN taptime_server.offline_capture_lease_items item ON item.organization_id=org AND item.id=skipped.lease_item_id
    WHERE skipped.organization_id=org AND skipped.work_event_id=ANY(requested_ids)
      AND NOT EXISTS (SELECT 1 FROM taptime_server.offline_skip_resolutions resolution
        WHERE resolution.organization_id=org AND resolution.work_event_id=skipped.work_event_id)
    UNION ALL
    SELECT e.id,e.user_id,(e.envelope#>>'{evidence,workEvent,occurredAt}')::timestamptz,
      coalesce(e.envelope#>>'{evidence,workEvent,target,targetType}','break'),(e.envelope#>>'{evidence,workEvent,target,targetId}')::uuid
    FROM taptime_server.restore_recovery_evidence e
    WHERE e.organization_id=org AND e.id=ANY(requested_ids)
      AND NOT EXISTS(SELECT FROM taptime_server.restore_recovery_resolutions r WHERE r.organization_id=org AND r.evidence_id=e.id)
  ), authorized AS MATERIALIZED (
    SELECT evidence.id,evidence.user_id,array_position(requested_ids,evidence.id) AS ordinal,
      (evidence.occurred_at AT TIME ZONE 'Europe/Berlin')::date AS business_day
    FROM unresolved evidence
    WHERE (EXISTS(SELECT FROM taptime_server.restore_recovery_evidence e WHERE e.organization_id=org AND e.id=evidence.id) OR evidence.target_type='break' OR EXISTS (SELECT 1 FROM taptime_server.work_targets target
      WHERE target.organization_id=org AND target.target_type=evidence.target_type AND target.target_id=evidence.target_id))
      AND EXISTS (SELECT 1 FROM taptime_server.has_time_management_authority_v1(org,actor,member,evidence.user_id))
  ), days AS (
    SELECT authorized.*,business_day::timestamp AT TIME ZONE 'Europe/Berlin' AS day_start,
      (business_day+1)::timestamp AT TIME ZONE 'Europe/Berlin' AS day_end FROM authorized
  )
  SELECT day.id,row.kind,day.day_start,day.day_end,row.record_id,row.display_name,row.start_at,row.stop_at,
    to_char(row.sort_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),row.sort_id
  FROM days day
  CROSS JOIN LATERAL (
    SELECT 0 AS kind,NULL::uuid AS record_id,NULL::text AS display_name,NULL::timestamptz AS start_at,
      NULL::timestamptz AS stop_at,day.day_start AS sort_at,day.id AS sort_id
    UNION ALL
    SELECT CASE WHEN record.status='started' THEN 1 ELSE 2 END,record.time_record_id,target.display_name,
      record.effective_started_at,record.effective_stopped_at,record.effective_started_at,record.time_record_id
    FROM taptime_server.effective_time_records_v2 record
    JOIN taptime_server.work_targets target ON target.organization_id=record.organization_id
      AND target.target_type=record.target_type AND target.target_id=record.target_id
    WHERE record.organization_id=org AND record.user_id=day.user_id AND record.effective_started_at<day.day_end
      AND (record.status='started' OR record.effective_stopped_at>day.day_start)
  ) row
  WHERE after_review_id IS NULL OR (day.ordinal,row.kind,row.sort_at,row.sort_id)
    > (array_position(requested_ids,after_review_id),after_kind,after_started_at,after_record_id)
  ORDER BY day.ordinal,row.kind,row.sort_at,row.sort_id
  LIMIT requested_limit;
END $days$;
ALTER FUNCTION taptime_server.read_review_days_v2(uuid[],uuid,integer,timestamptz,uuid,integer)
  OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_review_days_v2(uuid[],uuid,integer,timestamptz,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_review_days_v2(uuid[],uuid,integer,timestamptz,uuid,integer) TO taptime_time_review_reader;
