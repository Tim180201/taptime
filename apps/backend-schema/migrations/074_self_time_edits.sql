-- D-172. All write contracts use the same Berlin calendar and retain their receipts.
CREATE FUNCTION taptime_server.time_edit_now_v1() RETURNS timestamptz
LANGUAGE sql STABLE SET search_path=pg_catalog AS $month$
  SELECT transaction_timestamp()
$month$;

ALTER FUNCTION taptime_server.time_edit_now_v1() OWNER TO taptime_time_review_write_function_owner;
REVOKE ALL ON FUNCTION taptime_server.time_edit_now_v1() FROM PUBLIC;

CREATE FUNCTION taptime_server.time_edit_in_month_v1(instant timestamptz) RETURNS boolean
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $month$
  SELECT date_trunc('month',instant AT TIME ZONE 'Europe/Berlin') = date_trunc('month',taptime_server.time_edit_now_v1() AT TIME ZONE 'Europe/Berlin')
$month$;

ALTER FUNCTION taptime_server.time_edit_in_month_v1(timestamptz) OWNER TO taptime_time_review_write_function_owner;
REVOKE ALL ON FUNCTION taptime_server.time_edit_in_month_v1(timestamptz) FROM PUBLIC;

CREATE FUNCTION taptime_server.person_has_pending_restore_v1(org uuid, person uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $pending$
  SELECT EXISTS(SELECT FROM taptime_server.restore_recovery_evidence e
    WHERE e.organization_id=org AND e.user_id=person AND NOT EXISTS (
      SELECT FROM taptime_server.restore_recovery_resolutions r WHERE r.organization_id=e.organization_id AND r.evidence_id=e.id))
$pending$;

ALTER FUNCTION taptime_server.person_has_pending_restore_v1(uuid,uuid) OWNER TO taptime_time_review_write_function_owner;
REVOKE ALL ON FUNCTION taptime_server.person_has_pending_restore_v1(uuid,uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION taptime_server.backfill_time_record_v2(request jsonb)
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
  older_own boolean;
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
  older_own := actor_user=target_user AND NOT taptime_server.time_edit_in_month_v1(start_at);
  IF older_own AND actor_role<>'administrator' THEN
    RETURN jsonb_build_object('status','outside_window');
  END IF;
  IF actor_user=target_user AND (taptime_server.person_has_pending_restore_v1(org,target_user)
    OR taptime_server.has_open_time_review_in_interval_v1(org,target_user,start_at,stop_at)) THEN
    RETURN jsonb_build_object('status','review_open');
  END IF;
  IF char_length(reason) > 500 THEN
    RETURN jsonb_build_object('status','reason_required');
  END IF;
  IF reason IS NULL OR reason !~ U&'[^\0001-\0020\007f-\00a0\1680\2000-\200f\2028-\202f\205f\2060-\206f\3000\feff]' THEN
    IF older_own OR (actor_role='standortleitung' AND actor_user IS DISTINCT FROM target_user) THEN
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

CREATE OR REPLACE FUNCTION taptime_server.backfill_time_record_v1(request jsonb) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $backfill$
  SELECT taptime_server.backfill_time_record_v2(request)
$backfill$;

ALTER TABLE taptime_server.time_record_revisions DROP CONSTRAINT time_record_revisions_canonical_fk,
  ADD CONSTRAINT time_record_revisions_canonical_fk FOREIGN KEY (organization_id,user_id,canonical_time_entry_id)
  REFERENCES taptime_server.time_entries(organization_id,user_id,id);

CREATE OR REPLACE FUNCTION taptime_server.enforce_time_record_revision_chain_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $revision$
DECLARE
  previous_revision taptime_server.time_record_revisions%ROWTYPE;
BEGIN
  IF NEW.revision_number = 1 THEN
    IF EXISTS (
      SELECT 1 FROM taptime_server.time_record_revisions AS revision
      WHERE revision.organization_id = NEW.organization_id
        AND revision.time_record_id = NEW.time_record_id
    ) THEN
      RAISE EXCEPTION 'Time-record revision chain must start once' USING ERRCODE = '23514';
    END IF;
  ELSE
    SELECT revision.* INTO previous_revision
    FROM taptime_server.time_record_revisions AS revision
    WHERE revision.organization_id = NEW.organization_id
      AND revision.time_record_id = NEW.time_record_id
      AND revision.revision_number = NEW.revision_number - 1;
    IF NOT FOUND
      OR previous_revision.user_id <> NEW.user_id
      OR previous_revision.canonical_time_entry_id IS DISTINCT FROM NEW.canonical_time_entry_id
    THEN
      RAISE EXCEPTION 'Time-record revision chain is not contiguous' USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Adjudication can append revisions outside the calendar commands. Enforce D-172
  -- at the shared append too. The caller holds the person lock and checks authority.
  IF current_setting('role',true)='taptime_time_review_writer'
    AND NEW.actor_user_id=NEW.user_id AND current_setting('app.membership_role',true)='standortleitung' THEN
    IF NOT taptime_server.time_edit_in_month_v1(NEW.effective_started_at)
      OR (previous_revision.effective_started_at IS NOT NULL AND
          NOT taptime_server.time_edit_in_month_v1(previous_revision.effective_started_at))
      OR (NEW.revision_number=1 AND NEW.canonical_time_entry_id IS NOT NULL AND EXISTS (
        SELECT FROM taptime_server.time_entries e WHERE e.organization_id=NEW.organization_id
          AND e.id=NEW.canonical_time_entry_id AND NOT taptime_server.time_edit_in_month_v1(e.started_at))) THEN
      RAISE EXCEPTION 'Self time outside current month' USING ERRCODE='TT147';
    END IF;
  END IF;

  IF NEW.canonical_time_entry_id IS NULL AND NEW.revision_number = 1 AND NEW.base_row_version <> 0 THEN
    RAISE EXCEPTION 'Recovered time record must begin at base row version zero'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$revision$;

CREATE OR REPLACE VIEW taptime_server.effective_time_records_v1
WITH (security_invoker = true) AS
SELECT entry.organization_id AS organization_id,
       entry.id AS time_record_id,
       entry.id AS canonical_time_entry_id,
       entry.user_id AS user_id,
       entry.target_type AS target_type,
       entry.target_customer_id AS target_customer_id,
       entry.status AS status,
       entry.started_at AS effective_started_at,
       entry.stopped_at AS effective_stopped_at,
       entry.row_version AS base_row_version,
       0::bigint AS effective_revision_number,
       'canonical'::text AS source
FROM taptime_server.time_entries entry
WHERE NOT EXISTS (SELECT 1 FROM taptime_server.time_record_revisions revision
  WHERE revision.organization_id=entry.organization_id AND revision.time_record_id=entry.id)
  AND NOT EXISTS (SELECT 1 FROM taptime_server.time_record_voids void
    WHERE void.organization_id=entry.organization_id AND void.time_record_id=entry.id)
UNION ALL
SELECT entry.organization_id AS organization_id,
       entry.id AS time_record_id,
       entry.id AS canonical_time_entry_id,
       entry.user_id AS user_id,
       revision.target_type AS target_type,
       revision.target_customer_id AS target_customer_id,
       entry.status AS status,
       revision.effective_started_at AS effective_started_at,
       CASE WHEN entry.status='started' THEN NULL ELSE revision.effective_stopped_at END AS effective_stopped_at,
       entry.row_version AS base_row_version,
       revision.revision_number AS effective_revision_number,
       'canonical'::text AS source
FROM taptime_server.time_record_revisions revision
JOIN taptime_server.time_entries entry ON entry.organization_id=revision.organization_id AND entry.id=revision.time_record_id
WHERE NOT EXISTS (SELECT 1 FROM taptime_server.time_record_revisions newer
  WHERE newer.organization_id=revision.organization_id AND newer.time_record_id=revision.time_record_id
    AND newer.revision_number>revision.revision_number)
  AND NOT EXISTS (SELECT 1 FROM taptime_server.time_record_voids void
    WHERE void.organization_id=entry.organization_id AND void.time_record_id=entry.id)
UNION ALL
SELECT revision.organization_id AS organization_id,
       revision.time_record_id AS time_record_id,
       NULL::uuid AS canonical_time_entry_id,
       revision.user_id AS user_id,
       revision.target_type AS target_type,
       revision.target_customer_id AS target_customer_id,
       'stopped'::text AS status,
       revision.effective_started_at AS effective_started_at,
       revision.effective_stopped_at AS effective_stopped_at,
       0::bigint AS base_row_version,
       revision.revision_number AS effective_revision_number,
       'recovered'::text AS source
FROM taptime_server.time_record_revisions revision
WHERE revision.canonical_time_entry_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM taptime_server.time_record_revisions newer
  WHERE newer.organization_id=revision.organization_id AND newer.time_record_id=revision.time_record_id
    AND newer.revision_number>revision.revision_number)
  AND NOT EXISTS (SELECT 1 FROM taptime_server.time_record_voids void
    WHERE void.organization_id=revision.organization_id AND void.time_record_id=revision.time_record_id);

CREATE OR REPLACE VIEW taptime_server.effective_time_records_v2
WITH (security_barrier = true) AS
SELECT entry.organization_id AS organization_id,
       entry.id AS time_record_id,
       entry.id AS canonical_time_entry_id,
       entry.user_id AS user_id,
       entry.target_type AS target_type,
       entry.target_customer_id AS target_id,
       entry.started_at AS effective_started_at,
       entry.stopped_at AS effective_stopped_at,
       entry.status AS status,
       entry.row_version AS base_row_version,
       0::bigint AS effective_revision_number,
       'canonical'::text AS source,
       COALESCE(entry.started_via,'nfc'::text) AS started_via,
       CASE WHEN entry.status='started' THEN NULL::text ELSE COALESCE(entry.stopped_via,'nfc'::text) END AS stopped_via
FROM taptime_server.time_entries entry
WHERE NOT EXISTS (SELECT 1 FROM taptime_server.time_record_revisions revision
  WHERE revision.organization_id=entry.organization_id AND revision.time_record_id=entry.id)
  AND NOT EXISTS (SELECT 1 FROM taptime_server.time_record_voids void
    WHERE void.organization_id=entry.organization_id AND void.time_record_id=entry.id)
UNION ALL
SELECT entry.organization_id AS organization_id,
       entry.id AS time_record_id,
       entry.id AS canonical_time_entry_id,
       entry.user_id AS user_id,
       revision.target_type AS target_type,
       revision.target_customer_id AS target_id,
       revision.effective_started_at AS effective_started_at,
       CASE WHEN entry.status='started' THEN NULL ELSE revision.effective_stopped_at END AS effective_stopped_at,
       entry.status AS status,
       entry.row_version AS base_row_version,
       revision.revision_number AS effective_revision_number,
       'canonical'::text AS source,
       COALESCE(entry.started_via,'nfc'::text) AS started_via,
       CASE WHEN entry.status='started' THEN NULL::text ELSE COALESCE(entry.stopped_via,'nfc'::text) END AS stopped_via
FROM taptime_server.time_record_revisions revision
JOIN taptime_server.time_entries entry ON entry.organization_id=revision.organization_id AND entry.id=revision.time_record_id
WHERE NOT EXISTS (SELECT 1 FROM taptime_server.time_record_revisions newer
  WHERE newer.organization_id=revision.organization_id AND newer.time_record_id=revision.time_record_id
    AND newer.revision_number>revision.revision_number)
  AND NOT EXISTS (SELECT 1 FROM taptime_server.time_record_voids void
    WHERE void.organization_id=entry.organization_id AND void.time_record_id=entry.id)
UNION ALL
SELECT revision.organization_id AS organization_id,
       revision.time_record_id AS time_record_id,
       NULL::uuid AS canonical_time_entry_id,
       revision.user_id AS user_id,
       revision.target_type AS target_type,
       revision.target_customer_id AS target_id,
       revision.effective_started_at AS effective_started_at,
       revision.effective_stopped_at AS effective_stopped_at,
       'stopped'::text AS status,
       0::bigint AS base_row_version,
       revision.revision_number AS effective_revision_number,
       'recovered'::text AS source,
       NULL::text AS started_via,
       NULL::text AS stopped_via
FROM taptime_server.time_record_revisions revision
WHERE revision.canonical_time_entry_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM taptime_server.time_record_revisions newer
  WHERE newer.organization_id=revision.organization_id AND newer.time_record_id=revision.time_record_id
    AND newer.revision_number>revision.revision_number)
  AND NOT EXISTS (SELECT 1 FROM taptime_server.time_record_voids void
    WHERE void.organization_id=revision.organization_id AND void.time_record_id=revision.time_record_id);

