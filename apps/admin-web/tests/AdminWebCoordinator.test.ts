import { describe, expect, it, vi } from 'vitest';
import type { AdminWebApiPort, ApiResult, Session } from '../src/AdminWebApiClient';
import { AdminWebApiClient } from '../src/AdminWebApiClient';
import {
  AdminWebCoordinator,
  SIGN_IN_FAILURE_NOTICES,
  type AdminWebAuthPort,
  type AdminWebSignInOutcome,
} from '../src/AdminWebCoordinator';
import type { CursorPage, SafeEmployeeProjection, SafeProjection, SafeReviewItem, SafeTimeRecord } from '../src/contracts';

const membershipId = '20000000-0000-4000-8000-000000000001';
const administratorSession: Session = {
  role: 'administrator',
  membershipId,
  organizationId: '30000000-0000-4000-8000-000000000001',
  locationsEnabled: false,
  availableSections: ['setup', 'employees', 'time_records', 'time_export', 'review_items'],
  managementScope: { kind: 'organization' },
};
const projection: SafeProjection = {
  organization: { id: '30000000-0000-4000-8000-000000000001', name: 'Taptura' },
  customers: [{ id: '40000000-0000-4000-8000-000000000001', displayName: 'Werkstatt', active: true }],
  nfcTags: [],
  nextCursor: null,
  customersComplete: true,
  nfcTagsComplete: true,
};
const employeeProjection: SafeEmployeeProjection = {
  organization: projection.organization,
  employeeMemberships: [],
  nextCursor: null,
};
const fixedNow = Date.parse('2026-07-21T12:00:00.000Z');
const readyTimeReviewState = {
  membershipId,
  role: 'administrator',
  assignableLocations: [],
  locationSetup: null,
  locationSetupBusy: false,
  timeRecords: [],
  timeRecordsNextCursor: null,
  reviewItems: [],
  reviewItemsNextCursor: null,
  sections: {
    setup: { status: 'ready' as const },
    employees: { status: 'ready' as const },
    timeRecords: { status: 'ready' as const },
    reviewItems: { status: 'ready' as const },
  },
  locationsEnabled: false,
  availableSections: ['setup', 'employees', 'time_records', 'time_export', 'review_items'],
  managementScope: { kind: 'organization' as const },
  selectedLocation: null,
  timeWindow: {
    fromInclusive: '2026-06-20T12:00:00.000Z',
    toExclusive: '2026-07-21T12:00:00.000Z',
  },
  timeReviewBusy: false,
  correctionIntent: null,
  adjudicationIntent: null,
  completedAction: null,
} as const;
const stoppedRecord: SafeTimeRecord = {
  timeRecordId: '90000000-0000-4000-8000-000000000001',
  employeeDisplayName: 'Employee Alpha', targetType: 'customer',
  targetDisplayName: 'Werkstatt', startedVia: 'nfc', stoppedVia: 'nfc',
  source: 'canonical', status: 'stopped',
  startedAt: '2026-07-20T08:00:00.000Z', stoppedAt: '2026-07-20T10:00:00.000Z',
  baseRowVersion: 1, effectiveRevisionNumber: 0, overlapsAnotherRecord: false,
};
const reviewItem: SafeReviewItem = {
  employeeMembershipId: '70000000-0000-4000-8000-000000000001',
  reviewItemId: '90000000-0000-4000-8000-000000000002',
  source: 'offline_v2', employeeDisplayName: 'Employee Alpha',
  targetType: 'customer', targetDisplayName: 'Werkstatt', triggerType: 'nfc',
  occurredAt: '2026-07-20T11:00:00.000Z',
  reviewReason: 'automatic_window_elapsed', deviceSequence: 7, predecessorBlocked: true,
};

function employeeMemberships(start: number, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `70000000-0000-4000-8000-${(start + index).toString().padStart(12, '0')}`,
    displayName: `Employee ${start + index}`,
    role: 'employee' as const,
    active: true as const,
    rowVersion: 1,
    location: null,
  }));
}

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>((done) => { resolve = done; });
  return { promise, resolve };
}

class FakeAuth implements AdminWebAuthPort {
  active = false;
  readonly signIn = vi.fn<AdminWebAuthPort['signIn']>(async () => { this.active = true; return 'signed_in'; });
  readonly signOut = vi.fn<AdminWebAuthPort['signOut']>(async () => { this.active = false; });
  readonly requestPasswordReset = vi.fn(async () => true);
  readonly updateRecoveredPassword = vi.fn(async () => true);
  private readonly recoveryListeners = new Set<() => void>();

  subscribePasswordRecovery(listener: () => void): () => void {
    this.recoveryListeners.add(listener);
    return () => this.recoveryListeners.delete(listener);
  }

  emitPasswordRecovery(): void {
    this.active = true;
    for (const listener of this.recoveryListeners) listener();
  }

  async withAccessToken<Value>(operation: (accessToken: string) => Promise<Value>): Promise<Value | null> {
    return this.active ? operation('memory-only-token') : null;
  }
}

class FakeApi implements AdminWebApiPort {
  readonly recordPasswordReset = vi.fn<AdminWebApiPort['recordPasswordReset']>(async () => ({
    status: 'succeeded', value: true,
  }));
  readonly branding = vi.fn<NonNullable<AdminWebApiPort['branding']>>(async () => ({status:'succeeded',value:{
    contractVersion:1,version:0,organizationId:administratorSession.organizationId,organizationName:projection.organization.name,branding:null,
  }}));
  readonly session = vi.fn<AdminWebApiPort['session']>(async () => ({
    status: 'succeeded', value: administratorSession,
  }));
  readonly projection = vi.fn<AdminWebApiPort['projection']>(async () => ({
    status: 'succeeded', value: projection,
  }));
  readonly createCustomer = vi.fn<AdminWebApiPort['createCustomer']>(async () => ({
    status: 'succeeded', value: true,
  }));
  readonly employeeProjection = vi.fn<AdminWebApiPort['employeeProjection']>(async () => ({
    status: 'succeeded', value: employeeProjection,
  }));
  readonly revokeMembership = vi.fn<AdminWebApiPort['revokeMembership']>(async () => ({
    status: 'succeeded', value: true,
  }));
  readonly changeMembershipRole = vi.fn<AdminWebApiPort['changeMembershipRole']>(async () => ({
    status: 'succeeded', value: true,
  }));
  readonly reassignNfcTag = vi.fn<AdminWebApiPort['reassignNfcTag']>(async () => ({
    status: 'succeeded',
    value: { assignmentChanged: true },
  }));
  readonly timeRecords = vi.fn<AdminWebApiPort['timeRecords']>(async () => ({
    status: 'succeeded', value: { items: [], nextCursor: null },
  }));
  readonly reviewItems = vi.fn<AdminWebApiPort['reviewItems']>(async () => ({
    status: 'succeeded', value: { items: [], nextCursor: null },
  }));
  readonly projects = vi.fn<NonNullable<AdminWebApiPort['projects']>>(async () => ({
    status: 'succeeded',
    value: { items: [], nextCursor: null },
  }));
  readonly correctTimeRecord = vi.fn<AdminWebApiPort['correctTimeRecord']>(async () => ({
    status: 'succeeded', value: true,
  }));
  readonly adjudicateReviewItem = vi.fn<AdminWebApiPort['adjudicateReviewItem']>(async () => ({
    status: 'succeeded', value: true,
  }));
  readonly exportTimeEntries = vi.fn<AdminWebApiPort['exportTimeEntries']>(async () => ({
    status: 'succeeded', value: { blob: new Blob(['csv']), filename: 'taptime-time-entries_20260721T000000Z_20260722T000000Z.csv' },
  }));
}

function setup() {
  const auth = new FakeAuth();
  const api = new FakeApi();
  const coordinator = new AdminWebCoordinator(auth, api, () => fixedNow);
  return { auth, api, coordinator };
}

