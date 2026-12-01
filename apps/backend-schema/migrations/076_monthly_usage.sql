-- D-176: derive the figures at read time. Both callers supply the founding
-- timestamp of the organization they already resolved.
CREATE FUNCTION taptime_server.organization_monthly_usage_v1(org uuid, as_at timestamptz, founded_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH months AS (
    SELECT month_start FROM generate_series(
      date_trunc('month',as_at AT TIME ZONE 'Europe/Berlin') - interval '3 months',
      date_trunc('month',as_at AT TIME ZONE 'Europe/Berlin'), interval '1 month') month_start
  ), counts AS (
    SELECT month_start, count(DISTINCT r.user_id) AS people
    FROM months LEFT JOIN taptime_server.effective_time_records_v2 r
      ON r.organization_id=org
      AND r.effective_started_at >= month_start AT TIME ZONE 'Europe/Berlin'
      AND r.effective_started_at < (month_start + interval '1 month') AT TIME ZONE 'Europe/Berlin'
    GROUP BY month_start
  )
  SELECT jsonb_build_object(
    'months',jsonb_agg(jsonb_build_object('month',to_char(month_start,'YYYY-MM'),'people',people) ORDER BY month_start DESC),
    'average',CASE WHEN founded_at <= min(month_start) AT TIME ZONE 'Europe/Berlin'
      THEN round(avg(people) FILTER (WHERE month_start < date_trunc('month',as_at AT TIME ZONE 'Europe/Berlin')),1) END)
  FROM counts
$$;
ALTER FUNCTION taptime_server.organization_monthly_usage_v1(uuid,timestamptz,timestamptz) OWNER TO taptime_membership_management_function_owner;
REVOKE ALL ON FUNCTION taptime_server.organization_monthly_usage_v1(uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.organization_monthly_usage_v1(uuid,timestamptz,timestamptz) TO taptime_platform_operator_owner;

CREATE FUNCTION taptime_server.read_organization_package_v2() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE package jsonb := taptime_server.read_organization_package_v1();
BEGIN
  IF package IS NULL THEN RETURN NULL; END IF;
  RETURN (SELECT jsonb_build_object('activeAccessCount',package->'activeAccessCount',
    'packageSize',package->'packageSize','monthlyUsage',
    taptime_server.organization_monthly_usage_v1(o.id,transaction_timestamp(),o.created_at))
    FROM taptime_server.organizations o WHERE o.id=nullif(current_setting('app.organization_id',true),'')::uuid);
END $$;
ALTER FUNCTION taptime_server.read_organization_package_v2() OWNER TO taptime_membership_management_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_organization_package_v2() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_organization_package_v2() TO taptime_membership_manager;

-- v4 resolves the operator and writes the single overview audit event.
CREATE FUNCTION taptime_server.read_operator_overview_v5() RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH overview AS MATERIALIZED (SELECT taptime_server.read_operator_overview_v4() AS data)
  SELECT jsonb_set(data,'{organizations}',coalesce((
    SELECT jsonb_agg(item || jsonb_build_object('monthly_usage',taptime_server.organization_monthly_usage_v1(
      (item->>'organization_id')::uuid,transaction_timestamp(),(item->>'created_at')::timestamptz)) ORDER BY pos)
    FROM jsonb_array_elements(data->'organizations') WITH ORDINALITY AS rows(item,pos)
  ),'[]')) FROM overview
$$;
ALTER FUNCTION taptime_server.read_operator_overview_v5() OWNER TO taptime_platform_operator_owner;
REVOKE ALL ON FUNCTION taptime_server.read_operator_overview_v5() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_operator_overview_v5() TO taptime_platform_operator;
