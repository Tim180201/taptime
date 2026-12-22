import { MANAGED_PEOPLE_ACCEPT_V5, MANAGED_PEOPLE_ACCEPT_V4, MANAGED_PEOPLE_ACCEPT_V3, MANAGED_PEOPLE_ACCEPT_V2 } from '@taptime/administration-contract/managed-people';
import { ASSIGNMENT_REVIEW_ACCEPT, WORK_MODE_ACCEPT, MANAGED_PEOPLE_ACCEPT_V6, TIME_CALENDAR_ACCEPT_V2, TIME_CALENDAR_ACCEPT, TIME_DETAILS_ACCEPT_V3 as TIME_DETAILS_ACCEPT } from '@taptime/mobile-work-contract';
import type { AuthenticatedRequestCapability } from '../auth/contracts';
import {
  OFFLINE_LEASE_PAGE_RESPONSE_MAXIMUM_BYTES,
  OFFLINE_REQUEST_MAXIMUM_BYTES,
  OFFLINE_RESPONSE_MAXIMUM_BYTES,
  isValidRetryAfterSeconds,
} from '@taptime/offline-sync-contract';
import { utf8ByteLength } from './strictJson';

const DEFAULT_REQUEST_TIMEOUT_MILLISECONDS = 10_000;
const MAXIMUM_JSON_BODY_BYTES = OFFLINE_REQUEST_MAXIMUM_BYTES;
const TIME_DETAILS_RESPONSE_MAXIMUM_BYTES = 256 * 1024;

export interface AuthenticatedFetchRequestInit {
  readonly method: 'GET' | 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly credentials: 'omit';
  readonly redirect: 'manual';
  readonly signal: AbortSignal;
}

export type AuthenticatedFetchPort = (
  input: string,
  init: AuthenticatedFetchRequestInit,
) => Promise<Response>;

export type AuthenticatedHttpResult =
  | {
      readonly status: 'response';
      readonly statusCode: number;
      readonly contentType: string | null;
      readonly body: string;
      readonly retryAfterSeconds?: number;
    }
  | { readonly status: 'authority_rejected' }
  | { readonly status: 'transient_failure'; readonly retryAfterSeconds?: number }
  | { readonly status: 'unavailable' };

export interface AuthenticatedJsonPostPort {
  post(
    endpoint: URL,
    body: string,
    options?: AuthenticatedJsonPostOptions,
  ): Promise<AuthenticatedHttpResult>;
}

export interface AuthenticatedJsonPostOptions {
  readonly includePeopleSearch?: boolean;
  readonly includeTimeDetails?: boolean;
  readonly includeWorkMode?: boolean;
  readonly includeCalendarBreaks?: boolean;
  readonly includeActiveCapture?: boolean;
  readonly includeDeparted?: boolean;
  readonly includeMonthHours?: boolean;
  readonly includeSelectedMonth?: boolean;
  readonly includePackageUsage?: boolean;
  /** Compare-only lifecycle expectation. No caller can inject arbitrary headers through this port. */
  readonly expectedMembershipId?: string;
  /** Closed response-size exception used only by the immutable offline lease-page route. */
  readonly maximumResponseBytes?: number;
}

export class AuthenticatedHttpRequestExecutor implements AuthenticatedJsonPostPort {
  constructor(
    private readonly authentication: AuthenticatedRequestCapability,
    private readonly fetchRequest: AuthenticatedFetchPort = (input, init) => globalThis.fetch(input, init),
    private readonly requestTimeoutMilliseconds = DEFAULT_REQUEST_TIMEOUT_MILLISECONDS,
    private readonly preserveAccountInvitationErrors = false,
  ) {
    if (!Number.isSafeInteger(requestTimeoutMilliseconds) || requestTimeoutMilliseconds <= 0) {
      throw new Error('Authenticated request timeout must be a positive safe integer');
    }
  }

