import { createCanonicalNfcUidPayload, createTimestamp } from '@taptime/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminSetupCoordinator } from '../../src/administration/AdminSetupCoordinator';
import type { AdminSessionSnapshot, AdminSetupApiPort } from '../../src/administration/contracts';
import type { CapturedTagAction } from '../../src/nfc/IosNfcSession';
import type { AuthenticatedHttpResult } from '../../src/transport/AuthenticatedHttpRequestExecutor';
import { ExclusiveNfcCaptureArbiter } from '../../src/nfc/ExclusiveNfcCaptureArbiter';

const diagnostic = vi.hoisted(() => vi.fn());
vi.mock('../../src/nfc/IosNfcDiagnostics', () => ({ recordNfcDiagnostic:diagnostic }));
const uid = '04ABCDEF123456';
const sessionId = '70000000-0000-4000-8000-000000000001';
const packet = {status:'commands', commands:['9060000000','90AF000000'], round:1, sessionId};
const tag = {id:'50000000-0000-4000-8000-000000000001', displayName:'Eingang', validationFingerprint:'ABCDEF012345',
  assignmentState:'assigned' as const, assignmentType:'work' as const, activeAssignmentId:'assignment', targetCustomerId:'target'};
const unassigned = {status:'succeeded' as const, cardKind:null, nfcTagId:null, activeAssignmentId:null};
const assigned = {...unassigned, cardKind:'uid' as const, nfcTagId:tag.id, activeAssignmentId:tag.activeAssignmentId};
const reused = {status:'succeeded' as const, validationFingerprint:tag.validationFingerprint};
const projection = {status:'succeeded' as const, organization:{id:'org',name:'Test'},
  customers:[{id:'target',displayName:'Test',active:true}], nfcTags:[tag], nextCursor:null};
const json = (body:unknown,statusCode=200):AuthenticatedHttpResult =>
  ({status:'response',statusCode,contentType:'application/json',body:JSON.stringify(body)});
const provisioned = {status:'succeeded' as const, nfcTagId:tag.id, assignmentId:tag.activeAssignmentId, validationFingerprint:tag.validationFingerprint};
beforeEach(() => diagnostic.mockClear());
afterEach(() => vi.restoreAllMocks());

async function setup(role: 'administrator' | 'standortleitung' = 'administrator') {
  let snapshot:AdminSessionSnapshot = {generation:1,session:{membershipId:'member',organizationId:'org',userId:'user',role,nfcSetupAvailable:true}};
  let changed = () => {};
  const session = {capture:()=>snapshot, isCurrent:(s:AdminSessionSnapshot) => s===snapshot,
    subscribe:(listener:()=>void)=>{changed=listener;return ()=>{};}};
  const api = {
    reuseTag:vi.fn<NonNullable<AdminSetupApiPort['reuseTag']>>().mockResolvedValue(reused),
    inspectSetupTag:vi.fn<NonNullable<AdminSetupApiPort['inspectSetupTag']>>().mockResolvedValue(unassigned),
    readProjection:vi.fn<AdminSetupApiPort['readProjection']>().mockResolvedValue(projection),
    provisionTag:vi.fn<AdminSetupApiPort['provisionTag']>().mockResolvedValue(provisioned),
    provisionBreakTag:vi.fn<NonNullable<AdminSetupApiPort['provisionBreakTag']>>().mockResolvedValue(provisioned),
    sunRound:vi.fn<NonNullable<AdminSetupApiPort['sunRound']>>(async command => json('round' in command ? {status:'succeeded'} : packet)),
  };
  const writer = { write:vi.fn<import('../../src/administration/NfcTagWriter').NfcTagWriter['write']>(async () => ({status:'written' as const})), cancel:vi.fn(async () => {}) };
  const card = {reviewPersonalisation:vi.fn<import('../../src/nfc/CardChannel').SetupCardChannel['reviewPersonalisation']>().mockResolvedValue(undefined),
    connect:vi.fn(async()=>{}), transceive:vi.fn(async()=>[9,145,0]), close:vi.fn(async()=>{})};
  const capture = {status:'captured' as const,payload:createCanonicalNfcUidPayload(uid),capturedAt:createTimestamp('2026-07-14T08:30:00.000Z')};
  const nfc = { scan:vi.fn(), checkCapability:vi.fn(), cancelCapture:vi.fn(async()=>{}), stop:vi.fn(),
    scanWithTagAction:vi.fn(async (action:CapturedTagAction) => {await action(capture,undefined,card);return capture;}) };
  const feedback = {perform:vi.fn(async()=>{})};
  const confirm = vi.fn(async () => true);
  const overwrite = vi.fn(async () => false);
  const coordinator = new AdminSetupCoordinator(session,new ExclusiveNfcCaptureArbiter(nfc).scope('administration'),
    api,()=> 'command',writer,async()=>true,feedback,confirm,overwrite);
  await coordinator.start();
  return {api, writer, card, overwrite, capture, nfc, feedback, confirm, coordinator, run:()=>coordinator.provision('target','Eingang'),
    loseRole:()=>{snapshot={...snapshot,session:{...snapshot.session,role:'standortleitung'}};changed();},
    switchAccount:()=>{snapshot={...snapshot,session:{...snapshot.session,membershipId:'other'}};changed();}};
}

