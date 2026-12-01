-- D-177: restrict both index bounds before grouping effective records by Berlin month.
CREATE OR REPLACE FUNCTION taptime_server.organization_monthly_usage_v1(org uuid, as_at timestamptz, founded_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  -- Inline the shared bound so both comparisons reach the base indexes.
  WITH frame AS NOT MATERIALIZED (
    SELECT date_trunc('month', as_at AT TIME ZONE 'Europe/Berlin') AS current_month
  ), counts AS (
    SELECT date_trunc('month', r.effective_started_at AT TIME ZONE 'Europe/Berlin') AS month_start,
           count(DISTINCT r.user_id) AS people
    FROM taptime_server.effective_time_records_v2 r, frame
    WHERE r.organization_id = org
      AND r.effective_started_at >= (current_month - interval '3 months') AT TIME ZONE 'Europe/Berlin'
      AND r.effective_started_at < (current_month + interval '1 month') AT TIME ZONE 'Europe/Berlin'
    GROUP BY 1
  ), months AS (
    SELECT month_start, current_month, coalesce(counts.people, 0) AS people
    FROM frame
    CROSS JOIN LATERAL generate_series(current_month - interval '3 months', current_month, interval '1 month') AS series(month_start)
    LEFT JOIN counts USING (month_start)
  )
  SELECT jsonb_build_object(
    'months', jsonb_agg(jsonb_build_object('month', to_char(month_start, 'YYYY-MM'), 'people', people) ORDER BY month_start DESC),
    'average', CASE WHEN founded_at <= min(month_start) AT TIME ZONE 'Europe/Berlin'
      THEN round(avg(people) FILTER (WHERE month_start < current_month), 1) END)
  FROM months
$$;
