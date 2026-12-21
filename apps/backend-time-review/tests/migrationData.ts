import type { Pool, PoolClient } from 'pg';
import { expect } from 'vitest';

const quoteIdentifier = (name: string) => `"${name.replaceAll('"', '""')}"`;
const migrationTable = (name: string) => `taptime_server.${quoteIdentifier(name)}`;
async function migrationColumns(db: Pool | PoolClient, name: string): Promise<string[]> {
  return (await db.query<{name: string}>(`SELECT attname AS name FROM pg_attribute
    WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum`, [migrationTable(name)])).rows.map(row=>row.name);
}
async function migrationRows(db: Pool | PoolClient, name: string, columns: readonly string[]): Promise<string> {
  return (await db.query<{data: string}>(`SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]')::text AS data
    FROM (SELECT ${columns.map(quoteIdentifier).join(',')} FROM ${migrationTable(name)}) r`)).rows[0]!.data;
}
export async function captureMigrationData(db: Pool | PoolClient, tableNames: readonly string[]) {
  return Promise.all(tableNames.map(async name=>{
    const columns=await migrationColumns(db,name);
    return {name,columns,data:await migrationRows(db,name,columns)};
  }));
}
export async function assertMigrationDataUnchanged(db: Pool | PoolClient, before: Awaited<ReturnType<typeof captureMigrationData>>) {
  for (const table of before) {
    expect(await migrationRows(db,table.name,table.columns), `Existing data changed: ${table.name}`).toBe(table.data);
    // The original projection includes every row and its multiplicity. Legacy cards
    // use UID (078). Existing organizations keep unrestricted access and existing
    // lease items keep their original target references (085).
    const added=(await migrationColumns(db,table.name)).filter(column=>!table.columns.includes(column));
    for (const column of added) {
      const legacyCardKind = table.name === 'nfc_tags' && column === 'card_kind';
      const initiallyOff = (table.name === 'organizations' && column === 'strict_assignments_enabled')
        || (table.name === 'offline_capture_leases' && column === 'assignment_review_supported')
        || (table.name === 'offline_capture_lease_items' && column === 'target_masked');
      const condition = legacyCardKind ? "IS DISTINCT FROM 'uid'" : initiallyOff ? 'IS DISTINCT FROM false' : 'IS NOT NULL';
      const expected = legacyCardKind ? 'uid' : initiallyOff ? 'false' : 'SQL NULL';
      const { rows } = await db.query<{ unexpected: boolean }>(`SELECT EXISTS (
        SELECT 1 FROM ${migrationTable(table.name)} WHERE ${quoteIdentifier(column)} ${condition}) AS unexpected`);
      expect(rows[0]!.unexpected, `New column must be ${expected}: ${table.name}.${column}`).toBe(false);
    }
  }
}
