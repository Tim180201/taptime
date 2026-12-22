-- Existing and new organizations start with D-135. An administrator can enable
-- and disable the restriction. The setting lives and dies with the organization.
ALTER TABLE taptime_server.organizations ADD COLUMN strict_assignments_enabled boolean NOT NULL DEFAULT false;
GRANT SELECT(strict_assignments_enabled),UPDATE(strict_assignments_enabled)
  ON taptime_server.organizations TO taptime_admin_setup_data_function_owner;

-- Issuance records the negotiated capability on the immutable grant. A newer
-- grant never invalidates an older offline copy. Pre-085 grants default to legacy.
ALTER TABLE taptime_server.offline_capture_leases
  ADD COLUMN assignment_review_supported boolean NOT NULL DEFAULT false;
GRANT SELECT(organization_id,installation_id,membership_id,expires_at,assignment_review_supported)
  ON taptime_server.offline_capture_leases TO taptime_admin_setup_data_function_owner;
GRANT SELECT(id,strict_assignments_enabled) ON taptime_server.organizations TO taptime_offline_lease_issuer;
CREATE POLICY organizations_lease_setting ON taptime_server.organizations
  FOR SELECT TO taptime_offline_lease_issuer
  USING (id = nullif(current_setting('app.organization_id',true),'')::uuid);

-- The dedicated command writes its own immutable audit receipt below. Retain the
-- previous audit trigger for all other updates, including location changes.
CREATE OR REPLACE TRIGGER organizations_administrative_audit AFTER UPDATE ON taptime_server.organizations
  FOR EACH ROW WHEN (OLD.strict_assignments_enabled = NEW.strict_assignments_enabled
    OR current_setting('role',true) IS DISTINCT FROM 'taptime_admin_setup'
    OR (to_jsonb(OLD) - 'row_version' - 'strict_assignments_enabled')
      IS DISTINCT FROM (to_jsonb(NEW) - 'row_version' - 'strict_assignments_enabled'))
  EXECUTE FUNCTION taptime_server.append_administrative_audit_event();

CREATE FUNCTION taptime_server.strict_assignments_v1(wanted boolean, command uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $settings$
DECLARE
  org uuid := nullif(current_setting('app.organization_id',true),'')::uuid;
  actor uuid := nullif(current_setting('app.membership_id',true),'')::uuid;
  previous boolean;
  prior jsonb;
  missing integer;
  devices integer;
  outcome text := 'succeeded';
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_admin_setup'
    OR taptime_server.has_current_admin_setup_authority(org) IS NOT TRUE
    OR NOT EXISTS (SELECT 1 FROM taptime_server.organizations WHERE id=org AND status='active')
  THEN RETURN jsonb_build_object('status','forbidden'); END IF;
  IF (wanted IS NULL) <> (command IS NULL) OR (command IS NOT NULL AND
    command::text IS DISTINCT FROM current_setting('app.correlation_id',true))
  THEN RETURN jsonb_build_object('status','invalid_request'); END IF;

  IF wanted IS NOT NULL THEN
    SELECT strict_assignments_enabled INTO previous FROM taptime_server.organizations WHERE id=org FOR UPDATE;
  END IF;
  -- lock_offline_active_actor_v1 holds FOR SHARE on this organization through
  -- lease issuance. Count in a fresh snapshot after acquiring FOR UPDATE.
  SELECT count(DISTINCT l.installation_id) INTO devices
    FROM taptime_server.offline_capture_leases l
    JOIN taptime_server.memberships m ON m.organization_id=l.organization_id AND m.id=l.membership_id
    WHERE l.organization_id=org AND m.revoked_at IS NULL
      AND NOT l.assignment_review_supported AND l.expires_at >= statement_timestamp();

  IF wanted IS NOT NULL THEN
    SELECT payload INTO prior FROM taptime_server.audit_events
      WHERE organization_id=org AND correlation_id=command::text AND event_type='StrictAssignmentsChanged';
    IF FOUND THEN
      IF prior->>'membershipId' IS DISTINCT FROM actor::text OR (prior->>'enabled')::boolean IS DISTINCT FROM wanted
      THEN RETURN jsonb_build_object('status','command_id_conflict'); END IF;
    ELSIF wanted AND NOT previous AND devices > 0 THEN
      outcome := 'devices_outdated';
    ELSE
      IF wanted <> previous THEN
        UPDATE taptime_server.organizations SET strict_assignments_enabled=wanted,row_version=row_version+1 WHERE id=org;
      END IF;
      INSERT INTO taptime_server.audit_events(id,organization_id,actor_user_id,event_type,entity_type,entity_id,occurred_at,correlation_id,payload)
        VALUES(gen_random_uuid(),org,nullif(current_setting('app.user_id',true),'')::uuid,
          'StrictAssignmentsChanged','Organization',org,clock_timestamp(),command::text,
          jsonb_build_object('membershipId',actor,'previous',previous,'enabled',wanted));
    END IF;
  END IF;

  SELECT count(*) INTO missing FROM taptime_server.memberships m
    WHERE m.organization_id=org AND m.role='employee' AND m.revoked_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM taptime_server.target_assignments a
        WHERE a.organization_id=org AND a.membership_id=m.id AND a.ended_at IS NULL
          AND taptime_server.target_assignment_is_selectable_v1(m.id,a.target_type,a.target_id));
  RETURN jsonb_build_object('status',outcome,'enabled',
    (SELECT strict_assignments_enabled FROM taptime_server.organizations WHERE id=org),'unassignedCount',missing,
    'updateRequiredCount',devices);
