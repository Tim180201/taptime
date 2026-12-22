import { BRANDING_MAX_BYTES, parseBrandingResponse, type BrandingResponse } from '@taptime/core';
import { WORK_MODE_ACCEPT } from '@taptime/mobile-work-contract';
import type {WorkMode} from '@taptime/core';
import { isStoredPersonnelNumber, isWorkWageType, type MembershipPayroll, type PayrollSettings } from '@taptime/administration-contract/payroll';
import type {SafeWorkTarget} from '@taptime/mobile-work-contract';
import {MONTH_CLOSE_RESPONSE_BYTES,isMonthClosePage,type MonthClosePage,type MonthCloseRequest,isSelfTimeChangesPage,type SelfTimeChangesRequest,type SelfTimeChangesPage} from '@taptime/time-review-contract';
import { parseReviewDaysRequest, parseReviewDaysResponse, REVIEW_DAYS_MAXIMUM_BYTES, type ReviewDaysRequest, type ReviewDaysResponse } from '@taptime/time-review-contract';
import { TIME_ENTRY_EXPORT_MAXIMUM_BYTES } from '@taptime/time-entry-export-contract';
import { parseArchiveRequest, isArchiveResponse, MANAGED_PEOPLE_ACCEPT_V7, type ArchiveKind, type ArchiveRequests, type ArchiveResponses } from '@taptime/mobile-work-contract';
import {parseQuotaAlertsResponse,parseTargetAssignmentsResponse} from '../../mobile/src/search/search';
import {
  ASSIGNMENT_REVIEW_ACCEPT, isStrictAssignmentRequest, isStrictAssignmentState,
  type StrictAssignmentRequest, type StrictAssignmentState,
} from '@taptime/mobile-work-contract';
import {parseQuotaAlertsQuery,parseTargetAssignmentQuery,isTargetAssignmentChangeRequest,type QuotaAlertsQueryRequest,type QuotaAlertsQueryResponse,type TargetAssignmentQueryRequest,type TargetAssignmentQueryResponse,type TargetAssignmentChangeRequest,type TargetAssignmentChangeResult} from '@taptime/mobile-work-contract';
import { parseMembershipSearchResponse, parseSearchRequest, MANAGED_PEOPLE_ACCEPT_V6, type SearchKind, type SearchRequests, type SearchResponses } from '@taptime/mobile-work-contract';
import { parseSearchResponse, searchPaths } from '../../mobile/src/search/search';
import {isRemoveNfcTagRequest,isRemoveNfcTagResult,type RemoveNfcTagRequest,type RemoveNfcTagResult} from '@taptime/mobile-work-contract';
import {isCustomerVersion, isManageCustomerRequestV2, isManageCustomerResult, isSetCustomerQuotaRequestV2,
  type ManageCustomerRequestV2, type ManageCustomerResultV2, type SetCustomerQuotaRequestV2, type SetCustomerQuotaResultV2} from '@taptime/mobile-work-contract';
import { RECOVERY_REVIEW_MAXIMUM_RESPONSE_BYTES, RECOVERY_LIFECYCLE_ACCEPT, parseRestoreReviewReceipt, type RestoreReviewRequest, parseReviewItemQueryResponseV5 } from '@taptime/time-review-contract';
import {isVoidTimeRequest,isVoidTimeResult,isVoidedTimeQuery,isVoidedTimeResponse,type VoidTimeResult,type VoidedTimeResponse,type VoidedTimeQuery} from '@taptime/mobile-work-contract';
import { isCustomerHoursRequest, isCustomerHoursResponse, type CustomerHoursRequest, type CustomerHoursResponse } from '@taptime/mobile-work-contract';
import { validateManualLifecycleRequestV2, isBackfillTimeRequestV2, WEB_SESSION_V3, isBackfillTargetQueryRequest, isBackfillTargetQueryResponse, type BackfillTargetQueryRequest, isAdministrationStopRequest, isAdministrationStopResult, type AdministrationStopResult, TIME_CALENDAR_ACCEPT, isTimeRecordDetails, isCaptureTimeResponse, isCalendarTimeResponse, isDetailedTimeResponse, isBackfillTimeRequest, isCommentTimeRequest, isTimeSupplementResult, type TimeSupplementResult } from '@taptime/mobile-work-contract';
import { MANAGED_PEOPLE_ACCEPT_V5,isManagedActiveSummaryRequestV5,isManagedActiveSummaryV5,type ManagedActiveSummaryRequestV5, MANAGED_PEOPLE_ACCEPT_V4,isManagedActiveSummaryV4,isManagedActiveSummaryV3,isManagedActiveSummaryV2,isManagedActiveSummary,isManagedActiveSummaryRequest,isManagedPersonTimeRequest,type ManagedActiveSummary,type ManagedActiveSummaryRequest,type ManagedPersonTimeRequest } from '@taptime/administration-contract/managed-people';
import { parseAdministrationSetupProjectionV2 } from '@taptime/administration-contract/setup-projection';
import {
	validateManualBreakLifecycleRequest,
	validateManualLifecycleRequest,
	validateMobileOwnTimeQueryRequest,
	validateMobileWorkTargetQueryRequest,
	validateOwnTimeResponse,validateWorkTargetResponse,
	type ManualBreakLifecycleRequest,
	type ManualLifecycleRequest,
	type MobileOwnTimeQueryRequest,
	type MobileOwnTimeQueryResponse,
	type MobileWorkTargetQueryRequest,
	type MobileWorkTargetQueryResponse,
} from '@taptime/mobile-work-contract';
import { ACCOUNT_INVITATION_NOTICES,type AccountInvitationApiResult,type AccountInvitationFailureCode } from './accountInvitation';
import type {
	AdministrationLocation,
	AdministrationManagementScope,
	AdministrationSection,
	CursorPage,
	SafeEmployeeProjection,
	SafeProject,
	SafeProjection,
	SafeReviewItem,
	SafeTimeRecord,
} from './contracts';
import { isSafeEmployeeProjectionPage } from './employeeProjectionSafety';
import { parseManualResult,type ManualResult } from './manualCapture';
import { isCanonicalSafeTapTimeName } from './safeTapTimeName';

