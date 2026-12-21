import {
  request as httpRequest,
  type IncomingHttpHeaders,
  type Server,
} from 'node:http';
import { SupabaseJwtAccessTokenVerifier } from '@taptime/backend-identity';
import { AdminWriteSessionCoordinator } from '@taptime/backend-administration';
import {
  InjectedB6Failure,
  ServerCanonicalLifecycleIngestionCoordinator,
  type LifecycleArchiveDurabilityPort,
} from '@taptime/backend-lifecycle';
import { TenantReadSessionCoordinator } from '@taptime/backend-read-model';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SetupTestCard, config as fixtureKeys, uid as fixtureUid } from '../../backend-schema/tests/support/SetupTestCard.js';
import { B3_SCHEMA, loadMigrations, migrate } from '@taptime/backend-schema';
import {
  CustomerId,
  NfcAssignmentId,
  NfcTagId,
  OrganizationId,
  TimeEntryId,
  WorkEventId,
  createTimestamp,
  customerAssignmentTarget,
} from '@taptime/core';
import { RequestRateLimiter, REQUEST_RATE_LIMIT_POLICIES } from '../src/RequestRateLimiter.js';
import { createBackendHttpServer } from '../src/BackendHttpServer.js';
import { createBackendApiRuntime, type BackendApiRuntime } from '../src/runtime.js';
import type {
  BackendApiDependencies,
  BackendApiDiagnostic,
  DeferredLifecycleIngestor,
  LifecycleIngestor,
  ScanContextResolver,
  SessionAuthorityResolver,
} from '../src/types.js';
import {
  accessToken,
  closeServer,
  listen,
  startSyntheticJwks,
  type SyntheticJwksInfrastructure,
} from './fixtures.js';
import {
  C2_ADMINISTRATION_RUNTIME_LOGIN,
  C2_LIFECYCLE_RUNTIME_LOGIN,
  C2_READ_MODEL_RUNTIME_LOGIN,
  C2_RUNTIME_ROLE_GRAPH,
  C2_SESSION_RUNTIME_LOGIN,
  C3E2_REASSIGNMENT_RUNTIME_LOGIN,
  OFFLINE_EVENT_RUNTIME_LOGIN,
  OFFLINE_LEASE_RUNTIME_LOGIN,
  OFFLINE_RECONCILIATION_RUNTIME_LOGIN,
  ids,
  parentRoles,
  postgresErrorCode,
  resetAndSeedC2,
  resetMigrateAndPrepareC2,
  runtimeConnectionString,
} from './C2fixtures.js';
import { unavailableOfflineDependencies } from './offlineTestDependencies.js';

const installerConnectionString = process.env.C2_DATABASE_URL
  ?? 'postgresql://timbartz@127.0.0.1:5432/taptime_c2';
const archivedLifecycleDurability: LifecycleArchiveDurabilityPort = {
  async requireOffsiteArchive() {
    return { requiredWalFile: '000000010000000000000000', offsiteArchived: true };
  },
};
const passwords = {
  session: process.env.C2_SESSION_RUNTIME_PASSWORD ?? 'c2-session-local-synthetic-only',
  readModel: process.env.C2_READ_MODEL_RUNTIME_PASSWORD ?? 'c2-read-local-synthetic-only',
  lifecycle: process.env.C2_LIFECYCLE_RUNTIME_PASSWORD ?? 'c2-lifecycle-local-synthetic-only',
  administration: process.env.C2_ADMINISTRATION_RUNTIME_PASSWORD
    ?? 'c2-administration-local-synthetic-only',
  reassignment: process.env.C3E2_REASSIGNMENT_RUNTIME_PASSWORD
    ?? 'c3e2-reassignment-local-synthetic-only',
  offlineLease: 'offline-lease-local-synthetic-only',
  offlineEvent: 'offline-event-local-synthetic-only',
  offlineReconciliation: 'offline-reconciliation-local-synthetic-only',
} as const;
const connectionStrings = {
  session: process.env.C2_SESSION_DATABASE_URL ?? runtimeConnectionString(
    installerConnectionString,
    C2_SESSION_RUNTIME_LOGIN,
    passwords.session,
  ),
  readModel: process.env.C2_READ_MODEL_DATABASE_URL ?? runtimeConnectionString(
    installerConnectionString,
    C2_READ_MODEL_RUNTIME_LOGIN,
    passwords.readModel,
  ),
  lifecycle: process.env.C2_LIFECYCLE_DATABASE_URL ?? runtimeConnectionString(
    installerConnectionString,
    C2_LIFECYCLE_RUNTIME_LOGIN,
    passwords.lifecycle,
  ),
  administration: process.env.C2_ADMINISTRATION_DATABASE_URL ?? runtimeConnectionString(
    installerConnectionString,
    C2_ADMINISTRATION_RUNTIME_LOGIN,
    passwords.administration,
  ),
  employeeInvitation: runtimeConnectionString(
    installerConnectionString,
    'taptime_c3e1_invitation_runtime',
    'c3e1-invitation-local-synthetic-only',
  ),
  employeeEnrollment: runtimeConnectionString(
    installerConnectionString,
    'taptime_c3e1_enrollment_runtime',
    'c3e1-enrollment-local-synthetic-only',
  ),
  reassignment: runtimeConnectionString(
    installerConnectionString,
    C3E2_REASSIGNMENT_RUNTIME_LOGIN,
    passwords.reassignment,
  ),
  offlineLease: runtimeConnectionString(
    installerConnectionString,
    OFFLINE_LEASE_RUNTIME_LOGIN,
    passwords.offlineLease,
  ),
  offlineEvent: runtimeConnectionString(
    installerConnectionString,
    OFFLINE_EVENT_RUNTIME_LOGIN,
    passwords.offlineEvent,
  ),
  offlineReconciliation: runtimeConnectionString(
    installerConnectionString,
    OFFLINE_RECONCILIATION_RUNTIME_LOGIN,
    passwords.offlineReconciliation,
  ),
  timeEntryExport: runtimeConnectionString(
    installerConnectionString,
    'taptime_time_export_runtime',
    'time-export-local-synthetic-only',
  ),
  timeReviewRead: runtimeConnectionString(
    installerConnectionString,
    'taptime_time_review_read_runtime',
    'time-review-read-local-synthetic-only',
  ),
  timeReviewWrite: runtimeConnectionString(
    installerConnectionString,
    'taptime_time_review_write_runtime',
    'time-review-write-local-synthetic-only',
  ),
} as const;

const installerPool = new Pool({ connectionString: installerConnectionString, max: 8 });
const diagnostics: BackendApiDiagnostic[] = [];
let jwks: SyntheticJwksInfrastructure;
let runtime: BackendApiRuntime;
let apiOrigin: string;
// Tests share a server and loopback address, but each test has its own rate-limit window.
let rateLimitTime = Date.now();

interface HttpResult {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly text: string;
}

beforeAll(async () => {
  expectRuntimeUsername(connectionStrings.session, C2_SESSION_RUNTIME_LOGIN);
  expectRuntimeUsername(connectionStrings.readModel, C2_READ_MODEL_RUNTIME_LOGIN);
  expectRuntimeUsername(connectionStrings.lifecycle, C2_LIFECYCLE_RUNTIME_LOGIN);
  expectRuntimeUsername(connectionStrings.administration, C2_ADMINISTRATION_RUNTIME_LOGIN);
  expectRuntimeUsername(connectionStrings.reassignment, C3E2_REASSIGNMENT_RUNTIME_LOGIN);
  expectRuntimeUsername(connectionStrings.offlineLease, OFFLINE_LEASE_RUNTIME_LOGIN);
  expectRuntimeUsername(connectionStrings.offlineEvent, OFFLINE_EVENT_RUNTIME_LOGIN);
  expectRuntimeUsername(
    connectionStrings.offlineReconciliation,
    OFFLINE_RECONCILIATION_RUNTIME_LOGIN,
  );
  jwks = await startSyntheticJwks();
  await resetMigrateAndPrepareC2(installerPool, passwords);
  await resetAndSeedC2(installerPool, jwks.issuerA);
  runtime = createBackendApiRuntime({
    sessionDatabaseUrl: connectionStrings.session,
    readModelDatabaseUrl: connectionStrings.readModel,
    lifecycleDatabaseUrl: connectionStrings.lifecycle,
    administrationDatabaseUrl: connectionStrings.administration,
    employeeInvitationDatabaseUrl: connectionStrings.employeeInvitation,
    employeeEnrollmentDatabaseUrl: connectionStrings.employeeEnrollment,
    reassignmentDatabaseUrl: connectionStrings.reassignment,
    offlineLeaseDatabaseUrl: connectionStrings.offlineLease,
    offlineEventDatabaseUrl: connectionStrings.offlineEvent,
    offlineReconciliationDatabaseUrl: connectionStrings.offlineReconciliation,
    timeEntryExportDatabaseUrl: connectionStrings.timeEntryExport,
    timeReviewReadDatabaseUrl: connectionStrings.timeReviewRead,
    timeReviewWriteDatabaseUrl: connectionStrings.timeReviewWrite,
    supabaseIssuer: jwks.issuerA,
  }, {
    rateLimitClock: () => rateLimitTime,
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    lifecycleArchiveDurability: archivedLifecycleDurability,
  });
  await listen(runtime.server);
  apiOrigin = serverOrigin(runtime.server);
}, 30_000);

// Keep event spacing deterministic while sending fresh online captures.
let captureAnchor: number;
const freshAt = (offsetMs=0) => new Date(captureAnchor+offsetMs).toISOString();
beforeEach(async () => {
  captureAnchor=Date.now()-60_000;
  rateLimitTime += 60_000;
  diagnostics.length = 0;
  await resetAndSeedC2(installerPool, jwks.issuerA);
});

afterAll(async () => {
  await runtime?.close();
  await installerPool.end();
  await closeServer(jwks?.server);
});

