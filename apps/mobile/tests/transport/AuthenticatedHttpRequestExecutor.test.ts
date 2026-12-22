import { describe, expect, it, vi } from 'vitest';
import type {
  AuthenticatedRequestAttempt,
  AuthenticatedRequestCapability,
  AuthenticatedRequestExecution,
  EphemeralAccessTokenReader,
} from '../../src/auth/contracts';
import { AuthenticatedHttpRequestExecutor } from '../../src/transport/AuthenticatedHttpRequestExecutor';

class FixedAuthentication implements AuthenticatedRequestCapability {
  constructor(private readonly accessToken = 'memory-only-access') {}

  async executeAuthenticatedRequest<Value>(
    attempt: (
      accessToken: EphemeralAccessTokenReader,
    ) => Promise<AuthenticatedRequestAttempt<Value>>,
  ): Promise<AuthenticatedRequestExecution<Value>> {
    return attempt(() => this.accessToken);
  }
}

class CountingAuthentication implements AuthenticatedRequestCapability {
  calls = 0;

  async executeAuthenticatedRequest<Value>(
    attempt: (
      accessToken: EphemeralAccessTokenReader,
    ) => Promise<AuthenticatedRequestAttempt<Value>>,
  ): Promise<AuthenticatedRequestExecution<Value>> {
    this.calls += 1;
    return attempt(() => 'token');
  }
}

