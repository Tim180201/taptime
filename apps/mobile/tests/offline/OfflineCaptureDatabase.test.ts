import type { LifecycleEventSubmission } from '../../src/transport/contracts';
import {NodeSqliteOfflineConnection} from '../support/NodeSqliteOfflineConnection';
import {OFFLINE_QUEUE_MAXIMUM_EVENTS, OFFLINE_QUEUE_MAXIMUM_TOTAL_BYTES} from '@taptime/offline-sync-contract';
import { OFFLINE_LOCAL_SCHEMA_VERSION_V12 } from '../../src/offline/OfflineCaptureDatabase';
import type {
  OfflineCaptureLeasePage,
  OfflineCaptureLeasePageV2,
  OfflineCaptureLeasePageV3,
  OfflineLifecycleEventCommand,
  OfflineLifecycleEventCommandV2,
} from '@taptime/offline-sync-contract';
import { describe, expect, it, vi } from 'vitest';
import * as limits from '@taptime/offline-sync-contract';
import {
  OfflineCaptureDatabase,
} from '../../src/offline/OfflineCaptureDatabase';
import {
  mobileManifestDigest,
  mobileManifestDigestV2,
  mobileManifestDigestV3,
} from '../../src/offline/MobileLookupHmac';
import {
  MemoryOfflineDatabase,
  type MemoryOwner,
} from '../support/MemoryOfflinePlatform';

const ids = {
  organization: '00000000-0000-4000-8000-000000000001',
  user: '10000000-0000-4000-8000-000000000001',
  membership: '20000000-0000-4000-8000-000000000001',
  identityBinding: '30000000-0000-4000-8000-000000000001',
  installation: '40000000-0000-4000-8000-000000000001',
  lease: '50000000-0000-4000-8000-000000000001',
  item: '60000000-0000-4000-8000-000000000001',
  assignment: '70000000-0000-4000-8000-000000000001',
  tag: '80000000-0000-4000-8000-000000000001',
  customer: '90000000-0000-4000-8000-000000000001',
  event1: 'a0000000-0000-4000-8000-000000000001',
  receipt1: 'b0000000-0000-4000-8000-000000000001',
  event2: 'a0000000-0000-4000-8000-000000000002',
  receipt2: 'b0000000-0000-4000-8000-000000000002',
} as const;

const installationBinding = new Uint8Array(32).fill(1);
const installationBindingEncoded =
  'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE';
const bindingDigest = '1'.repeat(64);

