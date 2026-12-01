import { randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { migrate } from '../../backend-schema/src/index.js';
import { ids, seedB3, truncateB3 } from '../../backend-schema/tests/fixtures.js';
import { readBranding } from '../src/BrandingReader.js';
import { OperatorCoordinator } from '../src/OperatorCoordinator.js';
import { createBackendHttpServer } from '../src/BackendHttpServer.js';
import type { BackendApiDependencies } from '../src/types.js';
import { closeServer, listen } from './fixtures.js';

function chunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  const content = Buffer.concat([Buffer.from(type), data]);
  length.writeUInt32BE(data.length);
  checksum.writeUInt32BE(crc32(content));
  return Buffer.concat([length, content, checksum]);
}

function png(width = 4, options: { animated?: boolean; padding?: number; corrupt?:boolean } = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(1, 4);
  header[8] = 8; // grayscale
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    ...(options.animated ? [chunk('acTL', Buffer.from('0000000100000000','hex'))] : []),
    ...(options.padding ? [chunk('tEXt', Buffer.from('Note\0' + 'x'.repeat(options.padding)))] : []),
    chunk('IDAT', options.corrupt ? Buffer.from('broken pixels') : deflateSync(Buffer.alloc(1 + width))), chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}
const brand = { light: { accent: '#254867', logo: png(4) }, dark: { accent: '#C4DCFF', logo: png(6) } };
const pool = new Pool({connectionString:process.env.B3_DATABASE_URL ?? 'postgresql://timbartz@127.0.0.1:5432/taptime_b3'});
const issuer = 'https://branding.invalid';
const verifier = { verify: async (token: string) => ({status:'verified' as const,
  identity:{ issuer, subject:'operator' }, aal:token === 'low.test.token' ? 'aal1' as const : 'aal2' as const }) };
