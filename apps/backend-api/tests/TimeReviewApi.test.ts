import { RECOVERY_LIFECYCLE_ACCEPT, parseReviewItemQueryResponseV5 } from '@taptime/time-review-contract';
import { parseReviewItemQueryResponseV4 } from '@taptime/time-review-contract';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ReviewItemProjection,
  ReviewItemProjectionV2,
  TimeRecordProjection,
  TimeRecordProjectionV2,
} from '@taptime/time-review-contract';
import { createBackendHttpServer } from '../src/BackendHttpServer.js';
import type { BackendApiDependencies } from '../src/types.js';
import { unavailableOfflineDependencies } from './offlineTestDependencies.js';

const ids = {
  membership: '10000000-0000-4000-8000-000000000001',
  command: '20000000-0000-4000-8000-000000000001',
  record: '30000000-0000-4000-8000-000000000001',
  employeeMembership: '40000000-0000-4000-8000-000000000001',
  employeeUser: '50000000-0000-4000-8000-000000000001',
  customer: '60000000-0000-4000-8000-000000000001',
  reviewItem: '70000000-0000-4000-8000-000000000001',
  installation: '80000000-0000-4000-8000-000000000001',
} as const;

const servers: Server[] = [];
const legacyResponseMaximumBytes = 16 * 1024;
const timeReviewReadResponseMaximumBytes = 256 * 1024;

afterEach(async () => {
  await Promise.all(servers.splice(0).map(close));
});