describe('OfflineCaptureDatabase state machine', () => {
  it('Abnahme DS-5: applies SQLCipher key first, verifies integrity, migrates exclusively, and restores in-flight',
    async () => {
      const native = new MemoryOfflineDatabase();
      const store = new OfflineCaptureDatabase(async () => native, installationBinding);
      await expect(store.initialize()).resolves.toEqual({ status: 'ready' });
      expect(native.execLog[0]).toMatch(/^PRAGMA key = "x'[0-9a-f]{64}'"$/);
      expect(native.execLog.some((sql) => sql.includes('CREATE TABLE offline_owner'))).toBe(true);
      expect(native.userVersion).toBe(OFFLINE_LOCAL_SCHEMA_VERSION_V12);
      expect(native.exclusiveTransactions).toBeGreaterThanOrEqual(2);
    });

  it('reports a SQLite migration failure without changing fail-closed behavior',
    async () => {
      const native = new MemoryOfflineDatabase();
      const execute = native.execAsync.bind(native);
      const migrationError = Object.assign(new Error(
        "Call to function 'NativeDatabase.execAsync' has been rejected.\n"
        + '→ Caused by: near "generation_state": syntax error',
      ), { code: 'ERR_INTERNAL_SQLITE_ERROR' });
      native.execAsync = async (source) => {
        if (source.includes('CREATE TABLE offline_owner')) {
          throw migrationError;
        }
        await execute(source);
      };
      const diagnostics: unknown[] = [];
      const store = new OfflineCaptureDatabase(async () => native, installationBinding);

      await expect(store.initialize((diagnostic) => {
        diagnostics.push(diagnostic);
        throw new Error('diagnostic sink failure');
      })).resolves.toEqual({ status: 'migration_failed' });
      expect(diagnostics).toEqual([migrationError]);
      expect(native.closed).toBe(true);
    });

  it('migrates schema v1 exclusively and preserves its owner while adding durable review state',
    async () => {
      const native = new MemoryOfflineDatabase();
      native.userVersion = 1;
      native.owner = memoryOwner();
      const store = new OfflineCaptureDatabase(async () => native, installationBinding);

      await expect(store.initialize()).resolves.toEqual({ status: 'ready' });
      expect(native.execLog.some((sql) => (
        sql.includes('ADD COLUMN review_pending_sequence')
      ))).toBe(true);
      expect(native.userVersion).toBe(OFFLINE_LOCAL_SCHEMA_VERSION_V12);
      await expect(store.readReviewPendingSequence()).resolves.toBeNull();
      expect(native.owner).toMatchObject(memoryOwner());
    });

  it('fails protected before schema access when cipher integrity is not exact', async () => {
    const native = new MemoryOfflineDatabase();
    native.cipherRows = [{ cipher_integrity_check: 'page 7 failed' }];
    const store = new OfflineCaptureDatabase(async () => native, installationBinding);
    await expect(store.initialize()).resolves.toEqual({
      status: 'protected',
      reason: 'cipher_integrity_failed',
    });
    expect(native.execLog.some((sql) => sql.includes('CREATE TABLE'))).toBe(false);
    expect(native.closed).toBe(true);
  });

  it('Abnahme DS-5: binds one exact owner and protects the database from cross-identity reuse', async () => {
    const { store } = await readyStore();
    await expect(store.bindOwner(owner())).resolves.toEqual({ status: 'ready' });
    await expect(store.bindOwner({
      ...owner(),
      userId: '10000000-0000-4000-8000-000000000002',
    })).resolves.toEqual({ status: 'protected', reason: 'identity_mismatch' });
  });

  it('reopens the original owner after a rejected foreign owner without erasing evidence', async () => {
    const { store } = await readyStore();
    await store.bindOwner(owner());
    await store.bindOwner({ ...owner(), userId: '10000000-0000-4000-8000-000000000002' });
    await store.close();
    await expect(store.initialize()).resolves.toEqual({ status: 'ready' });
    await expect(store.bindOwner(owner())).resolves.toEqual({ status: 'ready' });
  });

  it('T150 preserves the same card across a change of assignment while keeping the tag and assignment bound', async () => {
    const store = new OfflineCaptureDatabase(async () => new NodeSqliteOfflineConnection(), installationBinding);
    expect(await store.initialize()).toEqual({status:'ready'});
    await store.bindOwner(owner());
    for (const masked of [false,true]) {
      const page = leasePage(masked);
      const activation = await store.activateLease({page,activationBootMarker:'boot-1',activationMonotonicMilliseconds:10_000});
      expect(activation.status).toBe('ready');
      const resolved = {assignmentId:ids.assignment,nfcTagId:ids.tag,customerId:masked ? ids.customer : ids.assignment};
      expect(await store.lookupActiveItem(resolved)).toMatchObject({targetId:page.items[0]!.targetId});
      for (const patch of [{assignmentId:ids.item},{nfcTagId:ids.item},{customerId:null}]) {
        expect(await store.lookupActiveItem({...resolved,...patch})).toBeNull();
      }
      if (!masked) expect(await store.lookupActiveItem({...resolved,customerId:ids.item})).toBeNull();
    }
    await store.close();
  });

  it('activates a complete manifest atomically and preserves it on a tampered replacement',
    async () => {
      const { store } = await readyStore();
      await store.bindOwner(owner());
      const page = leasePage();
      await expect(store.activateLease({
        page,
        activationBootMarker: 'boot-1',
        activationMonotonicMilliseconds: 10_000,
      })).resolves.toEqual({ status: 'ready' });
      await expect(store.lookupActiveItem(page.items[0]!.lookup)).resolves.toMatchObject({
        leaseId: ids.lease,
        leaseItemId: ids.item,
        targetId: ids.customer,
        activationBootMarker: 'boot-1',
      });

      await expect(store.activateLease({
        page: { ...page, leaseId: '50000000-0000-4000-8000-000000000002',
          manifestDigest: '0'.repeat(64) },
        activationBootMarker: 'boot-1',
        activationMonotonicMilliseconds: 11_000,
      })).resolves.toEqual({ status: 'full' });
      await expect(store.lookupActiveItem(page.items[0]!.lookup)).resolves.toMatchObject({
        leaseId: ids.lease,
      });
    });

  it('allocates immutable FIFO sequences and clears only an exact durable head acknowledgement',
    async () => {
      const { store } = await readyStore();
      await store.bindOwner(owner());
      await store.activateLease({
        page: leasePage(),
        activationBootMarker: 'boot-1',
        activationMonotonicMilliseconds: 10_000,
      });
      const first = await store.appendEvent(eventDraft(ids.event1, ids.receipt1));
      const second = await store.appendEvent(eventDraft(ids.event2, ids.receipt2));
      expect(first).toMatchObject({ status: 'ready', command: { deviceSequence: 1 } });
      expect(second).toMatchObject({ status: 'ready', command: { deviceSequence: 2 } });
      await expect(store.queueCount()).resolves.toBe(2);

      const head = await store.claimHead(20_000);
      expect(head?.command.workEvent.id).toBe(ids.event1);
      await expect(store.acknowledgeHead({
        deviceSequence: 1,
        workEventId: ids.event1,
        receiptId: ids.receipt2,
      }, 'review_pending')).rejects.toThrow('identity mismatch');
      await expect(store.queueCount()).resolves.toBe(2);
      await expect(store.readReviewPendingSequence()).resolves.toBeNull();

      await store.retainHeadForRetry({
        deviceSequence: 1,
        workEventId: ids.event1,
        receiptId: ids.receipt1,
      }, 1, 30_000);
      await expect(store.claimHead(29_999)).resolves.toBeNull();
      expect((await store.claimHead(30_000))?.command.workEvent.id).toBe(ids.event1);
      await store.acknowledgeHead({
        deviceSequence: 1,
        workEventId: ids.event1,
        receiptId: ids.receipt1,
      }, 'review_pending');
      await expect(store.readReviewPendingSequence()).resolves.toBe(1);
      await expect(store.clearReviewPendingSequence(1, 0)).resolves.toBe(false);
      await expect(store.readReviewPendingSequence()).resolves.toBe(1);
      await expect(store.clearReviewPendingSequence(2, 2)).resolves.toBe(false);
      await expect(store.clearReviewPendingSequence(1, 1)).resolves.toBe(true);
      await expect(store.readReviewPendingSequence()).resolves.toBeNull();
      expect((await store.claimHead(30_001))?.command.deviceSequence).toBe(2);
    });

  it('resets an interrupted in-flight row on restart without changing its evidence', async () => {
    const native = new MemoryOfflineDatabase();
    native.userVersion = 1;
    native.owner = memoryOwner();
    const command = { ...eventDraft(ids.event1, ids.receipt1), deviceSequence: 1 };
    native.queue.push({
      command,
      state: 'in_flight',
      attemptCount: 3,
      nextAttemptAt: null,
      bytes: JSON.stringify(command).length,
    });
    native.owner.next_device_sequence = 1;
    const store = new OfflineCaptureDatabase(async () => native, installationBinding);
    await expect(store.initialize()).resolves.toEqual({ status: 'ready' });
    const head = await store.claimHead(10);
    expect(head).toMatchObject({
      state: 'in_flight',
      attemptCount: 3,
      command: { workEvent: { id: ids.event1 }, deviceSequence: 1 },
    });
  });

  it('activates schema-v3 manual targets and appends immutable provenance-v2 FIFO evidence',
    async () => {
      const { store } = await readyStore();
      await store.bindOwner(owner());
      const page = leasePageV2();
      await expect(store.activateLease({
        page,
        activationBootMarker: 'boot-1',
        activationMonotonicMilliseconds: 10_000,
      })).resolves.toEqual({ status: 'ready' });
      await expect(store.lookupActiveManualTarget('project', ids.customer))
        .resolves.toMatchObject({
          itemType: 'manual_target',
          leaseId: ids.lease,
          targetType: 'project',
          targetId: ids.customer,
        });
      await expect(store.listActiveManualTargets(ids.lease)).resolves.toEqual([{
        targetType: 'project',
        targetId: ids.customer,
        displayName: 'Projekt',
      }]);
      const appended = await store.appendEvent({
        organizationId: ids.organization,
        expectedMembershipId: ids.membership,
        leaseId: ids.lease,
        leaseItemId: ids.item,
        installationBinding: installationBindingEncoded,
        provenanceVersion: 2,
        clock: {
          bootMarker: 'boot-1',
          monotonicAnchorMilliseconds: 10_000,
          monotonicDeltaMilliseconds: 1_000,
          wallClockAnchor: page.issuedAt,
          clockProofStatus: 'verified_same_boot',
          clockProofVersion: 1,
        },
        workEvent: {
          id: ids.event1,
          target: { targetType: 'project', targetId: ids.customer },
          occurredAt: '2026-07-18T10:00:01.000Z',
          trigger: { type: 'manual' },
        },
        receipt: { id: ids.receipt1, attemptNumber: 1 },
      });
      expect(appended).toMatchObject({
        status: 'ready',
        command: {
          deviceSequence: 1,
          provenanceVersion: 2,
          workEvent: { trigger: { type: 'manual' } },
        },
      });
    });

  it('fails full at the exact queue count boundary without advancing sequence', async () => {
    const { store, native } = await readyStore();
    await store.bindOwner(owner());
    await store.activateLease({
      page: leasePage(),
      activationBootMarker: 'boot-1',
      activationMonotonicMilliseconds: 10_000,
    });
    native.syntheticQueueCount = 256;
    await expect(store.appendEvent(eventDraft(ids.event1, ids.receipt1)))
      .resolves.toEqual({ status: 'full' });
    expect(native.owner?.next_device_sequence).toBe(0);
  });

  it('queues two undirected offline pause triggers immutably in capture order', async () => {
    const { store } = await readyStore();
    await store.bindOwner(owner());
    const page = leasePageV3();
    await expect(store.activateLease({
      page,
      activationBootMarker: 'boot-1',
      activationMonotonicMilliseconds: 10_000,
    })).resolves.toEqual({ status: 'ready' });
    await expect(store.lookupActiveManualBreak()).resolves.toMatchObject({
      itemType: 'manual_break', subjectType: 'break', leaseItemId: ids.item,
    });
    const first = await store.appendEvent(breakEventDraft(page, ids.event1, ids.receipt1, 1_000));
    const second = await store.appendEvent(breakEventDraft(page, ids.event2, ids.receipt2, 2_000));
    expect(first).toMatchObject({
      status: 'ready',
      command: {
        deviceSequence: 1,
        provenanceVersion: 3,
        workEvent: { subject: { type: 'break' }, trigger: { type: 'manual' } },
      },
    });
    expect(second).toMatchObject({
      status: 'ready',
      command: {
        deviceSequence: 2,
        provenanceVersion: 3,
        workEvent: { subject: { type: 'break' }, trigger: { type: 'manual' } },
      },
    });
    expect((await store.claimHead(20_000))?.command.workEvent.id).toBe(ids.event1);
    await store.acknowledgeHead({
      deviceSequence: 1, workEventId: ids.event1, receiptId: ids.receipt1,
    }, 'synchronized');
    expect((await store.claimHead(20_001))?.command.workEvent.id).toBe(ids.event2);
  });
});