const operator = new OperatorCoordinator(pool, verifier);
const members = new Map<string, {organizationId:string; userId:string; membershipId:string}>();
let base: string;
const dependencies = {
  operator, sessionAuthority: { resolve: async (token: string) =>
    members.has(token.split('.')[0]!) ? { status:'resolved', session:members.get(token.split('.')[0]!) } : { status:'rejected' } },
  brandingReader: (session: NonNullable<ReturnType<typeof members.get>>) => readBranding(pool, session),
} as unknown as BackendApiDependencies;
let server: ReturnType<typeof createBackendHttpServer>;
const writePath = '/v1/operator/organizations/branding';
function request(branding: unknown = brand) {
  return { organizationId: ids.organizationA, rowVersion: 1, commandId: randomUUID(), reason: 'Ersteinrichtung', branding };
}
function post(path: string, body: string, token = 'high') {
  return fetch(base + path, { method:'POST', headers:{ authorization:'Bearer ' + token + '.test.token', 'content-type':'application/json',
    'x-forwarded-host':'betreiber.tb-infra.de' }, body });
}
function write(body: unknown, token = 'high') {
  return post(writePath, JSON.stringify(body), token);
}
function read(member = 'employeeA', etag?: string, method = 'GET') {
  return fetch(base + '/v1/branding', { method, headers:{ authorization:'Bearer ' + member + '.test.token', ...(etag ? {'if-none-match':etag} : {}) } });
}

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS taptime_server CASCADE; DROP TABLE IF EXISTS public.taptime_server_schema_migrations');
  await migrate(pool);
});
beforeEach(async () => {
  server = createBackendHttpServer(dependencies);
  await listen(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Expected test port');
  base = 'http://127.0.0.1:' + address.port;
  await truncateB3(pool);
  await pool.query('TRUNCATE taptime_server.platform_operators CASCADE');
  await seedB3(pool);
  await pool.query("INSERT INTO taptime_server.platform_operators(id,issuer,subject) VALUES($1,$2,'operator')",[randomUUID(),issuer]);
  for (const who of ['employeeA', 'employeeB', 'adminA', 'adminB'] as const) {
    const { rows:[row] } = await pool.query('SELECT id,organization_id FROM taptime_server.memberships WHERE user_id=$1',[ids[who]]);
    members.set(who,{organizationId:row.organization_id,userId:ids[who],membershipId:row.id});
  }
});
afterEach(async () => { await closeServer(server); });
afterAll(async () => { await pool.end(); });

it('Abnahme DS-10: sets, revises and removes branding with MFA, receipts, checksummed audit and scoped reads', async () => {
  const command = request();
  const first = await read();
  expect(first.status).toBe(200);
  expect(await first.json()).toMatchObject({contractVersion:1,version:0,branding:null});
  expect((await read('unknown')).status).toBe(401);
  expect((await write(command, 'low')).status).toBe(403);
  const saved = await write(command);
  expect(saved.status).toBe(200);
  expect(await (await write(command)).json()).toEqual(await saved.json());
  expect((await write(request(null))).status).toBe(409);
  const negotiate = (path: string) => fetch(base + '/v1/operator/' + path, {method:'POST',headers:{
    authorization:'Bearer high.test.token', 'x-forwarded-host':'betreiber.tb-infra.de',
    accept:'application/vnd.taptime.operator.v5+json', 'content-type':'application/json',
  },body:'{}'}).then(response=>response.json());
  expect(await negotiate('overview')).toMatchObject({organizations:expect.arrayContaining([expect.objectContaining({organization_id:ids.organizationA,branding_set:true})])});
  const auditPage = await negotiate('audit');
  expect(auditPage).toMatchObject({events:expect.arrayContaining([expect.objectContaining({action:'branding_set',branding_change:{light:{accent:brand.light.accent,sha256:expect.stringMatching(/^[a-f0-9]{64}$/)},dark:{accent:brand.dark.accent,sha256:expect.stringMatching(/^[a-f0-9]{64}$/)}}})])});
  const own = await read();
  const etag = own.headers.get('etag');
  expect(etag).toBeTruthy();
  expect(await own.json()).toMatchObject({contractVersion:1,version:1,branding:{
    light:{...brand.light,onAccent:'#FFFFFF'},dark:{...brand.dark,onAccent:'#0E1512'},
  }});
  expect((await read('employeeA',etag!)).status).toBe(304);
  expect(await (await read('employeeB',etag!)).json()).toMatchObject({branding:null});
  await pool.query("UPDATE taptime_server.memberships SET revoked_at=now(), row_version=row_version+1 WHERE id=$1",[members.get('employeeA')!.membershipId]);
  expect((await read('employeeA',etag!)).status).toBe(403);
  const updated = {...request({...brand,light:{...brand.light,accent:'#183545'}}),rowVersion:2};
  expect((await write(updated)).status).toBe(200);
  expect((await write({...request(null),rowVersion:3})).status).toBe(200);
  const audit = (await pool.query("SELECT * FROM taptime_server.platform_audit_events WHERE command_id=$1",[command.commandId])).rows;
  expect(audit).toHaveLength(1);
  expect(JSON.stringify(audit)).toContain('#254867');
  expect(JSON.stringify(audit)).not.toContain(brand.light.logo);
  const {createHash} = await import('node:crypto');
  expect(JSON.stringify(audit)).toContain(createHash('sha256').update(Buffer.from(brand.light.logo,'base64')).digest('hex'));
  expect(await (await read('adminA',etag!)).json()).toMatchObject({version:3,branding:null});
});

it.each([
  ['kein PNG', {logo:Buffer.from('plain text').toString('base64')}, 'branding_png'],
  ['defekte Bilddaten', {logo:png(4,{corrupt:true})}, 'branding_png'],
  ['zu groß', {logo:png(1,{padding:65536})}, 'branding_file_size'],
  ['zu breit', {logo:png(769)}, 'branding_dimensions'],
  ['animiert', {logo:png(4,{animated:true})}, 'branding_animated'],
  ['Farbformat', {accent:'blau'}, 'branding_color'],
  ['Kontrast', {accent:'#EEEEEE'}, 'branding_contrast'],
] as const)('rejects %s without changing the organization, receipt or audit', async (_label, invalid, code) => {
  const command = request({...brand,light:{...brand.light,...invalid}});
  const result = await write(command);
  expect(result.status).toBe(400);
  expect(await result.json()).toEqual({error:{code}});
  expect(await (await read()).json()).toMatchObject({version:0,branding:null});
  expect((await pool.query('SELECT row_version FROM taptime_server.organizations WHERE id=$1',[ids.organizationA])).rows[0].row_version).toEqual('1');
  for (const table of ['platform_command_receipts','platform_audit_events']) {
    expect((await pool.query('SELECT 1 FROM taptime_server.' + table + ' WHERE command_id=$1',[command.commandId])).rowCount).toBe(0);
  }
});

const padding = ' '.repeat(20_000);

it.each([
  { route: 'status', change: { status: 'paused' } },
  { route: 'work-mode', change: { enabled: true } },
])('rejects a padded valid $route command without changing the organization', async ({ route, change }) => {
  const path = '/v1/operator/organizations/' + route;
  const body = JSON.stringify({
    commandId: randomUUID(), organizationId: ids.organizationA, rowVersion: 1, reason: 'Umstellung', ...change,
  });
  const state = () => pool.query(
    'SELECT status, work_mode_enabled, row_version FROM taptime_server.organizations WHERE id = $1',
    [ids.organizationA],
  );
  const before = (await state()).rows;
  expect((await post(path, body + padding)).status).toBe(400);
  expect((await state()).rows).toEqual(before);
  expect((await post(path, body)).status).toBe(200);
});

it('accepts padded branding and two large logos at 256 KiB, and rejects one byte more', async () => {
  expect((await post(writePath, JSON.stringify(request()) + padding)).status).toBe(200);
  const largeBrand = {
    light: { ...brand.light, logo: png(4, { padding: 65_400 }) },
    dark: { ...brand.dark, logo: png(6, { padding: 65_400 }) },
  };
  const body = JSON.stringify({ ...request(largeBrand), rowVersion: 2 });
  const atLimit = body + ' '.repeat(256 * 1024 - Buffer.byteLength(body));
  expect((await post(writePath, atLimit + ' ')).status).toBe(400);
  expect(await (await read()).json()).toMatchObject({ version: 1, branding: brand });
  expect((await post(writePath, atLimit)).status).toBe(200);
  expect(await (await read()).json()).toMatchObject({ version: 2, branding: largeBrand });
});

it('binds branding reads to the membership organization', async () => {
  expect((await write(request())).status).toBe(200);
  const a = members.get('employeeA')!;
  const b = members.get('employeeB')!;
  expect(await readBranding(pool, a)).toMatchObject({ organizationId: ids.organizationA, branding: brand });
  expect(await readBranding(pool, b)).toMatchObject({ organizationId: ids.organizationB, version: 0, branding: null });
  expect(await readBranding(pool, { ...b, organizationId: a.organizationId })).toBeNull();
  expect(await readBranding(pool, { ...a, organizationId: b.organizationId })).toBeNull();
});

it('binds branding reads to the person who owns the membership', async () => {
  const a = members.get('employeeA')!;
  const b = members.get('employeeB')!;
  expect(await readBranding(pool, { ...a, userId: b.userId })).toBeNull();
  expect(await readBranding(pool, { ...a, membershipId: b.membershipId })).toBeNull();
  expect(await readBranding(pool, { ...a, membershipId: members.get('adminA')!.membershipId })).toBeNull();
  expect(await readBranding(pool, { ...a, userId: randomUUID(), membershipId: randomUUID() })).toBeNull();
});

it('requires the resolver role even for a valid member', async () => {
  expect((await write(request())).status).toBe(200);
  const member = members.get('employeeA')!;
  expect(await readBranding(pool, member)).toMatchObject({ organizationId: member.organizationId, branding: brand });
  const result = await pool.query('SELECT taptime_server.read_organization_branding_v1($1,$2,$3) AS brand',
    [member.organizationId, member.userId, member.membershipId]);
  expect(result.rows[0].brand).toBeNull();
});

it('restricts direct table access and function execution for resolver and operator roles', async () => {
  const member = members.get('employeeA')!;
  async function expectDenied(role: 'taptime_identity_resolver' | 'taptime_platform_operator', sql: string, args: string[] = []) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE ' + role);
      await expect(client.query(sql, args)).rejects.toMatchObject({ code: '42501' });
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }
  await expectDenied('taptime_identity_resolver', 'SELECT 1 FROM taptime_server.organization_branding');
  // The writer also raises 42501 internally. Check that the resolver cannot enter it at all.
  const writerAccess = await pool.query(`SELECT has_function_privilege('taptime_identity_resolver',
    'taptime_server.operator_set_organization_branding_v1(uuid,uuid,jsonb,text,bigint)', 'EXECUTE') AS allowed`);
  expect(writerAccess.rows[0].allowed).toBe(false);
  await expectDenied('taptime_identity_resolver',
    "SELECT taptime_server.operator_set_organization_branding_v1($1,$2,NULL,'Test',1)", [randomUUID(), member.organizationId]);
  await expectDenied('taptime_platform_operator', 'SELECT taptime_server.read_organization_branding_v1($1,$2,$3)',
    [member.organizationId, member.userId, member.membershipId]);
  await expectDenied('taptime_platform_operator', 'DELETE FROM taptime_server.organization_branding');
  await expectDenied('taptime_platform_operator', "UPDATE taptime_server.organization_branding SET light_accent='#000000'");
});