it.each(['work','break'])('keeps %s setup in one capture and only signals after the final response', async kind => {
  const h = await setup();
  const active = new Map<string,boolean>();
  const release = h.coordinator.subscribe(() => active.set(h.coordinator.getState().status, h.coordinator.isCardSetupActive()));
  await (kind==='work'?h.run():h.coordinator.provisionBreak('Eingang'));
  release();
  expect(Object.fromEntries(active)).toMatchObject({capturing:true,writing:true,submitting:true,ready:false});
  const provision = kind==='work'?h.api.provisionTag:h.api.provisionBreakTag;
  expect(h.confirm).toHaveBeenCalledExactlyOnceWith('org');
  expect(h.nfc.scanWithTagAction).toHaveBeenCalledOnce();
  expect(h.writer.write).toHaveBeenCalledBefore(provision);
  expect(provision).toHaveBeenCalledBefore(h.api.sunRound);
  expect(h.api.sunRound.mock.calls[0]).toEqual([{expectedMembershipId:'member',nfcTagId:tag.id,uid}]);
  expect(h.card.close).toHaveBeenCalledBefore(h.feedback.perform);
  expect(h.feedback.perform).toHaveBeenCalledExactlyOnceWith('tag_assigned');
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_provisioned',cardKind:'sun'}});
});

it.each(['card_not_supported','sun_not_configured'])('reports UID-only registration for %s', async code => {
  const h = await setup();
  h.api.sunRound.mockResolvedValue(json({error:{code}},code==='card_not_supported'?409:503));
  await h.run();
  expect(h.api.provisionTag).toHaveBeenCalledOnce();
  expect(h.card.connect).not.toHaveBeenCalled();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_provisioned',cardKind:'uid'}});
  if (code==='sun_not_configured') expect(diagnostic).toHaveBeenCalledExactlyOnceWith(code,0,-1);
  else expect(diagnostic).not.toHaveBeenCalled();
});

it.each(['short','no transport','standortleitung'])('keeps ordinary UID setup unchanged for %s',async reason=>{
  const h=await setup(reason==='standortleitung'?'standortleitung':'administrator');
  if(reason==='short') h.capture.payload=createCanonicalNfcUidPayload('04AA');
  if(reason==='no transport') h.nfc.scanWithTagAction.mockImplementation(async action=>{await action(h.capture);return h.capture;});
  await h.run();
  expect(h.api.sunRound).not.toHaveBeenCalled();
  expect(h.api.inspectSetupTag).not.toHaveBeenCalled();
  expect(h.api.provisionTag).toHaveBeenCalledOnce();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_provisioned',cardKind:'uid'}});
});

it('cancels the notice before opening the reader or changing a card',async()=>{
  const h=await setup();
  h.confirm.mockResolvedValue(false);
  await h.run();
  expect(h.nfc.scanWithTagAction).not.toHaveBeenCalled();
  expect(h.api.provisionTag).not.toHaveBeenCalled();
});