describe('T179 conditional stop in SQLite', () => {
  it('RV179 budgets the sequence digit at the deferred 9 to 10 boundary', async () => {
    const {sql,store,draft} = await setup();
    try {
      await sql.execAsync('UPDATE offline_owner SET next_device_sequence=7');
      await store.appendEvent(draft,stop);
      const later = breakEventDraft(leasePageV3(),ids.identityBinding,ids.assignment,2_000);
      expect(await store.appendEvent(later)).toEqual({status:'ready'});
      const last = await sql.getFirstAsync<{serialized_bytes:number}>(
        'SELECT serialized_bytes FROM offline_deferred_capture ORDER BY position DESC LIMIT 1');
      expect(last?.serialized_bytes).toBe(new TextEncoder().encode(JSON.stringify({...later,deviceSequence:10})).length);
    } finally {await store.close();}
  });

  it('RV179 groups later actions with the right pause and preserves their order after rejection', async () => {
    const {store,draft} = await setup();
    try {
      const second = breakEventDraft(leasePageV3(),ids.identityBinding,ids.assignment,2_000);
      const third = breakEventDraft(leasePageV3(),ids.user,ids.item,3_000);
      const fourth = breakEventDraft(leasePageV3(),ids.organization,ids.tag,4_000);
      await store.appendEvent(draft,stop);
      await store.appendEvent(second,{...stop,id:ids.installation,receiptId:ids.customer});
      await store.appendEvent(third);
      await store.appendEvent(fourth);
      const rows = await store.readOwnTimeEvidence();
      expect(rows.map(r=>r.afterBreak)).toEqual([undefined,ids.event1,undefined,ids.identityBinding,undefined,undefined]);
      const rejected = {status:'break_without_active_time_entry_rejected' as const};
      await store.acknowledgeHead(identity,'synchronized',rejected);
      expect((await store.claimHead(20_000))?.command).toEqual({...second,deviceSequence:2});
      await store.acknowledgeHead({deviceSequence:2,workEventId:second.workEvent.id,receiptId:second.receipt.id},'synchronized',accepted);
      expect((await store.readOwnTimeEvidence()).map(r=>[r.command.deviceSequence,r.command.workEvent.id,r.afterBreak]))
        .toEqual([[3,ids.installation,undefined],[4,third.workEvent.id,undefined],[5,fourth.workEvent.id,undefined]]);
    } finally {await store.close();}
  });
  const target = {targetType:'project' as const,targetId:ids.customer};
  const stop = {target,id:ids.event2,receiptId:ids.receipt2};
  const identity = {deviceSequence:1,workEventId:ids.event1,receiptId:ids.receipt1};
  const accepted = {status:'break_stopped' as const,timeEntryId:ids.event1,breakIntervalId:ids.item};
  async function setup() {
    const sql = new NodeSqliteOfflineConnection();
    const store = new OfflineCaptureDatabase(async()=>sql,installationBinding);
    expect(await store.initialize()).toEqual({status:'ready'});
    await store.bindOwner(owner());
    const items = [{itemId:ids.organization,itemType:'nfc_assignment' as const,subjectType:'break' as const,displayName:'Pause' as const,
        assignmentId:ids.assignment,nfcTagId:ids.tag,assignmentRowVersion:1,lookup:'a'.repeat(64)},
      ...leasePageV3().items,
      {itemId:ids.tag,itemType:'manual_target' as const,
      subjectType:'work' as const,...target,displayName:'Projekt',targetRowVersion:1}];
    const page = {...leasePageV3(),items,itemCount:items.length,serializedBytes:JSON.stringify(items).length,
      manifestDigest:mobileManifestDigestV3(items)};
    expect(await store.activateLease({page,activationBootMarker:'boot-1',activationMonotonicMilliseconds:10_000})).toEqual({status:'ready'});
    const draft = breakEventDraft(page,ids.event1,ids.receipt1,1_000);
    return {sql,store,draft};
  }

  it('T150 never matches a masked customer reference to a break card', async () => {
    const {store} = await setup();
    try {
      const card = {assignmentId:ids.assignment,nfcTagId:ids.tag};
      expect(await store.lookupActiveItem({...card,customerId:null})).toMatchObject({subjectType:'break'});
      expect(await store.lookupActiveItem({...card,customerId:ids.assignment})).toBeNull();
    } finally { await store.close(); }
  });

  it('reserves space for both actions and counts drafts against the limit', async () => {
    const {sql,store,draft} = await setup();
    try {
      await sql.execAsync(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<${OFFLINE_QUEUE_MAXIMUM_EVENTS-2})
        INSERT INTO offline_protected_quarantine SELECT printf('10000000-0000-4000-8000-%012d',i),
        'legacy_membership_unknown','{}','2026-07-18T10:00:00Z' FROM n`);
      expect(await store.appendEvent(draft,stop)).toMatchObject({status:'ready'});
      const more = breakEventDraft(leasePageV3(),ids.identityBinding,ids.assignment,2_000);
      expect(await store.appendEvent(more)).toEqual({status:'full'});
      await store.acknowledgeHead(identity,'review_pending',accepted);
      expect(await store.queueCount()).toBe(OFFLINE_QUEUE_MAXIMUM_EVENTS-2);
      await sql.runAsync("INSERT INTO offline_protected_quarantine VALUES (?,'legacy_membership_unknown','{}',?)",
        [ids.installation,draft.workEvent.occurredAt]);
      expect(await store.appendEvent(more,stop)).toEqual({status:'full'});
      expect(await store.queueCount()).toBe(OFFLINE_QUEUE_MAXIMUM_EVENTS-1);
    } finally {await store.close();}
  });

  it.each(['count','bytes'])('includes reserved drafts in legacy import limits (%s)', async kind => {
    const {sql,store,draft} = await setup();
    try {
      await store.appendEvent(draft,stop);
      if(kind === 'count') {
        await sql.execAsync(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<${OFFLINE_QUEUE_MAXIMUM_EVENTS-2})
          INSERT INTO offline_legacy_queue(work_event_id,receipt_id,submission_json,serialized_bytes,queue_state,attempt_count)
          SELECT 'event'||i,'receipt'||i,'{}',2,'pending',0 FROM n`);
      } else {
        await sql.runAsync('UPDATE offline_deferred_capture SET serialized_bytes=?',[OFFLINE_QUEUE_MAXIMUM_TOTAL_BYTES]);
      }
      const {organizationId,workEvent,receipt} = eventDraft(ids.identityBinding,ids.assignment);
      expect(await store.importLegacyReplayable({mode:'canonical',expectedMembershipId:ids.membership,
        command:{organizationId,workEvent,receipt}} as LifecycleEventSubmission)).toEqual({status:'full'});
    } finally {await store.close();}
  });

  it('counts bytes already reserved by deferred drafts', async () => {
    const {sql,store,draft} = await setup();
    try {
      await store.appendEvent(draft,stop);
      const bytes = await sql.getFirstAsync<{size:number}>('SELECT serialized_bytes AS size FROM offline_event_queue');
      await sql.runAsync("INSERT INTO offline_protected_quarantine VALUES (?,'legacy_membership_unknown',?,?)",
        [ids.installation,'x'.repeat(OFFLINE_QUEUE_MAXIMUM_TOTAL_BYTES-2*bytes!.size),draft.workEvent.occurredAt]);
      expect(await store.appendEvent(breakEventDraft(leasePageV3(),ids.identityBinding,ids.assignment,2_000))).toEqual({status:'full'});
    } finally {await store.close();}
  });

  it('checks the individual size limit for the larger stop too', async () => {
    const {store,draft} = await setup();
    // Set the per-event budget to the exact size of the smaller command.
    const bytes = new TextEncoder().encode(JSON.stringify({...draft,deviceSequence:1})).length;
    const limit = vi.spyOn(limits,'OFFLINE_QUEUE_MAXIMUM_EVENT_BYTES','get').mockReturnValue(bytes);
    try {
      expect(await store.appendEvent(draft,stop)).toEqual({status:'full'});
      expect(await store.queueCount()).toBe(0);
      expect(await store.appendEvent(draft)).toMatchObject({status:'ready'});
    } finally {limit.mockRestore();await store.close();}
  });

  it('reserves bytes for the stop before writing the break', async () => {
    const {sql,store,draft} = await setup();
    try {
      const firstBytes = JSON.stringify({...draft,deviceSequence:1}).length;
      await sql.runAsync("INSERT INTO offline_protected_quarantine VALUES (?,'legacy_membership_unknown',?,?)",
        [ids.installation,'x'.repeat(OFFLINE_QUEUE_MAXIMUM_TOTAL_BYTES-firstBytes),draft.workEvent.occurredAt]);
      expect(await store.appendEvent(draft,stop)).toEqual({status:'full'});
      expect(await store.appendEvent(draft)).toMatchObject({status:'ready'});
    } finally {await store.close();}
  });

  it('rejects a missing target, malformed or repeated IDs, or a work predecessor atomically', async () => {
    const {store,draft} = await setup();
    try {
      for (const invalid of [{...stop,id:ids.event1},{...stop,receiptId:stop.id},{...stop,id:'bad'},
        {...stop,target:{...target,targetId:ids.item}},{...stop,target:{...target,targetType:'customer' as const}}]) {
        expect(await store.appendEvent(draft,invalid)).toMatchObject({status:'unavailable'});
      }
      const card = {...draft,leaseItemId:ids.organization,workEvent:{...draft.workEvent,
        trigger:{type:'nfc' as const,assignmentId:ids.assignment,nfcTagId:ids.tag}}};
      expect(await store.appendEvent(card,stop)).toMatchObject({status:'unavailable'});
      const work = {...draft,leaseItemId:ids.tag,workEvent:{...draft.workEvent,subject:{type:'work' as const},target}};
      expect(await store.appendEvent(work,stop)).toMatchObject({status:'unavailable'});
      expect(await store.queueCount()).toBe(0);
    } finally {await store.close();}
  });

  it('cannot borrow a retired manual target or an NFC assignment from the current grant', async () => {
    const {store,draft} = await setup();
    try {
      const items = [...leasePageV3().items,{itemId:ids.tag,itemType:'nfc_assignment' as const,
        subjectType:'work' as const,assignmentId:ids.assignment,nfcTagId:ids.tag,lookup:'a'.repeat(64),
        assignmentRowVersion:1,targetRowVersion:1,targetType:'customer' as const,targetId:ids.customer,displayName:'Kunde'}];
      const page = {...leasePageV3(),leaseId:ids.identityBinding,items,itemCount:items.length,
        serializedBytes:JSON.stringify(items).length,manifestDigest:mobileManifestDigestV3(items)};
      expect(await store.activateLease({page,activationBootMarker:'boot-1',activationMonotonicMilliseconds:10_000})).toEqual({status:'ready'});
      for (const targetType of ['project','customer'] as const) {
        expect(await store.appendEvent({...draft,leaseId:page.leaseId},{...stop,target:{...target,targetType}}))
          .toEqual({status:'unavailable'});
      }
      expect(await store.queueCount()).toBe(0);
    } finally {await store.close();}
  });

  it.each(['organizationId','expectedMembershipId'])('checks %s again when releasing a stored draft', async field => {
    const {store,sql,draft} = await setup();
    try {
      await store.appendEvent(draft,stop);
      await sql.runAsync("UPDATE offline_deferred_capture SET draft_json=json_set(draft_json,?,?)",['$.'+field,ids.user]);
      await expect(store.confirmHead(identity,'synchronized',accepted)).rejects.toThrow('sequence allocation');
      expect(await store.queueCount()).toBe(2);
    } finally {await store.close();}
  });

  it('does not release orphaned drafts or transfer them to a new owner', async () => {
    const {store,sql,draft} = await setup();
    try {
      await store.appendEvent(draft,stop);
      await sql.execAsync('DELETE FROM offline_event_queue');
      expect(await store.readOwnerReleaseBlock()).toBe('open');
      expect(await store.canReleaseOwner(owner())).toBe(false);
      expect(await store.saveConfirmedOwnTime(owner(),{activeTimeId:null,target:null,startedAt:null,
        breakStartedAt:null,confirmedAt:draft.workEvent.occurredAt})).toBe(false);
      await sql.execAsync('DELETE FROM offline_owner');
      expect(await store.bindOwner(owner())).toMatchObject({status:'protected'});
    } finally {await store.close();}
  });

  it('rolls back both writes on failure and keeps the original break if promotion fails', async () => {
    const {store,sql,draft} = await setup();
    try {
      await sql.execAsync("CREATE TRIGGER fail BEFORE INSERT ON offline_deferred_capture BEGIN SELECT RAISE(ABORT,'disk full'); END;");
      await expect(store.appendEvent(draft,stop)).rejects.toThrow('disk full');
      expect(await store.queueCount()).toBe(0);
      await sql.execAsync('DROP TRIGGER fail');
      expect(await store.appendEvent(draft,stop)).toMatchObject({status:'ready',command:{deviceSequence:1}});
      const saved = await sql.getFirstAsync<{draft_json:string}>('SELECT draft_json FROM offline_deferred_capture');
      await sql.execAsync("UPDATE offline_deferred_capture SET draft_json=json_set(draft_json,'$.clock.bootMarker','')");
      await expect(store.acknowledgeHead(identity,'synchronized',accepted)).rejects.toThrow('Invalid deferred capture');
      expect(await store.queueCount()).toBe(2);
      await sql.runAsync('UPDATE offline_deferred_capture SET draft_json=?',[saved!.draft_json]);
      await store.acknowledgeHead(identity,'synchronized',accepted);
      expect(await store.queueCount()).toBe(1);
      expect((await store.claimHead(20_000))?.command).toMatchObject({deviceSequence:2,workEvent:{id:stop.id,target}});
    } finally {await store.close();}
  });

  it.each([true,false])('keeps multiple pending stops separated (first accepted=%s)', async first => {
    const {store,sql,draft} = await setup();
    try {
      await store.appendEvent(draft,stop);
      const more = breakEventDraft(leasePageV3(),ids.identityBinding,ids.assignment,2_000);
      const second = {...stop,id:ids.installation,receiptId:ids.customer};
      expect(await store.appendEvent(more,second)).toEqual({status:'ready'});
      await expect(sql.execAsync('UPDATE offline_deferred_capture SET conditional_stop=2')).rejects.toThrow();
      await store.acknowledgeHead(identity,'synchronized',first ? accepted : {status:'break_without_active_time_entry_rejected'});
      if(first) {
        expect((await store.claimHead(19_000))?.command.workEvent.id).toBe(stop.id);
        await store.acknowledgeHead({workEventId:stop.id,receiptId:stop.receiptId,deviceSequence:2});
      }
      const sequence = first ? 3 : 2;
      expect(await store.queueCount()).toBe(2);
      const next = await store.claimHead(20_000);
      expect(next?.command).toEqual({...more,deviceSequence:sequence});
      await store.confirmHead({workEventId:more.workEvent.id,receiptId:more.receipt.id,deviceSequence:sequence},'synchronized',accepted);
      expect((await store.claimHead(21_000))?.command).toMatchObject({deviceSequence:sequence+1,workEvent:{id:second.id,target}});
    } finally {await store.close();}
  });

  it('does not turn a restore review into an ordinary stop', async () => {
    const {store,draft} = await setup();
    try {
      await store.appendEvent(draft,stop);
      await store.observeRestore(owner(),ids.assignment);
      const delivery = (await store.readRestoreDelivery())!;
      await store.acceptRestore(delivery,{...identity,status:'review_pending',archiveStatus:'offsite_archived',
        idempotentRetry:true,reason:'capture_time_out_of_bounds'});
      expect(await store.queueCount()).toBe(0);
      expect(await store.readReviewPendingSequence()).toBe(identity.deviceSequence);
    } finally {await store.close();}
  });

  it.each([true,false])('settles only the matching break in restore (confirmed=%s)', async confirmed => {
    const {store,draft} = await setup();
    try {
      await store.appendEvent(draft,stop);
      await store.observeRestore(owner(),ids.assignment);
      const delivery = (await store.readRestoreDelivery())!;
      await store.acceptRestore(delivery,{...identity,status:'synchronized',archiveStatus:'offsite_archived',
        idempotentRetry:true,decision:confirmed ? accepted : {status:'break_without_active_time_entry_rejected'}});
      expect(await store.readRestoreDelivery()).toBeNull();
      expect(await store.queueCount()).toBe(confirmed ? 1 : 0);
      expect((await store.claimHead(20_000))?.command.workEvent.id).toBe(confirmed ? stop.id : undefined);
    } finally {await store.close();}
  });
});