describe('DA3 time-review HTTP boundary', () => {
  it('T097: v4 preserves break and unknown reason through the actual HTTP-to-contract seam',async()=>{
    const item={reviewItemId:ids.reviewItem,source:'server_legacy' as const,employeeUserId:ids.employeeUser,
      employeeMembershipId:ids.employeeMembership,employeeDisplayName:'Person',targetType:'break' as const,targetId:null,
      targetDisplayName:'Pause',triggerType:'manual' as const,occurredAt:'2026-07-20T08:00:00.000Z',
      recordedAt:'2026-07-20T08:00:00.000Z',reviewReason:'future_reason',deviceSequence:null,predecessorBlocked:false};
    const queryReviewItemsV4=vi.fn(async()=>({status:'ready' as const,value:{items:[item],nextCursor:null}}));
    const origin=await start({timeReview:{...unavailableOfflineDependencies().timeReview,queryReviewItemsV4}});
    const response=await fetch(`${origin}/v4/administration/review-items/query`,{method:'POST',
      headers:{Authorization:'Bearer abc.def.ghi','Content-Type':'application/json'},
      body:JSON.stringify({expectedMembershipId:ids.membership,limit:100,cursor:null})});
    expect(response.status).toBe(200);
    expect(parseReviewItemQueryResponseV4(await response.json())).toEqual({items:[item],nextCursor:null});
    expect(queryReviewItemsV4).toHaveBeenCalledOnce();
  });

  it('forwards the exact bounded overview command and emits only its closed ready result', async () => {
    const queryTimeRecords = vi.fn(async () => ({
      status: 'ready' as const,
      value: {
        records: [{
          timeRecordId: ids.record,
          employeeMembershipId: ids.employeeMembership,
          employeeDisplayName: 'Employee Alpha', customerId: ids.customer,
          customerDisplayName: 'Werkstatt', source: 'canonical' as const,
          status: 'stopped' as const, startedAt: '2026-07-20T08:00:00.000Z',
          stoppedAt: '2026-07-20T10:00:00.000Z', baseRowVersion: 1,
          effectiveRevisionNumber: 0, overlapsAnotherRecord: false,
        }],
        nextCursor: null,
      },
    }));
    const origin = await start({
      timeReview: { ...unavailableOfflineDependencies().timeReview, queryTimeRecords },
    });
    const body = {
      expectedMembershipId: ids.membership,
      fromInclusive: '2026-07-01T00:00:00.000Z',
      toExclusive: '2026-07-21T00:00:00.000Z', limit: 100, cursor: null,
    };
    const response = await post(origin, '/v1/administration/time-records/query', body);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'ready', records: [{ timeRecordId: ids.record }] });
    expect(queryTimeRecords).toHaveBeenCalledWith(
      { accessToken: 'abc.def.ghi', request: body },
      { deadlineEpochMilliseconds: expect.any(Number) },
    );
  });

  it('exposes generalized target and trigger provenance only through the additive v2 reads', async () => {
    const records: readonly TimeRecordProjectionV2[] = [{
      timeRecordId: ids.record,
      employeeMembershipId: ids.employeeMembership,
      employeeDisplayName: 'Employee Alpha',
      targetType: 'project',
      targetId: ids.customer,
      targetDisplayName: 'Montage Nord',
      source: 'canonical',
      status: 'stopped',
      startedVia: 'manual',
      stoppedVia: 'nfc',
      startedAt: '2026-07-20T08:00:00.000Z',
      stoppedAt: '2026-07-20T10:00:00.000Z',
      baseRowVersion: 1,
      effectiveRevisionNumber: 0,
      overlapsAnotherRecord: false,
    }];
    const items: readonly ReviewItemProjectionV2[] = [{
      reviewItemId: ids.reviewItem,
      source: 'offline_v2',
      employeeUserId: ids.employeeUser,
      employeeMembershipId: ids.employeeMembership,
      employeeDisplayName: 'Employee Alpha',
      targetType: 'general_work',
      targetId: ids.customer,
      targetDisplayName: 'Allgemeine Arbeit',
      triggerType: 'manual',
      occurredAt: '2026-07-20T08:00:00.000Z',
      recordedAt: '2026-07-20T08:01:00.000Z',
      reviewReason: 'capture_time_out_of_bounds',
      deviceSequence: 8,
      predecessorBlocked: false,
    }];
    const queryTimeRecordsV2 = vi.fn(async () => ({
      status: 'ready' as const, value: { records, nextCursor: null },
    }));
    const queryReviewItemsV2 = vi.fn(async () => ({
      status: 'ready' as const, value: { items, nextCursor: null },
    }));
    const origin = await start({
      timeReview: {
        ...unavailableOfflineDependencies().timeReview,
        queryTimeRecordsV2,
        queryReviewItemsV2,
      },
    });
    const timeRequest = {
      expectedMembershipId: ids.membership,
      fromInclusive: '2026-07-01T00:00:00.000Z',
      toExclusive: '2026-07-21T00:00:00.000Z',
      limit: 100,
      cursor: null,
    };
    const reviewRequest = {
      expectedMembershipId: ids.membership,
      limit: 100,
      cursor: null,
    };

    const timeResponse = await post(
      origin, '/v2/administration/time-records/query', timeRequest,
    );
    const reviewResponse = await post(
      origin, '/v2/administration/review-items/query', reviewRequest,
    );

    expect(timeResponse.status).toBe(200);
    expect(await timeResponse.json()).toEqual({ status: 'ready', records, nextCursor: null });
    expect(reviewResponse.status).toBe(200);
    expect(await reviewResponse.json()).toEqual({ status: 'ready', items, nextCursor: null });
    expect(queryTimeRecordsV2).toHaveBeenCalledWith(
      { accessToken: 'abc.def.ghi', request: timeRequest },
      { deadlineEpochMilliseconds: expect.any(Number) },
    );
    expect(queryReviewItemsV2).toHaveBeenCalledWith(
      { accessToken: 'abc.def.ghi', request: reviewRequest },
      { deadlineEpochMilliseconds: expect.any(Number) },
    );
  });

  it('rejects extra body authority and the legacy expected-membership header before invocation', async () => {
    const queryTimeRecords = vi.fn(async () => ({ status: 'unavailable' as const }));
    const origin = await start({
      timeReview: { ...unavailableOfflineDependencies().timeReview, queryTimeRecords },
    });
    const body = {
      expectedMembershipId: ids.membership,
      fromInclusive: '2026-07-01T00:00:00.000Z',
      toExclusive: '2026-07-21T00:00:00.000Z', limit: 100, cursor: null,
    };
    await expectError(await post(origin, '/v1/administration/time-records/query', {
      ...body, organizationId: ids.customer,
    }), 400, 'invalid_request');
    await expectError(await post(
      origin, '/v1/administration/time-records/query', body,
      { 'x-taptime-expected-membership-id': ids.membership },
    ), 400, 'invalid_request');
    expect(queryTimeRecords).not.toHaveBeenCalled();
  });

  it('returns intact realistic 100-item TimeRecord and review pages above the legacy ceiling', async () => {
    const records = realisticTimeRecords(100);
    const items = realisticReviewItems(100);
    const timePage = { records, nextCursor: 'time-page-2' };
    const reviewPage = { items, nextCursor: 'review-page-2' };
    for (const body of [
      { status: 'ready', ...timePage },
      { status: 'ready', ...reviewPage },
    ]) {
      const bytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
      expect(bytes).toBeGreaterThan(legacyResponseMaximumBytes);
      expect(bytes).toBeLessThanOrEqual(timeReviewReadResponseMaximumBytes);
    }

    const origin = await start({
      timeReview: {
        ...unavailableOfflineDependencies().timeReview,
        async queryTimeRecords() { return { status: 'ready', value: timePage }; },
        async queryReviewItems() { return { status: 'ready', value: reviewPage }; },
      },
    });
    const timeResponse = await post(origin, '/v1/administration/time-records/query', {
      expectedMembershipId: ids.membership,
      fromInclusive: '2026-07-01T00:00:00.000Z',
      toExclusive: '2026-07-21T00:00:00.000Z',
      limit: 100,
      cursor: null,
    });
    const reviewResponse = await post(origin, '/v1/administration/review-items/query', {
      expectedMembershipId: ids.membership,
      limit: 100,
      cursor: null,
    });

    expect(timeResponse.status).toBe(200);
    expect(await timeResponse.json()).toEqual({ status: 'ready', ...timePage });
    expect(reviewResponse.status).toBe(200);
    expect(await reviewResponse.json()).toEqual({ status: 'ready', ...reviewPage });
  });

  it('fails closed when either TimeReview read dependency exceeds 256 KiB', async () => {
    const oversizedRecords = malformedOversizedDependencyTimeRecords();
    const oversizedItems = malformedOversizedDependencyReviewItems();
    expect(Buffer.byteLength(JSON.stringify({
      status: 'ready', records: oversizedRecords, nextCursor: null,
    }), 'utf8')).toBeGreaterThan(timeReviewReadResponseMaximumBytes);
    expect(Buffer.byteLength(JSON.stringify({
      status: 'ready', items: oversizedItems, nextCursor: null,
    }), 'utf8')).toBeGreaterThan(timeReviewReadResponseMaximumBytes);

    const origin = await start({
      timeReview: {
        ...unavailableOfflineDependencies().timeReview,
        async queryTimeRecords() {
          return { status: 'ready', value: { records: oversizedRecords, nextCursor: null } };
        },
        async queryReviewItems() {
          return { status: 'ready', value: { items: oversizedItems, nextCursor: null } };
        },
      },
    });

    await expectError(await post(origin, '/v1/administration/time-records/query', {
      expectedMembershipId: ids.membership,
      fromInclusive: '2026-07-01T00:00:00.000Z',
      toExclusive: '2026-07-21T00:00:00.000Z',
      limit: 100,
      cursor: null,
    }), 503, 'service_unavailable');
    await expectError(await post(origin, '/v1/administration/review-items/query', {
      expectedMembershipId: ids.membership,
      limit: 100,
      cursor: null,
    }), 503, 'service_unavailable');
  });

  it('maps committed correction and review conflicts without leaking internal details', async () => {
    const correctTimeRecord = vi.fn(async () => ({
      status: 'committed' as const,
      value: {
        timeRecordId: ids.record, revisionNumber: 1,
        startedAt: '2026-07-20T08:15:00.000Z', stoppedAt: '2026-07-20T10:15:00.000Z',
        idempotentRetry: false,
      },
    }));
    const origin = await start({
      timeReview: {
        ...unavailableOfflineDependencies().timeReview,
        correctTimeRecord,
        async adjudicateReviewItems() { return { status: 'invalid_evidence' }; },
      },
    });
    const correction = {
      expectedMembershipId: ids.membership, commandId: ids.command,
      timeRecordId: ids.record, expectedBaseRowVersion: 1, expectedRevisionNumber: 0,
      startedAt: '2026-07-20T08:15:00.000Z', stoppedAt: '2026-07-20T10:15:00.000Z',
      reason: 'Beleg geprüft',
    };
    const corrected = await post(origin, '/v1/administration/time-records/correct', correction);
    expect(corrected.status).toBe(200);
    expect(await corrected.json()).toEqual({
      status: 'committed', timeRecordId: ids.record, revisionNumber: 1,
      startedAt: correction.startedAt, stoppedAt: correction.stoppedAt,
      idempotentRetry: false,
    });

    const adjudication = await post(origin, '/v1/administration/review-items/adjudicate', {
      expectedMembershipId: ids.membership, commandId: ids.command,
      reviewItemIds: [ids.reviewItem], resolution: { type: 'no_time_record_change' },
      reason: 'Evidence geprüft',
    });
    await expectError(adjudication, 422, 'invalid_evidence');
  });

  it('returns only exact current-installation review truth from the self-state route', async () => {
    const readReviewState = vi.fn(async () => ({
      status: 'ready' as const,
      value: {
        status: 'clear' as const, expectedMembershipId: ids.membership,
        installationId: ids.installation, confirmedThroughSequence: 14,
      },
    }));
    const origin = await start({
      offlineEventReconciliationReader: {
        ...unavailableOfflineDependencies().offlineEventReconciliationReader,
        readReviewState,
      },
    });
    const body = { expectedMembershipId: ids.membership, installationId: ids.installation };
    const response = await post(origin, '/v1/offline-review-state/query', body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'clear', ...body, confirmedThroughSequence: 14 });
    expect(readReviewState).toHaveBeenCalledWith({ accessToken: 'abc.def.ghi', request: body });
  });
});

