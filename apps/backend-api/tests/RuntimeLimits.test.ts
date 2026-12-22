import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { Pool } from 'pg';
import { parse } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import { createBackendHttpServer } from '../src/BackendHttpServer.js';
import { REQUEST_RATE_LIMIT_POLICIES as limits } from '../src/RequestRateLimiter.js';
import { createBackendApiRuntime, type BackendApiRuntimeConfiguration } from '../src/runtime.js';
import type { BackendApiDependencies } from '../src/types.js';
import { closeServer, listen } from './fixtures.js';

afterEach(() => vi.restoreAllMocks());

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const fields = [...source('../src/main.ts').matchAll(/const (\w+DatabaseUrl) = requiredEnvironmentValue/g)]
  .map(match => match[1]!).concat('operatorDatabaseUrl');
const config = {
  ...Object.fromEntries(fields.map(field => [field, `postgresql://${field}@127.0.0.1/test`])),
  mobileOwnTimeCursorHmacKey: Buffer.alloc(32, 7).toString('base64url'),
  supabaseIssuer: 'https://example.invalid/auth/v1',
} as unknown as BackendApiRuntimeConfiguration;

async function poolSizes(maxConnections: number) {
  const events = vi.spyOn(Pool.prototype, 'on');
  const runtime = createBackendApiRuntime({ ...config, maxConnections });
  try {
    const pools = [...new Set(events.mock.contexts.filter((pool): pool is Pool => pool instanceof Pool))];
    expect(pools.length).toBe(fields.length + 1);
    return pools.map(pool => pool.options.max!);
  } finally {
    await runtime.close();
    events.mockRestore();
  }
}

it.each(['local', 'server'])('budgets every configured pool against PostgreSQL in %s Compose', async kind => {
  const { database, 'backend-api': backend } = parse(source(`../../../infrastructure/docker-compose.${kind}.yml`)).services;
  const max = Number(backend.environment.TAPTIME_MAX_CONNECTIONS);
  expect(database.command).toEqual(['postgres', '-N', String(max)]);
  const sizes = await poolSizes(max);
  expect(sizes.every(size => size > 0)).toBe(true);
  expect(sizes.filter(size => size === 1)).toHaveLength(1);
  expect(sizes.reduce((a, b) => a + b)).toBeLessThanOrEqual(max - 20);
  expect(await poolSizes(max * 2)).not.toEqual(sizes);
});

it('refuses an unsafe or malformed connection budget before opening pools', () => {
  for (const maxConnections of [fields.length + 20, NaN, 99.5]) {
    expect(() => createBackendApiRuntime({ ...config, maxConnections })).toThrow(/max_connections/);
  }
});

const secret = Buffer.alloc(32, 1).toString('base64url');
async function boundary() {
  let now = 0;
  const checkTenantAccess = vi.fn(async () => {});
  const verifyAccessToken = vi.fn(async (token: string) => {
    const [issuer, subject] = token.split('.');
    return issuer === 'invalid' ? null : {issuer, subject};
  });
  const errors = vi.fn();
  const server = createBackendHttpServer({
    authentication: { verifyAccessToken, checkTenantAccess },
    sessionAuthority: { resolve: async () => { throw new Error('private'); } },
    operator: { execute: async () => ({ status: 'unauthorized' }) },
  } as unknown as BackendApiDependencies, {
    clientAddressMode: {mode: 'trusted_proxy', sharedSecret: secret},
    rateLimitClock: () => now, onServerError: errors,
  });
  await listen(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  async function get(token: string, address = '192.0.2.1', path = '/v1/session') {
    const response = await fetch(base + path, {headers: {
      authorization: 'Bearer ' + token, 'x-forwarded-for': address,
      'x-forwarded-host': 'betreiber.tb-infra.de', 'x-taptime-proxy-secret': secret,
    }});
    await response.text();
    return response.status;
  }
  return { get, errors, verifyAccessToken, checkTenantAccess, advance: () => now += 60_000, close: () => closeServer(server) };
}

it('shares a verified account across tokens, addresses and hosts while isolating other accounts', async () => {
  const api = await boundary();
  try {
    for (let i = 0; i < limits.account; i++) expect(await api.get('one.alice.a')).toBe(503);
    expect(await api.get('one.bob.a')).toBe(503);
    expect(await api.get('two.alice.a')).toBe(503);
    api.checkTenantAccess.mockClear();
    expect(await api.get('one.alice.b', '192.0.2.2')).toBe(429);
    expect(await api.get('one.alice.c', '192.0.2.3', '/v1/operator/session')).toBe(429);
    expect(api.checkTenantAccess).not.toHaveBeenCalled();
    api.advance();
    expect(await api.get('one.alice.b')).toBe(503);
  } finally { await api.close(); }
});

it('preserves the stricter operator address budget without tenant lookup', async () => {
  const api = await boundary();
  try {
    for (let i = 0; i < limits.operator_api; i++) {
      expect(await api.get('one.alice.a', undefined, '/v1/operator/session')).toBe(401);
    }
    expect(await api.get('one.bob.a', undefined, '/v1/operator/session')).toBe(429);
    expect(api.checkTenantAccess).not.toHaveBeenCalled();
    expect(await api.get('one.bob.a')).toBe(503);
  } finally { await api.close(); }
});

it('retains the lower anonymous limit even for syntactically valid but rejected tokens', async () => {
  const api = await boundary();
  try {
    for (let i = 0; i < limits.general_api; i++) expect(await api.get(`invalid.user${i}.a`)).toBe(401);
    expect(await api.get('invalid.b.c')).toBe(429);
    expect(api.verifyAccessToken).toHaveBeenCalledTimes(limits.general_api);
    expect(api.checkTenantAccess).not.toHaveBeenCalled();
  } finally { await api.close(); }
});

it('limits a shared address above the per-account budget', async () => {
  const api = await boundary();
  try {
    expect(limits.shared_address).toBeGreaterThan(limits.account);
    for (let i = 0; i < limits.shared_address; i++) {
      expect(await api.get(`one.user${i}.a`)).toBe(503);
    }
    expect(await api.get('one.bob.a')).toBe(429);
    expect(await api.get('one.bob.a', '192.0.2.2')).toBe(503);
  } finally { await api.close(); }
});

it('counts one completed server error per route, excluding client errors and unknown URLs', async () => {
  const api = await boundary();
  try {
    expect(await api.get('one.alice.a')).toBe(503);
    expect(await api.get('-')).toBe(401);
    expect(await api.get('-', undefined, '/health')).toBe(503);
    expect(await api.get('one.alice.a', undefined, '/v1/session?private')).toBe(404);
    expect(api.errors.mock.calls).toEqual([['session']]);
  } finally { await api.close(); }
});