const maximumJsonBodyBytes = 16 * 1024;
const maximumEmployeeProjectionBytes = 64 * 1024;
const maximumSessionBodyBytes = 256 * 1024;
const maximumTimeReviewBodyBytes = 256 * 1024;
const maximumCsvBodyBytes = TIME_ENTRY_EXPORT_MAXIMUM_BYTES;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const cursor = /^v1:[ct]:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const employeeCursor = /^v1:m:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const canonicalTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const opaqueCursor = /^[A-Za-z0-9_-]{1,512}$/;
const projectCursor = /^v1:[A-Za-z0-9_-]{1,252}$/;
const locationCursor = /^v1:l:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const locationSetupCursor = /^v1:(?:l|m|w:(?:customer|project|general_work)|g:[0-4]):[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type Session = {
  readonly role: 'administrator' | 'standortleitung' | 'employee';
  readonly membershipId: string;
  readonly organizationId: string;
  readonly workModeEnabled?: boolean;
  readonly locationsEnabled: boolean;
  readonly availableSections: readonly AdministrationSection[];
  readonly managementScope: AdministrationManagementScope;
};
export type ApiResult<Value> =
  | { readonly status: 'succeeded'; readonly value: Value }
  | { readonly status: 'rejected' }
  | { readonly status: 'unreachable' }
  | { readonly status: 'invalid_response' }
  | {
      readonly status: 'conflict';
      readonly code:
        | 'location_required'
        | 'forbidden'
        | 'invalid_request'
        | 'command_id_conflict'
        | 'assignment_conflict'
        | 'assignment_in_use'
        | 'assignment_target_unavailable'
        | 'export_limit_exceeded'
        | 'time_review_conflict'
        | 'outside_window' | 'overlap' | 'review_open' | 'reason_required' | 'invalid_interval' | 'not_adjustable'
        | 'invalid_evidence'
        | 'project_in_use'
        | 'project_unavailable'
        | 'personnel_number_conflict'
        | 'stale_row_version'
        | 'already_departed' | 'running_time_active' | 'running_time_too_long' | 'stop_awaiting_archive' | 'after_departure'
        | 'last_administrator'
        | 'self_revocation_forbidden'
        | 'location_scope_forbidden'
        | 'home_work_conflict'
        | 'location_in_use'
        | 'location_unavailable'
        | 'management_role_required'
        | 'membership_unavailable'
        | 'setup_incomplete'
        | 'target_unavailable';
    };

export interface AdminWebApiPort {
  branding?(token: string): Promise<ApiResult<BrandingResponse>>;
  monthClose?(token:string,request:MonthCloseRequest,close:boolean):Promise<ApiResult<MonthClosePage>>;
  querySelfTimeChanges?(token:string,request:SelfTimeChangesRequest):Promise<ApiResult<SelfTimeChangesPage>>;
  queryReviewDays?(token: string, request: ReviewDaysRequest): Promise<ApiResult<ReviewDaysResponse>>;
  queryArchive?<K extends ArchiveKind>(token: string, kind: K, request: ArchiveRequests[K]): Promise<ApiResult<ArchiveResponses[K]>>;
  quotaAlerts?(token:string,request:QuotaAlertsQueryRequest):Promise<ApiResult<QuotaAlertsQueryResponse>>;
  strictAssignments?(token:string,request:StrictAssignmentRequest):Promise<ApiResult<StrictAssignmentState>>;
  targetAssignments?(token:string,request:TargetAssignmentQueryRequest):Promise<ApiResult<TargetAssignmentQueryResponse>>;
  changeTargetAssignment?(token:string,request:TargetAssignmentChangeRequest):Promise<ApiResult<TargetAssignmentChangeResult>>;
  querySearch?<K extends SearchKind>(token:string,kind:K,request:SearchRequests[K]):Promise<ApiResult<SearchResponses[K]>>;
  removeTag?(token:string,request:RemoveNfcTagRequest):Promise<ApiResult<RemoveNfcTagResult>>;
  manageCustomer?(token:string,request:ManageCustomerRequestV2):Promise<ApiResult<ManageCustomerResultV2>>;
  setCustomerQuota?(token:string,request:SetCustomerQuotaRequestV2):Promise<ApiResult<SetCustomerQuotaResultV2>>;
  customerHours?(token: string, request: CustomerHoursRequest): Promise<ApiResult<CustomerHoursResponse>>;
  onOrganizationPaused?(listener: (token: string) => Promise<void>): () => void;
  stopTime?(token: string, request: unknown): Promise<ApiResult<AdministrationStopResult>>;
  voidTime?(token:string,request:unknown):Promise<ApiResult<VoidTimeResult>>;
  voidedTime?(token:string,request:VoidedTimeQuery):Promise<ApiResult<VoidedTimeResponse>>;
  supplementTime?(token: string, kind: 'backfill'|'comment', request: unknown): Promise<ApiResult<TimeSupplementResult>>;
  ownTime?(token: string, request: MobileOwnTimeQueryRequest): Promise<ApiResult<MobileOwnTimeQueryResponse>>;
  backfillTargets?(token:string,request:BackfillTargetQueryRequest):Promise<ApiResult<MobileWorkTargetQueryResponse>>;
  workTargets?(token: string, request: MobileWorkTargetQueryRequest & {search?:string|null}): Promise<ApiResult<MobileWorkTargetQueryResponse>>;
  manualLifecycle?(token: string, request: ManualLifecycleRequest | ManualBreakLifecycleRequest): Promise<ApiResult<ManualResult>>;
  managedPersonTime?(token: string, request: ManagedPersonTimeRequest): Promise<ApiResult<MobileOwnTimeQueryResponse & { readonly canManageTime?: boolean }>>;
  managedActiveSummary?(token: string, request: ManagedActiveSummaryRequest | ManagedActiveSummaryRequestV5 | SearchRequests['managed_people']): Promise<ApiResult<ManagedActiveSummary>>;
  createEmployeeAccountInvitation?(token: string, membershipId: string, commandId: string,
    displayName: string, email: string, locationId: string | null): Promise<AccountInvitationApiResult>;
  recordPasswordReset(token: string): Promise<ApiResult<true>>;
  session(token: string): Promise<ApiResult<Session>>;
  projection(token: string, membershipId: string, nextCursor: string | null): Promise<ApiResult<SafeProjection>>;
  createCustomer(
    token: string,
    membershipId: string,
    commandId: string,
    displayName: string,
    locationId?: string,
  ): Promise<ApiResult<true>>;
  employeeProjection(
    token: string,
    membershipId: string,
    nextCursor: string | null,
    locationId: string | null,
  ): Promise<ApiResult<SafeEmployeeProjection>>;
  revokeMembership(
    token: string, membershipId: string, commandId: string,
    targetMembershipId: string, expectedRowVersion: number,
  ): Promise<ApiResult<true>>;
  readMembershipPayroll?(token: string, membershipId: string, targetMembershipId: string): Promise<ApiResult<MembershipPayroll>>;
  setPersonnelNumber?(token: string, membershipId: string, commandId: string, targetMembershipId: string, expectedRowVersion: number, personnelNumber: string | null): Promise<ApiResult<true>>;
  readPayrollSettings?(token: string, membershipId: string, fromInclusive: string, toExclusive: string): Promise<ApiResult<PayrollSettings>>;
  setWorkWageType?(token: string, membershipId: string, commandId: string, expectedRowVersion: number, workWageType: string | null): Promise<ApiResult<true>>;
  readMembershipName?(token: string, membershipId: string, targetMembershipId: string): Promise<ApiResult<{ displayName: string | null; rowVersion: number }>>;
  renameMembership?(token: string, membershipId: string, commandId: string, targetMembershipId: string,
    expectedRowVersion: number, displayName: string): Promise<ApiResult<true>>;
  changeMembershipRole(
    token: string, membershipId: string, commandId: string,
    targetMembershipId: string, expectedRowVersion: number,
    role: 'administrator' | 'standortleitung' | 'employee',
  ): Promise<ApiResult<true>>;
  reassignNfcTag(
    token: string,
    membershipId: string,
    commandId: string,
    nfcTagId: string,
    expectedActiveAssignmentId: string,
    targetCustomerId: string,
  ): Promise<ApiResult<{ readonly assignmentChanged: boolean }>>;
  timeRecords(
    token: string,
    membershipId: string,
    fromInclusive: string,
    toExclusive: string,
    nextCursor: string | null,
  ): Promise<ApiResult<CursorPage<SafeTimeRecord>>>;
  reviewItems(
    token: string,
    membershipId: string,
    nextCursor: string | null,
  ): Promise<ApiResult<CursorPage<SafeReviewItem>>>;
  correctTimeRecord(
    token: string,
    membershipId: string,
    commandId: string,
    record: SafeTimeRecord,
    startedAt: string,
    stoppedAt: string,
    reason: string | null, workMode?: WorkMode, target?: Pick<SafeWorkTarget,'targetType'|'targetId'>,
  ): Promise<ApiResult<true>>;
  resolveRestoreReview?(token: string, request: RestoreReviewRequest): Promise<ApiResult<true>>;
  adjudicateReviewItem(
    token: string,
    membershipId: string,
    commandId: string,
    reviewItemId: string,
    resolution: object,
    reason: string,
  ): Promise<ApiResult<true>>;
  exportTimeEntries(
    token: string,
    membershipId: string,
    fromInclusive: string,
    toExclusive: string,
    version?: 3 | 4 | 5 | 6 | 7,
  ): Promise<ApiResult<{ readonly blob: Blob; readonly filename: string }>>;
  readonly projects?: (
    token: string,
    membershipId: string,
    nextCursor: string | null,
  ) => Promise<ApiResult<CursorPage<SafeProject>>>;
  readonly createProject?: (
    token: string,
    membershipId: string,
    commandId: string,
    projectId: string,
    displayName: string,
    locationId?: string,
  ) => Promise<ApiResult<SafeProject>>;
  readonly deactivateProject?: (
    token: string,
    membershipId: string,
    commandId: string,
    project: SafeProject,
  ) => Promise<ApiResult<SafeProject>>;
  readonly assignableLocations?: (
    token: string,
    membershipId: string,
    nextCursor: string | null,
  ) => Promise<ApiResult<CursorPage<AdministrationLocation>>>;
  readonly locationSetupPage?: (
    token: string,
    membershipId: string,
    kind: 'locations' | 'memberships' | 'work_targets' | 'activation_gaps',
    nextCursor: string | null,
  ) => Promise<ApiResult<{ readonly locationsEnabled: boolean;
    readonly items: readonly unknown[]; readonly nextCursor: string | null }>>;
  readonly mutateLocationSetup?: (
    token: string,
    membershipId: string,
    commandId: string,
    mutation: Record<string, unknown>,
  ) => Promise<ApiResult<true>>;
}

export class AdminWebApiClient implements AdminWebApiPort {
  private readonly pauseListeners = new Set<(token: string) => Promise<void>>();
  private readonly fetchRequest: typeof fetch;
  onOrganizationPaused(listener: (token: string) => Promise<void>): () => void {
    this.pauseListeners.add(listener); return () => this.pauseListeners.delete(listener);
  }
  constructor(fetchRequest: typeof fetch = (input, init) => globalThis.fetch(input, init)) {
    this.fetchRequest = async (input, init) => {
      const response = await fetchRequest(input, init);
      if (response.status === 403 && !response.redirected) {
        const body = await readBoundedResponseText(response.clone(), 4096);
        let paused = false;
        try { paused = body !== null && JSON.parse(body)?.error?.code === 'organization_paused'; } catch { /* malformed denial */ }
        if (paused) {
          const token = new Headers(init?.headers).get('authorization')?.replace(/^Bearer /, '');
          if (token) for (const listener of this.pauseListeners) await listener(token);
        }
      }
      return response;
    };
  }
  async stopTime(token: string, request: unknown): Promise<ApiResult<AdministrationStopResult>> {
    if(!isAdministrationStopRequest(request)) return {status:'invalid_response'};
    return this.request('/v1/time-records/stop',token,'POST',request as unknown as Record<string,unknown>,
      value=>isAdministrationStopResult(value)?value:null,false,false,maximumJsonBodyBytes,
      false,false,false,false,[200,409,422]);
  }

  async voidTime(token:string,request:unknown):Promise<ApiResult<VoidTimeResult>> {
    if(!isVoidTimeRequest(request))return {status:'invalid_response'};
    return this.request('/v1/time-records/void',token,'POST',request,value=>isVoidTimeResult(value)?value:null,
      false,false,maximumJsonBodyBytes,false,false,false,false,[200,409,422]);
  }
  async voidedTime(token:string,request:VoidedTimeQuery):Promise<ApiResult<VoidedTimeResponse>> {
    if(!isVoidedTimeQuery(request))return {status:'invalid_response'};
    return this.request('/v1/time-records/voided/query',token,'POST',request,value=>isVoidedTimeResponse(value)?value:null);
  }
  async supplementTime(token: string, kind: 'backfill'|'comment', request: unknown): Promise<ApiResult<TimeSupplementResult>> {
    if (!(kind === 'backfill' ? isBackfillTimeRequestV2(request) : isCommentTimeRequest(request))) return {status:'invalid_response'};
    return this.request(`/v${kind === 'backfill' && isRecord(request) && 'workMode' in request ? 2 : 1}/time-records/${kind}`,token,'POST',request as object,
      value => isTimeSupplementResult(value) ? value : null,false,false,maximumJsonBodyBytes,
      false,false,false,false,[200,422]);
  }
  async removeTag(token:string,request:RemoveNfcTagRequest):Promise<ApiResult<RemoveNfcTagResult>> {
    if(!isRemoveNfcTagRequest(request))return {status:'invalid_response'};
    return this.request('/v1/administration/nfc-tags/remove',token,'POST',request,value=>isRemoveNfcTagResult(value)?value:null,
      false,false,maximumJsonBodyBytes,false,false,false,false,[200,400,409,503]);
  }
  async manageCustomer(token:string,request:ManageCustomerRequestV2):Promise<ApiResult<ManageCustomerResultV2>> {
    if(!isManageCustomerRequestV2(request))return {status:'invalid_response'};
    return this.request<ManageCustomerResultV2>('/v2/administration/customers/manage',token,'POST',request,value=>
      isRecord(value) && exact(value,['status']) && value.status==='stale' ? {status:'stale'} : isManageCustomerResult(value)?value:null,
      false,false,maximumJsonBodyBytes,false,false,false,false,[200,400,409]);
  }
  async setCustomerQuota(token:string,request:SetCustomerQuotaRequestV2):Promise<ApiResult<SetCustomerQuotaResultV2>> {
    if(!isSetCustomerQuotaRequestV2(request))return {status:'invalid_response'};
    return this.request<SetCustomerQuotaResultV2>('/v2/administration/customers/quota',token,'POST',request,value=>
      isRecord(value) && exact(value,['status']) && (value.status==='succeeded'||value.status==='stale'||value.status==='command_id_conflict')
        ? {status:value.status} : null, false,false,maximumJsonBodyBytes,false,false,false,false,[200,409]);
  }
  async querySearch<K extends SearchKind>(token:string,kind:K,request:SearchRequests[K]):Promise<ApiResult<SearchResponses[K]>> {
    const parsed=parseSearchRequest(kind,request);
    if(!parsed)return {status:'invalid_response'};
    return this.request(kind==='memberships'?'/v4/administration/employee-memberships-projection':kind==='customer_detail'?'/v3/customers/hours/detail':searchPaths[kind],token,'POST',parsed,value=>
      kind==='memberships'?parseMembershipSearchResponse(value) as SearchResponses[K]|null:parseWebSearchResponse(kind,value,parsed),false,false,maximumJsonBodyBytes,false,false,kind==='memberships'||kind==='managed_people');
  }

  async quotaAlerts(token:string,request:QuotaAlertsQueryRequest):Promise<ApiResult<QuotaAlertsQueryResponse>> {
    if(!parseQuotaAlertsQuery(request))return {status:'invalid_response'};
    return this.request('/v2/customers/quota-alerts/query',token,'POST',request,parseQuotaAlertsResponse);
  }
  async strictAssignments(token:string,request:StrictAssignmentRequest):Promise<ApiResult<StrictAssignmentState>> {
    const change = request.enabled !== undefined;
    if (!isStrictAssignmentRequest(request, change)) return {status:'invalid_response'};
    const path = change ? '/v1/administration/strict-assignments/change' : '/v1/administration/strict-assignments/query';
    return this.request(path, token, 'POST', request, value => isStrictAssignmentState(value) ? value : null,
      false,false,maximumJsonBodyBytes,false,false,false,false, request.enabled ? [200,409] : [200]);
  }
  async targetAssignments(token:string,request:TargetAssignmentQueryRequest):Promise<ApiResult<TargetAssignmentQueryResponse>> {
    const parsed=parseTargetAssignmentQuery(request);if(!parsed)return {status:'invalid_response'};
    return this.request('/v1/administration/target-assignments/query',token,'POST',parsed,value=>parseTargetAssignmentsResponse(value,parsed));
  }
  async changeTargetAssignment(token:string,request:TargetAssignmentChangeRequest):Promise<ApiResult<TargetAssignmentChangeResult>> {
    if(!isTargetAssignmentChangeRequest(request))return {status:'invalid_response'};
    return this.request('/v1/administration/target-assignments/change',token,'POST',request,value=>
      isRecord(value)&&exact(value,['status'])&&['succeeded','command_id_conflict','target_not_selectable','forbidden','unauthorized','invalid_request','unavailable'].includes(String(value.status))
        ?value as unknown as TargetAssignmentChangeResult:null,false,false,maximumJsonBodyBytes,false,false,false,false,[200,400,403,409,503]);
  }

  async customerHours(token: string, request: CustomerHoursRequest): Promise<ApiResult<CustomerHoursResponse>> {
    if (!isCustomerHoursRequest(request)) return {status:'invalid_response'};
    return this.request('/v1/customers/hours/query',token,'POST',request,
      value=>isCustomerHoursResponse(value)?value:null,false,false,maximumTimeReviewBodyBytes);
  }
  async ownTime(token: string, request: MobileOwnTimeQueryRequest): Promise<ApiResult<MobileOwnTimeQueryResponse>> {
    if (!validateMobileOwnTimeQueryRequest(request)) return {status:'invalid_response'};
    return this.request('/v1/mobile/own-time/query',token,'POST',request,
      value => isCaptureTimeResponse(value, true) && validCalendarPage(value,request.limit,true) ? value : null,
      false,false,maximumTimeReviewBodyBytes);
  }
  async backfillTargets(token:string,request:BackfillTargetQueryRequest):Promise<ApiResult<MobileWorkTargetQueryResponse>> {
    return this.querySearch(token,'backfill_targets',{...request,search:null});
  }

  async workTargets(token: string, request: MobileWorkTargetQueryRequest & {search?:string|null}): Promise<ApiResult<MobileWorkTargetQueryResponse>> {
    return this.querySearch(token,'work_targets',{...request,search:request.search??null});
  }

  async manualLifecycle(token: string, request: ManualLifecycleRequest | ManualBreakLifecycleRequest): Promise<ApiResult<ManualResult>> {
    const isBreak=validateManualBreakLifecycleRequest(request);
    const withMode = 'workMode' in request.workEvent;
    if (!isBreak && !(withMode ? validateManualLifecycleRequestV2 : validateManualLifecycleRequest)(request)) return {status:'invalid_response'};
    return this.request(isBreak ? '/v1/lifecycle-events/manual-break' : withMode ? '/v2/lifecycle-events/manual' : '/v1/lifecycle-events/manual',token,'POST',request,
      value => parseManualResult(value,request),false,false,maximumJsonBodyBytes,false,false,false,false,[200,202]);
  }
  async queryArchive<K extends ArchiveKind>(token: string, kind: K, request: ArchiveRequests[K]): Promise<ApiResult<ArchiveResponses[K]>> {
    const parsed = parseArchiveRequest(kind, request);
    if (!parsed) return { status: 'invalid_response' };
    const paths = { people: '/v1/administration/archive/people', targets: '/v1/administration/archive/targets',
      status: '/v1/administration/archive/status', managed_people: '/v2/administration/managed-active-summary',
      person_time: '/v2/administration/managed-person-time' };
    return this.request(paths[kind], token, 'POST', parsed, value => {
      if (!isArchiveResponse(kind, value, true, true)) return null;
      if (kind === 'people' || kind === 'targets') {
        const input = parsed as ArchiveRequests['people'];
        const rows = kind === 'people' ? (value as ArchiveResponses['people']).people : (value as ArchiveResponses['targets']).targets;
        if (rows.length > input.limit || rows.some(row => input.locationId !== null && row.location?.id !== input.locationId)
          || kind === 'people' && input.membershipId !== null && (value as ArchiveResponses['people']).people.some(row => row.membershipId !== input.membershipId)) return null;
      }
      if (kind === 'status') {
        const input = parsed as ArchiveRequests['status'], status = value as ArchiveResponses['status'];
        if (status.people.some(row => !input.membershipIds.includes(row.membershipId))
          || status.targets.some(row => !input.targets.some(target => target.targetId === row.targetId && target.targetType === row.targetType))) return null;
      }
      if (kind === 'managed_people') {
        const page = value as ArchiveResponses['managed_people'];
        if (page.nextCursor !== null && page.people.length === 0) return null;
      }
      if (kind === 'person_time') {
        const input = parsed as ArchiveRequests['person_time'], page = value as ArchiveResponses['person_time'];
        const { canManageTime, ...time } = page;
        if (!validCalendarPage(time, input.limit) || page.windowStartedAt !== input.fromInclusive || page.windowEndedAt !== input.toExclusive) return null;
      }
      return value;
    }, false, false, kind === 'person_time' ? maximumTimeReviewBodyBytes : kind === 'status' ? 32 * 1024 : maximumJsonBodyBytes);
  }
  async monthClose(token:string,request:MonthCloseRequest,close:boolean):Promise<ApiResult<MonthClosePage>> {
    const fetchPage=(body:MonthCloseRequest,write:boolean)=>this.request(
      write ? '/v1/administration/month-close' : '/v1/administration/month-close/query',token,'POST',body,value=>{
        if (!isRecord(value) || value.status!=='ready') return null;
        const {status,...page}=value;
        return isMonthClosePage(page) && page.month===request.month ? page : null;
      },false,false,MONTH_CLOSE_RESPONSE_BYTES);
    const first=await fetchPage(request,close);
    if (first.status!=='succeeded' || !first.value.nextNoticeOffset) return first;
    const {expectedMembershipId,month,cursor}=request;
    const {nextNoticeOffset,...page}=first.value;
    const blockers=[...page.blockers],overlaps=[...page.overlaps];
    let offset:number|undefined=nextNoticeOffset;
    while (offset!==undefined) {
      if (offset!==blockers.length+overlaps.length) return {status:'invalid_response'};
      // Even if this began with a close, follow-up pages are always reads.
      const next=await fetchPage({expectedMembershipId,month,cursor,noticeOffset:offset},false);
      if (next.status!=='succeeded') return next;
      if (next.value.overlapVersion!==page.overlapVersion || next.value.closedThrough!==page.closedThrough || next.value.eligible!==page.eligible
        || !next.value.blockers.length && !next.value.overlaps.length) return {status:'invalid_response'};
      blockers.push(...next.value.blockers);
      overlaps.push(...next.value.overlaps);
      offset=next.value.nextNoticeOffset;
    }
    return {status:'succeeded',value:{...page,blockers,overlaps}};
  }
  async querySelfTimeChanges(token:string,request:SelfTimeChangesRequest):Promise<ApiResult<SelfTimeChangesPage>> {
    return this.request('/v1/administration/self-time-changes/query',token,'POST',request,value=>{
      if (!isRecord(value) || value.status!=='ready') return null;
      const {status, ...page}=value;
      return isSelfTimeChangesPage(page)?page:null;
    },false,false,maximumTimeReviewBodyBytes);
  }
  async queryReviewDays(token: string, request: ReviewDaysRequest): Promise<ApiResult<ReviewDaysResponse>> {
    const input = parseReviewDaysRequest(request);
    if (!input) return { status: 'invalid_response' };
    return this.request('/v2/administration/review-days/query', token, 'POST', input,
      value => parseReviewDaysResponse(value, input, true), false, false, REVIEW_DAYS_MAXIMUM_BYTES);
  }
  async managedPersonTime(token: string, request: ManagedPersonTimeRequest): Promise<ApiResult<ArchiveResponses['person_time']>> {
    return this.queryArchive(token, 'person_time', request);
  }
  async managedActiveSummary(token: string, request: ManagedActiveSummaryRequest | ManagedActiveSummaryRequestV5 | SearchRequests['managed_people']): Promise<ApiResult<ManagedActiveSummary>> {
    if('search' in request)return this.queryArchive(token,'managed_people',request);
    const selectedMonth='fromInclusive' in request;
    if (!(selectedMonth ? isManagedActiveSummaryRequestV5(request) : isManagedActiveSummaryRequest(request))) return { status: 'invalid_response' };
    return this.request('/v1/administration/managed-active-summary', token, 'POST', request,
      value => { if (selectedMonth) return isManagedActiveSummaryV5(value) ? value : null;
        return isManagedActiveSummaryV4(value) || isManagedActiveSummaryV3(value) || isManagedActiveSummaryV2(value) || isManagedActiveSummary(value) ? value : null; }, false, false, maximumTimeReviewBodyBytes);
  }
  async recordPasswordReset(token: string): Promise<ApiResult<true>> {
    return this.request('/v1/auth/password-reset/audit', token, 'POST', {}, (value) => (
      isRecord(value) && exact(value, ['status']) && value.status === 'succeeded' ? true : null
    ));
  }
  branding(token: string): Promise<ApiResult<BrandingResponse>> {
    return this.request('/v1/branding',token,'GET',undefined,parseBrandingResponse,false,false,BRANDING_MAX_BYTES);
  }

  async session(token: string): Promise<ApiResult<Session>> {
    return this.request(
      '/v2/session', token, 'GET', undefined, parseSession,
      false, false, maximumSessionBodyBytes,
    );
  }
  // Organization and section status use only the bounded first mixed page.
  async projection(token: string, membershipId: string, nextCursor: string | null): Promise<ApiResult<SafeProjection>> {
    if (nextCursor !== null) return { status: 'invalid_response' };
    return this.request('/v2/administration/setup-projection', token, 'POST', { expectedMembershipId: membershipId, cursor: nextCursor, limit: 20 }, parseAdministrationSetupProjectionV2);
  }
  async createCustomer(token: string, membershipId: string, commandId: string, displayName: string, locationId?: string): Promise<ApiResult<true>> {
    return this.request('/v1/administration/customers', token, 'POST', { expectedMembershipId: membershipId, commandId, displayName, ...(locationId === undefined ? {} : { locationId }) }, (value) => {
      if (!isRecord(value) || !exact(value, ['status', 'idempotentRetry', 'customer'])
        || value.status !== 'succeeded' || typeof value.idempotentRetry !== 'boolean'
        || !isRecord(value.customer) || !exact(value.customer, ['id', 'displayName', 'active'])
        || !uuid.test(String(value.customer.id)) || typeof value.customer.displayName !== 'string'
        || typeof value.customer.active !== 'boolean') return null;
      return true;
    });
  }
  async employeeProjection(
    token: string,
    membershipId: string,
    nextCursor: string | null,
    locationId: string | null,
  ): Promise<ApiResult<SafeEmployeeProjection>> {
    const result=await this.querySearch(token,'memberships',{expectedMembershipId:membershipId,cursor:nextCursor,limit:50,search:null,locationId});
    if(result.status==='succeeded'&&locationId!==null&&result.value.employeeMemberships.some(member=>member.location?.id!==locationId))return {status:'invalid_response'};
    return result.status==='succeeded'?{status:'succeeded',value:{organization:result.value.organization,employeeMemberships:result.value.employeeMemberships,nextCursor:result.value.nextCursor}}:result;
  }

  async resendEmployeeAccountInvitation(token:string,expectedMembershipId:string,targetMembershipId:string): Promise<string> {
    const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),12000);
    try {
      const response=await this.fetchRequest('/v1/administration/employee-account-invitations/resend',{
        method:'POST',headers:{Accept:'application/json',Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
        body:JSON.stringify({commandId:crypto.randomUUID(),expectedMembershipId,targetMembershipId}),
        signal:controller.signal,cache:'no-store',credentials:'omit',redirect:'manual'});
      if (response.status===401 || response.status===403) return 'forbidden';
      if (response.redirected || !isJsonContentType(response.headers.get('content-type'))) return 'unavailable';
      const text=await readBoundedResponseText(response,maximumJsonBodyBytes);
      if (text===null) return 'unavailable';
      const body:unknown=JSON.parse(text);
      if (response.status===200 && isRecord(body) && exact(body,['status'])
        && (body.status==='succeeded' || body.status==='invitation_already_accepted')) return body.status;
      if (isRecord(body) && exact(body,['error']) && isRecord(body.error) && exact(body.error,['code'])
        && typeof body.error.code==='string' && Object.hasOwn(ACCOUNT_INVITATION_NOTICES,body.error.code)) return body.error.code;
      return 'unavailable';
    } catch {return 'unavailable';} finally {clearTimeout(timeout);}
  }

  async createEmployeeAccountInvitation(token: string, membershipId: string, commandId: string,
    displayName: string, email: string, locationId: string | null): Promise<AccountInvitationApiResult> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await this.fetchRequest('/v1/administration/employee-account-invitations', {
        method: 'POST', headers: { Accept: 'application/json', Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedMembershipId: membershipId, commandId, displayName, email, locationId }),
        signal: controller.signal, cache: 'no-store', credentials: 'omit', redirect: 'manual',
      });
      if (response.status === 401 || response.status === 403) return { status: 'rejected' };
      if (response.redirected || !isJsonContentType(response.headers.get('content-type'))
        || !hasSafeDeclaredLength(response, maximumJsonBodyBytes)) return { status: 'invalid_response' };
      const text = await readBoundedResponseText(response, maximumJsonBodyBytes);
      if (text === null) return { status: 'invalid_response' };
      const value: unknown = JSON.parse(text);
      if (response.status === 200 && isRecord(value) && exact(value, ['status', 'membershipId'])
        && (value.status === 'succeeded' || value.status === 'succeeded_existing_account')
        && typeof value.membershipId === 'string' && uuid.test(value.membershipId)) {
        return { status: value.status };
      }
      if (isRecord(value) && exact(value, ['error']) && isRecord(value.error) && exact(value.error, ['code'])) {
        const code = value.error.code;
        if (response.status === 429 && code === 'rate_limited') {
          return { status: 'failed', code: 'invitation_rate_limited' };
        }
        if ([400, 409, 429, 503].includes(response.status) && typeof code === 'string'
          && Object.hasOwn(ACCOUNT_INVITATION_NOTICES, code)) {
          return { status: 'failed', code: code as AccountInvitationFailureCode };
        }
      }
      return { status: 'invalid_response' };
    } catch { return { status: 'unreachable' }; }
    finally { clearTimeout(timeout); }
  }
  async revokeMembership(
    token: string, membershipId: string, commandId: string,
    targetMembershipId: string, expectedRowVersion: number,
  ): Promise<ApiResult<true>> {
    return this.membershipMutation('/v1/administration/memberships/revoke', token, {
      expectedMembershipId: membershipId, commandId, targetMembershipId, expectedRowVersion,
    });
  }
  async readMembershipPayroll(token: string, membershipId: string, targetMembershipId: string): Promise<ApiResult<MembershipPayroll>> {
    return this.request('/v1/administration/memberships/payroll',token,'POST',{expectedMembershipId:membershipId,targetMembershipId}, value =>
      isRecord(value) && exact(value,['status','personnelNumber','rowVersion']) && value.status === 'succeeded'
        && isStoredPersonnelNumber(value.personnelNumber) && Number.isSafeInteger(value.rowVersion) && (value.rowVersion as number) > 0
        ? {personnelNumber:value.personnelNumber,rowVersion:value.rowVersion as number} : null);
  }
  async readPayrollSettings(token: string, membershipId: string, fromInclusive: string, toExclusive: string): Promise<ApiResult<PayrollSettings>> {
    return this.request('/v1/administration/payroll/query',token,'POST',{expectedMembershipId:membershipId,fromInclusive,toExclusive}, value =>
      isRecord(value) && exact(value,['status','workWageType','rowVersion','missingPersonnelNumberCount']) && value.status === 'succeeded'
        && isWorkWageType(value.workWageType) && Number.isSafeInteger(value.rowVersion) && (value.rowVersion as number) > 0
        && Number.isSafeInteger(value.missingPersonnelNumberCount) && (value.missingPersonnelNumberCount as number) >= 0
        ? {workWageType:value.workWageType,rowVersion:value.rowVersion as number,missingPersonnelNumberCount:value.missingPersonnelNumberCount as number} : null);
  }
  async setPersonnelNumber(token: string, membershipId: string, commandId: string, targetMembershipId: string, expectedRowVersion: number, personnelNumber: string | null): Promise<ApiResult<true>> {
    return this.payrollMutation('/v1/administration/memberships/personnel-number',token,
      {expectedMembershipId:membershipId,commandId,targetMembershipId,expectedRowVersion,personnelNumber});
  }
  async setWorkWageType(token: string, membershipId: string, commandId: string, expectedRowVersion: number, workWageType: string | null): Promise<ApiResult<true>> {
    return this.payrollMutation('/v1/administration/payroll/work-wage-type',token,
      {expectedMembershipId:membershipId,commandId,expectedRowVersion,workWageType});
  }
  private payrollMutation(path: string, token: string, body: object): Promise<ApiResult<true>> {
    return this.request(path,token,'POST',body,value => isRecord(value) && exact(value,['status','rowVersion','idempotentRetry'])
      && value.status === 'succeeded' && Number.isSafeInteger(value.rowVersion) && (value.rowVersion as number) > 0
      && typeof value.idempotentRetry === 'boolean' ? true : null, false,false,maximumJsonBodyBytes,false,true);
  }
  async readMembershipName(token: string, membershipId: string, targetMembershipId: string): Promise<ApiResult<{ displayName: string | null; rowVersion: number }>> {
    return this.request('/v1/administration/memberships/name', token, 'POST', { expectedMembershipId: membershipId, targetMembershipId }, value =>
      isRecord(value) && exact(value, ['status', 'displayName', 'rowVersion']) && value.status === 'succeeded'
        && (value.displayName === null || typeof value.displayName === 'string' && isCanonicalSafeTapTimeName(value.displayName))
        && Number.isSafeInteger(value.rowVersion) && (value.rowVersion as number) > 0
        ? { displayName: value.displayName as string | null, rowVersion: value.rowVersion as number } : null);
  }
  async renameMembership(token: string, membershipId: string, commandId: string, targetMembershipId: string,
    expectedRowVersion: number, displayName: string): Promise<ApiResult<true>> {
    return this.membershipMutation('/v1/administration/memberships/rename', token,
      { expectedMembershipId: membershipId, commandId, targetMembershipId, expectedRowVersion, displayName });
  }
  async changeMembershipRole(
    token: string, membershipId: string, commandId: string,
    targetMembershipId: string, expectedRowVersion: number,
    role: 'administrator' | 'standortleitung' | 'employee',
  ): Promise<ApiResult<true>> {
    return this.membershipMutation('/v1/administration/memberships/change-role', token, {
      expectedMembershipId: membershipId, commandId, targetMembershipId, expectedRowVersion, role,
    });
  }
  private membershipMutation(path: string, token: string, body: object): Promise<ApiResult<true>> {
    return this.request(path, token, 'POST', body, parseMembershipMutation, false, false,
      maximumJsonBodyBytes, false, true);
  }
  async reassignNfcTag(
    token: string,
    membershipId: string,
    commandId: string,
    nfcTagId: string,
    expectedActiveAssignmentId: string,
    targetCustomerId: string,
  ): Promise<ApiResult<{ readonly assignmentChanged: boolean }>> {
    return this.request(
      '/v1/administration/nfc-tags/reassign',
      token,
      'POST',
      {
        expectedMembershipId: membershipId,
        commandId,
        nfcTagId,
        expectedActiveAssignmentId,
        targetCustomerId,
      },
      (value) => parseReassignment(
        value,
        expectedActiveAssignmentId,
        targetCustomerId,
      ),
      true,
    );
  }
  async timeRecords(
    token: string,
    membershipId: string,
    fromInclusive: string,
    toExclusive: string,
    nextCursor: string | null,
  ): Promise<ApiResult<CursorPage<SafeTimeRecord>>> {
    if (nextCursor !== null && !opaqueCursor.test(nextCursor)) return { status: 'invalid_response' };
    return this.request(
      '/v2/administration/time-records/query', token, 'POST',
      { expectedMembershipId: membershipId, fromInclusive, toExclusive, limit: 20, cursor: nextCursor },
      parseTimeRecords,
      false,
      false,
      maximumTimeReviewBodyBytes,
    );
  }
  async reviewItems(
    token: string,
    membershipId: string,
    nextCursor: string | null,
  ): Promise<ApiResult<CursorPage<SafeReviewItem>>> {
    if (nextCursor !== null && !opaqueCursor.test(nextCursor)) return { status: 'invalid_response' };
    return this.request(
      '/v5/administration/review-items/query', token, 'POST',
      { expectedMembershipId: membershipId, limit: 100, cursor: nextCursor },
      parseReviewItems,
      false,
      false,
      RECOVERY_REVIEW_MAXIMUM_RESPONSE_BYTES,
    );
  }
  async correctTimeRecord(
    token: string,
    membershipId: string,
    commandId: string,
    record: SafeTimeRecord,
    startedAt: string,
    stoppedAt: string,
    reason: string | null, workMode?: WorkMode, target?: Pick<SafeWorkTarget,'targetType'|'targetId'>,
  ): Promise<ApiResult<true>> {
    return this.request(
      target ? '/v3/administration/time-records/correct' : workMode ? '/v2/administration/time-records/correct' : '/v1/administration/time-records/correct', token, 'POST',
      {
        expectedMembershipId: membershipId,
        commandId,
        timeRecordId: record.timeRecordId,
        expectedBaseRowVersion: record.baseRowVersion,
        expectedRevisionNumber: record.effectiveRevisionNumber,
        startedAt,
        stoppedAt,
        reason, ...(workMode ? {workMode} : {}), ...(target ? {targetType:target.targetType,targetId:target.targetId} : {}),
      },
      parseCommittedWrite,
      false,
      true,
    );
  }
  async resolveRestoreReview(token: string, request: RestoreReviewRequest): Promise<ApiResult<true>> {
    return this.request('workMode' in request.resolution ? '/v2/administration/restore-reviews/resolve' : '/v1/administration/restore-reviews/resolve', token, 'POST', request, value => {
      const receipt = parseRestoreReviewReceipt(value);
      return receipt?.evidenceId === request.evidenceId && receipt.resolution === request.resolution.type ? true : null;
    }, false, true);
  }
  async adjudicateReviewItem(
    token: string,
    membershipId: string,
    commandId: string,
    reviewItemId: string,
    resolution: object,
    reason: string,
  ): Promise<ApiResult<true>> {
    return this.request(
      '/v1/administration/review-items/adjudicate', token, 'POST',
      {
        expectedMembershipId: membershipId,
        commandId,
        reviewItemIds: [reviewItemId],
        resolution,
        reason,
      },
      parseCommittedWrite,
      false,
      true,
    );
  }
  async exportTimeEntries(
    token: string,
    membershipId: string,
    fromInclusive: string,
    toExclusive: string,
    version: 3 | 4 | 5 | 6 | 7 = 3,
  ): Promise<ApiResult<{ readonly blob: Blob; readonly filename: string }>> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await this.fetchRequest(`/v${version}/time-entries/export`, {
        method: 'POST',
        headers: {
          Accept: 'text/csv', Authorization: `Bearer ${token}`,
          'Cache-Control': 'no-store', 'Content-Type': 'application/json',
        },
        body: JSON.stringify({ expectedMembershipId: membershipId, fromInclusive, toExclusive }),
        cache: 'no-store', credentials: 'omit', redirect: 'manual', signal: controller.signal,
      });
      if (response.status === 401 || response.status === 403) return { status: 'rejected' };
      if (response.status === 422 && !response.redirected && isJsonContentType(response.headers.get('content-type'))) {
        const text = await readBoundedResponseText(response, maximumJsonBodyBytes);
        if (text !== null && JSON.parse(text)?.error?.code === 'export_limit_exceeded') {
          return { status: 'conflict', code: 'export_limit_exceeded' };
        }
        return { status: 'invalid_response' };
      }
      const disposition = response.headers.get('content-disposition');
      const match = new RegExp(`^attachment; filename="(taptime-time-entries_v${version}_[0-9TZ]+_[0-9TZ]+\\.csv)"$`).exec(
        disposition ?? '',
      );
      if (
        response.status !== 200 || response.redirected
        || response.headers.get('content-type')?.split(';', 1)[0]?.trim() !== 'text/csv'
        || !hasSafeDeclaredLength(response, maximumCsvBodyBytes)
        || match === null
      ) return { status: 'invalid_response' };
      const blob = await readBoundedResponseBlob(response, maximumCsvBodyBytes);
      if (blob === null) return { status: 'invalid_response' };
      return { status: 'succeeded', value: { blob, filename: match[1]! } };
    } catch {
      return { status: 'unreachable' };
    } finally {
      clearTimeout(timeout);
    }
  }
  async projects(
    token: string,
    membershipId: string,
    nextCursor: string | null,
  ): Promise<ApiResult<CursorPage<SafeProject>>> {
    const result=await this.querySearch(token,'projects',{expectedMembershipId:membershipId,cursor:nextCursor,limit:50,search:null});
    return result.status==='succeeded'?{status:'succeeded',value:{items:result.value.projects,nextCursor:result.value.nextCursor}}:result;
  }

  async createProject(
    token: string,
    membershipId: string,
    commandId: string,
    projectId: string,
    displayName: string,
    locationId?: string,
  ): Promise<ApiResult<SafeProject>> {
    return this.request(
      '/v1/administration/projects/create',
      token,
      'POST',
      { expectedMembershipId: membershipId, commandId, projectId, displayName, ...(locationId === undefined ? {} : { locationId }) },
      parseProjectMutation,
      false,
      false,
      maximumJsonBodyBytes,
      true,
    );
  }
  async deactivateProject(
    token: string,
    membershipId: string,
    commandId: string,
    project: SafeProject,
  ): Promise<ApiResult<SafeProject>> {
    return this.request(
      '/v1/administration/projects/deactivate',
      token,
      'POST',
      {
        expectedMembershipId: membershipId,
        commandId,
        projectId: project.projectId,
        expectedRowVersion: project.rowVersion,
      },
      parseProjectMutation,
      false,
      false,
      maximumJsonBodyBytes,
      true,
    );
  }
  async assignableLocations(
    token: string,
    membershipId: string,
    nextCursor: string | null,
  ): Promise<ApiResult<CursorPage<AdministrationLocation>>> {
    if (nextCursor !== null && !locationCursor.test(nextCursor)) return { status: 'invalid_response' };
    return this.request(
      '/v1/administration/locations/query', token, 'POST',
      { expectedMembershipId: membershipId, cursor: nextCursor, limit: 100 },
      parseAssignableLocations,
      false, false, maximumJsonBodyBytes,
    );
  }
  async locationSetupPage(
    token: string,
    membershipId: string,
    kind: 'locations' | 'memberships' | 'work_targets' | 'activation_gaps',
    nextCursor: string | null,
  ): Promise<ApiResult<{ readonly locationsEnabled: boolean;
    readonly items: readonly unknown[]; readonly nextCursor: string | null }>> {
    if (nextCursor !== null && !locationSetupCursor.test(nextCursor)) {
      return { status: 'invalid_response' };
    }
    return this.request(
      '/v1/administration/location-setup/query', token, 'POST',
      { expectedMembershipId: membershipId, kind, cursor: nextCursor, limit: 50 },
      (value) => parseLocationSetupPage(value, kind),
      false, false, maximumTimeReviewBodyBytes,
    );
  }
  async mutateLocationSetup(
    token: string,
    membershipId: string,
    commandId: string,
    mutation: Record<string, unknown>,
  ): Promise<ApiResult<true>> {
    return this.request(
      '/v1/administration/location-setup/mutate', token, 'POST',
      { expectedMembershipId: membershipId, commandId, ...mutation },
      (value) => isRecord(value)
        && exact(value, ['status', 'idempotentRetry'])
        && value.status === 'succeeded'
        && typeof value.idempotentRetry === 'boolean' ? true : null,
      false, false, maximumJsonBodyBytes, false, false, false, true,
    );
  }
  private async request<Value>(
    path: string,
    token: string,
    method: 'GET' | 'POST',
    body: object | undefined,
    parse: (value: unknown) => Value | null,
    exposeReassignmentErrors = false,
    exposeTimeReviewErrors = false,
    maximumResponseBytes = maximumJsonBodyBytes,
    exposeProjectErrors = false,
    exposeMembershipErrors = false,
    exposeLocationScopeError = false,
    exposeLocationSetupErrors = false,
    acceptedStatuses: readonly number[] = [200],
  ): Promise<ApiResult<Value>> {
    const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      // The browser revalidates this private response for the same Authorization header.
      // A 304 supplies the previously validated representation to fetch.
      const cache = path === '/v1/branding' ? 'no-cache' : 'no-store';
      const accept = path === '/v5/administration/review-items/query' ? ASSIGNMENT_REVIEW_ACCEPT
        : path === '/v2/administration/managed-active-summary' ? MANAGED_PEOPLE_ACCEPT_V7
        : ['/v1/mobile/own-time/query','/v2/administration/time-records/query','/v2/administration/managed-person-time',
          '/v2/administration/review-days/query','/v1/customers/hours/person-days','/v3/customers/hours/detail'].includes(path) ? WORK_MODE_ACCEPT
        : path === '/v2/session' ? WEB_SESSION_V3
        : path === '/v1/administration/managed-active-summary'
          ? (body && 'search' in body ? MANAGED_PEOPLE_ACCEPT_V6 : body && 'fromInclusive' in body ? MANAGED_PEOPLE_ACCEPT_V5 : MANAGED_PEOPLE_ACCEPT_V4)
        : path === '/v1/administration/managed-person-time' ? TIME_CALENDAR_ACCEPT
        : ['/v2/lifecycle-events/manual','/v1/lifecycle-events/manual','/v1/lifecycle-events/manual-break'].includes(path) ? RECOVERY_LIFECYCLE_ACCEPT
        : 'application/json';
      const response = await this.fetchRequest(path, { method,
        headers: { Accept: accept, Authorization: `Bearer ${token}`, 'Cache-Control': cache, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined, cache, credentials: 'omit', redirect: 'manual', signal: controller.signal });
      if (exposeLocationScopeError && response.status === 403) {
        if (
          response.redirected
          || !isJsonContentType(response.headers.get('content-type'))
          || !hasSafeDeclaredLength(response, maximumResponseBytes)
        ) return { status: 'invalid_response' };
        const conflictText = await readBoundedResponseText(response, maximumResponseBytes);
        if (conflictText === null) return { status: 'invalid_response' };
        const code = parseLocationScopeError(JSON.parse(conflictText));
        return code === null ? { status: 'invalid_response' } : { status: 'conflict', code };
      }
      if ((path === '/v1/administration/customers' || path === '/v1/administration/projects/create'
        || (path === '/v1/administration/location-setup/mutate' && response.status === 400))
        && [400, 403, 409].includes(response.status)) {
        if (response.redirected || !isJsonContentType(response.headers.get('content-type'))
          || !hasSafeDeclaredLength(response, maximumResponseBytes)) return { status: 'invalid_response' };
        const text = await readBoundedResponseText(response, maximumResponseBytes);
        const value: unknown = text === null ? null : JSON.parse(text);
        if (isRecord(value) && exact(value, ['error']) && isRecord(value.error) && exact(value.error, ['code'])) {
          const code = value.error.code;
          if ((response.status === 400 && (code === 'location_required' || code === 'invalid_request'))
            || (response.status === 403 && code === 'forbidden')
            || (response.status === 409 && code === 'command_id_conflict')) return { status: 'conflict', code };
        }
        return { status: 'invalid_response' };
      }
      if(path==='/v1/administration/target-assignments/query'&&response.status===403) {
        if(response.redirected||!isJsonContentType(response.headers.get('content-type'))||!hasSafeDeclaredLength(response,maximumResponseBytes))return {status:'invalid_response'};
        const text=await readBoundedResponseText(response,maximumResponseBytes),value:unknown=text===null?null:JSON.parse(text);
        return isRecord(value)&&exact(value,['error'])&&isRecord(value.error)&&exact(value.error,['code'])&&value.error.code==='forbidden'
          ?{status:'conflict',code:'forbidden'}:{status:'invalid_response'};
      }
      if (response.status === 401 || response.status === 403 && path!=='/v1/administration/target-assignments/change') return { status: 'rejected' };
      if (exposeLocationSetupErrors && (response.status === 404 || response.status === 409)) {
        if (response.redirected || !isJsonContentType(response.headers.get('content-type'))
          || !hasSafeDeclaredLength(response, maximumResponseBytes)) return { status: 'invalid_response' };
        const conflictText = await readBoundedResponseText(response, maximumResponseBytes);
        if (conflictText === null) return { status: 'invalid_response' };
        const code = parseLocationSetupError(JSON.parse(conflictText));
        return code === null ? { status: 'invalid_response' } : { status: 'conflict', code };
      }
      if (exposeReassignmentErrors && (response.status === 404 || response.status === 409)) {
        if (
          response.redirected
          || !isJsonContentType(response.headers.get('content-type'))
          || !hasSafeDeclaredLength(response, maximumResponseBytes)
        ) return { status: 'invalid_response' };
        const conflictText = await readBoundedResponseText(response, maximumResponseBytes);
        if (conflictText === null) return { status: 'invalid_response' };
        const code = parseReassignmentError(JSON.parse(conflictText), response.status);
        return code === null ? { status: 'invalid_response' } : { status: 'conflict', code };
      }
      if (exposeTimeReviewErrors && (response.status === 409 || response.status === 422)) {
        if (
          response.redirected
          || !isJsonContentType(response.headers.get('content-type'))
          || !hasSafeDeclaredLength(response, maximumResponseBytes)
        ) return { status: 'invalid_response' };
        const conflictText = await readBoundedResponseText(response, maximumResponseBytes);
        if (conflictText === null) return { status: 'invalid_response' };
        const code = parseTimeReviewError(JSON.parse(conflictText), response.status);
        return code === null ? { status: 'invalid_response' } : { status: 'conflict', code };
      }
      if (exposeProjectErrors && (response.status === 404 || response.status === 409)) {
        if (
          response.redirected
          || !isJsonContentType(response.headers.get('content-type'))
          || !hasSafeDeclaredLength(response, maximumResponseBytes)
        ) return { status: 'invalid_response' };
        const conflictText = await readBoundedResponseText(response, maximumResponseBytes);
        if (conflictText === null) return { status: 'invalid_response' };
        const code = parseProjectError(JSON.parse(conflictText));
        return code === null ? { status: 'invalid_response' } : { status: 'conflict', code };
      }
      if (exposeMembershipErrors && (response.status === 404 || response.status === 409)) {
        if (
          response.redirected
          || !isJsonContentType(response.headers.get('content-type'))
          || !hasSafeDeclaredLength(response, maximumResponseBytes)
        ) return { status: 'invalid_response' };
        const conflictText = await readBoundedResponseText(response, maximumResponseBytes);
        if (conflictText === null) return { status: 'invalid_response' };
        const code = parseMembershipError(JSON.parse(conflictText));
        return code === null ? { status: 'invalid_response' } : { status: 'conflict', code };
      }
      if (!acceptedStatuses.includes(response.status) || response.redirected || !isJsonContentType(response.headers.get('content-type'))) return { status: 'invalid_response' };
      if (!hasSafeDeclaredLength(response, maximumResponseBytes)) return { status: 'invalid_response' };
      const text = await readBoundedResponseText(response, maximumResponseBytes);
      if (text === null) return { status: 'invalid_response' };
      let decoded: unknown;
      try {
        decoded = JSON.parse(text);
      } catch {
        return { status: 'invalid_response' };
      }
      let value: Value | null;
      try {
        value = parse(decoded);
      } catch {
        return { status: 'invalid_response' };
      }
      return value === null ? { status: 'invalid_response' } : { status: 'succeeded', value };
    } catch (error) {
      return { status: error instanceof SyntaxError ? 'invalid_response' : 'unreachable' };
    } finally { clearTimeout(timeout); }
  }
}