it('rejects conflicting replay, absent branding removal and unknown organizations', async () => {
  const command = request();
  expect((await write(command)).status).toBe(200);
  const replay = await write({ ...command, branding: { ...brand, light: { ...brand.light, accent: '#183545' } } });
  expect(replay.status).toBe(409);
  expect(await replay.json()).toEqual({ error: { code: 'command_id_conflict' } });
  expect((await write({ ...request(null), organizationId: ids.organizationB })).status).toBe(409);
  const other = await pool.query('SELECT row_version, branding_version FROM taptime_server.organizations WHERE id = $1',
    [ids.organizationB]);
  expect(other.rows[0]).toEqual({ row_version: '1', branding_version: null });
  expect((await write({ ...request(), organizationId: randomUUID() })).status).toBe(404);
  for (const member of ['employeeB', 'adminB']) {
    expect(await (await read(member)).json()).toMatchObject({ organizationId: ids.organizationB, branding: null });
  }
});

it('hides branding while the organization is paused and restores the same brand on reactivation', async () => {
  expect((await write(request())).status).toBe(200);
  const before = await (await read()).json();
  const setStatus = (status: string, rowVersion: number) => post('/v1/operator/organizations/status', JSON.stringify({
    commandId: randomUUID(), organizationId: ids.organizationA, reason: 'Betriebspause', status, rowVersion,
  }));
  expect((await setStatus('paused', 2)).status).toBe(200);
  expect(await readBranding(pool, members.get('employeeA')!)).toBeNull();
  expect((await read()).status).toBe(403);
  const stored = await pool.query('SELECT 1 FROM taptime_server.organization_branding WHERE organization_id = $1',
    [ids.organizationA]);
  expect(stored.rowCount).toBe(1);
  expect((await setStatus('active', 3)).status).toBe(200);
  expect(await (await read()).json()).toEqual(before);
});