describe('AuthenticatedHttpRequestExecutor', () => {
  it('T150 requests assignment decisions only for lifecycle and restore evidence', async () => {
    const fetchRequest = vi.fn<typeof fetch>(async () => Response.json({}));
    const executor = new AuthenticatedHttpRequestExecutor(new FixedAuthentication(),fetchRequest);
    for (const path of ['v1/lifecycle-events','v6/lifecycle-events/offline','v2/lifecycle-events/reconcile','v1/restore-recovery/evidence','v1/mobile/own-time/query']) {
      await executor.post(new URL('https://api.example/'+path),'{}',{includeTimeDetails:true});
      const version = path.includes('own-time') ? 'v3' : 'v4';
      expect(fetchRequest.mock.lastCall?.[1]).toMatchObject({headers:{Accept:`application/vnd.taptime.time-details.${version}+json`}});
    }
  });

  it('T103 negotiates active capture without changing legacy calendar negotiation', async () => {
    const fetchRequest = vi.fn<typeof fetch>(async()=>Response.json({}));
    const executor = new AuthenticatedHttpRequestExecutor(new FixedAuthentication(),fetchRequest);
    for (const [options,accept] of [[{},'application/json'],[{includeCalendarBreaks:true},'application/vnd.taptime.time-calendar.v1+json'],
      [{includeActiveCapture:true},'application/vnd.taptime.time-calendar.v2+json']] as const) {
      await executor.post(new URL('https://api.example/v1/mobile/own-time/query'),'{}',options);
      expect(fetchRequest.mock.lastCall?.[1]).toMatchObject({headers:{Accept:accept}});
    }
  });
  it('binds the default browser fetch to its global receiver', async () => {
    vi.stubGlobal('fetch', function (this: unknown) {
      if (this !== globalThis) throw new TypeError('Illegal invocation');
      return Promise.resolve(Response.json({ accepted: true }));
    });
    try {
      await expect(new AuthenticatedHttpRequestExecutor(new FixedAuthentication())
        .post(new URL('https://api.example/v1/test'), '{}'))
        .resolves.toMatchObject({ status: 'response', statusCode: 200, body: '{"accepted":true}' });
    } finally { vi.unstubAllGlobals(); }
  });
  it('injects the access token only as Bearer and fixes JSON, cookie and redirect policy', async () => {
    const requests: Array<[URL | RequestInfo, RequestInit | undefined]> = [];
    const executor = new AuthenticatedHttpRequestExecutor(
      new FixedAuthentication(),
      async (input, init) => {
        requests.push([input, init]);
        return Response.json({ accepted: true });
      },
    );
    const body = JSON.stringify({ organizationId: 'synthetic', payload: 'CaseSensitive' });

    await expect(executor.post(new URL('https://api.example/v1/test'), body)).resolves.toEqual({
      status: 'response',
      statusCode: 200,
      contentType: 'application/json',
      body: '{"accepted":true}',
    });
    expect(requests).toEqual([[
      'https://api.example/v1/test',
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer memory-only-access',
          'Cache-Control': 'no-store',
          'Content-Type': 'application/json',
        },
        body,
        credentials: 'omit',
        redirect: 'manual',
        signal: expect.any(AbortSignal),
      },
    ]]);
    expect(body).not.toContain('memory-only-access');
  });

  it('adds only the fixed compare-only Membership header when explicitly requested', async () => {
    const fetchRequest = vi.fn(async () => Response.json({ accepted: true }));
    const executor = new AuthenticatedHttpRequestExecutor(
      new FixedAuthentication(),
      fetchRequest,
    );
    const expectedMembershipId = '10000000-0000-4000-8000-000000000101';

    await executor.post(new URL('https://api.example/v1/lifecycle-events'), '{}', {
      expectedMembershipId,
    });

    expect(fetchRequest).toHaveBeenCalledWith(
      'https://api.example/v1/lifecycle-events',
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-TapTime-Expected-Membership-Id': expectedMembershipId,
        }),
      }),
    );
  });

  it.each([
    [false, '/v1/administration/employee-account-invitations/resend', 429],
    [true, '/v1/administration/employee-account-invitations/resend', 503],
    [true, '/v1/administration/managed-person-time', 429],
  ] as const)('keeps transient handling with invitation errors %s on %s for HTTP %s', async (optIn, path, status) => {
    const executor = new AuthenticatedHttpRequestExecutor(new FixedAuthentication(),
      async () => Response.json({ error: { code: 'invitation_rate_limited' } }, { status }), undefined, optIn);
    await expect(executor.post(new URL(path, 'https://api.example.test'), '{}'))
      .resolves.toEqual({ status: 'transient_failure' });
  });

  it.each([429, 500, 503])('maps HTTP %s to a typed transient failure', async (status) => {
    const executor = new AuthenticatedHttpRequestExecutor(
      new FixedAuthentication(),
      async () => new Response('{}', { status }),
    );
    await expect(executor.post(new URL('https://api.example/v1/test'), '{}'))
      .resolves.toEqual({ status: 'transient_failure' });
  });

  it('maps network and deadline failures to typed transient failures', async () => {
    const network = new AuthenticatedHttpRequestExecutor(
      new FixedAuthentication(),
      async () => { throw new Error('network detail'); },
    );
    await expect(network.post(new URL('https://api.example/v1/test'), '{}'))
      .resolves.toEqual({ status: 'transient_failure' });

    let suppliedSignal: AbortSignal | undefined;
    const deadline = new AuthenticatedHttpRequestExecutor(
      new FixedAuthentication(),
      async (_input, init) => new Promise<Response>((_resolve, reject) => {
        suppliedSignal = init?.signal ?? undefined;
        suppliedSignal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
      5,
    );
    await expect(deadline.post(new URL('https://api.example/v1/test'), '{}'))
      .resolves.toEqual({ status: 'transient_failure' });
    expect(suppliedSignal?.aborted).toBe(true);
  });

  it('treats rejected, manual, and reported redirects as unavailable without forwarding', async () => {
    const rejected = new AuthenticatedHttpRequestExecutor(
      new FixedAuthentication(),
      async () => { throw new TypeError('redirect mode is set to error'); },
    );
    await expect(rejected.post(new URL('https://api.example/v1/test'), '{}'))
      .resolves.toEqual({ status: 'unavailable' });

    const manual = new AuthenticatedHttpRequestExecutor(
      new FixedAuthentication(),
      async () => new Response(null, {
        status: 302,
        headers: { location: 'https://other-origin.example/credential-target' },
      }),
    );
    await expect(manual.post(new URL('https://api.example/v1/test'), '{}'))
      .resolves.toEqual({ status: 'unavailable' });

    const redirectedResponse = Response.json({ accepted: true });
    Object.defineProperty(redirectedResponse, 'redirected', { value: true });
    const reported = new AuthenticatedHttpRequestExecutor(
      new FixedAuthentication(),
      async () => redirectedResponse,
    );
    await expect(reported.post(new URL('https://api.example/v1/test'), '{}'))
      .resolves.toEqual({ status: 'unavailable' });
  });

  it('passes a 401 only to the authority capability and never consumes its body', async () => {
    const authentication = new CountingAuthentication();
    const executor = new AuthenticatedHttpRequestExecutor(
      authentication,
      async () => new Response('provider detail', { status: 401 }),
    );

    await expect(executor.post(new URL('https://api.example/v1/test'), '{}'))
      .resolves.toEqual({ status: 'authority_rejected' });
    expect(authentication.calls).toBe(1);
  });

  it('rejects oversized request and response bodies before returning application data', async () => {
    const fetchRequest = vi.fn(async () => new Response('x'.repeat(16 * 1024 + 1), {
      headers: { 'content-type': 'application/json' },
    }));
    const executor = new AuthenticatedHttpRequestExecutor(
      new FixedAuthentication(),
      fetchRequest,
    );

    await expect(executor.post(
      new URL('https://api.example/v1/test'),
      'x'.repeat(16 * 1024 + 1),
    )).resolves.toEqual({ status: 'unavailable' });
    expect(fetchRequest).not.toHaveBeenCalled();

    await expect(executor.post(new URL('https://api.example/v1/test'), '{}'))
      .resolves.toEqual({ status: 'unavailable' });
  });

  it('cancels an oversized streamed response without Content-Length before full buffering', async () => {
    const cancel = vi.fn();
    let chunkIndex = 0;
    const chunks = [
      new Uint8Array(8 * 1024),
      new Uint8Array(8 * 1024),
      new Uint8Array(1),
    ];
    const response = new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunks[chunkIndex++]!);
      },
      cancel,
    }, {
      // Match expo/fetch's lazy native response stream rather than prefetching another chunk.
      highWaterMark: 0,
    }), {
      headers: { 'content-type': 'application/json' },
    });
    const text = vi.spyOn(response, 'text');
    const executor = new AuthenticatedHttpRequestExecutor(
      new FixedAuthentication(),
      async () => response,
    );

    await expect(executor.post(new URL('https://api.example/v1/test'), '{}'))
      .resolves.toEqual({ status: 'unavailable' });
    expect(text).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(chunkIndex).toBe(3);
  });

  it('rejects invalid body length metadata and invalid deadlines fail-fast', async () => {
    const executor = new AuthenticatedHttpRequestExecutor(
      new FixedAuthentication(),
      async () => new Response('{}', { headers: { 'content-length': 'not-a-number' } }),
    );
    await expect(executor.post(new URL('https://api.example/v1/test'), '{}'))
      .resolves.toEqual({ status: 'unavailable' });
    expect(() => new AuthenticatedHttpRequestExecutor(new FixedAuthentication(), fetch, 0))
      .toThrow('positive safe integer');
  });
});

