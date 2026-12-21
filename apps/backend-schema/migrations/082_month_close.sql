-- One row per explicitly closed or nonempty implicitly closed Berlin month.
-- Earlier gaps are empty and take the first subsequent closure's date and actor.
CREATE TABLE taptime_server.month_closures (
  organization_id uuid NOT NULL REFERENCES taptime_server.organizations(id) ON DELETE CASCADE,
  month_start date NOT NULL CHECK (isfinite(month_start) AND extract(day FROM month_start)=1),
  closed_at timestamptz NOT NULL,
  actor_membership_id uuid NOT NULL,
  seconds_by_person jsonb NOT NULL,
  usage_count bigint NOT NULL CHECK (usage_count>=0),
  PRIMARY KEY (organization_id,month_start),
  FOREIGN KEY (organization_id,actor_membership_id) REFERENCES taptime_server.memberships(organization_id,id)
);
CREATE TABLE taptime_server.month_corrections (
  organization_id uuid NOT NULL REFERENCES taptime_server.organizations(id) ON DELETE CASCADE,
  month_start date NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  time_record_id uuid NOT NULL,
  command_id uuid NOT NULL,
  user_id uuid NOT NULL,
  actor_membership_id uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason text NOT NULL,
  before_value jsonb,
  after_value jsonb,
  delta_seconds bigint NOT NULL,
  PRIMARY KEY (organization_id,month_start,changed_at,id),
  FOREIGN KEY (organization_id,user_id) REFERENCES taptime_server.memberships(organization_id,user_id),
  FOREIGN KEY (organization_id,actor_membership_id) REFERENCES taptime_server.memberships(organization_id,id)
);
ALTER TABLE taptime_server.month_closures ENABLE ROW LEVEL SECURITY;
ALTER TABLE taptime_server.month_closures FORCE ROW LEVEL SECURITY;
ALTER TABLE taptime_server.month_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE taptime_server.month_corrections FORCE ROW LEVEL SECURITY;
REVOKE ALL ON taptime_server.month_closures,taptime_server.month_corrections FROM PUBLIC;
-- Only the existing isolated function owners can reach the ledgers.
GRANT SELECT ON taptime_server.month_closures,taptime_server.month_corrections TO taptime_time_review_read_function_owner;
GRANT SELECT, INSERT ON taptime_server.month_closures TO taptime_time_review_write_function_owner;
GRANT INSERT ON taptime_server.month_corrections TO taptime_time_review_write_function_owner;
GRANT SELECT (organization_id,month_start,usage_count) ON taptime_server.month_closures TO taptime_membership_management_function_owner;
GRANT EXECUTE ON FUNCTION taptime_server.time_change_snapshot_v1(uuid,uuid,bigint),
  taptime_server.time_record_duration_v1(uuid,uuid,timestamptz,timestamptz) TO taptime_time_review_write_function_owner;

CREATE FUNCTION taptime_server.protect_month_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' AND NOT EXISTS (SELECT FROM taptime_server.organizations o WHERE o.id=OLD.organization_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Month history is immutable' USING ERRCODE='55000';
END $$;
ALTER FUNCTION taptime_server.protect_month_v1() OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.protect_month_v1() FROM PUBLIC;
CREATE TRIGGER immutable_month BEFORE UPDATE OR DELETE ON taptime_server.month_closures
  FOR EACH ROW EXECUTE FUNCTION taptime_server.protect_month_v1();
CREATE TRIGGER immutable_correction BEFORE UPDATE OR DELETE ON taptime_server.month_corrections
  FOR EACH ROW EXECUTE FUNCTION taptime_server.protect_month_v1();

