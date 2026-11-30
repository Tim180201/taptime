import { exportConnection } from '../src/ExportConnection.js';
import {AdminWriteSessionCoordinator} from '@taptime/backend-administration';
import {MembershipId} from '@taptime/core';
import {randomUUID} from 'node:crypto';
import { createHash } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { TIME_ENTRY_EXPORT_MAXIMUM_RANGE_MILLISECONDS, type TimeEntryExportRequest } from '@taptime/time-entry-export-contract';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TimeEntryExportCoordinator, type TimeEntryExportCoordinatorControls } from '../src/index.js';
import {
  DA2_RUNTIME_LOGIN,
  ids,
  resetMigrateAndPrepare,
  runtimeConnectionString,
  seedDa2,
  tokens,
  truncateDa2DataTables,
  verifier,
} from './fixtures.js';

const installerConnectionString = process.env.DA2_DATABASE_URL
  ?? 'postgresql://timbartz@127.0.0.1:5432/taptime_da2';
const runtimePassword = process.env.DA2_RUNTIME_PASSWORD ?? 'da2-local-synthetic-only';
const installerPool = new Pool({ connectionString: installerConnectionString, max: 4 });
const runtimePool = new Pool({
  connectionString: runtimeConnectionString(installerConnectionString, runtimePassword),
  max: 1,
});
const coordinator = new TimeEntryExportCoordinator(runtimePool, verifier);
let schemaProtectionBaseline: SchemaProtectionSnapshot;

const request: TimeEntryExportRequest = Object.freeze({
  expectedMembershipId: ids.membershipAdminA,
  fromInclusive: '2026-07-01T00:00:00.000Z',
  toExclusive: '2026-08-01T00:00:00.000Z',
});

beforeAll(async () => {
  await resetMigrateAndPrepare(installerPool, runtimePassword);
  schemaProtectionBaseline = await readSchemaProtectionSnapshot();
}, 30_000);

beforeEach(async () => {
  await truncateDa2DataTables(installerPool);
  await seedDa2(installerPool);
}, 30_000);

afterAll(async () => {
  await runtimePool.end();
  await installerPool.end();
});

