import { OfflineLifecycleClient } from '../../mobile/src/offline/OfflineLifecycleClient';
import type { Server } from 'node:http';
import {
  OFFLINE_LEASE_PAGE_RESPONSE_MAXIMUM_BYTES,
  type OfflineCaptureLeaseResult,
  type OfflineCaptureLeaseResultV2,
  type OfflineLifecycleEventResultV4,
  type OfflineLifecycleEventCommand,
} from '@taptime/offline-sync-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBackendHttpServer } from '../src/BackendHttpServer.js';
import type { BackendApiDependencies, BackendApiDiagnostic } from '../src/types.js';
import { unavailableOfflineDependencies } from './offlineTestDependencies.js';

const ids = {
  command: '10000000-0000-4000-8000-000000000001',
  organization: '20000000-0000-4000-8000-000000000001',
  membership: '30000000-0000-4000-8000-000000000001',
  lease: '40000000-0000-4000-8000-000000000001',
  item: '50000000-0000-4000-8000-000000000001',
  installation: '60000000-0000-4000-8000-000000000001',
  binding: '70000000-0000-4000-8000-000000000001',
  user: '80000000-0000-4000-8000-000000000001',
  event: '90000000-0000-4000-8000-000000000001',
  receipt: 'a0000000-0000-4000-8000-000000000001',
  assignment: 'b0000000-0000-4000-8000-000000000001',
  tag: 'c0000000-0000-4000-8000-000000000001',
  customer: 'd0000000-0000-4000-8000-000000000001',
  timeEntry: 'e0000000-0000-4000-8000-000000000001',
} as const;

const binding = Buffer.alloc(32, 7).toString('base64url');
const lookupKey = Buffer.alloc(32, 9).toString('base64url');
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(close));
});

