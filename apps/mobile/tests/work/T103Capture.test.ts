import { expect, it, vi } from 'vitest';
import { MobileWorkCoordinator } from '../../src/work/MobileWorkCoordinator';
import type { ManualTriggerResult, MobileWorkApiPort, MobileWorkSessionReader } from '../../src/work/contracts';
const target={targetType:'customer' as const,targetId:'20000000-0000-4000-8000-000000000001',displayName:'Kunde X'};
const snapshot={generation:1,session:{userId:'10000000-0000-4000-8000-000000000001',membershipId:'12000000-0000-4000-8000-000000000001',organizationId:'00000000-0000-4000-8000-000000000001',role:'employee' as const,nfcSetupAvailable:false}};
const session:MobileWorkSessionReader={capture:()=>snapshot,isCurrent:()=>true,subscribe:()=>()=>{}};
const active={timeRecordId:'60000000-0000-4000-8000-000000000001',source:'canonical' as const,targetType:target.targetType,targetId:target.targetId,targetDisplayName:target.displayName,status:'started' as const,startedAt:'2026-10-04T06:12:00.000Z',stoppedAt:null,startedVia:'manual' as const,stoppedVia:null,breakStartedAt:null as string|null};
const ownTime={activeRecord:active,records:[],nextCursor:null,windowStartedAt:'2026-08-31T22:00:00.000Z',windowEndedAt:'2026-10-04T09:47:00.000Z'};
function setup(pause:boolean,outcome='break_stopped') {
 const order:string[]=[];
 const api:MobileWorkApiPort={read:vi.fn(async()=>({status:'ready' as const,ownTime:{...ownTime,activeRecord:{...active,breakStartedAt:pause?'2026-10-04T08:30:00.000Z':null}},targets:{targets:[],nextCursor:null}})),readOwnTimePage:async()=>({status:'unavailable'}),
 triggerBreak:vi.fn(async()=>{order.push('break');return {status:'accepted' as const,outcome:outcome as 'break_stopped'};}),
 triggerManual:vi.fn(async()=>{order.push('work');return {status:'accepted' as const,outcome:'time_entry_stopped' as const};})};
 return {api,order,work:new MobileWorkCoordinator(session,api)};
}
it('T-095 releases the screen after 15 seconds but blocks actions based on unconfirmed state', async () => {
 vi.useFakeTimers();
 const {api}=setup(false);
 const queue={captureManual:vi.fn(async()=>({status:'saved' as const,workEventId:'work'})),readManualAcknowledgement:()=>({status:'pending' as const})};
 const work=new MobileWorkCoordinator(session,api,queue);
 try {
  await work.refresh();await work.stopActiveTime();
  expect(work.getState()).toMatchObject({submitting:true});
  await vi.advanceTimersByTimeAsync(15_000);
  expect(work.getState()).toMatchObject({submitting:false,capturePending:true,outcome:'pending'});
  await work.stopActiveTime();await work.triggerBreak();
  expect(queue.captureManual).toHaveBeenCalledTimes(1);
 } finally {work.stop();vi.useRealTimers();}
});
it('T-095 keeps state-based actions blocked by a capture from the offline path and after restart',async()=>{
 const {api}=setup(false);let pending=0;let notify=()=>{};
 let acknowledgement:import('../../src/offline/OfflineCaptureCoordinator').ManualOfflineAcknowledgement={status:'pending'};
 const queue={captureManual:vi.fn(async()=>{pending++;return {status:'saved' as const,workEventId:'first'};}),
  readManualAcknowledgement:()=>acknowledgement,subscribeManualAcknowledgements:(listener:()=>void)=>{notify=listener;return()=>{};},
  hasUnconfirmedCapture:async()=>pending>0};
 const work=new MobileWorkCoordinator(session,api,queue);work.start();await work.refresh();await work.stopActiveTime();
 pending++; // A separately entered offline event is durable in the same queue.
 acknowledgement={status:'server_decision',outcome:'time_entry_stopped'};pending--;notify();
 await vi.waitFor(()=>expect(work.getState()).toMatchObject({status:'ready',submitting:false,capturePending:true}));
 await work.stopActiveTime();expect(queue.captureManual).toHaveBeenCalledOnce();work.stop();
 const reopened=new MobileWorkCoordinator(session,api,queue);reopened.start();await reopened.refresh();
 expect(reopened.getState()).toMatchObject({capturePending:true});
 await reopened.stopActiveTime();expect(queue.captureManual).toHaveBeenCalledOnce();
 pending=0;notify();await vi.waitFor(()=>expect(reopened.getState()).toMatchObject({capturePending:false}));
 reopened.stop();
});
it('T-095 releases a reviewed capture after durable review clearance and a fresh own-time read',async()=>{
 const {api}=setup(false);let pending=false;let notify=()=>{};
 let acknowledgement:import('../../src/offline/OfflineCaptureCoordinator').ManualOfflineAcknowledgement={status:'pending'};
 const queue={captureManual:vi.fn(async()=>{pending=true;return {status:'saved' as const,workEventId:'review'};}),
  readManualAcknowledgement:()=>acknowledgement,subscribeManualAcknowledgements:(listener:()=>void)=>{notify=listener;return()=>{};},
  hasUnconfirmedCapture:async()=>pending};
 const work=new MobileWorkCoordinator(session,api,queue);work.start();await work.refresh();await work.stopActiveTime();
 acknowledgement={status:'review_pending'};notify();await vi.waitFor(()=>expect(work.getState()).toMatchObject({capturePending:true,submitting:false}));
 pending=false;await work.refresh();
 expect(work.getState()).toMatchObject({capturePending:false});
 await work.stopActiveTime();expect(queue.captureManual).toHaveBeenCalledTimes(2);work.stop();
});
it('stops the active target without requiring it in the selectable list',async()=>{
 const {api,order,work}=setup(false);await work.refresh();await work.stopActiveTime();
 expect(order).toEqual(['work']);expect(api.triggerManual).toHaveBeenCalledExactlyOnceWith(snapshot.session.membershipId,target);
});
it.each(['break_stopped','duplicate_scan_ignored','pending','rejected','escalation_required'])('chains only after %s confirms the pause ended',async(outcome)=>{
 const {order,work}=setup(true,outcome);await work.refresh();await work.stopActiveTime();
 expect(order).toEqual(outcome==='break_stopped'?['break','work']:['break']);
});
it('keeps every action locked until confirmation and the refreshed read finish',async()=>{
 const {api,work}=setup(false);await work.refresh();let release!:()=>void;
 api.triggerManual=vi.fn(()=>new Promise<ManualTriggerResult>(resolve=>{release=()=>resolve({status:'accepted',outcome:'time_entry_stopped'});}));
 const flight=work.stopActiveTime();expect(work.getState()).toMatchObject({submitting:true});
 await work.stopActiveTime();await work.triggerBreak();expect(api.triggerManual).toHaveBeenCalledTimes(1);expect(api.triggerBreak).not.toHaveBeenCalled();
 release();await flight;expect(work.getState()).toMatchObject({submitting:false});
});
it('blocks pagination during capture and discards a page started before capture after the confirmed reload',async()=>{
 const {api,work}=setup(false);await work.refresh();
 const initial={...ownTime,nextCursor:'old-page'};
 api.read=vi.fn(async()=>({status:'ready' as const,ownTime:initial,targets:{targets:[],nextCursor:null}}));
 let releasePage!:()=>void;
 api.readOwnTimePage=vi.fn(()=>new Promise<import('../../src/work/contracts').MobileOwnTimePageResult>(resolve=>{releasePage=()=>resolve({status:'ready',ownTime:{...ownTime,records:[]}});}));
 const oldPage=work.refresh();
 await vi.waitFor(()=>expect(releasePage).toBeDefined());
 let releaseStop!:()=>void;
 api.triggerManual=vi.fn(()=>new Promise<ManualTriggerResult>(resolve=>{releaseStop=()=>resolve({status:'accepted',outcome:'time_entry_stopped'});}));
 api.read=vi.fn(async()=>({status:'ready' as const,ownTime:{...ownTime,activeRecord:null},targets:{targets:[],nextCursor:null}}));
 const stop=work.stopActiveTime();await work.loadMoreOwnTime();
 expect(api.readOwnTimePage).toHaveBeenCalledTimes(1);
 releaseStop();await stop;releasePage();await oldPage;
 expect(work.getState()).toMatchObject({status:'ready',submitting:false,loadingMore:false,outcome:'time_entry_stopped',ownTime:{activeRecord:null}});
});
it('requires a fresh read before another capture after a confirmed action cannot be reloaded',async()=>{
 const {api,work}=setup(false);await work.refresh();
 api.read=vi.fn(async()=>({status:'unavailable' as const}));
 await work.stopActiveTime();await work.stopActiveTime();await work.triggerBreak();
 expect(work.getState()).toMatchObject({status:'unavailable'});
 expect(api.triggerManual).toHaveBeenCalledTimes(1);expect(api.triggerBreak).not.toHaveBeenCalled();
});
it.each(['account','ended','resumed','unchanged'])('T179 checks the pressed record after the lock screen check (%s)',async change=>{
 const {api}=setup(true);
 let current=snapshot;
 const reader={...session,capture:()=>current,isCurrent:(saved:typeof snapshot)=>saved===current};
 const save=vi.fn(async()=>({status:'saved' as const,workEventId:'stop'}));
 const work=new MobileWorkCoordinator(reader,api,{captureManual:vi.fn(),preparePausedStop:()=>save});
 work.lockScreenBoundary={beforeCapture:async()=>{
   if(change==='account')current={...snapshot,generation:2};
   if(change==='resumed'||change==='ended')vi.mocked(api.read).mockResolvedValueOnce({status:'ready',
     ownTime:{...ownTime,activeRecord:change==='ended'?null:active},targets:{targets:[],nextCursor:null}});
   await work.refresh();
   return true;
 },afterCapture:async()=>{}};
 try{
   await work.refresh();await work.stopActiveTime();
   expect(save).toHaveBeenCalledTimes(change==='unchanged'?1:0);
 }finally{work.stop();}
});