describe('AdminWebCoordinator', () => {
  it('T084 rejects a late customer response after sign-out and derives Berlin month bounds', async () => {
    const {coordinator,api}=setup();
    const response=deferred<ApiResult<import('@taptime/mobile-work-contract').CustomerHoursResponse>>();
    const customerHours=vi.fn(()=>response.promise);
    Object.assign(api,{customerHours});
    await coordinator.signIn('synthetic@example.invalid','synthetic');
    const pending=coordinator.readCustomerHours('2026-10');
    expect(customerHours).toHaveBeenCalledWith('memory-only-token',{responseVersion:'customer-hours.v2',
      expectedMembershipId:membershipId,fromInclusive:'2026-09-30T22:00:00.000Z',toExclusive:'2026-10-31T23:00:00.000Z',
    });
    await coordinator.signOut();
    response.resolve({status:'succeeded',value:{version:'customer-hours.v1',scope:'people',asOf:'2026-10-20T12:00:00.000Z',customers:[]}});
    await expect(pending).resolves.toEqual({status:'authority_rejected'});
  });
  it('T068a shows a pause without signing out the provider session', async () => {
    const auth = new FakeAuth();
    const api = new AdminWebApiClient(async () => Response.json({ error: { code: 'organization_paused' } }, { status: 403 }));
    const coordinator = new AdminWebCoordinator(auth, api);
    await coordinator.signIn('synthetic@example.invalid', 'synthetic');
    expect(coordinator.getState()).toEqual({ status: 'organization_paused' });
    expect(auth.signOut).not.toHaveBeenCalled();
    Object.assign(api, new FakeApi(), { assignableLocations: undefined, locationSetupPage: undefined });
    await coordinator.refresh();
    expect(coordinator.getState().status).toBe('ready');
    expect(auth.signOut).not.toHaveBeenCalled();
    await coordinator.signOut();
    expect(auth.signOut).toHaveBeenCalledOnce();
  });
  it('moves only an explicit provider recovery into password replacement and signs out afterward', async () => {
    const { auth, api, coordinator } = setup();
    auth.emitPasswordRecovery();
    expect(coordinator.getState()).toEqual({
      status: 'password_recovery', completing: false, notice: null,
    });
    await coordinator.completePasswordRecovery('new-memory-secret');
    expect(auth.updateRecoveredPassword).toHaveBeenCalledWith('new-memory-secret');
    expect(api.recordPasswordReset).toHaveBeenCalledWith('memory-only-token');
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(coordinator.getState()).toEqual({
      status: 'signed_out',
      passwordResetCompleted: true,
    });
  });

  it('keeps recovery authority when the mandatory password-reset audit cannot be recorded', async () => {
    const { auth, api, coordinator } = setup();
    api.recordPasswordReset.mockResolvedValueOnce({ status: 'unreachable' });
    auth.emitPasswordRecovery();

    await coordinator.completePasswordRecovery('new-memory-secret');

    expect(auth.signOut).not.toHaveBeenCalled();
    expect(coordinator.getState()).toEqual({
      status: 'password_recovery', completing: false,
      notice: { kind: 'error', text: 'Ihr Passwort wurde geändert; der Abschluss ist noch nicht bestätigt. Bestätigen Sie die Änderung erneut.' },
    });
  });

  it('rejects a session without an open section and never loads setup data', async () => {
    const { auth, api, coordinator } = setup();
    api.session.mockResolvedValueOnce({
      status: 'succeeded', value: { ...administratorSession, availableSections: [] },
    });

    await coordinator.signIn('employee@example.test', 'secret');

    expect(coordinator.getState()).toEqual({
      status: 'forbidden',
      message: 'Für diesen Zugang ist derzeit kein Verwaltungsbereich geöffnet. Wenden Sie sich an die Betriebsverwaltung, wenn Sie hier arbeiten sollen.',
    });
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(auth.active).toBe(false);
    expect(api.projection).not.toHaveBeenCalled();
  });

  it('loads only the sections named by the session and applies the selected Location', async () => {
    const { api, coordinator } = setup();
    const location = { id: '31000000-0000-4000-8000-000000000001', name: 'Berlin' };
    api.session.mockResolvedValueOnce({
      status: 'succeeded',
      value: {
        ...administratorSession,
        locationsEnabled: true,
        availableSections: ['employees'],
        managementScope: { kind: 'locations', locations: [location] },
      },
    });
    api.employeeProjection.mockResolvedValueOnce({
      status: 'succeeded',
      value: {
        ...employeeProjection,
        employeeMemberships: [{
          id: '70000000-0000-4000-8000-000000000001',
          displayName: 'Employee Alpha',
          role: 'employee',
          active: true,
          rowVersion: 1,
          location,
        }],
      },
    });
    await coordinator.selectLocation(location.id);

    await coordinator.signIn('leitung@example.test', 'secret');

    expect(api.employeeProjection).toHaveBeenCalledWith(
      'memory-only-token', membershipId, null, location.id,
    );
    expect(api.projection).not.toHaveBeenCalled();
    expect(api.timeRecords).not.toHaveBeenCalled();
    expect(api.reviewItems).not.toHaveBeenCalled();
    expect(api.projects).not.toHaveBeenCalled();
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      availableSections: ['employees'],
      selectedLocation: location,
      sections: {
        setup: { status: 'closed' },
        employees: { status: 'ready' },
        timeRecords: { status: 'closed' },
        reviewItems: { status: 'closed' },
      },
    });
  });

  it('keeps the current Location and explains a server-rejected foreign Location', async () => {
    const { api, coordinator } = setup();
    const location = { id: '31000000-0000-4000-8000-000000000001', name: 'Berlin' };
    api.session.mockResolvedValueOnce({
      status: 'succeeded',
      value: {
        ...administratorSession,
        locationsEnabled: true,
        availableSections: ['employees'],
        managementScope: { kind: 'locations', locations: [location] },
      },
    });
    api.employeeProjection.mockResolvedValueOnce({
      status: 'succeeded', value: { ...employeeProjection, employeeMemberships: [] },
    });
    await coordinator.signIn('leitung@example.test', 'secret');
    api.employeeProjection.mockResolvedValueOnce({
      status: 'conflict', code: 'location_scope_forbidden',
    });
    const foreignLocationId = '31000000-0000-4000-8000-000000000002';

    await coordinator.selectLocation(foreignLocationId);

    expect(api.employeeProjection).toHaveBeenLastCalledWith(
      'memory-only-token', membershipId, null, foreignLocationId,
    );
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      selectedLocation: location,
      notice: { kind: 'info', text: 'Der angeforderte Standort gehört nicht zu Ihren Verwaltungsstandorten. Der bisherige Standort bleibt geöffnet.' },
    });
  });

  it('tries a bookmarked foreign Location through the server before opening the first available Location', async () => {
    const { api, coordinator } = setup();
    const location = { id: '31000000-0000-4000-8000-000000000001', name: 'Berlin' };
    const foreignLocationId = '31000000-0000-4000-8000-000000000002';
    api.session.mockResolvedValueOnce({
      status: 'succeeded',
      value: {
        ...administratorSession,
        locationsEnabled: true,
        availableSections: ['employees'],
        managementScope: { kind: 'locations', locations: [location] },
      },
    });
    api.employeeProjection
      .mockResolvedValueOnce({ status: 'conflict', code: 'location_scope_forbidden' })
      .mockResolvedValueOnce({
        status: 'succeeded', value: { ...employeeProjection, employeeMemberships: [] },
      });
    await coordinator.selectLocation(foreignLocationId);

    await coordinator.signIn('leitung@example.test', 'secret');

    expect(api.employeeProjection).toHaveBeenNthCalledWith(
      1, 'memory-only-token', membershipId, null, foreignLocationId,
    );
    expect(api.employeeProjection).toHaveBeenNthCalledWith(
      2, 'memory-only-token', membershipId, null, location.id,
    );
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      selectedLocation: location,
      notice: { kind: 'info', text: 'Der angeforderte Standort gehört nicht zu Ihren Verwaltungsstandorten. Stattdessen wurde Ihr erster verfügbarer Standort geöffnet.' },
    });
  });

  it('clears a late successful sign-in after sign-out instead of retaining a hidden session', async () => {
    const { auth, api, coordinator } = setup();
    const lateSignIn = deferred<AdminWebSignInOutcome>();
    auth.signIn.mockImplementationOnce(async () => {
      const outcome = await lateSignIn.promise;
      auth.active = outcome === 'signed_in';
      return outcome;
    });

    const signingIn = coordinator.signIn('administrator@example.test', 'secret');
    const signingOut = coordinator.signOut();
    expect(coordinator.getState()).toEqual({ status: 'signed_out' });

    lateSignIn.resolve('signed_in');
    await Promise.all([signingIn, signingOut]);

    expect(auth.active).toBe(false);
    expect(auth.signOut).toHaveBeenCalledTimes(2);
    expect(api.session).not.toHaveBeenCalled();
    expect(coordinator.getState()).toEqual({ status: 'signed_out' });
  });

  it('serializes a newer sign-in behind stale session resolution and gives only the newer attempt ownership', async () => {
    const { auth, api, coordinator } = setup();
    const staleSession = deferred<ApiResult<Session>>();
    api.session.mockImplementationOnce(() => staleSession.promise);

    const first = coordinator.signIn('first@example.test', 'secret');
    await vi.waitFor(() => expect(api.session).toHaveBeenCalledTimes(1));
    const second = coordinator.signIn('second@example.test', 'secret');
    staleSession.resolve({ status: 'succeeded', value: administratorSession });
    await Promise.all([first, second]);

    expect(auth.signIn).toHaveBeenCalledTimes(2);
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(auth.active).toBe(true);
    expect(api.projection).toHaveBeenCalledTimes(1);
    expect(coordinator.getState()).toEqual({
      ...readyTimeReviewState,
      status: 'ready', projection, employeeProjection, creating: false,
      reassignmentIntent: null,
      reassigning: false, notice: null,
    });
  });

  it('shows a success notice only after Customer creation and projection refresh both succeed', async () => {
    const { api, coordinator } = setup();
    await coordinator.signIn('administrator@example.test', 'secret');

    await coordinator.createCustomer('Neue Werkstatt');

    expect(api.createCustomer).toHaveBeenCalledWith(
      'memory-only-token',
      membershipId,
      expect.stringMatching(/^[0-9a-f-]{36}$/i),
      'Neue Werkstatt',
      undefined,
    );
    expect(api.projection).toHaveBeenCalledTimes(2);
    expect(coordinator.getState()).toEqual({
      ...readyTimeReviewState,
      status: 'ready', projection, employeeProjection, creating: false,
      reassignmentIntent: null,
      reassigning: false, notice: { kind: 'success', text: 'Kunde wurde sicher angelegt.' },
      completedAction: 'customer_created',
    });
  });

  it('invalidates and signs out a ready session after an authority-rejected refresh', async () => {
    const { auth, api, coordinator } = setup();
    await coordinator.signIn('administrator@example.test', 'secret');
    api.projection.mockResolvedValueOnce({ status: 'rejected' });

    await coordinator.refresh();

    expect(coordinator.getState()).toEqual({
      status: 'unavailable',
      message: 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.',
    });
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(auth.active).toBe(false);
  });

  it('invalidates and signs out when the Employee projection rejects a refresh', async () => {
    const { auth, api, coordinator } = setup();
    await coordinator.signIn('administrator@example.test', 'secret');
    api.employeeProjection.mockResolvedValueOnce({ status: 'rejected' });

    await coordinator.refresh();

    expect(coordinator.getState()).toEqual({
      status: 'unavailable',
      message: 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.',
    });
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(auth.active).toBe(false);
  });

  it('K7 sign-in, setup retry and global refresh read exactly one mixed first page and keep complete location setup', async () => {
    const {api,coordinator}=setup();
    const requests:{path:string;body:any}[]=[];
    const client=new AdminWebApiClient(async(path,init)=>{
      requests.push({path:String(path),body:JSON.parse(String(init?.body))});
      return Response.json({status:'succeeded',organization:projection.organization,customers:projection.customers,nfcTags:[],nextCursor:'v1:c:40000000-0000-4000-8000-000000000001'});
    });
    api.projection.mockImplementation((...args)=>client.projection(...args));
    const locationSetupPage=vi.fn(async(_token:string,_member:string,kind:string,cursor:string|null)=>({status:'succeeded',value:{locationsEnabled:false,items:[],nextCursor:cursor===null?`next-${kind}`:null}}));
    Object.assign(api,{assignableLocations:async()=>({status:'succeeded',value:{items:[],nextCursor:null}}),locationSetupPage,
      customerHours:client.customerHours.bind(client)});
    await coordinator.signIn('administrator@example.test','secret');
    expect(requests).toHaveLength(1);
    for(const kind of ['locations','memberships','work_targets','activation_gaps']){
      expect(locationSetupPage.mock.calls.filter(call=>call[2]===kind).map(call=>call[3])).toEqual([null,`next-${kind}`]);
    }
    await coordinator.retrySection('setup');expect(requests).toHaveLength(2);
    await coordinator.refresh();expect(requests).toHaveLength(3);
    expect(requests.every(r=>r.path==='/v2/administration/setup-projection'&&r.body.cursor===null&&r.body.limit===20)).toBe(true);
    expect(requests.some(r=>r.path==='/v1/customers/hours/query')).toBe(false);
    expect('loadMore' in coordinator).toBe(false);
  });

  it('loads and merges one bounded Project page without replacing prior rows', async () => {
    const { api, coordinator } = setup();
    const cursor = 'v1:p:80000000-0000-4000-8000-000000000001';
    const first = {
      projectId: '80000000-0000-4000-8000-000000000001',
      displayName: 'Innenausbau',
      active: true,
      rowVersion: 1,
    } as const;
    const second = {
      projectId: '80000000-0000-4000-8000-000000000002',
      displayName: 'Montage Nord',
      active: true,
      rowVersion: 1,
    } as const;
    api.projects.mockResolvedValueOnce({
      status: 'succeeded',
      value: { items: [first], nextCursor: cursor },
    });
    await coordinator.signIn('administrator@example.test', 'secret');
    await coordinator.refreshProjects();
    api.projects.mockResolvedValueOnce({
      status: 'succeeded',
      value: { items: [second], nextCursor: null },
    });

    await coordinator.loadMoreProjects();

    expect(api.projects).toHaveBeenLastCalledWith('memory-only-token', membershipId, cursor);
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      projects: [first, second],
      projectsNextCursor: null,
      projectBusy: false,
    });
  });

  it('loads the complete Location setup before exposing activation gaps', async () => {
    const { api, coordinator } = setup();
    const assignableLocations = vi.fn<NonNullable<AdminWebApiPort['assignableLocations']>>(
      async () => ({ status: 'succeeded', value: {
        items: [{ id: '91000000-0000-4000-8000-000000000001', name: 'Berlin' }],
        nextCursor: null,
      } }),
    );
    const locationSetupPage = vi.fn<NonNullable<AdminWebApiPort['locationSetupPage']>>(
      async (_token, _membershipId, kind) => ({
        status: 'succeeded',
        value: {
          locationsEnabled: false,
          items: kind === 'locations'
            ? [{ id: '91000000-0000-4000-8000-000000000001', displayName: 'Berlin',
                active: true, rowVersion: 1 }]
            : kind === 'activation_gaps'
              ? [{ kind: 'membership', id: membershipId, displayName: 'Administrator Anna' }]
              : [],
          nextCursor: null,
        },
      }),
    );
    Object.assign(api, { assignableLocations, locationSetupPage });

    await coordinator.signIn('administrator@example.test', 'secret');

    expect(assignableLocations).toHaveBeenCalledWith('memory-only-token', membershipId, null);
    expect(locationSetupPage).toHaveBeenCalledTimes(4);
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      assignableLocations: [{ id: '91000000-0000-4000-8000-000000000001', name: 'Berlin' }],
      locationSetup: {
        locations: [{ displayName: 'Berlin', active: true }],
        memberships: [],
        workTargets: [],
        activationGaps: [{ kind: 'membership', displayName: 'Administrator Anna' }],
      },
      locationSetupBusy: false,
    });
  });

  it('K5 treats retained location setup as unknown after a failed refresh',async()=>{
    const {api,coordinator}=setup();
    const locationSetupPage=vi.fn(async()=>({status:'succeeded',value:{locationsEnabled:false,items:[],nextCursor:null}}));
    Object.assign(api,{assignableLocations:async()=>({status:'succeeded',value:{items:[],nextCursor:null}}),locationSetupPage});
    await coordinator.signIn('administrator@example.test','secret');
    locationSetupPage.mockRejectedValueOnce(new Error('offline'));
    await coordinator.refreshLocationSetup();
    expect(coordinator.getState()).toMatchObject({locationSetupFailed:true,locationSetupBusy:false});
    await coordinator.refreshLocationSetup();
    expect(coordinator.getState()).toMatchObject({locationSetupFailed:false,locationSetupBusy:false});
  });

  it('revokes a projected Membership with its row version and refreshes former-member truth', async () => {
    const { api, coordinator } = setup();
    const membership = employeeMemberships(1, 1)[0]!;
    api.employeeProjection.mockResolvedValueOnce({
      status: 'succeeded', value: { ...employeeProjection, employeeMemberships: [membership] },
    });
    await coordinator.signIn('administrator@example.test', 'secret');
    api.employeeProjection.mockResolvedValueOnce({
      status: 'succeeded', value: {
        ...employeeProjection,
        employeeMemberships: [{ ...membership, active: false, rowVersion: 2 }],
      },
    });

    await coordinator.revokeMembership(membership.id, 1);

    expect(api.revokeMembership).toHaveBeenCalledWith(
      'memory-only-token', membershipId, expect.any(String), membership.id, 1,
    );
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      employeeProjection: { employeeMemberships: [{ active: false, rowVersion: 2 }] },
      notice: { kind: 'success', text: 'Zugang wurde entzogen.' },
    });
  });

  it('appends the next employee page after it arrives', async () => {
    const { api, coordinator } = setup();
    const firstPage = employeeMemberships(1, 20);
    const cursor = `v1:m:${firstPage.at(-1)!.id}`;
    api.employeeProjection.mockResolvedValueOnce({
      status: 'succeeded',
      value: {
        organization: projection.organization,
        employeeMemberships: firstPage,
        nextCursor: cursor,
      },
    });
    await coordinator.signIn('administrator@example.test', 'secret');
    const pendingPage = deferred<ApiResult<SafeEmployeeProjection>>();
    api.employeeProjection.mockImplementationOnce(() => pendingPage.promise);

    const loading = coordinator.loadMoreEmployees();
    await vi.waitFor(() => expect(api.employeeProjection).toHaveBeenCalledTimes(2));
    pendingPage.resolve({
      status: 'succeeded',
      value: {
        organization: projection.organization,
        employeeMemberships: employeeMemberships(21, 1),
        nextCursor: null,
      },
    });
    await loading;

    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      employeeProjection: { employeeMemberships: [...firstPage, ...employeeMemberships(21, 1)] },
    });
  });

  it('fails closed for duplicate, unsafe, cursor-regressing, or discontinuous Employee pages', async () => {
    const firstPage = employeeMemberships(1, 20);
    const cursor = `v1:m:${firstPage.at(-1)!.id}`;
    const nextPage = employeeMemberships(21, 20);
    const invalidPages: readonly SafeEmployeeProjection[] = [
      {
        organization: projection.organization,
        employeeMemberships: [nextPage[0]!, nextPage[0]!],
        nextCursor: null,
      },
      {
        organization: projection.organization,
        employeeMemberships: [{...nextPage[0]!,displayName:'Employee\u0000'}],
        nextCursor: null,
      },
      {
        organization: projection.organization,
        employeeMemberships: [{ ...nextPage[0]!, id: cursor.slice(5) }],
        nextCursor: null,
      },
      {
        organization: projection.organization,
        employeeMemberships: nextPage,
        nextCursor: cursor,
      },
      {
        organization: projection.organization,
        employeeMemberships: [{ ...nextPage[0]!, displayName: ' Employee 21' }],
        nextCursor: null,
      },
    ];

    for (const invalidPage of invalidPages) {
      const { api, coordinator } = setup();
      api.employeeProjection.mockResolvedValueOnce({
        status: 'succeeded',
        value: {
          organization: projection.organization,
          employeeMemberships: firstPage,
          nextCursor: cursor,
        },
      });
      await coordinator.signIn('administrator@example.test', 'secret');
      api.employeeProjection.mockResolvedValueOnce({ status: 'succeeded', value: invalidPage });

      await coordinator.loadMoreEmployees();

      expect(coordinator.getState()).toMatchObject({
        status: 'ready',
        sections: {
          employees: {
            status: 'unavailable',
            message: 'Die weiteren Mitarbeiter passen nicht zu den bereits geladenen Daten. Laden Sie den Bereich erneut.',
          },
        },
      });
    }
  });

  it('fails closed when the Employee projection claims a different Organization', async () => {
    const { auth, api, coordinator } = setup();
    api.employeeProjection.mockResolvedValueOnce({
      status: 'succeeded',
      value: {
        organization: { id: '30000000-0000-4000-8000-000000000002', name: 'Andere Organisation' },
        employeeMemberships: [],
        nextCursor: null,
      },
    });

    await coordinator.signIn('administrator@example.test', 'secret');

    expect(coordinator.getState()).toEqual({
      status: 'unavailable',
      message: 'Die Anmeldung ist derzeit nicht erreichbar. Versuchen Sie es später erneut.',
    });
    expect(auth.active).toBe(false);
  });

  it('creates one explicit reassignment intent and retains its command ID across ambiguous retries', async () => {
    const { api, coordinator } = setup();
    const reassignmentProjection: SafeProjection = {
      ...projection,
      customers: [
        ...projection.customers,
        { id: '40000000-0000-4000-8000-000000000002', displayName: 'Lager', active: true },
      ],
      nfcTags: [{
        id: '50000000-0000-4000-8000-000000000001',
        displayName: 'Eingang',
        validationFingerprint: 'A1B2C3D4E5F6',
        assignmentState: 'assigned',
        assignmentType: 'work',
        targetCustomerId: projection.customers[0]!.id,
        activeAssignmentId: '60000000-0000-4000-8000-000000000001',
      }],
    };
    api.projection.mockResolvedValue({ status: 'succeeded', value: reassignmentProjection });
    api.reassignNfcTag
      .mockResolvedValueOnce({ status: 'unreachable' })
      .mockResolvedValueOnce({ status: 'succeeded', value: { assignmentChanged: true } });
    await coordinator.signIn('administrator@example.test', 'secret');

    coordinator.prepareReassignment(
      reassignmentProjection.nfcTags[0]!.id,
      reassignmentProjection.customers[1]!.id,
    );
    const prepared = coordinator.getState();
    expect(prepared).toMatchObject({
      status: 'ready',
      reassignmentIntent: {
        nfcTagId: reassignmentProjection.nfcTags[0]!.id,
        expectedActiveAssignmentId: reassignmentProjection.nfcTags[0]!.activeAssignmentId,
        targetCustomerId: reassignmentProjection.customers[1]!.id,
      },
    });
    const commandId = prepared.status === 'ready'
      ? prepared.reassignmentIntent!.commandId
      : '';

    await coordinator.confirmReassignment();
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      reassigning: false,
      reassignmentIntent: { commandId },
      notice: { kind: 'error', text: 'Die Bestätigung für die Zuordnung fehlt. Versuchen Sie es erneut; dabei entsteht keine doppelte Zuordnung.' },
    });
    await coordinator.confirmReassignment();

    expect(api.reassignNfcTag).toHaveBeenCalledTimes(2);
    expect(api.reassignNfcTag.mock.calls[0]?.[2]).toBe(commandId);
    expect(api.reassignNfcTag.mock.calls[1]?.[2]).toBe(commandId);
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      reassignmentIntent: null,
      notice: { kind: 'success', text: 'Karte wurde sicher neu zugeordnet.' },
    });
  });

  it('does not create a reassignment intent for the current Customer', async () => {
    const { api, coordinator } = setup();
    const tagId = '50000000-0000-4000-8000-000000000001';
    const assignmentId = '60000000-0000-4000-8000-000000000001';
    api.projection.mockResolvedValue({
      status: 'succeeded',
      value: {
        ...projection,
        nfcTags: [{
          id: tagId,
          displayName: 'Eingang',
          validationFingerprint: 'A1B2C3D4E5F6',
          assignmentState: 'assigned',
          assignmentType: 'work',
          targetCustomerId: projection.customers[0]!.id,
          activeAssignmentId: assignmentId,
        }],
      },
    });
    await coordinator.signIn('administrator@example.test', 'secret');

    coordinator.prepareReassignment(tagId, projection.customers[0]!.id);

    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      reassignmentIntent: null,
      notice: { kind: 'error', text: 'Die Karte oder das Arbeitsziel ist nicht mehr verfügbar; die Zuordnung bleibt unverändert. Laden Sie die Einrichtung neu und wählen Sie erneut.' },
    });
    expect(api.reassignNfcTag).not.toHaveBeenCalled();
  });

  it('destroys the reassignment intent on projection conflict and reloads authoritative data', async () => {
    const { api, coordinator } = setup();
    const targetCustomerId = '40000000-0000-4000-8000-000000000002';
    const tagId = '50000000-0000-4000-8000-000000000001';
    api.projection.mockResolvedValue({
      status: 'succeeded',
      value: {
        ...projection,
        customers: [...projection.customers, { id: targetCustomerId, displayName: 'Lager', active: true }],
        nfcTags: [{
          id: tagId,
          displayName: 'Eingang',
          validationFingerprint: 'A1B2C3D4E5F6',
          assignmentState: 'assigned',
          assignmentType: 'work',
          targetCustomerId: projection.customers[0]!.id,
          activeAssignmentId: '60000000-0000-4000-8000-000000000001',
        }],
      },
    });
    api.reassignNfcTag.mockResolvedValueOnce({ status: 'conflict', code: 'assignment_conflict' });
    await coordinator.signIn('administrator@example.test', 'secret');
    coordinator.prepareReassignment(tagId, targetCustomerId);

    await coordinator.confirmReassignment();

    expect(api.projection).toHaveBeenCalledTimes(2);
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      reassignmentIntent: null,
      notice: { kind: 'error', text: 'Die Zuordnung wurde inzwischen geändert; Ihre Änderung wurde nicht gespeichert. Prüfen Sie die neu geladenen Daten und versuchen Sie es erneut.' },
    });
  });

  it('shows before/after correction intent and retains one command ID across an ambiguous retry', async () => {
    const { api, coordinator } = setup();
    api.timeRecords.mockResolvedValue({
      status: 'succeeded',
      value: { items: [stoppedRecord], nextCursor: null },
    });
    api.correctTimeRecord
      .mockResolvedValueOnce({ status: 'unreachable' })
      .mockResolvedValueOnce({ status: 'succeeded', value: true });
    await coordinator.signIn('administrator@example.test', 'secret');

    coordinator.prepareCorrection(
      stoppedRecord.timeRecordId,
      '2026-07-20T08:15:00.000Z',
      '2026-07-20T10:30:00.000Z',
      'Kundennachweis geprüft',
    );
    const prepared = coordinator.getState();
    expect(prepared).toMatchObject({
      status: 'ready',
      correctionIntent: {
        timeRecord: stoppedRecord,
        startedAt: '2026-07-20T08:15:00.000Z',
        stoppedAt: '2026-07-20T10:30:00.000Z',
        reason: 'Kundennachweis geprüft',
      },
    });
    const commandId = prepared.status === 'ready' ? prepared.correctionIntent!.commandId : '';

    await coordinator.confirmCorrection();
    expect(coordinator.getState()).toMatchObject({
      status: 'ready', correctionIntent: { commandId }, timeReviewBusy: false,
    });
    await coordinator.confirmCorrection();

    expect(api.correctTimeRecord).toHaveBeenCalledTimes(2);
    expect(api.correctTimeRecord.mock.calls.map((call) => call[2])).toEqual([commandId, commandId]);
    expect(coordinator.getState()).toMatchObject({
      status: 'ready', correctionIntent: null,
      notice: { kind: 'success', text: 'Die Arbeitszeit wurde korrigiert. Die ursprüngliche Fassung bleibt erhalten.' },
    });
  });

  it('T097: rejects a selection from the general list and loads only the review person, including page two', async () => {
    const { api, auth } = setup();
    let now = fixedNow;
    const coordinator = new AdminWebCoordinator(auth, api, () => now);
    api.reviewItems.mockResolvedValue({status:'succeeded',value:{items:[reviewItem],nextCursor:null}});
    api.timeRecords.mockResolvedValue({status:'succeeded',value:{items:[stoppedRecord],nextCursor:null}});
    const second={...stoppedRecord,timeRecordId:'90000000-0000-4000-8000-000000000099'};
    const managed=vi.fn<NonNullable<AdminWebApiPort['managedPersonTime']>>(async (_token,request)=>({status:'succeeded',value:{
      activeRecord:null,windowStartedAt:request.fromInclusive,windowEndedAt:request.toExclusive,
      records:[{...(request.cursor===null?stoppedRecord:second),details:{origin:'nfc',baseRowVersion:1,effectiveRevisionNumber:0,
        comment:null,changed:false,change:null,overlapsAnotherRecord:false}}],nextCursor:request.cursor===null?'page2':null,
    }}));
    Object.assign(api,{managedPersonTime:managed});
    await coordinator.signIn('administrator@example.test','secret');
    coordinator.prepareAdjudication(reviewItem.reviewItemId,'adjust_existing_time_record',stoppedRecord.timeRecordId,
      '2026-07-20T07:00:00.000Z',stoppedRecord.stoppedAt,'Beginn korrigiert');
    expect(coordinator.getState()).toMatchObject({adjudicationIntent:null});
    await coordinator.loadReviewCorrectionRecords(reviewItem.reviewItemId,'2026-07');
    now += 60_000;
    await coordinator.loadReviewCorrectionRecords(reviewItem.reviewItemId,'2026-07',true);
    expect(managed.mock.calls[1]![1].toExclusive).toBe(managed.mock.calls[0]![1].toExclusive);
    expect(managed.mock.calls.map(call=>call[1])).toEqual([
      expect.objectContaining({targetMembershipId:reviewItem.employeeMembershipId,cursor:null}),
      expect.objectContaining({targetMembershipId:reviewItem.employeeMembershipId,cursor:'page2'}),
    ]);
    coordinator.prepareAdjudication(reviewItem.reviewItemId,'adjust_existing_time_record',second.timeRecordId,
      '2026-07-20T07:00:00.000Z',second.stoppedAt,'Beginn korrigiert');
    expect(coordinator.getState()).toMatchObject({adjudicationIntent:{timeRecord:{timeRecordId:second.timeRecordId}}});
    await coordinator.confirmAdjudication();
    expect(api.adjudicateReviewItem).toHaveBeenCalledWith(expect.any(String),membershipId,expect.any(String),reviewItem.reviewItemId,
      expect.objectContaining({timeRecordId:second.timeRecordId,expectedBaseRowVersion:1}), 'Beginn korrigiert');
  });

  it('T097: refuses a time-changing break intent and requires a note before closing',async()=>{
    const {api,coordinator}=setup();
    api.reviewItems.mockResolvedValue({status:'succeeded',value:{items:[{...reviewItem,targetType:'break',targetDisplayName:'Pause'}],nextCursor:null}});
    await coordinator.signIn('administrator@example.test','secret');
    coordinator.prepareAdjudication(reviewItem.reviewItemId,'create_recovered_time_record',null,
      '2026-07-20T07:00:00.000Z','2026-07-20T08:00:00.000Z','Pause geprüft');
    expect(coordinator.getState()).toMatchObject({adjudicationIntent:null,notice:{kind:'error'}});
    coordinator.prepareAdjudication(reviewItem.reviewItemId,'no_time_record_change',null,null,null,'   ');
    expect(coordinator.getState()).toMatchObject({adjudicationIntent:null});
    coordinator.prepareAdjudication(reviewItem.reviewItemId,'no_time_record_change',null,null,null,'Pause geprüft');
    expect(coordinator.getState()).toMatchObject({adjudicationIntent:{resolution:'no_time_record_change'}});
  });

  it.each([
    ['offline_v2', 'conflict', 'Nicht gespeichert. Entweder ist ein älterer Fall dieser Person noch offen, oder dieser Fall wurde inzwischen geändert. Die Liste ist neu geladen.'],
    ['server_legacy', 'conflict', 'Nicht gespeichert. Entweder ist ein älterer Fall dieser Person noch offen, oder dieser Fall wurde inzwischen geändert. Die Liste ist neu geladen.'],
    ['offline_skip', 'conflict', 'Der Prüffall wurde inzwischen geändert; Ihre Entscheidung wurde nicht gespeichert. Prüfen Sie die neu geladenen Daten und versuchen Sie es erneut.'],
    ['offline_v2', 'command_id_conflict', 'Die Entscheidung wurde nicht gespeichert, weil dieser Speichervorgang bereits verwendet wurde. Laden Sie „Zeiten prüfen“ neu und versuchen Sie es erneut.'],
  ] as const)('explains HTTP 409 for %s with code %s after reloading the visible cases', async (source, code, text) => {
    const { api, coordinator } = setup();
    api.reviewItems.mockResolvedValue({ status: 'succeeded', value: { items: [{ ...reviewItem, source }], nextCursor: null } });
    const client = new AdminWebApiClient(async () => Response.json({ error: { code } }, { status: 409 }));
    api.adjudicateReviewItem.mockImplementation(client.adjudicateReviewItem.bind(client));
    await coordinator.signIn('administrator@example.test', 'secret');
    coordinator.prepareAdjudication(reviewItem.reviewItemId, 'no_time_record_change', null, null, null, 'Geprüft');
    const reloaded = deferred<ApiResult<CursorPage<SafeReviewItem>>>();
    api.reviewItems.mockImplementationOnce(() => reloaded.promise);
    const confirmation = coordinator.confirmAdjudication();
    await vi.waitFor(() => expect(api.reviewItems).toHaveBeenCalledTimes(2));
    expect(coordinator.getState()).toMatchObject({ notice: null, sections: { reviewItems: { status: 'loading' } } });
    reloaded.resolve({ status: 'succeeded', value: { items: [], nextCursor: null } });
    await confirmation;
    expect(coordinator.getState()).toMatchObject({ reviewItems: [], adjudicationIntent: null, notice: { kind: 'error', text } });
  });

  it.each(['unreachable', 'location_scope_forbidden'] as const)('reports an unsuccessful list reload after a review conflict (%s)', async failure => {
    const { api, coordinator } = setup();
    api.reviewItems.mockResolvedValue({ status: 'succeeded', value: { items: [reviewItem], nextCursor: null } });
    await coordinator.signIn('administrator@example.test', 'secret');
    api.adjudicateReviewItem.mockResolvedValueOnce({ status: 'conflict', code: 'time_review_conflict' });
    if (failure === 'unreachable') api.reviewItems.mockResolvedValueOnce({ status: 'unreachable' });
    else api.employeeProjection.mockResolvedValueOnce({ status: 'conflict', code: failure });
    coordinator.prepareAdjudication(reviewItem.reviewItemId, 'no_time_record_change', null, null, null, 'Geprüft');
    await coordinator.confirmAdjudication();
    expect(coordinator.getState()).toMatchObject({ notice: { kind: 'error',
      text: 'Nicht gespeichert. Die Liste konnte nicht neu geladen werden. Laden Sie „Zeiten prüfen“ neu.' } });
  });

  it('requires an explicit review decision and submits its exact selected evidence', async () => {
    const { api, coordinator } = setup();
    api.reviewItems.mockResolvedValue({
      status: 'succeeded',
      value: { items: [reviewItem], nextCursor: null },
    });
    await coordinator.signIn('administrator@example.test', 'secret');

    coordinator.prepareAdjudication(
      reviewItem.reviewItemId, 'no_time_record_change', null, null, null,
      'Beleg geprüft; keine Arbeitszeitänderung',
    );
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      adjudicationIntent: { reviewItem, resolution: 'no_time_record_change' },
    });
    await coordinator.confirmAdjudication();

    expect(api.adjudicateReviewItem).toHaveBeenCalledWith(
      'memory-only-token', membershipId, expect.stringMatching(/^[0-9a-f-]{36}$/i),
      reviewItem.reviewItemId, { type: 'no_time_record_change' },
      'Beleg geprüft; keine Arbeitszeitänderung',
    );
    expect(coordinator.getState()).toMatchObject({
      status: 'ready', adjudicationIntent: null,
      notice: { kind: 'success', text: 'Die Entscheidung wurde gespeichert.' },
    });
  });

  it('retains server order while loading TimeRecord pages and rejects duplicate or stuck pages', async () => {
    const { api, coordinator } = setup();
    const nextRecord: SafeTimeRecord = {
      ...stoppedRecord,
      timeRecordId: '90000000-0000-4000-8000-000000000003',
      startedAt: '2026-07-20T11:00:00.000Z',
      stoppedAt: '2026-07-20T12:00:00.000Z',
    };
    api.timeRecords.mockResolvedValueOnce({
      status: 'succeeded',
      value: { items: [stoppedRecord], nextCursor: 'time_page_2' },
    });
    await coordinator.signIn('administrator@example.test', 'secret');
    api.timeRecords.mockResolvedValueOnce({
      status: 'succeeded',
      value: { items: [nextRecord], nextCursor: 'time_page_3' },
    });

    await coordinator.loadMoreTimeRecords();

    expect(api.timeRecords).toHaveBeenLastCalledWith(
      'memory-only-token',
      membershipId,
      readyTimeReviewState.timeWindow.fromInclusive,
      readyTimeReviewState.timeWindow.toExclusive,
      'time_page_2',
    );
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      timeRecords: [stoppedRecord, nextRecord],
      timeRecordsNextCursor: 'time_page_3',
      sections: { timeRecords: { status: 'ready' } },
    });

    api.timeRecords.mockResolvedValueOnce({
      status: 'succeeded',
      value: { items: [nextRecord], nextCursor: 'time_page_3' },
    });
    await coordinator.loadMoreTimeRecords();
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      timeRecords: [stoppedRecord, nextRecord],
      sections: {
        timeRecords: {
          status: 'unavailable',
          message: 'Die weiteren Daten passen nicht zu den bereits geladenen Daten. Laden Sie den Bereich erneut.',
        },
      },
    });
  });

  it('loads Review pages independently and contains a page failure to Review state', async () => {
    const { api, coordinator } = setup();
    const nextReviewItem: SafeReviewItem = {
      ...reviewItem,
      reviewItemId: '90000000-0000-4000-8000-000000000004',
      deviceSequence: 8,
    };
    api.reviewItems.mockResolvedValueOnce({
      status: 'succeeded',
      value: { items: [reviewItem], nextCursor: 'review_page_2' },
    });
    await coordinator.signIn('administrator@example.test', 'secret');
    api.reviewItems.mockResolvedValueOnce({
      status: 'succeeded',
      value: { items: [nextReviewItem], nextCursor: null },
    });

    await coordinator.loadMoreReviewItems();

    expect(api.reviewItems).toHaveBeenLastCalledWith(
      'memory-only-token', membershipId, 'review_page_2',
    );
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      reviewItems: [reviewItem, nextReviewItem],
      reviewItemsNextCursor: null,
      sections: { reviewItems: { status: 'ready' } },
    });
  });

  it('keeps successful sections usable when one authenticated read area is unavailable', async () => {
    const { api, coordinator } = setup();
    api.reviewItems.mockResolvedValueOnce({ status: 'unreachable' });

    await coordinator.signIn('administrator@example.test', 'secret');

    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      projection,
      employeeProjection,
      sections: {
        setup: { status: 'ready' },
        employees: { status: 'ready' },
        timeRecords: { status: 'ready' },
        reviewItems: {
          status: 'unavailable',
          message: 'Die ungeklärten Erfassungen konnten nicht geladen werden; gespeicherte Daten bleiben erhalten. Laden Sie den Bereich erneut.',
        },
      },
    });
    api.reviewItems.mockResolvedValueOnce({
      status: 'succeeded',
      value: { items: [reviewItem], nextCursor: null },
    });
    await coordinator.retrySection('reviewItems');
    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      reviewItems: [reviewItem],
      sections: { reviewItems: { status: 'ready' } },
    });
  });

  it('reports a reachable but unusable setup response without claiming the service is down',
    async () => {
      const { api, coordinator } = setup();
      api.projection.mockResolvedValueOnce({ status: 'invalid_response' });

      await coordinator.signIn('administrator@example.test', 'secret');

      expect(coordinator.getState()).toMatchObject({
        status: 'ready',
        sections: {
          setup: {
            status: 'unavailable',
            message: 'Die Einrichtung konnte nicht übernommen werden. Die Antwort des Dienstes ist nicht verwertbar. Laden Sie den Bereich erneut.',
          },
          employees: { status: 'ready' },
        },
      });
    });

  it('discards an older refresh after a newer refresh for the same Membership completes', async () => {
    const { api, coordinator } = setup();
    await coordinator.signIn('administrator@example.test', 'secret');
    const lateProjection = deferred<ApiResult<SafeProjection>>();
    api.projection
      .mockImplementationOnce(() => lateProjection.promise)
      .mockResolvedValueOnce({
        status: 'succeeded',
        value: {
          ...projection,
          customers: [{
            id: '40000000-0000-4000-8000-000000000009',
            displayName: 'Neuester Stand',
            active: true,
          }],
        },
      });

    const older = coordinator.refresh();
    await vi.waitFor(() => expect(api.projection).toHaveBeenCalledTimes(2));
    const newer = coordinator.refresh();
    await newer;
    lateProjection.resolve({
      status: 'succeeded',
      value: {
        ...projection,
        customers: [{
          id: '40000000-0000-4000-8000-000000000008',
          displayName: 'Veralteter Stand',
          active: true,
        }],
      },
    });
    await older;

    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      projection: {
        customers: [{ displayName: 'Neuester Stand' }],
      },
    });
  });

  it('contains a thrown refresh area while keeping every successful section usable', async () => {
    const { api, coordinator } = setup();
    await coordinator.signIn('administrator@example.test', 'secret');
    api.reviewItems.mockRejectedValueOnce(new Error('synthetic read failure'));

    await coordinator.refresh();

    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      sections: {
        setup: { status: 'ready' },
        employees: { status: 'ready' },
        timeRecords: { status: 'ready' },
        reviewItems: {
          status: 'unavailable',
          message: 'Die ungeklärten Erfassungen konnten nicht geladen werden; gespeicherte Daten bleiben erhalten. Laden Sie den Bereich erneut.',
        },
      },
    });
  });

  it.each(['setup', 'employees'] as const)(
    'establishes a safe initial ready state when only the %s Organization projection succeeds',
    async (succeededSection) => {
      const { api, coordinator } = setup();
      if (succeededSection === 'setup') {
        api.employeeProjection.mockRejectedValueOnce(new Error('employee projection unavailable'));
      } else {
        api.projection.mockRejectedValueOnce(new Error('setup projection unavailable'));
      }

      await coordinator.signIn('administrator@example.test', 'secret');

      expect(coordinator.getState()).toMatchObject({
        status: 'ready',
        projection: { organization: projection.organization },
        employeeProjection: { organization: projection.organization },
        sections: {
          setup: succeededSection === 'setup'
            ? { status: 'ready' }
            : {
                status: 'unavailable',
                message: 'Die Einrichtung konnte nicht abgerufen werden. Der Dienst ist derzeit nicht erreichbar. Laden Sie den Bereich erneut.',
              },
          employees: succeededSection === 'employees'
            ? { status: 'ready' }
            : {
                status: 'unavailable',
                message: 'Die Mitarbeiter konnten nicht geladen werden; gespeicherte Daten bleiben erhalten. Laden Sie den Bereich erneut.',
              },
        },
      });
    },
  );

  it('drops stale Customer results after a newer full refresh', async () => {
    const { api, coordinator } = setup();
    await coordinator.signIn('administrator@example.test', 'secret');
    const customerResult = deferred<ApiResult<true>>();
    api.createCustomer.mockImplementationOnce(() => customerResult.promise);
    const creatingCustomer = coordinator.createCustomer('Veralteter Kunde');
    await vi.waitFor(() => expect(api.createCustomer).toHaveBeenCalledTimes(1));
    await coordinator.refresh();
    customerResult.resolve({ status: 'succeeded', value: true });
    await creatingCustomer;
    expect(api.projection).toHaveBeenCalledTimes(2);
    expect(coordinator.getState()).toMatchObject({
      status: 'ready', creating: false, notice: null,
    });
  });

  it('drops stale reassignment, correction and adjudication results after newer refreshes', async () => {
    const targetCustomer = {
      id: '40000000-0000-4000-8000-000000000002',
      displayName: 'Lager',
      active: true,
    };
    const assignedProjection: SafeProjection = {
      ...projection,
      customers: [...projection.customers, targetCustomer],
      nfcTags: [{
        id: '50000000-0000-4000-8000-000000000001',
        displayName: 'Eingang',
        validationFingerprint: 'A1B2C3D4E5F6',
        assignmentState: 'assigned',
        assignmentType: 'work',
        targetCustomerId: projection.customers[0]!.id,
        activeAssignmentId: '60000000-0000-4000-8000-000000000001',
      }],
    };
    const { api, coordinator } = setup();
    api.projection.mockResolvedValue({ status: 'succeeded', value: assignedProjection });
    api.timeRecords.mockResolvedValue({
      status: 'succeeded',
      value: { items: [stoppedRecord], nextCursor: null },
    });
    api.reviewItems.mockResolvedValue({
      status: 'succeeded',
      value: { items: [reviewItem], nextCursor: null },
    });
    await coordinator.signIn('administrator@example.test', 'secret');

    coordinator.prepareReassignment(
      assignedProjection.nfcTags[0]!.id,
      targetCustomer.id,
    );
    const reassignmentResult = deferred<ApiResult<{ readonly assignmentChanged: boolean }>>();
    api.reassignNfcTag.mockImplementationOnce(() => reassignmentResult.promise);
    const reassigning = coordinator.confirmReassignment();
    await vi.waitFor(() => expect(api.reassignNfcTag).toHaveBeenCalledTimes(1));
    await coordinator.refresh();
    reassignmentResult.resolve({ status: 'succeeded', value: { assignmentChanged: true } });
    await reassigning;
    expect(coordinator.getState()).toMatchObject({
      status: 'ready', reassignmentIntent: null, reassigning: false, notice: null,
    });

    coordinator.prepareCorrection(
      stoppedRecord.timeRecordId,
      '2026-07-20T08:15:00.000Z',
      '2026-07-20T10:15:00.000Z',
      'Synthetische Korrekturbegründung',
    );
    const correctionResult = deferred<ApiResult<true>>();
    api.correctTimeRecord.mockImplementationOnce(() => correctionResult.promise);
    const correcting = coordinator.confirmCorrection();
    await vi.waitFor(() => expect(api.correctTimeRecord).toHaveBeenCalledTimes(1));
    await coordinator.refresh();
    correctionResult.resolve({ status: 'succeeded', value: true });
    await correcting;
    expect(coordinator.getState()).toMatchObject({
      status: 'ready', correctionIntent: null, timeReviewBusy: false, notice: null,
    });

    coordinator.prepareAdjudication(
      reviewItem.reviewItemId,
      'no_time_record_change',
      null,
      null,
      null,
      'Synthetische Reviewbegründung',
    );
    const adjudicationResult = deferred<ApiResult<true>>();
    api.adjudicateReviewItem.mockImplementationOnce(() => adjudicationResult.promise);
    const adjudicating = coordinator.confirmAdjudication();
    await vi.waitFor(() => expect(api.adjudicateReviewItem).toHaveBeenCalledTimes(1));
    await coordinator.refresh();
    adjudicationResult.resolve({ status: 'succeeded', value: true });
    await adjudicating;
    expect(coordinator.getState()).toMatchObject({
      status: 'ready', adjudicationIntent: null, timeReviewBusy: false, notice: null,
    });
  });

  it('explains an oversized month instead of presenting a transport failure', async () => {
    const {api,coordinator}=setup();
    await coordinator.signIn('administrator@example.test','secret');
    api.exportTimeEntries.mockResolvedValueOnce({status:'conflict',code:'export_limit_exceeded'});
    await coordinator.exportTimeRecords();
    expect(JSON.stringify(coordinator.getState())).toContain('Dieser Monat überschreitet die Exportgrenze');
  });

  it('passes the complete Berlin October unchanged to time records and payroll export', async () => {
    const { api, coordinator } = setup();
    await coordinator.signIn('administrator@example.test', 'secret');
    const from = '2026-09-30T22:00:00.000Z';
    const to = '2026-10-31T23:00:00.000Z';
    await coordinator.setTimeWindow(from, to);
    expect(coordinator.getState()).toMatchObject({
      timeWindow: { fromInclusive: from, toExclusive: to },
    });
    expect(api.timeRecords).toHaveBeenLastCalledWith(
      'memory-only-token', membershipId, from, to, null,
    );
    api.exportTimeEntries.mockResolvedValueOnce({ status: 'unreachable' });
    await coordinator.exportTimeRecords();
    expect(api.exportTimeEntries).toHaveBeenLastCalledWith(
      'memory-only-token', membershipId, from, to,
    );
  });

  it('binds retry and export to the newest attempted rolling window after a partial refresh', async () => {
    const auth = new FakeAuth();
    const api = new FakeApi();
    let currentNow = fixedNow;
    const coordinator = new AdminWebCoordinator(auth, api, () => currentNow);
    await coordinator.signIn('administrator@example.test', 'secret');
    currentNow += 2 * 24 * 60 * 60 * 1_000;
    const newestWindow = {
      fromInclusive: '2026-06-22T12:00:00.000Z',
      toExclusive: '2026-07-23T12:00:00.000Z',
    };
    api.timeRecords.mockResolvedValueOnce({ status: 'unreachable' });

    await coordinator.refresh();

    expect(coordinator.getState()).toMatchObject({
      status: 'ready',
      timeWindow: newestWindow,
      sections: {
        timeRecords: {
          status: 'unavailable',
          message: 'Die Arbeitszeiten konnten nicht geladen werden; gespeicherte Daten bleiben erhalten. Laden Sie den Bereich erneut.',
        },
      },
    });
    api.timeRecords.mockResolvedValueOnce({
      status: 'succeeded',
      value: { items: [stoppedRecord], nextCursor: null },
    });
    await coordinator.retrySection('timeRecords');
    expect(api.timeRecords).toHaveBeenLastCalledWith(
      'memory-only-token',
      membershipId,
      newestWindow.fromInclusive,
      newestWindow.toExclusive,
      null,
    );

    api.exportTimeEntries.mockResolvedValueOnce({ status: 'unreachable' });
    await coordinator.exportTimeRecords();
    expect(api.exportTimeEntries).toHaveBeenLastCalledWith(
      'memory-only-token',
      membershipId,
      newestWindow.fromInclusive,
      newestWindow.toExclusive,
    );
  });

  it('does not download or announce a stale export response after a newer refresh', async () => {
    const { api, coordinator } = setup();
    await coordinator.signIn('administrator@example.test', 'secret');
    const exportResult = deferred<ApiResult<{ readonly blob: Blob; readonly filename: string }>>();
    api.exportTimeEntries.mockImplementationOnce(() => exportResult.promise);
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL');

    const exporting = coordinator.exportTimeRecords();
    await vi.waitFor(() => expect(api.exportTimeEntries).toHaveBeenCalledTimes(1));
    await coordinator.refresh();
    exportResult.resolve({
      status: 'succeeded',
      value: {
        blob: new Blob(['stale']),
        filename: 'taptime-time-entries_20260721T000000Z_20260722T000000Z.csv',
      },
    });
    await exporting;

    expect(createObjectUrl).not.toHaveBeenCalled();
    expect(coordinator.getState()).toMatchObject({
      status: 'ready', timeReviewBusy: false, notice: null,
    });
    createObjectUrl.mockRestore();
  });
});

