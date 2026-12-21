import { LockScreenCoordinator } from './LockScreenCoordinator.js';
import { readBranding } from './BrandingReader.js';
import { readRestoreRecovery, readRestoreReviews } from './RestoreRecoveryReader.js';
import { OperatorCoordinator } from './OperatorCoordinator.js';
import { AdministrationStopCoordinator, TimeSupplementCoordinator, TimeVoidCoordinator } from '@taptime/backend-time-review';
import {
  AdminWriteSessionCoordinator,
  EmployeeMembershipEnrollmentCoordinator,
  NfcTagReassignmentCoordinator,
  SupabaseAccountInviter,
} from '@taptime/backend-administration';
import { createBackendApiDiagnosticLogSink } from './diagnosticLog.js';
import {
  PostgresIdentityMembershipResolver,
  SupabaseJwtAccessTokenVerifier,
} from '@taptime/backend-identity';
import {
  ManualLifecycleIngestionCoordinator,
  ServerCanonicalLifecycleIngestionCoordinator,
  type LifecycleArchiveDurabilityPort,
} from '@taptime/backend-lifecycle';
import {
  MobileWorkReadCoordinator,
  ProjectAdministrationCoordinator,
} from '@taptime/backend-mobile-work';
import {
  OfflineCaptureLeaseCoordinator,
  OfflineEventReconciliationCoordinator,
  OfflineLifecycleIngestionCoordinator,
} from '@taptime/backend-offline-sync';
import { TenantReadSessionCoordinator } from '@taptime/backend-read-model';
import { TimeEntryExportCoordinator } from '@taptime/backend-time-export';
import { TimeReviewCoordinator } from '@taptime/backend-time-review';
import { Pool } from 'pg';
import {
  B4AdministrationSessionAuthorityResolver,
  B4SessionAuthorityResolver,
} from './B4SessionAuthorityResolver.js';
import { B5ScanContextResolver } from './B5ScanContextResolver.js';
import {
  createBackendHttpServer,
  type BackendHttpServerOptions,
} from './BackendHttpServer.js';

export interface BackendApiRuntimeConfiguration {
  readonly maxConnections?: number;
  readonly operatorDatabaseUrl?: string;
  readonly operatorVersion?: string;
  readonly sessionDatabaseUrl: string;
  readonly readModelDatabaseUrl: string;
  readonly lifecycleDatabaseUrl: string;
  readonly administrationDatabaseUrl: string;
  readonly employeeInvitationDatabaseUrl: string;
  readonly employeeEnrollmentDatabaseUrl: string;
  readonly reassignmentDatabaseUrl: string;
  readonly offlineLeaseDatabaseUrl: string;
  readonly offlineEventDatabaseUrl: string;
  readonly offlineReconciliationDatabaseUrl: string;
  readonly timeEntryExportDatabaseUrl: string;
  readonly timeReviewReadDatabaseUrl: string;
  readonly timeReviewWriteDatabaseUrl: string;
  readonly manualLifecycleDatabaseUrl?: string;
  readonly mobileOwnTimeDatabaseUrl?: string;
  readonly mobileTargetDatabaseUrl?: string;
  readonly mobileOwnTimeCursorHmacKey?: string;
  readonly projectAdministrationDatabaseUrl?: string;
  readonly supabaseIssuer: string;
  readonly supabaseServiceRoleKey?: string;
  readonly supabasePublishableKey?: string;
  readonly employeeInvitationRedirectUrl?: string;
}

export interface BackendApiRuntime {
  readonly server: ReturnType<typeof createBackendHttpServer>;
  close(): Promise<void>;
}

export interface BackendApiRuntimeOptions extends BackendHttpServerOptions {
  readonly lifecycleArchiveDurability?: LifecycleArchiveDurabilityPort;
}

interface ValidatedDatabaseUrl {
  readonly connectionString: string;
  readonly username: string;
}

const allowedDatabaseUrlParameters = new Set([
  'sslcert',
  'sslkey',
  'sslmode',
  'sslnegotiation',
  'sslrootcert',
  'uselibpqcompat',
]);