it('T179 submits a paused stop once and waits for the combined result',async()=>{
 const {api}=setup(true);
 let notify=()=>{};
 let acknowledgement:import('../../src/offline/OfflineCaptureCoordinator').ManualOfflineAcknowledgement={status:'pending'};
 const save=vi.fn(async()=>({status:'saved' as const,workEventId:'work'}));
 const queue={captureManual:vi.fn(),captureBreak:vi.fn(),preparePausedStop:vi.fn(()=>save),
   readManualAcknowledgement:(id:string)=>id==='work'?acknowledgement:null,
   subscribeManualAcknowledgements:(listener:()=>void)=>{notify=listener;return()=>{};}};
 const work=new MobileWorkCoordinator(session,api,queue);work.start();await work.refresh();await work.stopActiveTime();
 expect(queue.preparePausedStop).toHaveBeenCalledWith(target);
 expect(work.getState()).toMatchObject({submitting:true});
 await work.stopActiveTime();expect(save).toHaveBeenCalledOnce();
 acknowledgement={status:'server_decision',outcome:'time_entry_stopped'};notify();
 await vi.waitFor(()=>expect(work.getState()).toMatchObject({submitting:false,outcome:'time_entry_stopped'}));
 expect(queue.captureBreak).not.toHaveBeenCalled();expect(queue.captureManual).not.toHaveBeenCalled();work.stop();
});
it('processes an acknowledgement arriving as the previous acknowledgement check completes',async()=>{
 const {api}=setup(false);let notify=()=>{};
 let acknowledgement:import('../../src/offline/OfflineCaptureCoordinator').ManualOfflineAcknowledgement={status:'pending'};
 const queue={captureManual:vi.fn(async()=>{
   queueMicrotask(()=>queueMicrotask(()=>queueMicrotask(()=>{
     acknowledgement={status:'server_decision',outcome:'time_entry_stopped'};notify();
   })));
   return {status:'saved' as const,workEventId:'work'};
 }),readManualAcknowledgement:()=>acknowledgement,
 subscribeManualAcknowledgements:(listener:()=>void)=>{notify=listener;return()=>{};}};
 const work=new MobileWorkCoordinator(session,api,queue);work.start();await work.refresh();await work.stopActiveTime();
 await vi.waitFor(()=>expect(work.getState()).toMatchObject({status:'ready',submitting:false,outcome:'time_entry_stopped'}));
 expect(api.read).toHaveBeenCalledTimes(2);work.stop();
});