function parseSession(value: unknown): Session | null {
  if (
    !isRecord(value)
    || !exact(value, [
      'userId', 'membershipId', 'organizationId', 'role', 'locationsEnabled',
      'availableSections', 'managementScope', ...(Object.hasOwn(value,'workModeEnabled') ? ['workModeEnabled'] : []),
    ])
    || !uuid.test(String(value.userId))
    || !uuid.test(String(value.membershipId))
    || !uuid.test(String(value.organizationId))
    || !['administrator', 'standortleitung', 'employee'].includes(String(value.role))
    || (Object.hasOwn(value,'workModeEnabled') && typeof value.workModeEnabled !== 'boolean')
    || typeof value.locationsEnabled !== 'boolean'
    || !Array.isArray(value.availableSections)
    || !isRecord(value.managementScope)
  ) return null;
  const allowedSections = new Set<AdministrationSection>([
    'setup', 'employees', 'time_records', 'time_export', 'review_items', 'own_time', 'manual_capture',
  ]);
  const sections = value.availableSections;
  if (
    sections.some((section) => typeof section !== 'string' || !allowedSections.has(section as AdministrationSection))
    || new Set(sections).size !== sections.length
  ) return null;
  let managementScope: AdministrationManagementScope;
  if (exact(value.managementScope, ['kind']) && value.managementScope.kind === 'organization') {
    managementScope = { kind: 'organization' };
  } else if (
    exact(value.managementScope, ['kind', 'locations'])
    && value.managementScope.kind === 'locations'
    && Array.isArray(value.managementScope.locations)
  ) {
    const seen = new Set<string>();
    const locations = value.managementScope.locations.map((location) => {
      if (
        !isRecord(location)
        || !exact(location, ['id', 'name'])
        || !uuid.test(String(location.id))
        || typeof location.name !== 'string'
        || !isCanonicalSafeTapTimeName(location.name)
        || seen.has(String(location.id))
      ) return null;
      seen.add(String(location.id));
      return Object.freeze({ id: String(location.id), name: location.name });
    });
    if (locations.some((location) => location === null)) return null;
    managementScope = {
      kind: 'locations',
      locations: Object.freeze(locations as { readonly id: string; readonly name: string }[]),
    };
  } else return null;
  return Object.freeze({
    role: value.role as Session['role'],
    membershipId: String(value.membershipId),
    organizationId: String(value.organizationId),
    ...(typeof value.workModeEnabled === 'boolean' ? {workModeEnabled: value.workModeEnabled} : {}),
    locationsEnabled: value.locationsEnabled,
    availableSections: Object.freeze(sections as AdministrationSection[]),
    managementScope: Object.freeze(managementScope),
  });
}