describe('complete offline synchronization HTTP boundary', () => {
  it('accepts only the exact lease issue shape and forwards no header authority hint', async () => {
    const issue = vi.fn(async (): Promise<OfflineCaptureLeaseResult> => readyLease());
    const origin = await start({
      offlineCaptureLeaseIssuer: {
        issue,
        async readPage() {
          return { status: 'unavailable' };
        },
      },
    });

    const accepted = await post(origin, '/v1/offline-capture-leases', {
      commandId: ids.command,
      installationBinding: binding,
      lookupKey,
    });
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual(readyLease());
    expect(issue).toHaveBeenCalledWith({
      accessToken: 'abc.def.ghi',
      command: {
        commandId: ids.command,
        installationBinding: binding,
        lookupKey,
      },
    });

    const extra = await post(origin, '/v1/offline-capture-leases', {
      commandId: ids.command,
      installationBinding: binding,
      lookupKey,
      organizationId: ids.organization,
    });
    await expectGenericError(extra, 400, 'invalid_request');

    const ambiguous = await post(
      origin,
      '/v1/offline-capture-leases',
      { commandId: ids.command, installationBinding: binding, lookupKey },
      { 'x-taptime-expected-membership-id': ids.membership },
    );
    await expectGenericError(ambiguous, 400, 'invalid_request');
    expect(issue).toHaveBeenCalledTimes(1);
  });

  it('keeps the generalized lease on an explicit additive v2 route', async () => {
    const issueV2 = vi.fn(async (): Promise<OfflineCaptureLeaseResultV2> => readyLeaseV2());
    const origin = await start({
      offlineCaptureLeaseIssuer: {
        async issue() { return { status: 'unavailable' }; },
        async readPage() { return { status: 'unavailable' }; },
        issueV2,
        async readPageV2() { return { status: 'unavailable' }; },
      },
    });

    const response = await post(origin, '/v2/offline-capture-leases', {
      commandId: ids.command,
      installationBinding: binding,
      lookupKey,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(readyLeaseV2());
    expect(issueV2).toHaveBeenCalledOnce();
  });

  it('bounds lease page commands and permits the 64 KiB exception only on page responses',
    async () => {
      const readPage = vi.fn(async (): Promise<OfflineCaptureLeaseResult> => readyLease());
      const origin = await start({
        offlineCaptureLeaseIssuer: {
          async issue() {
            return { status: 'unavailable' };
          },
          readPage,
        },
      });
      const accepted = await post(origin, '/v1/offline-capture-leases/page', {
        leaseId: ids.lease,
        cursor: 'opaque-cursor',
        limit: 100,
      });
      expect(accepted.status).toBe(200);
      expect(readPage).toHaveBeenCalledTimes(1);

      await expectGenericError(await post(origin, '/v1/offline-capture-leases/page', {
        leaseId: ids.lease,
        cursor: '',
        limit: 100,
      }), 400, 'invalid_request');
      await expectGenericError(await post(origin, '/v1/offline-capture-leases/page', {
        leaseId: ids.lease,
        cursor: 'opaque-cursor',
        limit: 101,
      }), 400, 'invalid_request');

      const oversizeOrigin = await start({
        offlineCaptureLeaseIssuer: {
          async issue() {
            return oversizeReadyLease();
          },
          async readPage() {
            return oversizeReadyLease();
          },
        },
      });
      await expectGenericError(await post(oversizeOrigin, '/v1/offline-capture-leases/page', {
        leaseId: ids.lease,
        cursor: 'opaque-cursor',
        limit: 100,
      }), 503, 'service_unavailable');
      expect(Buffer.byteLength(JSON.stringify(oversizeReadyLease())))
        .toBeGreaterThan(OFFLINE_LEASE_PAGE_RESPONSE_MAXIMUM_BYTES);
    });

  it.each([
    [
      'synchronized',
      {
        status: 'synchronized',
        archiveStatus: 'offsite_archived',
        idempotentRetry: false,
        workEventId: ids.event,
        receiptId: ids.receipt,
        deviceSequence: 1,
        decision: { status: 'time_entry_started', timeEntryId: ids.timeEntry },
      } satisfies OfflineLifecycleEventResultV4,
      200,
    ],
    [
      'review',
      {
        status: 'review_pending',
        archiveStatus: 'offsite_archived',
        idempotentRetry: false,
        workEventId: ids.event,
        receiptId: ids.receipt,
        deviceSequence: 1,
        reason: 'capture_time_out_of_bounds',
      } satisfies OfflineLifecycleEventResultV4,
      202,
    ],
    [
      'conflict',
      {
        status: 'conflict',
        reason: 'event_content_conflict',
      } satisfies OfflineLifecycleEventResultV4,
      409,
    ],
  ])('maps a valid offline event %s result without changing its closed payload',
    async (_label, result, status) => {
      const ingest = vi.fn(async (): Promise<OfflineLifecycleEventResultV4> => (
        result as OfflineLifecycleEventResultV4
      ));
      const origin = await start({ offlineLifecycleIngestor: { ingest } });
      const response = await post(origin, '/v1/lifecycle-events/offline', offlineEventBody());
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual(legacyLifecycleResult(result));
      expect(ingest).toHaveBeenCalledWith({
        accessToken: 'abc.def.ghi',
        command: offlineEventBody(),
      });
    });

  it('validates the entire offline event envelope and exposes only a bounded Retry-After', async () => {
    const ingest = vi.fn(async (): Promise<OfflineLifecycleEventResultV4> => ({
      status: 'pending',
      reason: 'lock_retry',
      retryAfterSeconds: 17,
    }));
    const origin = await start({ offlineLifecycleIngestor: { ingest } });
    const pending = await post(origin, '/v1/lifecycle-events/offline', offlineEventBody());
    expect(pending.status).toBe(202);
    expect(pending.headers.get('retry-after')).toBe('17');

    const invalid = { ...offlineEventBody() };
    invalid.clock = {
      ...invalid.clock,
      monotonicDeltaMilliseconds: -1,
    };
    await expectGenericError(
      await post(origin, '/v1/lifecycle-events/offline', invalid),
      400,
      'invalid_request',
    );
    expect(ingest).toHaveBeenCalledTimes(1);
  });

  it('versions archival acknowledgement without weakening installed client responses',
    async () => {
      const archivePending = {
        status: 'synchronized' as const,
        archiveStatus: 'archive_pending' as const,
        decision: { status: 'time_entry_started' as const, timeEntryId: ids.event },
        idempotentRetry: false,
        workEventId: ids.event,
        receiptId: ids.receipt,
        deviceSequence: 1,
      };
      const ingest = vi.fn(async (): Promise<OfflineLifecycleEventResultV4> => archivePending);
      const origin = await start({ offlineLifecycleIngestor: { ingest } });

      const current = await post(origin, '/v4/lifecycle-events/offline', offlineEventBody());
      expect(current.status).toBe(200);
      expect(await current.json()).toEqual(archivePending);

      for (const [path, body] of [
        ['/v1/lifecycle-events/offline', offlineEventBody()],
        ['/v2/lifecycle-events/offline', offlineEventBodyV2()],
        ['/v3/lifecycle-events/offline', { ...offlineEventBodyV2(), provenanceVersion: 3,
          workEvent: { ...offlineEventBodyV2().workEvent, subject: { type: 'work' } } }],
      ] as const) {
        const installed = await post(origin, path, body);
        expect(installed.status).toBe(202);
        expect(await installed.json()).toEqual({ status: 'pending', reason: 'temporarily_unavailable' });
      }
      const client = new OfflineLifecycleClient(new URL(origin), {
        async post(endpoint, body) {
          const response = await post(origin, endpoint.pathname, JSON.parse(body));
          return { status: 'response', statusCode: response.status,
            contentType: response.headers.get('content-type'), body: await response.text() };
        },
      });
      await expect(client.ingest(offlineEventBody())).resolves.toEqual(archivePending);

    });

  it('exposes archive state only on exact v2 reconciliation records', async () => {
    const origin = await start({
      offlineEventReconciliationReader: {
        async reconcile() { return { status: 'ready', records: [] }; },
        async reconcileV2() {
          return {
            status: 'ready',
            records: [{
              workEventId: ids.event,
              receiptId: ids.receipt,
              deviceSequence: 1,
              archiveStatus: 'archive_pending',
              result: { status: 'synchronized', decision: { status: 'time_entry_started', timeEntryId: ids.event } },
            }],
          } as const;
        },
        async readReviewState() { return { status: 'unavailable' }; },
      },
    });

    const response = await post(origin, '/v2/lifecycle-events/reconcile', {
      workEventIds: [ids.event],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ready',
      records: [{
        workEventId: ids.event,
        receiptId: ids.receipt,
        deviceSequence: 1,
        archiveStatus: 'archive_pending',
        result: { status: 'synchronized', decision: { status: 'time_entry_started', timeEntryId: ids.event } },
      }],
    });
  });

  it('accepts only provenance-v2 trigger unions on the additive offline lifecycle route',
    async () => {
      const ingest = vi.fn(async (): Promise<OfflineLifecycleEventResultV4> => ({
        status: 'pending',
        reason: 'temporarily_unavailable',
      }));
      const origin = await start({ offlineLifecycleIngestor: { ingest } });
      const body = offlineEventBodyV2();
      const response = await post(origin, '/v2/lifecycle-events/offline', body);
      expect(response.status).toBe(202);
      expect(ingest).toHaveBeenCalledWith({
        accessToken: 'abc.def.ghi',
        command: body,
      });
      await expectGenericError(await post(origin, '/v2/lifecycle-events/offline', {
        ...body,
        workEvent: {
          ...body.workEvent,
          trigger: {
            type: 'manual',
            assignmentId: ids.assignment,
          },
        },
      }), 400, 'invalid_request');
      await expectGenericError(
        await post(origin, '/v1/lifecycle-events/offline', body),
        400,
        'invalid_request',
      );
      expect(ingest).toHaveBeenCalledTimes(1);
    });

  it('maps offline authority, reconciliation, timeout, and thrown failures without disclosure',
    async () => {
      const diagnostics: BackendApiDiagnostic[] = [];
      const origin = await start({
        offlineLifecycleIngestor: {
          async ingest() {
            return { status: 'authority_rejected' };
          },
        },
        offlineEventReconciliationReader: {
          async reconcileV2() { return { status: 'unavailable' }; },
          async reconcile() {
            return {
              status: 'ready',
              records: [],
            };
          },
          async readReviewState() {
            return { status: 'unavailable' };
          },
        },
      }, diagnostics);
      await expectGenericError(
        await post(origin, '/v1/lifecycle-events/offline', offlineEventBody()),
        401,
        'unauthorized',
      );
      const reconciled = await post(origin, '/v1/lifecycle-events/reconcile', {
        workEventIds: [ids.event],
      });
      expect(reconciled.status).toBe(200);
      expect(await reconciled.json()).toEqual({ status: 'ready', records: [] });
      await expectGenericError(await post(origin, '/v1/lifecycle-events/reconcile', {
        workEventIds: [ids.event, ids.event],
      }), 400, 'invalid_request');

      const failedOrigin = await start({
        offlineCaptureLeaseIssuer: {
          async issue() {
            throw new Error('secret-offline-database-detail');
          },
          async readPage() {
            return { status: 'unavailable' };
          },
        },
      }, diagnostics);
      const failed = await post(failedOrigin, '/v1/offline-capture-leases', {
        commandId: ids.command,
        installationBinding: binding,
        lookupKey,
      });
      const failedCopy = failed.clone();
      await expectGenericError(failed, 503, 'service_unavailable');
      expect(await failedCopy.text()).not.toContain('secret');
      expect(diagnostics.at(-1)?.code).toBe('offline_synchronization_failed');

      const timedOutOrigin = await start({
        offlineEventReconciliationReader: {
          async reconcileV2() { return { status: 'unavailable' }; },
          async reconcile() {
            return new Promise<never>(() => undefined);
          },
          async readReviewState() {
            return { status: 'unavailable' };
          },
        },
      }, diagnostics, 5);
      await expectGenericError(await post(timedOutOrigin, '/v1/lifecycle-events/reconcile', {
        workEventIds: [ids.event],
      }), 503, 'service_unavailable');
    });
});

function offlineEventBody(): OfflineLifecycleEventCommand {
  return {
    organizationId: ids.organization,
    expectedMembershipId: ids.membership,
    leaseId: ids.lease,
    leaseItemId: ids.item,
    installationBinding: binding,
    deviceSequence: 1,
    provenanceVersion: 1,
    clock: {
      bootMarker: 'boot-marker',
      monotonicAnchorMilliseconds: 100,
      monotonicDeltaMilliseconds: 200,
      wallClockAnchor: '2026-07-18T10:00:00.000Z',
      clockProofStatus: 'verified_same_boot',
      clockProofVersion: 1,
    },
    workEvent: {
      id: ids.event,
      assignmentId: ids.assignment,
      nfcTagId: ids.tag,
      target: { targetType: 'customer', targetId: ids.customer },
      occurredAt: '2026-07-18T10:00:00.200Z',
    },
    receipt: { id: ids.receipt, attemptNumber: 1 },
  };
}

function offlineEventBodyV2() {
  return {
    organizationId: ids.organization,
    expectedMembershipId: ids.membership,
    leaseId: ids.lease,
    leaseItemId: ids.item,
    installationBinding: binding,
    deviceSequence: 1,
    provenanceVersion: 2,
    clock: {
      bootMarker: 'boot-v2',
      monotonicAnchorMilliseconds: 10,
      monotonicDeltaMilliseconds: 1,
      wallClockAnchor: '2026-07-24T10:00:00.000Z',
      clockProofStatus: 'verified_same_boot',
      clockProofVersion: 1,
    },
    workEvent: {
      id: ids.event,
      target: { targetType: 'project', targetId: ids.customer },
      occurredAt: '2026-07-24T10:00:00.001Z',
      trigger: { type: 'manual' },
    },
    receipt: { id: ids.receipt, attemptNumber: 1 },
  } as const;
}

function legacyLifecycleResult(result: OfflineLifecycleEventResultV4): unknown {
  if ('archiveStatus' in result && result.archiveStatus === 'archive_pending') {
    return { status: 'pending', reason: 'temporarily_unavailable' };
  }
  if (result.status === 'synchronized' || result.status === 'review_pending') {
    const { archiveStatus: _archiveStatus, ...legacy } = result;
    return legacy;
  }
  return result;
}

function readyLease(): OfflineCaptureLeaseResult {
  return {
    status: 'ready',
    idempotentRetry: false,
    page: {
      leaseId: ids.lease,
      installationId: ids.installation,
      identityBindingId: ids.binding,
      userId: ids.user,
      organizationId: ids.organization,
      membershipId: ids.membership,
      membershipRowVersion: 1,
      role: 'employee',
      issuedAt: '2026-07-18T10:00:00.000Z',
      expiresAt: '2026-07-18T22:00:00.000Z',
      configurationRevision: '1'.repeat(64),
      itemCount: 0,
      serializedBytes: 2,
      manifestDigest: '2'.repeat(64),
      items: [],
      nextCursor: null,
    },
  };
}

function readyLeaseV2(): OfflineCaptureLeaseResultV2 {
  return {
    status: 'ready',
    idempotentRetry: false,
    page: {
      leaseSchemaVersion: 2,
      manifestVersion: 2,
      leaseId: ids.lease,
      installationId: ids.installation,
      identityBindingId: ids.binding,
      userId: ids.user,
      organizationId: ids.organization,
      membershipId: ids.membership,
      membershipRowVersion: 1,
      role: 'employee',
      issuedAt: '2026-07-18T10:00:00.000Z',
      expiresAt: '2026-07-18T22:00:00.000Z',
      configurationRevision: '1'.repeat(64),
      itemCount: 1,
      serializedBytes: 2,
      manifestDigest: '2'.repeat(64),
      items: [{
        itemType: 'manual_target',
        itemId: ids.item,
        targetType: 'general_work',
        targetId: ids.customer,
        displayName: 'Allgemeine Arbeitszeit',
        targetRowVersion: 1,
      }],
      nextCursor: null,
    },
  };
}

function oversizeReadyLease(): OfflineCaptureLeaseResult {
  const result = readyLease();
  if (result.status !== 'ready') throw new Error('Synthetic lease setup failed');
  return {
    ...result,
    page: {
      ...result.page,
      items: [{
        itemId: ids.item,
        lookup: '3'.repeat(64),
        assignmentId: ids.assignment,
        nfcTagId: ids.tag,
        targetType: 'customer',
        targetId: ids.customer,
        displayName: 'x'.repeat(OFFLINE_LEASE_PAGE_RESPONSE_MAXIMUM_BYTES),
      }],
    },
  };
}

async function start(
  overrides: Partial<BackendApiDependencies>,
  diagnostics: BackendApiDiagnostic[] = [],
  timeoutMilliseconds = 10_000,
): Promise<string> {
  const server = createBackendHttpServer(dependencies(overrides), {
    operationTimeoutMilliseconds: timeoutMilliseconds,
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
  });
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Synthetic offline API has no TCP address');
  }
  return `http://127.0.0.1:${address.port}`;
}

function dependencies(
  overrides: Partial<BackendApiDependencies>,
): BackendApiDependencies {
  return {
    ...unavailableOfflineDependencies(),
    sessionAuthority: { async resolve() { return { status: 'rejected' }; } },
    scanContextResolver: { async resolve() { return { status: 'not_resolved' }; } },
    lifecycleIngestor: {
      async ingest() {
        return {
          status: 'deferred',
          evidenceStored: false,
          reason: 'configuration_unavailable_or_inactive',
        };
      },
    },
    deferredLifecycleIngestor: {
      async ingestDeferred() {
        return {
          status: 'deferred',
          evidenceStored: false,
          reason: 'configuration_unavailable_or_inactive',
        };
      },
    },
    administration: {
      async createCustomer() { return { status: 'unauthorized' }; },
      async provisionNfcTag() { return { status: 'unauthorized' }; },
      async readSetupProjection() { return { status: 'unauthorized' }; },
    },
    employeeEnrollment: {
      async createInvitation() { return { status: 'unauthorized' }; },
      async redeemInvitation() { return { status: 'unauthorized' }; },
      async readEmployeeMembershipsProjection() { return { status: 'unauthorized' }; },
      async revokeMembership() { return { status: 'unauthorized' }; },
      async changeMembershipRole() { return { status: 'unauthorized' }; },
      async recordPasswordReset() { return { status: 'unauthorized' }; },
    },
    tagReassignment: {
      async reassignNfcTag() { return { status: 'unauthorized' }; },
    },
    ...overrides,
    timeReview: overrides.timeReview ?? unavailableOfflineDependencies().timeReview,
  };
}

function post(
  origin: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(`${origin}${path}`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer abc.def.ghi',
      'content-type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

async function expectGenericError(
  response: Response,
  status: number,
  code: string,
): Promise<void> {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error: { code } });
  expect(response.headers.get('cache-control')).toBe('no-store');
}

async function close(server: Server): Promise<void> {
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error === undefined ? resolve() : reject(error));
  });
}

