import type { VerifiedProviderIdentity } from '@taptime/backend-identity';
import type { ManagedPersonTimeCommand, ManagedActiveSummaryCommand, ManagedPersonTimeResult, ManagedActiveSummaryResult } from '@taptime/backend-administration';
import type {
  AssignmentTarget,
  MembershipId,
  MembershipRole,
  NfcAssignmentId,
  NfcPayload,
  NfcTagId,
  OrganizationId,
  UserId,
} from '@taptime/core';
import type {
  DeferredLifecycleIngestionResult,
  LifecycleIngestionCommand,
  LifecycleIngestionResult,
} from '@taptime/backend-lifecycle';
import type {
  OfflineCaptureLeaseIssuer,
  OfflineEventReconciliationReader,
  OfflineLifecycleIngestor,
} from '@taptime/backend-offline-sync';
import type {
  AdminCoordinatorControls,
  AccountInvitationResult,
  CreateEmployeeMembershipInvitationCommand,
  CreateEmployeeMembershipInvitationResult,
  ChangeMembershipRoleCommand,
  CreateCustomerCommand,
  CreateCustomerResult,
  EmployeeEnrollmentCoordinatorControls,
  ProvisionNfcTagCommand,
  ProvisionNfcTagResult,
  ProvisionBreakNfcTagCommand,
  ProvisionBreakNfcTagResult,
  ReassignNfcTagCommand,
  ReassignNfcTagResult,
  ReadEmployeeMembershipsProjectionCommand,
  ReadEmployeeMembershipsProjectionResult,
  ReadEmployeeMembershipsProjectionV2Command,
  ReadEmployeeMembershipsProjectionV2Result,
  ReadSetupProjectionCommand,
  ReadSetupProjectionResult,
  RevokeMembershipCommand,
  MembershipMutationResult,
  MutateLocationSetupCommand,
  MutateLocationSetupResult,
  RecordPasswordResetCommand,
  RecordPasswordResetResult,
  ReassignmentCoordinatorControls,
  ReadAssignableLocationsCommand,
  ReadAssignableLocationsResult,
  ReadLocationSetupProjectionCommand,
  ReadLocationSetupProjectionResult,
  RedeemEmployeeMembershipInvitationCommand,
  RedeemEmployeeMembershipInvitationResult,
} from '@taptime/backend-administration';
import type { TimeEntryExporter } from '@taptime/backend-time-export';
import type { TimeReviewPort } from '@taptime/backend-time-review';
import type {
  MobileWorkReader,
  ProjectAdministrationPort,
} from '@taptime/backend-mobile-work';
import type {
  ManualBreakLifecycleIngestionCommand,
  ManualLifecycleIngestionCommand,
} from '@taptime/backend-lifecycle';

export interface ResolvedProductSession {
  readonly workModeEnabled?: boolean;
  readonly managementScope?: { readonly kind: 'organization' } | { readonly kind: 'location'; readonly locationId: string; readonly locationName: string } | null;
  readonly locationsEnabled?: boolean;
  readonly nfcSetupAvailable: boolean;
  readonly userId: UserId;
  readonly membershipId: MembershipId;
  readonly organizationId: OrganizationId;
  readonly role: MembershipRole;
}

export type SessionAuthorityResolution =
  | { readonly status: 'resolved'; readonly session: ResolvedProductSession; readonly displayName?: string | null }
  | { readonly status: 'rejected' };

export interface SessionAuthorityResolver {
  resolve(accessToken: string, includeWorkMode?: boolean, includeDisplayName?: boolean): Promise<SessionAuthorityResolution>;
}

export interface ResolvedAdministrationSession {
  readonly workModeEnabled?: boolean;
  readonly role: MembershipRole;
  readonly userId: UserId;
  readonly membershipId: MembershipId;
  readonly organizationId: OrganizationId;
  readonly locationsEnabled: boolean;
  readonly availableSections: readonly (
    | 'setup'
    | 'employees'
    | 'time_records'
    | 'time_export'
    | 'review_items'
    | 'own_time'
    | 'manual_capture'
  )[];
  readonly managementScope:
    | { readonly kind: 'organization' }
    | {
        readonly kind: 'locations';
        readonly locations: readonly { readonly id: string; readonly name: string }[];
      };
}

export type AdministrationSessionAuthorityResolution =
  | { readonly status: 'resolved'; readonly session: ResolvedAdministrationSession }
  | { readonly status: 'rejected' };

export interface AdministrationSessionAuthorityResolver {
  resolve(accessToken: string, includeWorkMode?: boolean): Promise<AdministrationSessionAuthorityResolution>;
}