it('resolves a reused UID by inspection before the first command',async()=>{
  const h=await setup();
  h.api.provisionTag.mockResolvedValue({status:'succeeded',validationFingerprint:tag.validationFingerprint});
  h.api.inspectSetupTag.mockResolvedValueOnce(unassigned).mockResolvedValue(assigned);
  await h.run();
  expect(h.api.sunRound.mock.calls[0]).toEqual([{expectedMembershipId:'member',uid,nfcTagId:tag.id}]);
});
it('does not continue if a reused UID cannot be resolved',async()=>{
  const h=await setup();
  h.api.provisionTag.mockResolvedValue({status:'succeeded',validationFingerprint:tag.validationFingerprint});
  await h.run();
  expect(h.api.sunRound).not.toHaveBeenCalled();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'request_failed'}});
});

it.each(['same','different','no link'])('restarts from the server on a new discovery only (%s)', async which => {
  const h=await setup();
  h.api.inspectSetupTag.mockResolvedValueOnce(unassigned).mockResolvedValue(assigned);
  h.card.transceive.mockRejectedValueOnce(new Error('disconnected'));
  h.nfc.scanWithTagAction.mockImplementation(async action=>{
    const first = await action(h.capture,undefined,h.card);
    expect(first).toMatchObject({status:'failed',waitForCard:true});
    expect(h.coordinator.getState()).toMatchObject({status:'capturing',retap:true});
    expect(h.feedback.perform).not.toHaveBeenCalled();
    await action(which==='different'?{...h.capture,payload:createCanonicalNfcUidPayload('04BBCCDD112233')}:h.capture,
      undefined,which==='no link'?undefined:h.card);
    return h.capture;
  });
  await h.run();
  expect(h.api.provisionTag).toHaveBeenCalledOnce();
  expect(h.writer.write).toHaveBeenCalledOnce();
  expect(h.api.sunRound).toHaveBeenCalledTimes(which==='same'?3:1);
  if(which==='same')expect(h.api.sunRound.mock.calls[1]).toEqual(h.api.sunRound.mock.calls[0]);
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:which==='same'?'tag_provisioned':'tag_interrupted'}});
});

it('resumes an already assigned card after restart without a legacy write, including later pages', async () => {
  const h=await setup();
  h.api.inspectSetupTag.mockResolvedValue(assigned);
  h.api.readProjection.mockResolvedValueOnce({...projection,nfcTags:[],nextCursor:'next'});
  await h.run();
  expect(h.api.readProjection).toHaveBeenCalledWith('member','next');
  expect(h.writer.write).not.toHaveBeenCalled();
  expect(h.api.provisionTag).not.toHaveBeenCalled();
  expect(h.card.transceive).toHaveBeenCalledTimes(2);
});

