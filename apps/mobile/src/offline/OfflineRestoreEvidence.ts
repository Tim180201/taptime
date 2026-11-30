import { isRestoreEvidenceCommandV2, isRestoreEvidenceCommandV1,
  type RestoreEvidenceReceiptV1, type OfflineLifecycleEventResultV4 } from '@taptime/offline-sync-contract';
import type { OfflineDatabaseConnection, OfflineDatabaseOwner } from './OfflineCaptureDatabase';
import { evidenceDigest, type RestoreCommand } from './OfflineEvidence';

export const OFFLINE_SCHEMA_V8_TO_V9 = `
ALTER TABLE offline_owner ADD COLUMN restore_operation_id TEXT;
ALTER TABLE offline_owner ADD COLUMN restore_rebind_pending INTEGER NOT NULL DEFAULT 0 CHECK(restore_rebind_pending IN (0,1));
CREATE TABLE offline_restore_delivery (
  work_event_id TEXT PRIMARY KEY,
  device_sequence INTEGER NOT NULL UNIQUE,
  operation_id TEXT NOT NULL,
  local_state TEXT NOT NULL CHECK(local_state IN ('confirmed','pending')),
  answered INTEGER NOT NULL DEFAULT 0 CHECK(answered IN (0,1)),
  receipt_operation TEXT,
  evidence_id TEXT,
  CHECK ((receipt_operation IS NULL) = (evidence_id IS NULL))
) STRICT;
CREATE TABLE offline_restore_offers (
  work_event_id TEXT NOT NULL REFERENCES offline_restore_delivery(work_event_id) ON DELETE CASCADE,
  operation_id TEXT NOT NULL,
  PRIMARY KEY(work_event_id,operation_id)
) STRICT;
CREATE TABLE offline_quarantine_restore_archives (
  work_event_id TEXT PRIMARY KEY REFERENCES offline_protected_quarantine(quarantine_id),
  operation_id TEXT NOT NULL, receipt_id TEXT NOT NULL, device_sequence INTEGER NOT NULL,
  evidence_id TEXT, digest TEXT NOT NULL
) STRICT;
CREATE VIEW offline_transferred_quarantine AS
  SELECT work_event_id FROM offline_quarantine_restore_archives
  UNION ALL SELECT work_event_id FROM offline_restore_delivery WHERE answered=1;
`;

export interface RestoreDelivery {
  readonly command: RestoreCommand;
  readonly answered: boolean;
  readonly evidenceId: string | null;
  readonly receiptOperation: string | null;
}

// The owner marker and the set of already present originals commit together.
// Captures appended later do not join this snapshot, even after restarting the app.
export async function snapshotRestore(tx: OfflineDatabaseConnection, owner: OfflineDatabaseOwner, operation: string) {
  const updated = await tx.runAsync(`UPDATE offline_owner SET restore_operation_id=?, restore_rebind_pending=1, confirmed_own_time_json=NULL
    WHERE organization_id=? AND user_id=? AND membership_id=? AND installation_binding_digest=?
    AND restore_operation_id IS NOT ?`,
    [operation,owner.organizationId,owner.userId,owner.membershipId,owner.installationBindingDigest,operation]);
  if (!updated.changes) return false;
  await tx.runAsync('UPDATE offline_restore_delivery SET operation_id=?, answered=0', [operation]);
  await tx.runAsync(`INSERT INTO offline_restore_delivery(work_event_id,device_sequence,operation_id,local_state)
    SELECT work_event_id, device_sequence, ?, CASE queue_state WHEN 'confirmed_awaiting_archive' THEN 'confirmed' ELSE 'pending' END
    FROM offline_event_queue WHERE true ON CONFLICT(work_event_id) DO NOTHING`, [operation]);
  // Quarantine originals that have a lease are still valid evidence. The legacy
  // SecureStore format has no lease or device sequence and has its own replay path.
  await tx.runAsync(`INSERT INTO offline_restore_delivery(work_event_id,device_sequence,operation_id,local_state)
    SELECT quarantine_id,json_extract(evidence_json,'$.deviceSequence'),?,'pending' FROM offline_protected_quarantine
    WHERE reason <> 'legacy_membership_unknown' ON CONFLICT(work_event_id) DO NOTHING`, [operation]);
  return true;
}

