import { parseArchiveRequest, type ArchiveKind, type ArchiveRequests, type ArchiveReadResult } from '@taptime/mobile-work-contract';
import { readArchive } from './ArchiveReader.js';
import { boundedSearchPage, createSearchContext } from '@taptime/mobile-work-contract/server-search';
import { isManagedActiveSummaryV6, type SearchRequests, type SearchResponses, type SearchReadResult } from '@taptime/mobile-work-contract';
import { isOrganizationPausedError } from '@taptime/backend-identity';
import { readManagedPerson, readManagedSummary, validPersonCommand, validSummaryCommand, type ManagedPersonTimeCommand, type ManagedActiveSummaryCommand, type ManagedPersonTimeResult, type ManagedActiveSummaryResult } from './ManagedPeopleReader.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  isPersonnelNumber, isStoredPersonnelNumber, isWorkWageType,
  type MembershipPayroll, type PayrollSettings, type PayrollMutationResult, type PayrollMutationStatus,
  normalizeCustomerNameV1,
  normalizeOrganizationNameV1,
} from '@taptime/administration-contract';
import type { AccessTokenVerifier } from '@taptime/backend-identity';
import {
  BusinessEngine, WorkEventId, createTimestamp,
  businessDay, dayStart, shiftMonth,
  MembershipId,
  OrganizationId,
  isMembershipRole,
  type MembershipRole,
} from '@taptime/core';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { accountInvitationEmailHash, normalizeInvitationEmail, type AccountInvitationContext, type AccountInvitationResult,
  type SupabaseAccountInviter } from './SupabaseAccountInviter.js';
import type {
  CreateEmployeeMembershipInvitationCommand,
  CreateEmployeeMembershipInvitationResult,
  ChangeMembershipRoleCommand,
  RenameMembershipCommand,
  EmployeeEnrollmentCoordinatorControls,
  EmployeeMembershipSummary,
  LocatedEmployeeMembershipSummary,
  MembershipMutationResult,
  ReadEmployeeMembershipsProjectionCommand,
  ReadEmployeeMembershipsProjectionResult,
  ReadEmployeeMembershipsProjectionV2Command,
  ReadEmployeeMembershipsProjectionV2Result,
  RecordPasswordResetCommand,
  RecordPasswordResetResult,
  RevokeMembershipCommand,
  RedeemEmployeeMembershipInvitationCommand,
  RedeemEmployeeMembershipInvitationResult,
} from './types.js';

export const C3E1_IDENTITY_RESOLVER_ROLE = 'taptime_identity_resolver';
export const C3E1_INVITATION_CREATOR_ROLE = 'taptime_membership_manager';
export const C3E1_ENROLLMENT_REDEEMER_ROLE = 'taptime_membership_enrollment_redeemer';
export const PASSWORD_RESET_AUDITOR_ROLE = 'taptime_password_reset_auditor';

const canonicalUuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const enrollmentCursorPattern = /^v1:m:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;
const invitationSecretPattern = /^[A-Za-z0-9_-]{43}$/;
const invitationDomain = Buffer.from('taptime:c3e1:employee-invitation:v1\0', 'utf8');
const DEFAULT_INTERNAL_DEADLINE_MILLISECONDS = 8_000;
const DEADLINE_SAFETY_MILLISECONDS = 100;

interface ResolvedActorRow extends QueryResultRow {
  readonly user_id: string;
  readonly organization_id: string;
  readonly membership_id: string;
  readonly membership_role: string;
}

interface CreateInvitationRow extends QueryResultRow {
  readonly result_status:
    | 'command_id_conflict'
    | 'forbidden'
    | 'invalid_request'
    | 'invitation_created_token_unavailable'
    | 'invitation_limit_reached'
    | 'succeeded';
  readonly result_expires_at: Date | string | null;
}

interface EmployeeProjectionRow extends QueryResultRow {
  readonly organization_id: string;
  readonly organization_name: string;
  readonly membership_id: string | null;
  readonly membership_display_name: string | null;
  readonly membership_role: string | null;
  readonly membership_active: boolean | null;
  readonly membership_row_version: string | null;
}

interface EmployeeProjectionV2Row extends EmployeeProjectionRow {
  readonly result_status: 'forbidden' | 'location_scope_forbidden' | 'succeeded';
  readonly location_id: string | null;
  readonly location_name: string | null;
}

interface RedemptionRow extends QueryResultRow {
  readonly result_status: 'enrollment_unavailable' | 'invalid_request' | 'succeeded';
  readonly result_organization_name: string | null;
  readonly result_membership_display_name: string | null;
  readonly result_membership_role: string | null;
}

interface MembershipMutationRow extends QueryResultRow {
  readonly result_status:
    | 'command_id_conflict'
    | 'forbidden'
    | 'invalid_request'
    | 'last_administrator'
    | 'self_revocation_forbidden'
    | 'stale_row_version'
    | 'succeeded'
    | 'target_unavailable' | 'already_departed' | 'running_time_active' | 'running_time_too_long';
  readonly result_role: string | null;
  readonly result_active: boolean | null;
  readonly result_row_version: string | null;
  readonly result_idempotent_retry: boolean;
}

interface PasswordResetAuditRow extends QueryResultRow {
  readonly result_status: 'forbidden' | 'succeeded';
}

export class C3E1DeadlineExceededError extends Error {
  constructor() {
    super('C3E1 operation deadline exceeded');
    this.name = 'C3E1DeadlineExceededError';
  }
}

export class EmployeeMembershipEnrollmentCoordinator {
  constructor(
    private readonly invitationCreatorPool: Pool,
    private readonly enrollmentRedeemerPool: Pool,
    private readonly accessTokenVerifier: AccessTokenVerifier,
    private readonly accountInviter?: SupabaseAccountInviter,
  ) {}

  async queryArchive<K extends ArchiveKind>(kind: K,
    command: { readonly accessToken: string; readonly includeWorkMode?: boolean; readonly includeMonthlyUsage?: boolean; readonly request: ArchiveRequests[K] },
  ): Promise<ArchiveReadResult<K>> {
    const request = parseArchiveRequest(kind, command.request);
    if (!request) return { status: 'invalid_request' };
    return this.withMembershipManagementAuthority<ArchiveReadResult<K>>(command.accessToken,
      MembershipId(request.expectedMembershipId), randomUUID(), {}, client => readArchive(client, kind, request, command.includeWorkMode, command.includeMonthlyUsage));
  }

