import { SUN_LIFECYCLE_PATH } from '@taptime/mobile-work-contract';
import { SUN_OFFLINE_LIFECYCLE_PATH } from '@taptime/offline-sync-contract';
import { CAPTURE_PROOF_REVIEW_REASONS } from '@taptime/core';
import { evidenceDigest, type RestoreCommand, type StoredOfflineCommand } from './OfflineEvidence';
import { parseRestoreReviewsV1, type RestoreReviewsV1, parseRestoreRecoveryStateV1, type RestoreRecoveryStateV1,
  type RestoreEvidenceReceiptV1 } from '@taptime/offline-sync-contract';
import type { OfflineSequenceSkipCommand, OfflineSequenceSkipResult } from '@taptime/offline-sync-contract';
import type { BusinessEngineEscalationReason } from '@taptime/core';
import {
  OFFLINE_RECONCILIATION_MAXIMUM_EVENT_IDS,
  isCanonicalOfflineUuid,
  isValidRetryAfterSeconds,
  type OfflineCanonicalDecision,
  type OfflineLifecycleEventResultV4,
  type OfflineReconciliationRecordV2,
  type OfflineReconciliationResultV2,
} from '@taptime/offline-sync-contract';
import {
  validateMobileReviewStateRequest,
  type MobileReviewState,
  type MobileReviewStateRequest,
} from '@taptime/time-review-contract';
import type {
  AuthenticatedHttpResult,
  AuthenticatedJsonPostPort,
} from '../transport/AuthenticatedHttpRequestExecutor';
import {
  hasExactKeys,
  isJsonContentType,
  isObject,
  parseJsonObject,
} from '../transport/strictJson';

const OFFLINE_EVENT_V4_PATH = '/v4/lifecycle-events/offline';
const RECONCILIATION_V2_PATH = '/v2/lifecycle-events/reconcile';
const REVIEW_STATE_PATH = '/v1/offline-review-state/query';

const reviewReasons = new Set([
  ...CAPTURE_PROOF_REVIEW_REASONS,
  'identity_or_membership_not_current',
  'capture_time_out_of_bounds',
  'automatic_window_elapsed',
  'customer_deleted', 'historical_configuration_not_valid',
  'predecessor_requires_review',
] as const);
const pendingReasons = new Set([
  'sequence_gap',
  'lock_retry',
  'temporarily_unavailable',
] as const);
const conflictReasons = new Set([
  'event_content_conflict',
  'sequence_content_conflict',
  'lease_binding_conflict',
  'receipt_metadata_conflict',
] as const);
const escalationReasons = new Set<BusinessEngineEscalationReason>([
  ...CAPTURE_PROOF_REVIEW_REASONS,
  'target_not_assigned',
  'work_location_unavailable',
  'administration_stopped',
  'active_time_entry_organization_mismatch',
  'active_time_entry_user_mismatch',
  'previous_work_event_organization_mismatch',
  'previous_work_event_user_mismatch',
  'previous_work_event_target_mismatch',
  'previous_work_event_subject_mismatch',
  'active_break_organization_mismatch',
  'active_break_user_mismatch',
  'active_break_time_entry_mismatch',
  'work_event_precedes_active_break',
  'work_event_precedes_active_time_entry',
  'work_event_precedes_previous_accepted_work_event',
]);

export type OfflineLifecycleTransportResult =
  | OfflineLifecycleEventResultV4
  | { readonly status: 'permanent_failure'; readonly reason: string }
  | { readonly status: 'system_failure'; readonly reason: string }
  | { readonly status: 'update_required' }
  | { readonly status: 'unavailable'; readonly retryAfterSeconds?: number };

export type OfflineReconciliationTransportResult =
  | OfflineReconciliationResultV2
  | { readonly status: 'permanent_failure'; readonly reason: string }
  | { readonly status: 'system_failure'; readonly reason: string }
  | { readonly status: 'update_required' }
  | { readonly status: 'unavailable'; readonly retryAfterSeconds?: number };

type Unavailable = {readonly status:'unavailable'; readonly retryAfterSeconds?: number};

function unavailable(response: AuthenticatedHttpResult): Unavailable {
  return 'retryAfterSeconds' in response && response.retryAfterSeconds !== undefined
    ? {status:'unavailable',retryAfterSeconds:response.retryAfterSeconds} : {status:'unavailable'};
}

