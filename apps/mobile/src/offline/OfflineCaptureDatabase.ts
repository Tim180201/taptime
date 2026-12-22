import { isSunCaptureEvidence } from '@taptime/offline-sync-contract';
import { brandingColor } from '@taptime/core';
import type { BrandOwner, CachedBranding } from '../branding/MobileBranding';
import type { StoredOfflineCommand } from './OfflineEvidence';
import { OFFLINE_SCHEMA_V8_TO_V9, snapshotRestore, readRestoreDelivery, acceptRestore, type RestoreDelivery } from './OfflineRestoreEvidence';
import type { ConfirmedOwnTime, OwnTimeOwner } from '../work/ProvisionalOwnTime';
import type { OfflineSequenceSkipCommand } from '@taptime/offline-sync-contract';
import type { OfflineMembershipRole } from '@taptime/offline-sync-contract';
import {
  OFFLINE_CAPTURE_LEASE_LIFETIME_MILLISECONDS,
  OFFLINE_LEASE_ACTIVATION_MAXIMUM_BYTES,
  OFFLINE_LEASE_ACTIVATION_MAXIMUM_ITEMS,
  OFFLINE_LOCAL_SCHEMA_VERSION_V3,
  OFFLINE_LOCAL_SCHEMA_VERSION_V4,
  OFFLINE_LOCAL_SCHEMA_VERSION_V5,
  OFFLINE_LOCAL_SCHEMA_VERSION_V6,
  OFFLINE_LOCAL_SCHEMA_VERSION_V7,
  type OfflineCanonicalDecision,
  type OfflineDurableResultIdentity,
  type OfflineReconciliationRecordV2,
  OFFLINE_QUEUE_MAXIMUM_EVENT_BYTES,
  OFFLINE_QUEUE_MAXIMUM_EVENTS,
  OFFLINE_QUEUE_MAXIMUM_TOTAL_BYTES,
  isCanonicalOfflineUuid,
  isOfflineBase64Url32Bytes,
  isOfflineIsoTimestamp,
  isPositiveSafeInteger,
  isOfflineLifecycleEventCommandV3,
  type OfflineCaptureLeaseItem,
  type OfflineCaptureLeaseItemV2,
  type OfflineCaptureLeaseItemV3,
  type OfflineCaptureLeasePage,
  type OfflineCaptureLeasePageV2,
  type OfflineCaptureLeasePageV3,
  type OfflineLifecycleEventCommand,
  type OfflineLifecycleEventCommandV2,
  type OfflineLifecycleEventCommandV3,
  type OfflineLifecycleEventCommandV4,
  isOfflineLifecycleEventCommandV4,
  type OfflineLocalStoreResult,
  type OfflineProtectedReason,
  type OfflineQueueState,
} from '@taptime/offline-sync-contract';
import type { LifecycleEventSubmission } from '../transport/contracts';
import type { SafeWorkTarget } from '@taptime/mobile-work-contract';
import { bytesToLowercaseHex } from './encoding';
import { mobileManifestDigest, mobileManifestDigestV2, mobileManifestDigestV3, mobileSha256Hex } from './MobileLookupHmac';
import type { OfflineMigrationFailureReporter } from './OfflineCaptureDiagnostic';

export type OfflineSqlValue = string | number | null | Uint8Array;
export type OfflineSqlParams =
  | readonly OfflineSqlValue[]
  | Readonly<Record<string, OfflineSqlValue>>;

export interface OfflineDatabaseConnection {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, params: OfflineSqlParams): Promise<{ readonly changes: number }>;
  getFirstAsync<Row>(source: string, params?: OfflineSqlParams): Promise<Row | null>;
  getAllAsync<Row>(source: string, params?: OfflineSqlParams): Promise<Row[]>;
  withExclusiveTransactionAsync(
    task: (transaction: OfflineDatabaseConnection) => Promise<void>,
  ): Promise<void>;
  closeAsync(): Promise<void>;
}

export type OfflineDatabaseOpen = (
  databaseName: string,
) => Promise<OfflineDatabaseConnection>;

export interface OfflineDatabaseOwner {
  readonly organizationId: string;
  readonly userId: string;
  readonly membershipId: string;
  readonly installationBindingDigest: string;
}

export interface OfflineLeaseActivation {
  readonly page: OfflineCaptureLeasePage | OfflineCaptureLeasePageV2 | OfflineCaptureLeasePageV3;
  readonly activationBootMarker: string;
  readonly activationMonotonicMilliseconds: number;
}

export type OfflineLifecycleEventDraft =
  | Omit<OfflineLifecycleEventCommand, 'deviceSequence'>
  | Omit<OfflineLifecycleEventCommandV2, 'deviceSequence'>
  | (Omit<OfflineLifecycleEventCommandV3, 'deviceSequence'> & { readonly sunProof?: import('@taptime/core').SunProof })
  | Omit<OfflineLifecycleEventCommandV4, 'deviceSequence'>;

export interface OfflineQueueHead {
  readonly state: OfflineQueueState;
  readonly attemptCount: number;
  readonly nextAttemptAt: number | null;
  readonly command: StoredOfflineCommand;
}

export type ActiveOfflineLeaseItem = {
  readonly itemType: 'nfc_assignment';
  readonly subjectType?: 'work';
  readonly leaseId: string;
  readonly leaseItemId: string;
  readonly assignmentId: string;
  readonly nfcTagId: string;
  readonly targetType: 'customer';
  readonly targetId: string;
  readonly displayName: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly activationBootMarker: string;
  readonly activationMonotonicMilliseconds: number;
} | {
  readonly itemType: 'manual_target';
  readonly subjectType?: 'work';
  readonly leaseId: string;
  readonly leaseItemId: string;
  readonly targetType: 'customer' | 'project' | 'general_work';
  readonly targetId: string;
  readonly displayName: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly activationBootMarker: string;
  readonly activationMonotonicMilliseconds: number;
} | {
  readonly itemType: 'nfc_assignment';
  readonly subjectType: 'break';
  readonly leaseId: string;
  readonly leaseItemId: string;
  readonly assignmentId: string;
  readonly nfcTagId: string;
  readonly displayName: 'Pause';
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly activationBootMarker: string;
  readonly activationMonotonicMilliseconds: number;
} | {
  readonly itemType: 'manual_break';
  readonly subjectType: 'break';
  readonly leaseId: string;
  readonly leaseItemId: string;
  readonly displayName: 'Pause';
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly activationBootMarker: string;
  readonly activationMonotonicMilliseconds: number;
};

export interface ActiveOfflineCaptureContext {
  readonly workModeEnabled?: boolean;
  readonly organizationId: string;
  readonly userId: string;
  readonly membershipId: string;
  readonly role: OfflineMembershipRole;
  readonly leaseId: string;
  readonly installationId: string;
  readonly identityBindingId: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly activationBootMarker: string;
  readonly activationMonotonicMilliseconds: number;
}

export interface LegacyOfflineQueueHead {
  readonly state: OfflineQueueState;
  readonly attemptCount: number;
  readonly nextAttemptAt: number | null;
  readonly submission: LifecycleEventSubmission;
}

interface UserVersionRow {
  readonly user_version: number;
}

interface IntegrityRow {
  readonly integrity_check: string;
}

interface OwnerRow {
  readonly restore_rebind_pending: number;
  readonly organization_id: string;
  readonly user_id: string;
  readonly membership_id: string;
  readonly installation_binding_digest: string;
  readonly installation_id: string | null;
  readonly identity_binding_id: string | null;
  readonly next_device_sequence: number;
  readonly review_pending_sequence: number | null;
  readonly capture_invalidated: number;
}

interface QueueSummaryRow {
  readonly waiting_for: string | null;
  readonly deferred_count: number;
  readonly event_count: number;
  readonly total_bytes: number;
}

interface QueueRow {
  readonly queue_state: OfflineQueueState;
  readonly attempt_count: number;
  readonly next_attempt_at: number | null;
  readonly command_json: string;
}

interface LeaseLookupRow {
  readonly lease_id: string;
  readonly item_id: string;
  readonly assignment_id: string;
  readonly nfc_tag_id: string;
  readonly subject_type: 'work' | 'break';
  readonly target_type: 'customer' | null;
  readonly target_id: string | null;
  readonly display_name: string;
  readonly issued_at: string;
  readonly expires_at: string;
  readonly activation_boot_marker: string;
  readonly activation_monotonic_milliseconds: number;
}

interface BreakLeaseRow {
  readonly lease_id: string;
  readonly item_id: string;
  readonly display_name: 'Pause';
  readonly issued_at: string;
  readonly expires_at: string;
  readonly activation_boot_marker: string;
  readonly activation_monotonic_milliseconds: number;
}

interface ManualLeaseTargetRow {
  readonly lease_id: string;
  readonly item_id: string;
  readonly target_type: 'customer' | 'project' | 'general_work';
  readonly target_id: string;
  readonly display_name: string;
  readonly issued_at: string;
  readonly expires_at: string;
  readonly activation_boot_marker: string;
  readonly activation_monotonic_milliseconds: number;
}

interface ActiveLeaseContextRow {
  readonly work_mode_enabled: number;
  readonly organization_id: string;
  readonly user_id: string;
  readonly membership_id: string;
  readonly membership_role: OfflineMembershipRole;
  readonly lease_id: string;
  readonly installation_id: string;
  readonly identity_binding_id: string;
  readonly issued_at: string;
  readonly expires_at: string;
  readonly activation_boot_marker: string;
  readonly activation_monotonic_milliseconds: number;
}

interface LeaseGenerationRow {
  readonly lease_id: string;
  readonly installation_id: string;
  readonly identity_binding_id: string;
  readonly organization_id: string;
  readonly user_id: string;
  readonly membership_id: string;
  readonly membership_row_version: number;
  readonly membership_role: OfflineMembershipRole;
  readonly issued_at: string;
  readonly expires_at: string;
  readonly configuration_revision: string;
  readonly item_count: number;
  readonly serialized_bytes: number;
  readonly manifest_digest: string;
  readonly generation_state: 'assembling' | 'active' | 'retired';
  readonly lease_schema_version: number;
  readonly manifest_version: number;
}

interface LegacyQueueRow {
  readonly queue_state: OfflineQueueState;
  readonly attempt_count: number;
  readonly next_attempt_at: number | null;
  readonly submission_json: string;
}

interface ExistingLegacyRow {
  readonly work_event_id: string;
  readonly receipt_id: string;
  readonly submission_json: string;
}

interface QuarantineRow {
  readonly quarantine_id: string;
  readonly reason: string;
  readonly evidence_json: string;
}

export interface UntransferredCapture {
  readonly reported?: boolean;
  readonly workEventId: string;
  readonly occurredAt: string;
  readonly displayName: string;
  readonly reason: string;
}

export const OFFLINE_LOCAL_SCHEMA_VERSION_V12 = 12;

export const OFFLINE_DATABASE_NAME = 'taptime-offline-v1.db';
const lowercaseSha256Pattern = /^[0-9a-f]{64}$/;

export class OfflineCaptureDatabase {
  private connection: OfflineDatabaseConnection | null = null;
  private protectedReason: OfflineProtectedReason | null = null;
  private operationTail: Promise<void> = Promise.resolve();

  constructor(
    private readonly openDatabase: OfflineDatabaseOpen,
    private readonly databaseKey: Uint8Array,
    private readonly databaseName: string = OFFLINE_DATABASE_NAME,
  ) {}

