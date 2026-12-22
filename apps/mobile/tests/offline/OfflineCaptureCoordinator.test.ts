import { proof } from '../nfc/sunFixture';
import { MobileBranding } from '../../src/branding/MobileBranding';
import { brandResponse, sampleBrand } from '../support/brandingFixture';
import {encodeRestoreEvidenceV1,encodeRestoreEvidenceV2,type RestoreEvidenceCommandV1,type RestoreEvidenceCommandV2} from '@taptime/offline-sync-contract';
import { MobileWorkCoordinator } from '../../src/work/MobileWorkCoordinator';
import {LockScreenCoordinator,ownLockScreenState} from '../../src/lockScreen/LockScreenCoordinator';
import {nativeAuthorityHarness} from '../lockScreen/nativeAuthorityHarness';
import type {MobileOwnTimeQueryResponse} from '@taptime/mobile-work-contract';
import type {OfflineCanonicalDecision,OfflineLifecycleEventCommandV3} from '@taptime/offline-sync-contract';
import {OfflineActiveCapture} from '../../src/work/OfflineActiveCapture';
import { OFFLINE_LOCAL_SCHEMA_VERSION_V12 } from '../../src/offline/OfflineCaptureDatabase';
import { legacyOfflineSchemas } from '../support/LegacyOfflineSchemas';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfflineAccountStorage } from '../../src/offline/OfflineAccountStorage';
import { DefaultProductMobileRuntime, type ProductSessionRuntimeOwner, type ProductAdministrationRuntimeOwner } from '../../src/runtime/DefaultProductMobileRuntime';
import type { ProductServerTransport } from '../../src/transport/contracts';
import { decodeBase64Url32 } from '../../src/offline/encoding';
vi.mock('expo-secure-store', () => ({ WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device' }));
vi.mock('expo-crypto', () => ({ getRandomBytesAsync: vi.fn() }));
import { NodeSqliteOfflineConnection } from '../support/NodeSqliteOfflineConnection';
import { OfflineLifecycleClient } from '../../src/offline/OfflineLifecycleClient';
import { mobileLookupHmac, mobileManifestDigestV3, mobileSha256Hex } from '../../src/offline/MobileLookupHmac';
import { describe, expect, it, vi } from 'vitest';
import {
  createCanonicalNfcUidPayload,
  createTimestamp,
  type NfcScanCaptureResult,
} from '@taptime/core';
import type {
  InternalOfflineRestorationSnapshot,
  MobileSessionState,
  ProductSessionContext,
} from '../../src/auth/contracts';
import type { Discovery, NfcCaptureLifecyclePort } from '../../src/nfc/RnNfcScanAdapter';
import type { ProductScanSessionSnapshot, ProductScanState } from '../../src/scan/contracts';
import type { LifecycleEvidenceOutbox } from '../../src/scan/LifecycleEvidenceOutbox';
import { ScanFeedbackCoordinator } from '../../src/feedback/ScanFeedbackCoordinator';
import { AndroidMonotonicClock } from '../../src/offline/AndroidMonotonicClock';
import {
  OfflineCaptureCoordinator,
  type OfflineCaptureSessionReader,
} from '../../src/offline/OfflineCaptureCoordinator';
import { OfflineCaptureDatabase, OFFLINE_SCHEMA_V4, OFFLINE_SCHEMA_V5 } from '../../src/offline/OfflineCaptureDatabase';
import { OfflineCaptureLeaseClient, type OfflineCaptureLeaseApiPort } from '../../src/offline/OfflineCaptureLeaseClient';
import { OfflineInstallationIdentityStore } from '../../src/offline/OfflineInstallationIdentityStore';
import {
  OfflineSyncScheduler,
  OFFLINE_ARCHIVE_POLL_MILLISECONDS,
  type OfflineSyncSchedulerState,
} from '../../src/offline/OfflineSyncScheduler';
import { encodeBase64Url } from '../../src/offline/encoding';
import { MemoryOfflineDatabase } from '../support/MemoryOfflinePlatform';

const ids = {
  user: '10000000-0000-4000-8000-000000000001',
  organization: '20000000-0000-4000-8000-000000000001',
  membership: '30000000-0000-4000-8000-000000000001',
  command: '40000000-0000-4000-8000-000000000001',
  event: '50000000-0000-4000-8000-000000000001',
  receipt: '60000000-0000-4000-8000-000000000001',
  lease: '70000000-0000-4000-8000-000000000001',
  installation: '80000000-0000-4000-8000-000000000001',
  identity: '90000000-0000-4000-8000-000000000001',
  item: 'a0000000-0000-4000-8000-000000000001',
  assignment: 'b0000000-0000-4000-8000-000000000001',
  tag: 'c0000000-0000-4000-8000-000000000001',
  customer: 'd0000000-0000-4000-8000-000000000001',
} as const;

const session: ProductSessionContext = {
  userId: ids.user,
  organizationId: ids.organization,
  membershipId: ids.membership,
  nfcSetupAvailable: false, role: 'employee',
};
const snapshot: ProductScanSessionSnapshot = { generation: 1, session };
const binding = encodeBase64Url(new Uint8Array(32).fill(6));


describe('T140 confirmed baseline and RAM projection with the real queue',()=>{
  const target={targetType:'customer' as const,targetId:ids.customer};
  const idle={activeRecord:null,records:[],nextCursor:null,windowStartedAt:'2026-07-01T00:00:00.000Z',windowEndedAt:'2026-08-01T00:00:00.000Z'};
  async function confirm(h:Awaited<ReturnType<typeof accountHarness>>,value:import('@taptime/mobile-work-contract').MobileOwnTimeQueryResponse=idle){
    await h.coordinator.confirmOwnTime(session,value,h.coordinator.ownTimeReadFence(),h.now());
  }
  it.each([true,false])('keeps the selected mode in the original across restart and switch-off (offline=%s)', async offline => {
    const enabled = {...session,workModeEnabled:true};
    const h = await accountHarness(false,true);
    try {
      h.change(enabled);
      await vi.waitFor(async()=>expect(await h.coordinator.readOfflineManualTargets()).toMatchObject({workModeEnabled:true}));
      await confirm(h);
      h.mode='unconfirmed';
      if (offline) {
        h.suspend();
        await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      }
      expect(await h.coordinator.captureManual(target,'online')).toMatchObject({status:'saved'});
      await h.scheduler().whenIdle();
      const original = (await h.database().readOwnTimeEvidence())[0]!.command;
      expect(original).toMatchObject({provenanceVersion:4,workEvent:{workMode:'online'}});
      expect(h.coordinator.getOwnTimeDisplay().activeRecord).toMatchObject({provisionalWorkMode:'online'});
      await h.coordinator.stop();
      h.suspend();
      await h.coordinator.start();
      await vi.waitFor(async()=>expect(await h.coordinator.readOfflineManualTargets()).toMatchObject({workModeEnabled:true}));
      expect(JSON.stringify((await h.database().readOwnTimeEvidence())[0]!.command)).toBe(JSON.stringify(original));
      h.change({...session,workModeEnabled:false});
      h.advance();
      await vi.waitFor(async()=> {
        expect((await h.coordinator.readOfflineManualTargets())).toMatchObject({status:'ready'});
        expect((await h.database().readActiveCaptureContext())?.workModeEnabled).toBeUndefined();
      });
      h.mode='v5_rollback';
      h.advance();
      await h.scheduler().trigger('manual');
      await h.scheduler().whenIdle();
      expect(h.rollbackRequests).toContainEqual({path:'/v5/lifecycle-events/offline',body:JSON.stringify(original)});
      expect((await h.database().readOwnTimeEvidence()).map(row=>row.command)).toEqual([original]);
      h.mode='archived';
      h.advance();
      await h.scheduler().trigger('manual');
      await h.scheduler().whenIdle();
      expect(h.sent).toContainEqual(original);
      expect(await h.database().queueCount()).toBe(0);
    } finally {await h.close();}
  });

  it.each([false,true])('routes versioned restore offers in device order through exact archive acknowledgement (mixed=%s)', async mixed => {
    const h = await accountHarness(false,true);
    try {
      h.change({...session,workModeEnabled:true});
      await vi.waitFor(async()=>expect(await h.coordinator.readOfflineManualTargets()).toMatchObject({workModeEnabled:true}));
      h.suspend();
      await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      const db = h.database();
      if (mixed) await h.coordinator.captureBreak();
      await h.coordinator.captureManual(target,'online');
      if (mixed) await h.coordinator.captureManual(target);
      const originals = (await db.readOwnTimeEvidence()).map(row=>row.command);
      expect(originals.map(c=>c.provenanceVersion)).toEqual(mixed ? [3,4,3] : [4]);
      const owner=await db.readOwner();
      expect(await db.observeRestore(owner!, ids.lease)).toBe(true);
      let archived=false;
      const client = new OfflineLifecycleClient(new URL('https://test.invalid'), {
        async post(url, body) {
          const envelope: RestoreEvidenceCommandV1 | RestoreEvidenceCommandV2 = JSON.parse(body);
          const {evidence}=envelope;
          const version=evidence.provenanceVersion===4 ? 2 : 1;
          expect(envelope.contractVersion).toBe(version);
          expect(url.pathname).toBe(`/v${version}/restore-recovery/evidence`);
          expect(evidence).toEqual(originals[evidence.deviceSequence-1]);
          const bytes=envelope.contractVersion===2 ? encodeRestoreEvidenceV2(envelope) : encodeRestoreEvidenceV1(envelope);
          return {status:'response',statusCode:200,contentType:'application/json',body:JSON.stringify({
            status:'recovery_pending',operationId:envelope.operationId,evidenceId:evidence.workEvent.id,
            workEventId:evidence.workEvent.id,receiptId:evidence.receipt.id,deviceSequence:evidence.deviceSequence,
            evidenceDigest:mobileSha256Hex(bytes),reason:'origin_lost',idempotentRetry:archived,
            archiveStatus:archived?'offsite_archived':'archive_pending',
          })};
        },
      });
      for (const proof of [false,true]) {
        archived=proof;
        for (const original of originals) {
          const delivery=await db.readRestoreDelivery(proof);
          expect(delivery?.command.evidence).toEqual(original);
          const receipt=await client.offerEvidence(delivery!.command);
          if (receipt.status!=='recovery_pending') throw Error('Missing recovery receipt');
          if (proof) await expect(db.acceptRestore(delivery!,{...receipt,evidenceDigest:'0'.repeat(64)})).rejects.toThrow();
          await db.acceptRestore(delivery!,receipt);
        }
        expect(await db.readRestoreReviews()).toHaveLength(proof ? 0 : originals.length);
        expect(await db.readOwnerReleaseBlock()).toBe(proof ? null : 'archive_pending');
      }
    } finally {await h.close();}
  });
  it('T-172 uses the actual scheduler activity and drops pending feedback on logout', async () => {
    const h = await accountHarness();
    const gate = deferred<void>();
    try {
      const presenter = h.coordinator.presentation;
      h.coordinator.observeNetwork(true);
      h.ingestGate = gate.promise;
      await h.coordinator.captureManual(target);
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      expect(presenter.getState()).toMatchObject({waiting:1,canSend:false,recognized:true});
      gate.resolve();
      await h.scheduler().whenIdle();
      expect(presenter.getState()).toMatchObject({waiting:0,canSend:true,moment:{title:'Zeit läuft'}});
      h.coordinator.observeNetwork(false);
      const trigger = vi.spyOn(h.scheduler(),'trigger');
      await h.coordinator.retry();
      expect(trigger).not.toHaveBeenCalledWith('manual');
      h.logout();
      expect(presenter.getState()).toMatchObject({waiting:null,moment:null,recognized:false,canSend:false});
    } finally { gate.resolve(); await h.close(); }
  });

  it('Abnahme LK-6: replays start, pause, resume and stop in capture order, retaining only the confirmed idle baseline',async()=>{
    const h=await accountHarness(false,true);
    try{
      await confirm(h);h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      const base=await h.database().readConfirmedOwnTime(session);
      const start=await h.coordinator.captureManual(target);
      expect(start.status).toBe('saved');expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({known:true,pending:true,activeRecord:{status:'started',targetId:ids.customer}});
      h.tick();await h.coordinator.captureBreak();expect(h.coordinator.getOwnTimeDisplay().activeRecord?.breakStartedAt).toBe(h.now());
      h.tick();await h.coordinator.captureBreak();expect(h.coordinator.getOwnTimeDisplay().activeRecord?.breakStartedAt).toBeNull();
      h.tick();await h.coordinator.captureManual(target);
      expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({activeRecord:null,records:[{status:'stopped',stoppedAt:h.now()}],pending:true});
      expect([...h.coordinator.getOwnTimeDisplay().decisions.values()]).toEqual(['time_entry_started','break_started','break_stopped','time_entry_stopped']);
      expect(await h.database().readConfirmedOwnTime(session)).toEqual(base);
      expect(await h.database().queueCount()).toBe(4);expect(h.sent).toEqual([]);
    }finally{await h.close();}
  });
  it('Abnahme LK-6: after an offline restart the returning session automatically sends each saved tap once in order', async () => {
    const h = await accountHarness();
    try {
      await confirm(h);
      h.suspend();
      await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('offline_ready'));
      const start = await h.coordinator.captureManual(target);
      h.tick();
      h.elapseMonotonic(10_000);
      const stop = await h.coordinator.captureManual(target);
      if (start.status !== 'saved' || stop.status !== 'saved') throw new Error('Both taps must be saved offline');
      const originalIds = [start.workEventId, stop.workEventId];
      expect(h.sent).toEqual([]);
      await h.coordinator.stop();
      await h.coordinator.start();
      await vi.waitFor(async () => expect(await h.database().queueCount()).toBe(originalIds.length));
      h.change(session);
      await vi.waitFor(async () => expect(await h.database().queueCount()).toBe(0));
      h.coordinator.triggerNetworkHint();
      await h.scheduler().whenIdle();
      expect(h.sent.map(command => command.workEvent.id)).toEqual(originalIds);
      expect(h.sent.map(command => command.deviceSequence)).toEqual([1, 2]);
    } finally { await h.close(); }
  });

  it.each([true,false])('offline restart with a persisted baseline=%s never guesses idle',async(persisted)=>{
    const h=await accountHarness();
    try{
      if(persisted)await confirm(h);h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      await h.coordinator.captureManual(target);await h.coordinator.stop();await h.coordinator.start();
      await vi.waitFor(()=>expect(h.coordinator.getOwnTimeDisplay().known).toBe(persisted));
      if(persisted)expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({pending:true,activeRecord:{targetId:ids.customer,status:'started'}});
      else expect(h.coordinator.getOwnTimeDisplay().activeRecord).toBeNull();
    }finally{await h.close();}
  });
  it('Abnahme LK-6: TL: process restart offline in production order (session still initializing) keeps the persisted baseline',async()=>{
    const h=await accountHarness();
    try{
      await confirm(h);h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      await h.coordinator.captureManual(target);
      expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({known:true,pending:true});
      await h.coordinator.stop();
      h.initializing(true);await h.coordinator.start();
      h.initializing(false);
      await vi.waitFor(()=>expect(['offline_ready','saved_locally']).toContain(h.coordinator.getState().status));
      expect(await h.database().readConfirmedOwnTime(session)).not.toBeNull();
      await vi.waitFor(()=>expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({known:true,pending:true,activeRecord:{targetId:ids.customer,status:'started'}}),{timeout:3000});
    }finally{await h.close();}
  });
  it('T139 cold NFC ingress without network uses the persisted baseline and keeps the real capture chain',async()=>{
    const h=await accountHarness();
    try{
      h.change({...session,workModeEnabled:true});
      await vi.waitFor(async()=>expect(await h.coordinator.readOfflineManualTargets()).toMatchObject({workModeEnabled:true}));
      await confirm(h);await h.coordinator.stop();h.suspend();h.initializing(true);await h.coordinator.start();
      h.coordinator.bindNativeNfcIngressRuntimeStart();h.initializing(false);
      await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      const authority=await h.coordinator.captureNativeNfcIngressAuthority({bootMarker:'boot-1',intentOrigin:'process_start_intent',processStartElapsedRealtimeMilliseconds:0,elapsedRealtimeMilliseconds:1});
      expect(authority).not.toBeNull();
      await h.coordinator.scanNativeNfcIngress();
      expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({known:true,pending:true,activeRecord:{targetId:ids.customer,startedVia:'nfc',provisionalWorkMode:'onsite'}});
      expect((await h.database().readOwnTimeEvidence())[0]?.command.provenanceVersion).toBe(3);
      expect(await h.database().queueCount()).toBe(1);expect(h.sent).toEqual([]);
    }finally{await h.close();}
  });
  it.each([
    {status:'initializing'}, {status:'signing_in'}, {status:'context_unavailable'},
    {status:'recovery_required',reason:'token_persistence'},
    {status:'runtime_unavailable',reason:'runtime_start_failed'},
    ...(['not_signed_in','invalid_credentials','sign_in_unavailable','rate_limited'] as const)
      .map(reason=>({status:'unauthenticated' as const,reason})),
  ] satisfies MobileSessionState[])('TL: transient session $status retains the persisted baseline',async(state)=>{
    const h=await accountHarness();
    try{
      await confirm(h);const base=await h.database().readConfirmedOwnTime(session);expect(base).not.toBeNull();
      h.setSessionState(state);
      await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('inactive'));
      expect(h.coordinator.getOwnTimeDisplay().known).toBe(false);
      expect(await h.database().readConfirmedOwnTime(session)).toEqual(base);
    }finally{await h.close();}
  });
  it('TL: rejected session authority still removes the persisted baseline',async()=>{
    const h=await accountHarness();
    try{
      await confirm(h);h.setSessionState({status:'unauthenticated',reason:'authority_rejected'});
      await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('inactive'));
      expect(await h.database().readConfirmedOwnTime(session)).toBeNull();
    }finally{await h.close();}
  });
  function workReader(h:Awaited<ReturnType<typeof accountHarness>>,read=async()=>({status:'ready' as const,ownTime:idle,targets:{targets:[],nextCursor:null}})){
    return new MobileWorkCoordinator(h.reader,{
      read,readOwnTimePage:async()=>({status:'unavailable'}),triggerManual:async()=>({status:'unavailable'}),
    },h.coordinator);
  }
  it.each([5000,4*60*1000])('TL P1-2: an idle server read with the device clock %s ms behind supports offline capture',async(behind)=>{
    const h=await accountHarness();const work=workReader(h);
    vi.useFakeTimers({toFake:['Date']});h.setClockSkew(-behind);h.elapseMonotonic(250);
    vi.setSystemTime(new Date(h.now()));
    try{
      await work.refresh();
      const context=await h.database().readActiveCaptureContext();
      expect(await h.database().readConfirmedOwnTime(session)).toMatchObject({confirmedAt:new Date(Date.parse(context!.issuedAt)+250).toISOString()});
      h.elapseMonotonic(250);await work.refresh();
      expect(await h.database().readConfirmedOwnTime(session)).toMatchObject({confirmedAt:new Date(Date.parse(context!.issuedAt)+500).toISOString()});
      h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      expect(await h.coordinator.captureManual(target)).toMatchObject({status:'saved'});
      expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({known:true,pending:true,activeRecord:{targetId:ids.customer}});
    }finally{work.stop();vi.useRealTimers();await h.close();}
  });
  it('TL P1-2: an ahead device clock cannot carry an earlier read across a newer grant',async()=>{
    const h=await accountHarness();const response=deferred<void>();const started=deferred<void>();
    const work=workReader(h,async()=>{started.resolve();await response.promise;return {status:'ready',ownTime:idle,targets:{targets:[],nextCursor:null}};});
    vi.useFakeTimers({toFake:['Date']});h.setClockSkew(4*60*1000);vi.setSystemTime(new Date(h.now()));
    try{
      const reading=work.refresh();await started.promise;
      h.tick(1000);h.renewLeaseClock=true;const oldLease=(await h.database().readActiveCaptureContext())!.leaseId;
      h.coordinator.triggerForeground();
      await vi.waitFor(async()=>expect((await h.database().readActiveCaptureContext())!.leaseId).not.toBe(oldLease));
      response.resolve();await reading;
      h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      expect(await h.coordinator.captureManual(target)).toMatchObject({status:'saved'});
      expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({known:false,activeRecord:null});
    }finally{response.resolve();work.stop();vi.useRealTimers();await h.close();}
  });
  it.each([-60*60*1000,60*60*1000])('TL P1-2: %s ms of clock drift has no valid grant, persisted baseline or clock',async(skew)=>{
    const h=await accountHarness();const work=workReader(h);
    vi.useFakeTimers({toFake:['Date']});h.setClockSkew(skew);vi.setSystemTime(new Date(h.now()));
    try{
      await work.refresh();
      expect(await h.database().readConfirmedOwnTime(session)).toBeNull();
      h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('inactive'));
      expect(await h.coordinator.captureManual(target)).toMatchObject({status:'unavailable'});
      expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({known:false,activeRecord:null});
    }finally{work.stop();vi.useRealTimers();await h.close();}
  });
  it('TL P1-2: a grant becoming valid during the server read cannot supply its start timestamp',async()=>{
    const h=await accountHarness();h.setClockSkew(60*60*1000);
    const work=workReader(h,async()=>{h.setClockSkew(0);return {status:'ready',ownTime:idle,targets:{targets:[],nextCursor:null}};});
    try{
      await work.refresh();expect(work.getState().status).toBe('ready');
      expect(await h.database().readConfirmedOwnTime(session)).toBeNull();
      expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({known:false,activeRecord:null});
    }finally{work.stop();await h.close();}
  });
  it.each(['userId','membershipId','organizationId'] as const)('changing %s discards the former owner baseline even when queue evidence blocks switching',async(field)=>{
    const h=await accountHarness();
    try{
      await confirm(h);h.mode='unconfirmed';await h.coordinator.captureManual(target);await h.scheduler().whenIdle();
      const previous=h.database();h.change({...session,[field]:ids.event});
      expect(h.coordinator.getOwnTimeDisplay().known).toBe(false);
      await vi.waitFor(async()=>expect(await previous.readConfirmedOwnTime(session)).toBeNull());
      expect(h.coordinator.getOwnTimeDisplay().activeRecord).toBeNull();
    }finally{await h.close();}
  });
  it('Abnahme DS-5: logout removes the baseline, while stopping the process alone retains it',async()=>{
    const h=await accountHarness();
    try{
      await confirm(h);expect(await h.database().readConfirmedOwnTime(session)).not.toBeNull();
      h.logout();expect(h.coordinator.getOwnTimeDisplay().known).toBe(false);
      await vi.waitFor(async()=>expect(await h.database().readConfirmedOwnTime(session)).toBeNull());
    }finally{await h.close();}
  });
  it.each(['restart','backwards'])('T150 does not reuse an unverifiable clock to start a customer after %s', async mode => {
    const h = await accountHarness();
    try {
      const lease = (await h.database().readActiveCaptureContext())!;
      if (mode === 'restart') {
        vi.spyOn(h.database(),'readActiveCaptureContext').mockResolvedValue({...lease,activationBootMarker:'previous-boot'});
      } else h.elapseMonotonic(-1);
      expect(await h.coordinator.captureManual(target)).toMatchObject({status:'unavailable'});
      expect(await h.database().queueCount()).toBe(0);
    } finally { await h.close(); }
  });

  it('T150 refuses an expired manual start even when the offline view remained open', async () => {
    const h = await accountHarness();
    try {
      await confirm(h);
      const lease = (await h.database().readActiveCaptureContext())!;
      const open = {status:'ready',validUntil:Date.parse(lease.expiresAt)};
      expect(await h.coordinator.readOfflineManualTargets()).toMatchObject(open);
      h.suspend();
      await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('offline_ready'));
      expect(await h.coordinator.readOfflineManualTargets()).toMatchObject(open);
      const elapsed = Date.parse(lease.expiresAt)-Date.parse(lease.issuedAt);
      h.tick(elapsed);
      h.elapseMonotonic(elapsed);
      expect(await h.coordinator.captureManual(target)).toMatchObject({status:'unavailable'});
      expect(await h.database().queueCount()).toBe(0);
      expect(await h.coordinator.readOfflineManualTargets()).toEqual({status:'protected'});
    } finally { await h.close(); }
  });

  it('an expired grant and a baseline older than the grant both suppress the provisional clock',async()=>{
    const h=await accountHarness();
    try{
      await h.coordinator.confirmOwnTime(session,idle,h.coordinator.ownTimeReadFence(),'2026-07-18T09:59:59.000Z');
      expect(h.coordinator.getOwnTimeDisplay().known).toBe(false);
      await confirm(h);h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      await h.coordinator.captureManual(target);h.tick(13*60*60*1000);
      await h.coordinator.stop();await h.coordinator.start();
      expect(h.coordinator.getOwnTimeDisplay().known).toBe(false);expect(h.coordinator.getOwnTimeDisplay().activeRecord).toBeNull();
    }finally{await h.close();}
  });
  it.each(['same','different','review_pending'])('server reconciliation %s removes prediction or reports divergence',async(mode)=>{
    const h=await accountHarness();
    try{
      await confirm(h);h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      await h.coordinator.captureManual(target);const predicted=h.coordinator.getOwnTimeDisplay().activeRecord!;
      h.mode=mode==='review_pending'?'review_pending':'archived';h.tick();h.renewLeaseClock=true;h.change(session);
      await vi.waitFor(async()=>expect(await h.database().queueCount()).toBe(0));await h.scheduler().whenIdle();
      // The persisted old baseline is invalidated atomically with the receipt.
      expect(await h.database().readConfirmedOwnTime(session)).toBeNull();
      if(mode==='review_pending'){
        expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({known:false,activeRecord:null,notice:expect.stringContaining('Prüfung')});return;
      }
      const active=mode==='same'?{...predicted,timeRecordId:ids.event,calendar:{asOf:h.now(),workDurationSeconds:0,breakDurationSeconds:0,breakIntervals:[]}}:null;
      await confirm(h,{...idle,activeRecord:active} as import('@taptime/mobile-work-contract').MobileOwnTimeQueryResponse);
      expect(h.coordinator.getOwnTimeDisplay().pending).toBe(false);
      if(mode==='same')expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({activeRecord:{timeRecordId:ids.event},notice:null});
      else expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({activeRecord:null,notice:expect.stringContaining('Server')});
    }finally{await h.close();}
  });
  it('stopping during a provisional pause enqueues pause end then stop without awaiting the network',async()=>{
    const h=await accountHarness(false,true);const controls=new OfflineActiveCapture(h.coordinator);controls.start();
    try{
      await confirm(h);h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      await h.coordinator.captureManual(target);h.tick();await h.coordinator.captureBreak();h.tick();
      await controls.stop(h.coordinator.getOwnTimeDisplay().activeRecord!);
      expect([...h.coordinator.getOwnTimeDisplay().decisions.values()]).toEqual(['time_entry_started','break_started','break_stopped','time_entry_stopped']);
      expect(h.coordinator.getOwnTimeDisplay().activeRecord).toBeNull();expect(await h.database().queueCount()).toBe(4);
    }finally{controls.dispose();await h.close();}
  });
  it.each([1_000,60_000])('T179 shows the same paired result in the moment and history after %i ms',async delay=>{
    const h=await accountHarness(false,true);
    const controls=activeControls(h.coordinator);
    try {
      await confirm(h);
      h.suspend();
      await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      await h.coordinator.captureManual(target);
      h.tick(60_000); h.elapseMonotonic(60_000);
      await h.coordinator.captureBreak();
      h.tick(delay); h.elapseMonotonic(delay);
      await controls.stop(h.coordinator.getOwnTimeDisplay().activeRecord!);
      const duplicate = delay === 1_000;
      expect(h.coordinator.presentation.getState().moment?.outcome).toBe(duplicate ? 'duplicate_scan_ignored' : 'time_entry_stopped');
      expect(controls.getState().feedback).toContain(duplicate ? 'Doppelte Erfassung' : 'Pausenende gespeichert');
    } finally {controls.dispose(); await h.close();}
  });

  it('archive completion preserves a newer confirmed baseline',async()=>{
    const h=await accountHarness();
    try{
      await confirm(h);h.mode='unarchived';await h.coordinator.captureManual(target);await h.scheduler().whenIdle();
      expect(await h.database().readConfirmedOwnTime(session)).toBeNull();
      await confirm(h);const saved=await h.database().readConfirmedOwnTime(session);expect(saved).not.toBeNull();
      h.mode='archived';h.advance();await h.scheduler().trigger('manual');await h.scheduler().whenIdle();
      expect(await h.database().readConfirmedOwnTime(session)).toEqual(saved);
    }finally{await h.close();}
  });
  it('a server read started before another capture cannot replace or persist the new provisional state',async()=>{
    const h=await accountHarness();
    try{
      await confirm(h);const fence=h.coordinator.ownTimeReadFence();h.mode='unconfirmed';await h.coordinator.captureManual(target);
      await h.coordinator.confirmOwnTime(session,idle,fence,h.now());
      expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({pending:true,activeRecord:{status:'started'}});
      expect(await h.database().readConfirmedOwnTime(session)).toMatchObject({activeTimeId:null});
    }finally{await h.close();}
  });
});