function parseAssignableLocations(value: unknown): CursorPage<AdministrationLocation> | null {
  if (!isRecord(value) || !exact(value, ['status', 'locations', 'nextCursor'])
    || value.status !== 'succeeded' || !Array.isArray(value.locations)
    || !(value.nextCursor === null || (typeof value.nextCursor === 'string'
      && locationCursor.test(value.nextCursor)))) return null;
  const locations = value.locations.map((entry) => isRecord(entry)
    && exact(entry, ['id', 'displayName'])
    && uuid.test(String(entry.id))
    && typeof entry.displayName === 'string'
    && isCanonicalSafeTapTimeName(entry.displayName)
    ? { id: String(entry.id), name: entry.displayName }
    : null);
  if (locations.some((entry) => entry === null)) return null;
  return { items: locations as AdministrationLocation[], nextCursor: value.nextCursor };
}

function parseLocationSetupPage(
  value: unknown,
  expectedKind: 'locations' | 'memberships' | 'work_targets' | 'activation_gaps',
): { readonly locationsEnabled: boolean; readonly items: readonly unknown[];
  readonly nextCursor: string | null } | null {
  if (!isRecord(value)
    || !exact(value, ['status', 'locationsEnabled', 'kind', 'items', 'nextCursor'])
    || value.status !== 'succeeded' || value.kind !== expectedKind
    || typeof value.locationsEnabled !== 'boolean' || !Array.isArray(value.items)
    || !(value.nextCursor === null || (typeof value.nextCursor === 'string'
      && locationSetupCursor.test(value.nextCursor)))) return null;
  const items = value.items.map((entry) => parseLocationSetupItem(entry, expectedKind));
  if (items.some((entry) => entry === null)) return null;
  return { locationsEnabled: value.locationsEnabled, items, nextCursor: value.nextCursor };
}

