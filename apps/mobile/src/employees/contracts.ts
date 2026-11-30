import type { ManagedActiveSummary, ManagedActiveSummaryRequest, ManagedActiveSummaryRequestV5, ManagedPerson, ManagedPersonTimeRequest } from '@taptime/administration-contract/managed-people';
import type { MobileOwnTimeQueryResponse } from '@taptime/mobile-work-contract';
export type { ManagedPerson };
export type Failure = 'authority_rejected' | 'transient_failure' | 'unavailable';
export type ReadResult<T> = { readonly status: 'ready'; readonly value: T } | { readonly status: Failure };
export type InvitationStatus = Failure | 'succeeded' | 'succeeded_existing_account' | 'invalid_request' | 'invalid_email'
  | 'command_id_conflict' | 'email_unavailable' | 'email_exists' | 'membership_exists' | 'former_membership' | 'account_creation_not_configured'
  | 'rate_limited' | 'invitation_delivery_failed' | 'invitation_rate_limited' | 'invitation_service_unavailable' | 'invitation_needs_attention';
export interface InvitationCommand {
  readonly expectedMembershipId: string; readonly commandId: string; readonly displayName: string;
  readonly email: string; readonly locationId: string | null;
}
export interface EmployeeLocation { readonly id: string; readonly name: string }
export interface EmployeesApiPort {
  summary(request: ManagedActiveSummaryRequest | ManagedActiveSummaryRequestV5 | import('@taptime/mobile-work-contract').SearchRequests['managed_people']): Promise<ReadResult<ManagedActiveSummary>>;
  personTime(request: ManagedPersonTimeRequest, includeWorkMode?: boolean): Promise<ReadResult<ManagedPersonTime>>;
  locations(expectedMembershipId: string, cursor: string | null): Promise<ReadResult<{readonly locations: readonly EmployeeLocation[]; readonly nextCursor: string | null}>>;
  resend?(request:{expectedMembershipId:string;commandId:string;targetMembershipId:string}): Promise<{status:string}>;
  invite(command: InvitationCommand): Promise<{ readonly status: InvitationStatus }>;
}
export type EmployeesState =
  | { readonly status: 'inactive' | 'loading' | 'unavailable' | 'not_authorized' }
  | { readonly status: 'list'; readonly search?:string|null; readonly month?: string; readonly summary: ManagedActiveSummary; readonly filter: boolean; readonly busy: boolean; readonly failed: boolean }
  | { readonly status: 'person'; readonly person: ManagedPerson; readonly value: ManagedPersonTime | null; readonly busy: boolean; readonly failed: boolean }
  | { readonly status: 'invite'; readonly packageUsage?: import('@taptime/administration-contract/managed-people').OrganizationPackageUsage | null; readonly locations: readonly EmployeeLocation[]; readonly locationsReady: boolean; readonly busy: boolean;
      readonly outcome: InvitationStatus | null };
export interface EmployeesCapability {
  search?(term:string|null):Promise<void>;
  getState(): EmployeesState;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
  filter(isRunning: boolean): Promise<void>;
  loadMonth?(month: string): Promise<void>;
  loadMore(): Promise<void>;
  openPerson(person: ManagedPerson): Promise<void>;
  loadPersonMonth(month: string): Promise<void>;
  openInvitation(): Promise<void>;
  invite(displayName: string, email: string, locationId: string | null): Promise<void>;
  resendInvitation?(): Promise<string>;
  back(): Promise<void>;
  leave(): void;
}

export type ManagedPersonTime = MobileOwnTimeQueryResponse & {readonly canManageTime?: boolean};