function owner() {
  return {
    organizationId: ids.organization,
    userId: ids.user,
    membershipId: ids.membership,
    installationBindingDigest: bindingDigest,
  };
}

function leasePage(masked = false): OfflineCaptureLeasePage {
  const items = [{
    itemId: ids.item,
    lookup: '2'.repeat(64),
    assignmentId: ids.assignment,
    nfcTagId: ids.tag,
    targetType: 'customer' as const,
    targetId: masked ? ids.assignment : ids.customer,
    displayName: masked ? 'Karte zur Prüfung' : 'Kunde',
  }];
  return {
    leaseId: masked ? '50000000-0000-4000-8000-000000000002' : ids.lease,
    installationId: ids.installation,
    identityBindingId: ids.identityBinding,
    userId: ids.user,
    organizationId: ids.organization,
    membershipId: ids.membership,
    membershipRowVersion: 1,
    role: 'employee',
    issuedAt: '2026-07-18T10:00:00.000Z',
    expiresAt: '2026-07-18T22:00:00.000Z',
    configurationRevision: '3'.repeat(64),
    itemCount: 1,
    serializedBytes: new TextEncoder().encode(JSON.stringify(items)).length,
    manifestDigest: mobileManifestDigest(items),
    items,
    nextCursor: null,
  };
}

