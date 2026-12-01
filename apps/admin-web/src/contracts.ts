import type {WorkMode} from '@taptime/core';
import type { RecoveryReview, RestoreReference } from '@taptime/time-review-contract';
import type { MembershipPayroll, PayrollSettings } from '@taptime/administration-contract/payroll';
import type { ReviewDay } from '@taptime/time-review-contract';
import type { ArchiveRequests, ArchiveResponses } from '@taptime/mobile-work-contract';
import type { PageResult } from '../../mobile/src/search/search';
import type {AssignmentCapability} from './targetAssignments';
import type {QuotaAlertsCapability} from '../../mobile/src/search/search';
import type { ClientSearchCapability } from '../../mobile/src/search/search';
export type MembershipNameResult = { readonly status: 'ready'; readonly displayName: string | null; readonly rowVersion: number } | { readonly status: 'error'; readonly message: string };
export type PayrollReadResult<T> = ({ readonly status: 'ready' } & T) | { readonly status: 'error'; readonly message: string };
export type RenameMembershipResult = { readonly status: 'saved' } | { readonly status: 'error'; readonly message: string };
export interface Notice { readonly kind: 'success' | 'info' | 'error'; readonly text: string; }
import type { TimeEditInput,TimeEditResult } from './timeEditing';
import type { MobileOwnTimeQueryResponse, SafeWorkTarget } from '@taptime/mobile-work-contract';
import type { ManagedActiveSummary } from '@taptime/administration-contract/managed-people';
import type {
  ParsedAdministrationSetupProjectionV2,
} from '@taptime/administration-contract/setup-projection';

export type SafeProjection = Omit<ParsedAdministrationSetupProjectionV2,'nfcTags'> & {readonly nfcTags:readonly (ParsedAdministrationSetupProjectionV2['nfcTags'][number]&{readonly customerDisplayName?:string|null})[]};
export interface SafeEmployeeProjection {
  readonly organization: { readonly id: string; readonly name: string };
  readonly employeeMemberships: readonly {
    readonly id: string;
    readonly displayName: string;
    readonly role: 'administrator' | 'standortleitung' | 'employee';
    readonly active: boolean;
    readonly rowVersion: number;
    readonly location: { readonly id: string; readonly name: string } | null;
  }[];
  readonly nextCursor: string | null;
}
export type AdministrationSection =
  | 'setup'
  | 'employees'
  | 'time_records'
  | 'time_export'
  | 'review_items'
  | 'own_time'
  | 'manual_capture';
export interface AdministrationLocation {
  readonly id: string;
  readonly name: string;
}
export interface LocationSetupState {
  readonly locations: readonly {
    readonly id: string;
    readonly displayName: string;
    readonly active: boolean;
    readonly rowVersion: number;
  }[];
  readonly memberships: readonly {
    readonly id: string;
    readonly displayName: string;
    readonly role: 'administrator' | 'standortleitung' | 'employee';
    readonly homeLocationId: string | null;
    readonly workLocationIds: readonly string[];
    readonly managementLocationIds: readonly string[];
  }[];
  readonly workTargets: readonly {
    readonly targetType: 'customer' | 'project' | 'general_work';
    readonly targetId: string;
    readonly displayName: string;
    readonly locationId: string | null;
  }[];
  readonly activationGaps: readonly {
    readonly kind: 'membership' | 'customer' | 'project' | 'work_target' | 'nfc_assignment';
    readonly id: string;
    readonly displayName: string;
  }[];
}
export type AdministrationManagementScope =
  | { readonly kind: 'organization' }
  | {
      readonly kind: 'locations';
      readonly locations: readonly AdministrationLocation[];
    };