type RecoveryDiscovery = RestoreRecoveryStateV1 | {readonly status: 'unavailable' | 'update_required'; readonly retryAfterSeconds?: number};
export type EvidenceResponse = OfflineLifecycleTransportResult | RestoreEvidenceReceiptV1
  | {readonly status:'recovery_rejected'; readonly reason:'capture_after_activation' | 'operation_unavailable'};

export interface OfflineLifecycleApiPort {
  discoverRecovery?(): Promise<RecoveryDiscovery>;
  offerEvidence?(command: RestoreCommand): Promise<EvidenceResponse>;
  readonly skip?: (command: OfflineSequenceSkipCommand) => Promise<OfflineSequenceSkipResult | Unavailable>;

  ingest(
    command: StoredOfflineCommand,
    onlineCapture?: boolean,
  ): Promise<OfflineLifecycleTransportResult>;
  reconcile(workEventIds: readonly string[]): Promise<OfflineReconciliationTransportResult>;
  readReviewState(
    request: MobileReviewStateRequest,
  ): Promise<MobileReviewState | Unavailable>;
}

export class OfflineLifecycleClient implements OfflineLifecycleApiPort {
  private readonly eventV4Endpoint: URL;
  private readonly reconciliationEndpoint: URL;
  private readonly reviewStateEndpoint: URL;

  constructor(
    apiBaseUrl: URL,
    private readonly requests: AuthenticatedJsonPostPort & { get?(endpoint: URL): Promise<AuthenticatedHttpResult> },
  ) {
    this.eventV4Endpoint = new URL(OFFLINE_EVENT_V4_PATH, apiBaseUrl);
    this.reconciliationEndpoint = new URL(RECONCILIATION_V2_PATH, apiBaseUrl);
    this.reviewStateEndpoint = new URL(REVIEW_STATE_PATH, apiBaseUrl);
  }

  async readRestoreReviews(): Promise<RestoreReviewsV1 | null> {
    const response = await this.requests.get?.(new URL('/v1/restore-recovery/reviews', this.eventV4Endpoint));
    if (response?.status !== 'response' || response.statusCode !== 200 || !isJsonContentType(response.contentType)) return null;
    return parseRestoreReviewsV1(parseJsonObject(response.body));
  }

  async discoverRecovery(): Promise<RecoveryDiscovery> {
    const response = await this.requests.get?.(new URL('/v1/restore-recovery', this.eventV4Endpoint));
    if (response?.status === 'response' && response.statusCode === 426) return {status:'update_required'};
    if (response?.status !== 'response' || response.statusCode !== 200 || !isJsonContentType(response.contentType)) {
      return {status:'unavailable',...(response && 'retryAfterSeconds' in response ? {retryAfterSeconds:response.retryAfterSeconds} : {})};
    }
    return parseRestoreRecoveryStateV1(parseJsonObject(response.body)) ?? {status:'unavailable'};
  }

  async offerEvidence(command: RestoreCommand): Promise<EvidenceResponse> {
    const response = await this.post(new URL(`/v${command.contractVersion}/restore-recovery/evidence`, this.eventV4Endpoint), JSON.stringify(command));
    if (response.status !== 'response') return transportFailure(response);
    if (response.statusCode === 426) return {status:'update_required'};
    if (response.statusCode === 429 || response.statusCode >= 500) return unavailable(response);
    const body = isJsonContentType(response.contentType) && parseJsonObject(response.body);
    if (!body) return {status:'unavailable'};
    if (response.statusCode === 409 && hasExactKeys(body, ['status', 'reason'])
      && body.status === 'conflict' && body.reason === 'event_content_conflict') {
      return {status: body.status, reason: body.reason};
    }
    if (response.statusCode === 422 && hasExactKeys(body,['status','reason']) && body.status === 'recovery_rejected'
      && (body.reason === 'operation_unavailable' || body.reason === 'capture_after_activation'))
      return {status:body.status, reason:body.reason};
    if (response.statusCode !== 200) return {status:'unavailable'};
    if (body.status === 'synchronized' || body.status === 'review_pending')
      return parseDurableResult(body, command.evidence, body.status);
    if (body.status === 'pending') return parsePendingResult(body) ?? {status:'unavailable'};
    if (!hasExactKeys(body,['status','operationId','evidenceId','evidenceDigest','workEventId','receiptId',
      'deviceSequence','reason','archiveStatus','idempotentRetry'])
      || body.status !== 'recovery_pending' || !isCanonicalOfflineUuid(body.operationId)
      || !isCanonicalOfflineUuid(body.evidenceId) || typeof body.idempotentRetry !== 'boolean'
      || (body.operationId !== command.operationId && !body.idempotentRetry)
      || body.workEventId !== command.evidence.workEvent.id || body.receiptId !== command.evidence.receipt.id
      || body.deviceSequence !== command.evidence.deviceSequence
      || body.evidenceDigest !== evidenceDigest(command, body.operationId)
      || (body.archiveStatus !== 'archive_pending' && body.archiveStatus !== 'offsite_archived')
      || (body.reason !== 'origin_lost' && body.reason !== 'decision_lost')) return {status:'unavailable'};
    return {status:body.status, operationId:body.operationId, evidenceId:body.evidenceId, evidenceDigest:body.evidenceDigest,
      workEventId:body.workEventId, receiptId:body.receiptId, deviceSequence:command.evidence.deviceSequence,
      reason:body.reason, archiveStatus:body.archiveStatus, idempotentRetry:body.idempotentRetry};
  }