  initialize(
    reportMigrationFailure?: OfflineMigrationFailureReporter,
  ): Promise<OfflineLocalStoreResult> {
    return this.serialized(async () => {
      if (this.connection !== null) return { status: 'ready' };
      // Reopening rechecks physical integrity and the owner; an old identity mismatch is not corruption.
      this.protectedReason = null;
      if (this.databaseKey.length !== 32) {
        return this.protect('wrong_key');
      }
      let database: OfflineDatabaseConnection;
      try {
        database = await this.openDatabase(this.databaseName);
        const keyHex = bytesToLowercaseHex(this.databaseKey);
        if (!lowercaseSha256Pattern.test(keyHex)) return this.protect('wrong_key');
        await database.execAsync(`PRAGMA key = "x'${keyHex}'"`);
        if (!await cipherAndDatabaseIntegrityPass(database)) {
          await database.closeAsync().catch(() => undefined);
          return this.protect('cipher_integrity_failed');
        }
        const version = await database.getFirstAsync<UserVersionRow>('PRAGMA user_version');
        if (
          version === null
          || !Number.isSafeInteger(version.user_version)
          || version.user_version < 0
        ) {
          await database.closeAsync().catch(() => undefined);
          return this.protect('corrupt_row');
        }
        if (version.user_version > OFFLINE_LOCAL_SCHEMA_VERSION_V12) {
          await database.closeAsync().catch(() => undefined);
          return this.protect('unknown_schema');
        }
        if (version.user_version < OFFLINE_LOCAL_SCHEMA_VERSION_V12) {
          try {
            // Parent-table replacement requires FK enforcement off before BEGIN, not inside it.
            // Validate the complete graph before committing and re-enable enforcement below.
            await database.execAsync('PRAGMA foreign_keys = OFF;');
            await database.withExclusiveTransactionAsync(async (transaction) => {
              if (version.user_version === 0) {
                await transaction.execAsync(OFFLINE_SCHEMA_V12);
              } else {
                if (version.user_version === 1) await transaction.execAsync(OFFLINE_SCHEMA_V1_TO_V2);
                if (version.user_version <= 2) await transaction.execAsync(OFFLINE_SCHEMA_V2_TO_V3);
                if (version.user_version <= OFFLINE_LOCAL_SCHEMA_VERSION_V3) await transaction.execAsync(OFFLINE_SCHEMA_V3_TO_V4);
                if (version.user_version <= OFFLINE_LOCAL_SCHEMA_VERSION_V4) await transaction.execAsync(OFFLINE_SCHEMA_V4_TO_V5);
                if (version.user_version <= OFFLINE_LOCAL_SCHEMA_VERSION_V5) await transaction.execAsync(OFFLINE_SCHEMA_V5_TO_V6);
                if (version.user_version <= OFFLINE_LOCAL_SCHEMA_VERSION_V6) await transaction.execAsync(OFFLINE_SCHEMA_V6_TO_V7);
                if (version.user_version <= OFFLINE_LOCAL_SCHEMA_VERSION_V7) await transaction.execAsync(OFFLINE_SCHEMA_V7_TO_V8);
              }
              if (version.user_version > 0 && version.user_version <= 8) await transaction.execAsync(OFFLINE_SCHEMA_V8_TO_V9);
              if (version.user_version > 0 && version.user_version < 10) await transaction.execAsync(OFFLINE_SCHEMA_V9_TO_V10);
              if (version.user_version > 0 && version.user_version < 11) await transaction.execAsync(OFFLINE_SCHEMA_V10_TO_V11);
              if (version.user_version > 0) await transaction.execAsync(OFFLINE_SCHEMA_V11_TO_V12);
              if ((await transaction.getAllAsync('PRAGMA foreign_key_check')).length !== 0) {
                throw new Error('Offline migration foreign key check failed');
              }
              await transaction.execAsync(`PRAGMA user_version = ${OFFLINE_LOCAL_SCHEMA_VERSION_V12}`);
            });
          } catch (error) {
            await database.closeAsync().catch(() => undefined);
            safelyReportMigrationFailure(reportMigrationFailure, error);
            return { status: 'migration_failed' };
          }
        }
        await database.execAsync('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
        await database.withExclusiveTransactionAsync(async (transaction) => {
          await transaction.runAsync(
            `UPDATE offline_event_queue
             SET queue_state = 'pending'
             WHERE queue_state = 'in_flight'`,
            [],
          );
          await transaction.runAsync(
            `UPDATE offline_legacy_queue
             SET queue_state = 'pending'
             WHERE queue_state = 'in_flight'`,
            [],
          );
        });
        this.connection = database;
        const validation = await this.validateDatabaseState();
        if (validation.status !== 'ready') {
          await database.closeAsync().catch(() => undefined);
          this.connection = null;
          return validation;
        }
        return { status: 'ready' };
      } catch {
        return this.protect('wrong_key');
      }
    });
  }

  readOwner(): Promise<OfflineDatabaseOwner | null> {
    return this.serialized(async () => {
      const row = await this.requireReady().getFirstAsync<OwnerRow>('SELECT * FROM offline_owner WHERE singleton_id = 1');
      return row === null ? null : {
        organizationId: row.organization_id, userId: row.user_id, membershipId: row.membership_id,
        installationBindingDigest: row.installation_binding_digest,
      };
    });
  }

  readBranding(owner: BrandOwner): Promise<CachedBranding | null> {
    return this.serialized(async () => {
      const row = await this.requireReady().getFirstAsync<{
        organization_name:string; light_accent:string; light_logo:string;
        dark_accent:string; dark_logo:string; etag:string | null;
      }>(`SELECT organization_name, light_accent, light_logo, dark_accent, dark_logo, etag
          FROM offline_branding WHERE organization_id=? AND user_id=? AND membership_id=?`,
        [owner.organizationId,owner.userId,owner.membershipId]);
      if (!row) return null;
      const light = brandingColor('light',row.light_accent), dark = brandingColor('dark',row.dark_accent);
      if ('error' in light || 'error' in dark) return null;
      return {organizationName:row.organization_name,etag:row.etag,branding:{
        light:{...light,accent:row.light_accent,logo:row.light_logo},
        dark:{...dark,accent:row.dark_accent,logo:row.dark_logo},
      }};
    });
  }

  saveBranding(owner: BrandOwner, value: CachedBranding): Promise<void> {
    return this.serialized(async () => {
      const {light,dark} = value.branding;
      await this.requireReady().runAsync(`INSERT OR REPLACE INTO offline_branding
        (singleton_id, organization_id, user_id, membership_id, organization_name,
         light_accent, light_logo, dark_accent, dark_logo, etag) VALUES (1,?,?,?,?,?,?,?,?,?)`,
        [owner.organizationId,owner.userId,owner.membershipId,value.organizationName,
         light.accent,light.logo,dark.accent,dark.logo,value.etag]);
    });
  }

  clearBranding(): Promise<void> {
    return this.serialized(async () => { await this.requireReady().runAsync('DELETE FROM offline_branding',[]); });
  }

  readConfirmedOwnTime(owner: OwnTimeOwner): Promise<ConfirmedOwnTime | null> {
    return this.serialized(async () => {
      const row = await this.requireReady().getFirstAsync<{confirmed_own_time_json:string|null}>(
        `SELECT confirmed_own_time_json FROM offline_owner WHERE singleton_id=1 AND organization_id=? AND user_id=? AND membership_id=? AND capture_invalidated=0`,
        [owner.organizationId,owner.userId,owner.membershipId]);
      if (!row?.confirmed_own_time_json) return null;
      const value:unknown=JSON.parse(row.confirmed_own_time_json);
      if (!validConfirmedOwnTime(value)) throw Error('Invalid confirmed own-time checkpoint');
      return value;
    });
  }

  saveConfirmedOwnTime(owner:OwnTimeOwner,value:ConfirmedOwnTime,current:()=>boolean=()=>true):Promise<boolean> {
    return this.serialized(async()=>{
      if(!current())return false;
      if(!validConfirmedOwnTime(value))throw Error('Invalid confirmed own-time checkpoint');
      // An already submitted but unacknowledged event may be present in a server read.
      // Never combine such a read with the queue a second time.
      const result=await this.requireReady().runAsync(`UPDATE offline_owner SET confirmed_own_time_json=?
        WHERE singleton_id=1 AND organization_id=? AND user_id=? AND membership_id=? AND capture_invalidated=0
        AND review_pending_sequence IS NULL
        AND NOT EXISTS (SELECT 1 FROM offline_restore_delivery)
        AND NOT EXISTS (SELECT 1 FROM offline_event_queue WHERE queue_state <> 'confirmed_awaiting_archive')
        AND NOT EXISTS (SELECT 1 FROM offline_deferred_capture)
        AND NOT EXISTS (SELECT 1 FROM offline_legacy_queue)`,
        [JSON.stringify(value),owner.organizationId,owner.userId,owner.membershipId]);
      return result.changes===1;
    });
  }

  clearConfirmedOwnTime():Promise<void> {
    return this.serialized(async()=>{await this.requireReady().runAsync('UPDATE offline_owner SET confirmed_own_time_json=NULL',[]);});
  }

  readOwnTimeEvidence():Promise<readonly {command:OfflineQueueHead['command'];displayName:string;afterBreak?:string}[]> {
    return this.serialized(async()=>{
      // A sequence for display only. Never assign one to a stored draft before its turn.
      const rows=await this.requireReady().getAllAsync<{command_json:string;display_name:string|null;after_break:string|null}>(`
        SELECT q.command_json,i.display_name,NULL AS after_break,q.device_sequence AS position
        FROM offline_event_queue q LEFT JOIN offline_lease_items i ON i.lease_id=q.lease_id AND i.item_id=q.lease_item_id
        WHERE q.queue_state IN ('pending','retry_wait','in_flight') AND q.work_event_id NOT IN (SELECT work_event_id FROM offline_restore_delivery)
        UNION ALL
        SELECT json_set(d.draft_json,'$.deviceSequence',o.next_device_sequence + row_number() OVER (ORDER BY d.position)),
          i.display_name,CASE WHEN d.conditional_stop THEN d.break_id END,
          o.next_device_sequence + row_number() OVER (ORDER BY d.position)
        FROM offline_deferred_capture d CROSS JOIN offline_owner o
        LEFT JOIN offline_lease_items i ON i.lease_id=json_extract(d.draft_json,'$.leaseId')
          AND i.item_id=json_extract(d.draft_json,'$.leaseItemId')
        ORDER BY position`);
      return rows.map(row=>{const command=parseOfflineCommand(row.command_json);if(!command)throw Error('Invalid own-time evidence');
        return {command,displayName:row.display_name??'Arbeitsziel',afterBreak:row.after_break??undefined};});
    });
  }

  canReleaseOwner(owner: OfflineDatabaseOwner): Promise<boolean> {
    return this.serialized(async () => {
      const db = this.requireReady();
      if (!await cipherAndDatabaseIntegrityPass(db)) throw new Error('Offline database protected');
      if ((await this.validateDatabaseState()).status !== 'ready') return false;
      const existing = await db.getFirstAsync<OwnerRow>('SELECT * FROM offline_owner WHERE singleton_id = 1');
      if (existing === null || !sameOwner(existing, owner) || existing.review_pending_sequence !== null) return false;
      const row = await db.getFirstAsync<{ empty: number }>(`SELECT (
        NOT EXISTS (SELECT 1 FROM offline_event_queue)
        AND NOT EXISTS (SELECT 1 FROM offline_deferred_capture)
        AND NOT EXISTS (SELECT 1 FROM offline_legacy_queue)
        AND NOT EXISTS (SELECT 1 FROM offline_restore_delivery)
        AND NOT EXISTS (SELECT 1 FROM offline_protected_quarantine q WHERE NOT EXISTS (SELECT 1 FROM offline_quarantine_reports r WHERE r.work_event_id=q.quarantine_id)
          AND q.quarantine_id NOT IN (SELECT work_event_id FROM offline_transferred_quarantine))
      ) AS empty`);
      return row?.empty === 1;
    });
  }

  bindOwner(owner: OfflineDatabaseOwner, workModeEnabled?: boolean): Promise<OfflineLocalStoreResult> {
    return this.serialized(async () => {
      const database = this.requireReady();
      if (!validOwner(owner)) return this.protect('corrupt_row');
      let result: OfflineLocalStoreResult = { status: 'ready' };
      await database.withExclusiveTransactionAsync(async (transaction) => {
        const existing = await transaction.getFirstAsync<OwnerRow>(
          'SELECT * FROM offline_owner WHERE singleton_id = 1',
        );
        if (existing === null) {
          const evidence = await transaction.getFirstAsync<{ count: number }>(`SELECT (
            (SELECT count(*) FROM offline_event_queue)
            + (SELECT count(*) FROM offline_legacy_queue)
            + (SELECT count(*) FROM offline_deferred_capture)
            + (SELECT count(*) FROM offline_protected_quarantine)
          ) AS count`);
          // A current login cannot establish the provenance of pre-existing evidence.
          if (evidence?.count !== 0) {
            result = this.protect('corrupt_row');
            return;
          }
          await transaction.runAsync(
            `INSERT INTO offline_owner (
               singleton_id, organization_id, user_id, membership_id,
               installation_binding_digest, installation_id, identity_binding_id, work_mode_enabled,
               next_device_sequence, review_pending_sequence, capture_invalidated
             ) VALUES (1, ?, ?, ?, ?, NULL, NULL, ?, 0, NULL, 0)`,
            [
              owner.organizationId,
              owner.userId,
              owner.membershipId,
              owner.installationBindingDigest, Number(workModeEnabled === true),
            ],
          );
          return;
        }
        if (!sameOwner(existing, owner)) {
          result = this.protect('identity_mismatch');
        } else if (workModeEnabled !== undefined) {
          await transaction.runAsync('UPDATE offline_owner SET work_mode_enabled=? WHERE singleton_id=1', [Number(workModeEnabled)]);
        }
      });
      return result;
    });
  }

  activateLease(activation: OfflineLeaseActivation): Promise<OfflineLocalStoreResult> {
    return this.serialized(async () => {
      const database = this.requireReady();
      const { page } = activation;
      if (!validLeaseActivation(activation)) return this.protect('corrupt_row');
      if (
        page.items.length > OFFLINE_LEASE_ACTIVATION_MAXIMUM_ITEMS
        || page.serializedBytes > OFFLINE_LEASE_ACTIVATION_MAXIMUM_BYTES
        || page.items.length !== page.itemCount
        || page.nextCursor !== null
        || utf8ByteLength(JSON.stringify(page.items)) !== page.serializedBytes
        || !manifestMatches(page.items, page.manifestDigest)
      ) {
        return { status: 'full' };
      }
      let result: OfflineLocalStoreResult = { status: 'ready' };
      await database.withExclusiveTransactionAsync(async (transaction) => {
        const owner = await transaction.getFirstAsync<OwnerRow>(
          'SELECT * FROM offline_owner WHERE singleton_id = 1',
        );
        if (
          owner === null
          || owner.organization_id !== page.organizationId
          || owner.user_id !== page.userId
          || owner.membership_id !== page.membershipId
          || (
            owner.installation_id !== null
            && owner.installation_id !== page.installationId
            && owner.restore_rebind_pending !== 1
          )
          || (
            owner.identity_binding_id !== null
            && owner.identity_binding_id !== page.identityBindingId
          )
        ) {
          result = this.protect('identity_mismatch');
          return;
        }
        const existing = await transaction.getFirstAsync<LeaseGenerationRow>(
          `SELECT lease_id, installation_id, identity_binding_id, organization_id, user_id,
                  membership_id, membership_row_version, membership_role, issued_at, expires_at,
                  configuration_revision, item_count, serialized_bytes, manifest_digest,
                  generation_state, lease_schema_version, manifest_version
           FROM offline_lease_generations
           WHERE lease_id = ?`,
          [page.leaseId],
        );
        if (existing !== null) {
          if (
            existing.generation_state === 'active'
            && sameLeaseGeneration(existing, page)
          ) {
            result = { status: 'ready' };
            return;
          }
          result = this.protect('corrupt_row');
          return;
        }
        await transaction.runAsync(
          `UPDATE offline_owner
           SET installation_id = ?, identity_binding_id = ?, capture_invalidated = 0, restore_rebind_pending=0
           WHERE singleton_id = 1`,
          [page.installationId, page.identityBindingId],
        );
        await transaction.runAsync(
          `INSERT INTO offline_lease_generations (
             lease_id, installation_id, identity_binding_id, organization_id, user_id,
             membership_id, membership_row_version, membership_role, issued_at, expires_at,
             configuration_revision, item_count, serialized_bytes, manifest_digest,
             activation_boot_marker, activation_monotonic_milliseconds, generation_state,
             lease_schema_version, manifest_version
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'assembling', ?, ?)`,
          [
            page.leaseId,
            page.installationId,
            page.identityBindingId,
            page.organizationId,
            page.userId,
            page.membershipId,
            page.membershipRowVersion,
            page.role,
            page.issuedAt,
            page.expiresAt,
            page.configurationRevision,
            page.itemCount,
            page.serializedBytes,
            page.manifestDigest,
            activation.activationBootMarker,
            activation.activationMonotonicMilliseconds,
            localLeaseVersion(page),
            localLeaseVersion(page),
          ],
        );
        for (const item of page.items) {
          const version2Item = 'itemType' in item;
          await transaction.runAsync(
            `INSERT INTO offline_lease_items (
               lease_id, item_id, item_type, lookup_value, assignment_id, nfc_tag_id,
               subject_type, target_type, target_id, display_name, assignment_row_version,
               target_row_version
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              page.leaseId,
              item.itemId,
              version2Item ? item.itemType : 'nfc_assignment',
              'lookup' in item ? item.lookup : null,
              'assignmentId' in item ? item.assignmentId : null,
              'nfcTagId' in item ? item.nfcTagId : null,
              'subjectType' in item ? item.subjectType : 'work',
              'targetType' in item ? item.targetType : null,
              'targetId' in item ? item.targetId : null,
              item.displayName,
              'assignmentRowVersion' in item ? item.assignmentRowVersion : null,
              'targetRowVersion' in item ? item.targetRowVersion : null,
            ],
          );
        }
        const assembled = await transaction.getFirstAsync<{
          readonly item_count: number;
        }>(
          `SELECT count(*) AS item_count
           FROM offline_lease_items
           WHERE lease_id = ?`,
          [page.leaseId],
        );
        if (assembled?.item_count !== page.itemCount) {
          throw new Error('Offline lease generation is incomplete');
        }
        await transaction.runAsync(
          `UPDATE offline_lease_generations
           SET generation_state = 'retired'
           WHERE generation_state = 'active'`,
          [],
        );
        const activated = await transaction.runAsync(
          `UPDATE offline_lease_generations
           SET generation_state = 'active'
           WHERE lease_id = ? AND generation_state = 'assembling'`,
          [page.leaseId],
        );
        if (activated.changes !== 1) throw new Error('Offline lease activation failed');
      });
      return result;
    });
  }

  readActiveCaptureContext(): Promise<ActiveOfflineCaptureContext | null> {
    return this.serialized(async () => {
      const row = await this.requireReady().getFirstAsync<ActiveLeaseContextRow>(
        `SELECT owner.organization_id, owner.user_id, owner.membership_id, owner.work_mode_enabled,
                generation.membership_role, generation.lease_id, generation.installation_id,
                generation.identity_binding_id, generation.issued_at, generation.expires_at,
                generation.activation_boot_marker,
                generation.activation_monotonic_milliseconds
         FROM offline_owner AS owner
         JOIN offline_lease_generations AS generation
           ON generation.organization_id = owner.organization_id
          AND generation.user_id = owner.user_id
          AND generation.membership_id = owner.membership_id
         WHERE owner.singleton_id = 1
           AND owner.capture_invalidated = 0
           AND generation.generation_state = 'active'`,
      );
      if (row === null) return null;
      const context: ActiveOfflineCaptureContext = {
        ...(row.work_mode_enabled === 1 ? {workModeEnabled: true} : {}),
        organizationId: row.organization_id,
        userId: row.user_id,
        membershipId: row.membership_id,
        role: row.membership_role,
        leaseId: row.lease_id,
        installationId: row.installation_id,
        identityBindingId: row.identity_binding_id,
        issuedAt: row.issued_at,
        expiresAt: row.expires_at,
        activationBootMarker: row.activation_boot_marker,
        activationMonotonicMilliseconds: row.activation_monotonic_milliseconds,
      };
      return validActiveCaptureContext(context) ? Object.freeze(context) : null;
    });
  }

  lookupActiveItem(lookup: string | import('../nfc/SunLink').ResolvedCard): Promise<ActiveOfflineLeaseItem | null> {
    return this.serialized(async () => {
      const database = this.requireReady();
      if (typeof lookup === 'string' && !lowercaseSha256Pattern.test(lookup)) return null;
      const selection = typeof lookup === 'string' ? 'item.lookup_value = ?'
        // A fresh scan and an older lease can disagree about masking. Only
        // the same work card may bridge that change. Use the lease for evidence.
        : `item.assignment_id = ? AND item.nfc_tag_id = ?
           AND (item.target_id IS ? OR (item.subject_type = 'work' AND ? IS NOT NULL
             AND (item.target_id = item.assignment_id OR ? = item.assignment_id)))`;
      const row = await database.getFirstAsync<LeaseLookupRow>(
        `SELECT generation.lease_id, item.item_id, item.assignment_id, item.nfc_tag_id,
                item.subject_type, item.target_type, item.target_id, item.display_name,
                generation.issued_at,
                generation.expires_at, generation.activation_boot_marker,
                generation.activation_monotonic_milliseconds
         FROM offline_lease_generations AS generation
         JOIN offline_lease_items AS item ON item.lease_id = generation.lease_id
         JOIN offline_owner AS owner ON owner.singleton_id = 1
         WHERE generation.generation_state = 'active'
           AND owner.capture_invalidated = 0
           AND item.item_type = 'nfc_assignment'
           AND ${selection}`,
        typeof lookup === 'string' ? [lookup] : [lookup.assignmentId, lookup.nfcTagId, lookup.customerId, lookup.customerId, lookup.customerId],
      );
      if (row === null) return null;
      const common = {
        itemType: 'nfc_assignment' as const,
        leaseId: row.lease_id,
        leaseItemId: row.item_id,
        assignmentId: row.assignment_id,
        nfcTagId: row.nfc_tag_id,
        displayName: row.display_name,
        issuedAt: row.issued_at,
        expiresAt: row.expires_at,
        activationBootMarker: row.activation_boot_marker,
        activationMonotonicMilliseconds: row.activation_monotonic_milliseconds,
      };
      return row.subject_type === 'break'
        ? Object.freeze({ ...common, subjectType: 'break' as const,
            displayName: 'Pause' as const })
        : row.target_type === 'customer' && row.target_id !== null
          ? Object.freeze({ ...common, subjectType: 'work' as const,
              targetType: row.target_type, targetId: row.target_id })
          : null;
    });
  }

  lookupActiveManualBreak(): Promise<ActiveOfflineLeaseItem | null> {
    return this.serialized(async () => {
      const row = await this.requireReady().getFirstAsync<BreakLeaseRow>(
        `SELECT generation.lease_id, item.item_id, item.display_name,
                generation.issued_at, generation.expires_at,
                generation.activation_boot_marker,
                generation.activation_monotonic_milliseconds
         FROM offline_lease_generations AS generation
         JOIN offline_lease_items AS item ON item.lease_id = generation.lease_id
         JOIN offline_owner AS owner ON owner.singleton_id = 1
         WHERE generation.generation_state = 'active'
           AND owner.capture_invalidated = 0
           AND item.item_type = 'manual_break' AND item.subject_type = 'break'`,
      );
      return row === null ? null : Object.freeze({ itemType: 'manual_break' as const,
        subjectType: 'break' as const, leaseId: row.lease_id, leaseItemId: row.item_id,
        displayName: 'Pause' as const, issuedAt: row.issued_at, expiresAt: row.expires_at,
        activationBootMarker: row.activation_boot_marker,
        activationMonotonicMilliseconds: row.activation_monotonic_milliseconds });
    });
  }

  lookupActiveManualTarget(
    targetType: 'customer' | 'project' | 'general_work',
    targetId: string,
  ): Promise<ActiveOfflineLeaseItem | null> {
    return this.serialized(async () => {
      if (!isCanonicalOfflineUuid(targetId)) return null;
      const row = await this.requireReady().getFirstAsync<ManualLeaseTargetRow>(
        `SELECT generation.lease_id, item.item_id, item.target_type, item.target_id,
                item.display_name, generation.issued_at, generation.expires_at,
                generation.activation_boot_marker,
                generation.activation_monotonic_milliseconds
         FROM offline_lease_generations AS generation
         JOIN offline_lease_items AS item ON item.lease_id = generation.lease_id
         JOIN offline_owner AS owner ON owner.singleton_id = 1
         WHERE generation.generation_state = 'active'
           AND owner.capture_invalidated = 0
           AND item.item_type = 'manual_target'
           AND item.target_type = ?
           AND item.target_id = ?`,
        [targetType, targetId],
      );
      return row === null ? null : Object.freeze({
        itemType: 'manual_target' as const,
        leaseId: row.lease_id,
        leaseItemId: row.item_id,
        targetType: row.target_type,
        targetId: row.target_id,
        displayName: row.display_name,
        issuedAt: row.issued_at,
        expiresAt: row.expires_at,
        activationBootMarker: row.activation_boot_marker,
        activationMonotonicMilliseconds: row.activation_monotonic_milliseconds,
      });
    });
  }

  listActiveManualTargets(leaseId: string): Promise<readonly SafeWorkTarget[]> {
    return this.serialized(async () => {
      if (!isCanonicalOfflineUuid(leaseId)) return Object.freeze([]);
      const rows = await this.requireReady().getAllAsync<ManualLeaseTargetRow>(
        `SELECT generation.lease_id, item.item_id, item.target_type, item.target_id,
                item.display_name, generation.issued_at, generation.expires_at,
                generation.activation_boot_marker,
                generation.activation_monotonic_milliseconds
         FROM offline_lease_generations AS generation
         JOIN offline_lease_items AS item ON item.lease_id = generation.lease_id
         JOIN offline_owner AS owner
           ON owner.singleton_id = 1
          AND owner.organization_id = generation.organization_id
          AND owner.user_id = generation.user_id
          AND owner.membership_id = generation.membership_id
         WHERE generation.generation_state = 'active'
           AND generation.lease_schema_version = 2
           AND generation.lease_id = ?
           AND owner.capture_invalidated = 0
           AND item.item_type = 'manual_target'
         ORDER BY item.target_type, item.display_name, item.target_id`,
        [leaseId],
      );
      const identities = new Set<string>();
      const targets: SafeWorkTarget[] = [];
      for (const row of rows) {
        const identity = `${row.target_type}\u001f${row.target_id}`;
        if (
          row.lease_id !== leaseId
          || !isCanonicalOfflineUuid(row.target_id)
          || row.display_name.length === 0
          || identities.has(identity)
        ) return Object.freeze([]);
        identities.add(identity);
        targets.push(Object.freeze({
          targetType: row.target_type,
          targetId: row.target_id,
          displayName: row.display_name,
        }));
      }
      return Object.freeze(targets);
    });
  }

  appendEvent(draft: OfflineLifecycleEventDraft, stop?: {
    readonly target: Pick<SafeWorkTarget, 'targetType' | 'targetId'>;
    readonly id: string;
    readonly receiptId: string;
  }, stillAuthorized?: () => boolean): Promise<
    | {
        readonly status: 'ready';
        readonly command: StoredOfflineCommand;
      }
    | OfflineLocalStoreResult
  > {
    return this.serialized(async () => {
      const database = this.requireReady();
      const revoked = new Error('Reader authorization expired');
      let output:
        | {
            readonly status: 'ready';
            readonly command: StoredOfflineCommand;
          }
        | OfflineLocalStoreResult = { status: 'unavailable' };
      await database.withExclusiveTransactionAsync(async (transaction) => {
        const summary = await transaction.getFirstAsync<QueueSummaryRow>(
          `SELECT (SELECT break_id FROM offline_deferred_capture ORDER BY position DESC LIMIT 1) AS waiting_for,
           (SELECT count(*) FROM offline_deferred_capture) AS deferred_count, (
             (SELECT count(*) FROM offline_event_queue)
             + (SELECT count(*) FROM offline_deferred_capture)
             + (SELECT count(*) FROM offline_legacy_queue)
             + (SELECT count(*) FROM offline_protected_quarantine)
           ) AS event_count,
           (
             COALESCE((SELECT sum(serialized_bytes) FROM offline_deferred_capture), 0)
             + COALESCE((SELECT sum(serialized_bytes) FROM offline_event_queue), 0)
             + COALESCE((SELECT sum(serialized_bytes) FROM offline_legacy_queue), 0)
             + COALESCE((
               SELECT sum(length(CAST(evidence_json AS BLOB)))
               FROM offline_protected_quarantine
             ), 0)
           ) AS total_bytes`,
        );
        if (
          summary === null
          || summary.event_count + (stop ? 2 : 1) > OFFLINE_QUEUE_MAXIMUM_EVENTS
        ) {
          output = { status: 'full' };
          return;
        }
        const owner = await transaction.getFirstAsync<OwnerRow>(
          'SELECT * FROM offline_owner WHERE singleton_id = 1',
        );
        if (
          owner === null
          || owner.capture_invalidated !== 0
          || owner.organization_id !== draft.organizationId
          || owner.membership_id !== draft.expectedMembershipId
          || owner.installation_id === null
        ) {
          output = this.protect('identity_mismatch');
          return;
        }
        const isModern = draft.provenanceVersion !== 1;
        const trigger = isModern ? draft.workEvent.trigger : null;
        const breakEvent = draft.provenanceVersion === 3
          && draft.workEvent.subject.type === 'break';
        const target = 'target' in draft.workEvent ? draft.workEvent.target : null;
        const leaseBinding = await transaction.getFirstAsync<{ readonly item_id: string }>(
          `SELECT item.item_id
           FROM offline_lease_generations AS generation
           JOIN offline_lease_items AS item
             ON item.lease_id = generation.lease_id
           WHERE generation.generation_state = 'active'
             AND generation.lease_id = ?
             AND generation.organization_id = ?
             AND generation.membership_id = ?
             AND generation.installation_id = ?
             AND item.item_id = ?
             AND item.subject_type = ?
             AND item.target_type IS ?
             AND item.target_id IS ?
             AND (
               (? = 1 AND item.item_type = 'nfc_assignment'
                 AND item.assignment_id = ? AND item.nfc_tag_id = ?)
               OR
               (? = 1 AND item.item_type = ?
                 AND item.assignment_id IS NULL AND item.nfc_tag_id IS NULL)
             )`,
          [
            draft.leaseId,
            draft.organizationId,
            draft.expectedMembershipId,
            owner.installation_id,
            draft.leaseItemId,
            breakEvent ? 'break' : 'work',
            target?.targetType ?? null,
            target?.targetId ?? null,
            !isModern || trigger?.type === 'nfc' ? 1 : 0,
            isModern
              ? trigger?.type === 'nfc' ? trigger.assignmentId : null
              : draft.workEvent.assignmentId,
            isModern
              ? trigger?.type === 'nfc' ? trigger.nfcTagId : null
              : draft.workEvent.nfcTagId,
            isModern && trigger?.type === 'manual' ? 1 : 0,
            breakEvent ? 'manual_break' : 'manual_target',
          ],
        );
        if (leaseBinding?.item_id !== draft.leaseItemId) {
          output = this.protect('identity_mismatch');
          return;
        }
        // Use the largest possible sequence to budget the final serialized bytes.
        const sequence = owner.next_device_sequence + summary.deferred_count + 1;
        if (!Number.isSafeInteger(sequence) || sequence < 1) {
          output = this.protect('impossible_sequence');
          return;
        }
        const command = freezeOfflineCommand({ ...draft, deviceSequence: sequence });
        if (!validOfflineCommand(command)) {
          output = this.protect('corrupt_row');
          return;
        }
        const serializedBytes = commandBytes(command);
        let stopDraft: OfflineLifecycleEventDraft | undefined;
        let stopBytes = 0;
        if (stop) {
          const item = await transaction.getFirstAsync<{item_id: string}>(`
            SELECT item_id FROM offline_lease_items
            WHERE lease_id=? AND item_type='manual_target' AND target_type=? AND target_id=?`,
            [draft.leaseId,stop.target.targetType,stop.target.targetId]);
          if (!breakEvent || trigger?.type !== 'manual' || !item) return;
          stopDraft = {
            ...draft, provenanceVersion: 3, leaseItemId: item.item_id,
            workEvent: { id: stop.id, subject: {type:'work'}, trigger: {type:'manual'},
              target: {targetType:stop.target.targetType,targetId:stop.target.targetId},
              occurredAt: draft.workEvent.occurredAt },
            receipt: {id:stop.receiptId,attemptNumber:1},
          };
          const candidate = {...stopDraft,deviceSequence:sequence + 1};
          const identifiers = [draft.workEvent.id,draft.receipt.id,stop.id,stop.receiptId];
          if (!validOfflineCommand(candidate) || new Set(identifiers).size !== identifiers.length) return;
          stopBytes = commandBytes(candidate);
        }
        if (
          Math.max(serializedBytes,stopBytes) > OFFLINE_QUEUE_MAXIMUM_EVENT_BYTES
          || summary.total_bytes + serializedBytes + stopBytes > OFFLINE_QUEUE_MAXIMUM_TOTAL_BYTES
        ) {
          output = { status: 'full' };
          return;
        }
        const defer = (id: string, conditional: boolean, value: OfflineLifecycleEventDraft, bytes: number) =>
          transaction.runAsync(`INSERT INTO offline_deferred_capture
            (break_id,conditional_stop,draft_json,serialized_bytes) VALUES (?,?,?,?)`,
            [id,Number(conditional),JSON.stringify(value),bytes]);
        if (summary.waiting_for) await defer(summary.waiting_for,false,draft,serializedBytes);
        else await this.insertCommand(transaction,command);
        if (stopDraft) await defer(command.workEvent.id,true,stopDraft,stopBytes);
        // Sign-out can start during any of the asynchronous SQLite operations.
        // Roll back both the event and its device sequence before committing.
        if (stillAuthorized && !stillAuthorized()) throw revoked;
        // A deferred draft has no transport identity until the break is settled.
        output = summary.waiting_for ? { status:'ready' } : { status:'ready', command };
      }).catch(error => {
        if (error !== revoked) throw error;
      });
      return output;
    });
  }

  private async insertCommand(transaction: OfflineDatabaseConnection, command: StoredOfflineCommand) {
    const sequence = command.deviceSequence;
    const serialized = JSON.stringify(command);
    const serializedBytes = new TextEncoder().encode(serialized).length;
    const inserted = await transaction.runAsync(
      `INSERT INTO offline_event_queue (
         device_sequence, work_event_id, receipt_id, lease_id, lease_item_id,
         command_json, serialized_bytes, queue_state, attempt_count, next_attempt_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, NULL)`,
      [
        sequence,
        command.workEvent.id,
        command.receipt.id,
        command.leaseId,
        command.leaseItemId,
        serialized,
        serializedBytes,
      ],
    );
    const advanced = await transaction.runAsync(
      `UPDATE offline_owner
       SET next_device_sequence = ?
       WHERE singleton_id = 1 AND next_device_sequence = ?
         AND organization_id = ? AND membership_id = ?`,
      [sequence, sequence - 1, command.organizationId, command.expectedMembershipId],
    );
    if (inserted.changes !== 1 || advanced.changes !== 1) {
      throw new Error('Offline queue sequence allocation failed');
    }
  }

  private async settleBreak(tx: OfflineDatabaseConnection, identity: OfflineDurableResultIdentity, confirmed: boolean) {
    const rows = await tx.getAllAsync<{conditional_stop:number;draft_json:string}>(`
      SELECT conditional_stop,draft_json FROM offline_deferred_capture WHERE break_id=? ORDER BY position`,
      [identity.workEventId]);
    let sequence = identity.deviceSequence;
    for (const row of rows) {
      if (row.conditional_stop && !confirmed) continue;
      const command = {...JSON.parse(row.draft_json),deviceSequence:++sequence};
      if (!validOfflineCommand(command)) throw Error('Invalid deferred capture');
      await this.insertCommand(tx,command);
    }
    await tx.runAsync('DELETE FROM offline_deferred_capture WHERE break_id=?',[identity.workEventId]);
  }

  importLegacyReplayable(
    submission: LifecycleEventSubmission,
  ): Promise<OfflineLocalStoreResult> {
    return this.serialized(async () => {
      const database = this.requireReady();
      if (!validLegacySubmission(submission)) return this.protect('corrupt_row');
      const serialized = JSON.stringify(submission);
      const serializedBytes = utf8ByteLength(serialized);
      if (serializedBytes > OFFLINE_QUEUE_MAXIMUM_EVENT_BYTES) {
        return { status: 'full' };
      }
      let result: OfflineLocalStoreResult = { status: 'ready' };
      await database.withExclusiveTransactionAsync(async (transaction) => {
        const existing = await transaction.getFirstAsync<ExistingLegacyRow>(
          `SELECT work_event_id, receipt_id, submission_json
           FROM offline_legacy_queue
           WHERE work_event_id = ? OR receipt_id = ?`,
          [submission.command.workEvent.id, submission.command.receipt.id],
        );
        if (existing !== null) {
          if (
            existing.work_event_id !== submission.command.workEvent.id
            || existing.receipt_id !== submission.command.receipt.id
            || existing.submission_json !== serialized
          ) {
            result = this.protect('corrupt_row');
          }
          return;
        }
        const summary = await transaction.getFirstAsync<{
          readonly event_count: number;
          readonly total_bytes: number;
        }>(
          `SELECT (
             (SELECT count(*) FROM offline_event_queue)
             + (SELECT count(*) FROM offline_legacy_queue)
             + (SELECT count(*) FROM offline_deferred_capture)
           ) AS event_count,
           (
             COALESCE((SELECT sum(serialized_bytes) FROM offline_event_queue), 0)
             + COALESCE((SELECT sum(serialized_bytes) FROM offline_legacy_queue), 0)
             + COALESCE((SELECT sum(serialized_bytes) FROM offline_deferred_capture), 0)
           ) AS total_bytes`,
        );
        if (
          summary === null
          || summary.event_count >= OFFLINE_QUEUE_MAXIMUM_EVENTS
          || summary.total_bytes + serializedBytes > OFFLINE_QUEUE_MAXIMUM_TOTAL_BYTES
        ) {
          result = { status: 'full' };
          return;
        }
        const inserted = await transaction.runAsync(
          `INSERT INTO offline_legacy_queue (
             work_event_id, receipt_id, submission_json, serialized_bytes,
             queue_state, attempt_count, next_attempt_at
           ) VALUES (?, ?, ?, ?, 'pending', 0, NULL)`,
          [
            submission.command.workEvent.id,
            submission.command.receipt.id,
            serialized,
            serializedBytes,
          ],
        );
        if (inserted.changes !== 1) throw new Error('Legacy evidence import failed');
      });
      return result;
    });
  }

  verifyLegacyReplayable(submission: LifecycleEventSubmission): Promise<boolean> {
    return this.serialized(async () => {
      if (!validLegacySubmission(submission)) return false;
      const existing = await this.requireReady().getFirstAsync<ExistingLegacyRow>(
        `SELECT work_event_id, receipt_id, submission_json
         FROM offline_legacy_queue
         WHERE work_event_id = ? AND receipt_id = ?`,
        [submission.command.workEvent.id, submission.command.receipt.id],
      );
      return existing !== null
        && existing.submission_json === JSON.stringify(submission);
    });
  }

  importProtectedLegacy(
    quarantineId: string,
    evidenceJson: string,
    createdAt: string,
  ): Promise<OfflineLocalStoreResult> {
    return this.serialized(async () => {
      const database = this.requireReady();
      if (
        !isCanonicalOfflineUuid(quarantineId)
        || !isOfflineIsoTimestamp(createdAt)
        || utf8ByteLength(evidenceJson) < 1
        || utf8ByteLength(evidenceJson) > OFFLINE_QUEUE_MAXIMUM_EVENT_BYTES
      ) return this.protect('corrupt_row');
      let result: OfflineLocalStoreResult = { status: 'ready' };
      await database.withExclusiveTransactionAsync(async (transaction) => {
        const existing = await transaction.getFirstAsync<QuarantineRow>(
          `SELECT quarantine_id, reason, evidence_json
           FROM offline_protected_quarantine
           WHERE quarantine_id = ?`,
          [quarantineId],
        );
        if (existing !== null) {
          if (
            existing.reason !== 'legacy_membership_unknown'
            || existing.evidence_json !== evidenceJson
          ) result = this.protect('corrupt_row');
          return;
        }
        const inserted = await transaction.runAsync(
          `INSERT INTO offline_protected_quarantine (
             quarantine_id, reason, evidence_json, created_at
           ) VALUES (?, 'legacy_membership_unknown', ?, ?)`,
          [quarantineId, evidenceJson, createdAt],
        );
        if (inserted.changes !== 1) throw new Error('Protected legacy import failed');
      });
      return result;
    });
  }

  verifyProtectedLegacy(quarantineId: string, evidenceJson: string): Promise<boolean> {
    return this.serialized(async () => {
      const existing = await this.requireReady().getFirstAsync<QuarantineRow>(
        `SELECT quarantine_id, reason, evidence_json
         FROM offline_protected_quarantine
         WHERE quarantine_id = ?`,
        [quarantineId],
      );
      return existing !== null
        && existing.reason === 'legacy_membership_unknown'
        && existing.evidence_json === evidenceJson;
    });
  }

  hasProtectedLegacy(): Promise<boolean> {
    return this.serialized(async () => {
      const row = await this.requireReady().getFirstAsync<{ readonly count: number }>(
        "SELECT count(*) AS count FROM offline_protected_quarantine WHERE reason = 'legacy_membership_unknown'",
      );
      if (row === null || !Number.isSafeInteger(row.count) || row.count < 0) {
        throw new Error('Protected legacy count is invalid');
      }
      return row.count > 0;
    });
  }

  quarantineHead(identity: OfflineDurableResultIdentity, reason: string): Promise<boolean> {
    return this.serialized(async () => {
      const db = this.requireReady();
      if (!isQuarantinableFailureReason(reason)) throw new Error('Invalid quarantine reason');
      let quarantined = false;
      await db.withExclusiveTransactionAsync(async tx => {
        const row = await tx.getFirstAsync<{command_json:string}>(`SELECT command_json FROM offline_event_queue
          WHERE device_sequence = ? AND work_event_id = ? AND receipt_id = ? AND queue_state = 'in_flight'`,
          [identity.deviceSequence,identity.workEventId,identity.receiptId]);
        if (row === null || parseOfflineCommand(row.command_json) === null) throw new Error('Quarantine identity mismatch');
        // The check and insert share the transaction: another rejection must never grow
        // the unresolved transmission quarantine, including across scheduler instances.
        const existing = await tx.getFirstAsync("SELECT quarantine_id FROM offline_protected_quarantine WHERE reason <> 'legacy_membership_unknown' AND NOT EXISTS (SELECT 1 FROM offline_quarantine_reports r WHERE r.work_event_id=quarantine_id) AND quarantine_id NOT IN (SELECT work_event_id FROM offline_transferred_quarantine) LIMIT 1");
        if (existing !== null) return;
        const command = parseOfflineCommand(row.command_json)!;
        await tx.runAsync(`INSERT INTO offline_protected_quarantine (quarantine_id, reason, evidence_json, created_at) VALUES (?, ?, ?, ?)`,
          [identity.workEventId,reason,row.command_json,command.workEvent.occurredAt]);
        const deleted = await tx.runAsync('DELETE FROM offline_event_queue WHERE device_sequence = ? AND work_event_id = ? AND receipt_id = ?',
          [identity.deviceSequence,identity.workEventId,identity.receiptId]);
        if (deleted.changes !== 1) throw new Error('Quarantine transfer failed');
        await this.settleBreak(tx,identity,false);
        quarantined = true;
      });
      return quarantined;
    });
  }

  readUntransferredCaptures(): Promise<readonly UntransferredCapture[]> {
    return this.serialized(async () => {
      const db = this.requireReady();
      const rows = await db.getAllAsync<QuarantineRow>("SELECT quarantine_id, reason, evidence_json FROM offline_protected_quarantine WHERE reason <> 'legacy_membership_unknown' AND quarantine_id NOT IN (SELECT work_event_id FROM offline_transferred_quarantine)");
      const result: UntransferredCapture[] = [];
      for (const row of rows) {
        const command = parseOfflineCommand(row.evidence_json);
        if (command === null || !isTransferFailureReason(row.reason)) throw new Error('Invalid quarantined evidence');
        const item = await db.getFirstAsync<{display_name:string}>('SELECT display_name FROM offline_lease_items WHERE lease_id = ? AND item_id = ?', [command.leaseId,command.leaseItemId]);
        result.push(Object.freeze({workEventId:row.quarantine_id,occurredAt:command.workEvent.occurredAt,displayName:item?.display_name ?? 'Arbeitsziel',reason:row.reason,...((await db.getFirstAsync('SELECT 1 FROM offline_quarantine_reports WHERE work_event_id=?',[row.quarantine_id])) ? {reported:true} : {})}));
      }
      return Object.freeze(result);
    });
  }

  readQuarantineReport(): Promise<OfflineSequenceSkipCommand | null> {
    return this.serialized(async () => {
      const row = await this.requireReady().getFirstAsync<QuarantineRow>(`SELECT quarantine_id,reason,evidence_json
        FROM offline_protected_quarantine q WHERE reason<>'legacy_membership_unknown'
        AND NOT EXISTS(SELECT 1 FROM offline_quarantine_reports r WHERE r.work_event_id=q.quarantine_id) AND q.quarantine_id NOT IN (SELECT work_event_id FROM offline_transferred_quarantine) LIMIT 1`);
      if (!row) return null;
      const c=parseOfflineCommand(row.evidence_json);
      if (!c || !isQuarantinableFailureReason(row.reason)) throw new Error('Invalid quarantine');
      return {organizationId:c.organizationId,expectedMembershipId:c.expectedMembershipId,
        installationBinding:c.installationBinding,leaseId:c.leaseId,leaseItemId:c.leaseItemId,
        deviceSequence:c.deviceSequence,workEventId:c.workEvent.id,receiptId:c.receipt.id,
        occurredAt:c.workEvent.occurredAt,reason:row.reason,
        evidenceSha256:mobileSha256Hex(new TextEncoder().encode(row.evidence_json))};
    });
  }

  confirmQuarantineReport(report: OfflineSequenceSkipCommand): Promise<void> {
    return this.serialized(async () => {
      const db=this.requireReady();
      const row=await db.getFirstAsync<QuarantineRow>('SELECT quarantine_id,reason,evidence_json FROM offline_protected_quarantine WHERE quarantine_id=?',[report.workEventId]);
      const c=row ? parseOfflineCommand(row.evidence_json) : null;
      if (!row || !c || c.receipt.id!==report.receiptId || c.deviceSequence!==report.deviceSequence
        || mobileSha256Hex(new TextEncoder().encode(row.evidence_json))!==report.evidenceSha256) throw new Error('Report identity mismatch');
      await db.runAsync('INSERT INTO offline_quarantine_reports(work_event_id,receipt_id,device_sequence,evidence_sha256) VALUES(?,?,?,?) ON CONFLICT DO NOTHING',
        [report.workEventId,report.receiptId,report.deviceSequence,report.evidenceSha256]);
    });
  }

  hasReportedQuarantine(): Promise<boolean> {
    return this.serialized(async () => (await this.requireReady().getFirstAsync('SELECT 1 FROM offline_quarantine_reports UNION ALL SELECT 1 FROM offline_quarantine_restore_archives LIMIT 1'))!==null);
  }

  readOwnerReleaseBlock(): Promise<'archive_pending' | 'quarantine' | 'open' | null> {
    return this.serialized(async () => {
      const row = await this.requireReady().getFirstAsync<{quarantined:number;open:number;archived:number}>(`SELECT
        (SELECT count(*) FROM offline_protected_quarantine q WHERE NOT EXISTS (SELECT 1 FROM offline_quarantine_reports r WHERE r.work_event_id=q.quarantine_id)
          AND q.quarantine_id NOT IN (SELECT work_event_id FROM offline_transferred_quarantine)) AS quarantined,
        ((SELECT count(*) FROM offline_event_queue WHERE queue_state <> 'confirmed_awaiting_archive') +
         (SELECT count(*) FROM offline_deferred_capture) +
         (SELECT count(*) FROM offline_legacy_queue) + (SELECT count(*) FROM offline_owner WHERE review_pending_sequence IS NOT NULL) + (SELECT count(*) FROM offline_restore_delivery WHERE answered=0)) AS open,
        (SELECT count(*) FROM offline_event_queue WHERE queue_state = 'confirmed_awaiting_archive') + (SELECT count(*) FROM offline_restore_delivery WHERE answered=1) AS archived`);
      if (!row) throw new Error('Owner release state unavailable');
      return row.quarantined > 0 ? 'quarantine' : row.open > 0 ? 'open' : row.archived > 0 ? 'archive_pending' : null;
    });
  }

  resetRetryDeadlines(now: number): Promise<void> {
    return this.serialized(async () => {
      await this.requireReady().withExclusiveTransactionAsync(async tx => {
        for (const table of ['offline_event_queue','offline_legacy_queue']) {
          await tx.runAsync(`UPDATE ${table} SET next_attempt_at = min(next_attempt_at, ?) WHERE queue_state = 'retry_wait'`, [now]);
        }
      });
    });
  }

  claimLegacyHead(nowMilliseconds: number): Promise<LegacyOfflineQueueHead | null> {
    return this.serialized(async () => {
      const database = this.requireReady();
      if (!Number.isSafeInteger(nowMilliseconds) || nowMilliseconds < 0) {
        throw new TypeError('Invalid legacy scheduler time');
      }
      let head: LegacyOfflineQueueHead | null = null;
      await database.withExclusiveTransactionAsync(async (transaction) => {
        const row = await transaction.getFirstAsync<LegacyQueueRow>(
          `SELECT queue_state, attempt_count, next_attempt_at, submission_json
           FROM offline_legacy_queue
           ORDER BY legacy_order
           LIMIT 1`,
        );
        if (row?.queue_state === 'protected_review_predecessor') {
          throw new Error('Legacy queue head requires protected review');
        }
        if (
          row === null
          || (
            row.queue_state === 'retry_wait'
            && row.next_attempt_at !== null
            && row.next_attempt_at > nowMilliseconds
          )
        ) return;
        const submission = parseLegacySubmission(row.submission_json);
        if (submission === null) {
          this.protectedReason = 'corrupt_row';
          return;
        }
        const claimed = await transaction.runAsync(
          `UPDATE offline_legacy_queue
           SET queue_state = 'in_flight'
           WHERE work_event_id = ?
             AND legacy_order = (
               SELECT min(legacy_order) FROM offline_legacy_queue
             )
             AND queue_state IN ('pending', 'retry_wait', 'in_flight')`,
          [submission.command.workEvent.id],
        );
        if (claimed.changes !== 1) return;
        head = Object.freeze({
          state: 'in_flight',
          attemptCount: row.attempt_count,
          nextAttemptAt: row.next_attempt_at,
          submission,
        });
      });
      if (this.protectedReason !== null) throw new Error('Legacy queue is protected');
      return head;
    });
  }

  retainLegacyHeadForRetry(
    identity: { readonly workEventId: string; readonly receiptId: string },
    attemptCount: number,
    nextAttemptAt: number,
  ): Promise<void> {
    return this.serialized(async () => {
      if (
        !isPositiveSafeInteger(attemptCount)
        || !Number.isSafeInteger(nextAttemptAt)
        || nextAttemptAt < 0
      ) throw new TypeError('Invalid legacy retry metadata');
      const updated = await this.requireReady().runAsync(
        `UPDATE offline_legacy_queue
         SET queue_state = 'retry_wait', attempt_count = ?, next_attempt_at = ?
         WHERE work_event_id = ? AND receipt_id = ?
           AND legacy_order = (
             SELECT min(legacy_order) FROM offline_legacy_queue
           )`,
        [attemptCount, nextAttemptAt, identity.workEventId, identity.receiptId],
      );
      if (updated.changes !== 1) throw new Error('Legacy retry identity mismatch');
    });
  }

  protectLegacyHead(
    identity: { readonly workEventId: string; readonly receiptId: string },
  ): Promise<void> {
    return this.serialized(async () => {
      const updated = await this.requireReady().runAsync(
        `UPDATE offline_legacy_queue
         SET queue_state = 'protected_review_predecessor', next_attempt_at = NULL
         WHERE work_event_id = ? AND receipt_id = ?
           AND legacy_order = (
             SELECT min(legacy_order) FROM offline_legacy_queue
           )`,
        [identity.workEventId, identity.receiptId],
      );
      if (updated.changes !== 1) throw new Error('Legacy protection identity mismatch');
    });
  }

  acknowledgeLegacyHead(
    identity: { readonly workEventId: string; readonly receiptId: string },
  ): Promise<void> {
    return this.serialized(async () => {
      const deleted = await this.requireReady().runAsync(
        `DELETE FROM offline_legacy_queue
         WHERE work_event_id = ? AND receipt_id = ?
           AND legacy_order = (
             SELECT min(legacy_order) FROM offline_legacy_queue
           )`,
        [identity.workEventId, identity.receiptId],
      );
      if (deleted.changes !== 1) throw new Error('Legacy acknowledgement identity mismatch');
    });
  }

  claimHead(nowMilliseconds: number): Promise<OfflineQueueHead | null> {
    return this.serialized(async () => {
      const database = this.requireReady();
      if (!Number.isSafeInteger(nowMilliseconds) || nowMilliseconds < 0) {
        throw new TypeError('Invalid offline scheduler time');
      }
      let head: OfflineQueueHead | null = null;
      await database.withExclusiveTransactionAsync(async (transaction) => {
        const row = await transaction.getFirstAsync<QueueRow>(
          `SELECT queue_state, attempt_count, next_attempt_at, command_json
           FROM offline_event_queue
           WHERE queue_state <> 'confirmed_awaiting_archive'
             AND work_event_id NOT IN (SELECT work_event_id FROM offline_restore_delivery)
             AND NOT EXISTS (SELECT 1 FROM offline_restore_delivery d WHERE d.answered=0 AND d.device_sequence<=offline_event_queue.device_sequence)
           ORDER BY device_sequence
           LIMIT 1`,
        );
        if (
          row === null
          || row.queue_state === 'protected_review_predecessor'
          || (
            row.queue_state === 'retry_wait'
            && row.next_attempt_at !== null
            && row.next_attempt_at > nowMilliseconds
          )
        ) {
          return;
        }
        const command = parseOfflineCommand(row.command_json);
        if (command === null) {
          this.protectedReason = 'corrupt_row';
          return;
        }
        const claimed = await transaction.runAsync(
          `UPDATE offline_event_queue
           SET queue_state = 'in_flight'
           WHERE device_sequence = ?
             AND queue_state IN ('pending', 'retry_wait', 'in_flight')`,
          [command.deviceSequence],
        );
        if (claimed.changes !== 1) return;
        head = Object.freeze({
          state: 'in_flight',
          attemptCount: row.attempt_count,
          nextAttemptAt: row.next_attempt_at,
          command,
        });
      });
      if (this.protectedReason !== null) throw new Error('Offline queue is protected');
      return head;
    });
  }

  readNextRetryAt(): Promise<number | null> {
    return this.serialized(async () => {
      const row = await this.requireReady().getFirstAsync<{
        readonly next_attempt_at: number | null;
      }>(
        `SELECT min(next_attempt_at) AS next_attempt_at
         FROM (
           SELECT next_attempt_at
           FROM offline_legacy_queue
           WHERE legacy_order = (SELECT min(legacy_order) FROM offline_legacy_queue)
             AND queue_state = 'retry_wait'
           UNION ALL
           SELECT next_attempt_at
           FROM offline_event_queue
           WHERE device_sequence = (SELECT min(device_sequence) FROM offline_event_queue
               WHERE queue_state <> 'confirmed_awaiting_archive')
             AND queue_state = 'retry_wait'
         )`,
      );
      if (row === null || row.next_attempt_at === null) return null;
      if (!Number.isSafeInteger(row.next_attempt_at) || row.next_attempt_at < 0) {
        throw new Error('Offline retry deadline is invalid');
      }
      return row.next_attempt_at;
    });
  }

  retainHeadForRetry(
    identity: Pick<OfflineLifecycleEventCommand, 'deviceSequence'> & {
      readonly workEventId: string;
      readonly receiptId: string;
    },
    attemptCount: number,
    nextAttemptAt: number,
  ): Promise<void> {
    return this.serialized(async () => {
      const database = this.requireReady();
      if (
        !isPositiveSafeInteger(attemptCount)
        || !Number.isSafeInteger(nextAttemptAt)
        || nextAttemptAt < 0
      ) {
        throw new TypeError('Invalid offline retry metadata');
      }
      await database.withExclusiveTransactionAsync(async (transaction) => {
        const updated = await transaction.runAsync(
          `UPDATE offline_event_queue
           SET queue_state = 'retry_wait', attempt_count = ?, next_attempt_at = ?
           WHERE device_sequence = ? AND work_event_id = ? AND receipt_id = ?
             AND work_event_id NOT IN (SELECT work_event_id FROM offline_restore_delivery)
             AND device_sequence = (
               SELECT min(device_sequence) FROM offline_event_queue
               WHERE queue_state <> 'confirmed_awaiting_archive'
             )`,
          [
            attemptCount,
            nextAttemptAt,
            identity.deviceSequence,
            identity.workEventId,
            identity.receiptId,
          ],
        );
        if (updated.changes !== 1) throw new Error('Offline retry identity mismatch');
      });
    });
  }

  releaseHead(
    identity: {
      readonly deviceSequence: number;
      readonly workEventId: string;
      readonly receiptId: string;
    },
  ): Promise<void> {
    return this.serialized(async () => {
      const updated = await this.requireReady().runAsync(
        `UPDATE offline_event_queue
         SET queue_state = 'pending', next_attempt_at = NULL
         WHERE device_sequence = ? AND work_event_id = ? AND receipt_id = ?
           AND queue_state = 'in_flight'
           AND device_sequence = (
             SELECT min(device_sequence) FROM offline_event_queue
               WHERE queue_state <> 'confirmed_awaiting_archive'
           )`,
        [identity.deviceSequence, identity.workEventId, identity.receiptId],
      );
      if (updated.changes !== 1) throw new Error('Offline release identity mismatch');
    });
  }

  protectHeadForReview(
    identity: {
      readonly deviceSequence: number;
      readonly workEventId: string;
      readonly receiptId: string;
    },
  ): Promise<void> {
    return this.serialized(async () => {
      const updated = await this.requireReady().runAsync(
        `UPDATE offline_event_queue
         SET queue_state = 'protected_review_predecessor', next_attempt_at = NULL
         WHERE device_sequence = ? AND work_event_id = ? AND receipt_id = ?
           AND device_sequence = (
             SELECT min(device_sequence) FROM offline_event_queue
               WHERE queue_state <> 'confirmed_awaiting_archive'
           )`,
        [identity.deviceSequence, identity.workEventId, identity.receiptId],
      );
      if (updated.changes !== 1) throw new Error('Offline review identity mismatch');
    });
  }

  confirmHead(
    identity: OfflineDurableResultIdentity,
    durableStatus: 'synchronized' | 'review_pending',
    decision?: OfflineCanonicalDecision,
  ): Promise<void> {
    return this.finishHead(identity, durableStatus, false, decision);
  }

  acknowledgeHead(
    identity: OfflineDurableResultIdentity,
    durableStatus: 'synchronized' | 'review_pending' = 'synchronized',
    decision?: OfflineCanonicalDecision,
  ): Promise<void> {
    return this.finishHead(identity, durableStatus, true, decision);
  }

  private finishHead(
    identity: OfflineDurableResultIdentity,
    durableStatus: 'synchronized' | 'review_pending',
    archived: boolean,
    decision?: OfflineCanonicalDecision,
  ): Promise<void> {
    return this.serialized(async () => {
      const database = this.requireReady();
      await database.withExclusiveTransactionAsync(async (transaction) => {
        // A receipt changes confirmed truth; atomically discard the older checkpoint.
        await transaction.runAsync(`UPDATE offline_owner SET confirmed_own_time_json=NULL
          WHERE EXISTS (SELECT 1 FROM offline_event_queue WHERE work_event_id=? AND receipt_id=? AND device_sequence=?
            AND queue_state <> 'confirmed_awaiting_archive')`,[identity.workEventId,identity.receiptId,identity.deviceSequence]);
        if (durableStatus === 'review_pending') {
          const marked = await transaction.runAsync(
            `UPDATE offline_owner
             SET review_pending_sequence = COALESCE(review_pending_sequence, ?)
             WHERE singleton_id = 1
               AND (
                 review_pending_sequence IS NULL
                 OR review_pending_sequence <= ?
               )`,
            [identity.deviceSequence, identity.deviceSequence],
          );
          if (marked.changes !== 1) {
            throw new Error('Offline review acknowledgement sequence mismatch');
          }
        }
        const deleted = await transaction.runAsync(
          `${archived ? 'DELETE FROM offline_event_queue'
            : `UPDATE offline_event_queue
               SET queue_state = 'confirmed_awaiting_archive', next_attempt_at = NULL`}
           WHERE device_sequence = ? AND work_event_id = ? AND receipt_id = ?
             AND work_event_id NOT IN (SELECT work_event_id FROM offline_restore_delivery)
             AND device_sequence = (
               SELECT min(device_sequence) FROM offline_event_queue
               WHERE queue_state <> 'confirmed_awaiting_archive'
             )`,
          [identity.deviceSequence, identity.workEventId, identity.receiptId],
        );
        if (deleted.changes !== 1) {
          throw new Error('Offline durable acknowledgement identity mismatch');
        }
        await this.settleBreak(transaction,identity,durableStatus === 'synchronized' && decision?.status === 'break_stopped');
      });
    });
  }

  observeRestore(owner: OfflineDatabaseOwner, operationId: string): Promise<boolean> {
    return this.serialized(async () => {
      let changed = false;
      await this.requireReady().withExclusiveTransactionAsync(async tx => { changed = await snapshotRestore(tx,owner,operationId); });
      return changed;
    });
  }

  readRestoreDelivery(answered = false, afterSequence = 0): Promise<RestoreDelivery | null> {
    return this.serialized(() => readRestoreDelivery(this.requireReady(), answered, afterSequence));
  }

  acceptRestore(delivery: RestoreDelivery, result: Parameters<typeof acceptRestore>[2]): Promise<void> {
    return this.serialized(() => this.requireReady().withExclusiveTransactionAsync(async tx => {
      await acceptRestore(tx, delivery, result);
      await this.settleBreak(tx,result,result.status === 'synchronized' && result.decision.status === 'break_stopped');
    }));
  }

  releaseRestoreWithoutIntake(delivery: RestoreDelivery): Promise<void> {
    return this.serialized(async () => {
      const changed = await this.requireReady().runAsync(`DELETE FROM offline_restore_delivery
        WHERE operation_id=? AND work_event_id=? AND evidence_id IS NULL AND answered=?`,
        [delivery.command.operationId,delivery.command.evidence.workEvent.id,Number(delivery.answered)]);
      if (!changed.changes) throw Error('Cannot release accepted recovery evidence');
    });
  }

  hasRestoreReview(): Promise<boolean> {
    return this.serialized(async () => (await this.requireReady().getFirstAsync(
      'SELECT 1 FROM offline_restore_delivery WHERE evidence_id IS NOT NULL LIMIT 1')) !== null);
  }

  readRestoreReviews(): Promise<readonly {workEventId:string;occurredAt:string}[]> {
    return this.serialized(() => this.requireReady().getAllAsync(`SELECT d.work_event_id AS workEventId,
      json_extract(coalesce(q.command_json,k.evidence_json),'$.workEvent.occurredAt') AS occurredAt
      FROM offline_restore_delivery d LEFT JOIN offline_event_queue q ON q.work_event_id=d.work_event_id
      LEFT JOIN offline_protected_quarantine k ON k.quarantine_id=d.work_event_id
      WHERE evidence_id IS NOT NULL ORDER BY d.device_sequence`));
  }

  readAwaitingArchive(afterSequence: number, limit: number): Promise<OfflineDurableResultIdentity[]> {
    return this.serialized(async () => this.requireReady().getAllAsync<OfflineDurableResultIdentity>(
      `SELECT device_sequence AS deviceSequence, work_event_id AS workEventId, receipt_id AS receiptId
       FROM offline_event_queue
       WHERE queue_state = 'confirmed_awaiting_archive' AND device_sequence > ?
         AND work_event_id NOT IN (SELECT work_event_id FROM offline_restore_delivery)
       ORDER BY device_sequence LIMIT ?`,
      [afterSequence, limit],
    ));
  }

  acknowledgeArchived(record: OfflineReconciliationRecordV2): Promise<void> {
    return this.serialized(async () => {
      if (record.archiveStatus !== 'offsite_archived') {
        throw new Error('Offline deletion requires archival proof');
      }
      const deleted = await this.requireReady().runAsync(
        `DELETE FROM offline_event_queue
         WHERE device_sequence = ? AND work_event_id = ? AND receipt_id = ?
           AND queue_state = 'confirmed_awaiting_archive' AND work_event_id NOT IN (SELECT work_event_id FROM offline_restore_delivery)`,
        [record.deviceSequence, record.workEventId, record.receiptId],
      );
      if (deleted.changes !== 1) throw new Error('Offline archive acknowledgement identity mismatch');
    });
  }

  readReviewPendingSequence(): Promise<number | null> {
    return this.serialized(async () => {
      const row = await this.requireReady().getFirstAsync<{
        readonly review_pending_sequence: number | null;
      }>(
        `SELECT review_pending_sequence
         FROM offline_owner
         WHERE singleton_id = 1`,
      );
      if (row === null || row.review_pending_sequence === null) return null;
      if (
        !Number.isSafeInteger(row.review_pending_sequence)
        || row.review_pending_sequence <= 0
      ) {
        throw new Error('Offline review acknowledgement sequence is invalid');
      }
      return row.review_pending_sequence;
    });
  }

  clearReviewPendingSequence(
    expectedSequence: number,
    confirmedThroughSequence: number,
  ): Promise<boolean> {
    if (
      !Number.isSafeInteger(expectedSequence)
      || expectedSequence <= 0
      || !Number.isSafeInteger(confirmedThroughSequence)
      || confirmedThroughSequence < expectedSequence
    ) return Promise.resolve(false);
    return this.serialized(async () => {
      const updated = await this.requireReady().runAsync(
        `UPDATE offline_owner
         SET review_pending_sequence = NULL
         WHERE singleton_id = 1
           AND review_pending_sequence = ?
           AND review_pending_sequence <= ?`,
        [expectedSequence, confirmedThroughSequence],
      );
      return updated.changes === 1;
    });
  }

  queueCount(): Promise<number> {
    return this.serialized(async () => {
      const row = await this.requireReady().getFirstAsync<{ readonly count: number }>(
        `SELECT (
           (SELECT count(*) FROM offline_event_queue
            WHERE queue_state <> 'confirmed_awaiting_archive')
           + (SELECT count(*) FROM offline_legacy_queue)
           + (SELECT count(*) FROM offline_deferred_capture)
           + (SELECT count(*) FROM offline_protected_quarantine WHERE reason = 'legacy_membership_unknown')
         ) AS count`,
      );
      if (row === null || !Number.isSafeInteger(row.count) || row.count < 0) {
        throw new Error('Offline queue count is invalid');
      }
      return row.count;
    });
  }

  invalidateCapture(): Promise<void> {
    return this.serialized(async () => {
      const database = this.requireReady();
      await database.withExclusiveTransactionAsync(async (transaction) => {
        await transaction.runAsync(
          'UPDATE offline_owner SET capture_invalidated = 1, confirmed_own_time_json = NULL WHERE singleton_id = 1',
          [],
        );
        await transaction.runAsync(
          `UPDATE offline_lease_generations
           SET generation_state = 'retired'
           WHERE generation_state = 'active'`,
          [],
        );
      });
    });
  }

  close(): Promise<void> {
    return this.serialized(async () => {
      const database = this.connection;
      this.connection = null;
      if (database !== null) await database.closeAsync();
    });
  }

  private async validateDatabaseState(): Promise<OfflineLocalStoreResult> {
    const database = this.requireReady();
    const owner = await database.getFirstAsync<OwnerRow>(
      'SELECT * FROM offline_owner WHERE singleton_id = 1',
    );
    if (
      owner !== null
      && (
        !validOwner({
          organizationId: owner.organization_id,
          userId: owner.user_id,
          membershipId: owner.membership_id,
          installationBindingDigest: owner.installation_binding_digest,
        })
        || !Number.isSafeInteger(owner.next_device_sequence)
        || owner.next_device_sequence < 0
        || (
          owner.review_pending_sequence !== null
          && (
            !Number.isSafeInteger(owner.review_pending_sequence)
            || owner.review_pending_sequence <= 0
            || owner.review_pending_sequence > owner.next_device_sequence
          )
        )
      )
    ) {
      return this.protect('corrupt_row');
    }
    const sequences = await database.getAllAsync<{ readonly device_sequence: number }>(
      'SELECT device_sequence FROM offline_event_queue ORDER BY device_sequence',
    );
    let previous = 0;
    for (const row of sequences) {
      if (
        !Number.isSafeInteger(row.device_sequence)
        || row.device_sequence <= previous
        || (owner !== null && row.device_sequence > owner.next_device_sequence)
      ) {
        return this.protect('impossible_sequence');
      }
      previous = row.device_sequence;
    }
    const legacyRows = await database.getAllAsync<{ readonly submission_json: string }>(
      'SELECT submission_json FROM offline_legacy_queue ORDER BY legacy_order',
    );
    if (legacyRows.some((row) => parseLegacySubmission(row.submission_json) === null)) {
      return this.protect('corrupt_row');
    }
    const quarantineRows = await database.getAllAsync<QuarantineRow>(
      'SELECT quarantine_id, reason, evidence_json FROM offline_protected_quarantine',
    );
    if (quarantineRows.some((row) => (
      !isCanonicalOfflineUuid(row.quarantine_id)
      || (row.reason !== 'legacy_membership_unknown' && (!isTransferFailureReason(row.reason) || parseOfflineCommand(row.evidence_json)?.workEvent.id !== row.quarantine_id))
      || utf8ByteLength(row.evidence_json) < 1
      || utf8ByteLength(row.evidence_json) > OFFLINE_QUEUE_MAXIMUM_EVENT_BYTES
    ))) {
      return this.protect('corrupt_row');
    }
    const reports=await database.getAllAsync<{work_event_id:string;receipt_id:string;device_sequence:number;evidence_sha256:string}>('SELECT * FROM offline_quarantine_reports');
    for(const r of reports) {
      const q=quarantineRows.find(q=>q.quarantine_id===r.work_event_id);
      const c=q ? parseOfflineCommand(q.evidence_json) : null;
      if(!q || !c || c.receipt.id!==r.receipt_id || c.deviceSequence!==r.device_sequence
        || mobileSha256Hex(new TextEncoder().encode(q.evidence_json))!==r.evidence_sha256) return this.protect('corrupt_row');
    }
    return { status: 'ready' };
  }

  private requireReady(): OfflineDatabaseConnection {
    if (this.protectedReason !== null || this.connection === null) {
      throw new Error('Offline capture database is not available');
    }
    return this.connection;
  }

  private protect(reason: OfflineProtectedReason): OfflineLocalStoreResult {
    this.protectedReason = reason;
    return { status: 'protected', reason };
  }

  private serialized<Result>(operation: () => Promise<Result>): Promise<Result> {
    const result = this.operationTail.then(operation);
    this.operationTail = result.then(() => undefined, () => undefined);
    return result;
  }
}

function safelyReportMigrationFailure(
  reporter: OfflineMigrationFailureReporter | undefined,
  error: unknown,
): void {
  if (reporter === undefined) return;
  try {
    reporter(error);
  } catch {
    // A diagnostic sink cannot change database protection behavior.
  }
}

async function cipherAndDatabaseIntegrityPass(
  database: OfflineDatabaseConnection,
): Promise<boolean> {
  const cipherRows = await database.getAllAsync<Record<string, unknown>>(
    'PRAGMA cipher_integrity_check',
  );
  if (
    cipherRows.some((row) => {
      const values = Object.values(row);
      return values.length !== 1 || values[0] !== 'ok';
    })
  ) {
    return false;
  }
  const integrity = await database.getFirstAsync<IntegrityRow>('PRAGMA integrity_check');
  return integrity?.integrity_check === 'ok';
}

function validOwner(owner: OfflineDatabaseOwner): boolean {
  return isCanonicalOfflineUuid(owner.organizationId)
    && isCanonicalOfflineUuid(owner.userId)
    && isCanonicalOfflineUuid(owner.membershipId)
    && lowercaseSha256Pattern.test(owner.installationBindingDigest);
}

function sameOwner(row: OwnerRow, owner: OfflineDatabaseOwner): boolean {
  return row.organization_id === owner.organizationId
    && row.user_id === owner.userId
    && row.membership_id === owner.membershipId
    && row.installation_binding_digest === owner.installationBindingDigest;
}

function validLeaseActivation(activation: OfflineLeaseActivation): boolean {
  const { page } = activation;
  const issuedAt = Date.parse(page.issuedAt);
  const expiresAt = Date.parse(page.expiresAt);
  const ids = [
    page.leaseId,
    page.installationId,
    page.identityBindingId,
    page.userId,
    page.organizationId,
    page.membershipId,
  ];
  return ids.every(isCanonicalOfflineUuid)
    && isPositiveSafeInteger(page.membershipRowVersion)
    && (page.role === 'administrator' || page.role === 'standortleitung' || page.role === 'employee')
    && isOfflineIsoTimestamp(page.issuedAt)
    && isOfflineIsoTimestamp(page.expiresAt)
    && expiresAt - issuedAt === OFFLINE_CAPTURE_LEASE_LIFETIME_MILLISECONDS
    && lowercaseSha256Pattern.test(page.configurationRevision)
    && lowercaseSha256Pattern.test(page.manifestDigest)
    && Number.isSafeInteger(page.itemCount)
    && page.itemCount >= 0
    && Number.isSafeInteger(page.serializedBytes)
    && page.serializedBytes >= 0
    && validBootMarker(activation.activationBootMarker)
    && Number.isSafeInteger(activation.activationMonotonicMilliseconds)
    && activation.activationMonotonicMilliseconds >= 0
    && page.items.every(validLeaseItem);
}

function sameLeaseGeneration(
  existing: LeaseGenerationRow,
  page: OfflineCaptureLeasePage | OfflineCaptureLeasePageV2 | OfflineCaptureLeasePageV3,
): boolean {
  return existing.lease_id === page.leaseId
    && existing.installation_id === page.installationId
    && existing.identity_binding_id === page.identityBindingId
    && existing.organization_id === page.organizationId
    && existing.user_id === page.userId
    && existing.membership_id === page.membershipId
    && existing.membership_row_version === page.membershipRowVersion
    && existing.membership_role === page.role
    && existing.issued_at === page.issuedAt
    && existing.expires_at === page.expiresAt
    && existing.configuration_revision === page.configurationRevision
    && existing.item_count === page.itemCount
    && existing.serialized_bytes === page.serializedBytes
    && existing.manifest_digest === page.manifestDigest
    && existing.lease_schema_version === localLeaseVersion(page)
    && existing.manifest_version === localLeaseVersion(page);
}

function localLeaseVersion(
  page: OfflineCaptureLeasePage | OfflineCaptureLeasePageV2 | OfflineCaptureLeasePageV3,
): 1 | 2 {
  return 'leaseSchemaVersion' in page && page.leaseSchemaVersion >= 2 ? 2 : 1;
}

function validActiveCaptureContext(context: ActiveOfflineCaptureContext): boolean {
  return [
    context.organizationId,
    context.userId,
    context.membershipId,
    context.leaseId,
    context.installationId,
    context.identityBindingId,
  ].every(isCanonicalOfflineUuid)
    && (context.role === 'administrator' || context.role === 'standortleitung' || context.role === 'employee')
    && isOfflineIsoTimestamp(context.issuedAt)
    && isOfflineIsoTimestamp(context.expiresAt)
    && Date.parse(context.expiresAt) - Date.parse(context.issuedAt)
      === OFFLINE_CAPTURE_LEASE_LIFETIME_MILLISECONDS
    && validBootMarker(context.activationBootMarker)
    && isNonNegativeSafeInteger(context.activationMonotonicMilliseconds);
}

function validLeaseItem(
  item: OfflineCaptureLeaseItem | OfflineCaptureLeaseItemV2 | OfflineCaptureLeaseItemV3,
): boolean {
  if (
    !isCanonicalOfflineUuid(item.itemId)
    || typeof item.displayName !== 'string'
    || item.displayName.length === 0
  ) return false;
  if ('subjectType' in item && item.subjectType === 'break') {
    return item.displayName === 'Pause'
      && (item.itemType === 'manual_break' || (
        item.itemType === 'nfc_assignment'
        && lowercaseSha256Pattern.test(item.lookup)
        && isCanonicalOfflineUuid(item.assignmentId)
        && isCanonicalOfflineUuid(item.nfcTagId)
        && isPositiveSafeInteger(item.assignmentRowVersion)
      ));
  }
  if (!('targetId' in item) || !isCanonicalOfflineUuid(item.targetId)) return false;
  if (!('itemType' in item)) {
    return lowercaseSha256Pattern.test(item.lookup)
      && isCanonicalOfflineUuid(item.assignmentId)
      && isCanonicalOfflineUuid(item.nfcTagId)
      && item.targetType === 'customer';
  }
  if (!isPositiveSafeInteger(item.targetRowVersion)) return false;
  return item.itemType === 'manual_target'
    ? (
        item.targetType === 'customer'
        || item.targetType === 'project'
        || item.targetType === 'general_work'
      )
    : item.targetType === 'customer'
      && lowercaseSha256Pattern.test(item.lookup)
      && isCanonicalOfflineUuid(item.assignmentId)
      && isCanonicalOfflineUuid(item.nfcTagId)
      && isPositiveSafeInteger(item.assignmentRowVersion);
}

function validBootMarker(value: string): boolean {
  return value.length > 0 && new TextEncoder().encode(value).length <= 256;
}

function manifestMatches(
  items: readonly OfflineCaptureLeaseItem[] | readonly OfflineCaptureLeaseItemV2[]
    | readonly OfflineCaptureLeaseItemV3[],
  expectedDigest: string,
): boolean {
  try {
    if (items.some((item) => 'subjectType' in item)) {
      return mobileManifestDigestV3(items as readonly OfflineCaptureLeaseItemV3[])
        === expectedDigest;
    }
    return items.some((item) => 'itemType' in item)
      ? mobileManifestDigestV2(items as readonly OfflineCaptureLeaseItemV2[]) === expectedDigest
      : mobileManifestDigest(items as readonly OfflineCaptureLeaseItem[]) === expectedDigest;
  } catch {
    return false;
  }
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function validLegacySubmission(value: unknown): value is LifecycleEventSubmission {
  if (
    !isRecord(value)
    || !hasExactKeys(value, ['command', 'expectedMembershipId', 'mode'])
    || (value.mode !== 'canonical' && value.mode !== 'defer_only')
    || !isCanonicalOfflineUuid(value.expectedMembershipId)
    || !isRecord(value.command)
    || !hasExactKeys(value.command, ['organizationId', 'receipt', 'workEvent'])
    || !isCanonicalOfflineUuid(value.command.organizationId)
    || !isRecord(value.command.workEvent)
    || !hasExactKeys(value.command.workEvent, [
      'assignmentId',
      'id',
      'nfcTagId',
      'occurredAt',
      'target',
    ])
    || ![
      value.command.workEvent.id,
      value.command.workEvent.assignmentId,
      value.command.workEvent.nfcTagId,
    ].every(isCanonicalOfflineUuid)
    || !isOfflineIsoTimestamp(value.command.workEvent.occurredAt)
    || !isRecord(value.command.workEvent.target)
    || !hasExactKeys(value.command.workEvent.target, ['targetId', 'targetType'])
    || value.command.workEvent.target.targetType !== 'customer'
    || !isCanonicalOfflineUuid(value.command.workEvent.target.targetId)
    || !isRecord(value.command.receipt)
    || !hasExactKeys(value.command.receipt, ['attemptNumber', 'id'])
    || value.command.receipt.attemptNumber !== 1
    || !isCanonicalOfflineUuid(value.command.receipt.id)
  ) return false;
  return true;
}

function parseLegacySubmission(serialized: string): LifecycleEventSubmission | null {
  try {
    const value = JSON.parse(serialized) as unknown;
    return validLegacySubmission(value)
      ? Object.freeze(value)
      : null;
  } catch {
    return null;
  }
}

function commandBytes(command: StoredOfflineCommand) {
  return new TextEncoder().encode(JSON.stringify(command)).length;
}

function freezeOfflineCommand(
  command: StoredOfflineCommand,
): StoredOfflineCommand {
  if ('sunProof' in command) command = { ...command, sunProof: Object.freeze({ ...command.sunProof }) };
  if (command.provenanceVersion === 1) {
    return Object.freeze({
      ...command,
      clock: Object.freeze({ ...command.clock }),
      workEvent: Object.freeze({
        ...command.workEvent,
        target: Object.freeze({ ...command.workEvent.target }),
      }),
      receipt: Object.freeze({ ...command.receipt }),
    });
  }
  if (command.provenanceVersion === 3 && !('target' in command.workEvent)) {
    return Object.freeze({ ...command, clock: Object.freeze({ ...command.clock }),
      workEvent: Object.freeze({ ...command.workEvent,
        subject: Object.freeze({ type: 'break' as const }),
        trigger: Object.freeze({ ...command.workEvent.trigger }) }),
      receipt: Object.freeze({ ...command.receipt }) });
  }
  if (command.provenanceVersion === 2) return Object.freeze({
    ...command,
    clock: Object.freeze({ ...command.clock }),
    workEvent: Object.freeze({
      ...command.workEvent,
      target: Object.freeze({ ...command.workEvent.target }),
      trigger: Object.freeze({ ...command.workEvent.trigger }),
    }),
    receipt: Object.freeze({ ...command.receipt }),
  });
  if (command.provenanceVersion === 4) return Object.freeze({
    ...command, clock: Object.freeze({...command.clock}), receipt: Object.freeze({...command.receipt}),
    workEvent: Object.freeze({...command.workEvent, subject: Object.freeze({...command.workEvent.subject}),
      target: Object.freeze({...command.workEvent.target}), trigger: Object.freeze({...command.workEvent.trigger})}),
  });
  const workEvent = command.workEvent as Extract<
    OfflineLifecycleEventCommandV3['workEvent'], { readonly target: unknown }
  >;
  return Object.freeze({ ...command, clock: Object.freeze({ ...command.clock }),
    workEvent: Object.freeze({ ...command.workEvent,
      subject: Object.freeze({ type: 'work' as const }),
      target: Object.freeze({ ...workEvent.target }),
      trigger: Object.freeze({ ...command.workEvent.trigger }) }),
    receipt: Object.freeze({ ...command.receipt }) });
}

function parseOfflineCommand(
  serialized: string,
): StoredOfflineCommand | null {
  try {
    const value = JSON.parse(serialized) as unknown;
    if (!validOfflineCommand(value)) return null;
    return freezeOfflineCommand(value);
  } catch {
    return null;
  }
}

function validOfflineCommand(
  value: unknown,
): value is StoredOfflineCommand {
  if (isSunCaptureEvidence(value) || isOfflineLifecycleEventCommandV3(value) || isOfflineLifecycleEventCommandV4(value)) return true;
  if (!isRecord(value) || !hasExactKeys(value, [
    'clock',
    'deviceSequence',
    'expectedMembershipId',
    'installationBinding',
    'leaseId',
    'leaseItemId',
    'organizationId',
    'provenanceVersion',
    'receipt',
    'workEvent',
  ])) return false;
  if (
    ![
      value.organizationId,
      value.expectedMembershipId,
      value.leaseId,
      value.leaseItemId,
    ].every(isCanonicalOfflineUuid)
    || !isOfflineBase64Url32Bytes(value.installationBinding)
    || !isPositiveSafeInteger(value.deviceSequence)
    || (value.provenanceVersion !== 1 && value.provenanceVersion !== 2)
    || !isRecord(value.clock)
    || !hasExactKeys(value.clock, [
      'bootMarker',
      'clockProofStatus',
      'clockProofVersion',
      'monotonicAnchorMilliseconds',
      'monotonicDeltaMilliseconds',
      'wallClockAnchor',
    ])
    || typeof value.clock.bootMarker !== 'string'
    || !validBootMarker(value.clock.bootMarker)
    || (
      value.clock.clockProofStatus !== 'verified_same_boot'
      && value.clock.clockProofStatus !== 'review_only'
    )
    || value.clock.clockProofVersion !== 1
    || !isNonNegativeSafeInteger(value.clock.monotonicAnchorMilliseconds)
    || !isNonNegativeSafeInteger(value.clock.monotonicDeltaMilliseconds)
    || !isOfflineIsoTimestamp(value.clock.wallClockAnchor)
    || !isRecord(value.workEvent)
    || !isOfflineIsoTimestamp(value.workEvent.occurredAt)
    || !isRecord(value.workEvent.target)
    || !hasExactKeys(value.workEvent.target, ['targetId', 'targetType'])
    || (
      value.workEvent.target.targetType !== 'customer'
      && value.workEvent.target.targetType !== 'project'
      && value.workEvent.target.targetType !== 'general_work'
    )
    || !isCanonicalOfflineUuid(value.workEvent.target.targetId)
    || !isRecord(value.receipt)
    || !hasExactKeys(value.receipt, ['attemptNumber', 'id'])
    || value.receipt.attemptNumber !== 1
    || !isCanonicalOfflineUuid(value.receipt.id)
  ) {
    return false;
  }
  if (value.provenanceVersion === 1) {
    return hasExactKeys(value.workEvent, [
      'assignmentId', 'id', 'nfcTagId', 'occurredAt', 'target',
    ])
      && value.workEvent.target.targetType === 'customer'
      && [
        value.workEvent.id,
        value.workEvent.assignmentId,
        value.workEvent.nfcTagId,
      ].every(isCanonicalOfflineUuid);
  }
  return hasExactKeys(value.workEvent, ['id', 'occurredAt', 'target', 'trigger'])
    && isCanonicalOfflineUuid(value.workEvent.id)
    && isRecord(value.workEvent.trigger)
    && (
      hasExactKeys(value.workEvent.trigger, ['type'])
      && value.workEvent.trigger.type === 'manual'
      || hasExactKeys(value.workEvent.trigger, ['assignmentId', 'nfcTagId', 'type'])
      && value.workEvent.trigger.type === 'nfc'
      && isCanonicalOfflineUuid(value.workEvent.trigger.assignmentId)
      && isCanonicalOfflineUuid(value.workEvent.trigger.nfcTagId)
    );
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && actual.every((key) => keys.includes(key));
}

export const OFFLINE_SCHEMA_V4 = `
CREATE TABLE offline_owner (
  singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
  organization_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  membership_id TEXT NOT NULL,
  installation_binding_digest TEXT NOT NULL CHECK (length(installation_binding_digest) = 64),
  installation_id TEXT,
  identity_binding_id TEXT,
  next_device_sequence INTEGER NOT NULL DEFAULT 0 CHECK (next_device_sequence >= 0),
  review_pending_sequence INTEGER CHECK (
    review_pending_sequence IS NULL
    OR (
      review_pending_sequence > 0
      AND review_pending_sequence <= next_device_sequence
    )
  ),
  capture_invalidated INTEGER NOT NULL DEFAULT 0 CHECK (capture_invalidated IN (0, 1))
) STRICT;

CREATE TABLE offline_lease_generations (
  lease_id TEXT PRIMARY KEY,
  installation_id TEXT NOT NULL,
  identity_binding_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  membership_id TEXT NOT NULL,
  membership_row_version INTEGER NOT NULL CHECK (membership_row_version > 0),
  membership_role TEXT NOT NULL CHECK (membership_role IN ('administrator', 'employee')),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  configuration_revision TEXT NOT NULL CHECK (length(configuration_revision) = 64),
  item_count INTEGER NOT NULL CHECK (item_count BETWEEN 0 AND 4096),
  serialized_bytes INTEGER NOT NULL CHECK (serialized_bytes BETWEEN 0 AND 4194304),
  manifest_digest TEXT NOT NULL CHECK (length(manifest_digest) = 64),
  activation_boot_marker TEXT NOT NULL CHECK (length(activation_boot_marker) BETWEEN 1 AND 256),
  activation_monotonic_milliseconds INTEGER NOT NULL CHECK (activation_monotonic_milliseconds >= 0),
  lease_schema_version INTEGER NOT NULL DEFAULT 1 CHECK (lease_schema_version IN (1, 2)),
  manifest_version INTEGER NOT NULL DEFAULT 1 CHECK (manifest_version IN (1, 2)),
  generation_state TEXT NOT NULL CHECK (generation_state IN ('assembling', 'active', 'retired')),
  CHECK (lease_schema_version = manifest_version)
) STRICT;

CREATE UNIQUE INDEX one_active_offline_lease
  ON offline_lease_generations (generation_state)
  WHERE generation_state = 'active';

CREATE TABLE offline_lease_items (
  lease_id TEXT NOT NULL REFERENCES offline_lease_generations (lease_id),
  item_id TEXT NOT NULL,
  item_type TEXT NOT NULL DEFAULT 'nfc_assignment'
    CHECK (item_type IN ('nfc_assignment', 'manual_target', 'manual_break')),
  subject_type TEXT NOT NULL DEFAULT 'work' CHECK (subject_type IN ('work', 'break')),
  lookup_value TEXT CHECK (lookup_value IS NULL OR length(lookup_value) = 64),
  assignment_id TEXT,
  nfc_tag_id TEXT,
  target_type TEXT CHECK (target_type IN ('customer', 'project', 'general_work')),
  target_id TEXT,
  display_name TEXT NOT NULL,
  assignment_row_version INTEGER CHECK (
    assignment_row_version IS NULL OR assignment_row_version > 0
  ),
  target_row_version INTEGER CHECK (target_row_version IS NULL OR target_row_version > 0),
  CHECK (
    (item_type = 'nfc_assignment' AND subject_type = 'work' AND lookup_value IS NOT NULL
      AND assignment_id IS NOT NULL AND nfc_tag_id IS NOT NULL
      AND target_type = 'customer')
    OR
    (item_type = 'nfc_assignment' AND subject_type = 'break' AND lookup_value IS NOT NULL
      AND assignment_id IS NOT NULL AND nfc_tag_id IS NOT NULL
      AND target_type IS NULL AND target_id IS NULL AND target_row_version IS NULL)
    OR
    (item_type = 'manual_target' AND subject_type = 'work' AND lookup_value IS NULL
      AND assignment_id IS NULL AND nfc_tag_id IS NULL
      AND target_row_version IS NOT NULL)
    OR
    (item_type = 'manual_break' AND subject_type = 'break' AND lookup_value IS NULL
      AND assignment_id IS NULL AND nfc_tag_id IS NULL
      AND target_type IS NULL AND target_id IS NULL
      AND assignment_row_version IS NULL AND target_row_version IS NULL)
  ),
  PRIMARY KEY (lease_id, item_id),
  UNIQUE (lease_id, lookup_value)
) STRICT;

CREATE TABLE offline_event_queue (
  device_sequence INTEGER PRIMARY KEY CHECK (device_sequence > 0),
  work_event_id TEXT NOT NULL UNIQUE,
  receipt_id TEXT NOT NULL UNIQUE,
  lease_id TEXT NOT NULL,
  lease_item_id TEXT NOT NULL,
  command_json TEXT NOT NULL,
  serialized_bytes INTEGER NOT NULL CHECK (serialized_bytes BETWEEN 1 AND 4096),
  queue_state TEXT NOT NULL CHECK (
    queue_state IN ('pending', 'in_flight', 'retry_wait', 'protected_review_predecessor')
  ),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at INTEGER,
  FOREIGN KEY (lease_id, lease_item_id)
    REFERENCES offline_lease_items (lease_id, item_id)
) STRICT;

CREATE TABLE offline_legacy_queue (
  legacy_order INTEGER PRIMARY KEY AUTOINCREMENT,
  work_event_id TEXT NOT NULL UNIQUE,
  receipt_id TEXT NOT NULL UNIQUE,
  submission_json TEXT NOT NULL,
  serialized_bytes INTEGER NOT NULL CHECK (serialized_bytes BETWEEN 1 AND 4096),
  queue_state TEXT NOT NULL CHECK (
    queue_state IN ('pending', 'in_flight', 'retry_wait', 'protected_review_predecessor')
  ),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at INTEGER
) STRICT;

CREATE TABLE offline_scheduler_metadata (
  singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
  last_trigger TEXT,
  last_attempt_at INTEGER
) STRICT;

CREATE TABLE offline_protected_quarantine (
  quarantine_id TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE TRIGGER offline_lease_item_update_rejected
BEFORE UPDATE ON offline_lease_items
BEGIN
  SELECT RAISE(ABORT, 'offline lease items are immutable');
END;

CREATE TRIGGER offline_lease_item_delete_rejected
BEFORE DELETE ON offline_lease_items
BEGIN
  SELECT RAISE(ABORT, 'offline lease items are immutable');
END;

CREATE TRIGGER offline_lease_generation_immutable_fields
BEFORE UPDATE ON offline_lease_generations
WHEN NEW.lease_id <> OLD.lease_id
  OR NEW.installation_id <> OLD.installation_id
  OR NEW.identity_binding_id <> OLD.identity_binding_id
  OR NEW.organization_id <> OLD.organization_id
  OR NEW.user_id <> OLD.user_id
  OR NEW.membership_id <> OLD.membership_id
  OR NEW.membership_row_version <> OLD.membership_row_version
  OR NEW.membership_role <> OLD.membership_role
  OR NEW.issued_at <> OLD.issued_at
  OR NEW.expires_at <> OLD.expires_at
  OR NEW.configuration_revision <> OLD.configuration_revision
  OR NEW.item_count <> OLD.item_count
  OR NEW.serialized_bytes <> OLD.serialized_bytes
  OR NEW.manifest_digest <> OLD.manifest_digest
  OR NEW.activation_boot_marker <> OLD.activation_boot_marker
  OR NEW.activation_monotonic_milliseconds <> OLD.activation_monotonic_milliseconds
  OR NEW.lease_schema_version <> OLD.lease_schema_version
  OR NEW.manifest_version <> OLD.manifest_version
BEGIN
  SELECT RAISE(ABORT, 'offline lease generation is immutable');
END;

CREATE TRIGGER offline_queue_immutable_fields
BEFORE UPDATE ON offline_event_queue
WHEN NEW.device_sequence <> OLD.device_sequence
  OR NEW.work_event_id <> OLD.work_event_id
  OR NEW.receipt_id <> OLD.receipt_id
  OR NEW.lease_id <> OLD.lease_id
  OR NEW.lease_item_id <> OLD.lease_item_id
  OR NEW.command_json <> OLD.command_json
  OR NEW.serialized_bytes <> OLD.serialized_bytes
BEGIN
  SELECT RAISE(ABORT, 'offline queue evidence is immutable');
END;

CREATE TRIGGER offline_legacy_queue_immutable_fields
BEFORE UPDATE ON offline_legacy_queue
WHEN NEW.legacy_order <> OLD.legacy_order
  OR NEW.work_event_id <> OLD.work_event_id
  OR NEW.receipt_id <> OLD.receipt_id
  OR NEW.submission_json <> OLD.submission_json
  OR NEW.serialized_bytes <> OLD.serialized_bytes
BEGIN
  SELECT RAISE(ABORT, 'legacy queue evidence is immutable');
END;

CREATE TRIGGER offline_protected_quarantine_update_rejected
BEFORE UPDATE ON offline_protected_quarantine
BEGIN
  SELECT RAISE(ABORT, 'protected evidence is immutable');
END;

CREATE TRIGGER offline_protected_quarantine_delete_rejected
BEFORE DELETE ON offline_protected_quarantine
BEGIN
  SELECT RAISE(ABORT, 'protected evidence cannot be deleted automatically');
END;
`;

const OFFLINE_SCHEMA_V1_TO_V2 = `
ALTER TABLE offline_owner
ADD COLUMN review_pending_sequence INTEGER CHECK (
  review_pending_sequence IS NULL
  OR (
    review_pending_sequence > 0
    AND review_pending_sequence <= next_device_sequence
  )
);
`;

const OFFLINE_SCHEMA_V2_TO_V3 = `
ALTER TABLE offline_lease_generations
ADD COLUMN lease_schema_version INTEGER NOT NULL DEFAULT 1
CHECK (lease_schema_version IN (1, 2));
ALTER TABLE offline_lease_generations
ADD COLUMN manifest_version INTEGER NOT NULL DEFAULT 1
CHECK (manifest_version IN (1, 2));

DROP TRIGGER offline_queue_immutable_fields;
DROP TRIGGER offline_lease_item_update_rejected;
DROP TRIGGER offline_lease_item_delete_rejected;
DROP TRIGGER offline_lease_generation_immutable_fields;
ALTER TABLE offline_event_queue RENAME TO offline_event_queue_v2;
ALTER TABLE offline_lease_items RENAME TO offline_lease_items_v2;

CREATE TABLE offline_lease_items (
  lease_id TEXT NOT NULL REFERENCES offline_lease_generations (lease_id),
  item_id TEXT NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('nfc_assignment', 'manual_target')),
  lookup_value TEXT CHECK (lookup_value IS NULL OR length(lookup_value) = 64),
  assignment_id TEXT,
  nfc_tag_id TEXT,
  target_type TEXT NOT NULL CHECK (target_type IN ('customer', 'project', 'general_work')),
  target_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  assignment_row_version INTEGER CHECK (
    assignment_row_version IS NULL OR assignment_row_version > 0
  ),
  target_row_version INTEGER CHECK (target_row_version IS NULL OR target_row_version > 0),
  CHECK (
    (item_type = 'nfc_assignment' AND lookup_value IS NOT NULL
      AND assignment_id IS NOT NULL AND nfc_tag_id IS NOT NULL
      AND target_type = 'customer')
    OR
    (item_type = 'manual_target' AND lookup_value IS NULL
      AND assignment_id IS NULL AND nfc_tag_id IS NULL
      AND target_row_version IS NOT NULL)
  ),
  PRIMARY KEY (lease_id, item_id),
  UNIQUE (lease_id, lookup_value)
) STRICT;

INSERT INTO offline_lease_items (
  lease_id, item_id, item_type, lookup_value, assignment_id, nfc_tag_id,
  target_type, target_id, display_name, assignment_row_version, target_row_version
)
SELECT lease_id, item_id, 'nfc_assignment', lookup_value, assignment_id, nfc_tag_id,
       target_type, target_id, display_name, NULL, NULL
FROM offline_lease_items_v2;

CREATE TABLE offline_event_queue (
  device_sequence INTEGER PRIMARY KEY CHECK (device_sequence > 0),
  work_event_id TEXT NOT NULL UNIQUE,
  receipt_id TEXT NOT NULL UNIQUE,
  lease_id TEXT NOT NULL,
  lease_item_id TEXT NOT NULL,
  command_json TEXT NOT NULL,
  serialized_bytes INTEGER NOT NULL CHECK (serialized_bytes BETWEEN 1 AND 4096),
  queue_state TEXT NOT NULL CHECK (
    queue_state IN ('pending', 'in_flight', 'retry_wait', 'protected_review_predecessor')
  ),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at INTEGER,
  FOREIGN KEY (lease_id, lease_item_id)
    REFERENCES offline_lease_items (lease_id, item_id)
) STRICT;

INSERT INTO offline_event_queue
SELECT * FROM offline_event_queue_v2;
DROP TABLE offline_event_queue_v2;
DROP TABLE offline_lease_items_v2;

CREATE TRIGGER offline_lease_item_update_rejected
BEFORE UPDATE ON offline_lease_items
BEGIN
  SELECT RAISE(ABORT, 'offline lease items are immutable');
END;
CREATE TRIGGER offline_lease_item_delete_rejected
BEFORE DELETE ON offline_lease_items
BEGIN
  SELECT RAISE(ABORT, 'offline lease items are immutable');
END;
CREATE TRIGGER offline_queue_immutable_fields
BEFORE UPDATE ON offline_event_queue
WHEN NEW.device_sequence <> OLD.device_sequence
  OR NEW.work_event_id <> OLD.work_event_id
  OR NEW.receipt_id <> OLD.receipt_id
  OR NEW.lease_id <> OLD.lease_id
  OR NEW.lease_item_id <> OLD.lease_item_id
  OR NEW.command_json <> OLD.command_json
  OR NEW.serialized_bytes <> OLD.serialized_bytes
BEGIN
  SELECT RAISE(ABORT, 'offline queue evidence is immutable');
END;
CREATE TRIGGER offline_lease_generation_immutable_fields
BEFORE UPDATE ON offline_lease_generations
WHEN NEW.lease_id <> OLD.lease_id
  OR NEW.installation_id <> OLD.installation_id
  OR NEW.identity_binding_id <> OLD.identity_binding_id
  OR NEW.organization_id <> OLD.organization_id
  OR NEW.user_id <> OLD.user_id
  OR NEW.membership_id <> OLD.membership_id
  OR NEW.membership_row_version <> OLD.membership_row_version
  OR NEW.membership_role <> OLD.membership_role
  OR NEW.issued_at <> OLD.issued_at
  OR NEW.expires_at <> OLD.expires_at
  OR NEW.configuration_revision <> OLD.configuration_revision
  OR NEW.item_count <> OLD.item_count
  OR NEW.serialized_bytes <> OLD.serialized_bytes
  OR NEW.manifest_digest <> OLD.manifest_digest
  OR NEW.activation_boot_marker <> OLD.activation_boot_marker
  OR NEW.activation_monotonic_milliseconds <> OLD.activation_monotonic_milliseconds
  OR NEW.lease_schema_version <> OLD.lease_schema_version
  OR NEW.manifest_version <> OLD.manifest_version
BEGIN
  SELECT RAISE(ABORT, 'offline lease generation is immutable');
END;
`;

const OFFLINE_SCHEMA_V3_TO_V4 = `
DROP TRIGGER offline_queue_immutable_fields;
DROP TRIGGER offline_lease_item_update_rejected;
DROP TRIGGER offline_lease_item_delete_rejected;
ALTER TABLE offline_event_queue RENAME TO offline_event_queue_v3;
ALTER TABLE offline_lease_items RENAME TO offline_lease_items_v3;

CREATE TABLE offline_lease_items (
  lease_id TEXT NOT NULL REFERENCES offline_lease_generations (lease_id),
  item_id TEXT NOT NULL,
  item_type TEXT NOT NULL CHECK (
    item_type IN ('nfc_assignment', 'manual_target', 'manual_break')
  ),
  subject_type TEXT NOT NULL CHECK (subject_type IN ('work', 'break')),
  lookup_value TEXT CHECK (lookup_value IS NULL OR length(lookup_value) = 64),
  assignment_id TEXT,
  nfc_tag_id TEXT,
  target_type TEXT CHECK (target_type IN ('customer', 'project', 'general_work')),
  target_id TEXT,
  display_name TEXT NOT NULL,
  assignment_row_version INTEGER CHECK (
    assignment_row_version IS NULL OR assignment_row_version > 0
  ),
  target_row_version INTEGER CHECK (
    target_row_version IS NULL OR target_row_version > 0
  ),
  CHECK (
    (item_type = 'nfc_assignment' AND subject_type = 'work'
      AND lookup_value IS NOT NULL AND assignment_id IS NOT NULL
      AND nfc_tag_id IS NOT NULL AND target_type = 'customer'
      AND target_id IS NOT NULL)
    OR
    (item_type = 'nfc_assignment' AND subject_type = 'break'
      AND lookup_value IS NOT NULL AND assignment_id IS NOT NULL
      AND nfc_tag_id IS NOT NULL AND target_type IS NULL AND target_id IS NULL
      AND target_row_version IS NULL)
    OR
    (item_type = 'manual_target' AND subject_type = 'work'
      AND lookup_value IS NULL AND assignment_id IS NULL AND nfc_tag_id IS NULL
      AND target_type IS NOT NULL AND target_id IS NOT NULL
      AND target_row_version IS NOT NULL)
    OR
    (item_type = 'manual_break' AND subject_type = 'break'
      AND lookup_value IS NULL AND assignment_id IS NULL AND nfc_tag_id IS NULL
      AND target_type IS NULL AND target_id IS NULL
      AND assignment_row_version IS NULL AND target_row_version IS NULL)
  ),
  PRIMARY KEY (lease_id, item_id),
  UNIQUE (lease_id, lookup_value)
) STRICT;

INSERT INTO offline_lease_items (
  lease_id, item_id, item_type, subject_type, lookup_value, assignment_id,
  nfc_tag_id, target_type, target_id, display_name, assignment_row_version,
  target_row_version
)
SELECT lease_id, item_id, item_type, 'work', lookup_value, assignment_id,
       nfc_tag_id, target_type, target_id, display_name, assignment_row_version,
       target_row_version
FROM offline_lease_items_v3;

CREATE TABLE offline_event_queue (
  device_sequence INTEGER PRIMARY KEY CHECK (device_sequence > 0),
  work_event_id TEXT NOT NULL UNIQUE,
  receipt_id TEXT NOT NULL UNIQUE,
  lease_id TEXT NOT NULL,
  lease_item_id TEXT NOT NULL,
  command_json TEXT NOT NULL,
  serialized_bytes INTEGER NOT NULL CHECK (serialized_bytes BETWEEN 1 AND 4096),
  queue_state TEXT NOT NULL CHECK (
    queue_state IN ('pending', 'in_flight', 'retry_wait', 'protected_review_predecessor')
  ),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at INTEGER,
  FOREIGN KEY (lease_id, lease_item_id)
    REFERENCES offline_lease_items (lease_id, item_id)
) STRICT;
INSERT INTO offline_event_queue SELECT * FROM offline_event_queue_v3;
DROP TABLE offline_event_queue_v3;
DROP TABLE offline_lease_items_v3;

CREATE TRIGGER offline_lease_item_update_rejected
BEFORE UPDATE ON offline_lease_items
BEGIN SELECT RAISE(ABORT, 'offline lease items are immutable'); END;
CREATE TRIGGER offline_lease_item_delete_rejected
BEFORE DELETE ON offline_lease_items
BEGIN SELECT RAISE(ABORT, 'offline lease items are immutable'); END;
CREATE TRIGGER offline_queue_immutable_fields
BEFORE UPDATE ON offline_event_queue
WHEN NEW.device_sequence <> OLD.device_sequence
  OR NEW.work_event_id <> OLD.work_event_id
  OR NEW.receipt_id <> OLD.receipt_id
  OR NEW.lease_id <> OLD.lease_id
  OR NEW.lease_item_id <> OLD.lease_item_id
  OR NEW.command_json <> OLD.command_json
  OR NEW.serialized_bytes <> OLD.serialized_bytes
BEGIN SELECT RAISE(ABORT, 'offline queue evidence is immutable'); END;
`;

const OFFLINE_SCHEMA_V4_TO_V5 = `
DROP TRIGGER offline_queue_immutable_fields;
ALTER TABLE offline_event_queue RENAME TO offline_event_queue_v4;
CREATE TABLE offline_event_queue (
  device_sequence INTEGER PRIMARY KEY CHECK (device_sequence > 0),
  work_event_id TEXT NOT NULL UNIQUE,
  receipt_id TEXT NOT NULL UNIQUE,
  lease_id TEXT NOT NULL,
  lease_item_id TEXT NOT NULL,
  command_json TEXT NOT NULL,
  serialized_bytes INTEGER NOT NULL CHECK (serialized_bytes BETWEEN 1 AND 4096),
  queue_state TEXT NOT NULL CHECK (
    queue_state IN ('pending', 'in_flight', 'retry_wait', 'protected_review_predecessor',
      'confirmed_awaiting_archive')
  ),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at INTEGER,
  FOREIGN KEY (lease_id, lease_item_id)
    REFERENCES offline_lease_items (lease_id, item_id)
) STRICT;
INSERT INTO offline_event_queue SELECT * FROM offline_event_queue_v4;
DROP TABLE offline_event_queue_v4;
CREATE TRIGGER offline_queue_immutable_fields
BEFORE UPDATE ON offline_event_queue
WHEN NEW.device_sequence <> OLD.device_sequence
  OR NEW.work_event_id <> OLD.work_event_id
  OR NEW.receipt_id <> OLD.receipt_id
  OR NEW.lease_id <> OLD.lease_id
  OR NEW.lease_item_id <> OLD.lease_item_id
  OR NEW.command_json <> OLD.command_json
  OR NEW.serialized_bytes <> OLD.serialized_bytes
BEGIN SELECT RAISE(ABORT, 'offline queue evidence is immutable'); END;
`;

export const OFFLINE_SCHEMA_V5 = OFFLINE_SCHEMA_V4 + OFFLINE_SCHEMA_V4_TO_V5;

// Copy by name: upgraded V1–V3 databases have a different physical column order.
const OFFLINE_SCHEMA_V5_TO_V6 = `
CREATE TABLE offline_lease_generations_v6 (
  lease_id TEXT PRIMARY KEY,
  installation_id TEXT NOT NULL,
  identity_binding_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  membership_id TEXT NOT NULL,
  membership_row_version INTEGER NOT NULL CHECK (membership_row_version > 0),
  membership_role TEXT NOT NULL CHECK (membership_role IN ('administrator', 'standortleitung', 'employee')),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  configuration_revision TEXT NOT NULL CHECK (length(configuration_revision) = 64),
  item_count INTEGER NOT NULL CHECK (item_count BETWEEN 0 AND 4096),
  serialized_bytes INTEGER NOT NULL CHECK (serialized_bytes BETWEEN 0 AND 4194304),
  manifest_digest TEXT NOT NULL CHECK (length(manifest_digest) = 64),
  activation_boot_marker TEXT NOT NULL CHECK (length(activation_boot_marker) BETWEEN 1 AND 256),
  activation_monotonic_milliseconds INTEGER NOT NULL CHECK (activation_monotonic_milliseconds >= 0),
  lease_schema_version INTEGER NOT NULL DEFAULT 1 CHECK (lease_schema_version IN (1, 2)),
  manifest_version INTEGER NOT NULL DEFAULT 1 CHECK (manifest_version IN (1, 2)),
  generation_state TEXT NOT NULL CHECK (generation_state IN ('assembling', 'active', 'retired')),
  CHECK (lease_schema_version = manifest_version)
) STRICT;

INSERT INTO offline_lease_generations_v6 (
  lease_id, installation_id, identity_binding_id, organization_id, user_id,
  membership_id, membership_row_version, membership_role, issued_at, expires_at,
  configuration_revision, item_count, serialized_bytes, manifest_digest,
  activation_boot_marker, activation_monotonic_milliseconds,
  lease_schema_version, manifest_version, generation_state
) SELECT
  lease_id, installation_id, identity_binding_id, organization_id, user_id,
  membership_id, membership_row_version, membership_role, issued_at, expires_at,
  configuration_revision, item_count, serialized_bytes, manifest_digest,
  activation_boot_marker, activation_monotonic_milliseconds,
  lease_schema_version, manifest_version, generation_state
FROM offline_lease_generations;
DROP TABLE offline_lease_generations;
ALTER TABLE offline_lease_generations_v6 RENAME TO offline_lease_generations;
CREATE UNIQUE INDEX one_active_offline_lease
  ON offline_lease_generations (generation_state)
  WHERE generation_state = 'active';
CREATE TRIGGER offline_lease_generation_immutable_fields
BEFORE UPDATE ON offline_lease_generations
WHEN NEW.lease_id <> OLD.lease_id
  OR NEW.installation_id <> OLD.installation_id
  OR NEW.identity_binding_id <> OLD.identity_binding_id
  OR NEW.organization_id <> OLD.organization_id
  OR NEW.user_id <> OLD.user_id
  OR NEW.membership_id <> OLD.membership_id
  OR NEW.membership_row_version <> OLD.membership_row_version
  OR NEW.membership_role <> OLD.membership_role
  OR NEW.issued_at <> OLD.issued_at
  OR NEW.expires_at <> OLD.expires_at
  OR NEW.configuration_revision <> OLD.configuration_revision
  OR NEW.item_count <> OLD.item_count
  OR NEW.serialized_bytes <> OLD.serialized_bytes
  OR NEW.manifest_digest <> OLD.manifest_digest
  OR NEW.activation_boot_marker <> OLD.activation_boot_marker
  OR NEW.activation_monotonic_milliseconds <> OLD.activation_monotonic_milliseconds
  OR NEW.lease_schema_version <> OLD.lease_schema_version
  OR NEW.manifest_version <> OLD.manifest_version
BEGIN
  SELECT RAISE(ABORT, 'offline lease generation is immutable');
END;

`;

export const OFFLINE_SCHEMA_V6 = OFFLINE_SCHEMA_V5 + OFFLINE_SCHEMA_V5_TO_V6;

function isTransferFailureReason(reason: string): boolean {
  return ['event_content_conflict','sequence_content_conflict','lease_binding_conflict','receipt_metadata_conflict','invalid_response'].includes(reason)
    || /^http_[45][0-9]{2}$/.test(reason);
}

function isQuarantinableFailureReason(reason: string): boolean {
  return ['event_content_conflict','sequence_content_conflict','lease_binding_conflict',
    'receipt_metadata_conflict','invalid_response','http_400','http_409','http_422'].includes(reason);
}

const OFFLINE_SCHEMA_V6_TO_V7 = `
CREATE TABLE offline_quarantine_reports (
  work_event_id TEXT PRIMARY KEY REFERENCES offline_protected_quarantine(quarantine_id),
  receipt_id TEXT NOT NULL, device_sequence INTEGER NOT NULL CHECK(device_sequence>0),
  evidence_sha256 TEXT NOT NULL CHECK(length(evidence_sha256)=64)
);
CREATE TRIGGER offline_quarantine_reports_update_rejected BEFORE UPDATE ON offline_quarantine_reports
BEGIN SELECT RAISE(ABORT,'Reported evidence is immutable'); END;
CREATE TRIGGER offline_quarantine_reports_delete_rejected BEFORE DELETE ON offline_quarantine_reports
BEGIN SELECT RAISE(ABORT,'Reported evidence is immutable'); END;
`;
export const OFFLINE_SCHEMA_V7 = OFFLINE_SCHEMA_V6 + OFFLINE_SCHEMA_V6_TO_V7;

// D-159 adds no table or history. The existing installation owner has one nullable checkpoint.
export const OFFLINE_SCHEMA_V7_TO_V8 = `ALTER TABLE offline_owner ADD COLUMN confirmed_own_time_json TEXT;`;
export const OFFLINE_SCHEMA_V8 = OFFLINE_SCHEMA_V7 + OFFLINE_SCHEMA_V7_TO_V8;
const OFFLINE_SCHEMA_V9_TO_V10 = 'ALTER TABLE offline_owner ADD COLUMN work_mode_enabled INTEGER NOT NULL DEFAULT 0 CHECK(work_mode_enabled IN (0,1));';
export const OFFLINE_SCHEMA_V9 = OFFLINE_SCHEMA_V8 + OFFLINE_SCHEMA_V8_TO_V9;
export const OFFLINE_SCHEMA_V10 = OFFLINE_SCHEMA_V9 + OFFLINE_SCHEMA_V9_TO_V10;

const OFFLINE_SCHEMA_V10_TO_V11 = `
CREATE TABLE offline_branding (
  singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
  organization_id TEXT NOT NULL, user_id TEXT NOT NULL, membership_id TEXT NOT NULL,
  organization_name TEXT NOT NULL, light_accent TEXT NOT NULL, light_logo TEXT NOT NULL,
  dark_accent TEXT NOT NULL, dark_logo TEXT NOT NULL, etag TEXT
) STRICT;`;
export const OFFLINE_SCHEMA_V11 = OFFLINE_SCHEMA_V10 + OFFLINE_SCHEMA_V10_TO_V11;

// D-117/D-121: a conditional stop cannot have a device sequence yet. Later taps
// wait behind it, in local order, until the same transaction that settles the break.
const OFFLINE_SCHEMA_V11_TO_V12 = `
CREATE TABLE offline_deferred_capture (
  position INTEGER PRIMARY KEY,
  break_id TEXT NOT NULL,
  conditional_stop INTEGER NOT NULL CHECK(conditional_stop IN (0,1)),
  draft_json TEXT NOT NULL,
  serialized_bytes INTEGER NOT NULL
) STRICT;
`;
export const OFFLINE_SCHEMA_V12 = OFFLINE_SCHEMA_V11 + OFFLINE_SCHEMA_V11_TO_V12;

function validConfirmedOwnTime(value:unknown):value is ConfirmedOwnTime {
  if(!isRecord(value)||!['activeTimeId,breakStartedAt,confirmedAt,startedAt,target','activeTimeId,breakStartedAt,confirmedAt,startedAt,target,workMode'].includes(Object.keys(value).sort().join(','))
    || ('workMode' in value && value.workMode !== null && value.workMode !== 'online' && value.workMode !== 'onsite')
    ||!isOfflineIsoTimestamp(value.confirmedAt))return false;
  if(value.activeTimeId===null)return value.target===null&&value.startedAt===null&&value.breakStartedAt===null;
  if(!isCanonicalOfflineUuid(value.activeTimeId)||!isOfflineIsoTimestamp(value.startedAt)||Date.parse(value.startedAt)>Date.parse(value.confirmedAt)
    ||!(value.breakStartedAt===null||isOfflineIsoTimestamp(value.breakStartedAt)&&Date.parse(value.breakStartedAt)>=Date.parse(value.startedAt)&&Date.parse(value.breakStartedAt)<=Date.parse(value.confirmedAt)))return false;
  const target=value.target;
  return isRecord(target)&&Object.keys(target).sort().join(',')==='displayName,targetId,targetType'
    &&['customer','project','general_work'].includes(String(target.targetType))&&isCanonicalOfflineUuid(target.targetId)
    &&typeof target.displayName==='string'&&target.displayName.length>0;
}