export interface VolatileInvitationSecret {
  readonly value: string;
  readonly expiresAt: string;
}
export interface ReassignmentIntent {
  readonly commandId: string;
  readonly nfcTagId: string;
  readonly expectedActiveAssignmentId: string;
  readonly targetCustomerId: string;
}
export interface SafeProject {
  readonly projectId: string;
  readonly displayName: string;
  readonly active: boolean;
  readonly rowVersion: number;
}
export interface SafeTimeRecord {
  readonly employeeMembershipId?: string;
  readonly details?: import('@taptime/mobile-work-contract').TimeRecordDetails;
  readonly timeRecordId: string;
  readonly employeeDisplayName: string;
  readonly targetType: 'customer' | 'project' | 'general_work';
  readonly targetId?: string;
  readonly targetDisplayName: string;
  readonly startedVia: 'nfc' | 'manual' | null;
  readonly stoppedVia: 'nfc' | 'manual' | 'administration' | null;
  readonly source: 'canonical' | 'recovered';
  readonly status: 'started' | 'stopped';
  readonly startedAt: string;
  readonly stoppedAt: string | null;
  readonly baseRowVersion: number;
  readonly effectiveRevisionNumber: number;
  readonly overlapsAnotherRecord: boolean;
}
export interface SafeReviewItem {
  readonly employeeMembershipId: string;
  readonly reviewItemId: string;
  readonly source: 'offline_v2' | 'server_legacy' | 'offline_skip' | 'restore_recovery';
  readonly recovery?: RecoveryReview | null;
  readonly restoreReference?: RestoreReference | null;
  readonly employeeDisplayName: string;
  readonly targetType: 'customer' | 'project' | 'general_work' | 'break';
  readonly targetId?: string | null;
  readonly targetDisplayName: string;
  readonly triggerType: 'nfc' | 'manual';
  readonly occurredAt: string;
  readonly reviewReason: string;
  readonly deviceSequence: number | null;
  readonly predecessorBlocked: boolean;
}
export interface CursorPage<Value> {
  readonly items: readonly Value[];
  readonly nextCursor: string | null;
}
export type AdminSection = 'setup' | 'employees' | 'timeRecords' | 'reviewItems';
export type CompletedAdminAction = 'location_created' | 'customer_created' | 'project_created' | 'invitation_created';
export type SectionStatus =
  | { readonly status: 'ready' }
  | { readonly status: 'loading' }
  | { readonly status: 'closed' }
  | { readonly status: 'unavailable'; readonly message: string };
export interface TimeCorrectionIntent {
  readonly commandId: string;
  readonly timeRecord: SafeTimeRecord;
  readonly startedAt: string;
  readonly stoppedAt: string;
  readonly reason: string | null;
}
export interface ReviewAdjudicationIntent {
  readonly workMode?: WorkMode;
  readonly commandId: string;
  readonly reviewItem: SafeReviewItem;
  readonly resolution: 'no_time_record_change' | 'adjust_existing_time_record'
    | 'create_recovered_time_record' | 'completeness_unconfirmed';
  readonly timeRecord: SafeTimeRecord | null;
  readonly startedAt: string | null;
  readonly stoppedAt: string | null;
  readonly reason: string;
}
export type RemoteValue<T> =
  | { readonly status: 'loading'; readonly value: null }
  | { readonly status: 'ready'; readonly value: T }
  | { readonly status: 'unavailable'; readonly value: null; readonly message: string };
