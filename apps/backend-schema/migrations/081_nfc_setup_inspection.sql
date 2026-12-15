-- Only an administrator setting up a card needs to distinguish an unassigned,
-- already personalised card from one that still needs a write. Keep v1/v2 exact.
CREATE FUNCTION taptime_server.inspect_nfc_tag_v3(requested_payload text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $inspect$
DECLARE
  org uuid := NULLIF(current_setting('app.organization_id', true), '')::uuid;
  result jsonb;
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'taptime_admin_setup'
     OR taptime_server.has_current_admin_setup_authority(org) IS NOT TRUE
  THEN RAISE EXCEPTION 'Card inspection denied' USING ERRCODE = '42501'; END IF;

  SELECT jsonb_build_object('status', 'succeeded', 'cardKind', tag.card_kind,
    'nfcTagId', tag.id, 'activeAssignmentId', assignment.id)
  INTO result
  FROM taptime_server.nfc_tags AS tag
  LEFT JOIN taptime_server.nfc_assignments AS assignment
    ON (assignment.organization_id, assignment.nfc_tag_id) = (tag.organization_id, tag.id)
    AND assignment.active
  WHERE tag.organization_id = org AND tag.payload_value = requested_payload;

  RETURN COALESCE(result, jsonb_build_object('status', 'succeeded', 'cardKind', NULL,
    'nfcTagId', NULL, 'activeAssignmentId', NULL));
END $inspect$;
ALTER FUNCTION taptime_server.inspect_nfc_tag_v3(text) OWNER TO taptime_admin_setup_data_function_owner;
REVOKE ALL ON FUNCTION taptime_server.inspect_nfc_tag_v3(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.inspect_nfc_tag_v3(text) TO taptime_admin_setup;