  async skip(command: OfflineSequenceSkipCommand): Promise<OfflineSequenceSkipResult | Unavailable> {
    const response=await this.post(new URL('/v1/lifecycle-events/offline/skip',this.eventV4Endpoint),JSON.stringify(command));
    if(response.status!=='response' || response.statusCode!==200 || !isJsonContentType(response.contentType)) return unavailable(response);
    const body=parseJsonObject(response.body);
    if(!body || !hasExactKeys(body,['status','workEventId','receiptId','deviceSequence','evidenceSha256','idempotentRetry'])
      || body.status!=='reported' || body.workEventId!==command.workEventId || body.receiptId!==command.receiptId
      || body.deviceSequence!==command.deviceSequence || body.evidenceSha256!==command.evidenceSha256
      || typeof body.idempotentRetry!=='boolean') return {status:'unavailable'};
    return {status:'reported',workEventId:command.workEventId,receiptId:command.receiptId,deviceSequence:command.deviceSequence,
      evidenceSha256:command.evidenceSha256,idempotentRetry:body.idempotentRetry};
  }

  async ingest(
    command: StoredOfflineCommand,
    onlineCapture = false,
  ): Promise<OfflineLifecycleTransportResult> {
    const endpoint = 'sunProof' in command
      ? new URL(onlineCapture ? SUN_LIFECYCLE_PATH : SUN_OFFLINE_LIFECYCLE_PATH, this.eventV4Endpoint)
      : command.provenanceVersion === 4 ? new URL('/v5/lifecycle-events/offline', this.eventV4Endpoint) : this.eventV4Endpoint;
    const response = await this.post(endpoint, JSON.stringify(command));
    if (response.status !== 'response') return transportFailure(response);
    if ((command.provenanceVersion === 4 || 'sunProof' in command) && response.statusCode === 404) return {status:'unavailable'};
    if (response.statusCode === 426) return { status: 'update_required' };
    if (response.statusCode === 429 || response.statusCode >= 500) return { status: 'unavailable', ...(response.retryAfterSeconds === undefined ? {} : {retryAfterSeconds:response.retryAfterSeconds}) };
    if (isSystemHttpFailure(response.statusCode)) return {status:'system_failure',reason:`http_${response.statusCode}`};
    if (!isJsonContentType(response.contentType)) return { status: 'permanent_failure', reason: 'invalid_response' };
    const body = parseJsonObject(response.body);
    if (body === null) return { status: 'permanent_failure', reason: 'invalid_response' };
    if (Object.hasOwn(body, 'contractVersion') || Object.hasOwn(body, 'responseVersion')) return { status: 'update_required' };

    if (response.statusCode === 200) {
      return parseDurableResult(body, command, 'synchronized');
    }
    if (response.statusCode === 202) {
      if (body.status === 'review_pending') {
        return parseDurableResult(body, command, 'review_pending');
      }
      const pending = parsePendingResult(body);
      if (pending === null || !sameRetryAfter(pending.retryAfterSeconds, response.retryAfterSeconds)) {
        return { status: 'permanent_failure', reason: 'invalid_response' };
      }
      return pending;
    }
    if (response.statusCode === 409) {
      return parseConflictResult(body) ?? { status: 'permanent_failure', reason: 'invalid_response' };
    }
    return { status: 'permanent_failure', reason: response.statusCode>=400 && response.statusCode<500 ? `http_${response.statusCode}` : 'invalid_response' };
  }