describe('DA2 PostgreSQL export security and truth', () => {
  const testCases: Array<{
    readonly name: string;
    readonly run: () => void | Promise<void>;
    readonly timeout?: number;
  }> = [];
  const registerExportTest = (
    name: string,
    run: () => void | Promise<void>,
    timeout?: number,
  ) => testCases.push({ name, run, timeout });

  registerExportTest('T148a groups fully elapsed work by Berlin start month and effective mode',async()=>{
    await stopActiveEntryA(installerPool);
    const month = {...request, fromInclusive:'2027-03-31T22:00:00.000Z',toExclusive:'2027-04-30T22:00:00.000Z'};
    const cmd=command(tokens.adminA,month);
    for (const [startedAt,stoppedAt,startedVia] of [
      ['2027-03-31T21:30:00Z','2027-03-31T22:30:00Z','nfc'],
      ['2027-04-06T09:00:00Z','2027-04-06T09:30:00Z','manual'],
      ['2027-04-30T21:00:00Z','2027-04-30T23:00:00Z','nfc'],
    ] as const) {
      await insertStoppedEntry({entryId:randomUUID(),startEventId:randomUUID(),stopEventId:randomUUID(),userId:ids.employeeA,
        startedAt,stoppedAt,startedVia,stoppedVia:'manual'});
    }
    const previous=await coordinator.exportTimeEntriesV4(cmd);
    expect(previous.status).toBe('succeeded');
    await installerPool.query('UPDATE taptime_server.organizations SET work_mode_enabled=true,row_version=row_version+1 WHERE id=$1',[ids.organizationA]);
    const individual=await coordinator.exportTimeEntriesV6(cmd);
    const monthly=await coordinator.exportTimeEntriesV7(cmd);
    expect(individual.status).toBe('succeeded');
    expect(monthly.status).toBe('succeeded');
    if(individual.status!=='succeeded'||monthly.status!=='succeeded'||previous.status!=='succeeded') return;
    const items=Buffer.from(individual.bytes).toString('utf8').trimEnd().split('\r\n');
    expect(items.length).toBe(3);
    expect(items[1]).toMatch(/;""$/);
    expect(items[2]).toMatch(/;"vor Ort"$/);
    expect(Buffer.from(monthly.bytes).toString('utf8')).toContain(';"2,00";"0,00";"0,50"');
    const legacy=await coordinator.exportTimeEntriesV4(cmd);
    expect(legacy.status==='succeeded' && legacy.bytes).toEqual(previous.bytes);
  });
  registerExportTest('T100 customer rename/deletion retains calendar, customer hours, quotas and export',async()=>{
    await stopActiveEntryA(installerPool);
    const setup=new AdminWriteSessionCoordinator(installerPool,verifier);
    const actor={accessToken:tokens.adminA,expectedMembershipId:MembershipId(ids.membershipAdminA)};
    expect(await setup.setCustomerQuota({...actor,customerId:ids.customerA,minutes:120,commandId:randomUUID()})).toEqual({status:'succeeded'});
    expect(await setup.manageCustomer({...actor,customerId:ids.customerA,action:'rename',displayName:'T100 Umbenannt',commandId:randomUUID()})).toEqual({status:'succeeded'});
    const exported=await exportV3As(tokens.adminA);
    expect(exported.status).toBe('succeeded');
    if(exported.status!=='succeeded')throw new Error('export');
    expect(Buffer.from(exported.bytes).toString('utf8')).toContain('T100 Umbenannt');
    const snapshots=async()=>{
      const c=await installerPool.connect();
      try{
        await c.query('BEGIN');
        await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.user_id',$2,true),set_config('app.membership_id',$3,true),set_config('app.membership_role','administrator',true)",[ids.organizationA,ids.adminA,ids.membershipAdminA]);
        await c.query('SET LOCAL ROLE taptime_mobile_own_time_reader');
        const hours=(await c.query("SELECT taptime_server.read_customer_hours_v2('2026-07-01T00:00+02:00','2026-08-01T00:00+02:00') result")).rows[0].result.customers.find((customer:{customerId:string})=>customer.customerId===ids.customerA);
        const employeeHours=[];
        for(const [user,membership] of [[ids.employeeA,ids.membershipEmployeeA],[ids.employeeA2,ids.membershipEmployeeA2]]){
          await c.query("SELECT set_config('app.user_id',$1,true),set_config('app.membership_id',$2,true),set_config('app.membership_role','employee',true)",[user,membership]);
          const value=(await c.query("SELECT taptime_server.read_customer_hours_v2('2026-07-01T00:00+02:00','2026-08-01T00:00+02:00') result")).rows[0].result;
          expect(value.scope).toBe('self');
          expect(value.customers.some((customer:{customerId:string})=>customer.customerId===ids.customerB)).toBe(false);
          employeeHours.push(value.customers.find((customer:{customerId:string})=>customer.customerId===ids.customerA));
        }
        await c.query("SELECT set_config('app.user_id',$1,true),set_config('app.membership_id',$2,true),set_config('app.membership_role','administrator',true)",[ids.adminA,ids.membershipAdminA]);
        await c.query('RESET ROLE');
        await c.query('SET LOCAL ROLE taptime_time_review_reader');
        const calendar=(await c.query("SELECT * FROM taptime_server.read_effective_time_records_v2($1,$2,$3,'2026-07-01T00:00+02:00','2026-08-01T00:00+02:00',NULL,NULL,20)",[ids.organizationA,ids.adminA,ids.membershipAdminA])).rows;
        await c.query('RESET ROLE');
        const quotas=(await c.query('SELECT * FROM taptime_server.customer_quota_settings WHERE customer_id=$1',[ids.customerA])).rows;
        return {hours,employeeHours,calendar,quotas};
      }finally{await c.query('ROLLBACK');c.release();}
    };
    const before=await snapshots();
    expect(before.calendar.some(row=>row.target_display_name==='T100 Umbenannt')).toBe(true);
    for(const hours of before.employeeHours)expect(hours).toMatchObject({customerId:ids.customerA,active:true,days:expect.any(Array)});
    expect(await setup.manageCustomer({...actor,customerId:ids.customerA,action:'deactivate',commandId:randomUUID()})).toEqual({status:'succeeded'});
    const after=await snapshots();
    expect(after).toEqual({...before,hours:{...before.hours,active:false},employeeHours:before.employeeHours.map(hours=>({...hours,active:false}))});
    const deletedExport=await exportV3As(tokens.adminA);
    expect(deletedExport.status).toBe('succeeded');
    if(deletedExport.status==='succeeded')expect(deletedExport.bytes).toEqual(exported.bytes);
  });

  registerExportTest('T-066 v4 exposes all origins and current comment without changing v3 bytes',async()=>{
    const recovered='60000000-0000-4000-8000-000000000166';
    const backfilled='60000000-0000-4000-8000-000000000167';
    for (const id of [recovered,backfilled]) await insertRecoveredRevision({timeEntryId:id,userId:ids.employeeA,startedAt:'2026-07-19T08:00:00Z',stoppedAt:'2026-07-19T09:00:00Z'});
    await installerPool.query("INSERT INTO taptime_server.time_record_origins(organization_id,time_record_id,origin,created_by) VALUES($1,$2,'backfilled','self')",[ids.organizationA,backfilled]);
    await installerPool.query(`INSERT INTO taptime_server.time_record_comments(organization_id,time_record_id,comment_number,user_id,actor_membership_id,comment,command_id)
      VALUES($1,$2,1,$3,$4,'=Kommentar',gen_random_uuid())`,[ids.organizationA,backfilled,ids.employeeA,ids.membershipEmployeeA]);
    await insertStoppedEntry({entryId:'60000000-0000-4000-8000-000000000168',startEventId:'50000000-0000-4000-8000-000000000168',stopEventId:'50000000-0000-4000-8000-000000000169',userId:ids.employeeA,
      startedAt:'2026-07-18T08:00:00Z',stoppedAt:'2026-07-18T09:00:00Z',startedVia:'manual',stoppedVia:'nfc'});
    // Byte comparison needs fixed inputs; a running entry gains seconds between transactions.
    // Running snapshot truth is covered separately below.
    await stopActiveEntryA(installerPool);
    const old=await exportV3As(tokens.adminA);
    const current=await coordinator.exportTimeEntriesV4(command(tokens.adminA,request));
    expect(current.status).toBe('succeeded');
    if(current.status!=='succeeded' || old.status!=='succeeded') return;
    const csv=Buffer.from(current.bytes).toString('utf8');
    for(const label of ['gescannt','manuell','nachgetragen','wiederhergestellt',"'=Kommentar"]) expect(csv).toContain(label);
    const after=await exportV3As(tokens.adminA); expect(after.status).toBe('succeeded');
    if(after.status==='succeeded') expect(after.bytes).toEqual(old.bytes);
    expect(current.filename).toContain('_v4_');
  });

  registerExportTest('T-066 export metadata is exporter-only, tenant-bound and checks live authority once', async () => {
    const reader = 'taptime_server.read_time_record_export_details_v1(uuid[])';
    for (const role of ['taptime_mobile_own_time_reader', 'taptime_time_review_reader', 'taptime_membership_manager']) {
      expect((await installerPool.query('SELECT has_function_privilege($1,$2,\'EXECUTE\') AS allowed', [role, reader])).rows[0].allowed).toBe(false);
    }
    const client = await installerPool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL track_functions='all'; SET LOCAL plan_cache_mode='force_generic_plan'");
      await client.query(`SELECT set_config('app.organization_id',$1,true),set_config('app.user_id',$2,true),
        set_config('app.membership_id',$3,true),set_config('app.membership_role','administrator',true)`,
      [ids.organizationA, ids.adminA, ids.membershipAdminA]);
      await client.query('SET LOCAL ROLE taptime_time_exporter');
      const read = () => client.query(`SELECT * FROM taptime_server.read_time_record_export_details_v1($1::uuid[])`,
        [[ids.stoppedEntryA, ids.activeEntryA, ids.activeEntryB, '60000000-0000-4000-8000-999999999999']]);
      const rows = (await read()).rows;
      expect(rows).toHaveLength(2);
      expect(rows.map(row => row.time_record_id).sort()).toEqual([ids.stoppedEntryA, ids.activeEntryA].sort());
      for (const row of rows) expect(row.details).toEqual({origin:'nfc',changed:false,comment:null});
      await client.query('RESET ROLE');
      expect((await client.query(`SELECT calls FROM pg_stat_xact_user_functions
        WHERE funcid='taptime_server.has_current_time_export_authority(uuid)'::regprocedure`)).rows).toEqual([{calls:'1'}]);
      await client.query('SET LOCAL ROLE taptime_time_exporter');
      await client.query("SELECT set_config('app.membership_role','',true)");
      expect((await read()).rows).toEqual([]);
      await client.query("SELECT set_config('app.membership_role','administrator',true)");
      await client.query("SELECT set_config('app.membership_id',$1,true),set_config('app.user_id',$2,true)", [ids.membershipEmployeeA, ids.employeeA]);
      expect((await read()).rows).toEqual([]); // Even a forged administrator context cannot grant authority.
      await client.query("SELECT set_config('app.membership_id',$1,true),set_config('app.user_id',$2,true)", [ids.membershipAdminA, ids.adminA]);
      await client.query('RESET ROLE');
      await client.query('UPDATE taptime_server.memberships SET revoked_at=now(),row_version=row_version+1 WHERE id=$1', [ids.membershipAdminA]);
      await client.query('SET LOCAL ROLE taptime_time_exporter');
      expect((await read()).rows).toEqual([]);
    } finally { await client.query('ROLLBACK'); client.release(); }
  });

  registerExportTest('T-066 rejects SQL-NULL authority on a fresh connection with an unset role context', async () => {
    const freshPool = new Pool({connectionString:installerConnectionString,max:1});
    const client = await freshPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.organization_id',$1,true),set_config('app.user_id',$2,true),
        set_config('app.membership_id',$3,true)`,[ids.organizationA,ids.adminA,ids.membershipAdminA]);
      expect((await client.query("SELECT current_setting('app.membership_role',true) AS role")).rows).toEqual([{role:null}]);
      await client.query('SET LOCAL ROLE taptime_time_exporter');
      expect((await client.query('SELECT taptime_server.has_current_time_export_authority($1) AS allowed',[ids.organizationA])).rows)
        .toEqual([{allowed:null}]);
      for (const reader of ['read_time_record_export_details_v1','read_time_record_details_v1']) {
        expect((await client.query(`SELECT * FROM taptime_server.${reader}($1::uuid[])`,[[ids.stoppedEntryA]])).rows).toEqual([]);
      }
    } finally {await client.query('ROLLBACK');client.release();await freshPool.end();}
  });

  registerExportTest('T-066 v4 keeps times, change mark and comment in the same snapshot', async () => {
    const comment = (number: number, text: string) => installerPool.query(`INSERT INTO taptime_server.time_record_comments
      (organization_id,time_record_id,comment_number,user_id,actor_membership_id,comment,command_id)
      VALUES($1,$2,$3,$4,$5,$6,gen_random_uuid())`,
    [ids.organizationA,ids.stoppedEntryA,number,ids.employeeA,ids.membershipEmployeeA,text]);
    await comment(1,'Vorher');
    const raced = await coordinator.exportTimeEntriesV4(command(tokens.adminA,request), {afterSnapshotRead:async()=>{
      await insertEffectiveRevision(); await comment(2,'Nachher');
    }});
    expect(raced.status).toBe('succeeded');
    if (raced.status !== 'succeeded') return;
    const old = Buffer.from(raced.bytes).toString('utf8');
    expect(old).toContain('"2026-07-21T08:00:00.123456Z"');
    expect(old).toContain('"gescannt";"no";"Vorher"');
    expect(old).not.toContain('Nachher');
    const next = await coordinator.exportTimeEntriesV4(command(tokens.adminA,request));
    expect(next.status).toBe('succeeded');
    if (next.status !== 'succeeded') return;
    const current = Buffer.from(next.bytes).toString('utf8');
    expect(current).toContain('"2026-07-21T08:15:00.000000Z"');
    expect(current).toContain('"gescannt";"yes";"Nachher"');
    expect(current).not.toContain('Vorher');
  });

  registerExportTest('T-066 v4 fails closed without audit when one metadata row is missing', async () => {
    const incomplete = new TimeEntryExportCoordinator(runtimePool,verifier,async (pool,signal) => {
      const session = await exportConnection(pool,signal);
      const client = new Proxy(session.client, {get(target,key) {
        if (key === 'query') return async (...args: unknown[]) => {
          const result = await Reflect.apply(target.query,target,args);
          return typeof args[0] === 'string' && args[0].startsWith('FETCH ')
            ? {...result,rows:result.rows.map((row: Record<string,unknown>,index: number) => index === 0 ? {...row,origin:null} : row)} : result;
        };
        const value = Reflect.get(target,key,target);
        return typeof value === 'function' ? value.bind(target) : value;
      }});
      return {...session,client};
    });
    expect(await incomplete.exportTimeEntriesV4(command(tokens.adminA,request))).toEqual({status:'service_unavailable'});
    expect(await exportAuditCount()).toBe(0);
    expect((await coordinator.exportTimeEntriesV4(command(tokens.adminA,request))).status).toBe('succeeded');
  });

  registerExportTest('exports only the derived tenant snapshot and appends one exact hash-bound audit', async () => {
    const result = await exportAs(tokens.adminA);
    expect(result.status).toBe('succeeded');
    if (result.status !== 'succeeded') return;

    const text = Buffer.from(result.bytes).toString('utf8');
    expect(result.rowCount).toBe(2);
    expect(text).toContain(ids.stoppedEntryA);
    expect(text).toContain(ids.activeEntryA);
    expect(text).not.toContain(ids.activeEntryB);
    expect(text).toContain('"stopped";"2026-07-21T08:00:00.123456Z"');
    expect(text).toContain('"3723.000001"');
    expect(text).toContain('"started";"2026-07-21T10:00:00.000000Z";"";""');
    expect(text).toContain('"\'=Kunde; ""Nord"""');
    expect(result.sha256).toBe(createHash('sha256').update(result.bytes).digest('hex'));

    const audits = await installerPool.query<{
      event_type: string;
      actor_user_id: string;
      organization_id: string;
      correlation_id: string;
      payload: Record<string, unknown>;
    }>(`SELECT event_type, actor_user_id, organization_id, correlation_id, payload
        FROM taptime_server.audit_events
        WHERE event_type = 'TimeEntryExportGenerated'`);
    expect(audits.rows).toEqual([{
      event_type: 'TimeEntryExportGenerated',
      actor_user_id: ids.adminA,
      organization_id: ids.organizationA,
      correlation_id: '90000000-0000-4000-8000-000000000001',
      payload: {
        schemaVersion: 1,
        fromInclusive: request.fromInclusive,
        toExclusive: request.toExclusive,
        rowCount: 2,
        byteCount: result.byteCount,
        sha256: result.sha256,
      },
    }]);
    expect(JSON.stringify(audits.rows[0]!.payload)).not.toContain('Jörg');
    expect(JSON.stringify(audits.rows[0]!.payload)).not.toContain('Kunde');
  });

  registerExportTest('matches the live SQL limit to the export contract in every installed version', async () => {
    const limit = await installerPool.query<{ milliseconds: number }>(
      `SELECT (extract(epoch FROM taptime_server.maximum_calendar_month_range()) * 1000)
         ::double precision AS milliseconds`,
    );
    const milliseconds = limit.rows[0]!.milliseconds;
    expect(milliseconds).toBe(TIME_ENTRY_EXPORT_MAXIMUM_RANGE_MILLISECONDS);
    // Discover versions in the running database: a future v4 must pass the same seam.
    const functions = await installerPool.query<{ name: string; arguments: number }>(
      `SELECT p.proname AS name, p.pronargs AS arguments FROM pg_catalog.pg_proc p
       JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'taptime_server' AND (
         p.proname ~ '^(read_effective_time_entry_export|append_time_entry_export_audit)_v[0-9]+$'
         OR p.proname ~ '^time_entry_export_v[0-9]+_is_compatible$'
       ) ORDER BY p.proname`,
    );
    expect(functions.rows.length).toBeGreaterThan(0);
    const from = '2026-09-30T22:00:00.000Z';
    const client = await installerPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT
        set_config('app.user_id', $1, true),
        set_config('app.organization_id', $2, true),
        set_config('app.membership_id', $3, true),
        set_config('app.membership_role', 'administrator', true)`,
      [ids.adminA, ids.organizationA, ids.membershipAdminA]);
      await client.query('SET LOCAL ROLE taptime_time_exporter');
      for (const { name, arguments: argumentCount } of functions.rows) {
        for (const excess of [0, 1]) {
          const to = new Date(Date.parse(from) + milliseconds + excess).toISOString();
          const values = name.startsWith('append_')
            ? ['90000000-0000-4000-8000-000000000036', ids.organizationA, ids.adminA,
              '90000000-0000-4000-8000-000000000036', from, to, 0, 1, 'a'.repeat(64)]
            : name.startsWith('read_') ? [ids.organizationA, from, to, 1].slice(0, argumentCount)
              : [ids.organizationA, from, to];
          const placeholders = values.map((_, index) => `$${index + 1}`).join(', ');
          await client.query('SAVEPOINT limit_probe');
          // Function names come only from the anchored, identifier-safe query above.
          const probe = client.query(`SELECT * FROM taptime_server.${name}(${placeholders})`, values);
          if (excess === 0) await expect(probe, name).resolves.toBeDefined();
          else await expect(probe, name).rejects.toMatchObject({ code: '42501' });
          await client.query('ROLLBACK TO SAVEPOINT limit_probe');
          await client.query('RELEASE SAVEPOINT limit_probe');
        }
      }
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  registerExportTest('exports and audits the complete Berlin October including its repeated hour', async () => {
    const october = {
      ...request,
      fromInclusive: '2026-09-30T22:00:00.000Z',
      toExclusive: '2026-10-31T23:00:00.000Z',
    };
    const result = await exportV3As(tokens.adminA, october);
    expect(result.status).toBe('succeeded');
    const audits = await installerPool.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM taptime_server.audit_events
       WHERE event_type = 'TimeEntryExportGenerated'`,
    );
    expect(audits.rows).toEqual([{ payload: expect.objectContaining({ schemaVersion: 3 }) }]);
    // JSON timestamptz output may use the database session's offset; compare the instants.
    expect(new Date(String(audits.rows[0]!.payload.fromInclusive)).toISOString())
      .toBe(october.fromInclusive);
    expect(new Date(String(audits.rows[0]!.payload.toExclusive)).toISOString())
      .toBe(october.toExclusive);
  });

  registerExportTest('returns header-only bytes and a truthful zero-row audit for an empty interval', async () => {
    const result = await exportAs(tokens.adminA, {
      ...request,
      fromInclusive: '2026-07-02T00:00:00.000Z',
      toExclusive: '2026-07-03T00:00:00.000Z',
    });
    expect(result.status).toBe('succeeded');
    if (result.status !== 'succeeded') return;
    expect(result.rowCount).toBe(0);
    expect(Buffer.from(result.bytes).toString('utf8')).toContain('"schema_version"');
    const audit = await installerPool.query<{ row_count: number }>(
      `SELECT (payload->>'rowCount')::integer AS row_count
       FROM taptime_server.audit_events WHERE event_type = 'TimeEntryExportGenerated'`,
    );
    expect(audit.rows[0]!.row_count).toBe(0);
  });

  registerExportTest('rejects a generalized range through CSV v1 and exports exact Project/manual truth in v2', async () => {
    const projectId = '20000000-0000-4000-8000-000000000090';
    const startEventId = '50000000-0000-4000-8000-000000000090';
    const stopEventId = '50000000-0000-4000-8000-000000000091';
    const entryId = '60000000-0000-4000-8000-000000000090';
    await installerPool.query(
      `INSERT INTO taptime_server.projects (id, organization_id, display_name)
       VALUES ($1::uuid, $2::uuid, 'Innenausbau')`,
      [projectId, ids.organizationA],
    );
    await installerPool.query(
      `INSERT INTO taptime_server.work_events (
         id, organization_id, assignment_id, nfc_tag_id, target_type,
         target_customer_id, triggered_by_user_id, occurred_at, content_hash,
         content_hash_algorithm, content_hash_version, trigger_type
       ) VALUES
         ($3::uuid, $2::uuid, NULL, NULL, 'project', $1::uuid, $5::uuid,
          '2026-07-22T08:00:00Z', repeat('1', 64), 'sha256', 2, 'manual'),
         ($4::uuid, $2::uuid, NULL, NULL, 'project', $1::uuid, $5::uuid,
          '2026-07-22T09:00:00Z', repeat('2', 64), 'sha256', 2, 'manual')`,
      [projectId, ids.organizationA, startEventId, stopEventId, ids.employeeA],
    );
    const client = await installerPool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET CONSTRAINTS ALL DEFERRED');
      await client.query(
        `INSERT INTO taptime_server.time_entries (
         id, organization_id, user_id, target_type, target_customer_id, status,
         start_work_event_id, started_at, started_via
       ) VALUES (
         $5::uuid, $2::uuid, $4::uuid, 'project', $1::uuid, 'started',
         $3::uuid, '2026-07-22T08:00:00Z', 'manual'
         )`,
        [
          projectId,
          ids.organizationA,
          startEventId,
          ids.employeeA,
          entryId,
        ],
      );
      await client.query(
        `INSERT INTO taptime_server.canonical_decisions (
           work_event_id, organization_id, actor_user_id, target_type,
           target_customer_id, decision_type, time_entry_id, engine_version,
           decision_payload
         ) VALUES
           ($1::uuid, $2::uuid, $3::uuid, 'project', $4::uuid,
            'time_entry_started', $5::uuid, 'da5-test', '{}'::jsonb)`,
        [startEventId, ids.organizationA, ids.employeeA, projectId, entryId],
      );
      await client.query('COMMIT');
      await client.query('BEGIN');
      await client.query(
        `UPDATE taptime_server.time_entries
         SET status = 'stopped', stop_work_event_id = $1::uuid,
             stopped_at = '2026-07-22T09:00:00Z', stopped_via = 'manual',
             row_version = row_version + 1
         WHERE id = $2::uuid`,
        [stopEventId, entryId],
      );
      await client.query(
        `INSERT INTO taptime_server.canonical_decisions (
           work_event_id, organization_id, actor_user_id, target_type,
           target_customer_id, decision_type, time_entry_id, engine_version,
           decision_payload
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, 'project', $4::uuid,
           'time_entry_stopped', $5::uuid, 'da5-test', '{}'::jsonb
         )`,
        [stopEventId, ids.organizationA, ids.employeeA, projectId, entryId],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    await expect(exportAs(tokens.adminA)).resolves.toEqual({
      status: 'export_schema_incompatible',
    });
    let reachedAudit = false;
    const result = await coordinator.exportTimeEntriesV2(command(tokens.adminA, request), {
      beforeAudit() { reachedAudit = true; },
    });
    expect(reachedAudit).toBe(true);
    expect(result.status).toBe('succeeded');
    if (result.status !== 'succeeded') return;
    const text = Buffer.from(result.bytes).toString('utf8');
    expect(text).toContain('"project"');
    expect(text).toContain('"Innenausbau"');
    expect(text).toContain('"manual";"manual"');
    expect(text).toContain(entryId);
  });

  registerExportTest('exports the fixed twelve-column payroll truth with breaks, local day, provenance and correction', async () => {
    // Reproduce the valid creation-time shape: display_name is nullable but immutable later.
    await installerPool.query('ALTER TABLE taptime_server.memberships DISABLE TRIGGER USER');
    try {
      await installerPool.query(
        `UPDATE taptime_server.memberships SET display_name = NULL WHERE id = $1`,
        [ids.membershipEmployeeA],
      );
    } finally {
      await installerPool.query('ALTER TABLE taptime_server.memberships ENABLE TRIGGER USER');
    }
    await persistBreak({
      intervalId: '68000000-0000-4000-8000-000000000101',
      startEventId: '58000000-0000-4000-8000-000000000101',
      stopEventId: '58000000-0000-4000-8000-000000000102',
      timeEntryId: ids.stoppedEntryA,
      userId: ids.employeeA,
      startedAt: '2026-07-21T08:15:00Z',
      stoppedAt: '2026-07-21T08:20:00Z',
    });
    await persistBreak({
      intervalId: '68000000-0000-4000-8000-000000000102',
      startEventId: '58000000-0000-4000-8000-000000000103',
      stopEventId: '58000000-0000-4000-8000-000000000104',
      timeEntryId: ids.stoppedEntryA,
      userId: ids.employeeA,
      startedAt: '2026-07-21T08:30:00Z',
      stoppedAt: '2026-07-21T08:40:00Z',
    });
    await insertStoppedEntry({
      entryId: '60000000-0000-4000-8000-000000000110',
      startEventId: '50000000-0000-4000-8000-000000000110',
      stopEventId: '50000000-0000-4000-8000-000000000111',
      userId: ids.employeeA,
      startedAt: '2026-07-20T22:30:00Z',
      stoppedAt: '2026-07-20T23:30:00Z',
      startedVia: 'manual',
      stoppedVia: 'nfc',
    });
    const correctedEntryId = '60000000-0000-4000-8000-000000000112';
    await insertStoppedEntry({
      entryId: correctedEntryId,
      startEventId: '50000000-0000-4000-8000-000000000112',
      stopEventId: '50000000-0000-4000-8000-000000000113',
      userId: ids.employeeA,
      startedAt: '2026-07-22T08:00:00Z',
      stoppedAt: '2026-07-22T12:00:00Z',
      startedVia: 'manual',
      stoppedVia: 'nfc',
    });
    await persistBreak({
      intervalId: '68000000-0000-4000-8000-000000000112',
      startEventId: '58000000-0000-4000-8000-000000000112',
      stopEventId: '58000000-0000-4000-8000-000000000113',
      timeEntryId: correctedEntryId,
      userId: ids.employeeA,
      startedAt: '2026-07-22T08:30:00Z',
      stoppedAt: '2026-07-22T09:00:00Z',
    });
    await persistBreak({
      intervalId: '68000000-0000-4000-8000-000000000113',
      startEventId: '58000000-0000-4000-8000-000000000114',
      stopEventId: '58000000-0000-4000-8000-000000000115',
      timeEntryId: correctedEntryId,
      userId: ids.employeeA,
      startedAt: '2026-07-22T09:45:00Z',
      stoppedAt: '2026-07-22T10:15:00Z',
    });
    await insertRevision({
      timeEntryId: correctedEntryId,
      userId: ids.employeeA,
      startedAt: '2026-07-22T10:00:00Z',
      stoppedAt: '2026-07-22T12:00:00Z',
    });
    await insertRecoveredRevision({
      timeEntryId: '60000000-0000-4000-8000-000000000114',
      userId: ids.employeeA,
      startedAt: '2026-07-23T08:00:00Z',
      stoppedAt: '2026-07-23T09:30:00Z',
    });

    const result = await exportV3As(tokens.adminA);
    expect(result.status).toBe('succeeded');
    if (result.status !== 'succeeded') return;
    const lines = Buffer.from(result.bytes).toString('utf8').split('\r\n');
    expect(lines[0]?.split(';')).toHaveLength(12);
    const breakDurationFromFunction = await effectiveDurationAsAdmin(ids.stoppedEntryA);
    expect(breakDurationFromFunction).toBe('2823');
    const breakRow = lines.find((line) => line.includes('2026-07-21T08:00:00.123456Z'));
    expect(breakRow).toContain(`"${ids.membershipEmployeeA}";"";"2026-07-21"`);
    expect(breakRow).toContain('"10:00:00.123456";"11:02:03.123457"');
    expect(breakRow).toContain(`"900";"${breakDurationFromFunction}"`);
    expect(breakRow).toContain('"start=nfc; end=nfc";"no"');
    const midnightRow = lines.find((line) => line.includes('2026-07-20T22:30:00.000000Z'));
    expect(midnightRow).toContain('"2026-07-21";"00:30:00.000000"');
    expect(midnightRow).toContain('"start=manual; end=nfc"');
    const correctedDurationFromFunction = await effectiveDurationAsAdmin(correctedEntryId);
    expect(correctedDurationFromFunction).toBe('6300');
    const correctedRow = lines.find((line) => line.includes('2026-07-22T10:00:00.000000Z'));
    expect(correctedRow).toContain(`"900";"${correctedDurationFromFunction}"`);
    expect(correctedRow).toContain('"yes; revision=1"');
    const recoveredRow = lines.find((line) => line.includes('2026-07-23T08:00:00.000000Z'));
    expect(recoveredRow).toContain('"0";"5400"');
    expect(recoveredRow).toContain('"start=manual; end=manual";"yes; revision=1"');
    expect(result.filename).toContain('taptime-time-entries_v3_');

    const audit = await installerPool.query<{ schema_version: number }>(
      `SELECT (payload->>'schemaVersion')::integer AS schema_version
       FROM taptime_server.audit_events WHERE event_type = 'TimeEntryExportGenerated'`,
    );
    expect(audit.rows).toEqual([{ schema_version: 3 }]);
  });

  registerExportTest('renders the Europe/Berlin daylight-saving jump from the UTC truth', async () => {
    await insertStoppedEntry({
      entryId: '60000000-0000-4000-8000-000000000120',
      startEventId: '50000000-0000-4000-8000-000000000120',
      stopEventId: '50000000-0000-4000-8000-000000000121',
      userId: ids.employeeA,
      startedAt: '2026-03-29T00:30:00Z',
      stoppedAt: '2026-03-29T01:30:00Z',
      startedVia: 'manual',
      stoppedVia: 'nfc',
    });
    const result = await exportV3As(tokens.adminA, {
      ...request,
      fromInclusive: '2026-03-20T00:00:00.000Z',
      toExclusive: '2026-04-10T00:00:00.000Z',
    });
    expect(result.status).toBe('succeeded');
    if (result.status !== 'succeeded') return;
    const text = Buffer.from(result.bytes).toString('utf8');
    expect(text).toContain('"2026-03-29";"01:30:00.000000";"03:30:00.000000"');
    expect(text).toContain('"2026-03-29T00:30:00.000000Z";"2026-03-29T01:30:00.000000Z"');
    expect(text).toContain('"0";"3600"');
  });

  registerExportTest('keeps v2 byte-identical and a foreign Organization out of v3', async () => {
    const v2Before = await coordinator.exportTimeEntriesV2(command(tokens.adminA, request));
    const ownV3 = await exportV3As(tokens.adminA);
    const v2After = await coordinator.exportTimeEntriesV2(command(tokens.adminA, request));
    expect(v2Before.status).toBe('succeeded');
    expect(ownV3.status).toBe('succeeded');
    expect(v2After.status).toBe('succeeded');
    if (v2Before.status !== 'succeeded' || v2After.status !== 'succeeded') return;
    expect(Buffer.from(v2After.bytes)).toEqual(Buffer.from(v2Before.bytes));

    const foreign = await exportV3As(tokens.adminB, {
      ...request,
      expectedMembershipId: ids.membershipAdminB,
    });
    expect(foreign.status).toBe('succeeded');
    if (foreign.status !== 'succeeded') return;
    const text = Buffer.from(foreign.bytes).toString('utf8');
    expect(text).toContain(ids.membershipEmployeeB);
    expect(text).not.toContain(ids.membershipEmployeeA);
    expect(text).not.toContain('Jörg Export');
  });

  registerExportTest('returns one coherent old snapshot when a correction commits after snapshot read, then effective-new', async () => {
    const raced = await coordinator.exportTimeEntries(command(tokens.adminA, request), {
      afterSnapshotRead: async () => insertEffectiveRevision(),
    });
    expect(raced.status).toBe('succeeded');
    if (raced.status !== 'succeeded') return;
    const racedText = Buffer.from(raced.bytes).toString('utf8');
    expect(racedText).toContain('"2026-07-21T08:00:00.123456Z"');
    expect(racedText).not.toContain('"2026-07-21T08:15:00.000000Z"');

    const after = await exportAs(tokens.adminA);
    expect(after.status).toBe('succeeded');
    if (after.status !== 'succeeded') return;
    const afterText = Buffer.from(after.bytes).toString('utf8');
    expect(afterText).toContain('"2026-07-21T08:15:00.000000Z"');
    expect(afterText).toContain('"2026-07-21T09:15:00.000000Z"');
    expect(afterText).not.toContain('"2026-07-21T08:00:00.123456Z"');
  });

  registerExportTest('distinguishes rejected identity from employee and stale expected Membership authority', async () => {
    expect((await exportAs(tokens.rejected)).status).toBe('unauthorized');
    expect((await exportAs(tokens.employeeA, {
      ...request,
      expectedMembershipId: ids.membershipEmployeeA,
    })).status).toBe('forbidden');
    expect((await exportAs(tokens.adminA, {
      ...request,
      expectedMembershipId: ids.membershipEmployeeA,
    })).status).toBe('forbidden');
    expect(await exportAuditCount()).toBe(0);
  });

  registerExportTest('retains stable revoked-employee attribution without granting that employee export authority', async () => {
    await installerPool.query(
      `UPDATE taptime_server.memberships
       SET revoked_at = transaction_timestamp(), row_version = row_version + 1
       WHERE id = $1`,
      [ids.membershipEmployeeA],
    );
    const result = await exportAs(tokens.adminA);
    expect(result.status).toBe('succeeded');
    if (result.status !== 'succeeded') return;
    const text = Buffer.from(result.bytes).toString('utf8');
    expect(text).toContain(ids.membershipEmployeeA);
    expect(text).toContain('Jörg Export');
  });

  registerExportTest('fails the complete export on missing same-Organization/User Membership integrity', async () => {
    await installerPool.query(`
      ALTER TABLE taptime_server.memberships DISABLE TRIGGER ALL;
      DELETE FROM taptime_server.memberships WHERE id = '${ids.membershipEmployeeA}';
      ALTER TABLE taptime_server.memberships ENABLE TRIGGER ALL;
    `);
    expect((await exportAs(tokens.adminA)).status).toBe('service_unavailable');
    expect(await exportAuditCount()).toBe(0);
  });

  registerExportTest('rolls back without bytes or success audit when audit insertion fails', async () => {
    await installerPool.query(
      `REVOKE INSERT ON taptime_server.audit_events
       FROM taptime_time_export_function_owner`,
    );
    try {
      expect((await exportAs(tokens.adminA)).status).toBe('service_unavailable');
      expect(await exportAuditCount()).toBe(0);
    } finally {
      await installerPool.query(
        `GRANT INSERT (
           id, organization_id, actor_user_id, event_type, entity_type,
           entity_id, occurred_at, correlation_id, payload
         ) ON taptime_server.audit_events
         TO taptime_time_export_function_owner`,
      );
      expect(await readSchemaProtectionSnapshot()).toEqual(schemaProtectionBaseline);
    }
  });

  registerExportTest('uses one repeatable-read snapshot when a Stop commits after the read', async () => {
    const result = await coordinator.exportTimeEntries(
      command(tokens.adminA, request),
      { afterSnapshotRead: () => stopActiveEntryA(installerPool) },
    );
    expect(result.status).toBe('succeeded');
    if (result.status !== 'succeeded') return;
    const firstText = Buffer.from(result.bytes).toString('utf8');
    const activeRow = firstText.split('\r\n').find((line) => line.includes(ids.activeEntryA));
    expect(activeRow).toContain('"started"');

    const second = await exportAs(tokens.adminA);
    expect(second.status).toBe('succeeded');
    if (second.status !== 'succeeded') return;
    const secondRow = Buffer.from(second.bytes).toString('utf8')
      .split('\r\n').find((line) => line.includes(ids.activeEntryA));
    expect(secondRow).toContain('"stopped"');
  });

  registerExportTest('holds current Administrator authority through commit and rejects after revocation wins', async () => {
    let revocation: Promise<unknown> | undefined;
    const first = await coordinator.exportTimeEntries(
      command(tokens.adminA, request),
      {
        afterAuthorityLocked() {
          revocation = installerPool.query(
            `UPDATE taptime_server.memberships
             SET revoked_at = transaction_timestamp(), row_version = row_version + 1
             WHERE id = $1`,
            [ids.membershipAdminA],
          );
        },
      },
    );
    expect(first.status).toBe('succeeded');
    await revocation;
    expect((await exportAs(tokens.adminA)).status).toBe('unauthorized');
  });

  registerExportTest('does not leak tenant or role context between exports using the same connection capacity', async () => {
    const first = await exportAs(tokens.adminA);
    expect(first.status).toBe('succeeded');
    const second = await exportAs(tokens.adminB, {
      ...request,
      expectedMembershipId: ids.membershipAdminB,
    });
    expect(second.status).toBe('succeeded');
    if (second.status !== 'succeeded') return;
    const text = Buffer.from(second.bytes).toString('utf8');
    expect(text).toContain(ids.organizationB);
    expect(text).toContain(ids.activeEntryB);
    expect(text).not.toContain(ids.organizationA);

    const context = await runtimePool.query<{ role_name: string; organization_id: string }>(
      `SELECT current_user AS role_name,
        COALESCE(pg_catalog.current_setting('app.organization_id', true),'') AS organization_id`,
    );
    expect(context.rows[0]).toEqual({ role_name: DA2_RUNTIME_LOGIN, organization_id: '' });
  });

  registerExportTest('keeps direct role access default-deny and exposes no forbidden tables or writes', async () => {
    const client = await runtimePool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE taptime_time_exporter');
      const invisible = await client.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM taptime_server.time_entries',
      );
      expect(invisible.rows[0]!.count).toBe('0');
      expect(await postgresCode(client.query('SELECT * FROM taptime_server.nfc_tags')))
        .toBe('42501');
      await client.query('ROLLBACK');
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE taptime_time_exporter');
      expect(await postgresCode(client.query(
        `INSERT INTO taptime_server.audit_events
          (id, organization_id, event_type, entity_type, entity_id, occurred_at,
           correlation_id, payload)
         VALUES (gen_random_uuid(), $1, 'TimeEntryExportGenerated', 'TimeEntryExport',
           gen_random_uuid(), now(), 'forbidden', '{}')`,
        [ids.organizationA],
      ))).toBe('42501');
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }

    const roles = await installerPool.query<{
      rolname: string;
      rolcanlogin: boolean;
      rolsuper: boolean;
      rolcreaterole: boolean;
      rolbypassrls: boolean;
    }>(`SELECT rolname, rolcanlogin, rolsuper, rolcreaterole, rolbypassrls
        FROM pg_catalog.pg_roles
        WHERE rolname IN ('taptime_time_exporter', 'taptime_time_export_function_owner')
        ORDER BY rolname`);
    expect(roles.rows).toEqual([
      {
        rolname: 'taptime_time_export_function_owner', rolcanlogin: false,
        rolsuper: false, rolcreaterole: false, rolbypassrls: true,
      },
      {
        rolname: 'taptime_time_exporter', rolcanlogin: false,
        rolsuper: false, rolcreaterole: false, rolbypassrls: false,
      },
    ]);
    expect(await readSchemaProtectionSnapshot()).toEqual(schemaProtectionBaseline);
  });

  const orderedTestCases = process.env.DA2_TEST_ORDER === 'reverse'
    ? [...testCases].reverse()
    : testCases;
  for (const testCase of orderedTestCases) {
    it(testCase.name, testCase.run, testCase.timeout);
  }
});

interface SchemaProtectionSnapshot {
  readonly roles: unknown;
  readonly memberships: unknown;
  readonly triggers: unknown;
  readonly policies: unknown;
  readonly tablePrivileges: unknown;
  readonly columnPrivileges: unknown;
  readonly rowSecurity: unknown;
}

async function readSchemaProtectionSnapshot(): Promise<SchemaProtectionSnapshot> {
  const result = await installerPool.query<SchemaProtectionSnapshot>(`
    SELECT
      (
        SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(role_state) ORDER BY role_state.rolname)
        FROM (
          SELECT rolname, rolcanlogin, rolinherit, rolsuper, rolcreatedb,
                 rolcreaterole, rolreplication, rolbypassrls
          FROM pg_catalog.pg_roles
          WHERE rolname LIKE 'taptime_%'
        ) AS role_state
      ) AS roles,
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.to_jsonb(membership_state)
          ORDER BY membership_state.role_name, membership_state.member_name
        )
        FROM (
          SELECT parent.rolname AS role_name, member.rolname AS member_name,
                 edge.admin_option, edge.inherit_option, edge.set_option
          FROM pg_catalog.pg_auth_members AS edge
          JOIN pg_catalog.pg_roles AS parent ON parent.oid = edge.roleid
          JOIN pg_catalog.pg_roles AS member ON member.oid = edge.member
          WHERE parent.rolname LIKE 'taptime_%' OR member.rolname LIKE 'taptime_%'
        ) AS membership_state
      ) AS memberships,
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.to_jsonb(trigger_state)
          ORDER BY trigger_state.table_name, trigger_state.trigger_name
        )
        FROM (
          SELECT relation.relname AS table_name, trigger.tgname AS trigger_name,
                 trigger.tgenabled AS enabled,
                 pg_catalog.pg_get_triggerdef(trigger.oid, false) AS definition
          FROM pg_catalog.pg_trigger AS trigger
          JOIN pg_catalog.pg_class AS relation ON relation.oid = trigger.tgrelid
          JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
          WHERE namespace.nspname = 'taptime_server' AND NOT trigger.tgisinternal
        ) AS trigger_state
      ) AS triggers,
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.to_jsonb(policy_state)
          ORDER BY policy_state.tablename, policy_state.policyname
        )
        FROM (
          SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
          FROM pg_catalog.pg_policies
          WHERE schemaname = 'taptime_server'
        ) AS policy_state
      ) AS policies,
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.to_jsonb(table_privilege_state)
          ORDER BY table_privilege_state.table_name
        )
        FROM (
          SELECT relation.relname AS table_name, relation.relacl::text AS access_control
          FROM pg_catalog.pg_class AS relation
          JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
          WHERE namespace.nspname = 'taptime_server' AND relation.relkind = 'r'
        ) AS table_privilege_state
      ) AS "tablePrivileges",
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.to_jsonb(column_privilege_state)
          ORDER BY column_privilege_state.table_name, column_privilege_state.column_name
        )
        FROM (
          SELECT relation.relname AS table_name, attribute.attname AS column_name,
                 attribute.attacl::text AS access_control
          FROM pg_catalog.pg_attribute AS attribute
          JOIN pg_catalog.pg_class AS relation ON relation.oid = attribute.attrelid
          JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
          WHERE namespace.nspname = 'taptime_server'
            AND relation.relkind = 'r'
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
        ) AS column_privilege_state
      ) AS "columnPrivileges",
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.to_jsonb(row_security_state)
          ORDER BY row_security_state.table_name
        )
        FROM (
          SELECT relation.relname AS table_name,
                 relation.relrowsecurity AS enabled,
                 relation.relforcerowsecurity AS forced
          FROM pg_catalog.pg_class AS relation
          JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
          WHERE namespace.nspname = 'taptime_server' AND relation.relkind = 'r'
        ) AS row_security_state
      ) AS "rowSecurity"
  `);
  const snapshot = result.rows[0];
  if (snapshot === undefined) {
    throw new Error('DA2 schema protection snapshot is unavailable');
  }
  return snapshot;
}

function command(accessToken: string, exportRequest: TimeEntryExportRequest) {
  return {
    accessToken,
    correlationId: '90000000-0000-4000-8000-000000000001',
    request: exportRequest,
  };
}

function exportAs(
  accessToken: string,
  exportRequest: TimeEntryExportRequest = request,
  controls: TimeEntryExportCoordinatorControls = {},
) {
  return coordinator.exportTimeEntries(command(accessToken, exportRequest), controls);
}

function exportV3As(
  accessToken: string,
  exportRequest: TimeEntryExportRequest = request,
  controls: TimeEntryExportCoordinatorControls = {},
) {
  return coordinator.exportTimeEntriesV3(command(accessToken, exportRequest), controls);
}

async function effectiveDurationAsAdmin(timeEntryId: string): Promise<string | null> {
  const client = await installerPool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT
         set_config('app.user_id', $1, true),
         set_config('app.organization_id', $2, true),
         set_config('app.membership_id', $3, true),
         set_config('app.membership_role', 'administrator', true)`,
      [ids.adminA, ids.organizationA, ids.membershipAdminA],
    );
    await client.query('SET LOCAL ROLE taptime_administrator');
    const result = await client.query<{ seconds: string | null }>(
      `SELECT taptime_server.effective_work_duration_seconds_v1($1)::text AS seconds`,
      [timeEntryId],
    );
    await client.query('ROLLBACK');
    return result.rows[0]?.seconds ?? null;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function exportAuditCount(): Promise<number> {
  const result = await installerPool.query<{ count: number }>(
    `SELECT count(*)::integer AS count FROM taptime_server.audit_events
     WHERE event_type = 'TimeEntryExportGenerated'`,
  );
  return result.rows[0]!.count;
}

