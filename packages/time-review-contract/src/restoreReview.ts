import { TIME_REVIEW_MAXIMUM_QUERY_ROWS, TIME_REVIEW_MAXIMUM_CURSOR_CHARACTERS } from './constants.js';
import type { ReviewAdjudicationResolution, ReviewItemProjectionV4 } from './types.js';
import { isCanonicalTimeReviewTimestamp as timestamp, isCanonicalTimeReviewUuid as uuid,
  isValidTimeReviewReason, parseReviewItemQueryResponseV4, validateReviewAdjudicationRequest } from './validation.js';

export const RECOVERY_REVIEW_MAXIMUM_RESPONSE_BYTES = 256 * 1024;
export const RECOVERY_LIFECYCLE_ACCEPT = 'application/vnd.taptime.lifecycle-recovery.v1+json';
export interface RestoreReference { readonly operationId: string; readonly activatedAt: string; }
export interface RecoveryReview {
  readonly evidenceDigest: string;
  /** One-way digest, never the device's bearer binding. */
  readonly deviceId: string;
  readonly localState: 'confirmed' | 'pending';
  readonly state: 'open' | 'completeness_unconfirmed';
  readonly closedAt: string | null;
  readonly closureReason: string | null;
  readonly serverContext: { readonly startedAt: string; readonly stoppedAt: string | null; readonly targetDisplayName: string } | null;
}
export interface ReviewItemProjectionV5 extends Omit<ReviewItemProjectionV4, 'source'> {
  readonly source: ReviewItemProjectionV4['source'] | 'restore_recovery';
  readonly restoreReference: RestoreReference | null;
  readonly recovery: RecoveryReview | null;
}
export interface ReviewItemQueryPageV5 { readonly items: readonly ReviewItemProjectionV5[]; readonly nextCursor: string | null; }
type WorkModeResolution = Extract<ReviewAdjudicationResolution, {type:'create_recovered_time_record'|'adjust_existing_time_record'}> & {readonly workMode?: 'online'|'onsite'};
export type RestoreReviewResolution = ReviewAdjudicationResolution | WorkModeResolution | { readonly type: 'completeness_unconfirmed' };
export interface RestoreReviewRequest {
  readonly expectedMembershipId: string;
  readonly commandId: string;
  readonly evidenceId: string;
  readonly expectedEvidenceDigest: string;
  readonly resolution: RestoreReviewResolution;
  readonly reason: string;
}
export interface RestoreReviewReceipt {
  readonly evidenceId: string;
  readonly resolution: RestoreReviewResolution['type'];
  readonly timeRecordId: string | null;
  readonly revisionNumber: number | null;
  readonly idempotentRetry: boolean;
}
const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const exact = (v: unknown, keys: readonly string[]): v is Record<string, unknown> => object(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
const digest = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const kinds = ['no_time_record_change','adjust_existing_time_record','create_recovered_time_record','completeness_unconfirmed'];

export function parseRestoreReviewRequest(v: unknown): RestoreReviewRequest | null {
  if (!exact(v,['expectedMembershipId','commandId','evidenceId','expectedEvidenceDigest','resolution','reason'])
    || !uuid(v.evidenceId) || !digest(v.expectedEvidenceDigest)) return null;
  const incomplete = exact(v.resolution,['type']) && v.resolution.type === 'completeness_unconfirmed';
  const result = validateReviewAdjudicationRequest({ expectedMembershipId:v.expectedMembershipId,commandId:v.commandId,
    reviewItemIds:[v.evidenceId],reason:v.reason,resolution:incomplete ? {type:'no_time_record_change'} : v.resolution });
  return result.status === 'valid' ? v as unknown as RestoreReviewRequest : null;
}
export function parseRestoreReviewRequestV2(v: unknown): RestoreReviewRequest | null {
  if (!object(v) || !object(v.resolution) || !('workMode' in v.resolution)) return parseRestoreReviewRequest(v);
  const {workMode, ...resolution} = v.resolution;
  if ((workMode !== 'online' && workMode !== 'onsite') ||
    (resolution.type !== 'create_recovered_time_record' && resolution.type !== 'adjust_existing_time_record')) return null;
  const base = parseRestoreReviewRequest({...v, resolution});
  if (!base || (base.resolution.type !== 'create_recovered_time_record' && base.resolution.type !== 'adjust_existing_time_record')) return null;
  return {...base, resolution: {...base.resolution, workMode}};
}
export function parseRestoreReviewReceipt(v: unknown): RestoreReviewReceipt | null {
  if (!exact(v,['status','evidenceId','resolution','timeRecordId','revisionNumber','idempotentRetry']) || v.status !== 'committed'
    || !uuid(v.evidenceId) || !kinds.includes(String(v.resolution)) || typeof v.idempotentRetry !== 'boolean') return null;
  const noTime = v.resolution === 'no_time_record_change' || v.resolution === 'completeness_unconfirmed';
  if (noTime ? v.timeRecordId !== null || v.revisionNumber !== null
    : !uuid(v.timeRecordId) || !Number.isSafeInteger(v.revisionNumber) || Number(v.revisionNumber)<1) return null;
  return v as unknown as RestoreReviewReceipt;
}
export function parseReviewItemQueryResponseV5(v: unknown): ReviewItemQueryPageV5 | null {
  if (!exact(v,['status','items','nextCursor']) || v.status !== 'ready' || !Array.isArray(v.items) || v.items.length>TIME_REVIEW_MAXIMUM_QUERY_ROWS
    || !(v.nextCursor === null || typeof v.nextCursor === 'string' && v.nextCursor.length<=TIME_REVIEW_MAXIMUM_CURSOR_CHARACTERS && /^[A-Za-z0-9_-]+$/.test(v.nextCursor))) return null;
  for (const item of v.items) {
    if (!object(item) || !Object.hasOwn(item,'restoreReference') || !Object.hasOwn(item,'recovery')) return null;
    const { restoreReference: ref, recovery: r, ...base } = item;
    if (ref !== null && (!exact(ref,['operationId','activatedAt']) || !uuid(ref.operationId) || !timestamp(ref.activatedAt))) return null;
    if (item.source !== 'restore_recovery') {
      if (r !== null || !parseReviewItemQueryResponseV4({status:'ready',items:[base],nextCursor:null})) return null;
      continue;
    }
    // Reuse v4's exact field/identity validation; only recovery may have lost its work target.
    if (!parseReviewItemQueryResponseV4({status:'ready',items:[{...base,source:'offline_v2',
      targetId:base.targetType !== 'break' && base.targetId === null ? base.reviewItemId : base.targetId}],nextCursor:null})
      || item.deviceSequence === null || ref === null || !['origin_lost','decision_lost'].includes(String(item.reviewReason))
      || !exact(r,['evidenceDigest','deviceId','localState','state','closedAt','closureReason','serverContext'])
      || !digest(r.evidenceDigest) || !digest(r.deviceId) || !['confirmed','pending'].includes(String(r.localState))
      || !['open','completeness_unconfirmed'].includes(String(r.state))
      || (r.state === 'open' ? r.closedAt !== null || r.closureReason !== null : !timestamp(r.closedAt) || !isValidTimeReviewReason(r.closureReason))) return null;
    const c = r.serverContext;
    if (c !== null && (!exact(c,['startedAt','stoppedAt','targetDisplayName']) || !timestamp(c.startedAt)
      || !(c.stoppedAt === null || timestamp(c.stoppedAt) && c.stoppedAt >= c.startedAt)
      || typeof c.targetDisplayName !== 'string')) return null;
  }
  if (new TextEncoder().encode(JSON.stringify(v)).length > RECOVERY_REVIEW_MAXIMUM_RESPONSE_BYTES
    || new Set(v.items.map(i => i.reviewItemId)).size !== v.items.length) return null;
  return {items:v.items as unknown as ReviewItemProjectionV5[],nextCursor:v.nextCursor as string|null};
}