END
$settings$;
ALTER FUNCTION taptime_server.strict_assignments_v1(boolean,uuid) OWNER TO taptime_admin_setup_data_function_owner;
REVOKE ALL ON FUNCTION taptime_server.strict_assignments_v1(boolean,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.strict_assignments_v1(boolean,uuid) TO taptime_admin_setup;

-- Keep the existing location test separate. Offline card recognition needs
-- the location check even for targets the employee cannot select manually.
CREATE FUNCTION taptime_server.membership_target_in_scope_v1(requested_organization_id uuid, requested_membership_id uuid, requested_target_type text, requested_target_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM taptime_server.work_targets AS target
    JOIN taptime_server.memberships AS person
      ON person.organization_id=target.organization_id
      AND person.id=requested_membership_id
      AND (person.revoked_at IS NULL OR taptime_server.departure_is_visible_v1(person.revoked_at))
    JOIN taptime_server.organizations AS organization ON organization.id=target.organization_id
    WHERE target.organization_id=requested_organization_id AND target.active
      AND target.target_type=requested_target_type AND target.target_id=requested_target_id
      AND (NOT organization.locations_enabled OR target.target_type='general_work' OR EXISTS (
        SELECT 1 FROM taptime_server.work_target_location_assignments AS binding
        WHERE binding.organization_id=target.organization_id
          AND binding.target_type=target.target_type AND binding.target_id=target.target_id
          AND binding.revoked_at IS NULL
          AND ((person.revoked_at IS NULL AND taptime_server.membership_has_work_location_v1(
            requested_organization_id,requested_membership_id,binding.location_id)) OR
            (person.revoked_at IS NOT NULL AND (binding.location_id=taptime_server.membership_management_home_v1(requested_organization_id,requested_membership_id)
              OR EXISTS (SELECT 1 FROM taptime_server.membership_work_location_grants g
                WHERE g.organization_id=requested_organization_id AND g.membership_id=requested_membership_id
                  AND g.location_id=binding.location_id AND g.granted_at<=person.revoked_at
                  AND (g.revoked_at IS NULL OR g.revoked_at>=person.revoked_at)))))
      ))
  )
$function$;
ALTER FUNCTION taptime_server.membership_target_in_scope_v1(uuid,uuid,text,uuid) OWNER TO taptime_mobile_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.membership_target_in_scope_v1(uuid,uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.membership_target_in_scope_v1(uuid,uuid,text,uuid)
  TO taptime_offline_lease_function_owner,taptime_admin_setup_data_function_owner;

-- Additional restriction only. Every caller retains its normal tenant, activity
-- and location checks. Use the actual actor, never the role hint or the person
-- an administrator is assigning targets to. No access to other actors' lists.
CREATE FUNCTION taptime_server.target_not_assigned_v1(org uuid, kind text, target uuid, allow_stop boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $restriction$
  SELECT EXISTS (
    SELECT 1 FROM taptime_server.organizations o
    JOIN taptime_server.memberships m ON m.organization_id=o.id
    WHERE o.id=org AND o.id=nullif(current_setting('app.organization_id',true),'')::uuid
      AND o.strict_assignments_enabled AND kind IN ('customer','project')
      AND m.id=nullif(current_setting('app.membership_id',true),'')::uuid
      AND m.user_id=nullif(current_setting('app.user_id',true),'')::uuid
      AND m.role='employee' AND m.revoked_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM taptime_server.target_assignments a
        WHERE a.organization_id=o.id AND a.membership_id=m.id
          AND a.target_type=kind AND a.target_id=target AND a.ended_at IS NULL
          AND (NOT o.locations_enabled OR taptime_server.membership_target_in_scope_v1(o.id,m.id,kind,target)))
      AND NOT (allow_stop AND EXISTS (SELECT 1 FROM taptime_server.time_entries e
        WHERE e.organization_id=o.id AND e.user_id=m.user_id AND e.status='started'
          AND e.target_type=kind AND e.target_customer_id=target))
  )
$restriction$;
ALTER FUNCTION taptime_server.target_not_assigned_v1(uuid,text,uuid,boolean) OWNER TO taptime_admin_setup_data_function_owner;
REVOKE ALL ON FUNCTION taptime_server.target_not_assigned_v1(uuid,text,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.target_not_assigned_v1(uuid,text,uuid,boolean)
  TO taptime_mobile_read_function_owner,taptime_time_review_read_function_owner,taptime_offline_lease_function_owner,
     taptime_work_target_function_owner,taptime_offline_lease_issuer,taptime_offline_event_ingestor,
     taptime_server_lifecycle,taptime_employee,taptime_administrator;

-- A hidden card keeps its assignment as an opaque reference on the device.
-- The server stores its original target under the existing composite FK. The
-- marker is immutable and retained/deleted with the rest of the lease item.
ALTER TABLE taptime_server.offline_capture_lease_items ADD COLUMN target_masked boolean NOT NULL DEFAULT false;

-- Selection and capture. Apply the predicate before search, sorting and pagination.
-- The lease projection handles cards separately so an unassigned tap can still
-- be submitted. Its manual targets are restricted, with an exception for stops.

CREATE OR REPLACE FUNCTION taptime_server.read_mobile_work_targets_v1(requested_organization_id uuid, requested_user_id uuid, requested_membership_id uuid, requested_after_type_rank integer, requested_after_display_name text, requested_after_target_id uuid, requested_limit integer)
 RETURNS TABLE(target_type text, target_id uuid, display_name text, row_version bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF pg_catalog.current_setting('role', true) <> 'taptime_mobile_target_reader'
    OR NOT taptime_server.has_current_mobile_self_v1(
      requested_organization_id, requested_user_id, requested_membership_id
    )
    OR requested_limit NOT BETWEEN 1 AND 51
    OR (requested_after_type_rank IS NULL)
       <> (requested_after_display_name IS NULL OR requested_after_target_id IS NULL)
  THEN
    RAISE EXCEPTION 'Mobile target capability rejected' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT target.target_type, target.target_id, target.display_name, target.row_version
  FROM taptime_server.work_targets AS target
  WHERE target.organization_id = requested_organization_id
    AND target.active
    AND NOT taptime_server.target_not_assigned_v1(requested_organization_id,target.target_type,target.target_id,false)
    AND (
      NOT EXISTS (
        SELECT 1
        FROM taptime_server.organizations AS organization
        WHERE organization.id = requested_organization_id
          AND organization.locations_enabled
      )
      OR target.target_type = 'general_work'
      OR EXISTS (
        SELECT 1
        FROM taptime_server.work_target_location_assignments AS binding
        WHERE binding.organization_id = target.organization_id
          AND binding.target_type = target.target_type
          AND binding.target_id = target.target_id
          AND binding.revoked_at IS NULL
          AND taptime_server.membership_has_work_location_v1(
            requested_organization_id, requested_membership_id, binding.location_id
          )
      )
    )
    AND (
      requested_after_type_rank IS NULL
      OR (
        CASE target.target_type
          WHEN 'customer' THEN 1 WHEN 'project' THEN 2 ELSE 3
        END,
        target.display_name COLLATE "und-x-icu",
        target.target_id
      ) > (
        requested_after_type_rank,
        requested_after_display_name COLLATE "und-x-icu",
        requested_after_target_id
      )
    )
  ORDER BY
    CASE target.target_type WHEN 'customer' THEN 1 WHEN 'project' THEN 2 ELSE 3 END,
    target.display_name COLLATE "und-x-icu",
    target.target_id
  LIMIT requested_limit;
END
$function$;

CREATE OR REPLACE FUNCTION taptime_server.read_mobile_work_targets_v2(requested_organization_id uuid, requested_user_id uuid, requested_membership_id uuid, requested_after_type_rank integer, requested_after_display_name text, requested_after_target_id uuid, requested_limit integer, requested_search text, requested_target_type text)
 RETURNS TABLE(target_type text, target_id uuid, display_name text, row_version bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF pg_catalog.current_setting('role', true) <> 'taptime_mobile_target_reader'
    OR NOT taptime_server.has_current_mobile_self_v1(
      requested_organization_id, requested_user_id, requested_membership_id
    )
    OR requested_limit NOT BETWEEN 1 AND 51
    OR (requested_after_type_rank IS NULL)
       <> (requested_after_display_name IS NULL OR requested_after_target_id IS NULL)
  THEN
    RAISE EXCEPTION 'Mobile target capability rejected' USING ERRCODE = '42501';
  END IF;

  IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 51
    OR (requested_after_display_name IS NULL) <> (requested_after_target_id IS NULL)
  THEN RAISE EXCEPTION 'Invalid search page' USING ERRCODE='22023'; END IF;
  IF requested_search IS NOT NULL THEN
    -- The TS boundary canonicalizes NFC/Unicode trim with normalizeTapTimeNameV1.
    -- Keep the predecessor's capabilities; no additional helper grants are needed.
    IF length(requested_search) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'Invalid search' USING ERRCODE='22023'; END IF;
  END IF;
  IF requested_target_type IS NOT NULL AND requested_target_type NOT IN ('customer','project','general_work') THEN
    RAISE EXCEPTION 'Invalid target type' USING ERRCODE='22023';
  END IF;

  RETURN QUERY
  SELECT target.target_type, target.target_id, target.display_name, target.row_version
  FROM taptime_server.work_targets AS target
  WHERE target.organization_id = requested_organization_id
    AND target.active
    AND NOT taptime_server.target_not_assigned_v1(requested_organization_id,target.target_type,target.target_id,false)
    AND (requested_search IS NULL OR strpos(lower(target.display_name COLLATE "und-x-icu"),lower(requested_search COLLATE "und-x-icu"))>0)
    AND (requested_target_type IS NULL OR target.target_type=requested_target_type)
    AND (
      NOT EXISTS (
        SELECT 1
        FROM taptime_server.organizations AS organization
        WHERE organization.id = requested_organization_id
          AND organization.locations_enabled
      )
      OR target.target_type = 'general_work'
      OR EXISTS (
        SELECT 1
        FROM taptime_server.work_target_location_assignments AS binding
        WHERE binding.organization_id = target.organization_id
          AND binding.target_type = target.target_type
          AND binding.target_id = target.target_id
          AND binding.revoked_at IS NULL
          AND taptime_server.membership_has_work_location_v1(
            requested_organization_id, requested_membership_id, binding.location_id
          )
      )
    )
    AND (
      requested_after_type_rank IS NULL
      OR (
        CASE target.target_type
          WHEN 'customer' THEN 1 WHEN 'project' THEN 2 ELSE 3
        END,
        target.display_name COLLATE "und-x-icu",
        target.target_id
      ) > (
        requested_after_type_rank,
        requested_after_display_name COLLATE "und-x-icu",
        requested_after_target_id
      )
    )
  ORDER BY
    CASE target.target_type WHEN 'customer' THEN 1 WHEN 'project' THEN 2 ELSE 3 END,
    target.display_name COLLATE "und-x-icu",
    target.target_id
  LIMIT requested_limit;
END
$function$;

CREATE OR REPLACE FUNCTION taptime_server.read_mobile_work_targets_v3(requested_organization_id uuid, requested_user_id uuid, requested_membership_id uuid, requested_after_type_rank integer, requested_after_display_name text, requested_after_target_id uuid, requested_limit integer, requested_search text, requested_target_type text, requested_assigned_only boolean)
 RETURNS TABLE(target_type text, target_id uuid, display_name text, row_version bigint, assigned boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF pg_catalog.current_setting('role', true) <> 'taptime_mobile_target_reader'
    OR NOT taptime_server.has_current_mobile_self_v1(
      requested_organization_id, requested_user_id, requested_membership_id
    )
    OR requested_limit NOT BETWEEN 1 AND 51
    OR (requested_after_type_rank IS NULL)
       <> (requested_after_display_name IS NULL OR requested_after_target_id IS NULL)
  THEN
    RAISE EXCEPTION 'Mobile target capability rejected' USING ERRCODE = '42501';
  END IF;

  IF requested_assigned_only IS NULL OR requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 51
    OR (requested_after_display_name IS NULL) <> (requested_after_target_id IS NULL)
  THEN RAISE EXCEPTION 'Invalid search page' USING ERRCODE='22023'; END IF;
  IF requested_search IS NOT NULL THEN
    -- The TS boundary canonicalizes NFC/Unicode trim with normalizeTapTimeNameV1.
    -- Keep the predecessor's capabilities; no additional helper grants are needed.
    IF length(requested_search) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'Invalid search' USING ERRCODE='22023'; END IF;
  END IF;
  IF requested_target_type IS NOT NULL AND requested_target_type NOT IN ('customer','project','general_work') THEN
    RAISE EXCEPTION 'Invalid target type' USING ERRCODE='22023';
  END IF;

  RETURN QUERY
  SELECT target.target_type, target.target_id, target.display_name, target.row_version, preference.assigned
  FROM taptime_server.work_targets AS target
  CROSS JOIN LATERAL (SELECT EXISTS (
    SELECT 1 FROM taptime_server.target_assignments a
    WHERE a.organization_id=target.organization_id AND a.membership_id=requested_membership_id
      AND a.target_type=target.target_type AND a.target_id=target.target_id AND a.ended_at IS NULL
  ) AS assigned) preference
  WHERE target.organization_id = requested_organization_id
    AND target.active
    AND NOT taptime_server.target_not_assigned_v1(requested_organization_id,target.target_type,target.target_id,false)
    AND (NOT requested_assigned_only OR preference.assigned)
    AND (requested_search IS NULL OR strpos(lower(target.display_name COLLATE "und-x-icu"),lower(requested_search COLLATE "und-x-icu"))>0)
    AND (requested_target_type IS NULL OR target.target_type=requested_target_type)
    AND (
      NOT EXISTS (
        SELECT 1
        FROM taptime_server.organizations AS organization
        WHERE organization.id = requested_organization_id
          AND organization.locations_enabled
      )
      OR target.target_type = 'general_work'
      OR EXISTS (
        SELECT 1
        FROM taptime_server.work_target_location_assignments AS binding
        WHERE binding.organization_id = target.organization_id
          AND binding.target_type = target.target_type
          AND binding.target_id = target.target_id
          AND binding.revoked_at IS NULL
          AND taptime_server.membership_has_work_location_v1(
            requested_organization_id, requested_membership_id, binding.location_id
          )
      )
    )
    AND (
      requested_after_type_rank IS NULL
      OR (
        CASE target.target_type
          WHEN 'customer' THEN 1 WHEN 'project' THEN 2 ELSE 3
        END,
        target.display_name COLLATE "und-x-icu",
        target.target_id
      ) > (
        requested_after_type_rank,
        requested_after_display_name COLLATE "und-x-icu",
        requested_after_target_id
      )
    )
  ORDER BY
    CASE target.target_type WHEN 'customer' THEN 1 WHEN 'project' THEN 2 ELSE 3 END,
    target.display_name COLLATE "und-x-icu",
    target.target_id
  LIMIT requested_limit;
END
$function$;

CREATE OR REPLACE FUNCTION taptime_server.read_customer_hours_v1(from_inclusive timestamp with time zone, to_exclusive timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  org uuid := NULLIF(current_setting('app.organization_id',true),'')::uuid;
  actor_id uuid := NULLIF(current_setting('app.membership_id',true),'')::uuid;
  actor_user uuid := NULLIF(current_setting('app.user_id',true),'')::uuid;
  actor_role text;
  locations_enabled boolean;
  result jsonb;
BEGIN
  -- No requested role, person, location or tenant. The live membership is authoritative,
  -- including when the session's role hint is stale or forged.
  SELECT member.role,organization.locations_enabled INTO actor_role,locations_enabled
    FROM taptime_server.memberships member
    JOIN taptime_server.organizations organization ON organization.id=member.organization_id AND organization.status='active'
    WHERE member.organization_id=org AND member.id=actor_id AND member.user_id=actor_user AND member.revoked_at IS NULL;
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_mobile_own_time_reader'
    OR actor_role IS NULL OR actor_role NOT IN ('administrator','standortleitung','employee')
  THEN RAISE EXCEPTION 'Customer read capability rejected' USING ERRCODE='42501'; END IF;
  IF from_inclusive IS NULL OR to_exclusive IS NULL OR to_exclusive<=from_inclusive
    OR to_exclusive-from_inclusive>taptime_server.maximum_calendar_month_range()
    OR from_inclusive IS DISTINCT FROM (date_trunc('month',from_inclusive AT TIME ZONE 'Europe/Berlin') AT TIME ZONE 'Europe/Berlin')
    OR to_exclusive IS DISTINCT FROM ((from_inclusive AT TIME ZONE 'Europe/Berlin'+interval '1 month') AT TIME ZONE 'Europe/Berlin')
  THEN RAISE EXCEPTION 'Invalid calendar month' USING ERRCODE='22023'; END IF;

  WITH visible_customers AS MATERIALIZED (
    SELECT customer.id,customer.display_name,customer.active
    FROM taptime_server.customers customer
    -- D-099: choose the latest binding before checking today's manager grants.
    -- Historical entry locations never determine this scope. The ID breaks time ties.
    LEFT JOIN LATERAL (
      SELECT binding.location_id
      FROM taptime_server.work_target_location_assignments binding
      WHERE binding.organization_id=org AND binding.target_type='customer' AND binding.target_id=customer.id
      ORDER BY binding.assigned_at DESC,binding.id DESC
      LIMIT 1
    ) last_binding ON NOT customer.active
    WHERE customer.organization_id=org
      AND NOT taptime_server.target_not_assigned_v1(org,'customer',customer.id,false) AND (
      actor_role='administrator'
      OR (customer.active AND (
        (actor_role='employee' AND NOT locations_enabled)
        OR (locations_enabled AND EXISTS (
          SELECT 1 FROM taptime_server.work_target_location_assignments binding
          JOIN taptime_server.locations location ON location.organization_id=binding.organization_id AND location.id=binding.location_id AND location.active
          WHERE binding.organization_id=org AND binding.target_type='customer' AND binding.target_id=customer.id AND binding.revoked_at IS NULL
            AND ((actor_role='standortleitung' AND EXISTS (
              SELECT 1 FROM taptime_server.membership_management_location_grants grant_row
              WHERE grant_row.organization_id=org AND grant_row.membership_id=actor_id
                AND grant_row.location_id=binding.location_id AND grant_row.revoked_at IS NULL
            )) OR (actor_role='employee' AND EXISTS (
              SELECT 1 FROM taptime_server.membership_home_location_assignments home
              WHERE home.organization_id=org AND home.membership_id=actor_id
                AND home.location_id=binding.location_id AND home.revoked_at IS NULL
            )))
        ))
      ))
      -- Own historical hours survive deactivation even without a location binding.
      -- visible_records restricts employees to their own records; totals hides empty customers.
      OR (NOT customer.active AND (
        actor_role='employee'
        OR (actor_role='standortleitung' AND locations_enabled AND last_binding.location_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM taptime_server.membership_management_location_grants grant_row
          WHERE grant_row.organization_id=org AND grant_row.membership_id=actor_id
            AND grant_row.location_id=last_binding.location_id AND grant_row.revoked_at IS NULL
        ))
      ))
    )
  ), visible_records AS MATERIALIZED (
    SELECT record.*,duration.work_seconds
    FROM taptime_server.effective_time_records_v2 record
    JOIN visible_customers customer ON customer.id=record.target_id
    CROSS JOIN LATERAL taptime_server.time_record_duration_v1(record.organization_id,
      record.canonical_time_entry_id,record.effective_started_at,record.effective_stopped_at) duration
    WHERE record.organization_id=org AND record.target_type='customer'
      AND record.effective_started_at>=from_inclusive AND record.effective_started_at<to_exclusive
      AND (actor_role IN ('administrator','standortleitung') OR record.user_id=actor_user)
  )
  SELECT COALESCE(jsonb_agg(item.value ORDER BY item.display_name COLLATE "und-x-icu",item.id),'[]'::jsonb) INTO result
  FROM (
    SELECT customer.id,customer.display_name,
      jsonb_build_object('customerId',customer.id,'displayName',customer.display_name,'active',customer.active,
        'workDurationSeconds',totals.seconds,'running',totals.running)
      || CASE WHEN actor_role='employee' THEN jsonb_build_object('days',(
        SELECT COALESCE(jsonb_agg(jsonb_build_object('date',day.date,'workDurationSeconds',day.seconds,'running',day.running) ORDER BY day.date),'[]'::jsonb)
        FROM (SELECT (record.effective_started_at AT TIME ZONE 'Europe/Berlin')::date AS date,
          sum(record.work_seconds)::bigint AS seconds,bool_or(record.effective_stopped_at IS NULL) AS running
          FROM visible_records record WHERE record.target_id=customer.id GROUP BY 1) day
      )) ELSE jsonb_build_object('people',(
        SELECT COALESCE(jsonb_agg(jsonb_build_object('membershipId',person.id,'displayName',person.display_name,
          'workDurationSeconds',person.seconds,'running',person.running) ORDER BY person.display_name COLLATE "und-x-icu",person.id),'[]'::jsonb)
        FROM (SELECT member.id,COALESCE(NULLIF(member.display_name,''),CASE member.role WHEN 'administrator' THEN 'Administrator' WHEN 'standortleitung' THEN 'Standortleitung' ELSE 'Mitarbeiter' END) AS display_name,
          sum(record.work_seconds)::bigint AS seconds,bool_or(record.effective_stopped_at IS NULL) AS running
          FROM visible_records record JOIN taptime_server.memberships member ON member.organization_id=org AND member.user_id=record.user_id
          WHERE record.target_id=customer.id GROUP BY member.id,member.display_name) person
      )) END AS value
    FROM visible_customers customer
    CROSS JOIN LATERAL (SELECT COALESCE(sum(record.work_seconds),0)::bigint AS seconds,
      COALESCE(bool_or(record.effective_stopped_at IS NULL),false) AS running
      FROM visible_records record WHERE record.target_id=customer.id) totals
    WHERE customer.active OR totals.seconds>0 OR totals.running
  ) item;
  RETURN jsonb_build_object('version','customer-hours.v1','scope',CASE WHEN actor_role='employee' THEN 'self' ELSE 'people' END,
    'asOf',to_char(transaction_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'customers',result);
END
$function$;

CREATE OR REPLACE FUNCTION taptime_server.read_customer_hours_v3(from_inclusive timestamp with time zone, to_exclusive timestamp with time zone, requested_search text, after_display_name text, after_id uuid, requested_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
<<reader>>
DECLARE
  org uuid := NULLIF(current_setting('app.organization_id',true),'')::uuid;
  actor_id uuid := NULLIF(current_setting('app.membership_id',true),'')::uuid;
  actor_user uuid := NULLIF(current_setting('app.user_id',true),'')::uuid;
  actor_role text;
  locations_enabled boolean;
  result jsonb;
BEGIN
  -- No requested role, person, location or tenant. The live membership is authoritative,
  -- including when the session's role hint is stale or forged.
  SELECT member.role,organization.locations_enabled INTO actor_role,locations_enabled
    FROM taptime_server.memberships member
    JOIN taptime_server.organizations organization ON organization.id=member.organization_id AND organization.status='active'
    WHERE member.organization_id=org AND member.id=actor_id AND member.user_id=actor_user AND member.revoked_at IS NULL;
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_mobile_own_time_reader'
    OR actor_role IS NULL OR actor_role NOT IN ('administrator','standortleitung','employee')
  THEN RAISE EXCEPTION 'Customer read capability rejected' USING ERRCODE='42501'; END IF;
  IF from_inclusive IS NULL OR to_exclusive IS NULL OR to_exclusive<=from_inclusive
    OR to_exclusive-from_inclusive>taptime_server.maximum_calendar_month_range()
    OR from_inclusive IS DISTINCT FROM (date_trunc('month',from_inclusive AT TIME ZONE 'Europe/Berlin') AT TIME ZONE 'Europe/Berlin')
    OR to_exclusive IS DISTINCT FROM ((from_inclusive AT TIME ZONE 'Europe/Berlin'+interval '1 month') AT TIME ZONE 'Europe/Berlin')
  THEN RAISE EXCEPTION 'Invalid calendar month' USING ERRCODE='22023'; END IF;

  IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 51
    OR (after_display_name IS NULL) <> (after_id IS NULL)
  THEN RAISE EXCEPTION 'Invalid search page' USING ERRCODE='22023'; END IF;
  IF requested_search IS NOT NULL THEN
    -- The TS boundary canonicalizes NFC/Unicode trim with normalizeTapTimeNameV1.
    -- Keep the predecessor's capabilities; no additional helper grants are needed.
    IF length(requested_search) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'Invalid search' USING ERRCODE='22023'; END IF;
  END IF;

  WITH visible_customers AS MATERIALIZED (
    SELECT customer.id,customer.display_name,customer.active
    FROM taptime_server.customers customer
    -- D-099: choose the latest binding before checking today's manager grants.
    -- Historical entry locations never determine this scope. The ID breaks time ties.
    LEFT JOIN LATERAL (
      SELECT binding.location_id
      FROM taptime_server.work_target_location_assignments binding
      WHERE binding.organization_id=org AND binding.target_type='customer' AND binding.target_id=customer.id
      ORDER BY binding.assigned_at DESC,binding.id DESC
      LIMIT 1
    ) last_binding ON NOT customer.active
    WHERE customer.organization_id=org
      AND NOT taptime_server.target_not_assigned_v1(org,'customer',customer.id,false) AND (
      actor_role='administrator'
      OR (customer.active AND (
        (actor_role='employee' AND NOT locations_enabled)
        OR (locations_enabled AND EXISTS (
          SELECT 1 FROM taptime_server.work_target_location_assignments binding
          JOIN taptime_server.locations location ON location.organization_id=binding.organization_id AND location.id=binding.location_id AND location.active
          WHERE binding.organization_id=org AND binding.target_type='customer' AND binding.target_id=customer.id AND binding.revoked_at IS NULL
            AND ((actor_role='standortleitung' AND EXISTS (
              SELECT 1 FROM taptime_server.membership_management_location_grants grant_row
              WHERE grant_row.organization_id=org AND grant_row.membership_id=actor_id
                AND grant_row.location_id=binding.location_id AND grant_row.revoked_at IS NULL
            )) OR (actor_role='employee' AND EXISTS (
              SELECT 1 FROM taptime_server.membership_home_location_assignments home
              WHERE home.organization_id=org AND home.membership_id=actor_id
                AND home.location_id=binding.location_id AND home.revoked_at IS NULL
            )))
        ))
      ))
      -- Own historical hours survive deactivation even without a location binding.
      -- visible_records restricts employees to their own records; totals hides empty customers.
      OR (NOT customer.active AND (
        actor_role='employee'
        OR (actor_role='standortleitung' AND locations_enabled AND last_binding.location_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM taptime_server.membership_management_location_grants grant_row
          WHERE grant_row.organization_id=org AND grant_row.membership_id=actor_id
            AND grant_row.location_id=last_binding.location_id AND grant_row.revoked_at IS NULL
        ))
      ))
    )
  ), visible_records AS MATERIALIZED (
    SELECT record.target_id,record.effective_stopped_at,duration.work_seconds
    FROM taptime_server.effective_time_records_v2 record
    JOIN visible_customers customer ON customer.id=record.target_id
    CROSS JOIN LATERAL taptime_server.time_record_duration_v1(record.organization_id,
      record.canonical_time_entry_id,record.effective_started_at,record.effective_stopped_at) duration
    WHERE record.organization_id=org AND record.target_type='customer'
      AND record.effective_started_at>=from_inclusive AND record.effective_started_at<to_exclusive
      AND (actor_role IN ('administrator','standortleitung') OR record.user_id=actor_user)
  ), totals_by_customer AS MATERIALIZED (
    SELECT record.target_id,sum(record.work_seconds)::bigint AS seconds,
      bool_or(record.effective_stopped_at IS NULL) AS running
    FROM visible_records record GROUP BY record.target_id
  )
  SELECT COALESCE(jsonb_agg(item.value ORDER BY item.display_name COLLATE "und-x-icu",item.id),'[]'::jsonb) INTO result
  FROM (
    SELECT customer.id,customer.display_name,
      jsonb_build_object('customerId',customer.id,'displayName',customer.display_name,'active',customer.active,
        'workDurationSeconds',COALESCE(totals.seconds,0::bigint),'running',COALESCE(totals.running,false))
      || CASE WHEN actor_role='employee' THEN '{}'::jsonb ELSE jsonb_build_object(
        'quotaSeconds',quota.minutes*60,
        'quotaStage',CASE WHEN quota.minutes IS NULL THEN 'none'
          WHEN COALESCE(totals.seconds,0::bigint)>=quota.minutes*60 THEN 'exceeded'
          WHEN COALESCE(totals.seconds,0::bigint)*10>=quota.minutes::bigint*60*9 THEN 'warning' ELSE 'ok' END) END AS value
    FROM visible_customers customer
    LEFT JOIN totals_by_customer totals ON totals.target_id=customer.id
    LEFT JOIN LATERAL (
      SELECT setting.minutes FROM taptime_server.customer_quota_settings setting
      WHERE reader.actor_role<>'employee' AND setting.organization_id=org
        AND setting.customer_id=customer.id AND setting.set_at<to_exclusive
      ORDER BY setting.set_at DESC,setting.sequence DESC LIMIT 1
    ) quota ON true
    WHERE (customer.active OR COALESCE(totals.seconds,0::bigint)>0 OR COALESCE(totals.running,false))
      AND (requested_search IS NULL OR strpos(lower(customer.display_name COLLATE "und-x-icu"),lower(requested_search COLLATE "und-x-icu"))>0)
      AND (after_id IS NULL OR (customer.display_name COLLATE "und-x-icu",customer.id)>(after_display_name COLLATE "und-x-icu",after_id))
    ORDER BY customer.display_name COLLATE "und-x-icu",customer.id LIMIT requested_limit
  ) item;
  RETURN jsonb_build_object('version','customer-hours.v3','scope',CASE WHEN actor_role='employee' THEN 'self' ELSE 'people' END,
    'asOf',to_char(transaction_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'customers',result);
END
$function$;

CREATE OR REPLACE FUNCTION taptime_server.read_customer_hours_detail_v1(from_inclusive timestamp with time zone, to_exclusive timestamp with time zone, requested_customer_id uuid, after_display_name text, after_id uuid, requested_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
<<reader>>
DECLARE
  org uuid := NULLIF(current_setting('app.organization_id',true),'')::uuid;
  actor_id uuid := NULLIF(current_setting('app.membership_id',true),'')::uuid;
  actor_user uuid := NULLIF(current_setting('app.user_id',true),'')::uuid;
  actor_role text;
  locations_enabled boolean;
  result jsonb;
BEGIN
  -- No requested role, person, location or tenant. The live membership is authoritative,
  -- including when the session's role hint is stale or forged.
  SELECT member.role,organization.locations_enabled INTO actor_role,locations_enabled
    FROM taptime_server.memberships member
    JOIN taptime_server.organizations organization ON organization.id=member.organization_id AND organization.status='active'
    WHERE member.organization_id=org AND member.id=actor_id AND member.user_id=actor_user AND member.revoked_at IS NULL;
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_mobile_own_time_reader'
    OR actor_role IS NULL OR actor_role NOT IN ('administrator','standortleitung','employee')
  THEN RAISE EXCEPTION 'Customer read capability rejected' USING ERRCODE='42501'; END IF;
  IF from_inclusive IS NULL OR to_exclusive IS NULL OR to_exclusive<=from_inclusive
    OR to_exclusive-from_inclusive>taptime_server.maximum_calendar_month_range()
    OR from_inclusive IS DISTINCT FROM (date_trunc('month',from_inclusive AT TIME ZONE 'Europe/Berlin') AT TIME ZONE 'Europe/Berlin')
    OR to_exclusive IS DISTINCT FROM ((from_inclusive AT TIME ZONE 'Europe/Berlin'+interval '1 month') AT TIME ZONE 'Europe/Berlin')
  THEN RAISE EXCEPTION 'Invalid calendar month' USING ERRCODE='22023'; END IF;

  IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 51
    OR (after_display_name IS NULL) <> (after_id IS NULL)
  THEN RAISE EXCEPTION 'Invalid search page' USING ERRCODE='22023'; END IF;

  WITH visible_customers AS MATERIALIZED (
    SELECT customer.id,customer.display_name,customer.active
    FROM taptime_server.customers customer
    -- D-099: choose the latest binding before checking today's manager grants.
    -- Historical entry locations never determine this scope. The ID breaks time ties.
    LEFT JOIN LATERAL (
      SELECT binding.location_id
      FROM taptime_server.work_target_location_assignments binding
      WHERE binding.organization_id=org AND binding.target_type='customer' AND binding.target_id=customer.id
      ORDER BY binding.assigned_at DESC,binding.id DESC
      LIMIT 1
    ) last_binding ON NOT customer.active
    WHERE customer.id=requested_customer_id AND customer.organization_id=org
      AND NOT taptime_server.target_not_assigned_v1(org,'customer',customer.id,false) AND (
      actor_role='administrator'
      OR (customer.active AND (
        (actor_role='employee' AND NOT locations_enabled)
        OR (locations_enabled AND EXISTS (
          SELECT 1 FROM taptime_server.work_target_location_assignments binding
          JOIN taptime_server.locations location ON location.organization_id=binding.organization_id AND location.id=binding.location_id AND location.active
          WHERE binding.organization_id=org AND binding.target_type='customer' AND binding.target_id=customer.id AND binding.revoked_at IS NULL
            AND ((actor_role='standortleitung' AND EXISTS (
              SELECT 1 FROM taptime_server.membership_management_location_grants grant_row
              WHERE grant_row.organization_id=org AND grant_row.membership_id=actor_id
                AND grant_row.location_id=binding.location_id AND grant_row.revoked_at IS NULL
            )) OR (actor_role='employee' AND EXISTS (
              SELECT 1 FROM taptime_server.membership_home_location_assignments home
              WHERE home.organization_id=org AND home.membership_id=actor_id
                AND home.location_id=binding.location_id AND home.revoked_at IS NULL
            )))
        ))
      ))
      -- Own historical hours survive deactivation even without a location binding.
      -- visible_records restricts employees to their own records; totals hides empty customers.
      OR (NOT customer.active AND (
        actor_role='employee'
        OR (actor_role='standortleitung' AND locations_enabled AND last_binding.location_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM taptime_server.membership_management_location_grants grant_row
          WHERE grant_row.organization_id=org AND grant_row.membership_id=actor_id
            AND grant_row.location_id=last_binding.location_id AND grant_row.revoked_at IS NULL
        ))
      ))
    )
  ), visible_records AS MATERIALIZED (
    SELECT record.*,duration.work_seconds
    FROM taptime_server.effective_time_records_v2 record
    JOIN visible_customers customer ON customer.id=record.target_id
    CROSS JOIN LATERAL taptime_server.time_record_duration_v1(record.organization_id,
      record.canonical_time_entry_id,record.effective_started_at,record.effective_stopped_at) duration
    WHERE record.organization_id=org AND record.target_type='customer'
      AND record.effective_started_at>=from_inclusive AND record.effective_started_at<to_exclusive
      AND (actor_role IN ('administrator','standortleitung') OR record.user_id=actor_user)
  )
  SELECT item.value INTO result FROM (
    SELECT
      jsonb_build_object('customerId',customer.id,'displayName',customer.display_name,'active',customer.active,
        'workDurationSeconds',totals.seconds,'running',totals.running)
      || CASE WHEN actor_role='employee' THEN '{}'::jsonb ELSE jsonb_build_object(
        'quotaSeconds',quota.minutes*60,
        'quotaStage',CASE WHEN quota.minutes IS NULL THEN 'none'
          WHEN totals.seconds>=quota.minutes*60 THEN 'exceeded'
          WHEN totals.seconds*10>=quota.minutes::bigint*60*9 THEN 'warning' ELSE 'ok' END) END
      || CASE WHEN actor_role='employee' THEN jsonb_build_object('days',(
        SELECT COALESCE(jsonb_agg(jsonb_build_object('date',day.date,'workDurationSeconds',day.seconds,'running',day.running) ORDER BY day.date),'[]'::jsonb)
        FROM (SELECT (record.effective_started_at AT TIME ZONE 'Europe/Berlin')::date AS date,
          sum(record.work_seconds)::bigint AS seconds,bool_or(record.effective_stopped_at IS NULL) AS running
          FROM visible_records record WHERE record.target_id=customer.id GROUP BY 1) day
      )) ELSE jsonb_build_object('people',(
        SELECT COALESCE(jsonb_agg(jsonb_build_object('membershipId',person.id,'displayName',person.display_name,
          'workDurationSeconds',person.seconds,'running',person.running) ORDER BY person.display_name COLLATE "und-x-icu",person.id),'[]'::jsonb)
        FROM (SELECT * FROM (SELECT member.id,COALESCE(NULLIF(member.display_name,''),CASE member.role WHEN 'administrator' THEN 'Administrator' WHEN 'standortleitung' THEN 'Standortleitung' ELSE 'Mitarbeiter' END) AS display_name,
          sum(record.work_seconds)::bigint AS seconds,bool_or(record.effective_stopped_at IS NULL) AS running
          FROM visible_records record JOIN taptime_server.memberships member ON member.organization_id=org AND member.user_id=record.user_id
          WHERE record.target_id=customer.id GROUP BY member.id,member.display_name) all_people
          WHERE after_id IS NULL OR (all_people.display_name COLLATE "und-x-icu",all_people.id)>(after_display_name COLLATE "und-x-icu",after_id)
          ORDER BY all_people.display_name COLLATE "und-x-icu",all_people.id LIMIT requested_limit) person
      )) END AS value
    FROM visible_customers customer
    CROSS JOIN LATERAL (SELECT COALESCE(sum(record.work_seconds),0)::bigint AS seconds,
      COALESCE(bool_or(record.effective_stopped_at IS NULL),false) AS running
      FROM visible_records record WHERE record.target_id=customer.id) totals
    LEFT JOIN LATERAL (
      SELECT setting.minutes FROM taptime_server.customer_quota_settings setting
      WHERE reader.actor_role<>'employee' AND setting.organization_id=org
        AND setting.customer_id=customer.id AND setting.set_at<to_exclusive
      ORDER BY setting.set_at DESC,setting.sequence DESC LIMIT 1
    ) quota ON true
    WHERE customer.active OR totals.seconds>0 OR totals.running
  ) item;
  IF result IS NULL THEN RETURN jsonb_build_object('status','not_found'); END IF;
  IF actor_role='employee' AND after_id IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid detail page' USING ERRCODE='22023';
  END IF;
  RETURN jsonb_build_object('version','customer-hours.detail.v1','scope',CASE WHEN actor_role='employee' THEN 'self' ELSE 'people' END,
    'asOf',to_char(transaction_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'customer',result-'people'-'days') || CASE WHEN actor_role='employee'
      THEN jsonb_build_object('days',result->'days') ELSE jsonb_build_object('people',result->'people') END;
END
$function$;

CREATE OR REPLACE FUNCTION taptime_server.membership_may_choose_time_target_v1(requested_organization_id uuid, requested_membership_id uuid, requested_target_type text, requested_target_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT taptime_server.membership_target_in_scope_v1(requested_organization_id,requested_membership_id,
           requested_target_type,requested_target_id)
    AND NOT taptime_server.target_not_assigned_v1(requested_organization_id,requested_target_type,requested_target_id,false)
$function$;

CREATE OR REPLACE FUNCTION taptime_server.lock_active_work_target_v1(requested_organization_id uuid, requested_target_type text, requested_target_id uuid)
 RETURNS TABLE(target_type text, target_id uuid, active boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF pg_catalog.current_setting('role', true) <> 'taptime_server_lifecycle'
    OR requested_organization_id IS DISTINCT FROM NULLIF(
      pg_catalog.current_setting('app.organization_id', true), ''
    )::uuid
    OR requested_target_type NOT IN ('customer', 'project', 'general_work')
  THEN
    RAISE EXCEPTION 'WorkTarget lock rejected' USING ERRCODE = '42501';
  END IF;

  -- The assignment command locks the same target. Check in a new statement
  -- after acquiring the lock so a concurrent revocation is visible.
  SELECT target.target_type, target.target_id, target.active INTO target_type, target_id, active
  FROM taptime_server.work_targets AS target
  WHERE target.organization_id = requested_organization_id
    AND target.target_type = requested_target_type
    AND target.target_id = requested_target_id
  FOR UPDATE;
  IF FOUND AND NOT taptime_server.target_not_assigned_v1(requested_organization_id,target_type,target_id,true)
  THEN RETURN NEXT; END IF;
END
$function$;

CREATE OR REPLACE FUNCTION taptime_server.lock_offline_capture_projection_v1(requested_organization_id uuid)
 RETURNS TABLE(assignment_id uuid, nfc_tag_id uuid, target_type text, target_customer_id uuid, display_name text, canonical_payload text, assignment_row_version bigint, customer_row_version bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF pg_catalog.current_setting('role', true) <> 'taptime_offline_lease_issuer'
    OR requested_organization_id IS NULL
    OR requested_organization_id <> NULLIF(
      pg_catalog.current_setting('app.organization_id', true), ''
    )::uuid
  THEN
    RAISE EXCEPTION 'Offline projection capability rejected' USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM taptime_server.work_targets target WHERE target.organization_id=requested_organization_id
    AND target.target_type='customer' ORDER BY target.target_id FOR SHARE;
  RETURN QUERY
  SELECT assignment.id, tag.id, assignment.target_type,
         CASE WHEN taptime_server.target_not_assigned_v1(requested_organization_id,assignment.target_type,assignment.target_customer_id,true)
           THEN assignment.id ELSE assignment.target_customer_id END,
         CASE WHEN taptime_server.target_not_assigned_v1(requested_organization_id,assignment.target_type,assignment.target_customer_id,true)
           THEN 'Karte zur Prüfung' ELSE customer.display_name END, tag.payload_value, assignment.row_version, customer.row_version
  FROM taptime_server.nfc_assignments AS assignment
  JOIN taptime_server.nfc_tags AS tag
    ON tag.organization_id = assignment.organization_id
   AND tag.id = assignment.nfc_tag_id
  JOIN taptime_server.customers AS customer
    ON customer.organization_id = assignment.organization_id
   AND customer.id = assignment.target_customer_id
  WHERE assignment.organization_id = requested_organization_id
    AND assignment.active
    AND assignment.valid_to IS NULL
    AND customer.active
    AND customer.deactivated_at IS NULL
    AND taptime_server.membership_target_in_scope_v1(requested_organization_id,
      nullif(current_setting('app.membership_id',true),'')::uuid,assignment.target_type,assignment.target_customer_id)
  ORDER BY assignment.id
  FOR SHARE OF assignment, tag, customer;
END
$function$;

CREATE OR REPLACE FUNCTION taptime_server.lock_offline_capture_projection_v2(requested_organization_id uuid)
 RETURNS TABLE(item_type text, assignment_id uuid, nfc_tag_id uuid, target_type text, target_id uuid, display_name text, canonical_payload text, assignment_row_version bigint, target_row_version bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF pg_catalog.current_setting('role', true) <> 'taptime_offline_lease_issuer'
    OR requested_organization_id IS NULL
    OR requested_organization_id <> NULLIF(
      pg_catalog.current_setting('app.organization_id', true), ''
    )::uuid
  THEN
    RAISE EXCEPTION 'Offline v2 projection capability rejected' USING ERRCODE = '42501';
  END IF;

  PERFORM target.target_id
  FROM taptime_server.work_targets AS target
  WHERE target.organization_id = requested_organization_id
    AND target.active
  FOR SHARE;

  PERFORM assignment.id
  FROM taptime_server.nfc_assignments AS assignment
  JOIN taptime_server.nfc_tags AS tag
    ON tag.organization_id = assignment.organization_id
   AND tag.id = assignment.nfc_tag_id
  WHERE assignment.organization_id = requested_organization_id
    AND assignment.active
    AND assignment.valid_to IS NULL
  FOR SHARE OF assignment, tag;

  RETURN QUERY
  SELECT 'nfc_assignment'::text, assignment.id, tag.id, target.target_type,
         CASE WHEN taptime_server.target_not_assigned_v1(requested_organization_id,assignment.target_type,assignment.target_customer_id,true)
           THEN assignment.id ELSE target.target_id END,
         CASE WHEN taptime_server.target_not_assigned_v1(requested_organization_id,assignment.target_type,assignment.target_customer_id,true)
           THEN 'Karte zur Prüfung' ELSE target.display_name END, tag.payload_value,
         assignment.row_version, target.row_version
  FROM taptime_server.nfc_assignments AS assignment
  JOIN taptime_server.nfc_tags AS tag
    ON tag.organization_id = assignment.organization_id
   AND tag.id = assignment.nfc_tag_id
  JOIN taptime_server.work_targets AS target
    ON target.organization_id = assignment.organization_id
   AND target.target_type = assignment.target_type
   AND target.target_id = assignment.target_customer_id
  WHERE assignment.organization_id = requested_organization_id
    AND assignment.active
    AND assignment.valid_to IS NULL
    AND target.active
    AND taptime_server.membership_target_in_scope_v1(requested_organization_id,
      nullif(current_setting('app.membership_id',true),'')::uuid,target.target_type,target.target_id)
  UNION ALL
  SELECT 'manual_target'::text, NULL::uuid, NULL::uuid, target.target_type,
         target.target_id, target.display_name, NULL::text, NULL::bigint,
         target.row_version
  FROM taptime_server.work_targets AS target
  WHERE target.organization_id = requested_organization_id
    AND target.active
    AND NOT taptime_server.target_not_assigned_v1(requested_organization_id,target.target_type,target.target_id,true)
    AND taptime_server.membership_target_in_scope_v1(requested_organization_id,
      nullif(current_setting('app.membership_id',true),'')::uuid,target.target_type,target.target_id)
  ORDER BY 1, 5;
END
$function$;

CREATE OR REPLACE FUNCTION taptime_server.lock_offline_capture_projection_v3(requested_organization_id uuid)
 RETURNS TABLE(item_type text, subject_type text, assignment_id uuid, nfc_tag_id uuid, target_type text, target_id uuid, display_name text, canonical_payload text, assignment_row_version bigint, target_row_version bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF pg_catalog.current_setting('role', true) <> 'taptime_offline_lease_issuer'
    OR requested_organization_id IS DISTINCT FROM NULLIF(
      pg_catalog.current_setting('app.organization_id', true), ''
    )::uuid
  THEN
    RAISE EXCEPTION 'Offline v3 projection capability rejected' USING ERRCODE = '42501';
  END IF;

  PERFORM target.target_id
  FROM taptime_server.work_targets AS target
  WHERE target.organization_id = requested_organization_id AND target.active
  FOR SHARE;

  PERFORM assignment.id
  FROM taptime_server.nfc_assignments AS assignment
  JOIN taptime_server.nfc_tags AS tag
    ON tag.organization_id = assignment.organization_id
   AND tag.id = assignment.nfc_tag_id
  WHERE assignment.organization_id = requested_organization_id
    AND assignment.active AND assignment.valid_to IS NULL
  FOR SHARE OF assignment, tag;

  RETURN QUERY
  SELECT 'nfc_assignment'::text, assignment.assignment_type, assignment.id, tag.id,
         target.target_type, CASE WHEN taptime_server.target_not_assigned_v1(requested_organization_id,assignment.target_type,assignment.target_customer_id,true)
           THEN assignment.id ELSE target.target_id END,
         CASE WHEN assignment.assignment_type = 'break' THEN 'Pause'
              WHEN taptime_server.target_not_assigned_v1(requested_organization_id,assignment.target_type,assignment.target_customer_id,true)
              THEN 'Karte zur Prüfung' ELSE target.display_name END,
         tag.payload_value, assignment.row_version, target.row_version
  FROM taptime_server.nfc_assignments AS assignment
  JOIN taptime_server.nfc_tags AS tag
    ON tag.organization_id = assignment.organization_id
   AND tag.id = assignment.nfc_tag_id
  LEFT JOIN taptime_server.work_targets AS target
    ON target.organization_id = assignment.organization_id
   AND target.target_type = assignment.target_type
   AND target.target_id = assignment.target_customer_id
  WHERE assignment.organization_id = requested_organization_id
    AND assignment.active AND assignment.valid_to IS NULL
    AND (assignment.assignment_type = 'break' OR (target.active AND
      taptime_server.membership_target_in_scope_v1(requested_organization_id,
        nullif(current_setting('app.membership_id',true),'')::uuid,target.target_type,target.target_id)))
  UNION ALL
  SELECT 'manual_target'::text, 'work'::text, NULL::uuid, NULL::uuid,
         target.target_type, target.target_id, target.display_name,
         NULL::text, NULL::bigint, target.row_version
  FROM taptime_server.work_targets AS target
  WHERE target.organization_id = requested_organization_id AND target.active
    AND NOT taptime_server.target_not_assigned_v1(requested_organization_id,target.target_type,target.target_id,true)
    AND taptime_server.membership_target_in_scope_v1(requested_organization_id,
      nullif(current_setting('app.membership_id',true),'')::uuid,target.target_type,target.target_id)
  UNION ALL
  SELECT 'manual_break'::text, 'break'::text, NULL::uuid, NULL::uuid,
         NULL::text, NULL::uuid, 'Pause'::text, NULL::text, NULL::bigint, NULL::bigint
  ORDER BY 1, 6 NULLS FIRST;
END
$function$;

ALTER TABLE taptime_server.canonical_decisions DROP CONSTRAINT canonical_decisions_result_shape_v5,
  ADD CONSTRAINT canonical_decisions_result_shape_v5 CHECK (
    (
      decision_type IN ('time_entry_started', 'time_entry_stopped')
      AND subject_type = 'work'
      AND reason IS NULL
      AND time_entry_id IS NOT NULL
      AND active_time_entry_id IS NULL
      AND (decision_type='time_entry_stopped' OR break_interval_id IS NULL)
      AND active_break_interval_id IS NULL
      AND previous_work_event_id IS NULL
    )
    OR (
      decision_type IN ('break_started', 'break_stopped')
      AND subject_type = 'break'
      AND reason IS NULL
      AND time_entry_id IS NOT NULL
      AND active_time_entry_id IS NULL
      AND break_interval_id IS NOT NULL
      AND active_break_interval_id IS NULL
      AND previous_work_event_id IS NULL
    )
    OR (
      decision_type = 'duplicate_scan_ignored'
      AND reason IS NULL
      AND time_entry_id IS NULL
      AND active_time_entry_id IS NULL
      AND break_interval_id IS NULL
      AND active_break_interval_id IS NULL
      AND previous_work_event_id IS NOT NULL
      AND previous_work_event_id <> work_event_id
    )
    OR (
      decision_type = 'active_entry_for_other_target_rejected'
      AND subject_type = 'work'
      AND reason IS NULL
      AND time_entry_id IS NULL
      AND active_time_entry_id IS NOT NULL
      AND break_interval_id IS NULL
      AND active_break_interval_id IS NULL
      AND previous_work_event_id IS NULL
    )
    OR (
      decision_type = 'break_without_active_time_entry_rejected'
      AND subject_type = 'break'
      AND reason IS NULL
      AND time_entry_id IS NULL
      AND active_time_entry_id IS NULL
      AND break_interval_id IS NULL
      AND active_break_interval_id IS NULL
      AND previous_work_event_id IS NULL
    )
    OR (
      decision_type = 'work_trigger_during_break_rejected'
      AND subject_type = 'work'
      AND reason IS NULL
      AND time_entry_id IS NULL
      AND active_time_entry_id IS NOT NULL
      AND break_interval_id IS NULL
      AND active_break_interval_id IS NOT NULL
      AND previous_work_event_id IS NULL
    )
    OR (
      decision_type = 'escalation_required'
      AND reason IN (
        'sun_proof_missing', 'sun_proof_invalid', 'sun_uid_mismatch', 'sun_counter_reused', 'sun_counter_stale',
        'work_location_unavailable', 'target_not_assigned',
        'administration_stopped',
        'capture_time_out_of_bounds',
        'active_time_entry_organization_mismatch',
        'active_time_entry_user_mismatch',
        'previous_work_event_organization_mismatch',
        'previous_work_event_user_mismatch',
        'previous_work_event_target_mismatch',
        'previous_work_event_subject_mismatch',
        'active_break_organization_mismatch',
        'active_break_user_mismatch',
        'active_break_time_entry_mismatch',
        'work_event_precedes_active_break',
        'work_event_precedes_active_time_entry',
        'work_event_precedes_previous_accepted_work_event'
      )
      AND time_entry_id IS NULL
      AND active_time_entry_id IS NULL
      AND break_interval_id IS NULL
      AND active_break_interval_id IS NULL
      AND previous_work_event_id IS NULL
    )
  );

-- Recovery must compare the exact target reference present in the issued lease.
CREATE OR REPLACE FUNCTION taptime_server.receive_restore_evidence_v1(requested jsonb, requested_hash text, requested_binding bytea, requested_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
    lease.lease_schema_version IS DISTINCT FROM (c->>'provenanceVersion')::int
    OR item.subject_type IS DISTINCT FROM coalesce(c->'workEvent'->'subject'->>'type','work')
    OR item.target_type IS DISTINCT FROM c->'workEvent'->'target'->>'targetType'
    OR (CASE WHEN item.target_masked THEN item.assignment_id ELSE item.target_customer_id END) IS DISTINCT FROM v_target_id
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
END $function$;
