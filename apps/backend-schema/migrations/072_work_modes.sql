-- The operator sets/clears the organization option. A manual start creates the
-- event and entry values. Corrections append revisions. All four attributes
-- share the retention and deletion lifecycle of their respective parent rows.
ALTER TABLE taptime_server.organizations ADD COLUMN work_mode_enabled boolean;
-- Existing organizations retain their original stored data. Both NULL and false
-- mean disabled. New organizations start with the explicit default.
ALTER TABLE taptime_server.organizations ALTER COLUMN work_mode_enabled SET DEFAULT false;
ALTER TABLE taptime_server.work_events ADD COLUMN work_mode text
  CHECK (work_mode IS NULL OR (work_mode IN ('onsite','online') AND trigger_type='manual' AND subject_type='work'));
ALTER TABLE taptime_server.time_entries ADD COLUMN work_mode text CHECK (work_mode IS NULL OR (work_mode IN ('onsite','online') AND started_via='manual'));
ALTER TABLE taptime_server.time_record_revisions ADD COLUMN work_mode text CHECK (work_mode IN ('onsite','online'));
ALTER TABLE taptime_server.work_events DROP CONSTRAINT work_events_content_hash_version_v4,
  ADD CONSTRAINT work_events_content_hash_version_v5 CHECK (
    content_hash_version IN (1,2,3,4,5)
    AND (content_hash_version=1)=(subject_type='work' AND trigger_type='nfc' AND target_type='customer')
    AND (content_hash_version=3)=(subject_type='break')
    AND (content_hash_version=4)=(trigger_type='administration')
    AND (content_hash_version=5)=(work_mode IS NOT NULL)
  );
ALTER TABLE taptime_server.offline_event_reconciliations DROP CONSTRAINT offline_event_reconciliations_provenance_version_v3,
  ADD CONSTRAINT offline_event_reconciliations_provenance_version_v4 CHECK (provenance_version IN (1,2,3,4));