function realisticTimeRecords(
  count: number,
  employeeDisplayName?: string,
): readonly TimeRecordProjection[] {
  return Object.freeze(Array.from({ length: count }, (_, index) => Object.freeze({
    timeRecordId: canonicalId('3', index),
    employeeMembershipId: ids.employeeMembership,
    employeeDisplayName: employeeDisplayName ?? `Employee ${String(index + 1).padStart(3, '0')}`,
    customerId: ids.customer,
    customerDisplayName: `Customer ${String(index + 1).padStart(3, '0')}`,
    source: 'canonical' as const,
    status: 'stopped' as const,
    startedAt: new Date(Date.UTC(2026, 6, 1, 8, index)).toISOString(),
    stoppedAt: new Date(Date.UTC(2026, 6, 1, 9, index)).toISOString(),
    baseRowVersion: 1,
    effectiveRevisionNumber: 0,
    overlapsAnotherRecord: false,
  })));
}

function realisticReviewItems(
  count: number,
  employeeDisplayName?: string,
): readonly ReviewItemProjection[] {
  return Object.freeze(Array.from({ length: count }, (_, index) => Object.freeze({
    reviewItemId: canonicalId('7', index),
    source: 'offline_v2' as const,
    employeeUserId: ids.employeeUser,
    employeeMembershipId: ids.employeeMembership,
    employeeDisplayName: employeeDisplayName ?? `Employee ${String(index + 1).padStart(3, '0')}`,
    customerId: ids.customer,
    customerDisplayName: `Customer ${String(index + 1).padStart(3, '0')}`,
    occurredAt: new Date(Date.UTC(2026, 6, 1, 8, index)).toISOString(),
    recordedAt: new Date(Date.UTC(2026, 6, 1, 9, index)).toISOString(),
    reviewReason: 'predecessor_requires_review' as const,
    deviceSequence: index + 1,
    predecessorBlocked: index === 0,
  })));
}