it.each(['assignment','target','organization','repeated cursor','empty','unavailable','inspection'])('does not change an unconfirmed assignment (%s)',async fault=>{
  const h=await setup();
  h.api.inspectSetupTag.mockResolvedValue(fault==='inspection'?{status:'unavailable'}:assigned);
  const row = {...tag};
  if(fault==='assignment')row.activeAssignmentId='different';
  if(fault==='target')row.targetCustomerId='other';
  h.api.readProjection.mockResolvedValue(fault==='unavailable'?{status:'unavailable'}:{...projection,
    organization:{...projection.organization,id:fault==='organization'?'other':'org'},
    nfcTags:['empty','repeated cursor'].includes(fault)?[]:[row],nextCursor:fault==='repeated cursor'?'next':null});
  if (fault==='repeated cursor' || fault==='empty') {
    const page = {...projection,nfcTags:[],nextCursor:fault==='empty'?null:'next'};
    h.api.readProjection.mockReset().mockResolvedValueOnce(page).mockResolvedValueOnce(page).mockResolvedValue(projection);
  }
  await h.run();
  if (fault==='empty') expect(h.api.readProjection).toHaveBeenCalledOnce();
  expect(h.writer.write).not.toHaveBeenCalled();
  expect(h.api.sunRound).not.toHaveBeenCalled();
  expect(h.feedback.perform).not.toHaveBeenCalled();
});
it.each(['cancel','account','role change'])('interrupts a pending server round on %s before touching the card',async event=>{
  const h=await setup();
  h.api.sunRound.mockImplementationOnce(async()=>{
    if(event==='cancel') await h.coordinator.cancel();
    else if(event==='role change') h.loseRole();
    else h.switchAccount();
    return json(packet);
  });
  await h.run();
  expect(h.card.transceive).not.toHaveBeenCalled();
  expect(h.feedback.perform).not.toHaveBeenCalled();
});
it('keeps the original registration command private through an uncertain answer and a wrong tap',async()=>{
  const h=await setup();
  h.api.provisionTag.mockResolvedValueOnce({status:'transient_failure'});
  await h.run();
  h.capture.payload=createCanonicalNfcUidPayload('04000000000002');
  await h.run();
  expect(h.api.provisionTag).toHaveBeenCalledOnce();
  expect(h.api.sunRound).not.toHaveBeenCalled();
  h.capture.payload=createCanonicalNfcUidPayload(uid);
  await h.run();
  expect(h.api.provisionTag.mock.calls[1]).toEqual(h.api.provisionTag.mock.calls[0]);
  expect(h.writer.write).toHaveBeenCalledOnce();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_provisioned'}});
});
it('does not expose card or exception data to diagnostics, feedback, console or public state', async () => {
  const h=await setup();
  const logs = (['info','log','warn','error','debug'] as const).map(method => vi.spyOn(console,method).mockImplementation(()=>{}));
  const states:unknown[]=[];
  h.coordinator.subscribe(()=>states.push(h.coordinator.getState()));
  h.card.transceive.mockResolvedValueOnce([0xDE,0xAD,0x91,0xAF]).mockRejectedValueOnce(new Error('private proof'));
  await h.run();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_interrupted'}});
  expect(h.feedback.perform).not.toHaveBeenCalled();
  expect(diagnostic).not.toHaveBeenCalled();
  expect(logs.every(log=>!log.mock.calls.length)).toBe(true);
  for(const secret of [uid, sessionId, 'private proof', 'DEAD91AF', ...packet.commands]) {
    expect(JSON.stringify(states)).not.toContain(secret);
  }
});

it.each(['sun','uid'] as const)('never re-registers a removed %s assignment during rediscovery', async cardKind => {
  const h=await setup();
  h.api.inspectSetupTag.mockResolvedValueOnce(unassigned).mockResolvedValue({...assigned,cardKind,activeAssignmentId:null});
  h.card.transceive.mockRejectedValueOnce(new Error());
  h.nfc.scanWithTagAction.mockImplementation(async action=>{
    await action(h.capture,undefined,h.card);
    await action(h.capture,undefined,h.card);
    return h.capture;
  });
  await h.run();
  expect(h.api.reuseTag).not.toHaveBeenCalled();
  expect(h.api.provisionTag).toHaveBeenCalledOnce();
  expect(h.writer.write).toHaveBeenCalledOnce();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_interrupted'}});
});

it('stops during inspection when authority changes, before a projection or a write',async()=>{
  const h=await setup();
  h.api.inspectSetupTag.mockImplementationOnce(async()=>{h.switchAccount();return assigned;});
  await h.run();
  expect(h.api.readProjection.mock.calls.filter(([id])=>id==='member')).toHaveLength(1);
  expect(h.writer.write).not.toHaveBeenCalled();
  expect(h.api.sunRound).not.toHaveBeenCalled();
});

