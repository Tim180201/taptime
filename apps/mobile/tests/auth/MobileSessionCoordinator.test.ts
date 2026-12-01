import { describe, expect, it, vi } from 'vitest';
import { MobileSessionCoordinator } from '../../src/auth/MobileSessionCoordinator';
import { AuthenticatedHttpRequestExecutor } from '../../src/transport/AuthenticatedHttpRequestExecutor';
import { versionedAppFetch } from '../../src/transport/versionedAppFetch';
import type {
  BackendSessionPort,
  BackendSessionResolution,
  EmployeeEnrollmentPort,
  EmployeeEnrollmentRedemption,
  EphemeralAccessTokenReader,
  ProductSessionContext,
  ProviderAuthEvent,
  ProviderAuthPort,
  ProviderRefreshResult,
  ProviderSignInResult,
  RefreshTokenStore,
} from '../../src/auth/contracts';

const productSession: ProductSessionContext = {
  userId: '10000000-0000-4000-8000-000000000101',
  membershipId: '12000000-0000-4000-8000-000000000101',
  organizationId: '00000000-0000-4000-8000-000000000101',
  nfcSetupAvailable: false, role: 'employee',
};

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

class FakeProvider implements ProviderAuthPort {
  readonly signInCalls: Array<[string, string]> = [];
  readonly refreshCalls: string[] = [];
  signOutCalls = 0;
  subscribeCalls = 0;
  unsubscribeCalls = 0;
  startAutoRefreshCalls = 0;
  stopAutoRefreshCalls = 0;
  readonly passwordResetCalls: Array<[string, string?]> = [];
  readonly recoveryCalls: Array<[string, string]> = [];
  readonly passwordUpdates: string[] = [];
  signInImplementation: (email: string, password: string) => Promise<ProviderSignInResult> =
    async () => ({
      status: 'authenticated',
      tokens: { accessToken: 'signed-in-access', refreshToken: 'signed-in-refresh' },
    });
  refreshImplementation: (refreshToken: string) => Promise<ProviderRefreshResult> =
    async () => ({
      status: 'refreshed',
      tokens: { accessToken: 'rotated-access', refreshToken: 'rotated-refresh' },
    });
  signOutImplementation: () => Promise<void> = async () => undefined;
  private readonly listeners = new Set<(event: ProviderAuthEvent) => void>();

  async signInWithPassword(email: string, password: string): Promise<ProviderSignInResult> {
    this.signInCalls.push([email, password]);
    return this.signInImplementation(email, password);
  }

  async refreshSession(refreshToken: string): Promise<ProviderRefreshResult> {
    this.refreshCalls.push(refreshToken);
    return this.refreshImplementation(refreshToken);
  }

  async signOutLocal(): Promise<void> {
    this.signOutCalls += 1;
    await this.signOutImplementation();
  }

  subscribe(listener: (event: ProviderAuthEvent) => void): () => void {
    this.subscribeCalls += 1;
    this.listeners.add(listener);
    return () => {
      this.unsubscribeCalls += 1;
      this.listeners.delete(listener);
    };
  }

  async startAutoRefresh(): Promise<void> {
    this.startAutoRefreshCalls += 1;
  }

  async stopAutoRefresh(): Promise<void> {
    this.stopAutoRefreshCalls += 1;
  }

  async requestPasswordReset(email: string, redirectTo?: string): Promise<boolean | 'rate_limited'> {
    this.passwordResetCalls.push(redirectTo === undefined ? [email] : [email, redirectTo]);
    return true;
  }

  async activatePasswordRecovery(accessToken: string, refreshToken: string): Promise<boolean> {
    this.recoveryCalls.push([accessToken, refreshToken]);
    return true;
  }

  async updatePassword(password: string): Promise<boolean> {
    this.passwordUpdates.push(password);
    return true;
  }