  async reconcile(
    workEventIds: readonly string[],
  ): Promise<OfflineReconciliationTransportResult> {
    if (
      workEventIds.length < 1
      || workEventIds.length > OFFLINE_RECONCILIATION_MAXIMUM_EVENT_IDS
      || !workEventIds.every(isCanonicalOfflineUuid)
      || new Set(workEventIds).size !== workEventIds.length
    ) return { status: 'unavailable' };
    const response = await this.post(
      this.reconciliationEndpoint,
      JSON.stringify({ workEventIds }),
    );
    if (response.status !== 'response') return transportFailure(response);
    if (response.statusCode === 426) return { status: 'update_required' };
    if (response.statusCode === 429 || response.statusCode >= 500) return { status: 'unavailable', ...(response.retryAfterSeconds === undefined ? {} : {retryAfterSeconds:response.retryAfterSeconds}) };
    if (isSystemHttpFailure(response.statusCode)) return {status:'system_failure',reason:`http_${response.statusCode}`};
    if (response.statusCode !== 200) return {status:'permanent_failure',reason:response.statusCode>=400 && response.statusCode<500?`http_${response.statusCode}`:'invalid_response'};
    if (!isJsonContentType(response.contentType)) return {status:'permanent_failure',reason:'invalid_response'};
    const body = parseJsonObject(response.body);
    if(body && (Object.hasOwn(body,'contractVersion') || Object.hasOwn(body,'responseVersion')))return {status:'update_required'};
    if (
      body === null
      || !hasExactKeys(body, ['records', 'status'])
      || body.status !== 'ready'
      || !Array.isArray(body.records)
      || body.records.length > workEventIds.length
    ) return { status: 'permanent_failure', reason:'invalid_response' };
    const allowed = new Set(workEventIds);
    const seen = new Set<string>();
    const records: OfflineReconciliationRecordV2[] = [];
    for (const candidate of body.records) {
      const record = parseReconciliationRecordV2(candidate);
      if (
        record === null
        || !allowed.has(record.workEventId)
        || seen.has(record.workEventId)
      ) return { status: 'permanent_failure', reason:'invalid_response' };
      seen.add(record.workEventId);
      records.push(record);
    }
    return { status: 'ready', records: Object.freeze(records) };
  }

  async readReviewState(
    request: MobileReviewStateRequest,
  ): Promise<MobileReviewState | Unavailable> {
    const validation = validateMobileReviewStateRequest(request);
    if (validation.status === 'invalid_request') return { status: 'unavailable' };
    const response = await this.post(
      this.reviewStateEndpoint,
      JSON.stringify(validation.request),
    );
    if (
      response.status !== 'response'
      || response.statusCode !== 200
      || !isJsonContentType(response.contentType)
    ) return unavailable(response);
    const body = parseJsonObject(response.body);
    if (
      body === null
      || body.expectedMembershipId !== validation.request.expectedMembershipId
      || body.installationId !== validation.request.installationId
    ) return { status: 'unavailable' };
    if (
      body.status === 'review_pending'
      && hasExactKeys(body, [
        'earliestUnresolvedSequence', 'expectedMembershipId', 'installationId', 'status',
      ])
      && Number.isSafeInteger(body.earliestUnresolvedSequence)
      && Number(body.earliestUnresolvedSequence) > 0
    ) {
      return Object.freeze({
        status: 'review_pending',
        expectedMembershipId: validation.request.expectedMembershipId,
        installationId: validation.request.installationId,
        earliestUnresolvedSequence: Number(body.earliestUnresolvedSequence),
      });
    }
    if (
      body.status === 'clear'
      && hasExactKeys(body, [
        'confirmedThroughSequence', 'expectedMembershipId', 'installationId', 'status',
      ])
      && Number.isSafeInteger(body.confirmedThroughSequence)
      && Number(body.confirmedThroughSequence) >= 0
    ) {
      return Object.freeze({
        status: 'clear',
        expectedMembershipId: validation.request.expectedMembershipId,
        installationId: validation.request.installationId,
        confirmedThroughSequence: Number(body.confirmedThroughSequence),
      });
    }
    return { status: 'unavailable' };
  }