  async post(
    endpoint: URL,
    body: string,
    options?: AuthenticatedJsonPostOptions,
  ): Promise<AuthenticatedHttpResult> {
    return this.request(endpoint, body, options);
  }

  get(endpoint: URL): Promise<AuthenticatedHttpResult> {
    return this.request(endpoint, undefined);
  }

  private async request(endpoint: URL, body: string | undefined, options?: AuthenticatedJsonPostOptions): Promise<AuthenticatedHttpResult> {
    if (body !== undefined && utf8ByteLength(body) > MAXIMUM_JSON_BODY_BYTES) {
      return { status: 'unavailable' };
    }

    const execution = await this.authentication.executeAuthenticatedRequest<AuthenticatedHttpResult>(
      async (accessToken) => {
        const abortController = new AbortController();
        const timeout = setTimeout(
          () => abortController.abort(),
          this.requestTimeoutMilliseconds,
        );
        try {
          const response = await this.fetchRequest(endpoint.href, {
            method: body === undefined ? 'GET' : 'POST',
            headers: {
              Accept: endpoint.pathname === '/v3/offline-capture-leases' || endpoint.pathname === '/v3/offline-capture-leases/page'
                ? ASSIGNMENT_REVIEW_ACCEPT
                : options?.includeWorkMode ? WORK_MODE_ACCEPT : options?.includePeopleSearch === true ? MANAGED_PEOPLE_ACCEPT_V6 : options?.includeSelectedMonth === true ? MANAGED_PEOPLE_ACCEPT_V5 : options?.includePackageUsage === true ? MANAGED_PEOPLE_ACCEPT_V4 : options?.includeMonthHours === true ? MANAGED_PEOPLE_ACCEPT_V3 : options?.includeDeparted === true ? MANAGED_PEOPLE_ACCEPT_V2 : options?.includeActiveCapture === true ? TIME_CALENDAR_ACCEPT_V2 : options?.includeCalendarBreaks === true ? TIME_CALENDAR_ACCEPT : options?.includeTimeDetails === true
                ? (endpoint.pathname.includes('/lifecycle-events') || endpoint.pathname.endsWith('/restore-recovery/evidence')) ? ASSIGNMENT_REVIEW_ACCEPT : TIME_DETAILS_ACCEPT
                : 'application/json',
              Authorization: `Bearer ${accessToken()}`,
              'Cache-Control': 'no-store',
              'Content-Type': 'application/json',
              ...(options?.expectedMembershipId === undefined
                ? {}
                : { 'X-TapTime-Expected-Membership-Id': options.expectedMembershipId }),
            },
            ...(body === undefined ? {} : {body}),
            credentials: 'omit',
            redirect: 'manual',
            signal: abortController.signal,
          });
          if (response.status === 401) {
            return { status: 'authority_rejected' };
          }
          if (
            response.redirected
            || (response.status >= 300 && response.status < 400)
          ) {
            return { status: 'completed', value: { status: 'unavailable' } };
          }
          // These clients distinguish named failures inside bounded response bodies.
          const setupUnavailable = response.status === 503
            && (endpoint.pathname === '/v1/administration/nfc-tags/sun/start'
              || endpoint.pathname === '/v1/administration/nfc-tags/sun/step');
          const accountInvitation = this.preserveAccountInvitationErrors && (
            endpoint.pathname === '/v1/administration/employee-account-invitations'
            || (response.status === 429 && endpoint.pathname === '/v1/administration/employee-account-invitations/resend')
          );
          if ((response.status === 429 || response.status >= 500) && !accountInvitation && !setupUnavailable) {
            const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
            if (retryAfter.status === 'invalid') {
              return { status: 'completed', value: { status: 'unavailable' } };
            }
            return {
              status: 'completed',
              value: {
                status: 'transient_failure',
                ...(retryAfter.status === 'valid'
                  ? { retryAfterSeconds: retryAfter.seconds }
                  : {}),
              },
            };
          }

          const timeDetails = options?.includeTimeDetails === true
            && (endpoint.pathname === '/v1/mobile/own-time/query'
              || endpoint.pathname === '/v1/administration/managed-person-time' || endpoint.pathname === '/v2/administration/managed-person-time');
          const maximumResponseBytes = timeDetails ? TIME_DETAILS_RESPONSE_MAXIMUM_BYTES
            : options?.maximumResponseBytes ?? OFFLINE_RESPONSE_MAXIMUM_BYTES;
          if (
            maximumResponseBytes !== OFFLINE_RESPONSE_MAXIMUM_BYTES
            && maximumResponseBytes !== OFFLINE_LEASE_PAGE_RESPONSE_MAXIMUM_BYTES
            && !(timeDetails && maximumResponseBytes === TIME_DETAILS_RESPONSE_MAXIMUM_BYTES)
          ) {
            return { status: 'completed', value: { status: 'unavailable' } };
          }
          const declaredLength = response.headers.get('content-length');
          if (declaredLength !== null) {
            const parsedLength = Number(declaredLength);
            if (
              !Number.isSafeInteger(parsedLength)
              || parsedLength < 0
              || parsedLength > maximumResponseBytes
            ) {
              return { status: 'completed', value: { status: 'unavailable' } };
            }
          }
          const responseBody = await readBoundedResponseText(response, maximumResponseBytes);
          if (responseBody === null) {
            return { status: 'completed', value: { status: 'unavailable' } };
          }
          if (isOrganizationPausedResponse(response.status, responseBody)) {
            this.authentication.organizationPaused?.(accessToken());
            return { status: 'completed', value: { status: 'transient_failure' } };
          }
          const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
          if (retryAfter.status === 'invalid') {
            return { status: 'completed', value: { status: 'unavailable' } };
          }
          return {
            status: 'completed',
            value: {
              status: 'response',
              statusCode: response.status,
              contentType: response.headers.get('content-type'),
              body: responseBody,
              ...(retryAfter.status === 'valid'
                ? { retryAfterSeconds: retryAfter.seconds }
                : {}),
            },
          };
        } catch (error) {
          return {
            status: 'completed',
            value: {
              status: isRedirectRejection(error) ? 'unavailable' : 'transient_failure',
            },
          };
        } finally {
          clearTimeout(timeout);
        }
      },
    );

    if (execution.status === 'completed') {
      return execution.value;
    }
    return execution.status === 'authority_rejected'
      ? { status: 'authority_rejected' }
      : { status: 'transient_failure' };
  }
}