describe('T-040 sign-in names its cause', () => {
  const failures: readonly Exclude<AdminWebSignInOutcome, 'signed_in'>[] = [
    'credentials_rejected', 'email_not_confirmed', 'access_blocked', 'rate_limited', 'service_unavailable',
  ];

  it.each(failures)('shows the notice for %s and never a session', async (outcome) => {
    const { auth, api, coordinator } = setup();
    auth.signIn.mockImplementationOnce(async () => outcome);

    await coordinator.signIn('administrator@example.test', 'secret');

    expect(coordinator.getState()).toEqual({ status: 'signed_out', notice: { kind: 'error', text: SIGN_IN_FAILURE_NOTICES[outcome] } });
    expect(api.session).not.toHaveBeenCalled();
  });

  it('never blames the password when the sign-in service did not answer', async () => {
    // Counter-proof for the paused-project incident: before T-040 every failure read as a
    // wrong password. An outage must say the inputs were not checked.
    const { auth, coordinator } = setup();
    auth.signIn.mockImplementationOnce(async () => 'service_unavailable');

    await coordinator.signIn('administrator@example.test', 'secret');

    const state = coordinator.getState();
    expect(state.status).toBe('signed_out');
    const notice = state.status === 'signed_out' ? state.notice?.text ?? '' : '';
    expect(notice).not.toContain('Passwort');
    expect(notice).toContain('nicht geprüft');
  });

  it('keeps every failure notice distinct so a support call can tell them apart', () => {
    const notices = failures.map((outcome) => SIGN_IN_FAILURE_NOTICES[outcome]);
    expect(new Set(notices).size).toBe(failures.length);
  });
});