CREATE OR REPLACE FUNCTION taptime_server.apply_time_correction_v1(requested_organization_id uuid, requested_actor_user_id uuid, requested_membership_id uuid, requested_command_id uuid, requested_request_hash text, requested_time_record_id uuid, requested_expected_base_row_version bigint, requested_expected_revision_number bigint, requested_started_at timestamp with time zone, requested_stopped_at timestamp with time zone, requested_reason text, requested_mode text, requested_target_type text, requested_target_id uuid, resolving_restore boolean)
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
  target_member uuid;
  older_own boolean;
  changed_target boolean;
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

  IF requested_organization_id IS DISTINCT FROM nullif(current_setting('app.organization_id',true),'')::uuid
    OR requested_actor_user_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid
    OR requested_membership_id IS DISTINCT FROM nullif(current_setting('app.membership_id',true),'')::uuid THEN
    RETURN QUERY SELECT 'authority_rejected'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
    RETURN;
  END IF;

  SELECT candidate.* INTO record
  FROM taptime_server.effective_time_records_v1 AS candidate
  WHERE candidate.organization_id = requested_organization_id
    AND candidate.time_record_id = requested_time_record_id;
  IF NOT FOUND THEN
    SELECT v.user_id INTO record.user_id FROM taptime_server.time_record_voids v
    WHERE v.organization_id=requested_organization_id AND v.time_record_id=requested_time_record_id;
  END IF;
  IF record.user_id IS NULL THEN
    -- Employees get the same response for an unknown record and another person's record.
    RETURN QUERY SELECT CASE WHEN current_setting('app.membership_role',true)='employee'
      THEN 'authority_rejected'::text ELSE 'not_adjustable'::text END, NULL::uuid, NULL::bigint,
      NULL::timestamptz, NULL::timestamptz, false;
    RETURN;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    requested_organization_id::text || chr(31) || record.user_id::text, 0
  ));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    requested_organization_id::text || chr(30) || requested_command_id::text, 0
  ));

  IF NOT taptime_server.has_time_void_authority_v1(requested_organization_id,record.user_id) THEN
    RETURN QUERY SELECT 'authority_rejected'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
    RETURN;
  END IF;
  SELECT membership.role INTO actor_role FROM taptime_server.memberships AS membership
  WHERE membership.organization_id = requested_organization_id
    AND membership.user_id = requested_actor_user_id
    AND membership.id = requested_membership_id
    AND membership.role = current_setting('app.membership_role',true)
    AND membership.role IN ('employee','administrator','standortleitung')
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
    IF receipt.actor_membership_id IS DISTINCT FROM requested_membership_id OR receipt.command_type <> 'correction' OR receipt.request_hash <> requested_request_hash THEN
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
  older_own := record.user_id=requested_actor_user_id AND
    (NOT taptime_server.time_edit_in_month_v1(record.effective_started_at)
     OR NOT taptime_server.time_edit_in_month_v1(requested_started_at));
  IF older_own AND actor_role<>'administrator' THEN
    RETURN QUERY SELECT 'outside_window'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
    RETURN;
  END IF;
  changed_target := requested_target_id IS NOT NULL AND
    (requested_target_type,requested_target_id) IS DISTINCT FROM (record.target_type,record.target_customer_id);
  IF (requested_target_type IS NULL) <> (requested_target_id IS NULL) THEN
    RETURN QUERY SELECT 'not_adjustable'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
    RETURN;
  END IF;
  IF changed_target AND record.user_id<>requested_actor_user_id THEN
    RETURN QUERY SELECT 'authority_rejected'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
    RETURN;
  END IF;
  IF changed_target THEN
    SELECT id INTO target_member FROM taptime_server.memberships
      WHERE organization_id=requested_organization_id AND user_id=record.user_id;
    IF NOT taptime_server.membership_may_choose_time_target_v1(requested_organization_id,target_member,requested_target_type,requested_target_id)
      OR NOT EXISTS (SELECT FROM taptime_server.work_targets t WHERE t.organization_id=requested_organization_id
        AND t.target_type=requested_target_type AND t.target_id=requested_target_id AND t.active) THEN
      RETURN QUERY SELECT 'authority_rejected'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
      RETURN;
    END IF;
  END IF;
  IF NOT resolving_restore AND record.user_id=requested_actor_user_id AND (taptime_server.person_has_pending_restore_v1(requested_organization_id,record.user_id)
    OR taptime_server.has_open_time_review_in_interval_v1(requested_organization_id,record.user_id,record.effective_started_at,record.effective_stopped_at)
    OR taptime_server.has_open_time_review_in_interval_v1(requested_organization_id,record.user_id,requested_started_at,requested_stopped_at)) THEN
    RETURN QUERY SELECT 'review_open'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
    RETURN;
  END IF;
  IF record.user_id=requested_actor_user_id AND EXISTS (SELECT FROM taptime_server.effective_time_records_v2 r WHERE r.organization_id=requested_organization_id
    AND r.user_id=record.user_id AND r.time_record_id<>requested_time_record_id AND r.effective_started_at<requested_stopped_at
    AND (r.effective_stopped_at IS NULL OR r.effective_stopped_at>requested_started_at)) THEN
    RETURN QUERY SELECT 'overlap'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
    RETURN;
  END IF;
  -- Ownership is determined from the loaded record, after authority and receipt checks.
  IF char_length(requested_reason) > 500 THEN
    RETURN QUERY SELECT 'reason_required'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
    RETURN;
  END IF;
  IF requested_reason IS NULL OR requested_reason !~ U&'[^\0001-\0020\007f-\00a0\1680\2000-\200f\2028-\202f\205f\2060-\206f\3000\feff]' THEN
    IF older_own OR (record.user_id<>requested_actor_user_id AND (actor_role='standortleitung' OR requested_mode IS NOT NULL)) THEN
      RETURN QUERY SELECT 'reason_required'::text,NULL::uuid,NULL::bigint,NULL::timestamptz,NULL::timestamptz,false;
      RETURN;
    END IF;
    requested_reason := CASE WHEN record.user_id=requested_actor_user_id THEN 'Selbst geändert' ELSE 'Kein Grund angegeben' END;
  END IF;


  IF NOT changed_target AND record.effective_started_at = requested_started_at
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
    record.canonical_time_entry_id, record.user_id, coalesce(requested_target_type,record.target_type),
    coalesce(requested_target_id,record.target_customer_id), requested_started_at, requested_stopped_at,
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