function malformedOversizedDependencyTimeRecords(): readonly TimeRecordProjection[] {
  return realisticTimeRecords(100, 'Malformed dependency output '.repeat(100));
}

function malformedOversizedDependencyReviewItems(): readonly ReviewItemProjection[] {
  return realisticReviewItems(100, 'Malformed dependency output '.repeat(100));
}

function canonicalId(prefix: string, index: number): string {
  return `${prefix}0000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
}

async function start(overrides: Partial<BackendApiDependencies>): Promise<string> {
  const server = createBackendHttpServer(dependencies(overrides));
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('DA3 API has no TCP address');
  return `http://127.0.0.1:${address.port}`;
}

function dependencies(overrides: Partial<BackendApiDependencies>): BackendApiDependencies {
  return {
    ...unavailableOfflineDependencies(),
    sessionAuthority: { async resolve() { return { status: 'rejected' }; } },
    scanContextResolver: { async resolve() { return { status: 'not_resolved' }; } },
    lifecycleIngestor: { async ingest() { return {
      status: 'deferred', evidenceStored: false,
      reason: 'configuration_unavailable_or_inactive',
    }; } },
    deferredLifecycleIngestor: { async ingestDeferred() { return {
      status: 'deferred', evidenceStored: false,
      reason: 'configuration_unavailable_or_inactive',
    }; } },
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
    tagReassignment: { async reassignNfcTag() { return { status: 'unauthorized' }; } },
    ...overrides,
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
      authorization: 'Bearer abc.def.ghi', 'content-type': 'application/json', ...headers,
    },
    body: JSON.stringify(body),
  });
}

