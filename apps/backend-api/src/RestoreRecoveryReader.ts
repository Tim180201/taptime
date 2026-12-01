import type { Pool, PoolClient } from 'pg';
import { parseRestoreRecoveryStateV1, parseRestoreReviewsV1, type RestoreRecoveryStateV1, type RestoreReviewsV1 } from '@taptime/offline-sync-contract';

type RestoreSession = { readonly organizationId: string; readonly userId: string; readonly membershipId: string };

async function readAsResolver<T>(pool: Pool, read: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query('SET LOCAL ROLE taptime_identity_resolver');
    const state = await read(client);
    await client.query('COMMIT');
    return state;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export function readRestoreRecovery(pool: Pool, session: RestoreSession): Promise<RestoreRecoveryStateV1> {
  return readAsResolver(pool, async client => {
    const result = await client.query(`SELECT id,target_kind,
      to_char(target_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS target_time,activated_at
      FROM taptime_server.read_latest_restore_recovery_v1($1,$2,$3)`,
    [session.organizationId, session.userId, session.membershipId]);
    const row = result.rows[0];
    const state = parseRestoreRecoveryStateV1({ contractVersion: 1, operation: row ? {
      id: row.id,
      target: row.target_kind === 'latest' ? { kind: 'latest' }
        : { kind: row.target_kind, time: row.target_time },
      activatedAt: row.activated_at.toISOString(),
    } : null });
    if (!state) throw new Error('Invalid restore recovery projection');
    return state;
  });
}

export function readRestoreReviews(pool: Pool, session: RestoreSession): Promise<RestoreReviewsV1> {
  return readAsResolver(pool, async client => {
    const { rows } = await client.query(
      'SELECT * FROM taptime_server.read_own_restore_reviews_v1($1,$2,$3)',
      [session.organizationId, session.userId, session.membershipId],
    );
    const page = parseRestoreReviewsV1({
      reviews: rows.map(row => ({ workEventId: row.work_event_id, occurredAt: row.occurred_at.toISOString() })),
      totalCount: Number(rows[0]?.total_count ?? 0),
    });
    if (!page) throw new Error('Invalid restore review projection');
    return page;
  });
}