describe('C2 package, runtime composition, and least privilege', () => {
  it('uses every source migration and reruns the ledger cleanly', async () => {
    const expectedVersions = (await loadMigrations()).map(({ version }) => version);
    await expect(migrate(installerPool)).resolves.toEqual({
      applied: [],
      alreadyApplied: expectedVersions,
    });
  });

  it('normalizes eight distinct non-owner runtime logins with exact parent roles', async () => {
    for (const [login, roles] of Object.entries(C2_RUNTIME_ROLE_GRAPH)) {
      expect(await parentRoles(installerPool, login)).toEqual([...roles]);
      const result = await installerPool.query<{
        rolcanlogin: boolean;
        rolinherit: boolean;
        rolsuper: boolean;
        rolcreatedb: boolean;
        rolcreaterole: boolean;
        rolreplication: boolean;
        rolbypassrls: boolean;
        owned: string;
      }>(
        `SELECT runtime.rolcanlogin, runtime.rolinherit, runtime.rolsuper,
                runtime.rolcreatedb, runtime.rolcreaterole, runtime.rolreplication,
                runtime.rolbypassrls,
                (SELECT count(*)::text
                 FROM pg_catalog.pg_class AS relation
                 JOIN pg_catalog.pg_namespace AS namespace
                   ON namespace.oid = relation.relnamespace
                 WHERE namespace.nspname = $2 AND relation.relowner = runtime.oid) AS owned
         FROM pg_catalog.pg_roles AS runtime
         WHERE runtime.rolname = $1`,
        [login, B3_SCHEMA],
      );
      expect(result.rows).toEqual([{
        rolcanlogin: true,
        rolinherit: false,
        rolsuper: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolreplication: false,
        rolbypassrls: false,
        owned: '0',
      }]);
    }
  });

  it.each([
    ['session', connectionStrings.session],
    ['read model', connectionStrings.readModel],
    ['lifecycle', connectionStrings.lifecycle],
    ['administration', connectionStrings.administration],
  ])('%s login has no direct table access and cannot perform DDL', async (_name, url) => {
    const pool = new Pool({ connectionString: url, max: 1 });
    try {
      expect(await postgresErrorCode(pool.query(
        `SELECT * FROM ${B3_SCHEMA}.organizations LIMIT 1`,
      ))).toBe('42501');
      expect(await postgresErrorCode(pool.query(
        `CREATE TABLE ${B3_SCHEMA}.c2_forbidden (id int)`,
      ))).toBe('42501');
    } finally {
      await pool.end();
    }
  });

  it('prevents every runtime login from selecting another capability role', async () => {
    const attempts = [
      [connectionStrings.session, ['taptime_employee', 'taptime_server_lifecycle']],
      [connectionStrings.readModel, ['taptime_server_lifecycle']],
      [connectionStrings.lifecycle, ['taptime_employee', 'taptime_administrator']],
      [connectionStrings.administration, ['taptime_employee', 'taptime_administrator', 'taptime_server_lifecycle']],
    ] as const;
    for (const [url, roles] of attempts) {
      const pool = new Pool({ connectionString: url, max: 1 });
      try {
        for (const role of roles) {
          expect(await postgresErrorCode(pool.query(`SET ROLE ${role}`))).toBe('42501');
        }
      } finally {
        await pool.end();
      }
    }
  });

  it('returns 403 instead of 503 when a Location Manager reaches administrator-only paths',
    async () => {
      await installerPool.query(
        `UPDATE ${B3_SCHEMA}.memberships
         SET role = 'standortleitung', row_version = row_version + 1
         WHERE organization_id = $1 AND id = $2`,
        [ids.organizationA, ids.membershipA],
      );
      const managerToken = await token(ids.subjectA);

      const administration = await postProduct(
        '/v1/administration/customers',
        managerToken,
        {
          expectedMembershipId: ids.membershipA,
          commandId: '13000000-0000-4000-8000-000000000015',
          displayName: 'Unzulässige Anlage',
        },
      );
      expectGenericError(administration, 403, 'forbidden');

      const reassignment = await postProduct(
        '/v1/administration/nfc-tags/reassign',
        managerToken,
        {
          expectedMembershipId: ids.membershipA,
          commandId: '13000000-0000-4000-8000-000000000016',
          nfcTagId: ids.tagA,
          expectedActiveAssignmentId: ids.assignmentA,
          targetCustomerId: ids.otherCustomerA,
        },
      );
      expectGenericError(reassignment, 403, 'forbidden');
      expect(diagnostics).toEqual([]);
    });

  it.each([
    ['not absolute', 'not-a-url'],
    ['non PostgreSQL', 'https://runtime.example.invalid/database'],
    ['missing host', 'postgresql:///database'],
    ['missing login', 'postgresql://127.0.0.1/database'],
  ])('rejects a %s runtime database URL before startup', (_label, invalidUrl) => {
    expect(() => createBackendApiRuntime({
      sessionDatabaseUrl: invalidUrl,
      readModelDatabaseUrl: connectionStrings.readModel,
      lifecycleDatabaseUrl: connectionStrings.lifecycle,
      administrationDatabaseUrl: connectionStrings.administration,
      employeeInvitationDatabaseUrl: connectionStrings.employeeInvitation,
      employeeEnrollmentDatabaseUrl: connectionStrings.employeeEnrollment,
      reassignmentDatabaseUrl: connectionStrings.reassignment,
      offlineLeaseDatabaseUrl: connectionStrings.offlineLease,
      offlineEventDatabaseUrl: connectionStrings.offlineEvent,
      offlineReconciliationDatabaseUrl: connectionStrings.offlineReconciliation,
      timeEntryExportDatabaseUrl: connectionStrings.timeEntryExport,
      timeReviewReadDatabaseUrl: connectionStrings.timeReviewRead,
      timeReviewWriteDatabaseUrl: connectionStrings.timeReviewWrite,
      supabaseIssuer: 'https://synthetic.supabase.co/auth/v1',
    })).toThrow(/database URL|runtime login/);
  });

  it('rejects duplicate configured database usernames including encoded aliases', () => {
    const encodedAlias = connectionStrings.session.replace(
      `//${C2_SESSION_RUNTIME_LOGIN}:`,
      `//%74${C2_SESSION_RUNTIME_LOGIN.slice(1)}:`,
    );
    expect(() => createBackendApiRuntime({
      sessionDatabaseUrl: connectionStrings.session,
      readModelDatabaseUrl: encodedAlias,
      lifecycleDatabaseUrl: connectionStrings.lifecycle,
      administrationDatabaseUrl: connectionStrings.administration,
      employeeInvitationDatabaseUrl: connectionStrings.employeeInvitation,
      employeeEnrollmentDatabaseUrl: connectionStrings.employeeEnrollment,
      reassignmentDatabaseUrl: connectionStrings.reassignment,
      offlineLeaseDatabaseUrl: connectionStrings.offlineLease,
      offlineEventDatabaseUrl: connectionStrings.offlineEvent,
      offlineReconciliationDatabaseUrl: connectionStrings.offlineReconciliation,
      timeEntryExportDatabaseUrl: connectionStrings.timeEntryExport,
      timeReviewReadDatabaseUrl: connectionStrings.timeReviewRead,
      timeReviewWriteDatabaseUrl: connectionStrings.timeReviewWrite,
      supabaseIssuer: 'https://synthetic.supabase.co/auth/v1',
    })).toThrow('Backend API database runtime login names must be distinct');
  });

  it.each([
    ['runtime-login override', `user=${C2_SESSION_RUNTIME_LOGIN}`],
    ['database-host override', 'host=attacker.example.invalid'],
    ['deadline override', 'statement_timeout=0'],
    ['startup role option', 'options=-c%20role%3Dtaptime_server_lifecycle'],
  ])('rejects a PostgreSQL URL %s before creating any pool', (_label, query) => {
    const overridden = new URL(connectionStrings.readModel);
    overridden.search = query;
    expect(() => createBackendApiRuntime({
      sessionDatabaseUrl: connectionStrings.session,
      readModelDatabaseUrl: overridden.href,
      lifecycleDatabaseUrl: connectionStrings.lifecycle,
      administrationDatabaseUrl: connectionStrings.administration,
      employeeInvitationDatabaseUrl: connectionStrings.employeeInvitation,
      employeeEnrollmentDatabaseUrl: connectionStrings.employeeEnrollment,
      reassignmentDatabaseUrl: connectionStrings.reassignment,
      offlineLeaseDatabaseUrl: connectionStrings.offlineLease,
      offlineEventDatabaseUrl: connectionStrings.offlineEvent,
      offlineReconciliationDatabaseUrl: connectionStrings.offlineReconciliation,
      timeEntryExportDatabaseUrl: connectionStrings.timeEntryExport,
      timeReviewReadDatabaseUrl: connectionStrings.timeReviewRead,
      timeReviewWriteDatabaseUrl: connectionStrings.timeReviewWrite,
      supabaseIssuer: 'https://synthetic.supabase.co/auth/v1',
    })).toThrow('Backend API database URL contains an unsupported connection parameter');
  });

  it('cleans the C2 read-model role and transaction-local actor context after commit and rollback',
    async () => {
      const pool = new Pool({ connectionString: connectionStrings.readModel, max: 1 });
      const coordinator = new TenantReadSessionCoordinator(pool, createC2Verifier());
      const command = {
        accessToken: await token(ids.subjectA),
        requestedOrganizationId: OrganizationId(ids.organizationA),
      };
      try {
        await expect(coordinator.run(
          command,
          (repositories) => repositories.customer.findById(CustomerId(ids.customerA)),
        )).resolves.toMatchObject({ status: 'accepted' });
        await expectCleanPooledConnection(pool, C2_READ_MODEL_RUNTIME_LOGIN);

        await expect(coordinator.run(command, async () => {
          throw new Error('synthetic C2 read rollback');
        })).rejects.toThrow('synthetic C2 read rollback');
        await expectCleanPooledConnection(pool, C2_READ_MODEL_RUNTIME_LOGIN);
      } finally {
        await pool.end();
      }
    });

  it('cleans the C2 lifecycle role and every transaction-local context after rollback and commit',
    async () => {
      const pool = new Pool({ connectionString: connectionStrings.lifecycle, max: 1 });
      const coordinator = new ServerCanonicalLifecycleIngestionCoordinator(
        pool,
        createC2Verifier(),
        archivedLifecycleDurability,
      );
      const command = {
        accessToken: await token(ids.subjectA),
        requestedOrganizationId: OrganizationId(ids.organizationA),
        workEvent: {
          id: WorkEventId(uuid('5', 901)),
          assignmentId: NfcAssignmentId(ids.assignmentA),
          nfcTagId: NfcTagId(ids.tagA),
          target: customerAssignmentTarget(CustomerId(ids.customerA)),
          occurredAt: createTimestamp(freshAt(0)),
        },
        receipt: { id: uuid('6', 901), attemptNumber: 1 },
      };
      try {
        await expect(coordinator.ingest(command, undefined, { failAfter: 'work_event' }))
          .rejects.toBeInstanceOf(InjectedB6Failure);
        await expectCleanPooledConnection(pool, C2_LIFECYCLE_RUNTIME_LOGIN);

        await expect(coordinator.ingest(command)).resolves.toMatchObject({
          status: 'synchronized',
          idempotentRetry: false,
        });
        await expectCleanPooledConnection(pool, C2_LIFECYCLE_RUNTIME_LOGIN);
      } finally {
        await pool.end();
      }
    });
});

