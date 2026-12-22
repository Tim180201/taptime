// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { caddyImage, localListeners, requestSite, siteBlock } from '../../../infrastructure/caddy/tests/localCaddy.mjs';

const container = `taptime-t094b-${randomUUID()}`;
let directory: string | undefined;
let port: number;
const index = '<!doctype html><title>T-094b actual Caddy SPA fallback</title>';
const docker = (...args: string[]) => execFileSync('docker', args, {
  encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'],
});

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'taptime-t094b-'));
  const production = readFileSync(new URL('../../../infrastructure/caddy/Caddyfile', import.meta.url), 'utf8');
  const admin = siteBlock(production, 'admin.tb-infra.de');
  writeFileSync(join(directory, 'Caddyfile'), localListeners(admin));
  mkdirSync(join(directory, 'admin-web', 'current'), { recursive: true });
  writeFileSync(join(directory, 'admin-web', 'current', 'index.html'), index);
  docker('create', '--name', container, '--publish', '127.0.0.1:0:8080',
    caddyImage, 'caddy', 'run', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile');
  docker('cp', join(directory, 'Caddyfile'), `${container}:/etc/caddy/Caddyfile`);
  docker('cp', join(directory, 'admin-web'), `${container}:/srv/admin-web`);
  docker('start', container);
  port = Number(docker('inspect', '--format', '{{(index (index .NetworkSettings.Ports "8080/tcp") 0).HostPort}}', container));
  const deadline = Date.now() + 10_000;
  while (true) {
    try { if ((await requestSite(port, 'admin.tb-infra.de', '/')).ok) break; } catch { /* wait for the listener */ }
    if (Date.now() >= deadline) throw new Error('Local Caddy did not start');
    await setTimeout(100);
  }
}, 60_000);

afterAll(() => {
  try { docker('rm', '--force', container); } finally {
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

it('serves /passwort-neu as index.html through the real production SPA boundary', async () => {
  for (const host of ['admin.tb-infra.de', 'portal.taptura.de']) {
    const response = await requestSite(port, host, '/passwort-neu');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await response.text()).toBe(index);
    const home = await requestSite(port, host, '/');
    expect(await home.text()).toBe(index);
  }
});
