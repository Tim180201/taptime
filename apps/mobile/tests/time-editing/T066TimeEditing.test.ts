import { expect, it, vi } from 'vitest';
import { TimeEditingCoordinator } from '../../src/timeEditing/TimeEditingCoordinator';
import type { InternalAuthenticatedSessionSnapshot } from '../../src/auth/contracts';
const snapshot={generation:1,session:{userId:'10000000-0000-4000-8000-000000000001',organizationId:'20000000-0000-4000-8000-000000000001',membershipId:'30000000-0000-4000-8000-000000000001',role:'employee',nfcSetupAvailable:false}} as InternalAuthenticatedSessionSnapshot;
const data={targetMembershipId:snapshot.session.membershipId,targetType:'customer' as const,targetId:'40000000-0000-4000-8000-000000000001',startedAt:'2026-09-20T08:00:00.000Z',stoppedAt:'2026-09-20T09:00:00.000Z',reason:null,comment:null};
it('never sends offline, retains command identity after uncertain response, and rejects a changed session',async()=>{
  let online=false,current=true;
  const requests={post:vi.fn(async()=>({status:'unavailable' as const}))};
  const coordinator=new TimeEditingCoordinator(new URL('https://example.invalid'),requests,{capture:()=>snapshot,isCurrent:()=>current,subscribe:()=>()=>{}},()=> '50000000-0000-4000-8000-000000000001',
    {get:async()=>online,subscribe:()=>()=>{}});
  await coordinator.start();
  expect((await coordinator.save('backfill',data)).status).toBe('offline'); expect(requests.post).not.toHaveBeenCalled();
  online=true; await coordinator.start();
  await coordinator.save('backfill',data); await coordinator.save('backfill',data);
  expect(requests.post.mock.calls.length).toBe(2);
  expect(requests.post.mock.calls[0]).toEqual(requests.post.mock.calls[1]);
  current=false; expect((await coordinator.save('backfill',data)).status).toBe('authority_rejected');
  coordinator.stop();
});

it('uses a fresh command for an intentional identical edit after confirmed success',async()=>{
  const createUuid=vi.fn().mockReturnValueOnce('50000000-0000-4000-8000-000000000001').mockReturnValueOnce('50000000-0000-4000-8000-000000000002');
  const post=vi.fn(async(_url:URL,_body:string)=>({status:'response' as const,statusCode:200,contentType:'application/json',body:JSON.stringify({status:'committed',timeRecordId:data.targetId,idempotentRetry:false})}));
  const coordinator=new TimeEditingCoordinator(new URL('https://example.invalid'),{post},{capture:()=>snapshot,isCurrent:()=>true,subscribe:()=>()=>{}},createUuid,{get:async()=>true,subscribe:()=>()=>{}});
  await coordinator.start();
  const comment={timeRecordId:data.targetId,comment:'Vor Ort'};
  expect((await coordinator.save('comment',comment)).status).toBe('committed');
  expect((await coordinator.save('comment',comment)).status).toBe('committed');
  expect(JSON.parse(post.mock.calls[0]![1]).commandId).not.toBe(JSON.parse(post.mock.calls[1]![1]).commandId);
  coordinator.stop();
});


it.each(['administrator','standortleitung'] as const)('T-069 posts a validated stop, retains its command on uncertain retry and reports the pause boundary (%s)',async role=>{
  const admin={...snapshot,session:{...snapshot.session,role,managementScope:{kind:'location' as const,locationId:data.targetId,locationName:'Eins'}}};
  const post=vi.fn(async(_url:URL,_body:string)=>({status:'response' as const,statusCode:422,contentType:'application/json',body:JSON.stringify({status:'end_before_break'})}));
  const coordinator=new TimeEditingCoordinator(new URL('https://example.invalid'),{post},{capture:()=>admin,isCurrent:()=>true,subscribe:()=>()=>{}},()=> '50000000-0000-4000-8000-000000000001',{get:async()=>true,subscribe:()=>()=>{}});
  await coordinator.start();
  const stop={targetMembershipId:data.targetMembershipId,timeRecordId:data.targetId,expectedRowVersion:2,stoppedAt:data.stoppedAt,reason:'Vergessen'};
  expect(await coordinator.save('stop',stop)).toEqual({status:'end_before_break'});
  expect(await coordinator.save('stop',stop)).toEqual({status:'end_before_break'});
  expect(post.mock.calls[0]![0].pathname).toBe('/v1/time-records/stop');expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
  coordinator.stop();
});

