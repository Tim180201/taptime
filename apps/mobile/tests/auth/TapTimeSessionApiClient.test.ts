import { describe, expect, it, vi } from 'vitest';
import { TapTimeSessionApiClient } from '../../src/auth/TapTimeSessionApiClient';

const session = {
  userId: '10000000-0000-4000-8000-000000000101',
  membershipId: '12000000-0000-4000-8000-000000000101',
  organizationId: '00000000-0000-4000-8000-000000000101',
  role: 'employee',
  nfcSetupAvailable: false,
};

describe('TapTimeSessionApiClient', () => {
  it.each([true, false])('reads the work mode switch from a v4 session (%s)', async workModeEnabled => {
    const body = { ...session, locationsEnabled: false, managementScope: null, workModeEnabled };
    const client = new TapTimeSessionApiClient('https://api.example/', async () => Response.json(body));
    expect(await client.resolve('token')).toEqual({ status: 'resolved', session: body });
  });

  it('negotiates the existing management and NFC capabilities on a pre-v4 server', async () => {
    const {nfcSetupAvailable: _, ...v1} = {...session,role:'administrator'};
    const v3 = {...v1,nfcSetupAvailable:true,locationsEnabled:true,managementScope:{kind:'organization'}};
    const accepts: string[] = [];
    const client = new TapTimeSessionApiClient('https://api.example/', async (_url, init) => {
      const accept = new Headers(init?.headers).get('Accept')!;
      accepts.push(accept);
      return Response.json(accept === 'application/vnd.taptime.mobile-session.v3+json' ? v3 : v1);
    });
    expect(await client.resolve('token')).toEqual({status:'resolved',session:v3});
    expect(accepts).toEqual(['application/vnd.taptime.mobile-session.v4+json','application/vnd.taptime.mobile-session.v3+json']);
  });

  it('T-096 reports update required without rejecting authority', async () => {
    const client = new TapTimeSessionApiClient('https://api.example/', async () => Response.json({error:{code:'app_update_required'}},{status:426}));
    expect(await client.resolve('token')).toEqual({status:'update_required'});
  });
  it('binds the default browser fetch to its global receiver', async () => {
    vi.stubGlobal('fetch', function (this: unknown) {
      if (this !== globalThis) throw new TypeError('Illegal invocation');
      return Promise.resolve(Response.json(session));
    });
    try {
      await expect(new TapTimeSessionApiClient('https://api.example/').resolve('synthetic'))
        .resolves.toEqual({ status: 'resolved', session });
    } finally { vi.unstubAllGlobals(); }
  });
  it('T068a preserves the named temporary pause response', async () => {
    const client = new TapTimeSessionApiClient('https://api.example/',
      async () => Response.json({ error: { code: 'organization_paused' } }, { status: 403 }));
    expect(await client.resolve('synthetic')).toEqual({ status: 'organization_paused' });
  });
  it.each([true, false])('T060 g: accepts the explicit NFC capability %s', async (nfcSetupAvailable) => {
    const body = { ...session, role: 'standortleitung', nfcSetupAvailable };
    const client = new TapTimeSessionApiClient('https://api.example/', async () => Response.json(body));
    await expect(client.resolve('token')).resolves.toEqual({ status: 'resolved', session: body });
  });
  it('T060 g: defaults a missing legacy NFC capability to false', async () => {
    const { nfcSetupAvailable: _, ...legacy } = session;
    const client = new TapTimeSessionApiClient('https://api.example/', async () => Response.json(legacy));
    await expect(client.resolve('token')).resolves.toEqual({ status: 'resolved', session });
  });

  it('accepts the server-issued Standortleitung role without promoting it to administrator', async () => {
    const body = { ...session, role: 'standortleitung' };
    const client = new TapTimeSessionApiClient('https://api.example/', async () => Response.json(body));
    await expect(client.resolve('token')).resolves.toEqual({ status: 'resolved', session: body });
  });

  it('records password reset completion with the recovery token and exact response', async () => {
    const requests: Array<[URL | RequestInfo, RequestInit | undefined]> = [];
    const client = new TapTimeSessionApiClient('https://api.example/base/', async (input, init) => {
      requests.push([input, init]);
      return Response.json({ status: 'succeeded' });
    });

    await expect(client.recordPasswordReset('recovery-access')).resolves.toEqual({
      status: 'recorded',
    });
    expect(String(requests[0]?.[0])).toBe(
      'https://api.example/base/v1/auth/password-reset/audit',
    );
    expect(requests[0]?.[1]).toMatchObject({
      method: 'POST', body: '{}', credentials: 'omit', redirect: 'error',
      headers: {
        Accept: 'application/json', Authorization: 'Bearer recovery-access',
        'Content-Type': 'application/json',
      },
    });
  });

  it.each([401, 403])('maps password-reset audit HTTP %s to authority rejection', async (status) => {
    const client = new TapTimeSessionApiClient(
      'https://api.example/', async () => new Response('{}', { status }),
    );
    await expect(client.recordPasswordReset('token')).resolves.toEqual({
      status: 'authority_rejected',
    });
  });

  it('sends the access token only as Bearer authorization to exact GET /v1/session', async () => {
    const requests: Array<[URL | RequestInfo, RequestInit | undefined]> = [];
    const fetchRequest: typeof fetch = async (input, init) => {
      requests.push([input, init]);
      return Response.json(session);
    };
    const client = new TapTimeSessionApiClient(
      'https://api.taptime.example/base/',
      fetchRequest,
    );

    await expect(client.resolve('memory-only-access')).resolves.toEqual({
      status: 'resolved', session,
    });
    expect(requests).toHaveLength(1);
    const [url, init] = requests[0]!;
    expect(String(url)).toBe('https://api.taptime.example/base/v1/session');
    expect(init).toEqual({
      method: 'GET',
      headers: { Accept: 'application/vnd.taptime.mobile-session.v4+json', Authorization: 'Bearer memory-only-access' },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
    expect(JSON.stringify(init)).not.toContain('refresh');
  });

  it('maps backend authority rejection distinctly', async () => {
    const client = new TapTimeSessionApiClient('https://api.example/', async () => new Response(
      JSON.stringify({ error: { code: 'unauthorized' } }), { status: 401 },
    ));
    await expect(client.resolve('token')).resolves.toEqual({ status: 'authority_rejected' });
  });

  it.each([400, 404, 429, 500, 503])(
    'maps HTTP %s to retryable context unavailability',
    async (status) => {
      const client = new TapTimeSessionApiClient(
        'https://api.example/',
        async () => new Response('{}', { status }),
      );
      await expect(client.resolve('token')).resolves.toEqual({ status: 'unavailable' });
    },
  );

  it.each([
    null,
    [],
    { ...session, nfcSetupAvailable: 'true' },
    { ...session, nfcSetupAvailable: null },
    { ...session, role: 'owner' },
    { ...session, userId: 'not-a-uuid' },
    { ...session, providerSubject: 'must-not-escape' },
    { userId: session.userId, role: 'employee' },
  ])('rejects malformed or over-broad success JSON', async (body) => {
    const client = new TapTimeSessionApiClient(
      'https://api.example/',
      async () => Response.json(body),
    );
    await expect(client.resolve('token')).resolves.toEqual({ status: 'unavailable' });
  });

  it('maps network and JSON failures to context unavailability', async () => {
    const networkClient = new TapTimeSessionApiClient('https://api.example/', async () => {
      throw new Error('network detail');
    });
    await expect(networkClient.resolve('token')).resolves.toEqual({ status: 'unavailable' });

    const jsonClient = new TapTimeSessionApiClient(
      'https://api.example/',
      async () => new Response('not-json'),
    );
    await expect(jsonClient.resolve('token')).resolves.toEqual({ status: 'unavailable' });
  });

  it('fails closed when a fetch implementation reports a redirected response', async () => {
    const response = Response.json(session);
    Object.defineProperty(response, 'redirected', { value: true });
    const client = new TapTimeSessionApiClient('https://api.example/', async () => response);

    await expect(client.resolve('memory-only-access')).resolves.toEqual({ status: 'unavailable' });
  });

  it('aborts a stalled request and maps it to retryable context unavailability', async () => {
    let suppliedSignal: AbortSignal | undefined;
    const client = new TapTimeSessionApiClient(
      'https://api.example/',
      async (_input, init) => new Promise<Response>((_resolve, reject) => {
        suppliedSignal = init?.signal ?? undefined;
        suppliedSignal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
      10,
    );

    await expect(client.resolve('memory-only-access')).resolves.toEqual({ status: 'unavailable' });
    expect(suppliedSignal?.aborted).toBe(true);
  });

  it('rejects an invalid request deadline at composition time', () => {
    expect(() => new TapTimeSessionApiClient('https://api.example/', fetch, 0))
      .toThrow('positive safe integer');
  });
});