it.each(['same','different','no link'])('waits for the original card after an interrupted initial write (%s)',async which=>{
  const h=await setup();
  h.writer.write.mockRejectedValueOnce(new Error());
  let completion:unknown, waiting:unknown;
  h.nfc.scanWithTagAction.mockImplementation(async action=>{
    completion = await action(h.capture,undefined,h.card);
    waiting = h.coordinator.getState();
    await action(which==='different'?{...h.capture,payload:createCanonicalNfcUidPayload('04BBCCDD112233')}:h.capture,
      undefined,which==='no link'?undefined:h.card);
    return h.capture;
  });
  await h.run();
  expect(completion).toEqual({status:'failed',message:'Halte die Karte noch einmal kurz an dein Handy.',waitForCard:true});
  expect(waiting).toMatchObject({status:'capturing',retap:true});
  expect(h.writer.write).toHaveBeenCalledTimes(which==='same'?2:1);
  expect(h.api.provisionTag).toHaveBeenCalledTimes(which==='same'?1:0);
  expect(h.api.sunRound).toHaveBeenCalledTimes(which==='same'?2:0);
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:which==='same'?'tag_provisioned':'tag_interrupted'}});
});

it.each(['same','replaced'])('resumes a reused UID by assignment even when the stored name is old (%s)',async which=>{
  const h=await setup();
  h.api.provisionTag.mockResolvedValue({status:'succeeded',validationFingerprint:tag.validationFingerprint});
  const oldName = {...tag,displayName:'Früherer Eingang'};
  const activeAssignmentId = which==='same'?tag.activeAssignmentId:'replacement';
  h.api.inspectSetupTag.mockResolvedValueOnce(unassigned).mockResolvedValueOnce(assigned)
    .mockResolvedValue({...assigned,activeAssignmentId});
  h.api.readProjection.mockResolvedValueOnce({...projection,nfcTags:[oldName]})
    .mockResolvedValue({...projection,nfcTags:[{...oldName,activeAssignmentId}]});
  h.card.transceive.mockRejectedValueOnce(new Error());
  h.nfc.scanWithTagAction.mockImplementation(async action=>{
    await action(h.capture,undefined,h.card);
    await action(h.capture,undefined,h.card);
    return h.capture;
  });
  await h.run();
  expect(h.api.provisionTag).toHaveBeenCalledOnce();
  expect(h.writer.write).toHaveBeenCalledOnce();
  expect(h.api.sunRound).toHaveBeenCalledTimes(which==='same'?3:1);
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:which==='same'?'tag_provisioned':'tag_interrupted'}});
});

it('does not send registration after a lost connection during the initial write',async()=>{
  const h=await setup();
  h.writer.write.mockRejectedValueOnce(new Error());
  await h.run();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_interrupted'}});
  expect(h.api.provisionTag).not.toHaveBeenCalled();
});

it.each(['work','break'])('writes a removed UID, reuses it and starts setup with its new %s assignment in one tap', async kind => {
  const h = await setup();
  const activeAssignmentId = 'new-assignment';
  const target = kind === 'work' ? {} : {assignmentType:'break' as const,targetCustomerId:null};
  h.api.inspectSetupTag.mockResolvedValueOnce({...assigned,activeAssignmentId:null})
    .mockResolvedValue({...assigned,activeAssignmentId});
  h.api.readProjection.mockResolvedValue({...projection,nfcTags:[{...tag,...target,activeAssignmentId}]});
  await (kind === 'work' ? h.run() : h.coordinator.provisionBreak('Eingang'));
  expect(h.nfc.scanWithTagAction).toHaveBeenCalledOnce();
  expect(h.writer.write).toHaveBeenCalledOnce();
  expect(h.writer.write).toHaveBeenCalledBefore(h.api.reuseTag);
  expect(h.api.reuseTag).toHaveBeenCalledExactlyOnceWith({expectedMembershipId:'member',commandId:'command',
    displayName:'Eingang',canonicalPayload:h.capture.payload,...(kind === 'work' ? {customerId:'target'} : {})});
  expect(h.api.provisionTag).not.toHaveBeenCalled();
  expect(h.api.provisionBreakTag).not.toHaveBeenCalled();
  expect(h.api.inspectSetupTag).toHaveBeenCalledTimes(2);
  expect(h.api.reuseTag).toHaveBeenCalledBefore(h.api.sunRound);
  expect(h.api.sunRound.mock.calls[0]).toEqual([{expectedMembershipId:'member',uid,nfcTagId:tag.id}]);
  expect(h.card.transceive).toHaveBeenCalledTimes(packet.commands.length);
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_provisioned'}});
});

