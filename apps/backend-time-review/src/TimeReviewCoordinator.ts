import {monthError,monthPage} from './monthClose.js';
import {isMonthClosePage, isMonthCloseRequest, type MonthCloseRequest, SELF_TIME_PAGE_SIZE, isSelfTimeChangesRequest, isSelfTimeChangesPage, type SelfTimeChangesRequest} from '@taptime/time-review-contract';
import { parseRestoreReviewRequestV2 } from '@taptime/time-review-contract';
import { RECOVERY_REVIEW_MAXIMUM_RESPONSE_BYTES } from '@taptime/time-review-contract';
import { parseReviewItemQueryResponseV5, parseRestoreReviewRequest, parseRestoreReviewReceipt, type RestoreReviewRequest, type RestoreReviewReceipt, type TimeReviewWriteResult } from '@taptime/time-review-contract';
import { parseReviewDaysRequest, REVIEW_DAYS_MAXIMUM_ROWS, type ReviewDaysRequest } from '@taptime/time-review-contract';
import { reviewDaysPosition, reviewDaysPage, type ReviewDayRow } from './reviewDays.js';
import { boundedSearchPage, createSearchContext, searchTargetRank } from '@taptime/mobile-work-contract/server-search';
import type { SearchRequests, SearchReadResult } from '@taptime/mobile-work-contract';
import { isOrganizationPausedError } from '@taptime/backend-identity';
import { isBackfillTargetQueryRequest, isWorkTargetType, isCanonicalUuid, type BackfillTargetQueryRequest, type MobileWorkTargetQueryResponse, type SafeWorkTarget, isTimeRecordDetails } from '@taptime/mobile-work-contract';
import { createHash } from 'node:crypto';
import type { AccessTokenVerifier } from '@taptime/backend-identity';
import {
  canonicalTimeReviewCommandPayload,
  isTimeReviewRole,
  parseReviewItemQueryResponseV4,
  isCanonicalTimeReviewTimestamp,
  isCanonicalTimeReviewUuid,
  validateReviewAdjudicationRequest,
  validateReviewItemQueryRequest,
  validateTimeRecordCorrectionRequest, validateTimeRecordCorrectionRequestV2, validateTimeRecordCorrectionRequestV3,
  validateTimeRecordQueryRequest,
  type TimeReviewReadResult,
  type CorrectedTimeRecord,
  type ReviewAdjudicationReceipt,
  type ReviewItemProjection,
  type TimeRecordProjection,
  type TimeRecordProjectionV2,
  type ReviewItemProjectionV2,
  type ReviewItemProjectionV4,
} from '@taptime/time-review-contract';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type {
  AuthenticatedTimeReviewCommand,
  TimeReviewCoordinatorControls,
  TimeReviewPort,
} from './types.js';

export const TIME_REVIEW_IDENTITY_RESOLVER_ROLE = 'taptime_identity_resolver';
export const TIME_REVIEW_READER_ROLE = 'taptime_time_review_reader';
export const TIME_REVIEW_WRITER_ROLE = 'taptime_time_review_writer';

const DEFAULT_DEADLINE_MILLISECONDS = 8_000;
const DEADLINE_SAFETY_MILLISECONDS = 100;

interface ActorRow extends QueryResultRow {
  readonly user_id: string;
  readonly organization_id: string;
  readonly membership_id: string;
  readonly membership_role: string;
}

interface TimeRecordRow extends QueryResultRow {
  readonly time_record_id: string;
  readonly employee_membership_id: string | null;
  readonly employee_display_name: string | null;
  readonly customer_id: string | null;
  readonly customer_display_name: string | null;
  readonly source: 'canonical' | 'recovered';
  readonly status: 'started' | 'stopped';
  readonly started_at: Date;
  readonly stopped_at: Date | null;
  readonly base_row_version: string;
  readonly effective_revision_number: string;
  readonly overlaps_another_record: boolean;
}

interface TimeRecordRowV2 extends QueryResultRow {
  readonly time_record_id: string;
  readonly employee_membership_id: string | null;
  readonly employee_display_name: string | null;
  readonly target_type: 'customer' | 'project' | 'general_work';
  readonly target_id: string;
  readonly target_display_name: string;
  readonly source: 'canonical' | 'recovered';
  readonly status: 'started' | 'stopped';
  readonly started_via: 'nfc' | 'manual' | null;
  readonly stopped_via: 'nfc' | 'manual' | 'administration' | null;
  readonly started_at: Date;
  readonly stopped_at: Date | null;
  readonly base_row_version: string;
  readonly effective_revision_number: string;
  readonly overlaps_another_record: boolean;
}

interface ReviewItemRow extends QueryResultRow {
  readonly review_item_id: string;
  readonly source_family: 'offline_v2' | 'server_legacy';
  readonly employee_user_id: string;
  readonly employee_membership_id: string | null;
  readonly employee_display_name: string | null;
  readonly customer_id: string | null;
  readonly customer_display_name: string | null;
  readonly occurred_at: Date;
  readonly recorded_at: Date;
  readonly review_reason: ReviewItemProjection['reviewReason'];
  readonly device_sequence: string | null;
  readonly predecessor_blocked: boolean;
}

interface ReviewItemRowV2 extends QueryResultRow {
  readonly review_item_id: string;
  readonly source_family: 'offline_v2' | 'server_legacy';
  readonly employee_user_id: string;
  readonly employee_membership_id: string | null;
  readonly employee_display_name: string | null;
  readonly target_type: 'customer' | 'project' | 'general_work';
  readonly target_id: string;
  readonly target_display_name: string;
  readonly trigger_type: 'nfc' | 'manual';
  readonly occurred_at: Date;
  readonly recorded_at: Date;
  readonly review_reason: ReviewItemProjectionV2['reviewReason'];
  readonly device_sequence: string | null;
  readonly predecessor_blocked: boolean;
}