describe('exact routes, HTTP hardening, and disclosure-safe errors', () => {
  it('preserves the exact C1 employee session response on the product server', async () => {
    const response = await getSession(await token(ids.subjectA));
    expect(response.status).toBe(200);
    expect(JSON.parse(response.text)).toEqual({
      userId: ids.userA,
      membershipId: ids.membershipA,
      organizationId: ids.organizationA,
      role: 'employee',
    });
    expectSafeHeaders(response);
  });

  it('survives an idle runtime database connection failure', async () => {
    expect((await getSession(await token(ids.subjectA))).status).toBe(200);

    const terminated = await installerPool.query<{ terminated: boolean }>(
      `SELECT pg_catalog.pg_terminate_backend(activity.pid) AS terminated
       FROM pg_catalog.pg_stat_activity AS activity
       WHERE activity.usename = $1
         AND activity.pid <> pg_catalog.pg_backend_pid()`,
      [C2_SESSION_RUNTIME_LOGIN],
    );
    expect(terminated.rows.some(({ terminated: stopped }) => stopped)).toBe(true);
    await new Promise<void>((resolve) => setTimeout(resolve, 100));

    expect((await getSession(await token(ids.subjectA))).status).toBe(200);
    expect(diagnostics).toEqual([]);
  });

  it.each([
    ['POST', '/v1/session', 405, 'GET'],
    ['GET', '/v1/scan-context/resolve', 405, 'POST'],
    ['GET', '/v1/lifecycle-events', 405, 'POST'],
    ['GET', '/v1/lifecycle-events/deferred', 405, 'POST'],
    ['GET', '/v1/session/', 404, undefined],
    ['GET', '/v1/session?x=1', 404, undefined],
    ['POST', '/v1/scan-context/resolve/', 404, undefined],
    ['POST', '/v1/lifecycle-event', 404, undefined],
    ['POST', '/v1/lifecycle-events/deferred/', 404, undefined],
    ['GET', '/v1/anything-else', 404, undefined],
  ])('rejects non-contract request %s %s', async (method, path, status, allow) => {
    const response = await rawRequest(apiOrigin, { method, path });
    expect(response.status).toBe(status);
    expect(JSON.parse(response.text)).toEqual({
      error: { code: status === 405 ? 'method_not_allowed' : 'not_found' },
    });
    expect(response.headers.allow).toBe(allow);
  });

  it.each([
    ['missing', undefined],
    ['malformed', 'Basic abc.def.ghi'],
    ['whitespace', 'Bearer abc.def.ghi trailing'],
    ['non JWT', 'Bearer opaque'],
  ])('rejects %s authorization identically', async (_label, authorization) => {
    const response = await rawRequest(apiOrigin, {
      method: 'POST',
      path: '/v1/scan-context/resolve',
      headers: {
        'content-type': 'application/json',
        ...(authorization === undefined ? {} : { authorization }),
      },
      body: JSON.stringify(scanBody('b6-a')),
    });
    expectGenericError(response, 401, 'unauthorized');
  });

  it('rejects duplicate Authorization fields before invoking a capability', async () => {
    const validToken = await token(ids.subjectA);
    const response = await rawRequest(apiOrigin, {
      method: 'POST',
      path: '/v1/scan-context/resolve',
      rawHeaders: [
        'Authorization', `Bearer ${validToken}`,
        'Authorization', `Bearer ${validToken}`,
        'Content-Type', 'application/json',
        'Content-Length', String(Buffer.byteLength(JSON.stringify(scanBody('b6-a')))),
      ],
      body: JSON.stringify(scanBody('b6-a')),
    });
    expectGenericError(response, 401, 'unauthorized');
  });

  it.each([
    ['missing content type', {}, 400],
    ['content type parameter', { 'content-type': 'application/json; charset=utf-8' }, 400],
    ['non JSON', { 'content-type': 'text/plain' }, 400],
    ['content encoding', { 'content-type': 'application/json', 'content-encoding': 'gzip' }, 400],
    ['cookie', { 'content-type': 'application/json', cookie: 'session=forbidden' }, 400],
  ])('rejects %s', async (_label, headers, status) => {
    const response = await rawRequest(apiOrigin, {
      method: 'POST',
      path: '/v1/scan-context/resolve',
      headers: {
        authorization: `Bearer ${await token(ids.subjectA)}`,
        ...headers,
      },
      body: JSON.stringify(scanBody('b6-a')),
    });
    expectGenericError(response, status, 'invalid_request');
  });

  it.each([
    ['malformed JSON', '{'],
    ['array JSON', '[]'],
    ['scalar JSON', 'true'],
    ['empty body', ''],
  ])('rejects %s without a capability call', async (_label, body) => {
    expectGenericError(await postRaw('/v1/scan-context/resolve', await token(ids.subjectA), body),
      400, 'invalid_request');
  });

  it('rejects a declared body above 16 KiB without reading it', async () => {
    const response = await rawRequest(apiOrigin, {
      method: 'POST',
      path: '/v1/scan-context/resolve',
      headers: {
        authorization: `Bearer ${await token(ids.subjectA)}`,
        'content-type': 'application/json',
        'content-length': String(16 * 1_024 + 1),
      },
    });
    expectGenericError(response, 400, 'invalid_request');
  });

  it('accepts a bounded chunked JSON request', async () => {
    const body = JSON.stringify(scanBody('b6-a'));
    const response = await rawRequest(apiOrigin, {
      method: 'POST',
      path: '/v1/scan-context/resolve',
      headers: {
        authorization: `Bearer ${await token(ids.subjectA)}`,
        'content-type': 'application/json',
      },
      body,
    });
    expect(response.status).toBe(200);
  });

  it('does not invoke a capability for an aborted chunked body', async () => {
    let calls = 0;
    const server = createBackendHttpServer(testDependencies({
      scanContextResolver: {
        async resolve() {
          calls += 1;
          return { status: 'not_resolved' };
        },
      },
    }));
    await listen(server);
    try {
      const origin = new URL(serverOrigin(server));
      const request = httpRequest({
        hostname: origin.hostname,
        port: origin.port,
        path: '/v1/scan-context/resolve',
        method: 'POST',
        headers: {
          authorization: 'Bearer abc.def.ghi',
          'content-type': 'application/json',
          'transfer-encoding': 'chunked',
        },
      });
      request.on('error', () => undefined);
      request.write('{"organizationId":');
      request.destroy();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(calls).toBe(0);
    } finally {
      await closeServer(server);
    }
  });

  it.each(['scan_context', 'lifecycle'] as const)(
    'maps a thrown %s infrastructure failure to 503 with only fixed diagnostics',
    async (capability) => {
      const safeDiagnostics: BackendApiDiagnostic[] = [];
      const secret = `secret-${capability}`;
      const server = createBackendHttpServer(testDependencies(
        capability === 'scan_context'
          ? { scanContextResolver: throwingScanResolver(secret) }
          : { lifecycleIngestor: throwingLifecycleIngestor(secret) },
      ), { onDiagnostic: (diagnostic) => safeDiagnostics.push(diagnostic) });
      await listen(server);
      try {
        const path = capability === 'scan_context'
          ? '/v1/scan-context/resolve'
          : '/v1/lifecycle-events';
        const body = capability === 'scan_context'
          ? scanBody('opaque-secret-payload')
          : lifecycleBody({ event: 900, receipt: 900 });
        const response = await postJson(serverOrigin(server), path, 'abc.def.ghi', body);
        expectGenericError(response, 503, 'service_unavailable');
        const serialized = JSON.stringify({ response, safeDiagnostics });
        expect(serialized).not.toContain(secret);
        expect(safeDiagnostics).toEqual([{
          code: capability === 'scan_context'
            ? 'scan_context_resolution_failed'
            : 'lifecycle_ingestion_failed',
          route: capability,
          correlationId: response.headers['x-request-id'],
        }]);
      } finally {
        await closeServer(server);
      }
    },
  );

  it('keeps both v1 acknowledgement shapes unavailable until durability succeeds', async () => {
    let canonicalCalls = 0;
    let deferredCalls = 0;
    const timeEntryId = '70000000-0000-4000-8000-000000000906';
    const server = createBackendHttpServer(testDependencies({
      lifecycleIngestor: {
        async ingest(command) {
          canonicalCalls += 1;
          if (canonicalCalls === 1) throw new Error('archive pending');
          const brandedTimeEntryId = TimeEntryId(timeEntryId);
          return {
            status: 'synchronized',
            idempotentRetry: true,
            decision: { status: 'time_entry_started', timeEntryId: brandedTimeEntryId },
            workEventId: command.workEvent.id,
            receiptId: command.receipt.id,
            serverTimeEntryId: brandedTimeEntryId,
          };
        },
      },
      deferredLifecycleIngestor: {
        async ingestDeferred(command) {
          deferredCalls += 1;
          if (deferredCalls === 1) throw new Error('archive pending');
          return {
            status: 'deferred',
            evidenceStored: true,
            idempotentRetry: true,
            workEventId: command.workEvent.id,
            receiptId: command.receipt.id,
          };
        },
      },
    }));
    await listen(server);
    const origin = serverOrigin(server);
    const canonicalBody = lifecycleBody({ event: 906, receipt: 906 });
    const deferredBody = lifecycleBody({ event: 907, receipt: 907 });
    try {
      expectGenericError(
        await postJson(origin, '/v1/lifecycle-events', 'abc.def.ghi', canonicalBody),
        503,
        'service_unavailable',
      );
      const canonical = await postJson(
        origin,
        '/v1/lifecycle-events',
        'abc.def.ghi',
        canonicalBody,
      );
      expect(canonical.status).toBe(200);
      expect(JSON.parse(canonical.text)).toEqual({
        status: 'synchronized',
        idempotentRetry: true,
        decision: { status: 'time_entry_started', timeEntryId },
        workEventId: canonicalBody.workEvent.id,
        receiptId: canonicalBody.receipt.id,
        serverTimeEntryId: timeEntryId,
      });

      const postDeferred = () => rawRequest(origin, {
        method: 'POST',
        path: '/v1/lifecycle-events/deferred',
        headers: {
          authorization: 'Bearer abc.def.ghi',
          'content-type': 'application/json',
          'x-taptime-expected-membership-id': ids.membershipA,
        },
        body: JSON.stringify(deferredBody),
      });
      expectGenericError(await postDeferred(), 503, 'service_unavailable');
      const deferred = await postDeferred();
      expect(deferred.status).toBe(202);
      expect(JSON.parse(deferred.text)).toEqual({
        status: 'deferred',
        evidenceStored: true,
        idempotentRetry: true,
        workEventId: deferredBody.workEvent.id,
        receiptId: deferredBody.receipt.id,
      });
    } finally {
      await closeServer(server);
    }
  });

  it('bounds a stalled C2 capability and preserves generic diagnostics', async () => {
    const server = createBackendHttpServer(testDependencies({
      scanContextResolver: { resolve: async () => new Promise(() => undefined) },
    }), { operationTimeoutMilliseconds: 20 });
    await listen(server);
    try {
      expectGenericError(await postJson(
        serverOrigin(server),
        '/v1/scan-context/resolve',
        'abc.def.ghi',
        scanBody('b6-a'),
      ), 503, 'service_unavailable');
    } finally {
      await closeServer(server);
    }
  });
});

describe('C3C real administration runtime', () => {
  it('commits once after a lost HTTP response and replays the identical Customer command',
    async () => {
      const administrationPool = new Pool({
        connectionString: connectionStrings.administration,
        max: 1,
      });
      const coordinator = new AdminWriteSessionCoordinator(
        administrationPool,
        createC2Verifier(),
      );
      const writeReached = deferred<void>();
      const continueWrite = deferred<void>();
      const firstCommandCompleted = deferred<void>();
      let firstCommand = true;
      const administration: BackendApiDependencies['administration'] = {
        async createCustomer(command, controls) {
          if (!firstCommand) {
            return coordinator.createCustomer(command, controls);
          }
          firstCommand = false;
          try {
            return await coordinator.createCustomer(command, {
              ...controls,
              async afterWrite(stage) {
                if (stage === 'customer_and_audit') {
                  writeReached.resolve();
                  await continueWrite.promise;
                }
              },
            });
          } finally {
            firstCommandCompleted.resolve();
          }
        },
        async provisionNfcTag(command, controls) {
          return coordinator.provisionNfcTag(command, controls);
        },
        async readSetupProjection(command, controls) {
          return coordinator.readSetupProjection(command, controls);
        },
      };
      const server = createBackendHttpServer(testDependencies({ administration }));
      await listen(server);
      const origin = serverOrigin(server);
      const accessToken = await token(ids.subjectA2);
      const command = {
        expectedMembershipId: ids.membershipA2,
        commandId: '13000000-0000-4000-8000-000000000777',
        displayName: 'Lost Response Customer',
      };
      const serializedBody = JSON.stringify(command);
      try {
        const url = new URL('/v1/administration/customers', origin);
        const request = httpRequest({
          hostname: url.hostname,
          port: url.port,
          path: url.pathname,
          method: 'POST',
          headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(serializedBody)),
          },
        }, (response) => response.resume());
        request.on('error', () => undefined);
        const connectionClosed = new Promise<void>((resolve) => request.once('close', resolve));
        request.end(serializedBody);

        await writeReached.promise;
        request.destroy();
        await connectionClosed;
        continueWrite.resolve();
        await firstCommandCompleted.promise;

        const retry = await postJson(
          origin,
          '/v1/administration/customers',
          accessToken,
          command,
        );
        expect(retry.status).toBe(200);
        expect(JSON.parse(retry.text)).toMatchObject({
          status: 'succeeded',
          idempotentRetry: true,
          customer: {
            displayName: 'Lost Response Customer',
            active: true,
          },
        });
        const counts = await installerPool.query<{
          audits: number;
          customers: number;
          receipts: number;
        }>(
          `SELECT
             (SELECT count(*)::integer
              FROM taptime_server.customers
              WHERE display_name = 'Lost Response Customer') AS customers,
             (SELECT count(*)::integer
              FROM taptime_server.admin_setup_command_receipts
              WHERE command_id = $1) AS receipts,
             (SELECT count(*)::integer
              FROM taptime_server.audit_events
              WHERE correlation_id = $1::text
                AND event_type = 'CustomerCreated') AS audits`,
          [command.commandId],
        );
        expect(counts.rows[0]).toEqual({ customers: 1, receipts: 1, audits: 1 });
        await expectCleanPooledConnection(
          administrationPool,
          C2_ADMINISTRATION_RUNTIME_LOGIN,
        );
      } finally {
        continueWrite.resolve();
        await closeServer(server);
        await administrationPool.end();
      }
    });
});

