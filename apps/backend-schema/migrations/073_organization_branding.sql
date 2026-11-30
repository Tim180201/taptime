-- The operator creates, replaces and removes this row. The version survives removal.
-- NULL means that no operator has ever set a brand, including on pre-073 rows.
ALTER TABLE taptime_server.organizations ADD COLUMN branding_version bigint CHECK (branding_version > 0);
CREATE TABLE taptime_server.organization_branding (
  organization_id uuid PRIMARY KEY REFERENCES taptime_server.organizations(id) ON DELETE CASCADE,
  light_accent text NOT NULL CHECK (light_accent ~ '^#[0-9A-F]{6}$'),
  dark_accent text NOT NULL CHECK (dark_accent ~ '^#[0-9A-F]{6}$'),
  light_ink text NOT NULL CHECK (light_ink IN ('#FFFFFF','#0E1512')),
  dark_ink text NOT NULL CHECK (dark_ink IN ('#FFFFFF','#0E1512')),
  light_logo bytea NOT NULL CHECK (octet_length(light_logo) BETWEEN 1 AND 65536),
  dark_logo bytea NOT NULL CHECK (octet_length(dark_logo) BETWEEN 1 AND 65536)
);
ALTER TABLE taptime_server.organization_branding ENABLE ROW LEVEL SECURITY;
ALTER TABLE taptime_server.organization_branding FORCE ROW LEVEL SECURITY;
REVOKE ALL ON taptime_server.organization_branding FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON taptime_server.organization_branding TO taptime_platform_operator_owner;
GRANT SELECT ON taptime_server.organization_branding TO taptime_identity_lookup_owner;
GRANT SELECT (name,branding_version) ON taptime_server.organizations TO taptime_identity_lookup_owner;
ALTER TABLE taptime_server.platform_audit_events ADD COLUMN branding_change jsonb;

