import { OFFLINE_SCHEMA_V11, OFFLINE_SCHEMA_V10, OFFLINE_SCHEMA_V9, OFFLINE_SCHEMA_V8, OFFLINE_LOCAL_SCHEMA_VERSION_V12 } from '../../src/offline/OfflineCaptureDatabase';
import {createHash} from 'node:crypto';
import {encodeRestoreEvidenceV2, type RestoreEvidenceCommandV2, encodeRestoreEvidenceV1, type RestoreEvidenceCommandV1} from '@taptime/offline-sync-contract';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeSqliteOfflineConnection } from '../support/NodeSqliteOfflineConnection';
import { describe, expect, it, vi } from 'vitest';
import { TimeEntryId } from '@taptime/core';
import { AuthenticatedHttpRequestExecutor } from '../../src/transport/AuthenticatedHttpRequestExecutor';
import { AuthenticatedHttpRequestExecutor as PreT068aExecutor } from '../support/PreT068aAuthenticatedHttpRequestExecutor';
import type { AuthenticatedRequestCapability } from '../../src/auth/contracts';
import { OFFLINE_RECONCILIATION_MAXIMUM_EVENT_IDS, OFFLINE_QUEUE_MAXIMUM_EVENTS } from '@taptime/offline-sync-contract';
import type {
  OfflineCaptureLeasePage,
  OfflineCaptureLeasePageV3,
  OfflineLifecycleEventCommand,
  OfflineReconciliationResultV2,
  OfflineReconciliationRecordV2,
} from '@taptime/offline-sync-contract';
import type { EvidenceResponse } from '../../src/offline/OfflineLifecycleClient';
import type {
  AuthenticatedHttpResult,
  AuthenticatedJsonPostPort,
} from '../../src/transport/AuthenticatedHttpRequestExecutor';
import type {
  LifecycleEventApiPort,
  LifecycleEventResult,
} from '../../src/transport/contracts';
import type {
  LifecycleEvidenceOutbox,
  PendingLifecycleEvidence,
  StoredLifecycleEvidence,
} from '../../src/scan/LifecycleEvidenceOutbox';
import {
  OfflineCaptureDatabase,
  OFFLINE_SCHEMA_V4,
} from '../../src/offline/OfflineCaptureDatabase';
import { OfflineCaptureLeaseClient } from '../../src/offline/OfflineCaptureLeaseClient';
import {
  OfflineLifecycleClient,
  type OfflineLifecycleApiPort,
} from '../../src/offline/OfflineLifecycleClient';
import { LegacyLifecycleEvidenceImporter } from '../../src/offline/LegacyLifecycleEvidenceImporter';
import {
  mobileManifestDigest,
  mobileManifestDigestV3,
} from '../../src/offline/MobileLookupHmac';
import {
  OfflineSyncScheduler,
  OFFLINE_ARCHIVE_POLL_MILLISECONDS,
  retryDelay,
} from '../../src/offline/OfflineSyncScheduler';

const ids = {
  command: '10000000-0000-4000-8000-000000000001',
  organization: '20000000-0000-4000-8000-000000000001',
  membership: '30000000-0000-4000-8000-000000000001',
  lease: '40000000-0000-4000-8000-000000000001',
  installation: '50000000-0000-4000-8000-000000000001',
  identity: '60000000-0000-4000-8000-000000000001',
  user: '70000000-0000-4000-8000-000000000001',
  item1: '80000000-0000-4000-8000-000000000001',
  item2: '80000000-0000-4000-8000-000000000002',
  assignment1: '90000000-0000-4000-8000-000000000001',
  assignment2: '90000000-0000-4000-8000-000000000002',
  tag1: 'a0000000-0000-4000-8000-000000000001',
  tag2: 'a0000000-0000-4000-8000-000000000002',
  customer1: 'b0000000-0000-4000-8000-000000000001',
  customer2: 'b0000000-0000-4000-8000-000000000002',
  event: 'c0000000-0000-4000-8000-000000000001',
  receipt: 'd0000000-0000-4000-8000-000000000001',
  timeEntry: 'e0000000-0000-4000-8000-000000000001',
} as const;

const installationBinding = 'B'.repeat(43);
const lookupKey = 'K'.repeat(43);