export async function readBoundedResponseText(
  response: Response,
  maximumBytes: number,
): Promise<string | null> {
  const body = response.body;
  if (body === null) {
    return '';
  }

  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        text += decoder.decode();
        return text;
      }
      bytes += chunk.value.byteLength;
      if (bytes > maximumBytes) {
        try {
          await reader.cancel('Taptura response body exceeded its byte limit');
        } catch {
          // The response is already unavailable; cancellation is best-effort cleanup only.
        }
        return null;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // A failed or canceled stream cannot provide application data regardless of lock cleanup.
    }
  }
}

export function isOrganizationPausedResponse(status: number, body: string | null): boolean {
  if (status !== 403 || body === null) return false;
  try { return JSON.parse(body)?.error?.code === 'organization_paused'; } catch { return false; }
}

type ParsedRetryAfter =
  | { readonly status: 'absent' }
  | { readonly status: 'valid'; readonly seconds: number }
  | { readonly status: 'invalid' };

function parseRetryAfter(value: string | null): ParsedRetryAfter {
  if (value === null) return { status: 'absent' };
  if (!/^[1-9][0-9]{0,2}$/.test(value)) return { status: 'invalid' };
  const seconds = Number(value);
  return isValidRetryAfterSeconds(seconds)
    ? { status: 'valid', seconds }
    : { status: 'invalid' };
}

function isRedirectRejection(error: unknown): boolean {
  return error instanceof Error && error.message.toLowerCase().includes('redirect');
}