it.each(['administrator','standortleitung'] as const)('D-078 preserves the stop command while awaiting archival, including an intervening edit (%s)',async role=>{
 const admin={...snapshot,session:{...snapshot.session,role,managementScope:{kind:'location' as const,locationId:data.targetId,locationName:'Eins'}}};
 let archived=false;
 const post=vi.fn(async(url:URL,_body:string)=>({status:'response' as const,statusCode:200,contentType:'application/json',
  body:JSON.stringify(url.pathname.endsWith('/stop')?{status:'committed',timeRecordId:data.targetId,idempotentRetry:false,requiredWalFile:'000000010000000000000002',offsiteArchived:archived}:{status:'committed',timeRecordId:data.targetId,idempotentRetry:false})}));
 let sequence=0;
 const coordinator=new TimeEditingCoordinator(new URL('https://example.invalid'),{post},{capture:()=>admin,isCurrent:()=>true,subscribe:()=>()=>{}},()=>`50000000-0000-4000-8000-${String(++sequence).padStart(12,'0')}`,{get:async()=>true,subscribe:()=>()=>{}});
 await coordinator.start();
 const stop={targetMembershipId:data.targetMembershipId,timeRecordId:data.targetId,expectedRowVersion:2,stoppedAt:data.stoppedAt,reason:'Vergessen'};
 expect(await coordinator.save('stop',stop)).toMatchObject({offsiteArchived:false});
 await coordinator.save('comment',{timeRecordId:data.targetId,comment:'Notiz'});
 archived=true;expect(await coordinator.save('stop',stop)).toMatchObject({offsiteArchived:true});
 expect(post.mock.calls[0]).toEqual(post.mock.calls[2]);coordinator.stop();
});

it('T117 bounds target-person choices to one page without changing own capture state and drops a stale session',async()=>{
 let current=true;
 const second={targetType:'project',targetId:'40000000-0000-4000-8000-000000000002',displayName:'Projekt P',assignedToPerson:false};
 const first={targetType:'customer',targetId:data.targetId,displayName:'Kunde P',assignedToPerson:false};
 const post=vi.fn(async(_url:URL,body:string)=>({status:'response' as const,statusCode:200,contentType:'application/json',body:JSON.stringify({targets:[JSON.parse(body).cursor===null?first:second],nextCursor:JSON.parse(body).cursor===null?'next':null})}));
 const coordinator=new TimeEditingCoordinator(new URL('https://example.invalid'),{post},{capture:()=>snapshot,isCurrent:()=>current,subscribe:()=>()=>{}},()=>'',{get:async()=>true,subscribe:()=>()=>{}});
 await coordinator.start();
 expect(await coordinator.querySearch('backfill_targets',{targetMembershipId:data.targetMembershipId,cursor:null,search:null})).toEqual({status:'ready',value:{targets:[first],nextCursor:'next'}});
 expect(post.mock.calls.map(([url,body])=>[url.pathname,JSON.parse(body).targetMembershipId])).toEqual(Array(1).fill(['/v2/administration/time-records/backfill-targets/query',data.targetMembershipId]));
 expect(coordinator.getState()).toEqual({online:true,busy:false});
 post.mockImplementationOnce(async()=>{current=false;return {status:'response',statusCode:200,contentType:'application/json',body:JSON.stringify({status:'ready',targets:[first],nextCursor:null})};});
 expect(await coordinator.querySearch('backfill_targets',{targetMembershipId:data.targetMembershipId,cursor:null,search:null})).toEqual({status:'authority_rejected'});
 coordinator.stop();
});

it('D-092 maps an actual HTTP 403 target-scope rejection to the existing authority message',async()=>{
 const post=vi.fn(async()=>({status:'response' as const,statusCode:403,contentType:'application/json',body:JSON.stringify({error:{code:'forbidden'}})}));
 const coordinator=new TimeEditingCoordinator(new URL('https://example.invalid'),{post},{capture:()=>snapshot,isCurrent:()=>true,subscribe:()=>()=>{}},()=>'',{get:async()=>true,subscribe:()=>()=>{}});
 await coordinator.start();
 expect(await coordinator.querySearch('backfill_targets',{targetMembershipId:data.targetMembershipId,cursor:null,search:null})).toEqual({status:'authority_rejected'});
 coordinator.stop();
});