describe('Mobile complete offline clients', () => {
  it.each(['unavailable','wrong_identity'] as const)('T-095b preserves the gap and evidence after %s report',async failure=>{
    const h=await archiveHarness(undefined,'synchronized',true);
    try {
      await h.append(1);await h.append(2);
      const original=await h.connection.getFirstAsync<{command_json:string}>('SELECT command_json FROM offline_event_queue WHERE device_sequence=1');
      h.ingest.mockResolvedValueOnce({status:'conflict',reason:'event_content_conflict'});
      h.skip.mockImplementationOnce(async command=>failure==='unavailable' ? {status:'unavailable'} :
        {status:'reported',workEventId:command.workEventId,receiptId:command.receiptId,deviceSequence:command.deviceSequence,
          evidenceSha256:'f'.repeat(64),idempotentRetry:false});
      expect(await h.scheduler.trigger('event_append')).toMatchObject({status:'retry_wait'});
      h.setNow(21_000);
      expect(await h.scheduler.trigger('event_append')).toMatchObject({status:'transmission_paused',reason:'quarantine'});
      expect(await h.connection.getAllAsync('SELECT * FROM offline_quarantine_reports')).toEqual([]);
      expect(await h.connection.getFirstAsync('SELECT evidence_json FROM offline_protected_quarantine')).toEqual({evidence_json:original!.command_json});
      expect(h.records.size).toBe(0);
      expect(await h.database.readOwnerReleaseBlock()).toBe('quarantine');
      expect(await h.scheduler.trigger('manual')).toMatchObject({status:'retry_wait'});
      h.setNow(22_000); h.timer.fireDue(); await h.scheduler.whenIdle();
      expect(h.records.has(eventId(2))).toBe(true);
    } finally {await h.close();}
  });
  it('T-095b reports the immutable quarantine on sequence_gap and releases the owner after successors are archived', async () => {
    const h=await archiveHarness(undefined,'synchronized',true);
    try {
      await h.append(1);await h.append(2);
      const original=await h.connection.getFirstAsync<{command_json:string}>('SELECT command_json FROM offline_event_queue WHERE device_sequence=1');
      h.ingest.mockResolvedValueOnce({status:'conflict',reason:'event_content_conflict'});
      await h.scheduler.trigger('event_append');
      h.setNow(21_000); await h.scheduler.trigger('event_append');
      expect(h.skip).toHaveBeenCalledOnce();
      expect(h.records.has(eventId(2))).toBe(true);
      expect(await h.connection.getFirstAsync('SELECT evidence_json FROM offline_protected_quarantine')).toEqual({evidence_json:original!.command_json});
      expect(await h.database.readUntransferredCaptures()).toMatchObject([{reported:true}]);
      for(const [id,record] of h.records)h.records.set(id,{...record,archiveStatus:'offsite_archived'});
      await h.scheduler.reconcileArchives(true);
      expect(await h.database.canReleaseOwner({organizationId:ids.organization,userId:ids.user,membershipId:ids.membership,installationBindingDigest:'8'.repeat(64)})).toBe(true);
    } finally {await h.close();}
  });

  it.each([400, 403, 404, 405, 409, 410, 422, 426])('T-095 classifies HTTP %s without retrying forever', async status => {
    const client = new OfflineLifecycleClient(new URL('https://api.example/'), new FakeRequest(async () => response(status, {})));
    expect(await client.ingest(offlineCommand())).toMatchObject({ status: status === 426 ? 'update_required'
      : [403,404,405,410].includes(status) ? 'system_failure' : 'permanent_failure' });
  });
  it.each(['ingest','preflight'] as const)('T-095 cascade protection keeps the second HTTP 400 in the queue (%s)',async phase=>{
    const h=await archiveHarness();
    const client=new OfflineLifecycleClient(new URL('https://api.example/'),new FakeRequest(async()=>response(400,{})));
    try {
      await h.append(1);await h.append(2);
      const original=await h.connection.getFirstAsync('SELECT command_json, device_sequence FROM offline_event_queue WHERE device_sequence = 2');
      if(phase==='ingest')h.ingest.mockImplementation(command=>client.ingest(command));
      else h.reconcile.mockImplementation(ids=>client.reconcile(ids));
      expect(await h.scheduler.trigger('event_append')).toMatchObject({status:'transmission_paused'});
      const quarantined=await h.connection.getAllAsync("SELECT quarantine_id FROM offline_protected_quarantine WHERE reason <> 'legacy_membership_unknown'");
      expect(quarantined).toEqual([{quarantine_id:eventId(1)}]);
      expect(await h.connection.getFirstAsync('SELECT command_json, device_sequence FROM offline_event_queue')).toEqual(original);
      expect(await h.rows()).toEqual([{work_event_id:eventId(2),queue_state:'pending'}]);
      const calls=phase==='ingest'?h.ingest.mock.calls.length:h.reconcile.mock.calls.length;
      await h.scheduler.trigger('manual');await h.scheduler.trigger('foreground');
      expect(phase==='ingest'?h.ingest.mock.calls.length:h.reconcile.mock.calls.length).toBe(calls);
    } finally {await h.close();}
  });
  it.each([
    [404,'manual'],[405,'foreground'],[410,'runtime_start'],
  ] as const)('T-095 endpoint HTTP %s pauses without quarantine and recovers on %s',async(status,trigger)=>{
    const h=await archiveHarness();
    const serverIngest=h.ingest.getMockImplementation()!;
    let failed=true;
    const client=new OfflineLifecycleClient(new URL('https://api.example/'),new FakeRequest(async(_endpoint,body)=>
      failed?response(status,{}):response(200,await serverIngest(JSON.parse(body)))));
    h.ingest.mockImplementation(command=>client.ingest(command));
    try {
      await h.append(1);
      const original=await h.connection.getFirstAsync('SELECT command_json FROM offline_event_queue');
      expect(await h.scheduler.trigger('event_append')).toMatchObject({status:'transmission_paused'});
      expect(await h.connection.getAllAsync('SELECT * FROM offline_protected_quarantine')).toEqual([]);
      expect(await h.rows()).toEqual([{work_event_id:eventId(1),queue_state:'pending'}]);
      expect(await h.connection.getFirstAsync('SELECT command_json FROM offline_event_queue')).toEqual(original);
      await h.scheduler.trigger('network_hint');await h.scheduler.trigger('background');
      expect(h.ingest).toHaveBeenCalledOnce();
      failed=false;await h.scheduler.trigger(trigger);
      expect(h.ingest).toHaveBeenCalledTimes(2);expect(h.records.has(eventId(1))).toBe(true);
      expect(await h.rows()).toEqual([{work_event_id:eventId(1),queue_state:'confirmed_awaiting_archive'}]);
      expect(await h.connection.getFirstAsync('SELECT command_json FROM offline_event_queue')).toEqual(original);
    } finally {await h.close();}
  });
  it.each([404,405,410])('T-095 preflight endpoint HTTP %s pauses even with an HTML error body',async status=>{
    const h=await archiveHarness();
    let failed=true;
    const client=new OfflineLifecycleClient(new URL('https://api.example/'),new FakeRequest(async()=>failed
      ? {status:'response',statusCode:status,contentType:'text/html',body:'<h1>Endpoint unavailable</h1>'}
      : response(200,{status:'ready',records:[]})));
    h.reconcile.mockImplementation(ids=>client.reconcile(ids));
    try {
      await h.append(1);
      expect(await h.scheduler.trigger('event_append')).toMatchObject({status:'transmission_paused',reason:'system_failure'});
      expect(await h.connection.getAllAsync('SELECT * FROM offline_protected_quarantine')).toEqual([]);
      expect(h.ingest).not.toHaveBeenCalled();
      failed=false;await h.scheduler.trigger('manual');
      expect(h.records.has(eventId(1))).toBe(true);
    } finally {await h.close();}
  });
  it('T-095 archive endpoint failure preserves booked evidence and retries on foreground',async()=>{
    const h=await archiveHarness();
    try {
      await h.append(1);await h.scheduler.trigger('event_append');
      const before=await h.rows();
      h.reconcile.mockResolvedValueOnce({status:'system_failure',reason:'http_404'});
      await h.scheduler.reconcileArchives(true);
      expect(h.scheduler.getState()).toMatchObject({status:'transmission_paused',reason:'system_failure'});
      expect(await h.rows()).toEqual(before);
      expect(await h.connection.getAllAsync('SELECT * FROM offline_protected_quarantine')).toEqual([]);
      for(const [id,record] of h.records)h.records.set(id,{...record,archiveStatus:'offsite_archived'});
      await h.scheduler.trigger('foreground');await h.scheduler.whenIdle();
      expect(await h.rows()).toEqual([]);
    } finally {await h.close();}
  });
  it('T-095 quarantines an unknown successful response, but stops on an explicit unknown version', async () => {
    const request = new FakeRequest(async () => response(200, { status: 'new_decision' }));
    const client = new OfflineLifecycleClient(new URL('https://api.example/'), request);
    expect(await client.ingest(offlineCommand())).toMatchObject({ status: 'permanent_failure' });
    request.handler = async () => response(200, { contractVersion: 'offline.v99' });
    expect(await client.ingest(offlineCommand())).toMatchObject({ status: 'update_required' });
  });
  it('T-095 D-121 halts transmission on a quarantined predecessor and sequence_gap', async () => {
    const h = await archiveHarness();
    try {
      await h.append(1); await h.append(2);
      const original = await h.connection.getFirstAsync<{command_json:string}>('SELECT command_json FROM offline_event_queue WHERE device_sequence = 1');
      h.ingest.mockResolvedValueOnce({ status: 'conflict', reason: 'event_content_conflict' });
      await h.scheduler.trigger('event_append');
      expect(h.ingest.mock.calls.map(([command]) => command.deviceSequence)).toEqual([1, 2]);
      expect(await h.connection.getFirstAsync('SELECT evidence_json, reason FROM offline_protected_quarantine')).toEqual({ evidence_json: original!.command_json, reason: 'event_content_conflict' });
      expect(h.scheduler.getState()).toMatchObject({status:'transmission_paused'});
      expect(h.scheduler.canSendNow()).toBe(false);
      h.setNow(21_000); // The gap deadline expired; the non-retryable stop alone still hides the button.
      expect(h.scheduler.canSendNow()).toBe(false);
      const remaining=await h.connection.getFirstAsync('SELECT command_json, device_sequence FROM offline_event_queue');
      await h.scheduler.trigger('manual');await h.scheduler.trigger('foreground');await h.scheduler.trigger('runtime_start');await h.scheduler.trigger('network_hint');await h.poll();
      expect(h.ingest.mock.calls.map(([command])=>command.deviceSequence)).toEqual([1,2]);
      expect(await h.connection.getFirstAsync('SELECT command_json, device_sequence FROM offline_event_queue')).toEqual(remaining);
      expect(h.records.size).toBe(0);
      expect(await h.database.hasProtectedLegacy()).toBe(false);
      expect(await h.database.canReleaseOwner({organizationId:ids.organization,userId:ids.user,membershipId:ids.membership,installationBindingDigest:'8'.repeat(64)})).toBe(false);
    } finally { await h.close(); }
  });
  it('T-095 manual retry bypasses a local backoff deadline', async () => {
    const h = await archiveHarness();
    try {
      await h.append(1);
      h.ingest.mockResolvedValueOnce({status:'unavailable'});
      await h.scheduler.trigger('event_append');
      await h.scheduler.trigger('manual');
      expect(h.ingest).toHaveBeenCalledTimes(2);
    } finally { await h.close(); }
  });
  it.each([400, 403, 404, 405, 409, 410, 422, 426])('T-095 classifies preflight HTTP %s', async status => {
    const client = new OfflineLifecycleClient(new URL('https://api.example/'), new FakeRequest(async () => response(status, {})));
    expect(await client.reconcile([ids.event])).toMatchObject({status:status===426?'update_required'
      :[403,404,405,410].includes(status)?'system_failure':'permanent_failure'});
  });
  it('T-095 retains immutable quarantined evidence across a database reopen', async () => {
    const root=await mkdtemp(join(tmpdir(),'t095-quarantine-'));
    let h=await archiveHarness(join(root,'capture.sqlite'));
    try {
      await h.append(1);
      h.ingest.mockResolvedValueOnce({status:'permanent_failure',reason:'invalid_response'});
      await h.scheduler.trigger('event_append');
      const evidence=await h.connection.getFirstAsync('SELECT * FROM offline_protected_quarantine');
      await expect(h.connection.runAsync('DELETE FROM offline_protected_quarantine',[])).rejects.toThrow();
      await expect(h.connection.runAsync("UPDATE offline_protected_quarantine SET reason='http_400'",[])).rejects.toThrow();
      await h.close();h=await archiveHarness(join(root,'capture.sqlite'));
      expect(await h.connection.getFirstAsync('SELECT * FROM offline_protected_quarantine')).toEqual(evidence);
      expect(await h.database.readOwnerReleaseBlock()).toBe('quarantine');
      expect(await h.database.readUntransferredCaptures()).toMatchObject([{workEventId:eventDraft(1).workEvent.id,displayName:leasePage().items[0]!.displayName,reason:'invalid_response'}]);
    } finally {await h.close();await rm(root,{recursive:true,force:true});}
  });
  it('T-095 bounds a persisted retry deadline on load and after a live clock rollback', async () => {
    const root=await mkdtemp(join(tmpdir(),'t095-clock-'));
    let h=await archiveHarness(join(root,'capture.sqlite'));
    try {
      await h.append(1);h.ingest.mockResolvedValueOnce({status:'unavailable',retryAfterSeconds:300});
      await h.scheduler.trigger('event_append');await h.close();
      h=await archiveHarness(join(root,'capture.sqlite'));h.setNow(10_000);
      const restoration=h.scheduler.trigger('session_restored');
      const startup=h.scheduler.trigger('runtime_start');
      await Promise.all([restoration,startup]);expect(h.ingest).toHaveBeenCalledOnce();
      await h.append(2);h.setNow(30_000);h.ingest.mockResolvedValueOnce({status:'unavailable'});
      await h.scheduler.trigger('event_append');h.setNow(5_000);
      await h.scheduler.trigger('foreground');expect(h.ingest.mock.calls.map(([command])=>command.deviceSequence)).toEqual([1,2,2]);
    } finally {await h.close();await rm(root,{recursive:true,force:true});}
  });
  it('T-095 stops before ingest when reconciliation requires an update', async () => {
    const h=await archiveHarness();
    try {
      await h.append(1);h.reconcile.mockResolvedValueOnce({status:'update_required'} as never);
      expect(await h.scheduler.trigger('event_append')).toMatchObject({status:'update_required'});
      expect(h.scheduler.canSendNow()).toBe(false);
      await h.scheduler.trigger('manual');expect(h.ingest).not.toHaveBeenCalled();
      expect(await h.rows()).toHaveLength(1);
    } finally {await h.close();}
  });
  it.each([
    ['current, valid member', AuthenticatedHttpRequestExecutor, 403],
    ['before T068a, valid member', PreT068aExecutor, 403],
    ['current, hidden historical denial', AuthenticatedHttpRequestExecutor, 503],
    ['before T068a, hidden historical denial', PreT068aExecutor, 503],
  ] as const)(
    'T068a preserves every receipt during pause and completes available cleanup after resume (%s)', async (_version, Executor, pauseStatus) => {
      const h = await archiveHarness();
      let paused = false;
      const serverIngest = h.ingest.getMockImplementation()!;
      const serverReconcile = h.reconcile.getMockImplementation()!;
      const authentication: AuthenticatedRequestCapability = {
        executeAuthenticatedRequest: async attempt => attempt(() => 'synthetic'),
      };
      const executor = new Executor(authentication, async (url, init) => {
        if (paused) return Response.json({ error: { code: pauseStatus === 403 ? 'organization_paused' : 'service_unavailable' } }, { status: pauseStatus });
        if (init.body === undefined) throw Error('Expected a POST body');
        const body = JSON.parse(init.body);
        return Response.json(url.includes('/reconcile') ? await serverReconcile(body.workEventIds) : await serverIngest(body));
      });
      const client = new OfflineLifecycleClient(new URL('https://api.example/'), executor);
      h.ingest.mockImplementation(command => client.ingest(command));
      h.reconcile.mockImplementation(eventIds => client.reconcile(eventIds));
      try {
        await h.append(1); await h.append(2);
        await h.scheduler.trigger('event_append');
        expect(await h.rows()).toEqual([1, 2].map(n => ({ work_event_id: eventId(n), queue_state: 'confirmed_awaiting_archive' })));
        await h.append(3);
        const before = await h.rows();
        const evidence = () => h.connection.getAllAsync<{work_event_id:string;receipt_id:string;command_json:string}>('SELECT work_event_id, receipt_id, command_json FROM offline_event_queue ORDER BY device_sequence');
        const beforeEvidence = await evidence();
        paused = true;
        await h.scheduler.trigger('event_append');
        await h.poll();
        await h.scheduler.trigger('network_hint');
        const oldPauseUnrecognized=Executor===PreT068aExecutor && pauseStatus===403;
        expect((await h.rows()).map(row => row.work_event_id)).toEqual(before.map(row => row.work_event_id));
        expect(await evidence()).toEqual(beforeEvidence);
        expect(await h.connection.getFirstAsync('SELECT evidence_json FROM offline_protected_quarantine')).toBeNull();
        expect(h.records.has(eventId(3))).toBe(false);
        paused = false;
        await h.poll();
        await h.scheduler.trigger(oldPauseUnrecognized?'foreground':'session_restored');
        expect([...h.records.keys()].sort()).toEqual([1, 2, 3].map(eventId));
        expect(await h.rows()).toHaveLength(before.length);
        for (const [id, record] of h.records) h.records.set(id, { ...record, archiveStatus: 'offsite_archived' });
        for (let remaining = before.length + 1; (await h.rows()).length > 0 && remaining > 0; remaining -= 1) await h.poll();
        expect(await h.rows()).toEqual([]);
      } finally { await h.close(); }
    });
  it('assembles strict immutable lease pages and verifies the total manifest before returning',
    async () => {
      const complete = leasePageV3();
      const first = { ...complete, items: complete.items.slice(0, 1), nextCursor: 'next' };
      const second = { ...complete, items: complete.items.slice(1), nextCursor: null };
      const request = new FakeRequest(async (endpoint) => response(200, {
        status: 'ready',
        idempotentRetry: false,
        page: endpoint.pathname.endsWith('/page') ? second : first,
      }));
      const client = new OfflineCaptureLeaseClient(new URL('https://api.example/'), request);

      await expect(client.issueCompleteV3({
        commandId: ids.command,
        installationBinding,
        lookupKey,
      })).resolves.toEqual({
        status: 'ready',
        idempotentRetry: false,
        page: complete,
      });
      expect(request.calls).toHaveLength(2);
      expect(request.calls[1]!.options).toEqual({ maximumResponseBytes: 65_536 });
    });

  it('fails a lease generation closed on duplicate cross-page lookup data', async () => {
    const complete = leasePageV3();
    const first = complete.items[0]!;
    if (first.itemType !== 'nfc_assignment') throw new Error('Expected NFC item');
    const duplicate = { ...first, itemId: complete.items[1]!.itemId };
    const request = new FakeRequest(async (endpoint) => response(200, {
      status: 'ready',
      idempotentRetry: false,
      page: endpoint.pathname.endsWith('/page')
        ? { ...complete, items: [duplicate], nextCursor: null }
        : { ...complete, items: complete.items.slice(0, 1), nextCursor: 'next' },
    }));
    const client = new OfflineCaptureLeaseClient(new URL('https://api.example/'), request);

    await expect(client.issueCompleteV3({
      commandId: ids.command,
      installationBinding,
      lookupKey,
    })).resolves.toEqual({ status: 'incomplete_or_oversize' });
  });

  it('assembles a strict v3 mixed NFC/manual lease and uses only additive routes', async () => {
    const complete = leasePageV3();
    const first = { ...complete, items: complete.items.slice(0, 1), nextCursor: 'next-v2' };
    const second = { ...complete, items: complete.items.slice(1), nextCursor: null };
    const request = new FakeRequest(async (endpoint) => response(200, {
      status: 'ready',
      idempotentRetry: false,
      page: endpoint.pathname.endsWith('/page') ? second : first,
    }));
    const client = new OfflineCaptureLeaseClient(new URL('https://api.example/'), request);
    await expect(client.issueCompleteV3({
      commandId: ids.command,
      installationBinding,
      lookupKey,
    })).resolves.toEqual({
      status: 'ready',
      idempotentRetry: false,
      page: complete,
    });
    expect(request.calls.map(({ endpoint }) => endpoint.pathname)).toEqual([
      '/v3/offline-capture-leases',
      '/v3/offline-capture-leases/page',
    ]);
  });

  it('fails a lease generation closed on a non-adjacent pagination cursor cycle', async () => {
    const complete = leasePageV3();
    let pageRequest = 0;
    const request = new FakeRequest(async (endpoint) => {
      if (!endpoint.pathname.endsWith('/page')) {
        return response(200, {
          status: 'ready',
          idempotentRetry: false,
          page: { ...complete, items: [], nextCursor: 'cursor-a' },
        });
      }
      pageRequest += 1;
      return response(200, {
        status: 'ready',
        idempotentRetry: true,
        page: {
          ...complete,
          items: [],
          nextCursor: pageRequest === 1 ? 'cursor-b' : 'cursor-a',
        },
      });
    });
    const client = new OfflineCaptureLeaseClient(new URL('https://api.example/'), request);

    await expect(client.issueCompleteV3({
      commandId: ids.command,
      installationBinding,
      lookupKey,
    })).resolves.toEqual({ status: 'incomplete_or_oversize' });
    expect(request.calls).toHaveLength(3);
  });

  it('accepts only exact durable offline IDs and exact matching bounded Retry-After', async () => {
    const command = offlineCommand();
    const request = new FakeRequest(async () => response(202, {
      status: 'pending',
      reason: 'lock_retry',
      retryAfterSeconds: 17,
    }, 17));
    const client = new OfflineLifecycleClient(new URL('https://api.example/'), request);
    await expect(client.ingest(command)).resolves.toEqual({
      status: 'pending',
      reason: 'lock_retry',
      retryAfterSeconds: 17,
    });

    request.handler = async () => response(200, {
      status: 'synchronized',
      archiveStatus: 'offsite_archived',
      idempotentRetry: false,
      workEventId: ids.event,
      receiptId: ids.receipt,
      deviceSequence: 2,
      decision: { status: 'time_entry_started', timeEntryId: ids.timeEntry },
    });
    await expect(client.ingest(command)).resolves.toEqual({ status: 'permanent_failure', reason: 'invalid_response' });
  });

  it.each(['archive_pending', 'offsite_archived'] as const)(
    'requires the exact decision/review field sets with %s', async (archiveStatus) => {
      const identity = { workEventId: ids.event, receiptId: ids.receipt, deviceSequence: 1 };
      const decisions = [
        { status: 'synchronized', decision: { status: 'time_entry_started', timeEntryId: ids.timeEntry } },
        { status: 'review_pending', reason: 'capture_time_out_of_bounds' },
      ];
      for (const result of decisions) {
        const body = { ...identity, ...result, archiveStatus, idempotentRetry: false };
        const request = new FakeRequest(async () => response(result.status === 'synchronized' ? 200 : 202, body));
        const client = new OfflineLifecycleClient(new URL('https://api.example/'), request);
        await expect(client.ingest(offlineCommand())).resolves.toEqual(body);
        request.handler = async () => response(result.status === 'synchronized' ? 200 : 202, { ...body, unexpected: true });
        await expect(client.ingest(offlineCommand())).resolves.toEqual({ status: 'permanent_failure', reason: 'invalid_response' });
        request.handler = async () => response(200, {
          status: 'ready', records: [{ ...identity, archiveStatus, result }],
        });
        await expect(client.reconcile([ids.event])).resolves.toEqual({
          status: 'ready', records: [{ ...identity, archiveStatus, result }],
        });
        request.handler = async () => response(200, {
          status: 'ready', records: [{ ...identity, archiveStatus, result: { ...result, unexpected: true } }],
        });
        await expect(client.reconcile([ids.event])).resolves.toEqual({ status: 'permanent_failure',reason:'invalid_response' });
      }
    });

  it('parses a tenant-scoped exact-ID reconciliation without accepting extras', async () => {
    const request = new FakeRequest(async () => response(200, {
      status: 'ready',
      records: [{
        workEventId: ids.event,
        receiptId: ids.receipt,
        deviceSequence: 1,
        archiveStatus: 'offsite_archived',
        result: {
          status: 'synchronized',
          decision: { status: 'time_entry_started', timeEntryId: ids.timeEntry },
        },
      }],
    }));
    const client = new OfflineLifecycleClient(new URL('https://api.example/'), request);
    await expect(client.reconcile([ids.event])).resolves.toMatchObject({
      status: 'ready',
      records: [{ workEventId: ids.event, deviceSequence: 1 }],
    });
    await expect(client.reconcile([ids.event, ids.event]))
      .resolves.toEqual({ status: 'unavailable' });
  });

  it('accepts only an exact echoed high-water review-state clear proof', async () => {
    const request = new FakeRequest(async () => response(200, {
      status: 'clear',
      expectedMembershipId: ids.membership,
      installationId: ids.installation,
      confirmedThroughSequence: 4,
    }));
    const client = new OfflineLifecycleClient(new URL('https://api.example/'), request);
    await expect(client.readReviewState({
      expectedMembershipId: ids.membership,
      installationId: ids.installation,
    })).resolves.toEqual({
      status: 'clear',
      expectedMembershipId: ids.membership,
      installationId: ids.installation,
      confirmedThroughSequence: 4,
    });
    request.handler = async () => response(200, {
      status: 'clear',
      expectedMembershipId: ids.membership,
      installationId: ids.installation,
      confirmedThroughSequence: -1,
    });
    await expect(client.readReviewState({
      expectedMembershipId: ids.membership,
      installationId: ids.installation,
    })).resolves.toEqual({ status: 'unavailable' });
  });
});