-- Private lookup for already authorized rows. NULL on an older revision means
-- inherit, including across multiple edits by clients using earlier contracts.
CREATE FUNCTION taptime_server.effective_work_mode_v1(org uuid, record_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $mode$
  SELECT coalesce(
    (SELECT r.work_mode FROM taptime_server.time_record_revisions r
     WHERE r.organization_id=org AND r.time_record_id=record_id AND r.work_mode IS NOT NULL
     ORDER BY r.revision_number DESC LIMIT 1),
    (SELECT coalesce(w.work_mode, CASE WHEN w.trigger_type='nfc' THEN 'onsite' END)
     FROM taptime_server.time_entries t JOIN taptime_server.work_events w
       ON w.organization_id=t.organization_id AND w.id=t.start_work_event_id
     WHERE t.organization_id=org AND t.id=record_id)
  )
$mode$;
ALTER FUNCTION taptime_server.effective_work_mode_v1(uuid,uuid) OWNER TO taptime_time_review_write_function_owner;
REVOKE ALL ON FUNCTION taptime_server.effective_work_mode_v1(uuid,uuid) FROM PUBLIC;
GRANT SELECT (organization_id,id,work_mode,trigger_type) ON taptime_server.work_events TO taptime_time_review_write_function_owner;

CREATE FUNCTION taptime_server.operator_set_organization_work_mode_v1(command uuid,org uuid,enabled boolean,reason text,expected_version bigint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid := taptime_server.require_platform_operator_v1(); fingerprint bytea;
  receipt taptime_server.platform_command_receipts%ROWTYPE; existing taptime_server.organizations%ROWTYPE; result jsonb;
BEGIN
  IF command IS NULL OR org IS NULL OR enabled IS NULL
    OR (reason IS NULL OR reason !~ U&'[^\0001-\0020\007f-\00a0\1680\2000-\200f\2028-\202f\205f\2060-\206f\3000\feff]') OR length(btrim(reason)) NOT BETWEEN 1 AND 500 OR expected_version IS NULL OR expected_version<1
    THEN RETURN jsonb_build_object('status','invalid_request'); END IF;
  fingerprint := sha256(convert_to(jsonb_build_array('work_mode',org,enabled,btrim(reason),expected_version)::text,'UTF8'));
  PERFORM pg_advisory_xact_lock(hashtextextended('taptime:operator-command:'||command::text,0));
  SELECT * INTO receipt FROM taptime_server.platform_command_receipts WHERE command_id=command;
  IF FOUND THEN
    IF receipt.operator_id=actor AND receipt.request_hash=fingerprint THEN RETURN receipt.result; END IF;
    RETURN jsonb_build_object('status','command_id_conflict');
  END IF;
  SELECT * INTO existing FROM taptime_server.organizations WHERE id=org FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','not_found'); END IF;
  IF existing.row_version<>expected_version OR coalesce(existing.work_mode_enabled,false) = enabled THEN RETURN jsonb_build_object('status','conflict'); END IF;
  UPDATE taptime_server.organizations SET work_mode_enabled=enabled,row_version=row_version+1 WHERE id=org;
  result := jsonb_build_object('status','succeeded','organization_id',org,'row_version',expected_version+1);
  INSERT INTO taptime_server.platform_command_receipts(command_id,operator_id,request_hash,result) VALUES(command,actor,fingerprint,result);
  INSERT INTO taptime_server.platform_audit_events(operator_id,operator_principal,organization_id,command_id,action,reason)
    VALUES(actor,'operator',org,command,CASE WHEN enabled THEN 'work_mode_enabled' ELSE 'work_mode_disabled' END,btrim(reason));
  RETURN result;
END $$;
ALTER FUNCTION taptime_server.operator_set_organization_work_mode_v1(uuid, uuid, boolean, text, bigint)
  OWNER TO taptime_platform_operator_owner;
REVOKE ALL ON FUNCTION taptime_server.operator_set_organization_work_mode_v1(uuid, uuid, boolean, text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.operator_set_organization_work_mode_v1(uuid, uuid, boolean, text, bigint)
  TO taptime_platform_operator;

CREATE FUNCTION taptime_server.read_operator_overview_v3() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid := taptime_server.require_platform_operator_v1(); result jsonb;
BEGIN
  SELECT jsonb_build_object('status','succeeded','organizations',coalesce(jsonb_agg(row_data ORDER BY row_data->>'created_at',row_data->>'organization_id'),'[]'::jsonb),
    'totals',jsonb_build_object('organizations',count(*),'administrators',coalesce(sum((row_data->>'administrators')::bigint),0),
      'location_managers',coalesce(sum((row_data->>'location_managers')::bigint),0),
      'employees',coalesce(sum((row_data->>'employees')::bigint),0),'active_now',coalesce(sum((row_data->>'active_now')::bigint),0),
      'taps_today',(SELECT count(*) FROM taptime_server.work_events WHERE received_at>=date_trunc('day',now() AT TIME ZONE 'Europe/Berlin') AT TIME ZONE 'Europe/Berlin')))
  INTO result FROM (
    SELECT jsonb_build_object('organization_id',o.id,'name',o.name,'status',o.status,'created_at',o.created_at,'row_version',o.row_version,
      'work_mode_enabled',coalesce(o.work_mode_enabled,false),'package_usage',taptime_server.organization_access_usage_v1(o.id,transaction_timestamp()),
      'administrators',(SELECT count(*) FROM taptime_server.memberships WHERE organization_id=o.id AND revoked_at IS NULL AND role='administrator'),
      'location_managers',(SELECT count(*) FROM taptime_server.memberships WHERE organization_id=o.id AND revoked_at IS NULL AND role='standortleitung'),
      'employees',(SELECT count(*) FROM taptime_server.memberships WHERE organization_id=o.id AND revoked_at IS NULL AND role='employee'),
      'active_now',(SELECT count(*) FROM taptime_server.time_entries WHERE organization_id=o.id AND status='started'),
      'last_tap',(SELECT max(received_at) FROM taptime_server.work_events WHERE organization_id=o.id),
      'tags',(SELECT count(*) FROM taptime_server.nfc_tags WHERE organization_id=o.id),
      'active_assignments',(SELECT count(*) FROM taptime_server.nfc_assignments WHERE organization_id=o.id AND active),
      'open_invitations',(SELECT count(*) FROM taptime_server.employee_membership_invitations WHERE organization_id=o.id AND consumed_at IS NULL AND expires_at>now())) row_data
    FROM taptime_server.organizations o
  ) rows;
  INSERT INTO taptime_server.platform_audit_events(operator_id,operator_principal,action) VALUES(actor,'operator','overview');
  RETURN result;
END $$;

ALTER FUNCTION taptime_server.read_operator_overview_v3() OWNER TO taptime_platform_operator_owner;
REVOKE ALL ON FUNCTION taptime_server.read_operator_overview_v3() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_operator_overview_v3() TO taptime_platform_operator;

CREATE FUNCTION taptime_server.backfill_time_record_v2(request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  org uuid := nullif(current_setting('app.organization_id',true),'')::uuid;
  actor_user uuid := nullif(current_setting('app.user_id',true),'')::uuid;
  actor_id uuid := nullif(current_setting('app.membership_id',true),'')::uuid;
  actor_role text;
  target_user uuid;
  command uuid := (request->>'commandId')::uuid;
  target_member uuid := (request->>'targetMembershipId')::uuid;
  target uuid := (request->>'targetId')::uuid;
  start_at timestamptz := (request->>'startedAt')::timestamptz;
  stop_at timestamptz := (request->>'stoppedAt')::timestamptz;
  reason text := request->>'reason';
  comment_text text := request->>'comment';
  receipt taptime_server.time_supplement_command_receipts%ROWTYPE;
  record_id uuid := gen_random_uuid();
  result jsonb;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_time_review_writer'
    OR actor_id IS DISTINCT FROM (request->>'expectedMembershipId')::uuid THEN
    RETURN jsonb_build_object('status','authority_rejected');
  END IF;
  SELECT m.role INTO actor_role FROM taptime_server.memberships m
    WHERE m.organization_id=org AND m.id=actor_id AND m.user_id=actor_user AND m.revoked_at IS NULL;
  IF actor_role IS NULL OR actor_role NOT IN ('employee','administrator','standortleitung')
    OR actor_role IS DISTINCT FROM current_setting('app.membership_role',true)
    OR (actor_role='employee' AND target_member IS DISTINCT FROM actor_id) THEN
    RETURN jsonb_build_object('status','authority_rejected');
  END IF;
  SELECT m.user_id INTO target_user FROM taptime_server.memberships m
    WHERE m.organization_id=org AND m.id=target_member;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM taptime_server.work_targets t
    WHERE t.organization_id=org AND t.target_type=request->>'targetType' AND t.target_id=target AND t.active) THEN
    RETURN jsonb_build_object('status','authority_rejected');
  END IF;
  -- The same person/command locks as the existing lifecycle and correction. No new Tap policy.
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text||chr(31)||target_user::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text||chr(30)||command::text,0));
  -- Resolve again after the person lock; a queued request cannot retain a former home/grant.
  IF actor_role='standortleitung' AND actor_user IS DISTINCT FROM target_user AND NOT EXISTS (
    SELECT 1 FROM taptime_server.has_time_management_authority_v1(org,actor_user,actor_id,target_user)
  ) THEN RETURN jsonb_build_object('status','authority_rejected'); END IF;
  IF NOT taptime_server.membership_may_choose_time_target_v1(org,target_member,request->>'targetType',target)
    THEN RETURN jsonb_build_object('status','authority_rejected'); END IF;
  SELECT * INTO receipt FROM taptime_server.time_supplement_command_receipts r
    WHERE r.organization_id=org AND r.command_id=command;
  IF FOUND THEN
    IF receipt.actor_membership_id=actor_id AND receipt.command_type='backfill' AND receipt.request_payload=request THEN
      RETURN receipt.result_payload || jsonb_build_object('idempotentRetry',true);
    END IF;
    RETURN jsonb_build_object('status','command_id_conflict');
  END IF;
  IF EXISTS (SELECT 1 FROM taptime_server.time_review_command_receipts r WHERE r.organization_id=org AND r.command_id=command) THEN
    RETURN jsonb_build_object('status','command_id_conflict');
  END IF;
  IF EXISTS (SELECT 1 FROM taptime_server.memberships m WHERE m.organization_id=org AND m.id=target_member
    AND m.revoked_at IS NOT NULL AND stop_at>m.revoked_at) THEN
    RETURN jsonb_build_object('status','after_departure');
  END IF;
  IF command IS NULL OR start_at IS NULL OR stop_at IS NULL OR NOT isfinite(start_at) OR NOT isfinite(stop_at)
    OR start_at >= stop_at OR stop_at > transaction_timestamp() OR stop_at-start_at > interval '24 hours' THEN
    RETURN jsonb_build_object('status','invalid_interval');
  END IF;
  IF actor_role='employee' AND start_at < ((date_trunc('month',transaction_timestamp() AT TIME ZONE 'Europe/Berlin')-interval '1 month') AT TIME ZONE 'Europe/Berlin') THEN
    RETURN jsonb_build_object('status','outside_window');
  END IF;
  IF char_length(reason) > 500 THEN
    RETURN jsonb_build_object('status','reason_required');
  END IF;
  IF reason IS NULL OR reason !~ U&'[^\0001-\0020\007f-\00a0\1680\2000-\200f\2028-\202f\205f\2060-\206f\3000\feff]' THEN
    IF actor_role='standortleitung' AND actor_user IS DISTINCT FROM target_user THEN
      RETURN jsonb_build_object('status','reason_required');
    END IF;
    reason := CASE WHEN actor_user=target_user THEN 'Selbst nachgetragen' ELSE 'Kein Grund angegeben' END;
  END IF;
  IF comment_text IS NOT NULL AND (comment_text !~ U&'[^\0001-\0020\007f-\00a0\1680\2000-\200f\2028-\202f\205f\2060-\206f\3000\feff]' OR actor_user IS DISTINCT FROM target_user OR char_length(btrim(comment_text)) NOT BETWEEN 1 AND 500) THEN
    RETURN jsonb_build_object('status','invalid_comment');
  END IF;
  IF EXISTS (SELECT 1 FROM taptime_server.effective_time_records_v2 r
    WHERE r.organization_id=org AND r.user_id=target_user AND r.effective_started_at < stop_at
      AND (r.effective_stopped_at IS NULL OR r.effective_stopped_at > start_at)) THEN
    RETURN jsonb_build_object('status','overlap');
  END IF;
  INSERT INTO taptime_server.time_record_revisions
    (organization_id,time_record_id,revision_number,user_id,target_type,target_customer_id,
     effective_started_at,effective_stopped_at,base_row_version,actor_user_id,actor_membership_id,reason,command_id,work_mode,request_hash)
    VALUES (org,record_id,1,target_user,request->>'targetType',target,start_at,stop_at,0,actor_user,actor_id,
      reason,command,request->>'workMode',
      encode(sha256(convert_to(request::text,'UTF8')),'hex'));
  INSERT INTO taptime_server.time_record_origins(organization_id,time_record_id,origin,created_by) VALUES(org,record_id,'backfilled',CASE WHEN actor_user=target_user THEN 'self' ELSE 'administration' END);
  IF comment_text IS NOT NULL THEN
    INSERT INTO taptime_server.time_record_comments(organization_id,time_record_id,comment_number,user_id,actor_membership_id,comment,command_id)
      VALUES(org,record_id,1,actor_user,actor_id,comment_text,command);
  END IF;
  result := jsonb_build_object('status','committed','timeRecordId',record_id,'idempotentRetry',false);
  INSERT INTO taptime_server.time_supplement_command_receipts
    (organization_id,command_id,actor_user_id,actor_membership_id,command_type,request_payload,result_payload)
    VALUES(org,command,actor_user,actor_id,'backfill',request,result);
  RETURN result;
END
$function$;

ALTER FUNCTION taptime_server.backfill_time_record_v2(jsonb) OWNER TO taptime_time_review_write_function_owner;
REVOKE ALL ON FUNCTION taptime_server.backfill_time_record_v2(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.backfill_time_record_v2(jsonb) TO taptime_time_review_writer;

CREATE FUNCTION taptime_server.correct_time_record_v2(requested_organization_id uuid, requested_actor_user_id uuid, requested_membership_id uuid, requested_command_id uuid, requested_request_hash text, requested_time_record_id uuid, requested_expected_base_row_version bigint, requested_expected_revision_number bigint, requested_started_at timestamp with time zone, requested_stopped_at timestamp with time zone, requested_reason text, requested_mode text)
 RETURNS TABLE(result_status text, time_record_id uuid, revision_number bigint, effective_started_at timestamp with time zone, effective_stopped_at timestamp with time zone, idempotent_retry boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  receipt taptime_server.time_review_command_receipts%ROWTYPE;
  record taptime_server.effective_time_records_v1%ROWTYPE;
  next_revision bigint;
  actor_role text;
BEGIN
  IF pg_catalog.current_setting('role', true) <> 'taptime_time_review_writer'
    OR requested_request_hash IS NULL
    OR requested_request_hash COLLATE "C" !~ '^[0-9a-f]{64}$'
    OR requested_command_id IS NULL
    OR requested_time_record_id IS NULL
    OR requested_expected_base_row_version IS NULL
    OR requested_expected_revision_number IS NULL
    OR requested_started_at IS NULL
    OR requested_stopped_at IS NULL
  THEN
    RAISE EXCEPTION 'Time correction capability rejected' USING ERRCODE = '42501';
  END IF;

  SELECT candidate.* INTO record
  FROM taptime_server.effective_time_records_v1 AS candidate
  WHERE candidate.organization_id = requested_organization_id
    AND candidate.time_record_id = requested_time_record_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_adjustable'::text, NULL::uuid, NULL::bigint,
      NULL::timestamptz, NULL::timestamptz, false;
    RETURN;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    requested_organization_id::text || chr(31) || record.user_id::text, 0
  ));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    requested_organization_id::text || chr(30) || requested_command_id::text, 0
  ));

  IF NOT EXISTS (SELECT 1 FROM taptime_server.has_time_management_authority_v1(
    requested_organization_id, requested_actor_user_id, requested_membership_id,
    CASE WHEN record.user_id = requested_actor_user_id THEN NULL ELSE record.user_id END
  )) THEN
    RETURN QUERY SELECT 'authority_rejected'::text, NULL::uuid, NULL::bigint,
      NULL::timestamptz, NULL::timestamptz, false;
    RETURN;
  END IF;
  SELECT membership.role INTO actor_role FROM taptime_server.memberships AS membership
  WHERE membership.organization_id = requested_organization_id
    AND membership.user_id = requested_actor_user_id
    AND membership.id = requested_membership_id
    AND membership.role = current_setting('app.membership_role',true)
    AND membership.role IN ('administrator','standortleitung')
    AND membership.revoked_at IS NULL
  ;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'authority_rejected'::text, NULL::uuid, NULL::bigint,
      NULL::timestamptz, NULL::timestamptz, false;
    RETURN;
  END IF;

  SELECT command.* INTO receipt
  FROM taptime_server.time_review_command_receipts AS command
  WHERE command.organization_id = requested_organization_id
    AND command.command_id = requested_command_id
  ;
  IF FOUND THEN
    IF receipt.command_type <> 'correction' OR receipt.request_hash <> requested_request_hash THEN
      RETURN QUERY SELECT 'command_id_conflict'::text, NULL::uuid, NULL::bigint,
        NULL::timestamptz, NULL::timestamptz, false;
    ELSE
      RETURN QUERY SELECT 'committed'::text,
        (receipt.result_payload->>'timeRecordId')::uuid,
        (receipt.result_payload->>'revisionNumber')::bigint,
        (receipt.result_payload->>'startedAt')::timestamptz,
        (receipt.result_payload->>'stoppedAt')::timestamptz,
        true;
    END IF;
    RETURN;
  END IF;


  -- Ownership is determined from the loaded record, after authority and receipt checks.
  IF char_length(requested_reason) > 500 THEN
    RETURN QUERY SELECT 'reason_required'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
    RETURN;
  END IF;
  IF requested_reason IS NULL OR requested_reason !~ U&'[^\0001-\0020\007f-\00a0\1680\2000-\200f\2028-\202f\205f\2060-\206f\3000\feff]' THEN
    IF requested_mode IS NOT NULL OR (actor_role='standortleitung' AND record.user_id IS DISTINCT FROM requested_actor_user_id) THEN
      RETURN QUERY SELECT 'reason_required'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
      RETURN;
    END IF;
    requested_reason := CASE WHEN record.user_id=requested_actor_user_id THEN 'Selbst geändert' ELSE 'Kein Grund angegeben' END;
  END IF;


  IF NOT isfinite(requested_started_at) OR NOT isfinite(requested_stopped_at)
    OR requested_started_at > requested_stopped_at
    OR requested_stopped_at > transaction_timestamp()
    OR requested_stopped_at - requested_started_at > interval '24 hours' THEN
    RETURN QUERY SELECT 'invalid_interval'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM taptime_server.memberships m WHERE m.organization_id=requested_organization_id
    AND m.user_id=record.user_id AND m.revoked_at IS NOT NULL AND requested_stopped_at>m.revoked_at) THEN
    RETURN QUERY SELECT 'after_departure'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
    RETURN;
  END IF;
  IF record.canonical_time_entry_id IS NOT NULL THEN
    PERFORM 1 FROM taptime_server.time_entries AS entry
    WHERE entry.organization_id = requested_organization_id
      AND entry.id = requested_time_record_id
    FOR SHARE;
  ELSE
    PERFORM 1 FROM taptime_server.time_record_revisions AS revision
    WHERE revision.organization_id = requested_organization_id
      AND revision.time_record_id = requested_time_record_id
      AND revision.revision_number = record.effective_revision_number
    FOR SHARE;
  END IF;

  SELECT candidate.* INTO record
  FROM taptime_server.effective_time_records_v1 AS candidate
  WHERE candidate.organization_id = requested_organization_id
    AND candidate.time_record_id = requested_time_record_id;
  IF NOT FOUND OR record.status <> 'stopped' THEN
    RETURN QUERY SELECT 'not_adjustable'::text, NULL::uuid, NULL::bigint,
      NULL::timestamptz, NULL::timestamptz, false;
    RETURN;
  END IF;
  IF record.base_row_version <> requested_expected_base_row_version
    OR record.effective_revision_number <> requested_expected_revision_number
  THEN
    RETURN QUERY SELECT 'conflict'::text, record.time_record_id,
      record.effective_revision_number, record.effective_started_at,
      record.effective_stopped_at, false;
    RETURN;
  END IF;
  IF record.effective_started_at = requested_started_at
    AND record.effective_stopped_at = requested_stopped_at
    AND (requested_mode IS NULL OR requested_mode IS NOT DISTINCT FROM taptime_server.effective_work_mode_v1(requested_organization_id,requested_time_record_id))
  THEN
    RETURN QUERY SELECT 'not_adjustable'::text, NULL::uuid, NULL::bigint,
      NULL::timestamptz, NULL::timestamptz, false;
    RETURN;
  END IF;

  next_revision := record.effective_revision_number + 1;
  INSERT INTO taptime_server.time_record_revisions (
    organization_id, time_record_id, revision_number, canonical_time_entry_id,
    user_id, target_type, target_customer_id, effective_started_at,
    effective_stopped_at, base_row_version, actor_user_id, actor_membership_id,
    work_mode, reason, previous_revision_number, command_id, request_hash
  ) VALUES (
    requested_organization_id, requested_time_record_id, next_revision,
    record.canonical_time_entry_id, record.user_id, record.target_type,
    record.target_customer_id, requested_started_at, requested_stopped_at,
    record.base_row_version, requested_actor_user_id, requested_membership_id,
    requested_mode, requested_reason, NULLIF(next_revision - 1, 0), requested_command_id,
    requested_request_hash
  );

  INSERT INTO taptime_server.audit_events (
    id, organization_id, actor_user_id, event_type, entity_type, entity_id,
    occurred_at, correlation_id, payload
  ) VALUES (
    pg_catalog.gen_random_uuid(), requested_organization_id, requested_actor_user_id,
    'TimeRecordCorrected', 'TimeRecord', requested_time_record_id,
    pg_catalog.transaction_timestamp(), requested_command_id::text,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'commandId', requested_command_id,
      'timeRecordId', requested_time_record_id,
      'revisionNumber', next_revision,
      'from', pg_catalog.jsonb_build_object(
        'startedAt', record.effective_started_at,
        'stoppedAt', record.effective_stopped_at
      ),
      'to', pg_catalog.jsonb_build_object(
        'startedAt', requested_started_at,
        'stoppedAt', requested_stopped_at
      ),
      'reason', requested_reason
    )
  );

  INSERT INTO taptime_server.time_review_command_receipts (
    organization_id, command_id, actor_user_id, actor_membership_id,
    command_type, request_hash, result_payload
  ) VALUES (
    requested_organization_id, requested_command_id, requested_actor_user_id,
    requested_membership_id, 'correction', requested_request_hash,
    pg_catalog.jsonb_build_object(
      'timeRecordId', requested_time_record_id,
      'revisionNumber', next_revision,
      'startedAt', requested_started_at,
      'stoppedAt', requested_stopped_at
    )
  );

  RETURN QUERY SELECT 'committed'::text, requested_time_record_id, next_revision,
    requested_started_at, requested_stopped_at, false;
