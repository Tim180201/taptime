import type { BrandingResponse } from '@taptime/core';
import type { Pool } from 'pg';

export async function readBranding(pool: Pool, session: { organizationId:string; userId:string; membershipId:string }): Promise<BrandingResponse|null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query('SET LOCAL ROLE taptime_identity_resolver');
    const result = await client.query<{brand: BrandingResponse|null}>(
      'SELECT taptime_server.read_organization_branding_v1($1,$2,$3) AS brand',
      [session.organizationId,session.userId,session.membershipId],
    );
    await client.query('COMMIT');
    return result.rows[0]!.brand;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}
