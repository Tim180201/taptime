-- D-162: read only the signed-in member's pending restore evidence.

CREATE FUNCTION taptime_server.read_own_restore_reviews_v1(
  requested_organization_id uuid, requested_user_id uuid, requested_membership_id uuid
) RETURNS TABLE(work_event_id uuid, occurred_at timestamptz, total_count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $read$
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_identity_resolver'
    OR NOT EXISTS (
      SELECT FROM taptime_server.memberships m
      JOIN taptime_server.organizations o ON o.id=m.organization_id
      WHERE m.id=requested_membership_id AND m.organization_id=requested_organization_id
        AND m.user_id=requested_user_id AND m.revoked_at IS NULL AND o.status='active'
    ) THEN RAISE EXCEPTION 'Restore read authority rejected' USING ERRCODE='42501';
  END IF;

  -- The composite evidence FK binds organization and user to the validated membership PK.
  -- Resolutions likewise reference the globally unique evidence PK.
  RETURN QUERY
    SELECT e.claimed_work_event_id, (e.envelope#>>'{evidence,workEvent,occurredAt}')::timestamptz,
      count(*) OVER ()
    FROM taptime_server.restore_recovery_evidence e
    WHERE e.membership_id=requested_membership_id
      AND NOT EXISTS (SELECT FROM taptime_server.restore_recovery_resolutions r WHERE r.evidence_id=e.id)
    ORDER BY 2, e.claimed_work_event_id LIMIT 50;
END $read$;
ALTER FUNCTION taptime_server.read_own_restore_reviews_v1(uuid,uuid,uuid) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_own_restore_reviews_v1(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_own_restore_reviews_v1(uuid,uuid,uuid) TO taptime_identity_resolver;