ALTER FUNCTION taptime_server.apply_time_correction_v1(uuid,uuid,uuid,uuid,text,uuid,bigint,bigint,timestamptz,timestamptz,text,text,text,uuid,boolean) OWNER TO taptime_time_review_write_function_owner;
REVOKE ALL ON FUNCTION taptime_server.apply_time_correction_v1(uuid,uuid,uuid,uuid,text,uuid,bigint,bigint,timestamptz,timestamptz,text,text,text,uuid,boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION taptime_server.correct_time_record_v1(requested_organization_id uuid, requested_actor_user_id uuid, requested_membership_id uuid, requested_command_id uuid, requested_request_hash text, requested_time_record_id uuid, requested_expected_base_row_version bigint, requested_expected_revision_number bigint, requested_started_at timestamp with time zone, requested_stopped_at timestamp with time zone, requested_reason text)
 RETURNS TABLE(result_status text, time_record_id uuid, revision_number bigint, effective_started_at timestamp with time zone, effective_stopped_at timestamp with time zone, idempotent_retry boolean)
 LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $correct$
  SELECT * FROM taptime_server.apply_time_correction_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NULL,NULL,NULL,false)
$correct$;

CREATE OR REPLACE FUNCTION taptime_server.correct_time_record_v2(requested_organization_id uuid, requested_actor_user_id uuid, requested_membership_id uuid, requested_command_id uuid, requested_request_hash text, requested_time_record_id uuid, requested_expected_base_row_version bigint, requested_expected_revision_number bigint, requested_started_at timestamp with time zone, requested_stopped_at timestamp with time zone, requested_reason text, requested_mode text)
 RETURNS TABLE(result_status text, time_record_id uuid, revision_number bigint, effective_started_at timestamp with time zone, effective_stopped_at timestamp with time zone, idempotent_retry boolean)
 LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $correct$
  SELECT * FROM taptime_server.apply_time_correction_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NULL,NULL,false)
