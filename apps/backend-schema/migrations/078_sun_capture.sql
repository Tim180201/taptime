ALTER TABLE taptime_server.nfc_tags
  ADD COLUMN card_kind text NOT NULL DEFAULT 'uid',
  ADD COLUMN sun_key_version integer,
  ADD COLUMN sun_provisioned_at timestamptz,
  ADD CONSTRAINT nfc_tags_card_configuration CHECK (
    (card_kind = 'uid' AND sun_key_version IS NULL AND sun_provisioned_at IS NULL)
    OR (card_kind = 'sun' AND sun_key_version IS NOT NULL AND sun_key_version > 0 AND sun_provisioned_at IS NOT NULL)
  );

-- Capture appends a receipt for a verified counter. It lives with the original
-- event; a retry reads its durable result and never rewrites the receipt.
CREATE TABLE taptime_server.sun_accepted_counters (
  organization_id uuid NOT NULL,
  nfc_tag_id uuid NOT NULL,
  counter integer NOT NULL CHECK (counter BETWEEN 0 AND 16777215),
  work_event_id uuid NOT NULL UNIQUE,
  accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (nfc_tag_id, counter),
  FOREIGN KEY (organization_id, nfc_tag_id) REFERENCES taptime_server.nfc_tags (organization_id, id),
  FOREIGN KEY (organization_id, work_event_id) REFERENCES taptime_server.work_events (organization_id, id) ON DELETE CASCADE
);
ALTER TABLE taptime_server.sun_accepted_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE taptime_server.sun_accepted_counters FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT (organization_id, nfc_tag_id, counter, work_event_id)
  ON taptime_server.sun_accepted_counters TO taptime_server_lifecycle, taptime_offline_event_ingestor;
CREATE POLICY sun_counter_read ON taptime_server.sun_accepted_counters
  FOR SELECT TO taptime_server_lifecycle, taptime_offline_event_ingestor
  USING (organization_id = taptime_server.current_organization_id());
CREATE POLICY sun_counter_insert ON taptime_server.sun_accepted_counters
  FOR INSERT TO taptime_server_lifecycle, taptime_offline_event_ingestor
  WITH CHECK (organization_id = taptime_server.current_organization_id()
    -- The capture roles can read only their own work_events under forced RLS.
    AND EXISTS (SELECT FROM taptime_server.work_events e JOIN taptime_server.nfc_tags t
      ON t.organization_id = e.organization_id AND t.id = e.nfc_tag_id
      WHERE e.id = sun_accepted_counters.work_event_id
        AND e.nfc_tag_id = sun_accepted_counters.nfc_tag_id
        AND t.card_kind = 'sun'));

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
        'work_location_unavailable',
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

ALTER TABLE taptime_server.offline_event_reconciliations
  DROP CONSTRAINT offline_reconciliations_review_reason_v2,
  ADD CONSTRAINT offline_reconciliations_review_reason_v2 CHECK (review_reason IN (
    'identity_or_membership_not_current','capture_time_out_of_bounds','automatic_window_elapsed',
    'historical_configuration_not_valid','predecessor_requires_review','business_engine_escalation','customer_deleted',
    'sun_proof_missing', 'sun_proof_invalid', 'sun_uid_mismatch', 'sun_counter_reused', 'sun_counter_stale'));
