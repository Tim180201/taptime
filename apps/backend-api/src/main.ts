import { readFileSync } from 'node:fs';
import { createBackendApiRuntime } from './runtime.js';
import { createBackendApiDiagnosticLogSink, logServerError } from './diagnosticLog.js';
import type { BackendHttpServerOptions } from './BackendHttpServer.js';

const TRUSTED_PROXY_SECRET_FILE = '/run/secrets/taptime_proxy_shared_secret';

const sessionDatabaseUrl = requiredEnvironmentValue('TAPTIME_SESSION_DATABASE_URL');
const readModelDatabaseUrl = requiredEnvironmentValue('TAPTIME_READ_MODEL_DATABASE_URL');
const lifecycleDatabaseUrl = requiredEnvironmentValue('TAPTIME_LIFECYCLE_DATABASE_URL');
const administrationDatabaseUrl = requiredEnvironmentValue('TAPTIME_ADMINISTRATION_DATABASE_URL');
const employeeInvitationDatabaseUrl = requiredEnvironmentValue('TAPTIME_EMPLOYEE_INVITATION_DATABASE_URL');
const employeeEnrollmentDatabaseUrl = requiredEnvironmentValue('TAPTIME_EMPLOYEE_ENROLLMENT_DATABASE_URL');
const reassignmentDatabaseUrl = requiredEnvironmentValue('TAPTIME_REASSIGNMENT_DATABASE_URL');
const offlineLeaseDatabaseUrl = requiredEnvironmentValue('TAPTIME_OFFLINE_LEASE_DATABASE_URL');
const offlineEventDatabaseUrl = requiredEnvironmentValue('TAPTIME_OFFLINE_EVENT_DATABASE_URL');
const offlineReconciliationDatabaseUrl = requiredEnvironmentValue(
  'TAPTIME_OFFLINE_RECONCILIATION_DATABASE_URL',
);
const timeEntryExportDatabaseUrl = requiredEnvironmentValue(
  'TAPTIME_TIME_ENTRY_EXPORT_DATABASE_URL',
);
const timeReviewReadDatabaseUrl = requiredEnvironmentValue(
  'TAPTIME_TIME_REVIEW_READ_DATABASE_URL',
);
const timeReviewWriteDatabaseUrl = requiredEnvironmentValue(
  'TAPTIME_TIME_REVIEW_WRITE_DATABASE_URL',
);
const manualLifecycleDatabaseUrl = requiredEnvironmentValue(
  'TAPTIME_MANUAL_LIFECYCLE_DATABASE_URL',
);
const mobileOwnTimeDatabaseUrl = requiredEnvironmentValue(
  'TAPTIME_MOBILE_OWN_TIME_DATABASE_URL',
);
const mobileTargetDatabaseUrl = requiredEnvironmentValue(
  'TAPTIME_MOBILE_TARGET_DATABASE_URL',
);
const mobileOwnTimeCursorHmacKey = requiredEnvironmentValue(
  'TAPTIME_MOBILE_OWN_TIME_CURSOR_HMAC_KEY',
);
const projectAdministrationDatabaseUrl = requiredEnvironmentValue(
  'TAPTIME_PROJECT_ADMINISTRATION_DATABASE_URL',
);
const supabaseIssuer = requiredEnvironmentValue('SUPABASE_ISSUER');
const clientAddressMode = readClientAddressMode(process.env.TAPTIME_CLIENT_ADDRESS_MODE);
const port = parsePort(process.env.PORT ?? '3000');
const runtime = createBackendApiRuntime({
  maxConnections: Number(requiredEnvironmentValue('TAPTIME_MAX_CONNECTIONS')),
  operatorDatabaseUrl: process.env.TAPTIME_OPERATOR_DATABASE_URL,
  operatorVersion: process.env.TAPTIME_VERSION,
  sessionDatabaseUrl,
  readModelDatabaseUrl,
  lifecycleDatabaseUrl,
  administrationDatabaseUrl,
  employeeInvitationDatabaseUrl,
  employeeEnrollmentDatabaseUrl,
  reassignmentDatabaseUrl,
  offlineLeaseDatabaseUrl,
  offlineEventDatabaseUrl,
  offlineReconciliationDatabaseUrl,
  timeEntryExportDatabaseUrl,
  timeReviewReadDatabaseUrl,
  timeReviewWriteDatabaseUrl,
  manualLifecycleDatabaseUrl,
  mobileOwnTimeDatabaseUrl,
  mobileTargetDatabaseUrl,
  mobileOwnTimeCursorHmacKey,
  projectAdministrationDatabaseUrl,
  supabaseIssuer,
  supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY,
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  employeeInvitationRedirectUrl: process.env.TAPTIME_EMPLOYEE_INVITATION_REDIRECT_URL,
}, {
  operatorHost: process.env.TAPTIME_OPERATOR_HOST,
  clientAddressMode,
  onDiagnostic: createBackendApiDiagnosticLogSink(),
  onServerError: logServerError,
});

