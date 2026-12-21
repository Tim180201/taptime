import {isCanonicalTimeReviewTimestamp as instant, isCanonicalTimeReviewUuid as uuid} from './validation.js';
import {isSelfTimeChangesRequest, isTimeChangeCursor, isTimeChangeSnapshot, SELF_TIME_PAGE_SIZE, type SelfTimeChangePosition,
  type SelfTimeChangesRequest, type TimeChangeSnapshot} from './selfTimeChanges.js';

export const MONTH_CLOSE_RESPONSE_BYTES = 256 * 1024;
export interface MonthCloseRequest extends SelfTimeChangesRequest {
  readonly noticeOffset?: number;
  readonly overlapVersion?: string;
}
export interface MonthBlocker {
  readonly membershipId: string;
  readonly person: string;
  readonly kind: 'running' | 'review' | 'recovery';
  readonly month: string;
  readonly count: number;
}
export interface MonthCorrection extends SelfTimeChangePosition {
  readonly person: string;
  readonly actor: string;
  readonly reason: string;
  readonly before: TimeChangeSnapshot | null;
  readonly after: TimeChangeSnapshot | null;
  readonly deltaSeconds: number;
}
export interface MonthClosePage {
  readonly month: string;
  readonly closedThrough: string | null;
  readonly eligible: boolean;
  readonly closed: { readonly actor: string; readonly at: string; readonly people: number; readonly seconds: number } | null;
  readonly blockers: readonly MonthBlocker[];
  readonly overlaps: readonly string[];
  readonly overlapVersion?: string;
  readonly changes: readonly MonthCorrection[];
  readonly nextCursor: SelfTimeChangePosition | null;
  readonly nextNoticeOffset?: number;
}

function exact(value: unknown, fields: string[]): value is Record<string,unknown> {
  return typeof value==='object' && value!==null && !Array.isArray(value)
    && Object.keys(value).length===fields.length && fields.every(key=>Object.hasOwn(value,key));
}
function period(value: unknown): value is string {
  return typeof value==='string' && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value);
}
function natural(value: unknown): value is number {
  return typeof value==='number' && Number.isSafeInteger(value) && value>=0;
}
function isOverlapVersion(value:unknown): value is string {
  return typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
}
export function isMonthCloseRequest(v:unknown, close:boolean): v is MonthCloseRequest {
  if (typeof v==='object' && v!==null && 'overlapVersion' in v) {
    const {overlapVersion,...request}=v;
    return close && isOverlapVersion(overlapVersion) && isSelfTimeChangesRequest(request) && request.cursor===null;
  }
  if (typeof v==='object' && v!==null && 'noticeOffset' in v) {
    const {noticeOffset,...request}=v;
    return !close && natural(noticeOffset) && noticeOffset>0 && isSelfTimeChangesRequest(request);
  }
  return isSelfTimeChangesRequest(v) && (!close || v.cursor===null);
}
export function isMonthClosePage(v:unknown): v is MonthClosePage {
  const keys=['month','closedThrough','eligible','closed','blockers','overlaps','changes','nextCursor'];
  if (typeof v==='object' && v!==null && 'overlapVersion' in v) {
    if (!isOverlapVersion(v.overlapVersion)) return false;
    keys.push('overlapVersion');
  }
  if (typeof v==='object' && v!==null && 'nextNoticeOffset' in v) {
    if (!natural(v.nextNoticeOffset) || !v.nextNoticeOffset) return false;
    keys.push('nextNoticeOffset');
  }
  if (!exact(v,keys)
    || !period(v.month) || !(v.closedThrough===null || period(v.closedThrough)) || typeof v.eligible!=='boolean'
    || !Array.isArray(v.blockers) || !Array.isArray(v.overlaps) || !v.overlaps.every(s=>typeof s==='string')
    || !Array.isArray(v.changes) || v.changes.length>SELF_TIME_PAGE_SIZE) return false;
  const receipt=v.closed;
  if (receipt!==null && !(exact(receipt,['actor','at','people','seconds']) && typeof receipt.actor==='string'
    && instant(receipt.at) && natural(receipt.people) && natural(receipt.seconds))) return false;
  if ((receipt!==null)!==(v.closedThrough!==null && v.closedThrough>=v.month)
    || (v.eligible && (receipt!==null || v.blockers.length>0)) || (receipt===null && v.changes.length>0)) return false;
  if (!v.blockers.every((b:unknown)=>exact(b,['kind','membershipId','person','month','count'])
      && uuid(b.membershipId) && typeof b.person==='string' && period(b.month) && natural(b.count) && b.count>0
      && (b.kind==='running' || b.kind==='review' || b.kind==='recovery'))) return false;
  const last=v.changes.at(-1);
  return isTimeChangeCursor(v.nextCursor) && (v.nextCursor===null || (exact(v.nextCursor,['at','id'])
    && last?.at===v.nextCursor.at && last?.id===v.nextCursor.id))
    && v.changes.every((c:unknown)=>exact(c,['at','id','actor','person','reason','before','after','deltaSeconds'])
      && isTimeChangeCursor({at:c.at,id:c.id}) && typeof c.actor==='string' && typeof c.person==='string'
      && typeof c.reason==='string' && c.reason.length>0 && Number.isSafeInteger(c.deltaSeconds)
      && (c.before===null || isTimeChangeSnapshot(c.before)) && (c.after===null || isTimeChangeSnapshot(c.after)) && (c.before!==null || c.after!==null));
}