async function stopActiveEntryA(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const stopEvent = '50000000-0000-4000-8000-000000000199';
    await client.query(
      `INSERT INTO taptime_server.work_events
        (id, organization_id, assignment_id, nfc_tag_id, target_type, target_customer_id,
         triggered_by_user_id, occurred_at, content_hash, content_hash_algorithm,
         content_hash_version)
       VALUES ($1, $2, $3, $4, 'customer', $5, $6, '2026-07-21T11:00:00Z',
         repeat('d', 64), 'sha256', 1)`,
      [
        stopEvent,
        ids.organizationA,
        ids.assignmentA,
        ids.tagA,
        ids.customerA,
        ids.employeeA2,
      ],
    );
    await client.query(
      `UPDATE taptime_server.time_entries
       SET status = 'stopped', stop_work_event_id = $1,
         stopped_at = '2026-07-21T11:00:00Z', row_version = row_version + 1
       WHERE id = $2`,
      [stopEvent, ids.activeEntryA],
    );
    await client.query(
      `INSERT INTO taptime_server.canonical_decisions
        (work_event_id, organization_id, actor_user_id, target_type, target_customer_id,
         decision_type, time_entry_id, engine_version, decision_payload)
       VALUES ($1, $2, $3, 'customer', $4, 'time_entry_stopped', $5, 'da2-race', '{}')`,
      [stopEvent, ids.organizationA, ids.employeeA2, ids.customerA, ids.activeEntryA],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function insertEffectiveRevision(): Promise<void> {
  await installerPool.query(
    `INSERT INTO taptime_server.time_record_revisions
      (organization_id, time_record_id, revision_number, canonical_time_entry_id,
       user_id, target_type, target_customer_id, effective_started_at,
       effective_stopped_at, base_row_version, actor_user_id, actor_membership_id,
       reason, previous_revision_number, command_id, request_hash)
     VALUES ($1, $2, 1, $2, $3, 'customer', $4,
       '2026-07-21T08:15:00.000Z', '2026-07-21T09:15:00.000Z', 2,
       $5, $6, 'Synthetic snapshot race', NULL,
       '80000000-0000-4000-8000-000000000101', repeat('a', 64))`,
    [
      ids.organizationA, ids.stoppedEntryA, ids.employeeA, ids.customerA,
      ids.adminA, ids.membershipAdminA,
    ],
  );
}

async function persistBreak(input: {
  intervalId: string;
  startEventId: string;
  stopEventId: string;
  timeEntryId: string;
  userId: string;
  startedAt: string;
  stoppedAt: string;
}): Promise<void> {
  const client = await installerPool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET CONSTRAINTS ALL DEFERRED');
    await client.query(
      `INSERT INTO taptime_server.work_events
        (id, organization_id, assignment_id, nfc_tag_id, target_type, target_customer_id,
         triggered_by_user_id, occurred_at, content_hash, content_hash_algorithm,
         content_hash_version, trigger_type, subject_type)
       VALUES ($1, $2, NULL, NULL, NULL, NULL, $3, $4,
         repeat('d', 64), 'sha256', 3, 'manual', 'break')`,
      [input.startEventId, ids.organizationA, input.userId, input.startedAt],
    );
    await client.query(
      `INSERT INTO taptime_server.break_intervals
        (id, organization_id, user_id, time_entry_id, status, start_work_event_id,
         started_at, started_via)
       VALUES ($1, $2, $3, $4, 'started', $5, $6, 'manual')`,
      [input.intervalId, ids.organizationA, input.userId, input.timeEntryId,
        input.startEventId, input.startedAt],
    );
    await client.query(
      `INSERT INTO taptime_server.canonical_decisions
        (work_event_id, organization_id, actor_user_id, target_type, target_customer_id,
         subject_type, decision_type, time_entry_id, break_interval_id,
         engine_version, decision_payload)
       VALUES ($1, $2, $3, NULL, NULL, 'break', 'break_started', $4, $5,
         't013-test', '{"status":"break_started"}')`,
      [input.startEventId, ids.organizationA, input.userId, input.timeEntryId, input.intervalId],
    );
    await client.query('COMMIT');
    await client.query('BEGIN');
    await client.query('SET CONSTRAINTS ALL DEFERRED');
    await client.query(
      `INSERT INTO taptime_server.work_events
        (id, organization_id, assignment_id, nfc_tag_id, target_type, target_customer_id,
         triggered_by_user_id, occurred_at, content_hash, content_hash_algorithm,
         content_hash_version, trigger_type, subject_type)
       VALUES ($1, $2, NULL, NULL, NULL, NULL, $3, $4,
         repeat('e', 64), 'sha256', 3, 'manual', 'break')`,
      [input.stopEventId, ids.organizationA, input.userId, input.stoppedAt],
    );
    await client.query(
      `UPDATE taptime_server.break_intervals
       SET status = 'stopped', stop_work_event_id = $1, stopped_at = $2,
         stopped_via = 'manual', row_version = row_version + 1
       WHERE id = $3`,
      [input.stopEventId, input.stoppedAt, input.intervalId],
    );
    await client.query(
      `INSERT INTO taptime_server.canonical_decisions
        (work_event_id, organization_id, actor_user_id, target_type, target_customer_id,
         subject_type, decision_type, time_entry_id, break_interval_id,
         engine_version, decision_payload)
       VALUES ($1, $2, $3, NULL, NULL, 'break', 'break_stopped', $4, $5,
         't013-test', '{"status":"break_stopped"}')`,
      [input.stopEventId, ids.organizationA, input.userId, input.timeEntryId, input.intervalId],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function insertStoppedEntry(input: {
  entryId: string;
  startEventId: string;
  stopEventId: string;
  userId: string;
  startedAt: string;
  stoppedAt: string;
  startedVia: 'nfc' | 'manual';
  stoppedVia: 'nfc' | 'manual';
}): Promise<void> {
  const client = await installerPool.connect();
  const eventShape = (via: 'nfc' | 'manual') => via === 'nfc'
    ? [ids.assignmentA, ids.tagA, 1]
    : [null, null, 2];
  const startShape = eventShape(input.startedVia);
  const stopShape = eventShape(input.stoppedVia);
  try {
    await client.query('BEGIN');
    await client.query('SET CONSTRAINTS ALL DEFERRED');
    await client.query(
      `INSERT INTO taptime_server.work_events
        (id, organization_id, assignment_id, nfc_tag_id, target_type, target_customer_id,
         triggered_by_user_id, occurred_at, content_hash, content_hash_algorithm,
         content_hash_version, trigger_type)
       VALUES ($1, $2, $3, $4, 'customer', $5, $6, $7,
         repeat('a', 64), 'sha256', $8, $9)`,
      [input.startEventId, ids.organizationA, startShape[0], startShape[1], ids.customerA,
        input.userId, input.startedAt, startShape[2], input.startedVia],
    );
    await client.query(
      `INSERT INTO taptime_server.time_entries
        (id, organization_id, user_id, target_type, target_customer_id, status,
         start_work_event_id, started_at, started_via)
       VALUES ($1, $2, $3, 'customer', $4, 'started', $5, $6, $7)`,
      [input.entryId, ids.organizationA, input.userId, ids.customerA,
        input.startEventId, input.startedAt, input.startedVia],
    );
    await client.query(
      `INSERT INTO taptime_server.canonical_decisions
        (work_event_id, organization_id, actor_user_id, target_type, target_customer_id,
         decision_type, time_entry_id, engine_version, decision_payload)
       VALUES ($1, $2, $3, 'customer', $4, 'time_entry_started', $5,
         't013-test', '{}')`,
      [input.startEventId, ids.organizationA, input.userId, ids.customerA, input.entryId],
    );
    await client.query('COMMIT');
    await client.query('BEGIN');
    await client.query('SET CONSTRAINTS ALL DEFERRED');
    await client.query(
      `INSERT INTO taptime_server.work_events
        (id, organization_id, assignment_id, nfc_tag_id, target_type, target_customer_id,
         triggered_by_user_id, occurred_at, content_hash, content_hash_algorithm,
         content_hash_version, trigger_type)
       VALUES ($1, $2, $3, $4, 'customer', $5, $6, $7,
         repeat('b', 64), 'sha256', $8, $9)`,
      [input.stopEventId, ids.organizationA, stopShape[0], stopShape[1], ids.customerA,
        input.userId, input.stoppedAt, stopShape[2], input.stoppedVia],
    );
    await client.query(
      `UPDATE taptime_server.time_entries
       SET status = 'stopped', stop_work_event_id = $1, stopped_at = $2,
         stopped_via = $3, row_version = row_version + 1 WHERE id = $4`,
      [input.stopEventId, input.stoppedAt, input.stoppedVia, input.entryId],
    );
    await client.query(
      `INSERT INTO taptime_server.canonical_decisions
        (work_event_id, organization_id, actor_user_id, target_type, target_customer_id,
         decision_type, time_entry_id, engine_version, decision_payload)
       VALUES ($1, $2, $3, 'customer', $4, 'time_entry_stopped', $5,
         't013-test', '{}')`,
      [input.stopEventId, ids.organizationA, input.userId, ids.customerA, input.entryId],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function insertRevision(input: {
  timeEntryId: string;
  userId: string;
  startedAt: string;
  stoppedAt: string;
}): Promise<void> {
  await installerPool.query(
    `INSERT INTO taptime_server.time_record_revisions
      (organization_id, time_record_id, revision_number, canonical_time_entry_id,
       user_id, target_type, target_customer_id, effective_started_at,
       effective_stopped_at, base_row_version, actor_user_id, actor_membership_id,
       reason, previous_revision_number, command_id, request_hash)
     VALUES ($1, $2, 1, $2, $3, 'customer', $4, $5, $6, 2,
       $7, $8, 'Synthetic payroll correction', NULL, gen_random_uuid(), repeat('c', 64))`,
    [ids.organizationA, input.timeEntryId, input.userId, ids.customerA,
      input.startedAt, input.stoppedAt, ids.adminA, ids.membershipAdminA],
  );
}

async function insertRecoveredRevision(input: {
  timeEntryId: string;
  userId: string;
  startedAt: string;
  stoppedAt: string;
}): Promise<void> {
  await installerPool.query(
    `INSERT INTO taptime_server.time_record_revisions
      (organization_id, time_record_id, revision_number, canonical_time_entry_id,
       user_id, target_type, target_customer_id, effective_started_at,
       effective_stopped_at, base_row_version, actor_user_id, actor_membership_id,
       reason, previous_revision_number, command_id, request_hash)
     VALUES ($1, $2, 1, NULL, $3, 'customer', $4, $5, $6, 0,
       $7, $8, 'Synthetic recovered payroll record', NULL,
       gen_random_uuid(), repeat('f', 64))`,
    [ids.organizationA, input.timeEntryId, input.userId, ids.customerA,
      input.startedAt, input.stoppedAt, ids.adminA, ids.membershipAdminA],
  );
}

async function postgresCode(operation: Promise<unknown>): Promise<string | undefined> {
  try {
    await operation;
    return undefined;
  } catch (error) {
    return error instanceof Error && 'code' in error ? String(error.code) : undefined;
  }
}