runtime.server.listen(port, '0.0.0.0');

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  try {
    await runtime.close();
  } finally {
    process.exitCode = 0;
  }
}

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
runtime.server.once('error', () => {
  process.stderr.write('Taptura backend API failed to start\n');
  void shutdown().finally(() => {
    process.exitCode = 1;
  });
});

type RequiredRuntimeEnvironmentName =
  | 'TAPTIME_MAX_CONNECTIONS'
  | 'SUPABASE_ISSUER'
  | 'TAPTIME_ADMINISTRATION_DATABASE_URL'
  | 'TAPTIME_EMPLOYEE_ENROLLMENT_DATABASE_URL'
  | 'TAPTIME_EMPLOYEE_INVITATION_DATABASE_URL'
  | 'TAPTIME_LIFECYCLE_DATABASE_URL'
  | 'TAPTIME_OFFLINE_EVENT_DATABASE_URL'
  | 'TAPTIME_OFFLINE_LEASE_DATABASE_URL'
  | 'TAPTIME_OFFLINE_RECONCILIATION_DATABASE_URL'
  | 'TAPTIME_READ_MODEL_DATABASE_URL'
  | 'TAPTIME_REASSIGNMENT_DATABASE_URL'
  | 'TAPTIME_SESSION_DATABASE_URL'
  | 'TAPTIME_TIME_ENTRY_EXPORT_DATABASE_URL'
  | 'TAPTIME_TIME_REVIEW_READ_DATABASE_URL'
  | 'TAPTIME_TIME_REVIEW_WRITE_DATABASE_URL'
  | 'TAPTIME_MANUAL_LIFECYCLE_DATABASE_URL'
  | 'TAPTIME_MOBILE_OWN_TIME_DATABASE_URL'
  | 'TAPTIME_MOBILE_OWN_TIME_CURSOR_HMAC_KEY'
  | 'TAPTIME_MOBILE_TARGET_DATABASE_URL'
  | 'TAPTIME_PROJECT_ADMINISTRATION_DATABASE_URL';

function requiredEnvironmentValue(name: RequiredRuntimeEnvironmentName): string {
  const value = process.env[name];
  if (value === undefined || value.length === 0) {
    throw new Error(`Required backend API runtime environment variable is missing: ${name}`);
  }
  return value;
}

function parsePort(value: string): number {
  if (!/^\d{1,5}$/.test(value)) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }
  const port = Number(value);
  if (port < 1 || port > 65_535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }
  return port;
}

function readClientAddressMode(
  value: string | undefined,
): NonNullable<BackendHttpServerOptions['clientAddressMode']> {
  if (value === 'direct') {
    return { mode: 'direct' };
  }
  if (value === 'trusted_proxy') {
    let sharedSecret: string;
    try {
      sharedSecret = readFileSync(TRUSTED_PROXY_SECRET_FILE, 'utf8');
    } catch {
      throw new Error(`Trusted proxy secret is unavailable at ${TRUSTED_PROXY_SECRET_FILE}`);
    }
    return { mode: 'trusted_proxy', sharedSecret };
  }
  throw new Error('TAPTIME_CLIENT_ADDRESS_MODE must be direct or trusted_proxy');
}