function parseLocationSetupItem(
  value: unknown,
  kind: 'locations' | 'memberships' | 'work_targets' | 'activation_gaps',
): unknown | null {
  if (!isRecord(value)) return null;
  if (kind === 'locations') {
    return exact(value, ['id', 'displayName', 'active', 'rowVersion'])
      && uuid.test(String(value.id)) && typeof value.displayName === 'string'
      && isCanonicalSafeTapTimeName(value.displayName) && typeof value.active === 'boolean'
      && Number.isSafeInteger(value.rowVersion) && Number(value.rowVersion) >= 1
      ? { id: String(value.id), displayName: value.displayName,
          active: value.active, rowVersion: Number(value.rowVersion) }
      : null;
  }
  if (kind === 'memberships') {
    if (!exact(value, ['id', 'displayName', 'role', 'homeLocationId',
      'workLocationIds', 'managementLocationIds'])
      || !uuid.test(String(value.id)) || typeof value.displayName !== 'string'
      || !isCanonicalSafeTapTimeName(value.displayName)
      || !['administrator', 'standortleitung', 'employee'].includes(String(value.role))
      || !(value.homeLocationId === null || uuid.test(String(value.homeLocationId)))
      || !Array.isArray(value.workLocationIds) || value.workLocationIds.some((id) => !uuid.test(String(id)))
      || !Array.isArray(value.managementLocationIds)
      || value.managementLocationIds.some((id) => !uuid.test(String(id)))) return null;
    return { id: String(value.id), displayName: value.displayName, role: value.role,
      homeLocationId: value.homeLocationId,
      workLocationIds: value.workLocationIds.map(String),
      managementLocationIds: value.managementLocationIds.map(String) };
  }
  if (kind === 'work_targets') {
    return exact(value, ['targetType', 'targetId', 'displayName', 'locationId'])
      && ['customer', 'project', 'general_work'].includes(String(value.targetType))
      && uuid.test(String(value.targetId)) && typeof value.displayName === 'string'
      && isCanonicalSafeTapTimeName(value.displayName)
      && (value.locationId === null || uuid.test(String(value.locationId)))
      ? { targetType: value.targetType, targetId: String(value.targetId),
          displayName: value.displayName, locationId: value.locationId }
      : null;
  }
  return exact(value, ['kind', 'id', 'displayName'])
    && ['membership', 'customer', 'project', 'work_target', 'nfc_assignment'].includes(String(value.kind))
    && uuid.test(String(value.id)) && typeof value.displayName === 'string'
    && value.displayName.length >= 1 && value.displayName.length <= 300
    ? { kind: value.kind, id: String(value.id), displayName: value.displayName }
    : null;
}
function parseEmployeeProjection(
  value: unknown,
  requestedCursor: string | null,
  requestedLocationId: string | null,
): SafeEmployeeProjection | null {
  if (!isRecord(value) || !exact(value, ['status', 'organization', 'employeeMemberships', 'nextCursor'])
    || value.status !== 'succeeded' || !isRecord(value.organization)
    || !exact(value.organization, ['id', 'name']) || !uuid.test(String(value.organization.id))
    || typeof value.organization.name !== 'string' || !Array.isArray(value.employeeMemberships)
    || !(value.nextCursor === null || (typeof value.nextCursor === 'string' && employeeCursor.test(value.nextCursor)))) return null;
  const memberships = value.employeeMemberships.map((entry) => isRecord(entry)
    && exact(entry, ['id', 'displayName', 'role', 'active', 'rowVersion', 'location'])
    && uuid.test(String(entry.id)) && typeof entry.displayName === 'string'
    && (entry.role === 'administrator' || entry.role === 'standortleitung' || entry.role === 'employee')
    && typeof entry.active === 'boolean'
    && Number.isSafeInteger(entry.rowVersion) && (entry.rowVersion as number) >= 1
    && (entry.location === null || (
      isRecord(entry.location)
      && exact(entry.location, ['id', 'name'])
      && uuid.test(String(entry.location.id))
      && typeof entry.location.name === 'string'
    ))
    ? { id: String(entry.id), displayName: entry.displayName, role: entry.role,
        active: entry.active, rowVersion: entry.rowVersion as number,
        location: entry.location === null ? null : {
          id: String(entry.location.id), name: entry.location.name as string,
        } }
    : null);
  if (memberships.some((entry) => entry === null)) return null;
  const projection: SafeEmployeeProjection = {
    organization: { id: String(value.organization.id), name: value.organization.name },
    employeeMemberships: memberships as SafeEmployeeProjection['employeeMemberships'],
    nextCursor: value.nextCursor,
  };
  return isSafeEmployeeProjectionPage(projection, requestedCursor, requestedLocationId)
    ? projection : null;
}
function parseMembershipMutation(value: unknown): true | null {
  return isRecord(value)
    && exact(value, ['status', 'membership', 'idempotentRetry'])
    && value.status === 'succeeded'
    && typeof value.idempotentRetry === 'boolean'
    && isRecord(value.membership)
    && exact(value.membership, ['id', 'role', 'active', 'rowVersion'])
    && uuid.test(String(value.membership.id))
    && (value.membership.role === 'administrator'
      || value.membership.role === 'standortleitung'
      || value.membership.role === 'employee')
    && typeof value.membership.active === 'boolean'
    && Number.isSafeInteger(value.membership.rowVersion)
    && (value.membership.rowVersion as number) >= 1
    ? true : null;
}
function parseProjects(value: unknown): CursorPage<SafeProject> | null {
  if (
    !isRecord(value)
    || !exact(value, ['projects', 'nextCursor'])
    || !Array.isArray(value.projects)
    || !(value.nextCursor === null || (
      typeof value.nextCursor === 'string' && projectCursor.test(value.nextCursor)
    ))
  ) return null;
  const projects = value.projects.map(parseProject);
  return projects.some((project) => project === null)
    ? null
    : {
        items: projects as SafeProject[],
        nextCursor: value.nextCursor,
      };
}
function parseProjectMutation(value: unknown): SafeProject | null {
  if (
    !isRecord(value)
    || !exact(value, ['status', 'idempotentRetry', 'project', 'receiptId'])
    || value.status !== 'succeeded'
    || typeof value.idempotentRetry !== 'boolean'
    || !uuid.test(String(value.receiptId))
  ) return null;
  return parseProject(value.project);
}
function parseProject(value: unknown): SafeProject | null {
  if (
    !isRecord(value)
    || !exact(value, ['projectId', 'displayName', 'active', 'rowVersion'])
    || !uuid.test(String(value.projectId))
    || typeof value.displayName !== 'string'
    || typeof value.active !== 'boolean'
    || !Number.isSafeInteger(value.rowVersion)
    || Number(value.rowVersion) < 1
  ) return null;
  return {
    projectId: String(value.projectId),
    displayName: value.displayName,
    active: value.active,
    rowVersion: Number(value.rowVersion),
  };
}
function parseReassignment(
  value: unknown,
  expectedActiveAssignmentId: string,
  expectedTargetCustomerId: string,
): { readonly assignmentChanged: boolean } | null {
  if (
    !isRecord(value)
    || !exact(value, [
      'status',
      'idempotentRetry',
      'assignmentChanged',
      'resultAssignmentId',
      'replacedAssignmentId',
      'targetCustomerId',
      'effectiveAt',
    ])
    || value.status !== 'succeeded'
    || typeof value.idempotentRetry !== 'boolean'
    || typeof value.assignmentChanged !== 'boolean'
    || !uuid.test(String(value.resultAssignmentId))
    || !(value.replacedAssignmentId === null || uuid.test(String(value.replacedAssignmentId)))
    || !uuid.test(String(value.targetCustomerId))
    || value.targetCustomerId !== expectedTargetCustomerId
    || !(value.effectiveAt === null || (
      typeof value.effectiveAt === 'string'
      && canonicalTimestamp.test(value.effectiveAt)
      && new Date(value.effectiveAt).toISOString() === value.effectiveAt
    ))
    || (
      value.assignmentChanged
        ? value.replacedAssignmentId !== expectedActiveAssignmentId
          || value.resultAssignmentId === expectedActiveAssignmentId
          || value.effectiveAt === null
        : value.resultAssignmentId !== expectedActiveAssignmentId
          || value.replacedAssignmentId !== null
          || value.effectiveAt !== null
    )
  ) return null;
  return { assignmentChanged: value.assignmentChanged };
}
function parseTimeRecords(value: unknown): CursorPage<SafeTimeRecord> | null {
  if (!isRecord(value) || !exact(value, ['status', 'records', 'nextCursor'])
    || value.status !== 'ready' || !Array.isArray(value.records)
    || !(value.nextCursor === null || (typeof value.nextCursor === 'string' && opaqueCursor.test(value.nextCursor)))) return null;
  const records = value.records.map((entry) => {
    if (!isRecord(entry) || !exact(entry, [
      'timeRecordId', 'employeeMembershipId', 'employeeDisplayName', 'targetType',
      'targetId', 'targetDisplayName', 'source', 'status', 'startedVia', 'stoppedVia',
      'startedAt', 'stoppedAt',
      'baseRowVersion', 'effectiveRevisionNumber', 'overlapsAnotherRecord',
      ...(isRecord(entry) && Object.hasOwn(entry,'details')?['details']:[]),
    ]) || !uuid.test(String(entry.timeRecordId)) || !uuid.test(String(entry.employeeMembershipId))
      || !uuid.test(String(entry.targetId)) || typeof entry.employeeDisplayName !== 'string'
      || typeof entry.targetDisplayName !== 'string'
      || !['customer', 'project', 'general_work'].includes(String(entry.targetType))
      || (entry.source !== 'canonical' && entry.source !== 'recovered')
      || (entry.status !== 'started' && entry.status !== 'stopped')
      || !(entry.startedVia === null || entry.startedVia === 'nfc' || entry.startedVia === 'manual')
      || !(entry.stoppedVia === null || entry.stoppedVia === 'nfc' || entry.stoppedVia === 'manual' || entry.stoppedVia === 'administration')
      || (entry.source === 'recovered'
        ? entry.startedVia !== null || entry.stoppedVia !== null
        : entry.startedVia === null
          || (entry.status === 'started' ? entry.stoppedVia !== null : entry.stoppedVia === null))
      || !isCanonicalTimestamp(entry.startedAt)
      || !(entry.stoppedAt === null || isCanonicalTimestamp(entry.stoppedAt))
      || (entry.status === 'started' ? entry.stoppedAt !== null : entry.stoppedAt === null)
      || !isNonNegativeInteger(entry.baseRowVersion)
      || !isNonNegativeInteger(entry.effectiveRevisionNumber)
      || typeof entry.overlapsAnotherRecord !== 'boolean'
      || (Object.hasOwn(entry,'details') && !isTimeRecordDetails(entry.details, true))) return null;
    return Object.freeze({
      ...(Object.hasOwn(entry,'details')?{details:entry.details as import('@taptime/mobile-work-contract').TimeRecordDetails}:{}),
      timeRecordId: String(entry.timeRecordId),
      employeeMembershipId: String(entry.employeeMembershipId),
      employeeDisplayName: entry.employeeDisplayName,
      targetType: entry.targetType as SafeTimeRecord['targetType'],
      targetId: String(entry.targetId),
      targetDisplayName: entry.targetDisplayName,
      startedVia: entry.startedVia as SafeTimeRecord['startedVia'],
      stoppedVia: entry.stoppedVia as SafeTimeRecord['stoppedVia'],
      source: entry.source,
      status: entry.status,
      startedAt: entry.startedAt,
      stoppedAt: entry.stoppedAt,
      baseRowVersion: entry.baseRowVersion,
      effectiveRevisionNumber: entry.effectiveRevisionNumber,
      overlapsAnotherRecord: entry.overlapsAnotherRecord,
    });
  });
  return records.some((entry) => entry === null)
    ? null
    : Object.freeze({
        items: Object.freeze(records as SafeTimeRecord[]),
        nextCursor: value.nextCursor as string | null,
      });
}
function parseReviewItems(value: unknown): CursorPage<SafeReviewItem> | null {
  const page = parseReviewItemQueryResponseV5(value);
  return page === null ? null : Object.freeze({items: page.items, nextCursor: page.nextCursor});
}
function parseCommittedWrite(value: unknown): true | null {
  if (!isRecord(value) || value.status !== 'committed' || typeof value.idempotentRetry !== 'boolean') return null;
  if (exact(value, [
    'status', 'timeRecordId', 'revisionNumber', 'startedAt', 'stoppedAt', 'idempotentRetry',
  ])) {
    return uuid.test(String(value.timeRecordId)) && isNonNegativeInteger(value.revisionNumber)
      && isCanonicalTimestamp(value.startedAt) && isCanonicalTimestamp(value.stoppedAt)
      ? true : null;
  }
  if (!exact(value, [
    'status', 'commandId', 'resolution', 'adjudicatedReviewItemIds', 'timeRecordId',
    'revisionNumber', 'idempotentRetry',
  ]) || !uuid.test(String(value.commandId))
    || !Array.isArray(value.adjudicatedReviewItemIds)
    || value.adjudicatedReviewItemIds.length < 1
    || value.adjudicatedReviewItemIds.some((id) => !uuid.test(String(id)))
    || !['no_time_record_change', 'adjust_existing_time_record', 'create_recovered_time_record'].includes(String(value.resolution))
    || !(value.timeRecordId === null || uuid.test(String(value.timeRecordId)))
    || !(value.revisionNumber === null || isNonNegativeInteger(value.revisionNumber))) return null;
  return true;
}
function parseReassignmentError(
  value: unknown,
  status: number,
): 'assignment_conflict' | 'assignment_in_use' | 'assignment_target_unavailable' | 'command_id_conflict' | null {
  if (!isRecord(value) || !exact(value, ['error']) || !isRecord(value.error) || !exact(value.error, ['code'])) return null;
  if (status === 404) {
    return value.error.code === 'assignment_target_unavailable'
      ? 'assignment_target_unavailable'
      : null;
  }
  return value.error.code === 'assignment_conflict'
    || value.error.code === 'assignment_in_use'
    || value.error.code === 'command_id_conflict'
    ? value.error.code
    : null;
}
function parseTimeReviewError(
  value: unknown,
  status: number,
): 'after_departure' | 'command_id_conflict' | 'time_review_conflict' | 'outside_window' | 'overlap' | 'review_open' | 'reason_required' | 'invalid_interval' | 'not_adjustable' | 'invalid_evidence' | null {
  if (!isRecord(value) || !exact(value, ['error']) || !isRecord(value.error)
    || !exact(value.error, ['code'])) return null;
  if (status === 409) {
    if (value.error.code === 'command_id_conflict') return 'command_id_conflict';
    return value.error.code === 'conflict' ? 'time_review_conflict' : null;
  }
  return value.error.code === 'outside_window' || value.error.code === 'overlap' || value.error.code === 'review_open' || value.error.code === 'reason_required' || value.error.code === 'invalid_interval' || value.error.code === 'after_departure' || value.error.code === 'not_adjustable' || value.error.code === 'invalid_evidence'
    ? value.error.code : null;
}
function parseProjectError(
  value: unknown,
): 'command_id_conflict' | 'project_in_use' | 'project_unavailable'
  | 'stale_row_version' | null {
  if (
    !isRecord(value)
    || !exact(value, ['error'])
    || !isRecord(value.error)
    || !exact(value.error, ['code'])
  ) return null;
  return value.error.code === 'command_id_conflict'
    || value.error.code === 'project_in_use'
    || value.error.code === 'project_unavailable'
    || value.error.code === 'stale_row_version'
    ? value.error.code
    : null;
}
function parseMembershipError(
  value: unknown,
): 'already_departed' | 'running_time_active' | 'running_time_too_long' | 'stop_awaiting_archive' | 'command_id_conflict' | 'last_administrator' | 'self_revocation_forbidden'
  | 'personnel_number_conflict'
  | 'stale_row_version' | 'target_unavailable' | null {
  if (!isRecord(value) || !exact(value, ['error']) || !isRecord(value.error)
    || !exact(value.error, ['code'])) return null;
  return value.error.code === 'already_departed' || value.error.code === 'running_time_active' || value.error.code === 'running_time_too_long' || value.error.code === 'stop_awaiting_archive'
    || value.error.code === 'personnel_number_conflict'
    || value.error.code === 'command_id_conflict'
    || value.error.code === 'last_administrator'
    || value.error.code === 'self_revocation_forbidden'
    || value.error.code === 'stale_row_version'
    || value.error.code === 'target_unavailable'
    ? value.error.code : null;
}
function parseLocationScopeError(value: unknown): 'location_scope_forbidden' | null {
  return isRecord(value)
    && exact(value, ['error'])
    && isRecord(value.error)
    && exact(value.error, ['code'])
    && value.error.code === 'location_scope_forbidden'
    ? 'location_scope_forbidden' : null;
}
function parseLocationSetupError(value: unknown):
  | 'command_id_conflict'
  | 'home_work_conflict'
  | 'location_in_use'
  | 'location_unavailable'
  | 'management_role_required'
  | 'membership_unavailable'
  | 'setup_incomplete'
  | 'stale_row_version'
  | 'target_unavailable'
  | null {
  if (!isRecord(value) || !exact(value, ['error']) || !isRecord(value.error)
    || !exact(value.error, ['code'])) return null;
  const accepted = new Set([
    'command_id_conflict', 'home_work_conflict', 'location_in_use', 'location_unavailable',
    'management_role_required', 'membership_unavailable', 'setup_incomplete',
    'stale_row_version', 'target_unavailable',
  ]);
  return typeof value.error.code === 'string' && accepted.has(value.error.code)
    ? value.error.code as Exclude<ReturnType<typeof parseLocationSetupError>, null>
    : null;
}
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function exact(value: Record<string, unknown>, keys: readonly string[]): boolean { return Object.keys(value).sort().join(',') === [...keys].sort().join(','); }

