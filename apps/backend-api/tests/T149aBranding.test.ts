import { randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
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
const brand = { light: { accent: '#254867', logo: png(4, {padding: 14000}) }, dark: { accent: '#C4DCFF', logo: png() } };
const pool = new Pool({connectionString:process.env.B3_DATABASE_URL ?? 'postgresql://timbartz@127.0.0.1:5432/taptime_b3'});
const issuer = 'https://branding.invalid';
const verifier = { verify: async (token: string) => ({status:'verified' as const,
  identity:{ issuer, subject:'operator' }, aal:token === 'low.test.token' ? 'aal1' as const : 'aal2' as const }) };
const operator = new OperatorCoordinator(pool, verifier);
const members = new Map<string, {organizationId:string; userId:string; membershipId:string}>();
let base: string;
const server = createBackendHttpServer({
  operator, sessionAuthority: { resolve: async (token: string) =>
    members.has(token.split('.')[0]!) ? { status:'resolved', session:members.get(token.split('.')[0]!) } : { status:'rejected' } },
  brandingReader: (session: NonNullable<ReturnType<typeof members.get>>) => readBranding(pool, session),
} as unknown as BackendApiDependencies);
const writePath = '/v1/operator/organizations/branding';
function request(branding: unknown = brand) {
  return { organizationId: ids.organizationA, rowVersion: 1, commandId: randomUUID(), reason: 'Ersteinrichtung', branding };
}
function write(body: unknown, token = 'high', path = writePath) {
  return fetch(base + path, { method:'POST', headers:{ authorization:'Bearer ' + token + '.test.token', 'content-type':'application/json',
    'x-forwarded-host':'betreiber.tb-infra.de' }, body:JSON.stringify(body) });
}
function read(member = 'employeeA', etag?: string) {
  return fetch(base + '/v1/branding', { headers:{ authorization:'Bearer ' + member + '.test.token', ...(etag ? {'if-none-match':etag} : {}) } });
}

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS taptime_server CASCADE; DROP TABLE IF EXISTS public.taptime_server_schema_migrations');
  await migrate(pool);
  await listen(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Expected test port');
  base = 'http://127.0.0.1:' + address.port;
});
beforeEach(async () => {
  await truncateB3(pool);
  await pool.query('TRUNCATE taptime_server.platform_operators CASCADE');
  await seedB3(pool);
  await pool.query("INSERT INTO taptime_server.platform_operators(id,issuer,subject) VALUES($1,$2,'operator')",[randomUUID(),issuer]);
  for (const who of ['employeeA', 'employeeB'] as const) {
    const { rows:[row] } = await pool.query('SELECT id,organization_id FROM taptime_server.memberships WHERE user_id=$1',[ids[who]]);
    members.set(who,{organizationId:row.organization_id,userId:ids[who],membershipId:row.id});
  }
});
afterAll(async () => { await closeServer(server); await pool.end(); });

it('sets, revises and removes branding with MFA, receipts, checksummed audit and scoped reads', async () => {
  const command = request();
  const first = await read();
  expect(first.status).toBe(200);
  expect(await first.json()).toMatchObject({contractVersion:1,version:0,branding:null});
  expect((await read('unknown')).status).toBe(401);
  expect((await write(command, 'low')).status).toBe(403);
  expect((await write(command,'high','/v1/operator/organizations/status')).status).toBe(400);
  expect((await write({...command, reason:'x'.repeat(262144)})).status).toBe(400);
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
  const {rows:[admin]} = await pool.query('SELECT id FROM taptime_server.memberships WHERE user_id=$1',[ids.adminA]);
  members.set('adminA',{organizationId:ids.organizationA,userId:ids.adminA,membershipId:admin.id});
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