  emit(event: ProviderAuthEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

class FakeRefreshTokenStore implements RefreshTokenStore {
  identity: import('../../src/auth/contracts').ConfirmedSessionIdentity | null = null;
  async readIdentity() { return this.identity; }
  async writeIdentity(identity: import('../../src/auth/contracts').ConfirmedSessionIdentity | null) { this.identity = identity; }

  value: string | null;
  readonly writes: string[] = [];
  clearCalls = 0;
  readCalls = 0;
  availableCalls = 0;
  availableImplementation: () => Promise<boolean> = async () => true;
  readImplementation: () => Promise<string | null>;
  writeImplementation: (value: string) => Promise<void> = async () => undefined;
  clearImplementation: () => Promise<void> = async () => undefined;

  constructor(value: string | null = null) {
    this.value = value;
    this.readImplementation = async () => this.value;
  }

  async isAvailable(): Promise<boolean> {
    this.availableCalls += 1;
    return this.availableImplementation();
  }

  async read(): Promise<string | null> {
    this.readCalls += 1;
    return this.readImplementation();
  }

  async write(value: string): Promise<void> {
    this.writes.push(value);
    await this.writeImplementation(value);
    this.value = value;
  }

  async clear(): Promise<void> {
    this.identity = null;
    this.clearCalls += 1;
    await this.clearImplementation();
    this.value = null;
  }
}

class FakeBackendSession implements BackendSessionPort {
  readonly accessTokens: string[] = [];
  readonly passwordResetTokens: string[] = [];
  implementation: (accessToken: string) => Promise<BackendSessionResolution> =
    async () => ({ status: 'resolved', session: productSession });

  async resolve(accessToken: string): Promise<BackendSessionResolution> {
    this.accessTokens.push(accessToken);
    return this.implementation(accessToken);
  }

  async recordPasswordReset(accessToken: string) {
    this.passwordResetTokens.push(accessToken);
    return { status: 'recorded' as const };
  }
}

class FakeEmployeeEnrollment implements EmployeeEnrollmentPort {
  readonly calls: Array<{ commandId: string; invitationSecret: string; accessToken: string }> = [];
  retainedReader: EphemeralAccessTokenReader | null = null;
  implementation: () => Promise<EmployeeEnrollmentRedemption> =
    async () => ({ status: 'enrollment_unavailable' });

  async redeem(
    accessToken: EphemeralAccessTokenReader,
    commandId: string,
    invitationSecret: string,
  ): Promise<EmployeeEnrollmentRedemption> {
    this.retainedReader = accessToken;
    this.calls.push({ commandId, invitationSecret, accessToken: accessToken() });
    return this.implementation();
  }
}

function setup(storedRefreshToken: string | null = null) {
  const provider = new FakeProvider();
  const store = new FakeRefreshTokenStore(storedRefreshToken);
  const backend = new FakeBackendSession();
  const enrollment = new FakeEmployeeEnrollment();
  const coordinator = new MobileSessionCoordinator(
    provider,
    store,
    backend,
    enrollment,
    () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  );
  return { provider, store, backend, enrollment, coordinator };
}

describe('MobileSessionCoordinator', () => {
  it('T-096 retains credentials and disables offline capture after a version rejection', async () => {
    const { coordinator, provider, store, backend } = setup();
    await coordinator.signIn('synthetic@example.invalid', 'synthetic');
    const token = store.value; const clears = store.clearCalls;
    const executor = new AuthenticatedHttpRequestExecutor(coordinator, versionedAppFetch(
      async () => Response.json({error: {code: 'app_update_required', message: 'Bitte App aktualisieren'}}, {status: 426}),
      {platform: 'android', build: 11, commit: 'development'},
      accessToken => coordinator.appUpdateRequired(accessToken),
    ));
    await executor.post(new URL('https://api.example/v4/lifecycle-events/offline'), '{}');
    expect(coordinator.getState()).toMatchObject({status: 'context_unavailable', updateRequired: true});
    expect(coordinator.isOfflineCaptureRestorationAllowed()).toBe(false);
    expect(coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
    expect(store.value).toBe(token); expect(store.clearCalls).toBe(clears);
    expect(provider.signOutCalls).toBe(0);
    backend.implementation = async () => ({status: 'unavailable'});
    await coordinator.refresh();
    expect(coordinator.getState()).toMatchObject({status: 'context_unavailable', updateRequired: true});
    expect(coordinator.isOfflineCaptureRestorationAllowed()).toBe(false);
  });
  it('T-096 handles session negotiation requiring an update without signing out', async () => {
    const { coordinator, provider, backend, store } = setup();
    backend.implementation = async () => ({status: 'update_required'});
    await coordinator.signIn('synthetic@example.invalid', 'synthetic');
    expect(coordinator.getState()).toMatchObject({status: 'context_unavailable', updateRequired: true});
    expect(store.value).toBe('signed-in-refresh'); expect(provider.signOutCalls).toBe(0);
  });
  it('T-096 keeps the update state when invitation redemption returns after 426', async () => {
    const { coordinator, backend, enrollment, store } = setup();
    backend.implementation = async () => ({status: 'authority_rejected'});
    await coordinator.signInForEmployeeEnrollment('employee@example.invalid', 'password');
    expect(coordinator.getState().status).toBe('enrollment_only');
    enrollment.implementation = async () => {
      coordinator.appUpdateRequired('signed-in-access');
      return {status: 'transient_failure'};
    };
    await expect(coordinator.redeemEmployeeInvitation('invitation-secret')).resolves.toEqual({status: 'context_unavailable'});
    expect(coordinator.getState()).toMatchObject({status: 'context_unavailable', updateRequired: true});
    expect(store.value).toBe('signed-in-refresh');
  });
  it('T-096 does not restore an old invitation shell after a newer update signal during refresh', async () => {
    const { coordinator, backend, provider, store } = setup();
    backend.implementation = async () => ({status: 'authority_rejected'});
    await coordinator.signInForEmployeeEnrollment('employee@example.invalid', 'password');
    const pending = deferred<ProviderRefreshResult>();
    provider.refreshImplementation = () => pending.promise;
    const refresh = coordinator.refresh();
    await vi.waitFor(() => expect(provider.refreshCalls).toHaveLength(1));
    coordinator.appUpdateRequired('signed-in-access');
    pending.resolve({status: 'refreshed', tokens: {accessToken: 'rotated-access', refreshToken: 'rotated-refresh'}});
    await refresh;
    expect(coordinator.getState()).toMatchObject({status: 'context_unavailable', updateRequired: true});
    expect(store.value).toBe('rotated-refresh');
  });
  it('T068a ignores an older successful context response after a newer pause signal', async () => {
    const { coordinator, backend, store, provider } = setup();
    await coordinator.signIn('synthetic@example.invalid', 'synthetic');
    const pending = deferred<BackendSessionResolution>();
    backend.implementation = () => pending.promise;
    const refresh = coordinator.refresh();
    await vi.waitFor(() => expect(backend.accessTokens).toContain('rotated-access'));
    const clearsBefore = store.clearCalls;
    coordinator.organizationPaused('rotated-access');
    expect(coordinator.getState()).toMatchObject({status:'context_unavailable',organizationPaused:true});
    pending.resolve({status:'resolved',session:productSession});
    await refresh;
    expect(coordinator.getState()).toMatchObject({status:'context_unavailable',organizationPaused:true});
    expect(coordinator.isOfflineCaptureRestorationAllowed()).toBe(false);
    expect(store.clearCalls).toBe(clearsBefore);
    expect(provider.signOutCalls).toBe(0);
    backend.implementation = async () => ({status:'resolved',session:productSession});
    await coordinator.retryContext();
    expect(coordinator.getState().status).toBe('authenticated');
  });

  it('T068a retains credentials, blocks capture during a pause and restores the session after resuming', async () => {
    const { coordinator, provider, store, backend } = setup();
    await coordinator.signIn('synthetic@example.invalid', 'synthetic');
    const clearedBefore = store.clearCalls;
    const tokenBefore = store.value;
    const executor = new AuthenticatedHttpRequestExecutor(coordinator,
      async () => Response.json({ error: { code: 'organization_paused' } }, { status: 403 }));
    expect(await executor.post(new URL('https://api.example/v4/lifecycle-events/offline'), '{}'))
      .toEqual({ status: 'transient_failure' });
    expect(coordinator.getState()).toMatchObject({ status: 'context_unavailable', organizationPaused: true });
    expect(coordinator.isOfflineCaptureRestorationAllowed()).toBe(false);
    expect(store.value).toBe(tokenBefore);
    expect(store.clearCalls).toBe(clearedBefore);
    expect(provider.signOutCalls).toBe(0);
    backend.implementation = async () => ({ status: 'unavailable' });
    await coordinator.retryContext();
    expect(coordinator.getState()).toMatchObject({ organizationPaused: true });
    backend.implementation = async () => ({ status: 'resolved', session: productSession });
    await coordinator.retryContext();
    expect(coordinator.getState()).toMatchObject({ status: 'authenticated', session: productSession });
  });
  it('requests the same Site URL recovery as the web and has no recovery URL capability', async () => {
    const {coordinator,provider}=setup();
    await expect(coordinator.requestPasswordReset('employee@example.invalid')).resolves.toBe('requested');
    expect(provider.passwordResetCalls).toEqual([['employee@example.invalid']]);
    expect('handlePasswordRecoveryUrl' in coordinator).toBe(false);
  });

  it('starts signed out when no refresh token exists', async () => {
    const { coordinator, provider, store } = setup();
    await coordinator.start();
    expect(coordinator.getState()).toEqual({ status: 'unauthenticated', reason: 'not_signed_in' });
    expect(store.readCalls).toBe(1);
    expect(provider.refreshCalls).toEqual([]);
    expect(provider.subscribeCalls).toBe(1);
  });

  it('restores in order, persists only the rotated refresh token, then resolves backend authority', async () => {
    const { coordinator, provider, store, backend } = setup('stored-refresh');
    await coordinator.start();

    expect(provider.refreshCalls).toEqual(['stored-refresh']);
    expect(store.writes).toEqual(['rotated-refresh']);
    expect(store.value).toBe('rotated-refresh');
    expect(backend.accessTokens).toEqual(['rotated-access']);
    expect(coordinator.getState()).toEqual({ status: 'authenticated', session: productSession });
    expect(coordinator.isOfflineCaptureRestorationAllowed()).toBe(true);
    expect(JSON.stringify(store.writes)).not.toContain('rotated-access');
  });

  it('allows offline restoration when stored credentials refresh but backend context is unavailable',
    async () => {
      const { coordinator, backend } = setup('stored-refresh');
      backend.implementation = async () => ({ status: 'unavailable' });

      await coordinator.start();

      expect(coordinator.getState()).toEqual({ status: 'context_unavailable' });
      expect(coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
      expect(coordinator.isOfflineCaptureRestorationAllowed()).toBe(true);
    });

  it('keeps a private offline-restoration snapshot current across a real unchanged retry publication',
    async () => {
      const { coordinator, provider } = setup('stored-refresh');
      provider.refreshImplementation = async () => {
        throw new Error('synthetic offline');
      };
      await coordinator.start();
      const snapshot = coordinator.captureOfflineRestorationSnapshot();
      expect(snapshot).toMatchObject({
        generation: expect.any(Number),
        restorationRevision: expect.any(Number),
        source: 'provider_suspended',
      });
      const published = vi.fn();
      coordinator.subscribe(published);

      await coordinator.retryContext();

      expect(published).toHaveBeenCalledTimes(1);
      expect(coordinator.getState()).toEqual({ status: 'context_unavailable' });
      expect(coordinator.isOfflineRestorationSnapshotCurrent(snapshot!)).toBe(true);
    });

  it('rotates the private restoration snapshot for credentials, authority and storage changes',
    async () => {
      const { coordinator, provider, backend, store } = setup('stored-refresh');
      backend.implementation = async () => ({ status: 'unavailable' });
      await coordinator.start();
      const initial = coordinator.captureOfflineRestorationSnapshot()!;
      expect(initial.source).toBe('backend_context_unavailable');

      await coordinator.retryContext();
      expect(coordinator.isOfflineRestorationSnapshotCurrent(initial)).toBe(true);

      await coordinator.refresh();
      expect(coordinator.getState()).toEqual({ status: 'context_unavailable' });
      expect(coordinator.isOfflineRestorationSnapshotCurrent(initial)).toBe(false);
      const afterCredentials = coordinator.captureOfflineRestorationSnapshot()!;

      backend.implementation = async () => ({ status: 'resolved', session: productSession });
      await coordinator.retryContext();
      expect(coordinator.getState()).toEqual({ status: 'authenticated', session: productSession });
      expect(coordinator.isOfflineRestorationSnapshotCurrent(afterCredentials)).toBe(false);

      backend.implementation = async () => ({ status: 'unavailable' });
      await coordinator.refresh();
      const beforeStorageFailure = coordinator.captureOfflineRestorationSnapshot()!;
      store.writeImplementation = async () => {
        throw new Error('synthetic storage failure');
      };
      await coordinator.refresh();
      expect(coordinator.getState()).toEqual({
        status: 'recovery_required',
        reason: 'session_cleanup',
      });
      expect(coordinator.isOfflineRestorationSnapshotCurrent(beforeStorageFailure)).toBe(false);
      expect(provider.signOutCalls).toBeGreaterThan(0);
    });

  it('makes parallel start calls share one restore operation', async () => {
    const { coordinator, provider } = setup('stored-refresh');
    const refresh = deferred<ProviderRefreshResult>();
    provider.refreshImplementation = () => refresh.promise;

    const first = coordinator.start();
    const second = coordinator.start();
    await vi.waitFor(() => expect(provider.refreshCalls).toHaveLength(1));
    refresh.resolve({
      status: 'refreshed',
      tokens: { accessToken: 'access', refreshToken: 'refresh' },
    });
    await Promise.all([first, second]);
    expect(provider.refreshCalls).toHaveLength(1);
    expect(provider.subscribeCalls).toBe(1);
  });

  it('makes parallel explicit refresh calls single-flight', async () => {
    const { coordinator, provider, store, backend } = setup('stored-refresh');
    await coordinator.start();
    const refresh = deferred<ProviderRefreshResult>();
    provider.refreshImplementation = () => refresh.promise;
    const initialCount = provider.refreshCalls.length;

    const first = coordinator.refresh();
    const second = coordinator.refresh();
    await vi.waitFor(() => expect(provider.refreshCalls).toHaveLength(initialCount + 1));
    refresh.resolve({
      status: 'refreshed',
      tokens: { accessToken: 'next-access', refreshToken: 'next-refresh' },
    });
    await Promise.all([first, second]);
    expect(provider.refreshCalls).toHaveLength(initialCount + 1);

    const writesBeforeEventRefresh = store.writes.length;
    const backendCallsBeforeEventRefresh = backend.accessTokens.length;
    provider.refreshImplementation = async () => {
      const tokens = { accessToken: 'event-access', refreshToken: 'event-refresh' };
      provider.emit({ type: 'token_refreshed', tokens });
      return { status: 'refreshed', tokens };
    };
    await coordinator.refresh();
    expect(store.writes.slice(writesBeforeEventRefresh)).toEqual(['event-refresh']);
    expect(backend.accessTokens.slice(backendCallsBeforeEventRefresh)).toEqual(['event-access']);
  });

  it('signs in with exact email/password while storage sees neither password nor access token', async () => {
    const { coordinator, provider, store, backend } = setup();
    const result = await coordinator.signIn('employee@example.invalid', 'exact-password');

    expect(result).toEqual({ status: 'authenticated' });
    expect(provider.signInCalls).toEqual([['employee@example.invalid', 'exact-password']]);
    expect(store.writes).toEqual(['signed-in-refresh']);
    expect(JSON.stringify(store.writes)).not.toContain('exact-password');
    expect(JSON.stringify(store.writes)).not.toContain('signed-in-access');
    expect(backend.accessTokens).toEqual(['signed-in-access']);
  });

  it('keeps normal 401 sign-in fail-closed while explicit enrollment intent opens no product authority', async () => {
    const normal = setup();
    normal.backend.implementation = async () => ({ status: 'authority_rejected' });
    await expect(normal.coordinator.signIn('employee@example.invalid', 'password'))
      .resolves.toEqual({ status: 'authority_rejected' });
    expect(normal.coordinator.getState()).toEqual({
      status: 'unauthenticated', reason: 'authority_rejected',
    });
    expect(normal.provider.signOutCalls).toBe(1);
    expect(normal.store.value).toBeNull();

    const enrollment = setup();
    enrollment.backend.implementation = async () => ({ status: 'authority_rejected' });
    await expect(enrollment.coordinator.signInForEmployeeEnrollment(
      'employee@example.invalid',
      'password',
    )).resolves.toEqual({ status: 'enrollment_required' });
    expect(enrollment.coordinator.getState()).toEqual({ status: 'enrollment_only', notice: null });
    expect(enrollment.provider.signOutCalls).toBe(0);
    expect(enrollment.store.value).toBe('signed-in-refresh');
    expect(enrollment.coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
    await expect(enrollment.coordinator.executeAuthenticatedRequest(async () => ({
      status: 'completed', value: 'must-not-run',
    }))).resolves.toEqual({ status: 'unavailable' });
  });

  it('does not enter enrollment-only after a backend transport failure', async () => {
    const { coordinator, backend } = setup();
    backend.implementation = async () => ({ status: 'unavailable' });
    await expect(coordinator.signInForEmployeeEnrollment('employee@example.invalid', 'password'))
      .resolves.toEqual({ status: 'context_unavailable' });
    expect(coordinator.getState()).toEqual({ status: 'context_unavailable' });
    expect(coordinator.isOfflineCaptureRestorationAllowed()).toBe(false);
  });

  it('redeems through an ephemeral token reader, clears input responsibility, and retains only the authority-free shell on 404', async () => {
    const { coordinator, backend, enrollment } = setup();
    backend.implementation = async () => ({ status: 'authority_rejected' });
    await coordinator.signInForEmployeeEnrollment('employee@example.invalid', 'password');
    enrollment.implementation = async () => ({ status: 'enrollment_unavailable' });

    await expect(coordinator.redeemEmployeeInvitation('canonical-secret'))
      .resolves.toEqual({ status: 'enrollment_unavailable' });
    expect(enrollment.calls).toEqual([{
      commandId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      invitationSecret: 'canonical-secret',
      accessToken: 'signed-in-access',
    }]);
    expect(coordinator.getState()).toEqual({
      status: 'enrollment_only', notice: 'enrollment_unavailable',
    });
    expect(() => enrollment.retainedReader?.()).toThrow('Employee enrollment access has expired');
  });

  it('requires the unchanged session endpoint to establish product authority after redemption', async () => {
    const { coordinator, backend, enrollment } = setup();
    let sessionAttempt = 0;
    backend.implementation = async () => (++sessionAttempt === 1
      ? { status: 'authority_rejected' }
      : { status: 'resolved', session: productSession });
    await coordinator.signInForEmployeeEnrollment('employee@example.invalid', 'password');
    enrollment.implementation = async () => ({ status: 'succeeded' });

    await expect(coordinator.redeemEmployeeInvitation('canonical-secret'))
      .resolves.toEqual({ status: 'enrolled' });
    expect(backend.accessTokens).toEqual(['signed-in-access', 'signed-in-access']);
    expect(coordinator.getState()).toEqual({ status: 'authenticated', session: productSession });
  });

  it('signs out and clears provider state when redemption rejects the provider token', async () => {
    const { coordinator, backend, enrollment, provider, store } = setup();
    backend.implementation = async () => ({ status: 'authority_rejected' });
    await coordinator.signInForEmployeeEnrollment('employee@example.invalid', 'password');
    enrollment.implementation = async () => ({ status: 'authority_rejected' });

    await expect(coordinator.redeemEmployeeInvitation('canonical-secret'))
      .resolves.toEqual({ status: 'authority_rejected' });
    expect(coordinator.getState()).toEqual({
      status: 'unauthenticated', reason: 'authority_rejected',
    });
    expect(provider.signOutCalls).toBe(1);
    expect(store.value).toBeNull();
  });

  it('rotates provider tokens inside the enrollment generation without granting context', async () => {
    const { coordinator, backend, provider, store } = setup();
    await coordinator.start();
    backend.implementation = async () => ({ status: 'authority_rejected' });
    await coordinator.signInForEmployeeEnrollment('employee@example.invalid', 'password');
    const backendCalls = backend.accessTokens.length;

    provider.emit({
      type: 'token_refreshed',
      tokens: { accessToken: 'enrollment-rotated-access', refreshToken: 'enrollment-rotated-refresh' },
    });
    await vi.waitFor(() => expect(store.value).toBe('enrollment-rotated-refresh'));
    expect(coordinator.getState()).toEqual({ status: 'enrollment_only', notice: null });
    expect(backend.accessTokens).toHaveLength(backendCalls);
    expect(coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
  });

  it('prevents duplicate concurrent sign-in submission at the capability boundary', async () => {
    const { coordinator, provider } = setup();
    const signIn = deferred<ProviderSignInResult>();
    provider.signInImplementation = () => signIn.promise;
    const first = coordinator.signIn('first@example.invalid', 'password');
    const second = coordinator.signIn('second@example.invalid', 'different');
    await vi.waitFor(() => expect(provider.signInCalls).toHaveLength(1));
    signIn.resolve({
      status: 'authenticated',
      tokens: { accessToken: 'access', refreshToken: 'refresh' },
    });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { status: 'authenticated' },
      { status: 'authenticated' },
    ]);
    expect(provider.signInCalls).toEqual([['first@example.invalid', 'password']]);
  });

  it('distinguishes invalid credentials from provider infrastructure failure without details', async () => {
    const invalid = setup();
    invalid.provider.signInImplementation = async () => ({ status: 'invalid_credentials' });
    await expect(invalid.coordinator.signIn('a@example.invalid', 'bad'))
      .resolves.toEqual({ status: 'invalid_credentials' });
    expect(invalid.coordinator.getState()).toEqual({
      status: 'unauthenticated', reason: 'invalid_credentials',
    });

    const unavailable = setup();
    unavailable.provider.signInImplementation = async () => { throw new Error('provider secret'); };
    await expect(unavailable.coordinator.signIn('a@example.invalid', 'bad'))
      .resolves.toEqual({ status: 'infrastructure_error' });
    expect(unavailable.coordinator.getState()).toEqual({
      status: 'unauthenticated', reason: 'sign_in_unavailable',
    });
  });

  it('clears a terminally rejected restored provider session', async () => {
    const { coordinator, provider, store } = setup('expired-refresh');
    provider.refreshImplementation = async () => ({ status: 'rejected' });
    await coordinator.start();
    expect(coordinator.getState()).toEqual({ status: 'unauthenticated', reason: 'not_signed_in' });
    expect(store.value).toBeNull();
    expect(provider.signOutCalls).toBe(1);

    const unavailable = setup('stored-refresh');
    unavailable.provider.refreshImplementation = async () => {
      throw new Error('provider infrastructure detail');
    };
    await unavailable.coordinator.start();
    expect(unavailable.coordinator.getState()).toEqual({ status: 'context_unavailable' });
    expect(unavailable.store.value).toBe('stored-refresh');
    expect(unavailable.coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
    expect(unavailable.coordinator.isOfflineCaptureRestorationAllowed()).toBe(true);
  });

  it('restores a suspended cold-start session through one shared retry', async () => {
    const { coordinator, provider, store, backend } = setup('stored-refresh');
    provider.refreshImplementation = async () => {
      throw new Error('provider temporarily unavailable');
    };
    await coordinator.start();
    expect(coordinator.getState()).toEqual({ status: 'context_unavailable' });

    provider.refreshImplementation = async () => ({
      status: 'refreshed',
      tokens: { accessToken: 'recovered-access', refreshToken: 'recovered-refresh' },
    });
    await Promise.all([coordinator.retryContext(), coordinator.retryContext()]);

    expect(provider.refreshCalls).toEqual(['stored-refresh', 'stored-refresh']);
    expect(backend.accessTokens).toEqual(['recovered-access']);
    expect(store.value).toBe('recovered-refresh');
    expect(coordinator.getState()).toEqual({ status: 'authenticated', session: productSession });
    expect(coordinator.captureAuthenticatedSessionSnapshot()).toEqual({
      generation: 0,
      session: productSession,
    });
  });

  it('clears product/provider state when authoritative backend rejects Membership', async () => {
    const { coordinator, provider, store, backend } = setup();
    backend.implementation = async () => ({ status: 'authority_rejected' });
    await expect(coordinator.signIn('a@example.invalid', 'password'))
      .resolves.toEqual({ status: 'authority_rejected' });
    expect(coordinator.getState()).toEqual({
      status: 'unauthenticated', reason: 'authority_rejected',
    });
    expect(store.value).toBeNull();
    expect(provider.signOutCalls).toBe(1);

    const failingStorage = setup();
    failingStorage.backend.implementation = async () => ({ status: 'authority_rejected' });
    failingStorage.store.clearImplementation = async () => {
      if (failingStorage.store.clearCalls > 1) {
        throw new Error('secure storage unavailable');
      }
    };
    await failingStorage.coordinator.signIn('a@example.invalid', 'password');
    expect(failingStorage.coordinator.getState()).toEqual({
      status: 'recovery_required', reason: 'session_cleanup',
    });
    expect(failingStorage.provider.signOutCalls).toBe(1);
  });

  it('retains a retryable context-unavailable gate and resolves it without re-authenticating', async () => {
    const { coordinator, provider, store, backend } = setup();
    backend.implementation = async () => ({ status: 'unavailable' });
    await expect(coordinator.signIn('a@example.invalid', 'password'))
      .resolves.toEqual({ status: 'context_unavailable' });
    expect(coordinator.getState()).toEqual({ status: 'context_unavailable' });
    expect(store.value).toBe('signed-in-refresh');
    expect(coordinator.isOfflineCaptureRestorationAllowed()).toBe(false);

    backend.implementation = async () => ({ status: 'resolved', session: productSession });
    await Promise.all([coordinator.retryContext(), coordinator.retryContext()]);
    expect(coordinator.getState()).toEqual({ status: 'authenticated', session: productSession });
    expect(provider.signInCalls).toHaveLength(1);
    expect(backend.accessTokens).toEqual(['signed-in-access', 'signed-in-access']);
  });

  it('maps a thrown backend call to the same closed retryable context state', async () => {
    const { coordinator, backend } = setup();
    backend.implementation = async () => { throw new Error('network detail'); };
    await expect(coordinator.signIn('a@example.invalid', 'password'))
      .resolves.toEqual({ status: 'context_unavailable' });
    expect(coordinator.getState()).toEqual({ status: 'context_unavailable' });
    expect(coordinator.isOfflineCaptureRestorationAllowed()).toBe(false);
  });

  it('sign-out removes SecureStore and in-memory authority even if provider cleanup fails', async () => {
    const { coordinator, provider, store } = setup();
    await coordinator.signIn('a@example.invalid', 'password');
    provider.signOutImplementation = async () => { throw new Error('network'); };
    await coordinator.signOut();
    expect(store.value).toBeNull();
    expect(coordinator.getState()).toEqual({ status: 'signed_out' });
  });

  it('fails closed and cleans provider state when refresh-token persistence fails', async () => {
    const { coordinator, provider, store } = setup();
    store.writeImplementation = async () => { throw new Error('secure storage unavailable'); };
    await expect(coordinator.signIn('a@example.invalid', 'password'))
      .resolves.toEqual({ status: 'infrastructure_error' });
    expect(coordinator.getState()).toEqual({
      status: 'unauthenticated', reason: 'sign_in_unavailable',
    });
    expect(store.value).toBeNull();
    expect(provider.signOutCalls).toBe(1);
  });

  it('re-resolves authority after TOKEN_REFRESHED and clears a newly rejected Membership', async () => {
    const { coordinator, provider, store, backend } = setup();
    await coordinator.start();
    await coordinator.signIn('a@example.invalid', 'password');
    backend.implementation = async () => ({ status: 'authority_rejected' });

    provider.emit({
      type: 'token_refreshed',
      tokens: { accessToken: 'auto-access', refreshToken: 'auto-refresh' },
    });

    await vi.waitFor(() => expect(coordinator.getState()).toEqual({
      status: 'unauthenticated', reason: 'authority_rejected',
    }));
    expect(backend.accessTokens.at(-1)).toBe('auto-access');
    expect(store.value).toBeNull();
    expect(provider.signOutCalls).toBe(1);
  });

  it('orders auth-state refresh writes so the newest rotation wins', async () => {
    const { coordinator, provider, store } = setup();
    await coordinator.start();
    await coordinator.signIn('a@example.invalid', 'password');
    const firstWrite = deferred<void>();
    store.writeImplementation = async (value) => {
      if (value === 'event-refresh-1') {
        await firstWrite.promise;
      }
    };

    provider.emit({
      type: 'token_refreshed',
      tokens: { accessToken: 'event-access-1', refreshToken: 'event-refresh-1' },
    });
    // Exercise a native write already in flight; queued obsolete writes are now skipped (D-133).
    await vi.waitFor(() => expect(store.writes).toContain('event-refresh-1'));
    provider.emit({
      type: 'token_refreshed',
      tokens: { accessToken: 'event-access-2', refreshToken: 'event-refresh-2' },
    });
    firstWrite.resolve();
    await vi.waitFor(() => expect(store.value).toBe('event-refresh-2'));
    expect(store.writes.slice(-2)).toEqual(['event-refresh-1', 'event-refresh-2']);
  });

  it('does not let a stale refresh failure suspend a newer provider event', async () => {
    const { coordinator, provider, store } = setup();
    await coordinator.start();
    await coordinator.signIn('a@example.invalid', 'password');
    const refresh = deferred<ProviderRefreshResult>();
    provider.refreshImplementation = () => refresh.promise;
    const refreshing = coordinator.refresh();
    await vi.waitFor(() => expect(provider.refreshCalls).toEqual(['signed-in-refresh']));

    provider.emit({
      type: 'token_refreshed',
      tokens: { accessToken: 'event-access', refreshToken: 'event-refresh' },
    });
    refresh.reject(new Error('stale provider failure'));
    await refreshing;

    expect(store.value).toBe('event-refresh');
    expect(coordinator.getState()).toEqual({ status: 'authenticated', session: productSession });
    expect(coordinator.captureAuthenticatedSessionSnapshot()).not.toBeNull();
  });

  it('ignores a stale backend rejection after a newer provider token was accepted', async () => {
    const { coordinator, provider, backend } = setup();
    await coordinator.start();
    await coordinator.signIn('a@example.invalid', 'password');
    const oldResolution = deferred<BackendSessionResolution>();
    backend.implementation = (token) => token === 'old-event-access'
      ? oldResolution.promise
      : Promise.resolve({ status: 'resolved', session: productSession });

    provider.emit({
      type: 'token_refreshed',
      tokens: { accessToken: 'old-event-access', refreshToken: 'old-event-refresh' },
    });
    await vi.waitFor(() => expect(backend.accessTokens).toContain('old-event-access'));
    provider.emit({
      type: 'token_refreshed',
      tokens: { accessToken: 'new-event-access', refreshToken: 'new-event-refresh' },
    });
    await vi.waitFor(() => expect(backend.accessTokens).toContain('new-event-access'));
    oldResolution.resolve({ status: 'authority_rejected' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(coordinator.getState()).toEqual({ status: 'authenticated', session: productSession });
    expect(provider.signOutCalls).toBe(0);
  });

  it('prevents a delayed restore from repopulating state after sign-out', async () => {
    const { coordinator, provider, store } = setup('stored-refresh');
    const refresh = deferred<ProviderRefreshResult>();
    provider.refreshImplementation = () => refresh.promise;
    const restoring = coordinator.start();
    await vi.waitFor(() => expect(provider.refreshCalls).toEqual(['stored-refresh']));

    const signingOut = coordinator.signOut();
    refresh.resolve({
      status: 'refreshed',
      tokens: { accessToken: 'late-access', refreshToken: 'late-refresh' },
    });
    await Promise.all([restoring, signingOut]);
    expect(coordinator.getState()).toEqual({ status: 'signed_out' });
    expect(store.value).toBeNull();
    expect(store.writes).not.toContain('late-refresh');
  });

  it('ignores provider token events after sign-out', async () => {
    const { coordinator, provider, store, backend } = setup();
    await coordinator.start();
    await coordinator.signOut();
    provider.emit({
      type: 'token_refreshed',
      tokens: { accessToken: 'late-access', refreshToken: 'late-refresh' },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.value).toBeNull();
    expect(backend.accessTokens).toEqual([]);
    expect(coordinator.getState()).toEqual({ status: 'signed_out' });
  });

  it('prevents a stopped delayed start from opening authority and can restart cleanly', async () => {
    const { coordinator, store, provider } = setup();
    const availability = deferred<boolean>();
    store.availableImplementation = () => availability.promise;
    const starting = coordinator.start();
    coordinator.stop();
    availability.resolve(true);
    await starting;
    expect(provider.refreshCalls).toEqual([]);
    expect(provider.unsubscribeCalls).toBe(1);

    store.availableImplementation = async () => true;
    await coordinator.start();
    expect(coordinator.getState()).toEqual({ status: 'unauthenticated', reason: 'not_signed_in' });
    expect(provider.subscribeCalls).toBe(2);
  });

  it('exposes the access token only through an attempt-scoped reader that expires afterwards', async () => {
    const { coordinator } = setup();
    await coordinator.signIn('employee@example.invalid', 'password');
    let retainedReader: (() => string) | null = null;

    await expect(coordinator.executeAuthenticatedRequest(async (readAccessToken) => {
      retainedReader = readAccessToken;
      expect(readAccessToken()).toBe('signed-in-access');
      return { status: 'completed', value: 'accepted' };
    })).resolves.toEqual({ status: 'completed', value: 'accepted' });

    expect(() => retainedReader?.()).toThrow('access has expired');
  });

  it('refreshes and re-resolves authority once before one authenticated retry', async () => {
    const { coordinator, provider, backend, store } = setup();
    await coordinator.signIn('employee@example.invalid', 'password');
    const tokens: string[] = [];

    await expect(coordinator.executeAuthenticatedRequest(async (readAccessToken) => {
      const token = readAccessToken();
      tokens.push(token);
      return token === 'signed-in-access'
        ? { status: 'authority_rejected' }
        : { status: 'completed', value: 'server-result' };
    })).resolves.toEqual({ status: 'completed', value: 'server-result' });

    expect(tokens).toEqual(['signed-in-access', 'rotated-access']);
    expect(provider.refreshCalls).toEqual(['signed-in-refresh']);
    expect(backend.accessTokens).toEqual(['signed-in-access', 'rotated-access']);
    expect(store.value).toBe('rotated-refresh');
  });

  it('shares one refresh and token rotation across concurrent 401 operations', async () => {
    const { coordinator, provider } = setup();
    await coordinator.signIn('employee@example.invalid', 'password');
    const refresh = deferred<ProviderRefreshResult>();
    provider.refreshImplementation = () => refresh.promise;
    const attempts = [0, 0, 0];

    const operations = attempts.map(async (_value, index) => coordinator.executeAuthenticatedRequest(
      async (readAccessToken) => {
        attempts[index] += 1;
        return readAccessToken() === 'signed-in-access'
          ? { status: 'authority_rejected' as const }
          : { status: 'completed' as const, value: `result-${index}` };
      },
    ));
    await vi.waitFor(() => expect(provider.refreshCalls).toEqual(['signed-in-refresh']));
    refresh.resolve({
      status: 'refreshed',
      tokens: { accessToken: 'shared-access', refreshToken: 'shared-refresh' },
    });

    await expect(Promise.all(operations)).resolves.toEqual([
      { status: 'completed', value: 'result-0' },
      { status: 'completed', value: 'result-1' },
      { status: 'completed', value: 'result-2' },
    ]);
    expect(provider.refreshCalls).toHaveLength(1);
    expect(attempts).toEqual([2, 2, 2]);
  });

  it('clears local authority after a second 401 and never performs a third attempt', async () => {
    const { coordinator, provider, store } = setup();
    await coordinator.signIn('employee@example.invalid', 'password');
    let attempts = 0;

    await expect(coordinator.executeAuthenticatedRequest(async (readAccessToken) => {
      readAccessToken();
      attempts += 1;
      return { status: 'authority_rejected' };
    })).resolves.toEqual({ status: 'authority_rejected' });

    expect(attempts).toBe(2);
    expect(provider.refreshCalls).toEqual(['signed-in-refresh']);
    expect(provider.signOutCalls).toBe(1);
    expect(store.value).toBeNull();
    expect(coordinator.getState()).toEqual({
      status: 'unauthenticated', reason: 'authority_rejected',
    });
  });

  it('does not retry or discard the refresh token when 401 renewal infrastructure fails', async () => {
    const { coordinator, provider, store } = setup();
    await coordinator.signIn('employee@example.invalid', 'password');
    provider.refreshImplementation = async () => { throw new Error('provider detail'); };
    let attempts = 0;

    await expect(coordinator.executeAuthenticatedRequest(async () => {
      attempts += 1;
      return { status: 'authority_rejected' };
    })).resolves.toEqual({ status: 'unavailable' });

    expect(attempts).toBe(1);
    expect(store.value).toBe('signed-in-refresh');
    expect(coordinator.getState()).toEqual({ status: 'context_unavailable' });
    expect(coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
    expect(coordinator.isOfflineCaptureRestorationAllowed()).toBe(true);
  });

  it('does not retry when renewed server context is unavailable and keeps the rotation', async () => {
    const { coordinator, backend, store } = setup();
    await coordinator.signIn('employee@example.invalid', 'password');
    backend.implementation = async (accessToken) => accessToken === 'rotated-access'
      ? { status: 'unavailable' }
      : { status: 'resolved', session: productSession };
    let attempts = 0;

    await expect(coordinator.executeAuthenticatedRequest(async () => {
      attempts += 1;
      return { status: 'authority_rejected' };
    })).resolves.toEqual({ status: 'unavailable' });

    expect(attempts).toBe(1);
    expect(store.value).toBe('rotated-refresh');
    expect(coordinator.getState()).toEqual({ status: 'context_unavailable' });
  });

  it('clears authority without retry when renewed server context rejects Membership', async () => {
    const { coordinator, backend, provider, store } = setup();
    await coordinator.signIn('employee@example.invalid', 'password');
    backend.implementation = async (accessToken) => accessToken === 'rotated-access'
      ? { status: 'authority_rejected' }
      : { status: 'resolved', session: productSession };
    let attempts = 0;

    await expect(coordinator.executeAuthenticatedRequest(async () => {
      attempts += 1;
      return { status: 'authority_rejected' };
    })).resolves.toEqual({ status: 'authority_rejected' });

    expect(attempts).toBe(1);
    expect(store.value).toBeNull();
    expect(provider.signOutCalls).toBe(1);
    expect(coordinator.getState()).toEqual({
      status: 'unauthenticated', reason: 'authority_rejected',
    });
  });

  it('uses an already rotated provider token without starting a redundant refresh', async () => {
    const { coordinator, provider, backend } = setup();
    await coordinator.start();
    await coordinator.signIn('employee@example.invalid', 'password');
    const firstAttempt = deferred<void>();
    const seenTokens: string[] = [];

    const operation = coordinator.executeAuthenticatedRequest(async (readAccessToken) => {
      const token = readAccessToken();
      seenTokens.push(token);
      if (token === 'signed-in-access') {
        await firstAttempt.promise;
        return { status: 'authority_rejected' };
      }
      return { status: 'completed', value: 'rotated-result' };
    });
    provider.emit({
      type: 'token_refreshed',
      tokens: { accessToken: 'event-access', refreshToken: 'event-refresh' },
    });
    await vi.waitFor(() => expect(backend.accessTokens).toContain('event-access'));
    firstAttempt.resolve();

    await expect(operation).resolves.toEqual({ status: 'completed', value: 'rotated-result' });
    expect(seenTokens).toEqual(['signed-in-access', 'event-access']);
    expect(provider.refreshCalls).toEqual([]);
  });

  it('does not clear a newer provider session when a retried 401 belongs to an old token', async () => {
    const { coordinator, provider, backend, store } = setup();
    await coordinator.start();
    await coordinator.signIn('employee@example.invalid', 'password');
    const retry = deferred<void>();
    let attempts = 0;

    const operation = coordinator.executeAuthenticatedRequest(async () => {
      attempts += 1;
      if (attempts === 2) {
        await retry.promise;
      }
      return { status: 'authority_rejected' };
    });
    await vi.waitFor(() => expect(attempts).toBe(2));
    provider.emit({
      type: 'token_refreshed',
      tokens: { accessToken: 'newest-access', refreshToken: 'newest-refresh' },
    });
    await vi.waitFor(() => expect(backend.accessTokens).toContain('newest-access'));
    retry.resolve();

    await expect(operation).resolves.toEqual({ status: 'unavailable' });
    expect(coordinator.getState()).toEqual({ status: 'authenticated', session: productSession });
    expect(store.value).toBe('newest-refresh');
    expect(provider.signOutCalls).toBe(0);
  });

  it('never replays an old-generation request under a newly signed-in session', async () => {
    const { coordinator, provider, backend, store } = setup();
    await coordinator.start();
    await coordinator.signIn('user-a@example.invalid', 'password-a');
    const firstAttempt = deferred<void>();
    const eventResolution = deferred<BackendSessionResolution>();
    backend.implementation = (accessToken) => accessToken === 'event-access'
      ? eventResolution.promise
      : Promise.resolve({ status: 'resolved', session: productSession });
    const seenTokens: string[] = [];

    const oldOperation = coordinator.executeAuthenticatedRequest(async (readAccessToken) => {
      seenTokens.push(readAccessToken());
      await firstAttempt.promise;
      return { status: 'authority_rejected' };
    });
    provider.emit({
      type: 'token_refreshed',
      tokens: { accessToken: 'event-access', refreshToken: 'event-refresh' },
    });
    await vi.waitFor(() => expect(backend.accessTokens).toContain('event-access'));
    firstAttempt.resolve();

    await coordinator.signOut();
    provider.signInImplementation = async () => ({
      status: 'authenticated',
      tokens: { accessToken: 'user-b-access', refreshToken: 'user-b-refresh' },
    });
    await expect(coordinator.signIn('user-b@example.invalid', 'password-b'))
      .resolves.toEqual({ status: 'authenticated' });
    eventResolution.resolve({ status: 'resolved', session: productSession });

    // Logout now hides identity and authority immediately, before provider cleanup finishes.
    await expect(oldOperation).resolves.toEqual({ status: 'authority_rejected' });
    expect(seenTokens).toEqual(['signed-in-access']);
    expect(store.value).toBe('user-b-refresh');
    expect(coordinator.getState()).toEqual({ status: 'authenticated', session: productSession });
  });

  it('drains every newer provider event before retrying with the latest resolved token', async () => {
    const { coordinator, provider, backend } = setup();
    await coordinator.start();
    await coordinator.signIn('employee@example.invalid', 'password');
    const firstAttempt = deferred<void>();
    const firstEventResolution = deferred<BackendSessionResolution>();
    const secondEventResolution = deferred<BackendSessionResolution>();
    backend.implementation = (accessToken) => {
      if (accessToken === 'event-access-1') {
        return firstEventResolution.promise;
      }
      if (accessToken === 'event-access-2') {
        return secondEventResolution.promise;
      }
      return Promise.resolve({ status: 'resolved', session: productSession });
    };
    const seenTokens: string[] = [];

    const operation = coordinator.executeAuthenticatedRequest(async (readAccessToken) => {
      const token = readAccessToken();
      seenTokens.push(token);
      if (token === 'signed-in-access') {
        await firstAttempt.promise;
        return { status: 'authority_rejected' };
      }
      return { status: 'completed', value: 'latest-result' };
    });
    provider.emit({
      type: 'token_refreshed',
      tokens: { accessToken: 'event-access-1', refreshToken: 'event-refresh-1' },
    });
    await vi.waitFor(() => expect(backend.accessTokens).toContain('event-access-1'));
    firstAttempt.resolve();
    provider.emit({
      type: 'token_refreshed',
      tokens: { accessToken: 'event-access-2', refreshToken: 'event-refresh-2' },
    });
    await vi.waitFor(() => expect(backend.accessTokens).toContain('event-access-2'));
    firstEventResolution.resolve({ status: 'resolved', session: productSession });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seenTokens).toEqual(['signed-in-access']);
    secondEventResolution.resolve({ status: 'resolved', session: productSession });

    await expect(operation).resolves.toEqual({ status: 'completed', value: 'latest-result' });
    expect(seenTokens).toEqual(['signed-in-access', 'event-access-2']);
    expect(provider.refreshCalls).toEqual([]);
  });

  it('contains every late concurrent result after a shared 401 renewal enters fail-state', async () => {
    const { coordinator, provider } = setup();
    await coordinator.signIn('employee@example.invalid', 'password');
    provider.refreshImplementation = async () => { throw new Error('provider unavailable'); };
    const lateUnauthorized = deferred<void>();
    const lateCompleted = deferred<void>();
    let firstAttempts = 0;
    let unauthorizedAttempts = 0;
    let completedAttempts = 0;

    const first = coordinator.executeAuthenticatedRequest(async () => {
      firstAttempts += 1;
      return { status: 'authority_rejected' };
    });
    const second = coordinator.executeAuthenticatedRequest(async () => {
      unauthorizedAttempts += 1;
      await lateUnauthorized.promise;
      return { status: 'authority_rejected' };
    });
    const third = coordinator.executeAuthenticatedRequest(async () => {
      completedAttempts += 1;
      await lateCompleted.promise;
      return { status: 'completed', value: 'stale-result' };
    });
    await expect(first).resolves.toEqual({ status: 'unavailable' });
    expect(coordinator.getState()).toEqual({ status: 'context_unavailable' });
    expect(coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
    lateUnauthorized.resolve();
    lateCompleted.resolve();

    await expect(second).resolves.toEqual({ status: 'unavailable' });
    await expect(third).resolves.toEqual({ status: 'unavailable' });
    expect(provider.refreshCalls).toEqual(['signed-in-refresh']);
    expect(firstAttempts).toBe(1);
    expect(unauthorizedAttempts).toBe(1);
    expect(completedAttempts).toBe(1);
  });

  it('keeps the private authenticated snapshot current only for its exact session generation', async () => {
    const { coordinator } = setup();
    expect(coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
    await coordinator.signIn('employee@example.invalid', 'password');
    const snapshot = coordinator.captureAuthenticatedSessionSnapshot();
    expect(snapshot).not.toBeNull();
    expect(coordinator.isAuthenticatedSessionSnapshotCurrent(snapshot!)).toBe(true);

    await coordinator.signOut();
    expect(coordinator.isAuthenticatedSessionSnapshotCurrent(snapshot!)).toBe(false);
    await coordinator.signIn('employee@example.invalid', 'password');
    expect(coordinator.isAuthenticatedSessionSnapshotCurrent(snapshot!)).toBe(false);
    expect(coordinator.captureAuthenticatedSessionSnapshot()!.generation)
      .toBeGreaterThan(snapshot!.generation);
  });

  it('retains the authority for a pending operation when only the work mode switch changes', async () => {
    const {coordinator,backend} = setup();
    await coordinator.signIn('employee@example.invalid','password');
    const before = coordinator.captureAuthenticatedSessionSnapshot()!;
    backend.implementation = async () => ({status:'resolved',session:{...productSession,workModeEnabled:true}});
    await coordinator.refresh();
    expect(coordinator.captureAuthenticatedSessionSnapshot()).toMatchObject({generation:before.generation,session:{workModeEnabled:true}});
    expect(coordinator.isAuthenticatedSessionSnapshotCurrent(before)).toBe(true);
  });

  it('invalidates a private snapshot when authoritative Membership context changes', async () => {
    const { coordinator, backend } = setup();
    await coordinator.signIn('employee@example.invalid', 'password');
    const snapshot = coordinator.captureAuthenticatedSessionSnapshot()!;
    backend.implementation = async () => ({
      status: 'resolved',
      session: {
        ...productSession,
        membershipId: '12000000-0000-4000-8000-000000000202',
        organizationId: '00000000-0000-4000-8000-000000000202',
      },
    });

    await coordinator.refresh();

    expect(coordinator.isAuthenticatedSessionSnapshotCurrent(snapshot)).toBe(false);
    expect(coordinator.captureAuthenticatedSessionSnapshot()!.session.organizationId)
      .toBe('00000000-0000-4000-8000-000000000202');
  });
});


describe('T-065 cold start deadline', () => {
  it('opens offline capture within three seconds while the provider remains pending', async () => {
    const { coordinator, provider } = setup('retained-refresh');
    const pending = deferred<ProviderRefreshResult>();
    provider.refreshImplementation = () => pending.promise;
    const startedAt = performance.now();
    let offlineAt: number | null = null;
    coordinator.subscribe(() => {
      if (coordinator.captureOfflineRestorationSnapshot() !== null && offlineAt === null) {
        offlineAt = performance.now() - startedAt;
      }
    });
    const starting = coordinator.start();
    try {
      await new Promise(resolve => setTimeout(resolve, 3100));
      console.info('T-065 cold start measurement:', JSON.stringify({ observedMilliseconds: Math.round(performance.now() - startedAt), offlineAt, state: coordinator.getState().status }));
      expect(coordinator.getState().status).toBe('context_unavailable');
      expect(offlineAt).not.toBeNull();
      expect(offlineAt!).toBeLessThanOrEqual(3000);
      expect(coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
      pending.resolve({ status: 'refreshed', tokens: { accessToken: 'confirmed-access', refreshToken: 'rotated-refresh' } });
      await starting;
      await vi.waitFor(() => expect(coordinator.getState().status).toBe('authenticated'));
    } finally {
      pending.resolve({ status: 'rejected' });
      coordinator.stop();
    }
  });
});


describe('T-065 confirmed identity lifecycle', () => {
  const identity = { providerUserId: 'provider-a', email: 'server-a@example.invalid' };
  const tokens = { accessToken: 'identity-access', refreshToken: 'identity-refresh', identity };

  it('stores only the provider email after the product server has confirmed the session', async () => {
    const { coordinator, provider, backend, store } = setup();
    const confirmation = deferred<BackendSessionResolution>();
    provider.signInImplementation = async () => ({ status: 'authenticated', tokens });
    backend.implementation = () => confirmation.promise;
    await coordinator.start();
    const signingIn = coordinator.signIn('untrusted-input@example.invalid', 'password');
    await vi.waitFor(() => expect(backend.accessTokens).toContain(tokens.accessToken));
    expect(store.identity).toBeNull();
    expect(coordinator.getState()).not.toHaveProperty('identityLabel');
    confirmation.resolve({ status: 'resolved', session: productSession });
    await signingIn;
    expect(store.identity).toEqual(identity);
    expect(coordinator.getState()).toMatchObject({ identityLabel: identity.email });
    await coordinator.signOut();
    expect(store.identity).toBeNull();
    expect(store.value).toBeNull();
    expect(coordinator.getState()).not.toHaveProperty('identityLabel');
  });

  it.each(['unavailable', 'authority_rejected'] as const)('does not store an identity on backend %s', async status => {
    const { coordinator, provider, backend, store } = setup();
    provider.signInImplementation = async () => ({ status: 'authenticated', tokens });
    backend.implementation = async () => ({ status });
    await coordinator.start();
    await coordinator.signIn('input@example.invalid', 'password');
    expect(store.identity).toBeNull();
    expect(coordinator.getState()).not.toHaveProperty('identityLabel');
  });

  it('clears the previous identity before an account switch and rejects its late confirmation', async () => {
    const { coordinator, provider, backend, store } = setup();
    provider.signInImplementation = async () => ({ status: 'authenticated', tokens });
    await coordinator.start();
    await coordinator.signIn('a@example.invalid', 'password');
    const oldConfirmation = deferred<BackendSessionResolution>();
    backend.implementation = () => oldConfirmation.promise;
    provider.emit({ type: 'token_refreshed', tokens: { ...tokens, accessToken: 'old-late' } });
    await vi.waitFor(() => expect(backend.accessTokens).toContain('old-late'));
    const newSignIn = deferred<ProviderSignInResult>();
    provider.signInImplementation = () => newSignIn.promise;
    const switching = coordinator.signIn('b@example.invalid', 'password');
    await vi.waitFor(() => expect(store.identity).toBeNull());
    expect(coordinator.getState()).not.toHaveProperty('identityLabel');
    oldConfirmation.resolve({ status: 'resolved', session: productSession });
    const identityB = { providerUserId: 'provider-b', email: 'server-b@example.invalid' };
    backend.implementation = async () => ({ status: 'resolved', session: { ...productSession, userId: 'user-b' } });
    newSignIn.resolve({ status: 'authenticated', tokens: { ...tokens, identity: identityB } });
    await switching;
    expect(store.identity).toEqual(identityB);
    expect(coordinator.getState()).toMatchObject({ identityLabel: identityB.email });
    coordinator.stop();
  });

  it('hides identity immediately on a provider account change until the new server confirmation', async () => {
    const { coordinator, provider, backend, store } = setup();
    provider.signInImplementation = async () => ({ status: 'authenticated', tokens });
    await coordinator.start();
    await coordinator.signIn('a@example.invalid', 'password');
    const pending = deferred<BackendSessionResolution>();
    backend.implementation = () => pending.promise;
    provider.emit({ type: 'token_refreshed', tokens: { ...tokens,
      identity: { providerUserId: 'provider-b', email: 'b@example.invalid' } } });
    await vi.waitFor(() => expect(store.identity).toBeNull());
    expect(coordinator.getState()).not.toHaveProperty('identityLabel');
    expect(coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
    expect(coordinator.captureOfflineRestorationSnapshot()).toBeNull();
    pending.resolve({ status: 'authority_rejected' });
    await vi.waitFor(() => expect(coordinator.getState().status).toBe('unauthenticated'));
    coordinator.stop();
  });

  it('restores only the confirmed label offline, and logout prevents a late refresh from restoring it', async () => {
    vi.useFakeTimers();
    const { coordinator, provider, store } = setup('retained-refresh');
    store.identity = identity;
    const pending = deferred<ProviderRefreshResult>();
    provider.refreshImplementation = () => pending.promise;
    try {
      const starting = coordinator.start();
      await vi.advanceTimersByTimeAsync(3000);
      await starting;
      expect(coordinator.getState()).toEqual({ status: 'context_unavailable', identityLabel: identity.email });
      expect(coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
      expect(coordinator.captureOfflineRestorationSnapshot()).not.toBeNull();
      const signOut = coordinator.signOut();
      expect(coordinator.getState()).toEqual({ status: 'signed_out' });
      await vi.advanceTimersByTimeAsync(0);
      expect(store.identity).toBeNull();
      pending.resolve({ status: 'refreshed', tokens });
      await signOut;
      expect(store.identity).toBeNull();
      expect(coordinator.getState()).toEqual({ status: 'signed_out' });
    } finally { coordinator.stop(); vi.useRealTimers(); }
  });

  it('also opens offline while the backend is pending and accepts its eventual confirmation', async () => {
    vi.useFakeTimers();
    const { coordinator, provider, backend, store } = setup('retained-refresh');
    store.identity = identity;
    provider.refreshImplementation = async () => ({ status: 'refreshed', tokens });
    const pending = deferred<BackendSessionResolution>();
    backend.implementation = () => pending.promise;
    try {
      const starting = coordinator.start();
      await vi.advanceTimersByTimeAsync(3000);
      await starting;
      expect(coordinator.getState()).toEqual({ status: 'context_unavailable', identityLabel: identity.email });
      expect(coordinator.captureOfflineRestorationSnapshot()?.source).toBe('backend_context_unavailable');
      const request = vi.fn();
      await expect(coordinator.executeAuthenticatedRequest(request)).resolves.toEqual({ status: 'unavailable' });
      expect(request).not.toHaveBeenCalled();
      pending.resolve({ status: 'resolved', session: productSession });
      await vi.advanceTimersByTimeAsync(0);
      expect(coordinator.getState()).toMatchObject({ status: 'authenticated', identityLabel: identity.email });
    } finally { coordinator.stop(); vi.useRealTimers(); }
  });

  it('cancels the display deadline on stop and never opens offline without a retained token', async () => {
    vi.useFakeTimers();
    try {
      const missing = setup();
      await missing.coordinator.start();
      await vi.advanceTimersByTimeAsync(60000);
      expect(missing.coordinator.captureOfflineRestorationSnapshot()).toBeNull();
      missing.coordinator.stop();
      const stopped = setup('retained-refresh');
      const pending = deferred<ProviderRefreshResult>();
      stopped.provider.refreshImplementation = () => pending.promise;
      void stopped.coordinator.start();
      await vi.advanceTimersByTimeAsync(1000);
      stopped.coordinator.stop();
      await vi.advanceTimersByTimeAsync(60000);
      expect(stopped.coordinator.captureOfflineRestorationSnapshot()).toBeNull();
      pending.resolve({ status: 'refreshed', tokens });
      await vi.advanceTimersByTimeAsync(0);
      expect(stopped.coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});


it('T-065 preserves usable offline capture between a late provider response and a late backend response', async () => {
  vi.useFakeTimers();
  const { coordinator, provider, backend, store } = setup('retained-refresh');
  const identity = { providerUserId: 'provider-a', email: 'server@example.invalid' };
  store.identity = identity;
  const auth = deferred<ProviderRefreshResult>();
  const context = deferred<BackendSessionResolution>();
  provider.refreshImplementation = () => auth.promise;
  backend.implementation = () => context.promise;
  try {
    const starting = coordinator.start();
    await vi.advanceTimersByTimeAsync(3000);
    await starting;
    const offline = coordinator.captureOfflineRestorationSnapshot()!;
    expect(offline).not.toBeNull();
    auth.resolve({ status: 'refreshed', tokens: { accessToken: 'renewed-access', refreshToken: 'renewed-refresh', identity } });
    await vi.advanceTimersByTimeAsync(10000);
    expect(backend.accessTokens).toContain('renewed-access');
    expect(coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
    // The same retained account remains usable while only its provider, not the backend,
    // has answered. Invalidating this snapshot silently disables every offline trigger.
    expect(coordinator.isOfflineRestorationSnapshotCurrent(offline)).toBe(true);
    expect(coordinator.getState()).toEqual({ status: 'context_unavailable', identityLabel: identity.email });
    context.resolve({ status: 'resolved', session: productSession });
    await vi.advanceTimersByTimeAsync(0);
    expect(coordinator.getState().status).toBe('authenticated');
    expect(coordinator.isOfflineRestorationSnapshotCurrent(offline)).toBe(false);
  } finally { coordinator.stop(); vi.useRealTimers(); }
});


it('T-065 applies an expired display deadline when secure identity storage completes late', async () => {
  vi.useFakeTimers();
  const { coordinator, provider, store } = setup('retained-refresh');
  const identity = { providerUserId: 'provider-a', email: 'server@example.invalid' };
  const reading = deferred<typeof identity>();
  const auth = deferred<ProviderRefreshResult>();
  vi.spyOn(store, 'readIdentity').mockImplementation(() => reading.promise);
  provider.refreshImplementation = () => auth.promise;
  try {
    const starting = coordinator.start();
    await vi.advanceTimersByTimeAsync(2100);
    await starting;
    expect(provider.refreshCalls).toEqual([]);
    reading.resolve(identity);
    await vi.advanceTimersByTimeAsync(0);
    expect(coordinator.getState()).toEqual({ status: 'context_unavailable', identityLabel: identity.email });
    expect(coordinator.captureOfflineRestorationSnapshot()).not.toBeNull();
    expect(coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
    auth.resolve({ status: 'rejected' });
    await vi.advanceTimersByTimeAsync(0);
    expect(store.identity).toBeNull();
    expect(coordinator.getState()).not.toHaveProperty('identityLabel');
  } finally { coordinator.stop(); vi.useRealTimers(); }
});


describe('T-115 recovery', () => {
  const identity = {providerUserId:'provider-A', email:'a@example.invalid'};
  function confirmed() {
    const h = setup('stored-refresh');
    h.store.identity = identity;
    h.provider.refreshImplementation = async () => ({status:'refreshed', tokens:{accessToken:'access', refreshToken:'renewed', identity}});
    return h;
  }
  it('retries a failed startup via initializing and reloads the confirmed identity', async () => {
    const h=confirmed();
    h.store.readImplementation=async()=>{throw new Error('locked');};
    await h.coordinator.start();
    expect(h.coordinator.getState().status).toBe('runtime_unavailable');
    h.store.readImplementation=async()=>h.store.value;
    const states:string[]=[];h.coordinator.subscribe(()=>states.push(h.coordinator.getState().status));
    await h.coordinator.retryContext();
    expect(states).toContain('initializing');
    expect(h.coordinator.getState()).toMatchObject({status:'authenticated',identityLabel:identity.email});
    expect(h.store.identity).toEqual(identity);
    expect(h.provider.signOutCalls).toBe(0);
  });
  it('contains a throwing listener without changing session authority',async()=>{
    const h=confirmed();const other=vi.fn();
    h.coordinator.subscribe(()=>{throw new Error('listener');});h.coordinator.subscribe(other);
    await expect(h.coordinator.start()).resolves.toBeUndefined();
    expect(h.coordinator.getState().status).toBe('authenticated');expect(other).toHaveBeenCalled();
  });
  it('retains a same-account renewal and retries only its newest token without another refresh',async()=>{
    const h=confirmed();await h.coordinator.start();
    const clears=h.store.clearCalls;
    h.store.writeImplementation=async()=>{throw new Error('locked');};
    h.provider.emit({type:'token_refreshed',tokens:{accessToken:'access2',refreshToken:'refresh2',identity}});
    await vi.waitFor(()=>expect(h.store.writes).toContain('refresh2'));
    await new Promise(r=>setTimeout(r,0));
    expect(h.coordinator.getState().status).toBe('authenticated');
    expect(h.store.clearCalls).toBe(clears);expect(h.provider.signOutCalls).toBe(0);
    const refreshes=h.provider.refreshCalls.length;
    await h.coordinator.refresh();expect(h.provider.refreshCalls).toHaveLength(refreshes);
    await expect(h.coordinator.executeAuthenticatedRequest(async()=>({status:'authority_rejected'})))
      .resolves.toEqual({status:'unavailable'});
    h.store.writeImplementation=async()=>{};
    await h.coordinator.retryContext();
    expect(h.store.value).toBe('refresh2');expect(h.store.identity).toEqual(identity);
    expect(h.coordinator.getState().status).toBe('authenticated');h.coordinator.stop();
  });
  it.each(['provider','clear','token','identity'] as const)('keeps %s sign-in failures on login, with no authority',async(kind)=>{
    const h=setup();
    if(kind==='provider')h.provider.signInImplementation=async()=>{throw new Error('unavailable');};
    if(kind==='clear')h.store.clearImplementation=async()=>{throw new Error('locked');};
    if(kind==='token')h.store.writeImplementation=async()=>{throw new Error('locked');};
    if(kind==='identity')h.store.writeIdentity=async value=>{if(value)throw new Error('locked');};
    if(kind==='identity')h.provider.signInImplementation=async()=>({status:'authenticated',tokens:{accessToken:'a',refreshToken:'r',identity}});
    await h.coordinator.signIn('a@example.invalid','secret');
    expect(h.coordinator.getState()).toMatchObject({status:'unauthenticated',reason:'sign_in_unavailable'});
    expect(h.coordinator.captureAuthenticatedSessionSnapshot()).toBeNull();
  });
  it('keeps a failed sign-out closed until deletion succeeds, never restores the old token',async()=>{
    const h=confirmed();await h.coordinator.start();
    h.store.clearImplementation=async()=>{throw new Error('locked');};
    await h.coordinator.signOut();
    expect(h.coordinator.getState().status).toBe('recovery_required');
    const refreshes=h.provider.refreshCalls.length;
    await h.coordinator.retryContext();expect(h.coordinator.getState().status).toBe('recovery_required');
    h.store.clearImplementation=async()=>{};await h.coordinator.retryContext();
    expect(h.coordinator.getState().status).toBe('signed_out');expect(h.store.value).toBeNull();
    expect(h.provider.refreshCalls).toHaveLength(refreshes);
  });
});

it('T119 keeps throttled sign-in retryable without persisting tokens or resolving a tenant', async () => {
  const { coordinator, provider, store, backend } = setup();
  provider.signInImplementation = async () => ({ status: 'rate_limited' });
  await expect(coordinator.signIn('existing@example.test', '12345678')).resolves.toEqual({ status: 'rate_limited' });
  expect(coordinator.getState()).toEqual({ status: 'unauthenticated', reason: 'rate_limited' });
  expect(store.value).toBeNull();
  provider.requestPasswordReset = async () => 'rate_limited';
  await expect(coordinator.requestPasswordReset('existing@example.test')).resolves.toBe('rate_limited');
});

it('T149b starts one background brand read for each successful session resolution and invalidates it on sign-out', async () => {
  const {provider,store,backend,enrollment} = setup();
  const slow = deferred<void>();
  const branding = {refresh:vi.fn((_owner:ProductSessionContext,_token:string,_current:()=>boolean)=>slow.promise),signOut:vi.fn(async()=>{})};
  const session = new MobileSessionCoordinator(provider,store,backend,enrollment,undefined,undefined,branding);
  try {
    await session.signIn('member@example.invalid','synthetic');
    expect(branding.refresh).toHaveBeenCalledTimes(1);
    expect(branding.refresh.mock.calls[0]![2]()).toBe(true);
    await session.refresh();
    expect(branding.refresh).toHaveBeenCalledTimes(2);
    expect(branding.refresh.mock.calls[0]![2]()).toBe(false);
    expect(branding.refresh.mock.calls[1]![2]()).toBe(true);
    backend.implementation = async () => ({status:'unavailable'});
    await session.refresh();
    expect(branding.refresh).toHaveBeenCalledTimes(2);
    expect(branding.refresh.mock.calls[1]![2]()).toBe(false);
    await session.signOut();
    expect(branding.signOut).toHaveBeenCalled();
  } finally {slow.resolve();session.stop();}
});

it('T147a removes the persisted and visible brand when the provider forces sign-out',async () => {
  const {MobileBranding} = await import('../../src/branding/MobileBranding');
  const {OfflineCaptureDatabase} = await import('../../src/offline/OfflineCaptureDatabase');
  const {NodeSqliteOfflineConnection} = await import('../support/NodeSqliteOfflineConnection');
  const {brandResponse} = await import('../support/brandingFixture');
  const {provider,store,backend,enrollment} = setup();
  const db = new OfflineCaptureDatabase(async () => new NodeSqliteOfflineConnection(),new Uint8Array(32));
  const branding = new MobileBranding('https://brand.invalid/',async () => new Response(
    JSON.stringify({...brandResponse,organizationId:productSession.organizationId}),
    {headers:{'content-type':'application/json',etag:'"test"'}},
  ), async () => {});
  const session = new MobileSessionCoordinator(provider,store,backend,enrollment,undefined,undefined,branding);
  try {
    expect(await db.initialize()).toEqual({status:'ready'});
    await session.start();
    await branding.openStorage(db,productSession);
    await session.signIn('member@example.invalid','synthetic');
    await vi.waitFor(async () => expect((await db.readBranding(productSession))?.branding).toEqual(brandResponse.branding));
    provider.emit({type:'signed_out'});
    expect(session.getState().status).toBe('signed_out');
    expect(branding.forOwner(productSession)).toBeNull();
    await vi.waitFor(async () => expect(await db.readBranding(productSession)).toBeNull());
  } finally {session.stop(); await db.close();}
});

it.each(['unauthenticated','enrollment_only'] as const)('T147b clears branding when the session enters %s',async status=>{
  const {provider,store,backend,enrollment}=setup();
  const branding={refresh:vi.fn(async()=>{}),signOut:vi.fn(async()=>{})};
  const session=new MobileSessionCoordinator(provider,store,backend,enrollment,undefined,undefined,branding);
  try {
    await session.signIn('member@example.invalid','synthetic');
    expect(session.getState().status).toBe('authenticated');
    expect(branding.signOut).not.toHaveBeenCalled();
    backend.implementation=async()=>({status:'authority_rejected'});
    if(status==='unauthenticated') await session.refresh();
    else await session.signInForEmployeeEnrollment('member@example.invalid','synthetic');
    expect(session.getState().status).toBe(status);
    expect(branding.signOut).toHaveBeenCalled();
  } finally {session.stop();}
});
