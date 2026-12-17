import { describe, expect, it, vi } from 'vitest';
import { TapTimeSessionApiClient } from '../../src/auth/TapTimeSessionApiClient';

const session = {
  userId: '10000000-0000-4000-8000-000000000101',
  membershipId: '12000000-0000-4000-8000-000000000101',
  organizationId: '00000000-0000-4000-8000-000000000101',
  role: 'employee',
  nfcSetupAvailable: false,
};

const v5Type = 'application/vnd.taptime.mobile-session.v5+json';
const v4Type = 'application/vnd.taptime.mobile-session.v4+json';
const v4 = { ...session, locationsEnabled: false, managementScope: null, workModeEnabled: true };
const v5 = { ...v4, displayName: 'Test Nord' };

describe('TapTimeSessionApiClient', () => {
  it.each(['Test Nord', '𐐀'.repeat(120), null])('accepts a canonical v5 name or null', async displayName => {
    const body = { ...v5, displayName };
    const client = new TapTimeSessionApiClient('https://api.example/', async () =>
      Response.json(body, { headers: { 'Content-Type': v5Type + '; charset=utf-8' } }));
    expect(await client.resolve('token')).toEqual({ status: 'resolved', session: body });
  });

  it.each([
    { ...v5, extra: true }, { ...v5, displayName: false }, { ...v5, displayName: '𐐀'.repeat(121) },
    { ...v5, displayName: ' Untrimmed' }, { ...v5, displayName: '' }, { ...v5, workModeEnabled: 'yes' },
    { ...session, displayName: 'Test Nord' }, v4,
    { userId: session.userId, membershipId: session.membershipId, organizationId: session.organizationId, role: session.role },
  ])('rejects malformed v5 without downgrading', async body => {
    const send = vi.fn(async () => Response.json(body, { headers: { 'Content-Type': v5Type } }));
    const client = new TapTimeSessionApiClient('https://api.example/', send);
    expect(await client.resolve('token')).toEqual({ status: 'unavailable' });
    expect(send).toHaveBeenCalledOnce();
  });

  it('rejects an incomplete name-bearing response even without a v5 content type', async () => {
    const client = new TapTimeSessionApiClient('https://api.example/', async () =>
      Response.json({ ...session, displayName: 'Test Nord' }));
    expect(await client.resolve('token')).toEqual({ status: 'unavailable' });
  });

  it('retries v4 only after a valid four-field legacy response and retains work mode', async () => {
    const { nfcSetupAvailable: _, ...v1 } = session;
    const accepts: string[] = [];
    const client = new TapTimeSessionApiClient('https://api.example/', async (_url, init) => {
      const accept = new Headers(init?.headers).get('Accept')!;
      accepts.push(accept);
      return Response.json(accept === v4Type ? v4 : v1);
    });
    expect(await client.resolve('token')).toEqual({ status: 'resolved', session: v4 });
    expect(accepts).toEqual([v5Type, v4Type]);
  });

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
    expect(accepts).toEqual([v5Type, v4Type, 'application/vnd.taptime.mobile-session.v3+json']);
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
      headers: { Accept: v5Type, Authorization: 'Bearer memory-only-access' },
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