async function expectError(response: Response, status: number, code: string): Promise<void> {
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

it('T066 negotiates payroll details explicitly and preserves the prior response bytes',async()=>{
  const legacy={status:'ready',records:[],nextCursor:null};
  const queryTimeRecordsV2=vi.fn(async(command:{includeTimeDetails?:boolean})=>({status:'ready' as const,value:{records:command.includeTimeDetails?[{timeRecordId:ids.record,employeeMembershipId:ids.employeeMembership,employeeDisplayName:'Name',targetType:'customer' as const,targetId:ids.customer,targetDisplayName:'Kunde',source:'recovered' as const,status:'stopped' as const,startedVia:null,stoppedVia:null,startedAt:'2026-07-20T08:00:00.000Z',stoppedAt:'2026-07-20T10:00:00.000Z',baseRowVersion:0,effectiveRevisionNumber:1,overlapsAnotherRecord:false,details:{origin:'backfilled'}}]:[],nextCursor:null}}));
  const origin=await start({timeReview:{...unavailableOfflineDependencies().timeReview,queryTimeRecordsV2}});
  for(const accept of ['application/json','application/vnd.unknown+json','application/vnd.taptime.time-details.v2+json']) {
    const response=await fetch(`${origin}/v2/administration/time-records/query`,{method:'POST',headers:{authorization:'Bearer abc.def.ghi','content-type':'application/json',accept},body:JSON.stringify({expectedMembershipId:ids.membership,fromInclusive:'2026-07-01T00:00:00.000Z',toExclusive:'2026-07-21T00:00:00.000Z',limit:20,cursor:null})});
    expect(response.status).toBe(200);expect(response.headers.get('vary')).toBe('Accept');
    if(accept==='application/vnd.taptime.time-details.v2+json'){expect(queryTimeRecordsV2.mock.lastCall?.[0].includeTimeDetails).toBe(true);expect(await response.json()).toMatchObject({records:[{details:{origin:'backfilled'}}]});}
    else {expect(queryTimeRecordsV2.mock.lastCall?.[0].includeTimeDetails).toBeUndefined();expect(await response.text()).toBe(JSON.stringify(legacy));}
  }
});

it('D-092 forwards only a closed person-bound target query through the protected time reader',async()=>{
 const queryBackfillTargets=vi.fn(async()=>({status:'ready' as const,value:{targets:[{targetType:'customer' as const,targetId:ids.customer,displayName:'C2'}],nextCursor:null}}));
 const origin=await start({timeReview:{...unavailableOfflineDependencies().timeReview,queryBackfillTargets}});
 const request={expectedMembershipId:ids.membership,targetMembershipId:ids.employeeMembership,cursor:null,limit:10};
 const response=await post(origin,'/v1/administration/time-records/backfill-targets/query',request);
 expect(response.status).toBe(200);expect(await response.json()).toEqual({status:'ready',targets:[{targetType:'customer',targetId:ids.customer,displayName:'C2'}],nextCursor:null});
 expect(queryBackfillTargets).toHaveBeenCalledWith({accessToken:'abc.def.ghi',request},{deadlineEpochMilliseconds:expect.any(Number)});
 expect((await post(origin,'/v1/administration/time-records/backfill-targets/query',{...request,role:'administrator'})).status).toBe(400);
 queryBackfillTargets.mockResolvedValueOnce({status:'authority_rejected'} as never);
 expect((await post(origin,'/v1/administration/time-records/backfill-targets/query',request)).status).toBe(403);
});

it.each([['committed',200],['forbidden',403],['running',422],['review_open',422],['already_voided',409],['command_id_conflict',409]] as const)
('T-088 dispatches a protected void command and maps %s',async(status,code)=>{
 const value=status==='committed'?{status,timeRecordId:ids.record,idempotentRetry:false}:{status};
 const voidTime=vi.fn(async()=>value),query=vi.fn(async()=>({status:'ready' as const,records:[],nextAfterId:null}));
 const origin=await start({timeVoid:{void:voidTime,query}});
 const request={expectedMembershipId:ids.membership,commandId:ids.command,timeRecordId:ids.record,reasonCode:'duplicate',reasonText:null};
 const response=await post(origin,'/v1/time-records/void',request);expect(response.status).toBe(code);expect(await response.json()).toEqual(value);
 expect(voidTime).toHaveBeenCalledWith('abc.def.ghi',request);
 expect((await post(origin,'/v1/time-records/void',{...request,role:'administrator'})).status).toBe(400);
 const range={expectedMembershipId:ids.membership,targetMembershipId:ids.employeeMembership,fromInclusive:'2026-07-01T00:00:00.000Z',toExclusive:'2026-08-01T00:00:00.000Z',afterId:null,limit:100};
 expect((await post(origin,'/v1/time-records/voided/query',range)).status).toBe(200);expect(query).toHaveBeenCalledWith('abc.def.ghi',range);
});

it('T092 returns a domain error for adjudication after departure',async()=>{
  const origin=await start({timeReview:{...unavailableOfflineDependencies().timeReview,
    async adjudicateReviewItems(){return {status:'after_departure'};}}});
  await expectError(await post(origin,'/v1/administration/review-items/adjudicate',{
    expectedMembershipId:ids.membership,commandId:ids.command,reviewItemIds:[ids.reviewItem],
    resolution:{type:'create_recovered_time_record',startedAt:'2026-07-20T08:00:00.000Z',stoppedAt:'2026-07-20T10:00:00.000Z'},reason:'Prüfen'}),422,'after_departure');
});

it('T106: invalid correction and adjudication intervals are 422, never a retryable 503',async()=>{
  const origin=await start({timeReview:{...unavailableOfflineDependencies().timeReview,
    async correctTimeRecord(){return {status:'invalid_interval'};},
    async adjudicateReviewItems(){return {status:'invalid_interval'};}}});
  const interval={startedAt:'2026-07-20T08:00:00.000Z',stoppedAt:'2026-07-21T08:01:00.000Z'};
  await expectError(await post(origin,'/v1/administration/time-records/correct',{
    expectedMembershipId:ids.membership,commandId:ids.command,timeRecordId:ids.record,
    expectedBaseRowVersion:1,expectedRevisionNumber:0,...interval,reason:'Beleg geprüft'}),422,'invalid_interval');
  await expectError(await post(origin,'/v1/administration/review-items/adjudicate',{
    expectedMembershipId:ids.membership,commandId:ids.command,reviewItemIds:[ids.reviewItem],
    resolution:{type:'create_recovered_time_record',...interval},reason:'Beleg geprüft'}),422,'invalid_interval');
});

it.each([null,'',' \t\u200b'])('T116 accepts optional correction reason %j and returns reason_required as a readable 422',async reason=>{
 const correctTimeRecord=vi.fn(async()=>({status:'reason_required' as const}));
 const origin=await start({timeReview:{...unavailableOfflineDependencies().timeReview,correctTimeRecord}});
 const request={expectedMembershipId:ids.membership,commandId:ids.command,timeRecordId:ids.record,
  expectedBaseRowVersion:1,expectedRevisionNumber:0,startedAt:'2026-07-20T08:00:00.000Z',stoppedAt:'2026-07-20T10:00:00.000Z',reason};
 await expectError(await post(origin,'/v1/administration/time-records/correct',request),422,'reason_required');
 expect(correctTimeRecord).toHaveBeenCalledWith(expect.objectContaining({request}),expect.objectContaining({deadlineEpochMilliseconds:expect.any(Number)}));
});

it.each(['manual','manual-break','direct','deferred'] as const)('T055c safely negotiates an unstored recovery block for %s',async route=>{
  const blocked=vi.fn(async()=>({status:'restore_review_required' as const}));
  const origin=await start({manualLifecycleIngestor:{ingestManual:blocked,ingestManualBreak:blocked},
    lifecycleIngestor:{ingest:blocked},deferredLifecycleIngestor:{ingestDeferred:blocked}});
  const path=route==='direct'?'/v1/lifecycle-events':`/v1/lifecycle-events/${route}`;
  const workEvent=route==='manual-break'?{id:ids.command,subject:{type:'break'}}:route==='manual'?{id:ids.command,target:{targetType:'customer',targetId:ids.customer}}:
    {id:ids.command,assignmentId:ids.reviewItem,nfcTagId:ids.installation,target:{targetType:'customer',targetId:ids.customer},occurredAt:'2026-07-20T08:00:00.000Z'};
  const body={...(route==='direct'||route==='deferred'?{organizationId:ids.customer}:{expectedMembershipId:ids.membership}),workEvent,receipt:{id:ids.record,attemptNumber:1}};
  for(const accept of ['application/json',RECOVERY_LIFECYCLE_ACCEPT]){
    const response=await post(origin,path,body,{accept,...(route==='direct'||route==='deferred'?{'x-taptime-expected-membership-id':ids.membership}:{})});
    expect(response.status).toBe(accept===RECOVERY_LIFECYCLE_ACCEPT?202:503);
    expect(await response.json()).toEqual(accept===RECOVERY_LIFECYCLE_ACCEPT?{version:'lifecycle-recovery.v1',status:'restore_review_required',evidenceStored:false}:{error:{code:'service_unavailable'}});
    expect(response.headers.get('vary')).toBe('Accept');
  }
  expect(blocked).toHaveBeenCalledTimes(2);
});
it('T055c exposes new review data only through v5 and protects resolution input',async()=>{
  const item={reviewItemId:ids.reviewItem,source:'restore_recovery' as const,employeeUserId:ids.employeeUser,employeeMembershipId:ids.employeeMembership,
    employeeDisplayName:'Person',targetType:'break' as const,targetId:null,targetDisplayName:'Pause',triggerType:'manual' as const,
    occurredAt:'2026-07-20T08:00:00.000Z',recordedAt:'2026-07-21T08:00:00.000Z',reviewReason:'origin_lost',deviceSequence:1,predecessorBlocked:false,
    restoreReference:{operationId:ids.installation,activatedAt:'2026-07-21T07:00:00.000Z'},recovery:{evidenceDigest:'a'.repeat(64),deviceId:'b'.repeat(64),localState:'pending' as const,state:'open' as const,closedAt:null,closureReason:null,serverContext:null}};
  const queryReviewItemsV5=vi.fn(async()=>({status:'ready' as const,value:{items:[item],nextCursor:null}}));
  const resolveRestoreReview=vi.fn(async()=>({status:'committed' as const,value:{evidenceId:ids.reviewItem,resolution:'no_time_record_change' as const,timeRecordId:null,revisionNumber:null,idempotentRetry:false}}));
  const origin=await start({timeReview:{...unavailableOfflineDependencies().timeReview,queryReviewItemsV5,resolveRestoreReview}});
  const response=await post(origin,'/v5/administration/review-items/query',{expectedMembershipId:ids.membership,cursor:null,limit:20});
  expect(response.status).toBe(200);const value=await response.json();expect(parseReviewItemQueryResponseV5(value)?.items).toEqual([item]);expect(parseReviewItemQueryResponseV4(value)).toBeNull();
  const request={expectedMembershipId:ids.membership,commandId:ids.command,evidenceId:ids.reviewItem,expectedEvidenceDigest:'a'.repeat(64),resolution:{type:'no_time_record_change'},reason:'Mit Person geklärt'};
  expect((await post(origin,'/v1/administration/restore-reviews/resolve',{...request,reason:''})).status).toBe(400);
  expect(resolveRestoreReview).not.toHaveBeenCalled();
  expect((await post(origin,'/v1/administration/restore-reviews/resolve',request)).status).toBe(200);
  resolveRestoreReview.mockResolvedValueOnce({status:'conflict'} as never);
  expect((await post(origin,'/v1/administration/restore-reviews/resolve',request)).status).toBe(409);
});

it('T147a forwards target corrections and self history only through their closed HTTP contracts',async()=>{
  const correctTimeRecord=vi.fn(async()=>({status:'outside_window' as const}));
  const querySelfTimeChanges=vi.fn(async()=>({status:'ready' as const,value:{changes:[],nextCursor:null}}));
  const origin=await start({timeReview:{...unavailableOfflineDependencies().timeReview,correctTimeRecord,querySelfTimeChanges}});
  const change={expectedMembershipId:ids.membership,commandId:ids.command,timeRecordId:ids.record,
    expectedBaseRowVersion:2,expectedRevisionNumber:0,startedAt:'2026-07-20T08:00:00.000Z',stoppedAt:'2026-07-20T10:00:00.000Z',
    reason:null,targetType:'customer',targetId:ids.customer,workMode:'online'};
  await expectError(await post(origin,'/v3/administration/time-records/correct',change),422,'outside_window');
  expect(correctTimeRecord).toHaveBeenCalledWith(expect.objectContaining({request:change,includeTarget:true}),expect.anything());
  await expectError(await post(origin,'/v2/administration/time-records/correct',change),400,'invalid_request');
  const query={expectedMembershipId:ids.membership,month:'2026-07',cursor:null};
  expect(await (await post(origin,'/v1/administration/self-time-changes/query',query)).json()).toEqual({status:'ready',changes:[],nextCursor:null});
  await expectError(await post(origin,'/v1/administration/self-time-changes/query',{...query,role:'administrator'}),400,'invalid_request');
  expect(querySelfTimeChanges).toHaveBeenCalledOnce();
});

it('T152 separates preview and closure, rejects forged fields, malformed months and paged writes',async()=>{
  const page={month:'2026-03',closedThrough:null,closed:null,eligible:true,overlaps:[],blockers:[],changes:[],nextCursor:null};
  const monthClose=vi.fn(async()=>({status:'ready' as const,value:page}));
  const origin=await start({timeReview:{...unavailableOfflineDependencies().timeReview,monthClose}});
  const request={expectedMembershipId:ids.membership,month:page.month,cursor:null};
  const path='/v1/administration/month-close';
  for(const close of [false,true]) {
    const endpoint=close?path:path+'/query';
    expect(await (await post(origin,endpoint,request)).json()).toEqual({status:'ready',...page});
    expect(monthClose).toHaveBeenLastCalledWith(expect.objectContaining({request}),close,expect.anything());
    for(const input of [{role:'administrator'},{organizationId:ids.customer},{month:'2026-13'},{month:'2026-03-01'}])
      await expectError(await post(origin,endpoint,{...request,...input}),400,'invalid_request');
  }
  await expectError(await post(origin,path,{...request,cursor:{at:'2026-07-01T10:00:00.000000Z',id:ids.record}}),400,'invalid_request');
  expect(monthClose).toHaveBeenCalledTimes(2);
  monthClose.mockResolvedValueOnce({status:'authority_rejected'} as never);
  await expectError(await post(origin,path,request),403,'forbidden');
});