  async readManagedPersonTime(command: ManagedPersonTimeCommand, controls: EmployeeEnrollmentCoordinatorControls = {}): Promise<ManagedPersonTimeResult> {
    if (!validPersonCommand(command)) return { status: 'invalid_request' };
    return this.withMembershipManagementAuthority(command.accessToken, MembershipId(command.expectedMembershipId), randomUUID(), controls,
      client => readManagedPerson(client, command));
  }

  async readManagedActiveSummary(command: ManagedActiveSummaryCommand, controls: EmployeeEnrollmentCoordinatorControls = {}): Promise<ManagedActiveSummaryResult> {
    if (!validSummaryCommand(command)) return { status: 'invalid_request' };
    return this.withMembershipManagementAuthority(command.accessToken, MembershipId(command.expectedMembershipId), randomUUID(), controls,
      client => readManagedSummary(client, command));
  }

  async querySearch<K extends 'managed_people' | 'memberships'>(kind: K,
    command: { readonly accessToken: string; readonly request: SearchRequests[K] },
  ): Promise<SearchReadResult<K>> {
    const context = createSearchContext(kind, command.request);
    if (!context) return { status: 'invalid_request' };
    const { request, after } = context;
    return this.withMembershipManagementAuthority<SearchReadResult<K>>(command.accessToken, MembershipId(request.expectedMembershipId), randomUUID(), {}, async client => {
      const summary = request as SearchRequests['managed_people'];
      const result = await client.query(kind === 'managed_people'
        ? 'SELECT *,taptime_server.read_organization_package_v1() AS package_usage FROM taptime_server.read_managed_active_summary_v5($1,$2,$3,$4,$5,$6,$7,$8)'
        : 'SELECT * FROM taptime_server.read_managed_memberships_v4($1,$2,$3,$4,$5,$6)',
      kind === 'managed_people' ? [request.locationId, summary.isRunning, after?.name ?? null, after?.id ?? null, request.limit + 1, summary.fromInclusive, summary.toExclusive, request.search]
        : [request.locationId, request.search, (request as SearchRequests['memberships']).active ?? null, after?.name ?? null, after?.id ?? null, request.limit + 1]);
      const first = result.rows[0];
      if (!first) throw new Error('Search membership projection omitted status');
      if (first.result_status === 'forbidden' || first.result_status === 'invalid_request' || first.result_status === 'location_scope_forbidden') return { status: first.result_status };
      if (first.result_status !== 'succeeded') throw new Error('Invalid search membership status');
      const rows = result.rows.filter(row => row.membership_id !== null);
      const timestamp = (value: Date | string): string => new Date(value).toISOString();
      const response = boundedSearchPage(rows, request.limit, (page, nextCursor): SearchResponses['managed_people' | 'memberships'] => kind === 'managed_people' ? ({
        serverTime: timestamp(first.server_time), runningCount: Number(first.running_count), totalCount: Number(first.total_count), packageUsage: first.package_usage,
        people: page.map(row => ({ membershipId: row.membership_id, displayName: row.membership_display_name, role: row.membership_role,
          location: row.location_id === null ? null : { id: row.location_id, name: row.location_name },
          isRunning: row.is_running, runningSince: row.running_since === null ? null : timestamp(row.running_since), runningTargetDisplayName: row.running_target_display_name,
          departedAt: row.departed_at === null ? null : timestamp(row.departed_at), monthWorkDurationSeconds: Number(row.month_work_duration_seconds) })), nextCursor,
      }) : ({ status: 'succeeded' as const, organization: { id: first.organization_id, name: first.organization_name },
        employeeMemberships: page.map(row => ({ id: row.membership_id, displayName: row.membership_display_name, role: row.membership_role,
          active: row.membership_active, rowVersion: Number(row.membership_row_version),
          firstSignedInAt: row.first_signed_in_at === null ? null : timestamp(row.first_signed_in_at),
          lastSignedInAt: row.last_signed_in_at === null ? null : timestamp(row.last_signed_in_at),
          location: row.location_id === null ? null : { id: row.location_id, name: row.location_name } })), nextCursor,
      }), row => context.cursor({ name: row.membership_display_name, id: row.membership_id }));
      if (kind === 'managed_people' && !isManagedActiveSummaryV6(response)) throw new Error('Invalid managed search response');
      return { status: 'succeeded', response: response as SearchResponses[K] };
    });
  }