export type ReviewDayState = RemoteValue<Pick<ReviewDay, 'records' | 'activeRecord' | 'windowStartedAt' | 'windowEndedAt'> & { readonly nextCursor: string | null }> & { readonly reviewItemId: string };
export type ManagedPeopleState = RemoteValue<ManagedActiveSummary> & { readonly isRunning: boolean | null; readonly month?: string; readonly search?:string|null; readonly busy?:boolean; readonly failed?:boolean };
export type CalendarState = RemoteValue<MobileOwnTimeQueryResponse> & { readonly targetMembershipId: string | null; readonly month: string; readonly canManageTime?: boolean };
export interface ReviewCorrectionRecords {
  readonly toExclusive: string;
  readonly reviewItemId: string;
  readonly targetMembershipId: string;
  readonly month: string;
  readonly status: 'loading' | 'ready' | 'unavailable';
  readonly records: readonly SafeTimeRecord[];
  readonly nextCursor: string | null;
  readonly usedCursors: readonly string[];
  readonly message: string | null;
}
export type AdminWebState =
  | { readonly status: 'organization_paused' }
  | { readonly status: 'signed_out'; readonly notice?: Notice; readonly passwordResetCompleted?: true }
  | { readonly status: 'signing_in' }
  | { readonly status: 'password_recovery'; readonly completing: boolean; readonly notice: Notice | null }
  | { readonly status: 'loading' }
  | { readonly status: 'forbidden'; readonly message: string }
  | { readonly status: 'unavailable'; readonly message: string }
  | {
      readonly status: 'ready';
      readonly branding?: import('@taptime/core').Branding;
      readonly brandOrganizationName?: string;
      readonly ownDisplayName?: string;
      readonly roleAssignmentMembershipId?: string;
      readonly membershipId?: string;
      readonly timeEditBusy?: boolean;
      readonly reviewDay?: ReviewDayState;
      readonly reviewCorrectionRecords?: ReviewCorrectionRecords;
      readonly role: 'administrator' | 'standortleitung' | 'employee';
      readonly calendar?: CalendarState;
      readonly workTargets?: RemoteValue<readonly SafeWorkTarget[]> & {readonly search?:string|null;readonly nextCursor?:string|null;readonly busy?:boolean;readonly failed?:boolean};
      readonly manual?: { readonly busy: boolean; readonly pending: boolean; readonly message: string | null; };
      readonly managedPeople?: ManagedPeopleState;
      readonly workModeEnabled?: boolean;
      readonly locationsEnabled: boolean;
      readonly availableSections: readonly AdministrationSection[];
      readonly managementScope: AdministrationManagementScope;
      readonly selectedLocation: AdministrationLocation | null;
      readonly assignableLocations: readonly AdministrationLocation[];
      readonly locationSetup: LocationSetupState | null;
      readonly locationSetupBusy: boolean;
      readonly locationSetupFailed?: boolean;
      readonly projection: SafeProjection;
      readonly employeeProjection: SafeEmployeeProjection;
      readonly creating: boolean;
      readonly creatingEmployee: boolean;
      readonly invitation: VolatileInvitationSecret | null;
      readonly reassignmentIntent: ReassignmentIntent | null;
      readonly reassigning: boolean;
      readonly projects?: readonly SafeProject[];
      readonly projectsNextCursor?: string | null;
      readonly projectBusy?: boolean;
      readonly timeRecords: readonly SafeTimeRecord[];
      readonly timeRecordsNextCursor: string | null;
      readonly reviewItems: readonly SafeReviewItem[];
      readonly reviewItemsNextCursor: string | null;
      readonly sections: Readonly<Record<AdminSection, SectionStatus>>;
      readonly timeWindow: { readonly fromInclusive: string; readonly toExclusive: string };
      readonly timeReviewBusy: boolean;
      readonly correctionIntent: TimeCorrectionIntent | null;
      readonly adjudicationIntent: ReviewAdjudicationIntent | null;
      readonly notice: Notice | null;
      readonly completedAction?: CompletedAdminAction | null;
    };
