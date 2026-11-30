import { createHash } from 'node:crypto';
import { expect } from 'vitest';
import type { OfflineCaptureLeasePage, OfflineLifecycleEventCommand } from '@taptime/offline-sync-contract';
import { NodeSqliteOfflineConnection } from './NodeSqliteOfflineConnection';
import { OfflineCaptureDatabase } from '../../src/offline/OfflineCaptureDatabase';
import { OfflineSyncScheduler } from '../../src/offline/OfflineSyncScheduler';
import { AuthenticatedHttpRequestExecutor } from '../../src/transport/AuthenticatedHttpRequestExecutor';
import { OfflineLifecycleClient } from '../../src/offline/OfflineLifecycleClient';

export async function createPhone(origin: URL, lease: OfflineCaptureLeasePage, binding: string, token: string) {
  const session = {organizationId:lease.organizationId,userId:lease.userId,membershipId:lease.membershipId};
  const connection = new NodeSqliteOfflineConnection();
  const db = new OfflineCaptureDatabase(async () => connection,new Uint8Array(32).fill(5));
  expect(await db.initialize()).toEqual({status:'ready'});
  expect(await db.bindOwner({...session,installationBindingDigest:createHash('sha256').update(Buffer.from(binding,'base64url')).digest('hex')})).toEqual({status:'ready'});
  const requests = new AuthenticatedHttpRequestExecutor({executeAuthenticatedRequest: attempt => attempt(() => token)});
  const client = new OfflineLifecycleClient(origin,requests);
  const scheduler = new OfflineSyncScheduler(db,client,{async ingest(){throw Error('Unexpected legacy evidence');}},
    {async rejectOfflineCapture(){throw Error('Unexpected rejection');}},Date.now,Math.random,{schedule(){return 0;},cancel(){}});
  async function append(page: OfflineCaptureLeasePage, command: OfflineLifecycleEventCommand) {
    expect(await db.activateLease({page,activationBootMarker:'t055b',activationMonotonicMilliseconds:1000})).toEqual({status:'ready'});
    const {deviceSequence: _sequence, ...draft} = command;
    expect(await db.appendEvent(draft)).toEqual({status:'ready', command});
  }
  return {
    async reportQuarantined(page: OfflineCaptureLeasePage, command: OfflineLifecycleEventCommand) {
      await append(page, command);
      const head = await db.claimHead(Date.now());
      expect(head?.command).toEqual(command);
      const identity = {deviceSequence: command.deviceSequence, workEventId: command.workEvent.id, receiptId: command.receipt.id};
      expect(await db.quarantineHead(identity, 'invalid_response')).toBe(true);
      const report = await db.readQuarantineReport();
      if (!report) throw Error('Missing quarantine report');
      expect(await client.skip(report)).toMatchObject({...identity, status:'reported', evidenceSha256:report.evidenceSha256});
      await db.confirmQuarantineReport(report);
    },
    async reportedQuarantine() {
      return connection.getAllAsync(`SELECT q.*, r.receipt_id, r.device_sequence, r.evidence_sha256
        FROM offline_protected_quarantine q JOIN offline_quarantine_reports r ON r.work_event_id=q.quarantine_id`);
    },
    async capture(page: OfflineCaptureLeasePage, command: OfflineLifecycleEventCommand) {
      await append(page, command);
      expect(await scheduler.trigger('event_append')).toMatchObject({status:'server_decision',workEventId:command.workEvent.id});
      const row = await connection.getFirstAsync<{command_json:string}>('SELECT command_json FROM offline_event_queue WHERE device_sequence=?',[command.deviceSequence]);
      expect(JSON.parse(row!.command_json)).toEqual(command);
    },
    async restore(expected: string[]) {
      await scheduler.trigger('session_restored');
      expect((await db.readRestoreReviews()).map(row => row.workEventId)).toEqual(expected);
    },
    async archived(knownEventId: string) {
      for (const _ of await db.readRestoreReviews()) await scheduler.reconcileArchives(true);
      expect(await db.readRestoreReviews()).toEqual([]);
      // The original timeline has no external archive proof for its known event.
      expect(await connection.getAllAsync('SELECT work_event_id FROM offline_event_queue')).toEqual([{work_event_id:knownEventId}]);
    },
    async close() { scheduler.stop(); await scheduler.whenIdle(); await db.close(); }
  };
}