it('T049 a: opens a live employee session without loading any administration projection', async () => {
  const {api,coordinator}=setup();
  api.session.mockResolvedValue({status:'succeeded',value:{...administratorSession,
    role:'employee',availableSections:['own_time','manual_capture'],managementScope:{kind:'locations',locations:[]}}});
  await coordinator.signIn('employee@example.test','password');
  expect(coordinator.getState()).toMatchObject({status:'ready',role:'employee',availableSections:['own_time','manual_capture']});
  expect(api.projection).not.toHaveBeenCalled();
  expect(api.employeeProjection).not.toHaveBeenCalled();
  expect(api.reviewItems).not.toHaveBeenCalled();
});

it('T049 manual: retries uncertain acknowledgement with exactly the same event and receipt', async () => {
  const auth = new FakeAuth();
  const api = new FakeApi();
  api.session.mockResolvedValue({status:'succeeded',value:{...administratorSession,role:'employee',availableSections:['own_time','manual_capture']}});
  const target = {targetType:'customer' as const,targetId:'40000000-0000-4000-8000-000000000001',displayName:'Werkstatt'};
  const workTargets = vi.fn(async()=>({status:'succeeded' as const,value:{targets:[target],nextCursor:null}}));
  const manualLifecycle = vi.fn(async()=>({status:'unreachable' as const}));
  const coordinator = new AdminWebCoordinator(auth, {...api,workTargets,manualLifecycle},()=>fixedNow);
  await coordinator.signIn('employee@example.test','secret');
  await coordinator.loadWorkTargets();
  await coordinator.captureManual(target);
  await coordinator.refresh();
  await coordinator.captureManual('break');
  expect(manualLifecycle).toHaveBeenCalledTimes(2);
  expect(manualLifecycle.mock.calls[1]).toEqual(manualLifecycle.mock.calls[0]);
  expect(coordinator.getState()).toMatchObject({status:'ready',manual:{pending:true,busy:false}});
  await coordinator.signOut();
  await coordinator.captureManual(target);
  expect(manualLifecycle).toHaveBeenCalledTimes(2);
});

it('T049 b: own-only sessions issue no administration request even through direct commands',async()=>{
 const auth=new FakeAuth(),api=new FakeApi();
 api.session.mockResolvedValue({status:'succeeded',value:{...administratorSession,role:'employee',availableSections:['own_time','manual_capture']}});
 const assignableLocations=vi.fn(),locationSetupPage=vi.fn(),mutateLocationSetup=vi.fn();
 const coordinator=new AdminWebCoordinator(auth,{...api,assignableLocations,locationSetupPage,mutateLocationSetup},()=>fixedNow);
 await coordinator.signIn('a@example.test','secret');
 await coordinator.refreshLocationSetup();await coordinator.refreshProjects();await coordinator.createLocation('Halle');
 await coordinator.createCustomer('Kunde');
 await coordinator.refreshManagedPeople();await coordinator.loadPersonTime(membershipId,'2026-07');
 await coordinator.exportTimeRecords();coordinator.prepareReassignment('tag','target');await coordinator.confirmReassignment();
 for(const call of [assignableLocations,locationSetupPage,mutateLocationSetup,api.projection,api.employeeProjection,api.timeRecords,api.reviewItems,api.createCustomer,api.reassignNfcTag,api.exportTimeEntries]) expect(call).not.toHaveBeenCalled();
 expect(coordinator.getState()).toMatchObject({status:'ready',role:'employee',notice:null});
});
it('T049 own-time: a changing active record during pagination never yields a complete sum',async()=>{
 const auth=new FakeAuth(),api=new FakeApi();
 api.session.mockResolvedValue({status:'succeeded',value:{...administratorSession,role:'employee',availableSections:['own_time','manual_capture']}});
 const active={timeRecordId:'90000000-0000-4000-8000-000000000003',source:'canonical' as const,targetType:'customer' as const,targetDisplayName:'Werkstatt',status:'started' as const,startedAt:'2026-07-21T08:00:00.000Z',stoppedAt:null,startedVia:'manual' as const,stoppedVia:null};
 const closed={...active,timeRecordId:stoppedRecord.timeRecordId,status:'stopped' as const,startedAt:stoppedRecord.startedAt,stoppedAt:stoppedRecord.stoppedAt,stoppedVia:'manual' as const};
 const frame={windowStartedAt:'2026-06-20T12:00:00.000Z',windowEndedAt:'2026-07-21T12:00:00.000Z'};
 const ownTime=vi.fn().mockResolvedValueOnce({status:'succeeded',value:{...frame,activeRecord:active,records:[closed],nextCursor:'next'}})
  .mockResolvedValueOnce({status:'succeeded',value:{...frame,activeRecord:null,records:[],nextCursor:null}});
 const coordinator=new AdminWebCoordinator(auth,{...api,ownTime},()=>fixedNow);
 await coordinator.signIn('a@example.test','secret');await coordinator.loadOwnTime('2026-07');
 expect(coordinator.getState()).toMatchObject({status:'ready',calendar:{status:'unavailable',value:null}});
 expect(ownTime).toHaveBeenCalledTimes(2);
});

it('T049 refresh: the shell refresh reloads opened own-time data',async()=>{
 const auth=new FakeAuth(),api=new FakeApi();
 api.session.mockResolvedValue({status:'succeeded',value:{...administratorSession,role:'employee',availableSections:['own_time','manual_capture']}});
 const ownTime=vi.fn(async()=>({status:'succeeded' as const,value:{activeRecord:null,records:[],nextCursor:null,
  windowStartedAt:'2026-06-20T12:00:00.000Z',windowEndedAt:'2026-07-21T12:00:00.000Z'}}));
 const coordinator=new AdminWebCoordinator(auth,{...api,ownTime},()=>fixedNow);
 await coordinator.signIn('a@example.test','secret');await coordinator.loadOwnTime('2026-07');
 await coordinator.refresh();
 expect(ownTime).toHaveBeenCalledTimes(2);
 expect(coordinator.getState()).toMatchObject({status:'ready',calendar:{status:'ready',month:'2026-07',targetMembershipId:null}});
});