describe('Mobile FIFO scheduler and legacy migration', () => {
  it('re-arms the persisted retry deadline after a second early trigger with real SQLite',
    async () => {
      let now = 10_000;
      const connection = new NodeSqliteOfflineConnection();
      const database = new OfflineCaptureDatabase(
        async () => connection,
        new Uint8Array(32).fill(1),
      );
      await expect(database.initialize()).resolves.toEqual({ status: 'ready' });
      await expect(database.bindOwner({
        organizationId: ids.organization,
        userId: ids.user,
        membershipId: ids.membership,
        installationBindingDigest: '0'.repeat(64),
      })).resolves.toEqual({ status: 'ready' });
      await expect(database.activateLease({
        page: leasePage(),
        activationBootMarker: 'retry-proof-boot',
        activationMonotonicMilliseconds: now,
      })).resolves.toEqual({ status: 'ready' });
      const { deviceSequence: _deviceSequence, ...draft } = offlineCommand();
      await expect(database.appendEvent(draft)).resolves.toMatchObject({ status: 'ready' });

      const ingest = vi.fn(async () => ({ status: 'unavailable' as const }));
      const timer = new ControlledSchedulerTimer(() => now);
      const scheduler = new OfflineSyncScheduler(
        database,
        {
          ingest,
          async reconcile() { return { status: 'ready', records: [] }; },
          async readReviewState() { return { status: 'unavailable' }; },
        },
        { async ingest() { return { status: 'transient_failure' }; } },
        { async rejectOfflineCapture() {} },
        () => now,
        () => 0.5,
        timer,
      );

      await expect(scheduler.trigger('runtime_start')).resolves.toEqual({
        status: 'retry_wait',
        queueCount: 1,
      });
      const retryAt = timer.onlyDeadline();
      now += Math.floor((retryAt - now) / 2);

      await expect(scheduler.trigger('event_append')).resolves.toEqual({
        status: 'retry_wait',
        queueCount: 1,
      });
      expect(timer.onlyDeadline()).toBe(retryAt);
      expect(ingest).toHaveBeenCalledTimes(1);

      now = retryAt;
      timer.fireDue();
      await vi.waitFor(() => expect(ingest).toHaveBeenCalledTimes(2));
      scheduler.stop();
      await database.close();
    });

  it('Abnahme LK-6: sends the second event and returns its own decision while the first remains unarchived in real SQLite', async () => {
    const connection = new NodeSqliteOfflineConnection();
    const database = new OfflineCaptureDatabase(async () => connection, new Uint8Array(32).fill(8));
    await database.initialize();
    await database.bindOwner({ organizationId: ids.organization, userId: ids.user,
      membershipId: ids.membership, installationBindingDigest: '8'.repeat(64) });
    await database.activateLease({ page: leasePage(), activationBootMarker: 'boot-1', activationMonotonicMilliseconds: 100 });
    const { deviceSequence: _sequence, ...first } = offlineCommand();
    const second = { ...first,
      workEvent: { ...first.workEvent, id: 'c0000000-0000-4000-8000-000000000002' },
      receipt: { ...first.receipt, id: 'd0000000-0000-4000-8000-000000000002' } };
    await database.appendEvent(first);
    await database.appendEvent(second);
    const ingest = vi.fn<OfflineLifecycleApiPort['ingest']>(async (command) => ({
      status: 'synchronized', archiveStatus: 'archive_pending', idempotentRetry: false,
      workEventId: command.workEvent.id, receiptId: command.receipt.id,
      deviceSequence: command.deviceSequence,
      decision: { status: command.deviceSequence === 1 ? 'time_entry_started' : 'time_entry_stopped',
        timeEntryId: ids.timeEntry },
    }));
    const scheduler = schedulerFor(database, { ingest,
      async reconcile() { return { status: 'ready', records: [] }; },
      async readReviewState() { return { status: 'unavailable' }; } });
    try {
      const state = await scheduler.trigger('event_append');
      expect(ingest.mock.calls.map(([command]) => command.workEvent.id))
        .toEqual([first.workEvent.id, second.workEvent.id]);
      expect(state).toMatchObject({ status: 'server_decision', queueCount: 0,
        workEventId: second.workEvent.id,
        decision: { status: 'time_entry_stopped', timeEntryId: ids.timeEntry } });
      expect(await connection.getAllAsync('SELECT work_event_id, queue_state FROM offline_event_queue ORDER BY device_sequence'))
        .toEqual([first, second].map((event) => ({ work_event_id: event.workEvent.id,
          queue_state: 'confirmed_awaiting_archive' })));
      await expect(database.queueCount()).resolves.toBe(0);
    } finally { scheduler.stop(); await database.close(); }
  });

  it('keeps a server-committed event in real SQLite while its archive is still pending',
    async () => {
      const now = 20_000;
      const connection = new NodeSqliteOfflineConnection();
      const database = new OfflineCaptureDatabase(
        async () => connection,
        new Uint8Array(32).fill(2),
      );
      await expect(database.initialize()).resolves.toEqual({ status: 'ready' });
      await expect(database.bindOwner({
        organizationId: ids.organization,
        userId: ids.user,
        membershipId: ids.membership,
        installationBindingDigest: '1'.repeat(64),
      })).resolves.toEqual({ status: 'ready' });
      await expect(database.activateLease({
        page: leasePage(),
        activationBootMarker: 'archive-proof-boot',
        activationMonotonicMilliseconds: now,
      })).resolves.toEqual({ status: 'ready' });
      const { deviceSequence: _deviceSequence, ...draft } = offlineCommand();
      await expect(database.appendEvent(draft)).resolves.toMatchObject({ status: 'ready' });

      const ingest = vi.fn(async () => ({
        status: 'synchronized' as const,
        archiveStatus: 'archive_pending' as const,
        decision: { status: 'time_entry_started' as const, timeEntryId: ids.timeEntry },
        idempotentRetry: false,
        workEventId: ids.event,
        receiptId: ids.receipt,
        deviceSequence: 1,
      }));
      const timer = new ControlledSchedulerTimer(() => now);
      const scheduler = new OfflineSyncScheduler(
        database,
        {
          ingest,
          async reconcile() { return { status: 'ready', records: [] }; },
          async readReviewState() { return { status: 'unavailable' }; },
        },
        { async ingest() { return { status: 'transient_failure' }; } },
        { async rejectOfflineCapture() {} },
        () => now,
        () => 0.5,
        timer,
      );

      await expect(scheduler.trigger('network_hint')).resolves.toEqual({
        status: 'server_decision',
        workEventId: ids.event,
        decision: { status: 'time_entry_started', timeEntryId: ids.timeEntry },
        queueCount: 0,
      });
      expect(ingest).toHaveBeenCalledOnce();
      await expect(database.readAwaitingArchive(0, 25)).resolves.toEqual([
        { workEventId: ids.event, receiptId: ids.receipt, deviceSequence: 1 },
      ]);
      await expect(database.queueCount()).resolves.toBe(0);
      await expect(database.readNextRetryAt()).resolves.toBeNull();

      scheduler.stop();
      await database.close();
    });

  it.each(['synchronized', 'review_pending'] as const)(
    'retains a recovered %s in real SQLite until archival proof', async (status) => {
      let now = 20_000;
      const database = new OfflineCaptureDatabase(async () => new NodeSqliteOfflineConnection(), new Uint8Array(32).fill(5));
      await database.initialize();
      await database.bindOwner({ organizationId: ids.organization, userId: ids.user,
        membershipId: ids.membership, installationBindingDigest: '5'.repeat(64) });
      await database.activateLease({ page: leasePage(), activationBootMarker: 'boot-1', activationMonotonicMilliseconds: now });
      const { deviceSequence: _sequence, ...draft } = offlineCommand();
      await database.appendEvent(draft);
      let archiveStatus: 'archive_pending' | 'offsite_archived' = 'archive_pending';
      const result = status === 'synchronized'
        ? { status, decision: { status: 'time_entry_stopped' as const, timeEntryId: ids.timeEntry } }
        : { status, reason: 'capture_time_out_of_bounds' as const };
      const ingest = vi.fn(async () => ({ status: 'unavailable' as const }));
      const scheduler = new OfflineSyncScheduler(database, {
        ingest,
        async reconcile() { return { status: 'ready', records: [{ workEventId: ids.event,
          receiptId: ids.receipt, deviceSequence: 1, archiveStatus, result }] }; },
        async readReviewState() { return { status: 'unavailable' }; },
      }, { async ingest() { return { status: 'unavailable' }; } },
      { async rejectOfflineCapture() {} }, () => now, () => 0.5,
      { schedule() { return 1; }, cancel() {} });
      try {
        expect(await scheduler.trigger('runtime_start')).toMatchObject({
          status: status === 'synchronized' ? 'server_decision' : 'review_pending',
          queueCount: 0, workEventId: ids.event,
        });
        await expect(database.queueCount()).resolves.toBe(0);
        await expect(database.readAwaitingArchive(0, 25)).resolves.toHaveLength(1);
        now += OFFLINE_ARCHIVE_POLL_MILLISECONDS;
        await scheduler.reconcileArchives();
        await expect(database.readAwaitingArchive(0, 25)).resolves.toHaveLength(1);
        now += OFFLINE_ARCHIVE_POLL_MILLISECONDS;
        archiveStatus = 'offsite_archived';
        await scheduler.reconcileArchives();
        await expect(database.readAwaitingArchive(0, 25)).resolves.toHaveLength(0);
        await expect(database.queueCount()).resolves.toBe(0);
        expect(ingest).not.toHaveBeenCalled();
      } finally { scheduler.stop(); await database.close(); }
    });

  it('polls independently and deletes only the exact archived row, leaving unconfirmed and pending-archive evidence intact', async () => {
    const h = await archiveHarness();
    try {
      await h.append(1); await h.append(2);
      await h.scheduler.trigger('event_append');
      await h.append(3); // Not yet sent: even an unsolicited archive record cannot acknowledge it.
      const before = h.scheduler.getState();
      h.reconcile.mockClear();
      await h.scheduler.reconcileArchives();
      expect(h.reconcile).not.toHaveBeenCalled(); // Own cadence, no tap-driven polling.
      await h.poll();
      expect(await h.rows()).toHaveLength(3);
      h.records.set(eventId(2), { ...h.records.get(eventId(2))!, archiveStatus: 'offsite_archived' });
      await h.poll();
      expect(await h.rows()).toEqual([
        { work_event_id: eventId(1), queue_state: 'confirmed_awaiting_archive' },
        { work_event_id: eventId(3), queue_state: 'pending' },
      ]);
      expect(h.scheduler.getState()).toBe(before); // No second decision or feedback from cleanup.
      await expect(h.database.queueCount()).resolves.toBe(1);
    } finally { await h.close(); }
  });

  it.each(['receipt', 'sequence', 'unrequested', 'duplicate', 'unavailable', 'authority_rejected'] as const)(
    'retains all rows on an archive reply with %s', async (fault) => {
      const h = await archiveHarness();
      try {
        await h.append(1); await h.append(2);
        await h.scheduler.trigger('event_append');
        const first = { ...h.records.get(eventId(1))!, archiveStatus: 'offsite_archived' as const };
        const wrong = { ...h.records.get(eventId(2))!, archiveStatus: 'offsite_archived' as const };
        if (fault === 'receipt') wrong.receiptId = ids.receipt;
        if (fault === 'sequence') wrong.deviceSequence = 1;
        if (fault === 'unrequested') wrong.workEventId = eventId(3);
        h.reconcile.mockResolvedValueOnce(fault === 'unavailable' || fault === 'authority_rejected'
          ? { status: fault }
          : { status: 'ready', records: fault === 'duplicate' ? [first, first] : [first, wrong] });
        await h.poll();
        expect(await h.rows()).toHaveLength(2);
        await expect(h.database.acknowledgeArchived(h.records.get(eventId(1))!))
          .rejects.toThrow('archival proof');
      } finally { await h.close(); }
    });

  it('does not let a hung archive request block the next capture or its decision and ignores a response after stop', async () => {
    const h = await archiveHarness();
    let release!: (result: Awaited<ReturnType<OfflineLifecycleApiPort['reconcile']>>) => void;
    const gate = new Promise<Awaited<ReturnType<OfflineLifecycleApiPort['reconcile']>>>((resolve) => { release = resolve; });
    try {
      await h.append(1); await h.scheduler.trigger('event_append');
      h.reconcile.mockImplementationOnce(() => gate);
      const polling = h.poll();
      await vi.waitFor(() => expect(h.reconcile).toHaveBeenCalledTimes(2));
      await h.append(2);
      expect(await h.scheduler.trigger('event_append')).toMatchObject({ status: 'server_decision',
        workEventId: eventId(2), decision: { status: 'time_entry_stopped' }, queueCount: 0 });
      h.scheduler.stop();
      release({ status: 'ready', records: [{ ...h.records.get(eventId(1))!, archiveStatus: 'offsite_archived' }] });
      await polling;
      expect(await h.rows()).toHaveLength(2);
    } finally { release({ status: 'unavailable' }); await h.close(); }
  });

  it('rearms an archive wakeup that fires before its deadline instead of abandoning the retained rows', async () => {
    const h = await archiveHarness();
    try {
      await h.append(1); await h.scheduler.trigger('event_append');
      h.records.set(eventId(1), { ...h.records.get(eventId(1))!, archiveStatus: 'offsite_archived' });
      h.reconcile.mockClear();
      // setTimeout may expire while wall time has moved backwards.
      h.timer.fireEarly();
      expect(h.timer.onlyDeadline()).toBeGreaterThan(20_000);
      expect(h.reconcile).not.toHaveBeenCalled();
      await h.poll();
      expect(await h.rows()).toHaveLength(0);
    } finally { await h.close(); }
  });

  it('rotates bounded archive batches even while earlier rows remain unarchived', async () => {
    const h = await archiveHarness();
    try {
      const last = OFFLINE_RECONCILIATION_MAXIMUM_EVENT_IDS + 1;
      for (let sequence = 1; sequence <= last; sequence++) await h.append(sequence);
      await h.scheduler.trigger('event_append');
      h.records.set(eventId(last), { ...h.records.get(eventId(last))!, archiveStatus: 'offsite_archived' });
      h.reconcile.mockClear();
      await h.poll(); await h.poll();
      expect(h.reconcile.mock.calls.map(([ids]) => ids.length)).toEqual([OFFLINE_RECONCILIATION_MAXIMUM_EVENT_IDS, 1]);
      expect(await h.rows()).toHaveLength(last - 1);
      expect((await h.rows()).some((row) => row.work_event_id === eventId(last))).toBe(false);
    } finally { await h.close(); }
  });

  it('counts retained confirmations against storage capacity, not against pending transmission', async () => {
    const h = await archiveHarness();
    try {
      for (let sequence = 1; sequence <= OFFLINE_QUEUE_MAXIMUM_EVENTS; sequence++) await h.append(sequence);
      await h.scheduler.trigger('event_append');
      await expect(h.database.queueCount()).resolves.toBe(0);
      await expect(h.database.appendEvent(eventDraft(OFFLINE_QUEUE_MAXIMUM_EVENTS + 1)))
        .resolves.toEqual({ status: 'full' });
      expect(await h.rows()).toHaveLength(OFFLINE_QUEUE_MAXIMUM_EVENTS);
    } finally { await h.close(); }
  });

  it('resumes archive retention after reopening actual SQLite and keeps the review marker until its separate proof', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'taptime-t052-queue-'));
    const filename = join(directory, 'offline.db');
    let h = await archiveHarness(filename, 'review_pending');
    try {
      await h.append(1); await h.scheduler.trigger('event_append');
      const record = h.records.get(eventId(1))!;
      await h.close();
      h = await archiveHarness(filename);
      await expect(h.database.queueCount()).resolves.toBe(0);
      await expect(h.database.readReviewPendingSequence()).resolves.toBe(1);
      expect(await h.rows()).toHaveLength(1);
      await expect(h.database.bindOwner({ organizationId: ids.organization, userId: ids.user,
        membershipId: ids.membership, installationBindingDigest: '8'.repeat(64) }))
        .resolves.toEqual({ status: 'ready' });
      h.records.set(eventId(1), { ...record, archiveStatus: 'offsite_archived' });
      await h.poll();
      expect(await h.rows()).toHaveLength(0);
      await expect(h.database.readReviewPendingSequence()).resolves.toBe(1);
      expect(h.ingest).not.toHaveBeenCalled();
    } finally { await h.close(); await rm(directory, { recursive: true, force: true }); }
  });

  it('migrates populated schema v4 in real SQLite without changing evidence, its owner or the next device sequence', async () => {
    const connection = new NodeSqliteOfflineConnection();
    const page = leasePage();
    const command = offlineCommand();
    await connection.execAsync(OFFLINE_SCHEMA_V4 + 'PRAGMA user_version = 4;');
    await connection.runAsync(`INSERT INTO offline_owner VALUES (1, ?, ?, ?, ?, ?, ?, 1, NULL, 0)`,
      [ids.organization, ids.user, ids.membership, '8'.repeat(64), ids.installation, ids.identity]);
    await connection.runAsync(`INSERT INTO offline_lease_generations VALUES
      (?, ?, ?, ?, ?, ?, 1, 'employee', ?, ?, ?, ?, ?, ?, 'boot-1', 100, 1, 1, 'active')`,
      [ids.lease, ids.installation, ids.identity, ids.organization, ids.user, ids.membership,
        page.issuedAt, page.expiresAt, page.configurationRevision, page.itemCount, page.serializedBytes, page.manifestDigest]);
    const item = page.items[0]!;
    await connection.runAsync(`INSERT INTO offline_lease_items VALUES
      (?, ?, 'nfc_assignment', 'work', ?, ?, ?, 'customer', ?, ?, NULL, NULL)`,
      [ids.lease, ids.item1, item.lookup, ids.assignment1, ids.tag1, ids.customer1, item.displayName]);
    const evidence = JSON.stringify(command);
    await connection.runAsync(`INSERT INTO offline_event_queue VALUES (?, ?, ?, ?, ?, ?, ?, 'in_flight', 2, 30000)`,
      [1, ids.event, ids.receipt, ids.lease, ids.item1, evidence, new TextEncoder().encode(evidence).length]);
    const database = new OfflineCaptureDatabase(async () => connection, new Uint8Array(32).fill(8));
    try {
      await expect(database.initialize()).resolves.toEqual({ status: 'ready' });
      expect(await connection.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: OFFLINE_LOCAL_SCHEMA_VERSION_V12 });
      expect(await database.claimHead(100)).toMatchObject({ command, attemptCount: 2 });
      await database.confirmHead({ workEventId: ids.event, receiptId: ids.receipt, deviceSequence: 1 }, 'synchronized');
      expect(await connection.getFirstAsync('SELECT command_json FROM offline_event_queue')).toEqual({ command_json: evidence });
      await expect(connection.runAsync('UPDATE offline_event_queue SET command_json = ?', ['{}']))
        .rejects.toThrow('immutable');
      await expect(database.appendEvent(eventDraft(2))).resolves.toMatchObject({ status: 'ready', command: { deviceSequence: 2 } });
      expect(await connection.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
      await expect(database.bindOwner({ organizationId: ids.organization, userId: ids.user,
        membershipId: ids.membership, installationBindingDigest: '9'.repeat(64) }))
        .resolves.toEqual({ status: 'protected', reason: 'identity_mismatch' });
    } finally { await database.close(); }
  });

  it('keeps legacy evidence until the unchanged v1 acknowledgement becomes durable',
    async () => {
    let now = 25_000;
    const evidence = legacyEvidence();
    const connection = new NodeSqliteOfflineConnection();
    const database = new OfflineCaptureDatabase(
      async () => connection,
      new Uint8Array(32).fill(3),
    );
    await expect(database.initialize()).resolves.toEqual({ status: 'ready' });
    await expect(database.bindOwner({
      organizationId: ids.organization,
      userId: ids.user,
      membershipId: ids.membership,
      installationBindingDigest: '2'.repeat(64),
    })).resolves.toEqual({ status: 'ready' });
    await expect(database.importLegacyReplayable(evidence.submission))
      .resolves.toEqual({ status: 'ready' });

    const legacyIngest = vi.fn<() => Promise<LifecycleEventResult>>()
      .mockResolvedValueOnce({ status: 'unavailable' })
      .mockResolvedValueOnce({
        status: 'synchronized',
        idempotentRetry: true,
        decision: { status: 'time_entry_started', timeEntryId: TimeEntryId(ids.timeEntry) },
        workEventId: evidence.submission.command.workEvent.id,
        receiptId: evidence.submission.command.receipt.id,
        serverTimeEntryId: TimeEntryId(ids.timeEntry),
      });
    const timer = new ControlledSchedulerTimer(() => now);
    const scheduler = new OfflineSyncScheduler(
      database,
      {
        async ingest() { return { status: 'unavailable' }; },
        async reconcile() { return { status: 'ready', records: [] }; },
        async readReviewState() { return { status: 'unavailable' }; },
      },
      { ingest: legacyIngest },
      { async rejectOfflineCapture() {} },
      () => now,
      () => 0.5,
      timer,
    );

    await expect(scheduler.trigger('network_hint')).resolves.toEqual({
      status: 'retry_wait',
      queueCount: 1,
    });
    const retryAt = timer.onlyDeadline();
    await expect(database.queueCount()).resolves.toBe(1);
    await expect(database.verifyLegacyReplayable(evidence.submission)).resolves.toBe(true);

    now += Math.floor((retryAt - now) / 2);
    await expect(scheduler.trigger('foreground')).resolves.toEqual({
      status: 'retry_wait',
      queueCount: 1,
    });
    expect(legacyIngest).toHaveBeenCalledOnce();
    expect(timer.onlyDeadline()).toBe(retryAt);

    now = retryAt;
    timer.fireDue();
    await vi.waitFor(() => expect(legacyIngest).toHaveBeenCalledTimes(2));
    await vi.waitFor(async () => expect(await database.queueCount()).toBe(0));

    scheduler.stop();
    await database.close();
  });

  it('clears only the exact encrypted marker covered by an authenticated server high-water proof',
    async () => {
      const clearReviewPendingSequence = vi.fn(async () => true);
      const database = fakeDatabase({
        queueCount: vi.fn(async () => 0),
        readReviewPendingSequence: vi.fn(async () => 3),
        readActiveCaptureContext: vi.fn(async () => ({
          membershipId: ids.membership,
          installationId: ids.installation,
        })),
        clearReviewPendingSequence,
      });
      const offline: OfflineLifecycleApiPort = {
        async ingest() { return { status: 'unavailable' }; },
        async reconcile() { return { status: 'ready', records: [] }; },
        async readReviewState() {
          return {
            status: 'clear',
            expectedMembershipId: ids.membership,
            installationId: ids.installation,
            confirmedThroughSequence: 3,
          };
        },
      };
      await expect(schedulerFor(database, offline).trigger('session_restored'))
        .resolves.toEqual({ status: 'idle', queueCount: 0 });
      expect(clearReviewPendingSequence).toHaveBeenCalledWith(3, 3);
    });

  it('Abnahme LK-6: recovers a lost response through reconciliation and never resubmits the event', async () => {
    const command = offlineCommand();
    const database = fakeDatabase({
      queueCount: vi.fn()
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(0),
      claimLegacyHead: vi.fn(async () => null),
      claimHead: vi.fn(async () => ({
        state: 'in_flight',
        attemptCount: 0,
        nextAttemptAt: null,
        command,
      })),
      acknowledgeHead: vi.fn(async () => undefined),
    });
    const ingest = vi.fn();
    const offline: OfflineLifecycleApiPort = {
      ingest,
      async reconcile(): Promise<OfflineReconciliationResultV2> {
        return {
          status: 'ready',
          records: [{
            workEventId: ids.event,
            receiptId: ids.receipt,
            deviceSequence: 1,
            archiveStatus: 'offsite_archived',
            result: {
              status: 'synchronized',
              decision: { status: 'time_entry_started', timeEntryId: ids.timeEntry },
            },
          }],
        };
      },
      async readReviewState() { return { status: 'unavailable' }; },
    };
    const scheduler = schedulerFor(database, offline);

    await expect(scheduler.trigger('runtime_start')).resolves.toEqual({
      status: 'server_decision',
      queueCount: 0,
      workEventId: ids.event,
      decision: { status: 'time_entry_started', timeEntryId: ids.timeEntry },
    });
    expect(ingest).not.toHaveBeenCalled();
    expect(database.acknowledgeHead).toHaveBeenCalledWith({
      workEventId: ids.event,
      receiptId: ids.receipt,
      deviceSequence: 1,
    }, 'synchronized', {status:'time_entry_started',timeEntryId:ids.timeEntry});
  });

  it('persists a review result before deletion and never downgrades it on an empty later trigger',
    async () => {
      const command = offlineCommand();
      let reviewPendingSequence: number | null = null;
      const database = fakeDatabase({
        queueCount: vi.fn()
          .mockResolvedValueOnce(1)
          .mockResolvedValueOnce(0)
          .mockResolvedValueOnce(0),
        claimLegacyHead: vi.fn(async () => null),
        claimHead: vi.fn(async () => ({
          state: 'in_flight',
          attemptCount: 0,
          nextAttemptAt: null,
          command,
        })),
        acknowledgeHead: vi.fn(async (
          identity: { readonly deviceSequence: number },
          status: 'synchronized' | 'review_pending',
        ) => {
          if (status === 'review_pending') {
            reviewPendingSequence ??= identity.deviceSequence;
          }
        }),
        readReviewPendingSequence: vi.fn(async () => reviewPendingSequence),
      });
      const offline: OfflineLifecycleApiPort = {
        async reconcile() { return { status: 'ready', records: [] }; },
        async readReviewState() { return { status: 'unavailable' }; },
        async ingest() {
          return {
            status: 'review_pending',
            archiveStatus: 'offsite_archived',
            idempotentRetry: false,
            reason: 'historical_configuration_not_valid',
            workEventId: ids.event,
            receiptId: ids.receipt,
            deviceSequence: 1,
          };
        },
      };
      const scheduler = schedulerFor(database, offline);

      await expect(scheduler.trigger('network_hint')).resolves.toEqual({
        status: 'review_pending',
        queueCount: 0,
        workEventId: ids.event,
      });
      expect(database.acknowledgeHead).toHaveBeenCalledWith({
        workEventId: ids.event,
        receiptId: ids.receipt,
        deviceSequence: 1,
      }, 'review_pending', undefined);
      await expect(scheduler.trigger('session_restored')).resolves.toEqual({
        status: 'review_pending',
        queueCount: 0,
      });
      expect(database.claimHead).toHaveBeenCalledTimes(1);
    });

  it('coalesces overlapping triggers into one flight and retains the exact FIFO head', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const command = offlineCommand();
    const database = fakeDatabase({
      queueCount: vi.fn(async () => 1),
      claimLegacyHead: vi.fn(async () => null),
      claimHead: vi.fn(async () => ({
        state: 'in_flight',
        attemptCount: 0,
        nextAttemptAt: null,
        command,
      })),
      retainHeadForRetry: vi.fn(async () => undefined),
    });
    const offline: OfflineLifecycleApiPort = {
      async ingest() { return { status: 'unavailable' }; },
      async readReviewState() { return { status: 'unavailable' }; },
      async reconcile() {
        await gate;
        return { status: 'ready', records: [] };
      },
    };
    const timer = { schedule: vi.fn(() => 1), cancel: vi.fn() };
    const scheduler = schedulerFor(database, offline, timer);
    const first = scheduler.trigger('foreground');
    const second = scheduler.trigger('network_hint');
    expect(second).toBe(first);
    release();
    await first;
    expect(database.claimHead).toHaveBeenCalledTimes(1);
    expect(database.retainHeadForRetry).toHaveBeenCalledWith(
      {
        workEventId: ids.event,
        receiptId: ids.receipt,
        deviceSequence: 1,
      },
      1,
      10_000,
    );
  });

  it('uses full jitter with the accepted cap and exact Retry-After precedence', () => {
    expect(retryDelay(0, undefined, () => 0)).toBe(0);
    expect(retryDelay(0, undefined, () => 0.5)).toBe(1_000);
    expect(retryDelay(30, undefined, () => 0.999999)).toBeLessThanOrEqual(300_000);
    expect(retryDelay(4, 17, () => 0)).toBe(17_000);
  });

  it('imports and reads back exact v2 evidence before clearing the legacy key', async () => {
    const evidence = legacyEvidence();
    const clear = vi.fn(async () => undefined);
    const outbox: LifecycleEvidenceOutbox = {
      async read() { return evidence; },
      async write() {},
      clear,
    };
    const database = fakeDatabase({
      importLegacyReplayable: vi.fn(async () => ({ status: 'ready' })),
      verifyLegacyReplayable: vi.fn(async () => true),
      hasProtectedLegacy: vi.fn(async () => false),
    });
    const importer = new LegacyLifecycleEvidenceImporter(
      outbox,
      database,
      () => new Date('2026-07-18T12:00:00.000Z'),
    );

    await expect(importer.importOnce()).resolves.toEqual({ status: 'ready' });
    expect(database.verifyLegacyReplayable).toHaveBeenCalledWith(evidence.submission);
    expect(clear).toHaveBeenCalledWith(evidence);
  });

  it('retains the original legacy key and blocks capture when exact clear is ambiguous', async () => {
    const evidence = legacyEvidence();
    const outbox: LifecycleEvidenceOutbox = {
      async read() { return evidence; },
      async write() {},
      async clear() { throw new Error('synthetic clear interruption'); },
    };
    const database = fakeDatabase({
      importLegacyReplayable: vi.fn(async () => ({ status: 'ready' })),
      verifyLegacyReplayable: vi.fn(async () => true),
      hasProtectedLegacy: vi.fn(async () => false),
    });
    await expect(new LegacyLifecycleEvidenceImporter(outbox, database).importOnce())
      .resolves.toEqual({ status: 'protected', reason: 'legacy_clear_ambiguous' });
  });
});