it.each([1,2,3,4] as const)('T-106 keeps future-capture escalation compatible with installed v%s clients',async version=>{
  const result:OfflineLifecycleEventResultV4={status:'synchronized',archiveStatus:'offsite_archived',idempotentRetry:false,
    workEventId:ids.event,receiptId:ids.receipt,deviceSequence:1,
    decision:{status:'escalation_required',reason:'capture_time_out_of_bounds'}};
  const origin=await start({offlineLifecycleIngestor:{async ingest(){return result;}}});
  for(const accept of ['application/json','application/vnd.taptime.time-details.v2+json','application/vnd.taptime.time-details.v3+json']) {
    const body=version===1?offlineEventBody():version===3?{...offlineEventBodyV2(),provenanceVersion:3,
      workEvent:{...offlineEventBodyV2().workEvent,subject:{type:'work'}}}:offlineEventBodyV2();
    const response=await post(origin,`/v${version}/lifecycle-events/offline`,body,{accept});
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({status:'synchronized',
      decision:{status:'escalation_required',reason:'work_event_precedes_previous_accepted_work_event'}});
    expect(result.decision).toEqual({status:'escalation_required',reason:'capture_time_out_of_bounds'});
  }
});

it.each([1,4] as const)('T-069 protects old offline v%s clients with the closed legacy reason',async version=>{
  const result:OfflineLifecycleEventResultV4={status:'synchronized',archiveStatus:'offsite_archived',idempotentRetry:false,
    workEventId:ids.event,receiptId:ids.receipt,deviceSequence:1,decision:{status:'escalation_required',reason:'administration_stopped'}};
  const origin=await start({offlineLifecycleIngestor:{async ingest(){return result;}}});
  for(const accept of ['application/json','application/vnd.taptime.time-details.v2+json']) {
    const response=await post(origin,`/v${version}/lifecycle-events/offline`,version===1?offlineEventBody():offlineEventBodyV2(),{accept});
    expect(response.status).toBe(200);expect(response.headers.get('vary')).toBe('Accept');
    const expected={...(version===4?result:legacyLifecycleResult(result) as object),decision:{status:'escalation_required',reason:accept==='application/json'?'work_event_precedes_previous_accepted_work_event':'administration_stopped'}};
    expect(await response.text()).toBe(JSON.stringify(expected));
  }
});
it.each([1,2] as const)('T-069 maps reconciliation v%s only without detail negotiation',async version=>{
  const result={status:'ready' as const,records:[{workEventId:ids.event,receiptId:ids.receipt,deviceSequence:1,archiveStatus:'offsite_archived' as const,
    result:{status:'synchronized' as const,decision:{status:'escalation_required' as const,reason:'administration_stopped'}}}]};
  const origin=await start({offlineEventReconciliationReader:{async reconcile(){return result;},async reconcileV2(){return result;},async readReviewState(){return {status:'unavailable'};}}});
  for(const accept of ['application/json','application/vnd.taptime.time-details.v2+json']) {
    const response=await post(origin,`/v${version}/lifecycle-events/reconcile`,{workEventIds:[ids.event]},{accept});
    expect(response.status).toBe(200);expect(response.headers.get('vary')).toBe('Accept');
    expect(await response.json()).toMatchObject({records:[{result:{decision:{reason:accept==='application/json'?'work_event_precedes_previous_accepted_work_event':'administration_stopped'}}}]});
  }
});