export interface ResolvedScanContext {
  readonly assignmentId: NfcAssignmentId;
  readonly nfcTagId: NfcTagId;
  readonly subject:
    | { readonly type: 'work'; readonly target: AssignmentTarget }
    | { readonly type: 'break' };
}

export type ScanContextResolutionCommand = {
  readonly accessToken: string;
  readonly requestedOrganizationId: OrganizationId;
} & ({ readonly payload: NfcPayload } | { readonly sunProof: import('@taptime/core').SunProof });

export type ScanContextResolution =
  | { readonly status: 'resolved'; readonly context: ResolvedScanContext }
  | { readonly status: 'not_resolved' }
  | { readonly status: 'sun_version_unknown' } | { readonly status: 'sun_not_configured' }
  | { readonly status: 'rejected' };

export interface ScanContextResolver {
  resolve(command: ScanContextResolutionCommand): Promise<ScanContextResolution>;
}

export interface LifecycleIngestor {
  ingest(
    command: LifecycleIngestionCommand,
    expectedMembershipId?: MembershipId,
  ): Promise<LifecycleIngestionResult>;
}

export interface DeferredLifecycleIngestor {
  ingestDeferred(
    command: LifecycleIngestionCommand,
    expectedMembershipId: MembershipId,
  ): Promise<DeferredLifecycleIngestionResult>;
}

export interface ManualLifecycleIngestor {
  ingestManual(command: ManualLifecycleIngestionCommand): Promise<LifecycleIngestionResult>;
  ingestManualBreak(command: ManualBreakLifecycleIngestionCommand): Promise<LifecycleIngestionResult>;
}

export interface AdministrationCoordinator {
  strictAssignments?(accessToken: string, request: import('@taptime/mobile-work-contract').StrictAssignmentRequest):
    Promise<import('@taptime/mobile-work-contract').StrictAssignmentResult>;
  changeTargetAssignment?(command: import('@taptime/mobile-work-contract').TargetAssignmentChangeRequest & { readonly accessToken: string }): Promise<import('@taptime/mobile-work-contract').TargetAssignmentChangeResult>;
  queryTargetAssignments?(command: { readonly accessToken: string; readonly request: import('@taptime/mobile-work-contract').TargetAssignmentQueryRequest }): Promise<import('@taptime/mobile-work-contract').TargetAssignmentQueryResult>;
  querySearch?: import('@taptime/mobile-work-contract').SearchReader<'setup_customers' | 'setup_tags'>['querySearch'];
  removeTag?(command:import('@taptime/mobile-work-contract').RemoveNfcTagRequest & {readonly accessToken:string}):Promise<import('@taptime/mobile-work-contract').RemoveNfcTagResult>;
  inspectTagV3?: import('@taptime/backend-administration').AdminWriteSessionCoordinator['inspectTagV3'];
  inspectTagV2?(command:import('@taptime/mobile-work-contract').InspectTagRequest & {readonly accessToken:string}):Promise<import('@taptime/mobile-work-contract').InspectTagResultV2>;
  sunSetupRound?: import('@taptime/backend-administration').AdminWriteSessionCoordinator['sunSetupRound'];
  inspectTag?(command:import('@taptime/mobile-work-contract').InspectTagRequest & {readonly accessToken:string}):Promise<import('@taptime/mobile-work-contract').InspectTagResult>;
  reuseTag?(command:ProvisionNfcTagCommand|ProvisionBreakNfcTagCommand):Promise<{readonly status:string;readonly validationFingerprint?:string}>;
  manageCustomer?: import('@taptime/backend-administration').AdminWriteSessionCoordinator['manageCustomer'];
  setCustomerQuota?: import('@taptime/backend-administration').AdminWriteSessionCoordinator['setCustomerQuota'];
  createCustomer(
    command: CreateCustomerCommand,
    controls?: AdminCoordinatorControls,
  ): Promise<CreateCustomerResult>;

  provisionNfcTag(
    command: ProvisionNfcTagCommand,
    controls?: AdminCoordinatorControls,
  ): Promise<ProvisionNfcTagResult>;
  provisionBreakNfcTag?(
    command: ProvisionBreakNfcTagCommand,
    controls?: AdminCoordinatorControls,
  ): Promise<ProvisionBreakNfcTagResult>;

  readSetupProjection(
    command: ReadSetupProjectionCommand,
    controls?: AdminCoordinatorControls,
  ): Promise<ReadSetupProjectionResult>;