class FakeRequest implements AuthenticatedJsonPostPort {
  calls: Array<{ endpoint: URL; body: string; options: unknown }> = [];

  constructor(
    public handler: (
      endpoint: URL,
      body: string,
    ) => Promise<AuthenticatedHttpResult>,
  ) {}

  async post(endpoint: URL, body: string, options?: unknown): Promise<AuthenticatedHttpResult> {
    this.calls.push({ endpoint, body, options });
    return this.handler(endpoint, body);
  }
}

function response(
  statusCode: number,
  body: unknown,
  retryAfterSeconds?: number,
): AuthenticatedHttpResult {
  return {
    status: 'response',
    statusCode,
    contentType: 'application/json',
    body: JSON.stringify(body),
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  };
}

function leasePage(): OfflineCaptureLeasePage {
  const items = [
    {
      itemId: ids.item1,
      lookup: '1'.repeat(64),
      assignmentId: ids.assignment1,
      nfcTagId: ids.tag1,
      targetType: 'customer' as const,
      targetId: ids.customer1,
      displayName: 'Kunde Eins',
    },
    {
      itemId: ids.item2,
      lookup: '2'.repeat(64),
      assignmentId: ids.assignment2,
      nfcTagId: ids.tag2,
      targetType: 'customer' as const,
      targetId: ids.customer2,
      displayName: 'Kunde Zwei',
    },
  ];
  return Object.freeze({
    leaseId: ids.lease,
    installationId: ids.installation,
    identityBindingId: ids.identity,
    userId: ids.user,
    organizationId: ids.organization,
    membershipId: ids.membership,
    membershipRowVersion: 1,
    role: 'employee',
    issuedAt: '2026-07-18T10:00:00.000Z',
    expiresAt: '2026-07-18T22:00:00.000Z',
    configurationRevision: '3'.repeat(64),
    itemCount: items.length,
    serializedBytes: new TextEncoder().encode(JSON.stringify(items)).byteLength,
    manifestDigest: mobileManifestDigest(items),
    items: Object.freeze(items),
    nextCursor: null,
  });
}