function t066Setup(role:Session['role']='employee',running=false) {
 const auth=new FakeAuth(),api=new FakeApi();
 api.session.mockResolvedValue({status:'succeeded',value:{...administratorSession,role,availableSections:role==='employee'?['own_time','manual_capture','employees']:['own_time','manual_capture','employees','time_records','review_items']}});
 const details={origin:'backfilled' as const,baseRowVersion:0,effectiveRevisionNumber:1,comment:null,changed:false,change:null,overlapsAnotherRecord:false};
 const record:import('@taptime/mobile-work-contract').SafeOwnTimeRecord=running?{...stoppedRecord,status:'started',stoppedAt:null,stoppedVia:null,details:{...details,origin:'nfc',baseRowVersion:1,effectiveRevisionNumber:0}}:{...stoppedRecord,details};
 const page:import('@taptime/mobile-work-contract').MobileOwnTimeQueryResponse={activeRecord:running?record:null,records:running?[]:[record],nextCursor:null,windowStartedAt:'2026-07-01T00:00:00.000Z',windowEndedAt:'2026-07-21T12:00:00.000Z'};
 const ownTime=vi.fn(async()=>({status:'succeeded' as const,value:page}));
 const managedPersonTime=vi.fn(async()=>({status:'succeeded' as const,value:{...page,windowStartedAt:'2026-06-30T22:00:00.000Z'}}));
 const supplementTime=vi.fn<NonNullable<AdminWebApiPort['supplementTime']>>(async()=>({status:'succeeded',value:{status:'committed',timeRecordId:record.timeRecordId,idempotentRetry:false}}));
 const stopTime=vi.fn<NonNullable<AdminWebApiPort['stopTime']>>();
 const backfillTargets=vi.fn<NonNullable<AdminWebApiPort['backfillTargets']>>();
 const coordinator=new AdminWebCoordinator(auth,{...api,ownTime,managedPersonTime,supplementTime,stopTime,backfillTargets,querySearch:((token:string,_kind:string,request:any)=>backfillTargets(token,request)) as NonNullable<AdminWebApiPort['querySearch']>},()=>fixedNow);
 return {auth,api,coordinator,record,page,ownTime,managedPersonTime,supplementTime,stopTime,backfillTargets};
}
it('T066 retains an uncertain command, releases confirmed identity and permits own comments for both management roles',async()=>{
 const h=t066Setup('administrator');await h.coordinator.signIn('a@example.test','secret');await h.coordinator.loadOwnTime('2026-07');
 const input={kind:'comment' as const,targetMembershipId:membershipId,record:h.record,comment:'Eigene Notiz'};
 h.supplementTime.mockResolvedValueOnce({status:'unreachable'});
 expect(await h.coordinator.saveTimeEdit(input)).toEqual({status:'unavailable'});
 expect((await h.coordinator.saveTimeEdit(input)).status).toBe('committed');
 expect(h.supplementTime.mock.calls[0]![2]).toEqual(h.supplementTime.mock.calls[1]![2]);
 await h.coordinator.saveTimeEdit(input);expect(h.supplementTime.mock.calls[2]![2]).not.toEqual(h.supplementTime.mock.calls[1]![2]);
 expect((await h.coordinator.saveTimeEdit({...input,targetMembershipId:'20000000-0000-4000-8000-000000000002'})).status).toBe('authority_rejected');
 const manager=t066Setup('standortleitung');await manager.coordinator.signIn('a@example.test','secret');await manager.coordinator.loadOwnTime('2026-07');
 expect((await manager.coordinator.saveTimeEdit({...input,record:manager.record})).status).toBe('committed');expect(manager.supplementTime).toHaveBeenCalledTimes(1);
});
it('T066 does not adopt an edit after logout',async()=>{
 const h=t066Setup('administrator');await h.coordinator.signIn('a@example.test','secret');await h.coordinator.loadOwnTime('2026-07');
 const pending=deferred<ApiResult<import('@taptime/mobile-work-contract').TimeSupplementResult>>();h.supplementTime.mockReturnValueOnce(pending.promise);
 const writing=h.coordinator.saveTimeEdit({kind:'comment',targetMembershipId:membershipId,record:h.record,comment:'Notiz'});
 await h.coordinator.signOut();pending.resolve({status:'succeeded',value:{status:'committed',timeRecordId:h.record.timeRecordId,idempotentRetry:false}});
 expect((await writing).status).toBe('authority_rejected');expect(h.coordinator.getState()).toEqual({status:'signed_out'});
});
it.each(['administrator','standortleitung'] as const)('T066 sends calendar correction versions through the unchanged correction API (%s)',async role=>{
 const h=t066Setup(role);await h.coordinator.signIn('a@example.test','secret');await h.coordinator.loadOwnTime('2026-07');
 expect((await h.coordinator.saveTimeEdit({kind:'correct',record:h.record,targetMembershipId:membershipId,startedAt:h.record.startedAt,stoppedAt:h.record.stoppedAt!,reason:'Prüfung'})).status).toBe('committed');
 expect(h.api.correctTimeRecord).toHaveBeenCalledWith('memory-only-token',membershipId,expect.any(String),expect.objectContaining({baseRowVersion:0,effectiveRevisionNumber:1}),h.record.startedAt,h.record.stoppedAt,'Prüfung');
});
it('T066 accepts structurally identical active details across pages',async()=>{
 const h=t066Setup();const active={...h.record,timeRecordId:'90000000-0000-4000-8000-000000000003',status:'started' as const,stoppedAt:null};
 h.ownTime.mockResolvedValueOnce({status:'succeeded',value:{...h.page,activeRecord:active,nextCursor:'next'}} as never)
  .mockResolvedValueOnce({status:'succeeded',value:{...h.page,activeRecord:JSON.parse(JSON.stringify(active)),records:[]}});
 await h.coordinator.signIn('a@example.test','secret');await h.coordinator.loadOwnTime('2026-07');
 expect(h.coordinator.getState()).toMatchObject({status:'ready',calendar:{status:'ready',value:{activeRecord:active,nextCursor:null}}});
});

it('T066 leaves a newly opened person untouched by the prior edit acknowledgement',async()=>{
 const h=t066Setup('administrator');await h.coordinator.signIn('a@example.test','secret');await h.coordinator.loadOwnTime('2026-07');
 const pending=deferred<ApiResult<import('@taptime/mobile-work-contract').TimeSupplementResult>>();h.supplementTime.mockReturnValueOnce(pending.promise);
 const writing=h.coordinator.saveTimeEdit({kind:'comment',targetMembershipId:membershipId,record:h.record,comment:'Notiz'});
 const another='20000000-0000-4000-8000-000000000002';await h.coordinator.loadPersonTime(another,'2026-07');
 pending.resolve({status:'succeeded',value:{status:'committed',timeRecordId:h.record.timeRecordId,idempotentRetry:false}});await writing;
 expect(h.coordinator.getState()).toMatchObject({status:'ready',notice:null,timeEditBusy:false,calendar:{targetMembershipId:another}});expect(h.managedPersonTime).toHaveBeenCalledTimes(1);expect(h.ownTime).toHaveBeenCalledTimes(1);
});

it.each(['administrator','standortleitung'] as const)('D-078 retains a stop command through pending archive replies and reloads only after evidence (%s)',async role=>{
 const h=t066Setup(role,true),target='20000000-0000-4000-8000-000000000002';
 await h.coordinator.signIn('a@example.test','secret');await h.coordinator.loadPersonTime(target,'2026-07');
 const input={kind:'stop' as const,targetMembershipId:target,record:h.record,stoppedAt:'2026-07-21T12:00:00.000Z',reason:'Vergessen'};
 const pending={status:'committed' as const,timeRecordId:h.record.timeRecordId,idempotentRetry:false,requiredWalFile:'000000010000000000000002',offsiteArchived:false};
 h.stopTime.mockResolvedValueOnce({status:'succeeded',value:pending}).mockResolvedValueOnce({status:'succeeded',value:{...pending,idempotentRetry:true,offsiteArchived:true}});
 expect(await h.coordinator.saveTimeEdit(input)).toEqual(pending);expect(h.managedPersonTime).toHaveBeenCalledTimes(1);
 expect(h.coordinator.getState()).not.toMatchObject({notice:{ kind: 'success', text: 'Gespeichert.' }});
 expect(await h.coordinator.saveTimeEdit(input)).toMatchObject({offsiteArchived:true});expect(h.managedPersonTime).toHaveBeenCalledTimes(2);
 expect(h.stopTime.mock.calls[0]).toEqual(h.stopTime.mock.calls[1]);
 expect(h.stopTime.mock.calls[0]![1]).toMatchObject({expectedMembershipId:membershipId,targetMembershipId:target,expectedRowVersion:1});
 expect(h.coordinator.getState()).toMatchObject({notice:{ kind: 'success', text: 'Gespeichert.' }});
});
it.each(['employee'] as const)('T-069 rejects %s administrative stops',async role=>{
 const h=t066Setup(role,true);await h.coordinator.signIn('a@example.test','secret');await h.coordinator.loadOwnTime('2026-07');
 expect(await h.coordinator.saveTimeEdit({kind:'stop',targetMembershipId:membershipId,record:h.record,stoppedAt:'2026-07-21T12:00:00.000Z',reason:'Vergessen'})).toEqual({status:'authority_rejected'});
 expect(h.stopTime).not.toHaveBeenCalled();
});
it('D-078 does not adopt archive acknowledgements after logout or a calendar switch',async()=>{
 for(const action of ['logout','switch'] as const) {
  const h=t066Setup('administrator',true),target='20000000-0000-4000-8000-000000000002';
  await h.coordinator.signIn('a@example.test','secret');await h.coordinator.loadPersonTime(target,'2026-07');
  const pending=deferred<ApiResult<import('@taptime/mobile-work-contract').AdministrationStopResult>>();h.stopTime.mockReturnValueOnce(pending.promise);
  const writing=h.coordinator.saveTimeEdit({kind:'stop',targetMembershipId:target,record:h.record,stoppedAt:'2026-07-21T12:00:00.000Z',reason:'Vergessen'});
  if(action==='logout') await h.coordinator.signOut();else await h.coordinator.loadOwnTime('2026-07');
  pending.resolve({status:'succeeded',value:{status:'committed',timeRecordId:h.record.timeRecordId,idempotentRetry:true,requiredWalFile:'000000010000000000000002',offsiteArchived:true}});
  await writing;
  expect(h.coordinator.getState()).toMatchObject(action==='logout'?{status:'signed_out'}:{status:'ready',notice:null,calendar:{targetMembershipId:null}});
  expect(h.managedPersonTime).toHaveBeenCalledTimes(1);
 }
});

it('T062 manager can stop their own calendar through the API',async()=>{
 const h=t066Setup('standortleitung',true);await h.coordinator.signIn('a@example.test','secret');await h.coordinator.loadOwnTime('2026-07');
 h.stopTime.mockResolvedValue({status:'succeeded',value:{status:'committed',timeRecordId:h.record.timeRecordId,idempotentRetry:false,requiredWalFile:'000000010000000000000002',offsiteArchived:true}});
 expect(await h.coordinator.saveTimeEdit({kind:'stop',record:h.record,targetMembershipId:membershipId,stoppedAt:'2026-07-21T12:00:00.000Z',reason:'Vergessen'})).toMatchObject({status:'committed'});
 expect(h.stopTime).toHaveBeenCalledTimes(1);
});

it('D-092 loads person-bound targets separately from personal capture and drops a changed calendar',async()=>{
 const h=t066Setup('standortleitung');await h.coordinator.signIn('a@example.test','secret');await h.coordinator.loadOwnTime('2026-07');
 const before=h.coordinator.getState(),target='20000000-0000-4000-8000-000000000002';
 const c2={targetType:'customer' as const,targetId:target,displayName:'C2'};
 h.backfillTargets.mockResolvedValueOnce({status:'succeeded',value:{targets:[c2],nextCursor:'next'}})
  .mockResolvedValueOnce({status:'succeeded',value:{targets:[{...c2,targetId:'20000000-0000-4000-8000-000000000003'}],nextCursor:null}});
 expect((await h.coordinator.querySearch('backfill_targets',{targetMembershipId:target,cursor:null,search:null})).status).toBe('ready');
 expect(h.backfillTargets.mock.calls.map(call=>call[1].targetMembershipId)).toEqual([target]);
 expect(h.coordinator.getState()).toBe(before);
 h.backfillTargets.mockReset();h.backfillTargets.mockImplementationOnce(async()=>{await h.coordinator.loadOwnTime('2026-08');return {status:'succeeded',value:{targets:[c2],nextCursor:null}};});
 expect(await h.coordinator.querySearch('backfill_targets',{targetMembershipId:target,cursor:null,search:null})).toEqual({status:'authority_rejected'});
});

it.each([
  ['Standort wurde angelegt.', (c:AdminWebCoordinator)=>c.createLocation('Halle')],
  ['Standort wurde umbenannt.', (c:AdminWebCoordinator)=>c.renameLocation(membershipId,1,'Halle')],
  ['Standort wurde stillgelegt.', (c:AdminWebCoordinator)=>c.deactivateLocation(membershipId,1)],
  ['Hauptarbeitsstandort wurde zugewiesen.', (c:AdminWebCoordinator)=>c.setHomeLocation(membershipId,membershipId)],
  ['Arbeitszuweisung wurde vergeben.', (c:AdminWebCoordinator)=>c.setWorkLocation(membershipId,membershipId,true)],
  ['Arbeitszuweisung wurde widerrufen.', (c:AdminWebCoordinator)=>c.setWorkLocation(membershipId,membershipId,false)],
  ['Verwaltungszuweisung wurde vergeben.', (c:AdminWebCoordinator)=>c.setManagementLocation(membershipId,membershipId,true)],
  ['Verwaltungszuweisung wurde widerrufen.', (c:AdminWebCoordinator)=>c.setManagementLocation(membershipId,membershipId,false)],
  ['Arbeitsziel wurde einem Standort zugewiesen.', (c:AdminWebCoordinator)=>c.setWorkTargetLocation('customer',membershipId,membershipId)],
  ['Standort-Funktion wurde eingeschaltet.', (c:AdminWebCoordinator)=>c.setLocationsEnabled(true)],
  ['Standort-Funktion wurde ausgeschaltet.', (c:AdminWebCoordinator)=>c.setLocationsEnabled(false)],
] as const)('T-079 classifies the actual location outcome: %s',async (text,act)=>{
  const {auth,api}=setup();
  const mutateLocationSetup=vi.fn(async()=>({status:'succeeded' as const,value:true as const}));
  const coordinator=new AdminWebCoordinator(auth,{...api,mutateLocationSetup,
    assignableLocations:async()=>({status:'succeeded',value:{items:[],nextCursor:null}}),
    locationSetupPage:async(_token,_membership,collection)=>({status:'succeeded',value:{collection,items:[],nextCursor:null,locationsEnabled:false}}),
  },()=>fixedNow);
  await coordinator.signIn('administrator@example.test','secret');
  await act(coordinator);
  expect(mutateLocationSetup).toHaveBeenCalledOnce();
  expect(coordinator.getState()).toMatchObject({status:'ready',notice:{kind:'success',text}});
});

it.each([['own',0],['own',1000],['person',0],['person',1000]] as const)('T079 %s paginates an active calendar with %s ms of server-time progress',async(reader,advance)=>{
 const h=t066Setup('administrator',true);
 const first={...h.record,calendar:{asOf:'2026-07-21T12:00:00.000Z',workDurationSeconds:3600,breakDurationSeconds:60,breakIntervals:[{startedAt:'2026-07-21T11:59:00.000Z',stoppedAt:'2026-07-21T12:00:00.000Z'}]}};
 const asOf=new Date(Date.parse(first.calendar.asOf)+advance).toISOString();
 const latest={...first,calendar:{...first.calendar,asOf,breakDurationSeconds:60+advance/1000,breakIntervals:[{...first.calendar.breakIntervals[0]!,stoppedAt:asOf}]}};
 const records=Array.from({length:21},(_,i)=>({...h.record,status:'stopped' as const,stoppedAt:'2026-07-20T10:00:00.000Z',timeRecordId:`90000000-0000-4000-8000-${String(i).padStart(12,'0')}`}));
 const frame={...h.page,windowStartedAt:'2026-06-30T22:00:00.000Z'};
 const api=reader==='own'?h.ownTime:h.managedPersonTime;
 // Separate JSON parsing matches real HTTP replies, including distinct nested objects.
 api.mockResolvedValueOnce(JSON.parse(JSON.stringify({status:'succeeded',value:{...frame,records:records.slice(0,20),activeRecord:first,nextCursor:'next'}})))
  .mockResolvedValueOnce(JSON.parse(JSON.stringify({status:'succeeded',value:{...frame,records:records.slice(20),activeRecord:latest,nextCursor:null}})));
 await h.coordinator.signIn('a@example.test','secret');
 if(reader==='own')await h.coordinator.loadOwnTime('2026-07');else await h.coordinator.loadPersonTime('70000000-0000-4000-8000-000000000009','2026-07');
 expect(api).toHaveBeenCalledTimes(2);
 expect(h.coordinator.getState()).toMatchObject({status:'ready',calendar:{status:'ready',value:{records,activeRecord:latest,nextCursor:null}}});
});