interface ReviewItemRowV4 extends Omit<ReviewItemRowV2, 'target_id' | 'target_type' | 'review_reason' | 'source_family'> {
  readonly target_id: string | null;
  readonly target_type: ReviewItemProjectionV4['targetType'];
  readonly review_reason: string;
  readonly source_family: ReviewItemProjectionV4['source'];
  readonly cursor_recorded_at: string;
}

interface CorrectionRow extends QueryResultRow {
  readonly result_status: string;
  readonly time_record_id: string | null;
  readonly revision_number: string | null;
  readonly effective_started_at: Date | null;
  readonly effective_stopped_at: Date | null;
  readonly idempotent_retry: boolean;
}

interface AdjudicationRow extends QueryResultRow {
  readonly result_status: string;
  readonly resolution: ReviewAdjudicationReceipt['resolution'];
  readonly adjudicated_review_item_ids: string[] | null;
  readonly time_record_id: string | null;
  readonly revision_number: string | null;
  readonly idempotent_retry: boolean;
}

interface CursorValue {
  readonly recordedAt: string;
  readonly id: string;
}

export class TimeReviewCoordinator implements TimeReviewPort {
  constructor(
    private readonly readPool: Pool,
    private readonly writePool: Pool,
    private readonly accessTokenVerifier: AccessTokenVerifier,
  ) {}