function leasePageV3(): OfflineCaptureLeasePageV3 {
  const items = [
    {
      itemType: 'nfc_assignment' as const,
      subjectType: 'work' as const,
      itemId: ids.item1,
      lookup: '1'.repeat(64),
      assignmentId: ids.assignment1,
      nfcTagId: ids.tag1,
      targetType: 'customer' as const,
      targetId: ids.customer1,
      displayName: 'Kunde Eins',
      assignmentRowVersion: 1,
      targetRowVersion: 1,
    },
    {
      itemType: 'manual_target' as const,
      subjectType: 'work' as const,
      itemId: ids.item2,
      targetType: 'project' as const,
      targetId: ids.customer2,
      displayName: 'Projekt Zwei',
      targetRowVersion: 2,
    },
  ];
  return Object.freeze({
    leaseSchemaVersion: 3,
    manifestVersion: 3,
    leaseId: ids.lease,
    installationId: ids.installation,
    identityBindingId: ids.identity,
    userId: ids.user,
    organizationId: ids.organization,
    membershipId: ids.membership,
    membershipRowVersion: 1,
    role: 'employee',
    issuedAt: '2026-07-18T10:00:00.000Z',
    expiresAt: '2026-07-18T22:00:00.000Z',
    configurationRevision: '3'.repeat(64),
    itemCount: items.length,
    serializedBytes: new TextEncoder().encode(JSON.stringify(items)).byteLength,
    manifestDigest: mobileManifestDigestV3(items),
    items: Object.freeze(items),
    nextCursor: null,
  });
}

function offlineCommand(): OfflineLifecycleEventCommand {
  return {
    organizationId: ids.organization,
    expectedMembershipId: ids.membership,
    leaseId: ids.lease,
    leaseItemId: ids.item1,
    installationBinding,
    deviceSequence: 1,
    provenanceVersion: 1,
    clock: {
      bootMarker: 'boot-1',
      monotonicAnchorMilliseconds: 100,
      monotonicDeltaMilliseconds: 200,
      wallClockAnchor: '2026-07-18T10:00:00.000Z',
      clockProofStatus: 'verified_same_boot',
      clockProofVersion: 1,
    },
    workEvent: {
      id: ids.event,
      assignmentId: ids.assignment1,
      nfcTagId: ids.tag1,
      target: { targetType: 'customer', targetId: ids.customer1 },
      occurredAt: '2026-07-18T10:00:00.200Z',
    },
    receipt: { id: ids.receipt, attemptNumber: 1 },
  };
}

function fakeDatabase(
  overrides: Record<string, unknown>,
): OfflineCaptureDatabase & Record<string, ReturnType<typeof vi.fn>> {
  return {
    resetRetryDeadlines: vi.fn(async()=>{}),
    readUntransferredCaptures: vi.fn(async()=>[]),
    readReviewPendingSequence: vi.fn(async () => null),
    readNextRetryAt: vi.fn(async () => null),
    ...overrides,
  } as unknown as OfflineCaptureDatabase & Record<string, ReturnType<typeof vi.fn>>;
}

function schedulerFor(
  database: OfflineCaptureDatabase,
  offline: OfflineLifecycleApiPort,
  timer = { schedule: vi.fn(() => 1), cancel: vi.fn() },
): OfflineSyncScheduler {
  const legacy: LifecycleEventApiPort = {
    async ingest(): Promise<LifecycleEventResult> {
      return { status: 'transient_failure' };
    },
  };
  return new OfflineSyncScheduler(
    database,
    offline,
    legacy,
    { async rejectOfflineCapture() {} },
    () => 10_000,
    () => 0,
    timer,
  );
}

function legacyEvidence(): PendingLifecycleEvidence {
  return {
    kind: 'replayable',
    binding: {
      organizationId: ids.organization as PendingLifecycleEvidence['binding']['organizationId'],
      userId: ids.user as PendingLifecycleEvidence['binding']['userId'],
      membershipId: ids.membership as PendingLifecycleEvidence['binding']['membershipId'],
    },
    submission: {
      mode: 'canonical',
      expectedMembershipId: ids.membership as PendingLifecycleEvidence['submission']['expectedMembershipId'],
      command: offlineCommandToLegacy(),
    },
  };
}

function offlineCommandToLegacy(): PendingLifecycleEvidence['submission']['command'] {
  const command = offlineCommand();
  return {
    organizationId: command.organizationId as PendingLifecycleEvidence['submission']['command']['organizationId'],
    workEvent: command.workEvent as PendingLifecycleEvidence['submission']['command']['workEvent'],
    receipt: command.receipt,
  };
}

class ControlledSchedulerTimer {
  private nextHandle = 1;
  private readonly scheduled = new Map<
    number,
    { readonly callback: () => void; readonly deadline: number }
  >();

  constructor(private readonly now: () => number) {}

  schedule(callback: () => void, delayMilliseconds: number): number {
    const handle = this.nextHandle;
    this.nextHandle += 1;
    this.scheduled.set(handle, {
      callback,
      deadline: this.now() + delayMilliseconds,
    });
    return handle;
  }

  cancel(handle: unknown): void {
    if (typeof handle === 'number') this.scheduled.delete(handle);
  }

  onlyDeadline(): number {
    const deadlines = [...this.scheduled.values()].map(({ deadline }) => deadline);
    if (deadlines.length !== 1) {
      throw new Error(`Expected one scheduled retry, received ${deadlines.length}`);
    }
    return deadlines[0]!;
  }

  fireEarly(): void {
    const first = [...this.scheduled.entries()][0]!;
    this.scheduled.delete(first[0]);
    first[1].callback();
  }

  fireDue(): void {
    const due = [...this.scheduled.entries()]
      .filter(([, scheduled]) => scheduled.deadline <= this.now());
    for (const [handle, scheduled] of due) {
      this.scheduled.delete(handle);
      scheduled.callback();
    }
  }
}

function eventId(sequence: number): string {
  return `c0000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`;
}

function eventDraft(sequence: number) {
  const { deviceSequence: _sequence, ...draft } = offlineCommand();
  return { ...draft, workEvent: { ...draft.workEvent, id: eventId(sequence) },
    receipt: { ...draft.receipt, id: `d0000000-0000-4000-8000-${String(sequence).padStart(12, '0')}` } };
}

async function archiveHarness(filename?: string, status: 'synchronized' | 'review_pending' = 'synchronized', reportSkips = false,
  recovery: Pick<OfflineLifecycleApiPort, 'discoverRecovery' | 'offerEvidence'> = {}) {
  const connection = new NodeSqliteOfflineConnection(filename);
  const database = new OfflineCaptureDatabase(async () => connection, new Uint8Array(32).fill(8));
  expect(await database.initialize()).toEqual({ status: 'ready' });
  expect(await database.bindOwner({ organizationId: ids.organization, userId: ids.user,
    membershipId: ids.membership, installationBindingDigest: '8'.repeat(64) })).toEqual({ status: 'ready' });
  expect(await database.activateLease({ page: leasePage(), activationBootMarker: 'boot-1', activationMonotonicMilliseconds: 100 }))
    .toEqual({ status: 'ready' });
  let now = 20_000;
  const records = new Map<string, OfflineReconciliationRecordV2>();
  const reconcile = vi.fn<OfflineLifecycleApiPort['reconcile']>(async (ids) => ({ status: 'ready',
    records: ids.flatMap((id) => records.has(id) ? [records.get(id)!] : []) }));
  const ingest = vi.fn<OfflineLifecycleApiPort['ingest']>(async (command) => {
    // Mirrors the productive contiguous cursor in OfflineLifecycleIngestionCoordinator.
    // Quarantining an unbooked predecessor locally does not advance that server cursor.
    const lastDurableSequence=Math.max(0,...skipped,...[...records.values()].map(record=>record.deviceSequence));
    if(command.deviceSequence!==lastDurableSequence+1)return {status:'pending',reason:'sequence_gap',retryAfterSeconds:1};
    const identity = { workEventId: command.workEvent.id, receiptId: command.receipt.id, deviceSequence: command.deviceSequence };
    const result: OfflineReconciliationRecordV2['result'] = status === 'review_pending'
      ? { status, reason: 'capture_time_out_of_bounds' }
      : { status, decision: { status: command.deviceSequence === 1 ? 'time_entry_started' : 'time_entry_stopped', timeEntryId: ids.timeEntry } };
    records.set(identity.workEventId, { ...identity, archiveStatus: 'archive_pending', result });
    return { ...identity, ...result, archiveStatus: 'archive_pending', idempotentRetry: false };
  });
  const skipped = new Set<number>();
  const skip = vi.fn<NonNullable<OfflineLifecycleApiPort['skip']>>(async command => {
    skipped.add(command.deviceSequence);
    return {status:'reported' as const, ...command, idempotentRetry:false};
  });
  const timer = new ControlledSchedulerTimer(() => now);
  const readReviewState = vi.fn<OfflineLifecycleApiPort['readReviewState']>(async () => ({status:'unavailable'}));
  const scheduler = new OfflineSyncScheduler(database, { ingest, reconcile, ...recovery,
    ...(reportSkips ? {skip} : {}),
    readReviewState },
    { async ingest() { return { status: 'unavailable' }; } }, { async rejectOfflineCapture() {} },
    () => now, () => 0.5, timer);
  scheduler.start();
  return { database, scheduler, connection, records, reconcile, ingest, skip, timer, readReviewState,
    setNow(value:number) {now=value;},
    async append(sequence: number) {
      expect(await database.appendEvent(eventDraft(sequence))).toMatchObject({ status: 'ready' });
    },
    rows: () => connection.getAllAsync<{ work_event_id: string; queue_state: string }>(
      'SELECT work_event_id, queue_state FROM offline_event_queue ORDER BY device_sequence'),
    async poll() { now += OFFLINE_ARCHIVE_POLL_MILLISECONDS; timer.fireDue(); await scheduler.reconcileArchives(); },
    async close() { scheduler.stop(); await database.close(); },
  };
}

it('T-069 negotiates and parses the administration reason through offline ingestion and reconciliation',async()=>{
  const decision={status:'escalation_required',reason:'administration_stopped'};
  const request=new FakeRequest(async endpoint=>response(200,endpoint.pathname.includes('reconcile')
    ? {status:'ready',records:[{workEventId:ids.event,receiptId:ids.receipt,deviceSequence:1,archiveStatus:'offsite_archived',result:{status:'synchronized',decision}}]}
    : {status:'synchronized',idempotentRetry:false,workEventId:ids.event,receiptId:ids.receipt,deviceSequence:1,archiveStatus:'offsite_archived',decision}));
  const client=new OfflineLifecycleClient(new URL('https://api.example/'),request);
  expect(await client.ingest(offlineCommand())).toMatchObject({status:'synchronized',decision});
  expect(await client.reconcile([ids.event])).toMatchObject({status:'ready',records:[{result:{decision}}]});
  expect(request.calls.every(c=>(c.options as {includeTimeDetails?:boolean}).includeTimeDetails)).toBe(true);
});

it('T055d discovers an operation before normal transmission and reoffers confirmed and pending originals in order', async () => {
  const operation = { id: ids.lease, activatedAt: '2026-11-29T09:00:00.000Z', target: {kind:'latest' as const} };
  const discoverRecovery = vi.fn().mockResolvedValue({contractVersion:1,operation:null});
  const offerEvidence = vi.fn().mockResolvedValue({status:'unavailable'});
  const h = await archiveHarness(undefined,'synchronized',false,{discoverRecovery,offerEvidence});
  try {
    await h.append(1);
    await h.scheduler.trigger('runtime_start');
    await h.append(2);
    const originals = await h.connection.getAllAsync<{command_json:string}>('SELECT command_json FROM offline_event_queue ORDER BY device_sequence');
    discoverRecovery.mockResolvedValue({contractVersion:1,operation});
    await h.scheduler.trigger('session_restored');
    expect(offerEvidence.mock.calls.map(([command]) => command)).toEqual([{
      contractVersion:1, operationId:operation.id, localState:'confirmed', evidence:JSON.parse(originals[0]!.command_json),
    }]);
    expect(h.ingest).toHaveBeenCalledTimes(1);
    expect(await h.rows()).toHaveLength(2);
  } finally { await h.close(); }
});

