import { SunSetupSessions, sunKeysConfigured, type SetupResult } from '@taptime/backend-schema';
import { isCaptureProofReviewReason, BRANDING_MAX_BYTES, BRANDING_ERRORS } from '@taptime/core';
import { SUN_LIFECYCLE_PATH, WORK_MODE_ACCEPT } from '@taptime/mobile-work-contract';
import {validateManualLifecycleRequestV2, isBackfillTimeRequestV2} from '@taptime/mobile-work-contract';
import {MONTH_CLOSE_RESPONSE_BYTES,isMonthCloseRequest, isSelfTimeChangesRequest, validateTimeRecordCorrectionRequestV3, validateTimeRecordCorrectionRequestV2, parseRestoreReviewRequestV2} from '@taptime/time-review-contract';
import { isRestoreEvidenceCommandV1, isSunCaptureEvidence } from '@taptime/offline-sync-contract';
import { isStoredPersonnelNumber, isWorkWageType } from '@taptime/administration-contract';
import { RECOVERY_REVIEW_MAXIMUM_RESPONSE_BYTES, RECOVERY_LIFECYCLE_ACCEPT, parseRestoreReviewRequest, parseReviewDaysRequest, REVIEW_DAYS_MAXIMUM_BYTES } from '@taptime/time-review-contract';
import { isLockScreenCapability, isLockScreenCapabilityRequest, isLockScreenActionRequest, isLockScreenCapabilityResult, isLockScreenActionResult,
  LOCK_SCREEN_V2_ACCEPT, isLockScreenCapabilityResultV2, isLockScreenActionResultV2 } from '@taptime/mobile-work-contract';
import { parseArchiveRequest, type ArchiveKind } from '@taptime/mobile-work-contract';
import { MANAGED_PEOPLE_ACCEPT_V7, MANAGED_PEOPLE_ACCEPT_V6, parseSearchRequest, type SearchKind, type SearchReader } from '@taptime/mobile-work-contract';
import { isTargetAssignmentChangeRequest, isStrictAssignmentRequest, ASSIGNMENT_REVIEW_ACCEPT, parseTargetAssignmentQuery, parseQuotaAlertsQuery } from '@taptime/mobile-work-contract';
import { isIsoTimestamp } from '@taptime/core';
import {isInspectTagRequest,isRemoveNfcTagRequest} from '@taptime/mobile-work-contract';
import {isManageCustomerRequest, isManageCustomerRequestV2} from '@taptime/mobile-work-contract';
import { APP_VERSION_HEADER, APP_UPDATE_MESSAGE, MOBILE_SESSION_V2, MOBILE_SESSION_V3, MOBILE_SESSION_V4, MOBILE_SESSION_V5, WEB_SESSION_V3, parseAppVersion } from '@taptime/mobile-work-contract';
import minimumAppBuilds from './minimumAppBuilds.json';
import { SUN_OFFLINE_LIFECYCLE_PATH, isOfflineSequenceSkipCommand } from '@taptime/offline-sync-contract';
import {isVoidTimeRequest,isVoidedTimeQuery} from '@taptime/mobile-work-contract';
import { isCustomerHoursRequest, isSetCustomerQuotaRequest, isSetCustomerQuotaRequestV2 } from '@taptime/mobile-work-contract';
import { isOrganizationPausedError } from '@taptime/backend-identity';
import { isBackfillTargetQueryRequest, isAdministrationStopRequest, TIME_CALENDAR_ACCEPT_V2, TIME_CALENDAR_ACCEPT, TIME_DETAILS_ACCEPT, TIME_DETAILS_ACCEPT_V3, isBackfillTimeRequest, isCommentTimeRequest } from '@taptime/mobile-work-contract';
import { OPERATOR_SUN_HEALTH_ACCEPT, OPERATOR_ADMIN_SIGN_IN_ACCEPT, OPERATOR_USAGE_ACCEPT, OPERATOR_BRANDING_ACCEPT, OPERATOR_WORK_MODE_ACCEPT, OPERATOR_PACKAGE_ACCEPT, OPERATOR_NAMED_ADMIN_ACCEPT } from './OperatorCoordinator.js';
import { MANAGED_PEOPLE_ACCEPT_V5, isManagedActiveSummaryRequestV5, MANAGED_PEOPLE_ACCEPT_V4, MANAGED_PEOPLE_ACCEPT_V3, MANAGED_PEOPLE_ACCEPT_V2, isManagedPersonTimeRequest, isManagedActiveSummaryRequest } from '@taptime/administration-contract/managed-people';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { TextDecoder } from 'node:util';
import {
  CustomerId,
  GeneralWorkTargetId,
  MembershipId,
  NfcAssignmentId,
  NfcTagId,
  OrganizationId,
  ProjectId,
  TimeEntryId,
  WorkEventId,
  createNfcPayload,
  isSunProof,
  createTimestamp,
  customerAssignmentTarget,
  generalWorkTarget,
  projectWorkTarget,
} from '@taptime/core';
import type { AccountInvitationFailure } from '@taptime/backend-administration';
import type { LifecycleIngestionCommand } from '@taptime/backend-lifecycle';
import {
  validateManualBreakLifecycleRequest,
  validateManualLifecycleRequest,
  validateMobileOwnTimeQueryRequest,
  validateMobileWorkTargetQueryRequest,
  validateProjectCreateRequest,
  validateProjectDeactivateRequest,
} from '@taptime/mobile-work-contract';
import { validateMonthlyExportRequest, validateTimeEntryExportRequest, TIME_ENTRY_EXPORT_DEADLINE_MILLISECONDS } from '@taptime/time-entry-export-contract';
import { pipeline } from 'node:stream/promises';
import {
  serializeAdministrationSetupProjectionV1,
  serializeAdministrationSetupProjectionV2,
  type AdministrationSetupNfcTag,
} from '@taptime/administration-contract/setup-projection';
import {
  validateMobileReviewStateRequest,
  validateReviewAdjudicationRequest,
  validateReviewItemQueryRequest,
  validateTimeRecordCorrectionRequest,
  validateTimeRecordQueryRequest,
} from '@taptime/time-review-contract';
import {
  OFFLINE_LEASE_PAGE_MAXIMUM_ITEMS,
  OFFLINE_LEASE_PAGE_RESPONSE_MAXIMUM_BYTES,
  OFFLINE_PROVENANCE_VERSION,
  OFFLINE_RECONCILIATION_MAXIMUM_EVENT_IDS,
  OFFLINE_REQUEST_MAXIMUM_BYTES,
  OFFLINE_RESPONSE_MAXIMUM_BYTES,
  isCanonicalOfflineUuid,
  isOfflineAsciiCursor,
  isOfflineBase64Url32Bytes,
  isOfflineIsoTimestamp,
  isPositiveSafeInteger,
  isOfflineLifecycleEventCommandV2,
  isOfflineLifecycleEventCommandV3, isOfflineLifecycleEventCommandV4, isRestoreEvidenceCommandV2,
  isValidRetryAfterSeconds,
  type OfflineCaptureLeaseIssueCommand,
  type OfflineCaptureLeasePageCommand,
  type OfflineLifecycleEventCommand,
  type OfflineLifecycleEventCommandV2,
  type OfflineLifecycleEventCommandV3,
  type OfflineLifecycleEventResult,
  type OfflineLifecycleEventResultV4,
  type OfflineReconciliationCommand,
  type OfflineReconciliationResult,
  type OfflineReconciliationResultV2,
} from '@taptime/offline-sync-contract';
import type {
  BackendApiDependencies,
  BackendApiDiagnostic,
  BackendApiDiagnosticSink,
  BackendApiRoute,
} from './types.js';
import {
  RequestRateLimiter,
  type RequestRateLimitScope,
} from './RequestRateLimiter.js';

// Shared registration for dispatch and request protection. Health alone bypasses the API budget.
export const BACKEND_HTTP_ROUTES = Object.freeze({
  '/health': 'health',
  '/v1/lock-screen/capability': 'lock_screen_capability',
  '/v1/lock-screen/action': 'lock_screen_action',
  '/v2/customers/hours/query': 'customer_hours_page',
  '/v2/customers/hours/detail': 'customer_hours_detail',
  '/v3/customers/hours/detail': 'customer_hours_detail_v3',
  '/v1/customers/hours/person-days': 'customer_person_days',
  '/v1/administration/strict-assignments/query': 'admin_strict_assignments_query',
  '/v1/administration/strict-assignments/change': 'admin_strict_assignments_change',
  '/v1/administration/target-assignments/change': 'admin_target_assignment_change',
  '/v1/administration/target-assignments/query': 'admin_target_assignment_query',
  '/v2/customers/quota-alerts/query': 'customer_quota_alerts',
  '/v2/mobile/work-targets/query': 'mobile_work_targets_v2',
  '/v3/administration/setup-projection': 'admin_setup_projection_v3',
  '/v3/administration/employee-memberships-projection': 'admin_employee_memberships_projection_v3',
  '/v4/administration/employee-memberships-projection': 'admin_employee_memberships_projection_v4',
  '/v2/administration/time-records/backfill-targets/query': 'admin_time_backfill_targets_v2',
  '/v2/administration/projects/query': 'admin_project_query_v2',

  '/v1/lifecycle-events/offline/skip': 'offline_sequence_skip',
  '/v2/administration/review-days/query': 'admin_review_days_query_v2',
  '/v5/administration/review-items/query': 'admin_review_item_query_v5',
  '/v2/administration/restore-reviews/resolve': 'admin_restore_review_resolution_v2',
  '/v1/administration/restore-reviews/resolve': 'admin_restore_review_resolution',
  '/v1/administration/month-close/query': 'admin_month_close_query',
  '/v1/administration/month-close': 'admin_month_close',
  '/v1/administration/self-time-changes/query': 'admin_self_time_changes',
  '/v1/administration/review-days/query': 'admin_review_days_query',
  '/v4/administration/review-items/query': 'admin_review_item_query_v4',
  '/v3/administration/review-items/query': 'admin_review_item_query_v3',
  '/v1/administration/employee-account-invitations/resend': 'admin_resend_employee_account_invitation',
  '/v1/operator/session': 'operator_session',
  '/v1/operator/overview': 'operator_overview',
  '/v1/operator/organizations/create': 'operator_create',
  '/v1/branding': 'branding',
  '/v1/operator/organizations/branding': 'operator_branding',
  '/v1/operator/organizations/work-mode': 'operator_work_mode',
  '/v1/operator/organizations/administrator-invitation/resend': 'operator_administrator_resend',
  '/v1/operator/organizations/package': 'operator_package',
  '/v1/operator/organizations/status': 'operator_status',
  '/v1/operator/audit': 'operator_audit',
  '/v1/operator/health': 'operator_health',
  '/v1/time-records/stop': 'administration_stop',
  '/v2/time-records/backfill': 'time_backfill_v2',
  '/v1/time-records/backfill': 'time_backfill',
  '/v1/time-records/comment': 'time_comment',
  '/v1/time-records/void': 'time_void',
  '/v1/time-records/voided/query': 'time_voided_query',
  '/v5/time-entries/export': 'time_entry_export_v5',
  '/v6/time-entries/export': 'time_entry_export_v6',
  '/v7/time-entries/export': 'time_entry_export_v7',
  '/v4/time-entries/export': 'time_entry_export_v4',
  '/v1/customers/hours/query': 'customer_hours',
  '/v1/administration/nfc-tags/sun/start': 'admin_sun_start',
  '/v1/administration/nfc-tags/sun/step': 'admin_sun_step',
  '/v1/administration/nfc-tags/inspect':'admin_tag_inspect',
  '/v2/administration/nfc-tags/inspect':'admin_tag_inspect_v2',
  '/v3/administration/nfc-tags/inspect':'admin_tag_inspect_v3',
  '/v1/administration/nfc-tags/remove':'admin_tag_remove',
  '/v1/administration/nfc-tags/reuse':'admin_tag_reuse',
  '/v1/administration/customers/manage': 'admin_customer_manage',
  '/v2/administration/customers/manage': 'admin_customer_manage_v2',
  '/v1/administration/customers/quota': 'admin_customer_quota',
  '/v2/administration/customers/quota': 'admin_customer_quota_v2',
  '/v1/mobile/own-time/query': 'mobile_own_time',
  '/v1/mobile/work-targets/query': 'mobile_work_targets',
  '/v2/lifecycle-events/manual': 'manual_lifecycle_v2',
  '/v1/lifecycle-events/manual': 'manual_lifecycle',
  '/v1/lifecycle-events/manual-break': 'manual_break_lifecycle',
  '/v1/administration/projects/query': 'admin_project_query',
  '/v1/administration/projects/create': 'admin_project_create',
  '/v1/administration/projects/deactivate': 'admin_project_deactivate',
  '/v1/administration/locations/query': 'admin_assignable_locations',
  '/v1/administration/location-setup/query': 'admin_location_setup_projection',
  '/v1/administration/location-setup/mutate': 'admin_location_setup_mutation',
  '/v1/administration/time-records/backfill-targets/query': 'admin_time_backfill_targets',
  '/v1/administration/time-records/query': 'admin_time_record_query',
  '/v2/administration/time-records/query': 'admin_time_record_query_v2',
  '/v3/administration/time-records/correct': 'admin_time_record_correction_v3',
  '/v2/administration/time-records/correct': 'admin_time_record_correction_v2',
  '/v1/administration/time-records/correct': 'admin_time_record_correction',
  '/v1/administration/review-items/query': 'admin_review_item_query',
  '/v2/administration/review-items/query': 'admin_review_item_query_v2',
  '/v1/administration/review-items/adjudicate': 'admin_review_adjudication',
  '/v1/offline-review-state/query': 'offline_review_state',
  '/v1/administration/time-entries/export': 'admin_time_entry_export',
  '/v2/time-entries/export': 'time_entry_export_v2',
  '/v3/time-entries/export': 'time_entry_export_v3',
  '/v1/administration/employee-account-invitations': 'admin_create_employee_account_invitation',
  '/v1/administration/employee-invitations': 'admin_create_employee_invitation',
  '/v1/administration/employee-memberships-projection': 'admin_employee_memberships_projection',
  '/v1/administration/archive/people': 'admin_archive_people',
  '/v1/administration/archive/targets': 'admin_archive_targets',
  '/v1/administration/archive/status': 'admin_archive_status',
  '/v2/administration/managed-active-summary': 'admin_managed_active_summary_v2',
  '/v2/administration/managed-person-time': 'admin_managed_person_time_v2',
  '/v1/administration/managed-person-time': 'admin_managed_person_time',
  '/v1/administration/managed-active-summary': 'admin_managed_active_summary',
  '/v2/administration/employee-memberships-projection': 'admin_employee_memberships_projection_v2',
  '/v1/administration/memberships/revoke': 'admin_revoke_membership',
  '/v1/administration/memberships/change-role': 'admin_change_membership_role',
  '/v1/administration/memberships/payroll': 'admin_personnel_query',
  '/v1/administration/memberships/personnel-number': 'admin_personnel_change',
  '/v1/administration/payroll/query': 'admin_payroll_query',
  '/v1/administration/payroll/work-wage-type': 'admin_wage_change',
  '/v1/administration/memberships/rename': 'admin_rename_membership',
  '/v1/administration/memberships/name': 'admin_read_membership_name',
  '/v1/auth/password-reset/audit': 'auth_password_reset_audit',
  '/v1/employee-enrollment/redeem': 'employee_enrollment_redeem',
  '/v1/administration/customers': 'admin_create_customer',
  '/v1/administration/nfc-tags/provision': 'admin_provision_nfc_tag',
  '/v1/administration/nfc-tags/provision-break': 'admin_provision_break_nfc_tag',
  '/v1/administration/nfc-tags/reassign': 'admin_reassign_nfc_tag',
  '/v1/administration/setup-projection': 'admin_setup_projection',
  '/v2/administration/setup-projection': 'admin_setup_projection_v2',
  '/v1/restore-recovery/reviews': 'restore_reviews',
  '/v1/restore-recovery': 'restore_recovery',
  '/v2/restore-recovery/evidence': 'restore_evidence_v2',
  '/v1/restore-recovery/evidence': 'restore_evidence',
  '/v1/session': 'session',
  '/v2/session': 'session_v2',
  '/v1/scan-context/resolve': 'scan_context',
  '/v2/scan-context/resolve': 'scan_context_v2',
  '/v3/scan-context/resolve': 'scan_context_v3',
  [SUN_LIFECYCLE_PATH]: 'lifecycle_v2',
  '/v1/lifecycle-events': 'lifecycle',
  '/v1/lifecycle-events/deferred': 'deferred_lifecycle',
  '/v1/offline-capture-leases': 'offline_capture_lease',
  '/v1/offline-capture-leases/page': 'offline_capture_lease_page',
  '/v2/offline-capture-leases': 'offline_capture_lease_v2',
  '/v2/offline-capture-leases/page': 'offline_capture_lease_page_v2',
  '/v3/offline-capture-leases': 'offline_capture_lease_v3',
  '/v3/offline-capture-leases/page': 'offline_capture_lease_page_v3',
  '/v1/lifecycle-events/offline': 'offline_lifecycle',
  '/v2/lifecycle-events/offline': 'offline_lifecycle_v2',
  '/v3/lifecycle-events/offline': 'offline_lifecycle_v3',
  [SUN_OFFLINE_LIFECYCLE_PATH]: 'offline_lifecycle_v6',
  '/v5/lifecycle-events/offline': 'offline_lifecycle_v5',
  '/v4/lifecycle-events/offline': 'offline_lifecycle_v4',
  '/v1/lifecycle-events/reconcile': 'offline_reconciliation',
  '/v2/lifecycle-events/reconcile': 'offline_reconciliation_v2',
} as const satisfies Readonly<Record<string, BackendApiRoute>>);

const routesByPath: ReadonlyMap<string, Route> = new Map(Object.entries(BACKEND_HTTP_ROUTES));
// Keep unknown paths in registered API versions bounded too, without a version allowlist.
const apiVersionPrefixes = [...new Set(Object.keys(BACKEND_HTTP_ROUTES).flatMap((path) => {
  const prefix = /^\/v\d+(?=\/|$)/.exec(path)?.[0];
  return prefix === undefined ? [] : [prefix];
}))];
const EXPECTED_MEMBERSHIP_HEADER = 'x-taptime-expected-membership-id';
const TRUSTED_PROXY_SECRET_HEADER = 'x-taptime-proxy-secret';
const MAX_AUTHORIZATION_LENGTH = 4_096;
const MAX_BODY_BYTES = OFFLINE_REQUEST_MAXIMUM_BYTES;
const MAX_HEADER_BYTES = 8_192;
const MAX_HEADER_COUNT = 64;
const MAX_SCAN_PAYLOAD_BYTES = 1_024;
const TIME_REVIEW_READ_RESPONSE_MAXIMUM_BYTES = 256 * 1024;
const DEFAULT_OPERATION_TIMEOUT_MILLISECONDS = 10_000;
const HEALTH_CHECK_TIMEOUT_MILLISECONDS = 2_000;
const compactJwtPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const canonicalUuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type ErrorCode =
  | 'sun_version_unknown' | 'sun_not_configured'
  | 'location_required'
  | 'operator_not_configured'
  | 'organization_paused'
  | 'mfa_required'
  | 'identity_unavailable'
  | AccountInvitationFailure
  | 'assignment_conflict'
  | 'assignment_in_use'
  | 'assignment_target_unavailable'
  | 'command_id_conflict'
  | 'conflict'
  | 'forbidden'
  | 'enrollment_unavailable'
  | 'export_limit_exceeded'
  | 'export_schema_incompatible'
  | 'invalid_request'
  | 'outside_window' | 'overlap' | 'review_open'
  | 'reason_required'
  | 'invalid_interval'
  | 'invalid_evidence'
  | 'method_not_allowed'
  | 'not_found'
  | 'not_adjustable'
  | 'project_in_use'
  | 'project_unavailable'
  | 'rate_limited'
  | 'service_unavailable'
  | 'invitation_created_token_unavailable'
  | 'invitation_limit_reached'
  | 'already_departed' | 'running_time_active' | 'running_time_too_long' | 'stop_awaiting_archive' | 'after_departure'
  | 'last_administrator'
  | 'home_work_conflict'
  | 'location_in_use'
  | 'location_unavailable'
  | 'management_role_required'
  | 'membership_unavailable'
  | 'setup_incomplete'
  | 'location_scope_forbidden'
  | 'self_revocation_forbidden'
  | 'target_unavailable'
  | 'tag_payload_already_registered'
  | 'personnel_number_conflict'
  | 'stale_row_version'
  | 'unauthorized';

type Route = BackendApiRoute;

export interface BackendHttpServerOptions {
  readonly operatorHost?: string;
  readonly clientAddressMode?:
    | { readonly mode: 'direct' }
    | { readonly mode: 'trusted_proxy'; readonly sharedSecret: string };
  readonly onDiagnostic?: BackendApiDiagnosticSink;
  readonly operationTimeoutMilliseconds?: number;
  readonly rateLimitClock?: () => number;
  readonly onServerError?: (route: Route) => void;
}

type ClientAddressResolver = (request: IncomingMessage) => string | null;

export function createBackendHttpServer(
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions = {},
): Server {
  const timeoutMilliseconds = validateTimeout(
    options.operationTimeoutMilliseconds ?? DEFAULT_OPERATION_TIMEOUT_MILLISECONDS,
  );
  const clientAddress = createClientAddressResolver(
    options.clientAddressMode ?? { mode: 'direct' },
  );
  const sunSessions = new SunSetupSessions();
  const rateLimiter = new RequestRateLimiter(options.rateLimitClock);
  const server = createServer({ maxHeaderSize: MAX_HEADER_BYTES }, (request, response) => {
    const correlationId = randomUUID();
    applyResponseHeaders(response, correlationId);
    const route = requestRoute(request.url);
    if (route && route !== 'health' && options.onServerError) {
      response.once('finish', () => {
        if (Math.floor(response.statusCode / 100) === 5) {
          try { options.onServerError?.(route); } catch { /* Logging is non-authoritative. */ }
        }
      });
    }
    void handleRequest(
      request,
      response,
      dependencies,
      options,
      timeoutMilliseconds,
      correlationId,
      clientAddress,
      rateLimiter,
      sunSessions,
    )
      .catch((error: unknown) => {
        if (isOrganizationPausedError(error)) {
          request.resume(); respondError(response, 403, 'organization_paused'); return;
        }
        const route = requestRoute(request.url);
        const code = diagnosticCodeForRoute(route);
        if (code !== null) {
          emitDiagnostic(options.onDiagnostic, { code, route: route ?? undefined, correlationId });
        }
        if (!response.writableEnded && !response.destroyed) {
          respondError(response, 503, 'service_unavailable');
        }
      });
  });
  server.maxHeadersCount = MAX_HEADER_COUNT;
  server.headersTimeout = 5_000;
  server.requestTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  server.once('close', () => rateLimiter.close());
  server.on('clientError', (_error, socket) => {
    if (!socket.writable) {
      return;
    }
    const correlationId = randomUUID();
    socket.end(
      'HTTP/1.1 400 Bad Request\r\n'
      + 'Connection: close\r\n'
      + 'Cache-Control: no-store\r\n'
      + 'Content-Type: application/json; charset=utf-8\r\n'
      + `X-Request-Id: ${correlationId}\r\n`
      + 'X-Content-Type-Options: nosniff\r\n'
      + '\r\n'
      + JSON.stringify({ error: { code: 'invalid_request' } }),
    );
  });
  return server;
}