describe('T143 online capture restores native authority',()=>{
  const target={targetType:'customer' as const,targetId:ids.customer,displayName:'Kunde'};
  async function integrated(platform:'ios'|'android',confirmation=true){
    let record:MobileOwnTimeQueryResponse['activeRecord']=null;
    // HTTP fixtures describe the server's accepted transitions; queue, acknowledgements,
    // preview replay and all three coordinating owners are production code.
    const change=(action:'start'|'pause'|'resume'|'stop',at:string)=>{
      if(action==='start')record={...t107ActiveRecord,startedAt:at};
      else if(!record)throw Error('No active fixture');
      else record={...record,breakStartedAt:action==='pause'?at:null,
        ...(action==='stop'?{status:'stopped',stoppedAt:at,stoppedVia:'manual'}:{})};
    };
    const h=await accountHarness(false,true,command=>{
      const action=command.workEvent.subject.type==='break'?(record?.breakStartedAt?'resume':'pause'):record?.status==='started'?'stop':'start';
      change(action,command.workEvent.occurredAt);
      return action==='pause'||action==='resume'
        ?{status:action==='pause'?'break_started':'break_stopped',timeEntryId:ids.event,breakIntervalId:ids.receipt}
        :{status:action==='start'?'time_entry_started':'time_entry_stopped',timeEntryId:ids.event};
    });
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(h.now()));
    const own=():MobileOwnTimeQueryResponse=>{
      const value=record?{...record,calendar:{asOf:h.now(),workDurationSeconds:0,breakDurationSeconds:0,breakIntervals:[]}}:null;
      return {activeRecord:value?.status==='started'?value:null,records:value?.status==='stopped'?[value]:[],nextCursor:null,
        windowStartedAt:'2026-07-01T00:00:00.000Z',windowEndedAt:'2026-08-01T00:00:00.000Z'};
    };
    const n=nativeAuthorityHarness(platform,()=>ownLockScreenState(own()));
    if(!confirmation)vi.spyOn(h.coordinator,'subscribeOwnTimeConfirmationRequests').mockImplementation(()=>()=>{});
    const apiRead=vi.fn(async()=>({status:'ready' as const,ownTime:own(),targets:{targets:[target],nextCursor:null}}));
    let online=true;
    const connectivity={get:async()=>online,subscribe:()=>()=>{}};
    const work=new MobileWorkCoordinator(h.reader,{read:apiRead,
      readOwnTimePage:async()=>({status:'unavailable'}),triggerManual:async()=>({status:'unavailable'})},h.coordinator,connectivity);
    const lock=new LockScreenCoordinator(n.native,h.reader,{executeAuthenticatedRequest:async attempt=>attempt(()=> 'test-access'),refresh:async()=>{}},
      work,h.coordinator,h.coordinator,connectivity,n.app);
    work.lockScreenBoundary=lock;
    work.start();lock.start();await lock.refresh();await work.refresh();await lock.refresh();
    expect(h.coordinator.getOwnTimeDisplay()).toMatchObject({known:true,pending:false});
    n.trace.length=0;h.mode='unarchived';
    return {h,n,work,lock,apiRead,change,own,
      tick:()=>{h.tick();h.elapseMonotonic(10000);vi.setSystemTime(new Date(h.now()));},
      offline:()=>{online=false;h.mode='unconfirmed';},
      close:async()=>{lock.stop();work.stop();await h.close();vi.useRealTimers();},
    };
  }
  async function actionable(t:Awaited<ReturnType<typeof integrated>>,paused=false){
    await t.h.scheduler().whenIdle();
    await vi.waitFor(()=>expect(t.work.getState()).toMatchObject({status:'ready',capturePending:false,submitting:false}));
    // D-146: no extra foreground event/manual refresh may rescue a completed capture.
    await vi.waitFor(()=>expect(t.n.inspect()).toMatchObject({key:true,appBlocked:false,ownCapturePending:false,canSend:true,state:{status:paused?'paused':'running'}}));
  }
  it.each(['card','manual'])('T-172 one announcement and pulse per capture via %s including a stop during a break', async path => {
    const t = await integrated('ios'), {h,work} = t;
    const perform = vi.fn(async (_kind:string) => {});
    const announce = vi.fn();
    const feedback = new ScanFeedbackCoordinator(h.coordinator,{perform},announce);
    feedback.start();
    try {
      if (path === 'card') await h.coordinator.scan();
      else await work.triggerManual(target);
      await actionable(t);
      expect(announce.mock.calls[0]?.[0]).toMatch(/^Zeit läuft · .+/);
      t.tick(); await work.triggerBreak(); await actionable(t,true);
      t.tick(); await work.triggerBreak(); await actionable(t);
      t.tick(); await work.triggerBreak(); await actionable(t,true);
      t.tick(); await work.stopActiveTime();
      await vi.waitFor(() => expect(h.sent).toHaveLength(6));
      await h.scheduler().whenIdle();
      await vi.waitFor(() => expect(announce).toHaveBeenCalledTimes(5));
      expect(announce.mock.calls.map(([text]) => text.split(' · ')[0])).toEqual([
        'Zeit läuft','Pause läuft','Zeit läuft','Pause läuft','Zeit beendet',
      ]);
      expect(announce.mock.calls.at(-1)?.[0]).toContain('0:00 h');
      expect(perform.mock.calls.map(args => args[0])).toEqual([
        'work_started','break_changed','break_changed','break_changed','work_stopped',
      ]);
      h.coordinator.triggerNetworkHint();
      await h.scheduler().whenIdle();
      expect(announce).toHaveBeenCalledTimes(5);
      expect(perform).toHaveBeenCalledTimes(5);
    } finally { feedback.stop(); await t.close(); }
  });

  it.each([['ios',true],['ios',false],['android',true],['android',false]] as const)('%s: foreground start and overlapping confirmation (T140 confirmation=%s)',async(platform,confirmation)=>{
    const t=await integrated(platform,confirmation),{h,n,work,lock,apiRead}=t;
    const response=deferred<void>();let refreshing:Promise<void>|undefined;
    try{
      await work.triggerManual(target);await actionable(t);
      expect(h.sent).toHaveLength(1);expect(await h.coordinator.hasUnconfirmedCapture()).toBe(false);
      // The foreground lease refresh requests a second own-time read (introduced in T140).
      // Hold the lock-screen response while the foreground read is requested; T142 queues it.
      const started=deferred<void>(),read=apiRead.getMockImplementation()!;
      apiRead.mockImplementationOnce(async()=>{const result=await read();started.resolve();await response.promise;return result;});
      const workReads=vi.spyOn(work,'refreshPreservingActive');
      n.trace.length=0;refreshing=lock.refresh();await started.promise;
      h.coordinator.triggerForeground();
      await vi.waitFor(()=>expect(h.bindings.length).toBeGreaterThan(1));
      await h.scheduler().whenIdle();
      if(confirmation){
        await vi.waitFor(()=>expect(workReads.mock.calls.length).toBeGreaterThan(1));
        expect(apiRead).toHaveBeenCalled(); // The confirmation now waits for the shared read.
      }
      response.resolve();await refreshing;
      if(confirmation)await workReads.mock.results[1]!.value;
      expect(n.inspect()).toMatchObject({key:true,appBlocked:false,ownCapturePending:false,canSend:true});
      expect(n.trace).toContain('project');expect(n.trace).toContain('issue:issued');
      expect(h.sent).toHaveLength(1); // Reconciliation never repeats the booking.
    }finally{response.resolve();await refreshing;await t.close();}
  });
  it.each([['ios','app'],['ios','card'],['ios','lock-screen'],['android','app'],['android','card'],['android','lock-screen']] as const)(
    '%s: start, pause, resume, stop and foreground return via %s',async(platform,path)=>{
    const t=await integrated(platform),{h,n,work}=t;
    try{
      if(path==='card')await h.coordinator.scan();else await work.triggerManual(target);
      await actionable(t);expect(h.sent).toHaveLength(1);
      if(path==='lock-screen'){
        n.setAppState('background');
        for(const action of ['pause','resume','stop'] as const){
          t.tick();const oldNonce=n.inspect().nonce;
          const reply=()=>{t.change(action,h.now());return ownLockScreenState(t.own(),n.native.read()?.state)!;};
          expect(await n.tap(action,oldNonce,reply)).toBe(true);
          // D-043: the same old button must never submit a second command.
          expect(await n.tap(action,oldNonce,()=>{throw Error('Stale tap booked');})).toBe(false);
        }
        expect(h.sent).toHaveLength(1);
      }else{
        t.tick();await work.triggerBreak();await actionable(t,true);
        t.tick();await work.triggerBreak();await actionable(t);
        n.setAppState('background');n.setAppState('active');await actionable(t);
        t.tick();if(path==='card')await h.coordinator.scan();else await work.stopActiveTime();
        await h.scheduler().whenIdle();
        expect(h.sent.map(event=>event.workEvent.subject.type)).toEqual(['work','break','break','work']);
      }
      n.setAppState('background');n.setAppState('active');
      await vi.waitFor(()=>expect(work.getState()).toMatchObject({status:'ready',ownTime:{activeRecord:null}}));
      await vi.waitFor(()=>expect(n.inspect()).toMatchObject({key:false,canSend:false}));
    }finally{await t.close();}
  });
  it.each(['ios','android'] as const)('%s: unconfirmed offline capture keeps the native buttons closed',async platform=>{
    const t=await integrated(platform);
    try{
      t.offline();await t.work.triggerManual(target);await t.h.scheduler().whenIdle();
      await vi.waitFor(()=>expect(t.h.coordinator.getOwnTimeDisplay()).toMatchObject({known:true,pending:true,activeRecord:{status:'started'}}));
      expect(t.n.inspect()).toMatchObject({key:false,appBlocked:true,ownCapturePending:true,canSend:false});
      expect(await t.h.coordinator.hasUnconfirmedCapture()).toBe(true);
    }finally{await t.close();}
  });
});

