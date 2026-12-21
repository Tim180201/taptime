-- Keep the installed clients' exact response shape. The version and name must
-- come from the same snapshot, including when a detail page is paginated.
CREATE FUNCTION taptime_server.read_customer_hours_detail_v3(timestamptz,timestamptz,uuid,text,uuid,integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE detail jsonb;
BEGIN
  detail := taptime_server.read_customer_hours_detail_v2($1,$2,$3,$4,$5,$6);
  IF detail->>'scope' IS DISTINCT FROM 'people' THEN RETURN detail; END IF;
  RETURN jsonb_set(detail,'{customer,rowVersion}',(
    SELECT to_jsonb(row_version) FROM taptime_server.customers
    WHERE id=(detail->'customer'->>'customerId')::uuid
  )) || jsonb_build_object('version','customer-hours.detail.v3');
END $$;
ALTER FUNCTION taptime_server.read_customer_hours_detail_v3(timestamptz,timestamptz,uuid,text,uuid,integer)
  OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_customer_hours_detail_v3(timestamptz,timestamptz,uuid,text,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_customer_hours_detail_v3(timestamptz,timestamptz,uuid,text,uuid,integer)
  TO taptime_mobile_own_time_reader;

-- Take the same transaction locks as v1 before comparing. A replay must reach
-- v1's actor and payload checks even if the original command changed the value.
CREATE FUNCTION taptime_server.manage_customer_v2(
  requested_customer uuid, requested_action text, requested_name text, requested_command uuid, expected_version bigint
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE org uuid:=NULLIF(current_setting('app.organization_id',true),'')::uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('taptime:t015e:location-setup:v1:'||org::text,0));
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_admin_setup'
    OR NOT taptime_server.has_current_customer_management_authority_v1(org,requested_customer)
  THEN RAISE EXCEPTION 'Customer authority rejected' USING ERRCODE='42501'; END IF;

  IF NOT EXISTS (SELECT FROM taptime_server.audit_events WHERE organization_id=org
      AND correlation_id=requested_command::text AND entity_type='Customer')
    AND EXISTS (SELECT FROM taptime_server.customers WHERE organization_id=org AND id=requested_customer
      AND row_version IS DISTINCT FROM expected_version)
  THEN RETURN 'stale'; END IF;
  RETURN taptime_server.manage_customer_v1(requested_customer,requested_action,requested_name,requested_command);
END $$;
ALTER FUNCTION taptime_server.manage_customer_v2(uuid,text,text,uuid,bigint) OWNER TO taptime_admin_setup_data_function_owner;
REVOKE ALL ON FUNCTION taptime_server.manage_customer_v2(uuid,text,text,uuid,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.manage_customer_v2(uuid,text,text,uuid,bigint) TO taptime_admin_setup;

CREATE FUNCTION taptime_server.set_customer_quota_v2(
  requested_customer uuid, requested_minutes integer, requested_command uuid, expected_minutes integer
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE org uuid:=NULLIF(current_setting('app.organization_id',true),'')::uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('customer-quota:'||org::text||':'||requested_command::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('customer-quota:'||org::text||':'||requested_customer::text,0));
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_admin_setup'
    OR NOT taptime_server.has_current_customer_management_authority_v1(org,requested_customer)
  THEN RAISE EXCEPTION 'Quota authority rejected' USING ERRCODE='42501'; END IF;

  IF NOT EXISTS (SELECT FROM taptime_server.customer_quota_settings WHERE organization_id=org AND command_id=requested_command)
  THEN
    -- Serialize a new quota with archiving the customer as well.
    PERFORM 1 FROM taptime_server.customers WHERE organization_id=org AND id=requested_customer AND active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Customer unavailable' USING ERRCODE='42501'; END IF;
    IF expected_minutes IS DISTINCT FROM (
      SELECT minutes FROM taptime_server.customer_quota_settings
      WHERE (organization_id,customer_id)=(org,requested_customer)
      ORDER BY set_at DESC,sequence DESC LIMIT 1
    ) THEN RETURN 'stale'; END IF;
  END IF;
  RETURN taptime_server.set_customer_quota_v1(requested_customer,requested_minutes,requested_command);
END $$;
ALTER FUNCTION taptime_server.set_customer_quota_v2(uuid,integer,uuid,integer) OWNER TO taptime_admin_setup_data_function_owner;
REVOKE ALL ON FUNCTION taptime_server.set_customer_quota_v2(uuid,integer,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.set_customer_quota_v2(uuid,integer,uuid,integer) TO taptime_admin_setup;

-- Both versions of manage_customer look up the original command in the audit history.
CREATE INDEX audit_events_customer_command
  ON taptime_server.audit_events (organization_id, correlation_id)
  WHERE entity_type = 'Customer';