function rateLimited(request: IncomingMessage, response: ServerResponse, seconds: number): void {
  request.resume();
  response.setHeader('Retry-After', String(seconds));
  respondError(response, 429, 'rate_limited');
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  timeoutMilliseconds: number,
  correlationId: string,
  resolveClientAddress: ClientAddressResolver,
  rateLimiter: RequestRateLimiter,
  sunSessions: SunSetupSessions,
): Promise<void> {
  // A missing header is an installed pre-T-096 app, retained for compatibility.
  // Version metadata is never authentication or tenant authority.
  const appHeaders = rawHeaderValues(request, APP_VERSION_HEADER.toLowerCase());
  const appRoute = requestRoute(request.url);
  if (appRoute !== null && appRoute !== 'health' && !appRoute.startsWith('operator_') && appHeaders.length > 0) {
    const version = appHeaders.length === 1 ? parseAppVersion(appHeaders[0]!) : null;
    if (version === null || version.build < minimumAppBuilds[version.platform]) {
      request.resume();
      respondJson(response, 426, {error:{code:'app_update_required',message:APP_UPDATE_MESSAGE}});
      return;
    }
  }
  const rateLimitScope = requestRateLimitScope(request.url);
  const requiresClientAddress = rateLimitScope !== null || requestRoute(request.url) === 'health';
  const clientAddress = requiresClientAddress ? resolveClientAddress(request) : null;
  if (requiresClientAddress && clientAddress === null) {
    request.resume();
    respondError(response, 400, 'invalid_request');
    return;
  }
  let releaseAnonymous: (() => void) | undefined;
  if (rateLimitScope !== null) {
    if (clientAddress === null) {
      request.resume();
      respondError(response, 400, 'invalid_request');
      return;
    }
    const shared = rateLimiter.take('shared_address', clientAddress);
    if (!shared.allowed) return rateLimited(request, response, shared.retryAfterSeconds);
    const anonymous = rateLimiter.reserveAnonymous(clientAddress);
    if (!anonymous.allowed) return rateLimited(request, response, anonymous.retryAfterSeconds);
    releaseAnonymous = anonymous.verified;
    if (rateLimitScope !== 'general_api') {
      const strict = rateLimiter.take(rateLimitScope, clientAddress);
      if (!strict.allowed) return rateLimited(request, response, strict.retryAfterSeconds);
    }
  }

  const route = requestRoute(request.url);
  if (route === null) {
    request.resume();
    respondError(response, 404, 'not_found');
    return;
  }
  if (route.startsWith('operator_')) {
    const hosts = rawHeaderValues(request,'x-forwarded-host');
    if (hosts.length !== 1 || hosts[0] !== (options.operatorHost ?? 'betreiber.tb-infra.de')) {
      request.resume(); respondError(response,404,'not_found'); return;
    }
    if (!dependencies.operator) { request.resume(); respondError(response,503,'operator_not_configured'); return; }
  }
  options = optionsWithDiagnosticRoute(options, route);

  const expectedMethod = route === 'health' || route === 'operator_session' || route === 'session' || route === 'session_v2' || route === 'branding' || route === 'restore_recovery' || route === 'restore_reviews'
    ? 'GET'
    : 'POST';
  if (request.method !== expectedMethod) {
    request.resume();
    response.setHeader('Allow', expectedMethod);
    respondError(response, 405, 'method_not_allowed');
    return;
  }

  if (request.rawHeaders.length / 2 > MAX_HEADER_COUNT || hasForbiddenSharedHeader(request)) {
    request.resume();
    respondError(response, 400, 'invalid_request');
    return;
  }
  if (
    (
      isAdministrationRoute(route)
      || route === 'employee_enrollment_redeem'
      || isOfflineRoute(route)
      || route === 'manual_lifecycle' || route === 'manual_lifecycle_v2'
      || route === 'manual_break_lifecycle'
      || route === 'lock_screen_capability'
      || route === 'lock_screen_action'
      || route === 'administration_stop'
      || route === 'time_backfill' || route === 'time_backfill_v2'
      || route === 'time_comment'
      || route === 'time_void'
      || route === 'time_voided_query'
      || route === 'customer_hours_detail' || route === 'customer_hours_detail_v3'
      || route === 'customer_person_days'
      || route === 'customer_hours_page'
      || route === 'customer_quota_alerts'
      || route === 'customer_hours'
      || route === 'mobile_own_time'
      || route === 'mobile_work_targets_v2'
      || route === 'mobile_work_targets'
    )
    && rawHeaderValues(request, EXPECTED_MEMBERSHIP_HEADER).length > 0
  ) {
    request.resume();
    respondError(response, 400, 'invalid_request');
    return;
  }

  const bodyLimit = route === 'operator_branding' ? BRANDING_MAX_BYTES : MAX_BODY_BYTES;
  if (expectedMethod === 'GET' && requestHasBody(request)) {
    request.resume();
    respondError(response, 400, 'invalid_request');
    return;
  }
  if (expectedMethod === 'POST' && !hasValidJsonBodyHeaders(request, bodyLimit)) {
    response.setHeader('Connection', 'close');
    request.resume();
    respondError(response, 400, 'invalid_request');
    return;
  }

  if (route === 'health') {
    await handleHealth(response, dependencies);
    return;
  }

  const accessToken = bearerToken(request, route === 'lock_screen_action');
  if (accessToken === null) {
    request.resume();
    respondError(response, 401, 'unauthorized');
    return;
  }

  // The lock-screen capability is not a JWT. Its authority stays in the transaction.
  if (route !== 'lock_screen_action' && dependencies.authentication) {
    const identity = await dependencies.authentication.verifyAccessToken(accessToken);
    if (!identity) {
      request.resume();
      respondError(response, 401, 'unauthorized');
      return;
    }
    releaseAnonymous?.();
    const account = rateLimiter.take('account', JSON.stringify([identity.issuer, identity.subject]));
    if (!account.allowed) return rateLimited(request, response, account.retryAfterSeconds);
    // Keep the pause check before dispatch, including on legacy routes.
    if (!route.startsWith('operator_')) await dependencies.authentication.checkTenantAccess(identity);
  }

  if (route === 'operator_session') {
    const result = await dependencies.operator!.execute(accessToken,'session',{});
    respondOperatorResult(response,result); return;
  }
  if (route === 'branding') {
    const resolved = await withTimeout(dependencies.sessionAuthority.resolve(accessToken), timeoutMilliseconds);
    if (resolved.status === 'rejected') { respondError(response,401,'unauthorized'); return; }
    if (!dependencies.brandingReader) { respondError(response,503,'service_unavailable'); return; }
    const brand = await withTimeout(dependencies.brandingReader(resolved.session),timeoutMilliseconds);
    if (!brand) { respondError(response,403,'forbidden'); return; }
    const etag = '"' + createHash('sha256').update(JSON.stringify(brand)).digest('base64url') + '"';
    response.setHeader('ETag',etag);
    response.setHeader('Vary','Authorization');
    response.setHeader('Cache-Control','private, no-cache');
    const matching = request.headers['if-none-match']?.split(',').map(value => value.trim().replace(/^W\//,''));
    if (matching?.includes(etag) || matching?.includes('*')) { response.writeHead(304); response.end(); return; }
    respondJson(response,200,brand,BRANDING_MAX_BYTES);
    return;
  }
  if (route === 'restore_recovery' || route === 'restore_reviews') {
    const resolution = await withTimeout(dependencies.sessionAuthority.resolve(accessToken), timeoutMilliseconds);
    if (resolution.status === 'rejected') { respondError(response, 401, 'unauthorized'); return; }
    const reader = route === 'restore_reviews' ? dependencies.restoreReviewsReader : dependencies.restoreRecoveryReader;
    if (!reader) { respondError(response, 503, 'service_unavailable'); return; }
    const state = await withTimeout<unknown>(reader(resolution.session), timeoutMilliseconds);
    respondJson(response, 200, state);
    return;
  }
  if (route === 'session') {
    await handleSession(
      response,
      accessToken,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
      mobileSessionTypes.find(type => type === request.headers.accept),
    );
    return;
  }
  if (route === 'session_v2') {
    await handleAdministrationSession(
      response,
      accessToken,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds, request.headers.accept === WEB_SESSION_V3,
    );
    return;
  }

  const expectedMembershipId = route === 'lifecycle' || route === 'lifecycle_v2' || route === 'deferred_lifecycle'
    ? expectedMembershipHeader(request, route === 'deferred_lifecycle')
    : undefined;
  if (expectedMembershipId === null) {
    request.resume();
    respondError(response, 400, 'invalid_request');
    return;
  }

  let body: unknown;
  try {
    body = parseJson(await readBoundedBody(request, bodyLimit));
  } catch {
    if (!response.destroyed) {
      response.setHeader('Connection', 'close');
      respondError(response, 400, 'invalid_request');
    }
    return;
  }

  if (route === 'lock_screen_capability' || route === 'lock_screen_action') {
    const version = request.headers.accept === LOCK_SCREEN_V2_ACCEPT ? 'lock-screen-action.v2' : undefined;
    response.setHeader('Vary', 'Accept');
    if (route === 'lock_screen_action' && !isLockScreenCapability(accessToken)) {
      respondError(response, 401, 'unauthorized'); return;
    }
    if (!dependencies.lockScreen) { respondError(response, 503, 'service_unavailable'); return; }
    if (route === 'lock_screen_capability') {
      if (!isLockScreenCapabilityRequest(body)) { respondError(response, 400, 'invalid_request'); return; }
      const result = await withTimeout(version ? dependencies.lockScreen.issue(accessToken, body, version)
        : dependencies.lockScreen.issue(accessToken, body), timeoutMilliseconds);
      if (!(version ? isLockScreenCapabilityResultV2(result) : isLockScreenCapabilityResult(result))) throw new Error('Invalid lock screen response');
      if (result.status === 'unauthorized') respondError(response, 401, 'unauthorized');
      else respondJson(response, 200, result);
    } else {
      if (!isLockScreenActionRequest(body)) { respondError(response, 400, 'invalid_request'); return; }
      const result = await withTimeout(version ? dependencies.lockScreen.perform(accessToken, body, version)
        : dependencies.lockScreen.perform(accessToken, body), timeoutMilliseconds);
      if (!(version ? isLockScreenActionResultV2(result) : isLockScreenActionResult(result))) throw new Error('Invalid lock screen response');
      if (result.status === 'unauthorized') respondError(response, 401, 'unauthorized');
      else if (result.status === 'command_id_conflict') respondError(response, 409, 'command_id_conflict');
      else if (result.status === 'rate_limited') {
        response.setHeader('Retry-After', String(result.retryAfterSeconds)); respondError(response, 429, 'rate_limited');
      } else respondJson(response, 200, result);
    }
    return;
  }

  if (route.startsWith('operator_')) {
    response.setHeader('Vary','Accept');
    const accept = request.headers.accept ?? '';
    const adminSignIn = route === 'operator_overview' && accept === OPERATOR_ADMIN_SIGN_IN_ACCEPT;
    const monthlyUsage = adminSignIn || (route === 'operator_overview' && accept === OPERATOR_USAGE_ACCEPT);
    const branding = monthlyUsage || accept === OPERATOR_BRANDING_ACCEPT;
    const workMode = branding || accept === OPERATOR_WORK_MODE_ACCEPT;
    const namedAdmin = workMode || accept === OPERATOR_NAMED_ADMIN_ACCEPT;
    const result = await dependencies.operator!.execute(accessToken,route.slice(9) as import('./OperatorCoordinator.js').OperatorAction,
      body,namedAdmin || accept === OPERATOR_PACKAGE_ACCEPT,namedAdmin,...(adminSignIn ? [true,true,true,true] as const : monthlyUsage ? [true,true,true] as const : branding ? [true,true] as const : workMode ? [true] as const : []));
    const largeProjection = branding && (route === 'operator_audit' || route === 'operator_overview');
    const projection = route === 'operator_health' && accept === OPERATOR_SUN_HEALTH_ACCEPT
      && result.status === 'succeeded' ? { ...result, sun_keys_configured: sunKeysConfigured() } : result;
    respondOperatorResult(response,projection,largeProjection ? BRANDING_MAX_BYTES : undefined); return;
  }

  if (route === 'administration_stop') {
    if (!isAdministrationStopRequest(body)) { respondError(response,400,'invalid_request'); return; }
    try {
      if (!dependencies.administrationStop) { respondError(response,503,'service_unavailable'); return; }
      const result=await withTimeout(dependencies.administrationStop.execute(accessToken,body),timeoutMilliseconds);
      respondJson(response,result.status==='committed'?200:result.status==='authority_rejected'?403
        :result.status==='unavailable'?503:result.status==='conflict'||result.status==='command_id_conflict'?409:422,result);
    } catch (error) {
      if (isOrganizationPausedError(error)) { respondError(response,403,'organization_paused'); return; }
      respondError(response,503,'service_unavailable');
    }
    return;
  }
  if (route === 'time_void' || route === 'time_voided_query') {
    if (!(route==='time_void'?isVoidTimeRequest(body):isVoidedTimeQuery(body))) {respondError(response,400,'invalid_request');return;}
    try {
      if(!dependencies.timeVoid){respondError(response,503,'service_unavailable');return;}
      const result=await withTimeout<import('@taptime/mobile-work-contract').VoidTimeResult|import('@taptime/mobile-work-contract').VoidedTimeResponse>(route==='time_void'?dependencies.timeVoid.void(accessToken,body):dependencies.timeVoid.query(accessToken,body),timeoutMilliseconds);
      respondJson(response,result.status==='committed'||result.status==='ready'?200:
        result.status==='forbidden'||result.status==='authority_rejected'?403:result.status==='unavailable'?503:
        result.status==='already_voided'||result.status==='command_id_conflict'?409:422,result);
    }catch(error){if(isOrganizationPausedError(error)){respondError(response,403,'organization_paused');return;}respondError(response,503,'service_unavailable');}
    return;
  }
  if (route === 'time_backfill' || route === 'time_backfill_v2' || route === 'time_comment') {
    if (!(route==='time_backfill_v2' ? isBackfillTimeRequestV2(body) : route==='time_backfill' ? isBackfillTimeRequest(body) : isCommentTimeRequest(body))) {
      respondError(response,400,'invalid_request'); return;
    }
    try {
      if (!dependencies.timeSupplement) { respondError(response,503,'service_unavailable'); return; }
      const result=await withTimeout(dependencies.timeSupplement.execute(accessToken,route==='time_comment'?'comment':'backfill',body,...(route==='time_backfill_v2' ? [true] as const : [])),timeoutMilliseconds);
      respondJson(response,result.status==='committed'?200:result.status==='authority_rejected'?403:result.status==='unavailable'?503:422,result);
    } catch (error) {
      if (isOrganizationPausedError(error)) { respondError(response,403,'organization_paused'); return; }
      respondError(response,503,'service_unavailable');
    }
    return;
  }
  if (route === 'admin_sun_start' || route === 'admin_sun_step') {
    const required = ['expectedMembershipId', 'nfcTagId', 'uid'];
    if (route === 'admin_sun_step') required.push('sessionId', 'round', 'responses');
    if (!isRecord(body) || !hasExactKeys(body, required) || !isCanonicalUuid(body.expectedMembershipId)
      || !isCanonicalUuid(body.nfcTagId) || typeof body.uid !== 'string' || body.uid.length !== 14
      || /[^0-9A-F]/.test(body.uid)) {
      respondError(response, 400, 'invalid_request');
      return;
    }
    const next = route === 'admin_sun_step' ? parseSunStep(body) : undefined;
    if (next === null) { respondError(response, 400, 'invalid_request'); return; }
    if (!dependencies.administration.sunSetupRound) { respondError(response, 503, 'service_unavailable'); return; }
    const {uid, nfcTagId} = body;
    type CardReply = Exclude<SetupResult, {status: 'verified'}>;
    const result = await withTimeout(dependencies.administration.sunSetupRound<CardReply>({
      accessToken, expectedMembershipId: MembershipId(body.expectedMembershipId), uid, nfcTagId,
      deadlineEpochMilliseconds: Date.now() + timeoutMilliseconds,
      takeBudget: id => rateLimiter.take('general_api', 'membership:' + id),
      advance: (organizationId, membershipId) => {
        const binding = {organizationId, membershipId, nfcTagId, uid};
        const result = next ? sunSessions.next(binding, next.sessionId, next.round, next.responses) : sunSessions.start(binding);
        return result.status === 'verified' ? {counter: result.counter} : {reply: result};
      },
    }), timeoutMilliseconds);
    switch (result.status) {
      case 'succeeded': case 'commands': respondJson(response, 200, result); return;
      case 'rate_limited':
        response.setHeader('Retry-After', String(result.retryAfterSeconds));
        respondError(response, 429, 'rate_limited'); return;
      case 'unauthorized': respondError(response, 401, 'unauthorized'); return;
      case 'forbidden': respondError(response, 403, 'forbidden'); return;
      case 'session_unavailable': case 'card_not_supported': respondJson(response, 409, {error: {code: result.status}}); return;
      case 'sun_not_configured': respondJson(response, 503, {error: {code: result.status}}); return;
      default: return result satisfies never;
    }
  }
  if(route==='admin_tag_inspect'||route==='admin_tag_inspect_v2'||route==='admin_tag_inspect_v3'){
    if(!isInspectTagRequest(body)){respondError(response,400,'invalid_request');return;}
    try {
      const command = { ...body, accessToken };
      const inspection = route === 'admin_tag_inspect_v3' ? dependencies.administration.inspectTagV3?.(command)
        : route === 'admin_tag_inspect_v2' ? dependencies.administration.inspectTagV2?.(command)
        : dependencies.administration.inspectTag?.(command);
      if (!inspection) { respondError(response, 503, 'service_unavailable'); return; }
      const result = await withTimeout<Awaited<typeof inspection>>(inspection, timeoutMilliseconds);
      respondJson(response,result.status==='succeeded'?200:result.status==='forbidden'?403:result.status==='unauthorized'?401:503,result);
    }catch(error){if(isOrganizationPausedError(error)){respondError(response,403,'organization_paused');return;}respondError(response,503,'service_unavailable');}
    return;
  }
  if(route==='admin_tag_remove'){
    if(!isRemoveNfcTagRequest(body)){respondError(response,400,'invalid_request');return;}
    if(!dependencies.administration.removeTag){respondError(response,503,'service_unavailable');return;}
    try{
      const result=await withTimeout(dependencies.administration.removeTag({...body,accessToken}),timeoutMilliseconds);
      respondJson(response,result.status==='succeeded'?200:result.status==='forbidden'?403:result.status==='unauthorized'?401:
        result.status==='invalid_request'?400:result.status==='unavailable'?503:409,result);
    }catch(error){if(isOrganizationPausedError(error)){respondError(response,403,'organization_paused');return;}respondError(response,503,'service_unavailable');}
    return;
  }
  if(route==='admin_tag_reuse'){
    const parsed=parseProvisionNfcTagBody(body)??parseProvisionBreakNfcTagBody(body);
    if(parsed===null){respondError(response,400,'invalid_request');return;}
    if(!dependencies.administration.reuseTag){respondError(response,503,'service_unavailable');return;}
    try{
      const result=await withTimeout(dependencies.administration.reuseTag({...parsed,accessToken}),timeoutMilliseconds);
      respondJson(response,result.status==='succeeded'?200:result.status==='forbidden'?403:result.status==='unauthorized'?401:409,result);
    }catch(error){if(isOrganizationPausedError(error)){respondError(response,403,'organization_paused');return;}respondError(response,503,'service_unavailable');}
    return;
  }
  if (route === 'admin_customer_manage' || route === 'admin_customer_manage_v2') {
    const valid = route === 'admin_customer_manage_v2' ? isManageCustomerRequestV2 : isManageCustomerRequest;
    if(!valid(body)){respondError(response,400,'invalid_request');return;}
    if(!dependencies.administration.manageCustomer){respondError(response,503,'service_unavailable');return;}
    try {
      const result=await withTimeout(dependencies.administration.manageCustomer({...body,accessToken}),timeoutMilliseconds);
      respondJson(response,result.status==='succeeded'?200:result.status==='forbidden'?403:result.status==='unauthorized'?401:
        result.status==='invalid_request'?400:result.status==='unavailable'?503:409,result);
    }catch(error){if(isOrganizationPausedError(error)){respondError(response,403,'organization_paused');return;}respondError(response,503,'service_unavailable');}
    return;
  }
  if (route === 'admin_customer_quota' || route === 'admin_customer_quota_v2') {
    const valid = route === 'admin_customer_quota_v2' ? isSetCustomerQuotaRequestV2 : isSetCustomerQuotaRequest;
    if (!valid(body)) {respondError(response,400,'invalid_request');return;}
    if (!dependencies.administration.setCustomerQuota) {respondError(response,503,'service_unavailable');return;}
    try {
      const result=await withTimeout(dependencies.administration.setCustomerQuota({...body,accessToken}),timeoutMilliseconds);
      respondJson(response,result.status==='succeeded'?200:result.status==='command_id_conflict'||result.status==='stale'?409:result.status==='forbidden'?403:result.status==='unauthorized'?401:result.status==='invalid_request'?400:503,result);
    } catch(error) {
      if(isOrganizationPausedError(error)){respondError(response,403,'organization_paused');return;}
      respondError(response,503,'service_unavailable');
    }
    return;
  }
  if (route === 'admin_strict_assignments_query' || route === 'admin_strict_assignments_change') {
    if (!isStrictAssignmentRequest(body, route === 'admin_strict_assignments_change')) {
      respondError(response, 400, 'invalid_request'); return;
    }
    if (!dependencies.administration.strictAssignments) { respondError(response, 503, 'service_unavailable'); return; }
    const result = await withTimeout(dependencies.administration.strictAssignments(accessToken, body), timeoutMilliseconds);
    if (result.status === 'succeeded' || result.status === 'devices_outdated') {
      respondJson(response, result.status === 'devices_outdated' ? 409 : 200, { enabled: result.enabled, unassignedCount: result.unassignedCount, updateRequiredCount: result.updateRequiredCount });
    } else {
      respondError(response, result.status === 'forbidden' ? 403 : result.status === 'unauthorized' ? 401
        : result.status === 'invalid_request' ? 400 : 409, result.status);
    }
    return;
  }
  if (route === 'admin_target_assignment_change') {
    if (!isTargetAssignmentChangeRequest(body)) { respondError(response, 400, 'invalid_request'); return; }
    if (!dependencies.administration.changeTargetAssignment) { respondError(response, 503, 'service_unavailable'); return; }
    const result = await withTimeout(dependencies.administration.changeTargetAssignment({ ...body, accessToken }), timeoutMilliseconds);
    respondJson(response, result.status === 'succeeded' ? 200 : result.status === 'forbidden' ? 403 : result.status === 'unauthorized' ? 401
      : result.status === 'invalid_request' ? 400 : result.status === 'unavailable' ? 503 : 409, result);
    return;
  }
  if (route === 'admin_target_assignment_query' || route === 'customer_quota_alerts') {
    let result;
    if (route === 'admin_target_assignment_query') {
      const parsed = parseTargetAssignmentQuery(body);
      if (!parsed) { respondError(response, 400, 'invalid_request'); return; }
      if (!dependencies.administration.queryTargetAssignments) { respondError(response, 503, 'service_unavailable'); return; }
      result = await withTimeout(dependencies.administration.queryTargetAssignments({ accessToken, request: parsed }), timeoutMilliseconds);
    } else {
      const parsed = parseQuotaAlertsQuery(body);
      if (!parsed) { respondError(response, 400, 'invalid_request'); return; }
      if (!dependencies.mobileWorkReader?.queryQuotaAlerts) { respondError(response, 503, 'service_unavailable'); return; }
      result = await withTimeout(dependencies.mobileWorkReader.queryQuotaAlerts({ accessToken, request: parsed }), timeoutMilliseconds);
    }
    if (result.status === 'succeeded') respondJson(response, 200, result.response);
    else respondError(response, result.status === 'invalid_request' ? 400 : result.status === 'unauthorized' ? 401
      : result.status === 'forbidden' ? 403 : 503, result.status === 'unavailable' ? 'service_unavailable' : result.status);
    return;
  }
  const archiveKind: ArchiveKind | undefined = route === 'admin_archive_people' ? 'people'
    : route === 'admin_archive_targets' ? 'targets' : route === 'admin_archive_status' ? 'status'
    : route === 'admin_managed_active_summary_v2' ? 'managed_people' : route === 'admin_managed_person_time_v2' ? 'person_time' : undefined;
  if (archiveKind) {
    const parsed = parseArchiveRequest(archiveKind, body);
    if (!parsed) { respondError(response, 400, 'invalid_request'); return; }
    const reader = dependencies.employeeEnrollment;
    if (!reader.queryArchive) { respondError(response, 503, 'service_unavailable'); return; }
    response.setHeader('Vary','Accept');
    const result = await withTimeout(reader.queryArchive(archiveKind, { accessToken, request: parsed,
      ...(archiveKind === 'managed_people' && request.headers.accept === MANAGED_PEOPLE_ACCEPT_V7 ? {includeMonthlyUsage:true} : {}),
      ...(archiveKind === 'person_time' && request.headers.accept === WORK_MODE_ACCEPT ? {includeWorkMode:true} : {}) }), timeoutMilliseconds);
    if (result.status === 'succeeded') respondJson(response, 200, result.response, archiveKind === 'status' ? 32 * 1024 : archiveKind === 'person_time' ? TIME_REVIEW_READ_RESPONSE_MAXIMUM_BYTES : undefined);
    else respondError(response, result.status === 'invalid_request' ? 400 : result.status === 'unauthorized' ? 401 : 403, result.status);
    return;
  }
  const searchRead = async <K extends SearchKind>(kind: K, reader: { querySearch?: SearchReader<K>['querySearch'] } | undefined) => {
    const parsed = parseSearchRequest(kind, body);
    if (!parsed || (route === 'admin_employee_memberships_projection_v3' && isRecord(body) && Object.hasOwn(body, 'active'))) { respondError(response, 400, 'invalid_request'); return; }
    if (!reader?.querySearch) { respondError(response, 503, 'service_unavailable'); return; }
    // Rejections are fixed codes. The shared exception handler logs only route and
    // correlation ID; request bodies, SQL messages and search terms never enter it.
    const result = await withTimeout(reader.querySearch(kind, { accessToken, request: parsed,
      ...(route === 'customer_hours_detail_v3' ? {includeCustomerVersion:true} : {}),
      ...((kind === 'customer_person_days' || kind === 'customer_detail') && request.headers.accept === WORK_MODE_ACCEPT ? {includeWorkMode:true} : {}) }), timeoutMilliseconds);
    if (result.status === 'succeeded') {
      // The installed App's v3 parser rejects additional fields. Only v4 exposes sign-ins.
      const value = route === 'admin_employee_memberships_projection_v3' && 'employeeMemberships' in result.response
        ? { ...result.response, employeeMemberships: result.response.employeeMemberships.map(({ firstSignedInAt: _first, lastSignedInAt: _last, ...membership }) => membership) }
        : result.response;
      respondJson(response, 200, value); return;
    }
    if (result.status === 'invalid_request') respondError(response, 400, 'invalid_request');
    else if (result.status === 'unauthorized') respondError(response, 401, 'unauthorized');
    else if (result.status === 'not_found') respondError(response, 404, 'not_found');
    else if (result.status === 'location_scope_forbidden') respondError(response, 403, 'location_scope_forbidden');
    else if (result.status === 'unavailable') respondError(response, 503, 'service_unavailable');
    else respondError(response, 403, 'forbidden');
  };
  if (route === 'customer_hours_page') { await searchRead('customer_hours', dependencies.mobileWorkReader); return; }
  if (route === 'customer_person_days') { response.setHeader('Vary','Accept'); await searchRead('customer_person_days', dependencies.mobileWorkReader); return; }
  if (route === 'customer_hours_detail' || route === 'customer_hours_detail_v3') { response.setHeader('Vary','Accept'); await searchRead('customer_detail', dependencies.mobileWorkReader); return; }
  if (route === 'mobile_work_targets_v2') { await searchRead('work_targets', dependencies.mobileWorkReader); return; }
  if (route === 'admin_project_query_v2') { await searchRead('projects', dependencies.projectAdministration); return; }
  if (route === 'admin_time_backfill_targets_v2') { await searchRead('backfill_targets', dependencies.timeReview); return; }
  if (route === 'admin_employee_memberships_projection_v3' || route === 'admin_employee_memberships_projection_v4') { await searchRead('memberships', dependencies.employeeEnrollment); return; }
  if (route === 'admin_setup_projection_v3') {
    await searchRead(isRecord(body) && body.kind === 'nfc_tags' ? 'setup_tags' : 'setup_customers', dependencies.administration); return;
  }
  if (route === 'admin_managed_active_summary' && request.headers.accept === MANAGED_PEOPLE_ACCEPT_V6) {
    response.setHeader('Vary', 'Accept');
    await searchRead('managed_people', dependencies.employeeEnrollment); return;
  }
  if (route === 'customer_hours') {
    if (!isCustomerHoursRequest(body)) { respondError(response,400,'invalid_request'); return; }
    const reader=dependencies.mobileWorkReader;
    if (!reader?.queryCustomerHours) { respondError(response,503,'service_unavailable'); return; }
    try {
      respondMobileReadResult(response,await withTimeout(reader.queryCustomerHours({accessToken,request:body}),timeoutMilliseconds));
    } catch (error) {
      if (isOrganizationPausedError(error)) { respondError(response,403,'organization_paused'); return; }
      emitDiagnostic(options.onDiagnostic,{code:'mobile_work_failed',correlationId});
      respondError(response,503,'service_unavailable');
    }
    return;
  }
  if (route === 'mobile_own_time') {
    response.setHeader('Vary','Accept');
    await handleMobileOwnTime(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds, acceptsTimeDetails(request.headers.accept) || request.headers.accept === TIME_CALENDAR_ACCEPT || request.headers.accept === TIME_CALENDAR_ACCEPT_V2 || request.headers.accept === WORK_MODE_ACCEPT,
      request.headers.accept === TIME_CALENDAR_ACCEPT || request.headers.accept === TIME_CALENDAR_ACCEPT_V2 || request.headers.accept === WORK_MODE_ACCEPT, request.headers.accept === TIME_CALENDAR_ACCEPT_V2 || request.headers.accept === WORK_MODE_ACCEPT, request.headers.accept === WORK_MODE_ACCEPT);
    return;
  }
  if (route === 'mobile_work_targets') {
    await handleMobileWorkTargets(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds);
    return;
  }
  if (route === 'manual_lifecycle' || route === 'manual_lifecycle_v2') {
    await handleManualLifecycle(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds, acceptsTimeDetails(request.headers.accept), (acceptsLocationDecisions(request.headers.accept) || request.headers.accept === RECOVERY_LIFECYCLE_ACCEPT), request.headers.accept === RECOVERY_LIFECYCLE_ACCEPT, route === 'manual_lifecycle_v2');
    return;
  }
  if (route === 'manual_break_lifecycle') {
    await handleManualBreakLifecycle(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds, acceptsTimeDetails(request.headers.accept), (acceptsLocationDecisions(request.headers.accept) || request.headers.accept === RECOVERY_LIFECYCLE_ACCEPT), request.headers.accept === RECOVERY_LIFECYCLE_ACCEPT);
    return;
  }
  if (route === 'admin_project_query') {
    await handleProjectQuery(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds);
    return;
  }
  if (route === 'admin_project_create') {
    await handleProjectCreate(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds);
    return;
  }
  if (route === 'admin_project_deactivate') {
    await handleProjectDeactivate(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds);
    return;
  }
  if (route === 'admin_assignable_locations') {
    await handleAssignableLocations(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds);
    return;
  }
  if (route === 'admin_location_setup_projection') {
    await handleLocationSetupProjection(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds);
    return;
  }
  if (route === 'admin_location_setup_mutation') {
    await handleLocationSetupMutation(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds);
    return;
  }

  if (route === 'admin_create_customer') {
    await handleCreateCustomer(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
    );
    return;
  }
  if (route === 'admin_resend_employee_account_invitation') {
    if (!isRecord(body) || !hasExactKeys(body,['commandId','expectedMembershipId','targetMembershipId'])
      || !isCanonicalUuid(body.commandId) || !isCanonicalUuid(body.expectedMembershipId) || !isCanonicalUuid(body.targetMembershipId)) {
      respondError(response,400,'invalid_request'); return;
    }
    const result = await dependencies.employeeEnrollment.resendAccountInvitation?.({accessToken,
      commandId:body.commandId,expectedMembershipId:MembershipId(body.expectedMembershipId),targetMembershipId:body.targetMembershipId},
      {deadlineEpochMilliseconds:Date.now()+timeoutMilliseconds-500}) ?? {status:'account_creation_not_configured'};
    if (result.status==='succeeded' || result.status==='invitation_already_accepted') respondJson(response,200,result);
    else respondJson(response,result.status==='forbidden'?403:result.status==='unauthorized'?401:
      result.status==='invalid_request'?400:result.status==='invitation_rate_limited'?429:503,{error:{code:result.status}});
    return;
  }
  if (route === 'admin_create_employee_account_invitation') {
    if (!isRecord(body) || !hasExactKeys(body, ['commandId', 'displayName', 'email', 'expectedMembershipId', 'locationId'])
      || !isCanonicalUuid(body.commandId) || !isCanonicalUuid(body.expectedMembershipId)
      || typeof body.displayName !== 'string' || typeof body.email !== 'string'
      || (body.locationId !== null && !isCanonicalUuid(body.locationId))) {
      respondError(response, 400, 'invalid_request'); return;
    }
    const result = await dependencies.employeeEnrollment.createAccountInvitation?.({
      accessToken, commandId: body.commandId, expectedMembershipId: MembershipId(body.expectedMembershipId),
      displayName: body.displayName, email: body.email, locationId: body.locationId as string | null,
    }, { deadlineEpochMilliseconds: Date.now() + timeoutMilliseconds - 500 })
      ?? { status: 'account_creation_not_configured' as const };
    switch (result.status) {
      case 'succeeded': case 'succeeded_existing_account': respondJson(response, 200, result); return;
      case 'unauthorized': respondError(response, 401, result.status); return;
      case 'forbidden': respondError(response, 403, result.status); return;
      case 'invalid_email': case 'invalid_request': respondError(response, 400, result.status); return;
      case 'command_id_conflict': case 'email_unavailable': case 'membership_exists': case 'former_membership':
        respondError(response, 409, result.status); return;
      case 'invitation_rate_limited': respondError(response, 429, result.status); return;
      case 'account_creation_not_configured': case 'invitation_delivery_failed':
      case 'invitation_needs_attention': case 'invitation_service_unavailable':
        respondError(response, 503, result.status); return;
      default: return result satisfies never;
    }
  }
  if (route === 'admin_create_employee_invitation') {
    await handleCreateEmployeeInvitation(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
    );
    return;
  }
  if (route === 'admin_employee_memberships_projection') {
    await handleEmployeeMembershipsProjection(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
    );
    return;
  }
  if (route === 'admin_managed_person_time') {
    response.setHeader('Vary','Accept');
    if (!isManagedPersonTimeRequest(body)) { respondError(response, 400, 'invalid_request'); return; }
    await handleAdministrationOperation(response, options, correlationId, timeoutMilliseconds,
      async (deadlineEpochMilliseconds) => {
        const operation = dependencies.employeeEnrollment.readManagedPersonTime;
        if (!operation) throw new Error('Managed time unavailable');
        return operation.call(dependencies.employeeEnrollment, { accessToken, ...body, ...(acceptsTimeDetails(request.headers.accept) || request.headers.accept === TIME_CALENDAR_ACCEPT ? {includeTimeDetails:true} : {}), ...(request.headers.accept === TIME_CALENDAR_ACCEPT ? {includeCalendarBreaks:true} : {}) }, { deadlineEpochMilliseconds });
      }, result => result.value, acceptsTimeDetails(request.headers.accept) || request.headers.accept === TIME_CALENDAR_ACCEPT ? TIME_REVIEW_READ_RESPONSE_MAXIMUM_BYTES : undefined);
    return;
  }
  if (route === 'admin_managed_active_summary') {
    response.setHeader('Vary','Accept');
    if ((!isManagedActiveSummaryRequest(body) && !isManagedActiveSummaryRequestV5(body))
      || (request.headers.accept === MANAGED_PEOPLE_ACCEPT_V5) !== ('fromInclusive' in body)) { respondError(response, 400, 'invalid_request'); return; }
    await handleAdministrationOperation(response, options, correlationId, timeoutMilliseconds,
      async (deadlineEpochMilliseconds) => {
        const operation = dependencies.employeeEnrollment.readManagedActiveSummary;
        if (!operation) throw new Error('Managed summary unavailable');
        return operation.call(dependencies.employeeEnrollment, { accessToken, ...body, ...(request.headers.accept === MANAGED_PEOPLE_ACCEPT_V5 ? {includeSelectedMonth:true,includeMonthHours:true,includePackageUsage:true} : request.headers.accept === MANAGED_PEOPLE_ACCEPT_V4 ? {includeMonthHours:true,includePackageUsage:true} : request.headers.accept === MANAGED_PEOPLE_ACCEPT_V3 ? {includeMonthHours:true} : request.headers.accept === MANAGED_PEOPLE_ACCEPT_V2 ? {includeDeparted:true} : {}) }, { deadlineEpochMilliseconds });
      }, result => result.value);
    return;
  }
  if (route === 'admin_employee_memberships_projection_v2') {
    await handleEmployeeMembershipsProjectionV2(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
    );
    return;
  }
  if (route === 'admin_revoke_membership') {
    await handleMembershipMutation(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
      'revoke',
    );
    return;
  }
  if (route === 'admin_personnel_query') {
    if (!isRecord(body) || !hasExactKeys(body, ['expectedMembershipId','targetMembershipId'])
      || !isCanonicalUuid(body.expectedMembershipId) || !isCanonicalUuid(body.targetMembershipId)) {
      respondError(response,400,'invalid_request'); return;
    }
    const command = { accessToken, expectedMembershipId: MembershipId(body.expectedMembershipId), targetMembershipId: MembershipId(body.targetMembershipId) };
    await handleAdministrationOperation(response,options,correlationId,timeoutMilliseconds,
      deadlineEpochMilliseconds => dependencies.employeeEnrollment.readMembershipPayroll!(command,{deadlineEpochMilliseconds}), result => result);
    return;
  }
  if (route === 'admin_payroll_query') {
    const validation = validateMonthlyExportRequest(body);
    if (validation.status !== 'valid') { respondError(response,400,'invalid_request'); return; }
    const { expectedMembershipId, fromInclusive, toExclusive } = validation.request;
    await handleAdministrationOperation(response,options,correlationId,timeoutMilliseconds,
      deadlineEpochMilliseconds => dependencies.employeeEnrollment.readPayrollSettings!({accessToken,
        expectedMembershipId: MembershipId(expectedMembershipId),fromInclusive,toExclusive},{deadlineEpochMilliseconds}), result => result);
    return;
  }
  if (route === 'admin_personnel_change' || route === 'admin_wage_change') {
    const personal = route === 'admin_personnel_change';
    const fields = personal ? ['targetMembershipId','personnelNumber'] : ['workWageType'];
    // Only the stored receipt can distinguish a pre-084 retry from a new command.
    if (!isRecord(body) || !hasExactKeys(body,['expectedMembershipId','commandId','expectedRowVersion',...fields])
      || !isCanonicalUuid(body.expectedMembershipId) || !isCanonicalUuid(body.commandId)
      || !Number.isSafeInteger(body.expectedRowVersion) || (body.expectedRowVersion as number) < 1
      || (personal ? !isCanonicalUuid(body.targetMembershipId) || !isStoredPersonnelNumber(body.personnelNumber) : !isWorkWageType(body.workWageType))) {
      respondError(response,400,'invalid_request'); return;
    }
    const command = { accessToken, expectedMembershipId: MembershipId(body.expectedMembershipId), commandId: body.commandId,
      expectedRowVersion: body.expectedRowVersion as number };
    await handleAdministrationOperation(response,options,correlationId,timeoutMilliseconds,
      deadlineEpochMilliseconds => personal
        ? dependencies.employeeEnrollment.setPersonnelNumber!({...command,targetMembershipId:MembershipId(body.targetMembershipId as string),personnelNumber:body.personnelNumber as string|null},{deadlineEpochMilliseconds})
        : dependencies.employeeEnrollment.setWorkWageType!({...command,workWageType:body.workWageType as string|null},{deadlineEpochMilliseconds}), result => result);
    return;
  }
  if (route === 'admin_read_membership_name') {
    if (!isRecord(body) || !hasExactKeys(body, ['expectedMembershipId', 'targetMembershipId'])
      || !isCanonicalUuid(body.expectedMembershipId) || !isCanonicalUuid(body.targetMembershipId)) {
      respondError(response, 400, 'invalid_request'); return;
    }
    const command = { accessToken, expectedMembershipId: MembershipId(body.expectedMembershipId), targetMembershipId: MembershipId(body.targetMembershipId) };
    await handleAdministrationOperation(response, options, correlationId, timeoutMilliseconds,
      deadlineEpochMilliseconds => dependencies.employeeEnrollment.readMembershipName
        ? dependencies.employeeEnrollment.readMembershipName(command, { deadlineEpochMilliseconds })
        : Promise.resolve({ status: 'invalid_request' as const }),
      result => ({ status: 'succeeded', displayName: result.displayName, rowVersion: result.rowVersion }));
    return;
  }
  if (route === 'admin_rename_membership') {
    await handleMembershipRename(response, accessToken, body, dependencies, options, correlationId, timeoutMilliseconds);
    return;
  }
  if (route === 'admin_change_membership_role') {
    await handleMembershipMutation(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
      'change_role',
    );
    return;
  }
  if (route === 'auth_password_reset_audit') {
    await handlePasswordResetAudit(
      response, accessToken, body, dependencies, options, correlationId, timeoutMilliseconds,
    );
    return;
  }
  if (route === 'employee_enrollment_redeem') {
    await handleEmployeeEnrollmentRedemption(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
    );
    return;
  }
  if (route === 'admin_provision_nfc_tag') {
    await handleProvisionNfcTag(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
    );
    return;
  }
  if (route === 'admin_provision_break_nfc_tag') {
    await handleProvisionBreakNfcTag(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds);
    return;
  }
  if (route === 'admin_reassign_nfc_tag') {
    await handleReassignNfcTag(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
    );
    return;
  }
  if (route === 'admin_setup_projection') {
    await handleSetupProjection(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
      1,
    );
    return;
  }
  if (route === 'admin_setup_projection_v2') {
    await handleSetupProjection(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
      2,
    );
    return;
  }
  if (route === 'admin_time_entry_export') {
    await handleTimeEntryExport(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
    );
    return;
  }
  if (route === 'time_entry_export_v2') {
    await handleTimeEntryExport(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
      2,
    );
    return;
  }
  if (route === 'time_entry_export_v6' || route === 'time_entry_export_v7') {
    await handleTimeEntryExport(response,accessToken,body,dependencies,options,correlationId,timeoutMilliseconds,route === 'time_entry_export_v6' ? 6 : 7); return;
  }
  if (route === 'time_entry_export_v5') {
    await handleTimeEntryExport(response,accessToken,body,dependencies,options,correlationId,timeoutMilliseconds,5); return;
  }
  if (route === 'time_entry_export_v4') {
    await handleTimeEntryExport(response,accessToken,body,dependencies,options,correlationId,timeoutMilliseconds,4); return;
  }
  if (route === 'time_entry_export_v3') {
    await handleTimeEntryExport(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
      3,
    );
    return;
  }
  if (route === 'admin_time_backfill_targets') {
    if(!isBackfillTargetQueryRequest(body)) {respondError(response,400,'invalid_request');return;}
    if(!dependencies.timeReview.queryBackfillTargets) {respondError(response,503,'service_unavailable');return;}
    await handleTimeReviewRead(response,options,correlationId,timeoutMilliseconds,
      deadlineEpochMilliseconds=>dependencies.timeReview.queryBackfillTargets!(
        {accessToken,request:body},{deadlineEpochMilliseconds}));
    return;
  }
  if (route === 'admin_time_record_query') {
    await handleTimeRecordQuery(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds);
    return;
  }
  if (route === 'admin_time_record_query_v2') {
    await handleTimeRecordQuery(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds, true, acceptsTimeDetails(request.headers.accept) || request.headers.accept === WORK_MODE_ACCEPT, request.headers.accept === WORK_MODE_ACCEPT);
    return;
  }
  if (route === 'admin_time_record_correction' || route === 'admin_time_record_correction_v2' || route === 'admin_time_record_correction_v3') {
    await handleTimeRecordCorrection(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds, route === 'admin_time_record_correction_v2', route === 'admin_time_record_correction_v3');
    return;
  }
  if (route === 'admin_review_item_query') {
    await handleReviewItemQuery(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds);
    return;
  }
  if (route === 'admin_month_close_query' || route === 'admin_month_close') {
    const close = route === 'admin_month_close';
    if (!isMonthCloseRequest(body,close)) {respondError(response,400,'invalid_request'); return;}
    const operation=dependencies.timeReview.monthClose?.bind(dependencies.timeReview);
    if (!operation) {respondError(response,503,'service_unavailable'); return;}
    await handleTimeReviewRead(response,options,correlationId,timeoutMilliseconds,
      deadlineEpochMilliseconds=>operation({accessToken,request:body},close,{deadlineEpochMilliseconds}),MONTH_CLOSE_RESPONSE_BYTES);
    return;
  }
  if (route === 'admin_self_time_changes') {
    if (!isSelfTimeChangesRequest(body)) {respondError(response,400,'invalid_request'); return;}
    const reader=dependencies.timeReview.querySelfTimeChanges?.bind(dependencies.timeReview);
    if (!reader) {respondError(response,503,'service_unavailable'); return;}
    await handleTimeReviewRead(response,options,correlationId,timeoutMilliseconds,
      deadlineEpochMilliseconds=>reader({accessToken,request:body},{deadlineEpochMilliseconds}));
    return;
  }
  if (route === 'admin_review_days_query' || route === 'admin_review_days_query_v2') {
    if (route === 'admin_review_days_query_v2') response.setHeader('Vary','Accept');
    const input = parseReviewDaysRequest(body);
    if (!input) { respondError(response, 400, 'invalid_request'); return; }
    const reader = (route === 'admin_review_days_query_v2' ? dependencies.timeReview.queryReviewDaysV2 : dependencies.timeReview.queryReviewDays)?.bind(dependencies.timeReview);
    if (!reader) { respondError(response, 503, 'service_unavailable'); return; }
    await handleTimeReviewRead(response, options, correlationId, timeoutMilliseconds,
      deadlineEpochMilliseconds => reader({ accessToken, request: input, ...(route === 'admin_review_days_query_v2' && request.headers.accept === WORK_MODE_ACCEPT ? {includeWorkMode:true} : {}) }, { deadlineEpochMilliseconds }),
      REVIEW_DAYS_MAXIMUM_BYTES);
    return;
  }
  if (route === 'admin_restore_review_resolution' || route === 'admin_restore_review_resolution_v2') {
    const includeWorkMode = route === 'admin_restore_review_resolution_v2';
    const input = (includeWorkMode ? parseRestoreReviewRequestV2 : parseRestoreReviewRequest)(body);
    if (!input) { respondError(response, 400, 'invalid_request'); return; }
    const writer = dependencies.timeReview.resolveRestoreReview?.bind(dependencies.timeReview);
    if (!writer) { respondError(response, 503, 'service_unavailable'); return; }
    await handleTimeReviewWrite(response, options, correlationId, timeoutMilliseconds,
      deadlineEpochMilliseconds => writer({ accessToken, request: input, ...(includeWorkMode ? {includeWorkMode} : {}) }, { deadlineEpochMilliseconds }));
    return;
  }
  if (route === 'admin_review_item_query_v5') {
    const validation = validateReviewItemQueryRequest(body);
    if (validation.status === 'invalid_request') { respondError(response, 400, 'invalid_request'); return; }
    const reader = dependencies.timeReview.queryReviewItemsV5?.bind(dependencies.timeReview);
    if (!reader) { respondError(response, 503, 'service_unavailable'); return; }
    await handleTimeReviewRead(response, options, correlationId, timeoutMilliseconds,
      deadlineEpochMilliseconds => reader({accessToken, request: validation.request}, {deadlineEpochMilliseconds}), RECOVERY_REVIEW_MAXIMUM_RESPONSE_BYTES);
    return;
  }
  if (route === 'admin_review_item_query_v4') {
    await handleReviewItemQuery(response,accessToken,body,dependencies,options,correlationId,timeoutMilliseconds,true,false,true);
    return;
  }
  if (route === 'admin_review_item_query_v3') {
    await handleReviewItemQuery(response,accessToken,body,dependencies,options,correlationId,timeoutMilliseconds,true,true);
    return;
  }
  if (route === 'admin_review_item_query_v2') {
    await handleReviewItemQuery(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds, true);
    return;
  }
  if (route === 'admin_review_adjudication') {
    await handleReviewAdjudication(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds);
    return;
  }
  if (route === 'scan_context' || route === 'scan_context_v2' || route === 'scan_context_v3') {
    await handleScanContext(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
      route,
    );
    return;
  }
  if (route === 'offline_capture_lease') {
    await handleOfflineCaptureLease(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
    );
    return;
  }
  if (route === 'offline_capture_lease_v2') {
    await handleOfflineCaptureLease(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
      2,
    );
    return;
  }
  if (route === 'offline_capture_lease_v3') {
    await handleOfflineCaptureLease(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds, 3);
    return;
  }
  if (route === 'offline_capture_lease_page') {
    await handleOfflineCaptureLeasePage(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
    );
    return;
  }
  if (route === 'offline_capture_lease_page_v2') {
    await handleOfflineCaptureLeasePage(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
      2,
    );
    return;
  }
  if (route === 'offline_capture_lease_page_v3') {
    await handleOfflineCaptureLeasePage(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds, 3);
    return;
  }
  if (route === 'offline_lifecycle') {
    await handleOfflineLifecycle(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds, 1, acceptsTimeDetails(request.headers.accept), acceptsLocationDecisions(request.headers.accept));
    return;
  }
  if (route === 'offline_lifecycle_v2') {
    await handleOfflineLifecycle(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
      2, acceptsTimeDetails(request.headers.accept), acceptsLocationDecisions(request.headers.accept));
    return;
  }
  if (route === 'offline_lifecycle_v3') {
    await handleOfflineLifecycle(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds, 3, acceptsTimeDetails(request.headers.accept), acceptsLocationDecisions(request.headers.accept));
    return;
  }
  if (route === 'restore_evidence' || route === 'restore_evidence_v2') {
    const valid = route === 'restore_evidence' ? isRestoreEvidenceCommandV1 : isRestoreEvidenceCommandV2;
    if (!valid(body)) { respondError(response,400,'invalid_request'); return; }
    if (!dependencies.offlineLifecycleIngestor.recover) { respondError(response,503,'service_unavailable'); return; }
    try {
      const result = await withTimeout(dependencies.offlineLifecycleIngestor.recover({accessToken,command:body}),timeoutMilliseconds);
      respondJson(response,result.status === 'authority_rejected' ? 401 : result.status === 'conflict' ? 409
        : result.status === 'recovery_rejected' ? 422 : 200,
        negotiatedLifecycleResult(response, result));
    } catch (error) {
      if (isOrganizationPausedError(error)) { respondError(response,403,'organization_paused'); return; }
      emitOfflineDiagnostic(options.onDiagnostic,correlationId); respondError(response,503,'service_unavailable');
    }
    return;
  }

  if (route === 'offline_sequence_skip') {
    if (!isOfflineSequenceSkipCommand(body)) { respondError(response,400,'invalid_request'); return; }
    if (!dependencies.offlineLifecycleIngestor.skip) { respondError(response,503,'service_unavailable'); return; }
    try {
      const result=await withTimeout(dependencies.offlineLifecycleIngestor.skip({accessToken,command:body}),timeoutMilliseconds);
      if (result.status==='authority_rejected') respondError(response,401,'unauthorized');
      else respondJson(response,result.status==='reported'?200:409,result);
    } catch(error) {
      if (isOrganizationPausedError(error)) { respondError(response,403,'organization_paused'); return; }
      emitOfflineDiagnostic(options.onDiagnostic,correlationId); respondError(response,503,'service_unavailable');
    }
    return;
  }
  // A connected phone still commits its receipt to the local FIFO first. Keep its sequence,
  // archive acknowledgement and request hash across a lost v2 reply and a later v6 retry.
  if (route === 'lifecycle_v2' && isSunCaptureEvidence(body)) {
    if (expectedMembershipId !== undefined && expectedMembershipId !== body.expectedMembershipId) {
      respondError(response, 400, 'invalid_request');
      return;
    }
    await handleOfflineLifecycle(response, accessToken, body, dependencies, options, correlationId,
      timeoutMilliseconds, 6, acceptsTimeDetails(request.headers.accept), acceptsLocationDecisions(request.headers.accept), true);
    return;
  }
  if (route === 'offline_lifecycle_v4' || route === 'offline_lifecycle_v5' || route === 'offline_lifecycle_v6') {
    await handleOfflineLifecycle(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds, route === 'offline_lifecycle_v6' ? 6 : route === 'offline_lifecycle_v5' ? 5 : 4, acceptsTimeDetails(request.headers.accept), acceptsLocationDecisions(request.headers.accept));
    return;
  }
  if (route === 'offline_reconciliation') {
    await handleOfflineReconciliation(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds, 1, acceptsTimeDetails(request.headers.accept), acceptsLocationDecisions(request.headers.accept));
    return;
  }
  if (route === 'offline_reconciliation_v2') {
    await handleOfflineReconciliation(
      response,
      accessToken,
      body,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds,
      2, acceptsTimeDetails(request.headers.accept), acceptsLocationDecisions(request.headers.accept));
    return;
  }
  if (route === 'offline_review_state') {
    await handleOfflineReviewState(response, accessToken, body, dependencies, options,
      correlationId, timeoutMilliseconds);
    return;
  }
  if (route === 'deferred_lifecycle') {
    if (expectedMembershipId === undefined) {
      respondError(response, 400, 'invalid_request');
      return;
    }
    await handleDeferredLifecycle(
      response,
      accessToken,
      body,
      expectedMembershipId,
      dependencies,
      options,
      correlationId,
      timeoutMilliseconds, request.headers.accept === RECOVERY_LIFECYCLE_ACCEPT);
    return;
  }
  await handleLifecycle(
    response,
    accessToken,
    body,
    expectedMembershipId,
    dependencies,
    options,
    correlationId,
    timeoutMilliseconds, acceptsTimeDetails(request.headers.accept), (acceptsLocationDecisions(request.headers.accept) || request.headers.accept === RECOVERY_LIFECYCLE_ACCEPT), request.headers.accept === RECOVERY_LIFECYCLE_ACCEPT, route === 'lifecycle_v2');
}

async function handleHealth(
  response: ServerResponse,
  dependencies: BackendApiDependencies,
): Promise<void> {
  try {
    if (dependencies.healthCheck === undefined) {
      throw new Error('Database health check is unavailable');
    }
    await withTimeout(dependencies.healthCheck(), HEALTH_CHECK_TIMEOUT_MILLISECONDS);
    respondJson(response, 200, { status: 'ok' });
  } catch {
    respondJson(response, 503, { status: 'degraded' });
  }
}

async function recordSessionSignIn(
  session: { readonly organizationId: string; readonly userId: string; readonly membershipId: string },
  dependencies: BackendApiDependencies, options: BackendHttpServerOptions,
  correlationId: string, timeoutMilliseconds: number,
): Promise<void> {
  try {
    if (dependencies.recordMembershipSignIn) {
      await withTimeout(dependencies.recordMembershipSignIn(session), Math.min(timeoutMilliseconds, 1_500));
    }
  } catch {
    // Display data must never prevent a valid session. No identity, SQL error or
    // sign-in timestamps are included in the diagnostic.
    emitDiagnostic(options.onDiagnostic, { code: 'membership_sign_in_failed', correlationId });
  }
}

const mobileSessionTypes = [MOBILE_SESSION_V2, MOBILE_SESSION_V3, MOBILE_SESSION_V4, MOBILE_SESSION_V5] as const;

async function handleSession(
  response: ServerResponse,
  accessToken: string,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  representation: typeof mobileSessionTypes[number] | undefined,
): Promise<void> {
  try {
    const includeDisplayName = representation === MOBILE_SESSION_V5;
    const resolution = await withTimeout(
      dependencies.sessionAuthority.resolve(accessToken, representation === MOBILE_SESSION_V4 || includeDisplayName, includeDisplayName),
      timeoutMilliseconds,
    );
    if (resolution.status === 'rejected') {
      respondError(response, 401, 'unauthorized');
      return;
    }
    await recordSessionSignIn(resolution.session, dependencies, options, correlationId, timeoutMilliseconds);
    // Installed Mobile clients reject extra JSON fields. Representation opt-in
    // must never be used as authority; the capability always comes from SQL.
    response.setHeader('Vary', 'Accept');
    if (representation !== undefined) {
      response.setHeader('Content-Type', `${representation}; charset=utf-8`);
      respondJson(response, 200, includeDisplayName
        ? { ...resolution.session, displayName: resolution.displayName ?? null }
        : resolution.session);
    } else {
      const { userId, membershipId, organizationId, role } = resolution.session;
      respondJson(response, 200, { userId, membershipId, organizationId, role });
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, {
      code: 'session_resolution_failed',
      correlationId,
    });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleAdministrationSession(
  response: ServerResponse,
  accessToken: string,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number, includeWorkMode: boolean,
): Promise<void> {
  try {
    if (dependencies.administrationSessionAuthority === undefined) {
      throw new Error('Administration session authority is unavailable');
    }
    const resolution = await withTimeout(
      dependencies.administrationSessionAuthority.resolve(accessToken, ...(includeWorkMode ? [true] as const : [])),
      timeoutMilliseconds,
    );
    if (resolution.status === 'rejected') {
      respondError(response, 401, 'unauthorized');
      return;
    }
    await recordSessionSignIn(resolution.session, dependencies, options, correlationId, timeoutMilliseconds);
    response.setHeader('Vary','Accept');
    respondJson(response, 200, resolution.session);
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, {
      code: 'session_resolution_failed',
      correlationId,
    });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleMobileOwnTime(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  includeTimeDetails = false,
  includeCalendarBreaks = false,
  includeActiveCapture = false,
  includeWorkMode = false,
): Promise<void> {
  if (!validateMobileOwnTimeQueryRequest(body)) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  const reader = dependencies.mobileWorkReader;
  if (reader === undefined) {
    respondError(response, 503, 'service_unavailable');
    return;
  }
  try {
    const result = await withTimeout(
      reader.queryOwnTime({ accessToken, request: body, ...(includeTimeDetails ? {includeTimeDetails:true} : {}), ...(includeCalendarBreaks ? {includeCalendarBreaks:true} : {}), ...(includeActiveCapture ? {includeActiveCapture:true} : {}), ...(includeWorkMode ? {includeWorkMode:true} : {}) }),
      timeoutMilliseconds,
    );
    respondMobileReadResult(response, result);
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, { code: 'mobile_work_failed', correlationId });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleMobileWorkTargets(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  if (!validateMobileWorkTargetQueryRequest(body)) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  const reader = dependencies.mobileWorkReader;
  if (reader === undefined) {
    respondError(response, 503, 'service_unavailable');
    return;
  }
  try {
    const result = await withTimeout(
      reader.queryWorkTargets({ accessToken, request: body }),
      timeoutMilliseconds,
    );
    respondMobileReadResult(response, result);
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, { code: 'mobile_work_failed', correlationId });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleManualLifecycle(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  includeTimeDetails = false,
  includeLocationDecisions = false,
  includeRecoveryState = false, includeWorkMode = false,
): Promise<void> {
  response.setHeader('Vary','Accept');
  const validate = includeWorkMode ? validateManualLifecycleRequestV2 : validateManualLifecycleRequest;
  if (!validate(body)) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  const ingestor = dependencies.manualLifecycleIngestor;
  if (ingestor === undefined) {
    respondError(response, 503, 'service_unavailable');
    return;
  }
  const target = body.workEvent.target.targetType === 'customer'
    ? customerAssignmentTarget(CustomerId(body.workEvent.target.targetId))
    : body.workEvent.target.targetType === 'project'
      ? projectWorkTarget(ProjectId(body.workEvent.target.targetId))
      : generalWorkTarget(GeneralWorkTargetId(body.workEvent.target.targetId));
  try {
    const result = await withTimeout(
      ingestor.ingestManual({
        accessToken,
        expectedMembershipId: MembershipId(body.expectedMembershipId),
        workEvent: {
          id: WorkEventId(body.workEvent.id),
          target,
          ...(validateManualLifecycleRequestV2(body) && body.workEvent.workMode ? {workMode: body.workEvent.workMode} : {}),
        },
        receipt: {
          id: body.receipt.id,
          attemptNumber: 1,
        },
      }),
      timeoutMilliseconds,
    );
    switch (result.status) {
      case 'restore_review_required': respondRestoreReviewRequired(response, includeRecoveryState); return;
      case 'synchronized': respondJson(response, 200, negotiatedLifecycleResult(response, result, includeTimeDetails, includeLocationDecisions)); return;
      case 'deferred': respondJson(response, 202, negotiatedLifecycleResult(response, result, includeTimeDetails, includeLocationDecisions)); return;
      case 'conflict': respondJson(response, 409, negotiatedLifecycleResult(response, result, includeTimeDetails, includeLocationDecisions)); return;
      case 'rejected': respondError(response, 401, 'unauthorized'); return;
      default: return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, {
      code: 'lifecycle_ingestion_failed',
      correlationId,
    });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleManualBreakLifecycle(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  includeTimeDetails = false,
  includeLocationDecisions = false,
  includeRecoveryState = false,
): Promise<void> {
  response.setHeader('Vary','Accept');
  if (!validateManualBreakLifecycleRequest(body)) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  const ingestor = dependencies.manualLifecycleIngestor;
  if (ingestor === undefined) {
    respondError(response, 503, 'service_unavailable');
    return;
  }
  try {
    const result = await withTimeout(
      ingestor.ingestManualBreak({
        accessToken,
        expectedMembershipId: MembershipId(body.expectedMembershipId),
        workEvent: {
          id: WorkEventId(body.workEvent.id),
          subject: { type: 'break' },
        },
        receipt: { id: body.receipt.id, attemptNumber: 1 },
      }),
      timeoutMilliseconds,
    );
    switch (result.status) {
      case 'restore_review_required': respondRestoreReviewRequired(response, includeRecoveryState); return;
      case 'synchronized': respondJson(response, 200, negotiatedLifecycleResult(response, result, includeTimeDetails, includeLocationDecisions)); return;
      case 'deferred': respondJson(response, 202, negotiatedLifecycleResult(response, result, includeTimeDetails, includeLocationDecisions)); return;
      case 'conflict': respondJson(response, 409, negotiatedLifecycleResult(response, result, includeTimeDetails, includeLocationDecisions)); return;
      case 'rejected': respondError(response, 401, 'unauthorized'); return;
      default: return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, {
      code: 'lifecycle_ingestion_failed',
      correlationId,
    });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleProjectQuery(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  if (!validateMobileOwnTimeQueryRequest(body)) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  const administration = dependencies.projectAdministration;
  if (administration === undefined) {
    respondError(response, 503, 'service_unavailable');
    return;
  }
  try {
    const result = await withTimeout(
      administration.queryProjects({ accessToken, request: body }),
      timeoutMilliseconds,
    );
    respondMobileReadResult(response, result);
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, { code: 'administration_failed', correlationId });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleProjectCreate(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  if (!validateProjectCreateRequest(body)) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  await handleProjectMutation(
    response,
    options,
    correlationId,
    timeoutMilliseconds,
    dependencies.projectAdministration === undefined
      ? undefined
      : () => dependencies.projectAdministration!.createProject({ accessToken, request: body }),
  );
}

async function handleProjectDeactivate(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  if (!validateProjectDeactivateRequest(body)) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  await handleProjectMutation(
    response,
    options,
    correlationId,
    timeoutMilliseconds,
    dependencies.projectAdministration === undefined
      ? undefined
      : () => dependencies.projectAdministration!.deactivateProject({ accessToken, request: body }),
  );
}

async function handleProjectMutation(
  response: ServerResponse,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  operation: (() => ReturnType<NonNullable<BackendApiDependencies['projectAdministration']>[
    'createProject'
  ]>) | undefined,
): Promise<void> {
  if (operation === undefined) {
    respondError(response, 503, 'service_unavailable');
    return;
  }
  try {
    const result = await withTimeout(operation(), timeoutMilliseconds);
    switch (result.status) {
      case 'succeeded': respondJson(response, 200, result); return;
      case 'invalid_request': respondError(response, 400, 'invalid_request'); return;
      case 'location_required': respondError(response, 400, 'location_required'); return;
      case 'unauthorized': respondError(response, 401, 'unauthorized'); return;
      case 'forbidden': respondError(response, 403, 'forbidden'); return;
      case 'command_id_conflict': respondError(response, 409, 'command_id_conflict'); return;
      case 'project_in_use': respondError(response, 409, 'project_in_use'); return;
      case 'project_unavailable': respondError(response, 404, 'project_unavailable'); return;
      case 'stale_row_version': respondError(response, 409, 'stale_row_version'); return;
      default: return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, { code: 'administration_failed', correlationId });
    respondError(response, 503, 'service_unavailable');
  }
}

function respondMobileReadResult<Response>(
  response: ServerResponse,
  result:
    | { readonly status: 'succeeded'; readonly response: Response }
    | { readonly status: 'unauthorized' | 'forbidden' | 'invalid_request' },
): void {
  switch (result.status) {
    case 'succeeded':
      respondJson(response, 200, result.response, TIME_REVIEW_READ_RESPONSE_MAXIMUM_BYTES);
      return;
    case 'invalid_request': respondError(response, 400, 'invalid_request'); return;
    case 'unauthorized': respondError(response, 401, 'unauthorized'); return;
    case 'forbidden': respondError(response, 403, 'forbidden'); return;
  }
}

async function handleAssignableLocations(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const command = parseLocationPageBody(body);
  if (command === null) { respondError(response, 400, 'invalid_request'); return; }
  try {
    if (dependencies.administrationSessionAuthority === undefined) {
      throw new Error('Administration Session authority is unavailable');
    }
    const session = await withTimeout(
      dependencies.administrationSessionAuthority.resolve(accessToken),
      timeoutMilliseconds,
    );
    if (session.status === 'rejected') { respondError(response, 401, 'unauthorized'); return; }
    if (session.session.membershipId !== command.expectedMembershipId) {
      respondError(response, 403, 'forbidden'); return;
    }
    if (session.session.managementScope.kind === 'locations') {
      const afterId = command.cursor === null ? null : command.cursor.slice('v1:l:'.length);
      const ordered = [...session.session.managementScope.locations]
        .sort((left, right) => left.id.localeCompare(right.id))
        .filter((location) => afterId === null || location.id > afterId);
      const page = ordered.slice(0, command.limit);
      respondJson(response, 200, {
        status: 'succeeded',
        locations: page.map((location) => ({ id: location.id, displayName: location.name })),
        nextCursor: ordered.length > command.limit ? `v1:l:${page.at(-1)!.id}` : null,
      });
      return;
    }
    const operation = dependencies.administration.readAssignableLocations;
    if (operation === undefined) throw new Error('Assignable Location query is unavailable');
    const result = await withTimeout(
      operation.call(dependencies.administration, { accessToken, ...command }, {
        deadlineEpochMilliseconds: Date.now() + timeoutMilliseconds,
      }),
      timeoutMilliseconds,
    );
    switch (result.status) {
      case 'succeeded': respondJson(response, 200, result); return;
      case 'invalid_request': respondError(response, 400, 'invalid_request'); return;
      case 'unauthorized': respondError(response, 401, 'unauthorized'); return;
      case 'forbidden': respondError(response, 403, 'forbidden'); return;
      default: return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, { code: 'administration_failed', correlationId });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleLocationSetupProjection(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const command = parseLocationSetupProjectionBody(body);
  if (command === null) { respondError(response, 400, 'invalid_request'); return; }
  const operation = dependencies.administration.readLocationSetupProjection;
  if (operation === undefined) { respondError(response, 503, 'service_unavailable'); return; }
  await handleAdministrationOperation(
    response, options, correlationId, timeoutMilliseconds,
    (deadlineEpochMilliseconds) => operation.call(
      dependencies.administration,
      { accessToken, ...command },
      { deadlineEpochMilliseconds },
    ),
    (result) => ({
      status: 'succeeded',
      locationsEnabled: result.locationsEnabled,
      kind: result.kind,
      items: result.items,
      nextCursor: result.nextCursor,
    }),
  );
}

async function handleLocationSetupMutation(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const command = parseLocationSetupMutationBody(body);
  if (command === null) { respondError(response, 400, 'invalid_request'); return; }
  const operation = dependencies.administration.mutateLocationSetup;
  if (operation === undefined) { respondError(response, 503, 'service_unavailable'); return; }
  try {
    const result = await withTimeout(
      operation.call(dependencies.administration, { accessToken, ...command }, {
        deadlineEpochMilliseconds: Date.now() + timeoutMilliseconds,
      }),
      timeoutMilliseconds,
    );
    switch (result.status) {
      case 'succeeded': respondJson(response, 200, result); return;
      case 'invalid_request': respondError(response, 400, 'invalid_request'); return;
      case 'unauthorized': respondError(response, 401, 'unauthorized'); return;
      case 'forbidden': respondError(response, 403, 'forbidden'); return;
      case 'location_unavailable':
      case 'membership_unavailable':
      case 'target_unavailable': respondError(response, 404, result.status); return;
      case 'command_id_conflict':
      case 'home_work_conflict':
      case 'location_in_use':
      case 'management_role_required':
      case 'setup_incomplete':
      case 'stale_row_version': respondError(response, 409, result.status); return;
      default: return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, { code: 'administration_failed', correlationId });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleCreateCustomer(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const command = parseCreateCustomerBody(body);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }

  await handleAdministrationOperation(
    response,
    options,
    correlationId,
    timeoutMilliseconds,
    (deadlineEpochMilliseconds) => dependencies.administration.createCustomer(
      { accessToken, ...command },
      { deadlineEpochMilliseconds },
    ),
    (result) => ({
      status: 'succeeded',
      idempotentRetry: result.idempotentRetry,
      customer: {
        id: result.customer.id,
        displayName: result.customer.displayName,
        active: result.customer.active,
      },
    }),
  );
}

async function handleProvisionNfcTag(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const command = parseProvisionNfcTagBody(body);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }

  await handleAdministrationOperation(
    response,
    options,
    correlationId,
    timeoutMilliseconds,
    (deadlineEpochMilliseconds) => dependencies.administration.provisionNfcTag(
      { accessToken, ...command },
      { deadlineEpochMilliseconds },
    ),
    (result) => ({
      status: 'succeeded',
      idempotentRetry: result.idempotentRetry,
      nfcTag: {
        id: result.nfcTag.id,
        displayName: result.nfcTag.displayName,
        validationFingerprint: result.nfcTag.validationFingerprint,
        assignmentState: result.nfcTag.assignmentState,
        assignmentType: result.nfcTag.assignmentType,
        targetCustomerId: result.nfcTag.targetCustomerId,
      },
      assignmentId: result.assignmentId,
    }),
  );
}

async function handleProvisionBreakNfcTag(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const command = parseProvisionBreakNfcTagBody(body);
  if (command === null) { respondError(response, 400, 'invalid_request'); return; }
  if (dependencies.administration.provisionBreakNfcTag === undefined) {
    respondError(response, 503, 'service_unavailable'); return;
  }
  await handleAdministrationOperation(response, options, correlationId, timeoutMilliseconds,
    (deadlineEpochMilliseconds) => dependencies.administration.provisionBreakNfcTag!(
      { accessToken, ...command }, { deadlineEpochMilliseconds }),
    (result) => ({ status: 'succeeded', idempotentRetry: result.idempotentRetry,
      nfcTag: result.nfcTag, assignmentId: result.assignmentId }));
}

async function handleReassignNfcTag(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const command = parseReassignNfcTagBody(body);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }

  await handleAdministrationOperation(
    response,
    options,
    correlationId,
    timeoutMilliseconds,
    (deadlineEpochMilliseconds) => dependencies.tagReassignment.reassignNfcTag(
      { accessToken, ...command },
      { deadlineEpochMilliseconds },
    ),
    (result) => ({
      status: 'succeeded',
      idempotentRetry: result.idempotentRetry,
      assignmentChanged: result.assignmentChanged,
      resultAssignmentId: result.resultAssignmentId,
      replacedAssignmentId: result.replacedAssignmentId,
      targetCustomerId: result.targetCustomerId,
      effectiveAt: result.effectiveAt,
    }),
  );
}

async function handleSetupProjection(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  schemaVersion: 1 | 2,
): Promise<void> {
  const command = parseSetupProjectionBody(body);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }

  await handleAdministrationOperation(
    response,
    options,
    correlationId,
    timeoutMilliseconds,
    (deadlineEpochMilliseconds) => dependencies.administration.readSetupProjection(
      { accessToken, ...command },
      { deadlineEpochMilliseconds },
    ),
    (result) => {
      const source = {
        organization: {
          id: result.organization.id,
          name: result.organization.name,
        },
        customers: result.customers.map((customer) => ({
          id: customer.id,
          displayName: customer.displayName,
          active: customer.active,
        })),
        nfcTags: result.nfcTags.map(toAdministrationSetupNfcTag),
        nextCursor: result.nextCursor,
      };
      return schemaVersion === 1
        ? serializeAdministrationSetupProjectionV1(source)
        : serializeAdministrationSetupProjectionV2(source);
    },
  );
}

function toAdministrationSetupNfcTag(nfcTag: {
  readonly id: string;
  readonly displayName: string;
  readonly validationFingerprint: string;
  readonly assignmentState: 'assigned' | 'unassigned';
  readonly assignmentType: 'work' | 'break' | null;
  readonly targetCustomerId: string | null;
  readonly activeAssignmentId: string | null;
}): AdministrationSetupNfcTag {
  const common = {
    id: nfcTag.id,
    displayName: nfcTag.displayName,
    validationFingerprint: nfcTag.validationFingerprint,
  };
  switch (nfcTag.assignmentType) {
    case 'work':
      if (
        nfcTag.assignmentState !== 'assigned'
        || nfcTag.targetCustomerId === null
        || nfcTag.activeAssignmentId === null
      ) throw new TypeError('Work NFC Tag has an invalid setup projection shape');
      return {
        ...common,
        assignmentState: 'assigned',
        assignmentType: 'work',
        targetCustomerId: nfcTag.targetCustomerId,
        activeAssignmentId: nfcTag.activeAssignmentId,
      };
    case 'break':
      if (
        nfcTag.assignmentState !== 'assigned'
        || nfcTag.targetCustomerId !== null
        || nfcTag.activeAssignmentId === null
      ) throw new TypeError('Break NFC Tag has an invalid setup projection shape');
      return {
        ...common,
        assignmentState: 'assigned',
        assignmentType: 'break',
        targetCustomerId: null,
        activeAssignmentId: nfcTag.activeAssignmentId,
      };
    case null:
      if (
        nfcTag.assignmentState !== 'unassigned'
        || nfcTag.targetCustomerId !== null
        || nfcTag.activeAssignmentId !== null
      ) throw new TypeError('Unassigned NFC Tag has an invalid setup projection shape');
      return {
        ...common,
        assignmentState: 'unassigned',
        assignmentType: null,
        targetCustomerId: null,
        activeAssignmentId: null,
      };
    default:
      return nfcTag.assignmentType satisfies never;
  }
}

async function handleTimeEntryExport(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  schemaVersion: 1 | 2 | 3 | 4 | 5 | 6 | 7 = 1,
): Promise<void> {
  const validation = (schemaVersion === 5 || schemaVersion === 7) ? validateMonthlyExportRequest(body) : validateTimeEntryExportRequest(body);
  if (validation.status === 'invalid_request') {
    respondError(response, 400, 'invalid_request');
    return;
  }
  if (
    (schemaVersion === 7 && dependencies.timeEntryExporter.exportTimeEntriesV7 === undefined)
    || (schemaVersion === 6 && dependencies.timeEntryExporter.exportTimeEntriesV6 === undefined)
    || (schemaVersion === 5 && dependencies.timeEntryExporter.exportTimeEntriesV5 === undefined)
    || (schemaVersion === 4 && dependencies.timeEntryExporter.exportTimeEntriesV4 === undefined)
    || (schemaVersion === 2 && dependencies.timeEntryExporter.exportTimeEntriesV2 === undefined)
    || (schemaVersion === 3 && dependencies.timeEntryExporter.exportTimeEntriesV3 === undefined)
  ) {
    respondError(response, 503, 'service_unavailable');
    return;
  }
  timeoutMilliseconds = Math.min(timeoutMilliseconds, TIME_ENTRY_EXPORT_DEADLINE_MILLISECONDS);
  const controller = new AbortController();
  const onClose = () => controller.abort();
  response.once('close', onClose);
  const deadlineTimer = setTimeout(() => controller.abort(), timeoutMilliseconds);
  try {
    const deadlineEpochMilliseconds = Date.now() + timeoutMilliseconds;
    const coordinatorRequest = Object.freeze({
      expectedMembershipId: validation.request.expectedMembershipId,
      fromInclusive: validation.request.fromInclusive,
      toExclusive: validation.request.toExclusive,
    });
    const exportCommand = { accessToken, correlationId, request: coordinatorRequest };
    const controls = { deadlineEpochMilliseconds, signal: controller.signal, streamResponse: true };
    const result = schemaVersion === 7 ? await withTimeout(dependencies.timeEntryExporter.exportTimeEntriesV7!(exportCommand, controls),timeoutMilliseconds)
      : schemaVersion === 6 ? await withTimeout(dependencies.timeEntryExporter.exportTimeEntriesV6!(exportCommand, controls),timeoutMilliseconds)
      : schemaVersion === 5
      ? await withTimeout(dependencies.timeEntryExporter.exportTimeEntriesV5!(exportCommand, controls),timeoutMilliseconds)
      : schemaVersion === 4
      ? await withTimeout(dependencies.timeEntryExporter.exportTimeEntriesV4!(exportCommand, controls),timeoutMilliseconds)
      : schemaVersion === 3
      ? await withTimeout(
          dependencies.timeEntryExporter.exportTimeEntriesV3!(exportCommand, controls),
          timeoutMilliseconds,
        )
      : schemaVersion === 2
        ? await withTimeout(
            dependencies.timeEntryExporter.exportTimeEntriesV2!(exportCommand, controls),
            timeoutMilliseconds,
          )
        : await withTimeout(
          dependencies.timeEntryExporter.exportTimeEntries(exportCommand, controls),
          timeoutMilliseconds,
        );
    switch (result.status) {
      case 'streaming':
        if (!csvHeaders(response, result.filename, schemaVersion, options, correlationId)) {
          result.stream.destroy(); return;
        }
        await pipeline(result.stream, response, { signal: controller.signal });
        return;
      case 'succeeded':
        respondCsv(response, result.bytes, result.filename, schemaVersion, options, correlationId);
        return;
      case 'invalid_request':
        respondError(response, 400, 'invalid_request');
        return;
      case 'unauthorized':
        respondError(response, 401, 'unauthorized');
        return;
      case 'forbidden':
        respondError(response, 403, 'forbidden');
        return;
      case 'export_schema_incompatible':
        respondError(response, 409, 'export_schema_incompatible');
        return;
      case 'export_limit_exceeded':
        respondError(response, 422, 'export_limit_exceeded');
        return;
      case 'service_unavailable':
        respondError(response, 503, 'service_unavailable');
        return;
      default:
        return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, {
      code: 'time_entry_export_failed',
      correlationId,
    });
    if (response.headersSent) response.destroy();
    else respondError(response, 503, 'service_unavailable');
  } finally {
    clearTimeout(deadlineTimer); response.off('close', onClose); controller.abort();
  }
}

async function handleTimeRecordQuery(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  version2 = false,
  includeTimeDetails = false,
  includeWorkMode = false,
): Promise<void> {
  if(version2) response.setHeader('Vary','Accept');
  const validation = validateTimeRecordQueryRequest(body);
  if (validation.status === 'invalid_request') {
    respondError(response, 400, 'invalid_request');
    return;
  }
  if (version2 && dependencies.timeReview.queryTimeRecordsV2 === undefined) {
    respondError(response, 503, 'service_unavailable');
    return;
  }
  if (version2) {
    await handleTimeReviewRead(
      response, options, correlationId, timeoutMilliseconds,
      (deadlineEpochMilliseconds) => dependencies.timeReview.queryTimeRecordsV2!(
        { accessToken, request: validation.request, ...(includeWorkMode ? {includeWorkMode:true} : {}), ...(includeTimeDetails?{includeTimeDetails:true}:{}) }, { deadlineEpochMilliseconds },
      ),
    );
    return;
  }
  await handleTimeReviewRead(
    response, options, correlationId, timeoutMilliseconds,
    (deadlineEpochMilliseconds) => dependencies.timeReview.queryTimeRecords(
      { accessToken, request: validation.request }, { deadlineEpochMilliseconds },
    ),
  );
}

async function handleReviewItemQuery(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  version2 = false,
  version3 = false,
  version4 = false,
): Promise<void> {
  const validation = validateReviewItemQueryRequest(body);
  if (validation.status === 'invalid_request') {
    respondError(response, 400, 'invalid_request');
    return;
  }
  const reader = (version4 ? dependencies.timeReview.queryReviewItemsV4 : version3 ? dependencies.timeReview.queryReviewItemsV3 : dependencies.timeReview.queryReviewItemsV2)?.bind(dependencies.timeReview);
  if (version2 && reader === undefined) {
    respondError(response, 503, 'service_unavailable');
    return;
  }
  if (version2) {
    await handleTimeReviewRead(
      response, options, correlationId, timeoutMilliseconds,
      (deadlineEpochMilliseconds) => reader!(
        { accessToken, request: validation.request }, { deadlineEpochMilliseconds },
      ),
    );
    return;
  }
  await handleTimeReviewRead(
    response, options, correlationId, timeoutMilliseconds,
    (deadlineEpochMilliseconds) => dependencies.timeReview.queryReviewItems(
      { accessToken, request: validation.request }, { deadlineEpochMilliseconds },
    ),
  );
}

async function handleTimeRecordCorrection(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number, includeWorkMode: boolean, includeTarget: boolean,
): Promise<void> {
  const validation = (includeTarget ? validateTimeRecordCorrectionRequestV3 : includeWorkMode ? validateTimeRecordCorrectionRequestV2 : validateTimeRecordCorrectionRequest)(body);
  if (validation.status === 'invalid_request') {
    respondError(response, 400, 'invalid_request');
    return;
  }
  await handleTimeReviewWrite(
    response, options, correlationId, timeoutMilliseconds,
    (deadlineEpochMilliseconds) => dependencies.timeReview.correctTimeRecord(
      { accessToken, request: validation.request, ...(includeWorkMode ? {includeWorkMode} : {}), ...(includeTarget ? {includeTarget} : {}) }, { deadlineEpochMilliseconds },
    ),
  );
}

async function handleReviewAdjudication(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const validation = validateReviewAdjudicationRequest(body);
  if (validation.status === 'invalid_request') {
    respondError(response, 400, 'invalid_request');
    return;
  }
  await handleTimeReviewWrite(
    response, options, correlationId, timeoutMilliseconds,
    (deadlineEpochMilliseconds) => dependencies.timeReview.adjudicateReviewItems(
      { accessToken, request: validation.request }, { deadlineEpochMilliseconds },
    ),
  );
}

function negotiatedReviewItems<Value>(response: ServerResponse, value: Value): Value {
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items)) return value;
  if (!value.items.some(item => item?.reviewReason === 'target_not_assigned')) return value;
  response.setHeader('Vary', 'Accept');
  if (response.req.headers.accept === ASSIGNMENT_REVIEW_ACCEPT) return value;
  return { ...value, items: value.items.map(item => item.reviewReason === 'target_not_assigned'
    ? { ...item, reviewReason: 'server_lifecycle_deferred' } : item) };
}

async function handleTimeReviewRead<Value>(
  response: ServerResponse,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  operation: (deadlineEpochMilliseconds: number) => Promise<
    | { readonly status: 'ready'; readonly value: Value }
    | { readonly status: 'authority_rejected' | 'unavailable' | 'invalid_request' }
  >,
  maximumBytes = TIME_REVIEW_READ_RESPONSE_MAXIMUM_BYTES,
): Promise<void> {
  try {
    const result = await withTimeout(
      operation(Date.now() + timeoutMilliseconds),
      timeoutMilliseconds,
    );
    switch (result.status) {
      case 'ready':
        respondJson(
          response,
          200,
          { status: 'ready', ...negotiatedReviewItems(response, result.value) },
          maximumBytes,
        );
        return;
      case 'invalid_request': respondError(response, 400, 'invalid_request'); return;
      case 'authority_rejected': respondError(response, 403, 'forbidden'); return;
      case 'unavailable': respondError(response, 503, 'service_unavailable'); return;
      default: return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, { code: 'time_review_failed', correlationId });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleTimeReviewWrite<Value>(
  response: ServerResponse,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  operation: (deadlineEpochMilliseconds: number) => Promise<
    | { readonly status: 'committed'; readonly value: Value }
    | { readonly status: 'authority_rejected' | 'after_departure' | 'not_adjustable' | 'conflict'
      | 'command_id_conflict' | 'invalid_evidence' | 'invalid_interval' | 'outside_window' | 'overlap' | 'review_open' | 'reason_required' | 'unavailable' }
  >,
): Promise<void> {
  try {
    const result = await withTimeout(
      operation(Date.now() + timeoutMilliseconds),
      timeoutMilliseconds,
    );
    switch (result.status) {
      case 'committed': respondJson(response, 200, { status: 'committed', ...result.value }); return;
      case 'authority_rejected': respondError(response, 403, 'forbidden'); return;
      case 'after_departure': respondError(response,422,'after_departure'); return;
      case 'outside_window': case 'overlap': case 'review_open': respondError(response,422,result.status); return;
      case 'reason_required': respondError(response, 422, 'reason_required'); return;
      case 'not_adjustable': respondError(response, 422, 'not_adjustable'); return;
      case 'invalid_interval': respondError(response, 422, 'invalid_interval'); return;
      case 'invalid_evidence': respondError(response, 422, 'invalid_evidence'); return;
      case 'conflict': respondError(response, 409, 'conflict'); return;
      case 'command_id_conflict': respondError(response, 409, 'command_id_conflict'); return;
      case 'unavailable': respondError(response, 503, 'service_unavailable'); return;
      default: return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, { code: 'time_review_failed', correlationId });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleCreateEmployeeInvitation(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const command = parseCreateEmployeeInvitationBody(body);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  await handleAdministrationOperation(
    response,
    options,
    correlationId,
    timeoutMilliseconds,
    (deadlineEpochMilliseconds) => dependencies.employeeEnrollment.createInvitation(
      { accessToken, ...command },
      { deadlineEpochMilliseconds },
    ),
    (result) => ({
      status: 'succeeded',
      invitationSecret: result.invitationSecret,
      expiresAt: result.expiresAt,
    }),
  );
}

async function handleEmployeeMembershipsProjection(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const command = parseEmployeeMembershipsProjectionBody(body);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  await handleAdministrationOperation(
    response,
    options,
    correlationId,
    timeoutMilliseconds,
    (deadlineEpochMilliseconds) => dependencies.employeeEnrollment.readEmployeeMembershipsProjection(
      { accessToken, ...command },
      { deadlineEpochMilliseconds },
    ),
    (result) => ({
      status: 'succeeded',
      organization: result.organization,
      employeeMemberships: result.employeeMemberships,
      nextCursor: result.nextCursor,
    }),
  );
}

async function handleEmployeeMembershipsProjectionV2(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const command = parseEmployeeMembershipsProjectionV2Body(body);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  await handleAdministrationOperation(
    response,
    options,
    correlationId,
    timeoutMilliseconds,
    async (deadlineEpochMilliseconds) => {
      const operation = dependencies.employeeEnrollment.readEmployeeMembershipsProjectionV2;
      if (operation === undefined) throw new Error('Employee projection v2 is unavailable');
      return operation.call(
        dependencies.employeeEnrollment,
        { accessToken, ...command },
        { deadlineEpochMilliseconds },
      );
    },
    (result) => ({
      status: 'succeeded',
      organization: result.organization,
      employeeMemberships: result.employeeMemberships,
      nextCursor: result.nextCursor,
    }),
  );
}

async function handleEmployeeEnrollmentRedemption(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const command = parseEmployeeEnrollmentRedemptionBody(body);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  try {
    const deadlineEpochMilliseconds = Date.now() + timeoutMilliseconds;
    const result = await withTimeout(
      dependencies.employeeEnrollment.redeemInvitation(
        { accessToken, ...command },
        { deadlineEpochMilliseconds },
      ),
      timeoutMilliseconds,
    );
    switch (result.status) {
      case 'succeeded':
        respondJson(response, 200, result);
        return;
      case 'invalid_request':
        respondError(response, 400, 'invalid_request');
        return;
      case 'unauthorized':
        respondError(response, 401, 'unauthorized');
        return;
      case 'enrollment_unavailable':
        respondError(response, 404, 'enrollment_unavailable');
        return;
      default:
        return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, { code: 'employee_enrollment_failed', correlationId });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleMembershipRename(
  response: ServerResponse, accessToken: string, body: unknown, dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions, correlationId: string, timeoutMilliseconds: number,
): Promise<void> {
  if (!isRecord(body) || !hasExactKeys(body, ['commandId', 'expectedMembershipId', 'expectedRowVersion', 'targetMembershipId', 'displayName'])
    || typeof body.displayName !== 'string') { respondError(response, 400, 'invalid_request'); return; }
  const { displayName, ...rest } = body;
  const command = parseMembershipMutationBody(rest, false);
  if (!command) { respondError(response, 400, 'invalid_request'); return; }
  await handleAdministrationOperation(response, options, correlationId, timeoutMilliseconds,
    deadlineEpochMilliseconds => dependencies.employeeEnrollment.renameMembership
      ? dependencies.employeeEnrollment.renameMembership({ accessToken, ...command, displayName }, { deadlineEpochMilliseconds })
      : Promise.resolve({ status: 'invalid_request' as const }),
    result => ({ status: 'succeeded', membership: result.membership, idempotentRetry: result.idempotentRetry }));
}

async function handleMembershipMutation(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  action: 'revoke' | 'change_role',
): Promise<void> {
  const common = parseMembershipMutationBody(body, action === 'change_role');
  if (common === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  await handleAdministrationOperation(
    response,
    options,
    correlationId,
    timeoutMilliseconds,
    (deadlineEpochMilliseconds) => action === 'revoke'
      ? dependencies.employeeEnrollment.revokeMembership(
        { accessToken, ...common },
        { deadlineEpochMilliseconds },
      ).then(result => result.status === 'succeeded' && result.offsiteArchived === false ? {status:'stop_awaiting_archive' as const} : result)
      : dependencies.employeeEnrollment.changeMembershipRole(
        { accessToken, ...common, role: common.role! },
        { deadlineEpochMilliseconds },
      ),
    (result) => ({
      status: 'succeeded',
      membership: result.membership,
      idempotentRetry: result.idempotentRetry,
    }),
  );
}

async function handlePasswordResetAudit(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  if (!isRecord(body) || !hasExactKeys(body, [])) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  await handleAdministrationOperation(
    response,
    options,
    correlationId,
    timeoutMilliseconds,
    (deadlineEpochMilliseconds) => dependencies.employeeEnrollment.recordPasswordReset(
      { accessToken }, { deadlineEpochMilliseconds },
    ),
    () => ({ status: 'succeeded' }),
  );
}

async function handleAdministrationOperation<Result extends { readonly status: string }>(
  response: ServerResponse,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  operation: (deadlineEpochMilliseconds: number) => Promise<Result>,
  successResponse: (result: Extract<Result, { readonly status: 'succeeded' }>) => unknown,
  maximumResponseBytes?: number,
): Promise<void> {
  try {
    const deadlineEpochMilliseconds = Date.now() + timeoutMilliseconds;
    if (!Number.isSafeInteger(deadlineEpochMilliseconds)) {
      throw new Error('Backend API administration deadline is outside the safe integer range');
    }
    const result = await withTimeout(
      operation(deadlineEpochMilliseconds),
      timeoutMilliseconds,
    );
    switch (result.status) {
      case 'succeeded':
        respondJson(
          response,
          200,
          successResponse(result as Extract<Result, { readonly status: 'succeeded' }>),
          maximumResponseBytes,
        );
        return;
      case 'location_required':
        respondError(response, 400, 'location_required');
        return;
      case 'invalid_request':
        respondError(response, 400, 'invalid_request');
        return;
      case 'unauthorized':
        respondError(response, 401, 'unauthorized');
        return;
      case 'forbidden':
        respondError(response, 403, 'forbidden');
        return;
      case 'location_scope_forbidden':
        respondError(response, 403, 'location_scope_forbidden');
        return;
      case 'assignment_target_unavailable':
        respondError(response, 404, 'assignment_target_unavailable');
        return;
      case 'assignment_conflict':
        respondError(response, 409, 'assignment_conflict');
        return;
      case 'assignment_in_use':
        respondError(response, 409, 'assignment_in_use');
        return;
      case 'tag_payload_already_registered':
        respondError(response, 409, 'tag_payload_already_registered');
        return;
      case 'command_id_conflict':
        respondError(response, 409, 'command_id_conflict');
        return;
      case 'invitation_created_token_unavailable':
        respondError(response, 409, 'invitation_created_token_unavailable');
        return;
      case 'invitation_limit_reached':
        respondError(response, 409, 'invitation_limit_reached');
        return;
      case 'stop_awaiting_archive': case 'already_departed': case 'running_time_active': case 'running_time_too_long':
        respondError(response,409,result.status); return;
      case 'last_administrator':
        respondError(response, 409, 'last_administrator');
        return;
      case 'self_revocation_forbidden':
        respondError(response, 409, 'self_revocation_forbidden');
        return;
      case 'personnel_number_conflict': respondError(response, 409, result.status); return;
      case 'stale_row_version':
        respondError(response, 409, 'stale_row_version');
        return;
      case 'target_unavailable':
        respondError(response, 404, 'target_unavailable');
        return;
      default:
        throw new Error('Administration coordinator returned an unsupported result');
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, {
      code: 'administration_failed',
      correlationId,
    });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleScanContext(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  route: 'scan_context' | 'scan_context_v2' | 'scan_context_v3',
): Promise<void> {
  const command = route === 'scan_context_v3'
    ? parseSunScanContextBody(body) : parseScanContextBody(body);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }

  try {
    const resolution = await withTimeout(
      dependencies.scanContextResolver.resolve({ accessToken, ...command }),
      timeoutMilliseconds,
    );
    if (resolution.status === 'rejected') {
      respondError(response, 401, 'unauthorized');
      return;
    }
    if (resolution.status === 'not_resolved') {
      respondError(response, 404, 'not_found');
      return;
    }
    if (resolution.status === 'sun_not_configured' || resolution.status === 'sun_version_unknown') {
      respondError(response, resolution.status === 'sun_not_configured' ? 503 : 400, resolution.status);
      return;
    }
    if (route === 'scan_context') {
      if (resolution.context.subject.type === 'break') {
        respondError(response, 404, 'not_found');
        return;
      }
      respondJson(response, 200, {
        assignmentId: resolution.context.assignmentId,
        nfcTagId: resolution.context.nfcTagId,
        target: resolution.context.subject.target,
      });
      return;
    }
    respondJson(response, 200, resolution.context);
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, {
      code: 'scan_context_resolution_failed',
      correlationId,
    });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleLifecycle(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  expectedMembershipId: MembershipId | undefined,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  includeTimeDetails = false,
  includeLocationDecisions = false,
  includeRecoveryState = false,
  acceptsProof = false,
): Promise<void> {
  response.setHeader('Vary','Accept');
  const { capture, evidence } = splitCaptureProof(body, acceptsProof);
  const command = parseLifecycleBody(accessToken, capture);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }

  try {
    const result = await withTimeout(
      dependencies.lifecycleIngestor.ingest({...command, ...evidence, legacyOnlineCapture:true}, expectedMembershipId),
      timeoutMilliseconds,
    );
    switch (result.status) {
      case 'restore_review_required': respondRestoreReviewRequired(response, includeRecoveryState); return;
      case 'synchronized':
        respondJson(response, 200, negotiatedLifecycleResult(response, result, includeTimeDetails, includeLocationDecisions, acceptsProof));
        return;
      case 'deferred':
        respondJson(response, 202, negotiatedLifecycleResult(response, result, includeTimeDetails, includeLocationDecisions, acceptsProof));
        return;
      case 'conflict':
        respondJson(response, 409, negotiatedLifecycleResult(response, result, includeTimeDetails, includeLocationDecisions, acceptsProof));
        return;
      case 'rejected':
        respondError(response, 401, 'unauthorized');
        return;
      default:
        return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, {
      code: 'lifecycle_ingestion_failed',
      correlationId,
    });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleDeferredLifecycle(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  expectedMembershipId: MembershipId,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  includeRecoveryState = false,
): Promise<void> {
  response.setHeader('Vary', 'Accept');
  const command = parseLifecycleBody(accessToken, body, 1);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }

  try {
    const result = await withTimeout(
      dependencies.deferredLifecycleIngestor.ingestDeferred(command, expectedMembershipId),
      timeoutMilliseconds,
    );
    switch (result.status) {
      case 'restore_review_required': respondRestoreReviewRequired(response, includeRecoveryState); return;
      case 'deferred':
        respondJson(response, 202, result);
        return;
      case 'conflict':
        respondJson(response, 409, result);
        return;
      case 'rejected':
        respondError(response, 401, 'unauthorized');
        return;
      default:
        return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitDiagnostic(options.onDiagnostic, {
      code: 'lifecycle_ingestion_failed',
      correlationId,
    });
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleOfflineCaptureLease(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  version: 1 | 2 | 3 = 1,
): Promise<void> {
  const command = parseOfflineCaptureLeaseIssueBody(body);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  if ((version === 2 && dependencies.offlineCaptureLeaseIssuer.issueV2 === undefined)
    || (version === 3 && dependencies.offlineCaptureLeaseIssuer.issueV3 === undefined)) {
    respondError(response, 503, 'service_unavailable');
    return;
  }
  response.setHeader('Vary', 'Accept');
  const input = { accessToken, command, ...(response.req.headers.accept === ASSIGNMENT_REVIEW_ACCEPT
    ? { assignmentReview: true as const } : {}) };
  try {
    const result = version === 3
      ? await withTimeout(
          dependencies.offlineCaptureLeaseIssuer.issueV3!(input),
          timeoutMilliseconds,
        )
      : version === 2
      ? await withTimeout(
          dependencies.offlineCaptureLeaseIssuer.issueV2!(input),
          timeoutMilliseconds,
        )
      : await withTimeout(
          dependencies.offlineCaptureLeaseIssuer.issue(input),
          timeoutMilliseconds,
        );
    switch (result.status) {
      case 'ready':
        respondJson(
          response,
          200,
          result,
          OFFLINE_LEASE_PAGE_RESPONSE_MAXIMUM_BYTES,
        );
        return;
      case 'app_update_required':
        respondJson(response, 426, {error:{code:'app_update_required',message:APP_UPDATE_MESSAGE}});
        return;
      case 'incomplete_or_oversize':
        respondJson(response, 409, result);
        return;
      case 'authority_rejected':
        respondError(response, 401, 'unauthorized');
        return;
      case 'unavailable':
        respondError(response, 503, 'service_unavailable');
        return;
      default:
        return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitOfflineDiagnostic(options.onDiagnostic, correlationId);
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleOfflineCaptureLeasePage(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  version: 1 | 2 | 3 = 1,
): Promise<void> {
  const command = parseOfflineCaptureLeasePageBody(body);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  if ((version === 2 && dependencies.offlineCaptureLeaseIssuer.readPageV2 === undefined)
    || (version === 3 && dependencies.offlineCaptureLeaseIssuer.readPageV3 === undefined)) {
    respondError(response, 503, 'service_unavailable');
    return;
  }
  response.setHeader('Vary', 'Accept');
  const input = { accessToken, command, ...(response.req.headers.accept === ASSIGNMENT_REVIEW_ACCEPT
    ? { assignmentReview: true as const } : {}) };
  try {
    const result = version === 3
      ? await withTimeout(
          dependencies.offlineCaptureLeaseIssuer.readPageV3!(input),
          timeoutMilliseconds,
        )
      : version === 2
      ? await withTimeout(
          dependencies.offlineCaptureLeaseIssuer.readPageV2!(input),
          timeoutMilliseconds,
        )
      : await withTimeout(
          dependencies.offlineCaptureLeaseIssuer.readPage(input),
          timeoutMilliseconds,
        );
    switch (result.status) {
      case 'ready':
        respondJson(
          response,
          200,
          result,
          OFFLINE_LEASE_PAGE_RESPONSE_MAXIMUM_BYTES,
        );
        return;
      case 'app_update_required':
        respondJson(response, 426, {error:{code:'app_update_required',message:APP_UPDATE_MESSAGE}});
        return;
      case 'incomplete_or_oversize':
        respondJson(response, 409, result);
        return;
      case 'authority_rejected':
        respondError(response, 401, 'unauthorized');
        return;
      case 'unavailable':
        respondError(response, 503, 'service_unavailable');
        return;
      default:
        return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitOfflineDiagnostic(options.onDiagnostic, correlationId);
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleOfflineLifecycle(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  version: 1 | 2 | 3 | 4 | 5 | 6 = 1,
  includeTimeDetails = false,
  includeLocationDecisions = false,
  onlineCapture = false,
): Promise<void> {
  response.setHeader('Vary','Accept');
  const { capture, evidence } = splitCaptureProof(body, version === 6);
  const command = version >= 5 && isOfflineLifecycleEventCommandV4(capture) ? capture : version >= 4
    ? parseOfflineLifecycleBodyV4(capture)
    : version === 3
    ? parseOfflineLifecycleBodyV3(capture)
    : version === 2
      ? parseOfflineLifecycleBodyV2(capture)
      : parseOfflineLifecycleBody(capture);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  try {
    const result = await withTimeout(
      dependencies.offlineLifecycleIngestor.ingest({ accessToken, command, ...evidence, ...(onlineCapture ? { onlineCapture } : {}) }),
      timeoutMilliseconds,
    );
    const responseResult = version >= 4 ? result : legacyOfflineLifecycleResult(result);
    switch (responseResult.status) {
      case 'synchronized':
        respondJson(response, 200, negotiatedLifecycleResult(response, responseResult, includeTimeDetails, includeLocationDecisions, version === 6));
        return;
      case 'review_pending':
        respondJson(response, 202, negotiatedLifecycleResult(response, responseResult, includeTimeDetails, includeLocationDecisions, version === 6));
        return;
      case 'pending':
        if (
          responseResult.retryAfterSeconds !== undefined
          && isValidRetryAfterSeconds(responseResult.retryAfterSeconds)
        ) {
          response.setHeader('Retry-After', String(responseResult.retryAfterSeconds));
        }
        respondJson(response, 202, negotiatedLifecycleResult(response, responseResult, includeTimeDetails, includeLocationDecisions, version === 6));
        return;
      case 'conflict':
        respondJson(response, 409, negotiatedLifecycleResult(response, responseResult, includeTimeDetails, includeLocationDecisions, version === 6));
        return;
      case 'authority_rejected':
        respondError(response, 401, 'unauthorized');
        return;
      default:
        return responseResult satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitOfflineDiagnostic(options.onDiagnostic, correlationId);
    respondError(response, 503, 'service_unavailable');
  }
}

function legacyOfflineLifecycleResult(
  result: OfflineLifecycleEventResultV4,
): OfflineLifecycleEventResult {
  if ('archiveStatus' in result && result.archiveStatus === 'archive_pending') {
    return { status: 'pending', reason: 'temporarily_unavailable' };
  }
  if (result.status === 'synchronized' || result.status === 'review_pending') {
    const { archiveStatus: _archiveStatus, ...legacy } = result;
    return legacy;
  }
  return result;
}

async function handleOfflineReconciliation(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
  version: 1 | 2 = 1,
  includeTimeDetails = false,
  includeLocationDecisions = false,
): Promise<void> {
  response.setHeader('Vary','Accept');
  const command = parseOfflineReconciliationBody(body);
  if (command === null) {
    respondError(response, 400, 'invalid_request');
    return;
  }
  try {
    const operation: Promise<OfflineReconciliationResult | OfflineReconciliationResultV2> =
      version === 2
        ? dependencies.offlineEventReconciliationReader.reconcileV2({ accessToken, command })
        : dependencies.offlineEventReconciliationReader.reconcile({ accessToken, command });
    const result = await withTimeout(
      operation,
      timeoutMilliseconds,
    );
    switch (result.status) {
      case 'ready':
        respondJson(response, 200, negotiatedLifecycleResult(response, result, includeTimeDetails, includeLocationDecisions));
        return;
      case 'authority_rejected':
        respondError(response, 401, 'unauthorized');
        return;
      case 'unavailable':
        respondError(response, 503, 'service_unavailable');
        return;
      default:
        return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitOfflineDiagnostic(options.onDiagnostic, correlationId);
    respondError(response, 503, 'service_unavailable');
  }
}

async function handleOfflineReviewState(
  response: ServerResponse,
  accessToken: string,
  body: unknown,
  dependencies: BackendApiDependencies,
  options: BackendHttpServerOptions,
  correlationId: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const validation = validateMobileReviewStateRequest(body);
  if (validation.status === 'invalid_request') {
    respondError(response, 400, 'invalid_request');
    return;
  }
  try {
    const result = await withTimeout(
      dependencies.offlineEventReconciliationReader.readReviewState({
        accessToken,
        request: validation.request,
      }),
      timeoutMilliseconds,
    );
    switch (result.status) {
      case 'ready': respondJson(response, 200, result.value); return;
      case 'authority_rejected': respondError(response, 401, 'unauthorized'); return;
      case 'unavailable': respondError(response, 503, 'service_unavailable'); return;
      default: return result satisfies never;
    }
  } catch (error) {
    if (isOrganizationPausedError(error)) { respondError(response, 403, 'organization_paused'); return; }
    emitOfflineDiagnostic(options.onDiagnostic, correlationId);
    respondError(response, 503, 'service_unavailable');
  }
}

export function requestRoute(url: string | undefined): Route | null {
  return url === undefined ? null : routesByPath.get(url) ?? null;
}

function diagnosticCodeForRoute(route: Route | null): BackendApiDiagnostic['code'] | null {
  switch (route) {
    case 'admin_strict_assignments_query': case 'admin_strict_assignments_change':
    case 'admin_target_assignment_change': case 'admin_target_assignment_query': return 'administration_failed';
    case 'customer_quota_alerts': return 'mobile_work_failed';
    case 'health':
      return null;
    case 'operator_session': case 'operator_overview': case 'operator_create':
    case 'operator_administrator_resend': case 'operator_branding': case 'operator_work_mode': case 'operator_package': case 'operator_status': case 'operator_audit': case 'operator_health':
      return 'operator_failed';
    case 'admin_sun_start': case 'admin_sun_step':
    case 'admin_tag_inspect': case 'admin_tag_inspect_v2': case 'admin_tag_inspect_v3': case 'admin_tag_remove': case 'admin_tag_reuse':
    case 'admin_customer_manage':
    case 'admin_customer_manage_v2':
    case 'admin_customer_quota':
    case 'admin_customer_quota_v2':
    case 'admin_create_customer':
    case 'admin_resend_employee_account_invitation': case 'admin_create_employee_account_invitation':
    case 'admin_create_employee_invitation':
    case 'admin_employee_memberships_projection':
    case 'admin_employee_memberships_projection_v3':
    case 'admin_employee_memberships_projection_v4':
    case 'admin_employee_memberships_projection_v2':
    case 'admin_archive_people': case 'admin_archive_targets': case 'admin_archive_status':
    case 'admin_managed_active_summary_v2': case 'admin_managed_person_time_v2':
    case 'admin_managed_person_time':
    case 'admin_managed_active_summary':
    case 'admin_revoke_membership':
    case 'admin_change_membership_role':
    case 'admin_rename_membership':
    case 'admin_personnel_query':
    case 'admin_personnel_change':
    case 'admin_payroll_query':
    case 'admin_wage_change':
    case 'admin_read_membership_name':
    case 'auth_password_reset_audit':
    case 'admin_provision_nfc_tag':
    case 'admin_provision_break_nfc_tag':
    case 'admin_reassign_nfc_tag':
    case 'admin_setup_projection':
    case 'admin_setup_projection_v3':
    case 'admin_setup_projection_v2':
    case 'admin_project_query_v2':
    case 'admin_project_query':
    case 'admin_project_create':
    case 'admin_project_deactivate':
    case 'admin_assignable_locations':
    case 'admin_location_setup_projection':
    case 'admin_location_setup_mutation':
      return 'administration_failed';
    case 'admin_time_entry_export':
    case 'time_entry_export_v2':
    case 'time_entry_export_v5':
    case 'time_entry_export_v6':
    case 'time_entry_export_v7':
    case 'time_entry_export_v4':
    case 'time_entry_export_v3':
      return 'time_entry_export_failed';
    case 'admin_time_backfill_targets_v2':
    case 'admin_time_backfill_targets':
    case 'admin_time_record_query':
    case 'admin_time_record_query_v2':
    case 'administration_stop':
    case 'time_backfill_v2':
    case 'time_backfill':
    case 'time_comment':
    case 'time_void':
    case 'time_voided_query':
    case 'admin_time_record_correction_v3':
    case 'admin_time_record_correction_v2':
    case 'admin_time_record_correction':
    case 'admin_review_item_query':
    case 'admin_review_item_query_v2':
    case 'admin_review_days_query_v2':
    case 'admin_review_item_query_v5':
    case 'admin_restore_review_resolution_v2':
    case 'admin_restore_review_resolution':
    case 'admin_month_close':
    case 'admin_month_close_query':
    case 'admin_self_time_changes':
    case 'admin_review_days_query':
    case 'admin_review_item_query_v4':
    case 'admin_review_item_query_v3':
    case 'admin_review_adjudication':
      return 'time_review_failed';
    case 'employee_enrollment_redeem':
      return 'employee_enrollment_failed';
    case 'session':
    case 'session_v2':
    case 'branding': case 'restore_recovery': case 'restore_reviews':
      return 'session_resolution_failed';
    case 'scan_context':
    case 'scan_context_v2':
    case 'scan_context_v3':
      return 'scan_context_resolution_failed';
    case 'lock_screen_capability':
    case 'lock_screen_action':
      return 'lock_screen_failed';
    case 'lifecycle_v2':
    case 'lifecycle':
    case 'deferred_lifecycle':
    case 'manual_lifecycle_v2':
    case 'manual_lifecycle':
    case 'manual_break_lifecycle':
      return 'lifecycle_ingestion_failed';
    case 'customer_hours_detail':
    case 'customer_hours_detail_v3':
    case 'customer_person_days':
    case 'customer_hours_page':
    case 'customer_hours':
    case 'mobile_own_time':
    case 'mobile_work_targets_v2':
    case 'mobile_work_targets':
      return 'mobile_work_failed';
    case 'offline_capture_lease':
    case 'offline_capture_lease_page':
    case 'offline_capture_lease_v2':
    case 'offline_capture_lease_page_v2':
    case 'offline_capture_lease_v3':
    case 'offline_capture_lease_page_v3':
    case 'offline_lifecycle':
    case 'offline_lifecycle_v2':
    case 'offline_lifecycle_v3':
    case 'offline_lifecycle_v6':
    case 'offline_lifecycle_v5':
    case 'offline_lifecycle_v4':
    case 'restore_evidence_v2':
    case 'restore_evidence':
    case 'offline_sequence_skip':
    case 'offline_reconciliation':
    case 'offline_reconciliation_v2':
    case 'offline_review_state':
      return 'offline_synchronization_failed';
    case null:
      return null;
    default:
      return route satisfies never;
  }
}

function isAdministrationRoute(route: Route): boolean {
  if (route === 'admin_sun_start' || route === 'admin_sun_step') return true;
  if (route === 'admin_strict_assignments_query' || route === 'admin_strict_assignments_change') return true;
  if (route === 'admin_target_assignment_change' || route === 'admin_target_assignment_query') return true;
  return route === 'admin_tag_inspect_v3' || route === 'admin_tag_inspect_v2' || route === 'admin_tag_remove' || route === 'admin_tag_inspect' || route === 'admin_tag_reuse' || route === 'admin_customer_manage' || route === 'admin_customer_manage_v2' || route === 'admin_customer_quota' || route === 'admin_customer_quota_v2' || route === 'admin_create_customer'
    || route === 'admin_resend_employee_account_invitation'
    || route === 'admin_create_employee_account_invitation'
    || route === 'admin_create_employee_invitation'
    || route === 'admin_employee_memberships_projection'
    || route === 'admin_employee_memberships_projection_v3'
    || route === 'admin_employee_memberships_projection_v4'
    || route === 'admin_employee_memberships_projection_v2'
    || route === 'admin_archive_people' || route === 'admin_archive_targets' || route === 'admin_archive_status'
    || route === 'admin_managed_active_summary_v2' || route === 'admin_managed_person_time_v2'
    || route === 'admin_managed_person_time'
    || route === 'admin_managed_active_summary'
    || route === 'admin_revoke_membership'
    || route === 'admin_change_membership_role'
    || route === 'admin_rename_membership'
    || route === 'admin_personnel_query'
    || route === 'admin_personnel_change'
    || route === 'admin_payroll_query'
    || route === 'admin_wage_change'
    || route === 'admin_read_membership_name'
    || route === 'auth_password_reset_audit'
    || route === 'admin_provision_nfc_tag'
    || route === 'admin_provision_break_nfc_tag'
    || route === 'admin_reassign_nfc_tag'
    || route === 'admin_setup_projection'
    || route === 'admin_setup_projection_v3'
    || route === 'admin_setup_projection_v2'
    || route === 'admin_time_entry_export'
    || route === 'time_entry_export_v2'
    || route === 'time_entry_export_v5'
    || route === 'time_entry_export_v6'
    || route === 'time_entry_export_v7'
    || route === 'time_entry_export_v4'
    || route === 'time_entry_export_v3'
    || route === 'admin_time_backfill_targets_v2'
    || route === 'admin_time_backfill_targets'
    || route === 'admin_time_record_query'
    || route === 'admin_time_record_query_v2'
    || route === 'admin_time_record_correction' || route === 'admin_time_record_correction_v2' || route === 'admin_time_record_correction_v3'
    || route === 'admin_review_item_query'
    || route === 'admin_review_item_query_v2'
    || route === 'admin_review_days_query_v2'
    || route === 'admin_review_item_query_v5'
    || route === 'admin_restore_review_resolution' || route === 'admin_restore_review_resolution_v2'
    || route === 'admin_month_close_query' || route === 'admin_month_close'
    || route === 'admin_self_time_changes'
    || route === 'admin_review_days_query'
    || route === 'admin_review_item_query_v4'
    || route === 'admin_review_item_query_v3'
    || route === 'admin_review_adjudication'
    || route === 'admin_project_query_v2'
    || route === 'admin_project_query'
    || route === 'admin_project_create'
    || route === 'admin_project_deactivate'
    || route === 'admin_assignable_locations'
    || route === 'admin_location_setup_projection'
    || route === 'admin_location_setup_mutation';
}

function isOfflineRoute(route: Route): boolean {
  return route === 'offline_capture_lease'
    || route === 'offline_capture_lease_page'
    || route === 'offline_capture_lease_v2'
    || route === 'offline_capture_lease_page_v2'
    || route === 'offline_capture_lease_v3'
    || route === 'offline_capture_lease_page_v3'
    || route === 'offline_lifecycle'
    || route === 'offline_lifecycle_v2'
    || route === 'offline_lifecycle_v3'
    || route === 'offline_lifecycle_v6'
    || route === 'offline_lifecycle_v5'
    || route === 'offline_lifecycle_v4'
    || route === 'offline_sequence_skip'
    || route === 'offline_reconciliation'
    || route === 'offline_reconciliation_v2'
    || route === 'offline_review_state';
}

function hasForbiddenSharedHeader(request: IncomingMessage): boolean {
  return rawHeaderValues(request, 'content-encoding').length > 0
    || rawHeaderValues(request, 'cookie').length > 0;
}

function hasValidJsonBodyHeaders(request: IncomingMessage, limit: number): boolean {
  const contentTypes = rawHeaderValues(request, 'content-type');
  if (contentTypes.length !== 1 || contentTypes[0]!.toLowerCase() !== 'application/json') {
    return false;
  }

  const contentLengths = rawHeaderValues(request, 'content-length');
  const transferEncodings = rawHeaderValues(request, 'transfer-encoding');
  if (contentLengths.length > 1 || transferEncodings.length > 1) {
    return false;
  }
  if (contentLengths.length === 1 && transferEncodings.length === 1) {
    return false;
  }
  if (contentLengths.length === 1) {
    const value = contentLengths[0]!;
    if (!/^(?:0|[1-9]\d*)$/.test(value)) {
      return false;
    }
    const size = Number(value);
    return Number.isSafeInteger(size) && size <= limit;
  }
  return transferEncodings.length === 0
    || transferEncodings[0]!.toLowerCase() === 'chunked';
}

function requestHasBody(request: IncomingMessage): boolean {
  if (rawHeaderValues(request, 'transfer-encoding').length > 0) {
    return true;
  }
  const contentLengths = rawHeaderValues(request, 'content-length');
  return contentLengths.length > 1
    || (contentLengths.length === 1 && contentLengths[0] !== '0');
}

function bearerToken(request: IncomingMessage, lockScreen = false): string | null {
  const values = rawHeaderValues(request, 'authorization');
  if (values.length !== 1) {
    return null;
  }
  const value = values[0]!;
  if (value.length > MAX_AUTHORIZATION_LENGTH) {
    return null;
  }
  const match = /^Bearer ([^\s]+)$/i.exec(value);
  if (match === null || !(lockScreen ? isLockScreenCapability(match[1]) : compactJwtPattern.test(match[1]!))) {
    return null;
  }
  return match[1]!;
}

export function requestRateLimitScope(requestUrl: string | undefined): RequestRateLimitScope | null {
  if (requestUrl === undefined) {
    return null;
  }
  const queryStart = requestUrl.indexOf('?');
  const path = queryStart === -1 ? requestUrl : requestUrl.slice(0, queryStart);
  const route = requestRoute(path);
  if (route === 'health') {
    return null;
  }
  if (route?.startsWith('operator_')) return 'operator_api';
  if (route === 'admin_create_employee_account_invitation' || route === 'admin_resend_employee_account_invitation') return 'employee_account_invitation';
  if (route === 'employee_enrollment_redeem') {
    return 'enrollment_redemption';
  }
  return route !== null
    || apiVersionPrefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
    ? 'general_api'
    : null;
}

function createClientAddressResolver(
  mode: NonNullable<BackendHttpServerOptions['clientAddressMode']>,
): ClientAddressResolver {
  if (mode.mode === 'direct') {
    return (request) => canonicalIpAddress(request.socket.remoteAddress);
  }

  const expectedSecret = canonicalProxySecret(mode.sharedSecret);
  return (request) => {
    const secrets = rawHeaderValues(request, TRUSTED_PROXY_SECRET_HEADER);
    if (secrets.length !== 1 || !secretMatches(secrets[0]!, expectedSecret)) {
      return null;
    }
    const forwardedAddresses = rawHeaderValues(request, 'x-forwarded-for');
    if (forwardedAddresses.length !== 1 || forwardedAddresses[0]!.includes(',')) {
      return null;
    }
    return canonicalIpAddress(forwardedAddresses[0]);
  };
}

function canonicalProxySecret(value: string): Buffer {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) {
    throw new Error('Trusted proxy shared secret must be canonical base64url for 32 bytes');
  }
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.byteLength !== 32 || decoded.toString('base64url') !== value) {
    throw new Error('Trusted proxy shared secret must be canonical base64url for 32 bytes');
  }
  return Buffer.from(value, 'utf8');
}

function secretMatches(value: string, expected: Buffer): boolean {
  const received = Buffer.from(value, 'utf8');
  return received.byteLength === expected.byteLength && timingSafeEqual(received, expected);
}

function canonicalIpAddress(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  if (isIP(trimmed) === 0) {
    return null;
  }
  return trimmed.toLowerCase();
}

function rawHeaderValues(request: IncomingMessage, name: string): readonly string[] {
  const values: string[] = [];
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    if (request.rawHeaders[index]?.toLowerCase() === name) {
      values.push(request.rawHeaders[index + 1] ?? '');
    }
  }
  return values;
}

function expectedMembershipHeader(
  request: IncomingMessage,
  required: boolean,
): MembershipId | undefined | null {
  const values = rawHeaderValues(request, EXPECTED_MEMBERSHIP_HEADER);
  if (values.length === 0) {
    return required ? null : undefined;
  }
  if (values.length !== 1 || !isUuid(values[0])) {
    return null;
  }
  try {
    return MembershipId(values[0].toLowerCase());
  } catch {
    return null;
  }
}

async function readBoundedBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let settled = false;

    const cleanup = (): void => {
      request.off('data', onData);
      request.off('end', onEnd);
      request.off('aborted', onAborted);
      request.off('error', onError);
    };
    const fail = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      request.resume();
      reject(new Error('Invalid request body'));
    };
    const onData = (chunk: Buffer | string): void => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > limit) {
        fail();
        return;
      }
      chunks.push(buffer);
    };
    const onEnd = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks, bytes));
    };
    const onAborted = (): void => fail();
    const onError = (): void => fail();

    request.on('data', onData);
    request.once('end', onEnd);
    request.once('aborted', onAborted);
    request.once('error', onError);
  });
}

function parseJson(body: Buffer): unknown {
  const json = new TextDecoder('utf-8', { fatal: true }).decode(body);
  return JSON.parse(json) as unknown;
}

function parseLocationPageBody(body: unknown): {
  readonly expectedMembershipId: MembershipId;
  readonly cursor: string | null;
  readonly limit: number;
} | null {
  if (!isRecord(body) || !hasExactKeys(body, ['expectedMembershipId', 'cursor', 'limit'])
    || !isCanonicalUuid(body.expectedMembershipId)
    || !(body.cursor === null || (typeof body.cursor === 'string'
      && /^v1:l:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(body.cursor)))
    || !Number.isSafeInteger(body.limit) || Number(body.limit) < 1 || Number(body.limit) > 100) {
    return null;
  }
  return { expectedMembershipId: MembershipId(body.expectedMembershipId),
    cursor: body.cursor, limit: Number(body.limit) };
}

function parseLocationSetupProjectionBody(body: unknown): {
  readonly expectedMembershipId: MembershipId;
  readonly kind: 'locations' | 'memberships' | 'work_targets' | 'activation_gaps';
  readonly cursor: string | null;
  readonly limit: number;
} | null {
  if (!isRecord(body)
    || !hasExactKeys(body, ['expectedMembershipId', 'kind', 'cursor', 'limit'])
    || !isCanonicalUuid(body.expectedMembershipId)
    || !['locations', 'memberships', 'work_targets', 'activation_gaps'].includes(String(body.kind))
    || !(body.cursor === null || (typeof body.cursor === 'string'
      && /^v1:(?:l|m|w:(?:customer|project|general_work)|g:[0-4]):[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(body.cursor)))
    || !Number.isSafeInteger(body.limit) || Number(body.limit) < 1 || Number(body.limit) > 100) {
    return null;
  }
  return {
    expectedMembershipId: MembershipId(body.expectedMembershipId),
    kind: body.kind as 'locations' | 'memberships' | 'work_targets' | 'activation_gaps',
    cursor: body.cursor,
    limit: Number(body.limit),
  };
}

type WithoutAccessToken<Value> = Value extends unknown ? Omit<Value, 'accessToken'> : never;
type ParsedLocationSetupMutation = WithoutAccessToken<
  import('@taptime/backend-administration').MutateLocationSetupCommand
>;

function parseLocationSetupMutationBody(body: unknown): ParsedLocationSetupMutation | null {
  if (!isRecord(body) || !isCanonicalUuid(body.expectedMembershipId)
    || !isCanonicalUuid(body.commandId) || typeof body.action !== 'string') return null;
  const common = {
    expectedMembershipId: MembershipId(body.expectedMembershipId),
    commandId: body.commandId,
  };
  if (body.action === 'create_location'
    && hasExactKeys(body, ['expectedMembershipId', 'commandId', 'action', 'locationId', 'displayName'])
    && isCanonicalUuid(body.locationId) && typeof body.displayName === 'string') {
    return { ...common, action: body.action, locationId: body.locationId, displayName: body.displayName };
  }
  if (body.action === 'rename_location'
    && hasExactKeys(body, ['expectedMembershipId', 'commandId', 'action', 'locationId', 'expectedRowVersion', 'displayName'])
    && isCanonicalUuid(body.locationId) && typeof body.displayName === 'string'
    && Number.isSafeInteger(body.expectedRowVersion) && Number(body.expectedRowVersion) >= 1) {
    return { ...common, action: body.action, locationId: body.locationId,
      expectedRowVersion: Number(body.expectedRowVersion), displayName: body.displayName };
  }
  if (body.action === 'deactivate_location'
    && hasExactKeys(body, ['expectedMembershipId', 'commandId', 'action', 'locationId', 'expectedRowVersion'])
    && isCanonicalUuid(body.locationId)
    && Number.isSafeInteger(body.expectedRowVersion) && Number(body.expectedRowVersion) >= 1) {
    return { ...common, action: body.action, locationId: body.locationId,
      expectedRowVersion: Number(body.expectedRowVersion) };
  }
  if (body.action === 'set_home_location'
    && hasExactKeys(body, ['expectedMembershipId', 'commandId', 'action', 'membershipId', 'locationId'])
    && isCanonicalUuid(body.membershipId) && isCanonicalUuid(body.locationId)) {
    return { ...common, action: body.action, membershipId: body.membershipId,
      locationId: body.locationId };
  }
  if ((body.action === 'set_work_location' || body.action === 'set_management_location')
    && hasExactKeys(body, ['expectedMembershipId', 'commandId', 'action', 'membershipId', 'locationId', 'assigned'])
    && isCanonicalUuid(body.membershipId) && isCanonicalUuid(body.locationId)
    && typeof body.assigned === 'boolean') {
    return { ...common, action: body.action, membershipId: body.membershipId,
      locationId: body.locationId, assigned: body.assigned };
  }
  if (body.action === 'set_work_target_location'
    && hasExactKeys(body, ['expectedMembershipId', 'commandId', 'action', 'targetType', 'targetId', 'locationId'])
    && ['customer', 'project', 'general_work'].includes(String(body.targetType))
    && isCanonicalUuid(body.targetId) && isCanonicalUuid(body.locationId)) {
    return { ...common, action: body.action,
      targetType: body.targetType as 'customer' | 'project' | 'general_work',
      targetId: body.targetId, locationId: body.locationId };
  }
  if (body.action === 'set_locations_enabled'
    && hasExactKeys(body, ['expectedMembershipId', 'commandId', 'action', 'enabled'])
    && typeof body.enabled === 'boolean') {
    return { ...common, action: body.action, enabled: body.enabled };
  }
  return null;
}

function parseCreateCustomerBody(body: unknown): {
  readonly expectedMembershipId: MembershipId;
  readonly commandId: string;
  readonly displayName: string;
  readonly locationId?: string;
} | null {
  if (
    !isRecord(body)
    || !(hasExactKeys(body, ['commandId', 'displayName', 'expectedMembershipId'])
      || hasExactKeys(body, ['commandId', 'displayName', 'expectedMembershipId', 'locationId']))
    || ('locationId' in body && !isCanonicalUuid(body.locationId))
    || !isCanonicalUuid(body.expectedMembershipId)
    || !isCanonicalUuid(body.commandId)
    || typeof body.displayName !== 'string'
  ) {
    return null;
  }
  try {
    return {
      expectedMembershipId: MembershipId(body.expectedMembershipId),
      commandId: body.commandId,
      displayName: body.displayName,
      ...('locationId' in body ? { locationId: body.locationId as string } : {}),
    };
  } catch {
    return null;
  }
}

function parseProvisionNfcTagBody(body: unknown): {
  readonly expectedMembershipId: MembershipId;
  readonly commandId: string;
  readonly customerId: CustomerId;
  readonly displayName: string;
  readonly canonicalPayload: string;
} | null {
  if (
    !isRecord(body)
    || !hasExactKeys(
      body,
      ['canonicalPayload', 'commandId', 'customerId', 'displayName', 'expectedMembershipId'],
    )
    || !isCanonicalUuid(body.expectedMembershipId)
    || !isCanonicalUuid(body.commandId)
    || !isCanonicalUuid(body.customerId)
    || typeof body.displayName !== 'string'
    || typeof body.canonicalPayload !== 'string'
  ) {
    return null;
  }
  try {
    return {
      expectedMembershipId: MembershipId(body.expectedMembershipId),
      commandId: body.commandId,
      customerId: CustomerId(body.customerId),
      displayName: body.displayName,
      canonicalPayload: body.canonicalPayload,
    };
  } catch {
    return null;
  }
}

function parseProvisionBreakNfcTagBody(body: unknown): {
  readonly expectedMembershipId: MembershipId;
  readonly commandId: string;
  readonly displayName: string;
  readonly canonicalPayload: string;
} | null {
  if (!isRecord(body) || !hasExactKeys(body,
    ['canonicalPayload', 'commandId', 'displayName', 'expectedMembershipId'])
    || !isCanonicalUuid(body.expectedMembershipId) || !isCanonicalUuid(body.commandId)
    || typeof body.displayName !== 'string' || typeof body.canonicalPayload !== 'string') {
    return null;
  }
  return { expectedMembershipId: MembershipId(body.expectedMembershipId),
    commandId: body.commandId, displayName: body.displayName,
    canonicalPayload: body.canonicalPayload };
}

function parseReassignNfcTagBody(body: unknown): {
  readonly expectedMembershipId: MembershipId;
  readonly commandId: string;
  readonly nfcTagId: NfcTagId;
  readonly expectedActiveAssignmentId: NfcAssignmentId;
  readonly targetCustomerId: CustomerId;
} | null {
  if (
    !isRecord(body)
    || !hasExactKeys(
      body,
      [
        'commandId',
        'expectedActiveAssignmentId',
        'expectedMembershipId',
        'nfcTagId',
        'targetCustomerId',
      ],
    )
    || !isCanonicalUuid(body.expectedMembershipId)
    || !isCanonicalUuid(body.commandId)
    || !isCanonicalUuid(body.nfcTagId)
    || !isCanonicalUuid(body.expectedActiveAssignmentId)
    || !isCanonicalUuid(body.targetCustomerId)
  ) {
    return null;
  }
  try {
    return {
      expectedMembershipId: MembershipId(body.expectedMembershipId),
      commandId: body.commandId,
      nfcTagId: NfcTagId(body.nfcTagId),
      expectedActiveAssignmentId: NfcAssignmentId(body.expectedActiveAssignmentId),
      targetCustomerId: CustomerId(body.targetCustomerId),
    };
  } catch {
    return null;
  }
}

function parseSetupProjectionBody(body: unknown): {
  readonly expectedMembershipId: MembershipId;
  readonly cursor: string | null;
  readonly limit: number;
} | null {
  if (
    !isRecord(body)
    || !hasExactKeys(body, ['cursor', 'expectedMembershipId', 'limit'])
    || !isCanonicalUuid(body.expectedMembershipId)
    || (body.cursor !== null && typeof body.cursor !== 'string')
    || (
      typeof body.cursor === 'string'
      && Buffer.byteLength(body.cursor, 'utf8') > 256
    )
    || !Number.isSafeInteger(body.limit)
    || (body.limit as number) < 1
    || (body.limit as number) > 20
  ) {
    return null;
  }
  try {
    return {
      expectedMembershipId: MembershipId(body.expectedMembershipId),
      cursor: body.cursor as string | null,
      limit: body.limit as number,
    };
  } catch {
    return null;
  }
}

function parseCreateEmployeeInvitationBody(body: unknown): {
  readonly expectedMembershipId: MembershipId;
  readonly commandId: string;
  readonly displayName: string;
  readonly role: 'administrator' | 'standortleitung' | 'employee';
  readonly locationId: string | null;
} | null {
  const hasLocation = isRecord(body) && 'locationId' in body;
  if (
    !isRecord(body)
    || !hasExactKeys(body, hasLocation
      ? ['commandId', 'displayName', 'expectedMembershipId', 'locationId', 'role']
      : ['commandId', 'displayName', 'expectedMembershipId', 'role'])
    || !isCanonicalUuid(body.expectedMembershipId)
    || !isCanonicalUuid(body.commandId)
    || typeof body.displayName !== 'string'
    || (body.role !== 'administrator'
      && body.role !== 'standortleitung'
      && body.role !== 'employee')
    || (hasLocation && body.locationId !== null && !isCanonicalUuid(body.locationId))
  ) {
    return null;
  }
  return {
    expectedMembershipId: MembershipId(body.expectedMembershipId),
    commandId: body.commandId,
    displayName: body.displayName,
    role: body.role,
    locationId: hasLocation ? body.locationId as string | null : null,
  };
}

function parseMembershipMutationBody(
  body: unknown,
  includesRole: boolean,
): {
  readonly expectedMembershipId: MembershipId;
  readonly commandId: string;
  readonly targetMembershipId: MembershipId;
  readonly expectedRowVersion: number;
  readonly role?: 'administrator' | 'standortleitung' | 'employee';
} | null {
  const keys = includesRole
    ? ['commandId', 'expectedMembershipId', 'expectedRowVersion', 'role', 'targetMembershipId']
    : ['commandId', 'expectedMembershipId', 'expectedRowVersion', 'targetMembershipId'];
  if (
    !isRecord(body)
    || !hasExactKeys(body, keys)
    || !isCanonicalUuid(body.expectedMembershipId)
    || !isCanonicalUuid(body.targetMembershipId)
    || !isCanonicalUuid(body.commandId)
    || !Number.isSafeInteger(body.expectedRowVersion)
    || (body.expectedRowVersion as number) < 1
    || (includesRole
      && body.role !== 'administrator'
      && body.role !== 'standortleitung'
      && body.role !== 'employee')
  ) {
    return null;
  }
  return {
    expectedMembershipId: MembershipId(body.expectedMembershipId),
    commandId: body.commandId,
    targetMembershipId: MembershipId(body.targetMembershipId),
    expectedRowVersion: body.expectedRowVersion as number,
    ...(includesRole
      ? { role: body.role as 'administrator' | 'standortleitung' | 'employee' }
      : {}),
  };
}

function parseEmployeeMembershipsProjectionBody(body: unknown): {
  readonly expectedMembershipId: MembershipId;
  readonly cursor: string | null;
  readonly limit: number;
} | null {
  if (
    !isRecord(body)
    || !hasExactKeys(body, ['cursor', 'expectedMembershipId', 'limit'])
    || !isCanonicalUuid(body.expectedMembershipId)
    || (body.cursor !== null && typeof body.cursor !== 'string')
    || (typeof body.cursor === 'string' && Buffer.byteLength(body.cursor, 'utf8') > 256)
    || !Number.isSafeInteger(body.limit)
    || (body.limit as number) < 1
    || (body.limit as number) > 20
  ) {
    return null;
  }
  return {
    expectedMembershipId: MembershipId(body.expectedMembershipId),
    cursor: body.cursor as string | null,
    limit: body.limit as number,
  };
}

function parseEmployeeMembershipsProjectionV2Body(body: unknown): {
  readonly expectedMembershipId: MembershipId;
  readonly cursor: string | null;
  readonly limit: number;
  readonly locationId: string | null;
} | null {
  if (
    !isRecord(body)
    || !hasExactKeys(body, ['cursor', 'expectedMembershipId', 'limit', 'locationId'])
    || !isCanonicalUuid(body.expectedMembershipId)
    || (body.cursor !== null && typeof body.cursor !== 'string')
    || (typeof body.cursor === 'string' && Buffer.byteLength(body.cursor, 'utf8') > 256)
    || !Number.isSafeInteger(body.limit)
    || (body.limit as number) < 1
    || (body.limit as number) > 20
    || (body.locationId !== null && !isCanonicalUuid(body.locationId))
  ) {
    return null;
  }
  return {
    expectedMembershipId: MembershipId(body.expectedMembershipId),
    cursor: body.cursor as string | null,
    limit: body.limit as number,
    locationId: body.locationId as string | null,
  };
}

function parseEmployeeEnrollmentRedemptionBody(body: unknown): {
  readonly commandId: string;
  readonly invitationSecret: string;
} | null {
  if (
    !isRecord(body)
    || !hasExactKeys(body, ['commandId', 'invitationSecret'])
    || !isCanonicalUuid(body.commandId)
    || typeof body.invitationSecret !== 'string'
    || !/^[A-Za-z0-9_-]{43}$/.test(body.invitationSecret)
  ) {
    return null;
  }
  const decoded = Buffer.from(body.invitationSecret, 'base64url');
  if (decoded.length !== 32 || decoded.toString('base64url') !== body.invitationSecret) {
    return null;
  }
  return { commandId: body.commandId, invitationSecret: body.invitationSecret };
}

function parseSunScanContextBody(body: unknown) {
  if (!isRecord(body) || !hasExactKeys(body, ['organizationId', 'sunProof'])
    || !isUuid(body.organizationId) || !isSunProof(body.sunProof)) return null;
  return { requestedOrganizationId: OrganizationId(body.organizationId), sunProof: body.sunProof };
}

function parseScanContextBody(body: unknown): {
  readonly requestedOrganizationId: OrganizationId;
  readonly payload: ReturnType<typeof createNfcPayload>;
} | null {
  if (!isRecord(body) || !hasExactKeys(body, ['organizationId', 'payload'])) {
    return null;
  }
  if (!isUuid(body.organizationId) || typeof body.payload !== 'string') {
    return null;
  }
  const payloadBytes = Buffer.byteLength(body.payload, 'utf8');
  if (payloadBytes === 0 || payloadBytes > MAX_SCAN_PAYLOAD_BYTES) {
    return null;
  }
  try {
    return {
      requestedOrganizationId: OrganizationId(body.organizationId),
      payload: createNfcPayload(body.payload),
    };
  } catch {
    return null;
  }
}

function parseOfflineCaptureLeaseIssueBody(
  body: unknown,
): OfflineCaptureLeaseIssueCommand | null {
  if (
    !isRecord(body)
    || !hasExactKeys(body, ['commandId', 'installationBinding', 'lookupKey'])
    || !isCanonicalOfflineUuid(body.commandId)
    || !isOfflineBase64Url32Bytes(body.installationBinding)
    || !isOfflineBase64Url32Bytes(body.lookupKey)
  ) {
    return null;
  }
  return {
    commandId: body.commandId,
    installationBinding: body.installationBinding,
    lookupKey: body.lookupKey,
  };
}

function parseOfflineCaptureLeasePageBody(
  body: unknown,
): OfflineCaptureLeasePageCommand | null {
  if (
    !isRecord(body)
    || !hasExactKeys(body, ['cursor', 'leaseId', 'limit'])
    || !isCanonicalOfflineUuid(body.leaseId)
    || !isOfflineAsciiCursor(body.cursor)
    || !Number.isSafeInteger(body.limit)
    || (body.limit as number) < 1
    || (body.limit as number) > OFFLINE_LEASE_PAGE_MAXIMUM_ITEMS
  ) {
    return null;
  }
  return {
    leaseId: body.leaseId,
    cursor: body.cursor,
    limit: body.limit as number,
  };
}

function parseOfflineLifecycleBody(body: unknown): OfflineLifecycleEventCommand | null {
  if (
    !isRecord(body)
    || !hasExactKeys(
      body,
      [
        'clock',
        'deviceSequence',
        'expectedMembershipId',
        'installationBinding',
        'leaseId',
        'leaseItemId',
        'organizationId',
        'provenanceVersion',
        'receipt',
        'workEvent',
      ],
    )
    || !isCanonicalOfflineUuid(body.organizationId)
    || !isCanonicalOfflineUuid(body.expectedMembershipId)
    || !isCanonicalOfflineUuid(body.leaseId)
    || !isCanonicalOfflineUuid(body.leaseItemId)
    || !isOfflineBase64Url32Bytes(body.installationBinding)
    || !isPositiveSafeInteger(body.deviceSequence)
    || body.provenanceVersion !== OFFLINE_PROVENANCE_VERSION
    || !isRecord(body.clock)
    || !hasExactKeys(
      body.clock,
      [
        'bootMarker',
        'clockProofStatus',
        'clockProofVersion',
        'monotonicAnchorMilliseconds',
        'monotonicDeltaMilliseconds',
        'wallClockAnchor',
      ],
    )
    || typeof body.clock.bootMarker !== 'string'
    || body.clock.bootMarker.length < 1
    || Buffer.byteLength(body.clock.bootMarker, 'utf8') > 256
    || body.clock.clockProofVersion !== 1
    || (
      body.clock.clockProofStatus !== 'verified_same_boot'
      && body.clock.clockProofStatus !== 'review_only'
    )
    || !Number.isSafeInteger(body.clock.monotonicAnchorMilliseconds)
    || (body.clock.monotonicAnchorMilliseconds as number) < 0
    || !Number.isSafeInteger(body.clock.monotonicDeltaMilliseconds)
    || (body.clock.monotonicDeltaMilliseconds as number) < 0
    || !isOfflineIsoTimestamp(body.clock.wallClockAnchor)
    || !isRecord(body.workEvent)
    || !hasExactKeys(
      body.workEvent,
      ['assignmentId', 'id', 'nfcTagId', 'occurredAt', 'target'],
    )
    || !isCanonicalOfflineUuid(body.workEvent.id)
    || !isCanonicalOfflineUuid(body.workEvent.assignmentId)
    || !isCanonicalOfflineUuid(body.workEvent.nfcTagId)
    || !isOfflineIsoTimestamp(body.workEvent.occurredAt)
    || !isRecord(body.workEvent.target)
    || !hasExactKeys(body.workEvent.target, ['targetId', 'targetType'])
    || body.workEvent.target.targetType !== 'customer'
    || !isCanonicalOfflineUuid(body.workEvent.target.targetId)
    || !isRecord(body.receipt)
    || !hasExactKeys(body.receipt, ['attemptNumber', 'id'])
    || !isCanonicalOfflineUuid(body.receipt.id)
    || body.receipt.attemptNumber !== 1
  ) {
    return null;
  }
  return {
    organizationId: body.organizationId,
    expectedMembershipId: body.expectedMembershipId,
    leaseId: body.leaseId,
    leaseItemId: body.leaseItemId,
    installationBinding: body.installationBinding,
    deviceSequence: body.deviceSequence,
    provenanceVersion: OFFLINE_PROVENANCE_VERSION,
    clock: {
      bootMarker: body.clock.bootMarker,
      monotonicAnchorMilliseconds: body.clock.monotonicAnchorMilliseconds as number,
      monotonicDeltaMilliseconds: body.clock.monotonicDeltaMilliseconds as number,
      wallClockAnchor: body.clock.wallClockAnchor,
      clockProofStatus: body.clock.clockProofStatus,
      clockProofVersion: 1,
    },
    workEvent: {
      id: body.workEvent.id,
      assignmentId: body.workEvent.assignmentId,
      nfcTagId: body.workEvent.nfcTagId,
      target: {
        targetType: 'customer',
        targetId: body.workEvent.target.targetId,
      },
      occurredAt: body.workEvent.occurredAt,
    },
    receipt: {
      id: body.receipt.id,
      attemptNumber: 1,
    },
  };
}

function parseOfflineLifecycleBodyV2(
  body: unknown,
): OfflineLifecycleEventCommandV2 | null {
  if (!isOfflineLifecycleEventCommandV2(body)) return null;
  return body as OfflineLifecycleEventCommandV2;
}

function parseOfflineLifecycleBodyV3(
  body: unknown,
): OfflineLifecycleEventCommandV3 | null {
  if (!isOfflineLifecycleEventCommandV3(body)) return null;
  return body as OfflineLifecycleEventCommandV3;
}

function parseOfflineLifecycleBodyV4(
  body: unknown,
): OfflineLifecycleEventCommand
  | OfflineLifecycleEventCommandV2
  | OfflineLifecycleEventCommandV3
  | null {
  if (!isRecord(body)) return null;
  if (body.provenanceVersion === 1) return parseOfflineLifecycleBody(body);
  if (body.provenanceVersion === 2) return parseOfflineLifecycleBodyV2(body);
  if (body.provenanceVersion === 3) return parseOfflineLifecycleBodyV3(body);
  return null;
}

function parseOfflineReconciliationBody(
  body: unknown,
): OfflineReconciliationCommand | null {
  if (
    !isRecord(body)
    || !hasExactKeys(body, ['workEventIds'])
    || !Array.isArray(body.workEventIds)
    || body.workEventIds.length < 1
    || body.workEventIds.length > OFFLINE_RECONCILIATION_MAXIMUM_EVENT_IDS
    || !body.workEventIds.every(isCanonicalOfflineUuid)
    || new Set(body.workEventIds).size !== body.workEventIds.length
  ) {
    return null;
  }
  return { workEventIds: Object.freeze([...body.workEventIds]) };
}

// The capture remains valid when its evidence is malformed. The verifier then
// routes the event for human review, retaining no raw proof in the event.
function splitCaptureProof(body: unknown, enabled: boolean) {
  if (enabled && isRecord(body) && Object.hasOwn(body, 'sunProof')) {
    const { sunProof, ...capture } = body;
    return { capture, evidence: { sunProof } };
  }
  return { capture: body, evidence: {} };
}

function parseLifecycleBody(
  accessToken: string,
  body: unknown,
  requiredAttemptNumber?: number,
): LifecycleIngestionCommand | null {
  if (
    !isRecord(body)
    || !hasExactKeys(body, ['organizationId', 'receipt', 'workEvent'])
    || !isUuid(body.organizationId)
    || !isRecord(body.workEvent)
    || !isUuid(body.workEvent.id)
    || !isUuid(body.workEvent.assignmentId)
    || !isUuid(body.workEvent.nfcTagId)
    || !isIsoTimestamp(body.workEvent.occurredAt)
    || !isRecord(body.receipt)
    || !hasExactKeys(body.receipt, ['attemptNumber', 'id'], ['clientTimeEntryId'])
    || !isUuid(body.receipt.id)
    || !Number.isSafeInteger(body.receipt.attemptNumber)
    || (body.receipt.attemptNumber as number) <= 0
    || (
      requiredAttemptNumber !== undefined
      && body.receipt.attemptNumber !== requiredAttemptNumber
    )
    || (
      body.receipt.clientTimeEntryId !== undefined
      && !isUuid(body.receipt.clientTimeEntryId)
    )
  ) {
    return null;
  }

  const legacyWork = hasExactKeys(
    body.workEvent,
    ['assignmentId', 'id', 'nfcTagId', 'occurredAt', 'target'],
  );
  const workV2 = hasExactKeys(
    body.workEvent,
    ['assignmentId', 'id', 'nfcTagId', 'occurredAt', 'subject', 'target'],
  );
  const breakV2 = hasExactKeys(
    body.workEvent,
    ['assignmentId', 'id', 'nfcTagId', 'occurredAt', 'subject'],
  );
  if (!legacyWork && !workV2 && !breakV2) return null;
  if (workV2 || breakV2) {
    if (
      !isRecord(body.workEvent.subject)
      || !hasExactKeys(body.workEvent.subject, ['type'])
      || body.workEvent.subject.type !== (breakV2 ? 'break' : 'work')
    ) return null;
  }
  if ((legacyWork || workV2) && (
    !isRecord(body.workEvent.target)
    || !hasExactKeys(body.workEvent.target, ['targetId', 'targetType'])
    || body.workEvent.target.targetType !== 'customer'
    || !isUuid(body.workEvent.target.targetId)
  )) return null;

  try {
    const common = {
      accessToken,
      requestedOrganizationId: OrganizationId(body.organizationId),
      workEvent: {
        id: WorkEventId(body.workEvent.id),
        assignmentId: NfcAssignmentId(body.workEvent.assignmentId),
        nfcTagId: NfcTagId(body.workEvent.nfcTagId),
        occurredAt: createTimestamp(body.workEvent.occurredAt),
      },
      receipt: {
        id: body.receipt.id,
        attemptNumber: body.receipt.attemptNumber as number,
        ...(body.receipt.clientTimeEntryId === undefined
          ? {}
          : { clientTimeEntryId: TimeEntryId(body.receipt.clientTimeEntryId) }),
      },
    };
    return breakV2
      ? {
          ...common,
          workEvent: {
            ...common.workEvent,
            subject: { type: 'break' },
          },
        }
      : {
          ...common,
          workEvent: {
            ...common.workEvent,
            subject: { type: 'work' },
            target: customerAssignmentTarget(CustomerId(
              (body.workEvent.target as Record<string, unknown>).targetId as string,
            )),
          },
        };
  } catch {
    return null;
  }
}

function parseSunStep(body: Record<string, unknown>) {
  if (!isCanonicalUuid(body.sessionId) || typeof body.round !== 'number' || !Number.isSafeInteger(body.round)
    || body.round < 1 || body.round > 40 || !Array.isArray(body.responses) || body.responses.length < 1
    || body.responses.length > 6 || !body.responses.every((value): value is string => typeof value === 'string')) return null;
  return {sessionId: body.sessionId, round: body.round, responses: body.responses};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const actual = Object.keys(value).sort();
  if (actual.length < required.length || actual.length > required.length + optional.length) {
    return false;
  }
  return required.every((key) => Object.hasOwn(value, key))
    && actual.every((key) => required.includes(key) || optional.includes(key));
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && uuidPattern.test(value);
}

function isCanonicalUuid(value: unknown): value is string {
  return typeof value === 'string' && canonicalUuidPattern.test(value);
}

function validateTimeout(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error('Backend API operation timeout must be a positive safe integer');
  }
  return value;
}

async function withTimeout<Value>(operation: Promise<Value>, timeoutMilliseconds: number): Promise<Value> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(new Error('Backend API dependency timed out')),
          timeoutMilliseconds,
        );
        timeout.unref();
      }),
    ]);
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
  }
}

function emitDiagnostic(
  sink: BackendApiDiagnosticSink | undefined,
  diagnostic: BackendApiDiagnostic,
): void {
  try {
    sink?.(diagnostic);
  } catch {
    // Diagnostics are non-authoritative and cannot alter the disclosure-safe transport response.
  }
}

function optionsWithDiagnosticRoute(
  options: BackendHttpServerOptions,
  route: Route,
): BackendHttpServerOptions {
  const sink = options.onDiagnostic;
  if (sink === undefined) {
    return options;
  }
  return {
    ...options,
    onDiagnostic: (diagnostic) => sink({ ...diagnostic, route }),
  };
}

function emitOfflineDiagnostic(
  sink: BackendApiDiagnosticSink | undefined,
  correlationId: string,
): void {
  emitDiagnostic(sink, {
    code: 'offline_synchronization_failed',
    correlationId,
  });
}

function applyResponseHeaders(response: ServerResponse, correlationId: string): void {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Request-Id', correlationId);
}

function csvHeaders(
  response: ServerResponse,
  filename: string,
  schemaVersion: 1 | 2 | 3 | 4 | 5 | 6 | 7,
  options: BackendHttpServerOptions,
  correlationId: string,
): boolean {
  if (response.writableEnded || response.destroyed) {
    return false;
  }
  const versionSuffix = schemaVersion === 1 ? '' : `_v${schemaVersion}`;
  const expected = new RegExp(`^taptime-time-entries${versionSuffix}_[0-9TZ]+_[0-9TZ]+\\.csv$`);
  if (!expected.test(filename)) {
    emitDiagnostic(options.onDiagnostic, { code: 'invalid_export_filename', correlationId });
    respondError(response, 503, 'service_unavailable');
    return false;
  }
  response.statusCode = 200;
  response.setHeader('Content-Type', 'text/csv; charset=utf-8');
  response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  response.setHeader('Pragma', 'no-cache');
  return true;
}

function respondCsv(response: ServerResponse, bytes: Uint8Array, filename: string,
  schemaVersion: 1 | 2 | 3 | 4 | 5 | 6 | 7, options: BackendHttpServerOptions, correlationId: string): void {
  if (!csvHeaders(response, filename, schemaVersion, options, correlationId)) return;
  response.setHeader('Content-Length', String(bytes.byteLength));
  response.end(Buffer.from(bytes));
}

function respondError(response: ServerResponse, statusCode: number, code: ErrorCode): void {
  respondJson(response, statusCode, { error: { code } });
}

function respondJson(
  response: ServerResponse,
  statusCode: number,
  body: unknown,
  maximumBytes: number = OFFLINE_RESPONSE_MAXIMUM_BYTES,
): void {
  if (response.writableEnded || response.destroyed) {
    return;
  }
  const payload = JSON.stringify(body);
  if (Buffer.byteLength(payload, 'utf8') > maximumBytes) {
    const unavailable = JSON.stringify({ error: { code: 'service_unavailable' } });
    response.statusCode = 503;
    response.setHeader('Content-Length', String(Buffer.byteLength(unavailable, 'utf8')));
    response.end(unavailable);
    return;
  }
  response.statusCode = statusCode;
  response.setHeader('Content-Length', String(Buffer.byteLength(payload, 'utf8')));
  response.end(payload);
}

// D-077: old closed reason enums understand this temporal escalation. Keep every
// key/status/archive byte unchanged; the precise reason stays persisted internally.
function acceptsTimeDetails(accept: string | undefined): boolean {
  return accept === TIME_DETAILS_ACCEPT || acceptsLocationDecisions(accept) || accept === RECOVERY_LIFECYCLE_ACCEPT;
}

function acceptsLocationDecisions(accept: string | undefined): boolean {
  return accept === TIME_DETAILS_ACCEPT_V3 || accept === ASSIGNMENT_REVIEW_ACCEPT;
}

function negotiatedLifecycleResult<T>(response: ServerResponse, value: T, includeTimeDetails?: boolean, includeLocationDecisions = false, includeProofReasons = false): T {
  // Customer deletion is persisted precisely; existing mobile protocol versions use the historical-config reason.
  const map = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(map);
    if (item === null || typeof item !== 'object') return item;
    const escalation = (item as {status?: unknown}).status === 'escalation_required';
    return Object.fromEntries(Object.entries(item).map(([key, value]) => {
      if (key !== 'reason') return [key, map(value)];
      if (value === 'target_not_assigned' && response.req.headers.accept !== ASSIGNMENT_REVIEW_ACCEPT) {
        return [key, 'work_event_precedes_previous_accepted_work_event'];
      }
      // Restore responses previously returned all of their other reasons verbatim.
      if (includeTimeDetails === undefined) return [key, value];
      if (!includeProofReasons && isCaptureProofReviewReason(value)) {
        return [key, escalation ? 'work_event_precedes_previous_accepted_work_event' : 'historical_configuration_not_valid'];
      }
      if (value === 'customer_deleted') return [key, 'historical_configuration_not_valid'];
      if ((escalation && value === 'capture_time_out_of_bounds')
        || (!includeTimeDetails && value === 'administration_stopped')
        || (!includeLocationDecisions && value === 'work_location_unavailable')) {
        return [key, 'work_event_precedes_previous_accepted_work_event'];
      }
      return [key, map(value)];
    }));
  };
  return map(value) as T;
}

function respondOperatorResult(response: ServerResponse, result: Record<string,unknown> & {status:string}, maximumBytes?:number): void {
  if (['active','succeeded','invitation_already_accepted'].includes(result.status) || (result.status==='mfa_required' && result.aal==='aal1')) {
    respondJson(response,200,result,maximumBytes); return;
  }
  const status = result.status==='unauthorized'?401 : ['forbidden','mfa_required'].includes(result.status)?403
    : result.status==='not_found'?404 : ['conflict','command_id_conflict','identity_unavailable','email_unavailable'].includes(result.status)?409
    : result.status==='invitation_rate_limited'?429 : (Object.hasOwn(BRANDING_ERRORS,result.status) || ['invalid_request','invalid_email'].includes(result.status))?400:503;
  respondJson(response,status,{error:{code:result.status}});
}

function respondRestoreReviewRequired(response: ServerResponse, negotiated: boolean): void {
  if (!negotiated) { respondError(response, 503, 'service_unavailable'); return; }
  respondJson(response, 202, {version: 'lifecycle-recovery.v1', status: 'restore_review_required', evidenceStored: false});
}