describe('OfflineCaptureCoordinator', () => {
  it('T104b reads the installation ID from the active database context while online',async()=>{
    const h=await accountHarness();
    try {expect(await h.coordinator.lockScreenInstallationId()).toBe(ids.installation);}
    finally {await h.close();}
  });
  it('T104b discards an installation ID read across an account change',async()=>{
    const h=await accountHarness();
    try {
      const read=h.database().readActiveCaptureContext.bind(h.database());
      vi.spyOn(h.database(),'readActiveCaptureContext').mockImplementationOnce(async()=>{
        const context=await read();h.change({...session,userId:ids.event,membershipId:ids.receipt});return context;
      });
      expect(await h.coordinator.lockScreenInstallationId()).toBeNull();
    }finally {await h.close();}
  });
  it.each(['stop','pause'] as const)('T107 allows %s from the confirmed active time under real offline authority',async action=>{
    const h=await accountHarness(false,true);
    const capture=activeControls(h.coordinator);
    try {
      h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      expect(await h.coordinator.hasUnconfirmedCapture()).toBe(false);
      await capture[action](t107ActiveRecord);
      expect(await h.database().queueCount()).toBe(1);
      expect(capture.getState()).toMatchObject({pending:true});
      expect(h.sent).toHaveLength(0);
    }finally{capture.dispose();await h.close();}
  });

  function openReader(h: Awaited<ReturnType<typeof accountHarness>>) {
    let deliver!: Discovery;
    let visible = true;
    const closed = deferred<void>();
    Object.assign(h.lifecycle, { listen: async (callback: Discovery) => {
      deliver = callback;
      await closed.promise;
    } });
    const listening = h.coordinator.listenForCards(() => visible);
    const card = (uid: string) => ({
      status: 'captured' as const, payload: createCanonicalNfcUidPayload(uid), capturedAt: createTimestamp(h.now()),
    });
    const first = card('04AABBCC');
    h.tick(250);
    const second = { ...card('04DDEEFF'), sunProof: proof };
    return {
      first, second, deliver,
      leave: async () => {
        visible = false;
        await h.coordinator.stopListening();
        closed.resolve();
        await listening;
      },
    };
  }

  it.each([
    ['B', { ...session, userId: ids.event, membershipId: ids.receipt }],
    ['another business', { ...session, organizationId: ids.item, membershipId: ids.receipt }],
    ['A again', session],
  ] as const)('never saves the second card for A or %s after signing out during the first write', async (_, next) => {
    const h = await accountHarness();
    const gate = deferred<void>();
    try {
      const reader = openReader(h);
      const old = vi.spyOn(h.database(), 'appendEvent');
      h.sampleGate = gate.promise;
      const saving = reader.deliver(reader.first);
      await vi.waitFor(() => expect(h.sampleWaiting).toBe(true));
      await reader.leave();
      h.logout();
      h.change(next);
      gate.resolve();
      expect(await saving).toBe(false);
      await h.coordinator.refreshOfflineGrant();
      await h.coordinator.waitForCaptureGrant();
      expect(h.coordinator.canReadCard()).toBe(true);
      expect(h.coordinator.cardOwner()).toEqual(next);
      const current = vi.spyOn(h.database(), 'appendEvent');
      const lookup = vi.spyOn(h.database(), 'lookupActiveItem');
      expect(await reader.deliver(reader.second)).toBe(false);
      expect(lookup).not.toHaveBeenCalled();
      expect(current).not.toHaveBeenCalled();
      expect(old).not.toHaveBeenCalled();
      expect(await h.database().queueCount()).toBe(0);
      expect(h.sent).toEqual([]);
    } finally { gate.resolve(); await h.close(); }
  });

  it.each(['stop', 'revoke', 'sign out'] as const)('does not revive a closed reader after %s with unchanged login', async action => {
    const h = await accountHarness();
    try {
      const reader = openReader(h);
      await reader.leave();
      if (action === 'stop') {
        await h.coordinator.stop();
        await h.coordinator.start();
      } else if (action === 'revoke') {
        await h.coordinator.rejectOfflineCapture();
        await h.coordinator.refreshOfflineGrant();
      } else {
        h.mode = 'unarchived';
        await h.coordinator.scan();
        await h.scheduler().whenIdle();
        expect(await h.coordinator.prepareSignOut()).toMatchObject({wait:true});
        await h.coordinator.cancelSignOut();
      }
      expect(h.coordinator.canReadCard()).toBe(true);
      const append = vi.spyOn(h.database(), 'appendEvent');
      expect(await reader.deliver(reader.second)).toBe(false);
      expect(append).not.toHaveBeenCalled();
    } finally { await h.close(); }
  });

  it('checks the live session before lookup even before notification of its loss', async () => {
    const h = await accountHarness();
    try {
      const reader = openReader(h);
      await reader.leave();
      const lookup = vi.spyOn(h.database(),'lookupActiveItem');
      h.initializing(true);
      expect(await reader.deliver(reader.second)).toBe(false);
      expect(lookup).not.toHaveBeenCalled();
      expect(h.coordinator.getState().status).not.toBe('scanning');
    } finally { h.initializing(false); await h.close(); }
  });

  it('revokes an in-flight reader write as soon as sign-out begins, before the owner read resolves', async () => {
    const h = await accountHarness();
    const gate = deferred<void>(), owner = deferred<void>();
    try {
      const reader = openReader(h);
      const append = vi.spyOn(h.database(),'appendEvent');
      h.sampleGate = gate.promise;
      const saving = reader.deliver(reader.first);
      await vi.waitFor(() => expect(h.sampleWaiting).toBe(true));
      await reader.leave();
      const read = h.database().readOwner.bind(h.database());
      vi.spyOn(h.database(), 'readOwner').mockImplementationOnce(async () => { await owner.promise; return read(); });
      const leaving = h.coordinator.prepareSignOut();
      gate.resolve();
      const outcome = await saving;
      owner.resolve();
      await leaving;
      expect(outcome).toBe(false);
      expect(append).not.toHaveBeenCalled();
    } finally { gate.resolve(); owner.resolve(); await h.close(); }
  });

  it.each(['single','continuous'])('rolls back the SQLite write and device sequence if the login ends during insert (%s)', async mode => {
    const h = await accountHarness();
    const reader = openReader(h);
    const run = NodeSqliteOfflineConnection.prototype.runAsync;
    const write = vi.spyOn(NodeSqliteOfflineConnection.prototype, 'runAsync').mockImplementation(
      async function(this: NodeSqliteOfflineConnection, sql, params) {
        const result = await run.call(this, sql, params);
        if (sql.includes('INSERT INTO offline_event_queue')) h.logout();
        return result;
      },
    );
    try {
      await reader.leave();
      if (mode==='single') await h.coordinator.scan();
      else expect(await reader.deliver(reader.first)).toBe(false);
      expect(write.mock.calls.some(([sql]) => sql.includes('INSERT INTO offline_event_queue'))).toBe(true);
      write.mockRestore();
      await h.coordinator.waitForCaptureGrant();
      expect(await h.database().queueCount()).toBe(0);
      h.change(session);
      await h.coordinator.waitForCaptureGrant();
      await h.coordinator.scan();
      await h.scheduler().whenIdle();
      expect(h.sent.map(event=>event.deviceSequence)).toEqual([1]);
    } finally { write.mockRestore(); await h.close(); }
  });

  it('does not ask to repeat an already committed write after a display failure', async () => {
    const h = await accountHarness();
    try {
      const reader = openReader(h);
      await reader.leave();
      const db = h.database();
      const append = db.appendEvent.bind(db);
      vi.spyOn(db,'appendEvent').mockImplementationOnce(async (...args) => {
        const result = await append(...args);
        vi.spyOn(db,'queueCount').mockRejectedValueOnce(new Error('synthetic'));
        return result;
      });
      expect(await reader.deliver(reader.first)).toBe(true);
      expect(h.coordinator.getState().status).toBe('protected_pending');
      expect(await reader.deliver(reader.second)).toBe(false);
      expect(await db.queueCount()).toBe(1);
    } finally { await h.close(); }
  });

  it('stops the closed reader when the server requires an update', async () => {
    const h = await accountHarness();
    try {
      const reader = openReader(h);
      h.mode = 'update_required';
      await reader.leave();
      expect(await reader.deliver(reader.first)).toBe(true);
      await h.scheduler().whenIdle();
      expect(h.coordinator.getState().updateRequired).toBe(true);
      expect(await reader.deliver(reader.second)).toBe(false);
      expect(await h.database().queueCount()).toBe(1);
    } finally { await h.close(); }
  });

  it('retains the original proof and contact time offline after closing, including a review on upload', async () => {
    const h = await accountHarness();
    try {
      h.suspend();
      await h.coordinator.waitForCaptureGrant();
      const reader = openReader(h);
      await reader.leave();
      h.tick();
      expect(await reader.deliver(reader.second)).toBe(true);
      const [row] = await h.database().readOwnTimeEvidence();
      expect(row?.command).toMatchObject({sunProof:proof,workEvent:{occurredAt:reader.second.capturedAt}});
      h.mode = 'review_pending';
      h.change(session);
      await h.coordinator.waitForCaptureGrant();
      await h.scheduler().whenIdle();
      expect(h.sent).toEqual([row!.command]);
      expect(h.coordinator.getState().status).toBe('server_review_pending');
    } finally { await h.close(); }
  });

  it.each([true,false])('reports a completed single Android scan once after leaving (saved=%s)', async saved => {
    const h = await accountHarness();
    const gate = deferred<void>();
    const reportClosedCard = vi.fn();
    Object.assign(h.lifecycle,{reportClosedCard});
    try {
      if (!saved) vi.spyOn(h.database(),'appendEvent').mockResolvedValueOnce({status:'full'});
      h.sampleGate = gate.promise;
      const reading = h.coordinator.scan();
      await vi.waitFor(() => expect(h.sampleWaiting).toBe(true));
      await h.coordinator.cancel();
      await h.coordinator.stopListening();
      expect(reportClosedCard).not.toHaveBeenCalled();
      gate.resolve();
      await reading;
      expect(reportClosedCard).toHaveBeenCalledExactlyOnceWith(saved);
    } finally { gate.resolve(); await h.close(); }
  });

  it('reports the missed single scan when logout revokes the reader before navigation', async () => {
    const h = await accountHarness();
    const gate = deferred<void>();
    const reportClosedCard = vi.fn();
    Object.assign(h.lifecycle,{reportClosedCard});
    try {
      h.sampleGate = gate.promise;
      const reading = h.coordinator.scan();
      await vi.waitFor(() => expect(h.sampleWaiting).toBe(true));
      h.logout();
      gate.resolve();
      await reading;
      expect(reportClosedCard).toHaveBeenCalledExactlyOnceWith(false);
    } finally { gate.resolve(); await h.close(); }
  });

  it('stores the completed single scan after closing the iPhone reader during local processing', async () => {
    const h = await accountHarness();
    const gate = deferred<void>();
    try {
      h.sampleGate = gate.promise;
      const at = h.now();
      const reading = h.coordinator.scan();
      await vi.waitFor(() => expect(h.sampleWaiting).toBe(true));
      await h.coordinator.stopListening();
      h.tick();
      gate.resolve();
      await reading;
      await h.scheduler().whenIdle();
      expect(h.sent.map(event=>event.workEvent.occurredAt)).toEqual([at]);
    } finally { gate.resolve(); await h.close(); }
  });

  it('persists the reader handoff behind a system intent after leaving, in contact order', async () => {
    const h = await accountHarness();
    const gate = deferred<void>(), upload = deferred<void>();
    try {
      h.sampleGate = gate.promise;
      h.ingestGate = upload.promise;
      const at = h.now();
      const intent = h.coordinator.scanNativeNfcIngress();
      await vi.waitFor(() => expect(h.sampleWaiting).toBe(true));
      const reader = openReader(h);
      const saving = reader.deliver(reader.second);
      await reader.leave();
      h.tick();
      gate.resolve();
      await intent;
      expect(await saving).toBe(true);
      const saved = (await h.database().readOwnTimeEvidence()).map(row=>row.command);
      expect(saved).toMatchObject([
        {deviceSequence:1,workEvent:{occurredAt:at,trigger:{nfcTagId:ids.tag}}},
        {deviceSequence:2,workEvent:{occurredAt:reader.second.capturedAt,trigger:{nfcTagId:ids.event}},sunProof:proof},
      ]);
    } finally { gate.resolve(); upload.resolve(); await h.close(); }
  });

  it('rechecks the original login after a system intent while the view is closed', async () => {
    const h = await accountHarness();
    const gate = deferred<void>();
    try {
      const reader = openReader(h);
      h.sampleGate = gate.promise;
      const intent = h.coordinator.scanNativeNfcIngress();
      await vi.waitFor(() => expect(h.sampleWaiting).toBe(true));
      const saving = reader.deliver(reader.second);
      await reader.leave();
      h.change(session);
      gate.resolve();
      await intent;
      expect(await saving).toBe(false);
      expect(await h.database().queueCount()).toBe(0);
    } finally { gate.resolve(); await h.close(); }
  });

  it('keeps the original timestamp through foreground grant renewal and reports a failed append', async () => {
    const h = await accountHarness();
    try {
      const reader = openReader(h);
      await reader.leave();
      h.tick();
      const renewal = h.coordinator.refreshOfflineGrant();
      const saving = reader.deliver(reader.first);
      await renewal;
      expect(await saving).toBe(true);
      await h.scheduler().whenIdle();
      expect(h.sent[0]?.workEvent.occurredAt).toBe(reader.first.capturedAt);
      vi.spyOn(h.database(),'appendEvent').mockResolvedValueOnce({status:'full'});
      expect(await reader.deliver(reader.second)).toBe(false);
      expect(h.sent).toHaveLength(1);
    } finally { await h.close(); }
  });

  it('T179 keeps the reader blocked after a protected write', async () => {
    const h = await accountHarness();
    try {
      const append = vi.spyOn(h.database(),'appendEvent').mockResolvedValueOnce({status:'protected',reason:'corrupt_row'});
      Object.assign(h.lifecycle,{listen:async (deliver:import('../../src/nfc/RnNfcScanAdapter').Discovery) => {
        for (const uid of ['04AABBCC','04DDEEFF']) {
          await deliver({status:'captured',payload:createCanonicalNfcUidPayload(uid),capturedAt:createTimestamp(h.now())});
        }
      }});
      await h.coordinator.listenForCards(()=>true);
      expect(append).toHaveBeenCalledTimes(1);
      expect(await h.database().queueCount()).toBe(0);
    } finally { await h.close(); }
  });

  it.each([false,true])('T179 stores both reader discoveries in SQLite while the first upload waits (overlap=%s)', async overlap => {
    const h = await accountHarness();
    const gate = deferred<void>();
    try {
      h.ingestGate = gate.promise;
      const first = h.now();
      h.tick(250);
      const second = h.now();
      Object.assign(h.lifecycle,{listen:async (deliver:import('../../src/nfc/RnNfcScanAdapter').Discovery) => {
        const saving = deliver({status:'captured',payload:createCanonicalNfcUidPayload('04AABBCC'),capturedAt:createTimestamp(first)});
        if (!overlap) {
          await saving;
          await vi.waitFor(() => expect(h.sent).toHaveLength(1));
        }
        await deliver({status:'captured',payload:createCanonicalNfcUidPayload('04DDEEFF'),capturedAt:createTimestamp(second),sunProof:proof});
      }});
      await h.coordinator.listenForCards(()=>true);
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      const saved = (await h.database().readOwnTimeEvidence()).map(row=>row.command);
      expect(saved).toMatchObject([
        {deviceSequence:1,workEvent:{occurredAt:first,trigger:{nfcTagId:ids.tag}}},
        {deviceSequence:2,workEvent:{occurredAt:second,trigger:{nfcTagId:ids.event}},sunProof:proof},
      ]);
      await h.coordinator.scan();
      expect(await h.database().queueCount()).toBe(saved.length);
      gate.resolve();
      await h.scheduler().whenIdle();
      expect(h.sent).toEqual(saved);
    } finally { gate.resolve(); await h.close(); }
  });

  it.each([false,true])('T179 keeps the time of a paused stop across 20 minutes (restart=%s)', async restart => {
    const h = await accountHarness(false,true);
    const controls = activeControls(h.coordinator);
    try {
      h.suspend();
      await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('offline_ready'));
      const record = {...t107ActiveRecord,breakStartedAt:'2026-07-18T09:00:00Z'};
      const pressed = h.now();
      await Promise.all([controls.stop(record),controls.stop(record)]);
      if (restart) {
        controls.dispose();
        await h.coordinator.stop();
      }
      h.tick(20*60_000);
      h.elapseMonotonic(20*60_000);
      h.mode = 't107_stop_after_pause';
      h.change(session);
      if (restart) await h.coordinator.start();
      await vi.waitFor(() => expect(h.sent.length).toBeGreaterThan(0));
      await h.scheduler().whenIdle();
      expect(h.sent.map(c => [c.workEvent.subject.type,c.workEvent.occurredAt])).toEqual([
        ['break',pressed],['work',pressed],
      ]);
    } finally { controls.dispose(); await h.close(); }
  });

  it.each(['archived','unarchived'])('T179 recovers a lost break response once across restart (%s)', async mode => {
    const h = await accountHarness(false,true,command=>command.workEvent.subject.type==='break'
      ? {status:'break_stopped',timeEntryId:ids.event,breakIntervalId:ids.receipt}
      : {status:'time_entry_stopped',timeEntryId:ids.event});
    try {
      h.mode='lost_reply';
      const pressed=h.now();
      await h.coordinator.preparePausedStop(t107ActiveRecord)();
      await h.scheduler().whenIdle();
      expect(h.sent).toHaveLength(1);
      expect(await h.database().queueCount()).toBe(2);
      await h.coordinator.stop();
      h.mode=mode; h.advance();
      await h.coordinator.start();
      await h.scheduler().whenIdle();
      expect(h.sent.map(c=>[c.deviceSequence,c.workEvent.subject.type,c.workEvent.occurredAt])).toEqual([
        [1,'break',pressed],[2,'work',pressed],
      ]);
      await h.scheduler().trigger('manual');
      expect(h.sent).toHaveLength(2);
    } finally {await h.close();}
  });

  it('T179 binds queued stops to the original account and keeps a later SUN tap behind them', async () => {
    const h = await accountHarness(false,true);
    const record = {...t107ActiveRecord,breakStartedAt:'2026-07-18T09:00:00Z'};
    const controls = activeControls(h.coordinator);
    try {
      h.suspend();
      await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('offline_ready'));
      await controls.stop(record);
      h.tick();
      h.sun = true;
      await h.coordinator.scan();
      const original = (await h.database().readOwnTimeEvidence()).map(r => r.command);
      expect(original.map(c => 'trigger' in c.workEvent && c.workEvent.trigger.type)).toEqual(['manual','manual','nfc']);
      expect(original[2]).toMatchObject({sunProof:proof});
      controls.dispose();
      const stale = h.coordinator.preparePausedStop(record);
      h.change({...session,userId:ids.event,membershipId:ids.receipt});
      await vi.waitFor(() => expect(h.coordinator.getState()).toMatchObject({status:'protected_pending',reason:'identity_mismatch'}));
      await h.coordinator.retry();
      expect(h.sent).toEqual([]);
      h.mode = 't107_stop_after_pause';
      h.change(session);
      await vi.waitFor(() => expect(h.sent).toEqual(original));
      await h.scheduler().whenIdle();
      expect(await stale()).toMatchObject({status:'unavailable'});
      expect(await h.database().queueCount()).toBe(0);
    } finally { controls.dispose(); await h.close(); }
  });

  it.each(['rejected','review_pending','conflict'] as const)('T179 skips the stop after %s without losing the next card', async mode => {
    const h = await accountHarness(false,true,() => ({status:'break_without_active_time_entry_rejected'}));
    const controls = activeControls(h.coordinator);
    try {
      h.suspend();
      await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('offline_ready'));
      await controls.stop({...t107ActiveRecord,breakStartedAt:'2026-07-18T09:00:00Z'});
      h.tick();
      await h.coordinator.scan();
      h.mode=mode;
      h.change(session);
      await vi.waitFor(() => expect(h.sent.length).toBeGreaterThan(0));
      await h.scheduler().whenIdle();
      expect(h.sent.map(c=>[c.deviceSequence,c.workEvent.trigger.type])).toEqual([[1,'manual'],[2,'nfc']]);
      if (mode === 'rejected') expect(controls.getState().feedback).toContain('Ohne laufende Arbeitszeit');
      if (mode === 'review_pending') expect(controls.getState().feedback).toContain('geprüft');
      if (mode === 'conflict') expect(controls.getState().feedback).toContain('nicht bestätigt');
    } finally { controls.dispose(); await h.close(); }
  });

  it('T179 samples before the lock screen check and holds the stop until the exact response', async () => {
    const h=await accountHarness(false,true,command=>command.workEvent.subject.type==='break'
      ? {status:'break_stopped',timeEntryId:ids.event,breakIntervalId:ids.receipt}
      : {status:'time_entry_stopped',timeEntryId:ids.event});
    const gate=deferred<void>(), pressed=h.now();
    const controls = new OfflineActiveCapture(Object.assign(h.coordinator,{
      prepareActiveCapture:async()=>{h.tick(60_000);h.elapseMonotonic(60_000);return true;},
    }));
    controls.start();
    try {
      h.mode='unarchived'; h.ingestGate=gate.promise;
      await controls.stop({...t107ActiveRecord,breakStartedAt:'2026-07-18T09:00:00Z'});
      await vi.waitFor(()=>expect(h.sent).toHaveLength(1));
      expect(await h.database().queueCount()).toBe(2);
      const drafts = (await h.database().readOwnTimeEvidence()).map(r=>r.command);
      expect(drafts).toHaveLength(2);
      expect(drafts[0].clock).toEqual(drafts[1].clock);
      expect(drafts[0].clock.monotonicDeltaMilliseconds).toBe(0);
      expect(drafts.map(c=>c.workEvent.occurredAt)).toEqual([pressed,pressed]);
      h.tick(20*60_000);
      gate.resolve(); await h.scheduler().whenIdle();
      expect(h.sent).toEqual(drafts);
      expect(await h.database().readAwaitingArchive(0,10)).toHaveLength(2);
    } finally {gate.resolve();controls.dispose();await h.close();}
  });

  it('T179 does not project a stop if the local engine rejects its break', async () => {
    const h = await accountHarness(false,true);
    try {
      await h.coordinator.confirmOwnTime(session,{activeRecord:null,records:[],nextCursor:null,
        windowStartedAt:'2026-07-01T00:00:00.000Z',windowEndedAt:'2026-08-01T00:00:00.000Z'},h.coordinator.ownTimeReadFence(),h.now());
      h.suspend();
      await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('offline_ready'));
      await h.coordinator.preparePausedStop(t107ActiveRecord)();
      const display = h.coordinator.getOwnTimeDisplay();
      expect([...display.decisions.values()]).toEqual(['break_without_active_time_entry_rejected']);
      expect(display.activeRecord).toBeNull();
    } finally {await h.close();}
  });

  it.each([false,true])('T179 identical old evidence can mean clock skew or a delayed read (SUN=%s)', async sun => {
    const capture = async (delayed: boolean) => {
      const h = await accountHarness();
      try {
        h.suspend();
        await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('offline_ready'));
        h.sun = sun;
        const advance = (ms: number) => { h.tick(ms); h.elapseMonotonic(ms); };
        advance(10_000);
        if (delayed) {
          const db = h.database(), lookup = db.lookupActiveItem.bind(db);
          vi.spyOn(db,'lookupActiveItem').mockImplementationOnce(key => {
            advance(240_000);
            return lookup(key);
          });
        } else {
          advance(240_000);
          h.setClockSkew(-240_000);
        }
        await h.coordinator.scan();
        const [{command}] = await h.database().readOwnTimeEvidence();
        expect(command.clock.clockProofStatus).toBe('verified_same_boot');
        expect('sunProof' in command ? command.sunProof : undefined).toEqual(sun ? proof : undefined);
        const calculated = Date.parse(command.clock.wallClockAnchor) + command.clock.monotonicDeltaMilliseconds;
        expect(calculated - Date.parse(command.workEvent.occurredAt)).toBe(240_000);
        return command;
      } finally { await h.close(); }
    };
    expect(await capture(true)).toEqual(await capture(false));
  });

  it.each([false,true])('T179 resumes a paused offline stop independently of the view (disposed=%s)',async disposed=>{
    const h=await accountHarness(false,true);const capture=activeControls(h.coordinator);
    try {
      h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      await capture.stop({...t107ActiveRecord,breakStartedAt:'2026-07-18T09:00:00Z'});
      expect(await h.database().queueCount()).toBe(2);expect(h.sent).toHaveLength(0);
      if(disposed)capture.dispose();
      h.mode='t107_stop_after_pause';h.change(session);
      await vi.waitFor(()=>expect(h.sent.map(event=>event.workEvent.subject.type)).toEqual(['break','work']));
      await h.scheduler().whenIdle();
      if(!disposed)await vi.waitFor(()=>expect(capture.getState().feedback).toBe('Arbeitszeit gestoppt'));
      expect(h.sent.every(event=>event.expectedMembershipId===ids.membership)).toBe(true);
    }finally{capture.dispose();await h.close();}
  });
  it('T107 checks a predecessor saved by offline Manuell through the production UI facade',async()=>{
    const h=await accountHarness();const capture=activeControls(h.coordinator);
    try {
      h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      expect(await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer})).toMatchObject({status:'saved'});
      expect(await h.database().queueCount()).toBe(1);
      await capture.stop(t107ActiveRecord);
      expect(await h.database().queueCount()).toBe(1);
      expect(capture.getState().feedback).toContain('wartet noch auf Bestätigung');
    }finally{capture.dispose();await h.close();}
  });
  it('T107 fails closed if the account changes during the offline predecessor check',async()=>{
    const h=await accountHarness();const capture=activeControls(h.coordinator);
    try {
      h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      const read=h.database().readOwner.bind(h.database());
      vi.spyOn(h.database(),'readOwner').mockImplementationOnce(async()=>{const owner=await read();h.change({...session,userId:ids.event,membershipId:ids.receipt});return owner;});
      await capture.stop(t107ActiveRecord);
      expect(await h.database().queueCount()).toBe(0);
    }finally{capture.dispose();await h.close();}
  });

  it('T-095 endpoint pause exposes retry and clears the visible stop after recovery',async()=>{
    const h=await accountHarness();
    try {
      h.mode='endpoint_unavailable';await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer});await h.scheduler().whenIdle();
      expect(h.coordinator.getState()).toMatchObject({transmissionPaused:true,transmissionRetryAvailable:true});
      expect(h.coordinator.getState().untransferred).toBeUndefined();
      h.mode='archived';await h.coordinator.retry();await h.scheduler().whenIdle();
      await vi.waitFor(()=>expect(h.coordinator.getState().transmissionPaused).toBeUndefined());
      expect(h.coordinator.getState().transmissionRetryAvailable).toBeUndefined();
      expect(await h.database().queueCount()).toBe(0);
    } finally {await h.close();}
  });
  it('T-095 D-120 preserves the SQLite archive wait while offline and restores proof polling as A',async()=>{
    const h=await accountHarness();
    try {
      h.mode='unarchived';await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer});await h.scheduler().whenIdle();
      h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      expect(await h.coordinator.prepareSignOut()).toMatchObject({wait:true});
      expect(await h.coordinator.pollArchiveForSignOut()).toBe(false);
      expect(h.coordinator.getState().status).toBe('archive_signout_pending');
      h.change(session);h.mode='archived';expect(await h.coordinator.pollArchiveForSignOut()).toBe(true);
      expect(await h.database().readOwnerReleaseBlock()).toBeNull();
      expect(await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer})).toMatchObject({status:'unavailable'});
    } finally {await h.close();}
  });
  it('T-095 D-120 keeps unbooked captures out of archive waiting',async()=>{
    const h=await accountHarness();
    try {
      h.mode='unconfirmed';await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer});await h.scheduler().whenIdle();
      expect(await h.coordinator.prepareSignOut()).toEqual({wait:false});
      expect(h.coordinator.getState().status).not.toBe('archive_signout_pending');
      expect(await h.database().readOwnerReleaseBlock()).toBe('open');
      expect(await h.database().queueCount()).toBe(1);
    } finally {await h.close();}
  });
  it('T-095 D-121 publishes the quarantined capture and halted state through the real coordinator',async()=>{
    const h=await accountHarness();
    try {
      h.mode='conflict';await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer});await h.scheduler().whenIdle();
      await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer});await h.scheduler().whenIdle();
      await vi.waitFor(()=>expect(h.coordinator.getState()).toMatchObject({transmissionPaused:true,untransferred:[{displayName:'Kunde'}]}));
      expect(await h.coordinator.prepareSignOut()).toEqual({wait:false});
      expect(await h.database().readOwnerReleaseBlock()).toBe('quarantine');
      await h.coordinator.retry();expect(h.sent.map(command=>command.deviceSequence)).toEqual([1,2]);
    } finally {await h.close();}
  });
  it('T-095 D-120 freezes capture and reconciles archived evidence before logout',async()=>{
    const h=await accountHarness();
    try {
      h.mode='unarchived';await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer});await h.scheduler().whenIdle();
      expect(await h.coordinator.prepareSignOut()).toMatchObject({wait:true});
      expect(h.coordinator.getState().status).toBe('archive_signout_pending');
      expect(await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer})).toMatchObject({status:'unavailable'});
      expect(await h.coordinator.pollArchiveForSignOut()).toBe(false);
      h.mode='archived';expect(await h.coordinator.pollArchiveForSignOut()).toBe(true);
      expect(await h.database().readOwnerReleaseBlock()).toBeNull();
    } finally {await h.close();}
  });
  it.each([false,true])('T102 staying signed in restores capture with retained archive evidence, offline=%s',async offline=>{
    const h=await accountHarness();
    try {
      h.mode='unarchived';await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer});await h.scheduler().whenIdle();
      if(offline){h.suspend();await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));}
      expect(await h.coordinator.prepareSignOut()).toMatchObject({wait:true});
      const runtime=new DefaultProductMobileRuntime({} as ProductSessionRuntimeOwner,{start(){},stop(){}},{} as ProductServerTransport,h.coordinator,{} as ProductAdministrationRuntimeOwner);
      await runtime.session.cancelSignOut!();
      expect(h.coordinator.getState().status).not.toBe('archive_signout_pending');
      expect(await h.database().readOwnerReleaseBlock()).toBe('archive_pending');
      expect(await h.coordinator.pollArchiveForSignOut()).toBe(false);
      expect(await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer})).not.toMatchObject({status:'unavailable'});
      expect(await h.database().queueCount()).toBeGreaterThan(0);
    }finally{await h.close();}
  });
  it('T-095 D-120 retains the old account hint after forced logout with archive still pending',async()=>{
    const h=await accountHarness();
    try {
      h.mode='unarchived';await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer});await h.scheduler().whenIdle();
      expect(await h.coordinator.prepareSignOut()).toMatchObject({wait:true});
      await h.coordinator.onExplicitLogout();
      h.change({...session,userId:ids.event,membershipId:ids.receipt});
      await vi.waitFor(()=>expect(h.coordinator.getState()).toMatchObject({status:'protected_pending',reason:'identity_mismatch'}));
      expect(await h.coordinator.pollArchiveForSignOut()).toBe(false);
      expect(await h.database().readOwnerReleaseBlock()).toBe('archive_pending');
    } finally {await h.close();}
  });
  it('T-095 refreshes a new administrator-only business after tag creation and scans immediately', async () => {
    const h=await accountHarness(true);
    try {
      await h.coordinator.scan();
      expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_not_assigned'}});
      expect(h.sent).toHaveLength(0);
      const administration={provision:async()=>{h.hasTag=true;}} as unknown as ProductAdministrationRuntimeOwner;
      const runtime=new DefaultProductMobileRuntime({} as ProductSessionRuntimeOwner,{start(){},stop(){}},{} as ProductServerTransport,h.coordinator,administration);
      await runtime.administration.provision(ids.customer,'Neuer Tag');
      await runtime.scan.scan();await h.scheduler().whenIdle();
      expect(h.sent).toHaveLength(1);
      expect(h.sent[0].expectedMembershipId).toBe(ids.membership);
      expect(h.coordinator.getState()).toMatchObject({status:'server_decision',outcome:{status:'time_entry_started'}});
    } finally {await h.close();}
  });
  it('T-095 returns saved after a session switch during durable manual append', async () => {
    const h=await accountHarness();
    const append=h.database().appendEvent.bind(h.database());
    vi.spyOn(h.database(),'appendEvent').mockImplementation(async draft=>{
      const result=await append(draft);
      h.change({...session,userId:ids.event,membershipId:ids.receipt});
      return result;
    });
    try {
      expect(await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer})).toMatchObject({status:'saved'});
      expect(await h.coordinator.hasUnconfirmedCapture()).toBe(true);
      expect(await h.database().queueCount()).toBe(1);
    } finally {await h.close();}
  });
  it('T-095 lists local manual targets while authenticated and rejects a foreign account', async()=>{
    const h=await accountHarness();
    try {
      h.mode='unconfirmed';
      expect(await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer})).toMatchObject({status:'saved'});
      const result=await h.coordinator.readOfflineManualTargets();
      expect(result).toMatchObject({status:'ready',targets:[{targetType:'customer',targetId:ids.customer}]});
      if(result.status==='ready')expect(await h.coordinator.captureManual(result.targets[0]!)).toMatchObject({status:'saved'});
      h.change({...session,membershipId:ids.receipt,userId:ids.event});
      await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('protected_pending'));
      expect(await h.coordinator.readOfflineManualTargets()).toEqual({status:'unavailable'});
      expect(await h.coordinator.hasUnconfirmedCapture()).toBe(true);
    } finally {await h.close();}
  });
  it.each([
    [{status:'migration_failed'},'P04'],
    [{status:'protected',reason:'cipher_integrity_failed'},'P03'],
  ] as const)('T-095 preserves $0 through the production account-storage path', async (result, protection) => {
    const db=databaseFake({initialize:vi.fn(async()=>result)});
    const values=new Map<string,string>();
    const storage=new OfflineAccountStorage({isAvailableAsync:async()=>true,getItemAsync:async key=>values.get(key)??null,
      setItemAsync:async(key,value)=>{values.set(key,value);},deleteItemAsync:async()=>{}},async n=>new Uint8Array(n).fill(6),()=>db,{list:async()=>[],remove:async()=>{}});
    const coordinator=new OfflineCaptureCoordinator({async scan(){return {status:'unreadable'};}},nfcLifecycle(),
      sessionReader({status:'authenticated',session},snapshot),storage,()=>db,leaseClient(),new AndroidMonotonicClock({async sample(){return {bootMarker:'boot-1',elapsedRealtimeMilliseconds:100};}}),
      ()=>schedulerFake([]),emptyOutbox(),sequentialUuid([]),undefined,undefined,storage);
    await coordinator.start();
    expect(coordinator.getState()).toMatchObject({protection:[protection]});
    await coordinator.stop();
  });
  it.each([...legacyOfflineSchemas, OFFLINE_SCHEMA_V4, OFFLINE_SCHEMA_V5].map((schema, version) => ({ schema, version })))(
    'T-080 migrates historical SQLite V$version to V6 and reopens unchanged', async ({ schema, version }) => {
      const root = mkdtempSync(join(tmpdir(), 't080-schema-'));
      const filename = join(root, 'offline.db');
      const setup = new NodeSqliteOfflineConnection(filename);
      await setup.execAsync(schema + `PRAGMA user_version = ${version};`);
      if (version !== 0) {
        // The upgrade path has a different physical column order than fresh V4/V5.
        await setup.runAsync(`INSERT INTO offline_lease_generations (
          lease_id, installation_id, identity_binding_id, organization_id, user_id, membership_id,
          membership_row_version, membership_role, issued_at, expires_at, configuration_revision,
          item_count, serialized_bytes, manifest_digest, activation_boot_marker,
          activation_monotonic_milliseconds, generation_state
        ) VALUES (?, ?, ?, ?, ?, ?, 1, 'employee', ?, ?, ?, 0, 2, ?, 'boot-1', 100, 'retired')`,
        [ids.lease, ids.installation, ids.identity, ids.organization, ids.user, ids.membership,
          '2026-07-18T10:00:00.000Z', '2026-07-18T22:00:00.000Z', '2'.repeat(64), '3'.repeat(64)]);
      }
      await setup.closeAsync();
      let connection = new NodeSqliteOfflineConnection(filename);
      let database = new OfflineCaptureDatabase(async () => connection, new Uint8Array(32).fill(8));
      try {
        await expect(database.initialize()).resolves.toEqual({ status: 'ready' });
        expect(await connection.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: OFFLINE_LOCAL_SCHEMA_VERSION_V12 });
        expect(await connection.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
        if (version !== 0) expect(await connection.getFirstAsync(`SELECT membership_role,
          generation_state, lease_schema_version, manifest_version FROM offline_lease_generations`))
          .toEqual({ membership_role: 'employee', generation_state: 'retired', lease_schema_version: 1, manifest_version: 1 });
        const before = await sqliteSnapshot(connection);
        const schemaBefore = await connection.getAllAsync('SELECT * FROM sqlite_master ORDER BY name');
        await database.close();
        connection = new NodeSqliteOfflineConnection(filename);
        database = new OfflineCaptureDatabase(async () => connection, new Uint8Array(32).fill(8));
        await expect(database.initialize()).resolves.toEqual({ status: 'ready' });
        expect(await sqliteSnapshot(connection)).toEqual(before);
        expect(await connection.getAllAsync('SELECT * FROM sqlite_master ORDER BY name')).toEqual(schemaBefore);
      } finally { await database.close(); rmSync(root, { recursive: true, force: true }); }
    });

  it('T-080 preserves every table, JSON byte, sequence and constraint from a populated V5 file', async () => {
    const root = mkdtempSync(join(tmpdir(), 't080-preservation-'));
    const filename = join(root, 'offline.db');
    const setup = new NodeSqliteOfflineConnection(filename);
    const lease = await leaseClient().issueCompleteV3!({ commandId: ids.command,
      installationBinding: binding, lookupKey: encodeBase64Url(new Uint8Array(32).fill(7)) });
    if (lease.status !== 'ready') throw new Error('Invalid fixture');
    await seedV5PendingRoleChange(setup, lease.page);
    const queued = await setup.getFirstAsync<{ command_json: string }>('SELECT command_json FROM offline_event_queue');
    const command = JSON.parse(queued!.command_json);
    const legacy = JSON.stringify({ mode: 'canonical', expectedMembershipId: ids.membership,
      command: { organizationId: ids.organization, workEvent: command.workEvent, receipt: command.receipt } });
    await setup.runAsync(`INSERT INTO offline_legacy_queue VALUES (7, ?, ?, ?, ?, 'retry_wait', 2, 30000)`,
      [ids.event, ids.receipt, legacy, new TextEncoder().encode(legacy).length]);
    await setup.execAsync(`INSERT INTO offline_scheduler_metadata VALUES (1, 'manual', 12345);`);
    await setup.runAsync('INSERT INTO offline_protected_quarantine VALUES (?, ?, ?, ?)',
      [ids.item, 'legacy_membership_unknown', '{ "original": "unverändert" }', lease.page.issuedAt]);
    const before = await sqliteSnapshot(setup);
    expect(Object.values(before).every(rows => rows.length > 0)).toBe(true);
    await setup.closeAsync();
    const connection = new NodeSqliteOfflineConnection(filename);
    const database = new OfflineCaptureDatabase(async () => connection, new Uint8Array(32).fill(8));
    try {
      await expect(database.initialize()).resolves.toEqual({ status: 'ready' });
      expect(await connection.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: OFFLINE_LOCAL_SCHEMA_VERSION_V12 });
      const after=await sqliteSnapshot(connection);
      for(const [table,rows] of Object.entries(before)) expect(after[table]).toEqual(table==='offline_owner'?rows.map(row=>({...row as Record<string,unknown>,confirmed_own_time_json:null,restore_operation_id:null,restore_rebind_pending:0,work_mode_enabled:0})):rows);
      expect(after.offline_quarantine_reports).toEqual([]);
      expect(await connection.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
      await expect(connection.runAsync("UPDATE offline_lease_generations SET membership_role = 'standortleitung'", []))
        .rejects.toThrow('immutable');
      await expect(connection.runAsync("UPDATE offline_lease_items SET display_name = 'changed'", []))
        .rejects.toThrow('immutable');
      await expect(connection.runAsync("DELETE FROM offline_lease_items", []))
        .rejects.toThrow('immutable');
      await expect(connection.runAsync("UPDATE offline_event_queue SET command_json = '{}'", []))
        .rejects.toThrow('immutable');
      await expect(connection.runAsync(`INSERT INTO offline_lease_generations SELECT ?, installation_id,
        identity_binding_id, organization_id, user_id, membership_id, membership_row_version,
        'standortleitung', issued_at, expires_at, configuration_revision, item_count, serialized_bytes,
        manifest_digest, activation_boot_marker, activation_monotonic_milliseconds,
        lease_schema_version, manifest_version, generation_state FROM offline_lease_generations`, [ids.command]))
        .rejects.toThrow('UNIQUE');
      const schemaAfter = await connection.getAllAsync('SELECT * FROM sqlite_master ORDER BY name');
      await database.close();
      const reopened = new NodeSqliteOfflineConnection(filename);
      const replay = new OfflineCaptureDatabase(async () => reopened, new Uint8Array(32).fill(8));
      try {
        await expect(replay.initialize()).resolves.toEqual({ status: 'ready' });
        expect(await sqliteSnapshot(reopened)).toEqual(after);
        expect(await reopened.getAllAsync('SELECT * FROM sqlite_master ORDER BY name')).toEqual(schemaAfter);
      } finally { await replay.close(); }
    } finally { await database.close(); rmSync(root, { recursive: true, force: true }); }
  });

  it.each(['rollback', 'future_version'] as const)('T-080 preserves the V5 file on %s', async mode => {
    const root = mkdtempSync(join(tmpdir(), 't080-protection-'));
    const filename = join(root, 'offline.db');
    const setup = new NodeSqliteOfflineConnection(filename);
    const lease = await leaseClient().issueCompleteV3!({ commandId: ids.command,
      installationBinding: binding, lookupKey: encodeBase64Url(new Uint8Array(32).fill(7)) });
    if (lease.status !== 'ready') throw new Error('Invalid fixture');
    await seedV5PendingRoleChange(setup, lease.page);
    if (mode === 'future_version') await setup.execAsync(`PRAGMA user_version = ${OFFLINE_LOCAL_SCHEMA_VERSION_V12 + 1};`);
    const before = await sqliteSnapshot(setup);
    const schemaBefore = await setup.getAllAsync('SELECT * FROM sqlite_master ORDER BY name');
    await setup.closeAsync();
    const connection = new NodeSqliteOfflineConnection(filename);
    await connection.execAsync('PRAGMA foreign_keys = ON;');
    const execute = connection.execAsync.bind(connection);
    const failure = new Error('Simulated interruption after parent table replacement');
    if (mode === 'rollback') connection.execAsync = async sql => {
      await execute(sql);
      if (sql.includes('DROP TABLE offline_lease_generations;')) throw failure;
    };
    const database = new OfflineCaptureDatabase(async () => connection, new Uint8Array(32).fill(8));
    const diagnostic = vi.fn();
    try {
      await expect(database.initialize(diagnostic)).resolves.toEqual(mode === 'rollback'
        ? { status: 'migration_failed' } : { status: 'protected', reason: 'unknown_schema' });
      if (mode === 'rollback') expect(diagnostic).toHaveBeenCalledWith(failure);
      const reopened = new NodeSqliteOfflineConnection(filename);
      try {
        expect(await sqliteSnapshot(reopened)).toEqual(before);
        expect(await reopened.getAllAsync('SELECT * FROM sqlite_master ORDER BY name')).toEqual(schemaBefore);
        expect(await reopened.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: mode === 'rollback' ? 5 : OFFLINE_LOCAL_SCHEMA_VERSION_V12 + 1 });
      } finally { await reopened.closeAsync(); }
    } finally { await database.close(); rmSync(root, { recursive: true, force: true }); }
  });

  it.each(['fresh', 'employee_promotion'] as const)(
    'T-080 activates a standortleitung through the HTTP lease client and real SQLite (%s)', async kind => {
      const root = mkdtempSync(join(tmpdir(), 't080-role-'));
      const filename = join(root, 'offline.db');
      const connection = new NodeSqliteOfflineConnection(filename);
      let current: ProductScanSessionSnapshot = { generation: 1,
        session: { ...session, role: kind === 'fresh' ? 'standortleitung' : 'employee' } };
      const listeners = new Set<() => void>();
      const reader: OfflineCaptureSessionReader = {
        ...sessionReader({ status: 'authenticated', session: current.session }, current),
        capture: () => current, isCurrent: candidate => candidate === current,
        getState: () => ({ status: 'authenticated', session: current.session }),
        subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      };
      const original = await leaseClient().issueCompleteV3!({ commandId: ids.command,
        installationBinding: binding, lookupKey: encodeBase64Url(new Uint8Array(32).fill(7)) });
      if (original.status !== 'ready') throw new Error('Invalid fixture');
      if (kind === 'employee_promotion') await seedV5PendingRoleChange(connection, original.page);
      const database = new OfflineCaptureDatabase(async () => connection, new Uint8Array(32).fill(8));
      const issuedRoles: string[] = [];
      const client = new OfflineCaptureLeaseClient(new URL('https://api.example/'), {
        async post() {
          issuedRoles.push(current.session.role);
          return { status: 'response', statusCode: 200, contentType: 'application/json',
            body: JSON.stringify({ ...original, page: { ...original.page,
              role: current.session.role, membershipRowVersion: current.generation,
              leaseId: current.session.role === 'employee' ? ids.lease : ids.command } }) };
        },
      });
      const scheduler = controllableScheduler();
      const coordinator = new OfflineCaptureCoordinator({ async scan() {
        return { status: 'captured', payload: createCanonicalNfcUidPayload('04AABBCC'),
          capturedAt: createTimestamp('2026-07-18T10:05:00.000Z') };
      } }, nfcLifecycle(), reader, identityStore(), () => database, client,
      new AndroidMonotonicClock({ async sample() { return { bootMarker: 'boot-1',
        elapsedRealtimeMilliseconds: 100, wallClockMilliseconds: Date.parse(original.page.issuedAt) }; } }),
      () => scheduler.scheduler, emptyOutbox(), (() => { let n = 0; return () => `f0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`; })());
      try {
        await coordinator.start();
        if (kind === 'employee_promotion') {
          expect(coordinator.getState().status).toBe('saved_locally');
          const evidenceBefore = await connection.getAllAsync('SELECT * FROM offline_event_queue');
          const ownerBefore = await connection.getAllAsync('SELECT * FROM offline_owner');
          current = { generation: 2, session: { ...session, role: 'standortleitung' } };
          for (const listener of listeners) listener();
          await vi.waitFor(() => expect(coordinator.getState().status).toBe('saved_locally'));
          expect(await connection.getAllAsync('SELECT * FROM offline_event_queue')).toEqual(evidenceBefore);
          expect(await connection.getAllAsync('SELECT * FROM offline_owner')).toEqual(ownerBefore);
          expect(await connection.getFirstAsync(`SELECT membership_role, generation_state
            FROM offline_lease_generations WHERE lease_id = ?`, [ids.lease]))
            .toEqual({ membership_role: 'employee', generation_state: 'retired' });
          expect(issuedRoles).toEqual(['employee', 'standortleitung']);
        } else expect(coordinator.getState().status).toBe('ready');
        expect(await database.readActiveCaptureContext()).toMatchObject({ role: 'standortleitung' });
        expect(await database.lookupActiveItem(mobileLookupHmac(new Uint8Array(32).fill(7), 'nfc:uid:v1:04AABBCC')))
          .toMatchObject({ leaseId: ids.command, nfcTagId: ids.tag });
        await coordinator.scan();
        expect(coordinator.getState().status).toBe('synchronizing');
        const captured = await connection.getFirstAsync<{ device_sequence: number; lease_id: string }>(
          'SELECT device_sequence, lease_id FROM offline_event_queue ORDER BY device_sequence DESC LIMIT 1');
        expect(captured).toEqual({ device_sequence: kind === 'fresh' ? 1 : 2, lease_id: ids.command });
      } finally { await coordinator.stop(); await database.close(); rmSync(root, {recursive: true, force: true}); }
    });

  it.each(['other_account', 'new_membership'] as const)('Abnahme DS-5: T-076 gives %s a fresh lease and no old evidence', async kind => {
    const h = await accountHarness();
    try {
      const oldBinding = h.bindings[0];
      h.change(kind === 'other_account' ? { ...session, userId: ids.event, membershipId: ids.receipt } : { ...session, membershipId: ids.receipt });
      await vi.waitFor(() => expect(h.bindings).toHaveLength(2));
      await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('ready'));
      expect(h.bindings[1]).not.toBe(oldBinding);
      expect(await h.database().queueCount()).toBe(0);
      const result = await h.coordinator.captureManual({ targetType: 'customer', targetId: ids.customer });
      expect(result.status).toBe('saved');
      await h.scheduler().trigger('manual');
      expect(h.sent.at(-1)).toMatchObject({ deviceSequence: 1, expectedMembershipId: ids.receipt });
    } finally { await h.close(); }
  });

  it.each(['unconfirmed', 'unarchived', 'review_pending'] as const)('Abnahme DS-5: T-076 blocks %s and lets the original account return', async kind => {
    const h = await accountHarness();
    try {
      h.mode = kind;
      await h.coordinator.captureManual({ targetType: 'customer', targetId: ids.customer });
      await h.scheduler().trigger('manual');
      if (kind !== 'unconfirmed') expect(await h.database().queueCount()).toBe(0);
      const sent = h.sent.length;
      h.change({ ...session, userId: ids.event, membershipId: ids.receipt });
      await vi.waitFor(() => expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' }));
      await h.coordinator.retry();
      await h.scheduler().reconcileArchives();
      expect(h.sent).toHaveLength(sent);
      expect(h.bindings).toHaveLength(1);
      h.change(session);
      await vi.waitFor(() => expect(h.bindings).toHaveLength(2));
      expect(h.bindings[1]).toBe(h.bindings[0]);
      h.mode = 'archived'; h.advance();
      await h.scheduler().trigger('manual');
      await h.scheduler().reconcileArchives();
      // Review confirmation is a separate authoritative server response.
      if (kind === 'review_pending') await h.database().clearReviewPendingSequence(1, 1);
      h.change({ ...session, membershipId: ids.receipt });
      await vi.waitFor(() => expect(h.bindings).toHaveLength(3));
      expect(h.bindings[2]).not.toBe(h.bindings[0]);
    } finally { await h.close(); }
  });

  it('T-076 blocks even an empty queue while its scheduler flight is unfinished', async () => {
    const h = await accountHarness(); const count = deferred<void>();
    const read = vi.spyOn(h.database(), 'resetRetryDeadlines').mockReturnValueOnce(count.promise);
    try {
      const sync = h.scheduler().trigger('manual');
      await vi.waitFor(()=>expect(read).toHaveBeenCalled());
      h.change({ ...session, membershipId: ids.receipt });
      await vi.waitFor(() => expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' }));
      expect(h.bindings).toHaveLength(1);
      count.resolve(); await sync;
    } finally { count.resolve(); read.mockRestore(); await h.close(); }
  });

  it('T-076 blocks an outstanding Legacy SecureStore outbox independently of SQLite', async () => {
    const h = await accountHarness();
    try {
      h.legacyBlocked = true;
      h.change({ ...session, membershipId: ids.receipt });
      await vi.waitFor(() => expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' }));
      expect(h.bindings).toHaveLength(1); expect(await h.database().queueCount()).toBe(0);
    } finally { await h.close(); }
  });

  it('T-076 keeps the foreign-account protection when an old upload later rejects authority', async () => {
    const h = await accountHarness(); const upload = deferred<void>();
    try {
      h.mode = 'authority_rejected'; h.ingestGate = upload.promise;
      await h.coordinator.captureManual({ targetType: 'customer', targetId: ids.customer });
      await vi.waitFor(() => expect(h.sent).toHaveLength(1));
      h.change({ ...session, membershipId: ids.receipt });
      await vi.waitFor(() => expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' }));
      upload.resolve(); await h.scheduler().whenIdle();
      expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' });
      expect(h.bindings).toHaveLength(1);
    } finally { upload.resolve(); await h.close(); }
  });

  it('T-076 blocks an archive flight and ignores its completion under another account', async () => {
    const h = await accountHarness(); const archive = deferred<void>();
    try {
      h.mode = 'unarchived';
      await h.coordinator.captureManual({ targetType: 'customer', targetId: ids.customer }); await h.scheduler().whenIdle();
      h.reconcileGate = archive.promise; h.advance();
      const flight = h.scheduler().reconcileArchives();
      await vi.waitFor(() => expect(h.reconcileWaiting).toBe(true));
      h.change({ ...session, membershipId: ids.receipt });
      await vi.waitFor(() => expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' }));
      h.mode = 'archived'; archive.resolve(); await flight;
      expect(await h.database().readAwaitingArchive(0, 10)).toHaveLength(1);
      expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' });
    } finally { archive.resolve(); await h.close(); }
  });

  it('T-076 ignores old authority rejection after its database release was paused', async () => {
    const h = await accountHarness(); const released = deferred<void>();
    const original = h.database().releaseHead.bind(h.database());
    const release = vi.spyOn(h.database(), 'releaseHead').mockImplementation(async identity => {
      await released.promise; return original(identity);
    });
    try {
      h.mode = 'authority_rejected';
      await h.coordinator.captureManual({ targetType: 'customer', targetId: ids.customer });
      await vi.waitFor(() => expect(release).toHaveBeenCalled());
      h.change({ ...session, membershipId: ids.receipt });
      await vi.waitFor(() => expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' }));
      released.resolve(); await h.scheduler().whenIdle();
      expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' });
    } finally { released.resolve(); release.mockRestore(); await h.close(); }
  });

  it('T-076 keeps an in-progress authority invalidation from changing the next session', async () => {
    const h = await accountHarness(); const cancelled = deferred<void>();
    const cancel = vi.spyOn(h.lifecycle, 'cancelCapture').mockReturnValueOnce(cancelled.promise);
    const invalidate = vi.spyOn(h.database(), 'invalidateCapture');
    try {
      h.mode = 'authority_rejected';
      await h.coordinator.captureManual({ targetType: 'customer', targetId: ids.customer });
      await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
      h.change({ ...session, membershipId: ids.receipt });
      await vi.waitFor(() => expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' }));
      cancelled.resolve(); await h.scheduler().whenIdle();
      expect(invalidate).not.toHaveBeenCalled();
      expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' });
    } finally { cancelled.resolve(); cancel.mockRestore(); invalidate.mockRestore(); await h.close(); }
  });

  it('T-076 does not publish the old NFC count when the session changes after append', async () => {
    const h = await accountHarness(); const counted = deferred<number>();
    const original = h.database().appendEvent.bind(h.database());
    let count: ReturnType<typeof vi.spyOn> | undefined;
    const append = vi.spyOn(h.database(), 'appendEvent').mockImplementation(async draft => {
      const result = await original(draft);
      count = vi.spyOn(h.database(), 'queueCount').mockReturnValueOnce(counted.promise);
      return result;
    });
    let scan: Promise<void> | undefined;
    try {
      scan = h.coordinator.scan();
      await vi.waitFor(() => expect(count).toHaveBeenCalled());
      h.change({ ...session, membershipId: ids.receipt });
      await vi.waitFor(() => expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' }));
      counted.resolve(1); await scan;
      expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' });
      expect(h.coordinator.getState()).not.toHaveProperty('queueCount');
      expect(h.sent).toHaveLength(0);
    } finally { counted.resolve(1); await scan; count?.mockRestore(); append.mockRestore(); await h.close(); }
  });

  it('T-076 blocks a manual capture that is still sampling and ignores its stale completion', async () => {
    const h = await accountHarness();
    try {
      const sample = deferred<void>(); h.sampleGate = sample.promise;
      const manual = h.coordinator.captureManual({ targetType: 'customer', targetId: ids.customer });
      await vi.waitFor(() => expect(h.sampleWaiting).toBe(true));
      h.change({ ...session, membershipId: ids.receipt });
      await vi.waitFor(() => expect(h.coordinator.getState()).toMatchObject({ status: 'protected_pending', reason: 'identity_mismatch' }));
      sample.resolve(); await manual;
      expect(h.sent).toHaveLength(0);
      expect(h.bindings).toHaveLength(1);
    } finally { await h.close(); }
  });

  it.each([
    ['time_entry_started', 'work_started'], ['time_entry_stopped', 'work_stopped'],
    ['break_started', 'break_changed'], ['break_stopped', 'break_changed'],
  ] as const)('shows and feels %s while retaining the event in real SQLite until archived', async (decisionStatus, feedbackKind) => {
    const database = new OfflineCaptureDatabase(
      async () => new NodeSqliteOfflineConnection(), new Uint8Array(32).fill(8),
    );
    let now = 20_000;
    let archiveStatus = 'archive_pending';
    let received: { workEventId: string; receiptId: string; deviceSequence: number } | null = null;
    const decision = { status: decisionStatus, timeEntryId: ids.event,
      ...(decisionStatus.startsWith('break_') ? { breakIntervalId: ids.receipt } : {}) };
    let scheduler!: OfflineSyncScheduler;
    const client = new OfflineLifecycleClient(new URL('https://api.example/'), {
      async get() { return {status:'response',statusCode:200,contentType:'application/json',body:JSON.stringify({contractVersion:1,operation:null})}; },
      async post(endpoint, requestBody) {
        const command = JSON.parse(requestBody);
        const reconciliation = endpoint.pathname.endsWith('/reconcile');
        if (!reconciliation) received = { workEventId: command.workEvent.id,
          receiptId: command.receipt.id, deviceSequence: command.deviceSequence };
        const body = reconciliation
          ? { status: 'ready', records: received !== null && command.workEventIds.includes(received.workEventId)
              ? [{ ...received, archiveStatus, result: { status: 'synchronized', decision } }] : [] }
          : { status: 'synchronized', archiveStatus, idempotentRetry: false, ...received, decision };
        return { status: 'response', statusCode: 200, contentType: 'application/json',
          body: JSON.stringify(body) };
      },
    });
    const coordinator = new OfflineCaptureCoordinator(
      { async scan() { return { status: 'captured',
        payload: createCanonicalNfcUidPayload('04AABBCC'),
        capturedAt: createTimestamp('2026-07-18T10:00:00.000Z') }; } },
      nfcLifecycle(), sessionReader({ status: 'authenticated', session }, snapshot),
      identityStore(), () => database, leaseClient(true),
      new AndroidMonotonicClock({ async sample() {
        return { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: 100,
          wallClockMilliseconds: Date.parse('2026-07-18T10:00:00.000Z') };
      } }),
      (db, authority) => {
        scheduler = new OfflineSyncScheduler(db, client,
          { async ingest() { return { status: 'unavailable' }; } }, authority,
          () => now, () => 0.5,
          { schedule() { return 1; }, cancel() {} });
        return scheduler;
      },
      emptyOutbox(), sequentialUuid([ids.command, ids.event, ids.receipt, ids.assignment, ids.tag]),
      { bind() {} }, () => new Date('2026-07-18T10:00:00.000Z'),
    );
    const feedback = { perform: vi.fn(async () => undefined) };
    const scanFeedback = new ScanFeedbackCoordinator(coordinator, feedback);
    try {
      await coordinator.start();
      await vi.waitFor(() => expect(coordinator.getState().status).toBe('ready'));
      scanFeedback.start();
      await coordinator.scan();
      await scheduler.trigger('network_hint');
      // D-051 protects the row; D-052 gives the hand the actual engine decision now.
      await expect(database.queueCount()).resolves.toBe(0);
      await expect(database.readAwaitingArchive(0, 25)).resolves.toHaveLength(1);
      expect(coordinator.getState()).toMatchObject({
        status: 'server_decision', queueCount: 0,
        outcome: { status: decisionStatus },
      });
      expect(feedback.perform).toHaveBeenCalledExactlyOnceWith(feedbackKind);
      now += OFFLINE_ARCHIVE_POLL_MILLISECONDS;
      archiveStatus = 'offsite_archived';
      await scheduler.reconcileArchives();
      await expect(database.readAwaitingArchive(0, 25)).resolves.toHaveLength(0);
      await expect(database.queueCount()).resolves.toBe(0);
      // Archival completion does not produce a second impulse.
      expect(feedback.perform).toHaveBeenCalledTimes(1);
      archiveStatus = 'archive_pending';
      const manual = await coordinator.captureManual({ targetType: 'customer', targetId: ids.customer });
      expect(manual).toEqual({ status: 'saved', workEventId: ids.assignment });
      await scheduler.trigger('manual');
      expect(coordinator.readManualAcknowledgement(ids.assignment)).toEqual({
        status: 'server_decision', outcome: decisionStatus,
      });
      await expect(database.queueCount()).resolves.toBe(0);
    } finally {
      scanFeedback.stop();
      await coordinator.stop();
    }
  });

  it('emits work-start feedback for the real successful online state sequence', async () => {
    const harness = await feedbackProductionHarness();

    await harness.coordinator.scan();
    harness.setQueueCount(0);
    harness.scheduler.publish({
      status: 'server_decision',
      queueCount: 0,
      workEventId: ids.event,
      decision: { status: 'time_entry_started', timeEntryId: ids.event },
    });

    expect(harness.states).toEqual(['scanning', 'synchronizing', 'server_decision']);
    expect(harness.feedback.perform).toHaveBeenCalledTimes(1);
    expect(harness.feedback.perform).toHaveBeenCalledWith('work_started');
  });

  it('waits for this tap’s decision and haptic while a preceding event is confirmed', async () => {
    const h = await feedbackProductionHarness();
    await h.coordinator.scan();
    h.scheduler.publish({ status: 'server_decision', queueCount: 1,
      workEventId: ids.assignment,
      decision: { status: 'time_entry_started', timeEntryId: ids.event } });
    expect(h.feedback.perform).not.toHaveBeenCalled();
    expect(h.coordinator.getState().status).toBe('synchronizing');
    h.setQueueCount(0);
    h.scheduler.publish({ status: 'server_decision', queueCount: 0,
      workEventId: ids.event,
      decision: { status: 'time_entry_stopped', timeEntryId: ids.event } });
    expect(h.feedback.perform).toHaveBeenCalledExactlyOnceWith('work_stopped');
    expect(h.coordinator.getState()).toMatchObject({ status: 'server_decision',
      outcome: { status: 'time_entry_stopped' } });
    await h.coordinator.stop();
  });

  it('emits pending feedback for the real online review state sequence', async () => {
    const harness = await feedbackProductionHarness();

    await harness.coordinator.scan();
    harness.setQueueCount(0);
    harness.scheduler.publish({
      status: 'review_pending',
      queueCount: 0,
      workEventId: ids.event,
    });

    expect(harness.states).toEqual(['scanning', 'synchronizing', 'server_review_pending']);
    expect(harness.feedback.perform).toHaveBeenCalledTimes(1);
    expect(harness.feedback.perform).toHaveBeenCalledWith('pending_confirmation');
  });

  it('emits the same pending pattern for real online escalation and review states', async () => {
    const escalation = await feedbackProductionHarness();

    await escalation.coordinator.scan();
    escalation.setQueueCount(0);
    escalation.scheduler.publish({
      status: 'server_decision',
      queueCount: 0,
      workEventId: ids.event,
      decision: {
        status: 'escalation_required',
        reason: 'business_engine_could_not_decide',
      },
    });

    const review = await feedbackProductionHarness();
    await review.coordinator.scan();
    review.setQueueCount(0);
    review.scheduler.publish({
      status: 'review_pending',
      queueCount: 0,
      workEventId: ids.event,
    });

    expect(escalation.states).toEqual(['scanning', 'synchronizing', 'server_decision']);
    expect(escalation.feedback.perform).toHaveBeenCalledTimes(1);
    expect(escalation.feedback.perform).toHaveBeenCalledWith('pending_confirmation');
    expect(review.feedback.perform.mock.calls).toEqual(escalation.feedback.perform.mock.calls);
  });

  it('confirms once for the real no-network sequence and stays silent later', async () => {
    const harness = await feedbackProductionHarness();

    harness.coordinator.observeNetwork(false);
    await harness.coordinator.scan();
    expect(harness.feedback.perform).toHaveBeenCalledOnce();
    harness.scheduler.publish({ status: 'retry_wait', queueCount: 1 });
    expect(harness.states).toEqual(['scanning', 'synchronizing', 'saved_locally']);
    expect(harness.feedback.perform).toHaveBeenCalledTimes(1);
    expect(harness.feedback.perform).toHaveBeenCalledWith('pending_confirmation');
    expect(harness.coordinator.presentation.getState().moment?.title).toBe('Erfasst');

    harness.scheduler.publish({ status: 'synchronizing', queueCount: 1 });
    harness.setQueueCount(0);
    harness.scheduler.publish({
      status: 'server_decision',
      queueCount: 0,
      workEventId: ids.event,
      decision: { status: 'time_entry_started', timeEntryId: ids.event },
    });
    expect(harness.feedback.perform).toHaveBeenCalledTimes(1);
  });

  it('T-172 shows and announces a failed append even with a pre-existing review', async () => {
    const h = await feedbackProductionHarness('full',7);
    expect(h.coordinator.getState().status).toBe('server_review_pending');
    await h.coordinator.scan();
    expect(h.coordinator.getState()).toMatchObject({status:'ready',outcome:{status:'queue_full'}});
    expect(h.coordinator.presentation.getState()).toMatchObject({review:true,waiting:0,moment:null});
    expect(h.feedback.perform).toHaveBeenCalledExactlyOnceWith('failed');
    expect(h.announce).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Lokaler Speicher ist voll'));
  });

  it('T-172 accepts successive scans during Retry-After without any early request',async () => {
    const reviews = vi.fn(async () => ({status:'unavailable' as const}));
    const h = await accountHarness(false,false,undefined,undefined,reviews);
    reviews.mockClear();
    try {
      h.mode = 'server_delay';
      for (let count = 1; count <= 3; count++) {
        await h.coordinator.scan();
        await h.scheduler().whenIdle();
        expect(await h.database().queueCount()).toBe(count);
        expect(h.coordinator.getState()).toMatchObject({status:'saved_locally',queueCount:count});
        expect(h.sent).toHaveLength(1);
        h.tick(); h.elapseMonotonic(10_000);
      }
      expect(reviews).not.toHaveBeenCalled();
      h.mode = 'archived';
      h.tick(60_000); h.elapseMonotonic(60_000);
      await h.coordinator.retry();
      expect(h.sent.map(event=>event.deviceSequence)).toEqual([1,1,2,3]);
      expect(await h.database().queueCount()).toBe(0);
    } finally { await h.close(); }
  });

  it('emits failure for the real queue-full state sequence without storing the scan', async () => {
    const harness = await feedbackProductionHarness('full');

    await harness.coordinator.scan();

    expect(harness.states).toEqual(['scanning', 'ready']);
    expect(harness.coordinator.getState()).toEqual({
      status: 'ready',
      outcome: { status: 'queue_full' },
    });
    expect(harness.feedback.perform).toHaveBeenCalledTimes(1);
    expect(harness.feedback.perform).toHaveBeenCalledWith('failed');
  });

  it('persists a changed-boot scan as review-only before triggering synchronization', async () => {
    const order: string[] = [];
    const appendEvent = vi.fn(async (draft) => {
      order.push('append');
      return { status: 'ready', command: { ...draft, deviceSequence: 1 } };
    });
    const database = databaseFake({
      initialize: vi.fn(async () => ({ status: 'ready' })),
      hasProtectedLegacy: vi.fn(async () => false),
      bindOwner: vi.fn(async () => ({ status: 'ready' })),
      activateLease: vi.fn(async () => ({ status: 'ready' })),
      queueCount: vi.fn()
        .mockResolvedValueOnce(0)
        .mockResolvedValue(1),
      lookupActiveItem: vi.fn(async () => ({
        itemType: 'nfc_assignment' as const,
        leaseId: ids.lease,
        leaseItemId: ids.item,
        assignmentId: ids.assignment,
        nfcTagId: ids.tag,
        targetType: 'customer',
        targetId: ids.customer,
        displayName: 'Kunde',
        issuedAt: '2026-07-18T10:00:00.000Z',
        expiresAt: '2026-07-18T22:00:00.000Z',
        activationBootMarker: 'boot-1',
        activationMonotonicMilliseconds: 100,
      })),
      readActiveCaptureContext: vi.fn(async () => activeContext()),
      appendEvent,
      invalidateCapture: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    });
    const scheduler = schedulerFake(order);
    const monotonicSamples = [
      { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: 100 },
      { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: 200 },
      { bootMarker: 'boot-2', elapsedRealtimeMilliseconds: 50 },
    ];
    const coordinator = new OfflineCaptureCoordinator(
      {
        async scan(): Promise<NfcScanCaptureResult> {
          return {
            status: 'captured',
            payload: createCanonicalNfcUidPayload('04AABBCC'),
            capturedAt: createTimestamp('2026-07-18T10:05:00.000Z'),
          };
        },
      },
      nfcLifecycle(),
      sessionReader({ status: 'authenticated', session }, snapshot),
      identityStore(),
      () => database,
      leaseClient(),
      new AndroidMonotonicClock({
        async sample() { return monotonicSamples.shift()!; },
      }),
      () => scheduler,
      emptyOutbox(),
      sequentialUuid([ids.command, ids.event, ids.receipt]),
    );

    await coordinator.start();
    expect(coordinator.getState()).toEqual({ status: 'ready', outcome: null });
    const ingressAuthority = await coordinator.captureNativeNfcIngressAuthority({
      bootMarker: 'boot-1',
      intentOrigin: 'activity_delivery_intent',
      processStartElapsedRealtimeMilliseconds: 0,
      elapsedRealtimeMilliseconds: 201,
    });
    expect(ingressAuthority).not.toBeNull();
    expect(coordinator.isNativeNfcIngressAuthorityCurrent(ingressAuthority!)).toBe(true);
    await coordinator.scan();
    const draft = appendEvent.mock.calls[0]![0];
    expect(draft.clock).toMatchObject({
      bootMarker: 'boot-2',
      monotonicDeltaMilliseconds: 0,
      clockProofStatus: 'review_only',
    });
    expect(draft.workEvent).toMatchObject({
      id: ids.event,
      trigger: {
        type: 'nfc',
        assignmentId: ids.assignment,
        nfcTagId: ids.tag,
      },
    });
    expect(draft.provenanceVersion).toBe(3);
    expect(order.indexOf('append')).toBeLessThan(order.lastIndexOf('trigger'));
    expect(coordinator.getState()).toEqual({ status: 'synchronizing', queueCount: 1 });
    await coordinator.onExplicitLogout();
    expect(coordinator.isNativeNfcIngressAuthorityCurrent(ingressAuthority!)).toBe(false);
    await expect(coordinator.captureNativeNfcIngressAuthority({
      bootMarker: 'boot-1',
      intentOrigin: 'activity_delivery_intent',
      processStartElapsedRealtimeMilliseconds: 0,
      elapsedRealtimeMilliseconds: 201,
    })).resolves.toBeNull();
  });

  it('keeps a durable review warning dominant across authenticated lease restoration', async () => {
    const database = databaseFake({
      initialize: vi.fn(async () => ({ status: 'ready' })),
      hasProtectedLegacy: vi.fn(async () => false),
      bindOwner: vi.fn(async () => ({ status: 'ready' })),
      activateLease: vi.fn(async () => ({ status: 'ready' })),
      queueCount: vi.fn(async () => 0),
      readReviewPendingSequence: vi.fn(async () => 12),
      close: vi.fn(async () => undefined),
    });
    const coordinator = new OfflineCaptureCoordinator(
      { async scan() { return { status: 'cancelled' }; } },
      nfcLifecycle(),
      sessionReader({ status: 'authenticated', session }, snapshot),
      identityStore(),
      () => database,
      leaseClient(),
      new AndroidMonotonicClock({
        async sample() {
          return { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: 100 };
        },
      }),
      () => schedulerFake([]),
      emptyOutbox(),
      sequentialUuid([ids.command]),
    );

    await coordinator.start();

    expect(coordinator.getState()).toEqual({
      status: 'server_review_pending',
      queueCount: 0,
    });
  });

  it('keeps a rejected server decision visible across later idle scheduler hints', async () => {
    const database = databaseFake({
      initialize: vi.fn(async () => ({ status: 'ready' })),
      hasProtectedLegacy: vi.fn(async () => false),
      bindOwner: vi.fn(async () => ({ status: 'ready' })),
      activateLease: vi.fn(async () => ({ status: 'ready' })),
      queueCount: vi.fn(async () => 0),
      close: vi.fn(async () => undefined),
    });
    const scheduler = controllableScheduler();
    const coordinator = new OfflineCaptureCoordinator(
      { async scan() { return { status: 'cancelled' }; } },
      nfcLifecycle(),
      sessionReader({ status: 'authenticated', session }, snapshot),
      identityStore(),
      () => database,
      leaseClient(),
      new AndroidMonotonicClock({
        async sample() {
          return { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: 100 };
        },
      }),
      () => scheduler.scheduler,
      emptyOutbox(),
      sequentialUuid([ids.command]),
    );

    await coordinator.start();
    scheduler.publish({
      status: 'server_decision',
      queueCount: 0,
      workEventId: ids.event,
      decision: {
        status: 'active_entry_for_other_target_rejected',
        activeTimeEntryId: ids.event,
      },
    });
    expect(coordinator.getState()).toEqual({
      status: 'server_decision',
      queueCount: 0,
      outcome: { status: 'active_entry_for_other_target_rejected' },
    });

    scheduler.publish({ status: 'idle', queueCount: 0 });
    await vi.waitFor(() => {
      expect(coordinator.getState()).toEqual({
        status: 'ready',
        outcome: { status: 'active_entry_for_other_target_rejected' },
      });
    });
  });

  it('restores a persisted queue as visibly saved after an app or device restart', async () => {
    const database = databaseFake({
      initialize: vi.fn(async () => ({ status: 'ready' })),
      hasProtectedLegacy: vi.fn(async () => false),
      bindOwner: vi.fn(async () => ({ status: 'ready' })),
      activateLease: vi.fn(async () => ({ status: 'ready' })),
      queueCount: vi.fn(async () => 1),
      close: vi.fn(async () => undefined),
    });
    const coordinator = new OfflineCaptureCoordinator(
      { async scan() { return { status: 'cancelled' }; } },
      nfcLifecycle(),
      sessionReader({ status: 'authenticated', session }, snapshot),
      identityStore(),
      () => database,
      leaseClient(),
      new AndroidMonotonicClock({
        async sample() {
          return { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: 100 };
        },
      }),
      () => schedulerFake([]),
      emptyOutbox(),
      sequentialUuid([ids.command]),
    );

    await coordinator.start();

    expect(coordinator.getState()).toEqual({ status: 'saved_locally', queueCount: 1 });
  });

  it('opens cold-start capture only for a typed transient context failure and same-boot lease',
    async () => {
      const database = databaseFake({
        initialize: vi.fn(async () => ({ status: 'ready' })),
        hasProtectedLegacy: vi.fn(async () => false),
        readActiveCaptureContext: vi.fn(async () => activeContext()),
        queueCount: vi.fn(async () => 0),
        close: vi.fn(async () => undefined),
      });
      const issueCompleteV3 = vi.fn();
      const coordinator = new OfflineCaptureCoordinator(
        { async scan() { return { status: 'cancelled' }; } },
        nfcLifecycle(),
        sessionReader({ status: 'context_unavailable' }, null, true),
        identityStore(),
        () => database,
        { issueCompleteV3 },
        new AndroidMonotonicClock({
          async sample() {
            return { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: 600_100 };
          },
        }),
        () => schedulerFake([]),
        emptyOutbox(),
        sequentialUuid([]),
        { bind() {} },
        () => new Date('2026-07-18T10:10:00.000Z'),
      );

      await coordinator.start();
      expect(coordinator.getState()).toEqual({
        status: 'offline_ready',
        queueCount: 0,
        outcome: null,
      });
      const ingressAuthority = await coordinator.captureNativeNfcIngressAuthority({
        bootMarker: 'boot-1',
        intentOrigin: 'activity_delivery_intent',
        processStartElapsedRealtimeMilliseconds: 0,
        elapsedRealtimeMilliseconds: 600_101,
      });
      expect(ingressAuthority).not.toBeNull();
      expect(coordinator.isNativeNfcIngressAuthorityCurrent(ingressAuthority!)).toBe(true);
      expect(issueCompleteV3).not.toHaveBeenCalled();
    });

  it('accepts the process-start Intent under the authority created by that runtime start',
    async () => {
      const database = databaseFake({
        initialize: vi.fn(async () => ({ status: 'ready' })),
        hasProtectedLegacy: vi.fn(async () => false),
        bindOwner: vi.fn(async () => ({ status: 'ready' })),
        activateLease: vi.fn(async () => ({ status: 'ready' })),
        queueCount: vi.fn(async () => 0),
        close: vi.fn(async () => undefined),
      });
      const coordinator = new OfflineCaptureCoordinator(
        { async scan() { return { status: 'cancelled' }; } },
        nfcLifecycle(),
        sessionReader({ status: 'authenticated', session }, snapshot),
        identityStore(),
        () => database,
        leaseClient(),
        new AndroidMonotonicClock({
          async sample() {
            return {
              bootMarker: 'boot-1',
              processStartElapsedRealtimeMilliseconds: 10,
              elapsedRealtimeMilliseconds: 100,
            };
          },
        }),
        () => schedulerFake([]),
        emptyOutbox(),
        sequentialUuid([ids.command]),
      );

      await coordinator.start();
      coordinator.bindNativeNfcIngressRuntimeStart();

      // A just-created process has no older local authority; runtime startup binds this generation.
      const authority = await coordinator.captureNativeNfcIngressAuthority({
        bootMarker: 'boot-1',
        intentOrigin: 'process_start_intent',
        processStartElapsedRealtimeMilliseconds: 10,
        elapsedRealtimeMilliseconds: 50,
      });
      expect(authority).not.toBeNull();
      expect(coordinator.isNativeNfcIngressAuthorityCurrent(authority!)).toBe(true);
    });

  it('rejects foreign identity/Membership, previous boot, process mismatch, and old non-start delivery because later authority must not adopt them',
    async () => {
      let sessionState: MobileSessionState = { status: 'authenticated', session };
      let authenticatedSnapshot: ProductScanSessionSnapshot | null = snapshot;
      const sessionSubscription: { listener?: () => void } = {};
      let cancelCount = 0;
      const delayedCancel = deferred<void>();
      const database = databaseFake({
        initialize: vi.fn(async () => ({ status: 'ready' })),
        hasProtectedLegacy: vi.fn(async () => false),
        bindOwner: vi.fn(async () => ({ status: 'ready' })),
        activateLease: vi.fn(async () => ({ status: 'ready' })),
        queueCount: vi.fn(async () => 0),
        close: vi.fn(async () => undefined),
      });
      const coordinator = new OfflineCaptureCoordinator(
        { async scan() { return { status: 'cancelled' }; } },
        {
          async checkCapability() { return 'ready'; },
          async cancelCapture() {
            cancelCount += 1;
            if (cancelCount === 2) await delayedCancel.promise;
          },
          async stop() {},
        },
        {
          getState: () => sessionState,
          isOfflineCaptureRestorationAllowed: () => false,
          captureOfflineRestorationSnapshot: () => null,
          isOfflineRestorationSnapshotCurrent: () => false,
          capture: () => authenticatedSnapshot,
          isCurrent: (candidate) => candidate === authenticatedSnapshot,
          subscribe: (listener) => {
            sessionSubscription.listener = listener;
            return () => undefined;
          },
          retryContext: vi.fn(async () => undefined),
        },
        identityStore(),
        () => database,
        leaseClient(),
        new AndroidMonotonicClock({
          async sample() {
            return {
              bootMarker: 'boot-1',
              processStartElapsedRealtimeMilliseconds: 10,
              elapsedRealtimeMilliseconds: 100,
            };
          },
        }),
        () => schedulerFake([]),
        emptyOutbox(),
        sequentialUuid([ids.command]),
      );
      await coordinator.start();
      coordinator.bindNativeNfcIngressRuntimeStart();
      expect(coordinator.getState()).toEqual({ status: 'ready', outcome: null });

      await expect(coordinator.captureNativeNfcIngressAuthority({
        bootMarker: 'boot-2',
        intentOrigin: 'process_start_intent',
        processStartElapsedRealtimeMilliseconds: 10,
        elapsedRealtimeMilliseconds: 50,
      })).resolves.toBeNull();
      await expect(coordinator.captureNativeNfcIngressAuthority({
        bootMarker: 'boot-1',
        intentOrigin: 'process_start_intent',
        processStartElapsedRealtimeMilliseconds: 9,
        elapsedRealtimeMilliseconds: 50,
      })).resolves.toBeNull();
      await expect(coordinator.captureNativeNfcIngressAuthority({
        bootMarker: 'boot-1',
        intentOrigin: 'activity_delivery_intent',
        processStartElapsedRealtimeMilliseconds: 10,
        elapsedRealtimeMilliseconds: 50,
      })).resolves.toBeNull();
      await expect(coordinator.captureNativeNfcIngressAuthority({
        bootMarker: 'boot-1',
        intentOrigin: 'activity_delivery_intent',
        processStartElapsedRealtimeMilliseconds: 10,
        elapsedRealtimeMilliseconds: 100,
      })).resolves.toBeNull();
      const normalAuthority = await coordinator.captureNativeNfcIngressAuthority({
        bootMarker: 'boot-1',
        intentOrigin: 'activity_delivery_intent',
        processStartElapsedRealtimeMilliseconds: 10,
        elapsedRealtimeMilliseconds: 101,
      });
      expect(normalAuthority).not.toBeNull();

      const foreignSession = {
        ...session,
        userId: '10000000-0000-4000-8000-000000000002',
        membershipId: '30000000-0000-4000-8000-000000000002',
      } as const;
      sessionState = { status: 'authenticated', session: foreignSession };
      authenticatedSnapshot = { generation: 2, session: foreignSession };
      expect(sessionSubscription.listener).toBeDefined();
      sessionSubscription.listener!();
      const authorityPromise = coordinator.captureNativeNfcIngressAuthority({
        bootMarker: 'boot-1',
        intentOrigin: 'process_start_intent',
        processStartElapsedRealtimeMilliseconds: 10,
        elapsedRealtimeMilliseconds: 50,
      });
      let settled = false;
      void authorityPromise.then(() => { settled = true; });
      await Promise.resolve();
      expect(settled).toBe(false);

      delayedCancel.resolve();
      const authority = await authorityPromise;
      expect(authority).toBeNull();
    });

  it.each([
    [{ status: 'context_unavailable' }, null],
    [{ status: 'context_unavailable' }, activeContext()],
    [
      { status: 'runtime_unavailable', reason: 'authentication_unavailable' },
      activeContext(),
    ],
    [
      { status: 'runtime_unavailable', reason: 'storage_unavailable' },
      activeContext(),
    ],
  ] satisfies Array<[MobileSessionState, ReturnType<typeof activeContext> | null]>)(
    'keeps cold-start capture closed for session $status without an eligible local context',
    async (sessionState, localContext) => {
      const database = databaseFake({
        initialize: vi.fn(async () => ({ status: 'ready' })),
        hasProtectedLegacy: vi.fn(async () => false),
        readActiveCaptureContext: vi.fn(async () => localContext),
        queueCount: vi.fn(async () => 0),
        close: vi.fn(async () => undefined),
      });
      const coordinator = new OfflineCaptureCoordinator(
        { async scan() { return { status: 'cancelled' }; } },
        nfcLifecycle(),
        sessionReader(sessionState, null),
        identityStore(),
        () => database,
        leaseClient(),
        new AndroidMonotonicClock({
          async sample() {
            return { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: 600_100 };
          },
        }),
        () => schedulerFake([]),
        emptyOutbox(),
        sequentialUuid([]),
        { bind() {} },
        () => new Date('2026-07-18T10:10:00.000Z'),
      );

      await coordinator.start();
      expect(coordinator.getState()).toEqual({ status: 'inactive' });
      await expect(coordinator.captureNativeNfcIngressAuthority({
        bootMarker: 'boot-1',
        intentOrigin: 'activity_delivery_intent',
        processStartElapsedRealtimeMilliseconds: 0,
        elapsedRealtimeMilliseconds: 600_100,
      })).resolves.toBeNull();
    },
  );

  it('Abnahme LK-6: retries a suspended session before scheduling work on a network hint', async () => {
    const database = databaseFake({
      initialize: vi.fn(async () => ({ status: 'ready' })),
      hasProtectedLegacy: vi.fn(async () => false),
      readActiveCaptureContext: vi.fn(async () => activeContext()),
      queueCount: vi.fn(async () => 0),
      close: vi.fn(async () => undefined),
    });
    const scheduler = schedulerFake([]);
    const trigger = vi.mocked(scheduler.trigger);
    const retryComplete = deferred<void>();
    const retryContext = vi.fn(() => retryComplete.promise);
    const coordinator = new OfflineCaptureCoordinator(
      { async scan() { return { status: 'cancelled' }; } },
      nfcLifecycle(),
      {
        ...sessionReader({ status: 'context_unavailable' }, null, true),
        retryContext,
      },
      identityStore(),
      () => database,
      leaseClient(),
      new AndroidMonotonicClock({
        async sample() {
          return { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: 600_100 };
        },
      }),
      () => scheduler,
      emptyOutbox(),
      sequentialUuid([]),
      { bind() {} },
      () => new Date('2026-07-18T10:10:00.000Z'),
    );
    await coordinator.start();
    trigger.mockClear();

    coordinator.triggerNetworkHint();
    expect(retryContext).toHaveBeenCalledTimes(1);
    expect(trigger).not.toHaveBeenCalled();
    retryComplete.resolve();

    await vi.waitFor(() => expect(trigger).toHaveBeenCalledWith('network_hint'));
  });

  it('reads only the exact still-valid offline manual-target lease projection', async () => {
    const context = activeContext();
    const database = databaseFake({
      initialize: vi.fn(async () => ({ status: 'ready' })),
      hasProtectedLegacy: vi.fn(async () => false),
      readActiveCaptureContext: vi.fn(async () => context),
      listActiveManualTargets: vi.fn(async () => [{
        targetType: 'project',
        targetId: ids.customer,
        displayName: 'Projekt',
      }]),
      queueCount: vi.fn(async () => 0),
      close: vi.fn(async () => undefined),
    });
    const coordinator = new OfflineCaptureCoordinator(
      { async scan() { return { status: 'cancelled' }; } },
      nfcLifecycle(),
      sessionReader({ status: 'context_unavailable' }, null, true),
      identityStore(),
      () => database,
      leaseClient(),
      new AndroidMonotonicClock({
        async sample() {
          return { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: 600_100 };
        },
      }),
      () => schedulerFake([]),
      emptyOutbox(),
      sequentialUuid([]),
      { bind() {} },
      () => new Date('2026-07-18T10:10:00.000Z'),
    );
    await coordinator.start();

    await expect(coordinator.readOfflineManualTargets()).resolves.toEqual({
      status: 'ready',
      validUntil: Date.parse(context.expiresAt),
      targets: [{
        targetType: 'project',
        targetId: ids.customer,
        displayName: 'Projekt',
      }],
    });
    expect(database.listActiveManualTargets).toHaveBeenCalledWith(ids.lease);
  });

  it.each(['stale_clock', 'mismatched_lease'] as const)(
    'fails the offline manual-target projection closed for %s',
    async (scenario) => {
      let sampleCount = 0;
      let contextCount = 0;
      const database = databaseFake({
        initialize: vi.fn(async () => ({ status: 'ready' })),
        hasProtectedLegacy: vi.fn(async () => false),
        readActiveCaptureContext: vi.fn(async () => {
          contextCount += 1;
          return scenario === 'mismatched_lease' && contextCount > 1
            ? { ...activeContext(), leaseId: '70000000-0000-4000-8000-000000000099' }
            : activeContext();
        }),
        listActiveManualTargets: vi.fn(async () => []),
        queueCount: vi.fn(async () => 0),
        close: vi.fn(async () => undefined),
      });
      const coordinator = new OfflineCaptureCoordinator(
        { async scan() { return { status: 'cancelled' }; } },
        nfcLifecycle(),
        sessionReader({ status: 'context_unavailable' }, null, true),
        identityStore(),
        () => database,
        leaseClient(),
        new AndroidMonotonicClock({
          async sample() {
            sampleCount += 1;
            return {
              bootMarker: scenario === 'stale_clock' && sampleCount > 1 ? 'boot-2' : 'boot-1',
              elapsedRealtimeMilliseconds: 600_100,
            };
          },
        }),
        () => schedulerFake([]),
        emptyOutbox(),
        sequentialUuid([]),
        { bind() {} },
        () => new Date('2026-07-18T10:10:00.000Z'),
      );
      await coordinator.start();
      await expect(coordinator.readOfflineManualTargets()).resolves.toEqual({
        status: 'protected',
      });
      expect(database.listActiveManualTargets).not.toHaveBeenCalled();
    },
  );

  it('invalidates capture and removes only the active lookup key on explicit logout', async () => {
    const database = databaseFake({
      initialize: vi.fn(async () => ({ status: 'ready' })),
      hasProtectedLegacy: vi.fn(async () => false),
      queueCount: vi.fn(async () => 0),
      invalidateCapture: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    });
    const removeActiveLookupKey = vi.fn(async () => undefined);
    const coordinator = new OfflineCaptureCoordinator(
      { async scan() { return { status: 'cancelled' }; } },
      nfcLifecycle(),
      sessionReader({ status: 'unauthenticated', reason: 'not_signed_in' }, null),
      identityStore(removeActiveLookupKey),
      () => database,
      leaseClient(),
      new AndroidMonotonicClock({
        async sample() { return { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: 100 }; },
      }),
      () => schedulerFake([]),
      emptyOutbox(),
      sequentialUuid([]),
    );
    await coordinator.start();
    await coordinator.onExplicitLogout();
    expect(database.invalidateCapture).toHaveBeenCalledTimes(1);
    expect(removeActiveLookupKey).toHaveBeenCalledTimes(1);
    expect(coordinator.getState()).toEqual({ status: 'inactive' });
  });

  it.each([
    ['secure_identity', 'P01', {
      status: 'protected_pending',
      reason: 'local_evidence_protected',
    }],
    ['database_initialization', 'P02', {
      status: 'secure_storage_unavailable',
    }],
    ['database_integrity', 'P03', {
      status: 'protected_pending',
      reason: 'local_evidence_protected',
    }],
    ['database_migration', 'P04', {
      status: 'protected_pending',
      reason: 'local_evidence_protected',
    }],
    ['legacy_import', 'P05', {
      status: 'protected_pending',
      reason: 'legacy_membership_unknown',
    }],
    ['owner_binding', 'P06', {
      status: 'protected_pending',
      reason: 'identity_mismatch',
    }],
    ['lease_completeness', 'P07', {
      status: 'protected_pending',
      reason: 'local_evidence_protected',
    }],
    ['lease_activation', 'P08', {
      status: 'unavailable',
    }],
    ['scheduler_durable', 'P09', {
      status: 'protected_pending',
      reason: 'local_evidence_protected',
    }],
  ] as const)('classifies the exact %s pre-scan origin opaquely', async (
    origin,
    protection,
    state,
  ) => {
    const coordinator = protectedOriginCoordinator(origin);

    await coordinator.start();

    expect(coordinator.getState()).toEqual(state);
    expect(coordinator.getState().protection).toEqual([protection]);
  });

  it('logs the P04 class with only the sanitized SQLite code and message', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const native = new MemoryOfflineDatabase();
      const execute = native.execAsync.bind(native);
      native.execAsync = async (source) => {
        if (source.includes('CREATE TABLE offline_owner')) {
          throw Object.assign(new Error(
            "Call to function 'NativeDatabase.execAsync' has been rejected.\n"
            + '→ Caused by: near "generation_state": syntax error',
          ), { code: 'ERR_INTERNAL_SQLITE_ERROR' });
        }
        await execute(source);
      };
      const database = new OfflineCaptureDatabase(
        async () => native,
        new Uint8Array(32).fill(8),
      );
      const coordinator = protectedOriginCoordinator('database_migration', database);

      await coordinator.start();

      expect(consoleError).toHaveBeenCalledTimes(1);
      const [serialized] = consoleError.mock.calls[0]!;
      expect(JSON.parse(String(serialized))).toEqual({
        protectionClass: 'P04',
        sqliteErrorCode: 'ERR_INTERNAL_SQLITE_ERROR',
        message: 'near "generation_state": syntax error',
      });
      expect(coordinator.getState().protection).toEqual(['P04']);
    } finally {
      consoleError.mockRestore();
    }
  });
});

function protectedOriginCoordinator(
  origin:
    | 'secure_identity'
    | 'database_initialization'
    | 'database_integrity'
    | 'database_migration'
    | 'legacy_import'
    | 'owner_binding'
    | 'lease_completeness'
    | 'lease_activation'
    | 'scheduler_durable',
  databaseOverride?: OfflineCaptureDatabase,
): OfflineCaptureCoordinator {
  const initialized = origin === 'database_integrity'
    ? { status: 'protected' as const, reason: 'cipher_integrity_failed' as const }
    : origin === 'database_migration'
      ? { status: 'migration_failed' as const }
      : { status: 'ready' as const };
  const database = databaseOverride ?? databaseFake({
    initialize: vi.fn(async () => initialized),
    hasProtectedLegacy: vi.fn(async () => origin === 'legacy_import'),
    bindOwner: vi.fn(async () => origin === 'owner_binding'
      ? { status: 'protected' as const, reason: 'identity_mismatch' as const }
      : { status: 'ready' as const }),
    activateLease: vi.fn(async () => origin === 'lease_activation'
      ? { status: 'protected' as const, reason: 'corrupt_row' as const }
      : { status: 'ready' as const }),
    readActiveCaptureContext: vi.fn(async () => null),
    queueCount: vi.fn(async () => 0),
    close: vi.fn(async () => undefined),
  });
  const protectedIdentity = {
    async loadOrCreate() {
      return { status: 'protected' as const, reason: 'missing_key' as const };
    },
    async removeActiveLookupKey() {},
  } as unknown as OfflineInstallationIdentityStore;
  const completeLease = leaseClient();
  const lease = origin === 'lease_completeness'
    ? {
        ...completeLease,
        async issueCompleteV3() {
          return { status: 'incomplete_or_oversize' as const };
        },
      }
    : completeLease;
  return new OfflineCaptureCoordinator(
    { async scan() { return { status: 'cancelled' }; } },
    nfcLifecycle(),
    sessionReader({ status: 'authenticated', session }, snapshot),
    origin === 'secure_identity' ? protectedIdentity : identityStore(),
    () => {
      if (origin === 'database_initialization') {
        throw new Error('closed database initialization failure');
      }
      return database;
    },
    lease,
    new AndroidMonotonicClock({
      async sample() {
        return { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: 100 };
      },
    }),
    () => {
      if (origin === 'scheduler_durable') {
        throw new Error('closed scheduler durable failure');
      }
      return schedulerFake([]);
    },
    emptyOutbox(),
    sequentialUuid([ids.command]),
  );
}

async function feedbackProductionHarness(appendStatus: 'ready' | 'full' = 'ready', review: number | null = null) {
  let queueCount = 0;
  const database = databaseFake({
    readReviewPendingSequence: vi.fn(async () => review),
    initialize: vi.fn(async () => ({ status: 'ready' })),
    hasProtectedLegacy: vi.fn(async () => false),
    bindOwner: vi.fn(async () => ({ status: 'ready' })),
    activateLease: vi.fn(async () => ({ status: 'ready' })),
    queueCount: vi.fn(async () => queueCount),
    lookupActiveItem: vi.fn(async () => ({
      itemType: 'nfc_assignment' as const,
      leaseId: ids.lease,
      leaseItemId: ids.item,
      assignmentId: ids.assignment,
      nfcTagId: ids.tag,
      targetType: 'customer',
      targetId: ids.customer,
      displayName: 'Kunde',
      issuedAt: '2026-07-18T10:00:00.000Z',
      expiresAt: '2026-07-18T22:00:00.000Z',
      activationBootMarker: 'boot-1',
      activationMonotonicMilliseconds: 100,
    })),
    readActiveCaptureContext: vi.fn(async () => activeContext()),
    appendEvent: vi.fn(async (draft) => {
      if (appendStatus === 'full') return { status: 'full' as const };
      queueCount = 1;
      return {
        status: 'ready' as const,
        command: { ...draft, deviceSequence: 1 },
      };
    }),
    invalidateCapture: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  });
  const scheduler = controllableScheduler();
  let monotonicMilliseconds = 100;
  const coordinator = new OfflineCaptureCoordinator(
    {
      async scan(): Promise<NfcScanCaptureResult> {
        return {
          status: 'captured',
          payload: createCanonicalNfcUidPayload('04AABBCC'),
          capturedAt: createTimestamp('2026-07-18T10:05:00.000Z'),
        };
      },
    },
    nfcLifecycle(),
    sessionReader({ status: 'authenticated', session }, snapshot),
    identityStore(),
    () => database,
    leaseClient(),
    new AndroidMonotonicClock({
      async sample() {
        monotonicMilliseconds += 100;
        return { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: monotonicMilliseconds };
      },
    }),
    () => scheduler.scheduler,
    emptyOutbox(),
    sequentialUuid([ids.command, ids.event, ids.receipt]),
  );
  const states: ProductScanState['status'][] = [];
  const feedback = { perform: vi.fn(async () => undefined) };
  const announce = vi.fn();
  const scanFeedback = new ScanFeedbackCoordinator(coordinator, feedback, announce);
  await coordinator.start();
  coordinator.subscribe(() => states.push(coordinator.getState().status));
  scanFeedback.start();
  return {
    coordinator,
    scheduler,
    feedback, announce,
    states,
    setQueueCount(value: number) { queueCount = value; },
  };
}

function databaseFake(
  methods: Record<string, ReturnType<typeof vi.fn>>,
): OfflineCaptureDatabase & Record<string, ReturnType<typeof vi.fn>> {
  return {
    readConfirmedOwnTime:vi.fn(async()=>null),
    readOwnTimeEvidence:vi.fn(async()=>[]),
    clearConfirmedOwnTime:vi.fn(async()=>{}),
    readOwner:vi.fn(async()=>null),
    readRestoreReviews: vi.fn(async()=>[]),
    readUntransferredCaptures: vi.fn(async()=>[]),
    readReviewPendingSequence: vi.fn(async () => null),
    ...methods,
  } as unknown as OfflineCaptureDatabase
    & Record<string, ReturnType<typeof vi.fn>>;
}

function schedulerFake(order: string[]): OfflineSyncScheduler {
  const listeners = new Set<() => void>();
  const scheduler = {
    start: vi.fn(),
    stop: vi.fn(),
    subscribe: vi.fn((listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    getState: vi.fn(() => ({ status: 'idle', queueCount: 0 })),
    trigger: vi.fn(async () => {
      order.push('trigger');
      return { status: 'idle', queueCount: 0 };
    }),
  };
  return scheduler as unknown as OfflineSyncScheduler;
}

function controllableScheduler(): {
  readonly scheduler: OfflineSyncScheduler;
  readonly publish: (state: OfflineSyncSchedulerState) => void;
} {
  const listeners = new Set<() => void>();
  let state: OfflineSyncSchedulerState = { status: 'idle', queueCount: 0 };
  const scheduler = {
    start: vi.fn(),
    stop: vi.fn(),
    subscribe: vi.fn((listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    getState: vi.fn(() => state),
    trigger: vi.fn(async () => state),
  } as unknown as OfflineSyncScheduler;
  return {
    scheduler,
    publish(next) {
      state = Object.freeze(next);
      for (const listener of listeners) listener();
    },
  };
}

function identityStore(removeActiveLookupKey = vi.fn(async () => undefined)) {
  return {
    async loadOrCreate() {
      return {
        status: 'ready',
        secrets: {
          installationBinding: binding,
          lookupKey: new Uint8Array(32).fill(7),
          databaseKey: new Uint8Array(32).fill(8),
        },
      };
    },
    removeActiveLookupKey,
  } as unknown as OfflineInstallationIdentityStore;
}

function leaseClient(withManual = false,withBreak = false): OfflineCaptureLeaseApiPort {
  const issueCompleteV3 = async () => {
    const items = [{
      itemType: 'nfc_assignment' as const,
      subjectType: 'work' as const,
      itemId: ids.item,
      lookup: mobileLookupHmac(new Uint8Array(32).fill(7), 'nfc:uid:v1:04AABBCC'),
      assignmentId: ids.assignment,
      nfcTagId: ids.tag,
      targetType: 'customer' as const,
      targetId: ids.customer,
      displayName: 'Kunde',
      assignmentRowVersion: 1,
      targetRowVersion: 1,
    }, ...(withManual ? [{
      itemId: 'a0000000-0000-4000-8000-000000000002', itemType: 'manual_target' as const,
      subjectType: 'work' as const, targetType: 'customer' as const, targetId: ids.customer,
      displayName: 'Kunde', targetRowVersion: 1,
    }] : []),...(withBreak ? [{itemId:'a0000000-0000-4000-8000-000000000003',itemType:'manual_break' as const,subjectType:'break' as const,displayName:'Pause' as const}] : [])];
    return {
      status: 'ready' as const,
      idempotentRetry: false,
      page: {
        leaseSchemaVersion: 3 as const,
        manifestVersion: 3 as const,
        leaseId: ids.lease,
        installationId: ids.installation,
        identityBindingId: ids.identity,
        userId: ids.user,
        organizationId: ids.organization,
        membershipId: ids.membership,
        membershipRowVersion: 1,
        role: 'employee' as const,
        issuedAt: '2026-07-18T10:00:00.000Z',
        expiresAt: '2026-07-18T22:00:00.000Z',
        configurationRevision: '2'.repeat(64),
        itemCount: items.length,
        serializedBytes: new TextEncoder().encode(JSON.stringify(items)).byteLength,
        manifestDigest: mobileManifestDigestV3(items),
        items,
        nextCursor: null,
      },
    };
  };
  return { issueCompleteV3 };
}

function sessionReader(
  state: MobileSessionState,
  authenticatedSnapshot: ProductScanSessionSnapshot | null,
  offlineCaptureRestorationAllowed = false,
): OfflineCaptureSessionReader {
  const offlineSnapshot: InternalOfflineRestorationSnapshot | null =
    state.status === 'context_unavailable' && offlineCaptureRestorationAllowed
      ? {
          generation: 1,
          restorationRevision: 1,
          source: 'provider_suspended',
        }
      : null;
  return {
    getState: () => state,
    isOfflineCaptureRestorationAllowed: () => offlineCaptureRestorationAllowed,
    captureOfflineRestorationSnapshot: () => offlineSnapshot,
    isOfflineRestorationSnapshotCurrent: (candidate) => candidate === offlineSnapshot,
    capture: () => authenticatedSnapshot,
    isCurrent: (candidate) => candidate === authenticatedSnapshot,
    subscribe: () => () => undefined,
    retryContext: vi.fn(async () => undefined),
  };
}

function nfcLifecycle(): NfcCaptureLifecyclePort {
  return {
    async checkCapability() { return 'ready'; },
    async cancelCapture() {},
    async stop() {},
  };
}

function emptyOutbox(): LifecycleEvidenceOutbox {
  return {
    async read() { return null; },
    async write() {},
    async clear() {},
  };
}

function sequentialUuid(values: readonly string[]): () => string {
  let index = 0;
  return () => values[index++] ?? 'ffffffff-ffff-4fff-8fff-ffffffffffff';
}

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function activeContext() {
  return {
    organizationId: ids.organization,
    userId: ids.user,
    membershipId: ids.membership,
    role: 'employee' as const,
    leaseId: ids.lease,
    installationId: ids.installation,
    identityBindingId: ids.identity,
    issuedAt: '2026-07-18T10:00:00.000Z',
    expiresAt: '2026-07-18T22:00:00.000Z',
    activationBootMarker: 'boot-1',
    activationMonotonicMilliseconds: 100,
  };
}

async function accountHarness(newBusiness=false,withBreak=false,decide?:(command:OfflineLifecycleEventCommandV3)=>OfflineCanonicalDecision,branding?:MobileBranding,
  reviewsGet?: (url: URL) => Promise<import('../../src/transport/AuthenticatedHttpRequestExecutor').AuthenticatedHttpResult>,
  recovery: Pick<import('../../src/offline/OfflineLifecycleClient').OfflineLifecycleApiPort,'offerEvidence'|'discoverRecovery'> = {}) {
  const root = mkdtempSync(join(tmpdir(), 't076-coordinator-'));
  const values = new Map<string, string>();
  const listeners = new Set<() => void>();
  let offline=false,signedOut=false,initializing=false;
  let stateOverride:MobileSessionState|null=null;
  let clockSkew=0,elapsed=100;
  const restoration:InternalOfflineRestorationSnapshot={generation:1,restorationRevision:1,source:"backend_context_unavailable"};
  let active: ProductScanSessionSnapshot = { generation: 1, session:newBusiness ? {...session,role:'administrator'} : session };
  const reader: OfflineCaptureSessionReader = {
    ...sessionReader({ status: 'authenticated', session }, active),
    capture: () => stateOverride||initializing||offline||signedOut ? null : active, isCurrent: candidate => !stateOverride&&!initializing&&!offline&&!signedOut && candidate === active,
    getState: () => stateOverride ?? (initializing ? {status:'initializing'} : signedOut ? {status:'signed_out'} : offline ? {status:'context_unavailable'} : { status: 'authenticated', session: active.session }),
    isOfflineCaptureRestorationAllowed:()=>!initializing&&offline,
    captureOfflineRestorationSnapshot:()=>offline ? restoration : null,
    isOfflineRestorationSnapshotCurrent:candidate=>offline && candidate===restoration,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
  };
  let seed = 0, time = Date.parse('2026-07-18T10:00:00.000Z');
  const databases: OfflineCaptureDatabase[] = [];
  let currentDb!: OfflineCaptureDatabase, scheduler!: OfflineSyncScheduler;
  const factory = (key: Uint8Array, name?: string) => {
    const db = new OfflineCaptureDatabase(async filename => new NodeSqliteOfflineConnection(join(root, filename)), key, name);
    databases.push(db); return db;
  };
  const storage = new OfflineAccountStorage({
    isAvailableAsync: async () => true,
    getItemAsync: async key => values.get(key) ?? null,
    setItemAsync: async (key, value) => { values.set(key, value); },
    deleteItemAsync: async key => { values.delete(key); },
  }, async length => new Uint8Array(length).fill(++seed), factory, {
    list: async () => readdirSync(root), remove: async () => { throw new Error('Same-process deletion forbidden'); },
  });
  const bindings: string[] = [];
  const sent: Array<Pick<import('@taptime/offline-sync-contract').OfflineLifecycleEventCommandV3,'deviceSequence'|'expectedMembershipId'|'workEvent'>> = [];
  const records = new Map<string, {workEventId: string; receiptId: string; deviceSequence: number; decision?: OfflineCanonicalDecision}>();
  const rollbackRequests: {path:string;body:string}[] = [];
  const h = { rollbackRequests, sun:false, renewLeaseClock:false, hasTag: !newBusiness, mode: 'archived', bindings, sent, legacyBlocked: false, ingestGate: null as Promise<void> | null, reconcileGate: null as Promise<void> | null, reconcileWaiting: false, sampleGate: null as Promise<void> | null, sampleWaiting: false,
    advance: () => { time += OFFLINE_ARCHIVE_POLL_MILLISECONDS; },
    tick:(milliseconds=10000)=>{time+=milliseconds;},
    now:()=>new Date(time+clockSkew).toISOString(),
    setClockSkew:(milliseconds:number)=>{clockSkew=milliseconds;},
    elapseMonotonic:(milliseconds:number)=>{elapsed+=milliseconds;},
    setSessionState:(state:MobileSessionState)=>{stateOverride=state;for(const l of listeners)l();},
    logout:()=>{signedOut=true;for(const l of listeners)l();},
    suspend:()=>{offline=true;for(const l of listeners)l();},
    initializing:(value:boolean)=>{initializing=value;if(!value)for(const l of listeners)l();},
    change: (next: ProductSessionContext) => { signedOut=false;offline=false;active = { generation: active.generation + 1, session: next }; for (const l of listeners) l(); },
    database: () => currentDb, scheduler: () => scheduler };
  const decision = { status: 'time_entry_started' as const, timeEntryId: ids.event };
  const client = {
    ...recovery,
    async reconcile(eventIds: readonly string[]) { if (h.reconcileGate) { h.reconcileWaiting = true; await h.reconcileGate; } return { status: 'ready' as const, records: eventIds.flatMap(id => {
      const record = records.get(id); return record ? [{ ...record, archiveStatus: h.mode === 'unarchived' ? 'archive_pending' as const : 'offsite_archived' as const,
        result: { status: 'synchronized' as const, decision:record.decision??decision } }] : [];
    }) }; },
    async ingest(command: import('@taptime/offline-sync-contract').OfflineLifecycleEventCommandV3) {
      sent.push(command);
      if (h.ingestGate) await h.ingestGate;
      if (h.mode === 'v5_rollback') {
        return new OfflineLifecycleClient(new URL('https://test.invalid'), {
          async post(url, body) {
            rollbackRequests.push({path:url.pathname,body});
            return {status:'response',statusCode:404,contentType:'text/html',body:'Not Found'};
          },
        }).ingest(command);
      }
      if (h.mode === 'update_required') return { status: 'update_required' as const };
      if (h.mode === 'authority_rejected') return { status: 'authority_rejected' as const };
      if (h.mode === 'server_delay') return { status:'unavailable' as const, retryAfterSeconds:90 };
      if (h.mode === 'unconfirmed') return { status: 'unavailable' as const };
      if (h.mode === 'endpoint_unavailable') return {status:'system_failure' as const,reason:'http_404'};
      if (h.mode === 'conflict') return command.deviceSequence===1
        ? {status:'conflict' as const,reason:'event_content_conflict' as const}
        : {status:'pending' as const,reason:'sequence_gap' as const};
      const identity = { workEventId: command.workEvent.id, receiptId: command.receipt.id, deviceSequence: command.deviceSequence };
      const override=decide?.(command)??(h.mode==='t107_stop_after_pause' ? command.workEvent.subject.type==='break'
        ? {status:'break_stopped' as const,timeEntryId:ids.event,breakIntervalId:ids.receipt}
        : {status:'time_entry_stopped' as const,timeEntryId:ids.event} : undefined);
      records.set(identity.workEventId, {...identity,decision:override});
      if (h.mode === 'lost_reply') return {status:'unavailable' as const};
      return h.mode === 'review_pending'
        ? { ...identity, status: 'review_pending' as const, idempotentRetry: false, archiveStatus: 'offsite_archived' as const, reason: 'capture_clock_unverified' as const }
        : { ...identity, status: 'synchronized' as const, idempotentRetry: false, archiveStatus: h.mode === 'unarchived' ? 'archive_pending' as const : 'offsite_archived' as const, decision:override??decision };
    },
    async readReviewState() { return { status: 'unavailable' as const }; },
  };
  const lifecycle = nfcLifecycle();
  const coordinator = new OfflineCaptureCoordinator({ async scan() { return { status: 'captured',
    payload: createCanonicalNfcUidPayload('04AABBCC'), ...(h.sun ? {sunProof:proof} : {}), capturedAt: createTimestamp(h.now()) }; } }, lifecycle, reader,
    storage, factory, { async issueCompleteV3(request) {
      bindings.push(request.installationBinding);
      const result = await leaseClient(true,withBreak).issueCompleteV3!(request);
      if (result.status !== 'ready') throw new Error('Invalid fixture');
      const items = (h.hasTag ? result.page.items : []).map(item => item.itemType === 'nfc_assignment'
        ? { ...item, lookup: mobileLookupHmac(decodeBase64Url32(request.lookupKey)!, 'nfc:uid:v1:04AABBCC') } : item);
      const card = items[0];
      if (card?.itemType === 'nfc_assignment') items.push({...card,
        itemId:'a0000000-0000-4000-8000-000000000004',assignmentId:ids.receipt,nfcTagId:ids.event,
        lookup:mobileLookupHmac(decodeBase64Url32(request.lookupKey)!, 'nfc:uid:v1:04DDEEFF')});
      return { ...result, page: { ...result.page, ...(h.renewLeaseClock?{issuedAt:new Date(time).toISOString(),expiresAt:new Date(time+Date.parse(result.page.expiresAt)-Date.parse(result.page.issuedAt)).toISOString()}:{}), organizationId: active.session.organizationId, userId: active.session.userId, membershipId: active.session.membershipId, role:active.session.role,
        leaseId: `70000000-0000-4000-8000-${String(bindings.length).padStart(12, '0')}`,
        items, itemCount:items.length, manifestDigest: mobileManifestDigestV3(items), serializedBytes: new TextEncoder().encode(JSON.stringify(items)).byteLength } };
    } }, new AndroidMonotonicClock({ async sample() {
      if (h.sampleGate) { h.sampleWaiting = true; await h.sampleGate; h.sampleGate = null; }
      return { bootMarker: 'boot-1', elapsedRealtimeMilliseconds: elapsed, processStartElapsedRealtimeMilliseconds:0, wallClockMilliseconds: time+clockSkew };
    } }), (db, authority) => {
      currentDb = db;
      scheduler = new OfflineSyncScheduler(db, client as import('../../src/offline/OfflineLifecycleClient').OfflineLifecycleApiPort,
        { async ingest() { return { status: 'unavailable' }; } }, authority, () => time, () => 0.5,
        { schedule() { return 1; }, cancel() {} }); return scheduler;
    }, { ...emptyOutbox(), async read() {
      return h.legacyBlocked ? { kind: 'protected_v1', binding: {organizationId: ids.organization, userId: ids.user}, command: {} } as unknown as import('../../src/scan/LifecycleEvidenceOutbox').StoredLifecycleEvidence : null;
    } }, (() => { let id = 0; return () => `f0000000-0000-4000-8000-${String(++id).padStart(12, '0')}`; })(),
    { bind() {} }, () => new Date(time+clockSkew), storage,undefined,branding, reviewsGet && (() =>
      new OfflineLifecycleClient(new URL('https://api.example.invalid'), {
        get: reviewsGet, post: async () => { throw Error('Expected GET'); },
      }).readRestoreReviews()));
  await coordinator.start(); await scheduler.whenIdle();
  return { ...h, get mode() { return h.mode; }, set mode(value: string) { h.mode = value; },
    get legacyBlocked() { return h.legacyBlocked; }, set legacyBlocked(value: boolean) { h.legacyBlocked = value; },
    get ingestGate() { return h.ingestGate; }, set ingestGate(value: Promise<void> | null) { h.ingestGate = value; },
    get reconcileGate() { return h.reconcileGate; }, set reconcileGate(value: Promise<void> | null) { h.reconcileGate = value; },
    get reconcileWaiting() { return h.reconcileWaiting; },
    get sampleWaiting() { return h.sampleWaiting; }, get sampleGate() { return h.sampleGate; }, set sampleGate(value: Promise<void> | null) { h.sampleGate = value; },
    get sun(){return h.sun;},set sun(value:boolean){h.sun=value;},get renewLeaseClock(){return h.renewLeaseClock;},set renewLeaseClock(value:boolean){h.renewLeaseClock=value;},get hasTag(){return h.hasTag;},set hasTag(value:boolean){h.hasTag=value;},coordinator, reader, lifecycle, async close() { await coordinator.stop(); for (const db of databases) await db.close(); rmSync(root, {recursive: true, force: true}); } };
}

// Real V5 file as shipped before T-080, including an unsent employee event.
async function seedV5PendingRoleChange(
  connection: NodeSqliteOfflineConnection,
  page: import('@taptime/offline-sync-contract').OfflineCaptureLeasePageV3,
) {
  await connection.execAsync(OFFLINE_SCHEMA_V5 + 'PRAGMA user_version = 5;');
  await connection.runAsync('INSERT INTO offline_owner VALUES (1, ?, ?, ?, ?, ?, ?, 1, NULL, 0)',
    [ids.organization, ids.user, ids.membership, mobileSha256Hex(decodeBase64Url32(binding)!), ids.installation, ids.identity]);
  await connection.runAsync(`INSERT INTO offline_lease_generations VALUES
    (?, ?, ?, ?, ?, ?, 1, 'employee', ?, ?, ?, ?, ?, ?, 'boot-1', 100, 2, 2, 'active')`,
    [ids.lease, ids.installation, ids.identity, ids.organization, ids.user, ids.membership,
      page.issuedAt, page.expiresAt, page.configurationRevision, page.itemCount, page.serializedBytes, page.manifestDigest]);
  const item = page.items[0]!;
  if (item.itemType !== 'nfc_assignment' || item.subjectType !== 'work') throw new Error('Expected work tag');
  await connection.runAsync(`INSERT INTO offline_lease_items VALUES
    (?, ?, 'nfc_assignment', 'work', ?, ?, ?, 'customer', ?, ?, 1, 1)`,
    [ids.lease, item.itemId, item.lookup, ids.assignment, ids.tag, ids.customer, item.displayName]);
  const command = { organizationId: ids.organization, expectedMembershipId: ids.membership,
    leaseId: ids.lease, leaseItemId: ids.item, installationBinding: binding, deviceSequence: 1,
    provenanceVersion: 1, clock: { bootMarker: 'boot-1', monotonicAnchorMilliseconds: 100,
      monotonicDeltaMilliseconds: 200, wallClockAnchor: page.issuedAt,
      clockProofStatus: 'verified_same_boot', clockProofVersion: 1 },
    workEvent: { id: ids.event, assignmentId: ids.assignment, nfcTagId: ids.tag,
      target: { targetType: 'customer', targetId: ids.customer }, occurredAt: '2026-07-18T10:00:00.200Z' },
    receipt: { id: ids.receipt, attemptNumber: 1 } };
  const evidence = JSON.stringify(command);
  await connection.runAsync(`INSERT INTO offline_event_queue VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, NULL)`,
    [1, ids.event, ids.receipt, ids.lease, ids.item, evidence, new TextEncoder().encode(evidence).length]);
}

async function sqliteSnapshot(connection: NodeSqliteOfflineConnection): Promise<Record<string, unknown[]>> {
  const tables = await connection.getAllAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
  return Object.fromEntries(await Promise.all(tables.map(async ({ name }) => [name,
    await connection.getAllAsync(`SELECT * FROM "${name.replaceAll('"', '""')}" ORDER BY rowid`)])));
}

const t107ActiveRecord={timeRecordId:ids.event,source:'canonical' as const,targetType:'customer' as const,targetId:ids.customer,targetDisplayName:'Kunde',status:'started' as const,startedAt:'2026-07-18T08:00:00Z',stoppedAt:null,startedVia:'manual' as const,stoppedVia:null,breakStartedAt:null};
function activeControls(coordinator:OfflineCaptureCoordinator){
 const runtime=new DefaultProductMobileRuntime({} as ProductSessionRuntimeOwner,{start(){},stop(){}},{} as ProductServerTransport,coordinator,{} as ProductAdministrationRuntimeOwner,undefined,undefined,undefined,coordinator);
 const capture=new OfflineActiveCapture(runtime.offlineManual);capture.start();return capture;
}

it('T149b opens the cached brand before the first restored offline view and revokes it synchronously',async()=>{
  const send = vi.fn<typeof fetch>();
  const branding = new MobileBranding('https://api.example.invalid/',send,async()=>{});
  const h = await accountHarness(false,false,undefined,branding);
  try {
    const cached = {etag:'"original"',organizationName:brandResponse.organizationName,branding:sampleBrand};
    await h.database().saveBranding(session,cached);
    await h.coordinator.stop();
    h.suspend();
    const firstOffline: Array<ReturnType<typeof h.coordinator.getBranding>> = [];
    const unsubscribe = h.coordinator.subscribe(()=>{
      if (h.coordinator.getState().status === 'offline_ready') firstOffline.push(h.coordinator.getBranding());
    });
    try {
      await h.coordinator.start();
      expect(firstOffline[0]).toEqual(cached);
      expect(send).not.toHaveBeenCalled();
      const revoked = vi.spyOn(h.reader,'isOfflineRestorationSnapshotCurrent').mockReturnValueOnce(false);
      expect(h.coordinator.getBranding()).toBeNull();
      revoked.mockRestore();
      h.change({...session,userId:ids.event});
      expect(h.coordinator.getBranding()).toBeNull();
    } finally {unsubscribe();}
  } finally {await h.close();}
});

describe('T154 restore notices', () => {
  const row = {workEventId:ids.event,occurredAt:'2026-07-18T10:00:00.000Z'};
  const response = (reviews: {workEventId:string;occurredAt:string}[], totalCount = reviews.length) => ({
    status:'response' as const,statusCode:200,contentType:'application/json',body:JSON.stringify({reviews,totalCount}),
  });
  it('merges local and server rows, keeps an archived open case and clears it on the next completed run',async()=>{
    const get = vi.fn(async (_url:URL)=>response([row]));
    const h = await accountHarness(false,false,undefined,undefined,get);
    try {
      await vi.waitFor(()=>expect(h.coordinator.getState().restoreReviews).toEqual([row]));
      expect(get.mock.calls.every(([url])=>url.pathname==='/v1/restore-recovery/reviews')).toBe(true);
      const local = vi.spyOn(h.database(),'readRestoreReviews').mockResolvedValue([row]);
      await h.coordinator.refreshOfflineGrant();
      await vi.waitFor(()=>expect(local).toHaveBeenCalled());
      expect(h.coordinator.getState().restoreReviews).toEqual([row]);
      local.mockResolvedValue([]);
      await h.coordinator.refreshOfflineGrant();
      await h.scheduler().whenIdle();
      expect(h.coordinator.getState().restoreReviews).toEqual([row]);
      get.mockResolvedValue(response([]));
      await h.scheduler().trigger('manual');
      await vi.waitFor(()=>expect(h.coordinator.getState().restoreReviews).toBeUndefined());
    } finally { await h.close(); }
  });
  it('keeps a closed case with a local receipt visible until archival removes that receipt',async()=>{
    const get = vi.fn(async (_url:URL)=>response([row]));
    const h = await accountHarness(false,false,undefined,undefined,get);
    try {
      const local = vi.spyOn(h.database(),'readRestoreReviews').mockResolvedValue([row]);
      await h.coordinator.refreshOfflineGrant();
      await h.scheduler().whenIdle();
      get.mockResolvedValue(response([]));
      await h.scheduler().trigger('manual');
      expect(h.coordinator.getState().restoreReviews).toEqual([row]);
      local.mockResolvedValue([]);
      await h.coordinator.refreshOfflineGrant();
      await vi.waitFor(()=>expect(h.coordinator.getState().restoreReviews).toBeUndefined());
    } finally { await h.close(); }
  });
  it('T156 skips sixty idle archive polls after an empty response and still refreshes after transmission',async()=>{
    const get = vi.fn(async (_url:URL)=>response([]));
    const h = await accountHarness(false,false,undefined,undefined,get);
    try {
      await h.scheduler().whenIdle();
      expect(get).toHaveBeenCalled();
      get.mockClear();
      for (let minute = 0; minute < 60; minute++) {
        h.advance();
        await h.scheduler().reconcileArchives();
      }
      expect(get).not.toHaveBeenCalled();
      await h.scheduler().trigger('manual');
      expect(get).toHaveBeenCalledTimes(1);
    } finally { await h.close(); }
  });
  it('T156 retries archive reads until the session has its first valid server response',async()=>{
    const get = vi.fn(async (_url:URL)=>({...response([]),statusCode:503}));
    const h = await accountHarness(false,false,undefined,undefined,get);
    try {
      await h.scheduler().whenIdle();
      get.mockClear();
      get.mockResolvedValue(response([]));
      await h.scheduler().reconcileArchives(true);
      expect(get).toHaveBeenCalledTimes(1);
      await h.scheduler().reconcileArchives(true);
      expect(get).toHaveBeenCalledTimes(1);
    } finally { await h.close(); }
  });
  it('T156 polls while a local intake receipt is present with an empty server page',async()=>{
    const get = vi.fn(async (_url:URL)=>response([]));
    const h = await accountHarness(false,false,undefined,undefined,get);
    try {
      vi.spyOn(h.database(),'hasRestoreReview').mockResolvedValue(true);
      await h.scheduler().whenIdle();
      get.mockClear();
      await h.scheduler().reconcileArchives(true);
      await vi.waitFor(()=>expect(get).toHaveBeenCalledTimes(1));
    } finally { await h.close(); }
  });
  it('T156 reads after deleting the last local receipt despite an empty last server page',async()=>{
    let restored = false, archived = false;
    const get = vi.fn(async (_url:URL)=>response([]));
    const operation = {id:ids.lease,activatedAt:'2026-07-18T10:01:00Z',target:{kind:'latest' as const}};
    const h = await accountHarness(false,false,undefined,undefined,get,{
      discoverRecovery:async()=>({contractVersion:1,operation:restored ? operation : null}),
      offerEvidence:async command=>({status:'recovery_pending',operationId:command.operationId,evidenceId:ids.item,
        workEventId:command.evidence.workEvent.id,receiptId:command.evidence.receipt.id,deviceSequence:command.evidence.deviceSequence,
        evidenceDigest:mobileSha256Hex(command.contractVersion===2 ? encodeRestoreEvidenceV2(command) : encodeRestoreEvidenceV1(command)),
        reason:'origin_lost',archiveStatus:archived ? 'offsite_archived' : 'archive_pending',idempotentRetry:archived}),
    });
    try {
      h.mode = 'unconfirmed';
      await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer});
      await h.scheduler().whenIdle();
      restored = true;
      await h.scheduler().trigger('restore_check');
      expect(await h.database().hasRestoreReview()).toBe(true);
      archived = true;
      get.mockClear();
      await h.scheduler().reconcileArchives(true);
      expect(await h.database().hasRestoreReview()).toBe(false);
      expect(get).toHaveBeenCalledTimes(1);
    } finally { await h.close(); }
  });
  it('refreshes after archive polling even if no new capture triggered a transmission',async()=>{
    const get = vi.fn(async (_url:URL)=>response([row]));
    const h = await accountHarness(false,false,undefined,undefined,get);
    try {
      expect(h.coordinator.getState().restoreReviews).toEqual([row]);
      get.mockResolvedValue(response([]));
      await h.scheduler().reconcileArchives(true);
      await vi.waitFor(()=>expect(h.coordinator.getState().restoreReviews).toBeUndefined());
    } finally { await h.close(); }
  });
  it('keeps only local receipts on first read failure and the last confirmed rows on loss of session context',async()=>{
    const get = vi.fn(async (_url:URL)=>response([]));
    get.mockRejectedValue(Error('Offline'));
    const h = await accountHarness(false,false,undefined,undefined,get);
    try {
      vi.spyOn(h.database(),'readRestoreReviews').mockResolvedValue([row]);
      await h.coordinator.refreshOfflineGrant();
      expect(h.coordinator.getState().restoreReviews).toEqual([row]);
      const remote = {...row,workEventId:ids.receipt};
      get.mockResolvedValue(response([remote]));
      await h.scheduler().trigger('manual');
      await vi.waitFor(()=>expect(h.coordinator.getState().restoreReviews).toEqual([row,remote]));
      const late = Promise.withResolvers<ReturnType<typeof response>>();
      get.mockImplementation(()=>late.promise);
      await h.scheduler().trigger('manual');
      h.suspend();
      late.resolve(response([]));
      await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      expect(h.coordinator.getState().restoreReviews).toEqual([row,remote]);
    } finally { await h.close(); }
  });
  it('hides another signed-in membership’s server page when restoring the old device owner offline',async()=>{
    const remote = {...row,workEventId:ids.receipt};
    const get = vi.fn(async (_url:URL)=>response([row]));
    const h = await accountHarness(false,false,undefined,undefined,get);
    try {
      h.mode = 'unconfirmed';
      expect((await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer})).status).toBe('saved');
      await h.scheduler().whenIdle();
      get.mockResolvedValue(response([remote]));
      h.change({...session,organizationId:ids.item,userId:ids.command,membershipId:ids.identity});
      await vi.waitFor(()=>expect(h.coordinator.getState()).toMatchObject({
        status:'protected_pending',restoreReviews:[remote],
      }));
      h.suspend();
      await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('saved_locally'));
      expect(h.coordinator.getState().restoreReviews).toBeUndefined();
    } finally { await h.close(); }
  });
  it('passes the count beyond the first fifty to both notices and replaces it on refresh',async()=>{
    const reviews = Array.from({length:50},(_,i)=>({...row,workEventId:`10000000-0000-4000-8000-${String(i).padStart(12,'0')}`}));
    const get = vi.fn(async (_url:URL)=>response(reviews,53));
    const h = await accountHarness(false,false,undefined,undefined,get);
    try {
      expect(h.coordinator.getState()).toMatchObject({restoreReviews:reviews,additionalRestoreReviews:3});
      get.mockResolvedValue(response([row]));
      await h.scheduler().trigger('manual');
      await vi.waitFor(()=>expect(h.coordinator.getState().additionalRestoreReviews).toBeUndefined());
    } finally { await h.close(); }
  });
  it('shows a local event beyond the server page even when it is included in the server total',async()=>{
    const page = Array.from({length:50},(_,i)=>({...row,workEventId:`10000000-0000-4000-8000-${String(i).padStart(12,'0')}`}));
    const local = {...row,occurredAt:'2026-07-18T10:01:00.000Z'};
    const h = await accountHarness(false,false,undefined,undefined,async()=>response(page,51));
    try {
      vi.spyOn(h.database(),'readRestoreReviews').mockResolvedValue([local]);
      await h.coordinator.refreshOfflineGrant();
      expect(h.coordinator.getState()).toMatchObject({restoreReviews:[...page,local],additionalRestoreReviews:1});
    } finally { await h.close(); }
  });
  it('ignores a delayed older page after a newer run reports closure',async()=>{
    const get = vi.fn(async (_url:URL)=>response([row]));
    const h = await accountHarness(false,false,undefined,undefined,get);
    try {
      const late = Promise.withResolvers<ReturnType<typeof response>>();
      get.mockImplementationOnce(()=>late.promise).mockResolvedValue(response([]));
      await h.scheduler().trigger('manual');
      await h.scheduler().trigger('manual');
      await vi.waitFor(()=>expect(h.coordinator.getState().restoreReviews).toBeUndefined());
      late.resolve(response([row]));
      await new Promise(resolve=>setImmediate(resolve));
      expect(h.coordinator.getState().restoreReviews).toBeUndefined();
    } finally { await h.close(); }
  });
  it.each(['404','503','426','unreadable','non-JSON','offline','pending'])('retains the last good session state and captures and submits during %s',async failure=>{
    const get = vi.fn(async (_url:URL)=>response([row]));
    const h = await accountHarness(false,false,undefined,undefined,get);
    try {
      await vi.waitFor(()=>expect(h.coordinator.getState().restoreReviews).toEqual([row]));
      get.mockClear().mockImplementation(async()=>{
        if (failure === 'pending') return new Promise(()=>{});
        if (failure === 'offline') throw Error('No network');
        if (failure === 'non-JSON') return {...response([]),contentType:'text/html'};
        if (failure === 'unreadable') return {...response([]),body:'{'};
        return {...response([]),statusCode:Number(failure)};
      });
      await h.scheduler().trigger('manual');
      expect(get).toHaveBeenCalled();
      expect((await h.coordinator.captureManual({targetType:'customer',targetId:ids.customer})).status).toBe('saved');
      await h.scheduler().whenIdle();
      expect(h.sent).toHaveLength(1);
      expect(h.coordinator.getState().restoreReviews).toEqual([row]);
      expect(h.coordinator.getState().updateRequired).toBeUndefined();
      h.suspend();
      await vi.waitFor(()=>expect(h.coordinator.getState().status).toBe('offline_ready'));
      expect(h.coordinator.getState().restoreReviews).toEqual([row]);
    } finally { await h.close(); }
  });
  it.each(['organizationId','userId','membershipId','logout','rejected'] as const)(
    'clears the notice on %s and ignores a late response',async change=>{
      const get = vi.fn(async (_url:URL)=>response([row]));
      const h = await accountHarness(false,false,undefined,undefined,get);
      try {
        await vi.waitFor(()=>expect(h.coordinator.getState().restoreReviews).toEqual([row]));
        const late = Promise.withResolvers<ReturnType<typeof response>>();
        get.mockImplementationOnce(()=>late.promise).mockRejectedValue(Error('Offline'));
        await h.scheduler().trigger('manual');
        if (change === 'logout') h.logout();
        else if (change === 'rejected') h.setSessionState({status:'unauthenticated',reason:'authority_rejected'});
        else h.change({...session,[change]:ids.item});
        expect(h.coordinator.getState().restoreReviews).toBeUndefined();
        late.resolve(response([row]));
        await new Promise(resolve=>setImmediate(resolve));
        expect(h.coordinator.getState().restoreReviews).toBeUndefined();
        if (change !== 'logout' && change !== 'rejected') {
          h.change(session);
          expect(h.coordinator.getState().restoreReviews).toBeUndefined();
        }
      } finally { await h.close(); }
    });
});

// VORPRUEFUNG T-179 F1
it('F1 retains the pressed stop across shutdown during the pre-save check', async () => {
  const h = await accountHarness(false, true);
  const gate = deferred<void>();
  const controls = activeControls(h.coordinator);
  try {
    await h.coordinator.confirmOwnTime(session,{activeRecord:null,records:[],nextCursor:null,
      windowStartedAt:'2026-07-01T00:00:00.000Z',windowEndedAt:'2026-08-01T00:00:00.000Z'},
      h.coordinator.ownTimeReadFence(),h.now());
    h.suspend();
    await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('offline_ready'));
    await h.coordinator.captureManual(t107ActiveRecord);
    h.tick(60_000); h.elapseMonotonic(60_000);
    await controls.pause(h.coordinator.getOwnTimeDisplay().activeRecord!);
    const paused = h.coordinator.getOwnTimeDisplay().activeRecord!;
    expect(paused.breakStartedAt).toBe(h.now());
    const db = h.database();
    const lookup = db.lookupActiveManualBreak.bind(db);
    const reading = vi.spyOn(db,'lookupActiveManualBreak').mockImplementationOnce(async () => {
      const item = await lookup();
      await gate.promise;
      return item;
    });
    h.tick(60_000); h.elapseMonotonic(60_000);
    const pressed = h.now();
    const flight = controls.stop(paused);
    await vi.waitFor(() => expect(reading).toHaveBeenCalledOnce());
    controls.dispose();
    const shutdown = h.coordinator.stop();
    gate.resolve();
    await Promise.all([flight,shutdown]);
    h.tick(60_000);
    h.elapseMonotonic(60_000);
    await h.coordinator.start();
    await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('saved_locally'));
    const saved = await h.database().readOwnTimeEvidence();
    expect(saved.slice(0,2).map(({command:c})=>c.workEvent.occurredAt)).toEqual([paused.startedAt,paused.breakStartedAt]);
    expect(saved.slice(2).map(({command:c})=>c.workEvent)).toMatchObject([
      {subject:{type:'break'},occurredAt:pressed}, {subject:{type:'work'},occurredAt:pressed},
    ]);
  } finally { gate.resolve(); controls.dispose(); await h.close(); }
});

it.each([-240_000,240_000])('RV179 keeps the observed wall time and clock evidence at skew %i', async skew => {
  const h = await accountHarness(false,true);
  try {
    h.suspend();
    await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('offline_ready'));
    h.tick(600_000);
    h.elapseMonotonic(600_000);
    const estimated = Date.parse(h.now());
    h.setClockSkew(skew);
    expect(await h.coordinator.preparePausedStop(t107ActiveRecord)()).toMatchObject({status:'saved'});
    const rows = await h.database().readOwnTimeEvidence();
    expect(rows).toHaveLength(2);
    for (const {command:c} of rows) {
      expect(Date.parse(c.clock.wallClockAnchor)+c.clock.monotonicDeltaMilliseconds).toBe(estimated);
      expect(Date.parse(c.workEvent.occurredAt)-estimated).toBe(skew);
    }
  } finally { await h.close(); }
});