it('requires a work mode for another target, and sends a stop without one even if the server starts a time',async()=>{
  const other = {...target,targetId:'20000000-0000-4000-8000-000000000002'};
  const enabled = {...snapshot,session:{...snapshot.session,workModeEnabled:true}};
  const trigger = vi.fn<MobileWorkApiPort['triggerManual']>(async()=>({status:'accepted',outcome:'time_entry_started'}));
  const work = new MobileWorkCoordinator({...session,capture:()=>enabled},{
    read:async()=>({status:'ready',ownTime,targets:{targets:[target,other],nextCursor:null}}),
    readOwnTimePage:async()=>({status:'unavailable'}),triggerManual:trigger,
  });
  try {
    await work.refresh();
    await work.triggerManual(other);
    expect(trigger).not.toHaveBeenCalled();
    await work.triggerManual(other,'online');
    expect(trigger).toHaveBeenCalledExactlyOnceWith(enabled.session.membershipId,other,'online');
    trigger.mockClear();
    await work.stopActiveTime();
    expect(trigger).toHaveBeenCalledExactlyOnceWith(enabled.session.membershipId,target);
  } finally {work.stop();}
});

it('finishes an in-flight capture when the work mode switch changes within the same session', async () => {
  const {api} = setup(false);
  let enabled = false;
  const capture = () => ({...snapshot,session:{...snapshot.session,workModeEnabled:enabled}});
  const release = Promise.withResolvers<void>();
  const queue = {captureManual:vi.fn(async () => {
    await release.promise;
    return {status:'saved' as const,workEventId:'original'};
  })};
  const work = new MobileWorkCoordinator({...session,capture},api,queue);
  try {
    work.start();
    await work.refresh();
    const stop = work.stopActiveTime();
    await vi.waitFor(()=>expect(queue.captureManual).toHaveBeenCalledOnce());
    enabled = true;
    await work.refresh();
    release.resolve();
    await stop;
    await vi.waitFor(()=>expect(work.getState()).toMatchObject({status:'ready',workModeEnabled:true,submitting:false,capturePending:true}));
    expect(queue.captureManual).toHaveBeenCalledExactlyOnceWith(target);
    expect(api.read).toHaveBeenLastCalledWith(snapshot.session.membershipId,null,true);
  } finally {release.resolve();work.stop();}
});