  async querySearch(kind: 'backfill_targets', command: AuthenticatedTimeReviewCommand<SearchRequests['backfill_targets']>): Promise<SearchReadResult<'backfill_targets'>> {
    const context = createSearchContext(kind, command.request);
    if (!context) return { status: 'invalid_request' };
    const { request, after } = context;
    const result = await this.withTimeManager(this.readPool, command.accessToken, request.expectedMembershipId, TIME_REVIEW_READER_ROLE, {}, async (client, actor) => {
      const rows = (await client.query<{ target_type: SafeWorkTarget['targetType']; target_id: string; display_name: string; assigned: boolean }>(
        'SELECT * FROM taptime_server.read_time_backfill_targets_v3($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [actor.organization_id, actor.user_id, actor.membership_id, request.targetMembershipId, after?.rank ?? null, after?.name ?? null, after?.id ?? null, request.limit + 1, request.search, request.assignedOnly ?? false])).rows;
      return { status: 'succeeded' as const, response: boundedSearchPage(rows, request.limit,
        (page, nextCursor) => ({ targets: page.map(row => ({ targetType: row.target_type, targetId: row.target_id, displayName: row.display_name, assignedToPerson: row.assigned })), nextCursor }),
        row => context.cursor({ name: row.display_name, id: row.target_id, rank: searchTargetRank(row.target_type) })) };
    });
    return result;
  }

  async queryBackfillTargets(
    command: AuthenticatedTimeReviewCommand<BackfillTargetQueryRequest>,
    controls: TimeReviewCoordinatorControls = {},
  ): Promise<TimeReviewReadResult<MobileWorkTargetQueryResponse>> {
    const request=command.request;
    if(!isBackfillTargetQueryRequest(request)) return {status:'unavailable'};
    let afterType:string|null=null,afterId:string|null=null;
    if(request.cursor!==null) {
      try {
        const text=Buffer.from(request.cursor,'base64url').toString('utf8');
        const cursor:unknown=JSON.parse(text);
        if(Buffer.from(text).toString('base64url')!==request.cursor || !Array.isArray(cursor)
          || cursor.length!==3 || cursor[0]!==request.targetMembershipId
          || !isWorkTargetType(cursor[1]) || !isCanonicalUuid(cursor[2])) return {status:'unavailable'};
        afterType=cursor[1];afterId=cursor[2];
      } catch {return {status:'unavailable'};}
    }
    return this.withTimeManager(this.readPool,command.accessToken,request.expectedMembershipId,TIME_REVIEW_READER_ROLE,controls,
      async(client,actor)=>{
        const rows=(await client.query<{target_type:SafeWorkTarget['targetType'];target_id:string;display_name:string}>(
          'SELECT * FROM taptime_server.read_time_backfill_targets_v1($1,$2,$3,$4,$5,$6,$7)',
          [actor.organization_id,actor.user_id,actor.membership_id,request.targetMembershipId,afterType,afterId,request.limit+1],
        )).rows;
        const visible=rows.slice(0,request.limit),last=visible.at(-1);
        return {status:'ready' as const,value:{
          targets:visible.map(row=>({targetType:row.target_type,targetId:row.target_id,displayName:row.display_name})),
          nextCursor:rows.length>request.limit && last
            ? Buffer.from(JSON.stringify([request.targetMembershipId,last.target_type,last.target_id])).toString('base64url') : null,
        }};
      });
  }

  async monthClose(command: AuthenticatedTimeReviewCommand<MonthCloseRequest>, close: boolean,
    controls: TimeReviewCoordinatorControls = {}): ReturnType<NonNullable<TimeReviewPort['monthClose']>> {
    const {request} = command;
    if (!isMonthCloseRequest(request, close)) return {status:'invalid_request'};
    return this.withTimeManager(close ? this.writePool : this.readPool, command.accessToken, request.expectedMembershipId,
      close ? TIME_REVIEW_WRITER_ROLE : TIME_REVIEW_READER_ROLE, controls, async (client,actor) => {
        if (actor.membership_role!=='administrator') return {status:'authority_rejected' as const};
        const period=request.month+'-01';
        const {rows}=close
          ? await client.query('SELECT taptime_server.close_month_v1($1,$2) AS page',[period,request.overlapVersion??''])
          : await client.query('SELECT taptime_server.read_month_close_v1($1,$2,$3) AS page',
            [period,request.cursor?.at??null,request.cursor?.id??null]);
        const page=monthPage(rows[0].page,request.noticeOffset);
        if (!isMonthClosePage(page) || page.month!==request.month) throw new Error('Invalid month close');
        return {status:'ready' as const,value:page};
      });
  }

  async querySelfTimeChanges(command:AuthenticatedTimeReviewCommand<SelfTimeChangesRequest>, controls:TimeReviewCoordinatorControls={}) {
    const request=command.request;
    if (!isSelfTimeChangesRequest(request)) return {status:'invalid_request' as const};
    return this.withTimeManager(this.readPool,command.accessToken,request.expectedMembershipId,TIME_REVIEW_READER_ROLE,controls,async client=>{
      const {rows}=await client.query(
        'SELECT id,changed_at AS at,person,kind,before_value AS before,after_value AS after FROM taptime_server.read_self_time_changes_v1($1,$2,$3,$4)',
        [request.month+'-01',request.cursor?.at??null,request.cursor?.id??null,SELF_TIME_PAGE_SIZE+1]);
      const changes=rows.slice(0,SELF_TIME_PAGE_SIZE), last=changes.at(-1);
      const page={changes,nextCursor:rows.length>changes.length && last ? {at:last.at,id:last.id} : null};
      if (!isSelfTimeChangesPage(page)) throw new Error('Invalid self time history');
      return {status:'ready' as const,value:page};
    });
  }

  async queryReviewDays(command: AuthenticatedTimeReviewCommand<ReviewDaysRequest>, controls: TimeReviewCoordinatorControls = {}, version: 1 | 2 | 3 = 1): ReturnType<NonNullable<TimeReviewPort['queryReviewDays']>> {
    const request = parseReviewDaysRequest(command.request);
    if (!request) return { status: 'invalid_request' };
    const position = reviewDaysPosition(request);
    if (position === undefined) return { status: 'invalid_request' };
    return this.withTimeManager(this.readPool, command.accessToken, request.expectedMembershipId, TIME_REVIEW_READER_ROLE, controls,
      async client => {
        const rows = (await client.query<ReviewDayRow>(
          `SELECT * FROM taptime_server.read_review_days_v${version}($1,$2,$3,$4,$5,$6)`,
          [request.reviewItemIds, ...(position ?? [null, null, null, null]), REVIEW_DAYS_MAXIMUM_ROWS + 1],
        )).rows;
        return { status: 'ready' as const, value: reviewDaysPage(request, rows, version === 3) };
      });
  }

  async queryReviewDaysV2(command: AuthenticatedTimeReviewCommand<ReviewDaysRequest>, controls: TimeReviewCoordinatorControls = {}) {
    return this.queryReviewDays(command, controls, command.includeWorkMode ? 3 : 2);
  }

  async resolveRestoreReview(command: AuthenticatedTimeReviewCommand<RestoreReviewRequest>, controls: TimeReviewCoordinatorControls = {}): Promise<TimeReviewWriteResult<RestoreReviewReceipt>> {
    const request = (command.includeWorkMode ? parseRestoreReviewRequestV2 : parseRestoreReviewRequest)(command.request);
    if (!request) return { status: 'invalid_evidence' };
    return this.withTimeManager(this.writePool, command.accessToken, request.expectedMembershipId, TIME_REVIEW_WRITER_ROLE, controls,
      async client => {
        const row: unknown = (await client.query(`SELECT taptime_server.resolve_restore_review_v${command.includeWorkMode ? 2 : 1}($1::jsonb) AS value`, [JSON.stringify(request)])).rows[0]?.value;
        const receipt = parseRestoreReviewReceipt(row);
        if (receipt) return { status: 'committed' as const, value: receipt };
        if (typeof row === 'object' && row !== null && 'status' in row) {
          switch (row.status) {
            case 'authority_rejected': case 'after_departure': case 'conflict': case 'command_id_conflict':
            case 'outside_window': case 'overlap': case 'review_open':
            case 'invalid_evidence': case 'invalid_interval': case 'reason_required': case 'not_adjustable':
              return { status: row.status };
          }
        }
        throw new Error('Invalid recovery review result');
      },false,monthError);
  }

  async queryTimeRecords(
    command: AuthenticatedTimeReviewCommand<Parameters<TimeReviewPort['queryTimeRecords']>[0]['request']>,
    controls: TimeReviewCoordinatorControls = {},
  ): ReturnType<TimeReviewPort['queryTimeRecords']> {
    const validation = validateTimeRecordQueryRequest(command.request);
    if (validation.status === 'invalid_request') return { status: 'unavailable' };
    const cursor = decodeCursor(validation.request.cursor);
    if (cursor === undefined) return { status: 'unavailable' };
    return this.withTimeManager(
      this.readPool,
      command.accessToken,
      validation.request.expectedMembershipId,
      TIME_REVIEW_READER_ROLE,
      controls,
      async (client, actor) => {
        const result = await client.query<TimeRecordRow>(
          `SELECT time_record_id, employee_membership_id, employee_display_name,
                  customer_id, customer_display_name, source, status, started_at,
                  stopped_at, base_row_version, effective_revision_number,
                  overlaps_another_record
           FROM taptime_server.read_effective_time_records_v1(
             $1, $2, $3, $4::timestamptz, $5::timestamptz,
             $6::timestamptz, $7::uuid, $8
           )`,
          [
            actor.organization_id,
            actor.user_id,
            actor.membership_id,
            validation.request.fromInclusive,
            validation.request.toExclusive,
            cursor?.recordedAt ?? null,
            cursor?.id ?? null,
            validation.request.limit + 1,
          ],
        );
        const visible = result.rows.slice(0, validation.request.limit);
        const last = visible.at(-1);
        return {
          status: 'ready' as const,
          value: Object.freeze({
            records: Object.freeze(visible.map(mapTimeRecord)),
            nextCursor: result.rows.length > validation.request.limit && last !== undefined
              ? encodeCursor(last.started_at, last.time_record_id)
              : null,
          }),
        };
      },
    );
  }

  async queryTimeRecordsV2(
    command: AuthenticatedTimeReviewCommand<Parameters<TimeReviewPort['queryTimeRecords']>[0]['request']>,
    controls: TimeReviewCoordinatorControls = {},
  ) {
    const validation = validateTimeRecordQueryRequest(command.request);
    if (validation.status === 'invalid_request') return { status: 'unavailable' as const };
    const cursor = decodeCursor(validation.request.cursor);
    if (cursor === undefined) return { status: 'unavailable' as const };
    return this.withTimeManager(
      this.readPool,
      command.accessToken,
      validation.request.expectedMembershipId,
      TIME_REVIEW_READER_ROLE,
      controls,
      async (client, actor) => {
        const baseQuery = `SELECT time_record_id, employee_membership_id, employee_display_name,
                  target_type, target_id, target_display_name, source, status,
                  started_via, stopped_via, started_at, stopped_at, base_row_version,
                  effective_revision_number, overlaps_another_record
           FROM taptime_server.read_effective_time_records_v2(
             $1, $2, $3, $4::timestamptz, $5::timestamptz,
             $6::timestamptz, $7::uuid, $8
           )`;
        const result = await client.query<TimeRecordRowV2 & {details?:unknown}>(
          command.includeTimeDetails ? `WITH page AS MATERIALIZED (${baseQuery}),
            details AS MATERIALIZED (SELECT * FROM taptime_server.read_time_record_details_v${command.includeWorkMode ? 2 : 1}(
              ARRAY(SELECT time_record_id FROM page)))
            SELECT page.*,details.details FROM page LEFT JOIN details USING(time_record_id)
            ORDER BY page.started_at,page.time_record_id` : baseQuery,
          [
            actor.organization_id,
            actor.user_id,
            actor.membership_id,
            validation.request.fromInclusive,
            validation.request.toExclusive,
            cursor?.recordedAt ?? null,
            cursor?.id ?? null,
            validation.request.limit + 1,
          ],
        );
        const visible = result.rows.slice(0, validation.request.limit);
        const last = visible.at(-1);
        return {
          status: 'ready' as const,
          value: Object.freeze({
            records: Object.freeze(visible.map(row=>{
              const record=mapTimeRecordV2(row,command.includeTimeDetails);
              if(!command.includeTimeDetails) return record;
              if(!isTimeRecordDetails(row.details, command.includeWorkMode)) throw new Error('Missing time details');
              return Object.freeze({...record,details:row.details});
            })),
            nextCursor: result.rows.length > validation.request.limit && last !== undefined
              ? encodeCursor(last.started_at, last.time_record_id)
              : null,
          }),
        };
      },
    );
  }

  async correctTimeRecord(
    command: AuthenticatedTimeReviewCommand<Parameters<TimeReviewPort['correctTimeRecord']>[0]['request']>,
    controls: TimeReviewCoordinatorControls = {},
  ): ReturnType<TimeReviewPort['correctTimeRecord']> {
    const targetValidation = command.includeTarget ? validateTimeRecordCorrectionRequestV3(command.request) : undefined;
    const validation: ReturnType<typeof validateTimeRecordCorrectionRequestV2> = targetValidation ?? (command.includeWorkMode
      ? validateTimeRecordCorrectionRequestV2(command.request)
      : validateTimeRecordCorrectionRequest(command.request));
    if (validation.status === 'invalid_request') return { status: 'unavailable' };
    const target = targetValidation?.status === 'valid' ? targetValidation.request : undefined;
    const priorHash = digest(validation.request, validation.request.workMode);
    const requestHash = target ? createHash('sha256').update(JSON.stringify(['correction_v3',priorHash,target.targetType,target.targetId])).digest('hex') : priorHash;
    const version = target ? 3 : command.includeWorkMode ? 2 : 1;
    return this.withTimeManager(
      this.writePool,
      command.accessToken,
      validation.request.expectedMembershipId,
      TIME_REVIEW_WRITER_ROLE,
      controls,
      async (client, actor) => {
        const result = await client.query<CorrectionRow>(
          `SELECT result_status, time_record_id, revision_number, effective_started_at,
                  effective_stopped_at, idempotent_retry
           FROM taptime_server.correct_time_record_v${version}(
             $1, $2, $3, $4, $5, $6, $7, $8,
             $9::timestamptz, $10::timestamptz, $11${version >= 2 ? ', $12' : ''}${target ? ', $13, $14' : ''}
           )`,
          [
            actor.organization_id,
            actor.user_id,
            actor.membership_id,
            validation.request.commandId,
            requestHash,
            validation.request.timeRecordId,
            validation.request.expectedBaseRowVersion,
            validation.request.expectedRevisionNumber,
            validation.request.startedAt,
            validation.request.stoppedAt,
            validation.request.reason,
            ...(version >= 2 ? [validation.request.workMode ?? null] : []),
            ...(target ? [target.targetType,target.targetId] : []),
          ],
        );
        return mapCorrectionResult(requireSingleRow(result.rows));
      },
      true, monthError,
    );
  }

  async queryReviewItems(
    command: AuthenticatedTimeReviewCommand<Parameters<TimeReviewPort['queryReviewItems']>[0]['request']>,
    controls: TimeReviewCoordinatorControls = {},
  ): ReturnType<TimeReviewPort['queryReviewItems']> {
    const validation = validateReviewItemQueryRequest(command.request);
    if (validation.status === 'invalid_request') return { status: 'unavailable' };
    const cursor = decodeCursor(validation.request.cursor);
    if (cursor === undefined) return { status: 'unavailable' };
    return this.withTimeManager(
      this.readPool,
      command.accessToken,
      validation.request.expectedMembershipId,
      TIME_REVIEW_READER_ROLE,
      controls,
      async (client, actor) => {
        const result = await client.query<ReviewItemRow>(
          `SELECT review_item_id, source_family, employee_user_id,
                  employee_membership_id, employee_display_name, customer_id,
                  customer_display_name, occurred_at, recorded_at, review_reason,
                  device_sequence, predecessor_blocked
           FROM taptime_server.read_time_review_items_v1(
             $1, $2, $3, $4::timestamptz, $5::uuid, $6
           )`,
          [
            actor.organization_id,
            actor.user_id,
            actor.membership_id,
            cursor?.recordedAt ?? null,
            cursor?.id ?? null,
            validation.request.limit + 1,
          ],
        );
        const visible = result.rows.slice(0, validation.request.limit);
        const last = visible.at(-1);
        return {
          status: 'ready' as const,
          value: Object.freeze({
            items: Object.freeze(visible.map(mapReviewItem)),
            nextCursor: result.rows.length > validation.request.limit && last !== undefined
              ? encodeCursor(last.recorded_at, last.review_item_id)
              : null,
          }),
        };
      },
    );
  }

  async queryReviewItemsV5(
    command: AuthenticatedTimeReviewCommand<Parameters<TimeReviewPort['queryReviewItems']>[0]['request']>,
    controls: TimeReviewCoordinatorControls = {},
  ) {
    const validation = validateReviewItemQueryRequest(command.request);
    if (validation.status === 'invalid_request') return { status: 'unavailable' as const };
    const cursor = decodeCursor(validation.request.cursor);
    if (cursor === undefined) return { status: 'unavailable' as const };
    return this.withTimeManager(
      this.readPool,
      command.accessToken,
      validation.request.expectedMembershipId,
      TIME_REVIEW_READER_ROLE,
      controls,
      async (client, actor) => {
        const result = await client.query<ReviewItemRowV4 & { restore_reference: unknown; recovery: unknown }>(
          `SELECT review_item_id, source_family, employee_user_id,
                  employee_membership_id, employee_display_name, target_type,
                  target_id, target_display_name, trigger_type, occurred_at,
                  recorded_at, to_char(recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_recorded_at,
                  review_reason, device_sequence, predecessor_blocked, restore_reference, recovery
           FROM taptime_server.read_time_review_items_v5(
             $1, $2, $3, $4::timestamptz, $5::uuid, $6
           )`,
          [
            actor.organization_id,
            actor.user_id,
            actor.membership_id,
            cursor?.recordedAt ?? null,
            cursor?.id ?? null,
            validation.request.limit + 1,
          ],
        );
        const visible = result.rows.slice(0, validation.request.limit);
        const items = visible.map(row => ({
            reviewItemId: row.review_item_id, source: row.source_family, employeeUserId: row.employee_user_id,
            employeeMembershipId: row.employee_membership_id, employeeDisplayName: row.employee_display_name,
            targetType: row.target_type, targetId: row.target_id, targetDisplayName: row.target_display_name,
            triggerType: row.trigger_type, occurredAt: row.occurred_at.toISOString(), recordedAt: row.recorded_at.toISOString(),
            reviewReason: row.review_reason, deviceSequence: row.device_sequence === null ? null : safeInteger(row.device_sequence),
            predecessorBlocked: row.predecessor_blocked, restoreReference: row.restore_reference, recovery: row.recovery,
          }));
        const page = () => {
          const last = visible.at(-1);
          return {status:'ready',items,nextCursor:result.rows.length > visible.length && last
            ? encodeCursor(last.cursor_recorded_at,last.review_item_id) : null};
        };
        // Closure reasons and server context can exceed the byte limit before the row limit.
        // Keep a cursor at the final included row, never silently lose the rest of the page.
        while (items.length && Buffer.byteLength(JSON.stringify(page()),'utf8') > RECOVERY_REVIEW_MAXIMUM_RESPONSE_BYTES) {
          items.pop(); visible.pop();
        }
        if (result.rows.length && !items.length) throw new Error('Recovery row exceeds response limit');
        const value = parseReviewItemQueryResponseV5(page());
        if (value === null) throw new Error('Invalid review reader response');
        return {status: 'ready' as const, value};
      },
    );
  }

  async queryReviewItemsV4(
    command: AuthenticatedTimeReviewCommand<Parameters<TimeReviewPort['queryReviewItems']>[0]['request']>,
    controls: TimeReviewCoordinatorControls = {},
  ) {
    const validation = validateReviewItemQueryRequest(command.request);
    if (validation.status === 'invalid_request') return { status: 'unavailable' as const };
    const cursor = decodeCursor(validation.request.cursor);
    if (cursor === undefined) return { status: 'unavailable' as const };
    return this.withTimeManager(
      this.readPool,
      command.accessToken,
      validation.request.expectedMembershipId,
      TIME_REVIEW_READER_ROLE,
      controls,
      async (client, actor) => {
        const result = await client.query<ReviewItemRowV4>(
          `SELECT review_item_id, source_family, employee_user_id,
                  employee_membership_id, employee_display_name, target_type,
                  target_id, target_display_name, trigger_type, occurred_at,
                  recorded_at, to_char(recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_recorded_at,
                  review_reason, device_sequence, predecessor_blocked
           FROM taptime_server.read_time_review_items_v4(
             $1, $2, $3, $4::timestamptz, $5::uuid, $6
           )`,
          [
            actor.organization_id,
            actor.user_id,
            actor.membership_id,
            cursor?.recordedAt ?? null,
            cursor?.id ?? null,
            validation.request.limit + 1,
          ],
        );
        const visible = result.rows.slice(0, validation.request.limit);
        const last = visible.at(-1);
        const value = parseReviewItemQueryResponseV4({
          status: 'ready', items: visible.map(mapReviewItemV4),
          nextCursor: result.rows.length > validation.request.limit && last !== undefined
            ? encodeCursor(last.cursor_recorded_at, last.review_item_id) : null,
        });
        if (value === null) throw new Error('Invalid review reader response');
        return {status: 'ready' as const, value};
      },
    );
  }

  async queryReviewItemsV3(command: AuthenticatedTimeReviewCommand<Parameters<TimeReviewPort['queryReviewItems']>[0]['request']>, controls: TimeReviewCoordinatorControls = {}) {
    return this.queryReviewItemsV2(command, controls, true);
  }

  async queryReviewItemsV2(
    command: AuthenticatedTimeReviewCommand<Parameters<TimeReviewPort['queryReviewItems']>[0]['request']>,
    controls: TimeReviewCoordinatorControls = {},
    includeSkips = false,
  ) {
    const validation = validateReviewItemQueryRequest(command.request);
    if (validation.status === 'invalid_request') return { status: 'unavailable' as const };
    const cursor = decodeCursor(validation.request.cursor);
    if (cursor === undefined) return { status: 'unavailable' as const };
    return this.withTimeManager(
      this.readPool,
      command.accessToken,
      validation.request.expectedMembershipId,
      TIME_REVIEW_READER_ROLE,
      controls,
      async (client, actor) => {
        const result = await client.query<ReviewItemRowV2>(
          `SELECT review_item_id, source_family, employee_user_id,
                  employee_membership_id, employee_display_name, target_type,
                  target_id, target_display_name, trigger_type, occurred_at,
                  recorded_at, review_reason, device_sequence, predecessor_blocked
           FROM taptime_server.read_time_review_items_v${includeSkips ? '3' : '2'}(
             $1, $2, $3, $4::timestamptz, $5::uuid, $6
           )`,
          [
            actor.organization_id,
            actor.user_id,
            actor.membership_id,
            cursor?.recordedAt ?? null,
            cursor?.id ?? null,
            validation.request.limit + 1,
          ],
        );
        const visible = result.rows.slice(0, validation.request.limit);
        const last = visible.at(-1);
        return {
          status: 'ready' as const,
          value: Object.freeze({
            items: Object.freeze(visible.map(mapReviewItemV2)),
            nextCursor: result.rows.length > validation.request.limit && last !== undefined
              ? encodeCursor(last.recorded_at, last.review_item_id)
              : null,
          }),
        };
      },
    );
  }

  async adjudicateReviewItems(
    command: AuthenticatedTimeReviewCommand<Parameters<TimeReviewPort['adjudicateReviewItems']>[0]['request']>,
    controls: TimeReviewCoordinatorControls = {},
  ): ReturnType<TimeReviewPort['adjudicateReviewItems']> {
    const validation = validateReviewAdjudicationRequest(command.request);
    if (validation.status === 'invalid_request') return { status: 'unavailable' };
    const requestHash = digest(validation.request);
    const resolution = validation.request.resolution;
    return this.withTimeManager(
      this.writePool,
      command.accessToken,
      validation.request.expectedMembershipId,
      TIME_REVIEW_WRITER_ROLE,
      controls,
      async (client, actor) => {
        const result = await client.query<AdjudicationRow>(
          `SELECT result_status, resolution, adjudicated_review_item_ids,
                  time_record_id, revision_number, idempotent_retry
           FROM taptime_server.adjudicate_time_review_items_v1(
             $1, $2, $3, $4, $5, $6::uuid[], $7, $8::uuid,
             $9::bigint, $10::bigint, $11::timestamptz, $12::timestamptz, $13
           )`,
          [
            actor.organization_id,
            actor.user_id,
            actor.membership_id,
            validation.request.commandId,
            requestHash,
            validation.request.reviewItemIds,
            resolution.type,
            resolution.type === 'adjust_existing_time_record' ? resolution.timeRecordId : null,
            resolution.type === 'adjust_existing_time_record'
              ? resolution.expectedBaseRowVersion : null,
            resolution.type === 'adjust_existing_time_record'
              ? resolution.expectedRevisionNumber : null,
            resolution.type === 'no_time_record_change' ? null : resolution.startedAt,
            resolution.type === 'no_time_record_change' ? null : resolution.stoppedAt,
            validation.request.reason,
          ],
        );
        return mapAdjudicationResult(requireSingleRow(result.rows), validation.request.commandId);
      },
      false, monthError,
    );
  }

  private async withTimeManager<T, E = never>(
    pool: Pool,
    accessToken: string,
    expectedMembershipId: string,
    runtimeRole: typeof TIME_REVIEW_READER_ROLE | typeof TIME_REVIEW_WRITER_ROLE,
    controls: TimeReviewCoordinatorControls,
    operation: (client: PoolClient, actor: ActorRow) => Promise<T>,
    allowEmployeeCorrection = false,
    mapFailure?: (error:unknown)=>E|null,
  ): Promise<T | E | { readonly status: 'authority_rejected' | 'unavailable' }> {
    if (typeof accessToken !== 'string' || accessToken.length === 0) {
      return { status: 'authority_rejected' };
    }
    const deadline = controls.deadlineEpochMilliseconds ?? Date.now() + DEFAULT_DEADLINE_MILLISECONDS;
    if (!isBeforeDeadline(deadline)) return { status: 'unavailable' };
    let verification;
    try {
      verification = await this.accessTokenVerifier.verify(accessToken);
    } catch {
      return { status: 'unavailable' };
    }
    if (verification.status === 'rejected') return { status: 'authority_rejected' };

    let client: PoolClient;
    try {
      client = await pool.connect();
    } catch {
      return { status: 'unavailable' };
    }
    let transactionOpen = false;
    let connectionFailure: Error | undefined;
    const onError = (error: Error): void => { connectionFailure ??= error; };
    client.on('error', onError);
    try {
      assertActive(deadline, connectionFailure);
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE');
      transactionOpen = true;
      await setDeadlines(client, deadline);
      await client.query(`SET LOCAL ROLE ${TIME_REVIEW_IDENTITY_RESOLVER_ROLE}`);
      const authority = await client.query<ActorRow>(
        `SELECT user_id, organization_id, membership_id, membership_role
         FROM taptime_server.lock_request_actor($1, $2)`,
        [verification.identity.issuer, verification.identity.subject],
      );
      const actor = authority.rows.length === 1 ? authority.rows[0] : undefined;
      if (
        actor === undefined
        || (!isTimeReviewRole(actor.membership_role) && !(allowEmployeeCorrection && actor.membership_role === 'employee'))
        || actor.membership_id !== expectedMembershipId
      ) {
        await client.query('ROLLBACK');
        transactionOpen = false;
        return { status: 'authority_rejected' };
      }
      await controls.afterAuthorityLocked?.();
      assertActive(deadline, connectionFailure);
      await client.query(
        `SELECT set_config('app.user_id', $1, true),
                set_config('app.organization_id', $2, true),
                set_config('app.membership_id', $3, true),
                set_config('app.membership_role', $4, true)`,
        [actor.user_id, actor.organization_id, actor.membership_id, actor.membership_role],
      );
      await client.query(`SET LOCAL ROLE ${runtimeRole}`);
      const value = await operation(client, actor);
      await controls.beforeCommit?.();
      assertActive(deadline, connectionFailure);
      await client.query('COMMIT');
      transactionOpen = false;
      return value;
    } catch (error) {
      if (transactionOpen) await rollback(client);
      if (isOrganizationPausedError(error)) throw error;
      const failure=mapFailure?.(error);
      if (failure) return failure;
      if (error instanceof Error && 'code' in error && error.code === '42501'
        && error.message === 'Time target capability rejected') return { status: 'authority_rejected' };
      return { status: 'unavailable' };
    } finally {
      client.off('error', onError);
      client.release(connectionFailure);
    }
  }
}

function mapTimeRecord(row: TimeRecordRow): TimeRecordProjection {
  if (
    row.employee_membership_id === null || row.employee_display_name === null
    || row.customer_id === null || row.customer_display_name === null
    || !isCanonicalTimeReviewUuid(row.employee_membership_id)
    || !isCanonicalTimeReviewUuid(row.customer_id)
  ) throw new Error('Effective time record attribution is incomplete');
  return Object.freeze({
    timeRecordId: row.time_record_id,
    employeeMembershipId: row.employee_membership_id,
    employeeDisplayName: row.employee_display_name,
    customerId: row.customer_id,
    customerDisplayName: row.customer_display_name,
    source: row.source,
    status: row.status,
    startedAt: row.started_at.toISOString(),
    stoppedAt: row.stopped_at?.toISOString() ?? null,
    baseRowVersion: safeInteger(row.base_row_version),
    effectiveRevisionNumber: safeInteger(row.effective_revision_number),
    overlapsAnotherRecord: row.overlaps_another_record,
  });
}

function mapTimeRecordV2(row: TimeRecordRowV2, includeTimeDetails = false): TimeRecordProjectionV2 {
  if (
    row.employee_membership_id === null
    || row.employee_display_name === null
    || !isCanonicalTimeReviewUuid(row.employee_membership_id)
    || !isCanonicalTimeReviewUuid(row.target_id)
    || (
      row.source === 'canonical'
        ? row.started_via === null
          || (row.status === 'started' ? row.stopped_via !== null : row.stopped_via === null)
        : row.started_via !== null || row.stopped_via !== null
    )
  ) throw new Error('Effective time record v2 attribution is incomplete');
  return Object.freeze({
    timeRecordId: row.time_record_id,
    employeeMembershipId: row.employee_membership_id,
    employeeDisplayName: row.employee_display_name,
    targetType: row.target_type,
    targetId: row.target_id,
    targetDisplayName: row.target_display_name,
    source: row.source,
    status: row.status,
    startedVia: row.started_via,
    stoppedVia: !includeTimeDetails && row.stopped_via === 'administration' ? 'manual' : row.stopped_via,
    startedAt: row.started_at.toISOString(),
    stoppedAt: row.stopped_at?.toISOString() ?? null,
    baseRowVersion: safeInteger(row.base_row_version),
    effectiveRevisionNumber: safeInteger(row.effective_revision_number),
    overlapsAnotherRecord: row.overlaps_another_record,
  });
}

function mapReviewItem(row: ReviewItemRow): ReviewItemProjection {
  if (
    row.employee_membership_id === null || row.employee_display_name === null
    || row.customer_id === null || row.customer_display_name === null
    || !isCanonicalTimeReviewUuid(row.employee_membership_id)
    || !isCanonicalTimeReviewUuid(row.customer_id)
  ) throw new Error('Review evidence attribution is incomplete');
  return Object.freeze({
    reviewItemId: row.review_item_id,
    source: row.source_family,
    employeeUserId: row.employee_user_id,
    employeeMembershipId: row.employee_membership_id,
    employeeDisplayName: row.employee_display_name,
    customerId: row.customer_id,
    customerDisplayName: row.customer_display_name,
    occurredAt: row.occurred_at.toISOString(),
    recordedAt: row.recorded_at.toISOString(),
    reviewReason: row.review_reason,
    deviceSequence: row.device_sequence === null ? null : safeInteger(row.device_sequence),
    predecessorBlocked: row.predecessor_blocked,
  });
}

function mapReviewItemV2(row: ReviewItemRowV2): ReviewItemProjectionV2 {
  if (
    row.employee_membership_id === null
    || row.employee_display_name === null
    || !isCanonicalTimeReviewUuid(row.employee_membership_id)
    || !isCanonicalTimeReviewUuid(row.target_id)
  ) throw new Error('Review evidence v2 attribution is incomplete');
  return Object.freeze({
    reviewItemId: row.review_item_id,
    source: row.source_family,
    employeeUserId: row.employee_user_id,
    employeeMembershipId: row.employee_membership_id,
    employeeDisplayName: row.employee_display_name,
    targetType: row.target_type,
    targetId: row.target_id,
    targetDisplayName: row.target_display_name,
    triggerType: row.trigger_type,
    occurredAt: row.occurred_at.toISOString(),
    recordedAt: row.recorded_at.toISOString(),
    reviewReason: row.review_reason,
    deviceSequence: row.device_sequence === null ? null : safeInteger(row.device_sequence),
    predecessorBlocked: row.predecessor_blocked,
  });
}

function mapReviewItemV4(row: ReviewItemRowV4): ReviewItemProjectionV4 {
  if (
    row.employee_membership_id === null
    || row.employee_display_name === null
    || !isCanonicalTimeReviewUuid(row.employee_membership_id)
    || !(row.target_type === 'break' ? row.target_id === null : isCanonicalTimeReviewUuid(row.target_id))
  ) throw new Error('Review evidence v2 attribution is incomplete');
  return Object.freeze({
    reviewItemId: row.review_item_id,
    source: row.source_family,
    employeeUserId: row.employee_user_id,
    employeeMembershipId: row.employee_membership_id,
    employeeDisplayName: row.employee_display_name,
    targetType: row.target_type,
    targetId: row.target_id,
    targetDisplayName: row.target_display_name,
    triggerType: row.trigger_type,
    occurredAt: row.occurred_at.toISOString(),
    recordedAt: row.recorded_at.toISOString(),
    reviewReason: row.review_reason,
    deviceSequence: row.device_sequence === null ? null : safeInteger(row.device_sequence),
    predecessorBlocked: row.predecessor_blocked,
  });
}

function mapCorrectionResult(row: CorrectionRow) {
  switch (row.result_status) {
    case 'committed': {
      if (
        row.time_record_id === null || row.revision_number === null
        || row.effective_started_at === null || row.effective_stopped_at === null
      ) throw new Error('Committed correction result is incomplete');
      const value: CorrectedTimeRecord = Object.freeze({
        timeRecordId: row.time_record_id,
        revisionNumber: safeInteger(row.revision_number),
        startedAt: row.effective_started_at.toISOString(),
        stoppedAt: row.effective_stopped_at.toISOString(),
        idempotentRetry: row.idempotent_retry,
      });
      return { status: 'committed' as const, value };
    }
    case 'authority_rejected': return { status: 'authority_rejected' as const };
    case 'after_departure': return { status: 'after_departure' as const };
    case 'invalid_interval': return { status: 'invalid_interval' as const };
    case 'reason_required': return { status: 'reason_required' as const };
    case 'outside_window': case 'overlap': case 'review_open': return {status: row.result_status as 'outside_window'|'overlap'|'review_open'};
    case 'not_adjustable': return { status: 'not_adjustable' as const };
    case 'conflict': return { status: 'conflict' as const };
    case 'command_id_conflict': return { status: 'command_id_conflict' as const };
    default: throw new Error('Unknown correction result');
  }
}

function mapAdjudicationResult(row: AdjudicationRow, commandId: string) {
  switch (row.result_status) {
    case 'committed': {
      if (row.adjudicated_review_item_ids === null) {
        throw new Error('Committed adjudication result is incomplete');
      }
      const value: ReviewAdjudicationReceipt = Object.freeze({
        commandId,
        resolution: row.resolution,
        adjudicatedReviewItemIds: Object.freeze(row.adjudicated_review_item_ids),
        timeRecordId: row.time_record_id,
        revisionNumber: row.revision_number === null ? null : safeInteger(row.revision_number),
        idempotentRetry: row.idempotent_retry,
      });
      return { status: 'committed' as const, value };
    }
    case 'authority_rejected': return { status: 'authority_rejected' as const };
    case 'outside_window': return {status:'outside_window' as const};
    case 'after_departure': return { status: 'after_departure' as const };
    case 'invalid_interval': return { status: 'invalid_interval' as const };
    case 'conflict': return { status: 'conflict' as const };
    case 'command_id_conflict': return { status: 'command_id_conflict' as const };
    case 'invalid_evidence': return { status: 'invalid_evidence' as const };
    default: throw new Error('Unknown adjudication result');
  }
}

function digest(request: Parameters<typeof canonicalTimeReviewCommandPayload>[0], workMode?: 'online'|'onsite'): string {
  const prior = canonicalTimeReviewCommandPayload(request);
  const payload = workMode === undefined ? prior : JSON.stringify(['time_record_correction_v2', prior, workMode]);
  return createHash('sha256').update(payload).digest('hex');
}

function encodeCursor(timestamp: Date | string, id: string): string {
  return Buffer.from(JSON.stringify([typeof timestamp === 'string' ? timestamp : timestamp.toISOString(), id]), 'utf8').toString('base64url');
}

function decodeCursor(value: string | null): CursorValue | null | undefined {
  if (value === null) return null;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (
      !Array.isArray(decoded)
      || decoded.length !== 2
      || !(isCanonicalTimeReviewTimestamp(decoded[0]) || (typeof decoded[0] === 'string'
        && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(decoded[0])
        && isCanonicalTimeReviewTimestamp(decoded[0].slice(0, 23) + 'Z')))
      || !isCanonicalTimeReviewUuid(decoded[1])
    ) return undefined;
    return { recordedAt: decoded[0], id: decoded[1] };
  } catch {
    return undefined;
  }
}

function safeInteger(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('Unsafe database integer');
  return parsed;
}

function requireSingleRow<T>(rows: T[]): T {
  if (rows.length !== 1 || rows[0] === undefined) throw new Error('Expected one database result');
  return rows[0];
}

function isBeforeDeadline(deadline: number): boolean {
  return Number.isSafeInteger(deadline) && deadline > Date.now();
}

function assertActive(deadline: number, failure: Error | undefined): void {
  if (!isBeforeDeadline(deadline) || failure !== undefined) {
    throw failure ?? new Error('Time review deadline exceeded');
  }
}

async function setDeadlines(client: PoolClient, deadline: number): Promise<void> {
  const remaining = deadline - Date.now() - DEADLINE_SAFETY_MILLISECONDS;
  if (remaining < 1) throw new Error('Time review deadline exceeded');
  const value = `${remaining}ms`;
  await client.query(
    `SELECT set_config('lock_timeout', $1, true),
            set_config('statement_timeout', $1, true),
            set_config('transaction_timeout', $1, true)`,
    [value],
  );
}

async function rollback(client: PoolClient): Promise<void> {
  try { await client.query('ROLLBACK'); } catch { /* Preserve the original failure. */ }
}