// VORPRUEFUNG T-179 F4
it('F4 shows the local duplicate decision when stopping right after pausing offline', async () => {
  const h = await accountHarness(false,true);
  const controls = activeControls(h.coordinator);
  try {
    await h.coordinator.confirmOwnTime(session,{activeRecord:null,records:[],nextCursor:null,
      windowStartedAt:'2026-07-01T00:00:00.000Z',windowEndedAt:'2026-08-01T00:00:00.000Z'},
      h.coordinator.ownTimeReadFence(),h.now());
    h.suspend();
    await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('offline_ready'));
    await h.coordinator.captureManual(t107ActiveRecord);
    h.tick(60_000); h.elapseMonotonic(60_000);
    await controls.pause(h.coordinator.getOwnTimeDisplay().activeRecord!);
    const paused = h.coordinator.getOwnTimeDisplay().activeRecord!;
    expect(paused.breakStartedAt).toBe(h.now());
    h.tick(1_000);
    h.elapseMonotonic(1_000);
    await controls.stop(paused);
    const display = h.coordinator.getOwnTimeDisplay();
    expect([...display.decisions.values()]).toEqual(['time_entry_started','break_started','duplicate_scan_ignored']);
    expect(display.activeRecord?.breakStartedAt).toBe(paused.breakStartedAt);
    expect(h.coordinator.presentation.getState().moment).toMatchObject({outcome:'duplicate_scan_ignored',title:'Schon erfasst.'});
  } finally {controls.dispose(); await h.close();}
});