export function createBackendApiRuntime(
  configuration: BackendApiRuntimeConfiguration,
  options: BackendApiRuntimeOptions = {},
): BackendApiRuntime {
  const { lifecycleArchiveDurability, ...httpServerOptions } = options;
  const operatorDatabase = optionalDatabaseUrl(configuration.operatorDatabaseUrl);
  const sessionDatabase = validateDatabaseUrl(configuration.sessionDatabaseUrl);
  const readModelDatabase = validateDatabaseUrl(configuration.readModelDatabaseUrl);
  const lifecycleDatabase = validateDatabaseUrl(configuration.lifecycleDatabaseUrl);
  const administrationDatabase = validateDatabaseUrl(configuration.administrationDatabaseUrl);
  const employeeInvitationDatabase = validateDatabaseUrl(configuration.employeeInvitationDatabaseUrl);
  const employeeEnrollmentDatabase = validateDatabaseUrl(configuration.employeeEnrollmentDatabaseUrl);
  const reassignmentDatabase = validateDatabaseUrl(configuration.reassignmentDatabaseUrl);
  const offlineLeaseDatabase = validateDatabaseUrl(configuration.offlineLeaseDatabaseUrl);
  const offlineEventDatabase = validateDatabaseUrl(configuration.offlineEventDatabaseUrl);
  const offlineReconciliationDatabase = validateDatabaseUrl(
    configuration.offlineReconciliationDatabaseUrl,
  );
  const timeEntryExportDatabase = validateDatabaseUrl(
    configuration.timeEntryExportDatabaseUrl,
  );
  const timeReviewReadDatabase = validateDatabaseUrl(configuration.timeReviewReadDatabaseUrl);
  const timeReviewWriteDatabase = validateDatabaseUrl(configuration.timeReviewWriteDatabaseUrl);
  const manualLifecycleDatabase = optionalDatabaseUrl(configuration.manualLifecycleDatabaseUrl);
  const mobileOwnTimeDatabase = optionalDatabaseUrl(configuration.mobileOwnTimeDatabaseUrl);
  const mobileTargetDatabase = optionalDatabaseUrl(configuration.mobileTargetDatabaseUrl);
  const projectAdministrationDatabase = optionalDatabaseUrl(
    configuration.projectAdministrationDatabaseUrl,
  );
  const mobileOwnTimeCursorHmacKey = optionalMobileOwnTimeCursorHmacKey(
    configuration.mobileOwnTimeCursorHmacKey,
  );
  if (
    mobileOwnTimeDatabase !== undefined
    && mobileTargetDatabase !== undefined
    && mobileOwnTimeCursorHmacKey === undefined
  ) {
    throw new Error('Backend API mobile own-time cursor HMAC key is required');
  }
  const databases = [
    sessionDatabase,
    readModelDatabase,
    lifecycleDatabase,
    administrationDatabase,
    employeeInvitationDatabase,
    employeeEnrollmentDatabase,
    reassignmentDatabase,
    offlineLeaseDatabase,
    offlineEventDatabase,
    offlineReconciliationDatabase,
    timeEntryExportDatabase,
    timeReviewReadDatabase,
    timeReviewWriteDatabase,
    ...[
      operatorDatabase,
      manualLifecycleDatabase,
      mobileOwnTimeDatabase,
      mobileTargetDatabase,
      projectAdministrationDatabase,
    ].filter((database): database is ValidatedDatabaseUrl => database !== undefined),
  ];
  assertDistinctDatabaseUsers(databases);
  // One API replica. Keep capacity for maintenance, backup, cancellation and reserved
  // connections, plus a separate health slot even when all role pools are saturated.
  const maxConnections = configuration.maxConnections ?? 100;
  const reserve = 20;
  const healthSlots = 1;
  const poolSize = Math.floor((maxConnections - reserve - healthSlots) / databases.length);
  if (!Number.isSafeInteger(maxConnections) || poolSize < 1) {
    throw new Error('Invalid PostgreSQL max_connections budget for the configured API roles');
  }
  const poolFor = (database: ValidatedDatabaseUrl, exportDeadline = false) =>
    createRuntimePool(database.connectionString, poolSize, exportDeadline);
  const optionalPool = (database?: ValidatedDatabaseUrl) => database && poolFor(database);

  const issuer = configuration.supabaseIssuer.replace(/\/+$/, '');
  const verifier = SupabaseJwtAccessTokenVerifier.fromRemoteJwks({
    issuer,
    jwksUrl: new URL(`${issuer}/.well-known/jwks.json`),
    allowedAlgorithms: ['ES256', 'RS256'],
  });

  const operatorPool = optionalPool(operatorDatabase);
  const sessionPool = poolFor(sessionDatabase);
  const healthPool = createHealthPool(sessionDatabase.connectionString, healthSlots);
  const readModelPool = poolFor(readModelDatabase);
  const lifecyclePool = poolFor(lifecycleDatabase);
  const administrationPool = poolFor(administrationDatabase);
  const employeeInvitationPool = poolFor(employeeInvitationDatabase);
  const employeeEnrollmentPool = poolFor(employeeEnrollmentDatabase);
  const reassignmentPool = poolFor(reassignmentDatabase);
  const offlineLeasePool = poolFor(offlineLeaseDatabase);
  const offlineEventPool = poolFor(offlineEventDatabase);
  const offlineReconciliationPool = poolFor(offlineReconciliationDatabase);
  // Exports borrow this configuration and capacity; their request owns an
  // abortable socket from startup through streaming and audit.
  const timeEntryExportPool = poolFor(timeEntryExportDatabase, true);
  const timeReviewReadPool = poolFor(timeReviewReadDatabase);
  const timeReviewWritePool = poolFor(timeReviewWriteDatabase);
  const manualLifecyclePool = optionalPool(manualLifecycleDatabase);
  const mobileOwnTimePool = optionalPool(mobileOwnTimeDatabase);
  const mobileTargetPool = optionalPool(mobileTargetDatabase);
  const projectAdministrationPool = optionalPool(projectAdministrationDatabase);
  const lifecycleCoordinator = new ServerCanonicalLifecycleIngestionCoordinator(
    lifecyclePool,
    verifier,
    lifecycleArchiveDurability,
  );
  const mobileWorkReader = (
    mobileOwnTimePool === undefined
    || mobileTargetPool === undefined
    || mobileOwnTimeCursorHmacKey === undefined
  )
    ? undefined
    : new MobileWorkReadCoordinator(
        mobileOwnTimePool,
        mobileTargetPool,
        verifier,
        mobileOwnTimeCursorHmacKey,
      );
  const sessionMembershipResolver = new PostgresIdentityMembershipResolver(sessionPool, readModelPool);
  const inviter = configuration.supabaseServiceRoleKey && configuration.employeeInvitationRedirectUrl
    ? new SupabaseAccountInviter(issuer, configuration.supabaseServiceRoleKey, configuration.employeeInvitationRedirectUrl,
      options.onDiagnostic ?? createBackendApiDiagnosticLogSink(), fetch, configuration.supabasePublishableKey) : undefined;
  if (inviter) void inviter.checkSettings({ correlationId: 'startup', deadlineEpochMilliseconds: Date.now() + 8000 });
  const server = createBackendHttpServer(
    {
      authentication: {
        async verifyAccessToken(accessToken) {
          const verified = await verifier.verify(accessToken);
          return verified.status === 'verified' ? verified.identity : null;
        },
        async checkTenantAccess(identity) {
          await sessionMembershipResolver.resolve(identity);
        },
      },
      ...(operatorPool === undefined ? {} : { operator: new OperatorCoordinator(operatorPool,verifier,inviter,configuration.operatorVersion ?? null) }),
      healthCheck: async () => {
        await healthPool.query('SELECT 1');
      },
      brandingReader: session => readBranding(sessionPool, session),
      restoreReviewsReader: session => readRestoreReviews(sessionPool, session),
      restoreRecoveryReader: session => readRestoreRecovery(sessionPool, session),
      recordMembershipSignIn: session => sessionMembershipResolver.recordSignIn(session),
      sessionAuthority: new B4SessionAuthorityResolver(
        verifier,
        sessionMembershipResolver,
        sessionMembershipResolver,
      ),
      administrationSessionAuthority: new B4AdministrationSessionAuthorityResolver(
        verifier,
        sessionMembershipResolver,
        sessionMembershipResolver,
      ),
      scanContextResolver: new B5ScanContextResolver(
        new TenantReadSessionCoordinator(readModelPool, verifier),
      ),
      lifecycleIngestor: lifecycleCoordinator,
      deferredLifecycleIngestor: lifecycleCoordinator,
      offlineCaptureLeaseIssuer: new OfflineCaptureLeaseCoordinator(
        offlineLeasePool,
        verifier,
      ),
      offlineLifecycleIngestor: new OfflineLifecycleIngestionCoordinator(
        offlineEventPool,
        verifier,
      ),
      offlineEventReconciliationReader: new OfflineEventReconciliationCoordinator(
        offlineReconciliationPool,
        verifier,
      ),
      administration: new AdminWriteSessionCoordinator(administrationPool, verifier),
      employeeEnrollment: new EmployeeMembershipEnrollmentCoordinator(
        employeeInvitationPool,
        employeeEnrollmentPool,
        verifier,
        inviter,
      ),
      tagReassignment: new NfcTagReassignmentCoordinator(reassignmentPool, verifier),
      timeEntryExporter: new TimeEntryExportCoordinator(timeEntryExportPool, verifier),
      administrationStop: new AdministrationStopCoordinator(timeReviewWritePool, verifier),
      timeSupplement: new TimeSupplementCoordinator(timeReviewWritePool, verifier),
      timeVoid: new TimeVoidCoordinator(timeReviewWritePool, verifier),
      timeReview: new TimeReviewCoordinator(timeReviewReadPool, timeReviewWritePool, verifier),
      ...(manualLifecyclePool === undefined ? {} : {
        lockScreen: new LockScreenCoordinator(manualLifecyclePool, verifier, lifecycleArchiveDurability),
        manualLifecycleIngestor: new ManualLifecycleIngestionCoordinator(
          manualLifecyclePool,
          verifier,
          lifecycleArchiveDurability,
        ),
      }),
      ...(mobileWorkReader === undefined ? {} : { mobileWorkReader }),
      ...(projectAdministrationPool === undefined ? {} : {
        projectAdministration: new ProjectAdministrationCoordinator(
          projectAdministrationPool,
          verifier,
        ),
      }),
    },
    httpServerOptions,
  );

  return Object.freeze({
    server,
    async close(): Promise<void> {
      let serverCloseFailure: unknown;
      if (server.listening) {
        try {
          await new Promise<void>((resolve, reject) => {
            server.close((error) => error === undefined ? resolve() : reject(error));
          });
        } catch (error) {
          serverCloseFailure = error;
        }
      }
      const results = await Promise.allSettled([
        ...(operatorPool === undefined ? [] : [operatorPool.end()]),
        healthPool.end(),
        sessionPool.end(),
        readModelPool.end(),
        lifecyclePool.end(),
        administrationPool.end(),
        employeeInvitationPool.end(),
        employeeEnrollmentPool.end(),
        reassignmentPool.end(),
        offlineLeasePool.end(),
        offlineEventPool.end(),
        offlineReconciliationPool.end(),
        timeEntryExportPool.end(),
        timeReviewReadPool.end(),
        timeReviewWritePool.end(),
        ...(manualLifecyclePool === undefined ? [] : [manualLifecyclePool.end()]),
        ...(mobileOwnTimePool === undefined ? [] : [mobileOwnTimePool.end()]),
        ...(mobileTargetPool === undefined ? [] : [mobileTargetPool.end()]),
        ...(projectAdministrationPool === undefined ? [] : [projectAdministrationPool.end()]),
      ]);
      const failure = results.find(
        (result): result is PromiseRejectedResult => result.status === 'rejected',
      );
      if (serverCloseFailure !== undefined) {
        throw serverCloseFailure;
      }
      if (failure !== undefined) {
        throw failure.reason;
      }
    },
  });
}