-- Writers share the organization lock until commit. A closer takes it exclusively
-- before inspecting evidence, running entries, overlaps and the payroll snapshot.
-- READ COMMITTED gives the statement *after* waiting a fresh snapshot.
CREATE FUNCTION taptime_server.lock_month_v1(org uuid, closing boolean) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE key bigint := hashtextextended('month:'||org::text,0);
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Month writes require read committed' USING ERRCODE='25000';
  END IF;
  IF closing THEN PERFORM pg_advisory_xact_lock(key);
  ELSE PERFORM pg_advisory_xact_lock_shared(key); END IF;
END $$;
ALTER FUNCTION taptime_server.lock_month_v1(uuid,boolean) OWNER TO taptime_time_review_write_function_owner;
REVOKE ALL ON FUNCTION taptime_server.lock_month_v1(uuid,boolean) FROM PUBLIC;

CREATE FUNCTION taptime_server.is_month_admin_v1(org uuid, member uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT taptime_server.has_current_time_review_administrator_v1(
    org,nullif(current_setting('app.user_id',true),'')::uuid,member)
    AND EXISTS (SELECT FROM taptime_server.organizations o WHERE o.id=org AND o.status='active')
$$;
ALTER FUNCTION taptime_server.is_month_admin_v1(uuid,uuid) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.is_month_admin_v1(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.is_month_admin_v1(uuid,uuid) TO taptime_time_review_write_function_owner;

-- AFTER sees the normalized void fields and the new revision. Raising here also
-- rolls back the surrounding review decision, audit and command receipt.
CREATE FUNCTION taptime_server.guard_time_month_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $guard$
DECLARE
  org uuid := NEW.organization_id;
  through_month date;
  until_at timestamptz;
  event_at timestamptz;
  old_value jsonb;
  new_value jsonb;
  old_month date;
  new_month date;
  rev bigint;
  why text;
  old_seconds bigint := 0;
  new_seconds bigint := 0;
BEGIN
  PERFORM taptime_server.lock_month_v1(org,false);
  -- Evidence can always arrive. The shared lock orders its creation with the close.
  IF TG_TABLE_NAME IN ('work_events','offline_skipped_sequences','restore_recovery_evidence',
      'offline_event_reconciliations','canonical_decisions','audit_events') THEN RETURN NEW; END IF;
  SELECT max(month_start) INTO through_month FROM taptime_server.month_closures WHERE organization_id=org;
  IF through_month IS NULL THEN RETURN NEW; END IF;
  until_at := (through_month+interval '1 month') AT TIME ZONE 'Europe/Berlin';

  IF TG_TABLE_NAME='time_entries' THEN
    IF NEW.started_at < until_at OR (TG_OP='UPDATE' AND OLD.started_at < until_at) THEN
      RAISE EXCEPTION 'Month closed' USING ERRCODE='P0152';
    END IF;
    RETURN NEW;
  ELSIF TG_TABLE_NAME='break_intervals' THEN
    IF EXISTS (SELECT FROM taptime_server.time_entries e WHERE e.organization_id=org
        AND e.id=NEW.time_entry_id AND e.started_at<until_at) THEN
      RAISE EXCEPTION 'Month closed' USING ERRCODE='P0152';
    END IF;
    RETURN NEW;
  END IF;

  -- Even a no-change decision or a recovery into an open month must be
  -- decided by an administrator if the evidence belongs to a closed month.
  IF TG_TABLE_NAME='restore_recovery_resolutions' THEN
    SELECT (e.envelope#>>'{evidence,workEvent,occurredAt}')::timestamptz INTO STRICT event_at
      FROM taptime_server.restore_recovery_evidence e WHERE e.organization_id=org AND e.id=NEW.evidence_id;
  ELSIF TG_TABLE_NAME='offline_skip_resolutions' THEN
    SELECT s.occurred_at INTO STRICT event_at FROM taptime_server.offline_skipped_sequences s
      WHERE s.organization_id=org AND s.work_event_id=NEW.work_event_id;
  ELSIF TG_TABLE_NAME='offline_review_adjudications' THEN
    SELECT e.occurred_at INTO STRICT event_at FROM taptime_server.work_events e
      WHERE e.organization_id=org AND e.id=NEW.work_event_id;
  END IF;
  IF event_at IS NOT NULL THEN
    IF event_at>=until_at THEN RETURN NEW; END IF;
    why := NEW.reason;
  ELSIF TG_TABLE_NAME='time_record_revisions' THEN
    old_value := taptime_server.time_change_snapshot_v1(org,NEW.time_record_id,NEW.revision_number-1);
    new_value := taptime_server.time_change_snapshot_v1(org,NEW.time_record_id,NEW.revision_number);
    why := NEW.reason;
  ELSE
    SELECT coalesce(max(r.revision_number),0) INTO rev FROM taptime_server.time_record_revisions r
      WHERE r.organization_id=org AND r.time_record_id=NEW.time_record_id;
    old_value := taptime_server.time_change_snapshot_v1(org,NEW.time_record_id,rev);
    IF TG_TABLE_NAME='time_record_voids' THEN
      why := CASE NEW.reason_code WHEN 'duplicate' THEN 'Doppelt erfasst' WHEN 'misscan' THEN 'Fehlscan'
               WHEN 'other' THEN NEW.reason_text END;
    ELSE
      -- A note submitted together with a backfill is already part of that command.
      IF EXISTS (SELECT FROM taptime_server.time_record_revisions r WHERE r.organization_id=org
          AND r.time_record_id=NEW.time_record_id AND r.command_id=NEW.command_id) THEN RETURN NEW; END IF;
      why := NEW.comment;
      new_value := old_value;
    END IF;
  END IF;

  IF event_at IS NULL THEN
    IF old_value IS NULL AND new_value IS NULL THEN RAISE EXCEPTION 'Missing time record'; END IF;
    old_month := date_trunc('month',(old_value->>'startedAt')::timestamptz AT TIME ZONE 'Europe/Berlin')::date;
    new_month := date_trunc('month',(new_value->>'startedAt')::timestamptz AT TIME ZONE 'Europe/Berlin')::date;
    IF least(old_month,new_month)>through_month THEN RETURN NEW; END IF;
  END IF;
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_time_review_writer'
     OR taptime_server.is_month_admin_v1(org,NEW.actor_membership_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Month closed' USING ERRCODE='P0152';
  END IF;
  IF why IS NULL OR why !~ U&'[^\0001-\0020\007f-\00a0\1680\2000-\200f\2028-\202f\205f\2060-\206f\3000\feff]'
     OR btrim(why) IN ('Kein Grund angegeben','Selbst geändert','Selbst nachgetragen') THEN
    RAISE EXCEPTION 'Month correction requires reason' USING ERRCODE='P0153';
  END IF;
  IF event_at IS NOT NULL THEN RETURN NEW; END IF;

  IF old_value IS NOT NULL THEN
    SELECT work_seconds INTO old_seconds FROM taptime_server.time_record_duration_v1(org,NEW.time_record_id,
      (old_value->>'startedAt')::timestamptz,(old_value->>'stoppedAt')::timestamptz);
  END IF;
  IF new_value IS NOT NULL THEN
    SELECT work_seconds INTO new_seconds FROM taptime_server.time_record_duration_v1(org,NEW.time_record_id,
      (new_value->>'startedAt')::timestamptz,(new_value->>'stoppedAt')::timestamptz);
  END IF;
  -- Moving between months subtracts the old value and adds the new one.
  INSERT INTO taptime_server.month_corrections
    (organization_id,month_start,time_record_id,command_id,user_id,actor_membership_id,reason,before_value,after_value,delta_seconds)
    SELECT org,m,NEW.time_record_id,NEW.command_id,NEW.user_id,NEW.actor_membership_id,why,old_value,new_value,
      (CASE WHEN m=new_month THEN new_seconds ELSE 0 END)-(CASE WHEN m=old_month THEN old_seconds ELSE 0 END)
    FROM (SELECT old_month AS m UNION SELECT new_month) months WHERE m<=through_month;
  RETURN NEW;
END $guard$;
ALTER FUNCTION taptime_server.guard_time_month_v1() OWNER TO taptime_time_review_write_function_owner;
REVOKE ALL ON FUNCTION taptime_server.guard_time_month_v1() FROM PUBLIC;

DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['time_entries','break_intervals','time_record_revisions','time_record_voids',
      'time_record_comments','offline_review_adjudications','offline_skip_resolutions','restore_recovery_resolutions',
      'work_events','offline_skipped_sequences','restore_recovery_evidence','offline_event_reconciliations'] LOOP
    EXECUTE format('CREATE TRIGGER guard_time_month AFTER INSERT %s ON taptime_server.%I
      FOR EACH ROW EXECUTE FUNCTION taptime_server.guard_time_month_v1()',
      CASE WHEN relation_name IN ('time_entries','break_intervals') THEN 'OR UPDATE' ELSE '' END,relation_name);
  END LOOP;
END $$;
CREATE TRIGGER guard_time_month AFTER INSERT ON taptime_server.canonical_decisions FOR EACH ROW
  WHEN (NEW.decision_type='escalation_required') EXECUTE FUNCTION taptime_server.guard_time_month_v1();
CREATE TRIGGER guard_time_month AFTER INSERT ON taptime_server.audit_events FOR EACH ROW
  WHEN (NEW.event_type='LifecycleDeferred') EXECUTE FUNCTION taptime_server.guard_time_month_v1();

-- No caller-supplied tenant or timestamp. The work event has already taken the
-- shared lock. Offline replay and all old clients retain their original contracts.
CREATE FUNCTION taptime_server.capture_month_closed_v1(event_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS (SELECT FROM taptime_server.work_events e
    JOIN taptime_server.month_closures c ON c.organization_id=e.organization_id
    WHERE e.id=event_id AND e.organization_id=nullif(current_setting('app.organization_id',true),'')::uuid
      AND e.triggered_by_user_id=nullif(current_setting('app.user_id',true),'')::uuid
      AND e.occurred_at < (c.month_start+interval '1 month') AT TIME ZONE 'Europe/Berlin')
$$;
ALTER FUNCTION taptime_server.capture_month_closed_v1(uuid) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.capture_month_closed_v1(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.capture_month_closed_v1(uuid) TO taptime_offline_event_ingestor,taptime_server_lifecycle;
ALTER TABLE taptime_server.offline_event_reconciliations
  DROP CONSTRAINT offline_reconciliations_review_reason_v2,
  ADD CONSTRAINT offline_reconciliations_review_reason_v2 CHECK (review_reason IN (
    'identity_or_membership_not_current','capture_time_out_of_bounds','automatic_window_elapsed',
    'historical_configuration_not_valid','predecessor_requires_review','business_engine_escalation','customer_deleted',
    'sun_proof_missing', 'sun_proof_invalid', 'sun_uid_mismatch', 'sun_counter_reused', 'sun_counter_stale', 'month_closed'));


-- Preserve the existing reader's authorization, cursor and sources. A deferred
-- legacy receipt has no canonical decision. Its reason lives only in the audit.
ALTER FUNCTION taptime_server.read_time_review_items_v4(uuid,uuid,uuid,timestamptz,uuid,integer)
  RENAME TO read_time_review_items_before_month_close_v4;
REVOKE ALL ON FUNCTION taptime_server.read_time_review_items_before_month_close_v4(uuid,uuid,uuid,timestamptz,uuid,integer)
  FROM taptime_time_review_reader;
CREATE FUNCTION taptime_server.read_time_review_items_v4(
  requested_organization_id uuid,
  requested_actor_user_id uuid,
  requested_membership_id uuid,
  requested_after_recorded_at timestamptz,
  requested_after_work_event_id uuid,
  requested_limit integer
)
RETURNS TABLE (
  review_item_id uuid,
  source_family text,
  employee_user_id uuid,
  employee_membership_id uuid,
  employee_display_name text,
  target_type text,
  target_id uuid,
  target_display_name text,
  trigger_type text,
  occurred_at timestamptz,
  recorded_at timestamptz,
  review_reason text,
  device_sequence bigint,
  predecessor_blocked boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT e.review_item_id,e.source_family,e.employee_user_id,e.employee_membership_id,e.employee_display_name,
    e.target_type,e.target_id,e.target_display_name,e.trigger_type,e.occurred_at,e.recorded_at,
    CASE WHEN e.source_family='server_legacy' AND e.review_reason='server_lifecycle_deferred'
      THEN coalesce((SELECT a.payload->>'reason' FROM taptime_server.audit_events a
        WHERE a.organization_id=requested_organization_id AND a.work_event_id=e.review_item_id
          AND a.event_type='LifecycleDeferred' AND a.entity_type='WorkEvent'
          AND a.payload->>'reason' IN ('month_closed','automatic_window_elapsed') LIMIT 1),e.review_reason)
      ELSE e.review_reason END,e.device_sequence,e.predecessor_blocked
  FROM taptime_server.read_time_review_items_before_month_close_v4($1,$2,$3,$4,$5,$6) e
  ORDER BY e.recorded_at,e.review_item_id
$$;
ALTER FUNCTION taptime_server.read_time_review_items_v4(uuid,uuid,uuid,timestamptz,uuid,integer)
  OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_time_review_items_v4(uuid,uuid,uuid,timestamptz,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_time_review_items_v4(uuid,uuid,uuid,timestamptz,uuid,integer)
  TO taptime_time_review_reader;

-- The same unresolved sources as read_time_review_items_v5, without its page
-- limit or location scope. The first close also covers earlier, unfinished work.
CREATE FUNCTION taptime_server.month_blockers_v1(org uuid, from_at timestamptz, until_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  WITH pending AS (
    SELECT e.user_id,e.started_at AS at_time,'running' AS kind FROM taptime_server.time_entries e
      WHERE e.organization_id=org AND e.status='started'
    UNION ALL
    SELECT e.triggered_by_user_id,e.occurred_at,'review' FROM taptime_server.work_events e
      JOIN taptime_server.offline_event_reconciliations r ON r.organization_id=org AND r.work_event_id=e.id
      WHERE e.organization_id=org AND r.result_status='review_pending'
        AND NOT EXISTS (SELECT FROM taptime_server.offline_review_adjudications a
          WHERE a.organization_id=org AND a.work_event_id=e.id)
    UNION ALL
    SELECT e.triggered_by_user_id,e.occurred_at,'review' FROM taptime_server.work_events e
      JOIN (
        SELECT work_event_id FROM taptime_server.canonical_decisions WHERE organization_id=org AND decision_type='escalation_required'
        UNION
        SELECT a.work_event_id FROM taptime_server.audit_events a WHERE a.organization_id=org
          AND a.event_type='LifecycleDeferred' AND a.entity_type='WorkEvent'
          AND NOT EXISTS (SELECT FROM taptime_server.canonical_decisions d WHERE d.organization_id=org AND d.work_event_id=a.work_event_id)
      ) legacy ON legacy.work_event_id=e.id
      WHERE e.organization_id=org
        AND NOT EXISTS (SELECT FROM taptime_server.offline_event_reconciliations r WHERE r.organization_id=org AND r.work_event_id=e.id)
        AND NOT EXISTS (SELECT FROM taptime_server.offline_review_adjudications a WHERE a.organization_id=org AND a.work_event_id=e.id)
    UNION ALL
    SELECT s.user_id,s.occurred_at,'review' FROM taptime_server.offline_skipped_sequences s
      WHERE s.organization_id=org AND NOT EXISTS (SELECT FROM taptime_server.offline_skip_resolutions r
        WHERE r.organization_id=org AND r.work_event_id=s.work_event_id)
    UNION ALL
    SELECT e.user_id,(e.envelope#>>'{evidence,workEvent,occurredAt}')::timestamptz,'recovery'
      FROM taptime_server.restore_recovery_evidence e WHERE e.organization_id=org
        AND NOT EXISTS (SELECT FROM taptime_server.restore_recovery_resolutions r
          WHERE r.organization_id=org AND r.evidence_id=e.id)
  ), grouped AS (
    SELECT kind,m.id,m.display_name,to_char(at_time AT TIME ZONE 'Europe/Berlin','YYYY-MM') AS month,count(*) AS n
      FROM pending p JOIN taptime_server.memberships m ON m.organization_id=org AND m.user_id=p.user_id
      WHERE p.at_time>=from_at AND p.at_time<until_at GROUP BY 1,2,3,4
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind',kind,'membershipId',id,'person',
    coalesce(nullif(display_name,''),'Name fehlt'),'month',month,'count',n) ORDER BY month,kind,display_name,id),'[]') FROM grouped
$$;
ALTER FUNCTION taptime_server.month_blockers_v1(uuid,timestamptz,timestamptz) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.month_blockers_v1(uuid,timestamptz,timestamptz) FROM PUBLIC;

CREATE FUNCTION taptime_server.inspect_month_v1(org uuid, period date, after_at timestamptz, after_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  latest date;
  closure taptime_server.month_closures;
  from_at timestamptz:=period::timestamp AT TIME ZONE 'Europe/Berlin';
  until_at timestamptz:=(period+interval '1 month') AT TIME ZONE 'Europe/Berlin';
  blockers jsonb;
  overlap_names jsonb;
  overlap_version text;
  closed jsonb;
  changes jsonb:='[]';
BEGIN
  IF period IS NULL OR NOT isfinite(period) OR extract(day FROM period)<>1
     OR (after_at IS NULL)<>(after_id IS NULL) THEN RAISE EXCEPTION 'Invalid month' USING ERRCODE='22023'; END IF;
  SELECT max(month_start) INTO latest FROM taptime_server.month_closures WHERE organization_id=org;
  -- All notices must cover exactly the months included in the first close.
  IF latest IS NULL THEN from_at:='-infinity'; END IF;
  blockers:=taptime_server.month_blockers_v1(org,from_at,until_at);
  -- Include adjacent months: the previous maximum also catches nested intervals.
  WITH ordered AS (
    SELECT user_id,effective_started_at AS start_at,coalesce(effective_stopped_at,transaction_timestamp()) AS end_at,
      max(coalesce(effective_stopped_at,transaction_timestamp())) OVER
        (by_person ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS previous_end,
      lead(effective_started_at) OVER by_person AS next_start
    FROM taptime_server.effective_time_records_v2
    WHERE organization_id=org AND (effective_stopped_at IS NULL OR effective_stopped_at>from_at)
      AND (effective_stopped_at IS NULL OR effective_stopped_at>effective_started_at)
    WINDOW by_person AS (PARTITION BY user_id ORDER BY effective_started_at,time_record_id)
  )
  -- A fixed-size version covers the whole list across pages, including namesakes.
  SELECT coalesce(jsonb_agg(coalesce(nullif(m.display_name,''),'Name fehlt') ORDER BY m.display_name,m.id),'[]'),
    encode(sha256(convert_to(jsonb_agg(jsonb_build_array(m.id,m.display_name) ORDER BY m.id)::text,'UTF8')),'hex')
    INTO overlap_names,overlap_version FROM taptime_server.memberships m WHERE m.organization_id=org AND m.user_id IN (
      SELECT user_id FROM ordered WHERE start_at>=from_at AND start_at<until_at
        AND (previous_end>start_at OR next_start<end_at));

  IF period<=latest THEN
    SELECT * INTO STRICT closure FROM taptime_server.month_closures c
      WHERE c.organization_id=org AND c.month_start>=period ORDER BY c.month_start LIMIT 1;
    SELECT jsonb_build_object('at',to_char(closure.closed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'actor',coalesce(nullif(m.display_name,''),'Name fehlt'),
      'people',CASE WHEN closure.month_start=period THEN closure.usage_count ELSE 0 END,
      'seconds',CASE WHEN closure.month_start=period THEN
        coalesce((SELECT sum(value::bigint) FROM jsonb_each_text(closure.seconds_by_person)),0) ELSE 0 END)
      INTO closed FROM taptime_server.memberships m WHERE m.organization_id=org AND m.id=closure.actor_membership_id;
    SELECT coalesce(jsonb_agg(jsonb_build_object('at',to_char(c.changed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'id',c.id,'person',coalesce(nullif(p.display_name,''),'Name fehlt'),'actor',coalesce(nullif(a.display_name,''),'Name fehlt'),
      'reason',c.reason,'before',c.before_value,'after',c.after_value,'deltaSeconds',c.delta_seconds)
      ORDER BY c.changed_at DESC,c.id DESC),'[]') INTO changes
    FROM (SELECT * FROM taptime_server.month_corrections
      WHERE organization_id=org AND month_start=period AND (after_at IS NULL OR (changed_at,id)<(after_at,after_id))
      ORDER BY changed_at DESC,id DESC LIMIT 51) c
    JOIN taptime_server.memberships p ON p.organization_id=org AND p.user_id=c.user_id
    JOIN taptime_server.memberships a ON a.organization_id=org AND a.id=c.actor_membership_id;
  END IF;
  RETURN jsonb_build_object('month',to_char(period,'YYYY-MM'),'closedThrough',to_char(latest,'YYYY-MM'),
    'closed',closed,'blockers',blockers,'overlaps',overlap_names,'changes',changes,
    'eligible',period<date_trunc('month',clock_timestamp() AT TIME ZONE 'Europe/Berlin')
        AND (latest IS NULL OR period=latest+interval '1 month') AND blockers='[]'::jsonb)
    || CASE WHEN overlap_version IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('overlapVersion',overlap_version) END;
END $$;
ALTER FUNCTION taptime_server.inspect_month_v1(uuid,date,timestamptz,uuid) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.inspect_month_v1(uuid,date,timestamptz,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.inspect_month_v1(uuid,date,timestamptz,uuid) TO taptime_time_review_write_function_owner;

CREATE FUNCTION taptime_server.read_month_close_v1(period date, after_at timestamptz, after_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  org uuid:=nullif(current_setting('app.organization_id',true),'')::uuid;
  member uuid:=nullif(current_setting('app.membership_id',true),'')::uuid;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_time_review_reader'
    OR taptime_server.is_month_admin_v1(org,member) IS NOT TRUE
    THEN RAISE EXCEPTION 'Time target capability rejected' USING ERRCODE='42501'; END IF;
  RETURN taptime_server.inspect_month_v1(org,period,after_at,after_id);
END $$;
ALTER FUNCTION taptime_server.read_month_close_v1(date,timestamptz,uuid) OWNER TO taptime_time_review_read_function_owner;
REVOKE ALL ON FUNCTION taptime_server.read_month_close_v1(date,timestamptz,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.read_month_close_v1(date,timestamptz,uuid) TO taptime_time_review_reader;

-- Period is the idempotency key. A repeat observes the same immutable receipt.
CREATE FUNCTION taptime_server.close_month_v1(period date, seen_version text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  org uuid:=nullif(current_setting('app.organization_id',true),'')::uuid;
  member uuid:=nullif(current_setting('app.membership_id',true),'')::uuid;
  preview jsonb;
  closed_time timestamptz;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'taptime_time_review_writer' OR org IS NULL
    THEN RAISE EXCEPTION 'Time target capability rejected' USING ERRCODE='42501'; END IF;
  -- Direct one-argument SQL calls compare with the start of this command.
  -- The portal supplies the displayed version (empty string for no overlaps).
  IF seen_version IS NULL THEN
    IF taptime_server.is_month_admin_v1(org,member) IS NOT TRUE
      THEN RAISE EXCEPTION 'Time target capability rejected' USING ERRCODE='42501'; END IF;
    seen_version:=coalesce(taptime_server.inspect_month_v1(org,period,NULL,NULL)->>'overlapVersion','');
  END IF;
  PERFORM taptime_server.lock_month_v1(org,true);
  IF taptime_server.is_month_admin_v1(org,member) IS NOT TRUE
    THEN RAISE EXCEPTION 'Time target capability rejected' USING ERRCODE='42501'; END IF;
  preview:=taptime_server.inspect_month_v1(org,period,NULL,NULL);
  IF (preview->>'eligible')::boolean IS NOT TRUE THEN RETURN preview; END IF;
  IF seen_version<>coalesce(preview->>'overlapVersion','') THEN RETURN preview; END IF;
  closed_time:=clock_timestamp();
  WITH person AS (
    SELECT date_trunc('month',r.effective_started_at AT TIME ZONE 'Europe/Berlin')::date AS month_start,
      r.user_id,sum(d.work_seconds) AS seconds
    FROM taptime_server.effective_time_records_v2 r
    CROSS JOIN LATERAL taptime_server.time_record_duration_v1(org,r.canonical_time_entry_id,r.effective_started_at,r.effective_stopped_at) d
    WHERE r.organization_id=org
      AND r.effective_started_at>=CASE WHEN preview->>'closedThrough' IS NULL THEN '-infinity'
        ELSE period::timestamp AT TIME ZONE 'Europe/Berlin' END
      AND r.effective_started_at<(period+interval '1 month') AT TIME ZONE 'Europe/Berlin'
    GROUP BY 1,2
  ), totals AS (
    SELECT month_start,jsonb_object_agg(user_id,seconds) AS sums,count(*) AS people FROM person GROUP BY 1
  )
  INSERT INTO taptime_server.month_closures(organization_id,month_start,closed_at,actor_membership_id,seconds_by_person,usage_count)
    SELECT org,month_start,closed_time,member,sums,people FROM totals
    UNION ALL SELECT org,period,closed_time,member,'{}'::jsonb,0 WHERE NOT EXISTS (SELECT FROM totals WHERE month_start=period);
  RETURN taptime_server.inspect_month_v1(org,period,NULL,NULL);
END $$;
ALTER FUNCTION taptime_server.close_month_v1(date,text) OWNER TO taptime_time_review_write_function_owner;
REVOKE ALL ON FUNCTION taptime_server.close_month_v1(date,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION taptime_server.close_month_v1(date,text) TO taptime_time_review_writer;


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
    SELECT month_start, current_month, CASE WHEN c.closed_month IS NULL THEN coalesce(counts.people,0)
      WHEN c.closed_month=month_start::date THEN c.usage_count ELSE 0 END AS people
    FROM frame
    CROSS JOIN LATERAL generate_series(current_month - interval '3 months', current_month, interval '1 month') AS series(month_start)
    LEFT JOIN counts USING (month_start)
    LEFT JOIN LATERAL (
      SELECT x.month_start AS closed_month,x.usage_count FROM taptime_server.month_closures x
      WHERE x.organization_id=org AND x.month_start>=series.month_start::date
      ORDER BY x.month_start LIMIT 1
    ) c ON true
  )
  SELECT jsonb_build_object(
    'months', jsonb_agg(jsonb_build_object('month', to_char(month_start, 'YYYY-MM'), 'people', people) ORDER BY month_start DESC),
    'average', CASE WHEN founded_at <= min(month_start) AT TIME ZONE 'Europe/Berlin'
      THEN round(avg(people) FILTER (WHERE month_start < current_month), 1) END)
  FROM months
$$;
