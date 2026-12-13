import type { PoolClient } from 'pg';
import { verifySunProof } from './sunProof.js';

// Called after the event insert, inside the capture transaction. Only online
// capture holds a FOR SHARE lock on the card row. Both paths use the advisory
// lock below to serialize counter checks and inserts for this card.
export async function sunCaptureReview(client: PoolClient, event: {
  organizationId: string; id: string; nfcTagId: string; occurredAt: string;
}, proof: unknown, allowHistoricalCounter: boolean) {
  const args = [event.organizationId, event.nfcTagId];
  // READ COMMITTED gives the next statement a fresh snapshot after a competing
  // transaction has released the advisory lock.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('sun:' || $1::text, 0))", [event.nfcTagId]);
  const { rows: [card] } = await client.query<{
    card_kind: 'uid' | 'sun'; sun_key_version: number | null; sun_provisioned_counter: number | null; payload_value: string;
  }>(`SELECT card_kind, sun_key_version, sun_provisioned_counter, payload_value FROM taptime_server.nfc_tags
      WHERE organization_id = $1 AND id = $2`, args);
  if (!card) throw new Error('Missing capture card');
  if (card.card_kind === 'uid' && proof === undefined) return null;
  const verified = verifySunProof(proof, card.sun_key_version ?? 1, event.organizationId);
  if ('reason' in verified) return card.card_kind === 'uid' ? null : verified.reason;
  if (card.payload_value !== 'nfc:uid:v1:' + verified.uid) return 'sun_uid_mismatch' as const;

  if (card.card_kind === 'uid') return null;

  if (verified.counter <= card.sun_provisioned_counter!) return 'sun_counter_stale' as const;
  const higherCounters = await client.query<{ too_late: boolean | null }>(
    `SELECT bool_or(NOT $4::boolean OR $5::timestamptz >= accepted_at) AS too_late
     FROM taptime_server.sun_accepted_counters
     WHERE organization_id = $1 AND nfc_tag_id = $2 AND counter > $3`,
    [...args, verified.counter, allowHistoricalCounter, event.occurredAt]);
  if (higherCounters.rows[0]?.too_late) {
    const used = await client.query(
      `SELECT 1 FROM taptime_server.sun_accepted_counters
       WHERE organization_id = $1 AND nfc_tag_id = $2 AND counter = $3`, [...args, verified.counter]);
    return used.rowCount ? 'sun_counter_reused' as const : 'sun_counter_stale' as const;
  }
  const inserted = await client.query(
    `INSERT INTO taptime_server.sun_accepted_counters (organization_id, nfc_tag_id, counter, work_event_id)
     VALUES ($1, $2, $3, $4) ON CONFLICT (nfc_tag_id, counter) DO NOTHING`, [...args, verified.counter, event.id]);
  return inserted.rowCount === 1 ? null : 'sun_counter_reused' as const;
}