it.each(['work','break'])('reuses a removed read-only SUN card for %s without writing or starting a round', async kind => {
  const h = await setup();
  h.api.inspectSetupTag.mockResolvedValue({...assigned,cardKind:'sun',activeAssignmentId:null});
  await (kind === 'work' ? h.run() : h.coordinator.provisionBreak('Eingang'));
  expect(h.nfc.scanWithTagAction).toHaveBeenCalledOnce();
  expect(h.api.reuseTag).toHaveBeenCalledExactlyOnceWith({expectedMembershipId:'member',commandId:'command',
    displayName:'Eingang',canonicalPayload:h.capture.payload,...(kind === 'work' ? {customerId:'target'} : {})});
  expect(h.api.provisionTag).not.toHaveBeenCalled();
  expect(h.api.provisionBreakTag).not.toHaveBeenCalled();
  expect(h.writer.write).not.toHaveBeenCalled();
  expect(h.api.sunRound).not.toHaveBeenCalled();
  expect(h.card.transceive).not.toHaveBeenCalled();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_provisioned',cardKind:'sun'}});
  const state = h.coordinator.getState();
  expect(state.status === 'ready' && state.outcome).not.toHaveProperty('alreadyConfigured');
  expect(h.feedback.perform).toHaveBeenCalledExactlyOnceWith('tag_assigned');
});

it.each(['work','break','other'])('checks an active SUN target and calmly confirms only the same assignment (%s)', async kind => {
  const h = await setup();
  h.api.inspectSetupTag.mockResolvedValue({...assigned,cardKind:'sun'});
  if (kind === 'break') h.api.readProjection.mockResolvedValue({...projection,
    nfcTags:[{...tag,assignmentType:'break',targetCustomerId:null}]});
  let completion:unknown;
  h.nfc.scanWithTagAction.mockImplementation(async action => {
    completion = await action(h.capture,undefined,h.card);
    return h.capture;
  });
  await (kind === 'work' ? h.run() : h.coordinator.provisionBreak('Eingang'));
  expect(h.writer.write).not.toHaveBeenCalled();
  expect(h.api.reuseTag).not.toHaveBeenCalled();
  expect(h.api.provisionTag).not.toHaveBeenCalled();
  expect(h.api.provisionBreakTag).not.toHaveBeenCalled();
  expect(h.api.sunRound).not.toHaveBeenCalled();
  expect(h.card.transceive).not.toHaveBeenCalled();
  if (kind === 'other') {
    expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_already_registered'}});
    expect(completion).toMatchObject({status:'failed'});
  } else {
    expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_provisioned',alreadyConfigured:true}});
    expect(completion).toEqual({status:'succeeded',message:'Karte ist bereits eingerichtet.'});
    expect(h.feedback.perform).not.toHaveBeenCalledWith('failed');
  }
});

it('retries uncertain SUN reuse with the same command without another tap', async () => {
  const h = await setup();
  h.api.inspectSetupTag.mockResolvedValue({...assigned,cardKind:'sun',activeAssignmentId:null});
  h.api.reuseTag.mockResolvedValueOnce({status:'transient_failure'});
  await h.run();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'request_failed'}});
  await h.run();
  expect(h.api.reuseTag.mock.calls[1]).toEqual(h.api.reuseTag.mock.calls[0]);
  expect(h.nfc.scanWithTagAction).toHaveBeenCalledOnce();
  expect(h.writer.write).not.toHaveBeenCalled();
  expect(h.api.sunRound).not.toHaveBeenCalled();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_provisioned',cardKind:'sun'}});
});

it('skips setup when inspection after reuse confirms a personalised card', async () => {
  const h = await setup();
  h.api.inspectSetupTag.mockResolvedValueOnce({...assigned,activeAssignmentId:null}).mockResolvedValue({...assigned,cardKind:'sun'});
  await h.run();
  expect(h.api.reuseTag).toHaveBeenCalledOnce();
  expect(h.api.sunRound).not.toHaveBeenCalled();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_provisioned'}});
});