describe('B5-backed scan-context route', () => {
  it('returns exactly the authorized Assignment, Tag, and target projection', async () => {
    const response = await postProduct(
      '/v1/scan-context/resolve',
      await token(ids.subjectA),
      scanBody('b6-a'),
    );
    expect(response.status).toBe(200);
    expect(JSON.parse(response.text)).toEqual({
      assignmentId: ids.assignmentA,
      nfcTagId: ids.tagA,
      target: { targetType: 'customer', targetId: ids.customerA },
    });
    expect(Object.keys(JSON.parse(response.text)).sort()).toEqual([
      'assignmentId', 'nfcTagId', 'target',
    ]);
    expect(response.text).not.toContain('Synthetic');
    expectSafeHeaders(response);
  });

  it('treats payload as opaque and case-sensitive without normalization', async () => {
    expectGenericError(await postProduct(
      '/v1/scan-context/resolve',
      await token(ids.subjectA),
      scanBody('B6-A'),
    ), 404, 'not_found');
    expectGenericError(await postProduct(
      '/v1/scan-context/resolve',
      await token(ids.subjectA),
      scanBody(' b6-a '),
    ), 404, 'not_found');
  });

  it.each([
    ['unknown', 'not-present'],
    ['inactive Assignment', 'b6-a-inactive'],
    ['inactive Customer', 'b6-a-inactive-customer'],
    ['foreign tenant', 'b6-b'],
  ])('collapses %s context to the same generic 404', async (_label, payload) => {
    expectGenericError(await postProduct(
      '/v1/scan-context/resolve',
      await token(ids.subjectA),
      scanBody(payload),
    ), 404, 'not_found');
  });

  it('enforces the 1,024-byte UTF-8 payload boundary', async () => {
    expectGenericError(await postProduct(
      '/v1/scan-context/resolve',
      await token(ids.subjectA),
      scanBody('ä'.repeat(512)),
    ), 404, 'not_found');
    expectGenericError(await postProduct(
      '/v1/scan-context/resolve',
      await token(ids.subjectA),
      scanBody('ä'.repeat(513)),
    ), 400, 'invalid_request');
  });

  it.each([
    ['top-level extra', { ...scanBody('b6-a'), role: 'administrator' }],
    ['missing payload', { organizationId: ids.organizationA }],
    ['array', [scanBody('b6-a')]],
    ['empty payload', scanBody('')],
    ['blank payload', scanBody('   ')],
  ])('rejects %s scan shape before B5', async (_label, body) => {
    expectGenericError(await postProduct(
      '/v1/scan-context/resolve',
      await token(ids.subjectA),
      body,
    ), 400, 'invalid_request');
  });

  it.each([
    ['requested Organization mismatch', ids.subjectA, ids.organizationB],
    ['unknown identity', ids.unknownSubject, ids.organizationA],
    ['revoked binding', ids.revokedBindingSubject, ids.organizationA],
    ['revoked Membership', ids.revokedMembershipSubject, ids.organizationA],
  ])('maps %s to generic 401', async (_label, subject, organizationId) => {
    expectGenericError(await postProduct(
      '/v1/scan-context/resolve',
      await token(subject),
      scanBody('b6-a', organizationId),
    ), 401, 'unauthorized');
  });
});

