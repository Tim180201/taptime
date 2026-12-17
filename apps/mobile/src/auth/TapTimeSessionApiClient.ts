import { normalizeCustomerNameV1 } from '@taptime/administration-contract/names';
import { MOBILE_SESSION_V3, MOBILE_SESSION_V4, MOBILE_SESSION_V5 } from '@taptime/mobile-work-contract';
import { hasExactKeys, isObject } from '../transport/strictJson';
import { isOrganizationPausedResponse, readBoundedResponseText } from '../transport/AuthenticatedHttpRequestExecutor';
import type {
  BackendSessionPort,
  BackendSessionResolution,
  PasswordResetAuditResult,
  ProductMembershipRole,
  ProductSessionContext,
} from './contracts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEFAULT_REQUEST_TIMEOUT_MILLISECONDS = 10_000;

type FetchPort = typeof fetch;

export class TapTimeSessionApiClient implements BackendSessionPort {
  private readonly endpoint: URL;
  private readonly passwordResetAuditEndpoint: URL;

  constructor(
    baseUrl: string,
    private readonly fetchRequest: FetchPort = (input, init) => globalThis.fetch(input, init),
    private readonly requestTimeoutMilliseconds = DEFAULT_REQUEST_TIMEOUT_MILLISECONDS,
  ) {
    this.endpoint = new URL('v1/session', withTrailingSlash(baseUrl));
    this.passwordResetAuditEndpoint = new URL(
      'v1/auth/password-reset/audit', withTrailingSlash(baseUrl),
    );
    if (!Number.isSafeInteger(requestTimeoutMilliseconds) || requestTimeoutMilliseconds <= 0) {
      throw new Error('Session API request timeout must be a positive safe integer');
    }
  }

  async resolve(accessToken: string): Promise<BackendSessionResolution> {
    const abortController = new AbortController();
    const timeout = setTimeout(
      () => abortController.abort(),
      this.requestTimeoutMilliseconds,
    );
    try {
      return await this.readSession(accessToken, MOBILE_SESSION_V5, abortController.signal);
    } catch {
      return { status: 'unavailable' };
    } finally {
      clearTimeout(timeout);
    }
  }

  private async readSession(accessToken: string, accept: string, signal: AbortSignal): Promise<BackendSessionResolution> {
    const response = await this.fetchRequest(this.endpoint.href, {
      method: 'GET',
      headers: {
        Accept: accept,
        Authorization: `Bearer ${accessToken}`,
      },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal,
    });
    if (response.redirected) {
      return { status: 'unavailable' };
    }
    if (response.status === 426) return {status:'update_required'};
    if (response.status === 401) {
      return { status: 'authority_rejected' };
    }
    if (response.status === 403 && isOrganizationPausedResponse(403, await readBoundedResponseText(response, 4096))) {
      return { status: 'organization_paused' };
    }
    if (response.status !== 200) {
      return { status: 'unavailable' };
    }
    const body: unknown = await response.json();
    const type = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    const session = parseSession(body, type === MOBILE_SESSION_V5);
    // Older servers answer unknown Accept types with the four-field v1 shape.
    if (session && !Object.hasOwn(body as object, 'nfcSetupAvailable')) {
      if (accept === MOBILE_SESSION_V5) return this.readSession(accessToken, MOBILE_SESSION_V4, signal);
      if (accept === MOBILE_SESSION_V4) return this.readSession(accessToken, MOBILE_SESSION_V3, signal);
    }
    return session === null ? { status: 'unavailable' } : { status: 'resolved', session };
  }

  async recordPasswordReset(accessToken: string): Promise<PasswordResetAuditResult> {
    const abortController = new AbortController();
    const timeout = setTimeout(
      () => abortController.abort(),
      this.requestTimeoutMilliseconds,
    );
    try {
      const response = await this.fetchRequest(this.passwordResetAuditEndpoint.href, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal: abortController.signal,
      });
      if (response.redirected) return { status: 'unavailable' };
      if (response.status === 401 || response.status === 403) {
        return { status: 'authority_rejected' };
      }
      if (response.status !== 200) return { status: 'unavailable' };
      const value: unknown = await response.json();
      if (
        typeof value !== 'object' || value === null || Array.isArray(value)
        || Object.keys(value).join(',') !== 'status'
        || (value as { readonly status?: unknown }).status !== 'succeeded'
      ) return { status: 'unavailable' };
      return { status: 'recorded' };
    } catch {
      return { status: 'unavailable' };
    } finally {
      clearTimeout(timeout);
    }
  }
}

const v1Keys = ['membershipId', 'organizationId', 'role', 'userId'];
const v2Keys = [...v1Keys, 'nfcSetupAvailable'];
const v3Keys = [...v2Keys, 'locationsEnabled', 'managementScope'];
const v4Keys = [...v3Keys, 'workModeEnabled'];
const v5Keys = [...v4Keys, 'displayName'];

function validDisplayName(value: unknown): value is string | null {
  if (value === null) return true;
  if (typeof value !== 'string') return false;
  // Membership names use the customer name contract in the schema (migration 008).
  const normalized = normalizeCustomerNameV1(value);
  return normalized.status === 'valid' && normalized.canonicalName === value;
}

function parseSession(record: unknown, declaredV5: boolean): ProductSessionContext | null {
  if (!isObject(record)) return null;
  const v5 = declaredV5 || Object.hasOwn(record, 'displayName');
  if (
    !(v5 ? hasExactKeys(record, v5Keys) && validDisplayName(record.displayName)
      : [v1Keys, v2Keys, v3Keys, v4Keys].some(keys => hasExactKeys(record, keys)))
    || ('workModeEnabled' in record && typeof record.workModeEnabled !== 'boolean')
    || ('managementScope' in record && (!validManagementScope(record.managementScope) || typeof record.locationsEnabled !== 'boolean'))
    || ('nfcSetupAvailable' in record && typeof record.nfcSetupAvailable !== 'boolean')
    || typeof record.userId !== 'string'
    || typeof record.membershipId !== 'string'
    || typeof record.organizationId !== 'string'
    || !uuidPattern.test(record.userId)
    || !uuidPattern.test(record.membershipId)
    || !uuidPattern.test(record.organizationId)
    || !isMembershipRole(record.role)
  ) {
    return null;
  }
  return Object.freeze({
    ...(v5 ? { displayName: record.displayName as string | null } : {}),
    userId: record.userId,
    membershipId: record.membershipId,
    organizationId: record.organizationId,
    role: record.role,
    nfcSetupAvailable: record.nfcSetupAvailable === true,
    ...(typeof record.workModeEnabled === 'boolean' ? {workModeEnabled: record.workModeEnabled} : {}),
    ...('managementScope' in record ? { managementScope: record.managementScope as ProductSessionContext['managementScope'], locationsEnabled: record.locationsEnabled as boolean } : {}),
  });
}

function isMembershipRole(value: unknown): value is ProductMembershipRole {
  return value === 'administrator' || value === 'standortleitung' || value === 'employee';
}

function withTrailingSlash(value: string): string {
  return value.endsWith('/') ? value : `${value}/`;
}

function validManagementScope(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return v.kind === 'organization' ? Object.keys(v).join(',') === 'kind'
    : v.kind === 'location' && Object.keys(v).sort().join(',') === 'kind,locationId,locationName'
      && typeof v.locationId === 'string' && uuidPattern.test(v.locationId)
      && typeof v.locationName === 'string' && v.locationName.trim().length > 0 && [...v.locationName].length <= 120;
}