  readAssignableLocations?(
    command: ReadAssignableLocationsCommand,
    controls?: AdminCoordinatorControls,
  ): Promise<ReadAssignableLocationsResult>;

  readLocationSetupProjection?(
    command: ReadLocationSetupProjectionCommand,
    controls?: AdminCoordinatorControls,
  ): Promise<ReadLocationSetupProjectionResult>;

  mutateLocationSetup?(
    command: MutateLocationSetupCommand,
    controls?: AdminCoordinatorControls,
  ): Promise<MutateLocationSetupResult>;
}

export interface EmployeeMembershipEnrollmentCoordinator {
  readMembershipPayroll?: import('@taptime/backend-administration').EmployeeMembershipEnrollmentCoordinator['readMembershipPayroll'];
  readPayrollSettings?: import('@taptime/backend-administration').EmployeeMembershipEnrollmentCoordinator['readPayrollSettings'];
  setPersonnelNumber?: import('@taptime/backend-administration').EmployeeMembershipEnrollmentCoordinator['setPersonnelNumber'];
  setWorkWageType?: import('@taptime/backend-administration').EmployeeMembershipEnrollmentCoordinator['setWorkWageType'];

  queryArchive?: import('@taptime/mobile-work-contract').ArchiveReader['queryArchive'];
  querySearch?: import('@taptime/mobile-work-contract').SearchReader<'managed_people' | 'memberships'>['querySearch'];
  readManagedPersonTime?(command: ManagedPersonTimeCommand, controls?: EmployeeEnrollmentCoordinatorControls): Promise<ManagedPersonTimeResult>;
  readManagedActiveSummary?(command: ManagedActiveSummaryCommand, controls?: EmployeeEnrollmentCoordinatorControls): Promise<ManagedActiveSummaryResult>;
  resendAccountInvitation?(command:{accessToken:string;expectedMembershipId:MembershipId;commandId:string;targetMembershipId:string}, controls?: EmployeeEnrollmentCoordinatorControls): Promise<{status:string}>;
  createAccountInvitation?(
    command: { readonly accessToken: string; readonly expectedMembershipId: MembershipId;
      readonly commandId: string; readonly displayName: string; readonly email: string;
      readonly locationId: string | null },
    controls?: EmployeeEnrollmentCoordinatorControls,
  ): Promise<AccountInvitationResult>;
  createInvitation(
    command: CreateEmployeeMembershipInvitationCommand,
    controls?: EmployeeEnrollmentCoordinatorControls,
  ): Promise<CreateEmployeeMembershipInvitationResult>;

  redeemInvitation(
    command: RedeemEmployeeMembershipInvitationCommand,
    controls?: EmployeeEnrollmentCoordinatorControls,
  ): Promise<RedeemEmployeeMembershipInvitationResult>;

  readEmployeeMembershipsProjection(
    command: ReadEmployeeMembershipsProjectionCommand,
    controls?: EmployeeEnrollmentCoordinatorControls,
  ): Promise<ReadEmployeeMembershipsProjectionResult>;

  readEmployeeMembershipsProjectionV2?(
    command: ReadEmployeeMembershipsProjectionV2Command,
    controls?: EmployeeEnrollmentCoordinatorControls,
  ): Promise<ReadEmployeeMembershipsProjectionV2Result>;

  revokeMembership(
    command: RevokeMembershipCommand,
    controls?: EmployeeEnrollmentCoordinatorControls,
  ): Promise<MembershipMutationResult>;

  readMembershipName?(
    command: { accessToken: string; expectedMembershipId: MembershipId; targetMembershipId: MembershipId },
    controls?: EmployeeEnrollmentCoordinatorControls,
  ): Promise<{ status: 'succeeded'; displayName: string | null; rowVersion: number } | { status: 'invalid_request' | 'unauthorized' | 'forbidden' }>;

  renameMembership?(
    command: RevokeMembershipCommand & { readonly displayName: string },
    controls?: EmployeeEnrollmentCoordinatorControls,
  ): Promise<MembershipMutationResult>;

  changeMembershipRole(
    command: ChangeMembershipRoleCommand,
    controls?: EmployeeEnrollmentCoordinatorControls,
  ): Promise<MembershipMutationResult>;

  recordPasswordReset(
    command: RecordPasswordResetCommand,
    controls?: EmployeeEnrollmentCoordinatorControls,
  ): Promise<RecordPasswordResetResult>;
}

export interface NfcTagReassignmentPort {
  reassignNfcTag(
    command: ReassignNfcTagCommand,
    controls?: ReassignmentCoordinatorControls,
  ): Promise<ReassignNfcTagResult>;
}