const restoreOperation = {id:ids.lease,target:{kind:'latest' as const},activatedAt:'2026-11-29T10:00:00.000Z'};
function intake(command: RestoreEvidenceCommandV1 | RestoreEvidenceCommandV2, archived = false) {
  return {status:'recovery_pending' as const,operationId:command.operationId,evidenceId:ids.customer1,
    workEventId:command.evidence.workEvent.id,receiptId:command.evidence.receipt.id,
    deviceSequence:command.evidence.deviceSequence,evidenceDigest:createHash('sha256').update(command.contractVersion === 2 ? encodeRestoreEvidenceV2(command) : encodeRestoreEvidenceV1(command)).digest('hex'),
    reason:'origin_lost' as const,archiveStatus:archived ? 'offsite_archived' as const : 'archive_pending' as const,idempotentRetry:archived};
}
it('T055d resumes the frozen batch across a restart, distinguishes an event receipt from its intake receipt, and releases new taps after answers',async()=>{
  const directory = await mkdtemp(join(tmpdir(),'t055d-phone-'));
  const filename = join(directory,'phone.db');
  let operation: typeof restoreOperation | null = null;
  const calls: RestoreEvidenceCommandV1[] = [];
  let reply: (c:RestoreEvidenceCommandV1)=>unknown = c => c.evidence.deviceSequence === 1 ? intake(c) : {status:'recovery_rejected',reason:'operation_unavailable'};
  const client = new OfflineLifecycleClient(new URL('https://test.invalid'),{
    get: async () => response(200,{contractVersion:1,operation}),
    post: async (endpoint,body) => {
      expect(endpoint.pathname).toBe('/v1/restore-recovery/evidence');
      const c:RestoreEvidenceCommandV1 = JSON.parse(body); calls.push(c);
      const value = reply(c);
      return response((value as {status:string}).status === 'recovery_rejected' ? 422 : 200,value);
    }
  });
  const recovery = {discoverRecovery:()=>client.discoverRecovery(),offerEvidence:(c:RestoreEvidenceCommandV1)=>client.offerEvidence(c)};
  let h = await archiveHarness(filename,'synchronized',false,recovery);
  try {
    await h.append(1);
    await h.scheduler.trigger('runtime_start');
    const old = h.records.get(eventId(1))!;
    await h.append(2);
    const bytes = await h.connection.getAllAsync<{command_json:string}>('SELECT command_json FROM offline_event_queue ORDER BY device_sequence');
    operation = restoreOperation;
    await h.scheduler.trigger('session_restored');
    expect(calls.map(c=>[c.localState,JSON.stringify(c.evidence)])).toEqual([['confirmed',bytes[0]!.command_json],['pending',bytes[1]!.command_json]]);
    expect(await h.database.readRestoreReviews()).toHaveLength(1);
    await h.append(3);
    await h.scheduler.trigger('event_append');
    expect(h.ingest).toHaveBeenCalledTimes(1);
    expect(await h.database.canReleaseOwner((await h.database.readOwner())!)).toBe(false);
    await h.close();
    h = await archiveHarness(filename,'synchronized',false,recovery);
    calls.length=0;
    reply = c=>intake(c);
    h.records.set(eventId(1),{...old,archiveStatus:'offsite_archived'});
    h.ingest.mockResolvedValue({status:'unavailable'});
    await h.scheduler.trigger('runtime_start');
    expect(calls.map(c=>[c.localState,JSON.stringify(c.evidence)])).toEqual([['pending',bytes[1]!.command_json]]);
    expect(h.ingest.mock.calls.map(([c])=>c.deviceSequence)).toEqual([3]);
    expect((await h.database.readRestoreReviews()).map(r=>r.workEventId)).toEqual([eventId(1),eventId(2)]);
    const mismatches = [
      (c:RestoreEvidenceCommandV1)=>({...intake(c,true),evidenceDigest:'0'.repeat(64)}),
      (c:RestoreEvidenceCommandV1)=>({...intake(c,true),receiptId:ids.item1}),
      (c:RestoreEvidenceCommandV1)=>({...intake(c,true),workEventId:ids.item1}),
      (c:RestoreEvidenceCommandV1)=>({...intake(c,true),deviceSequence:11}),
      (c:RestoreEvidenceCommandV1)=>({...intake(c,true),evidenceId:ids.item1}),
      (c:RestoreEvidenceCommandV1)=>intake({...c,operationId:ids.item1},true),
      (c:RestoreEvidenceCommandV1)=>({...old.result,workEventId:c.evidence.workEvent.id,receiptId:c.evidence.receipt.id,
        deviceSequence:c.evidence.deviceSequence,archiveStatus:'offsite_archived',idempotentRetry:true}),
      ()=>({status:'committed'}),
      ()=>{throw Error('Network interrupted');},
    ];
    for (const mismatch of mismatches) {
      reply=mismatch; await h.scheduler.reconcileArchives(true);
      expect(await h.rows()).toHaveLength(3);
    }
    reply=c=>intake(c,true);
    await h.scheduler.reconcileArchives(true); await h.scheduler.reconcileArchives(true);
    expect((await h.rows()).map(r=>r.work_event_id)).toEqual([eventId(3)]);
    expect(h.reconcile.mock.calls.flatMap(([ids])=>ids)).not.toContain(eventId(1));
  } finally { await h.close(); await rm(directory,{recursive:true,force:true}); }
});

it('T055d checks discovery after a missing confirmed ID and only starts recovery on a new operation',async()=>{
  const discoverRecovery = vi.fn().mockResolvedValue({contractVersion:1,operation:null});
  const offerEvidence = vi.fn().mockImplementation(async (c:RestoreEvidenceCommandV1)=>intake(c));
  const h=await archiveHarness(undefined,'synchronized',false,{discoverRecovery,offerEvidence});
  try {
    await h.append(1); await h.scheduler.trigger('runtime_start');
    h.records.clear(); discoverRecovery.mockClear();
    await h.scheduler.reconcileArchives(true);
    expect(discoverRecovery).toHaveBeenCalledTimes(1); expect(offerEvidence).not.toHaveBeenCalled();
    discoverRecovery.mockResolvedValue({contractVersion:1,operation:restoreOperation});
    await h.scheduler.reconcileArchives(true);
    expect(offerEvidence).toHaveBeenCalledTimes(1);
    expect(await h.database.readRestoreReviews()).toHaveLength(1);
  } finally { await h.close(); }
});

it('T055d ignores a late recovery response after the authenticated session stops',async()=>{
  let complete!: (v:EvidenceResponse)=>void;
  const offerEvidence = vi.fn((_:RestoreEvidenceCommandV1)=>new Promise<EvidenceResponse>(resolve=>{complete=resolve;}));
  const h=await archiveHarness(undefined,'synchronized',false,{
    discoverRecovery:async()=>({contractVersion:1,operation:restoreOperation}),offerEvidence});
  try {
    await h.append(1); await h.append(2);
    const flight=h.scheduler.trigger('session_restored');
    await vi.waitFor(()=>expect(offerEvidence).toHaveBeenCalledTimes(1));
    h.scheduler.stop();
    complete(intake(offerEvidence.mock.calls[0]![0],true)); await flight;
    expect(offerEvidence).toHaveBeenCalledTimes(1);
    expect(await h.rows()).toHaveLength(2);
    const owner=(await h.database.readOwner())!;
    expect(await h.database.bindOwner({...owner,membershipId:ids.item1})).toMatchObject({status:'protected',reason:'identity_mismatch'});
    await h.scheduler.trigger('event_append'); expect(h.ingest).not.toHaveBeenCalled();
  } finally {await h.close();}
});

it.each([8,9,10,11])('upgrades populated schema %s and preserves original confirmed and pending bytes on reopen',async version=>{
  const dir=await mkdtemp(join(tmpdir(),'t055d-migrate-'));
  const source=join(dir,'seed.db'), filename=join(dir,'v8.db');
  const h=await archiveHarness(source);
  try {
    await h.append(1); await h.scheduler.trigger('runtime_start'); await h.append(2);
    const original=await h.connection.getAllAsync('SELECT * FROM offline_event_queue ORDER BY device_sequence');
    const v8=new NodeSqliteOfflineConnection(filename);
    await v8.execAsync(({8:OFFLINE_SCHEMA_V8,9:OFFLINE_SCHEMA_V9,10:OFFLINE_SCHEMA_V10,11:OFFLINE_SCHEMA_V11}[version]!) + `PRAGMA user_version=${version}`);
    await v8.runAsync('ATTACH DATABASE ? AS seed',[source]);
    for(const table of ['offline_owner','offline_lease_generations','offline_lease_items','offline_event_queue']){
      const columns=(await v8.getAllAsync<{name:string}>(`PRAGMA main.table_info(${table})`)).map(c=>c.name).join(',');
      await v8.runAsync(`INSERT INTO main.${table}(${columns}) SELECT ${columns} FROM seed.${table}`,[]);
    }
    await v8.closeAsync();
    for(const _ of ['upgrade','reopen']){
      const connection=new NodeSqliteOfflineConnection(filename);
      const db=new OfflineCaptureDatabase(async()=>connection,new Uint8Array(32).fill(8));
      try {
        expect(await db.initialize()).toEqual({status:'ready'});
        expect(await connection.getFirstAsync('PRAGMA user_version')).toEqual({user_version:OFFLINE_LOCAL_SCHEMA_VERSION_V12});
        expect(await connection.getAllAsync('SELECT * FROM offline_event_queue ORDER BY device_sequence')).toEqual(original);
        expect(await connection.getAllAsync('SELECT * FROM offline_deferred_capture')).toEqual([]);
        expect(await db.readRestoreDelivery()).toBeNull();
      } finally {await db.close();}
    }
  } finally { await h.close(); await rm(dir,{recursive:true,force:true}); }
});

it('T055d uses the normal FIFO for capture_after_activation before offering any later sequence',async()=>{
  const order:number[]=[];
  const h=await archiveHarness(undefined,'synchronized',false,{
    discoverRecovery:async()=>({contractVersion:1,operation:restoreOperation}),
    offerEvidence:async c=>{
      order.push(c.evidence.deviceSequence);
      return c.evidence.deviceSequence===1 ? {status:'recovery_rejected',reason:'capture_after_activation'} : intake(c);
    }});
  try {
    await h.append(1);await h.append(2);
    const ingest=h.ingest.getMockImplementation()!;
    h.ingest.mockImplementation(c=>{order.push(-c.deviceSequence);return ingest(c);});
    await h.scheduler.trigger('runtime_start');
    expect(order).toEqual([1,-1,2]);
    expect(await h.rows()).toHaveLength(2);
    expect((await h.database.readRestoreReviews()).map(r=>r.workEventId)).toEqual([eventId(2)]);
  } finally {await h.close();}
});

it('T055d opens capture after discovery while an older submission is still waiting for the server',async()=>{
  const h=await archiveHarness(undefined,'synchronized',false,{
    discoverRecovery:async()=>({contractVersion:1,operation:null}),offerEvidence:async c=>intake(c)});
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  h.ingest.mockImplementationOnce(async()=>{await gate;return {status:'unavailable'};});
  try {
    await h.append(1);
    let leaseReady=false;
    const preflight=h.scheduler.recoverBeforeLease().then(ready=>{leaseReady=ready;});
    await vi.waitFor(()=>expect(h.ingest).toHaveBeenCalledTimes(1));
    expect(leaseReady).toBe(true);
    await h.append(2);
    expect(h.ingest).toHaveBeenCalledTimes(1);
    release();await preflight;await h.scheduler.whenIdle();
  } finally {release();await h.close();}
});

it('T055d resumes one FIFO drain when a paused transmission and the archive poll both request discovery',async()=>{
  const discoverRecovery=vi.fn(async()=>({contractVersion:1 as const,operation:null}));
  const h=await archiveHarness(undefined,'synchronized',false,{discoverRecovery,offerEvidence:async c=>intake(c)});
  try{
    await h.append(1);
    h.reconcile.mockResolvedValueOnce({status:'system_failure',reason:'http_404'});
    expect(await h.scheduler.trigger('runtime_start')).toMatchObject({status:'transmission_paused'});
    discoverRecovery.mockClear();
    expect(await h.scheduler.trigger('session_restored')).toMatchObject({status:'server_decision'});
    await h.scheduler.whenIdle();
    expect(discoverRecovery).toHaveBeenCalledTimes(1);
    expect(h.ingest).toHaveBeenCalledTimes(1);
  }finally{await h.close();}
});

it('T055d retires the owner only after an archived recovery receipt for its quarantined original',async()=>{
  let op:typeof restoreOperation|null=null, archived=false;
  const h=await archiveHarness(undefined,'synchronized',false,{
    discoverRecovery:async()=>({contractVersion:1,operation:op}),offerEvidence:async c=>intake(c,archived)});
  try{
    await h.append(1);
    h.ingest.mockResolvedValueOnce({status:'conflict',reason:'event_content_conflict'});
    await h.scheduler.trigger('runtime_start');
    expect(await h.database.readUntransferredCaptures()).toHaveLength(1);
    const owner=(await h.database.readOwner())!;
    op=restoreOperation;
    await h.scheduler.trigger('session_restored');
    expect(await h.database.readRestoreReviews()).toHaveLength(1);
    expect(await h.database.readUntransferredCaptures()).toEqual([]);
    expect(await h.database.readOwnerReleaseBlock()).toBe('archive_pending');
    expect(await h.database.canReleaseOwner(owner)).toBe(false);
    archived=true;
    await h.scheduler.reconcileArchives(true);
    expect(await h.database.readRestoreReviews()).toEqual([]);
    expect(await h.database.readUntransferredCaptures()).toEqual([]);
    expect(await h.database.readOwnerReleaseBlock()).toBeNull();
    expect(await h.database.canReleaseOwner(owner)).toBe(true);
    expect(await h.database.hasReportedQuarantine()).toBe(true);
    expect(await h.database.readQuarantineReport()).toBeNull();
    expect(await h.connection.getAllAsync('SELECT quarantine_id FROM offline_protected_quarantine')).toEqual([{quarantine_id:eventId(1)}]);
  }finally{await h.close();}
});

it('T055d accepts a retry receipt from a previous offer across two restores, with the original local state',async()=>{
  let current:{id:string;activatedAt:string;target:{kind:'latest'}}=restoreOperation,archived=false;
  const offers:(RestoreEvidenceCommandV1|RestoreEvidenceCommandV2)[]=[];
  const h=await archiveHarness(undefined,'synchronized',false,{
    discoverRecovery:async()=>({contractVersion:1,operation:current}),
    offerEvidence:async c=>{
      offers.push(c);
      if (offers.length===1) throw Error('Response lost after commit');
      return {...intake(offers[0]!,archived),idempotentRetry:true};
    }});
  try{
    await h.append(1);await h.scheduler.trigger('runtime_start');
    current={...current,id:ids.item2};
    h.setNow(95000);
    await h.scheduler.trigger('session_restored');
    expect(offers[1]).toEqual({...offers[0],operationId:current.id});
    expect(await h.database.readRestoreReviews()).toHaveLength(1);
    archived=true;await h.scheduler.reconcileArchives(true);
    expect(await h.rows()).toEqual([]);
  }finally{await h.close();}
});

const evidenceConflict = {status: 'conflict', reason: 'event_content_conflict'} as const;

it('T055d recognizes only the exact HTTP 409 evidence conflict', async () => {
  const command = {contractVersion: 1, operationId: restoreOperation.id, localState: 'pending', evidence: offlineCommand()} as const;
  const cases = [
    [409, evidenceConflict, evidenceConflict],
    [409, {...evidenceConflict, reason: 'sequence_content_conflict'}, {status: 'unavailable'}],
    [409, {...evidenceConflict, extra: true}, {status: 'unavailable'}],
    [409, {status: 'conflict'}, {status: 'unavailable'}],
    [409, {...evidenceConflict, status: 'pending'}, {status: 'unavailable'}],
    [200, evidenceConflict, {status: 'unavailable'}],
  ] as const;
  for (const [status, body, expected] of cases) {
    const client = new OfflineLifecycleClient(new URL('https://test.invalid'), new FakeRequest(async () => response(status, body)));
    expect(await client.offerEvidence(command)).toEqual(expected);
  }
});