it.each([1,2,3,4] as const)('T-091 protects every old offline v%s parser while v3 details gets the precise location reason',async version=>{
  const result:OfflineLifecycleEventResultV4={status:'synchronized',archiveStatus:'offsite_archived',idempotentRetry:false,
    workEventId:ids.event,receiptId:ids.receipt,deviceSequence:1,
    decision:{status:'escalation_required',reason:'work_location_unavailable'}};
  const origin=await start({offlineLifecycleIngestor:{async ingest(){return result;}}});
  for(const accept of ['application/json','application/vnd.taptime.time-details.v2+json','application/vnd.taptime.time-details.v3+json']) {
    const response=await post(origin,`/v${version}/lifecycle-events/offline`,version===1?offlineEventBody():version===2||version===4?offlineEventBodyV2():{...offlineEventBodyV2(),provenanceVersion:3,workEvent:{...offlineEventBodyV2().workEvent,subject:{type:'work'}}},{accept});
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({decision:{reason:accept.endsWith('v3+json')?'work_location_unavailable':'work_event_precedes_previous_accepted_work_event'}});
  }
});
it.each([1,2] as const)('T-091 reconciles location decisions for old and new v%s clients without losing archive acknowledgement',async version=>{
  const result={status:'ready' as const,records:[{workEventId:ids.event,receiptId:ids.receipt,deviceSequence:1,archiveStatus:'offsite_archived' as const,
    result:{status:'synchronized' as const,decision:{status:'escalation_required' as const,reason:'work_location_unavailable'}}}]};
  const origin=await start({offlineEventReconciliationReader:{async reconcile(){return result;},async reconcileV2(){return result;},async readReviewState(){return {status:'unavailable'};}}});
  for(const accept of ['application/json','application/vnd.taptime.time-details.v2+json','application/vnd.taptime.time-details.v3+json']) {
    const response=await post(origin,`/v${version}/lifecycle-events/reconcile`,{workEventIds:[ids.event]},{accept});
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({records:[{...(version===2?{archiveStatus:'offsite_archived'}:{}),
      result:{decision:{reason:accept.endsWith('v3+json')?'work_location_unavailable':'work_event_precedes_previous_accepted_work_event'}}}]});
  }
});