$correct$;

CREATE OR REPLACE FUNCTION taptime_server.correct_time_record_v3(requested_organization_id uuid, requested_actor_user_id uuid, requested_membership_id uuid, requested_command_id uuid, requested_request_hash text, requested_time_record_id uuid, requested_expected_base_row_version bigint, requested_expected_revision_number bigint, requested_started_at timestamp with time zone, requested_stopped_at timestamp with time zone, requested_reason text, requested_mode text, requested_target_type text, requested_target_id uuid)
 RETURNS TABLE(result_status text, time_record_id uuid, revision_number bigint, effective_started_at timestamp with time zone, effective_stopped_at timestamp with time zone, idempotent_retry boolean)
 LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $correct$
  SELECT * FROM taptime_server.apply_time_correction_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,false)
$correct$;

ALTER FUNCTION taptime_server.correct_time_record_v3(uuid,uuid,uuid,uuid,text,uuid,bigint,bigint,timestamptz,timestamptz,text,text,text,uuid) OWNER TO taptime_time_review_write_function_owner;
REVOKE ALL ON FUNCTION taptime_server.correct_time_record_v3(uuid,uuid,uuid,uuid,text,uuid,bigint,bigint,timestamptz,timestamptz,text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.correct_time_record_v3(uuid,uuid,uuid,uuid,text,uuid,bigint,bigint,timestamptz,timestamptz,text,text,text,uuid) TO taptime_time_review_writer;

CREATE OR REPLACE FUNCTION taptime_server.adjudicate_time_review_items_v1(
  requested_organization_id uuid,
  requested_actor_user_id uuid,
  requested_membership_id uuid,
  requested_command_id uuid,
  requested_request_hash text,
  requested_review_item_ids uuid[],
  requested_resolution text,
  requested_time_record_id uuid,
  requested_expected_base_row_version bigint,
  requested_expected_revision_number bigint,
  requested_started_at timestamptz,
  requested_stopped_at timestamptz,
  requested_reason text
)
RETURNS TABLE (
  result_status text,
  resolution text,
  adjudicated_review_item_ids uuid[],
  time_record_id uuid,
  revision_number bigint,
  idempotent_retry boolean
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
AS $adjudication$
DECLARE
  skipped taptime_server.offline_skipped_sequences%ROWTYPE;
  closed taptime_server.offline_skip_resolutions%ROWTYPE;
BEGIN
  IF requested_resolution IS DISTINCT FROM 'no_time_record_change' AND EXISTS (
    SELECT 1 FROM taptime_server.work_events AS event
    WHERE event.organization_id = requested_organization_id
      AND event.id = ANY(requested_review_item_ids) AND event.subject_type = 'break'
  ) THEN
    RETURN QUERY SELECT 'invalid_evidence'::text, requested_resolution,
      NULL::uuid[], NULL::uuid, NULL::bigint, false;
    RETURN;
  END IF;
  SELECT * INTO skipped FROM taptime_server.offline_skipped_sequences s
    WHERE s.organization_id=requested_organization_id AND s.work_event_id=ANY(requested_review_item_ids) LIMIT 1;
  IF NOT FOUND THEN
    IF EXISTS(SELECT 1 FROM taptime_server.offline_skip_resolutions r
      WHERE r.organization_id=requested_organization_id AND r.command_id=requested_command_id) THEN
      RETURN QUERY SELECT 'command_id_conflict'::text,requested_resolution,NULL::uuid[],NULL::uuid,NULL::bigint,false; RETURN;
    END IF;
    RETURN QUERY SELECT * FROM taptime_server.adjudicate_time_review_items_before_skip_v1(requested_organization_id,requested_actor_user_id,requested_membership_id,requested_command_id,
        requested_request_hash,requested_review_item_ids,requested_resolution,requested_time_record_id,
        requested_expected_base_row_version,requested_expected_revision_number,requested_started_at,requested_stopped_at,requested_reason); RETURN;
  END IF;
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_time_review_writer'
    OR requested_command_id IS NULL OR requested_request_hash IS NULL OR requested_request_hash COLLATE "C" !~ '^[0-9a-f]{64}$'
    OR cardinality(requested_review_item_ids)<>1 OR (requested_reason IS NULL OR requested_reason !~ U&'[^\0001-\0020\007f-\00a0\1680\2000-\200f\2028-\202f\205f\2060-\206f\3000\feff]') OR char_length(btrim(requested_reason)) NOT BETWEEN 1 AND 500
    OR requested_resolution IS DISTINCT FROM 'no_time_record_change'
    OR requested_time_record_id IS NOT NULL OR requested_expected_base_row_version IS NOT NULL OR requested_expected_revision_number IS NOT NULL
    OR requested_started_at IS NOT NULL OR requested_stopped_at IS NOT NULL
    THEN RETURN QUERY SELECT 'invalid_evidence'::text,requested_resolution,NULL::uuid[],NULL::uuid,NULL::bigint,false; RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(requested_organization_id::text||chr(31)||skipped.user_id::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended(requested_organization_id::text||chr(30)||requested_command_id::text,0));
  IF NOT EXISTS(SELECT 1 FROM taptime_server.has_time_management_authority_v1(
    requested_organization_id,requested_actor_user_id,requested_membership_id,skipped.user_id)) THEN
    RETURN QUERY SELECT 'authority_rejected'::text,requested_resolution,NULL::uuid[],NULL::uuid,NULL::bigint,false; RETURN;
  END IF;
  SELECT * INTO closed FROM taptime_server.offline_skip_resolutions r
    WHERE r.organization_id=requested_organization_id AND r.command_id=requested_command_id;
  IF FOUND THEN
    IF closed.work_event_id<>skipped.work_event_id OR closed.request_hash<>requested_request_hash
      OR closed.actor_membership_id<>requested_membership_id THEN
      RETURN QUERY SELECT 'command_id_conflict'::text,requested_resolution,NULL::uuid[],NULL::uuid,NULL::bigint,false; RETURN;
    END IF;
    RETURN QUERY SELECT 'committed'::text,closed.resolution,requested_review_item_ids,closed.time_record_id,
      CASE WHEN closed.time_record_id IS NULL THEN NULL::bigint ELSE 1::bigint END,true; RETURN;
  END IF;
  IF EXISTS(SELECT 1 FROM taptime_server.offline_skip_resolutions r
      WHERE r.organization_id=requested_organization_id AND r.work_event_id=skipped.work_event_id) THEN
    RETURN QUERY SELECT 'conflict'::text,requested_resolution,NULL::uuid[],NULL::uuid,NULL::bigint,false; RETURN;
  END IF;
  IF EXISTS(SELECT 1 FROM taptime_server.time_review_command_receipts r WHERE r.organization_id=requested_organization_id AND r.command_id=requested_command_id)
    OR EXISTS(SELECT 1 FROM taptime_server.time_supplement_command_receipts r WHERE r.organization_id=requested_organization_id AND r.command_id=requested_command_id) THEN
    RETURN QUERY SELECT 'command_id_conflict'::text,requested_resolution,NULL::uuid[],NULL::uuid,NULL::bigint,false; RETURN;
  END IF;
  INSERT INTO taptime_server.offline_skip_resolutions(organization_id,work_event_id,actor_user_id,actor_membership_id,
    command_id,request_hash,reason,resolution,time_record_id) VALUES(requested_organization_id,skipped.work_event_id,
    requested_actor_user_id,requested_membership_id,requested_command_id,requested_request_hash,requested_reason,requested_resolution,NULL);
  RETURN QUERY SELECT 'committed'::text,requested_resolution,requested_review_item_ids,NULL::uuid,NULL::bigint,false;
EXCEPTION WHEN SQLSTATE 'TT147' THEN
  RETURN QUERY SELECT 'outside_window'::text,requested_resolution,NULL::uuid[],NULL::uuid,NULL::bigint,false;
END $adjudication$;

CREATE OR REPLACE FUNCTION taptime_server.resolve_restore_review_v1(request jsonb) RETURNS jsonb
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
      SELECT * INTO correction FROM taptime_server.apply_time_correction_v1(org,actor,member,command,request_hash,record.time_record_id,
        (choice->>'expectedBaseRowVersion')::bigint,(choice->>'expectedRevisionNumber')::bigint,start_at,stop_at,request->>'reason',NULL,NULL,NULL,true);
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
EXCEPTION WHEN SQLSTATE 'TT147' THEN
  RETURN jsonb_build_object('status','outside_window');
END $resolve$;

CREATE OR REPLACE FUNCTION taptime_server.resolve_restore_review_v2(request jsonb) RETURNS jsonb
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
      SELECT * INTO correction FROM taptime_server.apply_time_correction_v1(org,actor,member,command,request_hash,record.time_record_id,
        (choice->>'expectedBaseRowVersion')::bigint,(choice->>'expectedRevisionNumber')::bigint,start_at,stop_at,request->>'reason',choice->>'workMode',NULL,NULL,true);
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
EXCEPTION WHEN SQLSTATE 'TT147' THEN
  RETURN jsonb_build_object('status','outside_window');
END $resolve$;

CREATE OR REPLACE FUNCTION taptime_server.void_time_record_v1(request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $void$
DECLARE
  org uuid:=NULLIF(current_setting('app.organization_id',true),'')::uuid;
  actor uuid:=NULLIF(current_setting('app.membership_id',true),'')::uuid;
  actor_user uuid:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  command uuid; record_id uuid; live_role text; record_user uuid;
  record taptime_server.effective_time_records_v1%ROWTYPE;
  prior taptime_server.time_record_voids%ROWTYPE;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_time_review_writer'
    OR request->>'expectedMembershipId' IS DISTINCT FROM actor::text
    OR NOT taptime_server.has_time_void_authority_v1(org,actor_user)
  THEN RETURN jsonb_build_object('status','forbidden'); END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN jsonb_build_object('status','invalid_request'); END IF;
  IF jsonb_typeof(request) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(request))<>5 OR NOT request ?& ARRAY['expectedMembershipId','commandId','timeRecordId','reasonCode','reasonText'] THEN
    RETURN jsonb_build_object('status','invalid_request');
  END IF;
  command:=(request->>'commandId')::uuid;record_id:=(request->>'timeRecordId')::uuid;
  IF command IS NULL OR record_id IS NULL OR request->>'reasonCode' NOT IN ('duplicate','misscan','other')
    OR (request->>'reasonCode'='other' AND (jsonb_typeof(request->'reasonText') IS DISTINCT FROM 'string'
      OR char_length(request->>'reasonText') NOT BETWEEN 1 AND 500 OR request->>'reasonText' !~ U&'[^\0001-\0020\007f-\00a0\1680\2000-\200f\2028-\202f\205f\2060-\206f\3000\feff]'))
    OR (request->>'reasonCode' IS DISTINCT FROM 'other' AND request->'reasonText' IS DISTINCT FROM 'null'::jsonb)
  THEN RETURN jsonb_build_object('status','invalid_request'); END IF;
  SELECT * INTO record FROM taptime_server.effective_time_records_v1 r WHERE r.organization_id=org AND r.time_record_id=record_id;
  record_user:=record.user_id;
  IF NOT FOUND THEN SELECT user_id INTO record_user FROM taptime_server.time_record_voids WHERE organization_id=org AND time_record_id=record_id; END IF;
  IF record_user IS NULL OR NOT taptime_server.has_time_void_authority_v1(org,record_user)
    THEN RETURN jsonb_build_object('status','forbidden'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text||chr(31)||record_user::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text||chr(30)||command::text,0));
  IF NOT taptime_server.has_time_void_authority_v1(org,record_user) THEN RETURN jsonb_build_object('status','forbidden'); END IF;
  SELECT role INTO live_role FROM taptime_server.memberships WHERE organization_id=org AND id=actor;
  SELECT * INTO prior FROM taptime_server.time_record_voids WHERE organization_id=org AND command_id=command;
  IF FOUND THEN
    IF prior.time_record_id=record_id AND prior.reason_code=coalesce(request->>'reasonCode','none')
      AND prior.reason_text IS NOT DISTINCT FROM request->>'reasonText' AND prior.actor_membership_id=actor THEN
      RETURN jsonb_build_object('status','committed','timeRecordId',record_id,'idempotentRetry',true);
    END IF;
    RETURN jsonb_build_object('status','command_id_conflict');
  END IF;
  IF EXISTS(SELECT 1 FROM taptime_server.time_record_voids WHERE organization_id=org AND time_record_id=record_id)
    THEN RETURN jsonb_build_object('status','already_voided'); END IF;
  SELECT * INTO record FROM taptime_server.effective_time_records_v1 r WHERE r.organization_id=org AND r.time_record_id=record_id;
  IF record.status<>'stopped' THEN RETURN jsonb_build_object('status','running'); END IF;
  IF record.user_id=actor_user AND NOT taptime_server.time_edit_in_month_v1(record.effective_started_at) THEN
    IF live_role<>'administrator' THEN RETURN jsonb_build_object('status','outside_window'); END IF;
    IF request->>'reasonCode' IS NULL THEN RETURN jsonb_build_object('status','reason_required'); END IF;
  END IF;
  IF record.user_id=actor_user AND taptime_server.person_has_pending_restore_v1(org,record.user_id) THEN RETURN jsonb_build_object('status','review_open'); END IF;
  IF taptime_server.has_open_time_review_in_interval_v1(org,record.user_id,record.effective_started_at,record.effective_stopped_at)
    THEN RETURN jsonb_build_object('status','review_open'); END IF;
  INSERT INTO taptime_server.time_record_voids(organization_id,time_record_id,reason_code,reason_text,actor_membership_id,actor_role,command_id)
    VALUES(org,record_id,coalesce(request->>'reasonCode','none'),request->>'reasonText',actor,live_role,command);
  RETURN jsonb_build_object('status','committed','timeRecordId',record_id,'idempotentRetry',false);
EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('status','invalid_request');
END $void$;

CREATE OR REPLACE FUNCTION taptime_server.prepare_time_record_void_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $guard$
DECLARE record taptime_server.effective_time_records_v1%ROWTYPE; live_role text;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'Time void requires READ COMMITTED' USING ERRCODE='25001';
  END IF;
  SELECT * INTO record FROM taptime_server.effective_time_records_v1 r
    WHERE r.organization_id=NEW.organization_id AND r.time_record_id=NEW.time_record_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Void authority rejected' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.organization_id::text||chr(31)||record.user_id::text,0));
  IF NOT taptime_server.has_time_void_authority_v1(NEW.organization_id,record.user_id)
    OR NEW.actor_membership_id IS DISTINCT FROM NULLIF(current_setting('app.membership_id',true),'')::uuid
  THEN RAISE EXCEPTION 'Void authority rejected' USING ERRCODE='42501'; END IF;
  SELECT role INTO live_role FROM taptime_server.memberships WHERE organization_id=NEW.organization_id AND id=NEW.actor_membership_id;
  IF NEW.actor_role IS DISTINCT FROM live_role THEN RAISE EXCEPTION 'Void role rejected' USING ERRCODE='42501'; END IF;
  SELECT * INTO record FROM taptime_server.effective_time_records_v1 r
    WHERE r.organization_id=NEW.organization_id AND r.time_record_id=NEW.time_record_id;
  IF record.status<>'stopped' THEN RAISE EXCEPTION 'Running record' USING ERRCODE='23514'; END IF;
  IF record.user_id=nullif(current_setting('app.user_id',true),'')::uuid
    AND NOT taptime_server.time_edit_in_month_v1(record.effective_started_at)
    AND (live_role<>'administrator' OR NEW.reason_code='none')
    THEN RAISE EXCEPTION 'Own time edit window rejected' USING ERRCODE='23514'; END IF;
  IF record.user_id=nullif(current_setting('app.user_id',true),'')::uuid AND taptime_server.person_has_pending_restore_v1(NEW.organization_id,record.user_id)
    THEN RAISE EXCEPTION 'review_open' USING ERRCODE='23514'; END IF;
  IF taptime_server.has_open_time_review_in_interval_v1(NEW.organization_id,record.user_id,record.effective_started_at,record.effective_stopped_at)
    THEN RAISE EXCEPTION 'review_open' USING ERRCODE='23514'; END IF;
  NEW.user_id:=record.user_id; NEW.target_type:=record.target_type; NEW.target_id:=record.target_customer_id;
  NEW.started_at:=record.effective_started_at; NEW.stopped_at:=record.effective_stopped_at; NEW.voided_at:=clock_timestamp();
  RETURN NEW;
END $guard$;

GRANT SELECT(organization_id,command_id,command_type) ON taptime_server.time_review_command_receipts
  TO taptime_time_review_read_function_owner;

-- Historical values are resolved at the selected revision, including inherited modes.
-- Only the bounded, authorized reader below can call this helper.
CREATE FUNCTION taptime_server.time_change_snapshot_v1(org uuid, rec uuid, revision bigint)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $snapshot$
  WITH snapshot AS (
    SELECT r.target_type, r.target_customer_id AS target_id, r.effective_started_at AS started_at,
           r.effective_stopped_at AS stopped_at
    FROM taptime_server.time_record_revisions r
    WHERE r.organization_id=org AND r.time_record_id=rec AND r.revision_number=revision
    UNION ALL
    SELECT e.target_type,e.target_customer_id,e.started_at,e.stopped_at FROM taptime_server.time_entries e
    WHERE revision=0 AND e.organization_id=org AND e.id=rec
  )
  SELECT jsonb_build_object('target',target.display_name,
    'startedAt',to_char(s.started_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'stoppedAt',to_char(s.stopped_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'workMode',CASE WHEN o.work_mode_enabled THEN coalesce(
       (SELECT r.work_mode FROM taptime_server.time_record_revisions r
        WHERE r.organization_id=org AND r.time_record_id=rec AND r.revision_number<=revision AND r.work_mode IS NOT NULL
        ORDER BY r.revision_number DESC LIMIT 1),
       (SELECT coalesce(e.work_mode,CASE WHEN e.started_via='nfc' THEN 'onsite' END) FROM taptime_server.time_entries e
        WHERE e.organization_id=org AND e.id=rec)) END)
  FROM snapshot s JOIN taptime_server.work_targets target
    ON target.organization_id=org AND target.target_type=s.target_type AND target.target_id=s.target_id
  JOIN taptime_server.organizations o ON o.id=org
$snapshot$;
ALTER FUNCTION taptime_server.time_change_snapshot_v1(uuid,uuid,bigint) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.time_change_snapshot_v1(uuid,uuid,bigint) FROM PUBLIC;

CREATE FUNCTION taptime_server.read_self_time_changes_v1(month_start date,after_at timestamptz,after_id uuid,page_limit integer)
RETURNS TABLE(id uuid, changed_at text, person text, kind text, before_value jsonb, after_value jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $changes$
DECLARE
  org uuid:=nullif(current_setting('app.organization_id',true),'')::uuid;
  actor uuid:=nullif(current_setting('app.user_id',true),'')::uuid;
  member uuid:=nullif(current_setting('app.membership_id',true),'')::uuid;
  from_at timestamptz:=month_start::timestamp AT TIME ZONE 'Europe/Berlin';
  until_at timestamptz:=(month_start+interval '1 month') AT TIME ZONE 'Europe/Berlin';
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_time_review_reader'
    OR NOT EXISTS (SELECT FROM taptime_server.has_time_management_authority_v1(org,actor,member,NULL))
    THEN RETURN; END IF;
  IF month_start IS NULL OR NOT isfinite(month_start) OR extract(day FROM month_start)<>1
    OR page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 51 OR (after_at IS NULL)<>(after_id IS NULL)
    THEN RETURN; END IF;
  RETURN QUERY
  WITH scope AS MATERIALIZED (
    SELECT scope_kind,location_id FROM taptime_server.has_time_management_authority_v1(org,actor,member,NULL)
  ), changes AS (
    SELECT r.command_id,r.created_at,r.user_id,r.time_record_id,r.revision_number,
      CASE WHEN r.revision_number=1 AND o.origin='backfilled' THEN 'backfill' ELSE 'correct' END AS action
    FROM taptime_server.time_record_revisions r
    LEFT JOIN taptime_server.time_record_origins o ON o.organization_id=r.organization_id AND o.time_record_id=r.time_record_id
    WHERE r.organization_id=org AND r.actor_user_id=r.user_id
      AND r.effective_started_at>=from_at AND r.effective_started_at<until_at
      AND ((r.revision_number=1 AND o.origin='backfilled') OR EXISTS (
        SELECT FROM taptime_server.time_review_command_receipts cr WHERE cr.organization_id=org
          AND cr.command_id=r.command_id AND cr.command_type='correction'))
      AND NOT EXISTS (SELECT FROM taptime_server.restore_recovery_resolutions s WHERE s.organization_id=org AND s.command_id=r.command_id)
    UNION ALL
    SELECT v.command_id,v.voided_at,v.user_id,v.time_record_id,
      coalesce((SELECT max(r.revision_number) FROM taptime_server.time_record_revisions r
        WHERE r.organization_id=org AND r.time_record_id=v.time_record_id),0),'void'
    FROM taptime_server.time_record_voids v JOIN taptime_server.memberships m
      ON m.organization_id=v.organization_id AND m.id=v.actor_membership_id AND m.user_id=v.user_id
    WHERE v.organization_id=org AND v.started_at>=from_at AND v.started_at<until_at
  ), page AS MATERIALIZED (
    SELECT c.*,coalesce(nullif(m.display_name,''),'Unbenannte Person') AS display_name
    FROM changes c JOIN taptime_server.memberships m ON m.organization_id=org AND m.user_id=c.user_id
    WHERE EXISTS (SELECT FROM scope s WHERE s.scope_kind='organization' OR
      (s.scope_kind='location' AND s.location_id=taptime_server.membership_management_home_v1(org,m.id)))
      AND (after_at IS NULL OR (c.created_at,c.command_id)<(after_at,after_id))
    ORDER BY c.created_at DESC,c.command_id DESC LIMIT page_limit
  )
  SELECT p.command_id,to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),p.display_name,p.action,
    CASE WHEN p.action<>'backfill' THEN taptime_server.time_change_snapshot_v1(org,p.time_record_id,
      CASE WHEN p.action='void' THEN p.revision_number ELSE p.revision_number-1 END) END,
    CASE WHEN p.action<>'void' THEN taptime_server.time_change_snapshot_v1(org,p.time_record_id,p.revision_number) END
  FROM page p ORDER BY p.created_at DESC,p.command_id DESC;
END $changes$;
ALTER FUNCTION taptime_server.read_self_time_changes_v1(date,timestamptz,uuid,integer) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_self_time_changes_v1(date,timestamptz,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_self_time_changes_v1(date,timestamptz,uuid,integer) TO taptime_time_review_reader;
