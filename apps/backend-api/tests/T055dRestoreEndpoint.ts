import { UserId, MembershipId, OrganizationId } from '@taptime/core';
import type { AddressInfo } from 'node:net';
import type { Pool } from 'pg';
import { OfflineEventReconciliationCoordinator, OfflineLifecycleIngestionCoordinator } from '@taptime/backend-offline-sync';
import type { AccessTokenVerifier } from '@taptime/backend-identity';
import type { OfflineCaptureLeasePage } from '@taptime/offline-sync-contract';
import { createBackendHttpServer } from '../src/BackendHttpServer';
import type { BackendApiDependencies } from '../src/types';
import { readRestoreRecovery } from '../src/RestoreRecoveryReader';

// T055b's physical fixture keeps this phone alive across loss of the source volume.
// Only credentials, the native SQLite connection and the timer come from the fixture.
export async function openRestoreEndpoint(initialPool: Pool, verifier: AccessTokenVerifier, lease: OfflineCaptureLeasePage, subject: string) {
  let pool = initialPool;
  const token = 't055d.phone.test';
  const phoneVerifier: AccessTokenVerifier = { verify: value => verifier.verify(value === token ? subject : value) };
  const session = {userId:UserId(lease.userId),organizationId:OrganizationId(lease.organizationId),membershipId:MembershipId(lease.membershipId),role:lease.role,nfcSetupAvailable:false};
  const server = createBackendHttpServer({
    sessionAuthority: { resolve: async (value: string) => value === token ? {status:'resolved',session} : {status:'rejected'} },
    restoreRecoveryReader: () => readRestoreRecovery(pool,session),
    get offlineEventReconciliationReader() { return new OfflineEventReconciliationCoordinator(pool,phoneVerifier); },
    get offlineLifecycleIngestor() { return new OfflineLifecycleIngestionCoordinator(pool,phoneVerifier); },
  } satisfies Partial<BackendApiDependencies> as unknown as BackendApiDependencies);
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve));
  const origin = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  return {
    origin, token,
    restore(restored: Pool) { pool = restored; },
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}