it.each([
 {now:'2026-09-25T12:00:00.000Z',month:null,label:'CSV 25.08.–25.09.2026 herunterladen',from:'2026-08-25T12:00:00.000Z',to:'2026-09-25T12:00:00.000Z'},
 {now:'2026-09-24T22:30:00.000Z',month:null,label:'CSV 25.08.–25.09.2026 herunterladen',from:'2026-08-24T22:30:00.000Z',to:'2026-09-24T22:30:00.000Z'},
 {now:'2027-01-25T12:00:00.000Z',month:null,label:'CSV 25.12.2026–25.01.2027 herunterladen',from:'2026-12-25T12:00:00.000Z',to:'2027-01-25T12:00:00.000Z'},
 {now:'2026-09-25T12:00:00.000Z',month:'2026-09',label:'CSV September 2026 herunterladen',from:'2026-08-31T22:00:00.000Z',to:'2026-09-30T22:00:00.000Z'},
 {now:'2026-11-01T12:00:00.000Z',month:'2026-10',label:'CSV Oktober 2026 herunterladen',from:'2026-09-30T22:00:00.000Z',to:'2026-10-31T23:00:00.000Z'},
])('T079 uses the real list/export window for $label',async({now,month,label,from,to})=>{
 const {exportPresentation}=await import('../src/exportPresentation');
 const api=new FakeApi(),coordinator=new AdminWebCoordinator(new FakeAuth(),api,()=>Date.parse(now));
 await coordinator.signIn('a@example.test','secret');
 if(month)await coordinator.setTimeWindow(from,to);
 const state=coordinator.getState();if(state.status!=='ready')throw new Error('Expected ready state');
 expect(state.timeWindow).toEqual({fromInclusive:from,toExclusive:to});
 expect(exportPresentation(state.timeWindow,month!==null).label).toBe(label);
 expect(api.timeRecords).toHaveBeenLastCalledWith('memory-only-token',membershipId,from,to,null);
 for(const version of [3,4] as const){
  api.exportTimeEntries.mockResolvedValueOnce({status:'unreachable'});
  await coordinator.exportTimeRecords(version);
  expect(api.exportTimeEntries).toHaveBeenLastCalledWith('memory-only-token',membershipId,from,to,...(version===3?[]:[4]));
 }
});

// A timed-out POST may already have committed: each retry must identify the same command/object.
it.each(['customer', 'project', 'location'] as const)('T090 reuses %s creation after timeout', async kind => {
  const { coordinator, api } = setup();
  const action = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ status: 'succeeded', value: true });
  if (kind === 'customer') api.createCustomer.mockImplementation(action);
  if (kind === 'project') Object.assign(api, { createProject: action });
  if (kind === 'location') Object.assign(api, { mutateLocationSetup: action });
  await coordinator.signIn('synthetic@example.invalid', 'synthetic');
  const create = () => kind === 'customer' ? coordinator.createCustomer('Neuer Name')
    : kind === 'project' ? coordinator.createProject('Neuer Name') : coordinator.createLocation('Neuer Name');
  await create();
  await create();
  expect(action).toHaveBeenCalledTimes(2);
  expect(action.mock.calls[1]).toEqual(action.mock.calls[0]);
  await create();
  expect(action.mock.calls[2]![2]).not.toBe(action.mock.calls[0]![2]);
});

it.each(['customer', 'project', 'location'] as const)('T090 retains %s identity for unknown responses but discards definite rejection', async kind => {
  const { coordinator, api } = setup();
  const action = vi.fn().mockResolvedValueOnce({ status: 'invalid_response' })
    .mockResolvedValueOnce({ status: 'conflict', code: 'invalid_request' })
    .mockResolvedValue({ status: 'succeeded', value: true });
  if (kind === 'customer') api.createCustomer.mockImplementation(action);
  if (kind === 'project') Object.assign(api, { createProject: action });
  if (kind === 'location') Object.assign(api, { mutateLocationSetup: action });
  await coordinator.signIn('synthetic@example.invalid', 'synthetic');
  const create = (name: string) => kind === 'customer' ? coordinator.createCustomer(name)
    : kind === 'project' ? coordinator.createProject(name) : coordinator.createLocation(name);
  await create('  Café  '); await create('Cafe\u0301'); await create('Café');
  expect(action.mock.calls[1]).toEqual(action.mock.calls[0]);
  expect(action.mock.calls[2]![2]).not.toBe(action.mock.calls[1]![2]);
});
it('T090 binds pending project identity to its location and preserves an earlier uncertain command', async () => {
  const { coordinator, api } = setup();
  const action = vi.fn().mockResolvedValue({ status: 'unreachable' });
  Object.assign(api, { createProject: action });
  await coordinator.signIn('synthetic@example.invalid', 'synthetic');
  await coordinator.createProject('Projekt', 'north');
  await coordinator.createProject('Projekt', 'south');
  await coordinator.createProject('Projekt', 'north');
  expect(action.mock.calls[0]![2]).not.toBe(action.mock.calls[1]![2]);
  expect(action.mock.calls[2]).toEqual(action.mock.calls[0]);
  await coordinator.signOut(); await coordinator.signIn('synthetic@example.invalid', 'synthetic');
  await coordinator.createProject('Projekt', 'north');
  expect(action.mock.calls[3]![2]).not.toBe(action.mock.calls[0]![2]);
});

it.each(['already_departed','running_time_too_long','running_time_active'] as const)('T092 %s keeps the administrator signed in', async code => {
  const { api, coordinator } = setup();
  const membership = employeeMemberships(1,1)[0]!;
  api.employeeProjection.mockResolvedValueOnce({status:'succeeded',value:{...employeeProjection,employeeMemberships:[membership]}});
  await coordinator.signIn('administrator@example.test','secret');
  api.revokeMembership.mockResolvedValueOnce({status:'conflict',code});
  await coordinator.revokeMembership(membership.id,1);
  expect(coordinator.getState()).toMatchObject({status:'ready',notice:{kind:'error',text:expect.stringMatching(code==='already_departed' ? /bereits ausgeschieden/ : /Personenansicht/)}});
});
it('T092 repeats the same revocation command while waiting for archival and only then reports success', async () => {
  vi.useFakeTimers();
  try {
    const { api, coordinator } = setup(); const membership=employeeMemberships(1,1)[0]!;
    api.employeeProjection.mockResolvedValueOnce({status:'succeeded',value:{...employeeProjection,employeeMemberships:[membership]}});
    await coordinator.signIn('administrator@example.test','secret');
    api.revokeMembership.mockResolvedValueOnce({status:'conflict',code:'stop_awaiting_archive'}).mockResolvedValueOnce({status:'succeeded',value:true});
    const mutation=coordinator.revokeMembership(membership.id,1);
    await vi.advanceTimersByTimeAsync(1);
    expect(coordinator.getState()).toMatchObject({status:'ready',notice:{kind:'info',text:expect.stringContaining('wird gesichert')}});
    await vi.advanceTimersByTimeAsync(2000); await mutation;
    expect(api.revokeMembership.mock.calls[1]).toEqual(api.revokeMembership.mock.calls[0]);
    expect(coordinator.getState()).toMatchObject({status:'ready',notice:{kind:'success'}});
  } finally {vi.useRealTimers();}
});

it.each(['break_stopped','duplicate_scan_ignored','work_trigger_during_break_rejected','deferred','unreachable'])('T103 stop from pause proceeds only after %s',async decision=>{
 const auth=new FakeAuth(),api=new FakeApi();
 api.session.mockResolvedValue({status:'succeeded',value:{...administratorSession,role:'employee',availableSections:['own_time','manual_capture']}});
 const targetId='40000000-0000-4000-8000-000000000001';
 const active={timeRecordId:'60000000-0000-4000-8000-000000000001',source:'canonical' as const,targetType:'customer' as const,targetId,targetDisplayName:'Kunde X',status:'started' as const,startedAt:'2026-10-04T06:12:00.000Z',stoppedAt:null,startedVia:'manual' as const,stoppedVia:null,breakStartedAt:'2026-10-04T08:30:00.000Z'};
 const value={activeRecord:active,records:[],nextCursor:null,windowStartedAt:'2026-08-31T22:00:00.000Z',windowEndedAt:'2026-10-04T09:47:00.000Z'};
 const ownTime=vi.fn(async()=>({status:'succeeded' as const,value}));
 const manualLifecycle=vi.fn<NonNullable<import('../src/AdminWebApiClient').AdminWebApiPort['manualLifecycle']>>()
   .mockResolvedValueOnce(decision==='unreachable'?{status:'unreachable'}:decision==='deferred'?{status:'succeeded',value:{status:'deferred',evidenceStored:true}}:{status:'succeeded',value:{status:'synchronized',decision:decision as 'break_stopped'}})
   .mockResolvedValue({status:'succeeded',value:{status:'synchronized',decision:'time_entry_stopped'}});
 const coordinator=new AdminWebCoordinator(auth,{...api,ownTime,manualLifecycle},()=>fixedNow);
 await coordinator.signIn('employee@example.test','secret');await coordinator.loadOwnTime('2026-10');
 await coordinator.captureManual('stop');
 expect(manualLifecycle).toHaveBeenCalledTimes(decision==='break_stopped'?2:1);
 expect(manualLifecycle.mock.calls[0]![1].workEvent).toMatchObject({subject:{type:'break'}});
 if(decision==='break_stopped')expect(manualLifecycle.mock.calls[1]![1].workEvent).toMatchObject({target:{targetType:'customer',targetId}});
 expect(ownTime).toHaveBeenCalledTimes(2);
});

it('T110 review day loads all authorized pages, uses Berlin boundaries and hides a current entry from another day',async()=>{
 const {api,coordinator}=setup();api.reviewItems.mockResolvedValue({status:'succeeded',value:{items:[reviewItem],nextCursor:null}});
 const managed=vi.fn<NonNullable<AdminWebApiPort['managedPersonTime']>>(async(_token,request)=>({status:'succeeded',value:{
  activeRecord:{...stoppedRecord,timeRecordId:'active',status:'started',startedAt:'2026-07-21T08:00:00.000Z',stoppedAt:null},
  records:[{...stoppedRecord,timeRecordId:request.cursor===null?'first':'second'}],nextCursor:request.cursor===null?'page2':null,
  windowStartedAt:request.fromInclusive,windowEndedAt:request.toExclusive,
 }}));Object.assign(api,{managedPersonTime:managed});
 await coordinator.signIn('admin@example.test','password');await coordinator.loadReviewDay(reviewItem.reviewItemId);
 expect(managed.mock.calls.map(call=>call[1])).toEqual([expect.objectContaining({targetMembershipId:reviewItem.employeeMembershipId,fromInclusive:'2026-07-19T22:00:00.000Z',toExclusive:'2026-07-20T22:00:00.000Z',cursor:null}),expect.objectContaining({cursor:'page2'})]);
 expect(coordinator.getState()).toMatchObject({reviewDay:{status:'ready',reviewItemId:reviewItem.reviewItemId,value:{activeRecord:null,records:[{timeRecordId:'first'},{timeRecordId:'second'}]}}});
});
it('T110 review context rejects repeated pages and ignores a late result after sign-out',async()=>{
 const {api,coordinator}=setup();api.reviewItems.mockResolvedValue({status:'succeeded',value:{items:[reviewItem],nextCursor:null}});
 const managed=vi.fn<NonNullable<AdminWebApiPort['managedPersonTime']>>(async(_token,request)=>({status:'succeeded',value:{activeRecord:null,records:[stoppedRecord],nextCursor:'repeat',windowStartedAt:request.fromInclusive,windowEndedAt:request.toExclusive}}));
 Object.assign(api,{managedPersonTime:managed});await coordinator.signIn('admin@example.test','password');
 await coordinator.loadReviewDay(reviewItem.reviewItemId);expect(coordinator.getState()).toMatchObject({reviewDay:{status:'unavailable',value:null}});
 const pending=deferred<Awaited<ReturnType<NonNullable<AdminWebApiPort['managedPersonTime']>>>>();managed.mockReturnValueOnce(pending.promise);
 const read=coordinator.loadReviewDay(reviewItem.reviewItemId);await coordinator.signOut();pending.resolve({status:'unreachable'});await read;
 expect(coordinator.getState()).toMatchObject({status:'signed_out'});
});
it('T110 changing the list month clears the cursor, keeps filters, discards late responses and preserves month on refresh',async()=>{
 const {api,coordinator}=setup();const summary={serverTime:'2026-07-21T12:00:00.000Z',runningCount:0,totalCount:0,people:[],nextCursor:null};
 const managed=vi.fn<NonNullable<AdminWebApiPort['managedActiveSummary']>>(async()=>({status:'succeeded',value:summary}));
 Object.assign(api,{managedActiveSummary:managed});await coordinator.signIn('admin@example.test','password');
 const pending=deferred<Awaited<ReturnType<NonNullable<AdminWebApiPort['managedActiveSummary']>>>>();managed.mockReturnValueOnce(pending.promise);
 const old=coordinator.refreshManagedPeople(false,false,'2026-07');await coordinator.refreshManagedPeople(false,false,'2026-06');
 expect(managed).toHaveBeenLastCalledWith(expect.any(String),expect.objectContaining({isRunning:false,cursor:null,fromInclusive:'2026-05-31T22:00:00.000Z',toExclusive:'2026-06-30T22:00:00.000Z'}));
 pending.resolve({status:'succeeded',value:{...summary,runningCount:1}});await old;
 expect(coordinator.getState()).toMatchObject({managedPeople:{month:'2026-06',status:'ready',value:{runningCount:0}}});
 await coordinator.retrySection('employees');expect(managed).toHaveBeenLastCalledWith(expect.any(String),expect.objectContaining({fromInclusive:'2026-05-31T22:00:00.000Z'}));
});
it('T110 a successful role change offers the management-location step',async()=>{
 const {api,coordinator}=setup();const person=employeeMemberships(1,1)[0]!;
 api.employeeProjection.mockResolvedValue({status:'succeeded',value:{...employeeProjection,employeeMemberships:[person]}});
 await coordinator.signIn('admin@example.test','password');await coordinator.changeMembershipRole(person.id,person.rowVersion,'standortleitung');
 expect(coordinator.getState()).toMatchObject({roleAssignmentMembershipId:person.id,notice:{kind:'success',text:'Rolle geändert. Weisen Sie jetzt die Standorte zu, die diese Person verwalten darf.'}});
});

it.each([null,'',' \t\u200b'])('T116 calendar correction carries optional text %j unchanged to the API',async reason=>{
 const h=t066Setup('administrator');await h.coordinator.signIn('a@example.test','secret');await h.coordinator.loadOwnTime('2026-07');
 expect((await h.coordinator.saveTimeEdit({kind:'correct',record:h.record,targetMembershipId:membershipId,startedAt:h.record.startedAt,stoppedAt:h.record.stoppedAt!,reason})).status).toBe('committed');
 expect(h.api.correctTimeRecord).toHaveBeenCalledWith('memory-only-token',membershipId,expect.any(String),expect.any(Object),h.record.startedAt,h.record.stoppedAt,reason);
});