function isJsonContentType(value: string | null): boolean {
  return value !== null && value.split(';', 1)[0]?.trim().toLowerCase() === 'application/json';
}

function hasSafeDeclaredLength(response: Response, maximumBytes = maximumJsonBodyBytes): boolean {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength === null) return true;
  const length = Number(declaredLength);
  return Number.isSafeInteger(length) && length >= 0 && length <= maximumBytes;
}

async function readBoundedResponseText(
  response: Response,
  maximumBytes = maximumJsonBodyBytes,
): Promise<string | null> {
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      bytes += chunk.value.byteLength;
      if (bytes > maximumBytes) {
        try { await reader.cancel('Taptura response body exceeded its byte limit'); } catch { /* best-effort cleanup */ }
        return null;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    try { reader.releaseLock(); } catch { /* a failed or canceled stream has no usable data */ }
  }
}

async function readBoundedResponseBlob(
  response: Response,
  maximumBytes: number,
): Promise<Blob | null> {
  if (response.body === null) return new Blob([], { type: 'text/csv' });
  const reader = response.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return new Blob(chunks, { type: 'text/csv' });
      bytes += chunk.value.byteLength;
      if (bytes > maximumBytes) {
        try { await reader.cancel('Taptura CSV response exceeded its byte limit'); } catch { /* best-effort cleanup */ }
        return null;
      }
      const copy = new Uint8Array(new ArrayBuffer(chunk.value.byteLength));
      copy.set(chunk.value);
      chunks.push(copy.buffer);
    }
  } catch {
    return null;
  } finally {
    try { reader.releaseLock(); } catch { /* a failed or canceled stream has no usable data */ }
  }
}