CREATE FUNCTION taptime_server.read_organization_branding_v1(org uuid, person uuid, member uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object('contractVersion',1,'organizationId',o.id,'organizationName',o.name,'version',coalesce(o.branding_version,0),'branding',
    CASE WHEN b.organization_id IS NOT NULL THEN jsonb_build_object(
      'light',jsonb_build_object('accent',b.light_accent,'onAccent',b.light_ink,'logo',replace(encode(b.light_logo,'base64'),chr(10),'')),
      'dark',jsonb_build_object('accent',b.dark_accent,'onAccent',b.dark_ink,'logo',replace(encode(b.dark_logo,'base64'),chr(10),''))) END)
  FROM taptime_server.memberships m JOIN taptime_server.organizations o ON o.id=m.organization_id
  LEFT JOIN taptime_server.organization_branding b ON b.organization_id=o.id
  WHERE current_setting('role',true)='taptime_identity_resolver' AND m.organization_id=org AND m.id=member
    AND m.user_id=person AND m.revoked_at IS NULL AND o.status='active'
$$;
ALTER FUNCTION taptime_server.read_organization_branding_v1(uuid,uuid,uuid) OWNER TO taptime_identity_lookup_owner;
REVOKE ALL ON FUNCTION taptime_server.read_organization_branding_v1(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_organization_branding_v1(uuid,uuid,uuid) TO taptime_identity_resolver;

CREATE FUNCTION taptime_server.operator_set_organization_branding_v1(command uuid,org uuid,brand jsonb,reason text,expected_version bigint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid := taptime_server.require_platform_operator_v1();
  fingerprint bytea;
  receipt taptime_server.platform_command_receipts%ROWTYPE;
  current_version bigint;
  changed taptime_server.organization_branding%ROWTYPE;
  metadata jsonb;
  result jsonb;
BEGIN
  IF command IS NULL OR org IS NULL OR expected_version IS NULL OR expected_version<1
    OR reason IS NULL OR length(btrim(reason)) NOT BETWEEN 1 AND 500
    OR reason !~ U&'[^\0001-\0020\007f-\00a0\1680\2000-\200f\2028-\202f\205f\2060-\206f\3000\feff]'
    THEN RETURN jsonb_build_object('status','invalid_request'); END IF;
  fingerprint := sha256(convert_to(jsonb_build_array('branding',org,brand,btrim(reason),expected_version)::text,'UTF8'));
  PERFORM pg_advisory_xact_lock(hashtextextended('taptime:operator-command:'||command::text,0));
  SELECT * INTO receipt FROM taptime_server.platform_command_receipts WHERE command_id=command;
  IF FOUND THEN
    IF receipt.operator_id=actor AND receipt.request_hash=fingerprint THEN RETURN receipt.result; END IF;
    RETURN jsonb_build_object('status','command_id_conflict');
  END IF;

  SELECT row_version INTO current_version FROM taptime_server.organizations WHERE id=org FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','not_found'); END IF;
  IF current_version<>expected_version THEN RETURN jsonb_build_object('status','conflict'); END IF;
  IF brand IS NULL THEN
    DELETE FROM taptime_server.organization_branding WHERE organization_id=org RETURNING * INTO changed;
    IF NOT FOUND THEN RETURN jsonb_build_object('status','conflict'); END IF;
  ELSE
    INSERT INTO taptime_server.organization_branding AS b
      (organization_id,light_accent,dark_accent,light_ink,dark_ink,light_logo,dark_logo)
      VALUES(org,brand#>>'{light,accent}',brand#>>'{dark,accent}',brand#>>'{light,onAccent}',brand#>>'{dark,onAccent}',
        decode(brand#>>'{light,logo}','base64'),decode(brand#>>'{dark,logo}','base64'))
      ON CONFLICT (organization_id) DO UPDATE SET light_accent=excluded.light_accent,dark_accent=excluded.dark_accent,
        light_ink=excluded.light_ink,dark_ink=excluded.dark_ink,light_logo=excluded.light_logo,dark_logo=excluded.dark_logo
      RETURNING * INTO changed;
  END IF;
  UPDATE taptime_server.organizations SET row_version=row_version+1, branding_version=coalesce(branding_version,0)+1 WHERE id=org;
  metadata := jsonb_build_object(
    'light',jsonb_build_object('accent',changed.light_accent,'sha256',encode(sha256(changed.light_logo),'hex')),
    'dark',jsonb_build_object('accent',changed.dark_accent,'sha256',encode(sha256(changed.dark_logo),'hex')));
  INSERT INTO taptime_server.platform_audit_events(operator_id,operator_principal,organization_id,command_id,action,reason,branding_change)
    VALUES(actor,'operator',org,command,CASE WHEN brand IS NULL THEN 'branding_removed' ELSE 'branding_set' END,btrim(reason),metadata);
  result := jsonb_build_object('status','succeeded','organization_id',org,'row_version',expected_version+1);
  INSERT INTO taptime_server.platform_command_receipts(command_id,operator_id,request_hash,result) VALUES(command,actor,fingerprint,result);
  RETURN result;
END $$;
ALTER FUNCTION taptime_server.operator_set_organization_branding_v1(uuid,uuid,jsonb,text,bigint) OWNER TO taptime_platform_operator_owner;
REVOKE ALL ON FUNCTION taptime_server.operator_set_organization_branding_v1(uuid,uuid,jsonb,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.operator_set_organization_branding_v1(uuid,uuid,jsonb,text,bigint) TO taptime_platform_operator;

-- Preserve older negotiated projections, including their authority check and audit.
CREATE FUNCTION taptime_server.read_operator_overview_v4() RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH overview AS MATERIALIZED (SELECT taptime_server.read_operator_overview_v3() AS data)
  SELECT jsonb_set(data,'{organizations}',coalesce((SELECT jsonb_agg(item || jsonb_build_object('branding_set',b.organization_id IS NOT NULL) ORDER BY pos)
    FROM jsonb_array_elements(data->'organizations') WITH ORDINALITY rows(item,pos)
    LEFT JOIN taptime_server.organization_branding b ON b.organization_id=(item->>'organization_id')::uuid),'[]')) FROM overview
$$;
ALTER FUNCTION taptime_server.read_operator_overview_v4() OWNER TO taptime_platform_operator_owner;
REVOKE ALL ON FUNCTION taptime_server.read_operator_overview_v4() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_operator_overview_v4() TO taptime_platform_operator;

CREATE FUNCTION taptime_server.read_platform_audit_v3(before_id bigint,page_size integer) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH audit AS MATERIALIZED (SELECT taptime_server.read_platform_audit_v2(before_id,page_size) AS data)
  SELECT CASE WHEN data->>'status'='succeeded' THEN jsonb_set(data,'{events}',coalesce((
    SELECT jsonb_agg(item || jsonb_build_object('branding_change',e.branding_change) ORDER BY pos)
    FROM jsonb_array_elements(data->'events') WITH ORDINALITY rows(item,pos)
    JOIN taptime_server.platform_audit_events e ON e.id=(item->>'id')::bigint),'[]')) ELSE data END FROM audit
$$;
ALTER FUNCTION taptime_server.read_platform_audit_v3(bigint,integer) OWNER TO taptime_platform_operator_owner;
REVOKE ALL ON FUNCTION taptime_server.read_platform_audit_v3(bigint,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_platform_audit_v3(bigint,integer) TO taptime_platform_operator;