it('T116 removal retries the same command and refreshes the list after success',async()=>{
 const {coordinator,api}=setup();const removeTag=vi.fn().mockResolvedValueOnce({status:'unreachable'}).mockResolvedValue({status:'succeeded',value:{status:'succeeded',removedAt:new Date().toISOString()}});Object.assign(api,{removeTag});await coordinator.signIn('synthetic@example.invalid','synthetic');
 const before=vi.mocked(api.projection).mock.calls.length;
 expect(await coordinator.removeTag('tag','assignment')).toEqual({status:'unavailable'});expect(await coordinator.removeTag('tag','assignment')).toMatchObject({status:'succeeded'});
 expect(removeTag.mock.calls[0]).toEqual(removeTag.mock.calls[1]);expect(vi.mocked(api.projection).mock.calls.length).toBeGreaterThan(before);
});
it('T117: manual targets use only one page and append on explicit request',async()=>{
 const auth=new FakeAuth(),api=new FakeApi();api.session.mockResolvedValue({status:'succeeded',value:{...administratorSession,availableSections:['own_time','manual_capture']}});
 const target={targetType:'customer' as const,targetId:membershipId,displayName:'Alpha'};
 const workTargets=vi.fn().mockResolvedValueOnce({status:'succeeded',value:{targets:[target],nextCursor:'next'}}).mockResolvedValueOnce({status:'succeeded',value:{targets:[{...target,targetId:projection.customers[0]!.id,displayName:'Zeta'}],nextCursor:null}});
 const coordinator=new AdminWebCoordinator(auth,{...api,workTargets},()=>fixedNow);await coordinator.signIn('employee@example.test','secret');
 await coordinator.loadWorkTargets();expect(workTargets).toHaveBeenCalledTimes(1);
 expect(coordinator.getState()).toMatchObject({workTargets:{value:[target],nextCursor:'next'}});
 await coordinator.loadWorkTargets(null,true);expect(workTargets).toHaveBeenCalledTimes(2);
 expect(coordinator.getState()).toMatchObject({workTargets:{value:[target,expect.objectContaining({displayName:'Zeta'})],nextCursor:null}});
});

it.each(['section','global'] as const)('T117 R4: %s refresh retains the active people and target searches',async mode=>{
 const {api,coordinator}=setup();
 api.session.mockResolvedValue({status:'succeeded',value:{...administratorSession,availableSections:[...administratorSession.availableSections,'manual_capture']}});
 const managedActiveSummary=vi.fn().mockResolvedValue({status:'succeeded',value:{serverTime:new Date(fixedNow).toISOString(),totalCount:0,runningCount:0,people:[],nextCursor:null,packageUsage:null}});
 const workTargets=vi.fn().mockResolvedValue({status:'succeeded',value:{targets:[],nextCursor:null}});
 Object.assign(api,{managedActiveSummary,workTargets});await coordinator.signIn('admin@example.test','password');
 await coordinator.refreshManagedPeople(true,false,'2026-06','Ada');await coordinator.loadWorkTargets('Müller');
 if(mode==='section')await coordinator.retrySection('employees');else await coordinator.refresh();
 expect(managedActiveSummary).toHaveBeenLastCalledWith(expect.any(String),expect.objectContaining({search:'Ada',isRunning:true,cursor:null,fromInclusive:'2026-05-31T22:00:00.000Z'}));
 expect(coordinator.getState()).toMatchObject({managedPeople:{search:'Ada',month:'2026-06'}});
 if(mode==='global'){
  expect(workTargets).toHaveBeenLastCalledWith(expect.any(String),expect.objectContaining({search:'Müller',cursor:null}));
  expect(coordinator.getState()).toMatchObject({workTargets:{search:'Müller'}});
 }
});

it('T117 managed search keeps counters while paging, retries errors and discards older searches',async()=>{
 const {api,coordinator}=setup();
 const person={membershipId,displayName:'Alpha',role:'employee',location:null,isRunning:false,runningSince:null,runningTargetDisplayName:null,departedAt:null,monthWorkDurationSeconds:0};
 const summary={serverTime:new Date(fixedNow).toISOString(),totalCount:31,runningCount:12,people:[person],nextCursor:'next',packageUsage:null};
 let finishOld!:(value:unknown)=>void;
 const managed=vi.fn().mockResolvedValueOnce({status:'succeeded',value:summary})
  .mockResolvedValueOnce({status:'unreachable'})
  .mockResolvedValueOnce({status:'succeeded',value:{...summary,people:[{...person,membershipId:'20000000-0000-4000-8000-000000000099',displayName:'Zeta'}],nextCursor:null}})
  .mockImplementationOnce(()=>new Promise(resolve=>{finishOld=resolve;}))
  .mockResolvedValueOnce({status:'succeeded',value:{...summary,people:[],nextCursor:null}});
 Object.assign(api,{managedActiveSummary:managed});await coordinator.signIn('admin@example.test','password');
 await coordinator.refreshManagedPeople(null,false,'2026-07');expect(managed).toHaveBeenCalledTimes(1);
 await coordinator.refreshManagedPeople(null,true,'2026-07');expect(coordinator.getState()).toMatchObject({managedPeople:{failed:true,value:{people:[person]}}});
 await coordinator.refreshManagedPeople(null,true,'2026-07');
 expect(coordinator.getState()).toMatchObject({managedPeople:{failed:false,value:{totalCount:31,runningCount:12,people:[person,expect.objectContaining({displayName:'Zeta'})]}}});
 const old=coordinator.refreshManagedPeople(null,false,'2026-07','Alt');await coordinator.refreshManagedPeople(null,false,'2026-07','  Mu\u0308ller  ');
 expect(managed).toHaveBeenLastCalledWith(expect.any(String),expect.objectContaining({search:'Müller',cursor:null}));
 finishOld({status:'succeeded',value:summary});await old;
 expect(coordinator.getState()).toMatchObject({managedPeople:{search:'Müller',value:{people:[]}}});
});

it('T118 retries each unconfirmed pair with its own commandId and ignores an old authority response',async()=>{
 const {coordinator,api}=setup();
 const changeTargetAssignment=vi.fn().mockResolvedValueOnce({status:'unreachable'}).mockResolvedValueOnce({status:'succeeded',value:{status:'succeeded'}}).mockResolvedValueOnce({status:'succeeded',value:{status:'succeeded'}});
 Object.assign(api,{changeTargetAssignment});await coordinator.signIn('synthetic@example.invalid','synthetic');
 const pair={membershipId,targetType:'customer' as const,targetId:'40000000-0000-4000-8000-000000000001',assigned:true};
 expect(await coordinator.changeTargetAssignment?.(pair)).toEqual({status:'unavailable'});
 await coordinator.changeTargetAssignment?.({...pair,targetId:'40000000-0000-4000-8000-000000000002'});
 await coordinator.changeTargetAssignment?.(pair);
 expect(changeTargetAssignment).toHaveBeenCalledTimes(3);
 const commands=changeTargetAssignment.mock.calls.map(c=>c[1]);expect(commands[2].commandId).toBe(commands[0].commandId);expect(commands[1].commandId).not.toBe(commands[0].commandId);
 const response=deferred<any>();Object.assign(api,{targetAssignments:()=>response.promise});
 const pending=coordinator.readTargetAssignments?.({membershipId,search:null,cursor:null});await coordinator.signOut();response.resolve({status:'succeeded',value:{items:[],nextCursor:null}});
 expect(await pending).toEqual({status:'authority_rejected'});
});
it('T118 keeps assigned and all target pages independent and allows a visible favorite to start',async()=>{
 const {api,coordinator}=setup();api.session.mockResolvedValue({status:'succeeded',value:{...administratorSession,availableSections:['own_time','manual_capture']}});
 const favorite={targetType:'customer' as const,targetId:membershipId,displayName:'Mein Kunde',assignedToMe:true};
 const assigned=deferred<any>();const querySearch=vi.fn(async(_token,kind,request)=>request.assignedOnly?assigned.promise:{status:'succeeded',value:{targets:[],nextCursor:null}});
 const workTargets=vi.fn().mockResolvedValue({status:'succeeded',value:{targets:[],nextCursor:null}}),manualLifecycle=vi.fn().mockResolvedValue({status:'unreachable'});
 Object.assign(api,{querySearch,workTargets,manualLifecycle});await coordinator.signIn('synthetic@example.invalid','synthetic');
 await coordinator.loadWorkTargets();const pending=coordinator.querySearch('work_targets',{search:null,cursor:null,assignedOnly:true});
 await coordinator.querySearch('work_targets',{search:null,cursor:null});assigned.resolve({status:'succeeded',value:{targets:[favorite],nextCursor:null}});
 expect(await pending).toEqual({status:'ready',value:{targets:[favorite],nextCursor:null}});
 await coordinator.captureManual(favorite);expect(manualLifecycle).toHaveBeenCalledTimes(1);
});
it.each([true,false])('T118 review: a new %s intention after the opposite command never replays an old receipt',async assigned=>{
 for(const oppositeConfirmed of [true,false]) {
  const {coordinator,api}=setup();let stored=!assigned,calls=0;const receipts=new Set<string>();
  // Migration 057 replays a receipt without reapplying its historical change.
  const changeTargetAssignment=vi.fn(async(_token:string,command:any)=>{
   if(receipts.has(command.commandId))return {status:'succeeded',value:{status:'succeeded'}};
   receipts.add(command.commandId);stored=command.assigned;calls++;
   return calls===1||calls===2&&!oppositeConfirmed?{status:'unreachable'}:{status:'succeeded',value:{status:'succeeded'}};
  });
  Object.assign(api,{changeTargetAssignment});await coordinator.signIn('synthetic@example.invalid','synthetic');
  const pair={membershipId,targetType:'customer' as const,targetId:projection.customers[0]!.id,assigned};
  expect(await coordinator.changeTargetAssignment(pair)).toEqual({status:'unavailable'});
  await coordinator.changeTargetAssignment({...pair,assigned:!assigned});
  expect(await coordinator.changeTargetAssignment(pair)).toEqual({status:'succeeded'});
  expect(stored).toBe(assigned);
  expect(changeTargetAssignment.mock.calls[2]![1].commandId).not.toBe(changeTargetAssignment.mock.calls[0]![1].commandId);
 }
});
it('T118 review: a favorite on page one still starts after retrying page two',async()=>{
 const {api,coordinator}=setup();api.session.mockResolvedValue({status:'succeeded',value:{...administratorSession,availableSections:['own_time','manual_capture']}});
 const favorite={targetType:'customer' as const,targetId:membershipId,displayName:'Mein Kunde',assignedToMe:true};
 const querySearch=vi.fn().mockResolvedValueOnce({status:'succeeded',value:{targets:[favorite],nextCursor:'next'}})
  .mockResolvedValueOnce({status:'unreachable'}).mockResolvedValueOnce({status:'succeeded',value:{targets:[{...favorite,targetId:projection.customers[0]!.id}],nextCursor:null}});
 const workTargets=vi.fn().mockResolvedValue({status:'succeeded',value:{targets:[],nextCursor:null}}),manualLifecycle=vi.fn().mockResolvedValue({status:'unreachable'});
 Object.assign(api,{querySearch,workTargets,manualLifecycle});await coordinator.signIn('synthetic@example.invalid','synthetic');await coordinator.loadWorkTargets();
 await coordinator.querySearch('work_targets',{search:null,cursor:null,assignedOnly:true});
 expect(await coordinator.querySearch('work_targets',{search:null,cursor:'next',assignedOnly:true})).toEqual({status:'unavailable'});
 await coordinator.querySearch('work_targets',{search:null,cursor:'next',assignedOnly:true});
 await coordinator.captureManual(favorite);expect(manualLifecycle).toHaveBeenCalledOnce();
});

const reviewDayPage = (complete = true) => ({reviewItemId:reviewItem.reviewItemId,
  windowStartedAt:'2026-07-19T22:00:00.000Z',windowEndedAt:'2026-07-20T22:00:00.000Z',complete,activeRecord:null,
  records:[{timeRecordId:stoppedRecord.timeRecordId,targetDisplayName:stoppedRecord.targetDisplayName,startedAt:stoppedRecord.startedAt,stoppedAt:stoppedRecord.stoppedAt}]});
it('T148a keeps the effective work modes when the Web coordinator assembles review days',async()=>{
  const {api,coordinator}=setup();
  api.reviewItems.mockResolvedValue({status:'succeeded',value:{items:[reviewItem],nextCursor:null}});
  const day=reviewDayPage(), base=day.records[0]!;
  const records=[{...base,workMode:'online' as const},{...base,timeRecordId:'90000000-0000-4000-8000-000000000003',workMode:null}];
  const query=vi.fn<NonNullable<AdminWebApiPort['queryReviewDays']>>()
    .mockResolvedValue({status:'succeeded',value:{status:'ready',days:[{...day,records}],nextCursor:null}});
  Object.assign(api,{queryReviewDays:query});
  await coordinator.signIn('admin@example.test','secret');
  const result=await coordinator.loadReviewDays([reviewItem.reviewItemId]);
  expect(result[reviewItem.reviewItemId]).toMatchObject({status:'ready',value:{records}});
});

it('T135 batches only review IDs, assembles bounded pages and leaves omitted cases retryable',async()=>{
 const {api,coordinator}=setup(),missing={...reviewItem,reviewItemId:'90000000-0000-4000-8000-000000000099'};
 api.reviewItems.mockResolvedValue({status:'succeeded',value:{items:[reviewItem,missing],nextCursor:null}});
 const query=vi.fn<NonNullable<AdminWebApiPort['queryReviewDays']>>()
  .mockResolvedValueOnce({status:'succeeded',value:{status:'ready',days:[reviewDayPage(false)],nextCursor:'d1:cGFnZTI'}})
  .mockResolvedValueOnce({status:'succeeded',value:{status:'ready',days:[{...reviewDayPage(),records:[{...reviewDayPage().records[0]!,timeRecordId:'90000000-0000-4000-8000-000000000003'}]}],nextCursor:null}});
 Object.assign(api,{queryReviewDays:query});await coordinator.signIn('admin@example.test','secret');
 const ids=[reviewItem.reviewItemId,missing.reviewItemId],result=await coordinator.loadReviewDays(ids);
 expect(query.mock.calls.map(([,body])=>body)).toEqual([{expectedMembershipId:membershipId,reviewItemIds:ids,cursor:null},{expectedMembershipId:membershipId,reviewItemIds:ids,cursor:'d1:cGFnZTI'}]);
 expect(result[reviewItem.reviewItemId]).toMatchObject({status:'ready',value:{records:[{timeRecordId:stoppedRecord.timeRecordId},{timeRecordId:'90000000-0000-4000-8000-000000000003'}]}});
 expect(result[missing.reviewItemId]).toMatchObject({status:'unavailable',value:null});
});
it.each(['repeat-cursor','repeat-record','unreachable'] as const)('T135 retains no partial day on %s',async failure=>{
 const {api,coordinator}=setup();api.reviewItems.mockResolvedValue({status:'succeeded',value:{items:[reviewItem],nextCursor:null}});
 const first={status:'succeeded' as const,value:{status:'ready' as const,days:[reviewDayPage(false)],nextCursor:'d1:cGFnZTI'}};
 const query=vi.fn<NonNullable<AdminWebApiPort['queryReviewDays']>>().mockResolvedValueOnce(first)
  .mockResolvedValueOnce(failure==='unreachable'?{status:'unreachable'}:failure==='repeat-cursor'?first:
    {status:'succeeded',value:{status:'ready',days:[reviewDayPage()],nextCursor:null}});
 Object.assign(api,{queryReviewDays:query});await coordinator.signIn('admin@example.test','secret');
 expect((await coordinator.loadReviewDays([reviewItem.reviewItemId]))[reviewItem.reviewItemId]).toMatchObject({status:'unavailable',value:null});
 expect(query).toHaveBeenCalledTimes(2);
});
it('T135 discards a late batch after sign-out and permits closing with a note without fetching days',async()=>{
 const {api,coordinator}=setup();api.reviewItems.mockResolvedValue({status:'succeeded',value:{items:[reviewItem],nextCursor:null}});
 const pending=deferred<Awaited<ReturnType<NonNullable<AdminWebApiPort['queryReviewDays']>>>>();
 const query=vi.fn<NonNullable<AdminWebApiPort['queryReviewDays']>>().mockReturnValue(pending.promise);Object.assign(api,{queryReviewDays:query});
 await coordinator.signIn('admin@example.test','secret');
 coordinator.prepareAdjudication(reviewItem.reviewItemId,'no_time_record_change',null,null,null,'Mit der Person geklärt.');
 expect(coordinator.getState()).toMatchObject({adjudicationIntent:{resolution:'no_time_record_change'}});
 const read=coordinator.loadReviewDays([reviewItem.reviewItemId]);await coordinator.signOut();
 pending.resolve({status:'succeeded',value:{status:'ready',days:[reviewDayPage()],nextCursor:null}});
 expect(await read).toEqual({});expect(coordinator.getState()).toMatchObject({status:'signed_out'});
});