describe('B6-backed server-canonical lifecycle route', () => {
  it.each(['/v1/lifecycle-events','/v2/lifecycle-events'])('keeps old evidence on %s and acknowledges the exact retry',async path=>{
    const body=lifecycleBody({event:701,receipt:701,occurredAt:freshAt(-5*60_000)});
    const actor=await token(ids.subjectA);
    for(const idempotentRetry of [false,true]) {
      const result=await postProduct(path,actor,body);
      expect(result.status).toBe(202);
      expect(JSON.parse(result.text)).toEqual({status:'deferred',evidenceStored:true,idempotentRetry,
        workEventId:body.workEvent.id,receiptId:body.receipt.id});
    }
    const proof=await installerPool.query(`SELECT a.payload->>'reason' AS reason,d.work_event_id FROM taptime_server.audit_events a
      LEFT JOIN taptime_server.canonical_decisions d USING(organization_id,work_event_id)
      WHERE a.event_type='LifecycleDeferred' AND a.work_event_id=$1`,[body.workEvent.id]);
    expect(proof.rows).toEqual([{reason:'automatic_window_elapsed',work_event_id:null}]);
  });

  it('keeps an old queued v1 receipt after closing and names the reason in the current review reader',async()=>{
    const c=await installerPool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.organization_id',$1,true),set_config('app.user_id',user_id::text,true),
        set_config('app.membership_id',id::text,true),set_config('app.membership_role',role,true)
        FROM taptime_server.memberships WHERE id=$2`,[ids.organizationA,ids.membershipA2]);
      await c.query('SET LOCAL ROLE taptime_time_review_writer');
      expect((await c.query("SELECT taptime_server.close_month_v1('2026-09-01') AS result")).rows[0].result.closed).toBeTruthy();
      await c.query('COMMIT');
      const body=lifecycleBody({event:702,receipt:702,occurredAt:'2026-09-15T12:00:00.000Z'});
      for(const idempotentRetry of [false,true]) {
        const response=await postProduct('/v1/lifecycle-events',await token(ids.subjectA),body);
        expect(response.status).toBe(202);
        expect(JSON.parse(response.text)).toEqual({status:'deferred',evidenceStored:true,idempotentRetry,
          workEventId:body.workEvent.id,receiptId:body.receipt.id});
      }
      await c.query('BEGIN');
      const user=(await c.query(`SELECT set_config('app.organization_id',$1,true),set_config('app.user_id',user_id::text,true),
        set_config('app.membership_id',id::text,true),set_config('app.membership_role',role,true),user_id
        FROM taptime_server.memberships WHERE id=$2`,[ids.organizationA,ids.membershipA2])).rows[0].user_id;
      await c.query('SET LOCAL ROLE taptime_time_review_reader');
      const page=await c.query('SELECT review_reason FROM taptime_server.read_time_review_items_v5($1,$2,$3,NULL,NULL,100) WHERE review_item_id=$4',
        [ids.organizationA,user,ids.membershipA2,body.workEvent.id]);
      expect(page.rows).toEqual([{review_reason:'month_closed'}]);
    } finally {await c.query('ROLLBACK');c.release();}
  });

  it('maps a genuine Core Start to exact synchronized HTTP output', async () => {
    const body = lifecycleBody({ event: 1, receipt: 1 });
    const response = await postLifecycle(body);
    expect(response.status).toBe(200);
    expect(JSON.parse(response.text)).toEqual({
      status: 'synchronized',
      idempotentRetry: false,
      decision: { status: 'time_entry_started', timeEntryId: expect.any(String) },
      workEventId: body.workEvent.id,
      receiptId: body.receipt.id,
      serverTimeEntryId: expect.any(String),
    });
  });

  it('maps genuine Stop, Duplicate, Other-Target, and Escalation decisions without transport rules',
    async () => {
      const start = lifecycleBody({ event: 10, receipt: 10 });
      const started = JSON.parse((await postLifecycle(start)).text);

      const stop = lifecycleBody({
        event: 11,
        receipt: 11,
        occurredAt: freshAt(5000),
      });
      expect(JSON.parse((await postLifecycle(stop)).text)).toMatchObject({
        status: 'synchronized',
        decision: { status: 'time_entry_stopped', timeEntryId: started.serverTimeEntryId },
        serverTimeEntryId: started.serverTimeEntryId,
      });

      await resetAndSeedC2(installerPool, jwks.issuerA);
      const duplicateStart = lifecycleBody({ event: 12, receipt: 12 });
      await postLifecycle(duplicateStart);

      const duplicate = lifecycleBody({
        event: 13,
        receipt: 13,
        occurredAt: freshAt(4999),
      });
      expect(JSON.parse((await postLifecycle(duplicate)).text)).toMatchObject({
        status: 'synchronized',
        decision: {
          status: 'duplicate_scan_ignored',
          previousWorkEventId: duplicateStart.workEvent.id,
        },
        serverTimeEntryId: null,
      });

      await resetAndSeedC2(installerPool, jwks.issuerA);
      const otherTargetStart = JSON.parse((await postLifecycle(lifecycleBody({
        event: 14,
        receipt: 14,
      }))).text);
      const otherTarget = lifecycleBody({
        event: 15,
        receipt: 15,
        assignmentId: ids.otherAssignmentA,
        nfcTagId: ids.otherTagA,
        targetId: ids.otherCustomerA,
        occurredAt: freshAt(10000),
      });
      expect(JSON.parse((await postLifecycle(otherTarget)).text)).toMatchObject({
        status: 'synchronized',
        decision: {
          status: 'active_entry_for_other_target_rejected',
          activeTimeEntryId: otherTargetStart.serverTimeEntryId,
        },
        serverTimeEntryId: otherTargetStart.serverTimeEntryId,
      });

      await resetAndSeedC2(installerPool, jwks.issuerA);
      await postLifecycle(lifecycleBody({
        event: 16,
        receipt: 16,
        occurredAt: freshAt(5000),
      }));
      const escalation = lifecycleBody({
        event: 17,
        receipt: 17,
        occurredAt: freshAt(4999),
      });
      expect(JSON.parse((await postLifecycle(escalation)).text)).toMatchObject({
        status: 'synchronized',
        decision: {
          status: 'escalation_required',
          reason: 'work_event_precedes_active_time_entry',
        },
        serverTimeEntryId: null,
      });
    });

  it('maps deferred current configuration to 202 without inventing a Decision', async () => {
    const body = lifecycleBody({
      event: 20,
      receipt: 20,
      assignmentId: ids.inactiveAssignmentA,
      nfcTagId: ids.inactiveTagA,
      targetId: ids.customerA,
    });
    const response = await postLifecycle(body);
    expect(response.status).toBe(202);
    expect(JSON.parse(response.text)).toEqual({
      status: 'deferred',
      evidenceStored: true,
      idempotentRetry: false,
      workEventId: body.workEvent.id,
      receiptId: body.receipt.id,
    });
  });

  it('preserves identical retry idempotency and receipt metadata conflict mapping', async () => {
    const body = lifecycleBody({ event: 30, receipt: 30 });
    expect((await postLifecycle(body)).status).toBe(200);
    const retry = await postLifecycle(body);
    expect(retry.status).toBe(200);
    expect(JSON.parse(retry.text)).toMatchObject({
      status: 'synchronized',
      idempotentRetry: true,
      workEventId: body.workEvent.id,
      receiptId: body.receipt.id,
    });

    const receiptConflict = structuredClone(body);
    receiptConflict.receipt.id = uuid('6', 31);
    const conflict = await postLifecycle(receiptConflict);
    expect(conflict.status).toBe(409);
    expect(JSON.parse(conflict.text)).toEqual({
      status: 'conflict',
      reason: 'receipt_metadata_conflict',
    });
  });

  it('commits one canonical path after a lost response and makes the identical retry idempotent',
    async () => {
      const pool = new Pool({ connectionString: connectionStrings.lifecycle, max: 1 });
      const coordinator = new ServerCanonicalLifecycleIngestionCoordinator(
        pool,
        createC2Verifier(),
        archivedLifecycleDurability,
      );
      const writeReached = deferred<void>();
      const continueWrite = deferred<void>();
      const firstIngestionCompleted = deferred<void>();
      let firstIngestion = true;
      const server = createBackendHttpServer(testDependencies({
        lifecycleIngestor: {
          async ingest(command) {
            if (!firstIngestion) {
              return coordinator.ingest(command);
            }
            firstIngestion = false;
            try {
              return await coordinator.ingest(command, undefined, {
                async afterWrite(stage) {
                  if (stage === 'work_event') {
                    writeReached.resolve();
                    await continueWrite.promise;
                  }
                },
              });
            } finally {
              firstIngestionCompleted.resolve();
            }
          },
        },
      }));
      await listen(server);
      const origin = serverOrigin(server);
      const body = lifecycleBody({ event: 35, receipt: 35 });
      const serializedBody = JSON.stringify(body);
      const accessToken = await token(ids.subjectA);
      try {
        const url = new URL('/v1/lifecycle-events', origin);
        const request = httpRequest({
          hostname: url.hostname,
          port: url.port,
          path: url.pathname,
          method: 'POST',
          headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(serializedBody)),
          },
        }, (response) => response.resume());
        request.on('error', () => undefined);
        const connectionClosed = new Promise<void>((resolve) => request.once('close', resolve));
        request.end(serializedBody);

        await writeReached.promise;
        request.destroy();
        await connectionClosed;
        continueWrite.resolve();
        await firstIngestionCompleted.promise;

        const retry = await postJson(origin, '/v1/lifecycle-events', accessToken, body);
        expect(retry.status).toBe(200);
        expect(JSON.parse(retry.text)).toMatchObject({
          status: 'synchronized',
          idempotentRetry: true,
          decision: { status: 'time_entry_started' },
          workEventId: body.workEvent.id,
          receiptId: body.receipt.id,
        });
        const counts = await installerPool.query<{
          audit_events: string;
          decisions: string;
          receipts: string;
          time_entries: string;
          work_events: string;
        }>(
          `SELECT
             (SELECT count(*)::text FROM ${B3_SCHEMA}.work_events) AS work_events,
             (SELECT count(*)::text FROM ${B3_SCHEMA}.time_entries) AS time_entries,
             (SELECT count(*)::text FROM ${B3_SCHEMA}.canonical_decisions) AS decisions,
             (SELECT count(*)::text FROM ${B3_SCHEMA}.sync_receipts) AS receipts,
             (SELECT count(*)::text FROM ${B3_SCHEMA}.audit_events) AS audit_events`,
        );
        expect(counts.rows).toEqual([{
          work_events: '1',
          time_entries: '1',
          decisions: '1',
          receipts: '1',
          audit_events: '1',
        }]);
      } finally {
        continueWrite.resolve();
        await closeServer(server);
        await pool.end();
      }
    });

  it('maps same WorkEvent ID with different content to fixed conflict', async () => {
    const body = lifecycleBody({ event: 40, receipt: 40 });
    expect((await postLifecycle(body)).status).toBe(200);
    const changed = structuredClone(body);
    changed.workEvent.occurredAt = freshAt(10000);
    changed.receipt.id = uuid('6', 41);
    const response = await postLifecycle(changed);
    expect(response.status).toBe(409);
    expect(JSON.parse(response.text)).toEqual({
      status: 'conflict',
      reason: 'work_event_content_conflict',
    });
  });

  it('accepts only the existing optional clientTimeEntryId evidence', async () => {
    const body = lifecycleBody({ event: 50, receipt: 50 });
    body.receipt.clientTimeEntryId = uuid('6', 950);
    const response = await postLifecycle(body);
    expect(response.status).toBe(200);
    const receipt = await installerPool.query<{ client_time_entry_id: string }>(
      `SELECT client_time_entry_id
       FROM ${B3_SCHEMA}.sync_receipts
       WHERE id = $1::uuid`,
      [body.receipt.id],
    );
    expect(receipt.rows).toEqual([{ client_time_entry_id: body.receipt.clientTimeEntryId }]);
  });

  it.each([
    ['client Decision', (body: LifecycleBody) => Object.assign(body, { decision: 'start' })],
    ['client role', (body: LifecycleBody) => Object.assign(body, { role: 'administrator' })],
    ['triggeredBy', (body: LifecycleBody) => Object.assign(body.workEvent, { triggeredBy: ids.userA })],
    ['client status', (body: LifecycleBody) => Object.assign(body.workEvent, { status: 'started' })],
    ['target authority', (body: LifecycleBody) => Object.assign(body.workEvent.target, { organizationId: ids.organizationA })],
    ['server Decision', (body: LifecycleBody) => Object.assign(body.receipt, { serverDecision: 'forged' })],
    ['server TimeEntry', (body: LifecycleBody) => Object.assign(body.receipt, { serverTimeEntryId: uuid('6', 999) })],
  ])('rejects %s fields before B6 and leaves no WorkEvent', async (_label, mutate) => {
    const body = lifecycleBody({ event: 60, receipt: 60 });
    mutate(body);
    expectGenericError(await postLifecycle(body), 400, 'invalid_request');
    const count = await installerPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ${B3_SCHEMA}.work_events`,
    );
    expect(count.rows[0]?.count).toBe('0');
  });

  it.each([
    ['invalid Organization', (body: LifecycleBody) => { body.organizationId = 'invalid'; }],
    ['invalid WorkEvent', (body: LifecycleBody) => { body.workEvent.id = 'invalid'; }],
    ['invalid timestamp', (body: LifecycleBody) => { body.workEvent.occurredAt = 'today'; }],
    ['invalid calendar date', (body: LifecycleBody) => {
      body.workEvent.occurredAt = '2026-02-30T08:00:00.000Z';
    }],
    ['zero attempt', (body: LifecycleBody) => { body.receipt.attemptNumber = 0; }],
    ['fractional attempt', (body: LifecycleBody) => { body.receipt.attemptNumber = 1.5; }],
    ['non-customer target', (body: LifecycleBody) => { body.workEvent.target.targetType = 'project'; }],
  ])('rejects %s transport evidence before B6', async (_label, mutate) => {
    const body = lifecycleBody({ event: 70, receipt: 70 });
    mutate(body);
    expectGenericError(await postLifecycle(body), 400, 'invalid_request');
  });

  it('maps current authority rejection to 401 without lifecycle evidence', async () => {
    const body = lifecycleBody({ event: 80, receipt: 80, organizationId: ids.organizationB });
    expectGenericError(await postProduct(
      '/v1/lifecycle-events',
      await token(ids.subjectA),
      body,
    ), 401, 'unauthorized');
    const count = await installerPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ${B3_SCHEMA}.work_events`,
    );
    expect(count.rows[0]?.count).toBe('0');
  });
});

describe('E2A defer-only lifecycle route', () => {
  it('stores exact durable evidence without a Decision or TimeEntry and retries idempotently',
    async () => {
      const body = lifecycleBody({ event: 101, receipt: 101 });
      const first = await postDeferredLifecycle(body);
      expect(first.status).toBe(202);
      expect(JSON.parse(first.text)).toEqual({
        status: 'deferred',
        evidenceStored: true,
        idempotentRetry: false,
        workEventId: body.workEvent.id,
        receiptId: body.receipt.id,
      });

      const retry = await postDeferredLifecycle(body);
      expect(retry.status).toBe(202);
      expect(JSON.parse(retry.text)).toEqual({
        status: 'deferred',
        evidenceStored: true,
        idempotentRetry: true,
        workEventId: body.workEvent.id,
        receiptId: body.receipt.id,
      });

      const persisted = await installerPool.query<{
        audit_events: string;
        decisions: string;
        receipt_id: string;
        receipt_status: string;
        server_decision_work_event_id: string | null;
        server_time_entry_id: string | null;
        time_entries: string;
        work_events: string;
      }>(
        `SELECT
           (SELECT count(*)::text FROM ${B3_SCHEMA}.work_events) AS work_events,
           (SELECT count(*)::text FROM ${B3_SCHEMA}.time_entries) AS time_entries,
           (SELECT count(*)::text FROM ${B3_SCHEMA}.canonical_decisions) AS decisions,
           (SELECT count(*)::text FROM ${B3_SCHEMA}.audit_events) AS audit_events,
           receipt.id::text AS receipt_id,
           receipt.status AS receipt_status,
           receipt.server_decision_work_event_id::text,
           receipt.server_time_entry_id::text
         FROM ${B3_SCHEMA}.sync_receipts AS receipt
         WHERE receipt.id = $1::uuid`,
        [body.receipt.id],
      );
      expect(persisted.rows).toEqual([{
        work_events: '1',
        time_entries: '0',
        decisions: '0',
        audit_events: '1',
        receipt_id: body.receipt.id,
        receipt_status: 'received',
        server_decision_work_event_id: null,
        server_time_entry_id: null,
      }]);
    });

  it('returns truthful non-durable deferral for inactive current configuration with zero writes',
    async () => {
      const body = lifecycleBody({
        event: 102,
        receipt: 102,
        assignmentId: ids.inactiveAssignmentA,
        nfcTagId: ids.inactiveTagA,
        targetId: ids.customerA,
      });
      const response = await postDeferredLifecycle(body);
      expect(response.status).toBe(202);
      expect(JSON.parse(response.text)).toEqual({
        status: 'deferred',
        evidenceStored: false,
        reason: 'configuration_unavailable_or_inactive',
      });
      const counts = await installerPool.query<{ audit_events: string; work_events: string }>(
        `SELECT
           (SELECT count(*)::text FROM ${B3_SCHEMA}.work_events) AS work_events,
           (SELECT count(*)::text FROM ${B3_SCHEMA}.audit_events) AS audit_events`,
      );
      expect(counts.rows).toEqual([{ work_events: '0', audit_events: '0' }]);
    });

  it('fails a Membership mismatch closed and writes no evidence', async () => {
    const body = lifecycleBody({ event: 103, receipt: 103 });
    expectGenericError(await postDeferredLifecycle(body, ids.membershipA2), 401, 'unauthorized');
    const count = await installerPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ${B3_SCHEMA}.work_events`,
    );
    expect(count.rows[0]?.count).toBe('0');
  });

  it('never exposes a canonical Decision through the defer-only route', async () => {
    const body = lifecycleBody({ event: 104, receipt: 104 });
    expect((await postLifecycle(body)).status).toBe(200);
    const response = await postDeferredLifecycle(body);
    expect(response.status).toBe(409);
    expect(JSON.parse(response.text)).toEqual({
      status: 'conflict',
      reason: 'receipt_metadata_conflict',
    });
  });

  it('keeps the JSON command closed and rejects a client-selected policy field', async () => {
    const body = Object.assign(lifecycleBody({ event: 105, receipt: 105 }), {
      mode: 'canonical',
    });
    expectGenericError(await postDeferredLifecycle(body), 400, 'invalid_request');
  });

  it('accepts only the fixed first deferred-evidence attempt', async () => {
    const body = lifecycleBody({ event: 110, receipt: 110 });
    body.receipt.attemptNumber = 2;
    expectGenericError(await postDeferredLifecycle(body), 400, 'invalid_request');
  });

  it('requires exactly one valid expected-Membership header before invoking the capability',
    async () => {
      let calls = 0;
      const canonicalMembershipId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
      const server = createBackendHttpServer(testDependencies({
        deferredLifecycleIngestor: {
          async ingestDeferred(_command, expectedMembershipId) {
            calls += 1;
            expect(expectedMembershipId).toBe(canonicalMembershipId);
            return {
              status: 'deferred',
              evidenceStored: false,
              reason: 'configuration_unavailable_or_inactive',
            };
          },
        },
      }));
      await listen(server);
      const origin = serverOrigin(server);
      const body = JSON.stringify(lifecycleBody({ event: 106, receipt: 106 }));
      try {
        expectGenericError(await postRaw(
          '/v1/lifecycle-events/deferred',
          'abc.def.ghi',
          body,
          origin,
        ), 400, 'invalid_request');
        expectGenericError(await rawRequest(origin, {
          method: 'POST',
          path: '/v1/lifecycle-events/deferred',
          headers: {
            authorization: 'Bearer abc.def.ghi',
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(body)),
            'x-taptime-expected-membership-id': 'invalid',
          },
          body,
        }), 400, 'invalid_request');
        expectGenericError(await rawRequest(origin, {
          method: 'POST',
          path: '/v1/lifecycle-events/deferred',
          rawHeaders: [
            'Authorization', 'Bearer abc.def.ghi',
            'Content-Type', 'application/json',
            'Content-Length', String(Buffer.byteLength(body)),
            'X-TapTime-Expected-Membership-Id', ids.membershipA,
            'X-TapTime-Expected-Membership-Id', ids.membershipA,
          ],
          body,
        }), 400, 'invalid_request');
        expect(calls).toBe(0);

        const accepted = await rawRequest(origin, {
          method: 'POST',
          path: '/v1/lifecycle-events/deferred',
          headers: {
            authorization: 'Bearer abc.def.ghi',
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(body)),
            'x-taptime-expected-membership-id': canonicalMembershipId.toUpperCase(),
          },
          body,
        });
        expect(accepted.status).toBe(202);
        expect(calls).toBe(1);
      } finally {
        await closeServer(server);
      }
    });

  it('accepts the expected-Membership header optionally on canonical ingestion', async () => {
    const received: Array<string | undefined> = [];
    const server = createBackendHttpServer(testDependencies({
      lifecycleIngestor: {
        async ingest(_command, expectedMembershipId) {
          received.push(expectedMembershipId);
          return {
            status: 'deferred',
            evidenceStored: false,
            reason: 'configuration_unavailable_or_inactive',
          };
        },
      },
    }));
    await listen(server);
    const origin = serverOrigin(server);
    const body = lifecycleBody({ event: 107, receipt: 107 });
    const serialized = JSON.stringify(body);
    try {
      expect((await postJson(origin, '/v1/lifecycle-events', 'abc.def.ghi', body)).status).toBe(202);
      expect((await postCanonicalWithMembership(origin, body, ids.membershipA)).status).toBe(202);
      expect(received).toEqual([undefined, ids.membershipA]);

      expectGenericError(await rawRequest(origin, {
        method: 'POST',
        path: '/v1/lifecycle-events',
        headers: {
          authorization: 'Bearer abc.def.ghi',
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(serialized)),
          'x-taptime-expected-membership-id': 'invalid',
        },
        body: serialized,
      }), 400, 'invalid_request');
      expectGenericError(await rawRequest(origin, {
        method: 'POST',
        path: '/v1/lifecycle-events',
        rawHeaders: [
          'Authorization', 'Bearer abc.def.ghi',
          'Content-Type', 'application/json',
          'Content-Length', String(Buffer.byteLength(serialized)),
          'X-TapTime-Expected-Membership-Id', ids.membershipA,
          'X-TapTime-Expected-Membership-Id', ids.membershipA,
        ],
        body: serialized,
      }), 400, 'invalid_request');
      expect(received).toEqual([undefined, ids.membershipA]);
    } finally {
      await closeServer(server);
    }
  });

  it('fails an optional canonical expected-Membership mismatch closed', async () => {
    const body = lifecycleBody({ event: 108, receipt: 108 });
    const serialized = JSON.stringify(body);
    const response = await rawRequest(apiOrigin, {
      method: 'POST',
      path: '/v1/lifecycle-events',
      headers: {
        authorization: `Bearer ${await token(ids.subjectA)}`,
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(serialized)),
        'x-taptime-expected-membership-id': ids.membershipA2,
      },
      body: serialized,
    });
    expectGenericError(response, 401, 'unauthorized');
    const count = await installerPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ${B3_SCHEMA}.work_events`,
    );
    expect(count.rows[0]?.count).toBe('0');
  });

  it('maps deferred-ingestion failure to generic 503 and a fixed diagnostic', async () => {
    const safeDiagnostics: BackendApiDiagnostic[] = [];
    const server = createBackendHttpServer(testDependencies({
      deferredLifecycleIngestor: {
        async ingestDeferred() {
          throw new Error('sensitive-deferred-failure');
        },
      },
    }), { onDiagnostic: (diagnostic) => safeDiagnostics.push(diagnostic) });
    await listen(server);
    const origin = serverOrigin(server);
    const body = JSON.stringify(lifecycleBody({ event: 109, receipt: 109 }));
    try {
      const response = await rawRequest(origin, {
        method: 'POST',
        path: '/v1/lifecycle-events/deferred',
        headers: {
          authorization: 'Bearer abc.def.ghi',
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(body)),
          'x-taptime-expected-membership-id': ids.membershipA,
        },
        body,
      });
      expectGenericError(response, 503, 'service_unavailable');
      expect(safeDiagnostics).toEqual([{
        code: 'lifecycle_ingestion_failed',
        route: 'deferred_lifecycle',
        correlationId: response.headers['x-request-id'],
      }]);
      expect(JSON.stringify({ response, safeDiagnostics }))
        .not.toContain('sensitive-deferred-failure');
    } finally {
      await closeServer(server);
    }
  });
});

interface LifecycleBody {
  organizationId: string;
  workEvent: {
    id: string;
    assignmentId: string;
    nfcTagId: string;
    target: { targetType: string; targetId: string };
    occurredAt: string;
  };
  receipt: {
    id: string;
    attemptNumber: number;
    clientTimeEntryId?: string;
  };
}

function lifecycleBody(options: {
  readonly event: number;
  readonly receipt: number;
  readonly organizationId?: string;
  readonly assignmentId?: string;
  readonly nfcTagId?: string;
  readonly targetId?: string;
  readonly occurredAt?: string;
}): LifecycleBody {
  return {
    organizationId: options.organizationId ?? ids.organizationA,
    workEvent: {
      id: uuid('5', options.event),
      assignmentId: options.assignmentId ?? ids.assignmentA,
      nfcTagId: options.nfcTagId ?? ids.tagA,
      target: { targetType: 'customer', targetId: options.targetId ?? ids.customerA },
      occurredAt: options.occurredAt ?? freshAt(0),
    },
    receipt: { id: uuid('6', options.receipt), attemptNumber: 1 },
  };
}

function scanBody(payload: string, organizationId: string = ids.organizationA) {
  return { organizationId, payload };
}

function uuid(prefix: '5' | '6', number: number): string {
  return `${prefix}0000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
}