it.each(['/v1/mobile/own-time/query','/v1/administration/managed-person-time'])('T-066 permits long Unicode time details only on opted-in time reads: %s',async path=>{
  const records=Array.from({length:20},(_,index)=>({timeRecordId:`10000000-0000-4000-8000-${String(index).padStart(12,'0')}`,source:'recovered',targetType:'customer',targetDisplayName:'Kunde',status:'stopped',
    startedAt:'2026-09-20T08:00:00.000Z',stoppedAt:'2026-09-20T09:00:00.000Z',startedVia:null,stoppedVia:null,
    details:{origin:'backfilled',baseRowVersion:0,effectiveRevisionNumber:2,changed:true,comment:'😀'.repeat(500),change:{at:'2026-09-21T08:00:00.000Z',reason:'😀'.repeat(500),actor:'administration'},overlapsAnotherRecord:false}}));
  const value={activeRecord:null,records,nextCursor:null,windowStartedAt:'2026-09-01T00:00:00.000Z',windowEndedAt:'2026-09-21T12:00:00.000Z'};
  const {isDetailedTimeResponse}=await import('@taptime/mobile-work-contract');expect(isDetailedTimeResponse(value)).toBe(true);
  const executor=new AuthenticatedHttpRequestExecutor(new FixedAuthentication(),async()=>Response.json(value));
  expect((await executor.post(new URL(`https://example.invalid${path}`),'{}',{includeTimeDetails:true})).status).toBe('response');
  expect((await executor.post(new URL(`https://example.invalid${path}`),'{}')).status).toBe('unavailable');
  expect((await executor.post(new URL('https://example.invalid/v2/offline-events'),'{}',{includeTimeDetails:true})).status).toBe('unavailable');
  const excessive=new AuthenticatedHttpRequestExecutor(new FixedAuthentication(),async()=>new Response('x'.repeat(256*1024+1)));
  expect((await excessive.post(new URL(`https://example.invalid${path}`),'{}',{includeTimeDetails:true})).status).toBe('unavailable');
});

it.each(['/v3/offline-capture-leases','/v3/offline-capture-leases/page'])('T150 negotiates assignment review on %s', async path => {
  const send = vi.fn<typeof fetch>(async () => Response.json({}));
  const executor = new AuthenticatedHttpRequestExecutor(new FixedAuthentication(), send);
  await executor.post(new URL('https://api.example'+path),'{}');
  expect(send.mock.lastCall?.[1]).toMatchObject({headers:{Accept:'application/vnd.taptime.time-details.v4+json'}});
});