it('cancels the original operation when the account changes during inspection after reuse', async () => {
  const h = await setup();
  h.api.inspectSetupTag.mockResolvedValueOnce({...assigned,activeAssignmentId:null})
    .mockImplementationOnce(async () => { h.switchAccount(); return assigned; });
  let completion:unknown;
  h.nfc.scanWithTagAction.mockImplementation(async action => {
    completion = await action(h.capture,undefined,h.card);
    return h.capture;
  });
  await h.run();
  expect(h.api.reuseTag).toHaveBeenCalledOnce();
  expect(completion).toEqual({status:'cancelled'});
  expect(h.api.sunRound).not.toHaveBeenCalled();
  expect(h.feedback.perform).not.toHaveBeenCalled();
});

it.each(['remove','setup'])('does not combine customers with another organization’s card page after %s', async operation => {
  const h = await setup();
  h.api.readProjection.mockResolvedValue({...projection,organization:{id:'other',name:'Other'},customers:[],
    nfcTags:[{...tag,id:'other-tag'}]});
  if (operation === 'remove') {
    Object.assign(h.api,{removeTag:async () => ({status:'succeeded',removedAt:new Date().toISOString()})});
    await h.coordinator.removeTag(tag.id,tag.activeAssignmentId);
  } else {
    await h.run();
  }
  expect(h.coordinator.getState()).toMatchObject({status:'ready',projection:{organization:projection.organization,
    customers:projection.customers,nfcTags:[{id:tag.id,activeAssignmentId:operation === 'remove' ? null : tag.activeAssignmentId}]}});
});

it.each(['accept','cancel','other card','other content','session'])('ties overwrite consent to one operation (%s)',async choice=>{
  const h=await setup();
  const review={status:'confirmation_required',fingerprint:'private'} as const;
  h.writer.write.mockResolvedValueOnce(review);
  if(choice==='other content') h.writer.write.mockResolvedValueOnce({...review,fingerprint:'changed'});
  h.overwrite.mockImplementationOnce(async()=>{
    expect(h.api.provisionTag).not.toHaveBeenCalled();
    expect(h.api.sunRound).not.toHaveBeenCalled();
    expect(JSON.stringify(h.coordinator.getState())).not.toContain('private');
    if(choice==='other card') h.capture.payload=createCanonicalNfcUidPayload('04AAAAAAAAAAAA');
    if(choice==='session') h.switchAccount();
    return choice!=='cancel';
  });
  await h.run();
  expect(h.overwrite).toHaveBeenCalledOnce();
  if(choice==='other content'||choice==='other card') expect(h.coordinator.getState()).toMatchObject({
    status:'ready',outcome:{status:'tag_write_failed',reason:'tag_changed'},
  });
  const retap=['accept','other content'].includes(choice);
  expect(h.nfc.scanWithTagAction).toHaveBeenCalledTimes(['cancel','session'].includes(choice)?1:2);
  expect(h.writer.write).toHaveBeenCalledTimes(retap?2:1);
  if(retap) expect(h.writer.write.mock.calls[1][3]).toBe(review.fingerprint);
  expect(h.api.provisionTag).toHaveBeenCalledTimes(choice==='accept'?1:0);
  expect(h.api.sunRound).toHaveBeenCalledTimes(choice==='accept'?2:0);
});

it.each(['assigned','pending'])('protects foreign content when resuming %s personalisation',async path=>{
  const h=await setup();
  if(path==='assigned') h.api.inspectSetupTag.mockResolvedValue(assigned);
  else {
    h.api.provisionTag.mockResolvedValueOnce({status:'transient_failure'});
    await h.run();
    h.api.provisionTag.mockClear();
  }
  h.card.reviewPersonalisation.mockResolvedValue({status:'confirmation_required',fingerprint:'private'});
  await h.run();
  expect(h.overwrite).toHaveBeenCalledOnce();
  expect(h.api.provisionTag).not.toHaveBeenCalled();
  expect(h.api.sunRound).not.toHaveBeenCalled();
});