async function token(subject: string): Promise<string> {
  return accessToken(jwks, { issuer: jwks.issuerA, subject });
}

async function getSession(value: string): Promise<HttpResult> {
  return rawRequest(apiOrigin, {
    method: 'GET',
    path: '/v1/session',
    headers: { authorization: `Bearer ${value}` },
  });
}

async function postLifecycle(body: LifecycleBody): Promise<HttpResult> {
  return postProduct('/v1/lifecycle-events', await token(ids.subjectA), body);
}

async function postDeferredLifecycle(
  body: LifecycleBody,
  expectedMembershipId: string = ids.membershipA,
): Promise<HttpResult> {
  const serialized = JSON.stringify(body);
  return rawRequest(apiOrigin, {
    method: 'POST',
    path: '/v1/lifecycle-events/deferred',
    headers: {
      authorization: `Bearer ${await token(ids.subjectA)}`,
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(serialized)),
      'x-taptime-expected-membership-id': expectedMembershipId,
    },
    body: serialized,
  });
}

async function postCanonicalWithMembership(
  origin: string,
  body: LifecycleBody,
  expectedMembershipId: string,
): Promise<HttpResult> {
  const serialized = JSON.stringify(body);
  return rawRequest(origin, {
    method: 'POST',
    path: '/v1/lifecycle-events',
    headers: {
      authorization: 'Bearer abc.def.ghi',
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(serialized)),
      'x-taptime-expected-membership-id': expectedMembershipId,
    },
    body: serialized,
  });
}

async function postProduct(path: string, value: string, body: unknown): Promise<HttpResult> {
  return postJson(apiOrigin, path, value, body);
}

async function postJson(
  origin: string,
  path: string,
  value: string,
  body: unknown,
): Promise<HttpResult> {
  return postRaw(path, value, JSON.stringify(body), origin);
}

async function postRaw(
  path: string,
  value: string,
  body: string,
  origin: string = apiOrigin,
): Promise<HttpResult> {
  return rawRequest(origin, {
    method: 'POST',
    path,
    headers: {
      authorization: `Bearer ${value}`,
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(body)),
    },
    body,
  });
}