function isCanonicalTimestamp(value: unknown): value is string {
  return typeof value === 'string' && canonicalTimestamp.test(value)
    && new Date(value).toISOString() === value;
}

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function validCalendarPage(value: unknown, limit: number, capture = false): value is MobileOwnTimeQueryResponse {
  const validate:(value:unknown)=>value is MobileOwnTimeQueryResponse=capture ? value=>isCaptureTimeResponse(value,true) : value=>isCalendarTimeResponse(value,true);
  if (!validate(value) || value.records.length > limit
    || Date.parse(value.windowStartedAt) >= Date.parse(value.windowEndedAt)) return false;
  const ids=value.records.map(record=>record.timeRecordId);
  return new Set(ids).size === ids.length
    && value.records.every(record=>record.status === 'stopped' && record.stoppedAt !== null
      && Date.parse(record.startedAt) < Date.parse(record.stoppedAt)
      && Date.parse(record.startedAt) < Date.parse(value.windowEndedAt)
      && Date.parse(record.stoppedAt) > Date.parse(value.windowStartedAt))
    && (value.activeRecord === null || (value.activeRecord.status === 'started'
      && value.activeRecord.stoppedAt === null && value.activeRecord.stoppedVia === null
      && !ids.includes(value.activeRecord.timeRecordId)));
}