it.each(['authenticated','revoked','offline revoked','break only','explicit logout','changed generation'])(
  'T179 drains only an authorized paused stop on shutdown (%s)', async scenario => {
    const h = await accountHarness(false,true);
    const gate = deferred<void>();
    try {
      if (scenario === 'offline revoked') {
        h.suspend();
        await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('offline_ready'));
      }
      const db = h.database();
      const lookup = db.lookupActiveManualBreak.bind(db);
      const reading = vi.spyOn(db,'lookupActiveManualBreak').mockImplementationOnce(async () => {
        const item = await lookup();
        await gate.promise;
        return item;
      });
      const append = vi.spyOn(db,'appendEvent');
      const save = h.coordinator.preparePausedStop(t107ActiveRecord);
      const flight = scenario === 'break only' ? h.coordinator.captureBreak() : save();
      expect(reading).toHaveBeenCalledOnce();
      if (scenario === 'revoked') vi.spyOn(h.reader,'isCurrent').mockReturnValue(false);
      if (scenario === 'offline revoked') vi.spyOn(h.reader,'isOfflineRestorationSnapshotCurrent').mockReturnValue(false);
      if (scenario === 'changed generation') {
        h.change(session);
        await vi.waitFor(() => expect(h.coordinator.getState().status).toBe('ready'));
      }
      const shutdown = h.coordinator.stop();
      if (scenario === 'explicit logout') await h.coordinator.onExplicitLogout();
      expect(await save()).toEqual({status:'unavailable'});
      gate.resolve();
      const [result] = await Promise.all([flight,shutdown]);
      expect(result.status).toBe(scenario === 'authenticated' ? 'saved' : 'unavailable');
      expect(append).toHaveBeenCalledTimes(scenario === 'authenticated' ? 1 : 0);
      expect(h.sent).toEqual([]);
    } finally {gate.resolve(); await h.close();}
  },
);