async function rawRequest(
  origin: string,
  options: {
    readonly method: string;
    readonly path: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly rawHeaders?: readonly string[];
    readonly body?: string;
  },
): Promise<HttpResult> {
  const url = new URL(options.path, origin);
  return new Promise<HttpResult>((resolve, reject) => {
    const request = httpRequest({
      hostname: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      method: options.method,
      headers: (options.rawHeaders === undefined
        ? options.headers
        : ['Host', url.host, ...options.rawHeaders]) as string[] | Record<string, string> | undefined,
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => resolve({
        status: response.statusCode ?? 0,
        headers: response.headers,
        text: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    request.once('error', reject);
    if (options.body !== undefined) {
      request.write(options.body);
    }
    request.end();
  });
}

function expectGenericError(response: HttpResult, status: number, code: string): void {
  expect(response.status).toBe(status);
  expect(JSON.parse(response.text)).toEqual({ error: { code } });
  expectSafeHeaders(response);
}

function expectSafeHeaders(response: HttpResult): void {
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
  expect(response.headers['x-content-type-options']).toBe('nosniff');
  expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  expect(response.headers['set-cookie']).toBeUndefined();
}

function serverOrigin(server: Server): string {
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Test HTTP server has no TCP address');
  }
  return `http://127.0.0.1:${address.port}`;
}

function expectRuntimeUsername(connectionString: string, expected: string): void {
  const url = new URL(connectionString);
  if (decodeURIComponent(url.username) !== expected) {
    throw new Error(`C2 runtime URL must use ${expected}`);
  }
}

function createC2Verifier(): SupabaseJwtAccessTokenVerifier {
  return SupabaseJwtAccessTokenVerifier.fromRemoteJwks({
    issuer: jwks.issuerA,
    jwksUrl: new URL(`${jwks.issuerA}/.well-known/jwks.json`),
    allowedAlgorithms: ['RS256'],
  });
}

function deferred<Value>() {
  let resolve!: (value: Value | PromiseLike<Value>) => void;
  const promise = new Promise<Value>((fulfill) => {
    resolve = fulfill;
  });
  return { promise, resolve };
}

async function expectCleanPooledConnection(pool: Pool, expectedLogin: string): Promise<void> {
  const result = await pool.query<{
    readonly current_role: string;
    readonly current_user: string;
    readonly organization_context: string;
    readonly user_context: string;
    readonly membership_context: string;
    readonly membership_role_context: string;
    readonly correlation_context: string;
  }>(
    `SELECT current_user, current_role,
       COALESCE(NULLIF(current_setting('app.organization_id', true), ''), '<unset>')
         AS organization_context,
       COALESCE(NULLIF(current_setting('app.user_id', true), ''), '<unset>')
         AS user_context,
       COALESCE(NULLIF(current_setting('app.membership_id', true), ''), '<unset>')
         AS membership_context,
       COALESCE(NULLIF(current_setting('app.membership_role', true), ''), '<unset>')
         AS membership_role_context,
       COALESCE(NULLIF(current_setting('app.correlation_id', true), ''), '<unset>')
         AS correlation_context`,
  );
  expect(result.rows).toEqual([{
    current_user: expectedLogin,
    current_role: expectedLogin,
    organization_context: '<unset>',
    user_context: '<unset>',
    membership_context: '<unset>',
    membership_role_context: '<unset>',
    correlation_context: '<unset>',
  }]);
}

function testDependencies(
  overrides: Partial<BackendApiDependencies> = {},
): BackendApiDependencies {
  const sessionAuthority: SessionAuthorityResolver = {
    async resolve() {
      return { status: 'rejected' };
    },
  };
  const scanContextResolver: ScanContextResolver = {
    async resolve() {
      return { status: 'not_resolved' };
    },
  };
  const lifecycleIngestor: LifecycleIngestor = {
    async ingest() {
      return {
        status: 'deferred',
        evidenceStored: false,
        reason: 'configuration_unavailable_or_inactive',
      };
    },
  };
  const deferredLifecycleIngestor: DeferredLifecycleIngestor = {
    async ingestDeferred() {
      return {
        status: 'deferred',
        evidenceStored: false,
        reason: 'configuration_unavailable_or_inactive',
      };
    },
  };
  const administration: BackendApiDependencies['administration'] = {
    async createCustomer() {
      return { status: 'unauthorized' };
    },
    async provisionNfcTag() {
      return { status: 'unauthorized' };
    },
    async readSetupProjection() {
      return { status: 'unauthorized' };
    },
  };
  const employeeEnrollment: BackendApiDependencies['employeeEnrollment'] = {
    async createInvitation() {
      return { status: 'unauthorized' };
    },
    async redeemInvitation() {
      return { status: 'unauthorized' };
    },
    async readEmployeeMembershipsProjection() {
      return { status: 'unauthorized' };
    },
    async revokeMembership() { return { status: 'unauthorized' }; },
    async changeMembershipRole() { return { status: 'unauthorized' }; },
    async recordPasswordReset() { return { status: 'unauthorized' }; },
  };
  const tagReassignment: BackendApiDependencies['tagReassignment'] = {
    async reassignNfcTag() {
      return { status: 'unauthorized' };
    },
  };
  return {
    ...unavailableOfflineDependencies(),
    sessionAuthority,
    scanContextResolver,
    lifecycleIngestor,
    deferredLifecycleIngestor,
    administration,
    employeeEnrollment,
    tagReassignment,
    ...overrides,
    timeReview: overrides.timeReview ?? unavailableOfflineDependencies().timeReview,
  };
}

function throwingScanResolver(secret: string): ScanContextResolver {
  return { resolve: async () => { throw new Error(secret); } };
}

function throwingLifecycleIngestor(secret: string): LifecycleIngestor {
  return { ingest: async () => { throw new Error(secret); } };
}

describe('SUN administration through authenticated HTTP', () => {
  const path = '/v1/administration/nfc-tags/sun/';
  const a = {expectedMembershipId: ids.membershipA2, nfcTagId: ids.tagA, uid: fixtureUid};
  const b = {expectedMembershipId: ids.membershipB, nfcTagId: ids.tagB, uid: fixtureUid};
  beforeEach(async () => {
    for (const [name, value] of Object.entries(fixtureKeys)) vi.stubEnv(name, value);
    await installerPool.query("UPDATE taptime_server.nfc_tags SET payload_value='nfc:uid:v1:'||$1 WHERE id IN ($2,$3)",
      [fixtureUid, ids.tagA, ids.tagB]);
    await installerPool.query("UPDATE taptime_server.memberships SET role='administrator',row_version=row_version+1 WHERE id=$1",
      [ids.membershipB]);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  async function provision(card: SetupTestCard, actor: string, request: typeof a | typeof b) {
    card.reset();
    let result = await postProduct(path + 'start', actor, request);
    while (result.status === 200) {
      const body = JSON.parse(result.text);
      if (body.status === 'succeeded') break;
      expect(Object.keys(body).sort()).toEqual(['commands','round','sessionId','status']);
      const responses = body.commands.map((command: string) => card.transceive(Buffer.from(command,'hex')).toString('hex'));
      result = await postProduct(path + 'step', actor, {...request, sessionId: body.sessionId, round: body.round, responses});
    }
    return {http: result.status, body: JSON.parse(result.text)};
  }

  const resolvePath = '/v3/scan-context/resolve';
  async function freshProof(card = new SetupTestCard(ids.organizationA)) {
    expect(await provision(card, await token(ids.subjectA2), a)).toEqual({http:200, body:{status:'succeeded'}});
    card.transceive(Buffer.from('00a4040c07d276000085010100','hex'));
    card.transceive(Buffer.from('90ad0000070200000020000000','hex'));
    return card.lastProof!;
  }

  it('resolves only the current tenant, without verifying the signature or consuming the counter', async () => {
    const employee = await token(ids.subjectA);
    const sunProof = await freshProof();
    const body = { organizationId: ids.organizationA, sunProof };
    const resolve = (actor: string, organizationId: string) => postProduct(resolvePath, actor, {...body, organizationId});
    const v2 = await postProduct('/v2/scan-context/resolve', employee, scanBody('nfc:uid:v1:' + fixtureUid));
    expect(v2.status).toBe(200);
    expect((await resolve(employee, ids.organizationA)).text).toBe(v2.text);
    expect((await postProduct(resolvePath, employee, {...body, sunProof:{...sunProof,c:'0'.repeat(16)}})).text).toBe(v2.text);
    const other = await token(ids.subjectB);
    expect(JSON.parse((await resolve(other, ids.organizationB)).text)).toEqual({
      assignmentId:ids.assignmentB, nfcTagId:ids.tagB, subject:{type:'work', target:{targetType:'customer',targetId:ids.customerB}},
    });
    expectGenericError(await resolve(employee, ids.organizationB), 401, 'unauthorized');
    expectGenericError(await resolve(await token(ids.revokedMembershipSubject), ids.organizationA), 401, 'unauthorized');
    await installerPool.query("UPDATE taptime_server.nfc_tags SET payload_value='other' WHERE id=$1",[ids.tagB]);
    expectGenericError(await resolve(other, ids.organizationB), 404, 'not_found');
    expect((await installerPool.query('SELECT FROM taptime_server.sun_accepted_counters')).rowCount).toBe(0);
    const post = (id: number) => postProduct('/v2/lifecycle-events',employee,{...lifecycleBody({event:id,receipt:id}),sunProof});
    expect(JSON.parse((await post(820)).text).decision.status).toBe('time_entry_started');
    expect(JSON.parse((await post(821)).text).decision).toMatchObject({status:'escalation_required',reason:'sun_counter_reused'});
    expect((await installerPool.query('SELECT work_event_id FROM taptime_server.sun_accepted_counters')).rows)
      .toEqual([{work_event_id:uuid('5',820)}]);
    expect(diagnostics).toEqual([]);
  });

  it('charges only a verified identity and keeps the account limit across token renewal', async () => {
    const take = RequestRateLimiter.prototype.take;
    let primed = false;
    vi.spyOn(RequestRateLimiter.prototype, 'take').mockImplementation(function(this: RequestRateLimiter, scope, key) {
      if (!primed && scope === 'account') {
        expect(key).toBe(JSON.stringify([jwks.issuerA, ids.subjectA]));
        primed = true;
        for (let i = 1; i < REQUEST_RATE_LIMIT_POLICIES.account; i++) take.call(this, scope, key);
      }
      return take.call(this, scope, key);
    });
    expect((await getSession('invalid.token.signature')).status).toBe(401);
    expect(primed).toBe(false);
    expect((await getSession(await token(ids.subjectA))).status).toBe(200);
    expect((await getSession(await token(ids.subjectA))).status).toBe(429);
    expect((await getSession(await token(ids.subjectA2))).status).toBe(200);
  });

  it('shares the v2 address budget with v3 even for a malformed lookup', async () => {
    const take = RequestRateLimiter.prototype.take;
    let primed = false;
    vi.spyOn(RequestRateLimiter.prototype,'take').mockImplementation(function(this: RequestRateLimiter,scope,key) {
      if (!primed && scope === 'shared_address') {
        primed = true;
        for (let i=1; i<REQUEST_RATE_LIMIT_POLICIES.shared_address; i++) take.call(this,scope,key);
      }
      return take.call(this,scope,key);
    });
    const employee = await token(ids.subjectA);
    expectGenericError(await postProduct('/v2/scan-context/resolve',employee,{}),400,'invalid_request');
    const blocked = await postProduct(resolvePath,employee,{});
    expectGenericError(blocked,429,'rate_limited');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('rejects malformed, unsupported and unconfigured SUN lookups without disclosing card data', async () => {
    const employee = await token(ids.subjectA);
    const proof = await freshProof();
    const resolve = (sunProof:unknown, extra={}) => postProduct(resolvePath, employee, {organizationId:ids.organizationA,sunProof,...extra});
    for (const bad of [null, undefined, {...proof,e:'A'.repeat(31)}, {...proof,c:'B'.repeat(17)},
      {...proof,e:'a'.repeat(32)}, {...proof,c:'b'.repeat(16)}, {...proof,k:'1'}, {...proof,k:1.5},
      {...proof,k:0}, {...proof,uid:fixtureUid}]) expectGenericError(await resolve(bad),400,'invalid_request');
    expectGenericError(await resolve(proof,{payload:fixtureUid}),400,'invalid_request');
    expectGenericError(await resolve(proof,{organizationId:'wrong'}),400,'invalid_request');
    expectGenericError(await resolve({...proof,k:2}),400,'sun_version_unknown');
    expectGenericError(await resolve({...proof,e:'0'.repeat(32)}),404,'not_found');
    vi.stubEnv('TAPTIME_SUN_V1_META_KEY','');
    expectGenericError(await resolve(proof),503,'sun_not_configured');
    expect(diagnostics).toEqual([]);
  });

  it.each(['/v2/lifecycle-events', '/v6/lifecycle-events/offline'])('accepts a queued SUN receipt on %s and reconciles v6 retry and replay', async endpoint => {
    const actor = await token(ids.subjectA);
    const card = new SetupTestCard(ids.organizationA);
    const earlier = await freshProof(card);
    card.transceive(Buffer.from('00a4040c07d276000085010100','hex'));
    card.transceive(Buffer.from('90ad0000070200000020000000','hex'));
    const sunProof = card.lastProof!;
    const installationBinding = Buffer.alloc(32,7).toString('base64url');
    const lease = await postProduct('/v3/offline-capture-leases',actor,{
      commandId:uuid('5',851), installationBinding, lookupKey:Buffer.alloc(32,9).toString('base64url'),
    });
    expect(lease.status).toBe(200);
    const {page} = JSON.parse(lease.text);
    const item = page.items.find((candidate:{nfcTagId:string}) => candidate.nfcTagId === ids.tagA);
    const receipt = (seq: number) => ({
      organizationId:ids.organizationA, expectedMembershipId:ids.membershipA, leaseId:page.leaseId,
      leaseItemId:item.itemId, installationBinding, deviceSequence:seq, provenanceVersion:3, sunProof,
      clock:{bootMarker:'test-boot',monotonicAnchorMilliseconds:1000,monotonicDeltaMilliseconds:0,
        wallClockAnchor:page.issuedAt,clockProofStatus:'verified_same_boot',clockProofVersion:1},
      workEvent:{id:uuid('5',860+seq),occurredAt:page.issuedAt,subject:{type:'work'},
        target:{targetType:'customer',targetId:ids.customerA},
        trigger:{type:'nfc',assignmentId:ids.assignmentA,nfcTagId:ids.tagA}},
      receipt:{id:uuid('6',860+seq),attemptNumber:1},
    });
    if (endpoint === '/v2/lifecycle-events') {
      const body = JSON.stringify(receipt(1));
      expectGenericError(await rawRequest(apiOrigin, {
        method:'POST', path:endpoint, body, headers:{
          authorization:'Bearer '+actor, 'content-type':'application/json',
          'content-length':String(Buffer.byteLength(body)), 'x-taptime-expected-membership-id':ids.membershipB,
        },
      }),400,'invalid_request');
      expectGenericError(await postProduct(endpoint,actor,{...receipt(1),sunProof:undefined}),400,'invalid_request');
    }
    const first = await postProduct(endpoint,actor,receipt(1));
    expect(JSON.parse(first.text)).toMatchObject({status:'synchronized',decision:{status:'time_entry_started'},deviceSequence:1});
    const again = (seq:number) => postProduct('/v6/lifecycle-events/offline',actor,receipt(seq));
    expect(JSON.parse((await again(1)).text)).toMatchObject({status:'synchronized',idempotentRetry:true});
    const operationId = uuid('5',endpoint.startsWith('/v2') ? 890 : 891);
    await installerPool.query("INSERT INTO taptime_server.restore_recovery_operations " +
      "(id,cluster_identifier,timeline_id,target_kind,replay_lsn,time_basis) VALUES($1,'0000000000000000',1,'latest','0/1','no_replayed_transaction')",
      [operationId]);
    const recover = (evidence:unknown) => postProduct('/v1/restore-recovery/evidence',actor,{
      contractVersion:1, operationId, localState:'confirmed', evidence,
    });
    expect(JSON.parse((await recover(receipt(1))).text)).toMatchObject({status:'synchronized',idempotentRetry:true});
    expect((await recover({...receipt(1),sunProof:{...sunProof,c:'0'.repeat(16)}})).status).toBe(409);
    expect((await recover({...receipt(1),sunProof:{...sunProof,k:'1'}})).status).toBe(400);
    expect((await recover({...receipt(1),workEvent:{...receipt(1).workEvent,trigger:{type:'manual'}}})).status).toBe(400);
    expect(JSON.parse((await again(2)).text)).toMatchObject({status:'review_pending',reason:'sun_counter_reused'});
    expect((await installerPool.query('SELECT work_event_id FROM taptime_server.sun_accepted_counters')).rows)
      .toEqual([{work_event_id:receipt(1).workEvent.id}]);
    // An event timestamp before the higher counter's arrival is insufficient online.
    if (endpoint === '/v2/lifecycle-events') {
      const delayed = await postProduct(endpoint,actor,{...receipt(3),sunProof:earlier});
      expect(JSON.parse(delayed.text)).toMatchObject({status:'review_pending',reason:'sun_counter_stale'});
    }
    expect(diagnostics).toEqual([]);
  });

  it('provisions through HTTP, isolates identical UIDs and accepts only a fresh local SUN capture', async () => {
    const adminA = await token(ids.subjectA2);
    const adminB = await token(ids.subjectB);
    const card = new SetupTestCard(ids.organizationA);
    expect(await provision(card, adminA, a)).toEqual({http:200, body:{status:'succeeded'}});
    const sample = card.lastProof;
    expect((await postProduct(path+'start',adminA,a)).status).toBe(403);
    card.trace.length = 0;
    expect(await provision(card, adminB, b)).toEqual({http:409, body:{error:{code:'card_not_supported'}}});
    expect(card.trace.filter(ins => [0xc4,0x8d,0x5f].includes(ins))).toEqual([]);
    const captureInB = async (id: number, occurredAt: string, proof: typeof sample) => {
      const result = await postProduct('/v2/lifecycle-events', adminB, {
        ...lifecycleBody({event:id, receipt:id, occurredAt, organizationId:ids.organizationB, assignmentId:ids.assignmentB,
          nfcTagId:ids.tagB,targetId:ids.customerB}), sunProof:proof,
      });
      const stored = await installerPool.query('SELECT reason FROM taptime_server.canonical_decisions WHERE work_event_id=$1',
        [uuid('5',id)]);
      return {decision: JSON.parse(result.text).decision.status, reason: stored.rows[0]?.reason};
    };
    // B still has an ordinary UID registration after its failed setup of A's card.
    expect(await captureInB(805, freshAt(0), sample)).toEqual({decision:'escalation_required',reason:'sun_proof_invalid'});
    expect((await captureInB(806, freshAt(15000), undefined)).decision).toBe('time_entry_started');
    const twin = new SetupTestCard(ids.organizationB);
    expect(await provision(twin, adminB, b)).toEqual({http:200, body:{status:'succeeded'}});
    for (const slot of [0,1,3,4]) expect(card.keys[slot]!.equals(twin.keys[slot]!)).toBe(false);
    expect((await installerPool.query("SELECT payload FROM taptime_server.audit_events WHERE event_type='NfcTagSunProvisioned'")).rows)
      .toEqual([{payload:{}},{payload:{}}]);

    card.transceive(Buffer.from('00a4040c07d276000085010100','hex'));
    card.transceive(Buffer.from('90ad0000070200000020000000','hex'));
    const employee = await token(ids.subjectA);
    const fresh = await postProduct('/v2/lifecycle-events', employee, {
      ...lifecycleBody({event:801,receipt:801}),sunProof:card.lastProof,
    });
    expect(JSON.parse(fresh.text)).toMatchObject({decision:{status:'time_entry_started'}});
    for (const [id, proof, reason] of [[802,sample,'sun_counter_stale'],[803,twin.lastProof,'sun_proof_invalid']] as const) {
      const response = await postProduct('/v2/lifecycle-events', employee, {...lifecycleBody({event:id,receipt:id}),sunProof:proof});
      expect(JSON.parse(response.text)).toMatchObject({decision:{status:'escalation_required'}});
      const stored = await installerPool.query('SELECT reason FROM taptime_server.canonical_decisions WHERE work_event_id=$1',[uuid('5',id)]);
      expect(stored.rows[0]?.reason).toBe(reason);
    }
    expect(await captureInB(804, freshAt(30000), card.lastProof)).toEqual({decision:'escalation_required',reason:'sun_proof_invalid'});
    expect(diagnostics).toEqual([]);
  });

  it('requires the current administrator, own UID tag and bound round, and rechecks on every step', async () => {
    const adminA = await token(ids.subjectA2);
    const adminB = await token(ids.subjectB);
    expect((await postProduct(path+'start', await token(ids.subjectA), {...a,expectedMembershipId:ids.membershipA})).status).toBe(403);
    for (const invalid of [{...a,nfcTagId:ids.tagB},{...a,uid:'04DE5F1EACC041'},{...a,expectedMembershipId:ids.membershipB}]) {
      expect((await postProduct(path+'start', adminA, invalid)).status).toBe(403);
    }
    expect((await postProduct(path+'start', adminA, {...a,organizationId:ids.organizationB})).status).toBe(400);
    vi.stubEnv('TAPTIME_SUN_V1_MASTER_SECRET','');
    expect(JSON.parse((await postProduct(path+'start', adminA, a)).text)).toEqual({error:{code:'sun_not_configured'}});
    vi.stubEnv('TAPTIME_SUN_V1_MASTER_SECRET',fixtureKeys.TAPTIME_SUN_V1_MASTER_SECRET);
    const start = JSON.parse((await postProduct(path+'start',adminA,a)).text);
    const step = {sessionId:start.sessionId,round:start.round,responses:['9000']};
    expect((await postProduct(path+'step',adminB,{...b,...step})).status).toBe(409);
    expect((await postProduct(path+'step',adminA,{...a,...step,round:0})).status).toBe(400);
    expect((await postProduct(path+'step',adminA,{...a,...step,sessionId:uuid('5',99)})).status).toBe(409);
    await installerPool.query("UPDATE taptime_server.memberships SET role='employee',row_version=row_version+1 WHERE id=$1",[a.expectedMembershipId]);
    expect((await postProduct(path+'step',adminA,{...a,...step})).status).toBe(403);
  });

  it('checks exact start and step bodies before touching a session', async () => {
    const admin = await token(ids.subjectA2);
    for (const fields of [{expectedMembershipId:'bad'},{nfcTagId:'bad'},{uid:'0401'},
      {uid:'04de5f1eacc040'},{uid:fixtureUid+'00'},{uid:null},{round:1}]) {
      expect((await postProduct(path+'start',admin,{...a,...fields})).status).toBe(400);
    }
    const start = JSON.parse((await postProduct(path+'start',admin,a)).text);
    const step = {...a, sessionId:start.sessionId,round:start.round,responses:['9000']};
    for (const fields of [{sessionId:'bad'},{round:'1'},{round:1.5},{round:41},{round:0},{responses:[]},
      {responses:'9000'},{responses:[4]},{responses:Array(7).fill('9000')},{extra:true}]) {
      expect((await postProduct(path+'step',admin,{...step,...fields})).status).toBe(400);
    }
    expect((await postProduct(path+'step',admin,step)).status).toBe(200);
  });

  it('returns a fixed error for card data and leaves no proof or response in diagnostics or audit', async () => {
    const admin = await token(ids.subjectA2);
    const start = JSON.parse((await postProduct(path+'start',admin,a)).text);
    const result = await postProduct(path+'step',admin,{...a,sessionId:start.sessionId,round:start.round,responses:['DEADBEEF']});
    expect(JSON.parse(result.text)).toEqual({error:{code:'card_not_supported'}});
    expect(diagnostics).toEqual([]);
    expect((await installerPool.query("SELECT FROM taptime_server.audit_events WHERE event_type='NfcTagSunProvisioned'")).rowCount).toBe(0);
  });

  it('enforces the real per-member budget independently of the address and other administrators', async () => {
    const take = RequestRateLimiter.prototype.take;
    let primed = false;
    vi.spyOn(RequestRateLimiter.prototype,'take').mockImplementation(function(this: RequestRateLimiter,scope,key) {
      if (!primed && key === 'membership:'+a.expectedMembershipId) {
        primed = true;
        for (let i=0; i<REQUEST_RATE_LIMIT_POLICIES.general_api; i++) take.call(this,scope,key);
      }
      return take.call(this,scope,key);
    });
    const denied = await postProduct(path+'start',await token(ids.subjectA2),a);
    expect(denied.status).toBe(429);
    expect(Number(denied.headers['retry-after'])).toBeGreaterThan(0);
    expect((await postProduct(path+'start',await token(ids.subjectB),b)).status).toBe(200);
  });
});

it.each(['/v1/lifecycle-events','/v2/lifecycle-events'])('Vorprüfung alte Accept-Fassung auf %s, Monatsende und Wiederholung',async path=>{
  const c=await installerPool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.organization_id',organization_id::text,true),set_config('app.user_id',user_id::text,true),
      set_config('app.membership_id',id::text,true),set_config('app.membership_role',role,true)
      FROM taptime_server.memberships WHERE id=$1`,[ids.membershipA2]);
    await c.query('SET LOCAL ROLE taptime_time_review_writer');
    expect((await c.query("SELECT taptime_server.close_month_v1('2026-09-01') AS result")).rows[0].result.closed).toBeTruthy();
    await c.query('COMMIT');
  } finally {await c.query('ROLLBACK');c.release();}
  const session=await token(ids.subjectA);
  for(const [number,at,reason] of [[711,'2026-09-30T21:59:59.999Z','month_closed'],
    [712,'2026-09-30T22:00:00.000Z','automatic_window_elapsed']] as const){
    const command=lifecycleBody({event:number,receipt:number,occurredAt:at});
    const body=JSON.stringify(command);
    for(const idempotentRetry of [false,true]) {
      const result=await rawRequest(apiOrigin,{method:'POST',path,body,headers:{
        authorization:'Bearer '+session,accept:'application/vnd.taptime.time-details.v2+json',
        'content-type':'application/json','content-length':String(Buffer.byteLength(body))}});
      expect(result.status).toBe(202);
      expect(JSON.parse(result.text)).toEqual({status:'deferred',evidenceStored:true,idempotentRetry,
        workEventId:command.workEvent.id,receiptId:command.receipt.id});
    }
    const proof=await installerPool.query(`SELECT a.payload->>'reason' AS reason,d.work_event_id FROM taptime_server.audit_events a
      LEFT JOIN taptime_server.canonical_decisions d USING(organization_id,work_event_id)
      WHERE a.event_type='LifecycleDeferred' AND a.work_event_id=$1`,[command.workEvent.id]);
    expect(proof.rows).toEqual([{reason,work_event_id:null}]);
  }
});