it('T-088 sends an online void with a stable retry command, never a role or offline queue item',async()=>{
 let online=false;
 const post=vi.fn(async(_url:URL,_body:string)=>({status:'response' as const,statusCode:422,contentType:'application/json',body:JSON.stringify({status:'review_open'})}));
 const coordinator=new TimeEditingCoordinator(new URL('https://example.invalid'),{post},{capture:()=>snapshot,isCurrent:()=>true,subscribe:()=>()=>{}},()=> '50000000-0000-4000-8000-000000000001',{get:async()=>online,subscribe:()=>()=>{}});
 const request={timeRecordId:data.targetId,reasonCode:'duplicate',reasonText:null};await coordinator.start();
 expect(await coordinator.save('void',request)).toEqual({status:'offline'});expect(post).not.toHaveBeenCalled();online=true;
 expect(await coordinator.save('void',request)).toEqual({status:'review_open'});expect(await coordinator.save('void',request)).toEqual({status:'review_open'});
 expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);expect(post.mock.calls[0]![0].pathname).toBe('/v1/time-records/void');
 expect(JSON.parse(post.mock.calls[0]![1])).toEqual({...request,expectedMembershipId:snapshot.session.membershipId,commandId:'50000000-0000-4000-8000-000000000001'});coordinator.stop();
});

it('T113 sends null correction reasons and maps reason_required without losing command identity',async()=>{
 const admin={...snapshot,session:{...snapshot.session,role:'administrator' as const}};
 const post=vi.fn(async(_url:URL,_body:string)=>({status:'response' as const,statusCode:422,contentType:'application/json',body:JSON.stringify({error:{code:'reason_required'}})}));
 const coordinator=new TimeEditingCoordinator(new URL('https://example.invalid'),{post},{capture:()=>admin,isCurrent:()=>true,subscribe:()=>()=>{}},()=> '50000000-0000-4000-8000-000000000001',{get:async()=>true,subscribe:()=>()=>{}});
 await coordinator.start();
 const correction={timeRecordId:data.targetId,expectedBaseRowVersion:1,expectedRevisionNumber:0,startedAt:data.startedAt,stoppedAt:data.stoppedAt,reason:null};
 expect(await coordinator.save('correct',correction)).toEqual({status:'reason_required'});
 expect(await coordinator.save('correct',correction)).toEqual({status:'reason_required'});
 expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);expect(JSON.parse(post.mock.calls[0]![1]).reason).toBeNull();
 coordinator.stop();
});

it.each([null,'',' \t\u200b'])('T116 optional correction reason %j reaches the authoritative server unchanged',async reason=>{
 const admin={...snapshot,session:{...snapshot.session,role:'administrator' as const}};
 const post=vi.fn(async(_url:URL,_body:string)=>({status:'response' as const,statusCode:422,contentType:'application/json',body:JSON.stringify({error:{code:'reason_required'}})}));
 const coordinator=new TimeEditingCoordinator(new URL('https://example.invalid'),{post},{capture:()=>admin,isCurrent:()=>true,subscribe:()=>()=>{}},()=> '50000000-0000-4000-8000-000000000001',{get:async()=>true,subscribe:()=>()=>{}});
 await coordinator.start();
 await coordinator.save('correct',{timeRecordId:data.targetId,expectedBaseRowVersion:1,expectedRevisionNumber:0,startedAt:data.startedAt,stoppedAt:data.stoppedAt,reason});
 expect(JSON.parse(post.mock.calls[0]![1]).reason).toBe(reason);coordinator.stop();
});

