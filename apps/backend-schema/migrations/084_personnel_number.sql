-- D-157. For a revoked membership only the first number may be added.
-- In that case memberships_payroll_guard (068) still requires the audited writer,
-- exactly one version increment and no change to any other column.
CREATE OR REPLACE TRIGGER memberships_administrator_update_shape
  BEFORE UPDATE ON taptime_server.memberships
  FOR EACH ROW WHEN (OLD.revoked_at IS NULL OR OLD.personnel_number IS NOT NULL OR NEW.personnel_number IS NULL)
  EXECUTE FUNCTION taptime_server.enforce_administrator_update_shape();

-- Keep the existing owner, permissions, receipts and audit. Validate new values
-- here so old numbers (including leading hyphens) remain valid in both tables.
CREATE OR REPLACE FUNCTION taptime_server.set_payroll_value_v1(requested_command_id uuid, requested_target_membership_id uuid,
  requested_expected_row_version bigint, requested_value text)
RETURNS TABLE(result_status text, row_version bigint, idempotent_retry boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $write$
DECLARE
  org uuid := NULLIF(current_setting('app.organization_id', true), '')::uuid;
  actor_user uuid := NULLIF(current_setting('app.user_id', true), '')::uuid;
  actor_member uuid := NULLIF(current_setting('app.membership_id', true), '')::uuid;
  receipt taptime_server.payroll_command_receipts%ROWTYPE;
  previous_value text;
  previous_version bigint;
  departed timestamptz;
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'taptime_membership_manager'
    OR requested_command_id IS NULL OR requested_expected_row_version IS NULL OR requested_expected_row_version < 1
    OR requested_command_id::text IS DISTINCT FROM NULLIF(current_setting('app.correlation_id', true), '')
    OR (requested_value IS NOT NULL AND NOT (requested_value COLLATE "C" ~
      CASE WHEN requested_target_membership_id IS NULL THEN '^[0-9]{1,6}$' ELSE '^[0-9A-Za-z-]{1,20}$' END))
  THEN RETURN QUERY SELECT 'invalid_request', NULL::bigint, false; RETURN; END IF;
  IF NOT taptime_server.has_current_time_export_authority(org)
    OR NOT EXISTS (SELECT 1 FROM taptime_server.organizations o WHERE o.id = org AND o.status = 'active')
  THEN RETURN QUERY SELECT 'forbidden', NULL::bigint, false; RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('taptime:payroll-command:' || org::text || ':' || requested_command_id::text, 0));
  SELECT r.* INTO receipt FROM taptime_server.payroll_command_receipts r WHERE r.organization_id = org AND r.command_id = requested_command_id;
  -- A leading hyphen is valid only for an exact retry of a pre-084 receipt.
  IF FOUND AND receipt.actor_user_id = actor_user AND receipt.actor_membership_id = actor_member
    AND receipt.target_membership_id IS NOT DISTINCT FROM requested_target_membership_id
    AND receipt.requested_value IS NOT DISTINCT FROM requested_value AND receipt.expected_row_version = requested_expected_row_version
  THEN RETURN QUERY SELECT 'succeeded', receipt.result_row_version, true; RETURN;
  ELSIF starts_with(requested_value, '-') THEN
    RETURN QUERY SELECT 'invalid_request', NULL::bigint, false; RETURN;
  ELSIF FOUND THEN
    RETURN QUERY SELECT 'command_id_conflict', NULL::bigint, false; RETURN;
  END IF;
  IF requested_target_membership_id IS NULL THEN
    SELECT o.work_wage_type, o.row_version INTO previous_value, previous_version
      FROM taptime_server.organizations o WHERE o.id = org FOR UPDATE;
  ELSE
    SELECT m.personnel_number, m.row_version, m.revoked_at INTO previous_value, previous_version, departed
      FROM taptime_server.memberships m WHERE m.organization_id = org AND m.id = requested_target_membership_id FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RETURN QUERY SELECT 'target_unavailable', NULL::bigint, false; RETURN; END IF;
  IF departed IS NOT NULL AND (previous_value IS NOT NULL OR requested_value IS NULL)
  THEN RETURN QUERY SELECT 'already_departed', NULL::bigint, false; RETURN; END IF;
  IF previous_version <> requested_expected_row_version THEN RETURN QUERY SELECT 'stale_row_version', NULL::bigint, false; RETURN; END IF;
  IF previous_value IS NOT DISTINCT FROM requested_value THEN RETURN QUERY SELECT 'invalid_request', NULL::bigint, false; RETURN; END IF;
  IF requested_target_membership_id IS NULL THEN
    UPDATE taptime_server.organizations o SET work_wage_type = requested_value, row_version = o.row_version + 1 WHERE o.id = org;
    INSERT INTO taptime_server.audit_events(id,organization_id,actor_user_id,event_type,entity_type,entity_id,occurred_at,correlation_id,payload)
      VALUES(gen_random_uuid(),org,actor_user,'WorkWageTypeChanged','Organization',org,transaction_timestamp(),requested_command_id::text,
        jsonb_build_object('oldValue',previous_value,'newValue',requested_value,'rowVersion',previous_version+1,'membershipId',actor_member));
  ELSE
    BEGIN
      UPDATE taptime_server.memberships m SET personnel_number = requested_value, row_version = m.row_version + 1
        WHERE m.organization_id = org AND m.id = requested_target_membership_id;
    EXCEPTION WHEN unique_violation THEN
      RETURN QUERY SELECT 'personnel_number_conflict', NULL::bigint, false; RETURN;
    END;
  END IF;
  INSERT INTO taptime_server.payroll_command_receipts(organization_id,command_id,actor_user_id,actor_membership_id,target_membership_id,
    requested_value,expected_row_version,result_row_version)
    VALUES(org,requested_command_id,actor_user,actor_member,requested_target_membership_id,requested_value,previous_version,previous_version+1);
  RETURN QUERY SELECT 'succeeded', previous_version+1, false;
END
$write$;
