import { proof, message, link } from './sunFixture';
import { SunLinkReceiver } from '../../src/nfc/SunLink';
import { CardOpening } from '../../src/nfc/CardOpening';
import { OfflineLifecycleClient } from '../../src/offline/OfflineLifecycleClient';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ AppState: {}, Platform: { OS: 'android' } }));
vi.mock('expo-network', () => ({}));
vi.mock('expo-secure-store', () => ({ WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device' }));
vi.mock('expo-crypto', () => ({ getRandomBytesAsync: vi.fn() }));
vi.mock('../../src/offline/registerOfflineBackgroundTask', () => ({ registerOfflineBackgroundTask: async () => {} }));
const native = vi.hoisted(() => ({
  pending: null as null | {
    uid: number[]; ndef?: number[]; wallClockMilliseconds: number; elapsedRealtimeMilliseconds: number;
    processStartElapsedRealtimeMilliseconds: number; bootMarker: string;
    intentOrigin: 'process_start_intent' | 'activity_delivery_intent';
  },
  now: 0,
  deliveries: 0,
  administrationReadStart() { return { deliveryNumber: this.deliveries, elapsedMilliseconds: this.now }; },
  finishUnidentifiedRead(after: number) {
    if (this.deliveries !== after && this.pending?.intentOrigin === 'activity_delivery_intent') {
      const uid = Buffer.from(this.pending.uid).toString('hex').toUpperCase();
      this.setAdministrationCardHeld(uid, true, this.now);
      this.setAdministrationCardHeld(uid, false, this.now);
    }
  },
  held: new Map<string, number>(),
  until: new Map<string, number>(),
  setAdministrationCardHeld(uid: string, held: boolean, startedAt: number) {
    if (held) {
      this.held.set(uid, (this.held.get(uid) ?? 0) + 1);
      if (this.pending?.intentOrigin === 'activity_delivery_intent' && this.pending.elapsedRealtimeMilliseconds >= startedAt - 1_000
        && Buffer.from(this.pending.uid).toString('hex').toUpperCase() === uid) this.clear();
    } else {
      const remaining = (this.held.get(uid) ?? 1) - 1;
      if (remaining > 0) { this.held.set(uid, remaining); return; }
      this.held.delete(uid);
      this.until.set(uid, this.now + 1_000);
    }
  },
  hasPending() { return this.pending !== null; },
  readPendingEvidence() { return this.pending; },
  consume() { const capture = this.pending; this.pending = null; return capture; },
  clear() { this.pending = null; },
  closeProcessStartIntentWindow() {},
}));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => native }));

import { createCanonicalNfcUidPayload, createTimestamp, type NfcScanCaptureResult } from '@taptime/core';
import { AdminSetupCoordinator } from '../../src/administration/AdminSetupCoordinator';
import type { CapturedTagAction } from '../../src/nfc/IosNfcSession';
import { NativeNfcIngressCapturePort, NativeNfcIngressLifecycle } from '../../src/nfc/NativeNfcIngress';
import { ExclusiveNfcCaptureArbiter } from '../../src/nfc/ExclusiveNfcCaptureArbiter';
import type { Discovery } from '../../src/nfc/RnNfcScanAdapter';
import { OfflineCaptureCoordinator } from '../../src/offline/OfflineCaptureCoordinator';
import { OfflineCaptureDatabase } from '../../src/offline/OfflineCaptureDatabase';
import { AndroidMonotonicClock } from '../../src/offline/AndroidMonotonicClock';
import type { OfflineInstallationIdentityStore } from '../../src/offline/OfflineInstallationIdentityStore';
import { OfflineSchedulingLifecycle } from '../../src/offline/OfflineSchedulingLifecycle';
import { OfflineSyncScheduler } from '../../src/offline/OfflineSyncScheduler';
import { DefaultProductMobileRuntime, type ProductSessionRuntimeOwner, type ProductAdministrationRuntimeOwner } from '../../src/runtime/DefaultProductMobileRuntime';
import type { ProductServerTransport } from '../../src/transport/contracts';
import { NodeSqliteOfflineConnection } from '../support/NodeSqliteOfflineConnection';
import { encodeBase64Url } from '../../src/offline/encoding';
import { mobileLookupHmac, mobileManifestDigestV3 } from '../../src/offline/MobileLookupHmac';
import { OFFLINE_CAPTURE_LEASE_LIFETIME_MILLISECONDS } from '@taptime/offline-sync-contract';
import { MobileSessionCoordinator } from '../../src/auth/MobileSessionCoordinator';
import type { ProductSessionContext } from '../../src/auth/contracts';
import { LockScreenCoordinator } from '../../src/lockScreen/LockScreenCoordinator';
import { harness as lockScreenHarness } from '../lockScreen/lockScreenHarness';

const source = readFileSync(new URL(
  '../../modules/taptime-nfc-ingress/android/src/main/java/com/taptime/nfcingress/TapTimeNfcIngressModule.kt',
  import.meta.url,
), 'utf8');