export interface BackendApiDependencies {
  readonly lockScreen?: Pick<import('./LockScreenCoordinator.js').LockScreenCoordinator, 'issue' | 'perform'>;
  readonly authentication?: {
    verifyAccessToken(accessToken: string): Promise<VerifiedProviderIdentity | null>;
    checkTenantAccess(identity: VerifiedProviderIdentity): Promise<void>;
  };
  readonly operator?: Pick<import('./OperatorCoordinator.js').OperatorCoordinator,'execute'>;
  readonly administrationStop?: Pick<import('@taptime/backend-time-review').AdministrationStopCoordinator, 'execute'>;
  readonly timeVoid?: Pick<import('@taptime/backend-time-review').TimeVoidCoordinator, 'void'|'query'>;
  readonly timeSupplement?: Pick<import('@taptime/backend-time-review').TimeSupplementCoordinator, 'execute'>;
  readonly healthCheck?: () => Promise<void>;
  readonly sessionAuthority: SessionAuthorityResolver;
  readonly brandingReader?: (session: { organizationId:string; userId:string; membershipId:string }) => Promise<import('@taptime/core').BrandingResponse|null>;
  readonly restoreReviewsReader?: (session: { readonly organizationId: string; readonly userId: string; readonly membershipId: string }) => Promise<import('@taptime/offline-sync-contract').RestoreReviewsV1>;
  readonly restoreRecoveryReader?: (session: { readonly organizationId: string; readonly userId: string; readonly membershipId: string }) => Promise<import('@taptime/offline-sync-contract').RestoreRecoveryStateV1>;
  readonly recordMembershipSignIn?: (session: { readonly organizationId: string; readonly userId: string; readonly membershipId: string }) => Promise<void>;
  readonly administrationSessionAuthority?: AdministrationSessionAuthorityResolver;
  readonly scanContextResolver: ScanContextResolver;
  readonly lifecycleIngestor: LifecycleIngestor;
  readonly deferredLifecycleIngestor: DeferredLifecycleIngestor;
  readonly offlineCaptureLeaseIssuer: OfflineCaptureLeaseIssuer;
  readonly offlineLifecycleIngestor: OfflineLifecycleIngestor;
  readonly offlineEventReconciliationReader: OfflineEventReconciliationReader;
  readonly administration: AdministrationCoordinator;
  readonly employeeEnrollment: EmployeeMembershipEnrollmentCoordinator;
  readonly tagReassignment: NfcTagReassignmentPort;
  readonly timeEntryExporter: TimeEntryExporter;
  readonly timeReview: TimeReviewPort;
  readonly manualLifecycleIngestor?: ManualLifecycleIngestor;
  readonly mobileWorkReader?: MobileWorkReader;
  readonly projectAdministration?: ProjectAdministrationPort;
}