it('T055d keeps a reported skip byte-for-byte and continues with later evidence and new captures', async () => {
  let operation: typeof restoreOperation | null = null;
  const offerEvidence = vi.fn(async (c: RestoreEvidenceCommandV1) => c.evidence.deviceSequence === 1 ? evidenceConflict : intake(c));
  const h = await archiveHarness(undefined, 'synchronized', true, {
    discoverRecovery: async () => ({contractVersion: 1, operation}), offerEvidence,
  });
  try {
    await h.append(1);
    await h.append(2);
    h.ingest.mockResolvedValueOnce(evidenceConflict);
    await h.scheduler.trigger('event_append');
    h.setNow(21_000); await h.scheduler.trigger('event_append');
    const quarantine = () => h.connection.getAllAsync('SELECT * FROM offline_protected_quarantine');
    const reports = () => h.connection.getAllAsync('SELECT * FROM offline_quarantine_reports');
    const original = await quarantine(), report = await reports();
    expect(original).toHaveLength(1);
    expect(report).toHaveLength(1);

    operation = restoreOperation;
    await h.scheduler.trigger('session_restored');
    expect(offerEvidence.mock.calls.map(([c]) => c.evidence.deviceSequence)).toEqual([1, 2]);
    expect(await h.database.readRestoreReviews()).toMatchObject([{workEventId: eventId(2)}]);
    await h.append(3);
    expect(await h.scheduler.trigger('event_append')).toMatchObject({status: 'server_decision', workEventId: eventId(3)});
    expect(h.skip).toHaveBeenCalledOnce();
    expect(await quarantine()).toEqual(original);
    expect(await reports()).toEqual(report);
    expect(await h.database.readUntransferredCaptures()).toMatchObject([{workEventId: eventId(1), reported: true}]);
  } finally { await h.close(); }
});

it('T055d sends a pending original through normal ingestion and quarantine after an evidence conflict', async () => {
  const h = await archiveHarness(undefined, 'synchronized', true, {
    discoverRecovery: async () => ({contractVersion: 1, operation: restoreOperation}),
    offerEvidence: async () => evidenceConflict,
  });
  try {
    await h.append(1);
    const original = await h.connection.getFirstAsync<{command_json: string}>('SELECT command_json FROM offline_event_queue');
    h.ingest.mockResolvedValueOnce(evidenceConflict);
    await h.scheduler.trigger('runtime_start');
    expect(h.ingest).toHaveBeenCalledWith(JSON.parse(original!.command_json));
    expect(await h.connection.getFirstAsync('SELECT evidence_json FROM offline_protected_quarantine'))
      .toEqual({evidence_json: original!.command_json});
    expect(await h.database.readQuarantineReport()).toMatchObject({workEventId: eventId(1)});
    await h.append(2);
    await h.scheduler.trigger('event_append'); h.setNow(21_000);
    expect(await h.scheduler.trigger('event_append')).toMatchObject({status: 'server_decision', workEventId: eventId(2)});
    expect(h.skip).toHaveBeenCalledOnce();
  } finally { await h.close(); }
});

it('T055d returns a confirmed event without intake to its normal archive check after a conflict', async () => {
  let operation: typeof restoreOperation | null = null;
  const h = await archiveHarness(undefined, 'synchronized', false, {
    discoverRecovery: async () => ({contractVersion: 1, operation}), offerEvidence: async () => evidenceConflict,
  });
  try {
    await h.append(1);
    await h.scheduler.trigger('event_append');
    operation = restoreOperation;
    await h.scheduler.trigger('session_restored');
    expect(await h.rows()).toEqual([{work_event_id: eventId(1), queue_state: 'confirmed_awaiting_archive'}]);
    expect(h.ingest).toHaveBeenCalledOnce();
    h.records.set(eventId(1), {...h.records.get(eventId(1))!, archiveStatus: 'offsite_archived'});
    await h.scheduler.reconcileArchives(true);
    expect(h.reconcile).toHaveBeenLastCalledWith([eventId(1)]);
    expect(await h.rows()).toEqual([]);
  } finally { await h.close(); }
});

it('T055d preserves the original and its intake on conflict during archive polling and a later restore', async () => {
  let operationId: string = restoreOperation.id;
  const offerEvidence = vi.fn<(c: RestoreEvidenceCommandV1) => Promise<EvidenceResponse>>()
    .mockImplementationOnce(async c => intake(c)).mockResolvedValue(evidenceConflict);
  const h = await archiveHarness(undefined, 'synchronized', false, {
    discoverRecovery: async () => ({contractVersion: 1, operation: {...restoreOperation, id: operationId}}), offerEvidence,
  });
  try {
    await h.append(1);
    await h.scheduler.trigger('runtime_start');
    const original = () => h.connection.getFirstAsync('SELECT command_json FROM offline_event_queue');
    const receipt = () => h.connection.getFirstAsync('SELECT evidence_id, receipt_operation FROM offline_restore_delivery');
    const bytes = await original(), accepted = await receipt();
    expect(bytes).toBeTruthy();
    expect(accepted).toEqual({evidence_id: ids.customer1, receipt_operation: operationId});
    await h.scheduler.reconcileArchives(true);
    expect(await receipt()).toEqual(accepted);
    expect(await original()).toEqual(bytes);
    operationId = ids.assignment2;
    expect(await h.scheduler.trigger('session_restored')).toMatchObject({status: 'retry_wait'});
    expect(offerEvidence.mock.calls.map(([c]) => c.operationId)).toEqual([restoreOperation.id, restoreOperation.id, operationId]);
    expect(await receipt()).toEqual(accepted);
    expect(await original()).toEqual(bytes);
    expect(h.ingest).not.toHaveBeenCalled();
  } finally { await h.close(); }
});

it('T055d returns quarantined evidence with only an event receipt to the skip reporting path on conflict', async () => {
  let operation: typeof restoreOperation | null = null;
  const offerEvidence = vi.fn<(c: RestoreEvidenceCommandV1) => Promise<EvidenceResponse>>()
    .mockImplementationOnce(async ({evidence}) => ({
      status: 'synchronized', workEventId: evidence.workEvent.id, receiptId: evidence.receipt.id,
      deviceSequence: evidence.deviceSequence, decision: {status: 'time_entry_started', timeEntryId: ids.timeEntry},
      archiveStatus: 'archive_pending', idempotentRetry: true,
    })).mockResolvedValue(evidenceConflict);
  const h = await archiveHarness(undefined, 'synchronized', true, {
    discoverRecovery: async () => ({contractVersion: 1, operation}), offerEvidence,
  });
  try {
    await h.append(1);
    h.ingest.mockResolvedValueOnce(evidenceConflict);
    await h.scheduler.trigger('event_append');
    const report = await h.database.readQuarantineReport();
    expect(report).toMatchObject({workEventId: eventId(1)});
    operation = restoreOperation;
    await h.scheduler.trigger('session_restored');
    expect(await h.database.readQuarantineReport()).toBeNull();

    await h.scheduler.reconcileArchives(true);
    expect(await h.database.readQuarantineReport()).toEqual(report);
    await h.append(2);
    await h.scheduler.trigger('event_append'); h.setNow(21_000);
    expect(await h.scheduler.trigger('event_append')).toMatchObject({status: 'server_decision', workEventId: eventId(2)});
    expect(h.skip).toHaveBeenCalledExactlyOnceWith(report);
  } finally { await h.close(); }
});

it('T156 signals the archive poll that removed an intake receipt, including the last one',async()=>{
  let archived = false;
  const h = await archiveHarness(undefined,'synchronized',false,{
    discoverRecovery:async()=>({contractVersion:1,operation:restoreOperation}),
    offerEvidence:async command=>intake(command,archived),
  });
  const completed = vi.fn();
  const unsubscribe = h.scheduler.subscribe(()=>{},undefined,completed);
  try {
    await h.append(1);
    await h.scheduler.trigger('runtime_start');
    expect(await h.database.readRestoreReviews()).toHaveLength(1);
    await h.scheduler.reconcileArchives(true);
    expect(completed).toHaveBeenLastCalledWith('archive_receipt_pending');
    expect(await h.database.hasRestoreReview()).toBe(true);
    archived = true;
    await h.scheduler.reconcileArchives(true);
    expect(await h.database.readRestoreReviews()).toEqual([]);
    expect(completed).toHaveBeenLastCalledWith('archive_receipt_removed');
    expect(await h.database.hasRestoreReview()).toBe(false);
    await h.scheduler.reconcileArchives(true);
    expect(completed).toHaveBeenLastCalledWith('archive');
  } finally { unsubscribe(); await h.close(); }
});

it('T156 does not treat an archived ordinary event receipt as a recovery intake',async()=>{
  let operation: typeof restoreOperation|null = null, archived = false;
  const h = await archiveHarness(undefined,'synchronized',false,{
    discoverRecovery:async()=>({contractVersion:1,operation}),
    offerEvidence:async ({evidence})=>({status:'synchronized',decision:{status:'time_entry_started',timeEntryId:ids.timeEntry},
      workEventId:evidence.workEvent.id,receiptId:evidence.receipt.id,deviceSequence:evidence.deviceSequence,
      idempotentRetry:true,archiveStatus:archived ? 'offsite_archived' : 'archive_pending'}),
  });
  const completed = vi.fn();
  const unsubscribe = h.scheduler.subscribe(()=>{},undefined,completed);
  try {
    await h.append(1);
    h.ingest.mockResolvedValueOnce(evidenceConflict);
    await h.scheduler.trigger('runtime_start');
    operation = restoreOperation;
    await h.scheduler.trigger('session_restored');
    expect(await h.database.readRestoreDelivery(true)).not.toBeNull();
    expect(await h.database.hasRestoreReview()).toBe(false);
    archived = true;
    await h.scheduler.reconcileArchives(true);
    expect(await h.database.readRestoreDelivery(true)).toBeNull();
    expect(completed).toHaveBeenLastCalledWith('archive');
  } finally { unsubscribe(); await h.close(); }
});

it('T156 does not inspect local receipts after the archive session has stopped',async()=>{
  const h = await archiveHarness();
  const receipts = vi.spyOn(h.database,'hasRestoreReview');
  const readStarted = Promise.withResolvers<void>(), finish = Promise.withResolvers<never[]>();
  vi.spyOn(h.database,'readAwaitingArchive').mockImplementationOnce(()=>{
    readStarted.resolve();
    return finish.promise;
  });
  try {
    const poll = h.scheduler.reconcileArchives(true);
    await readStarted.promise;
    h.scheduler.stop();
    finish.resolve([]);
    await poll;
    expect(receipts).not.toHaveBeenCalled();
  } finally { await h.close(); }
});

it('T156 ignores a pending local receipt result after the archive session has stopped',async()=>{
  const h = await archiveHarness();
  const completed = vi.fn();
  const unsubscribe = h.scheduler.subscribe(()=>{},undefined,completed);
  const readStarted = Promise.withResolvers<void>(), finish = Promise.withResolvers<boolean>();
  vi.spyOn(h.database,'hasRestoreReview').mockImplementationOnce(()=>{
    readStarted.resolve();
    return finish.promise;
  });
  try {
    const poll = h.scheduler.reconcileArchives(true);
    await readStarted.promise;
    completed.mockClear();
    h.scheduler.stop();
    finish.resolve(true);
    await poll;
    expect(completed).not.toHaveBeenCalled();
  } finally { unsubscribe(); await h.close(); }
});