it.each(['account','read failure'])('stops before personalisation when the second check fails (%s)',async reason=>{
  const h=await setup();
  h.api.inspectSetupTag.mockResolvedValue(assigned);
  const connected={isOpen:()=>true,reconnect:vi.fn(),registrationStarted:vi.fn(),afterClosed:vi.fn(),diagnose:vi.fn()};
  h.nfc.scanWithTagAction.mockImplementationOnce(async action=>{
    await action(h.capture,connected,h.card);
    return h.capture;
  });
  h.card.reviewPersonalisation.mockImplementationOnce(async()=>{
    if(reason==='account'){ h.switchAccount(); return; }
    throw Error('unreadable');
  });
  await h.run();
  expect(h.api.sunRound).not.toHaveBeenCalled();
  expect(h.overwrite).not.toHaveBeenCalled();
  expect(connected.registrationStarted).not.toHaveBeenCalled();
  if(reason==='read failure') expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_interrupted'}});
});

it('does not open a stale overwrite dialog after a role change on closing the reader',async()=>{
  const h=await setup();
  h.writer.write.mockResolvedValueOnce({status:'confirmation_required',fingerprint:'private'});
  h.nfc.scanWithTagAction.mockImplementationOnce(async action=>{
    await action(h.capture,undefined,h.card);
    h.loseRole();
    return h.capture;
  });
  await h.run();
  expect(h.overwrite).not.toHaveBeenCalled();
  expect(h.api.provisionTag).not.toHaveBeenCalled();
});

it('does not resume an uncertain registration with a different physical card',async()=>{
  const h=await setup();
  h.api.provisionTag.mockResolvedValueOnce({status:'transient_failure'});
  await h.run();
  h.capture.payload=createCanonicalNfcUidPayload('04AAAAAAAAAAAA');
  await h.run();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_interrupted'}});
  expect(h.api.provisionTag).toHaveBeenCalledOnce();
  expect(h.card.reviewPersonalisation).not.toHaveBeenCalled();
  expect(h.api.sunRound).not.toHaveBeenCalled();
});

it('T181 ignores consent arriving after cancellation and lets a fresh setup finish',async()=>{
  const h=await setup();
  h.writer.write.mockResolvedValueOnce({status:'confirmation_required',fingerprint:'example'});
  h.overwrite.mockImplementationOnce(async()=>{await h.coordinator.cancel();return true;});
  await h.run();
  expect(h.nfc.scanWithTagAction).toHaveBeenCalledOnce();
  expect(h.api.provisionTag).not.toHaveBeenCalled();
  await h.run();
  expect(h.writer.write.mock.calls[1][3]).toBeUndefined();
  expect(h.api.provisionTag).toHaveBeenCalledOnce();
});

it('T181 closes a failed read without offering stale consent',async()=>{
  const h=await setup();
  h.writer.write.mockResolvedValueOnce({status:'confirmation_required',fingerprint:'example'});
  h.nfc.scanWithTagAction.mockImplementationOnce(async action=>{
    await action(h.capture,undefined,h.card);
    return {status:'unavailable'} as unknown as typeof h.capture;
  });
  await h.run();
  expect(h.overwrite).not.toHaveBeenCalled();
  expect(h.coordinator.getState()).toMatchObject({status:'ready',outcome:{status:'nfc_unavailable'}});
});

it('T181 ordinary setup never asks to replace data on a blank card',async()=>{
  const h=await setup();
  await h.run();
  expect(h.overwrite).not.toHaveBeenCalled();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_provisioned',cardKind:'sun'}});
});

it('T181 pending without a setup channel requires the physical card again',async()=>{
  const h=await setup();
  h.api.provisionTag.mockResolvedValueOnce({status:'transient_failure'});
  await h.run();
  h.nfc.scanWithTagAction.mockImplementationOnce(async action=>{await action(h.capture);return h.capture;});
  await h.run();
  expect(h.coordinator.getState()).toMatchObject({outcome:{status:'tag_interrupted'}});
  expect(h.api.provisionTag).toHaveBeenCalledOnce();
});
