-- The immutable receipt binds the command before any external call. A second audit
-- event records the provider outcome. A reservation without that event is uncertain
-- (e.g. a lost process after sending) and must never authorize a second delivery.
CREATE INDEX platform_administrator_resend_window ON taptime_server.platform_audit_events(organization_id, created_at DESC)
  WHERE action='administrator_invitation_resend_requested';
CREATE UNIQUE INDEX platform_administrator_resend_outcome ON taptime_server.platform_audit_events(command_id)
  WHERE action='administrator_invitation_resend_finished';

CREATE FUNCTION taptime_server.operator_reserve_administrator_invitation_resend_v1(command uuid, organization uuid, requested_issuer text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid := taptime_server.require_platform_operator_v1();
  fingerprint bytea := sha256(convert_to(jsonb_build_array('administrator_resend',organization,requested_issuer)::text,'UTF8'));
  receipt taptime_server.platform_command_receipts%ROWTYPE;
  account text;
  result jsonb;
BEGIN
  PERFORM set_config('app.administrator_resend_subject','',true);
  IF command IS NULL OR organization IS NULL OR nullif(btrim(requested_issuer),'') IS NULL
    OR current_setting('transaction_isolation') <> 'read committed' THEN
    RETURN jsonb_build_object('status','invalid_request');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('taptime:operator-command:'||command::text,0));
  SELECT * INTO receipt FROM taptime_server.platform_command_receipts WHERE command_id=command;
  IF FOUND THEN
    IF receipt.operator_id<>actor OR receipt.request_hash<>fingerprint THEN
      RETURN jsonb_build_object('status','command_id_conflict');
    END IF;
    RETURN receipt.result;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('taptime:operator-admin-resend:'||organization::text,0));
  -- LEFT JOIN keeps every possible founding membership in the ambiguity check,
  -- including a second membership without a matching identity.
  SELECT min(b.subject) INTO account FROM taptime_server.memberships m
  LEFT JOIN taptime_server.identity_bindings b ON b.user_id=m.user_id AND b.issuer=requested_issuer AND b.revoked_at IS NULL
  WHERE m.organization_id=organization AND m.role='administrator' AND m.created_by_user_id=m.user_id AND m.revoked_at IS NULL
  HAVING count(*)=1 AND min(m.created_at)=(SELECT o.created_at FROM taptime_server.organizations o WHERE o.id=organization);
  IF account IS NULL OR position('@' IN account)>0 THEN
    result := jsonb_build_object('status','invitation_needs_attention');
  ELSIF EXISTS (SELECT FROM taptime_server.platform_audit_events
    WHERE organization_id=organization AND action='administrator_invitation_resend_requested'
      AND created_at>clock_timestamp()-interval '10 minutes') THEN
    result := jsonb_build_object('status','invitation_rate_limited');
  ELSE
    INSERT INTO taptime_server.platform_audit_events(operator_id,operator_principal,organization_id,command_id,action,created_at)
      VALUES(actor,'operator',organization,command,'administrator_invitation_resend_requested',clock_timestamp());
    -- Only the transaction making the reservation gets the provider subject.
    -- Retries get the identical immutable result without a new dispatch.
    PERFORM set_config('app.administrator_resend_subject',account,true);
    result := jsonb_build_object('status','reserved','organization_id',organization);
  END IF;
  INSERT INTO taptime_server.platform_command_receipts(command_id,operator_id,request_hash,result)
    VALUES(command,actor,fingerprint,result);
  RETURN result;
END $$;

CREATE FUNCTION taptime_server.operator_administrator_invitation_resend_result_v1(command uuid, outcome text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid := taptime_server.require_platform_operator_v1();
  org uuid;
BEGIN
  IF outcome NOT IN ('succeeded','invitation_already_accepted','invitation_rate_limited',
    'invitation_needs_attention','invitation_service_unavailable','account_creation_not_configured') THEN
    RETURN jsonb_build_object('status','invalid_request');
  END IF;
  SELECT (result->>'organization_id')::uuid INTO org FROM taptime_server.platform_command_receipts
    WHERE command_id=command AND operator_id=actor AND result->>'status'='reserved';
  IF org IS NULL THEN RETURN jsonb_build_object('status','command_id_conflict'); END IF;
  -- A NULL outcome only reads. Once written, the terminal result is immutable.
  IF outcome IS NOT NULL THEN
    INSERT INTO taptime_server.platform_audit_events(operator_id,operator_principal,organization_id,command_id,action,reason)
      VALUES(actor,'operator',org,command,'administrator_invitation_resend_finished',outcome)
      ON CONFLICT (command_id) WHERE action='administrator_invitation_resend_finished' DO NOTHING;
  END IF;
  SELECT reason INTO outcome FROM taptime_server.platform_audit_events
    WHERE command_id=command AND action='administrator_invitation_resend_finished';
  RETURN jsonb_build_object('status',coalesce(outcome,'invitation_needs_attention'));
END $$;

GRANT SELECT (organization_id,membership_id) ON taptime_server.membership_sign_ins TO taptime_platform_operator_owner;
CREATE FUNCTION taptime_server.read_operator_overview_v6() RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH overview AS MATERIALIZED (SELECT taptime_server.read_operator_overview_v5() AS data)
  SELECT jsonb_set(data,'{organizations}',coalesce((
    SELECT jsonb_agg(item || jsonb_build_object('first_administrator_signed_in',EXISTS (
      SELECT FROM taptime_server.memberships m JOIN taptime_server.membership_sign_ins s
        ON s.organization_id=m.organization_id AND s.membership_id=m.id
      -- The operator creates the organization and its self-created membership in
      -- the same transaction. Both creation timestamps survive role changes.
      WHERE m.organization_id=(item->>'organization_id')::uuid AND m.created_by_user_id=m.user_id
        AND m.created_at=(item->>'created_at')::timestamptz
    )) ORDER BY pos)
    FROM jsonb_array_elements(data->'organizations') WITH ORDINALITY AS rows(item,pos)
  ),'[]')) FROM overview
$$;
ALTER FUNCTION taptime_server.operator_reserve_administrator_invitation_resend_v1(uuid,uuid,text) OWNER TO taptime_platform_operator_owner;
ALTER FUNCTION taptime_server.operator_administrator_invitation_resend_result_v1(uuid,text) OWNER TO taptime_platform_operator_owner;
ALTER FUNCTION taptime_server.read_operator_overview_v6() OWNER TO taptime_platform_operator_owner;
REVOKE ALL ON FUNCTION taptime_server.operator_reserve_administrator_invitation_resend_v1(uuid,uuid,text),
  taptime_server.operator_administrator_invitation_resend_result_v1(uuid,text),taptime_server.read_operator_overview_v6() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.operator_reserve_administrator_invitation_resend_v1(uuid,uuid,text),
  taptime_server.operator_administrator_invitation_resend_result_v1(uuid,text),taptime_server.read_operator_overview_v6() TO taptime_platform_operator;