function leasePageV2(): OfflineCaptureLeasePageV2 {
  const items = [{
    itemType: 'manual_target' as const,
    itemId: ids.item,
    targetType: 'project' as const,
    targetId: ids.customer,
    displayName: 'Projekt',
    targetRowVersion: 1,
  }];
  return {
    leaseSchemaVersion: 2,
    manifestVersion: 2,
    leaseId: ids.lease,
    installationId: ids.installation,
    identityBindingId: ids.identityBinding,
    userId: ids.user,
    organizationId: ids.organization,
    membershipId: ids.membership,
    membershipRowVersion: 1,
    role: 'employee',
    issuedAt: '2026-07-18T10:00:00.000Z',
    expiresAt: '2026-07-18T22:00:00.000Z',
    configurationRevision: '3'.repeat(64),
    itemCount: 1,
    serializedBytes: JSON.stringify(items).length,
    manifestDigest: mobileManifestDigestV2(items),
    items,
    nextCursor: null,
  };
}

function leasePageV3(): OfflineCaptureLeasePageV3 {
  const items = [{
    itemType: 'manual_break' as const,
    subjectType: 'break' as const,
    itemId: ids.item,
    displayName: 'Pause' as const,
  }];
  return {
    leaseSchemaVersion: 3,
    manifestVersion: 3,
    leaseId: ids.lease,
    installationId: ids.installation,
    identityBindingId: ids.identityBinding,
    userId: ids.user,
    organizationId: ids.organization,
    membershipId: ids.membership,
    membershipRowVersion: 1,
    role: 'employee',
    issuedAt: '2026-07-18T10:00:00.000Z',
    expiresAt: '2026-07-18T22:00:00.000Z',
    configurationRevision: '3'.repeat(64),
    itemCount: 1,
    serializedBytes: JSON.stringify(items).length,
    manifestDigest: mobileManifestDigestV3(items),
    items,
    nextCursor: null,
  };
}