describe('T-172 reconnect and server deadlines', () => {
  it.each(['network_hint','foreground'] as const)('sends within a second on %s after ten minutes offline', async trigger => {
    const h = await archiveHarness();
    try {
      await h.append(1);
      const ingest = h.ingest.getMockImplementation()!;
      h.ingest.mockResolvedValue({status:'unavailable'});
      const start = 20_000;
      for (const elapsed of [0, 1000, 3000, 7000, 15000, 31000, 63000, 127000, 255000, 405000, 555000]) {
        h.setNow(start + elapsed);
        await h.scheduler.trigger('event_append');
      }
      const online = start + 600_000;
      h.setNow(online);
      expect(await h.database.readNextRetryAt()).toBeGreaterThan(online + 1000);
      h.ingest.mockImplementation(ingest);
      h.reconcile.mockClear();
      await h.scheduler.trigger(trigger);
      expect(h.reconcile).toHaveBeenCalledWith([eventId(1)]);
      expect(await h.database.queueCount()).toBe(0);
    } finally { await h.close(); }
  });

  it('limits automatic resets across both signals and immediately polls outstanding archives', async () => {
    const h=await archiveHarness();
    try {
      await h.append(1);
      await h.scheduler.trigger('event_append');
      const reset=vi.spyOn(h.database,'resetRetryDeadlines');
      h.reconcile.mockClear();
      await h.scheduler.trigger('network_hint');
      await h.scheduler.whenIdle();
      expect(h.reconcile).toHaveBeenCalledWith([eventId(1)]);
      h.setNow(29_999);
      await h.scheduler.trigger('foreground');
      expect(reset).toHaveBeenCalledOnce();
      h.setNow(30_000);
      await h.scheduler.trigger('foreground');
      await h.scheduler.whenIdle();
      expect(reset).toHaveBeenCalledTimes(2);
      expect(h.reconcile).toHaveBeenCalledTimes(2);
    } finally { await h.close(); }
  });

  it.each(['skip','review'] as const)('T-172 respects HTTP 429 on %s through the authenticated client',async phase => {
    const h = await archiveHarness(undefined,phase === 'review' ? 'review_pending' : 'synchronized',true);
    try {
      const fetch = vi.fn(async () => new Response(null,{status:429,headers:{'Retry-After':'90'}}));
      const client = new OfflineLifecycleClient(new URL('https://api.example/'),new AuthenticatedHttpRequestExecutor(
        {executeAuthenticatedRequest:async attempt=>attempt(()=>'synthetic')},fetch));
      await h.append(1);
      if (phase === 'skip') {
        await h.append(2);
        h.ingest.mockResolvedValueOnce({status:'conflict',reason:'event_content_conflict'})
          .mockResolvedValueOnce({status:'pending',reason:'sequence_gap'});
        h.skip.mockImplementationOnce(command=>client.skip(command));
      } else {
        h.readReviewState.mockImplementationOnce(request=>client.readReviewState(request));
        await h.scheduler.trigger('event_append');
      }
      await h.scheduler.trigger('manual');
      expect(fetch).toHaveBeenCalledOnce();
      expect(h.scheduler.canSendNow()).toBe(false);
      h.reconcile.mockClear();
      h.setNow(109_999);
      await h.scheduler.trigger('manual'); await h.scheduler.trigger('foreground');
      await h.scheduler.reconcileArchives(true);
      expect(h.reconcile).not.toHaveBeenCalled();
      expect(h.readReviewState).toHaveBeenCalledTimes(phase === 'review' ? 1 : 0);
      h.setNow(110_000);
      await h.scheduler.trigger('manual');
      if (phase === 'skip') expect(h.records.has(eventId(2))).toBe(true);
      else expect(h.readReviewState).toHaveBeenCalledTimes(2);
    } finally { await h.close(); }
  });

  it('T-172 does not report a predecessor after stop while its evidence is being read', async () => {
    const h = await archiveHarness(undefined,'synchronized',true);
    try {
      await h.append(1); await h.append(2);
      h.ingest.mockResolvedValueOnce({status:'conflict',reason:'event_content_conflict'})
        .mockResolvedValueOnce({status:'pending',reason:'sequence_gap'});
      const read = h.database.readQuarantineReport.bind(h.database);
      vi.spyOn(h.database,'readQuarantineReport').mockImplementationOnce(async () => {
        const report = await read();
        h.scheduler.stop();
        return report;
      });
      await h.scheduler.trigger('event_append');
      expect(h.skip).not.toHaveBeenCalled();
      expect(await h.database.queueCount()).toBe(1);
    } finally { await h.close(); }
  });

  it('T-172 waits before the quarantine report and resumes the exact successor after sequence_gap', async () => {
    const h = await archiveHarness(undefined,'synchronized',true);
    try {
      await h.append(1); await h.append(2);
      h.ingest.mockResolvedValueOnce({status:'conflict',reason:'event_content_conflict'});
      await h.scheduler.trigger('event_append');
      h.setNow(20_999);
      await h.scheduler.trigger('manual');
      expect(h.skip).not.toHaveBeenCalled();
      expect(h.ingest).toHaveBeenCalledTimes(2);
      h.setNow(21_000); h.timer.fireDue(); await h.scheduler.whenIdle();
      expect(h.skip).toHaveBeenCalledOnce();
      expect(h.records.has(eventId(2))).toBe(true);
      expect(await h.database.queueCount()).toBe(0);
    } finally { await h.close(); }
  });

  it('one manual attempt starts exactly one reconciliation and submission after a local delay', async () => {
    const h = await archiveHarness();
    try {
      await h.append(1);
      h.ingest.mockResolvedValueOnce({status:'unavailable'});
      await h.scheduler.trigger('event_append');
      h.reconcile.mockClear(); h.ingest.mockClear();
      expect(h.scheduler.canSendNow()).toBe(true);
      const attempt = h.scheduler.trigger('manual');
      expect(h.scheduler.canSendNow()).toBe(false);
      await attempt;
      expect(h.reconcile).toHaveBeenCalledExactlyOnceWith([eventId(1)]);
      expect(h.ingest).toHaveBeenCalledOnce();
      expect(await h.database.queueCount()).toBe(0);
    } finally { await h.close(); }
  });

  it('does not lose reconnect during a failing flight or reset twice for paired signals', async () => {
    const h = await archiveHarness();
    try {
      const gate = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      await h.append(1);
      h.ingest.mockImplementationOnce(async () => {
        started.resolve(); await gate.promise;
        return {status:'unavailable'};
      });
      const attempt = h.scheduler.trigger('event_append');
      await started.promise;
      const reset = vi.spyOn(h.database,'resetRetryDeadlines');
      void h.scheduler.trigger('network_hint');
      void h.scheduler.trigger('foreground');
      gate.resolve();
      await attempt; await h.scheduler.whenIdle();
      expect(reset).toHaveBeenCalledOnce();
      expect(h.ingest).toHaveBeenCalledTimes(2);
      expect(await h.database.queueCount()).toBe(0);
    } finally { await h.close(); }
  });

  it('resets the discovery backoff too and serializes repeated requests', async () => {
    const discovery = vi.fn().mockResolvedValueOnce({status:'unavailable'})
      .mockResolvedValue({contractVersion:1,operation:null});
    const h = await archiveHarness(undefined,'synchronized',false,{discoverRecovery:discovery,offerEvidence:vi.fn()});
    try {
      await h.append(1);
      await h.scheduler.trigger('event_append');
      expect(h.ingest).not.toHaveBeenCalled();
      const request = h.scheduler.trigger('network_hint');
      expect(h.scheduler.canSendNow()).toBe(false);
      expect(h.scheduler.trigger('manual')).toBe(request);
      await request;
      await h.scheduler.whenIdle();
      expect(h.ingest).toHaveBeenCalledOnce();
      expect(h.scheduler.canSendNow()).toBe(true);
      h.scheduler.stop();
      expect(h.scheduler.canSendNow()).toBe(false);
    } finally { await h.close(); }
  });

  it('does not start preflight if Retry-After arrived during claim', async () => {
    const h = await archiveHarness();
    try {
      await h.append(1);
      await h.scheduler.trigger('event_append');
      await h.append(2);
      const gate = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      const claim = h.database.claimHead.bind(h.database);
      vi.spyOn(h.database,'claimHead').mockImplementationOnce(async now => {
        const head = await claim(now);
        started.resolve(); await gate.promise;
        return head;
      });
      const attempt = h.scheduler.trigger('manual');
      await started.promise;
      h.reconcile.mockClear().mockResolvedValueOnce({status:'unavailable',retryAfterSeconds:90});
      await h.scheduler.reconcileArchives(true);
      gate.resolve();
      await attempt;
      expect(h.reconcile).toHaveBeenCalledExactlyOnceWith([eventId(1)]);
      expect(await h.database.queueCount()).toBe(1);
    } finally { await h.close(); }
  });

  it('rechecks the server deadline after reading the archive page', async () => {
    const h = await archiveHarness();
    try {
      await h.append(1);
      await h.scheduler.trigger('event_append');
      await h.append(2);
      const gate = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      const read = h.database.readAwaitingArchive.bind(h.database);
      vi.spyOn(h.database,'readAwaitingArchive').mockImplementationOnce(async (after,limit) => {
        const rows = await read(after,limit);
        started.resolve(); await gate.promise;
        return rows;
      });
      const archive = h.scheduler.reconcileArchives(true);
      await started.promise;
      expect(h.scheduler.canSendNow()).toBe(false);
      h.reconcile.mockClear().mockResolvedValueOnce({status:'unavailable',retryAfterSeconds:90});
      await h.scheduler.trigger('event_append');
      gate.resolve();
      await archive;
      expect(h.reconcile).toHaveBeenCalledExactlyOnceWith([eventId(2)]);
    } finally { await h.close(); }
  });

  it('defers ingestion when the archive receives Retry-After during reconciliation', async () => {
    const h = await archiveHarness();
    try {
      await h.append(1);
      await h.scheduler.trigger('event_append');
      await h.append(2);
      const gate = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      h.reconcile.mockImplementationOnce(async () => {
        started.resolve(); await gate.promise;
        return {status:'ready',records:[]};
      }).mockResolvedValueOnce({status:'unavailable',retryAfterSeconds:90});
      const upload = h.scheduler.trigger('manual');
      await started.promise;
      await h.scheduler.reconcileArchives(true);
      gate.resolve();
      await upload;
      expect(h.ingest).toHaveBeenCalledOnce();
      expect(await h.database.queueCount()).toBe(1);
      h.setNow(110_000);
      await h.scheduler.trigger('manual');
      expect(h.ingest).toHaveBeenCalledTimes(2);
    } finally { await h.close(); }
  });

  it.each(['discovery','reconcile','ingest','archive'])('honours Retry-After from %s even for a forced retry', async phase => {
    const discovery=vi.fn().mockResolvedValue({contractVersion:1,operation:null});
    const h=await archiveHarness(undefined,'synchronized',false,phase==='discovery'
      ? {discoverRecovery:discovery,offerEvidence:vi.fn()} : {});
    try {
      await h.append(1);
      const delay={status:'unavailable' as const,retryAfterSeconds:90};
      if(phase==='archive') await h.scheduler.trigger('event_append');
      if(phase==='ingest') h.ingest.mockResolvedValueOnce(delay);
      else if(phase==='discovery') discovery.mockResolvedValueOnce(delay);
      else h.reconcile.mockResolvedValueOnce(delay);
      if(phase==='archive') await h.scheduler.reconcileArchives(true);
      else await h.scheduler.trigger('event_append');
      h.ingest.mockClear(); h.reconcile.mockClear(); discovery.mockClear();
      const reset = vi.spyOn(h.database,'resetRetryDeadlines');
      h.setNow(109_999);
      expect(h.scheduler.canSendNow()).toBe(false);
      for(const trigger of ['manual','network_hint','foreground','runtime_start'] as const) await h.scheduler.trigger(trigger);
      const blocked = h.scheduler.reconcileArchives(true);
      expect(h.scheduler.isBusy()).toBe(false);
      await blocked;
      expect(h.reconcile).not.toHaveBeenCalled();
      expect(h.ingest).not.toHaveBeenCalled();
      expect(discovery).not.toHaveBeenCalled();
      expect(reset).not.toHaveBeenCalled();
      h.setNow(110_000);
      expect(h.scheduler.canSendNow()).toBe(true);
      if(phase==='archive') await h.scheduler.reconcileArchives(true);
      else await h.scheduler.trigger('manual');
      expect(h.reconcile).toHaveBeenCalledWith([eventId(1)]);
    } finally {await h.close();}
  });
});

it.each([false,true])('RV179 sends a v11 backlog in order after v12 migration (interrupted=%s)', async interrupted => {
  const dir = await mkdtemp(join(tmpdir(),'rv179-'));
  const filename = join(dir,'offline.db');
  const seed = await archiveHarness(join(dir,'owner.db'));
  const before = [1,2,3].map(deviceSequence => {
    const draft = eventDraft(deviceSequence);
    const delta = deviceSequence * 15_000;
    return {...draft,deviceSequence,clock:{...draft.clock,monotonicDeltaMilliseconds:delta},
      workEvent:{...draft.workEvent,occurredAt:new Date(Date.parse(draft.clock.wallClockAnchor)+delta).toISOString()}};
  });
  try {
    const old = new NodeSqliteOfflineConnection(filename);
    try {
      await old.execAsync(OFFLINE_SCHEMA_V11+'PRAGMA user_version=11;');
      await old.runAsync('ATTACH DATABASE ? AS seed',[join(dir,'owner.db')]);
      for (const table of ['offline_owner','offline_lease_generations','offline_lease_items']) {
        await old.execAsync(`INSERT INTO main.${table} SELECT * FROM seed.${table}`);
      }
      await old.execAsync('DETACH DATABASE seed');
      for (const c of before) {
        const json = JSON.stringify(c);
        await old.runAsync("INSERT INTO offline_event_queue VALUES (?,?,?,?,?,?,?,'pending',0,NULL)",
          [c.deviceSequence,c.workEvent.id,c.receipt.id,c.leaseId,c.leaseItemId,json,new TextEncoder().encode(json).length]);
      }
      await old.runAsync('UPDATE offline_owner SET next_device_sequence=?',[before.length]);
    } finally { await old.closeAsync(); }
    const open = (sql:NodeSqliteOfflineConnection) =>
      new OfflineCaptureDatabase(async()=>sql,new Uint8Array(32).fill(8));
    if (interrupted) {
      const connection = new NodeSqliteOfflineConnection(filename);
      const exec = connection.execAsync.bind(connection);
      let interruptedAfterDDL = false;
      connection.execAsync = async source => {
        await exec(source);
        if (source.includes('CREATE TABLE offline_deferred_capture')) {
          interruptedAfterDDL = true;
          throw Error('simulated interruption after CREATE');
        }
      };
      expect(await open(connection).initialize()).toEqual({status:'migration_failed'});
      expect(interruptedAfterDDL).toBe(true);
    }
    const sql = new NodeSqliteOfflineConnection(filename);
    const db = open(sql);
    const scheduler = new OfflineSyncScheduler(db,{ingest:seed.ingest,reconcile:seed.reconcile,readReviewState:seed.readReviewState},
      {async ingest(){return {status:'unavailable'};}},{async rejectOfflineCapture(){}},()=>20_000,()=>0.5,seed.timer);
    try {
      expect(await sql.getFirstAsync('PRAGMA user_version')).toEqual({user_version:11});
      expect(await sql.getFirstAsync("SELECT name FROM sqlite_master WHERE name='offline_deferred_capture'")).toBeNull();
      expect(await db.initialize()).toEqual({status:'ready'});
      expect(await sql.getFirstAsync('PRAGMA user_version')).toEqual({user_version:OFFLINE_LOCAL_SCHEMA_VERSION_V12});
      expect(await sql.getAllAsync('SELECT command_json FROM offline_event_queue ORDER BY device_sequence'))
        .toEqual(before.map(c=>({command_json:JSON.stringify(c)})));
      scheduler.start();
      await scheduler.trigger('runtime_start');
      expect(seed.ingest.mock.calls.map(([c])=>c)).toEqual(before);
      expect(await db.queueCount()).toBe(0);
      expect(await db.readAwaitingArchive(0,before.length)).toHaveLength(before.length);
    } finally {scheduler.stop(); await db.close();}
  } finally {await seed.close(); await rm(dir,{recursive:true,force:true});}
});

it.each(['rollback','unmasked','other conflict'])('T150 keeps only a masked binding conflict retryable (%s)', async kind => {
  const h = await archiveHarness(undefined,'review_pending',true);
  try {
    const original = leasePageV3();
    const targetId = kind==='unmasked' ? ids.customer1 : ids.assignment1;
    const items = original.items.map(item => item.itemType==='nfc_assignment' && item.subjectType==='work'
      ? {...item,targetId,displayName:'Karte zur Prüfung'} : item);
    const page = {...original,leaseId:ids.event,items,manifestDigest:mobileManifestDigestV3(items),
      serializedBytes:new TextEncoder().encode(JSON.stringify(items)).byteLength};
    expect(await h.database.activateLease({page,activationBootMarker:'boot-1',activationMonotonicMilliseconds:100}))
      .toEqual({status:'ready'});
    const draft = eventDraft(1);
    expect(await h.database.appendEvent({...draft,receipt:{id:draft.receipt.id,attemptNumber:1},leaseId:page.leaseId,provenanceVersion:3,workEvent:{
      id:draft.workEvent.id,occurredAt:draft.workEvent.occurredAt,subject:{type:'work'},
      trigger:{type:'nfc',assignmentId:ids.assignment1,nfcTagId:ids.tag1},target:{targetType:'customer',targetId},
    }})).toMatchObject({status:'ready'});
    const before = await h.connection.getFirstAsync('SELECT command_json FROM offline_event_queue');
    h.ingest.mockResolvedValueOnce({status:'conflict',reason:kind==='other conflict'?'event_content_conflict':'lease_binding_conflict'});
    const state = await h.scheduler.trigger('event_append');
    if (kind!=='rollback') {
      expect(await h.database.readOwnerReleaseBlock()).toBe('quarantine');
      return;
    }
    expect(state).toMatchObject({status:'transmission_paused',queueCount:1});
    expect(await h.rows()).toEqual([{work_event_id:eventId(1),queue_state:'pending'}]);
    expect(await h.connection.getFirstAsync('SELECT command_json FROM offline_event_queue')).toEqual(before);
    expect(await h.connection.getAllAsync('SELECT * FROM offline_protected_quarantine')).toEqual([]);
    await h.scheduler.trigger('manual');
    expect(h.ingest.mock.calls.map(([command])=>command)).toEqual([h.ingest.mock.calls[0]![0],h.ingest.mock.calls[0]![0]]);
    expect(h.skip).not.toHaveBeenCalled();
    expect(h.records.size).toBe(1);
    expect(await h.rows()).toEqual([{work_event_id:eventId(1),queue_state:'confirmed_awaiting_archive'}]);
  } finally { await h.close(); }
});