it('T-095b skip route validates the bounded envelope, forwards authenticated evidence and maps conflicts',async()=>{
  const event=offlineEventBody();
  const command={organizationId:event.organizationId,expectedMembershipId:event.expectedMembershipId,
    installationBinding:event.installationBinding,leaseId:event.leaseId,leaseItemId:event.leaseItemId,
    deviceSequence:event.deviceSequence,workEventId:event.workEvent.id,receiptId:event.receipt.id,
    occurredAt:event.workEvent.occurredAt,reason:'http_400',evidenceSha256:'a'.repeat(64)};
  const skip=vi.fn(async()=>({status:'reported' as const,workEventId:command.workEventId,receiptId:command.receiptId,
    deviceSequence:command.deviceSequence,evidenceSha256:command.evidenceSha256,idempotentRetry:false}));
  const origin=await start({offlineLifecycleIngestor:{skip,async ingest(){return {status:'authority_rejected'};}}});
  expect((await post(origin,'/v1/lifecycle-events/offline/skip',command)).status).toBe(200);
  expect(skip).toHaveBeenCalledWith({accessToken:'abc.def.ghi',command});
  for(const invalid of [{...command,deviceSequence:0},{...command,evidenceSha256:'oops'},{...command,extra:true},{...command,reason:'arbitrary'}]) {
    expect((await post(origin,'/v1/lifecycle-events/offline/skip',invalid)).status).toBe(400);
  }
  expect(skip).toHaveBeenCalledOnce();
});