function breakEventDraft(
  page: OfflineCaptureLeasePageV3,
  eventId: string,
  receiptId: string,
  delta: number,
) {
  return {
    organizationId: ids.organization,
    expectedMembershipId: ids.membership,
    leaseId: ids.lease,
    leaseItemId: ids.item,
    installationBinding: installationBindingEncoded,
    provenanceVersion: 3 as const,
    clock: {
      bootMarker: 'boot-1',
      monotonicAnchorMilliseconds: 10_000,
      monotonicDeltaMilliseconds: delta,
      wallClockAnchor: page.issuedAt,
      clockProofStatus: 'verified_same_boot' as const,
      clockProofVersion: 1 as const,
    },
    workEvent: {
      id: eventId,
      subject: { type: 'break' as const },
      occurredAt: new Date(Date.parse(page.issuedAt) + delta).toISOString(),
      trigger: { type: 'manual' as const },
    },
    receipt: { id: receiptId, attemptNumber: 1 as const },
  };
}

function eventDraft(
  workEventId: string,
  receiptId: string,
): Omit<OfflineLifecycleEventCommand, 'deviceSequence'> {
  return {
    organizationId: ids.organization,
    expectedMembershipId: ids.membership,
    leaseId: ids.lease,
    leaseItemId: ids.item,
    installationBinding: installationBindingEncoded,
    provenanceVersion: 1,
    clock: {
      bootMarker: 'boot-1',
      monotonicAnchorMilliseconds: 10_000,
      monotonicDeltaMilliseconds: 1_000,
      wallClockAnchor: '2026-07-18T10:00:00.000Z',
      clockProofStatus: 'verified_same_boot',
      clockProofVersion: 1,
    },
    workEvent: {
      id: workEventId,
      assignmentId: ids.assignment,
      nfcTagId: ids.tag,
      target: { targetType: 'customer', targetId: ids.customer },
      occurredAt: '2026-07-18T10:00:01.000Z',
    },
    receipt: { id: receiptId, attemptNumber: 1 },
  };
}

async function readyStore() {
  const native = new MemoryOfflineDatabase();
  const store = new OfflineCaptureDatabase(async () => native, installationBinding);
  await store.initialize();
  return { store, native };
}

function memoryOwner(): MemoryOwner {
  return {
    organization_id: ids.organization,
    user_id: ids.user,
    membership_id: ids.membership,
    installation_binding_digest: bindingDigest,
    installation_id: ids.installation,
    identity_binding_id: ids.identityBinding,
    next_device_sequence: 0,
    review_pending_sequence: null,
    capture_invalidated: 0,
  };
}