const correction={timeRecordId:data.targetId,expectedBaseRowVersion:1,expectedRevisionNumber:0,startedAt:data.startedAt,stoppedAt:data.stoppedAt,reason:null};
const newTarget={targetType:'project',targetId:data.targetMembershipId};
function correctionClient(code:string,workModeEnabled=true) {
  const post=vi.fn(async(_url:URL,_body:string)=>({status:'response' as const,statusCode:422,contentType:'application/json',body:JSON.stringify({error:{code}})}));
  const owner={...snapshot,session:{...snapshot.session,workModeEnabled}};
  const capture=vi.fn(()=>owner);
  const isCurrent=vi.fn((candidate:InternalAuthenticatedSessionSnapshot)=>candidate.generation===capture().generation);
  let onSessionChange=()=>{};
  let sequence=0;
  const coordinator=new TimeEditingCoordinator(new URL('https://example.invalid'),{post},{capture,isCurrent,subscribe:listener=>{
      onSessionChange=listener;
      return ()=>{onSessionChange=()=>{};};
    }},
    ()=>`50000000-0000-4000-8000-${String(++sequence).padStart(12,'0')}`,{get:async()=>true,subscribe:()=>()=>{}});
  return {coordinator,post,capture,isCurrent,notifySession:()=>onSessionChange()};
}
it.each([
  ['time only',{},1], ['mode only',{workMode:'online'},2], ['target',newTarget,3], ['target and mode',{...newTarget,workMode:'online'},3],
] as const)('T147b routes %s to its contract version and reuses the correction command after rejection',async (_name,extra,version)=>{
  const {coordinator,post}=correctionClient('reason_required');
  const input={...correction,...extra};
  for(let attempt=0;attempt<2;attempt++) expect(await coordinator.save('correct',input)).toEqual({status:'reason_required'});
  expect(post.mock.calls[0]?.[0].pathname).toBe(`/v${version}/administration/time-records/correct`);
  expect(JSON.parse(post.mock.calls[0]![1])).toMatchObject(input);
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
});
it('T147b validates the v3 target before posting',async()=>{
  const {coordinator,post}=correctionClient('outside_window');
  expect(await coordinator.save('correct',{...correction,...newTarget,targetId:'invalid'})).toEqual({status:'invalid_request'});
  expect(post).not.toHaveBeenCalled();
});
it.each(['outside_window','overlap','review_open','reason_required'])('T147b preserves correction rejection %s from HTTP 422',async code=>{
  const {coordinator}=correctionClient(code);
  expect(await coordinator.save('correct',correction)).toEqual({status:code});
});
it('T147b the v3 target request respects a disabled work mode switch',async()=>{
  const {coordinator,post}=correctionClient('reason_required',false);
  expect(await coordinator.save('correct',{...correction,...newTarget,workMode:'online'})).toEqual({status:'invalid_request'});
  expect(post).not.toHaveBeenCalled();
  expect(await coordinator.save('correct',{...correction,...newTarget})).toEqual({status:'reason_required'});
  expect(post.mock.calls[0]?.[0].pathname).toBe('/v3/administration/time-records/correct');
});
it('T147b a backfill with target and mode keeps its v2 route',async()=>{
  const {coordinator,post}=correctionClient('reason_required');
  await coordinator.save('backfill',{...data,workMode:'online'});
  expect(post.mock.calls[0]?.[0].pathname).toBe('/v2/time-records/backfill');
});
it('T147b confirms a v3 correction and releases its command after the matching response',async()=>{
  const {coordinator,post}=correctionClient('overlap');
  post.mockResolvedValue({status:'response',statusCode:200,contentType:'application/json',body:JSON.stringify({
    timeRecordId:correction.timeRecordId,startedAt:correction.startedAt,stoppedAt:correction.stoppedAt,
    revisionNumber:1,idempotentRetry:false,status:'committed',
  })});
  const input={...correction,...newTarget};
  for(let save=0;save<2;save++) expect(await coordinator.save('correct',input)).toMatchObject({status:'committed'});
  expect(JSON.parse(post.mock.calls[0]![1]).commandId).not.toBe(JSON.parse(post.mock.calls[1]![1]).commandId);
});

it('T147b interleaved corrections retain their own commands across a rejection or lost response',async()=>{
  const {coordinator,post,capture}=correctionClient('overlap');
  const a={...correction,...newTarget};
  const b={...a,timeRecordId:data.targetMembershipId};
  post.mockRejectedValueOnce(new Error('response lost'));
  expect(await coordinator.save('correct',a)).toEqual({status:'unavailable'});
  expect(await coordinator.save('correct',b)).toEqual({status:'overlap'});
  expect(await coordinator.save('correct',{...a})).toEqual({status:'overlap'});
  const ids=()=>post.mock.calls.map(([,body])=>JSON.parse(body).commandId);
  expect(ids()[0]).not.toBe(ids()[1]);
  expect(ids()[2]).toBe(ids()[0]);
  const changed={...a,stoppedAt:'2026-09-20T09:30:00.000Z'};
  await coordinator.save('correct',changed);
  expect(ids()[3]).not.toBe(ids()[0]);
  const owner=capture();
  capture.mockReturnValue({...owner,generation:owner.generation+1});
  await coordinator.save('correct',a);
  expect(ids()[4]).not.toBe(ids()[0]);
});
it('T147b drops pending corrections when the session loses authority or the runtime stops',async()=>{
  const {coordinator,post,isCurrent,notifySession}=correctionClient('overlap');
  await coordinator.start();
  try {
    await coordinator.save('correct',correction);
    isCurrent.mockReturnValue(false);
    notifySession();
    isCurrent.mockReturnValue(true);
    await coordinator.save('correct',correction);
    coordinator.stop();
    await coordinator.start();
    await coordinator.save('correct',correction);
    const ids=post.mock.calls.map(([,body])=>JSON.parse(body).commandId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(3);
  } finally {coordinator.stop();}
});