export type BackendApiRoute =
  | 'branding'
  | 'lock_screen_capability' | 'lock_screen_action'
  | 'admin_strict_assignments_query'
  | 'admin_strict_assignments_change'
  | 'admin_target_assignment_change'
  | 'admin_target_assignment_query'
  | 'customer_quota_alerts'
  | `operator_${import('./OperatorCoordinator.js').OperatorAction}`
  | 'health'
  | 'admin_create_customer'
  | 'admin_create_employee_invitation'
  | 'admin_resend_employee_account_invitation'
  | 'admin_create_employee_account_invitation'
  | 'admin_employee_memberships_projection'
  | 'admin_employee_memberships_projection_v2'
  | 'admin_employee_memberships_projection_v3'
  | 'admin_employee_memberships_projection_v4'
  | 'admin_archive_people' | 'admin_archive_targets' | 'admin_archive_status'
  | 'admin_managed_active_summary_v2' | 'admin_managed_person_time_v2'
  | 'admin_managed_person_time'
  | 'admin_managed_active_summary'
  | 'admin_revoke_membership'
  | 'admin_change_membership_role'
  | 'admin_personnel_query'
  | 'admin_personnel_change'
  | 'admin_payroll_query'
  | 'admin_wage_change'
  | 'admin_rename_membership'
  | 'admin_read_membership_name'
  | 'auth_password_reset_audit'
  | 'admin_provision_nfc_tag'
  | 'admin_provision_break_nfc_tag'
  | 'admin_reassign_nfc_tag'
  | 'admin_setup_projection'
  | 'admin_setup_projection_v2'
  | 'admin_setup_projection_v3'
  | 'admin_time_entry_export'
  | 'time_entry_export_v2'
  | 'time_entry_export_v5' | 'time_entry_export_v6' | 'time_entry_export_v7'
  | 'time_entry_export_v4'
  | 'time_entry_export_v3'
  | 'administration_stop'
  | 'time_backfill' | 'time_backfill_v2'
  | 'time_comment'
  | 'time_void'
  | 'time_voided_query'
  | 'admin_time_backfill_targets'
  | 'admin_time_backfill_targets_v2'
  | 'admin_time_record_query'
  | 'admin_time_record_query_v2'
  | 'admin_time_record_correction' | 'admin_time_record_correction_v2' | 'admin_time_record_correction_v3' | 'admin_self_time_changes' | 'admin_month_close_query' | 'admin_month_close'
  | 'admin_review_item_query'
  | 'admin_review_item_query_v2'
  | 'admin_review_item_query_v3'
  | 'admin_review_item_query_v4'
  | 'admin_review_days_query_v2'
  | 'admin_review_item_query_v5'
  | 'admin_restore_review_resolution' | 'admin_restore_review_resolution_v2'
  | 'admin_review_days_query'
  | 'admin_review_adjudication'
  | 'admin_project_query'
  | 'admin_project_query_v2'
  | 'admin_project_create'
  | 'admin_project_deactivate'
  | 'admin_assignable_locations'
  | 'admin_location_setup_projection'
  | 'admin_location_setup_mutation'
  | 'deferred_lifecycle'
  | 'employee_enrollment_redeem'
  | 'lifecycle_v2'
  | 'lifecycle'
  | 'manual_lifecycle' | 'manual_lifecycle_v2'
  | 'manual_break_lifecycle'
  | 'customer_hours'
  | 'customer_hours_detail' | 'customer_hours_detail_v3'
  | 'customer_person_days'
  | 'customer_hours_page'
  | 'admin_sun_start' | 'admin_sun_step'
  | 'admin_customer_manage' | 'admin_customer_manage_v2' | 'admin_tag_inspect' | 'admin_tag_inspect_v2' | 'admin_tag_inspect_v3' | 'admin_tag_remove' | 'admin_tag_reuse'
  | 'admin_customer_quota' | 'admin_customer_quota_v2'
  | 'mobile_own_time'
  | 'mobile_work_targets'
  | 'mobile_work_targets_v2'
  | 'offline_capture_lease'
  | 'offline_capture_lease_page'
  | 'offline_capture_lease_v2'
  | 'offline_capture_lease_page_v2'
  | 'offline_capture_lease_v3'
  | 'offline_capture_lease_page_v3'
  | 'offline_lifecycle'
  | 'offline_lifecycle_v2'
  | 'offline_lifecycle_v3'
  | 'offline_lifecycle_v6'
  | 'offline_lifecycle_v5'
  | 'offline_lifecycle_v4'
  | 'offline_sequence_skip'
  | 'offline_reconciliation'
  | 'offline_reconciliation_v2'
  | 'offline_review_state'
  | 'scan_context'
  | 'scan_context_v2'
  | 'scan_context_v3'
  | 'session'
  | 'session_v2'
  | 'restore_recovery' | 'restore_reviews' | 'restore_evidence' | 'restore_evidence_v2';

export interface BackendApiDiagnostic {
  readonly code:
    | 'lock_screen_failed'
    | 'operator_failed'
    | 'administration_failed'
    | 'account_invitation_provider_request'
    | 'account_invitation_needs_attention'
    | 'employee_enrollment_failed'
    | 'lifecycle_ingestion_failed'
    | 'offline_synchronization_failed'
    | 'scan_context_resolution_failed'
    | 'session_resolution_failed'
    | 'membership_sign_in_failed'
    | 'time_entry_export_failed'
    | 'invalid_export_filename'
    | 'mobile_work_failed'
    | 'time_review_failed';
  readonly route?: BackendApiRoute;
  readonly correlationId: string;
  readonly organizationId?: string;
  readonly administratorMembershipId?: string;
  readonly targetAccount?: string;
  readonly reason?: 'other_organization' | 'outside_management_scope' | 'account_not_invited' | 'identity_unavailable' | 'settings_unsafe' | 'settings_unavailable';
  readonly operatorId?: string;
}

export type BackendApiDiagnosticSink = (diagnostic: BackendApiDiagnostic) => void;

// C1 names remain aliases so its published private regression contract stays source-compatible.
export type SessionApiDiagnostic = BackendApiDiagnostic;
export type SessionApiDiagnosticSink = BackendApiDiagnosticSink;
