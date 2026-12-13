ALTER TABLE taptime_server.nfc_tags ADD COLUMN sun_provisioned_counter integer;
ALTER TABLE taptime_server.nfc_tags ADD CONSTRAINT nfc_tags_provisioned_counter CHECK (
  (card_kind = 'uid' AND sun_provisioned_counter IS NULL)
  OR (card_kind = 'sun' AND sun_provisioned_counter IS NOT NULL AND sun_provisioned_counter BETWEEN 0 AND 16777215)
);

GRANT SELECT(card_kind),UPDATE(card_kind,sun_key_version,sun_provisioned_at,sun_provisioned_counter)
  ON taptime_server.nfc_tags TO taptime_admin_setup_data_function_owner;

-- Check a caller-supplied UID without granting the API role access to raw tag payloads.
CREATE FUNCTION taptime_server.lock_sun_setup_tag_v1(requested_tag uuid, requested_uid text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $lock$
DECLARE
  org uuid := NULLIF(current_setting('app.organization_id',true),'')::uuid;
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'taptime_admin_setup'
     OR NOT taptime_server.has_current_admin_setup_authority(org)
     OR NOT taptime_server.has_current_nfc_tag_setup_authority_v1(org, requested_tag)
  THEN RAISE EXCEPTION 'Card setup denied' USING ERRCODE = '42501'; END IF;
  PERFORM FROM taptime_server.nfc_tags
    WHERE organization_id = org AND id = requested_tag AND card_kind = 'uid'
      AND payload_value = 'nfc:uid:v1:' || requested_uid FOR UPDATE;
  RETURN FOUND;
END $lock$;
ALTER FUNCTION taptime_server.lock_sun_setup_tag_v1(uuid,text) OWNER TO taptime_admin_setup_data_function_owner;
REVOKE ALL ON FUNCTION taptime_server.lock_sun_setup_tag_v1(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.lock_sun_setup_tag_v1(uuid,text) TO taptime_admin_setup;

CREATE FUNCTION taptime_server.complete_sun_setup_v1(requested_tag uuid, requested_uid text, probe_counter integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $complete$
DECLARE
  org uuid := NULLIF(current_setting('app.organization_id',true),'')::uuid;
  moment timestamptz;
BEGIN
  -- Online capture takes the card row lock before the advisory lock.
  IF NOT taptime_server.lock_sun_setup_tag_v1(requested_tag, requested_uid) THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sun:' || requested_tag::text, 0));
  moment := clock_timestamp();
  UPDATE taptime_server.nfc_tags SET card_kind = 'sun', sun_key_version = 1,
    sun_provisioned_at = moment, sun_provisioned_counter = probe_counter
    WHERE organization_id = org AND id = requested_tag;
  INSERT INTO taptime_server.audit_events
    (id, organization_id, actor_user_id, event_type, entity_type, entity_id, occurred_at, correlation_id, payload)
    VALUES (gen_random_uuid(), org, NULLIF(current_setting('app.user_id',true),'')::uuid, 'NfcTagSunProvisioned', 'NfcTag',
      requested_tag, moment, current_setting('app.correlation_id'), '{}'::jsonb);
  RETURN true;
END $complete$;
ALTER FUNCTION taptime_server.complete_sun_setup_v1(uuid,text,integer) OWNER TO taptime_admin_setup_data_function_owner;
REVOKE ALL ON FUNCTION taptime_server.complete_sun_setup_v1(uuid,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.complete_sun_setup_v1(uuid,text,integer) TO taptime_admin_setup;