it('T-095b review v3 retains the coordinator receiver at the HTTP boundary',async()=>{
  const review={...unavailableOfflineDependencies().timeReview,
    async queryReviewItemsV3() {
      expect(this).toBe(review);
      return {status:'ready' as const,value:{items:[],nextCursor:null}};
    }};
  const origin=await start({timeReview:review});
  expect((await post(origin,'/v3/administration/review-items/query',{
    expectedMembershipId:offlineEventBody().expectedMembershipId,limit:20,cursor:null})).status).toBe(200);
});
it.each([1,2,3,4] as const)('T100 keeps old v%s offline clients able to acknowledge customer-deleted reviews',async version=>{
 const result:OfflineLifecycleEventResultV4={status:'review_pending',archiveStatus:'offsite_archived',idempotentRetry:false,workEventId:ids.event,receiptId:ids.receipt,deviceSequence:1,reason:'customer_deleted'};
 const origin=await start({offlineLifecycleIngestor:{async ingest(){return result;}}});
 for(const accept of ['application/json','application/vnd.taptime.time-details.v2+json','application/vnd.taptime.time-details.v3+json']){
  const body=version===1?offlineEventBody():version===2||version===4?offlineEventBodyV2():{...offlineEventBodyV2(),provenanceVersion:3,workEvent:{...offlineEventBodyV2().workEvent,subject:{type:'work'}}};
  const response=await post(origin,`/v${version}/lifecycle-events/offline`,body,{accept});
  expect(response.status).toBe(202);
  expect(await response.json()).toMatchObject({status:'review_pending',reason:'historical_configuration_not_valid'});
 }
});