// Source boundary checks, not a Kotlin/device execution claim. All entrances must share the
// same tag-required predicate; a normal web link must never turn into NFC time evidence.
describe('native NFC intent boundary', () => {
  describe.each(['setup', 'inspect'] as const)('%s card', operation => {
    it.each(['before', 'during', 'after'] as const)('never stamps an intent delivered %s the administration read', async timing => {
      const h = ingressHarness(false, { administration: true });
      const scan = vi.spyOn(h.capture, 'scanNativeNfcIngress');
      let finishRead!: (value: NfcScanCaptureResult) => void;
      h.readerScan.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
      try {
        await h.runtime.start();
        await h.ready();
        await h.admin.start();
        h.advance();
        const deliver = () => h.deliver('activity_delivery_intent', h.elapsed());
        if (timing === 'before') deliver();
        const running = operation === 'setup' ? h.admin.provision(uuid(11), 'Eingang') : h.admin.inspectTag();
        await vi.waitFor(() => expect(h.readerScan).toHaveBeenCalledOnce());
        expect(h.admin.isCardSetupActive()).toBe(true);
        if (timing === 'during') deliver();
        finishRead({ status: 'captured', payload: createCanonicalNfcUidPayload('04AABBCC') });
        await running;
        expect(h.admin.isCardSetupActive()).toBe(false);
        expect(h.admin.getState()).toMatchObject({ outcome: { status: operation === 'setup' ? 'tag_provisioned' : 'tag_checked' } });
        if (timing === 'after') {
          h.advance(200);
          deliver();
          h.advance(2_000); // A late poll must still use the delivery time.
        }
        h.poll();
        await vi.waitFor(() => expect(native.hasPending()).toBe(false));
        await Promise.all(scan.mock.results.map(result => result.value));
        expect(h.appendEvent).not.toHaveBeenCalled();
        expect(h.sent).toHaveLength(0);
        expect(h.readerScan).toHaveBeenCalledOnce();
      } finally { await h.admin.stop(); await h.close(); }
    });
  });

  it('keeps a different pending card through inspection and an in-flight authority check', async () => {
    const h = ingressHarness(false, { administration: true });
    const readAuthority = vi.spyOn(h.capture, 'captureNativeNfcIngressAuthority');
    const release = h.holdIngress();
    try {
      await h.runtime.start();
      await h.ready();
      await h.admin.start();
      h.advance();
      h.deliver('activity_delivery_intent', h.elapsed());
      h.poll();
      expect(readAuthority).toHaveBeenCalledOnce();
      h.readerScan.mockResolvedValueOnce({ status: 'captured', payload: createCanonicalNfcUidPayload('04010203') });
      await h.admin.inspectTag();
      release();
      await vi.waitFor(() => {
        h.poll();
        expect(h.sent).toHaveLength(1);
      });
      expect(h.readerScan).toHaveBeenCalledOnce();
      expect(h.capture.getState().nativeNfcRetryRequired).toBeUndefined();
    } finally { release(); await h.admin.stop(); await h.close(); }
  });

  it.each(['before', 'during'] as const)('handles a warm delivery from %s a cancelled reader', async timing => {
    const h = ingressHarness(false, { administration: true });
    let finishRead!: (value: NfcScanCaptureResult) => void;
    h.readerScan.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
    try {
      await h.runtime.start();
      await h.ready();
      await h.admin.start();
      h.advance();
      if (timing === 'before') h.deliver('activity_delivery_intent', h.elapsed());
      const inspection = h.admin.inspectTag();
      if (timing === 'during') h.deliver('activity_delivery_intent', h.elapsed());
      h.poll();
      await Promise.resolve();
      expect(h.readerScan).toHaveBeenCalledOnce();
      expect(native.hasPending()).toBe(true);
      finishRead({ status: 'cancelled' });
      await inspection;
      h.poll();
      if (timing === 'before') await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      else {
        expect(native.hasPending()).toBe(false);
        h.deliver('activity_delivery_intent', h.elapsed());
        expect(native.hasPending()).toBe(false);
        expect(h.appendEvent).not.toHaveBeenCalled();
      }
      expect(h.capture.getState().nativeNfcRetryRequired).toBeUndefined();
    } finally { await h.admin.stop(); await h.close(); }
  });

  it.each([false, true])('owns a delivery during the setup network check when online=%s and no UID is read', async online => {
    let finishCheck!: (value: boolean) => void;
    const h = ingressHarness(false, { administration: true,
      setupOnline: () => new Promise(resolve => { finishCheck = resolve; }) });
    try {
      await h.runtime.start();
      await h.ready();
      await h.admin.start();
      h.advance();
      h.readerScan.mockResolvedValueOnce({ status: 'timed_out' });
      const setup = h.admin.provision(uuid(11), 'Eingang');
      h.deliver('activity_delivery_intent', h.elapsed());
      h.poll();
      finishCheck(online);
      await setup;
      expect(h.admin.getState()).toMatchObject({ outcome: { status: online ? 'timed_out' : 'setup_offline' } });
      expect(native.hasPending()).toBe(false);
      expect(h.appendEvent).not.toHaveBeenCalled();
    } finally { await h.admin.stop(); await h.close(); }
  });

  it('releases an abandoned setup while its network check is still pending', async () => {
    let finishCheck!: (online: boolean) => void;
    const h = ingressHarness(false, { administration: true,
      setupOnline: () => new Promise(resolve => { finishCheck = resolve; }) });
    try {
      await h.runtime.start();
      await h.ready();
      await h.admin.start();
      h.advance();
      const setup = h.admin.provision(uuid(11), 'Eingang');
      h.deliver('activity_delivery_intent', h.elapsed(), '04010203');
      await h.admin.cancel();
      h.deliver('activity_delivery_intent', h.elapsed());
      h.poll();
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      finishCheck(true);
      await setup;
      expect(h.readerScan).not.toHaveBeenCalled();
    } finally { finishCheck?.(true); await h.admin.stop(); await h.close(); }
  });

  it('stamps a different card while the inspection response is outstanding', async () => {
    let release!: () => void;
    const response = new Promise<void>(resolve => { release = resolve; });
    const h = ingressHarness(false, { administration: true, inspectionResponse: response });
    try {
      await h.runtime.start();
      await h.ready();
      await h.admin.start();
      h.advance();
      h.readerScan.mockResolvedValueOnce({ status: 'captured', payload: createCanonicalNfcUidPayload('04010203') });
      const inspection = h.admin.inspectTag();
      await vi.waitFor(() => expect(native.held.has('04010203')).toBe(true));
      h.advance(5_000);
      h.deliver('activity_delivery_intent', h.elapsed(), '04010203');
      expect(native.hasPending()).toBe(false);
      h.deliver('activity_delivery_intent', h.elapsed());
      h.poll();
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      release();
      await inspection;
      expect(h.readerScan).toHaveBeenCalledOnce();
    } finally { release(); await h.admin.stop(); await h.close(); }
  });

  it('keeps the original cold-start tap when the same card is inspected during restoration', async () => {
    const h = ingressHarness(true, { administration: true });
    const release = h.holdIngress();
    try {
      h.deliver('process_start_intent', 50);
      await h.runtime.start();
      await vi.waitFor(() => expect(h.capture.getState().status).toBe('ready'));
      await h.admin.start();
      h.readerScan.mockResolvedValueOnce({ status: 'captured', payload: createCanonicalNfcUidPayload('04AABBCC') });
      await h.admin.inspectTag();
      expect(native.hasPending()).toBe(true);
      release();
      await vi.waitFor(() => { h.poll(); expect(h.sent).toHaveLength(1); });
      h.deliver('activity_delivery_intent', h.elapsed());
      expect(native.hasPending()).toBe(false);
      expect(h.readerScan).toHaveBeenCalledOnce();
    } finally { release(); await h.admin.stop(); await h.close(); }
  });

  it('keeps an older warm tap of the same card waiting for authority', async () => {
    const h = ingressHarness(false, { administration: true });
    const release = h.holdIngress();
    try {
      await h.runtime.start();
      await h.ready();
      await h.admin.start();
      h.advance();
      h.deliver('activity_delivery_intent', h.elapsed());
      h.poll();
      h.advance(5_000);
      h.readerScan.mockResolvedValueOnce({ status: 'captured', payload: createCanonicalNfcUidPayload('04AABBCC') });
      await h.admin.inspectTag();
      expect(native.hasPending()).toBe(true);
      release();
      await vi.waitFor(() => { h.poll(); expect(h.sent).toHaveLength(1); });
    } finally { release(); await h.admin.stop(); await h.close(); }
  });

  it('accepts a fresh tap of the inspected card after the redispatch window', async () => {
    const h = ingressHarness(false, { administration: true });
    try {
      await h.runtime.start();
      await h.ready();
      await h.admin.start();
      h.advance();
      h.readerScan.mockResolvedValueOnce({ status: 'captured', payload: createCanonicalNfcUidPayload('04AABBCC') });
      await h.admin.inspectTag();
      h.advance(999);
      h.deliver('activity_delivery_intent', h.elapsed());
      expect(native.hasPending()).toBe(false);
      h.advance(1);
      h.deliver('activity_delivery_intent', h.elapsed());
      h.poll();
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      expect(h.readerScan).toHaveBeenCalledOnce();
    } finally { await h.admin.stop(); await h.close(); }
  });

  it.each(['token', 'grant', 'lock-screen'] as const)('T139 keeps the cold-start card through %s renewal', async renewal => {
    const h = ingressHarness(true, { lockScreen: renewal === 'lock-screen' });
    const release = h.holdIngress();
    try {
      h.deliver('process_start_intent', 50);
      await h.runtime.start();
      await vi.waitFor(() => expect(h.capture.getState().status).toBe('ready'));
      if (renewal === 'token') await h.auth.refresh();
      if (renewal === 'grant') await h.capture.refreshOfflineGrant();
      if (renewal === 'lock-screen') {
        await h.lockScreen!.refresh();
        expect(h.lockIssue).toHaveBeenCalledTimes(2);
      }
      release();
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      expect(h.sent[0].expectedMembershipId).toBe(uuid(3));
      h.poll();
      await h.scheduler().whenIdle();
      expect(h.sent).toHaveLength(1);
    } finally { release(); await h.close(); }
  });

  it.each(['userId', 'membershipId', 'organizationId', 'logout', 'logout-back', 'account-back', 'boot', 'process'] as const)(
    'T139 rejects a launch card across %s with a visible retry notice and no event', async change => {
      const h = ingressHarness(true);
      const release = h.holdIngress();
      try {
        h.deliver('process_start_intent', 50);
        await h.runtime.start();
        await vi.waitFor(() => expect(h.capture.getState().status).toBe('ready'));
        // D-043: neither a different owner nor returning to the old owner can adopt the tap.
        if (change === 'logout' || change === 'logout-back') {
          await h.auth.signOut();
          if (change === 'logout-back') await h.auth.signIn('synthetic@example.test', 'synthetic-password');
        } else if (change === 'account-back') {
          await h.changeSession({ userId: uuid(81) });
          await h.changeSession({ userId: uuid(1) });
        } else if (change === 'boot') native.pending!.bootMarker = 'another-boot';
        else if (change === 'process') native.pending!.processStartElapsedRealtimeMilliseconds = 9;
        else await h.changeSession({ [change]: uuid(81) });
        release();
        await vi.waitFor(() => expect(native.hasPending()).toBe(false));
        expect(h.capture.getState()).toMatchObject({ nativeNfcRetryRequired: true });
        expect(h.sent).toHaveLength(0);
        expect(h.appendEvent).not.toHaveBeenCalled();
        expect(h.readerScan).not.toHaveBeenCalled();
      } finally { release(); await h.close(); }
    });

  it('routes a resolved iPhone link through the same lease and queue with no additional reader', async () => {
    const h = ingressHarness();
    try {
      await h.runtime.start();
      await h.ready();
      const session = h.capture.linkSession()!;
      const card = {assignmentId:uuid(9), nfcTagId:uuid(10), customerId:uuid(11)};
      for (const bad of [{assignmentId:uuid(1)}, {nfcTagId:uuid(1)}, {customerId:null}]) {
        expect(await session.capture({...card,...bad},proof,'2026-10-14T10:00:00.000Z')).toBe('unassigned');
        expect(h.appendEvent).not.toHaveBeenCalled();
      }
      const post = vi.fn(async () => ({status:'response',statusCode:200,contentType:'application/json',
        body:JSON.stringify({assignmentId:card.assignmentId,nfcTagId:card.nfcTagId,
          subject:{type:'work',target:{targetType:'customer',targetId:card.customerId}}})} as const));
      const values = new Map<string,string>();
      const receiver = new SunLinkReceiver(new URL('https://api.example.test'),{post},{
        read:async key => values.get(key) ?? null,write:async (key,value) => { values.set(key,value); },
      },() => Date.parse('2026-10-14T10:00:01.000Z'));
      const notice = vi.fn();
      await receiver.open(link,session,notice);
      await receiver.open(link,session,notice);
      expect(post).toHaveBeenCalledOnce();
      expect(notice).toHaveBeenCalledExactlyOnceWith('duplicate');
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      expect(h.onlineSends).toEqual([true]);
      expect(h.sent[0]).toMatchObject({sunProof:proof,workEvent:{occurredAt:'2026-10-14T10:00:01.000Z'}});
      expect(h.readerScan).not.toHaveBeenCalled();
      expect(h.appendEvent).toHaveBeenCalledOnce();
      expect(JSON.stringify(h.capture.getState())).not.toContain(proof.e);
    } finally { await h.close(); }
  });

  it.each(['UID','damaged SUN','Stempeln','Stempeln offline'])('captures only the physical iPhone read after %s', async kind => {
    const h = ingressHarness();
    const store = {read:async () => '0',write:vi.fn(async () => {})};
    const post = vi.fn(async () => ({status:'unavailable' as const}));
    const stamp = 'taptime://lock-screen/stempeln';
    const cards = new CardOpening('ios',{currentState:'active',addEventListener:() => ({remove(){}})},{
      getInitialURL:async () => kind === 'UID' ? link.split('?')[0] : kind === 'damaged SUN' ? link.slice(0,-1) : stamp,
      addEventListener:() => ({remove(){}}),
    },store,new SunLinkReceiver(new URL('https://api.example.test'),{post},store),h.capture,{
      matches:url => url === stamp,setupActive:() => h.admin.isCardSetupActive(),subscribe:() => () => {},
    });
    const physicalProof = kind === 'UID' ? undefined : {...proof,e:'12'.repeat(16),c:'34'.repeat(8)};
    try {
      await h.runtime.start();
      await h.ready();
      if (kind === 'Stempeln offline') h.capture.observeNetwork(false);
      h.readerScan.mockResolvedValueOnce({status:'captured',payload:createCanonicalNfcUidPayload('04AABBCC'),
        capturedAt:createTimestamp('2026-10-14T10:00:02.000Z'),sunProof:physicalProof});
      cards.start();
      cards.capability.setVisible(true);
      await cards.restored();
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      expect(h.readerScan).toHaveBeenCalledOnce();
      expect(h.appendEvent).toHaveBeenCalledOnce();
      expect(h.sent[0].workEvent.occurredAt).toBe('2026-10-14T10:00:02.000Z');
      expect(h.sent[0].workEvent.trigger.type).toBe('nfc');
      expect(h.onlineSends).toEqual([!!physicalProof && kind !== 'Stempeln offline']);
      if (physicalProof) expect(h.sent[0]).toMatchObject({sunProof:physicalProof});
      else expect(h.sent[0]).not.toHaveProperty('sunProof');
      expect(post).not.toHaveBeenCalled();
      expect(store.write).not.toHaveBeenCalled();
    } finally { cards.stop(); await h.close(); }
  });

  it.each(['renewal first','link first'])('waits for foreground grant renewal before a warm UID read (%s)', async order => {
    const h = ingressHarness();
    const store = {read:async () => '0',write:vi.fn(async () => {})};
    const post = vi.fn(async () => ({status:'unavailable' as const}));
    let receive!: (event:{url:string}) => void;
    let app!: (state:'background'|'active') => void;
    const cards = new CardOpening('ios',{
      currentState:'active',addEventListener:(_,listener) => { app = listener; return {remove(){}}; },
    },{
      getInitialURL:async () => null,
      addEventListener:(_,listener) => { receive = listener; return {remove(){}}; },
    },store,new SunLinkReceiver(new URL('https://api.example.test'),{post},store),h.capture);
    let release = () => {};
    try {
      await h.runtime.start();
      await h.ready();
      await h.capture.waitForCaptureGrant();
      cards.start();
      cards.capability.setVisible(true);
      await cards.restored();
      await vi.waitFor(() => expect(cards.capability.getState().enabled).toBe(false));
      h.readerScan.mockResolvedValueOnce({status:'captured',payload:createCanonicalNfcUidPayload('04AABBCC'),
        capturedAt:createTimestamp('2026-10-14T10:00:02.000Z')});
      const before = h.leaseCalls();
      release = h.delayNextLease();
      app('background');
      const event = {url:link.split('?')[0]};
      if (order === 'link first') receive(event);
      app('active');
      h.capture.triggerForeground();
      if (order === 'renewal first') receive(event);
      await vi.waitFor(() => expect(h.leaseCalls()).toBeGreaterThan(before));
      expect(h.readerScan).not.toHaveBeenCalled();
      release();
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      expect(h.readerScan).toHaveBeenCalledOnce();
      expect(h.appendEvent).toHaveBeenCalledOnce();
      expect(post).not.toHaveBeenCalled();
      expect(store.write).not.toHaveBeenCalled();
    } finally { release(); cards.stop(); await h.close(); }
  });

  it.each(['retry', 'stale online signal', 'queued tap'] as const)(
    'sends only an immediate first SUN receipt over v2 and preserves queued bytes over v6 (%s)', async mode => {
      const requests: {path:string; body:string}[] = [];
      const client = new OfflineLifecycleClient(new URL('https://api.example.test'), {
        async post(url,body) {
          requests.push({path:url.pathname,body});
          if (requests.length === 1) return {status:'unavailable'};
          const {workEvent,receipt,deviceSequence} = JSON.parse(body);
          return {status:'response',statusCode:200,contentType:'application/json',body:JSON.stringify({
            status:'synchronized',idempotentRetry:false,workEventId:workEvent.id,receiptId:receipt.id,deviceSequence,
            archiveStatus:'offsite_archived',decision:{status:'time_entry_started',timeEntryId:uuid(12)},
          })};
        },
      });
      const h = ingressHarness(false,{client});
      const tap = async (sunProof:typeof proof, at:string) => {
        h.readerScan.mockResolvedValueOnce({status:'captured',payload:createCanonicalNfcUidPayload('04AABBCC'),
          capturedAt:createTimestamp(at),sunProof});
        await h.capture.scan();
        await h.scheduler().whenIdle();
      };
      try {
        await h.runtime.start();
        await h.ready();
        await tap(proof,'2026-10-14T10:00:01.000Z');
        expect(h.scheduler().getState()).toMatchObject({status:'retry_wait',queueCount:1});
        const [first] = await h.database.readOwnTimeEvidence();
        expect(first.command).toMatchObject({sunProof:proof});
        const bytes = JSON.stringify(first.command);
        expect(requests).toEqual([{path:'/v2/lifecycle-events',body:bytes}]);
        h.advanceHours(1);
        if (mode === 'queued tap') {
          // Appending triggers a drain while the failed receipt is still ahead of the new one.
          await tap({...proof,c:'12'.repeat(8)},'2026-10-14T11:00:01.000Z');
        } else {
          // A stale signal must never override the attempt count stored in SQLite.
          if (mode === 'stale online signal') h.scheduler().markOnlineCapture(first.command.workEvent.id);
          await h.scheduler().trigger('event_append');
        }
        expect(requests[1]).toEqual({path:'/v6/lifecycle-events/offline',body:bytes});
        if (mode === 'queued tap') {
          const second = await h.appendEvent.mock.results[1].value;
          expect(second.command).toMatchObject({sunProof:{...proof,c:'12'.repeat(8)}});
          expect(requests[2]).toEqual({path:'/v6/lifecycle-events/offline',body:JSON.stringify(second.command)});
        }
        expect(requests).toHaveLength(mode === 'queued tap' ? 3 : 2);
        expect(await h.database.queueCount()).toBe(0);
      } finally { await h.close(); }
    });

  it.each(['userId','membershipId','organizationId','paused','unchanged'] as const)(
    'remembers an interrupted login through a refresh back to A (%s)', async field => {
      let deliver!: Discovery;
      const h = ingressHarness(true,{listen:async callback=>{deliver=callback;}});
      try {
        await h.runtime.start();
        await vi.waitFor(() => expect(h.capture.canReadCard()).toBe(true));
        const login = h.auth.captureAuthenticatedSessionSnapshot()!;
        await h.capture.listenForCards(()=>true);
        const card = {status:'captured' as const,payload:createCanonicalNfcUidPayload('04AABBCC'),
          capturedAt:createTimestamp('2026-10-14T10:00:01.000Z')};
        // Keep SQLite busy until both session notifications have arrived.
        let release!:()=>void;
        const gate=new Promise<void>(resolve=>{release=resolve;});
        const read=h.database.readOwner.bind(h.database);
        vi.spyOn(h.database,'readOwner').mockImplementationOnce(async()=>{await gate;return read();});
        try {
          if (field==='paused') {
            h.auth.organizationPaused('synthetic-access');
            expect(h.auth.captureAuthenticatedSessionSnapshot()).toBeNull();
            await h.auth.refresh();
          } else if (field !== 'unchanged') {
            await h.changeSession({[field]:uuid(81)});
            expect(h.auth.isAuthenticatedSessionSnapshotCurrent(login)).toBe(false);
            await h.changeSession({[field]:login.session[field]});
          } else await h.auth.refresh();
        } finally { release(); }
        await h.capture.waitForCaptureGrant();
        expect(h.auth.isAuthenticatedSessionSnapshotCurrent(login)).toBe(true);
        expect(h.capture.canReadCard()).toBe(true);
        expect(await deliver(card)).toBe(field==='unchanged');
        await h.scheduler().whenIdle();
        expect(h.appendEvent).toHaveBeenCalledTimes(field==='unchanged'?1:0);
      } finally { await h.close(); }
    });

  it.each(['waiting','writing','changed membership'] as const)(
    'continues a closed offline reader only for the same restored login (%s)', async mode => {
      const folder = mkdtempSync(join(tmpdir(), 'closed-reader-'));
      const filename = join(folder, 'capture.db');
      const online = ingressHarness(true,{filename});
      let deliver!: Discovery;
      try {
        await online.runtime.start();
        await vi.waitFor(()=>expect(online.capture.canReadCard()).toBe(true));
        await online.close();
        const h = ingressHarness(true,{filename,offline:true,processStart:900,elapsed:1000,listen:async callback=>{deliver=callback;}});
        let release!:()=>void;
        const gate=new Promise<void>(resolve=>{release=resolve;});
        try {
          await h.runtime.start();
          await vi.waitFor(()=>expect(h.capture.getState().status).toBe('offline_ready'));
          await h.capture.listenForCards(()=>true);
          const card = {status:'captured' as const,payload:createCanonicalNfcUidPayload('04AABBCC'),
            capturedAt:createTimestamp('2026-10-14T10:00:01.000Z'),sunProof:proof};
          const lookup=h.database.lookupActiveItem.bind(h.database);
          const read=vi.spyOn(h.database,'lookupActiveItem').mockImplementationOnce(async key=>{await gate;return lookup(key);});
          const writing=mode==='writing' ? deliver(card) : null;
          if (writing) await vi.waitFor(()=>expect(read).toHaveBeenCalled());
          h.setOnline();
          if (mode==='changed membership') await h.changeSession({membershipId:uuid(81)});
          else await h.auth.refresh();
          release();
          expect(await (writing ?? deliver(card))).toBe(mode!=='changed membership');
          await h.capture.waitForCaptureGrant();
          await h.scheduler().whenIdle();
          if (mode==='changed membership') expect(h.appendEvent).not.toHaveBeenCalled();
          else {
            expect(h.appendEvent).toHaveBeenCalledOnce();
            expect(h.appendEvent.mock.calls[0]![0]).toMatchObject({sunProof:proof,workEvent:{occurredAt:card.capturedAt}});
          }
        } finally { release(); await h.close(); }
      } finally { await online.close(); rmSync(folder,{recursive:true,force:true}); }
    });

  it.each([true,false])('stores an already read hands-free Android delivery even after leaving capture (visible=%s)', async visible => {
    let onCapture = true;
    const h = ingressHarness(false,{listen:async deliver => {
      onCapture = visible;
      await deliver({status:'captured',payload:createCanonicalNfcUidPayload('04AABBCC'),
        capturedAt:createTimestamp('2026-10-14T10:00:01.000Z'),sunProof:proof});
    }});
    try {
      await h.runtime.start();
      await h.ready();
      await h.capture.listenForCards(() => onCapture);
      await h.scheduler().whenIdle();
      expect(h.appendEvent).toHaveBeenCalledOnce();
      expect(h.sent).toHaveLength(1);
    } finally { await h.close(); }
  });

  it('uses the offline route for a fresh proof after losing connectivity while still signed in', async () => {
    const h = ingressHarness();
    try {
      await h.runtime.start();
      await h.ready();
      h.capture.observeNetwork(false);
      h.readerScan.mockResolvedValueOnce({status:'captured',payload:createCanonicalNfcUidPayload('04AABBCC'),
        capturedAt:createTimestamp('2026-10-14T10:00:02.000Z'),sunProof:proof});
      await h.capture.scan();
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      expect(h.onlineSends).toEqual([false]);
      expect(h.sent[0]).toMatchObject({sunProof:proof});
    } finally { await h.close(); }
  });

  it.each([true,false])('queues only the second physical read when an iPhone opens a link without a connection, even across restart (receipt: %s)', async receipt => {
    const folder = mkdtempSync(join(tmpdir(), 'sun-second-tap-'));
    const filename = join(folder,'capture.db');
    const initial = ingressHarness(true,{filename});
    try {
      await initial.runtime.start();
      await vi.waitFor(() => expect(initial.capture.getState().status).toBe('ready'));
      await initial.close();
      const values = new Map<string,string>();
      const post = vi.fn();
      let interrupt = !receipt;
      const write = vi.fn(async (key:string,value:string) => {
        if (interrupt && values.has(key)) {
          interrupt = false;
          throw Error('interrupted after append');
        }
        values.set(key,value);
      });
      const receiver = () => new SunLinkReceiver(new URL('https://api.example.test'),{post},{
        read:async key => values.get(key) ?? null,write,
      });
      const h = ingressHarness(true,{filename,offline:true,processStart:900,elapsed:1000});
      try {
        await h.runtime.start();
        await h.capture.waitForCaptureGrant();
        const second = {...proof,e:'12'.repeat(16),c:'34'.repeat(8)};
        h.readerScan.mockResolvedValueOnce({status:'captured',payload:createCanonicalNfcUidPayload('04AABBCC'),
          capturedAt:createTimestamp('2026-10-14T10:00:02.000Z'),sunProof:second});
        const notice = vi.fn();
        await receiver().open(link,h.capture.linkSession(),notice);
        expect(post).not.toHaveBeenCalled();
        expect(notice).toHaveBeenCalledExactlyOnceWith('second_tap');
        expect(h.readerScan).toHaveBeenCalledOnce();
        expect(h.appendEvent).toHaveBeenCalledOnce();
        const head = await h.database.claimHead(Date.now());
        expect(head!.command).toMatchObject({sunProof:second,workEvent:{occurredAt:'2026-10-14T10:00:02.000Z'}});
        for (const raw of [proof.e,proof.c,link]) expect(JSON.stringify([head,write.mock.calls])).not.toContain(raw);
      } finally { await h.close(); }
      const restarted = ingressHarness(true,{filename,offline:true,processStart:1100,elapsed:1200});
      try {
        await restarted.runtime.start();
        await restarted.capture.waitForCaptureGrant();
        const notice = vi.fn();
        await receiver().open(link,restarted.capture.linkSession(),notice);
        expect(notice).toHaveBeenCalledExactlyOnceWith(receipt ? 'duplicate' : 'unknown');
        expect(write).toHaveBeenCalledTimes(2);
        expect(restarted.readerScan).not.toHaveBeenCalled();
        expect(restarted.appendEvent).not.toHaveBeenCalled();
        expect(await restarted.database.queueCount()).toBe(1);
      } finally { await restarted.close(); }
    } finally { rmSync(folder,{recursive:true,force:true}); }
  });

  it('keeps intent proof in SQLite across restart, retry and restore, without a UID or URI', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'sun-queue-'));
    const filename = join(folder,'capture.db');
    const initial = ingressHarness(true,{filename});
    try {
      await initial.runtime.start();
      await vi.waitFor(() => expect(initial.capture.getState().status).toBe('ready'));
      await initial.close();
      const offline = ingressHarness(true,{filename,offline:true,processStart:900,elapsed:1000});
      try {
        offline.deliver('process_start_intent',950);
        native.pending!.ndef = message;
        await offline.runtime.start();
        await vi.waitFor(async () => expect(await offline.database.queueCount()).toBe(1));
        expect(offline.appendEvent).toHaveBeenCalledWith(expect.objectContaining({sunProof:proof}));
        expect(native.pending).toBeNull();
      } finally { await offline.close(); }
      const restarted = ingressHarness(true,{filename,offline:true,processStart:1100,elapsed:1200});
      try {
        await restarted.runtime.start();
        await vi.waitFor(async () => expect(await restarted.database.queueCount()).toBe(1));
        const db = restarted.database;
        const head = await db.claimHead(Date.now());
        expect(head!.command).toMatchObject({sunProof:proof});
        const post = vi.fn(async (_url:URL,_body:string) => ({status:'unavailable' as const}));
        const client = new OfflineLifecycleClient(new URL('https://api.example.test'),{post});
        await client.ingest(head!.command,true);
        await client.ingest(head!.command);
        await db.observeRestore((await db.readOwner())!,uuid(88));
        const offer = (await db.readRestoreDelivery())!;
        await client.offerEvidence(offer.command);
        expect(post.mock.calls.map(([url]) => url.pathname)).toEqual([
          '/v2/lifecycle-events','/v6/lifecycle-events/offline','/v1/restore-recovery/evidence',
        ]);
        const [first,retry,restore] = post.mock.calls.map(([,text]) => JSON.parse(text));
        expect(first.sunProof).toEqual(proof);
        expect(retry).toEqual(first);
        expect(restore.evidence).toEqual(first);
        expect(JSON.stringify(first)).not.toMatch(/04AABBCC|https:/);
      } finally { await restarted.close(); }
    } finally { await initial.close(); rmSync(folder,{recursive:true,force:true}); }
  });

  it('T139 captures offline after cold restoration with a retained same-boot grant', async () => {
    const folder = mkdtempSync(join(tmpdir(), 't139-offline-'));
    const filename = join(folder, 'capture.db');
    const online = ingressHarness(true, { filename });
    try {
      await online.runtime.start();
      await vi.waitFor(() => expect(online.capture.getState().status).toBe('ready'));
      await online.close();
      const offline = ingressHarness(true, { filename, offline: true, processStart: 900, elapsed: 1000 });
      try {
        offline.deliver('process_start_intent', 950);
        await offline.runtime.start();
        await vi.waitFor(async () => expect(await offline.database.queueCount()).toBe(1));
        expect(offline.sent).toHaveLength(0);
        expect(offline.leaseCalls()).toBe(0);
        expect(offline.readerScan).not.toHaveBeenCalled();
        expect(offline.capture.getState().nativeNfcRetryRequired).toBeUndefined();
      } finally { await offline.close(); }
    } finally { await online.close(); rmSync(folder, { recursive: true, force: true }); }
  });

  it.each(['offline', 'startup-deadline', 'membership-change', 'logout-back'] as const)(
    'T139 checks the retained owner when restoration comes online (%s)', async mode => {
    const folder = mkdtempSync(join(tmpdir(), 't139-restoration-'));
    const filename = join(folder, 'capture.db');
    const online = ingressHarness(true, { filename });
    try {
      await online.runtime.start();
      await vi.waitFor(() => expect(online.capture.getState().status).toBe('ready'));
      await online.close();
      const offline = ingressHarness(true, { filename, offline: mode !== 'startup-deadline', processStart: 900, elapsed: 1000 });
      const finishRefresh = mode === 'startup-deadline' ? offline.delayNextRefresh() : () => {};
      const release = offline.holdIngress();
      try {
        offline.deliver('process_start_intent', 950);
        await offline.runtime.start();
        await vi.waitFor(() => expect(offline.capture.getState().status).toBe('offline_ready'));
        offline.setOnline();
        if (mode === 'membership-change') await offline.changeSession({ membershipId: uuid(81) });
        else if (mode === 'logout-back') {
          await offline.auth.signOut();
          await offline.auth.signIn('synthetic@example.test', 'synthetic-password');
        } else {
          finishRefresh();
          await offline.auth.refresh();
        }
        release();
        if (mode === 'membership-change' || mode === 'logout-back') {
          await vi.waitFor(() => expect(offline.capture.getState().nativeNfcRetryRequired).toBe(true));
          expect(offline.appendEvent).not.toHaveBeenCalled();
        } else {
          await vi.waitFor(() => expect(offline.sent).toHaveLength(1));
          expect(offline.capture.getState().nativeNfcRetryRequired).toBeUndefined();
        }
      } finally { finishRefresh(); release(); await offline.close(); }
    } finally { await online.close(); rmSync(folder, { recursive: true, force: true }); }
  });

  it.each(['token', 'logout', 'membership-change'] as const)('T139 never silently loses an already consumed card during %s', async change => {
    const h = ingressHarness(true);
    const lookup = h.database.lookupActiveItem.bind(h.database);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const read = vi.spyOn(h.database, 'lookupActiveItem').mockImplementationOnce(async key => {
      await gate; return lookup(key);
    });
    try {
      h.deliver('process_start_intent', 50);
      await h.runtime.start();
      await vi.waitFor(() => expect(read).toHaveBeenCalled());
      expect(native.hasPending()).toBe(false);
      if (change === 'token') await h.auth.refresh();
      else if (change === 'membership-change') await h.changeSession({ membershipId: uuid(81) });
      else await h.auth.signOut();
      release();
      if (change === 'token') await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      else {
        await vi.waitFor(() => expect(h.capture.getState().nativeNfcRetryRequired).toBe(true));
        expect(h.appendEvent).not.toHaveBeenCalled();
      }
    } finally { release(); await h.close(); }
  });

  it('T139 preserves a morning background delivery through real token refresh', async () => {
    const h = ingressHarness(true);
    try {
      await h.runtime.start();
      await vi.waitFor(() => expect(h.capture.getState().status).toBe('ready'));
      h.advanceHours(13);
      h.deliver('activity_delivery_intent', h.elapsed());
      const release = h.delayNextLease();
      h.resume();
      await h.auth.refresh();
      release();
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      expect(h.readerScan).not.toHaveBeenCalled();
    } finally { await h.close(); }
  });

  it('T139 captures the launch card after actual session restoration and foreground renewal', async () => {
    const h = ingressHarness(true);
    try {
      // D-043: this card launched this process before JS restored the retained account.
      // Restoration and same-account renewal must not turn that one tap into a lost event.
      h.deliver('process_start_intent', 50);
      await h.runtime.start();
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      expect(h.sent[0]).toMatchObject({ expectedMembershipId: uuid(3),
        workEvent: { trigger: { type: 'nfc', nfcTagId: uuid(10) } } });
      expect(h.readerScan).not.toHaveBeenCalled();
    } finally { await h.close(); }
  });

  it('T121 renews an expired grant before capturing the first warm Intent next morning', async () => {
    const h = ingressHarness();
    try {
      await h.runtime.start();
      await h.ready();
      const oldLease = h.latestLease();
      h.advanceHours(13);
      h.deliver('activity_delivery_intent', h.elapsed());
      h.resume();
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      const command = h.sent[0];
      const lease = h.leases.get(command.leaseId)!;
      expect(command.leaseId).not.toBe(oldLease);
      expect(Date.parse(command.workEvent.occurredAt)).toBeGreaterThanOrEqual(Date.parse(lease.issuedAt));
      expect(Date.parse(command.workEvent.occurredAt)).toBeLessThanOrEqual(Date.parse(lease.expiresAt));
      expect(h.readerScan).not.toHaveBeenCalled();
    } finally { await h.close(); }
  });

  it('T121 retains an Intent delivered during the same-session foreground renewal', async () => {
    const h = ingressHarness();
    try {
      await h.runtime.start();
      await h.ready();
      const release = h.delayNextLease();
      const priorCalls = h.leaseCalls();
      h.resume();
      await vi.waitFor(() => expect(h.leaseCalls()).toBeGreaterThan(priorCalls));
      h.advance();
      h.deliver('activity_delivery_intent', h.elapsed());
      h.resume();
      release();
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      expect(h.readerScan).not.toHaveBeenCalled();
    } finally { await h.close(); }
  });

  it.each(['open', 'closed'] as const)('T121 captures one system Intent with the app %s despite foreground grant renewal', async mode => {
    const h = ingressHarness();
    try {
      if (mode === 'closed') h.deliver('process_start_intent', 50);
      await h.runtime.start();
      if (mode === 'open') {
        await vi.waitFor(() => expect(h.leaseCalls()).toBeGreaterThan(1));
        await vi.waitFor(() => expect(h.capture.getState().status).toBe('ready'));
        h.advance();
        h.deliver('activity_delivery_intent', h.elapsed());
        // Android pauses a resumed Activity before onNewIntent and resumes it afterwards.
        // RN AppStateModule sends "active" from onHostResume, including this NFC delivery.
        // https://developer.android.com/reference/android/app/Activity#onNewIntent(android.content.Intent)
        h.resume();
      }
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      expect(h.sent[0]).toMatchObject({
        expectedMembershipId: uuid(3),
        workEvent: { occurredAt: '2026-10-14T10:00:00.000Z',
          trigger: { type: 'nfc', nfcTagId: uuid(10), assignmentId: uuid(9) },
          target: { targetType: 'customer', targetId: uuid(11) } },
      });
      expect(h.readerScan).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(h.leaseCalls()).toBeGreaterThan(1));
      await vi.waitFor(() => expect(h.capture.getState().status).toBe('server_decision'));
      h.poll();
      await h.scheduler().whenIdle();
      expect(h.sent).toHaveLength(1);

      // D-043: an old ordinary delivery predating this runtime is not the launch Intent.
      // It must never be adopted by the newer authority, even after a grant refresh.
      h.deliver('activity_delivery_intent', 20);
      h.poll();
      await vi.waitFor(() => expect(native.hasPending()).toBe(false));
      expect(h.sent).toHaveLength(1);
      expect(h.readerScan).not.toHaveBeenCalled();
    } finally { await h.close(); }
  });

  it('requires EXTRA_TAG for TECH, NDEF and Android 16 VIEW, rejecting every other action', () => {
    const predicate = source.slice(source.indexOf('private fun isNfcIntent('), source.indexOf('private fun captureIntent('));
    expect(predicate).toMatch(/if \(intent == null \|\| !intent\.hasExtra\(NfcAdapter\.EXTRA_TAG\)\) return false/);
    expect(predicate).toMatch(/when \(intent\.action\)\s*\{\s*NfcAdapter\.ACTION_TECH_DISCOVERED,\s*NfcAdapter\.ACTION_NDEF_DISCOVERED,\s*Intent\.ACTION_VIEW -> true\s*else -> false/s);
  });

  it('applies the predicate to restored launches, capture and extras cleanup without changing UID evidence', () => {
    expect(source).toContain('val isNfcIntent = isNfcIntent(intent)');
    for (const method of ['captureIntent', 'stripNfcExtras']) {
      const body = source.slice(source.indexOf(`private fun ${method}(`));
      expect(body).toMatch(/\{\s*if \(intent == null \|\| !isNfcIntent\(intent\)\) return/);
    }
    expect(source).toContain('if (isHistoryLaunch || (isRestoredCreation && !isNfcIntent))');
    expect(source).toMatch(/getParcelableExtra<Tag>\(NfcAdapter.EXTRA_TAG\)[\s\S]*getParcelableArrayExtra\(NfcAdapter.EXTRA_NDEF_MESSAGES\)[\s\S]*stripNfcExtras\(intent\)[\s\S]*if \(pending != null\) return/);
    expect(source).toContain('intent.data = null');
    expect(source).toContain('val uid = tag?.id?.copyOf() ?: return');
    for (const extra of ['EXTRA_TAG', 'EXTRA_ID', 'EXTRA_NDEF_MESSAGES']) {
      expect(source).toContain(`intent.removeExtra(NfcAdapter.${extra})`);
    }
    expect(source).not.toContain('getData(');
    expect(source).toContain('as? NdefMessage');
    expect(source).toContain('intent.data = null');
    expect(source).toContain('it.records.size == 2 && it.byteArrayLength <= 256');
    expect(source).toContain('"ndef" to capture.ndef?.map');
  });
});