function optionalDatabaseUrl(value: string | undefined): ValidatedDatabaseUrl | undefined {
  return value === undefined ? undefined : validateDatabaseUrl(value);
}

function optionalMobileOwnTimeCursorHmacKey(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) {
    throw new Error(
      'Backend API mobile own-time cursor HMAC key must be canonical unpadded base64url for 32 bytes',
    );
  }
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.length !== 32 || decoded.toString('base64url') !== value) {
    throw new Error(
      'Backend API mobile own-time cursor HMAC key must be canonical unpadded base64url for 32 bytes',
    );
  }
  return value;
}

function createRuntimePool(connectionString: string, max: number, exportDeadline = false): Pool {
  const pool = new Pool({
    connectionString,
    max,
    connectionTimeoutMillis: exportDeadline ? 0 : 5_000,
    idleTimeoutMillis: 30_000,
    query_timeout: exportDeadline ? 0 : 5_000,
    statement_timeout: exportDeadline ? 0 : 5_000,
  });
  pool.on('error', () => {
    // Idle-client errors have neither route nor correlation ID. Keep the process alive so the
    // next affected request can emit its existing route-scoped, allowlisted diagnostic.
  });
  return pool;
}

function createHealthPool(connectionString: string, max: number): Pool {
  const pool = new Pool({
    connectionString,
    max,
    connectionTimeoutMillis: 2_000,
    idleTimeoutMillis: 30_000,
    query_timeout: 2_000,
    statement_timeout: 2_000,
  });
  pool.on('error', () => {
    // An idle health connection can fail when PostgreSQL stops. The next probe reports degraded.
  });
  return pool;
}

function validateDatabaseUrl(value: string): ValidatedDatabaseUrl {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Backend API database URL must be an absolute PostgreSQL URL');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname.length === 0) {
    throw new Error('Backend API database URL must use PostgreSQL with an explicit host');
  }
  for (const parameter of url.searchParams.keys()) {
    if (!allowedDatabaseUrlParameters.has(parameter.toLowerCase())) {
      throw new Error('Backend API database URL contains an unsupported connection parameter');
    }
  }

  let username: string;
  try {
    username = decodeURIComponent(url.username);
  } catch {
    throw new Error('Backend API database URL contains an invalid runtime login');
  }
  if (username.length === 0) {
    throw new Error('Backend API database URL must contain an explicit runtime login');
  }
  return { connectionString: url.href, username };
}

function assertDistinctDatabaseUsers(databases: readonly ValidatedDatabaseUrl[]): void {
  const usernames = databases.map(({ username }) => username);
  if (new Set(usernames).size !== usernames.length) {
    throw new Error('Backend API database runtime login names must be distinct');
  }
}