it('starts a new read when an old representation is still in flight', async () => {
  const {api} = setup(false);
  let enabled = false;
  const capture = () => ({...snapshot,session:{...snapshot.session,workModeEnabled:enabled}});
  const oldRead = Promise.withResolvers<Awaited<ReturnType<MobileWorkApiPort['read']>>>();
  vi.mocked(api.read).mockImplementationOnce(()=>oldRead.promise);
  const work = new MobileWorkCoordinator({...session,capture},api);
  try {
    const old = work.refresh();
    await vi.waitFor(()=>expect(api.read).toHaveBeenCalledOnce());
    enabled = true;
    const latest = work.refresh();
    oldRead.resolve({status:'unavailable'});
    await Promise.all([old,latest]);
    expect(work.getState()).toMatchObject({status:'ready',workModeEnabled:true});
    expect(api.read).toHaveBeenLastCalledWith(snapshot.session.membershipId,null,true);
  } finally {work.stop();}
});

// VORPRUEFUNG T-179 F3
it('F3 still stops the same paused record after a display name refresh', async () => {
  const {api} = setup(true);
  const save = vi.fn(async () => ({status:'saved' as const,workEventId:'stop'}));
  const work = new MobileWorkCoordinator(session,api,{captureManual:vi.fn(),preparePausedStop:()=>save});
  work.lockScreenBoundary = {beforeCapture:async () => {
    vi.mocked(api.read).mockResolvedValueOnce({status:'ready',ownTime:{...ownTime,
      activeRecord:{...active,breakStartedAt:'2026-10-04T08:30:00.000Z',targetDisplayName:'Projekt Neu'}},
      targets:{targets:[],nextCursor:null}});
    await work.refresh();
    return true;
  },afterCapture:async()=>{}};
  try {
    await work.refresh();
    await work.stopActiveTime();
    expect(work.getState()).toMatchObject({status:'ready',ownTime:{activeRecord:{targetDisplayName:'Projekt Neu'}}});
    expect(save).toHaveBeenCalledOnce();
  } finally { work.stop(); }
});

it('T179 still rejects pages from different display name snapshots',async()=>{
  const {api,work}=setup(false);
  vi.mocked(api.read).mockResolvedValueOnce({status:'ready',ownTime:{...ownTime,nextCursor:'next'},
    targets:{targets:[],nextCursor:null}});
  api.readOwnTimePage=async()=>({status:'ready',ownTime:{...ownTime,activeRecord:{...active,targetDisplayName:'Anderes Label'}}});
  try {
    await work.refresh();
    expect(work.getState().status).toBe('unavailable');
  } finally {work.stop();}
});