it('revalidates ETags for the current brand and keeps rejected reads uncacheable', async () => {
  const empty = await read();
  expect(empty.headers.get('cache-control')).toBe('private, no-cache');
  expect(empty.headers.get('vary')).toMatch(/Authorization/i);
  const emptyTag = empty.headers.get('etag')!;
  expect((await read('employeeA', emptyTag)).status).toBe(304);
  expect((await write(request())).status).toBe(200);
  const changed = await read('employeeA', emptyTag);
  expect(changed.status).toBe(200);
  const tag = changed.headers.get('etag')!;
  expect(tag).not.toBe(emptyTag);
  expect((await read('employeeA', 'W/' + tag)).status).toBe(304);
  expect((await read('employeeA', '"other", ' + tag)).status).toBe(304);
  expect((await read('employeeB', tag)).status).toBe(200);
  const rejected = await read('unknown', tag);
  expect(rejected.status).toBe(401);
  expect(rejected.headers.get('cache-control')).toBe('no-store');
  expect(rejected.headers.get('etag')).toBeNull();
  expect((await read('employeeA', undefined, 'POST')).status).toBe(405);
});

it('T156 negotiates monthly people only on the new overview, after MFA and with a single audit entry',async()=>{
  const overview = (version: number,level = 'high') => fetch(base+'/v1/operator/overview',{method:'POST',
    headers:{authorization:`Bearer ${level}.test.token`,'x-forwarded-host':'betreiber.tb-infra.de',
      accept:`application/vnd.taptime.operator.v${version}+json`,'content-type':'application/json'},body:'{}'});
  expect((await overview(6,'low')).status).toBe(403);
  const old = await (await overview(5)).json() as {organizations:Record<string,unknown>[]};
  const result = await (await overview(6)).json() as {organizations:({monthly_usage:{months:unknown[]}} & Record<string,unknown>)[]};
  expect(result.organizations).toHaveLength(old.organizations.length);
  for (const [i,{monthly_usage,...row}] of result.organizations.entries()) {
    expect(row).toEqual(old.organizations[i]);
    expect(monthly_usage).toMatchObject({months:expect.any(Array)});
    expect(monthly_usage.months).toHaveLength(4);
  }
  expect((await pool.query("SELECT action FROM taptime_server.platform_audit_events WHERE action='overview'")).rowCount).toBe(2);
});