  private async post(endpoint: URL, body: string): Promise<AuthenticatedHttpResult> {
    try {
      return await this.requests.post(endpoint, body, { includeTimeDetails: true });
    } catch {
      return { status: 'unavailable' };
    }
  }
}

function parseDurableResult(
  body: Record<string, unknown>,
  command: StoredOfflineCommand,
  expectedStatus: 'synchronized' | 'review_pending',
): OfflineLifecycleTransportResult {
  if (
    body.status !== expectedStatus
    || (body.archiveStatus !== 'offsite_archived' && body.archiveStatus !== 'archive_pending')
    || typeof body.idempotentRetry !== 'boolean'
    || body.workEventId !== command.workEvent.id
    || body.receiptId !== command.receipt.id
    || body.deviceSequence !== command.deviceSequence
  ) return { status: 'permanent_failure', reason: 'invalid_response' };
  if (expectedStatus === 'review_pending') {
    if (
      !hasExactKeys(body, [
        'deviceSequence',
        'archiveStatus',
        'idempotentRetry',
        'reason',
        'receiptId',
        'status',
        'workEventId',
      ])
      || typeof body.reason !== 'string'
      || !reviewReasons.has(body.reason as never)
    ) return { status: 'permanent_failure', reason: 'invalid_response' };
    return {
      status: 'review_pending',
      idempotentRetry: body.idempotentRetry,
      reason: body.reason as Extract<OfflineLifecycleEventResultV4, {
        status: 'review_pending';
      }>['reason'],
      archiveStatus: body.archiveStatus,
      workEventId: command.workEvent.id,
      receiptId: command.receipt.id,
      deviceSequence: command.deviceSequence,
    };
  }
  if (
    !hasExactKeys(body, [
      'decision',
      'deviceSequence',
      'archiveStatus',
      'idempotentRetry',
      'receiptId',
      'status',
      'workEventId',
    ])
  ) return { status: 'permanent_failure', reason: 'invalid_response' };
  const decision = parseDecision(body.decision);
  return decision === null
    ? { status: 'permanent_failure', reason: 'invalid_response' }
    : {
        status: 'synchronized',
        archiveStatus: body.archiveStatus,
        idempotentRetry: body.idempotentRetry,
        decision,
        workEventId: command.workEvent.id,
        receiptId: command.receipt.id,
        deviceSequence: command.deviceSequence,
      };
}

function parsePendingResult(
  body: Record<string, unknown>,
): Extract<OfflineLifecycleEventResultV4, { status: 'pending' }> | null {
  const hasRetryAfter = Object.hasOwn(body, 'retryAfterSeconds');
  if (
    !hasExactKeys(body, hasRetryAfter
      ? ['reason', 'retryAfterSeconds', 'status']
      : ['reason', 'status'])
    || body.status !== 'pending'
    || typeof body.reason !== 'string'
    || !pendingReasons.has(body.reason as never)
    || (
      hasRetryAfter
      && !isValidRetryAfterSeconds(body.retryAfterSeconds)
    )
  ) return null;
  return {
    status: 'pending',
    reason: body.reason as Extract<OfflineLifecycleEventResultV4, {
      status: 'pending';
    }>['reason'],
    ...(hasRetryAfter ? { retryAfterSeconds: body.retryAfterSeconds as number } : {}),
  };
}

function parseConflictResult(
  body: Record<string, unknown>,
): Extract<OfflineLifecycleEventResultV4, { status: 'conflict' }> | null {
  return hasExactKeys(body, ['reason', 'status'])
    && body.status === 'conflict'
    && typeof body.reason === 'string'
    && conflictReasons.has(body.reason as never)
    ? {
        status: 'conflict',
        reason: body.reason as Extract<OfflineLifecycleEventResultV4, {
          status: 'conflict';
        }>['reason'],
      }
    : null;
}