  async createAccountInvitation(
    command: { readonly accessToken: string; readonly expectedMembershipId: MembershipId;
      readonly commandId: string; readonly displayName: string; readonly email: string;
      readonly locationId: string | null },
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<AccountInvitationResult> {
    const name = typeof command.displayName === 'string'
      ? normalizeCustomerNameV1(command.displayName) : { status: 'invalid' as const };
    const email = normalizeInvitationEmail(command.email);
    if (!validAccessToken(command.accessToken) || !isCanonicalUuid(command.expectedMembershipId)
      || !isCanonicalUuid(command.commandId) || name.status === 'invalid'
      || (command.locationId !== null && !isCanonicalUuid(command.locationId))) return { status: 'invalid_request' };
    if (email === null) return { status: 'invalid_email' };
    const inviter = this.accountInviter;
    const deadline = controls.deadlineEpochMilliseconds ?? Date.now() + DEFAULT_INTERNAL_DEADLINE_MILLISECONDS;
    const requestHash = createHash('sha256').update(JSON.stringify([
      'account-invitation-v1', name.canonicalName, email, command.locationId,
    ])).digest();
    const emailHash = accountInvitationEmailHash(email);
    let context: AccountInvitationContext | undefined;
    let externalSubject: string | undefined;
    try {
      return await this.withMembershipManagementAuthority(command.accessToken, command.expectedMembershipId,
        command.commandId, { ...controls, deadlineEpochMilliseconds: deadline }, async (client): Promise<AccountInvitationResult> => {
          const execute = async (subject: string | null, accountWasInvited: boolean, accountFromInvitation = true) => {
            const result = await client.query(`SELECT * FROM taptime_server.employee_account_invitation_v2(
              $1, $2, $3, $4, $5, $6, $7, $8, $9)`, [command.commandId, requestHash, emailHash,
              name.canonicalName, command.locationId, inviter?.issuer ?? 'unconfigured', subject, accountWasInvited, accountFromInvitation]);
            return onlyRow(result.rows, 'Account invitation');
          };
          const mapRow = (row: QueryResultRow): AccountInvitationResult => {
            switch (row.result_status) {
              case 'succeeded': case 'succeeded_existing_account':
                if (!isCanonicalUuid(row.membership_id)) throw new Error('Account invitation result invalid');
                return { status: row.result_status, membershipId: row.membership_id };
              case 'forbidden': case 'invalid_request': case 'command_id_conflict':
                return { status: row.result_status };
              case 'email_exists': case 'outside_management_scope': case 'account_not_invited':
                if (context === undefined) throw new Error('Missing invitation context');
                inviter?.diagnose(context, row.result_status === 'email_exists' ? 'other_organization' : row.result_status);
                return { status: 'email_unavailable' };
              case 'membership_exists': case 'former_membership': case 'invitation_needs_attention':
                return { status: row.result_status };
              default: throw new Error('Account invitation result invalid');
            }
          };
          const prepared = await execute(null, false);
          if (prepared.result_status !== 'prepared') return mapRow(prepared);
          if (!isCanonicalUuid(prepared.organization_id) || !isCanonicalUuid(prepared.actor_membership_id)) {
            throw new Error('Account invitation authority invalid');
          }
          context = { correlationId: command.commandId, organizationId: prepared.organization_id,
            administratorMembershipId: prepared.actor_membership_id, deadlineEpochMilliseconds: deadline };
          if (inviter === undefined) return { status: 'account_creation_not_configured' };
          const remote = await inviter.invite(email, context);
          if (remote.status === 'existing') return mapRow(await execute(remote.subject, false, remote.wasInvited));
          if (remote.status !== 'invited') {
            if (remote.status === 'invitation_needs_attention') inviter.needsAttention(email, context);
            return remote;
          }
          externalSubject = remote.subject;
          const completed = mapRow(await execute(remote.subject, true));
          if (completed.status !== 'succeeded') throw new Error('Account invitation completion rejected');
          return completed;
        });
    } catch (error) {
      if (isOrganizationPausedError(error)) throw error;
      if (externalSubject !== undefined && context !== undefined) {
        inviter?.needsAttention(email, context, externalSubject);
        return { status: 'invitation_needs_attention' };
      }
      return { status: 'invitation_service_unavailable' };
    }
  }

  async resendAccountInvitation(command: {accessToken:string;expectedMembershipId:MembershipId;commandId:string;targetMembershipId:string},
    controls: EmployeeEnrollmentCoordinatorControls = {}): Promise<{status:string}> {
    if (!validAccessToken(command.accessToken) || !isCanonicalUuid(command.expectedMembershipId)
      || !isCanonicalUuid(command.commandId) || !isCanonicalUuid(command.targetMembershipId)) return {status:'invalid_request'};
    const inviter = this.accountInviter;
    if (!inviter) return {status:'account_creation_not_configured'};
    const deadline = controls.deadlineEpochMilliseconds ?? Date.now()+8000;
    const reservation = await this.withMembershipManagementAuthority(command.accessToken,command.expectedMembershipId,
      command.commandId,{...controls,deadlineEpochMilliseconds:deadline},async client => {
        const context = {correlationId:command.commandId,deadlineEpochMilliseconds:deadline};
        if (!await inviter.checkSettings(context)) return {result_status:'account_creation_not_configured'};
        return onlyRow((await client.query('SELECT * FROM taptime_server.reserve_account_invitation_resend_v1($1,$2,$3)',
          [command.commandId,command.targetMembershipId,inviter.issuer])).rows,'Resend reservation');
      });
    if ('status' in reservation) return reservation;
    if (reservation.result_status !== 'reserved') return {status:reservation.result_status};
    if (!isCanonicalUuid(reservation.subject)) return {status:'invitation_needs_attention'};
    // The committed reservation survives an uncertain provider result or a process crash.
    return inviter.resend(reservation.subject,{correlationId:command.commandId,
      organizationId:reservation.organization_id,administratorMembershipId:reservation.actor_membership_id,
      deadlineEpochMilliseconds:deadline});
  }

  async createInvitation(
    command: CreateEmployeeMembershipInvitationCommand,
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<CreateEmployeeMembershipInvitationResult> {
    const normalized = typeof command.displayName === 'string'
      ? normalizeCustomerNameV1(command.displayName)
      : { status: 'invalid' as const };
    if (
      !validAccessToken(command.accessToken)
      || !isCanonicalUuid(command.expectedMembershipId)
      || !isCanonicalUuid(command.commandId)
      || !isMembershipRole(command.role)
      || (command.locationId !== undefined
        && command.locationId !== null
        && !isCanonicalUuid(command.locationId))
      || normalized.status === 'invalid'
    ) {
      return { status: 'invalid_request' };
    }

    const secretBytes = randomBytes(32);
    const invitationSecret = secretBytes.toString('base64url');
    const tokenDigest = createHash('sha256')
      .update(invitationDomain)
      .update(secretBytes)
      .digest();

    return this.withMembershipManagementAuthority(
      command.accessToken,
      command.expectedMembershipId,
      command.commandId,
      controls,
      async (client) => {
        const result = await client.query<CreateInvitationRow>(
          `SELECT result_status, result_expires_at
           FROM taptime_server.create_membership_invitation_v3($1, $2, $3, $4, $5, $6)`,
          [command.commandId, randomUUID(), normalized.canonicalName, command.role,
            command.locationId ?? null, tokenDigest],
        );
        const row = onlyRow(result.rows, 'Invitation creation');
        if (row.result_status !== 'succeeded') {
          return { status: row.result_status };
        }
        if (row.result_expires_at === null) {
          throw new Error('Invitation creation omitted its expiry');
        }
        const expiresAt = canonicalTimestamp(row.result_expires_at);
        if (invitationSecret.length !== 43) {
          throw new Error('Generated invitation secret is not canonical');
        }
        return Object.freeze({ status: 'succeeded', invitationSecret, expiresAt });
      },
    );
  }

  async readEmployeeMembershipsProjection(
    command: ReadEmployeeMembershipsProjectionCommand,
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<ReadEmployeeMembershipsProjectionResult> {
    const cursor = parseCursor(command.cursor);
    if (
      !validAccessToken(command.accessToken)
      || !isCanonicalUuid(command.expectedMembershipId)
      || cursor === undefined
      || !Number.isSafeInteger(command.limit)
      || command.limit < 1
      || command.limit > 20
    ) {
      return { status: 'invalid_request' };
    }

    return this.withMembershipManagementAuthority(
      command.accessToken,
      command.expectedMembershipId,
      randomUUID(),
      controls,
      async (client) => {
        const result = await client.query<EmployeeProjectionRow>(
          `SELECT organization_id, organization_name, membership_id, membership_display_name,
                  membership_role, membership_active, membership_row_version
           FROM taptime_server.read_managed_memberships_v1($1, $2)`,
          [cursor, command.limit],
        );
        if (result.rows.length === 0) return { status: 'forbidden' } as const;
        const first = result.rows[0]!;
        const normalizedOrganization = normalizeOrganizationNameV1(first.organization_name);
        if (
          !isCanonicalUuid(first.organization_id)
          || normalizedOrganization.status === 'invalid'
          || normalizedOrganization.canonicalName !== first.organization_name
        ) {
          throw new Error('Employee projection returned an invalid Organization');
        }

        const projected = result.rows.filter(
          (row): row is EmployeeProjectionRow & {
            membership_id: string;
            membership_display_name: string;
            membership_role: string;
            membership_active: boolean;
            membership_row_version: string;
          } => {
            if (
              row.organization_id !== first.organization_id
              || row.organization_name !== first.organization_name
              || (row.membership_id === null) !== (row.membership_display_name === null)
              || (row.membership_id === null) !== (row.membership_role === null)
              || (row.membership_id === null) !== (row.membership_active === null)
              || (row.membership_id === null) !== (row.membership_row_version === null)
            ) {
              throw new Error('Employee projection page is not Organization-consistent');
            }
            return row.membership_id !== null;
          },
        );
        const hasMore = projected.length > command.limit;
        const page = projected.slice(0, command.limit);
        const seen = new Set<string>();
        const employeeMemberships: EmployeeMembershipSummary[] = page.map((row) => {
          const normalizedName = normalizeCustomerNameV1(row.membership_display_name);
          if (
            !isCanonicalUuid(row.membership_id)
            || seen.has(row.membership_id)
            || !isMembershipRole(row.membership_role)
            || !Number.isSafeInteger(Number(row.membership_row_version))
            || Number(row.membership_row_version) < 1
            || normalizedName.status === 'invalid'
            || normalizedName.canonicalName !== row.membership_display_name
          ) {
            throw new Error('Employee projection returned an invalid Membership');
          }
          seen.add(row.membership_id);
          return Object.freeze({
            id: MembershipId(row.membership_id),
            displayName: row.membership_display_name,
            role: row.membership_role,
            active: row.membership_active,
            rowVersion: Number(row.membership_row_version),
          });
        });
        const last = page.at(-1);
        return Object.freeze({
          status: 'succeeded',
          organization: Object.freeze({
            id: OrganizationId(first.organization_id),
            name: first.organization_name,
          }),
          employeeMemberships: Object.freeze(employeeMemberships),
          nextCursor: hasMore && last !== undefined ? `v1:m:${last.membership_id}` : null,
        });
      },
    );
  }

  async readEmployeeMembershipsProjectionV2(
    command: ReadEmployeeMembershipsProjectionV2Command,
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<ReadEmployeeMembershipsProjectionV2Result> {
    const cursor = parseCursor(command.cursor);
    if (
      !validAccessToken(command.accessToken)
      || !isCanonicalUuid(command.expectedMembershipId)
      || (command.locationId !== null && !isCanonicalUuid(command.locationId))
      || cursor === undefined
      || !Number.isSafeInteger(command.limit)
      || command.limit < 1
      || command.limit > 20
    ) {
      return { status: 'invalid_request' };
    }

    return this.withMembershipManagementAuthority(
      command.accessToken,
      command.expectedMembershipId,
      randomUUID(),
      controls,
      async (client) => {
        const result = await client.query<EmployeeProjectionV2Row>(
          `SELECT result_status, organization_id, organization_name,
                  membership_id, membership_display_name,
                  membership_role, membership_active, membership_row_version,
                  location_id, location_name
           FROM taptime_server.read_managed_memberships_v2($1, $2, $3)`,
          [command.locationId, cursor, command.limit],
        );
        if (result.rows.length === 0) throw new Error('Employee projection omitted its status');
        const first = result.rows[0]!;
        if (first.result_status !== 'succeeded') return { status: first.result_status } as const;
        const normalizedOrganization = normalizeOrganizationNameV1(first.organization_name);
        if (
          !isCanonicalUuid(first.organization_id)
          || normalizedOrganization.status === 'invalid'
          || normalizedOrganization.canonicalName !== first.organization_name
        ) {
          throw new Error('Employee projection returned an invalid Organization');
        }
        const projected = result.rows.filter(
          (row): row is EmployeeProjectionV2Row & {
            membership_id: string;
            membership_display_name: string;
            membership_role: string;
            membership_active: boolean;
            membership_row_version: string;
          } => {
            if (
              row.organization_id !== first.organization_id
              || row.result_status !== 'succeeded'
              || row.organization_name !== first.organization_name
              || (row.membership_id === null) !== (row.membership_display_name === null)
              || (row.membership_id === null) !== (row.membership_role === null)
              || (row.membership_id === null) !== (row.membership_active === null)
              || (row.membership_id === null) !== (row.membership_row_version === null)
              || (row.location_id === null) !== (row.location_name === null)
            ) {
              throw new Error('Employee projection page is not Organization-consistent');
            }
            return row.membership_id !== null;
          },
        );
        const hasMore = projected.length > command.limit;
        const page = projected.slice(0, command.limit);
        const seen = new Set<string>();
        const employeeMemberships: LocatedEmployeeMembershipSummary[] = page.map((row) => {
          const normalizedName = normalizeCustomerNameV1(row.membership_display_name);
          const normalizedLocation = row.location_name === null
            ? null
            : normalizeCustomerNameV1(row.location_name);
          if (
            !isCanonicalUuid(row.membership_id)
            || seen.has(row.membership_id)
            || !isMembershipRole(row.membership_role)
            || !Number.isSafeInteger(Number(row.membership_row_version))
            || Number(row.membership_row_version) < 1
            || normalizedName.status === 'invalid'
            || normalizedName.canonicalName !== row.membership_display_name
            || (row.location_id !== null && !isCanonicalUuid(row.location_id))
            || (row.location_name !== null && (
              normalizedLocation?.status !== 'valid'
              || normalizedLocation.canonicalName !== row.location_name
            ))
          ) {
            throw new Error('Employee projection returned an invalid Membership');
          }
          seen.add(row.membership_id);
          return Object.freeze({
            id: MembershipId(row.membership_id),
            displayName: row.membership_display_name,
            role: row.membership_role,
            active: row.membership_active,
            rowVersion: Number(row.membership_row_version),
            location: row.location_id === null || row.location_name === null
              ? null
              : Object.freeze({ id: row.location_id, name: row.location_name }),
          });
        });
        const last = page.at(-1);
        return Object.freeze({
          status: 'succeeded' as const,
          organization: Object.freeze({
            id: OrganizationId(first.organization_id),
            name: first.organization_name,
          }),
          employeeMemberships: Object.freeze(employeeMemberships),
          nextCursor: hasMore && last !== undefined ? `v1:m:${last.membership_id}` : null,
        });
      },
    );
  }

  async redeemInvitation(
    command: RedeemEmployeeMembershipInvitationCommand,
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<RedeemEmployeeMembershipInvitationResult> {
    const secretBytes = parseInvitationSecret(command.invitationSecret);
    if (
      !validAccessToken(command.accessToken)
      || !isCanonicalUuid(command.commandId)
      || secretBytes === null
    ) {
      return { status: 'invalid_request' };
    }
    const deadline = controls.deadlineEpochMilliseconds
      ?? Date.now() + DEFAULT_INTERNAL_DEADLINE_MILLISECONDS;
    assertBeforeDeadline(deadline);
    const verification = await this.accessTokenVerifier.verify(command.accessToken);
    if (verification.status === 'rejected') {
      return { status: 'unauthorized' };
    }
    assertBeforeDeadline(deadline);

    const tokenDigest = createHash('sha256')
      .update(invitationDomain)
      .update(secretBytes)
      .digest();
    return withTransaction(this.enrollmentRedeemerPool, deadline, controls, async (client) => {
      await client.query(`SET LOCAL ROLE ${C3E1_ENROLLMENT_REDEEMER_ROLE}`);
      const result = await client.query<RedemptionRow>(
        `SELECT result_status, result_organization_name, result_membership_display_name,
                result_membership_role
         FROM taptime_server.redeem_membership_invitation_v2(
           $1, $2, $3, $4, $5, $6, $7
         )`,
        [
          command.commandId,
          tokenDigest,
          verification.identity.issuer,
          verification.identity.subject,
          randomUUID(),
          randomUUID(),
          randomUUID(),
        ],
      );
      const row = onlyRow(result.rows, 'Invitation redemption');
      if (row.result_status !== 'succeeded') {
        return { status: row.result_status };
      }
      if (
        row.result_organization_name === null
        || row.result_membership_display_name === null
        || !isCanonicalName(row.result_organization_name, normalizeOrganizationNameV1)
        || !isCanonicalName(row.result_membership_display_name, normalizeCustomerNameV1)
        || !isMembershipRole(row.result_membership_role)
      ) {
        throw new Error('Invitation redemption returned unsafe display data');
      }
      return Object.freeze({
        status: 'succeeded',
        organizationName: row.result_organization_name,
        membershipDisplayName: row.result_membership_display_name,
        role: row.result_membership_role,
      });
    });
  }

  async revokeMembership(
    command: RevokeMembershipCommand,
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<MembershipMutationResult> {
    const result = await this.mutateMembership(command, 'revoke', null, controls);
    if (result.status !== 'succeeded') return result;
    // D-078: only register the WAL requirement after the stop + revoke COMMIT.
    return this.withMembershipManagementAuthority(command.accessToken, command.expectedMembershipId, command.commandId,
      controls, async client => {
        const request = (await client.query('SELECT taptime_server.membership_revocation_stop_request_v1($1,$2,$3) AS request',
          [command.commandId, command.targetMembershipId, command.expectedRowVersion])).rows[0]?.request;
        if (!request) return result;
        const archive = (await client.query('SELECT * FROM taptime_server.record_administration_stop_archive_requirement_v1($1::jsonb)',
          [JSON.stringify(request)])).rows[0];
        if (typeof archive?.offsite_archived !== 'boolean') throw new Error('Missing departure archive acknowledgement');
        return { ...result, offsiteArchived: archive.offsite_archived };
      });
  }

  async recordPasswordReset(
    command: RecordPasswordResetCommand,
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<RecordPasswordResetResult> {
    if (!validAccessToken(command.accessToken)) return { status: 'invalid_request' };
    const deadline = controls.deadlineEpochMilliseconds
      ?? Date.now() + DEFAULT_INTERNAL_DEADLINE_MILLISECONDS;
    assertBeforeDeadline(deadline);
    const verification = await this.accessTokenVerifier.verify(command.accessToken);
    if (verification.status === 'rejected') return { status: 'unauthorized' };
    assertBeforeDeadline(deadline);
    const correlationId = randomUUID();
    return withTransaction(this.invitationCreatorPool, deadline, controls, async (client) => {
      await client.query(`SET LOCAL ROLE ${C3E1_IDENTITY_RESOLVER_ROLE}`);
      const authority = await client.query<ResolvedActorRow>(
        `SELECT user_id, organization_id, membership_id, membership_role
         FROM taptime_server.lock_request_actor($1, $2)`,
        [verification.identity.issuer, verification.identity.subject],
      );
      if (authority.rows.length > 1) throw new Error('Password reset resolved multiple Memberships');
      const actor = authority.rows[0];
      if (actor === undefined) return { status: 'forbidden' } as const;
      if (!isMembershipRole(actor.membership_role)) {
        throw new Error('Password reset resolver returned an invalid role');
      }
      await client.query(
        `SELECT
           set_config('app.user_id', $1, true),
           set_config('app.organization_id', $2, true),
           set_config('app.membership_id', $3, true),
           set_config('app.membership_role', $4, true),
           set_config('app.correlation_id', $5, true)`,
        [actor.user_id, actor.organization_id, actor.membership_id,
          actor.membership_role, correlationId],
      );
      await client.query(`SET LOCAL ROLE ${PASSWORD_RESET_AUDITOR_ROLE}`);
      const result = await client.query<PasswordResetAuditRow>(
        `SELECT taptime_server.record_password_reset_completed_v1() AS result_status`,
      );
      return { status: onlyRow(result.rows, 'Password reset audit').result_status } as const;
    });
  }

  async readMembershipName(command: { accessToken: string; expectedMembershipId: MembershipId; targetMembershipId: MembershipId },
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<{ status: 'succeeded'; displayName: string | null; rowVersion: number } | { status: 'invalid_request' | 'unauthorized' | 'forbidden' }> {
    if (!validAccessToken(command.accessToken) || !isCanonicalUuid(command.expectedMembershipId)
      || !isCanonicalUuid(command.targetMembershipId)) return { status: 'invalid_request' };
    return this.withMembershipManagementAuthority(command.accessToken, command.expectedMembershipId, randomUUID(), controls, async client => {
      const row = (await client.query('SELECT * FROM taptime_server.read_membership_name_v1($1)', [command.targetMembershipId])).rows[0];
      if (!row) return { status: 'forbidden' };
      if (row.display_name !== null && !isCanonicalName(row.display_name, normalizeCustomerNameV1)
        || !Number.isSafeInteger(Number(row.row_version)) || Number(row.row_version) < 1) throw new Error('Invalid membership name');
      return { status: 'succeeded', displayName: row.display_name, rowVersion: Number(row.row_version) };
    });
  }

  async renameMembership(
    command: RenameMembershipCommand,
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<MembershipMutationResult> {
    const name = typeof command.displayName === 'string' ? normalizeCustomerNameV1(command.displayName) : { status: 'invalid' as const };
    if (name.status !== 'valid' || !validAccessToken(command.accessToken)
      || !isCanonicalUuid(command.expectedMembershipId) || !isCanonicalUuid(command.commandId)
      || !isCanonicalUuid(command.targetMembershipId) || !Number.isSafeInteger(command.expectedRowVersion)
      || command.expectedRowVersion < 1) return { status: 'invalid_request' };
    return this.withMembershipManagementAuthority(command.accessToken, command.expectedMembershipId,
      command.commandId, controls, async client => {
        const row = onlyRow((await client.query<MembershipMutationRow>(
          'SELECT * FROM taptime_server.rename_membership_v1($1,$2,$3,$4)',
          [command.commandId, command.targetMembershipId, command.expectedRowVersion, name.canonicalName],
        )).rows, 'Membership rename');
        if (row.result_status !== 'succeeded') return { status: row.result_status };
        if (!isMembershipRole(row.result_role) || row.result_active !== true
          || !Number.isSafeInteger(Number(row.result_row_version)) || Number(row.result_row_version) < 1
          || typeof row.result_idempotent_retry !== 'boolean') throw new Error('Invalid membership rename result');
        return { status: 'succeeded', membership: { id: command.targetMembershipId, role: row.result_role,
          active: row.result_active, rowVersion: Number(row.result_row_version) }, idempotentRetry: row.result_idempotent_retry };
      });
  }

  async changeMembershipRole(
    command: ChangeMembershipRoleCommand,
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<MembershipMutationResult> {
    if (!isMembershipRole(command.role)) return { status: 'invalid_request' };
    return this.mutateMembership(command, 'change_role', command.role, controls);
  }

  private async mutateMembership(
    command: RevokeMembershipCommand,
    commandType: 'revoke' | 'change_role',
    role: MembershipRole | null,
    controls: EmployeeEnrollmentCoordinatorControls,
  ): Promise<MembershipMutationResult> {
    if (
      !validAccessToken(command.accessToken)
      || !isCanonicalUuid(command.expectedMembershipId)
      || !isCanonicalUuid(command.commandId)
      || !isCanonicalUuid(command.targetMembershipId)
      || !Number.isSafeInteger(command.expectedRowVersion)
      || command.expectedRowVersion < 1
    ) return { status: 'invalid_request' };
    return this.withMembershipManagementAuthority(
      command.accessToken,
      command.expectedMembershipId,
      command.commandId,
      controls,
      async (client) => {
        const mutate = () => client.query<MembershipMutationRow>(
          `SELECT result_status, result_role, result_active, result_row_version,
                  result_idempotent_retry
           FROM taptime_server.manage_membership_v1($1, $2, $3, $4, $5)`,
          [command.commandId, command.targetMembershipId, command.expectedRowVersion,
            commandType, role],
        );
        await client.query('SAVEPOINT membership_stop');
        let row = onlyRow((await mutate()).rows, 'Membership mutation');
        if (commandType === 'revoke' && row.result_status === 'running_time_active') {
          const context = (await client.query('SELECT taptime_server.prepare_membership_revocation_stop_v1($1,$2,$3) AS result',
            [command.commandId, command.targetMembershipId, command.expectedRowVersion])).rows[0]?.result;
          if (context?.status !== 'ready') {
            if (context?.status !== 'running_time_too_long' && context?.status !== 'running_time_active'
              && context?.status !== 'stale_row_version' && context?.status !== 'forbidden') throw new Error('Invalid departure preparation');
            return { status: context.status };
          }
          const active = context.activeTimeEntry;
          const event = { id: WorkEventId(randomUUID()), organizationId: active.organizationId, triggeredBy: active.userId,
            target: active.target, occurredAt: createTimestamp(context.request.stoppedAt), trigger: { type: 'administration' as const } };
          const decision = new BusinessEngine().evaluate(event, { activeTimeEntryForUser: active,
            activeBreakIntervalForUser: context.activeBreakInterval, previousAcceptedWorkEventForUserAndTarget: null });
          const stop = (await client.query('SELECT taptime_server.commit_administration_stop_v1($1::jsonb,$2::jsonb,$3::jsonb) AS result',
            [JSON.stringify(context.request), JSON.stringify(event), JSON.stringify(decision)])).rows[0]?.result;
          if (stop?.status !== 'committed') {
            await client.query('ROLLBACK TO SAVEPOINT membership_stop');
            return { status: 'running_time_active' as const };
          }
          row = onlyRow((await mutate()).rows, 'Membership mutation');
          if (row.result_status !== 'succeeded') await client.query('ROLLBACK TO SAVEPOINT membership_stop');
        }
        if (row.result_status !== 'succeeded') return { status: row.result_status };
        if (
          !isMembershipRole(row.result_role)
          || typeof row.result_active !== 'boolean'
          || !Number.isSafeInteger(Number(row.result_row_version))
          || Number(row.result_row_version) < 1
        ) throw new Error('Membership mutation returned an invalid result');
        return Object.freeze({
          status: 'succeeded' as const,
          membership: Object.freeze({
            id: command.targetMembershipId,
            role: row.result_role,
            active: row.result_active,
            rowVersion: Number(row.result_row_version),
          }),
          idempotentRetry: row.result_idempotent_retry,
        });
      },
    );
  }

  async readMembershipPayroll(command: { accessToken: string; expectedMembershipId: MembershipId; targetMembershipId: MembershipId },
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<({ status: 'succeeded' } & MembershipPayroll) | { status: 'invalid_request' | 'unauthorized' | 'forbidden' }> {
    if (!validAccessToken(command.accessToken) || !isCanonicalUuid(command.expectedMembershipId)
      || !isCanonicalUuid(command.targetMembershipId)) return { status: 'invalid_request' };
    return this.withMembershipManagementAuthority(command.accessToken, command.expectedMembershipId, randomUUID(), controls, async client => {
      const row = (await client.query('SELECT * FROM taptime_server.read_membership_payroll_v1($1)', [command.targetMembershipId])).rows[0];
      if (!row) return { status: 'forbidden' } as const;
      if (!isStoredPersonnelNumber(row.personnel_number) || !validRowVersion(Number(row.row_version))) throw new Error('Invalid personnel number projection');
      return { status: 'succeeded', personnelNumber: row.personnel_number, rowVersion: Number(row.row_version) } as const;
    }, true);
  }

  async readPayrollSettings(command: { accessToken: string; expectedMembershipId: MembershipId; fromInclusive: string; toExclusive: string },
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<({ status: 'succeeded' } & PayrollSettings) | { status: 'invalid_request' | 'unauthorized' | 'forbidden' }> {
    if (!validAccessToken(command.accessToken) || !isCanonicalUuid(command.expectedMembershipId)
      || !validPayrollMonth(command.fromInclusive, command.toExclusive)) return { status: 'invalid_request' };
    return this.withMembershipManagementAuthority(command.accessToken, command.expectedMembershipId, randomUUID(), controls, async client => {
      const row = (await client.query('SELECT * FROM taptime_server.read_payroll_settings_v1($1,$2)', [command.fromInclusive, command.toExclusive])).rows[0];
      if (!row) return { status: 'forbidden' } as const;
      const count = Number(row.missing_personnel_number_count);
      if (!isWorkWageType(row.work_wage_type) || !validRowVersion(Number(row.row_version))
        || !Number.isSafeInteger(count) || count < 0) throw new Error('Invalid payroll settings');
      return { status: 'succeeded', workWageType: row.work_wage_type, rowVersion: Number(row.row_version), missingPersonnelNumberCount: count } as const;
    }, true);
  }

  async setPersonnelNumber(command: RevokeMembershipCommand & { personnelNumber: string | null },
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<PayrollMutationResult> {
    if (!isCanonicalUuid(command.targetMembershipId) || !isStoredPersonnelNumber(command.personnelNumber)) return { status: 'invalid_request' };
    return this.setPayrollValue(command, command.targetMembershipId, command.personnelNumber, controls);
  }

  async setWorkWageType(command: { accessToken: string; expectedMembershipId: MembershipId; commandId: string; expectedRowVersion: number; workWageType: string | null },
    controls: EmployeeEnrollmentCoordinatorControls = {},
  ): Promise<PayrollMutationResult> {
    if (!isWorkWageType(command.workWageType)) return { status: 'invalid_request' };
    return this.setPayrollValue(command, null, command.workWageType, controls);
  }

  private async setPayrollValue(command: { accessToken: string; expectedMembershipId: MembershipId; commandId: string; expectedRowVersion: number },
    target: string | null, value: string | null, controls: EmployeeEnrollmentCoordinatorControls,
  ): Promise<PayrollMutationResult> {
    if (!validAccessToken(command.accessToken) || !isCanonicalUuid(command.expectedMembershipId)
      || !isCanonicalUuid(command.commandId) || !validRowVersion(command.expectedRowVersion)) return { status: 'invalid_request' };
    return this.withMembershipManagementAuthority(command.accessToken, command.expectedMembershipId, command.commandId, controls, async client => {
      const row = (await client.query('SELECT * FROM taptime_server.set_payroll_value_v1($1,$2,$3,$4)',
        [command.commandId, target, command.expectedRowVersion, value])).rows[0];
      if (row?.result_status === 'succeeded' && validRowVersion(Number(row.row_version)) && typeof row.idempotent_retry === 'boolean') {
        // Roll back even against a pre-084 writer if it tries to assign a legacy number.
        if (target !== null && !row.idempotent_retry && !isPersonnelNumber(value)) throw new Error('Invalid new personnel number');
        return { status: 'succeeded', rowVersion: Number(row.row_version), idempotentRetry: row.idempotent_retry } as const;
      }
      const failures: Exclude<PayrollMutationStatus, 'succeeded'>[] = ['invalid_request','forbidden','target_unavailable','already_departed','stale_row_version','command_id_conflict','personnel_number_conflict'];
      if (!failures.includes(row?.result_status)) throw new Error('Invalid payroll mutation result');
      return { status: row.result_status as Exclude<PayrollMutationStatus, 'succeeded'> };
    }, true);
  }

  private async withMembershipManagementAuthority<Value>(
    accessToken: string,
    expectedMembershipId: MembershipId,
    correlationId: string,
    controls: EmployeeEnrollmentCoordinatorControls,
    operation: (client: PoolClient) => Promise<Value>,
    administratorOnly = false,
  ): Promise<Value | { readonly status: 'unauthorized' } | { readonly status: 'forbidden' }> {
    const deadline = controls.deadlineEpochMilliseconds
      ?? Date.now() + DEFAULT_INTERNAL_DEADLINE_MILLISECONDS;
    assertBeforeDeadline(deadline);
    const verification = await this.accessTokenVerifier.verify(accessToken);
    if (verification.status === 'rejected') {
      return { status: 'unauthorized' };
    }
    assertBeforeDeadline(deadline);

    return withTransaction(this.invitationCreatorPool, deadline, controls, async (client) => {
      await client.query(`SET LOCAL ROLE ${C3E1_IDENTITY_RESOLVER_ROLE}`);
      const authority = await client.query<ResolvedActorRow>(
        `SELECT user_id, organization_id, membership_id, membership_role
         FROM taptime_server.lock_request_actor($1, $2)`,
        [verification.identity.issuer, verification.identity.subject],
      );
      if (authority.rows.length > 1) {
        throw new Error('Employee invitation resolver returned multiple Memberships');
      }
      const actor = authority.rows[0];
      if (actor === undefined) {
        return { status: 'unauthorized' } as const;
      }
      if (actor.membership_id !== expectedMembershipId) {
        return { status: 'forbidden' } as const;
      }
      if (administratorOnly && actor.membership_role !== 'administrator') return { status: 'forbidden' } as const;
      if (!isMembershipRole(actor.membership_role)) {
        throw new Error('Membership-management resolver returned an invalid role');
      }
      await client.query(
        `SELECT
           set_config('app.user_id', $1, true),
           set_config('app.organization_id', $2, true),
           set_config('app.membership_id', $3, true),
           set_config('app.membership_role', $4, true),
           set_config('app.correlation_id', $5, true)`,
        [actor.user_id, actor.organization_id, actor.membership_id,
          actor.membership_role, correlationId],
      );
      await client.query(`SET LOCAL ROLE ${C3E1_INVITATION_CREATOR_ROLE}`);
      return operation(client);
    });
  }
}

function validRowVersion(value: number): boolean { return Number.isSafeInteger(value) && value > 0; }
function validPayrollMonth(from: string, to: string): boolean {
  if (typeof from !== 'string' || typeof to !== 'string' || !Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to))) return false;
  try {
    const month = businessDay(from).slice(0, 7);
    return new Date(dayStart(`${month}-01`)).toISOString() === from && new Date(dayStart(`${shiftMonth(month,1)}-01`)).toISOString() === to;
  } catch { return false; }
}

async function withTransaction<Value>(
  pool: Pool,
  deadline: number,
  controls: EmployeeEnrollmentCoordinatorControls,
  operation: (client: PoolClient) => Promise<Value>,
): Promise<Value> {
  const client = await pool.connect();
  let connectionFailure: Error | undefined;
  const recordConnectionFailure = (error: Error): void => {
    connectionFailure ??= error;
  };
  const assertActive = (): void => {
    assertBeforeDeadline(deadline);
    if (connectionFailure !== undefined) throw connectionFailure;
  };
  client.on('error', recordConnectionFailure);
  let transactionOpen = false;
  try {
    assertActive();
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE');
    transactionOpen = true;
    await setDatabaseDeadlines(client, deadline);
    const value = await operation(client);
    assertActive();
    await controls.beforeCommit?.();
    assertActive();
    await client.query('COMMIT');
    transactionOpen = false;
    return value;
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
      } catch (error) {
        // Preserve the original verifier, database, deadline or mapping failure.
      }
    }
    throw error;
  } finally {
    client.off('error', recordConnectionFailure);
    client.release(connectionFailure);
  }
}

function validAccessToken(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isCanonicalUuid(value: unknown): value is string {
  return typeof value === 'string' && canonicalUuidPattern.test(value);
}

function parseCursor(value: unknown): string | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > 256) {
    return undefined;
  }
  return enrollmentCursorPattern.exec(value)?.[1];
}

function parseInvitationSecret(value: unknown): Buffer | null {
  if (typeof value !== 'string' || !invitationSecretPattern.test(value)) {
    return null;
  }
  const decoded = Buffer.from(value, 'base64url');
  return decoded.length === 32 && decoded.toString('base64url') === value ? decoded : null;
}

function canonicalTimestamp(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  const canonical = date.toISOString();
  if (canonical.length !== 24) {
    throw new Error('Invitation expiry is not a canonical UTC millisecond timestamp');
  }
  return canonical;
}

function isCanonicalName(
  value: string,
  normalize: (candidate: string) => { readonly status: 'invalid' } | {
    readonly status: 'valid'; readonly canonicalName: string;
  },
): boolean {
  const result = normalize(value);
  return result.status === 'valid' && result.canonicalName === value;
}

function onlyRow<Row>(rows: readonly Row[], operation: string): Row {
  if (rows.length !== 1) {
    throw new Error(`${operation} returned an invalid row count`);
  }
  return rows[0]!;
}

function assertBeforeDeadline(deadlineEpochMilliseconds: number): void {
  if (!Number.isSafeInteger(deadlineEpochMilliseconds) || deadlineEpochMilliseconds <= Date.now()) {
    throw new C3E1DeadlineExceededError();
  }
}

async function setDatabaseDeadlines(
  client: PoolClient,
  deadlineEpochMilliseconds: number,
): Promise<void> {
  const remaining = deadlineEpochMilliseconds - Date.now() - DEADLINE_SAFETY_MILLISECONDS;
  if (remaining < 1) {
    throw new C3E1DeadlineExceededError();
  }
  await client.query(
    `SELECT
       set_config('lock_timeout', $1, true),
       set_config('statement_timeout', $1, true),
       set_config('transaction_timeout', $1, true)`,
    [`${remaining}ms`],
  );
}