describe('versioned SUN capture', () => {
  const sunProof = {k:1,e:'AA'.repeat(16),c:'BB'.repeat(8)};
  it('forwards online evidence including invalid evidence for review, only in v2', async () => {
    const ingest = vi.fn<BackendApiDependencies['lifecycleIngestor']['ingest']>(async () => ({
      status:'deferred',evidenceStored:false,reason:'configuration_unavailable_or_inactive',
    }));
    const origin = await start({lifecycleIngestor:{ingest}});
    const {workEvent, receipt, organizationId} = offlineEventBody();
    for (const proof of [sunProof, null]) {
      const body = {workEvent,receipt,organizationId,sunProof:proof};
      expect((await post(origin,'/v2/lifecycle-events',body)).status).toBe(202);
      expect(ingest.mock.lastCall?.[0].sunProof).toEqual(proof);
      expect((await post(origin,'/v1/lifecycle-events',body)).status).toBe(400);
    }
  });
  it('forwards offline evidence only in v6 and returns the review reason without proof', async () => {
    const command=offlineEventBody();
    const ingest=vi.fn<BackendApiDependencies['offlineLifecycleIngestor']['ingest']>(async () => ({
      status:'review_pending',reason:'sun_proof_invalid',idempotentRetry:false,workEventId:ids.event,
      receiptId:ids.receipt,deviceSequence:1,archiveStatus:'offsite_archived',
    }));
    const origin=await start({offlineLifecycleIngestor:{ingest}});
    const body={...command,sunProof};
    const result=await post(origin,'/v6/lifecycle-events/offline',body);
    expect(result.status).toBe(202);
    expect(await result.json()).toEqual(await ingest.mock.results[0]!.value);
    expect(ingest.mock.lastCall?.[0]).toMatchObject({command,sunProof});
    expect((await post(origin,'/v5/lifecycle-events/offline',body)).status).toBe(400);
    const legacy=await post(origin,'/v5/lifecycle-events/offline',command);
    expect(await legacy.json()).toMatchObject({reason:'historical_configuration_not_valid'});
  });
});
