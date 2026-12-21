import {isCanonicalTimeReviewUuid as uuid,isCanonicalTimeReviewTimestamp as instant} from './validation.js';

export interface SelfTimeChangePosition { readonly at:string; readonly id:string }
export interface SelfTimeChangesRequest {
  readonly expectedMembershipId:string; readonly month:string; readonly cursor:SelfTimeChangePosition|null;
}
export interface TimeChangeSnapshot {
  readonly startedAt:string; readonly stoppedAt:string; readonly target:string; readonly workMode:'online'|'onsite'|null;
}
export interface SelfTimeChange extends SelfTimeChangePosition {
  readonly person:string; readonly kind:'backfill'|'correct'|'void';
  readonly before:TimeChangeSnapshot|null; readonly after:TimeChangeSnapshot|null;
}
export interface SelfTimeChangesPage { readonly changes:readonly SelfTimeChange[]; readonly nextCursor:SelfTimeChangePosition|null }
export const SELF_TIME_PAGE_SIZE = 50;
function object(v:unknown):v is Record<string,unknown> { return typeof v==='object' && v!==null && !Array.isArray(v); }
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k));
const position=(v:unknown):v is SelfTimeChangePosition=>object(v) && uuid(v.id) && typeof v.at==='string'
  && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(v.at) && instant(v.at.slice(0,23)+'Z');
export const isTimeChangeCursor=(v:unknown)=>v===null || (position(v) && exact({...v},['at','id']));
export function isSelfTimeChangesRequest(v:unknown):v is SelfTimeChangesRequest {
  return object(v) && exact(v,['expectedMembershipId','month','cursor']) && uuid(v.expectedMembershipId)
    && typeof v.month==='string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v.month) && !v.month.startsWith('0000') && isTimeChangeCursor(v.cursor);
}
export function isTimeChangeSnapshot(v:unknown):v is TimeChangeSnapshot {
  return object(v) && exact(v,['startedAt','stoppedAt','target','workMode']) && instant(v.startedAt) && instant(v.stoppedAt)
    && typeof v.target==='string' && (v.workMode===null || v.workMode==='online' || v.workMode==='onsite');
}
export function isSelfTimeChangesPage(v:unknown):v is SelfTimeChangesPage {
  if (!object(v) || !exact(v,['changes','nextCursor']) || !Array.isArray(v.changes) || v.changes.length>SELF_TIME_PAGE_SIZE || !isTimeChangeCursor(v.nextCursor)) return false;
  const last=v.changes.at(-1);
  return (v.nextCursor===null || (position(v.nextCursor) && last?.at===v.nextCursor.at && last?.id===v.nextCursor.id))
    && v.changes.every((r:unknown)=>object(r) && exact(r,['at','id','person','kind','before','after']) && position(r)
      && typeof r.person==='string' && (r.kind==='backfill' || r.kind==='correct' || r.kind==='void')
      && (r.kind==='backfill'?r.before===null:isTimeChangeSnapshot(r.before)) && (r.kind==='void'?r.after===null:isTimeChangeSnapshot(r.after)));
}