export type WebArchiveKind = 'people' | 'targets' | 'status';
export type WebArchiveRequest<K extends WebArchiveKind> = Omit<ArchiveRequests[K], 'expectedMembershipId' | 'limit'>;
export interface AdminWebCapability extends ClientSearchCapability, QuotaAlertsCapability, AssignmentCapability {
  queryArchive?<K extends WebArchiveKind>(kind: K, request: WebArchiveRequest<K>): Promise<PageResult<ArchiveResponses[K]>>;
  removeTag?(nfcTagId:string,expectedAssignmentId:string):Promise<import('@taptime/mobile-work-contract').RemoveNfcTagResult>;
  manageCustomer?(customerId:string,change:import('@taptime/mobile-work-contract').CustomerManagementChange):Promise<import('@taptime/mobile-work-contract').ManageCustomerResult>;
  setCustomerQuota?(customerId:string,minutes:number|null):Promise<import('@taptime/mobile-work-contract').SetCustomerQuotaResult>;
  readCustomerHours?(month: string): Promise<import('@taptime/mobile-work-contract').CustomerHoursResult>;
  readonly loadVoidedTime?: (targetMembershipId:string,fromInclusive:string,toExclusive:string)=>Promise<import('@taptime/mobile-work-contract').VoidedTimeSelection>;
  readonly saveTimeEdit?: (input: TimeEditInput) => Promise<TimeEditResult>;
  readonly loadOwnTime?: (month: string) => Promise<void>;
  readonly loadWorkTargets?: (search?:string|null,append?:boolean) => Promise<void>;
  readonly captureManual?: (target: SafeWorkTarget | 'break' | 'stop', workMode?: WorkMode) => Promise<void>;
  readonly refreshManagedPeople?: (isRunning?: boolean | null, append?: boolean, month?: string,search?:string|null) => Promise<void>;
  readonly loadPersonTime?: (targetMembershipId: string, month: string) => Promise<void>;
  getState(): AdminWebState;
  subscribe(listener: () => void): () => void;
  signIn(email: string, password: string): Promise<void>;
  requestPasswordReset(email: string): Promise<void>;
  completePasswordRecovery(password: string): Promise<void>;
  signOut(): Promise<void>;
  refresh(): Promise<void>;
  selectLocation(locationId: string | null): Promise<void>;
  setTimeWindow(fromInclusive: string, toExclusive: string, pinned?: boolean): Promise<void>;
  retrySection(section: AdminSection): Promise<void>;
  createCustomer(displayName: string, locationId?: string): Promise<void>;
  createEmployeeInvitation(
    displayName: string,
    role: 'administrator' | 'standortleitung' | 'employee',
    locationId?: string | null,
  ): Promise<void>;
  revokeMembership(membershipId: string, expectedRowVersion: number): Promise<void>;
  readMembershipPayroll?(targetMembershipId: string): Promise<PayrollReadResult<MembershipPayroll>>;
  setPersonnelNumber?(targetMembershipId: string, expectedRowVersion: number, personnelNumber: string | null, commandId: string): Promise<RenameMembershipResult>;
  readPayrollSettings?(fromInclusive: string, toExclusive: string): Promise<PayrollReadResult<PayrollSettings>>;
  setWorkWageType?(expectedRowVersion: number, workWageType: string | null, commandId: string): Promise<RenameMembershipResult>;
  readMembershipName?(targetMembershipId: string): Promise<MembershipNameResult>;
  renameMembership?(targetMembershipId: string, expectedRowVersion: number, displayName: string, commandId: string): Promise<RenameMembershipResult>;
  changeMembershipRole(
    membershipId: string,
    expectedRowVersion: number,
    role: 'administrator' | 'standortleitung' | 'employee',
  ): Promise<void>;
  loadMoreEmployees(): Promise<void>;
  dismissInvitation(): void;
  prepareReassignment(nfcTagId: string, targetCustomerId: string): void;
  cancelReassignment(): void;
  confirmReassignment(): Promise<void>;
  prepareCorrection(timeRecordId: string, startedAt: string, stoppedAt: string, reason: string | null): void;
  cancelCorrection(): void;
  confirmCorrection(): Promise<void>;
  prepareAdjudication(
    reviewItemId: string,
    resolution: ReviewAdjudicationIntent['resolution'],
    timeRecordId: string | null,
    startedAt: string | null,
    stoppedAt: string | null,
    reason: string, workMode?: WorkMode,
  ): void;
  cancelAdjudication(): void;
  confirmAdjudication(): Promise<void>;
  exportTimeRecords(version?: 3 | 4 | 5): Promise<void>;
  loadMoreTimeRecords(): Promise<void>;
  loadMoreReviewItems(): Promise<void>;
  readonly loadSelfTimeChanges?: (month:string,cursor:import('@taptime/time-review-contract').SelfTimeChangePosition|null) =>
    Promise<import('@taptime/time-review-contract').SelfTimeChangesPage|null>;
  readonly loadReviewDays?: (reviewItemIds: readonly string[]) => Promise<Readonly<Record<string, ReviewDayState>>>;
  readonly loadReviewDay?: (reviewItemId: string) => Promise<void>;
  readonly loadReviewCorrectionRecords?: (reviewItemId: string, month: string, append?: boolean) => Promise<void>;
  readonly refreshProjects?: () => Promise<void>;
  readonly loadMoreProjects?: () => Promise<void>;
  readonly createProject?: (displayName: string, locationId?: string) => Promise<void>;
  readonly deactivateProject?: (projectId: string) => Promise<void>;
  readonly refreshLocationSetup?: () => Promise<void>;
  readonly createLocation?: (displayName: string) => Promise<void>;
  readonly renameLocation?: (locationId: string, expectedRowVersion: number,
    displayName: string) => Promise<void>;
  readonly deactivateLocation?: (locationId: string, expectedRowVersion: number) => Promise<void>;
  readonly setHomeLocation?: (membershipId: string, locationId: string) => Promise<void>;
  readonly setWorkLocation?: (membershipId: string, locationId: string,
    assigned: boolean) => Promise<void>;
  readonly setManagementLocation?: (membershipId: string, locationId: string,
    assigned: boolean) => Promise<void>;
  readonly setWorkTargetLocation?: (targetType: 'customer' | 'project' | 'general_work',
    targetId: string, locationId: string) => Promise<void>;
  readonly setLocationsEnabled?: (enabled: boolean) => Promise<void>;
}