function parseReconciliationRecordV2(value: unknown): OfflineReconciliationRecordV2 | null {
  if (
    !isObject(value)
    || !hasExactKeys(value, [
      'deviceSequence',
      'archiveStatus',
      'receiptId',
      'result',
      'workEventId',
    ])
    || !isCanonicalOfflineUuid(value.workEventId)
    || !isCanonicalOfflineUuid(value.receiptId)
    || !Number.isSafeInteger(value.deviceSequence)
    || Number(value.deviceSequence) < 1
    || !isObject(value.result)
  ) return null;
  if (value.archiveStatus !== 'offsite_archived' && value.archiveStatus !== 'archive_pending') return null;
  if (
    value.result.status === 'synchronized'
    && hasExactKeys(value.result, ['decision', 'status'])
  ) {
    const decision = parseDecision(value.result.decision);
    return decision === null ? null : {
      workEventId: value.workEventId,
      receiptId: value.receiptId,
      deviceSequence: value.deviceSequence as number,
      archiveStatus: value.archiveStatus,
      result: { status: 'synchronized', decision },
    };
  }
  if (
    value.result.status === 'review_pending'
    && hasExactKeys(value.result, ['reason', 'status'])
    && typeof value.result.reason === 'string'
    && reviewReasons.has(value.result.reason as never)
  ) {
    return {
      workEventId: value.workEventId,
      receiptId: value.receiptId,
      deviceSequence: value.deviceSequence as number,
      archiveStatus: value.archiveStatus,
      result: {
        status: 'review_pending',
        reason: value.result.reason as Extract<OfflineReconciliationRecordV2['result'], {
          status: 'review_pending';
        }>['reason'],
      },
    };
  }
  return null;
}

function parseDecision(value: unknown): OfflineCanonicalDecision | null {
  if (!isObject(value) || typeof value.status !== 'string') return null;
  if (
    (value.status === 'time_entry_started' || value.status === 'time_entry_stopped')
    && hasExactKeys(value, ['status', 'timeEntryId'])
    && isCanonicalOfflineUuid(value.timeEntryId)
  ) return { status: value.status, timeEntryId: value.timeEntryId };
  if ((value.status === 'break_started' || value.status === 'break_stopped')
    && hasExactKeys(value, ['breakIntervalId', 'status', 'timeEntryId'])
    && isCanonicalOfflineUuid(value.breakIntervalId)
    && isCanonicalOfflineUuid(value.timeEntryId)) {
    return { status: value.status, timeEntryId: value.timeEntryId,
      breakIntervalId: value.breakIntervalId };
  }
  if (
    value.status === 'duplicate_scan_ignored'
    && hasExactKeys(value, ['previousWorkEventId', 'status'])
    && isCanonicalOfflineUuid(value.previousWorkEventId)
  ) return { status: value.status, previousWorkEventId: value.previousWorkEventId };
  if (
    value.status === 'active_entry_for_other_target_rejected'
    && hasExactKeys(value, ['activeTimeEntryId', 'status'])
    && isCanonicalOfflineUuid(value.activeTimeEntryId)
  ) return { status: value.status, activeTimeEntryId: value.activeTimeEntryId };
  if (value.status === 'break_without_active_time_entry_rejected'
    && hasExactKeys(value, ['status'])) return { status: value.status };
  if (value.status === 'work_trigger_during_break_rejected'
    && hasExactKeys(value, ['activeBreakIntervalId', 'activeTimeEntryId', 'status'])
    && isCanonicalOfflineUuid(value.activeBreakIntervalId)
    && isCanonicalOfflineUuid(value.activeTimeEntryId)) {
    return { status: value.status, activeTimeEntryId: value.activeTimeEntryId,
      activeBreakIntervalId: value.activeBreakIntervalId };
  }
  if (
    value.status === 'escalation_required'
    && hasExactKeys(value, ['reason', 'status'])
    && typeof value.reason === 'string'
    && escalationReasons.has(value.reason as BusinessEngineEscalationReason)
  ) return { status: value.status, reason: value.reason };
  return null;
}

function isSystemHttpFailure(statusCode: number): boolean {
  return statusCode >= 300 && statusCode < 500
    && ![400,409,422,426,429].includes(statusCode);
}

function transportFailure(
  response: Exclude<AuthenticatedHttpResult, { status: 'response' }>,
): (
  | { readonly status: 'authority_rejected' }
  | { readonly status: 'unavailable'; readonly retryAfterSeconds?: number }
) {
  if (response.status === 'authority_rejected') return response;
  return {
    status: 'unavailable',
    ...(response.status === 'transient_failure' && response.retryAfterSeconds !== undefined
      ? { retryAfterSeconds: response.retryAfterSeconds }
      : {}),
  };
}

function sameRetryAfter(
  body: number | undefined,
  header: number | undefined,
): boolean {
  return body === header;
}