function parseWebSearchResponse<K extends SearchKind>(kind: K, value: unknown, request: SearchRequests[K]): SearchResponses[K] | null {
  if (kind==='customer_detail' && isRecord(value) && value.scope==='people') {
    if (value.version!=='customer-hours.detail.v3' || !isRecord(value.customer)) return null;
    const {rowVersion,...customer}=value.customer;
    return isCustomerVersion(rowVersion) && parseSearchResponse(kind,{...value,version:'customer-hours.detail.v1',customer},request)
      ? value as unknown as SearchResponses[K] : null;
  }
  const personDays = kind === 'customer_person_days' && isRecord(value) && value.version === 'customer-hours.person-days.v2';
  const selfDays = kind === 'customer_detail' && isRecord(value) && value.scope === 'self' && value.version === 'customer-hours.detail.v2';
  if (!isRecord(value) || (!personDays && !selfDays)) {
    return parseSearchResponse(kind,value,request);
  }
  if (!Array.isArray(value.days)) return null;
  const days: Record<string,unknown>[] = [];
  for (const day of value.days) {
    if (!isRecord(day) || !Array.isArray(day.workModes) || !day.workModes.length ||
        !day.workModes.every(mode=>mode === null || mode === 'onsite' || mode === 'online') ||
        new Set(day.workModes).size !== day.workModes.length) return null;
    const {workModes,...prior} = day;
    days.push(prior);
  }
  return parseSearchResponse(kind,{...value,version:personDays ? 'customer-hours.person-days.v1' : 'customer-hours.detail.v1',days},request)
    ? value as unknown as SearchResponses[K] : null;
}