function uuid(value: number) { return `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`; }

function ingressHarness(restoreSession = false, options: {
  client?: OfflineLifecycleClient; listen?: (deliver: Discovery) => Promise<void>;
  filename?: string; offline?: boolean; processStart?: number; elapsed?: number; lockScreen?: boolean; administration?: boolean;
  setupOnline?: () => Promise<boolean>; inspectionResponse?: Promise<void>;
} = {}) {
  native.clear();
  native.held.clear();
  native.until.clear();
  let elapsed = options.elapsed ?? 100, leaseCalls = 0, sequence = 100;
  const processStart = options.processStart ?? 10;
  let offline = options.offline ?? false;
  let wallClock = Date.parse('2026-10-14T10:00:00.000Z');
  let leaseGate: Promise<void> | null = null;
  let refreshGate: Promise<void> | null = null;
  const leases = new Map<string, { issuedAt: string; expiresAt: string }>();
  let poll = () => {}, resume = () => {};
  let session: ProductSessionContext = { userId: uuid(1), organizationId: uuid(2), membershipId: uuid(3), role: options.administration ? 'administrator' : 'employee', nfcSetupAvailable: options.administration === true };
  const snapshot = { generation: 1, session };
  const stubSessionReader = {
    capture: () => snapshot, isCurrent: (candidate: object) => candidate === snapshot,
    getState: () => ({ status: 'authenticated' as const, session }), subscribe: () => () => {},
    isOfflineCaptureRestorationAllowed: () => false, captureOfflineRestorationSnapshot: () => null,
    isOfflineRestorationSnapshotCurrent: () => false, retryContext: async () => {},
  };
  const identity = { providerUserId: uuid(1), email: 'synthetic@example.test' };
  const tokens = { accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', identity };
  const auth = new MobileSessionCoordinator({
    signInWithPassword: async () => ({ status: 'authenticated', tokens }),
    refreshSession: async () => {
      const gate = refreshGate; refreshGate = null;
      await gate;
      if (offline) throw new Error('synthetic network unavailable');
      return { status: 'refreshed', tokens };
    },
    signOutLocal: async () => {}, subscribe: () => () => {},
    startAutoRefresh: async () => {}, stopAutoRefresh: async () => {},
  }, {
    isAvailable: async () => true, read: async () => tokens.refreshToken,
    write: async () => {}, clear: async () => {},
    readIdentity: async () => identity, writeIdentity: async () => {},
  }, { resolve: async () => ({ status: 'resolved', session }),
    recordPasswordReset: async () => ({ status: 'recorded' }) });
  const sessionReader = restoreSession ? {
    capture: () => auth.captureAuthenticatedSessionSnapshot(),
    isCurrent: auth.isAuthenticatedSessionSnapshotCurrent.bind(auth),
    getState: () => auth.getState(), subscribe: auth.subscribe.bind(auth),
    isOfflineCaptureRestorationAllowed: () => auth.isOfflineCaptureRestorationAllowed(),
    captureOfflineRestorationSnapshot: () => auth.captureOfflineRestorationSnapshot(),
    isOfflineRestorationSnapshotCurrent: auth.isOfflineRestorationSnapshotCurrent.bind(auth),
    retryContext: () => auth.retryContext(),
  } : stubSessionReader;
  const readerScan = vi.fn(async (): Promise<NfcScanCaptureResult> => ({ status: 'cancelled' }));
  const ingress = new NativeNfcIngressCapturePort();
  const arbiter = new ExclusiveNfcCaptureArbiter({
    checkCapability: async () => 'ready', scan: readerScan, listen: options.listen,
    async scanWithTagAction(action: CapturedTagAction) {
      const capture = await readerScan();
      if (capture.status === 'captured') await action(capture);
      return capture;
    },
    cancelCapture: async () => {}, stop: async () => {},
  }, ingress);
  const admin = new AdminSetupCoordinator(stubSessionReader, arbiter.scope('administration'), {
    readProjection: async () => ({ status: 'succeeded', organization: { id: uuid(2), name: 'Test' },
      customers: [{ id: uuid(11), displayName: 'Kunde', active: true }], nfcTags: [], nextCursor: null }),
    provisionTag: async () => ({ status: 'succeeded', validationFingerprint: 'A1B2C3D4E5F6' }),
    inspectTag: async () => {
      await options.inspectionResponse;
      return { status: 'succeeded', assignment: 'customer', customerName: 'Kunde',
        locationName: null, nfcTagId: uuid(10), activeAssignmentId: uuid(9) };
    },
  }, () => uuid(80), { write: async () => ({ status: 'written' }), cancel: async () => {} }, options.setupOnline);
  const nfc = arbiter.scope('lifecycle');
  const database = new OfflineCaptureDatabase(async () => new NodeSqliteOfflineConnection(options.filename), new Uint8Array(32).fill(8));
  const appendEvent = vi.spyOn(database, 'appendEvent');
  const sent: import('@taptime/offline-sync-contract').OfflineLifecycleEventCommandV3[] = [];
  const onlineSends: boolean[] = [];
  let scheduler!: OfflineSyncScheduler;
  const capture = new OfflineCaptureCoordinator(nfc, nfc, sessionReader, {
    loadOrCreate: async () => ({ status: 'ready', secrets: { installationBinding: encodeBase64Url(new Uint8Array(32).fill(6)),
      lookupKey: new Uint8Array(32).fill(7), databaseKey: new Uint8Array(32).fill(8) } }),
  } as unknown as OfflineInstallationIdentityStore, () => database, {
    async issueCompleteV3() {
      leaseCalls++;
      const gate = leaseGate; leaseGate = null;
      await gate;
      elapsed += 10;
      const times = { issuedAt: new Date(wallClock).toISOString(), expiresAt: new Date(wallClock + OFFLINE_CAPTURE_LEASE_LIFETIME_MILLISECONDS).toISOString() };
      leases.set(uuid(1000 + leaseCalls), times);
      const items = [{ itemType: 'nfc_assignment' as const, subjectType: 'work' as const, itemId: uuid(8),
        lookup: mobileLookupHmac(new Uint8Array(32).fill(7), 'nfc:uid:v1:04AABBCC'),
        assignmentId: uuid(9), nfcTagId: uuid(10), targetType: 'customer' as const, targetId: uuid(11),
        displayName: 'Kunde', assignmentRowVersion: 1, targetRowVersion: 1 }];
      return { status: 'ready', idempotentRetry: false, page: {
        leaseSchemaVersion: 3, manifestVersion: 3, leaseId: uuid(1000 + leaseCalls), installationId: uuid(6), identityBindingId: uuid(7),
        ...session, membershipRowVersion: 1, ...times,
        configurationRevision: '2'.repeat(64), itemCount: items.length, serializedBytes: new TextEncoder().encode(JSON.stringify(items)).byteLength,
        manifestDigest: mobileManifestDigestV3(items), items, nextCursor: null,
      } };
    },
  }, new AndroidMonotonicClock({ sample: async () => ({ bootMarker: 'boot-1', processStartElapsedRealtimeMilliseconds: processStart,
    elapsedRealtimeMilliseconds: elapsed, wallClockMilliseconds: wallClock }) }), (db, authority) => {
    scheduler = new OfflineSyncScheduler(db, {
      async ingest(command, online) {
        if (options.client) return options.client.ingest(command,online);
        onlineSends.push(!!online); sent.push(command as typeof sent[number]); return { status: 'synchronized', idempotentRetry: false,
        workEventId: command.workEvent.id, receiptId: command.receipt.id, deviceSequence: command.deviceSequence,
        archiveStatus: 'offsite_archived', decision: { status: 'time_entry_started', timeEntryId: uuid(12) } }; },
      async reconcile() { return { status: 'ready', records: [] }; }, async readReviewState() { return { status: 'unavailable' }; },
    }, { ingest: async () => ({ status: 'unavailable' }) }, authority, () => wallClock, () => 0.5,
    { schedule: () => 1, cancel() {} });
    return scheduler;
  }, { read: async () => null, write: async () => {}, clear: async () => {} }, () => uuid(++sequence), { bind() {} },
  () => new Date(wallClock));
  const lifecycle = new NativeNfcIngressLifecycle(ingress, capture, capture,
    ((callback: () => void) => { poll = callback; return 1; }) as unknown as typeof setInterval, (() => {}) as typeof clearInterval);
  const scheduling = new OfflineSchedulingLifecycle(capture, {
    currentState: 'active', addEventListener: (_event, listener) => { resume = () => listener('active'); return { remove() { resume = () => {}; } }; },
  }, { addNetworkStateListener: () => ({ remove() {} }) }, async () => {});
  const lock = lockScreenHarness();
  lock.native.bind = owner => { lock.setStand({ owner }); return true; };
  const lockIssue = vi.fn< typeof lock.native.issue >()
    .mockResolvedValueOnce('unauthorized').mockResolvedValue('issued');
  lock.native.issue = lockIssue;
  const lockScreen = options.lockScreen ? new LockScreenCoordinator(lock.native, sessionReader, auth,
    lock.work, capture, capture, { get: async () => true, subscribe: () => () => {} },
    { currentState: 'active', addEventListener: () => ({ remove() {} }) }) : undefined;
  const runtime = new DefaultProductMobileRuntime(restoreSession ? auth : { ...sessionReader, start: async () => {}, stop() {} } as unknown as ProductSessionRuntimeOwner,
    { start() {}, stop() {} }, {} as ProductServerTransport, capture,
    { start: async () => {}, stop: async () => {} } as unknown as ProductAdministrationRuntimeOwner,
    scheduling, undefined, lifecycle, undefined, undefined, undefined, undefined, undefined, lockScreen);
  return { runtime, capture, admin, auth, database, appendEvent, sent, onlineSends, readerScan, leases, lockIssue, lockScreen, latestLease: () => uuid(1000 + leaseCalls),
    setOnline: () => { offline = false; },
    delayNextRefresh: () => { let release!: () => void; refreshGate = new Promise<void>(resolve => { release = resolve; }); return release; },
    changeSession: async (change: Partial<ProductSessionContext>) => { session = { ...session, ...change }; await auth.refresh(); },
    holdIngress: () => {
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const original = capture.captureNativeNfcIngressAuthority.bind(capture);
      vi.spyOn(capture, 'captureNativeNfcIngressAuthority').mockImplementationOnce(async evidence => {
        await gate; return original(evidence);
      });
      return release;
    },
    ready: async () => { await vi.waitFor(() => expect(leaseCalls).toBeGreaterThan(1)); await vi.waitFor(() => expect(capture.getState().status).toBe('ready')); },
    delayNextLease: () => { let release!: () => void; leaseGate = new Promise<void>(resolve => { release = resolve; }); return release; },
    advanceHours: (hours: number) => { const delta = hours * 60 * 60 * 1000; elapsed += delta; wallClock += delta; },
    poll: () => poll(), resume: () => { resume(); poll(); },
    advance: (milliseconds = 100) => { elapsed += milliseconds; native.now = elapsed; }, elapsed: () => elapsed, leaseCalls: () => leaseCalls, scheduler: () => scheduler,
    deliver(intentOrigin: 'process_start_intent' | 'activity_delivery_intent', time: number, uid = '04AABBCC') {
      native.now = time;
      if (native.hasPending() || (intentOrigin === 'activity_delivery_intent'
        && (native.held.has(uid) || time < (native.until.get(uid) ?? 0)))) return;
      native.deliveries++;
      native.pending = { uid: [...Buffer.from(uid, 'hex')], wallClockMilliseconds: wallClock,
        elapsedRealtimeMilliseconds: time, processStartElapsedRealtimeMilliseconds: processStart, bootMarker: 'boot-1', intentOrigin };
    },
    async close() { lockScreen?.stop(); scheduling.stop(); lifecycle.stop(); await capture.stop(); auth.stop(); native.clear(); },
  };
}

it.each(['full','unavailable','error'] as const)('does not confirm a failed link append (%s) after receiver restart',async status=>{
  const h=ingressHarness();
  try {
    await h.runtime.start();
    await h.ready();
    if(status==='error') h.appendEvent.mockRejectedValueOnce(Error('lost reply'));
    else h.appendEvent.mockResolvedValueOnce({status});
    const post=vi.fn(async()=>({status:'response',statusCode:200,contentType:'application/json',
      body:JSON.stringify({assignmentId:uuid(9),nfcTagId:uuid(10),
        subject:{type:'work',target:{targetType:'customer',targetId:uuid(11)}}})} as const));
    const values=new Map<string,string>();
    const open=()=>new SunLinkReceiver(new URL('https://api.example.test'),{post},{
      read:async key=>values.get(key)??null,write:async(key,value)=>{values.set(key,value);},
    },()=>Date.parse('2026-10-14T10:00:01.000Z')).open(link,h.capture.linkSession(),notice);
    const notice=vi.fn();
    await open(); await open();
    expect(h.capture.getState().status).not.toBe('scanning');
    if(status==='error') expect(notice.mock.calls).toEqual([['unknown'],['unknown']]);
    else expect(notice).toHaveBeenCalledExactlyOnceWith(status==='full'?'not_saved':'unknown');
    expect(h.appendEvent).toHaveBeenCalledOnce();
    expect(h.sent).toHaveLength(0);
  } finally {await h.close();}
});

it('does not publish an uncertain link append to a stopped runtime',async()=>{
  const h=ingressHarness();
  let stopped:Promise<void>|undefined;
  try {
    await h.runtime.start();
    await h.ready();
    const seen:string[]=[];
    const unsubscribe=h.capture.subscribe(()=>seen.push(h.capture.getState().status));
    h.appendEvent.mockImplementationOnce(async()=>{
      stopped=h.capture.stop();
      throw Error('interrupted');
    });
    const card={assignmentId:uuid(9),nfcTagId:uuid(10),customerId:uuid(11)};
    await expect(h.capture.linkSession()!.capture(card,proof,'2026-10-14T10:00:01.000Z')).rejects.toThrow();
    await stopped;
    unsubscribe();
    expect(seen).not.toContain('protected_pending');
  } finally {await h.close();}
});

// VORPRUEFUNG T-181 F1
it('T181 F1 retains a saved tap across receiver restart after many unrelated notices', async () => {
  const h = ingressHarness();
  const values = new Map<string,string>();
  const store = {
    read: async (key:string) => values.get(key) ?? null,
    write: async (key:string, value:string) => { values.set(key,value); },
  };
  let now = Date.parse('2026-10-14T10:00:01.000Z');
  const post = vi.fn(async (_url:URL, body:string) => ({
    status:'response', statusCode:JSON.parse(body).sunProof.c === proof.c ? 200 : 404,
    contentType:'application/json', body:JSON.stringify({assignmentId:uuid(9),nfcTagId:uuid(10),
      subject:{type:'work',target:{targetType:'customer',targetId:uuid(11)}}}),
  } as const));
  const receiver = () => new SunLinkReceiver(new URL('https://api.example.test'),{post},store,()=>now);
  try {
    await h.runtime.start();
    await h.ready();
    const first = receiver(), notice = vi.fn();
    await first.open(link,h.capture.linkSession(),notice);
    await vi.waitFor(() => expect(h.sent).toHaveLength(1));
    for (let i=0; i<120; i++) {
      now += 1000;
      const other = link.replace(proof.e,i.toString(16).toUpperCase().padStart(32,'0')).replace(proof.c, i.toString(16).toUpperCase().padStart(16,'0'));
      await first.open(other,h.capture.linkSession(),notice);
      expect(notice).toHaveBeenLastCalledWith('unassigned');
    }
    expect(h.appendEvent).toHaveBeenCalledOnce();
    await receiver().open(link,h.capture.linkSession(),notice);
    if (h.appendEvent.mock.calls.length > 1) {
      await vi.waitFor(() => expect(h.sent).toHaveLength(2));
      console.log('T181 F1 synthetic transport',h.sent.map(c=>[c.workEvent.id,c.workEvent.occurredAt,Reflect.get(c,'sunProof')?.c===proof.c]));
    }
    expect(h.appendEvent).toHaveBeenCalledOnce();
    expect(notice).toHaveBeenLastCalledWith('duplicate');
  } finally { await h.close(); }
});

it('T181 stale link returns unknown once capture has stopped',async()=>{
  const h=ingressHarness();
  try {
    await h.runtime.start(); await h.ready();
    const session=h.capture.linkSession()!;
    await h.capture.stop();
    expect(await session.readAgain()).toBe('unknown');
    expect(h.readerScan).not.toHaveBeenCalled();
  } finally {await h.close();}
});

it('T181 manual scan cannot replace the waiting hands-free reader',async()=>{
  let end!:()=>void;
  const h=ingressHarness(false,{listen:async()=>new Promise<void>(resolve=>{end=resolve;})});
  try {
    await h.runtime.start(); await h.ready();
    const reading=h.capture.listenForCards(()=>true);
    await h.capture.scan();
    end(); await reading;
    expect(h.capture.getState()).toMatchObject({status:'ready',outcome:null});
    expect(h.readerScan).not.toHaveBeenCalled();
  } finally {await h.close();}
});