END
$function$;
ALTER FUNCTION taptime_server.correct_time_record_v2(uuid,uuid,uuid,uuid,text,uuid,bigint,bigint,timestamptz,timestamptz,text,text) OWNER TO taptime_time_review_write_function_owner;
REVOKE ALL ON FUNCTION taptime_server.correct_time_record_v2(uuid,uuid,uuid,uuid,text,uuid,bigint,bigint,timestamptz,timestamptz,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.correct_time_record_v2(uuid,uuid,uuid,uuid,text,uuid,bigint,bigint,timestamptz,timestamptz,text,text) TO taptime_time_review_writer;

CREATE FUNCTION taptime_server.resolve_restore_review_v2(request jsonb) RETURNS jsonb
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
      SELECT * INTO correction FROM taptime_server.correct_time_record_v2(org,actor,member,command,request_hash,record.time_record_id,
        (choice->>'expectedBaseRowVersion')::bigint,(choice->>'expectedRevisionNumber')::bigint,start_at,stop_at,request->>'reason',choice->>'workMode');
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
        effective_started_at,effective_stopped_at,base_row_version,actor_user_id,actor_membership_id,reason,command_id,work_mode,request_hash)
        VALUES(org,resulting_id,1,e.user_id,target_kind,target,start_at,stop_at,0,actor,member,request->>'reason',command,choice->>'workMode',request_hash);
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
ALTER FUNCTION taptime_server.resolve_restore_review_v2(jsonb) OWNER TO taptime_time_review_write_function_owner;
REVOKE ALL ON FUNCTION taptime_server.resolve_restore_review_v2(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.resolve_restore_review_v2(jsonb) TO taptime_time_review_writer;

-- Membership and role checks stay in the existing session reader.
CREATE FUNCTION taptime_server.read_administration_session_v3(requested_organization_id uuid, requested_actor_user_id uuid, requested_actor_membership_id uuid)
 RETURNS TABLE(locations_enabled boolean, setup_available boolean, employees_available boolean, time_records_available boolean, time_export_available boolean, review_items_available boolean, management_scope_kind text, management_location_id uuid, management_location_name text, nfc_setup_available boolean, role text, own_time_available boolean, manual_capture_available boolean, work_mode_enabled boolean)
 LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $session$
  SELECT session.*, coalesce(o.work_mode_enabled,false)
  FROM taptime_server.read_administration_session_v2($1,$2,$3) session
  JOIN taptime_server.organizations o ON o.id=$1
$session$;
ALTER FUNCTION taptime_server.read_administration_session_v3(uuid,uuid,uuid) OWNER TO taptime_membership_management_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_administration_session_v3(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_administration_session_v3(uuid,uuid,uuid) TO taptime_identity_resolver;
GRANT SELECT(work_mode_enabled) ON taptime_server.organizations TO taptime_membership_management_function_owner;

CREATE FUNCTION taptime_server.receive_restore_evidence_v2(requested jsonb, requested_hash text, requested_binding bytea, requested_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $receive$
DECLARE
  org uuid:=nullif(current_setting('app.organization_id',true),'')::uuid;
  person uuid:=nullif(current_setting('app.user_id',true),'')::uuid;
  member uuid:=nullif(current_setting('app.membership_id',true),'')::uuid;
  c jsonb:=requested->'evidence';
  v_event_id uuid:=(c->'workEvent'->>'id')::uuid;
  v_receipt_id uuid:=(c->'receipt'->>'id')::uuid;
  v_lease_id uuid:=(c->>'leaseId')::uuid;
  v_item_id uuid:=(c->>'leaseItemId')::uuid;
  sequence_no bigint:=(c->>'deviceSequence')::bigint;
  v_target_id uuid:=(c->'workEvent'->'target'->>'targetId')::uuid;
  v_assignment_id uuid:=coalesce(c->'workEvent'->>'assignmentId',c->'workEvent'->'trigger'->>'assignmentId')::uuid;
  v_tag_id uuid:=coalesce(c->'workEvent'->>'nfcTagId',c->'workEvent'->'trigger'->>'nfcTagId')::uuid;
  operation record;
  installation taptime_server.offline_installations%ROWTYPE;
  lease taptime_server.offline_capture_leases%ROWTYPE;
  item taptime_server.offline_capture_lease_items%ROWTYPE;
  existing taptime_server.restore_recovery_evidence%ROWTYPE;
  reconciliation taptime_server.offline_event_reconciliations%ROWTYPE;
  complete_origin boolean;
  retry boolean:=false;
  conflict jsonb:=jsonb_build_object('status','conflict','reason','event_content_conflict');
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_offline_event_ingestor'
    OR org IS NULL OR person IS NULL OR member IS NULL
    OR (c->>'organizationId')::uuid IS DISTINCT FROM org OR (c->>'expectedMembershipId')::uuid IS DISTINCT FROM member
    OR requested->>'contractVersion' IS DISTINCT FROM '2' OR c->>'provenanceVersion' IS DISTINCT FROM '4'
    OR requested_digest IS NULL OR requested_digest !~ '^[0-9a-f]{64}$'
    OR requested_hash IS NULL OR requested_hash !~ '^[0-9a-f]{64}$'
    OR requested_binding IS NULL OR octet_length(requested_binding)<>32
    OR requested->>'localState' NOT IN ('confirmed','pending') OR sequence_no IS NULL OR sequence_no<=0
    OR NOT EXISTS(SELECT FROM taptime_server.memberships m WHERE m.organization_id=org AND m.user_id=person AND m.id=member)
  THEN RAISE EXCEPTION 'Recovery authority rejected' USING ERRCODE='42501'; END IF;
  SELECT id,activated_at INTO operation FROM taptime_server.restore_recovery_operations WHERE id=(requested->>'operationId')::uuid;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','recovery_rejected','reason','operation_unavailable'); END IF;
  IF (c->'workEvent'->>'occurredAt')::timestamptz>operation.activated_at
    THEN RETURN jsonb_build_object('status','recovery_rejected','reason','capture_after_activation'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text||chr(31)||person::text,0));
  -- Shared UUIDs and installation binding serialize even attempted cross-owner collisions.
  PERFORM pg_advisory_xact_lock(hashtextextended('restore-evidence:'||key,0))
    FROM unnest(ARRAY[v_event_id::text,v_receipt_id::text,encode(requested_binding,'hex')]) key ORDER BY key;
  SELECT * INTO installation FROM taptime_server.offline_installations WHERE binding_digest=requested_binding;
  IF FOUND AND (installation.organization_id,installation.user_id,installation.membership_id) IS DISTINCT FROM (org,person,member)
    THEN RETURN conflict; END IF;
  SELECT * INTO lease FROM taptime_server.offline_capture_leases WHERE id=v_lease_id;
  IF FOUND AND (lease.organization_id,lease.user_id,lease.membership_id,lease.installation_id)
    IS DISTINCT FROM (org,person,member,installation.id) THEN RETURN conflict; END IF;
  SELECT * INTO item FROM taptime_server.offline_capture_lease_items WHERE id=v_item_id;
  IF FOUND AND (item.organization_id,item.lease_id,item.installation_id)
    IS DISTINCT FROM (org,v_lease_id,installation.id) THEN RETURN conflict; END IF;
  IF EXISTS(SELECT FROM taptime_server.work_targets t WHERE t.target_id=v_target_id AND t.organization_id<>org)
    OR EXISTS(SELECT FROM taptime_server.nfc_assignments a WHERE a.id=v_assignment_id AND a.organization_id<>org)
    OR EXISTS(SELECT FROM taptime_server.nfc_tags t WHERE t.id=v_tag_id AND t.organization_id<>org)
    THEN RETURN conflict; END IF;
  complete_origin:=installation.id IS NOT NULL AND lease.id IS NOT NULL AND item.id IS NOT NULL;
  IF complete_origin AND (
    lease.lease_schema_version IS DISTINCT FROM 3
    OR item.subject_type IS DISTINCT FROM coalesce(c->'workEvent'->'subject'->>'type','work')
    OR item.target_type IS DISTINCT FROM c->'workEvent'->'target'->>'targetType'
    OR item.target_customer_id IS DISTINCT FROM v_target_id
    OR item.assignment_id IS DISTINCT FROM v_assignment_id OR item.nfc_tag_id IS DISTINCT FROM v_tag_id
    OR item.item_type IS DISTINCT FROM CASE WHEN v_assignment_id IS NOT NULL THEN 'nfc_assignment'
      WHEN c->'workEvent'->'subject'->>'type'='break' THEN 'manual_break' ELSE 'manual_target' END
  ) THEN RETURN conflict; END IF;
  SELECT * INTO existing FROM taptime_server.restore_recovery_evidence e
    WHERE e.claimed_work_event_id=v_event_id OR e.claimed_receipt_id=v_receipt_id
      OR (e.binding_digest=requested_binding AND e.device_sequence=sequence_no) LIMIT 1;
  IF FOUND THEN
    IF (existing.organization_id,existing.user_id,existing.membership_id,existing.request_hash,existing.envelope->>'localState')
      IS DISTINCT FROM (org,person,member,requested_hash,requested->>'localState')
      OR existing.envelope->'evidence' IS DISTINCT FROM c THEN RETURN conflict; END IF;
    retry:=true;
  ELSE
    SELECT * INTO reconciliation FROM taptime_server.offline_event_reconciliations r
      WHERE r.work_event_id=v_event_id OR r.receipt_id=v_receipt_id
        OR (r.installation_id=installation.id AND r.device_sequence=sequence_no) LIMIT 1;
    IF FOUND THEN
      IF (reconciliation.organization_id,reconciliation.user_id,reconciliation.membership_id,reconciliation.request_content_hash)
        IS DISTINCT FROM (org,person,member,requested_hash) THEN RETURN conflict; END IF;
      RETURN jsonb_build_object('status','normal');
    END IF;
    IF EXISTS(SELECT FROM taptime_server.work_events WHERE id=v_event_id)
      OR EXISTS(SELECT FROM taptime_server.sync_receipts WHERE id=v_receipt_id)
      OR EXISTS(SELECT FROM taptime_server.offline_skipped_sequences s WHERE s.work_event_id=v_event_id OR s.receipt_id=v_receipt_id
        OR (s.installation_id=installation.id AND s.device_sequence=sequence_no)) THEN RETURN conflict; END IF;
    IF complete_origin AND requested->>'localState'='pending' THEN RETURN jsonb_build_object('status','normal'); END IF;
    INSERT INTO taptime_server.restore_recovery_evidence(organization_id,user_id,membership_id,operation_id,installation_id,
      binding_digest,device_sequence,claimed_work_event_id,claimed_receipt_id,envelope,request_hash,evidence_digest,reason)
    VALUES(org,person,member,operation.id,installation.id,requested_binding,sequence_no,v_event_id,v_receipt_id,requested,
      requested_hash,requested_digest,
      CASE WHEN complete_origin THEN 'decision_lost' ELSE 'origin_lost' END) RETURNING * INTO existing;
  END IF;
  RETURN jsonb_build_object('status','recovery_pending','operationId',existing.operation_id,'evidenceId',existing.id,
    'evidenceDigest',existing.evidence_digest,'workEventId',existing.claimed_work_event_id,'receiptId',existing.claimed_receipt_id,
    'deviceSequence',existing.device_sequence,'reason',existing.reason,'idempotentRetry',retry);
END $receive$;
ALTER FUNCTION taptime_server.receive_restore_evidence_v2(jsonb,text,bytea,text) OWNER TO taptime_offline_event_function_owner;
REVOKE ALL ON FUNCTION taptime_server.receive_restore_evidence_v2(jsonb,text,bytea,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.receive_restore_evidence_v2(jsonb,text,bytea,text) TO taptime_offline_event_ingestor;

GRANT EXECUTE ON FUNCTION taptime_server.effective_work_mode_v1(uuid,uuid) TO taptime_time_review_read_function_owner;
GRANT SELECT(work_mode_enabled) ON taptime_server.organizations TO taptime_time_review_read_function_owner;
CREATE FUNCTION taptime_server.read_effective_time_entry_export_v6(
  requested_organization_id uuid,
  requested_from_inclusive timestamptz,
  requested_to_exclusive timestamptz,
  requested_limit integer
)
RETURNS TABLE (
  organization_id uuid,
  time_entry_id uuid,
  employee_membership_id uuid,
  employee_display_name text,
  target_type text,
  target_display_name text,
  status text,
  started_via text,
  stopped_via text,
  started_at timestamptz,
  stopped_at timestamptz,
  break_duration_seconds bigint,
  effective_work_duration_seconds bigint,
  effective_revision_number bigint,
  origin text,
  changed boolean,
  comment text, work_mode text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $export$
  SELECT e.*, CASE WHEN o.work_mode_enabled THEN taptime_server.effective_work_mode_v1(o.id,e.time_entry_id) END
  FROM taptime_server.read_effective_time_entry_export_v4($1,$2,$3,$4) e
  JOIN taptime_server.organizations o ON o.id=e.organization_id
  ORDER BY e.started_at, e.time_entry_id
$export$;


ALTER FUNCTION taptime_server.read_effective_time_entry_export_v6(uuid,timestamptz,timestamptz,integer) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_effective_time_entry_export_v6(uuid,timestamptz,timestamptz,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_effective_time_entry_export_v6(uuid,timestamptz,timestamptz,integer) TO taptime_time_exporter;


GRANT EXECUTE ON FUNCTION taptime_server.read_effective_time_entry_export_v6(uuid,timestamptz,timestamptz,integer) TO taptime_payroll_owner;
CREATE FUNCTION taptime_server.read_effective_time_entry_export_v7(requested_organization_id uuid,
  requested_from_inclusive timestamptz, requested_to_exclusive timestamptz)
RETURNS TABLE(organization_id uuid, employee_membership_id uuid, employee_display_name text, personnel_number text,
  payroll_month text, work_duration_seconds numeric, work_wage_type text, has_running_time boolean, source_row_count bigint, onsite_seconds numeric, online_seconds numeric, unspecified_seconds numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $export$
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'taptime_time_exporter'
    OR NOT taptime_server.has_current_time_export_authority(requested_organization_id)
    OR NOT EXISTS (SELECT 1 FROM taptime_server.organizations o WHERE o.id = requested_organization_id AND o.status = 'active')
    OR NOT taptime_server.is_complete_payroll_month_v1(requested_from_inclusive, requested_to_exclusive)
  THEN RAISE EXCEPTION 'Monthly export capability rejected' USING ERRCODE = '42501'; END IF;
  IF taptime_server.read_time_entry_export_size_v1(requested_organization_id,requested_from_inclusive,requested_to_exclusive)
    > taptime_server.maximum_time_entry_export_rows_v1()
  THEN RAISE EXCEPTION 'Monthly export size exceeded' USING ERRCODE = '54000'; END IF;
  RETURN QUERY
  WITH totals AS (
    SELECT e.organization_id, e.employee_membership_id, e.employee_display_name,
      COALESCE(sum(e.effective_work_duration_seconds) FILTER (WHERE e.status = 'stopped'),0) AS seconds,
      coalesce(sum(e.effective_work_duration_seconds) FILTER (WHERE e.status='stopped' AND e.work_mode='onsite'),0) AS onsite,
      coalesce(sum(e.effective_work_duration_seconds) FILTER (WHERE e.status='stopped' AND e.work_mode='online'),0) AS online,
      coalesce(sum(e.effective_work_duration_seconds) FILTER (WHERE e.status='stopped' AND e.work_mode IS NULL),0) AS unspecified,
      bool_or(e.status = 'started') AS running, count(*) AS source_count
    FROM taptime_server.read_effective_time_entry_export_v6(requested_organization_id,requested_from_inclusive,requested_to_exclusive,
      taptime_server.maximum_time_entry_export_rows_v1()+1) e
    GROUP BY e.organization_id,e.employee_membership_id,e.employee_display_name
  )
  SELECT t.organization_id,t.employee_membership_id,t.employee_display_name,m.personnel_number,
    to_char(requested_from_inclusive AT TIME ZONE 'Europe/Berlin','MM.YYYY'),t.seconds,o.work_wage_type,t.running,t.source_count,t.onsite,t.online,t.unspecified
  FROM totals t JOIN taptime_server.memberships m ON m.organization_id=t.organization_id AND m.id=t.employee_membership_id
    JOIN taptime_server.organizations o ON o.id=t.organization_id
  ORDER BY t.employee_display_name COLLATE "C",t.employee_membership_id;
END
$export$;
ALTER FUNCTION taptime_server.read_effective_time_entry_export_v7(uuid,timestamptz,timestamptz) OWNER TO taptime_payroll_owner;
REVOKE ALL ON FUNCTION taptime_server.read_effective_time_entry_export_v7(uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_effective_time_entry_export_v7(uuid,timestamptz,timestamptz) TO taptime_time_exporter;


CREATE FUNCTION taptime_server.append_time_entry_export_audit_v6(
  requested_audit_id uuid,
  requested_organization_id uuid,
  requested_actor_user_id uuid,
  requested_correlation_id text,
  requested_from_inclusive timestamptz,
  requested_to_exclusive timestamptz,
  requested_row_count integer,
  requested_byte_count integer,
  requested_sha256 text
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
AS $audit$
BEGIN
  IF pg_catalog.current_setting('role', true) <> 'taptime_time_exporter'
    OR requested_audit_id IS NULL
    OR requested_actor_user_id IS DISTINCT FROM NULLIF(
      pg_catalog.current_setting('app.user_id', true), ''
    )::uuid
    OR NOT taptime_server.has_current_time_export_authority(requested_organization_id)
    OR requested_correlation_id COLLATE "C"
       !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR requested_from_inclusive IS NULL OR requested_to_exclusive IS NULL
    OR requested_correlation_id IS NULL OR requested_row_count IS NULL OR requested_byte_count IS NULL OR requested_sha256 IS NULL
    OR requested_to_exclusive <= requested_from_inclusive
    OR requested_to_exclusive - requested_from_inclusive > taptime_server.maximum_calendar_month_range()
    OR requested_row_count NOT BETWEEN 0 AND taptime_server.maximum_time_entry_export_rows_v1()
    OR requested_byte_count NOT BETWEEN 1 AND taptime_server.maximum_time_entry_export_bytes_v1()
    OR requested_sha256 COLLATE "C" !~ '^[0-9a-f]{64}$'
  THEN
    RAISE EXCEPTION 'Time export v6 audit capability rejected' USING ERRCODE = '42501';
  END IF;

  INSERT INTO taptime_server.audit_events (
    id, organization_id, actor_user_id, event_type, entity_type, entity_id,
    occurred_at, correlation_id, payload
  ) VALUES (
    requested_audit_id, requested_organization_id, requested_actor_user_id,
    'TimeEntryExportGenerated', 'TimeEntryExport', requested_audit_id,
    pg_catalog.transaction_timestamp(), requested_correlation_id,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 6,
      'fromInclusive', requested_from_inclusive,
      'toExclusive', requested_to_exclusive,
      'rowCount', requested_row_count,
      'byteCount', requested_byte_count,
      'sha256', requested_sha256
    )
  );
END
$audit$;
ALTER FUNCTION taptime_server.append_time_entry_export_audit_v6(uuid,uuid,uuid,text,timestamptz,timestamptz,integer,integer,text) OWNER TO taptime_payroll_owner;
REVOKE ALL ON FUNCTION taptime_server.append_time_entry_export_audit_v6(uuid,uuid,uuid,text,timestamptz,timestamptz,integer,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.append_time_entry_export_audit_v6(uuid,uuid,uuid,text,timestamptz,timestamptz,integer,integer,text) TO taptime_time_exporter;

CREATE FUNCTION taptime_server.append_time_entry_export_audit_v7(
  requested_audit_id uuid,
  requested_organization_id uuid,
  requested_actor_user_id uuid,
  requested_correlation_id text,
  requested_from_inclusive timestamptz,
  requested_to_exclusive timestamptz,
  requested_row_count integer,
  requested_byte_count integer,
  requested_sha256 text
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
AS $audit$
BEGIN
  IF pg_catalog.current_setting('role', true) <> 'taptime_time_exporter'
    OR requested_audit_id IS NULL
    OR requested_actor_user_id IS DISTINCT FROM NULLIF(
      pg_catalog.current_setting('app.user_id', true), ''
    )::uuid
    OR NOT taptime_server.has_current_time_export_authority(requested_organization_id)
    OR requested_correlation_id COLLATE "C"
       !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR requested_from_inclusive IS NULL OR requested_to_exclusive IS NULL
    OR requested_correlation_id IS NULL OR requested_row_count IS NULL OR requested_byte_count IS NULL OR requested_sha256 IS NULL
    OR requested_to_exclusive <= requested_from_inclusive
    OR requested_to_exclusive - requested_from_inclusive > taptime_server.maximum_calendar_month_range()
    OR requested_row_count NOT BETWEEN 0 AND taptime_server.maximum_time_entry_export_rows_v1()
    OR requested_byte_count NOT BETWEEN 1 AND taptime_server.maximum_time_entry_export_bytes_v1()
    OR requested_sha256 COLLATE "C" !~ '^[0-9a-f]{64}$'
  THEN
    RAISE EXCEPTION 'Time export v7 audit capability rejected' USING ERRCODE = '42501';
  END IF;

  INSERT INTO taptime_server.audit_events (
    id, organization_id, actor_user_id, event_type, entity_type, entity_id,
    occurred_at, correlation_id, payload
  ) VALUES (
    requested_audit_id, requested_organization_id, requested_actor_user_id,
    'TimeEntryExportGenerated', 'TimeEntryExport', requested_audit_id,
    pg_catalog.transaction_timestamp(), requested_correlation_id,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 7,
      'fromInclusive', requested_from_inclusive,
      'toExclusive', requested_to_exclusive,
      'rowCount', requested_row_count,
      'byteCount', requested_byte_count,
      'sha256', requested_sha256
    )
  );
END
$audit$;
ALTER FUNCTION taptime_server.append_time_entry_export_audit_v7(uuid,uuid,uuid,text,timestamptz,timestamptz,integer,integer,text) OWNER TO taptime_payroll_owner;
REVOKE ALL ON FUNCTION taptime_server.append_time_entry_export_audit_v7(uuid,uuid,uuid,text,timestamptz,timestamptz,integer,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.append_time_entry_export_audit_v7(uuid,uuid,uuid,text,timestamptz,timestamptz,integer,integer,text) TO taptime_time_exporter;

-- Only decorate rows already authorized by a versioned scoped reader.
CREATE FUNCTION taptime_server.visible_work_mode_fields_v1(record_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN o.work_mode_enabled THEN jsonb_build_object('workMode',
    taptime_server.effective_work_mode_v1(o.id,record_id)) ELSE '{}'::jsonb END
  FROM taptime_server.organizations o
  WHERE o.id=nullif(current_setting('app.organization_id',true),'')::uuid
$$;
ALTER FUNCTION taptime_server.visible_work_mode_fields_v1(uuid) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.visible_work_mode_fields_v1(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.visible_work_mode_fields_v1(uuid) TO taptime_membership_management_function_owner;

CREATE FUNCTION taptime_server.read_time_record_details_v2(requested_ids uuid[])
RETURNS TABLE(time_record_id uuid, details jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT p.time_record_id,p.details || taptime_server.visible_work_mode_fields_v1(p.time_record_id)
  FROM taptime_server.read_time_record_details_v1($1) WITH ORDINALITY p ORDER BY p.ordinality
$$;
ALTER FUNCTION taptime_server.read_time_record_details_v2(uuid[]) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_time_record_details_v2(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_time_record_details_v2(uuid[]) TO taptime_mobile_own_time_reader,taptime_time_review_reader;

CREATE FUNCTION taptime_server.read_time_record_calendar_v2(requested_ids uuid[])
RETURNS TABLE(time_record_id uuid, details jsonb, calendar jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT p.time_record_id,p.details || taptime_server.visible_work_mode_fields_v1(p.time_record_id),p.calendar
  FROM taptime_server.read_time_record_calendar_v1($1) WITH ORDINALITY p ORDER BY p.ordinality
$$;
ALTER FUNCTION taptime_server.read_time_record_calendar_v2(uuid[]) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_time_record_calendar_v2(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_time_record_calendar_v2(uuid[]) TO taptime_mobile_own_time_reader;

CREATE FUNCTION taptime_server.read_managed_person_time_v3(target_membership_id uuid,
  from_inclusive timestamptz,
  to_exclusive timestamptz,
  after_started_at timestamptz,
  after_time_record_id uuid,
  requested_limit integer
)
RETURNS TABLE (
  row_kind text, time_record_id uuid, source text, target_type text,
  target_display_name text, status text, started_at timestamptz, stopped_at timestamptz,
  started_via text, stopped_via text, window_started_at timestamptz, window_ended_at timestamptz,
  can_manage_time boolean, details jsonb, calendar jsonb
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT p.row_kind,p.time_record_id,p.source,p.target_type,p.target_display_name,p.status,p.started_at,p.stopped_at,p.started_via,p.stopped_via,p.window_started_at,p.window_ended_at,p.can_manage_time,p.details || taptime_server.visible_work_mode_fields_v1(p.time_record_id),p.calendar
  FROM taptime_server.read_managed_person_time_v2($1,$2,$3,$4,$5,$6) WITH ORDINALITY p ORDER BY p.ordinality
$$;
ALTER FUNCTION taptime_server.read_managed_person_time_v3(uuid,timestamptz,timestamptz,timestamptz,uuid,integer) OWNER TO taptime_membership_management_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_managed_person_time_v3(uuid,timestamptz,timestamptz,timestamptz,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_managed_person_time_v3(uuid,timestamptz,timestamptz,timestamptz,uuid,integer) TO taptime_membership_manager;

CREATE FUNCTION taptime_server.read_review_days_v3(requested_ids uuid[], after_review_id uuid, after_kind integer,
  after_started_at timestamptz, after_record_id uuid, requested_limit integer
)
RETURNS TABLE (
  review_item_id uuid, row_kind integer, window_started_at timestamptz, window_ended_at timestamptz,
  time_record_id uuid, target_display_name text, started_at timestamptz, stopped_at timestamptz,
  cursor_started_at text, cursor_record_id uuid, work_mode_fields jsonb
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT p.review_item_id,p.row_kind,p.window_started_at,p.window_ended_at,p.time_record_id,p.target_display_name,p.started_at,p.stopped_at,p.cursor_started_at,p.cursor_record_id,taptime_server.visible_work_mode_fields_v1(p.time_record_id)
  FROM taptime_server.read_review_days_v2($1,$2,$3,$4,$5,$6) WITH ORDINALITY p ORDER BY p.ordinality
$$;
ALTER FUNCTION taptime_server.read_review_days_v3(uuid[],uuid,integer,timestamptz,uuid,integer) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_review_days_v3(uuid[],uuid,integer,timestamptz,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_review_days_v3(uuid[],uuid,integer,timestamptz,uuid,integer) TO taptime_time_review_reader;

CREATE FUNCTION taptime_server.read_customer_person_days_v2(
  from_inclusive timestamptz, to_exclusive timestamptz,
  requested_customer_id uuid, requested_membership_id uuid
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE
  org uuid := nullif(current_setting('app.organization_id',true),'')::uuid;
  actor uuid := nullif(current_setting('app.membership_id',true),'')::uuid;
  customer_detail jsonb;
  person taptime_server.memberships%ROWTYPE;
  result jsonb;
BEGIN
  -- This existing entry point checks the live actor, tenant, role, Berlin month,
  -- and current/latest customer location. D-097 deliberately includes work by
  -- people from other home locations at a customer in the manager's scope.
  customer_detail := taptime_server.read_customer_hours_detail_v1(
    from_inclusive,to_exclusive,requested_customer_id,NULL,NULL,1);
  IF customer_detail->>'status'='not_found' THEN RETURN customer_detail; END IF;

  SELECT * INTO person FROM taptime_server.memberships m
    WHERE m.organization_id=org AND m.id=requested_membership_id;
  IF person.id IS NULL OR (customer_detail->>'scope'='self' AND person.id IS DISTINCT FROM actor) THEN
    RETURN jsonb_build_object('status','not_found');
  END IF;

  -- A month switch may be empty, but it must not become a directory of people
  -- who have never appeared at this customer. Own days need no prior entry.
  IF person.id<>actor AND NOT EXISTS (
    SELECT 1 FROM taptime_server.effective_time_records_v2 r
    WHERE r.organization_id=org AND r.user_id=person.user_id
      AND r.target_type='customer' AND r.target_id=requested_customer_id
  ) THEN RETURN jsonb_build_object('status','not_found'); END IF;

  IF NOT (SELECT coalesce(o.work_mode_enabled,false) FROM taptime_server.organizations o WHERE o.id=org) THEN
    RETURN taptime_server.read_customer_person_days_v1(from_inclusive,to_exclusive,requested_customer_id,requested_membership_id);
  END IF;
  WITH records AS MATERIALIZED (
    SELECT taptime_server.effective_work_mode_v1(org,record.time_record_id) AS mode,record.effective_started_at,record.effective_stopped_at,duration.work_seconds
    FROM taptime_server.effective_time_records_v2 record
    CROSS JOIN LATERAL taptime_server.time_record_duration_v1(record.organization_id,
      record.canonical_time_entry_id,record.effective_started_at,record.effective_stopped_at) duration
    WHERE record.organization_id=org AND record.user_id=person.user_id
      AND record.target_type='customer' AND record.target_id=requested_customer_id
      AND record.effective_started_at>=from_inclusive AND record.effective_started_at<to_exclusive
  ), days AS (
    SELECT (effective_started_at AT TIME ZONE 'Europe/Berlin')::date AS date,
      array_agg(DISTINCT mode ORDER BY mode) AS modes,sum(work_seconds)::bigint AS seconds,bool_or(effective_stopped_at IS NULL) AS running
    FROM records GROUP BY 1
  )
  SELECT jsonb_build_object(
    'version','customer-hours.person-days.v2','asOf',customer_detail->'asOf',
    'customer',jsonb_build_object('customerId',requested_customer_id,'displayName',customer_detail->'customer'->'displayName'),
    'person',jsonb_build_object('membershipId',person.id,
      'displayName',coalesce(nullif(person.display_name,''),CASE person.role WHEN 'administrator' THEN 'Administrator' WHEN 'standortleitung' THEN 'Standortleitung' ELSE 'Mitarbeiter' END),
      'workDurationSeconds',coalesce(sum(days.seconds),0)::bigint,'running',coalesce(bool_or(days.running),false)),
    'days',coalesce(jsonb_agg(jsonb_build_object('workModes',days.modes,'date',days.date,'workDurationSeconds',days.seconds,'running',days.running) ORDER BY days.date) FILTER (WHERE days.date IS NOT NULL),'[]'::jsonb)
  ) INTO result FROM days;
  RETURN result;
END
$function$;
ALTER FUNCTION taptime_server.read_customer_person_days_v2(timestamptz,timestamptz,uuid,uuid) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_customer_person_days_v2(timestamptz,timestamptz,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_customer_person_days_v2(timestamptz,timestamptz,uuid,uuid) TO taptime_mobile_own_time_reader;

CREATE FUNCTION taptime_server.read_customer_hours_detail_v2(timestamptz,timestamptz,uuid,text,uuid,integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE detail jsonb; person_days jsonb;
BEGIN
  detail := taptime_server.read_customer_hours_detail_v1($1,$2,$3,$4,$5,$6);
  IF detail->>'scope' = 'self' THEN
    person_days := taptime_server.read_customer_person_days_v2($1,$2,$3,nullif(current_setting('app.membership_id',true),'')::uuid);
    IF person_days->>'version'='customer-hours.person-days.v2' THEN
      RETURN detail || jsonb_build_object('version','customer-hours.detail.v2','days',person_days->'days');
    END IF;
  END IF;
  RETURN detail;
END $$;
ALTER FUNCTION taptime_server.read_customer_hours_detail_v2(timestamptz,timestamptz,uuid,text,uuid,integer) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_customer_hours_detail_v2(timestamptz,timestamptz,uuid,text,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_customer_hours_detail_v2(timestamptz,timestamptz,uuid,text,uuid,integer) TO taptime_mobile_own_time_reader;
