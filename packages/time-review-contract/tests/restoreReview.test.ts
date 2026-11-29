import { expect, it } from 'vitest';
import { TIME_REVIEW_MAXIMUM_QUERY_ROWS, TIME_REVIEW_MAXIMUM_REASON_CHARACTERS, parseReviewItemQueryResponseV4, parseReviewItemQueryResponseV5, parseRestoreReviewRequest, parseRestoreReviewReceipt } from '../src/index.js';
const id='10000000-0000-4000-8000-000000000001';
const time='2026-07-20T08:00:00.000Z';
const item={reviewItemId:id,source:'restore_recovery',employeeUserId:id,employeeMembershipId:id,employeeDisplayName:'Person',targetType:'customer',targetId:id,targetDisplayName:'Werkstatt',triggerType:'manual',occurredAt:time,recordedAt:time,reviewReason:'origin_lost',deviceSequence:1,predecessorBlocked:false,
  restoreReference:{operationId:id,activatedAt:time},recovery:{evidenceDigest:'a'.repeat(64),deviceId:'b'.repeat(64),localState:'confirmed',state:'open',closedAt:null,closureReason:null,serverContext:{startedAt:time,stoppedAt:null,targetDisplayName:'Werkstatt'}}};
const page=(row:unknown)=>({status:'ready',items:[row],nextCursor:null});
it('keeps recovery metadata and missing targets exclusively in the closed v5 contract',()=>{
 expect(parseReviewItemQueryResponseV5(page(item))).not.toBeNull();
 expect(parseReviewItemQueryResponseV4(page(item))).toBeNull();
 expect(parseReviewItemQueryResponseV5(page({...item,targetId:null}))).not.toBeNull();
 expect(parseReviewItemQueryResponseV5(page({...item,targetType:'break',targetId:null,targetDisplayName:'Pause'}))).not.toBeNull();
 expect(parseReviewItemQueryResponseV5(page({...item,recovery:{...item.recovery,state:'completeness_unconfirmed',closedAt:time,closureReason:'Weiteres Gerät nicht erreichbar'}}))).not.toBeNull();
});
it.each([{deviceSequence:null},{restoreReference:null},{recovery:{...item.recovery,decision:'time_entry_stopped'}},{recovery:{...item.recovery,deviceId:'bearer-secret'}},{recovery:{...item.recovery,state:'completeness_unconfirmed'}},{future:true}])('rejects malformed claims %j',patch=>{
 expect(parseReviewItemQueryResponseV5(page({...item,...patch}))).toBeNull();
});
it('validates all four resolutions with a reason and receipt attribution',()=>{
 const resolutions=[{type:'no_time_record_change'},{type:'completeness_unconfirmed'},
  {type:'create_recovered_time_record',startedAt:time,stoppedAt:'2026-07-20T09:00:00.000Z'},
  {type:'adjust_existing_time_record',timeRecordId:id,expectedBaseRowVersion:1,expectedRevisionNumber:0,startedAt:time,stoppedAt:'2026-07-20T09:00:00.000Z'}];
 for(const resolution of resolutions){
  const input={expectedMembershipId:id,commandId:id,evidenceId:id,expectedEvidenceDigest:'a'.repeat(64),resolution,reason:'Mit Person geprüft'};
  expect(parseRestoreReviewRequest(input)).toEqual(input);
  expect(parseRestoreReviewRequest({...input,reason:'\u200b'})).toBeNull();
  expect(parseRestoreReviewRequest({...input,organizationId:id})).toBeNull();
  const noTime=!('startedAt' in resolution);
  const receipt={status:'committed',evidenceId:id,resolution:resolution.type,timeRecordId:noTime?null:id,revisionNumber:noTime?null:1,idempotentRetry:false};
  expect(parseRestoreReviewReceipt(receipt)).not.toBeNull();
  expect(parseRestoreReviewReceipt({...receipt,timeRecordId:noTime?id:null})).toBeNull();
 }
});
it('rejects a page beyond its UTF-8 byte budget',()=>{
 const huge={...item,recovery:{...item.recovery,state:'completeness_unconfirmed',closedAt:time,closureReason:'𠮷'.repeat(TIME_REVIEW_MAXIMUM_REASON_CHARACTERS)}};
 const response={status:'ready',items:Array.from({length:TIME_REVIEW_MAXIMUM_QUERY_ROWS},(_,i)=>({...huge,reviewItemId:`10000000-0000-4000-8000-${String(i).padStart(12,'0')}`})),nextCursor:null};
 expect(parseReviewItemQueryResponseV5(response)).toBeNull();
});