export async function readRestoreDelivery(db: OfflineDatabaseConnection, answered: boolean, afterSequence: number) {
  const row = await db.getFirstAsync<{work_event_id:string; device_sequence:number; operation_id:string;
    local_state:'confirmed'|'pending'; evidence_id:string|null; receipt_operation:string|null; original:string;
    organization_id:string; membership_id:string}>(`SELECT d.*,o.organization_id,o.membership_id,
      COALESCE(q.command_json,k.evidence_json) AS original
    FROM offline_restore_delivery d CROSS JOIN offline_owner o
    LEFT JOIN offline_event_queue q ON q.work_event_id=d.work_event_id
    LEFT JOIN offline_protected_quarantine k ON k.quarantine_id=d.work_event_id
    WHERE d.answered=? AND d.device_sequence>?
    AND (?=1 OR NOT EXISTS (SELECT 1 FROM offline_event_queue older
      WHERE older.device_sequence<d.device_sequence AND older.queue_state<>'confirmed_awaiting_archive'
        AND older.work_event_id NOT IN (SELECT work_event_id FROM offline_restore_delivery)))
    ORDER BY d.device_sequence LIMIT 1`, [Number(answered),afterSequence,Number(answered)]);
  if (!row) return null;
  const evidence = JSON.parse(row.original);
  const command = {contractVersion:evidence?.provenanceVersion === 4 ? 2 : 1,operationId:row.operation_id,localState:row.local_state,evidence};
  if ((!isRestoreEvidenceCommandV1(command) && !isRestoreEvidenceCommandV2(command)) || command.evidence.workEvent.id !== row.work_event_id
    || command.evidence.deviceSequence !== row.device_sequence || command.evidence.organizationId !== row.organization_id
    || command.evidence.expectedMembershipId !== row.membership_id) throw Error('Recovery evidence owner or identity mismatch');
  // Keep the exact operation of an offer even if the process dies before its HTTP reply.
  await db.runAsync('INSERT OR IGNORE INTO offline_restore_offers(work_event_id,operation_id) VALUES (?,?)',
    [row.work_event_id,command.operationId]);
  return {command, answered, evidenceId:row.evidence_id, receiptOperation:row.receipt_operation};
}

type Acceptance = RestoreEvidenceReceiptV1 | Extract<OfflineLifecycleEventResultV4,{status:'synchronized'|'review_pending'}>;

export async function acceptRestore(tx: OfflineDatabaseConnection, delivery: RestoreDelivery, result: Acceptance) {
  const {command,evidenceId,receiptOperation} = delivery;
  const evidence = command.evidence;
  if (result.workEventId !== evidence.workEvent.id || result.receiptId !== evidence.receipt.id
    || result.deviceSequence !== evidence.deviceSequence) throw Error('Mismatched recovery acknowledgement');
  if (result.status === 'recovery_pending') {
    const offered = result.operationId === command.operationId || (result.idempotentRetry &&
      await tx.getFirstAsync('SELECT 1 FROM offline_restore_offers WHERE work_event_id=? AND operation_id=?',
        [result.workEventId,result.operationId]) !== null);
    const newIntake = !delivery.answered && receiptOperation !== command.operationId && result.operationId === command.operationId;
    if (!offered
      || result.evidenceDigest !== evidenceDigest(command, result.operationId)
      || (evidenceId !== null && !newIntake && (result.evidenceId !== evidenceId || result.operationId !== receiptOperation)))
      throw Error('Mismatched intake receipt');
  } else if (evidenceId !== null) throw Error('An event receipt cannot archive an intake receipt');

  const intake = result.status === 'recovery_pending';
  const changed = await tx.runAsync(`UPDATE offline_restore_delivery SET answered=1, evidence_id=?, receipt_operation=?
    WHERE work_event_id=? AND device_sequence=? AND operation_id=? AND evidence_id IS ? AND receipt_operation IS ?`,
    [intake ? result.evidenceId : null, intake ? result.operationId : null, result.workEventId,result.deviceSequence,
      command.operationId,evidenceId,receiptOperation]);
  if (changed.changes !== 1) throw Error('Stale recovery acknowledgement');
  if (result.status === 'review_pending') await tx.runAsync(`UPDATE offline_owner
    SET review_pending_sequence=min(coalesce(review_pending_sequence,?),?)`, [result.deviceSequence,result.deviceSequence]);
  await tx.runAsync('UPDATE offline_owner SET confirmed_own_time_json=NULL', []);
  if (result.archiveStatus === 'offsite_archived') {
    await tx.runAsync('DELETE FROM offline_event_queue WHERE work_event_id=? AND receipt_id=? AND device_sequence=?',
      [result.workEventId,result.receiptId,result.deviceSequence]);
    // The quarantine keeps its immutable original. Retain its verified transfer
    // alongside it so that it can be retired on an ordinary account switch.
    await tx.runAsync(`INSERT INTO offline_quarantine_restore_archives
      (work_event_id,operation_id,receipt_id,device_sequence,evidence_id,digest)
      SELECT quarantine_id,?,?,?,?,? FROM offline_protected_quarantine WHERE quarantine_id=?
      ON CONFLICT(work_event_id) DO NOTHING`,
      [intake ? result.operationId : command.operationId,result.receiptId,result.deviceSequence,
        intake ? result.evidenceId : null,intake ? result.evidenceDigest : evidenceDigest(command),result.workEventId]);
    await tx.runAsync('DELETE FROM offline_restore_delivery WHERE work_event_id=?',[result.workEventId]);
  } else {
    const updated = await tx.runAsync(`UPDATE offline_event_queue SET queue_state='confirmed_awaiting_archive',next_attempt_at=NULL
      WHERE work_event_id=? AND receipt_id=? AND device_sequence=?`,[result.workEventId,result.receiptId,result.deviceSequence]);
    if (!intake && updated.changes) await tx.runAsync('DELETE FROM offline_restore_delivery WHERE work_event_id=?',[result.workEventId]);
  }
}