it('T055c does not keep a blocked manual capture for a later retry',async()=>{
 const auth=new FakeAuth(),api=new FakeApi();
 api.session.mockResolvedValue({status:'succeeded',value:{...administratorSession,role:'employee',availableSections:['own_time','manual_capture']}});
 const target={targetType:'customer' as const,targetId:projection.customers[0]!.id,displayName:'Werkstatt'};
 const workTargets=vi.fn(async()=>({status:'succeeded' as const,value:{targets:[target],nextCursor:null}}));
 const manualLifecycle=vi.fn<NonNullable<AdminWebApiPort['manualLifecycle']>>()
   .mockResolvedValueOnce({status:'succeeded',value:{status:'restore_review_required'}})
   .mockResolvedValue({status:'succeeded',value:{status:'synchronized',decision:'time_entry_started'}});
 const coordinator=new AdminWebCoordinator(auth,{...api,workTargets,manualLifecycle},()=>fixedNow);
 await coordinator.signIn('employee@example.test','secret');await coordinator.loadWorkTargets();await coordinator.captureManual(target);
 expect(coordinator.getState()).toMatchObject({status:'ready',manual:{pending:false,message:expect.stringContaining('nicht gespeichert')}});
 await coordinator.captureManual(target);
 expect(manualLifecycle).toHaveBeenCalledTimes(2);
 const [first,second]=manualLifecycle.mock.calls.map(call=>call[1]);
 expect(second!.workEvent.id).not.toBe(first!.workEvent.id);
 expect(second!.receipt.id).not.toBe(first!.receipt.id);
 expect(coordinator.getState()).toMatchObject({status:'ready',manual:{pending:false}});
});
it.each(['no_time_record_change','completeness_unconfirmed'] as const)('T055c routes %s to evidence resolution and retries the same immutable command',async resolution=>{
 const auth=new FakeAuth(),api=new FakeApi();
 const recovery={evidenceDigest:'a'.repeat(64),deviceId:'b'.repeat(64),localState:'confirmed' as const,state:'open' as const,closedAt:null,closureReason:null,serverContext:null};
 const item={...reviewItem,source:'restore_recovery' as const,recovery};
 api.reviewItems.mockResolvedValue({status:'succeeded',value:{items:[item],nextCursor:null}});
 const resolveRestoreReview=vi.fn<NonNullable<AdminWebApiPort['resolveRestoreReview']>>().mockResolvedValueOnce({status:'unreachable'}).mockResolvedValue({status:'succeeded',value:true});
 const coordinator=new AdminWebCoordinator(auth,{...api,resolveRestoreReview},()=>fixedNow);
 await coordinator.signIn('admin@example.test','secret');
 coordinator.prepareAdjudication(item.reviewItemId,resolution,null,null,null,'');
 expect(coordinator.getState()).toMatchObject({status:'ready',adjudicationIntent:null});
 coordinator.prepareAdjudication(item.reviewItemId,resolution,null,null,null,'Gemeinsam geprüft');
 await coordinator.confirmAdjudication();await coordinator.confirmAdjudication();
 expect(resolveRestoreReview).toHaveBeenCalledTimes(2);
 expect(resolveRestoreReview.mock.calls[1]).toEqual(resolveRestoreReview.mock.calls[0]);
 expect(resolveRestoreReview.mock.calls[0]![1]).toMatchObject({evidenceId:item.reviewItemId,expectedEvidenceDigest:recovery.evidenceDigest,resolution:{type:resolution}});
 expect(api.adjudicateReviewItem).not.toHaveBeenCalled();
});

it('T149a binds the brand to the signed-in organization and drops it on removal and sign-out', async () => {
  const {auth,api,coordinator} = setup();
  const brand = { light:{accent:'#254867',onAccent:'#FFFFFF',logo:'light'}, dark:{accent:'#C4DCFF',onAccent:'#0E1512',logo:'dark'} };
  const value = {contractVersion:1 as const,version:1,organizationId:administratorSession.organizationId,organizationName:'Beispielbetrieb',branding:brand};
  api.branding.mockResolvedValueOnce({status:'succeeded',value:{...value,organizationId:'another-organization'}});
  await coordinator.signIn('member@example.invalid','synthetic');
  expect(coordinator.getState()).toMatchObject({status:'ready'});
  expect(coordinator.getState()).not.toHaveProperty('branding',brand);
  api.branding.mockResolvedValueOnce({status:'succeeded',value});
  await coordinator.refresh();
  expect(coordinator.getState()).toMatchObject({status:'ready',branding:brand,brandOrganizationName:value.organizationName});
  await coordinator.refresh();
  expect(coordinator.getState()).not.toHaveProperty('branding',brand);
  const pending = deferred<ApiResult<typeof value>>();
  api.branding.mockImplementationOnce(()=>pending.promise);
  const refresh = coordinator.refresh();
  await vi.waitFor(()=>expect(api.branding).toHaveBeenCalledTimes(4));
  await coordinator.signOut();
  pending.resolve({status:'succeeded',value});
  await refresh;
  expect(coordinator.getState()).toEqual({status:'signed_out'});
  expect(auth.active).toBe(false);
});

it.each(['brand first','data first'] as const)('T149b publishes the first ready state independently of the brand (%s)', async order => {
  const {api,coordinator} = setup();
  const data = deferred<Awaited<ReturnType<typeof api.projection>>>();
  const branding = deferred<Awaited<ReturnType<typeof api.branding>>>();
  api.projection.mockReturnValueOnce(data.promise);
  api.branding.mockReturnValueOnce(branding.promise);
  const ready: Array<Extract<ReturnType<typeof coordinator.getState>, {status:'ready'}>> = [];
  coordinator.subscribe(() => {
    const state = coordinator.getState();
    if (state.status === 'ready') ready.push(state);
  });
  const login = coordinator.signIn('member@example.invalid','synthetic');
  // Synthetic grayscale PNG generated specifically for the branding fixture.
  const logo = 'iVBORw0KGgoAAAANSUhEUgAAAvgAAAAoCAAAAACu6NE5AAAAM0lEQVR4nO3BAQEAAACCIP+vbkhAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADwbHboAAHUyKSdAAAAAElFTkSuQmCC';
  const brand = {light:{accent:'#264565',onAccent:'#FFFFFF',logo},dark:{accent:'#CADEFE',onAccent:'#0E1512',logo}};
  const value = {contractVersion:1 as const,organizationId:administratorSession.organizationId,organizationName:'Blauwerk',version:1,branding:brand};
  try {
    await vi.waitFor(() => expect(api.projection).toHaveBeenCalledOnce());
    expect(api.branding).toHaveBeenCalledOnce();
    if (order === 'brand first') {
      branding.resolve({status:'succeeded',value});
      await new Promise(resolve => setTimeout(resolve,0));
      expect(ready).toHaveLength(0);
    }
    data.resolve({status:'succeeded',value:projection});
    await vi.waitFor(() => expect(ready.length).toBeGreaterThan(0));
    expect(ready[0]!.branding).toEqual(order === 'brand first' ? brand : undefined);
    if (order === 'data first') branding.resolve({status:'succeeded',value});
    await vi.waitFor(() => expect(coordinator.getState()).toMatchObject({status:'ready',branding:brand,brandOrganizationName:'Blauwerk'}));
  } finally {
    data.resolve({status:'succeeded',value:projection});
    branding.resolve({status:'succeeded',value});
    await login;
  }
});

it('carries the viewed state to the versioned customer routes and returns conflicts to the editor',async()=>{
  const {coordinator,api}=setup();
  const send=vi.fn<typeof fetch>(async()=>Response.json({status:'stale'},{status:409}));
  const web=new AdminWebApiClient(send);
  Object.assign(api,{manageCustomer:web.manageCustomer.bind(web),setCustomerQuota:web.setCustomerQuota.bind(web)});
  await coordinator.signIn('synthetic@example.invalid','synthetic');
  const customerId=projection.customers[0]!.id;
  expect(await coordinator.manageCustomer(customerId,{action:'deactivate'},7)).toEqual({status:'stale'});
  expect(await coordinator.setCustomerQuota(customerId,null,90)).toEqual({status:'stale'});
  expect(await coordinator.setCustomerQuota(customerId,60,null)).toEqual({status:'stale'});
  expect(send.mock.calls.map(([url,options])=>[url,JSON.parse(String(options?.body))])).toEqual([
    ['/v2/administration/customers/manage',{expectedMembershipId:membershipId,customerId,commandId:expect.any(String),action:'deactivate',expectedRowVersion:7}],
    ['/v2/administration/customers/quota',{expectedMembershipId:membershipId,customerId,commandId:expect.any(String),minutes:null,expectedMinutes:90}],
    ['/v2/administration/customers/quota',{expectedMembershipId:membershipId,customerId,commandId:expect.any(String),minutes:60,expectedMinutes:null}],
  ]);
  const base={expectedMembershipId:membershipId,customerId,commandId:crypto.randomUUID()};
  expect(await web.manageCustomer('token',{...base,action:'deactivate',expectedRowVersion:0})).toEqual({status:'invalid_response'});
  expect(await web.setCustomerQuota('token',{...base,minutes:60,expectedMinutes:45})).toEqual({status:'invalid_response'});
  expect(send).toHaveBeenCalledTimes(3);
  send.mockResolvedValueOnce(Response.json({status:'stale',extra:true},{status:409}));
  expect(await web.manageCustomer('token',{...base,action:'deactivate',expectedRowVersion:7})).toEqual({status:'invalid_response'});
  send.mockResolvedValueOnce(Response.json({status:'stale',extra:true},{status:409}));
  expect(await web.setCustomerQuota('token',{...base,minutes:60,expectedMinutes:30})).toEqual({status:'invalid_response'});
  for(const body of [null,{status:'unknown'}]){
    send.mockResolvedValueOnce(Response.json(body,{status:409}));
    expect(await web.setCustomerQuota('token',{...base,minutes:60,expectedMinutes:30})).toEqual({status:'invalid_response'});
  }
});

it('accepts versioned customer details only for the requested customer in the management view',async()=>{
  const customer={customerId:projection.customers[0]!.id,displayName:'Werkstatt',active:true,workDurationSeconds:0,running:false,quotaSeconds:null,quotaStage:'none',rowVersion:5};
  const page={version:'customer-hours.detail.v3',scope:'people',asOf:'2026-07-12T12:00:00.000Z',customer,people:[],nextCursor:null};
  const request={customerId:customer.customerId,expectedMembershipId:membershipId,fromInclusive:'2026-06-30T22:00:00.000Z',toExclusive:'2026-07-31T22:00:00.000Z',cursor:null,limit:50};
  const send=vi.fn<typeof fetch>(async()=>Response.json(page));
  const web=new AdminWebApiClient(send);
  const read=()=>web.querySearch('token','customer_detail',request);
  expect(await read()).toEqual({status:'succeeded',value:page});
  expect(send.mock.calls[0]![0]).toBe('/v3/customers/hours/detail');
  const selfCustomer={customerId:customer.customerId,displayName:customer.displayName,active:true,workDurationSeconds:0,running:false};
  const self={version:'customer-hours.detail.v1',scope:'self',asOf:page.asOf,customer:selfCustomer,days:[],nextCursor:null};
  send.mockResolvedValueOnce(Response.json(self));
  expect(await read()).toEqual({status:'succeeded',value:self});
  send.mockResolvedValueOnce(Response.json({...self,version:page.version,customer:{...selfCustomer,rowVersion:1}}));
  expect(await read()).toEqual({status:'invalid_response'});
  for(const patch of [{customer:null},{version:'customer-hours.detail.v1'},{customer:{...customer,rowVersion:undefined}},{customer:{...customer,rowVersion:0}},
      {customer:{...customer,customerId:membershipId}},{customer:{...customer,extra:true}},{scope:'self'}]){
    send.mockResolvedValueOnce(Response.json({...page,...patch}));
    expect(await read()).toEqual({status:'invalid_response'});
  }
});

// VORPRUEFUNG T-182 F1
it('T182: a fresh edit after rereading the restored quota is a new command', async () => {
  const {coordinator, api} = setup();
  const customerId = projection.customers[0]!.id;
  const customer = {customerId,displayName:'Hof',active:true,workDurationSeconds:0,running:false,
    quotaSeconds:3600,quotaStage:'ok',rowVersion:1};
  const page = {version:'customer-hours.detail.v3',scope:'people',asOf:'2026-07-12T12:00:00.000Z',
    customer,people:[],nextCursor:null};
  // Window one committed 90 but lost the reply. Window two restored 60.
  const send = vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(Response.json(page)).mockResolvedValueOnce(Response.json({status:'succeeded'}));
  const web = new AdminWebApiClient(send);
  Object.assign(api,{setCustomerQuota:web.setCustomerQuota.bind(web),querySearch:web.querySearch.bind(web)});
  await coordinator.signIn('synthetic@example.invalid','synthetic');
  expect(await coordinator.setCustomerQuota(customerId,90,60)).toEqual({status:'unavailable'});
  const read = await coordinator.querySearch('customer_detail',{customerId,
    fromInclusive:'2026-06-30T22:00:00.000Z',toExclusive:'2026-07-31T22:00:00.000Z',cursor:null});
  expect(read).toMatchObject({status:'ready',value:{customer:{quotaSeconds:3600}}});
  expect(await coordinator.setCustomerQuota(customerId,90,60)).toEqual({status:'succeeded'});
  const commands = send.mock.calls.filter(([url])=>String(url).endsWith('/quota'))
    .map(([,options])=>JSON.parse(String(options?.body)).commandId);
  expect(commands).toHaveLength(2);
  expect(commands[1]).not.toBe(commands[0]);
});

it('T182: a quota retry keeps its ID across failed, unrelated and paginated reads',async()=>{
  const {coordinator,api}=setup();
  const customerId=projection.customers[0]!.id;
  const customer={customerId,displayName:'Hof',active:true,workDurationSeconds:0,running:false};
  const page={version:'customer-hours.detail.v3',scope:'people',asOf:'2026-07-12T12:00:00.000Z',
    customer:{...customer,quotaSeconds:3600,quotaStage:'ok',rowVersion:1},people:[],nextCursor:null};
  const request={customerId,fromInclusive:'2026-06-30T22:00:00.000Z',toExclusive:'2026-07-31T22:00:00.000Z',cursor:null};
  const querySearch=vi.fn().mockResolvedValue({status:'succeeded',value:page});
  const setCustomerQuota=vi.fn<NonNullable<AdminWebApiPort['setCustomerQuota']>>().mockResolvedValue({status:'unreachable'});
  Object.assign(api,{querySearch,setCustomerQuota});
  await coordinator.signIn('synthetic@example.invalid','synthetic');
  const save=async(minutes:number|null)=>{
    expect(await coordinator.setCustomerQuota(customerId,minutes,60)).toEqual({status:'unavailable'});
    return setCustomerQuota.mock.calls.at(-1)![1].commandId;
  };
  const id=await save(90);
  expect(await save(90)).toBe(id);
  querySearch.mockResolvedValueOnce({status:'unreachable'});
  expect(await coordinator.querySearch('customer_detail',request)).toEqual({status:'unavailable'});
  const other=crypto.randomUUID();
  querySearch.mockResolvedValueOnce({status:'succeeded',value:{...page,customer:{...page.customer,customerId:other}}});
  await coordinator.querySearch('customer_detail',{...request,customerId:other});
  await coordinator.querySearch('customer_detail',{...request,cursor:'next'});
  querySearch.mockResolvedValueOnce({status:'succeeded',value:{version:'customer-hours.detail.v1',scope:'self',
    asOf:page.asOf,customer,days:[],nextCursor:null}});
  await coordinator.querySearch('customer_detail',request);
  expect(await save(90)).toBe(id);

  const read=deferred<ApiResult<typeof page>>();
  querySearch.mockReturnValueOnce(read.promise);
  const late=coordinator.querySearch('customer_detail',request);
  const removal=await save(null);
  expect(removal).not.toBe(id);
  read.resolve({status:'succeeded',value:page});
  expect(await late).toMatchObject({status:'ready'});
  expect(await save(null)).toBe(removal);
});

it.each(['employee','standortleitung','administrator'] as const)('T150 only an active administrator can change strict assignments (%s)',async role=>{
  const auth = new FakeAuth(), api = new FakeApi();
  api.session.mockResolvedValue({status:'succeeded',value:{...administratorSession,role}});
  const strictAssignments = vi.fn<NonNullable<AdminWebApiPort['strictAssignments']>>(async () =>
    ({status:'succeeded',value:{enabled:true,unassignedCount:0,updateRequiredCount:0}}));
  const coordinator = new AdminWebCoordinator(auth,{...api,strictAssignments},()=>fixedNow);
  await coordinator.signIn('a@example.test','secret');
  expect(coordinator.getState().status).toBe('ready');
  if (role !== 'administrator') {
    expect(await coordinator.strictAssignments(true)).toBeNull();
    expect(strictAssignments).not.toHaveBeenCalled();
    return;
  }
  expect(await coordinator.strictAssignments(true)).toEqual({enabled:true,unassignedCount:0,updateRequiredCount:0});
  expect(strictAssignments.mock.calls[0]?.[1]).toEqual({expectedMembershipId:membershipId,enabled:true,commandId:expect.any(String)});
  const pending = deferred<ApiResult<import('@taptime/mobile-work-contract').StrictAssignmentState>>();
  strictAssignments.mockReturnValueOnce(pending.promise);
  const reading = coordinator.strictAssignments();
  await coordinator.signOut();
  pending.resolve({status:'succeeded',value:{enabled:false,unassignedCount:2,updateRequiredCount:0}});
  expect(await reading).toBeNull();
});
