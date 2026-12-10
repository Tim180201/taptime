import type {WorkMode} from '@taptime/core';
import type { RestoreReviewResolution } from '@taptime/time-review-contract';
import { isPersonnelNumber, isWorkWageType, type MembershipPayroll, type PayrollSettings } from '@taptime/administration-contract/payroll';
import type { PayrollReadResult } from './contracts';
import { parseReviewDaysResponse, REVIEW_DAYS_MAXIMUM_CASES, type ReviewDay, type ReviewDaysRequest } from '@taptime/time-review-contract';
import type { ReviewDayState } from './contracts';
import type { ArchiveRequests, ArchiveResponses } from '@taptime/mobile-work-contract';
import type { WebArchiveKind, WebArchiveRequest } from './contracts';
import { MIN_PASSWORD_LENGTH, AUTH_RATE_LIMIT_MESSAGE } from '../../../shared/authPolicy';
import {normalizeSearch} from '../../mobile/src/search/search';
import type { SearchKind, SearchResponses, SearchRequests } from '@taptime/mobile-work-contract';
import type { ClientSearchRequest, PageResult } from '../../mobile/src/search/search';
import { businessDay, dayStart, shiftDay, timeIntervalError } from '@taptime/core';
import type {CustomerManagementChange,ManageCustomerResult} from '@taptime/mobile-work-contract';
import { captureFeedback } from '@taptime/mobile-work-contract';
import { normalizeCustomerNameV1 } from '@taptime/administration-contract/names';
import {isVoidTimeRequest,loadVoidedTimePages,type VoidedTimeSelection} from '@taptime/mobile-work-contract';
import type { Notice, MembershipNameResult, RenameMembershipResult } from './contracts';
import {timeEditMessages, type TimeEditInput, type TimeEditResult} from './timeEditing';
import { isAdministrationStopRequest, isAdministrationStopResult, isBackfillTimeRequestV2,isCommentTimeRequest } from '@taptime/mobile-work-contract';
import type { ManualBreakLifecycleRequest,ManualLifecycleRequest,MobileOwnTimeQueryResponse,SafeWorkTarget } from '@taptime/mobile-work-contract';
import { TIME_ENTRY_EXPORT_MAXIMUM_RANGE_MILLISECONDS } from '@taptime/time-entry-export-contract';
import { isValidTimeReviewReason, isOptionalTimeRecordReason, isTimeReviewRole } from '@taptime/time-review-contract';
import {
	AdminWebApiClient,
	type AdminWebApiPort,
	type ApiResult,
	type Session,
} from './AdminWebApiClient';
import type {
	AdministrationLocation,
	AdministrationSection,
	AdminSection,
	AdminWebCapability,
	AdminWebState,
	CursorPage,
	LocationSetupState,
	ReviewAdjudicationIntent,
	SafeEmployeeProjection,
	SafeProjection,SafeProject,
	SafeReviewItem,
	SafeTimeRecord,
	VolatileInvitationSecret,
} from './contracts';
import { isSafeEmployeeProjectionPage } from './employeeProjectionSafety';
import { manualResultMessage } from './manualCapture';
import { requiresOrderedReview } from './reviewOrder';
import { monthTimeWindow } from './navigation';

// T-040: the sign-in adapter names the cause; the coordinator never guesses "wrong password".
export type AdminWebSignInOutcome =
  | 'signed_in'
  | 'credentials_rejected'
  | 'email_not_confirmed'
  | 'access_blocked'
  | 'rate_limited'
  | 'service_unavailable';

export const SIGN_IN_FAILURE_NOTICES: Readonly<Record<
  Exclude<AdminWebSignInOutcome, 'signed_in'>, string
>> = Object.freeze({
  credentials_rejected:
    'Die Anmeldung war nicht erfolgreich. E-Mail-Adresse oder Passwort stimmen nicht. '
    + 'Prüfen Sie die Eingaben und versuchen Sie es erneut.',
  email_not_confirmed:
    'Diese E-Mail-Adresse ist noch nicht bestätigt. Öffnen Sie die Bestätigungsmail und folgen '
    + 'Sie dem Link, bevor Sie sich anmelden.',
  access_blocked:
    'Dieser Zugang ist gesperrt. Wenden Sie sich an die Betriebsverwaltung.',
  rate_limited:
    AUTH_RATE_LIMIT_MESSAGE,
  service_unavailable:
    'Der Anmeldedienst ist gerade nicht erreichbar. Ihre Eingaben wurden nicht geprüft. Versuchen '
    + 'Sie es in ein paar Minuten erneut. Bleibt die Meldung bestehen, wenden Sie sich an die '
    + 'Betriebsverwaltung.',
});

export interface AdminWebAuthPort {
  signIn(email: string, password: string): Promise<AdminWebSignInOutcome>;
  withAccessToken<Value>(operation: (accessToken: string) => Promise<Value>): Promise<Value | null>;
  signOut(): Promise<void>;
  requestPasswordReset?(email: string): Promise<boolean | 'rate_limited'>;
  updateRecoveredPassword?(password: string): Promise<boolean | 'rate_limited'>;
  subscribePasswordRecovery?(listener: () => void): () => void;
}

type ApiFailureStatus = 'unreachable' | 'invalid_response';

type ApiSectionResult<Value> =
  | { readonly status: 'succeeded'; readonly value: Value }
  | { readonly status: 'unreachable' }
  | { readonly status: 'invalid_response' }
  | { readonly status: 'closed' };

type BrandFields = Pick<Extract<AdminWebState,{status:'ready'}>, 'branding'|'brandOrganizationName'>;

type ReadyDataResult =
  | {
      readonly status: 'succeeded' | 'partial';
      readonly projection: ApiSectionResult<SafeProjection>;
      readonly employeeProjection: ApiSectionResult<SafeEmployeeProjection>;
      readonly timeRecords: ApiSectionResult<CursorPage<SafeTimeRecord>>;
      readonly reviewItems: ApiSectionResult<CursorPage<SafeReviewItem>>;
      readonly timeWindow: { readonly fromInclusive: string; readonly toExclusive: string };
    }
  | { readonly status: 'rejected' }
  | { readonly status: 'location_scope_forbidden' };

export class AdminWebCoordinator implements AdminWebCapability {
  private state: AdminWebState = Object.freeze({ status: 'signed_out' });
  private membershipId: string | null = null;
  private session: Session | null = null;
  private requestedLocationId: string | null = null;
  private generation = 0;
  private peopleEpoch = 0;
  private calendarEpoch = 0;
  private targetsEpoch = 0;
  // Volatile, session-bound retry identity. A lost acknowledgement can follow a committed event.
  private pendingManual: {generation:number;request:ManualLifecycleRequest | ManualBreakLifecycleRequest;before?:MobileOwnTimeQueryResponse;followup?:SafeWorkTarget} | null = null;
  private readonly pendingCreations = new Map<string, { commandId: string; objectId: string }>();
  private readonly pendingStops=new Map<string,{generation:number;commandId:string}>();
  private pendingTimeEdit: {generation:number;key:string;commandId:string} | null = null;
  private refreshEpoch = 0;
  private timeWindowPinned = false;
  private reviewDayEpoch = 0;
  private reviewCorrectionEpoch = 0;
  private readonly sectionEpochs: Record<AdminSection, number> = {
    setup: 0,
    employees: 0,
    timeRecords: 0,
    reviewItems: 0,
  };
  private authenticationQueue: Promise<void> = Promise.resolve();
  private invitationExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  private invitationDisclosureEpoch = 0;
  private readonly invitationDisclosureEpochs = new WeakMap<VolatileInvitationSecret, number>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly auth: AdminWebAuthPort,
    private readonly api: AdminWebApiPort = new AdminWebApiClient(),
    private readonly now: () => number = () => Date.now(),
  ) {
    this.api.onOrganizationPaused?.(async (token) => {
      await this.auth.withAccessToken(async current => {
        if (current !== token) return;
        this.generation += 1;
        this.refreshEpoch += 1;
        this.membershipId = null;
        this.session = null;
        this.clearInvitationExpiryTimer();
        this.setState({ status: 'organization_paused' });
      });
    });
    this.auth.subscribePasswordRecovery?.(() => {
      this.generation += 1;
      this.refreshEpoch += 1;
      this.membershipId = null;
      this.session = null;
    this.pendingManual = null;this.pendingStops.clear();this.pendingCreations.clear();this.pendingAssignments.clear();this.assignedTargets=null;
      this.clearInvitationExpiryTimer();
      this.setState({ status: 'password_recovery', completing: false, notice: null });
    });
  }

  getState(): AdminWebState { return this.state; }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }

  async loadVoidedTime(targetMembershipId:string,fromInclusive:string,toExclusive:string):Promise<VoidedTimeSelection> {
    const session=this.session,generation=this.generation;
    if(!session||this.state.status!=='ready')return {status:'authority_rejected'};
    if(typeof navigator!=='undefined'&&navigator.onLine===false)return {status:'offline'};
    try {return await loadVoidedTimePages({expectedMembershipId:session.membershipId,targetMembershipId,fromInclusive,toExclusive},async request=>{
      if(generation!==this.generation||session!==this.session)return {status:'authority_rejected'};
      const result=await this.auth.withAccessToken(token=>this.api.voidedTime?.(token,request)??Promise.resolve({status:'unreachable' as const}));
      if(generation!==this.generation||session!==this.session)return {status:'authority_rejected'};
      return result?.status==='succeeded'?result.value:result===null||result.status==='rejected'?{status:'forbidden'}:{status:'unavailable'};
    });}catch{return {status:'unavailable'};}
  }
  async saveTimeEdit(input: TimeEditInput): Promise<TimeEditResult> {
    const current=this.state,session=this.session,generation=this.generation;
    const calendarEpoch=this.calendarEpoch;
    if(current.status!=='ready' || !session) return {status:'authority_rejected'};
    if(current.timeEditBusy) return {status:'busy'};
    if(typeof navigator!=='undefined' && navigator.onLine===false) return {status:'offline'};
    const calendar=current.calendar;
    const canManageTime=session.role==='administrator' || (session.role==='standortleitung' && session.availableSections.includes('time_records'));
    if(calendar?.status!=='ready' || (calendar.targetMembershipId??session.membershipId)!==input.targetMembershipId
      || (session.role==='employee' && input.targetMembershipId!==session.membershipId)
      || (input.kind==='comment' && input.targetMembershipId!==session.membershipId)
      || ((input.kind==='stop' || (input.kind==='correct' && input.targetMembershipId!==session.membershipId)) && !canManageTime)
      || (input.kind==='backfill' && input.targetMembershipId!==session.membershipId && session.role==='standortleitung' && !session.availableSections.includes('time_records'))) return {status:'authority_rejected'};
    if(input.kind!=='backfill' && ![...calendar.value.records,...(calendar.value.activeRecord?[calendar.value.activeRecord]:[])]
      .some(r=>r.timeRecordId===input.record.timeRecordId)) return {status:'authority_rejected'};
    if(input.kind==='correct' && (input.record.status!=='stopped' || !input.record.details)) return {status:'not_adjustable'};
    if(input.kind==='backfill' && session.workModeEnabled && !input.workMode) return {status:'invalid_request'};
    if(input.kind==='correct' && !isOptionalTimeRecordReason(input.reason)) return {status:'invalid_request'};
    if(input.kind==='stop' && (input.record.status!=='started' || !input.record.details || (session.role==='administrator' && input.targetMembershipId===session.membershipId))) return {status:'not_adjustable'};
    const key=JSON.stringify(input);
    let commandId:string;
    if(input.kind==='stop') {
      let pending=this.pendingStops.get(key);
      if(pending?.generation!==generation) {pending={generation,commandId:crypto.randomUUID()};this.pendingStops.set(key,pending);}
      commandId=pending.commandId;
    } else {
      if(this.pendingTimeEdit?.generation!==generation || this.pendingTimeEdit.key!==key)
        this.pendingTimeEdit={generation,key,commandId:crypto.randomUUID()};
      commandId=this.pendingTimeEdit.commandId;
    }
    this.setState({...current,timeEditBusy:true,notice:null});
    let outcome:TimeEditResult={status:'unavailable'};
    try {
      if(input.kind==='void') {
        const request={expectedMembershipId:session.membershipId,commandId,timeRecordId:input.record.timeRecordId,reasonCode:input.reasonCode,reasonText:input.reasonText};
        if(!isVoidTimeRequest(request))outcome={status:'invalid_request'};
        else {
          const result=await this.auth.withAccessToken(token=>this.api.voidTime?.(token,request)??Promise.resolve({status:'unreachable' as const}));
          if(result?.status==='succeeded')outcome=result.value;
          else if(result===null||result.status==='rejected')outcome={status:'forbidden'};
        }
      } else if(input.kind==='stop') {
        const request={expectedMembershipId:session.membershipId,commandId,targetMembershipId:input.targetMembershipId,
          timeRecordId:input.record.timeRecordId,expectedRowVersion:input.record.details!.baseRowVersion,stoppedAt:input.stoppedAt,reason:input.reason};
        if(!isAdministrationStopRequest(request)) outcome={status:'invalid_request'};
        else {
          const result=await this.auth.withAccessToken(token=>this.api.stopTime?.(token,request)??Promise.resolve({status:'unreachable' as const}));
          if(result?.status==='succeeded') outcome=result.value;
          else if(result===null || result.status==='rejected') outcome={status:'authority_rejected'};
        }
      } else if(input.kind==='correct') {
        const record:SafeTimeRecord={...input.record,employeeDisplayName:'',...input.record.details!};
        const options:[workMode?:typeof input.workMode,target?:typeof input.target]=input.target?[input.workMode,input.target]:input.workMode?[input.workMode]:[];
        const result=await this.auth.withAccessToken(token=>this.api.correctTimeRecord(token,session.membershipId,
          commandId,record,input.startedAt,input.stoppedAt,input.reason,...options));
        if(result?.status==='succeeded') outcome={status:'committed',timeRecordId:input.record.timeRecordId,idempotentRetry:false};
        else if(result===null || result.status==='rejected') outcome={status:'authority_rejected'};
        else if(result.status==='conflict') {
          switch (result.code) {
            case 'outside_window': case 'overlap': case 'review_open': case 'reason_required':
            case 'invalid_interval': case 'after_departure': case 'not_adjustable': case 'command_id_conflict':
              outcome={status:result.code}; break;
            default: outcome={status:'conflict'};
          }
        }
      } else {
        const request=input.kind==='backfill'?{expectedMembershipId:session.membershipId,commandId,targetMembershipId:input.targetMembershipId,
          ...(input.workMode ? {workMode:input.workMode} : {}),targetType:input.target.targetType,targetId:input.target.targetId,startedAt:input.startedAt,stoppedAt:input.stoppedAt,reason:input.reason,comment:input.comment}
          :{expectedMembershipId:session.membershipId,commandId,timeRecordId:input.record.timeRecordId,comment:input.comment};
        if(!(input.kind==='backfill'?isBackfillTimeRequestV2(request):isCommentTimeRequest(request))) outcome={status:'invalid_request'};
        else {
          const result=await this.auth.withAccessToken(token=>this.api.supplementTime?.(token,input.kind as 'backfill'|'comment',request)??Promise.resolve({status:'unreachable' as const}));
          if(result?.status==='succeeded') outcome=result.value;
          else if(result===null || result.status==='rejected') outcome={status:'authority_rejected'};
        }
      }
    } catch { outcome={status:'unavailable'}; }
    if(generation!==this.generation || this.state.status!=='ready') return {status:'authority_rejected'};
    this.setState({...this.state,timeEditBusy:false});
    if(outcome.status==='committed' && (input.kind!=='stop' || (isAdministrationStopResult(outcome) && outcome.offsiteArchived))) {
      if(input.kind==='stop') this.pendingStops.delete(key);else this.pendingTimeEdit=null;
      if(calendarEpoch!==this.calendarEpoch) return outcome;
      this.setState({...this.state as Extract<AdminWebState,{status:'ready'}>,notice:{ kind: 'success', text: input.kind==='void'?'Zeiteintrag gelöscht.':'Gespeichert.' }});
      if(this.state.status==='ready' && this.state.calendar?.targetMembershipId===calendar.targetMembershipId
        && this.state.calendar.month===calendar.month) {
        if(calendar.targetMembershipId===null) await this.loadOwnTime(calendar.month);
        else await this.loadPersonTime(calendar.targetMembershipId,calendar.month);
      }
    }
    return outcome;
  }

  private pendingTagRemoval:{key:string;commandId:string;generation:number}|null=null;
  private tagRemovalBusy=false;
  async removeTag(nfcTagId:string,expectedAssignmentId:string):Promise<import('@taptime/mobile-work-contract').RemoveNfcTagResult>{
    const session=this.session,generation=this.generation;
    if(this.state.status!=='ready'||!session||session.role!=='administrator')return {status:'forbidden'};
    if(this.tagRemovalBusy)return {status:'unavailable'};
    const key=JSON.stringify([nfcTagId,expectedAssignmentId]);
    if(this.pendingTagRemoval?.key!==key||this.pendingTagRemoval.generation!==generation)
      this.pendingTagRemoval={key,commandId:crypto.randomUUID(),generation};
    const pending=this.pendingTagRemoval;this.tagRemovalBusy=true;
    try{
      const result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.removeTag?.(token,
        {expectedMembershipId:session.membershipId,commandId:pending.commandId,nfcTagId,expectedAssignmentId})??Promise.resolve({status:'unreachable'})));
      if(generation!==this.generation||session!==this.session||this.state.status!=='ready')return {status:'forbidden'};
      if(result.status==='succeeded'){
        if(result.value.status==='succeeded'){
          this.pendingTagRemoval=null;
          await this.refresh();
        }
        return result.value;
      }
      return {status:result.status==='rejected'?'forbidden':'unavailable'};
    }finally{this.tagRemovalBusy=false;}
  }

  private pendingCustomerManagement:{key:string;commandId:string;generation:number}|null=null;
  private customerManagementBusy=false;
  async manageCustomer(customerId:string,change:CustomerManagementChange):Promise<ManageCustomerResult> {
    const session=this.session,generation=this.generation;
    if(this.state.status!=='ready'||!session||session.role==='employee')return {status:'forbidden'};
    if(this.customerManagementBusy)return {status:'unavailable'};
    if(change.action==='rename'){
      const name=normalizeCustomerNameV1(change.displayName);
      if(name.status!=='valid')return {status:'invalid_request'};
      change={action:'rename',displayName:name.canonicalName};
    }
    const key=JSON.stringify([customerId,change]);
    if(this.pendingCustomerManagement?.key!==key||this.pendingCustomerManagement.generation!==generation)
      this.pendingCustomerManagement={key,commandId:crypto.randomUUID(),generation};
    const pending=this.pendingCustomerManagement;
    this.customerManagementBusy=true;
    try{
      const result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.manageCustomer?.(token,
        {expectedMembershipId:session.membershipId,commandId:pending.commandId,customerId,...change})??Promise.resolve({status:'unreachable'})));
      if(generation!==this.generation||session!==this.session||this.state.status!=='ready')return {status:'forbidden'};
      if(result.status==='succeeded'){
        if(result.value.status==='succeeded'&&this.pendingCustomerManagement===pending)this.pendingCustomerManagement=null;
        return result.value;
      }
      return {status:result.status==='rejected'?'forbidden':'unavailable'};
    }finally{this.customerManagementBusy=false;}
  }

  private pendingQuota: {key:string;commandId:string;generation:number}|null=null;
  async setCustomerQuota(customerId:string,minutes:number|null):Promise<import('@taptime/mobile-work-contract').SetCustomerQuotaResult> {
    const session=this.session,generation=this.generation;
    if(this.state.status!=='ready' || !session || session.role==='employee') return {status:'forbidden'};
    const key=JSON.stringify([customerId,minutes]);
    if(this.pendingQuota?.key!==key || this.pendingQuota.generation!==generation) this.pendingQuota={key,commandId:crypto.randomUUID(),generation};
    const pending=this.pendingQuota;
    const result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.setCustomerQuota?.(token,
      {expectedMembershipId:session.membershipId,customerId,minutes,commandId:pending.commandId})??Promise.resolve({status:'unreachable'})));
    if(generation!==this.generation || session!==this.session || this.state.status!=='ready') return {status:'forbidden'};
    if(result.status==='succeeded'){if(this.pendingQuota===pending)this.pendingQuota=null;return {status:'succeeded'};}
    return {status:result.status==='rejected'?'forbidden':'unavailable'};
  }

  private readonly searchEpochs=new Map<string,number>();
  private assignedTargets:{session:Session;targets:readonly SafeWorkTarget[]}|null=null;
  private searchedSetup:Partial<Pick<SafeProjection,'customers'|'nfcTags'>>={};
  private searchedMembers:SafeEmployeeProjection['employeeMemberships']|null=null;
  private searchedProjects:readonly SafeProject[]|null=null;
  async queryArchive<K extends WebArchiveKind>(kind: K, request: WebArchiveRequest<K>): Promise<PageResult<ArchiveResponses[K]>> {
    const session = this.session, generation = this.generation, epoch = this.refreshEpoch;
    if (this.state.status !== 'ready' || !session || session.role === 'employee') return { status: 'authority_rejected' };
    const locationId = this.state.selectedLocation?.id ?? null;
    const result = await this.safeSectionRead(() => this.auth.withAccessToken(token => this.api.queryArchive?.(token, kind,
      { ...request, expectedMembershipId: session.membershipId, ...(kind === 'status' ? {} : { limit: 50 }) } as ArchiveRequests[K])
      ?? Promise.resolve({ status: 'unreachable' })));
    if (generation !== this.generation || epoch !== this.refreshEpoch || session !== this.session || this.state.status !== 'ready'
      || locationId !== (this.state.selectedLocation?.id ?? null)) return { status: 'authority_rejected' };
    if (result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Berechtigung wurde nicht bestätigt. Melden Sie sich erneut an.');
      return { status: 'authority_rejected' };
    }
    return result.status === 'succeeded' ? { status: 'ready', value: result.value } : { status: 'unavailable' };
  }

  async querySearch<K extends SearchKind>(kind:K,request:ClientSearchRequest<K>):Promise<PageResult<SearchResponses[K]>> {
    const session=this.session,generation=this.generation,calendarEpoch=this.calendarEpoch;
    if(this.state.status!=='ready'||!session)return {status:'authority_rejected'};
    const searchKey=kind==='work_targets'||kind==='backfill_targets'?JSON.stringify([kind,'assignedOnly' in request&&request.assignedOnly===true,'targetMembershipId' in request?request.targetMembershipId:null]):kind;
    const epoch=(this.searchEpochs.get(searchKey)??0)+1;this.searchEpochs.set(searchKey,epoch);
    const assigned=kind==='work_targets'&&'assignedOnly' in request&&request.assignedOnly===true&&'search' in request&&request.search===null;
    if(assigned&&request.cursor===null)this.assignedTargets=null;
    const result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.querySearch?.(token,kind,
      {...request,expectedMembershipId:session.membershipId,limit:50} as SearchRequests[K])??Promise.resolve({status:'unreachable'})));
    if(generation!==this.generation||session!==this.session||this.state.status!=='ready')return {status:'authority_rejected'};
    if(result.status==='rejected'){await this.rejectOutsideAuthentication(generation,'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an.');return {status:'authority_rejected'};}
    if((kind==='backfill_targets'||kind==='work_targets')&&calendarEpoch!==this.calendarEpoch)return {status:'authority_rejected'};
    if(epoch!==this.searchEpochs.get(searchKey))return {status:'unavailable'};
    if(assigned&&result.status==='succeeded')this.assignedTargets={session,targets:[...(request.cursor!==null&&this.assignedTargets?.session===session?this.assignedTargets.targets:[]),...(result.value as SearchResponses['work_targets']).targets]};
    if(result.status!=='succeeded')return {status:'unavailable'};
    const current=this.state;
    if(kind==='setup_customers'||kind==='setup_tags') {
      const page=result.value as SearchResponses['setup_tags'];
      if(!sameOrganization(current.projection.organization,page.organization))return {status:'unavailable'};
      const field=kind==='setup_tags'?'nfcTags':'customers';
      const items=[...(request.cursor===null?[]:this.searchedSetup[field]??[]),...page[field]];
      if(new Set(items.map(item=>item.id)).size!==items.length)return {status:'unavailable'};
      this.searchedSetup={...this.searchedSetup,[field]:items};
    } else if(kind==='memberships') {
      const page=result.value as SearchResponses['memberships'];
      const location=(request as ClientSearchRequest<'memberships'>).locationId;
      if(!sameOrganization(current.projection.organization,page.organization)||page.employeeMemberships.some(member=>location!==null&&member.location?.id!==location))return {status:'unavailable'};
      const employeeMemberships=[...(request.cursor===null?[]:this.searchedMembers??[]),...page.employeeMemberships];
      if(new Set(employeeMemberships.map(member=>member.id)).size!==employeeMemberships.length)return {status:'unavailable'};
      this.searchedMembers=employeeMemberships;
    } else if(kind==='projects') {
      const page=result.value as SearchResponses['projects'];
      const projects=[...(request.cursor===null?[]:this.searchedProjects??[]),...page.projects];
      if(new Set(projects.map(project=>project.projectId)).size!==projects.length)return {status:'unavailable'};
      this.searchedProjects=projects;
    }
    return {status:'ready',value:result.value};
  }

  private readonly pendingAssignments=new Map<string,string>();
  private assignmentBusy=false;
  async readTargetAssignments(request:import('./targetAssignments').AssignmentQuery):Promise<PageResult<import('@taptime/mobile-work-contract').TargetAssignmentQueryResponse>> {
    const session=this.session,generation=this.generation;
    if(this.state.status!=='ready'||!session)return {status:'authority_rejected'};
    const result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.targetAssignments?.(token,
      {...request,expectedMembershipId:session.membershipId,limit:50})??Promise.resolve({status:'unreachable'})));
    if(generation!==this.generation||session!==this.session||this.state.status!=='ready')return {status:'authority_rejected'};
    if(result.status==='conflict'&&result.code==='forbidden')return {status:'forbidden'};
    return result.status==='succeeded'?{status:'ready',value:result.value}:{status:result.status==='rejected'?'authority_rejected':'unavailable'};
  }
  async changeTargetAssignment(pair:import('./targetAssignments').AssignmentPair):Promise<import('@taptime/mobile-work-contract').TargetAssignmentChangeResult> {
    const session=this.session,generation=this.generation;
    if(this.state.status!=='ready'||!session||session.role==='employee')return {status:'forbidden'};
    if(this.assignmentBusy)return {status:'unavailable'};
    const identity=[generation,session.membershipId,pair.membershipId,pair.targetType,pair.targetId];
    // A contrary intention supersedes even an unconfirmed historical receipt.
    this.pendingAssignments.delete(JSON.stringify([...identity,!pair.assigned]));
    const key=JSON.stringify([...identity,pair.assigned]);
    let commandId=this.pendingAssignments.get(key);
    if(!commandId){commandId=crypto.randomUUID();this.pendingAssignments.set(key,commandId);}
    this.assignmentBusy=true;
    try {
      const result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.changeTargetAssignment?.(token,
        {...pair,expectedMembershipId:session.membershipId,commandId})??Promise.resolve({status:'unreachable'})));
      if(generation!==this.generation||session!==this.session||this.state.status!=='ready')return {status:'forbidden'};
      if(result.status==='succeeded') {
        if(result.value.status!=='unavailable')this.pendingAssignments.delete(key);
        return result.value;
      }
      return {status:result.status==='rejected'?'forbidden':'unavailable'};
    }finally{this.assignmentBusy=false;}
  }

  async readQuotaAlerts(month:string,cursor:string|null):Promise<PageResult<import('@taptime/mobile-work-contract').QuotaAlertsQueryResponse>> {
    const session=this.session,generation=this.generation,window=monthTimeWindow(month);
    if(this.state.status!=='ready'||!session||!window)return {status:'unavailable'};
    const result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.quotaAlerts?.(token,
      {expectedMembershipId:session.membershipId,...window,cursor,limit:50})??Promise.resolve({status:'unreachable'})));
    if(generation!==this.generation||session!==this.session||this.state.status!=='ready')return {status:'authority_rejected'};
    return result.status==='succeeded'?{status:'ready',value:result.value}:{status:result.status==='rejected'?'authority_rejected':'unavailable'};
  }

  async readCustomerHours(month: string): Promise<import('@taptime/mobile-work-contract').CustomerHoursResult> {
    const session=this.session,generation=this.generation,window=monthTimeWindow(month);
    if (this.state.status!=='ready' || !session || !window) return {status:'unavailable'};
    const result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.customerHours?.(token,
      {responseVersion:'customer-hours.v2',expectedMembershipId:session.membershipId,...window}) ?? Promise.resolve({status:'unreachable'})));
    if (generation!==this.generation || session!==this.session || this.state.status!=='ready') return {status:'authority_rejected'};
    if (result.status==='rejected') { await this.rejectOutsideAuthentication(generation,'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an.'); return {status:'authority_rejected'}; }
    return result.status==='succeeded' ? {status:'ready',value:result.value} : {status:'unavailable'};
  }

  async loadOwnTime(month: string): Promise<void> {
    const current=this.state, session=this.session;
    if (current.status !== 'ready' || session === null || !session.availableSections.includes('own_time') || monthTimeWindow(month) === null) return;
    const generation=this.generation, epoch=++this.calendarEpoch;
    this.setState({...current,calendar:{status:'loading',value:null,targetMembershipId:null,month}});
    let value: MobileOwnTimeQueryResponse | null = null;
    let cursor: string | null = null;
    const seen=new Set<string>();
    do {
      const result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.ownTime?.(token,
        {expectedMembershipId:session.membershipId,cursor,limit:20}) ?? Promise.resolve({status:'unreachable'})));
      if (generation !== this.generation || epoch !== this.calendarEpoch || this.state.status !== 'ready') return;
      if (result.status === 'rejected') { await this.rejectOutsideAuthentication(generation,'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an.'); return; }
      if (result.status !== 'succeeded') break;
      const page=result.value;
      if ((value !== null && (page.windowStartedAt !== value.windowStartedAt || page.windowEndedAt !== value.windowEndedAt || !sameActiveRecord(page.activeRecord,value.activeRecord)))
        || (page.nextCursor !== null && (seen.has(page.nextCursor) || page.records.length === 0))) break;
      const records: MobileOwnTimeQueryResponse["records"]=[...(value?.records ?? []),...page.records];
      if (new Set(records.map(record=>record.timeRecordId)).size !== records.length) break;
      value={...page,records}; cursor=page.nextCursor;
      if (cursor !== null) seen.add(cursor);
      else {this.setState({...this.state,calendar:{status:'ready',value,targetMembershipId:null,month}});return;}
    } while (cursor !== null);
    if (this.state.status === 'ready') this.setState({...this.state,calendar:{status:'unavailable',value:null,targetMembershipId:null,month,
      message:'Ihre Zeiten konnten nicht vollständig bestätigt werden. Versuchen Sie es erneut.'}});
  }


  async loadWorkTargets(input:string|null=null,append=false): Promise<void> {
    const current=this.state,session=this.session;
    if(current.status!=='ready'||!session||!session.availableSections.includes('manual_capture'))return;
    const search=normalizeSearch(input??''),previous=current.workTargets;
    const cursor=append&&previous?.status==='ready'&&previous.search===search?previous.nextCursor??null:null;
    if(append&&cursor===null)return;
    const generation=this.generation,epoch=++this.targetsEpoch;
    this.setState({...current,workTargets:append&&previous?{...previous,busy:true,failed:false}:{status:'loading',value:null,search,busy:true}});
    const result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.workTargets?.(token,{expectedMembershipId:session.membershipId,cursor,limit:50,search})??Promise.resolve({status:'unreachable'})));
    if(generation!==this.generation||epoch!==this.targetsEpoch||this.state.status!=='ready')return;
    if(result.status==='rejected'){await this.rejectOutsideAuthentication(generation,'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an.');return;}
    if(result.status==='succeeded') {
      const value=[...(append&&previous?.status==='ready'?previous.value:[]),...result.value.targets];
      if(new Set(value.map(t=>`${t.targetType}:${t.targetId}`)).size===value.length&&(cursor===null||result.value.nextCursor!==cursor)) {
        this.setState({...this.state,workTargets:{status:'ready',value,search,nextCursor:result.value.nextCursor,busy:false,failed:false}});return;
      }
    }
    this.setState({...this.state,workTargets:append&&previous?{...previous,busy:false,failed:true}:{status:'unavailable',value:null,search,busy:false,failed:true,message:'Die Arbeitsziele konnten nicht geladen werden.'}});
  }

  async captureManual(target: SafeWorkTarget | 'break' | 'stop', workMode?: WorkMode): Promise<void> {
    const current=this.state,session=this.session;
    if (current.status !== 'ready' || session === null || !session.availableSections.includes('manual_capture') || current.manual?.busy) return;
    const generation=this.generation;
    let pending=this.pendingManual?.generation === generation ? this.pendingManual : null;
    if (pending === null) {
      const before=current.calendar?.status==='ready' && current.calendar.targetMembershipId===null ? current.calendar.value : undefined;
      const active=before?.activeRecord;
      let followup:SafeWorkTarget|undefined;
      if (session.workModeEnabled && typeof target !== 'string' && !workMode) return;
      if (target==='stop') {
        if(!active?.targetId)return;
        const activeTarget:SafeWorkTarget={targetType:active.targetType,targetId:active.targetId,displayName:active.targetDisplayName};
        target=active.breakStartedAt?'break':activeTarget;
        if(active.breakStartedAt)followup=activeTarget;
      } else if (target !== 'break') {
        const selectedTarget=target;
        if(current.workTargets?.status !== 'ready' || current.workTargets.busy || current.workTargets.failed || ![...current.workTargets.value,...(current.workTargets.search==null&&this.assignedTargets?.session===session?this.assignedTargets.targets:[])].some(item=>item.targetId===selectedTarget.targetId && item.targetType===selectedTarget.targetType))return;
      }
      pending={generation,request:this.manualRequest(session.membershipId,target,workMode),before,followup};this.pendingManual=pending;
    }
    this.setState({...current,manual:{busy:true,pending:true,message:'Die Bestätigung wird vom Server angefordert.'}});
    let result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.manualLifecycle?.(token,pending!.request)
      ?? Promise.resolve({status:'unreachable'})));
    if (generation !== this.generation || this.state.status !== 'ready') return;
    if(result.status==='succeeded' && pending.followup && result.value.status==='synchronized' && result.value.decision==='break_stopped') {
      pending={generation,request:this.manualRequest(session.membershipId,pending.followup),before:pending.before};
      this.pendingManual=pending;
      result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.manualLifecycle?.(token,pending!.request)
        ?? Promise.resolve({status:'unreachable'})));
      if (generation !== this.generation || this.state.status !== 'ready') return;
    }
    if (result.status === 'rejected') {await this.rejectOutsideAuthentication(generation,'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an.');return;}
    const stillPending=result.status!=='succeeded' || result.value.status === 'deferred' && result.value.evidenceStored;
    // Any answer except break_stopped terminates the requested two-event sequence.
    if(pending.followup)pending={...pending,followup:undefined};
    this.pendingManual=stillPending?pending:null;
    const month=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit'}).format(new Date(this.now()));
    await this.loadOwnTime(month);
    if (generation !== this.generation || this.state.status !== 'ready') return;
    const after=this.state.calendar?.status==='ready' && this.state.calendar.targetMembershipId===null ? this.state.calendar.value : null;
    const feedback=result.status==='succeeded' && result.value.status==='synchronized' && pending.before && after
      ? captureFeedback(result.value.decision,pending.before,after) : null;
    const message=result.status==='succeeded' ? feedback ?? manualResultMessage(result.value)
      : 'Ihre Erfassung kann bereits gespeichert sein; die Bestätigung fehlt. Fragen Sie diese erneut ab.';
    this.setState({...this.state,manual:{busy:false,pending:stillPending,message}});
  }

  private manualRequest(membershipId:string,target:SafeWorkTarget|'break',workMode?:WorkMode):ManualLifecycleRequest|ManualBreakLifecycleRequest {
    const receipt={id:crypto.randomUUID(),attemptNumber:1 as const},id=crypto.randomUUID();
    return target==='break' ? {expectedMembershipId:membershipId,workEvent:{id,subject:{type:'break'}},receipt}
      : {expectedMembershipId:membershipId,workEvent:{id,...(workMode ? {workMode} : {}),target:{targetType:target.targetType,targetId:target.targetId}},receipt};
  }

  async loadPersonTime(targetMembershipId: string, month: string): Promise<void> {
    const current = this.state;
    const session = this.session;
    const window = monthTimeWindow(month);
    if (current.status !== 'ready' || session === null || !session.availableSections.includes('employees') || window === null) return;
    const generation = this.generation;
    const epoch = ++this.calendarEpoch;
    const locationId = current.selectedLocation?.id ?? null;
    const toExclusive = new Date(Math.min(Date.parse(window.toExclusive), this.now())).toISOString();
    this.setState({...current,calendar:{status:'loading',value:null,targetMembershipId,month}});
    if (toExclusive <= window.fromInclusive) {
      this.setState({...this.state as typeof current,calendar:{status:'unavailable',value:null,targetMembershipId,month,
        message:'Für einen zukünftigen Monat liegen noch keine bestätigten Zeiten vor.'}});
      return;
    }
    let value: (MobileOwnTimeQueryResponse & { readonly canManageTime?: boolean }) | null = null;
    let cursor: string | null = null;
    const seen = new Set<string>();
    do {
      const result = await this.safeSectionRead(()=>this.auth.withAccessToken(token => this.api.managedPersonTime?.(token,
        {expectedMembershipId:session.membershipId,targetMembershipId,...window,toExclusive,cursor,limit:20})
        ?? Promise.resolve({status:'unreachable'})));
      if (generation !== this.generation || epoch !== this.calendarEpoch || this.state.status !== 'ready'
        || locationId !== (this.state.selectedLocation?.id ?? null)) return;
      if (result.status === 'rejected') {
        await this.rejectOutsideAuthentication(generation,'Ihre Berechtigung wurde nicht bestätigt. Melden Sie sich erneut an.');
        return;
      }
      if (result.status !== 'succeeded') break;
      const page = result.value;
      if ((value !== null && !sameActiveRecord(page.activeRecord,value.activeRecord))
        || page.windowStartedAt !== window.fromInclusive || page.windowEndedAt !== toExclusive
        || (page.nextCursor !== null && (seen.has(page.nextCursor) || page.records.length === 0))) break;
      const records: MobileOwnTimeQueryResponse["records"] = [...(value?.records ?? []), ...page.records];
      if (new Set(records.map(record=>record.timeRecordId)).size !== records.length) break;
      value={...page,canManageTime:page.canManageTime === true && (value === null || value.canManageTime === true),records};
      cursor=page.nextCursor;
      if (cursor !== null) seen.add(cursor);
      else { this.setState({...this.state,calendar:{status:'ready',value,targetMembershipId,month,canManageTime:value.canManageTime === true}}); return; }
    } while (cursor !== null);
    if (this.state.status === 'ready') this.setState({...this.state,calendar:{status:'unavailable',value:null,targetMembershipId,month,
      message:'Die Zeiten konnten nicht vollständig bestätigt werden. Laden Sie den Monat erneut.'}});
  }

  async refreshManagedPeople(isRunning: boolean | null = null, append = false, requestedMonth?: string, input:string|null=null): Promise<void> {
    const current = this.state;
    const session = this.session;
    if (current.status !== 'ready' || session === null || !session.availableSections.includes('employees')) return;
    const previous = current.managedPeople;
    const search=normalizeSearch(input??'');
    const month=requestedMonth ?? (append ? previous?.month : undefined) ?? businessDay(this.now()).slice(0,7);
    const window=monthTimeWindow(month);
    if (!window) return;
    const cursor = append && previous?.status === 'ready' && previous.isRunning === isRunning && previous.month === month && previous.search===search
      ? previous.value.nextCursor : null;
    if (append && cursor === null) return;
    const generation = this.generation;
    const epoch = ++this.peopleEpoch;
    const locationId = current.selectedLocation?.id ?? null;
    this.setState({ ...current, managedPeople: append&&previous?{...previous,busy:true,failed:false}:{ status: 'loading', value: null, isRunning, month,search,busy:true } });
    const result = await this.safeSectionRead(() => this.auth.withAccessToken(token =>
      this.api.managedActiveSummary?.(token, {expectedMembershipId: session.membershipId,
        locationId, isRunning, cursor, limit: 50,search,...window}) ?? Promise.resolve({status:'unreachable'})));
    if (generation !== this.generation || epoch !== this.peopleEpoch || this.state.status !== 'ready'
      || locationId !== (this.state.selectedLocation?.id ?? null)) return;
    if (result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Berechtigung wurde nicht bestätigt. Melden Sie sich erneut an.');
      return;
    }
    if (result.status === 'succeeded') {
      const people = append && previous?.status === 'ready'
        ? [...previous.value.people, ...result.value.people] : result.value.people;
      if (new Set(people.map(person=>person.membershipId)).size === people.length
        && (cursor === null || result.value.nextCursor !== cursor)
        && (result.value.nextCursor === null || result.value.people.length > 0)) {
        this.setState({...this.state,managedPeople:{status:'ready',isRunning,month,search,busy:false,failed:false,value:{...result.value,people}}});
        return;
      }
    }
    this.setState({...this.state,managedPeople:append&&previous?{...previous,busy:false,failed:true}:{status:'unavailable',value:null,isRunning,month,search,busy:false,failed:true,
      message:'Die Aktivübersicht konnte nicht bestätigt werden. Laden Sie sie erneut.'}});
  }

  async signIn(email: string, password: string): Promise<void> {
    const generation = ++this.generation;
    this.refreshEpoch += 1;
    this.membershipId = null;
    this.session = null;
    this.pendingManual = null;this.pendingStops.clear();this.pendingCreations.clear();this.pendingAssignments.clear();this.assignedTargets=null;
    this.clearInvitationExpiryTimer();
    this.setState({ status: 'signing_in' });
    await this.enqueueAuthentication(() => this.completeSignIn(generation, email, password));
  }

  async requestPasswordReset(email: string): Promise<void> {
    if (this.state.status !== 'signed_out' || email.trim().length < 3) return;
    let accepted: boolean | 'rate_limited' = false;
    try {
      accepted = await this.auth.requestPasswordReset?.(email.trim()) ?? false;
    } catch { /* surfaced as a generic availability result */ }
    this.setState(accepted === 'rate_limited'
      ? { status: 'signed_out', notice: { kind: 'error', text: AUTH_RATE_LIMIT_MESSAGE } }
      : accepted
      ? { status: 'signed_out', notice: { kind: 'success', text: 'Falls das Konto existiert, wurde eine Wiederherstellungs-E-Mail versendet.' } }
      : { status: 'signed_out', notice: { kind: 'error', text: 'Die E-Mail zum Zurücksetzen konnte nicht angefordert werden. Ihr Passwort bleibt unverändert; versuchen Sie es später erneut.' } });
  }

  async completePasswordRecovery(password: string): Promise<void> {
    if (this.state.status !== 'password_recovery' || password.length < MIN_PASSWORD_LENGTH) return;
    this.setState({ status: 'password_recovery', completing: true, notice: null });
    let changed: boolean | 'rate_limited' = false;
    try {
      changed = await this.auth.updateRecoveredPassword?.(password) ?? false;
    } catch { /* surfaced without provider details */ }
    if (changed === 'rate_limited') {
      this.setState({ status: 'password_recovery', completing: false,
        notice: { kind: 'error', text: AUTH_RATE_LIMIT_MESSAGE } });
      return;
    }
    if (!changed) {
      this.setState({ status: 'password_recovery', completing: false,
        notice: { kind: 'error', text: 'Ob das Passwort geändert wurde, ist noch unklar. Prüfen Sie die Anmeldung mit dem neuen Passwort.' } });
      return;
    }
    let recorded: ApiResult<true> | null = null;
    try {
      recorded = await this.auth.withAccessToken(
        (accessToken) => this.api.recordPasswordReset(accessToken),
      );
    } catch { /* fail closed until the reset has an audit trail */ }
    if (recorded?.status !== 'succeeded') {
      this.setState({ status: 'password_recovery', completing: false,
        notice: { kind: 'error', text: 'Ihr Passwort wurde geändert; der Abschluss ist noch nicht bestätigt. Bestätigen Sie die Änderung erneut.' } });
      return;
    }
    await this.safeSignOut();
    this.setState({ status: 'signed_out', passwordResetCompleted: true });
  }

  async signOut(): Promise<void> {
    this.generation += 1;
    this.refreshEpoch += 1;
    this.membershipId = null;
    this.session = null;
    this.pendingManual = null;this.pendingStops.clear();this.pendingCreations.clear();this.pendingAssignments.clear();this.assignedTargets=null;
    this.clearInvitationExpiryTimer();
    this.setState({ status: 'signed_out' });
    await this.enqueueAuthentication(() => this.safeSignOut());
  }

  async refresh(): Promise<void> {
    if (this.state.status === 'organization_paused') {
      const generation = ++this.generation;
      this.setState({ status: 'loading' });
      await this.enqueueAuthentication(() => this.completeSignIn(generation, '', '', true));
      return;
    }
    const membershipId = this.membershipId;
    const current = this.state;
    if (membershipId === null || current.status !== 'ready') return;
    const generation = this.generation;
    const refreshEpoch = ++this.refreshEpoch;
    for (const section of Object.keys(this.sectionEpochs) as AdminSection[]) {
      this.sectionEpochs[section] += 1;
    }
    this.setState({
      ...current,
      invitation: null,
      reassignmentIntent: null,
      correctionIntent: null,
      adjudicationIntent: null,
      reviewDay: undefined,
      reviewCorrectionRecords: undefined,
      sections: sectionStatesWithValue(current.availableSections, { status: 'loading' }),
      notice: null,
    });
    const session = this.session;
    if (session === null) return;
    const result = await this.loadReadyData(
      session,
      this.timeWindowPinned ? current.timeWindow : undefined,
      current.selectedLocation?.id ?? null,
    );
    if (generation !== this.generation || refreshEpoch !== this.refreshEpoch) return;
    if (result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.');
      return;
    }
    if (result.status === 'location_scope_forbidden') {
      this.setState({
        ...current,
        sections: {
          ...current.sections,
          employees: {
            status: 'unavailable',
            message: 'Der gewählte Standort gehört nicht mehr zu Ihrem Verwaltungsumfang. Wählen Sie einen der angezeigten Standorte.',
          },
        },
      });
      return;
    }
    const latest = this.state;
    if (latest.status !== 'ready') return;
    this.setState(mergeRefreshResult(latest, result));
    // Refresh every already-opened live view as well as the legacy administration projections.
    const opened=this.state;
    if(opened.status !== 'ready') return;
    await Promise.all([
      this.loadBranding(generation,session.organizationId,refreshEpoch),
      opened.managedPeople === undefined ? undefined : this.refreshManagedPeople(opened.managedPeople.isRunning,false,opened.managedPeople.month,opened.managedPeople.search),
      opened.calendar === undefined ? undefined : opened.calendar.targetMembershipId === null
        ? this.loadOwnTime(opened.calendar.month) : this.loadPersonTime(opened.calendar.targetMembershipId,opened.calendar.month),
      opened.workTargets === undefined ? undefined : this.loadWorkTargets(opened.workTargets.search),
    ]);
  }

  async selectLocation(locationId: string | null): Promise<void> {
    this.requestedLocationId = locationId;
    const current = this.state;
    const membershipId = this.membershipId;
    const session = this.session;
    if (
      current.status !== 'ready'
      || membershipId === null
      || session === null
      || !session.locationsEnabled
      || session.managementScope.kind !== 'locations'
      || !session.availableSections.includes('employees')
    ) return;
    const targetId = locationId ?? session.managementScope.locations[0]?.id ?? null;
    if (targetId === null || targetId === current.selectedLocation?.id) return;
    this.peopleEpoch += 1;
    this.calendarEpoch += 1;
    const generation = this.generation;
    const refreshEpoch = this.refreshEpoch;
    const sectionEpoch = ++this.sectionEpochs.employees;
    this.setState({
      ...current,
      invitation: null,
      managedPeople: undefined,
      calendar: undefined,
      sections: { ...current.sections, employees: { status: 'loading' } },
      notice: null,
    });
    let result: ApiResult<SafeEmployeeProjection> | null;
    try {
      result = await this.auth.withAccessToken(
        (token) => this.api.employeeProjection(token, membershipId, null, targetId),
      );
    } catch {
      result = { status: 'unreachable' };
    }
    if (
      generation !== this.generation
      || refreshEpoch !== this.refreshEpoch
      || sectionEpoch !== this.sectionEpochs.employees
    ) return;
    const latest = this.state;
    if (latest.status !== 'ready') return;
    if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(
        generation,
        'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.',
      );
      return;
    }
    if (result.status === 'conflict' && result.code === 'location_scope_forbidden') {
      this.setState({
        ...latest,
        sections: { ...latest.sections, employees: { status: 'ready' } },
        notice: { kind: 'info', text: 'Der angeforderte Standort gehört nicht zu Ihren Verwaltungsstandorten. Der bisherige Standort bleibt geöffnet.' },
      });
      return;
    }
    const target = session.managementScope.locations.find((location) => location.id === targetId);
    if (
      result.status !== 'succeeded'
      || target === undefined
      || !sameOrganization(latest.projection.organization, result.value.organization)
    ) {
      this.setState({
        ...latest,
        sections: {
          ...latest.sections,
          employees: {
            status: 'unavailable',
            message: 'Der Standort konnte nicht geladen werden; der bisherige bleibt geöffnet. Versuchen Sie es erneut.',
          },
        },
      });
      return;
    }
    this.peopleEpoch += 1;
    this.calendarEpoch += 1;
    this.setState({
      ...latest,
      managedPeople: undefined,
      calendar: undefined,
      selectedLocation: target,
      employeeProjection: result.value,
      sections: { ...latest.sections, employees: { status: 'ready' } },
      notice: null,
    });
  }

  async setTimeWindow(
    fromInclusive: string,
    toExclusive: string,
    pinned = true,
  ): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    if (
      current.status !== 'ready'
      || membershipId === null
      || !current.availableSections.includes('time_records')
      || !isBoundedTimeWindow(fromInclusive, toExclusive)
      || (
        current.timeWindow.fromInclusive === fromInclusive
        && current.timeWindow.toExclusive === toExclusive
      )
    ) return;
    this.timeWindowPinned = pinned;
    const generation = this.generation;
    const refreshEpoch = this.refreshEpoch;
    const sectionEpoch = ++this.sectionEpochs.timeRecords;
    const previousRecords = current.timeRecords;
    const previousCursor = current.timeRecordsNextCursor;
    this.setState({
      ...current,
      correctionIntent: null,
      timeReviewBusy: false,
      timeWindow: { fromInclusive, toExclusive },
      sections: { ...current.sections, timeRecords: { status: 'loading' } },
      notice: null,
    });
    const result = await this.loadSection(
      'timeRecords',
      membershipId,
      { fromInclusive, toExclusive },
    );
    if (
      generation !== this.generation
      || refreshEpoch !== this.refreshEpoch
      || sectionEpoch !== this.sectionEpochs.timeRecords
    ) return;
    if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(
        generation,
        'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.',
      );
      return;
    }
    const latest = this.state;
    if (latest.status !== 'ready') return;
    if (result.status !== 'succeeded') {
      this.setState({
        ...latest,
        timeRecords: previousRecords,
        timeRecordsNextCursor: previousCursor,
        sections: {
          ...latest.sections,
          timeRecords: {
            status: 'unavailable',
            message: sectionUnavailableMessage('timeRecords', result.status),
          },
        },
      });
      return;
    }
    this.setState(applySectionResult(latest, 'timeRecords', result.value));
  }

  async retrySection(section: AdminSection): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    if (
      current.status !== 'ready'
      || membershipId === null
      || !isAdminSectionAvailable(current.availableSections, section)
    ) return;
    const generation = this.generation;
    const refreshEpoch = this.refreshEpoch;
    const sectionEpoch = ++this.sectionEpochs[section];
    this.setState({
      ...current,
      invitation: null,
      sections: { ...current.sections, [section]: { status: 'loading' } },
      notice: null,
    });
    const result = await this.loadSection(section, membershipId, current.timeWindow);
    if (
      generation !== this.generation
      || refreshEpoch !== this.refreshEpoch
      || sectionEpoch !== this.sectionEpochs[section]
    ) return;
    if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.');
      return;
    }
    const latest = this.state;
    if (latest.status !== 'ready') return;
    if (result.status !== 'succeeded') {
      this.setState({
        ...latest,
        sections: {
          ...latest.sections,
          [section]: {
            status: 'unavailable',
            message: sectionUnavailableMessage(section, result.status),
          },
        },
      });
      return;
    }
    this.setState(applySectionResult(latest, section, result.value));
    if (section==='employees' && latest.managedPeople !== undefined) await this.refreshManagedPeople(latest.managedPeople.isRunning,false,latest.managedPeople.month,latest.managedPeople.search);
  }

  private creationIdentity(key: string) {
    let identity = this.pendingCreations.get(key);
    if (identity === undefined) {
      identity = { commandId: crypto.randomUUID(), objectId: crypto.randomUUID() };
      this.pendingCreations.set(key, identity);
    }
    return identity;
  }

  async createCustomer(displayName: string, locationId?: string): Promise<void> {
    const name = normalizeCustomerNameV1(displayName);
    if (name.status === 'invalid') return;
    displayName = name.canonicalName;
    const current = this.state;
    const membershipId = this.membershipId;
    if (
      current.status !== 'ready'
      || current.creating
      || membershipId === null
      || !current.availableSections.includes('setup')
      || displayName.trim().length < 1
      || Array.from(displayName.normalize('NFC').trim()).length > 120
    ) return;
    const generation = this.generation;
    const requestRefreshEpoch = this.refreshEpoch;
    const key = JSON.stringify(['customer', membershipId, displayName, locationId ?? null]);
    const identity = this.creationIdentity(key);
    this.setState({ ...current, creating: true, notice: null, completedAction: null });
    let result;
    try {
      result = await this.auth.withAccessToken((token) => this.api.createCustomer(token, membershipId, identity.commandId, displayName, locationId));
    } catch {
      result = { status: 'unreachable' as const };
    }
    if (
      generation !== this.generation
      || requestRefreshEpoch !== this.refreshEpoch
    ) return;
    if (result?.status === 'succeeded' || result?.status === 'conflict') this.pendingCreations.delete(key);
    if (result?.status === 'succeeded') {
      const refresh = this.refresh();
      const followupRefreshEpoch = this.refreshEpoch;
      await refresh;
      if (
        generation !== this.generation
        || followupRefreshEpoch !== this.refreshEpoch
      ) return;
      const next = this.state;
      if (next.status === 'ready') this.setState({
        ...next,
        notice: { kind: 'success', text: 'Kunde wurde sicher angelegt.' },
        completedAction: 'customer_created',
      });
    } else if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.');
    } else {
      const latest = this.state;
      if (latest.status === 'ready') {
        this.setState({
          ...latest,
          creating: false,
          notice: { kind: 'error', text: result.status === 'conflict' && result.code === 'location_required'
            ? 'Der Kunde braucht einen Standort. Wählen Sie einen Standort aus. Ihre Eingaben bleiben erhalten.'
            : result.status === 'conflict' && result.code === 'forbidden'
              ? 'Sie dürfen an diesem Standort keinen Kunden anlegen. Aktualisieren Sie die Standortauswahl. Ihre Eingaben bleiben erhalten.'
              : result.status === 'conflict' && result.code === 'invalid_request'
                ? 'Der Kunde wurde nicht angelegt. Prüfen Sie Name und Standort. Ihre Eingaben bleiben erhalten.'
                : 'Ob der Kunde angelegt wurde, ist noch unklar. Ihr eingegebener Name bleibt erhalten; prüfen Sie die Kundenliste, bevor Sie es erneut versuchen.' },
        });
      }
    }
  }

  async refreshProjects(): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    if (
      current.status !== 'ready'
      || membershipId === null
      || !current.availableSections.includes('setup')
      || current.projectBusy === true
      || this.api.projects === undefined
    ) return;
    const generation = this.generation;
    const refreshEpoch = this.refreshEpoch;
    this.setState({ ...current, projectBusy: true });
    let result;
    try {
      result = await this.auth.withAccessToken(
        (token) => this.api.projects!(token, membershipId, null),
      );
    } catch {
      result = { status: 'unreachable' as const };
    }
    if (generation !== this.generation || refreshEpoch !== this.refreshEpoch) return;
    const latest = this.state;
    if (latest.status !== 'ready') return;
    if (result?.status === 'succeeded') {
      this.setState({
        ...latest,
        projects: Object.freeze([...result.value.items]),
        projectsNextCursor: result.value.nextCursor,
        projectBusy: false,
      });
    } else if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(
        generation,
        'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.',
      );
    } else {
      this.setState({
        ...latest,
        projectBusy: false,
        notice: { kind: 'error', text: 'Die Projekte konnten nicht geladen werden; gespeicherte Daten bleiben erhalten. Versuchen Sie es erneut.' },
      });
    }
  }

  async loadMoreProjects(): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    const requestedCursor = current.status === 'ready' ? current.projectsNextCursor : undefined;
    if (
      current.status !== 'ready'
      || membershipId === null
      || !current.availableSections.includes('setup')
      || current.projectBusy === true
      || requestedCursor === undefined
      || requestedCursor === null
      || this.api.projects === undefined
    ) return;
    const generation = this.generation;
    const refreshEpoch = this.refreshEpoch;
    this.setState({ ...current, projectBusy: true });
    let result;
    try {
      result = await this.auth.withAccessToken(
        (token) => this.api.projects!(token, membershipId, requestedCursor),
      );
    } catch {
      result = { status: 'unreachable' as const };
    }
    if (generation !== this.generation || refreshEpoch !== this.refreshEpoch) return;
    const latest = this.state;
    if (latest.status !== 'ready' || latest.projectsNextCursor !== requestedCursor) return;
    if (result?.status === 'succeeded') {
      const merged = mergeCursorPage(
        latest.projects ?? [],
        result.value,
        requestedCursor,
        'projectId',
      );
      this.setState(merged === null
        ? {
            ...latest,
            projectBusy: false,
            notice: { kind: 'error', text: 'Die weiteren Projekte passen nicht zu den bereits geladenen Daten. Laden Sie die Projekte erneut.' },
          }
        : {
            ...latest,
            projects: merged.items,
            projectsNextCursor: merged.nextCursor,
            projectBusy: false,
          });
    } else if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(
        generation,
        'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.',
      );
    } else {
      this.setState({
        ...latest,
        projectBusy: false,
        notice: { kind: 'error', text: 'Weitere Projekte konnten nicht geladen werden; gespeicherte Daten bleiben erhalten. Versuchen Sie es erneut.' },
      });
    }
  }

  async createProject(displayName: string, locationId?: string): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    const name = normalizeCustomerNameV1(displayName);
    if (name.status === 'invalid') return;
    const normalized = name.canonicalName;
    if (
      current.status !== 'ready'
      || membershipId === null
      || !current.availableSections.includes('setup')
      || current.projectBusy === true
      || normalized.length === 0
      || Array.from(normalized).length > 120
      || this.api.createProject === undefined
    ) return;
    const generation = this.generation;
    const refreshEpoch = this.refreshEpoch;
    const key = JSON.stringify(['project', membershipId, normalized, locationId ?? null]);
    const identity = this.creationIdentity(key);
    this.setState({ ...current, projectBusy: true, notice: null, completedAction: null });
    let result;
    try {
      result = await this.auth.withAccessToken((token) => this.api.createProject!(
        token,
        membershipId,
        identity.commandId,
        identity.objectId,
        normalized,
        locationId,
      ));
    } catch {
      result = { status: 'unreachable' as const };
    }
    if (generation !== this.generation || refreshEpoch !== this.refreshEpoch) return;
    const latest = this.state;
    if (latest.status !== 'ready') return;
    if (result?.status === 'succeeded' || result?.status === 'conflict') this.pendingCreations.delete(key);
    if (result?.status === 'succeeded') {
      this.setState({ ...latest, projectBusy: false });
      await this.refreshProjects();
      const refreshed = this.state;
      if (refreshed.status === 'ready') {
        this.setState({
          ...refreshed,
          notice: { kind: 'success', text: 'Projekt wurde sicher angelegt.' },
          completedAction: 'project_created',
        });
      }
    } else if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(
        generation,
        'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.',
      );
    } else {
      this.setState({
        ...latest,
        projectBusy: false,
        notice: { kind: 'error', text: result.status === 'conflict'
          ? result.code === 'location_required' ? 'Wählen Sie einen Standort für das Projekt.'
            : result.code === 'invalid_request' ? 'Prüfen Sie Projektname und Standort. Ihre Eingaben bleiben erhalten.'
            : 'Ein anderer Vorgang hat das Anlegen des Projekts unterbrochen. Laden Sie die Projekte neu und versuchen Sie es erneut.'
          : 'Ob das Projekt angelegt wurde, ist noch unklar. Ihr eingegebener Name bleibt erhalten; versuchen Sie es erneut.' },
      });
    }
  }

  async deactivateProject(projectId: string): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    const project = current.status === 'ready'
      ? (this.searchedProjects??current.projects)?.find((candidate) => candidate.projectId === projectId)
      : undefined;
    if (
      current.status !== 'ready'
      || membershipId === null
      || !current.availableSections.includes('setup')
      || current.projectBusy === true
      || project === undefined
      || !project.active
      || this.api.deactivateProject === undefined
    ) return;
    const generation = this.generation;
    const refreshEpoch = this.refreshEpoch;
    this.setState({ ...current, projectBusy: true, notice: null });
    let result;
    try {
      result = await this.auth.withAccessToken((token) => this.api.deactivateProject!(
        token,
        membershipId,
        crypto.randomUUID(),
        project,
      ));
    } catch {
      result = { status: 'unreachable' as const };
    }
    if (generation !== this.generation || refreshEpoch !== this.refreshEpoch) return;
    const latest = this.state;
    if (latest.status !== 'ready') return;
    if (result?.status === 'succeeded') {
      this.setState({ ...latest, projectBusy: false });
      await this.refreshProjects();
      const refreshed = this.state;
      if (refreshed.status === 'ready') {
        this.setState({ ...refreshed, notice: { kind: 'success', text: 'Projekt wurde deaktiviert.' } });
      }
    } else if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(
        generation,
        'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.',
      );
    } else {
      const notice = result.status === 'conflict' && result.code === 'project_in_use'
        ? 'Das Projekt bleibt aktiv, weil darauf noch eine Arbeitszeit läuft. Beenden Sie diese Arbeitszeit und versuchen Sie es erneut.'
        : 'Das Projekt wurde inzwischen geändert und konnte nicht deaktiviert werden. Laden Sie die Projekte neu und versuchen Sie es erneut.';
      this.setState({ ...latest, projectBusy: false, notice: { kind: 'error', text: notice } });
    }
  }

  async refreshLocationSetup(): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    if (current.status !== 'ready' || membershipId === null
      || (!this.session?.availableSections.includes('employees') && !this.session?.availableSections.includes('setup'))
      || this.api.assignableLocations === undefined || current.locationSetupBusy) return;
    const generation = this.generation;
    const refreshEpoch = this.refreshEpoch;
    this.setState({ ...current, locationSetupBusy: true });
    let result: {
      readonly locations: readonly AdministrationLocation[];
      readonly setup: LocationSetupState | null;
      readonly locationsEnabled: boolean;
    } | null = null;
    try {
      result = await this.auth.withAccessToken(async (token) => {
        const locations = await loadAllAssignableLocations(this.api, token, membershipId);
        if (locations === null) return null;
        if (current.managementScope.kind !== 'organization' || !this.session?.availableSections.includes('setup')) {
          return { locations, setup: null, locationsEnabled: current.locationsEnabled };
        }
        if (this.api.locationSetupPage === undefined) return null;
        const [locationPage, membershipPage, targetPage, gapPage] = await Promise.all([
          loadAllLocationSetupItems(this.api, token, membershipId, 'locations'),
          loadAllLocationSetupItems(this.api, token, membershipId, 'memberships'),
          loadAllLocationSetupItems(this.api, token, membershipId, 'work_targets'),
          loadAllLocationSetupItems(this.api, token, membershipId, 'activation_gaps'),
        ]);
        if (locationPage === null || membershipPage === null || targetPage === null
          || gapPage === null || new Set([
            locationPage.locationsEnabled, membershipPage.locationsEnabled,
            targetPage.locationsEnabled, gapPage.locationsEnabled,
          ]).size !== 1) return null;
        return {
          locations,
          locationsEnabled: locationPage.locationsEnabled,
          setup: {
            locations: locationPage.items as LocationSetupState['locations'],
            memberships: membershipPage.items as LocationSetupState['memberships'],
            workTargets: targetPage.items as LocationSetupState['workTargets'],
            activationGaps: gapPage.items as LocationSetupState['activationGaps'],
          },
        };
      }) ?? null;
    } catch { result = null; }
    if (generation !== this.generation || refreshEpoch !== this.refreshEpoch) return;
    const latest = this.state;
    if (latest.status !== 'ready') return;
    if (result === null) {
      this.setState({ ...latest, locationSetupBusy: false, locationSetupFailed:true,
        notice: { kind: 'error', text: 'Die Standort-Einrichtung konnte nicht vollständig geladen werden. Versuchen Sie es erneut.' } });
      return;
    }
    this.setState({ ...latest, assignableLocations: result.locations,
      locationSetup: result.setup, locationSetupBusy: false, locationSetupFailed:false,
      locationsEnabled: result.locationsEnabled });
  }

  async createLocation(displayName: string): Promise<void> {
    const name = normalizeCustomerNameV1(displayName);
    if (name.status === 'invalid') return;
    const key = JSON.stringify(['location', this.membershipId, name.canonicalName]);
    const identity = this.creationIdentity(key);
    const succeeded = await this.runLocationMutation({ action: 'create_location', locationId: identity.objectId,
      displayName: name.canonicalName }, 'Standort wurde angelegt.', { key, commandId: identity.commandId });
    if (succeeded && this.state.status === 'ready') this.setState({ ...this.state, completedAction: 'location_created' });
  }

  async renameLocation(locationId: string, expectedRowVersion: number,
    displayName: string): Promise<void> {
    await this.runLocationMutation({ action: 'rename_location', locationId,
      expectedRowVersion, displayName }, 'Standort wurde umbenannt.');
  }

  async deactivateLocation(locationId: string, expectedRowVersion: number): Promise<void> {
    await this.runLocationMutation({ action: 'deactivate_location', locationId,
      expectedRowVersion }, 'Standort wurde stillgelegt.');
  }

  async setHomeLocation(membershipId: string, locationId: string): Promise<void> {
    await this.runLocationMutation({ action: 'set_home_location', membershipId, locationId },
      'Hauptarbeitsstandort wurde zugewiesen.');
  }

  async setWorkLocation(membershipId: string, locationId: string,
    assigned: boolean): Promise<void> {
    await this.runLocationMutation({ action: 'set_work_location', membershipId, locationId,
      assigned }, assigned ? 'Arbeitszuweisung wurde vergeben.' : 'Arbeitszuweisung wurde widerrufen.');
  }

  async setManagementLocation(membershipId: string, locationId: string,
    assigned: boolean): Promise<void> {
    await this.runLocationMutation({ action: 'set_management_location', membershipId, locationId,
      assigned }, assigned ? 'Verwaltungszuweisung wurde vergeben.' : 'Verwaltungszuweisung wurde widerrufen.');
  }

  async setWorkTargetLocation(targetType: 'customer' | 'project' | 'general_work',
    targetId: string, locationId: string): Promise<void> {
    await this.runLocationMutation({ action: 'set_work_target_location', targetType, targetId,
      locationId }, 'Arbeitsziel wurde einem Standort zugewiesen.');
  }

  async setLocationsEnabled(enabled: boolean): Promise<void> {
    const succeeded = await this.runLocationMutation({ action: 'set_locations_enabled', enabled },
      enabled ? 'Standort-Funktion wurde eingeschaltet.' : 'Standort-Funktion wurde ausgeschaltet.');
    if (!succeeded) return;
    const generation = this.generation;
    const session = await this.auth.withAccessToken((token) => this.api.session(token));
    if (generation !== this.generation || session?.status !== 'succeeded') return;
    this.session = session.value;
    const current = this.state;
    if (current.status !== 'ready') return;
    this.setState({ ...current, locationsEnabled: session.value.locationsEnabled, workModeEnabled: session.value.workModeEnabled,
      managementScope: session.value.managementScope,
      availableSections: session.value.availableSections });
    await this.refreshLocationSetup();
  }

  private async runLocationMutation(
    mutation: Record<string, unknown>,
    successNotice: string,
    creation?: { key: string; commandId: string },
  ): Promise<boolean> {
    const current = this.state;
    const membershipId = this.membershipId;
    if (current.status !== 'ready' || membershipId === null
      || current.managementScope.kind !== 'organization'
      || !this.session?.availableSections.includes('setup')
      || this.api.mutateLocationSetup === undefined || current.locationSetupBusy) return false;
    const generation = this.generation;
    const refreshEpoch = this.refreshEpoch;
    this.setState({ ...current, locationSetupBusy: true, notice: null, completedAction: null });
    let result;
    try {
      result = await this.auth.withAccessToken((token) => this.api.mutateLocationSetup!(
        token, membershipId, creation?.commandId ?? crypto.randomUUID(), mutation,
      ));
    } catch { result = { status: 'unreachable' as const }; }
    if (generation !== this.generation || refreshEpoch !== this.refreshEpoch) return false;
    const latest = this.state;
    if (latest.status !== 'ready') return false;
    if (creation && (result?.status === 'succeeded' || result?.status === 'conflict')) this.pendingCreations.delete(creation.key);
    if (result?.status === 'succeeded') {
      this.setState({ ...latest, locationSetupBusy: false, notice: { kind: 'success', text: successNotice } });
      await this.refreshLocationSetup();
      const refreshed = this.state;
      if (refreshed.status === 'ready') this.setState({ ...refreshed, notice: { kind: 'success', text: successNotice } });
      return true;
    }
    if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation,
        'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.');
      return false;
    }
    const notice = result.status === 'conflict'
      ? locationMutationNotice(result.code)
      : 'Die Standort-Änderung wurde vom Server nicht bestätigt. Laden Sie die Einrichtung neu und versuchen Sie es erneut.';
    this.setState({ ...latest, locationSetupBusy: false, notice: { kind: 'error', text: notice } });
    await this.refreshLocationSetup();
    return false;
  }

  async loadMoreEmployees(): Promise<void> {
    let current = this.state;
    const membershipId = this.membershipId;
    if (
      current.status !== 'ready'
      || membershipId === null
      || !current.availableSections.includes('employees')
      || current.employeeProjection.nextCursor === null
    ) return;
    const requestedCursor = current.employeeProjection.nextCursor;
    current = {
      ...current,
      reassignmentIntent: null,
      reassigning: false,
    };
    this.setState({
      ...current,
      sections: { ...current.sections, employees: { status: 'loading' } },
    });
    const generation = this.generation;
    const refreshEpoch = this.refreshEpoch;
    const sectionEpoch = ++this.sectionEpochs.employees;
    let result;
    try {
      result = await this.auth.withAccessToken(
        (token) => this.api.employeeProjection(
          token,
          membershipId,
          requestedCursor,
          current.selectedLocation?.id ?? null,
        ),
      );
    } catch {
      result = { status: 'unreachable' as const };
    }
    if (
      generation !== this.generation
      || refreshEpoch !== this.refreshEpoch
      || sectionEpoch !== this.sectionEpochs.employees
    ) return;
    const latest = this.state;
    if (
      latest.status !== 'ready'
      || latest.employeeProjection.nextCursor !== requestedCursor
    ) return;
    if (result?.status === 'succeeded') {
      const merged = mergeEmployeeProjection(
        latest.employeeProjection,
        result.value,
        requestedCursor,
      );
      if (merged !== null) {
        this.setState({
          ...latest,
          employeeProjection: merged,
          sections: { ...latest.sections, employees: { status: 'ready' } },
        });
      } else {
        this.setState({
          ...latest,
          sections: {
            ...latest.sections,
            employees: {
              status: 'unavailable',
              message: 'Die weiteren Mitarbeiter passen nicht zu den bereits geladenen Daten. Laden Sie den Bereich erneut.',
            },
          },
        });
      }
    } else if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.');
    } else {
      this.setState({
        ...latest,
        sections: {
          ...latest.sections,
          employees: {
            status: 'unavailable',
            message: 'Weitere Mitarbeiter konnten nicht geladen werden; gespeicherte Daten bleiben erhalten. Laden Sie den Bereich erneut.',
          },
        },
      });
    }
  }

  async createEmployeeInvitation(
    displayName: string,
    role: 'administrator' | 'standortleitung' | 'employee',
    locationId?: string | null,
  ): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    if (
      current.status !== 'ready'
      || membershipId === null
      || !current.availableSections.includes('employees')
      || (current.managementScope.kind === 'locations' && role !== 'employee')
      || !['administrator', 'standortleitung', 'employee'].includes(role)
      || (current.locationsEnabled && (
        typeof locationId !== 'string'
        || !current.assignableLocations.some((location) => location.id === locationId)
      ))
      || displayName.trim().length < 1
      || Array.from(displayName.normalize('NFC').trim()).length > 120
    ) return;
    const generation = this.generation;
    const requestRefreshEpoch = this.refreshEpoch;
    this.setState({
      ...current,
      creatingEmployee: true,
      invitation: null,
      notice: null,
      completedAction: null,
    });
    const disclosureEpoch = this.invitationDisclosureEpoch;
    let result;
    try {
      result = await this.auth.withAccessToken((token) => this.api.createEmployeeInvitation(
        token,
        membershipId,
        crypto.randomUUID(),
        displayName,
        role,
        current.locationsEnabled ? locationId ?? null : undefined,
      ));
    } catch {
      result = { status: 'unreachable' as const };
    }
    if (
      generation !== this.generation
      || requestRefreshEpoch !== this.refreshEpoch
      || disclosureEpoch !== this.invitationDisclosureEpoch
    ) return;
    const latest = this.state;
    if (latest.status !== 'ready') return;
    if (result?.status === 'succeeded') {
      this.setState({
        ...latest,
        creatingEmployee: false,
        invitation: result.value,
        notice: { kind: 'success', text: 'Einladung wurde einmalig erzeugt.' },
        completedAction: 'invitation_created',
      });
    } else if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.');
    } else if (result.status === 'conflict') {
      const notice = result.code === 'invitation_limit_reached'
        ? 'Es bestehen bereits fünf aktive Einladungen; eine weitere wurde nicht erstellt. Verwerfen Sie eine nicht mehr benötigte Einladung und versuchen Sie es erneut.'
        : result.code === 'invitation_created_token_unavailable'
          ? 'Der Zugangscode dieser Einladung kann nur einmal angezeigt werden. Erzeugen Sie bei Bedarf eine neue Einladung.'
          : 'Ein anderer Vorgang hat das Erstellen der Einladung unterbrochen. Laden Sie die Mitarbeiter neu und versuchen Sie es erneut.';
      this.setState({ ...latest, creatingEmployee: false, invitation: null, notice: { kind: 'error', text: notice } });
    } else {
      this.setState({
        ...latest,
        creatingEmployee: false,
        invitation: null,
        notice: { kind: 'error', text: 'Ob die Einladung erstellt wurde, ist noch unklar. Ihr eingegebener Name bleibt erhalten; versuchen Sie es erneut.' },
      });
    }
  }

  async revokeMembership(targetMembershipId: string, expectedRowVersion: number): Promise<void> {
    await this.mutateMembership(targetMembershipId, expectedRowVersion, null);
  }

  async readMembershipPayroll(targetMembershipId: string): Promise<PayrollReadResult<MembershipPayroll>> {
    return this.readPayrollValue((token, member) => this.api.readMembershipPayroll!(token,member,targetMembershipId));
  }
  async readPayrollSettings(fromInclusive: string, toExclusive: string): Promise<PayrollReadResult<PayrollSettings>> {
    return this.readPayrollValue((token, member) => this.api.readPayrollSettings!(token,member,fromInclusive,toExclusive));
  }
  private async readPayrollValue<T>(operation: (token: string, member: string) => Promise<import('./AdminWebApiClient').ApiResult<T>>): Promise<PayrollReadResult<T>> {
    const generation = this.generation, epoch = this.refreshEpoch, membershipId = this.membershipId;
    const failure = {status:'error' as const,message:'Die Lohnangaben konnten nicht geladen werden. Bitte versuchen Sie es erneut.'};
    if (this.state.status !== 'ready' || this.state.role !== 'administrator' || !membershipId) return failure;
    try {
      const result = await this.auth.withAccessToken(token => operation(token,membershipId));
      if (generation !== this.generation || epoch !== this.refreshEpoch || this.state.status !== 'ready') return failure;
      if (result?.status === 'succeeded') return {status:'ready',...result.value};
      if (result === null || result.status === 'rejected') await this.rejectOutsideAuthentication(generation,'Ihre Berechtigung wurde nicht bestätigt. Melden Sie sich erneut an.');
    } catch { /* The field remains recoverable and never invents a stored value. */ }
    return failure;
  }
  async setPersonnelNumber(targetMembershipId: string, expectedRowVersion: number, personnelNumber: string | null, commandId: string): Promise<RenameMembershipResult> {
    if (!isPersonnelNumber(personnelNumber)) return {status:'error',message:'Bitte verwenden Sie 1 bis 20 Zeichen: Buchstaben A–Z, Ziffern oder Bindestrich. Leer entfernt die Nummer.'};
    return this.savePayrollValue((token,member) => this.api.setPersonnelNumber!(token,member,commandId,targetMembershipId,expectedRowVersion,personnelNumber),'Personalnummer gespeichert.');
  }
  async setWorkWageType(expectedRowVersion: number, workWageType: string | null, commandId: string): Promise<RenameMembershipResult> {
    if (!isWorkWageType(workWageType)) return {status:'error',message:'Bitte geben Sie 1 bis 6 Ziffern ein. Leer entfernt die Lohnart.'};
    return this.savePayrollValue((token,member) => this.api.setWorkWageType!(token,member,commandId,expectedRowVersion,workWageType),'Lohnart gespeichert.');
  }
  private async savePayrollValue(operation: (token: string, member: string) => Promise<import('./AdminWebApiClient').ApiResult<true>>, success: string): Promise<RenameMembershipResult> {
    const generation = this.generation, epoch = this.refreshEpoch, membershipId = this.membershipId;
    const failure = {status:'error' as const,message:'Ob die Angabe gespeichert wurde, ist noch unklar. Bitte versuchen Sie es erneut.'};
    if (this.state.status !== 'ready' || this.state.role !== 'administrator' || !membershipId) return failure;
    let result;
    try {result = await this.auth.withAccessToken(token => operation(token,membershipId));} catch {return failure;}
    if (generation !== this.generation || epoch !== this.refreshEpoch || this.state.status !== 'ready') return failure;
    if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation,'Ihre Berechtigung wurde nicht bestätigt. Melden Sie sich erneut an.');
      return {status:'error',message:'Nur Administratoren dürfen Lohnangaben ändern.'};
    }
    if (result.status === 'succeeded') {
      this.setState({...this.state,notice:{kind:'success',text:success}});
      return {status:'saved'};
    }
    if (result.status === 'conflict') return {status:'error',message: result.code === 'personnel_number_conflict'
      ? 'Diese Personalnummer ist bereits vergeben, möglicherweise an einen ehemaligen Mitarbeiter. Bitte verwenden Sie eine andere Nummer.'
      : result.code === 'stale_row_version' ? 'Die Angaben wurden inzwischen geändert. Bitte schließen Sie das Blatt und öffnen Sie es erneut.'
      : result.code === 'already_departed' ? 'Der Zugang ist bereits entzogen. Seine Personalnummer bleibt unverändert.'
      : 'Die Angabe konnte nicht gespeichert werden. Bitte schließen Sie das Blatt und prüfen Sie den aktuellen Stand.'};
    return failure;
  }

  async readMembershipName(targetMembershipId: string): Promise<MembershipNameResult> {
    const generation = this.generation, epoch = this.refreshEpoch, membershipId = this.membershipId;
    const failure = { status: 'error' as const, message: 'Der Name konnte nicht geladen werden. Bitte schließen Sie das Blatt und öffnen Sie es erneut.' };
    if (this.state.status !== 'ready' || !membershipId || !this.api.readMembershipName) return failure;
    try {
      const result = await this.auth.withAccessToken(token => this.api.readMembershipName!(token, membershipId, targetMembershipId));
      if (generation !== this.generation || epoch !== this.refreshEpoch || this.state.status !== 'ready') return failure;
      if (result?.status === 'succeeded') return { status: 'ready', ...result.value };
      if (result === null || result.status === 'rejected') await this.rejectOutsideAuthentication(generation, 'Ihre Berechtigung wurde nicht bestätigt. Melden Sie sich erneut an.');
    } catch { /* Keep the sheet recoverable, without guessing a name. */ }
    return failure;
  }

  async renameMembership(targetMembershipId: string, expectedRowVersion: number, displayName: string, commandId: string): Promise<RenameMembershipResult> {
    const name = normalizeCustomerNameV1(displayName);
    if (name.status !== 'valid') return { status: 'error', message: 'Bitte geben Sie einen gültigen Namen ein.' };
    const generation = this.generation, epoch = this.refreshEpoch, membershipId = this.membershipId;
    const failure = { status: 'error' as const, message: 'Ob der Name gespeichert wurde, ist noch unklar. Bitte versuchen Sie es erneut.' };
    if (this.state.status !== 'ready' || !membershipId || !this.api.renameMembership) return failure;
    let result;
    try { result = await this.auth.withAccessToken(token => this.api.renameMembership!(token, membershipId, commandId, targetMembershipId, expectedRowVersion, name.canonicalName)); }
    catch { return failure; }
    if (generation !== this.generation || epoch !== this.refreshEpoch || this.state.status !== 'ready') return failure;
    if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Berechtigung wurde nicht bestätigt. Melden Sie sich erneut an.');
      return { status: 'error', message: 'Sie dürfen diesen Namen nicht ändern. Bitte prüfen Sie Ihre Anmeldung.' };
    }
    if (result.status === 'succeeded') {
      this.searchEpochs.set('memberships', (this.searchEpochs.get('memberships') ?? 0) + 1);
      this.searchedMembers = null;
      await this.refresh();
      if (generation !== this.generation || this.state.status !== 'ready') return failure;
      this.setState({ ...this.state,
        ...(targetMembershipId === membershipId ? { ownDisplayName: name.canonicalName } : {}),
        notice: { kind: 'success', text: 'Name wurde geändert.' } });
      return { status: 'saved' };
    }
    if (result.status === 'conflict') return { status: 'error', message:
      result.code === 'stale_row_version' ? 'Die Person wurde inzwischen geändert. Bitte schließen Sie das Blatt und öffnen Sie es erneut.'
        : result.code === 'already_departed' ? 'Der Zugang ist bereits entzogen. Sein Name bleibt unverändert.'
        : result.code === 'target_unavailable' ? 'Diese Person ist nicht mehr verfügbar. Bitte laden Sie die Mitarbeiter neu.'
        : 'Der Name konnte nicht gespeichert werden. Bitte schließen Sie das Blatt und prüfen Sie den aktuellen Stand.' };
    return failure;
  }

  async changeMembershipRole(
    targetMembershipId: string,
    expectedRowVersion: number,
    role: 'administrator' | 'standortleitung' | 'employee',
  ): Promise<void> {
    await this.mutateMembership(targetMembershipId, expectedRowVersion, role);
  }

  private async mutateMembership(
    targetMembershipId: string,
    expectedRowVersion: number,
    role: 'administrator' | 'standortleitung' | 'employee' | null,
  ): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    const target = current.status === 'ready'
      ? (this.searchedMembers??current.employeeProjection.employeeMemberships).find((entry) => entry.id === targetMembershipId)
      : undefined;
    if (
      current.status !== 'ready'
      || membershipId === null
      || !current.availableSections.includes('employees')
      || target === undefined
      || target.rowVersion !== expectedRowVersion
      || !target.active
      || (role !== null && current.managementScope.kind === 'locations')
      || (role !== null && role === target.role)
    ) return;
    const generation = this.generation;
    const refreshEpoch = this.refreshEpoch;
    let result;
    const commandId = crypto.randomUUID();
    try {
      result = await this.auth.withAccessToken((token) => role === null
        ? this.api.revokeMembership(
          token, membershipId, commandId, targetMembershipId, expectedRowVersion,
        )
        : this.api.changeMembershipRole(
          token, membershipId, commandId, targetMembershipId, expectedRowVersion, role,
        ));
    } catch {
      result = { status: 'unreachable' as const };
    }
    if (generation !== this.generation || refreshEpoch !== this.refreshEpoch) return;
    if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.');
      return;
    }
    if (result.status === 'conflict' && result.code === 'stop_awaiting_archive') {
      const pending = this.state;
      if (pending.status === 'ready') this.setState({...pending,notice:{kind:'info',text:'Der Zugang ist entzogen. Die beendete Zeit wird gesichert …'}});
      const deadline = Date.now() + 180_000;
      while (Date.now() < deadline && generation === this.generation && refreshEpoch === this.refreshEpoch) {
        await new Promise(resolve => setTimeout(resolve, 2_000));
        if (generation !== this.generation || refreshEpoch !== this.refreshEpoch) return;
        try { result = await this.auth.withAccessToken(token => this.api.revokeMembership(token,membershipId,commandId,targetMembershipId,expectedRowVersion)); }
        catch { break; }
        if (result?.status !== 'conflict' || result.code !== 'stop_awaiting_archive') break;
      }
      if (generation !== this.generation || refreshEpoch !== this.refreshEpoch) return;
      if (result?.status !== 'succeeded') {
        const latest = this.state;
        if (latest.status === 'ready') this.setState({...latest,notice:{kind:'info',text:'Der Zugang ist entzogen. Der Archivnachweis für die beendete Zeit steht noch aus.'}});
        return;
      }
    }
    if (result.status === 'succeeded') {
      await this.retrySection('employees');
      const latest = this.state;
      if (latest.status === 'ready') {
        this.setState({
          ...latest,
          roleAssignmentMembershipId:role==='standortleitung'?targetMembershipId:undefined,
          notice: { kind: 'success', text: role === null ? 'Zugang wurde entzogen.' : role==='standortleitung' ? 'Rolle geändert. Weisen Sie jetzt die Standorte zu, die diese Person verwalten darf.' : 'Rolle wurde geändert.' },
        });
      }
      return;
    }
    const latest = this.state;
    if (latest.status !== 'ready') return;
    if (result.status === 'conflict') {
      const notice = result.code === 'already_departed' ? 'Diese Person ist bereits ausgeschieden.'
        : result.code === 'running_time_too_long' ? 'Diese Zeit läuft länger als 24 Stunden. Bitte zuerst in der Personenansicht mit passender Endzeit beenden, dann den Zugang entziehen.'
        : result.code === 'running_time_active' ? 'Die laufende Zeit konnte noch nicht beendet werden. Bitte prüfen Sie die Personenansicht und versuchen Sie es erneut.'
        : result.code === 'last_administrator'
        ? 'Der Zugang bleibt bestehen, weil der Betrieb einen aktiven Administrator braucht. Ernennen Sie zuerst einen weiteren Administrator.'
        : result.code === 'self_revocation_forbidden'
          ? 'Ihr eigener Zugang bleibt bestehen, damit Sie sich nicht aussperren. Lassen Sie den Zugang von einem anderen Administrator entziehen.'
          : result.code === 'stale_row_version'
            ? 'Die Person wurde inzwischen geändert; Ihre Änderung wurde nicht gespeichert. Laden Sie den Bereich neu und versuchen Sie es erneut.'
            : result.code === 'target_unavailable'
              ? 'Die Person ist nicht mehr verfügbar; Ihre Änderung wurde nicht gespeichert. Laden Sie den Bereich neu.'
              : 'Ein anderer Vorgang hat Ihre Änderung an der Person unterbrochen. Laden Sie den Bereich neu und versuchen Sie es erneut.';
      this.setState({ ...latest, notice: { kind: 'error', text: notice } });
    } else {
      this.setState({ ...latest, notice: { kind: 'error', text: 'Ob die Änderung gespeichert wurde, ist noch unklar. Laden Sie die Mitarbeiter neu und prüfen Sie den Stand.' } });
    }
  }

  dismissInvitation(): void {
    const current = this.state;
    if (current.status !== 'ready') return;
    this.invitationDisclosureEpoch += 1;
    this.setState({
      ...current,
      creatingEmployee: false,
      invitation: null,
      notice: current.invitation === null
        ? current.notice
        : { kind: 'info', text: 'Einladungsgeheimnis wurde verworfen.' },
    });
  }

  prepareReassignment(nfcTagId: string, targetCustomerId: string): void {
    const current = this.state;
    if (current.status !== 'ready' || !this.session?.availableSections.includes('setup') || current.reassigning) return;
    const tag = (this.searchedSetup.nfcTags??current.projection.nfcTags).find((candidate) => candidate.id === nfcTagId);
    const target = (this.searchedSetup.customers??current.projection.customers).find(
      (candidate) => candidate.id === targetCustomerId && candidate.active,
    );
    if (
      tag === undefined
      || target === undefined
      || tag.assignmentState !== 'assigned'
      || tag.assignmentType !== 'work'
      || tag.targetCustomerId === null
      || tag.activeAssignmentId === null
      || tag.targetCustomerId === target.id
    ) {
      this.setState({
        ...current,
        reassignmentIntent: null,
        notice: { kind: 'error', text: 'Die Karte oder das Arbeitsziel ist nicht mehr verfügbar; die Zuordnung bleibt unverändert. Laden Sie die Einrichtung neu und wählen Sie erneut.' },
      });
      return;
    }
    this.setState({
      ...current,
      invitation: null,
      reassignmentIntent: Object.freeze({
        commandId: crypto.randomUUID(),
        nfcTagId: tag.id,
        expectedActiveAssignmentId: tag.activeAssignmentId,
        targetCustomerId: target.id,
      }),
      notice: null,
    });
  }

  cancelReassignment(): void {
    const current = this.state;
    if (current.status !== 'ready' || current.reassignmentIntent === null || current.reassigning) return;
    this.setState({
      ...current,
      reassignmentIntent: null,
      notice: { kind: 'info', text: 'Änderung wurde verworfen.' },
    });
  }

  async confirmReassignment(): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    if (
      current.status !== 'ready'
      || current.reassignmentIntent === null
      || current.reassigning
      || membershipId === null
      || !this.session?.availableSections.includes('setup')
    ) return;
    const generation = this.generation;
    const requestRefreshEpoch = this.refreshEpoch;
    const intent = current.reassignmentIntent;
    this.setState({ ...current, invitation: null, reassigning: true, notice: null });
    let result;
    try {
      result = await this.auth.withAccessToken((token) => this.api.reassignNfcTag(
        token,
        membershipId,
        intent.commandId,
        intent.nfcTagId,
        intent.expectedActiveAssignmentId,
        intent.targetCustomerId,
      ));
    } catch {
      result = { status: 'unreachable' as const };
    }
    if (
      generation !== this.generation
      || requestRefreshEpoch !== this.refreshEpoch
    ) return;
    const latest = this.state;
    if (latest.status !== 'ready' || latest.reassignmentIntent?.commandId !== intent.commandId) return;
    if (result?.status === 'succeeded') {
      const refresh = this.refresh();
      const followupRefreshEpoch = this.refreshEpoch;
      await refresh;
      if (
        generation !== this.generation
        || followupRefreshEpoch !== this.refreshEpoch
      ) return;
      const refreshed = this.state;
      if (refreshed.status === 'ready') {
        this.setState({
          ...refreshed,
          notice: { kind: 'success', text: result.value.assignmentChanged
            ? 'Karte wurde sicher neu zugeordnet.'
            : 'Die Zuordnung war bereits korrekt.' },
        });
      }
      return;
    }
    if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.');
      return;
    }
    if (result.status === 'conflict' && result.code !== 'assignment_in_use') {
      const refresh = this.refresh();
      const followupRefreshEpoch = this.refreshEpoch;
      await refresh;
      if (
        generation !== this.generation
        || followupRefreshEpoch !== this.refreshEpoch
      ) return;
      const refreshed = this.state;
      if (refreshed.status === 'ready') {
        const notice = result.code === 'assignment_target_unavailable'
          ? 'Der Kunde ist nicht mehr aktiv; die Zuordnung bleibt unverändert. Wählen Sie einen anderen aktiven Kunden.'
          : result.code === 'assignment_conflict'
            ? 'Die Zuordnung wurde inzwischen geändert; Ihre Änderung wurde nicht gespeichert. Prüfen Sie die neu geladenen Daten und versuchen Sie es erneut.'
            : 'Ein anderer Vorgang hat Ihre Änderung an der Zuordnung unterbrochen. Laden Sie die Einrichtung neu und versuchen Sie es erneut.';
        this.setState({ ...refreshed, notice: { kind: 'error', text: notice } });
      }
      return;
    }
    this.setState({
      ...latest,
      reassigning: false,
      notice: { kind: 'error', text: result.status === 'conflict'
        ? 'Die Zuordnung bleibt unverändert, weil für das bisherige Ziel noch eine Arbeitszeit läuft. Beenden Sie diese Arbeitszeit und versuchen Sie es erneut.'
        : 'Die Bestätigung für die Zuordnung fehlt. Versuchen Sie es erneut; dabei entsteht keine doppelte Zuordnung.' },
    });
  }

  prepareCorrection(
    timeRecordId: string,
    startedAt: string,
    stoppedAt: string,
    reason: string | null,
  ): void {
    const current = this.state;
    if (current.status !== 'ready' || current.timeReviewBusy || !current.availableSections.includes('time_records')) return;
    const record = current.timeRecords.find((candidate) => candidate.timeRecordId === timeRecordId);
    if (
      record === undefined || record.status !== 'stopped' || record.stoppedAt === null
      || !isClosedInterval(startedAt, stoppedAt, this.now()) || !isOptionalTimeRecordReason(reason)
      || (record.startedAt === startedAt && record.stoppedAt === stoppedAt)
    ) {
      this.setState({ ...current, correctionIntent: null, notice: { kind: 'error', text: 'Die Korrektur wurde nicht gespeichert, weil Angaben fehlen oder veraltet sind. Prüfen Sie die erhaltenen Eingaben und versuchen Sie es erneut.' } });
      return;
    }
    this.setState({
      ...current,
      invitation: null,
      reassignmentIntent: null,
      adjudicationIntent: null,
      correctionIntent: Object.freeze({
        commandId: crypto.randomUUID(), timeRecord: record, startedAt, stoppedAt, reason,
      }),
      notice: null,
    });
  }

  cancelCorrection(): void {
    const current = this.state;
    if (current.status !== 'ready' || !current.availableSections.includes('time_records') || current.correctionIntent === null || current.timeReviewBusy) return;
    this.setState({ ...current, correctionIntent: null, notice: { kind: 'info', text: 'Korrektur wurde verworfen.' } });
  }

  async confirmCorrection(): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    if (current.status !== 'ready' || !current.availableSections.includes('time_records') || current.correctionIntent === null
      || current.timeReviewBusy || membershipId === null) return;
    const generation = this.generation;
    const requestRefreshEpoch = this.refreshEpoch;
    const intent = current.correctionIntent;
    this.setState({ ...current, invitation: null, timeReviewBusy: true, notice: null });
    let result;
    try {
      result = await this.auth.withAccessToken((token) => this.api.correctTimeRecord(
        token, membershipId, intent.commandId, intent.timeRecord,
        intent.startedAt, intent.stoppedAt, intent.reason,
      ));
    } catch {
      result = { status: 'unreachable' as const };
    }
    if (
      generation !== this.generation
      || requestRefreshEpoch !== this.refreshEpoch
    ) return;
    const latest = this.state;
    if (latest.status !== 'ready' || latest.correctionIntent?.commandId !== intent.commandId) return;
    if (result?.status === 'succeeded') {
      const refresh = this.refresh();
      const followupRefreshEpoch = this.refreshEpoch;
      await refresh;
      if (
        generation === this.generation
        && followupRefreshEpoch === this.refreshEpoch
        && this.state.status === 'ready'
      ) {
        this.setState({ ...this.state, notice: { kind: 'success', text: 'Die Arbeitszeit wurde korrigiert. Die ursprüngliche Fassung bleibt erhalten.' } });
      }
    } else if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.');
    } else if (result.status === 'conflict') {
      const refresh = this.refresh();
      const followupRefreshEpoch = this.refreshEpoch;
      await refresh;
      if (
        generation === this.generation
        && followupRefreshEpoch === this.refreshEpoch
        && this.state.status === 'ready'
      ) {
        this.setState({ ...this.state, notice: { kind: 'error', text: correctionConflictNotice(result.code) } });
      }
    } else {
      this.setState({
        ...latest, timeReviewBusy: false,
        notice: { kind: 'error', text: 'Die Bestätigung für die Korrektur fehlt. Bestätigen Sie erneut; dabei entsteht keine doppelte Korrektur.' },
      });
    }
  }

  async loadSelfTimeChanges(month:string,cursor:import('@taptime/time-review-contract').SelfTimeChangePosition|null) {
    const session=this.session,generation=this.generation;
    if (!session || !isTimeReviewRole(session.role) || !this.api.querySelfTimeChanges) return null;
    const result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.querySelfTimeChanges!(token,
      {expectedMembershipId:session.membershipId,month,cursor})));
    return this.session===session && this.generation===generation && result?.status==='succeeded' ? result.value : null;
  }

  async loadReviewDays(reviewItemIds: readonly string[]): Promise<Readonly<Record<string, ReviewDayState>>> {
    const current = this.state, session = this.session;
    if (current.status !== 'ready' || !session || !current.availableSections.includes('review_items')
      || !reviewItemIds.length || reviewItemIds.length > REVIEW_DAYS_MAXIMUM_CASES || new Set(reviewItemIds).size !== reviewItemIds.length) return {};
    const items = reviewItemIds.map(id => current.reviewItems.find(item => item.reviewItemId === id));
    if (items.some(item => !item)) return {};
    const generation = this.generation, refreshEpoch = this.refreshEpoch;
    const values: Record<string, ReviewDayState> = Object.fromEntries(reviewItemIds.map(reviewItemId => [reviewItemId,
      { reviewItemId, status: 'unavailable', value: null, message: 'Die Tageszeiten konnten nicht vollständig geladen werden. Bitte versuchen Sie es erneut.' }]));
    const partial = new Map<string, ReviewDay>();
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const request: ReviewDaysRequest = { expectedMembershipId: session.membershipId, reviewItemIds, cursor };
      const result = await this.safeSectionRead(() => this.auth.withAccessToken(token => this.api.queryReviewDays?.(token, request)
        ?? Promise.resolve({ status: 'unreachable' })));
      if (generation !== this.generation || refreshEpoch !== this.refreshEpoch || session !== this.session || this.state.status !== 'ready'
        || !items.every(item => this.state.status === 'ready' && this.state.reviewItems.includes(item!))) return {};
      if (result.status === 'rejected') {
        await this.rejectOutsideAuthentication(generation, 'Ihre Berechtigung wurde nicht bestätigt. Melden Sie sich erneut an.'); return {};
      }
      if (result.status !== 'succeeded') break;
      const page = parseReviewDaysResponse(result.value, request, true);
      if (!page || page.nextCursor !== null && seen.has(page.nextCursor)) break;
      let valid = true;
      for (const day of page.days) {
        const item = items.find(item => item!.reviewItemId === day.reviewItemId)!;
        const date = businessDay(item!.occurredAt), previous = partial.get(day.reviewItemId);
        const records = [...(previous?.records ?? []), ...day.records];
        const activeRecord = day.activeRecord ?? previous?.activeRecord ?? null;
        const ids = [...records.map(row => row.timeRecordId), ...(activeRecord ? [activeRecord.timeRecordId] : [])];
        if (values[day.reviewItemId]?.status === 'ready' || previous?.activeRecord && day.activeRecord
          || day.windowStartedAt !== new Date(dayStart(date)).toISOString()
          || day.windowEndedAt !== new Date(dayStart(shiftDay(date, 1))).toISOString()
          || new Set(ids).size !== ids.length) { valid = false; break; }
        const value = { ...day, records, activeRecord };
        partial.set(day.reviewItemId, value);
        if (day.complete) values[day.reviewItemId] = { reviewItemId: day.reviewItemId, status: 'ready', value: { ...value, nextCursor: null } };
      }
      if (!valid) break;
      cursor = page.nextCursor;
      if (cursor !== null) seen.add(cursor);
    } while (cursor !== null);
    return values;
  }

  async loadReviewDay(reviewItemId:string):Promise<void> {
    const current=this.state,session=this.session;
    if (current.status!=='ready' || !session || !current.availableSections.includes('review_items') || current.timeReviewBusy) return;
    const item=current.reviewItems.find(item=>item.reviewItemId===reviewItemId);
    if (!item) return;
    const day=businessDay(item.occurredAt);
    const fromInclusive=new Date(dayStart(day)).toISOString(),toExclusive=new Date(dayStart(shiftDay(day,1))).toISOString();
    const generation=this.generation,refreshEpoch=this.refreshEpoch,epoch=++this.reviewDayEpoch;
    this.setState({...current,reviewDay:{reviewItemId,status:'loading',value:null}});
    let cursor:string|null=null,value:MobileOwnTimeQueryResponse|null=null;
    const seen=new Set<string>();
    do {
      const result=await this.safeSectionRead(()=>this.auth.withAccessToken(token=>this.api.managedPersonTime?.(token,
        {expectedMembershipId:session.membershipId,targetMembershipId:item.employeeMembershipId,fromInclusive,toExclusive,cursor,limit:20}) ?? Promise.resolve({status:'unreachable'})));
      if (generation!==this.generation || refreshEpoch!==this.refreshEpoch || epoch!==this.reviewDayEpoch || this.state.status!=='ready'
        || !this.state.reviewItems.some(row=>row.reviewItemId===reviewItemId)) return;
      if (result.status==='rejected') {
        await this.rejectOutsideAuthentication(generation,'Ihre Berechtigung wurde nicht bestätigt. Melden Sie sich erneut an.');return;
      }
      if(result.status!=='succeeded') break;
      const page=result.value;
      const records:MobileOwnTimeQueryResponse['records']=[...(value?.records ?? []),...page.records];
      if(page.windowStartedAt!==fromInclusive || page.windowEndedAt!==toExclusive
        || (value && !sameActiveRecord(value.activeRecord,page.activeRecord))
        || new Set(records.map(record=>record.timeRecordId)).size!==records.length
        || (page.nextCursor!==null && (seen.has(page.nextCursor) || page.records.length===0))) break;
      value={...page,records};cursor=page.nextCursor;
      if(cursor!==null) seen.add(cursor);
      else {
        const activeRecord=value.activeRecord && value.activeRecord.startedAt<toExclusive ? value.activeRecord : null;
        this.setState({...this.state,reviewDay:{reviewItemId,status:'ready',value:{...value,activeRecord}}});return;
      }
    } while(cursor!==null);
    if(this.state.status==='ready')this.setState({...this.state,reviewDay:{reviewItemId,status:'unavailable',value:null,
      message:'Die Tageszeiten konnten nicht vollständig geladen werden. Bitte versuchen Sie es erneut.'}});
  }

  async loadReviewCorrectionRecords(reviewItemId: string, month: string, append = false): Promise<void> {
    const current = this.state;
    const session = this.session;
    const window = monthTimeWindow(month);
    if (current.status !== 'ready' || session === null || !current.availableSections.includes('review_items')
      || current.timeReviewBusy || current.adjudicationIntent !== null || window === null) return;
    const item = current.reviewItems.find(item => item.reviewItemId === reviewItemId);
    if (item === undefined) return;
    const previous = current.reviewCorrectionRecords;
    const sameSelection = previous?.reviewItemId === reviewItemId && previous.month === month
      && previous.targetMembershipId === item.employeeMembershipId;
    const cursor = append && sameSelection ? previous.nextCursor : null;
    if (append && (cursor === null || previous?.status === 'loading')) return;
    const toExclusive = append && sameSelection ? previous.toExclusive
      : new Date(Math.min(Date.parse(window.toExclusive), this.now())).toISOString();
    const selection = {reviewItemId, toExclusive, targetMembershipId: item.employeeMembershipId, month,
      records: append && sameSelection ? previous.records : [], nextCursor: cursor,
      usedCursors: append && sameSelection ? previous.usedCursors : [], message: null};
    const generation = this.generation, refreshEpoch = this.refreshEpoch, epoch = ++this.reviewCorrectionEpoch;
    this.setState({...current, reviewCorrectionRecords: {...selection, status: 'loading'}});
    const result = toExclusive <= window.fromInclusive ? {status: 'unreachable' as const}
      : await this.safeSectionRead(() => this.auth.withAccessToken(token => this.api.managedPersonTime?.(token,
        {expectedMembershipId: session.membershipId, targetMembershipId: item.employeeMembershipId,
          ...window, toExclusive, cursor, limit: 20}) ?? Promise.resolve({status: 'unreachable'})));
    if (generation !== this.generation || refreshEpoch !== this.refreshEpoch || epoch !== this.reviewCorrectionEpoch
      || this.state.status !== 'ready') return;
    if (result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Berechtigung wurde nicht bestätigt. Melden Sie sich erneut an.');
      return;
    }
    if (result.status === 'succeeded') {
      const page = result.value;
      const records = page.records.filter(record => record.status === 'stopped');
      const seen = new Set(selection.records.map(record => record.timeRecordId));
      if (page.windowStartedAt === window.fromInclusive && page.windowEndedAt === toExclusive
        && records.every(record => record.details !== undefined && !seen.has(record.timeRecordId))
        && new Set(records.map(record => record.timeRecordId)).size === records.length
        && (page.nextCursor === null || (page.records.length > 0 && page.nextCursor !== cursor
          && !selection.usedCursors.includes(page.nextCursor)))) {
        this.setState({...this.state, reviewCorrectionRecords: {...selection, status: 'ready',
          records: [...selection.records, ...records.map(record => ({...record, ...record.details!, employeeDisplayName: item.employeeDisplayName}))],
          nextCursor: page.nextCursor, usedCursors: cursor === null ? [] : [...selection.usedCursors, cursor]}});
        return;
      }
    }
    this.setState({...this.state, reviewCorrectionRecords: {...selection, status: 'unavailable',
      message: 'Die Zeiten dieser Person konnten nicht geladen werden. Bitte versuchen Sie es erneut.'}});
  }

  prepareAdjudication(
    reviewItemId: string,
    resolution: ReviewAdjudicationIntent['resolution'],
    timeRecordId: string | null,
    startedAt: string | null,
    stoppedAt: string | null,
    reason: string, workMode?: WorkMode,
  ): void {
    const current = this.state;
    if (current.status !== 'ready' || current.timeReviewBusy || !isTimeReviewRole(current.role) || !current.availableSections.includes('review_items')) return;
    const reviewItem = current.reviewItems.find((candidate) => candidate.reviewItemId === reviewItemId);
    if (reviewItem?.recovery?.state === 'completeness_unconfirmed' || resolution === 'completeness_unconfirmed' && reviewItem?.source !== 'restore_recovery'
      || reviewItem?.source !== 'restore_recovery' && (reviewItem?.targetType === 'break' || reviewItem?.source === 'offline_skip') && resolution !== 'no_time_record_change') {
      this.setState({...current, adjudicationIntent: null, notice: {kind: 'error',
        text: 'Dieser Prüffall kann nur mit einer Begründung ohne Arbeitszeitänderung geschlossen werden.'}});
      return;
    }
    if (current.workModeEnabled && reviewItem?.recovery && resolution==='create_recovered_time_record' && !workMode) return;
    const selection = current.reviewCorrectionRecords;
    const record = timeRecordId === null || selection?.reviewItemId !== reviewItemId
      || selection.targetMembershipId !== reviewItem?.employeeMembershipId || selection.status !== 'ready'
      ? null : selection.records.find((candidate) => candidate.timeRecordId === timeRecordId) ?? null;
    if (resolution === 'adjust_existing_time_record' && record === null) {
      this.setState({...current, adjudicationIntent: null, notice: {kind: 'error',
        text: 'Wählen Sie eine abgeschlossene Arbeitszeit dieser Person. Laden Sie die Auswahl bei Bedarf erneut.'}});
      return;
    }
    const noChangeIsValid = (resolution === 'no_time_record_change' || resolution === 'completeness_unconfirmed')
      && timeRecordId === null && startedAt === null && stoppedAt === null;
    const recoveredIsValid = resolution === 'create_recovered_time_record'
      && (reviewItem?.source !== 'restore_recovery' || reviewItem.targetType !== 'break' && !!reviewItem.targetId)
      && timeRecordId === null && startedAt !== null && stoppedAt !== null
      && isClosedInterval(startedAt, stoppedAt, this.now());
    const adjustmentIsValid = resolution === 'adjust_existing_time_record'
      && record?.status === 'stopped' && record.stoppedAt !== null
      && startedAt !== null && stoppedAt !== null
      && isClosedInterval(startedAt, stoppedAt, this.now())
      && (record.startedAt !== startedAt || record.stoppedAt !== stoppedAt || !!workMode);
    if (reviewItem === undefined || !isValidTimeReviewReason(reason)
      || (!noChangeIsValid && !recoveredIsValid && !adjustmentIsValid)) {
      this.setState({ ...current, adjudicationIntent: null, notice: { kind: 'error', text: 'Die Entscheidung wurde nicht gespeichert, weil Angaben fehlen oder veraltet sind. Prüfen Sie die erhaltenen Eingaben und versuchen Sie es erneut.' } });
      return;
    }
    this.setState({
      ...current,
      invitation: null,
      reassignmentIntent: null,
      correctionIntent: null,
      adjudicationIntent: Object.freeze({
        commandId: crypto.randomUUID(), reviewItem, resolution, ...(workMode ? {workMode} : {}),
        timeRecord: record, startedAt, stoppedAt, reason,
      }),
      notice: null,
    });
  }

  cancelAdjudication(): void {
    const current = this.state;
    if (current.status !== 'ready' || !current.availableSections.includes('review_items') || current.adjudicationIntent === null || current.timeReviewBusy) return;
    this.setState({ ...current, adjudicationIntent: null, notice: { kind: 'info', text: 'Die Prüfentscheidung wurde verworfen.' } });
  }

  async confirmAdjudication(): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    if (current.status !== 'ready' || !current.availableSections.includes('review_items') || current.adjudicationIntent === null
      || current.timeReviewBusy || membershipId === null) return;
    const generation = this.generation;
    const requestRefreshEpoch = this.refreshEpoch;
    const intent = current.adjudicationIntent;
    const resolution = buildResolution(intent);
    if (resolution === null) return;
    this.setState({ ...current, invitation: null, timeReviewBusy: true, notice: null });
    let result;
    try {
      result = await this.auth.withAccessToken((token) => intent.reviewItem.source === 'restore_recovery'
        ? this.api.resolveRestoreReview && intent.reviewItem.recovery
          ? this.api.resolveRestoreReview(token, {expectedMembershipId: membershipId, commandId: intent.commandId,
            evidenceId: intent.reviewItem.reviewItemId, expectedEvidenceDigest: intent.reviewItem.recovery.evidenceDigest,
            resolution, reason: intent.reason})
          : Promise.resolve({status: 'unreachable' as const})
        : this.api.adjudicateReviewItem(token, membershipId, intent.commandId, intent.reviewItem.reviewItemId, resolution, intent.reason));
    } catch {
      result = { status: 'unreachable' as const };
    }
    if (
      generation !== this.generation
      || requestRefreshEpoch !== this.refreshEpoch
    ) return;
    const latest = this.state;
    if (latest.status !== 'ready' || latest.adjudicationIntent?.commandId !== intent.commandId) return;
    if (result?.status === 'succeeded') {
      const refresh = this.refresh();
      const followupRefreshEpoch = this.refreshEpoch;
      await refresh;
      if (
        generation === this.generation
        && followupRefreshEpoch === this.refreshEpoch
        && this.state.status === 'ready'
      ) {
        this.setState({ ...this.state, notice: { kind: 'success', text: 'Die Entscheidung wurde gespeichert.' } });
      }
    } else if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.');
    } else if (result.status === 'conflict') {
      const refresh = this.refresh();
      const followupRefreshEpoch = this.refreshEpoch;
      await refresh;
      if (
        generation === this.generation
        && followupRefreshEpoch === this.refreshEpoch
        && this.state.status === 'ready'
      ) {
        this.setState({ ...this.state, notice: { kind: 'error', text: adjudicationConflictNotice(result.code, intent.reviewItem.source) } });
      }
    } else {
      this.setState({
        ...latest, timeReviewBusy: false,
        notice: { kind: 'error', text: 'Die Bestätigung für die Entscheidung fehlt. Bestätigen Sie erneut; dabei entsteht keine doppelte Arbeitszeit.' },
      });
    }
  }

  async loadMoreTimeRecords(): Promise<void> {
    await this.loadMoreCursorSection('timeRecords');
  }

  async loadMoreReviewItems(): Promise<void> {
    await this.loadMoreCursorSection('reviewItems');
  }

  async exportTimeRecords(version: 3 | 4 | 5 = 3): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    if (
      current.status !== 'ready'
      || current.timeReviewBusy
      || membershipId === null
      || !current.availableSections.includes('time_export')
    ) return;
    const generation = this.generation;
    const requestRefreshEpoch = this.refreshEpoch;
    this.setState({ ...current, timeReviewBusy: true, notice: null });
    let result;
    try {
      result = await this.auth.withAccessToken((token) => this.api.exportTimeEntries(
        token, membershipId, current.timeWindow.fromInclusive, current.timeWindow.toExclusive, ...(version===3?[]:[current.workModeEnabled ? (version === 4 ? 6 : 7) : version] as const),
      ));
    } catch {
      result = { status: 'unreachable' as const };
    }
    if (
      generation !== this.generation
      || requestRefreshEpoch !== this.refreshEpoch
    ) return;
    const latest = this.state;
    if (latest.status !== 'ready') return;
    if (result?.status === 'succeeded') {
      try {
        const href = URL.createObjectURL(result.value.blob);
        const anchor = document.createElement('a');
        anchor.href = href;
        anchor.download = result.value.filename;
        anchor.rel = 'noopener';
        anchor.click();
        URL.revokeObjectURL(href);
        this.setState({ ...latest, timeReviewBusy: false, notice: { kind: 'success', text: 'Die CSV-Datei wurde erstellt und heruntergeladen.' } });
      } catch {
        this.setState({ ...latest, timeReviewBusy: false, notice: { kind: 'error', text: 'Die CSV-Datei konnte nicht vollständig geladen werden. Ihre Arbeitszeiten bleiben erhalten; versuchen Sie den Download erneut.' } });
      }
    } else if (result?.status === 'conflict' && result.code === 'export_limit_exceeded') {
      this.setState({ ...latest, timeReviewBusy: false, notice: { kind: 'error', text: 'Dieser Monat überschreitet die Exportgrenze. Ihre Arbeitszeiten sind vollständig gespeichert. Bitte wenden Sie sich an den Support.' } });
    } else if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.');
    } else {
      this.setState({ ...latest, timeReviewBusy: false, notice: { kind: 'error', text: 'Die CSV-Datei konnte nicht heruntergeladen werden. Ihre Arbeitszeiten bleiben erhalten; versuchen Sie es später erneut.' } });
    }
  }

  private async loadMoreCursorSection(section: 'timeRecords' | 'reviewItems'): Promise<void> {
    const current = this.state;
    const membershipId = this.membershipId;
    if (
      current.status !== 'ready'
      || membershipId === null
      || !isAdminSectionAvailable(current.availableSections, section)
    ) return;
    const requestedCursor = section === 'timeRecords'
      ? current.timeRecordsNextCursor
      : current.reviewItemsNextCursor;
    if (requestedCursor === null || current.sections[section].status === 'loading') return;
    const generation = this.generation;
    const refreshEpoch = this.refreshEpoch;
    const sectionEpoch = ++this.sectionEpochs[section];
    this.setState({
      ...current,
      invitation: null,
      sections: { ...current.sections, [section]: { status: 'loading' } },
    });
    let result;
    try {
      result = section === 'timeRecords'
        ? await this.auth.withAccessToken((token) => this.api.timeRecords(
            token,
            membershipId,
            current.timeWindow.fromInclusive,
            current.timeWindow.toExclusive,
            requestedCursor,
          ))
        : await this.auth.withAccessToken(
            (token) => this.api.reviewItems(token, membershipId, requestedCursor),
          );
    } catch {
      result = { status: 'unreachable' as const };
    }
    if (
      generation !== this.generation
      || refreshEpoch !== this.refreshEpoch
      || sectionEpoch !== this.sectionEpochs[section]
    ) return;
    if (result === null || result.status === 'rejected') {
      await this.rejectOutsideAuthentication(generation, 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.');
      return;
    }
    const latest = this.state;
    if (latest.status !== 'ready') return;
    if (result.status !== 'succeeded') {
      this.setState({
        ...latest,
        sections: {
          ...latest.sections,
          [section]: {
            status: 'unavailable',
            message: sectionUnavailableMessage(section, apiFailureStatus(result)),
          },
        },
      });
      return;
    }
    const merged = section === 'timeRecords'
      ? mergeCursorPage(latest.timeRecords, result.value as CursorPage<SafeTimeRecord>, requestedCursor, 'timeRecordId')
      : mergeCursorPage(latest.reviewItems, result.value as CursorPage<SafeReviewItem>, requestedCursor, 'reviewItemId');
    if (merged === null) {
      this.setState({
        ...latest,
        sections: {
          ...latest.sections,
          [section]: {
            status: 'unavailable',
            message: 'Die weiteren Daten passen nicht zu den bereits geladenen Daten. Laden Sie den Bereich erneut.',
          },
        },
      });
      return;
    }
    if (section === 'timeRecords') {
      this.setState({
        ...latest,
        timeRecords: merged.items as readonly SafeTimeRecord[],
        timeRecordsNextCursor: merged.nextCursor,
        sections: { ...latest.sections, timeRecords: { status: 'ready' } },
      });
    } else {
      this.setState({
        ...latest,
        reviewItems: merged.items as readonly SafeReviewItem[],
        reviewItemsNextCursor: merged.nextCursor,
        sections: { ...latest.sections, reviewItems: { status: 'ready' } },
      });
    }
  }

  private async loadReadyData(
    session: Session,
    requestedTimeWindow?: { readonly fromInclusive: string; readonly toExclusive: string },
    locationId: string | null = null,
  ): Promise<ReadyDataResult> {
    const timeWindow = requestedTimeWindow ?? boundedTimeWindow(this.now());
    const membershipId = session.membershipId;
    const [projection, employees, records, reviewItems] = await Promise.all([
      session.availableSections.includes('setup')
        ? this.safeSectionRead(
            () => this.auth.withAccessToken(
              (token) => this.api.projection(token, membershipId, null),
            ),
          )
        : Promise.resolve({ status: 'closed' as const }),
      session.availableSections.includes('employees')
        ? this.safeSectionRead(
            () => this.auth.withAccessToken(
              (token) => this.api.employeeProjection(token, membershipId, null, locationId),
            ),
          )
        : Promise.resolve({ status: 'closed' as const }),
      session.availableSections.includes('time_records')
        ? this.safeSectionRead(
            () => this.auth.withAccessToken((token) => this.api.timeRecords(
              token, membershipId, timeWindow.fromInclusive, timeWindow.toExclusive, null,
            )),
          )
        : Promise.resolve({ status: 'closed' as const }),
      session.availableSections.includes('review_items')
        ? this.safeSectionRead(
            () => this.auth.withAccessToken(
              (token) => this.api.reviewItems(token, membershipId, null),
            ),
          )
        : Promise.resolve({ status: 'closed' as const }),
    ]);
    if ([projection, employees, records, reviewItems].some(
      (result) => result.status === 'rejected',
    )) return { status: 'rejected' };
    if (
      employees.status === 'conflict'
      && employees.code === 'location_scope_forbidden'
    ) return { status: 'location_scope_forbidden' };
    const normalizedProjection = normalizeSectionResult(projection);
    const normalizedEmployees = normalizeSectionResult(employees);
    const normalizedRecords = normalizeSectionResult(records);
    const normalizedReviewItems = normalizeSectionResult(reviewItems);
    return {
      status: [
        normalizedProjection,
        normalizedEmployees,
        normalizedRecords,
        normalizedReviewItems,
      ].every((result) => result.status === 'succeeded' || result.status === 'closed')
        ? 'succeeded'
        : 'partial',
      projection: normalizedProjection,
      employeeProjection: normalizedEmployees,
      timeRecords: normalizedRecords,
      reviewItems: normalizedReviewItems,
      timeWindow,
    };
  }

  private async safeSectionRead<Value>(
    operation: () => Promise<ApiResult<Value> | null>,
  ): Promise<ApiResult<Value>> {
    try {
      return await operation() ?? { status: 'rejected' };
    } catch {
      return { status: 'unreachable' };
    }
  }

  private async loadSection(
    section: AdminSection,
    membershipId: string,
    timeWindow: { readonly fromInclusive: string; readonly toExclusive: string },
  ): Promise<
    | { readonly status: 'succeeded'; readonly value: unknown }
    | { readonly status: 'rejected' | ApiFailureStatus }
    | null
  > {
    const current = this.state;
    if (
      current.status !== 'ready'
      || !isAdminSectionAvailable(current.availableSections, section)
    ) return { status: 'invalid_response' };
    try {
      let result: ApiResult<unknown> | null;
      if (section === 'setup') {
        result = await this.auth.withAccessToken(
          (token) => this.api.projection(token, membershipId, null),
        );
      } else if (section === 'employees') {
        result = await this.auth.withAccessToken(
          (token) => this.api.employeeProjection(
            token,
            membershipId,
            null,
            current.selectedLocation?.id ?? null,
          ),
        );
      } else if (section === 'timeRecords') {
        result = await this.auth.withAccessToken((token) => this.api.timeRecords(
          token, membershipId, timeWindow.fromInclusive, timeWindow.toExclusive, null,
        ));
      } else {
        result = await this.auth.withAccessToken(
          (token) => this.api.reviewItems(token, membershipId, null),
        );
      }
      if (result === null || result.status === 'rejected') return result;
      switch (result.status) {
        case 'succeeded': return result;
        case 'unreachable':
        case 'invalid_response': return result;
        case 'conflict': return { status: 'invalid_response' };
        default: return result satisfies never;
      }
    } catch {
      return { status: 'unreachable' };
    }
  }

  private async completeSignIn(generation: number, email: string, password: string, resume = false): Promise<void> {
    try {
      const outcome = resume ? 'signed_in' : await this.auth.signIn(email, password);
      if (outcome !== 'signed_in') {
        await this.safeSignOut();
        if (generation === this.generation) this.setState({
          status: 'signed_out',
          notice: { kind: 'error', text: signInFailureNotice(outcome) },
        });
        return;
      }
      if (generation !== this.generation) { await this.safeSignOut(); return; }
      const sessionResult = await this.auth.withAccessToken((token) => this.api.session(token));
      if (generation !== this.generation) { await this.safeSignOut(); return; }
      if (sessionResult?.status !== 'succeeded') {
        await this.rejectWithinAuthentication(generation, 'Die Anmeldung wurde nicht bestätigt. Melden Sie sich erneut an.');
        return;
      }
      const session = sessionResult.value;
      if (session.availableSections.length === 0) {
        await this.rejectWithinAuthentication(
          generation,
          'Für diesen Zugang ist derzeit kein Verwaltungsbereich geöffnet. Wenden Sie sich an die Betriebsverwaltung, wenn Sie hier arbeiten sollen.',
          true,
        );
        return;
      }
      this.membershipId = session.membershipId;
      this.session = session;
      this.setState({ status: 'loading' });
      let firstBrand: BrandFields = {};
      void this.loadBranding(generation,session.organizationId,this.refreshEpoch,fields => { firstBrand = fields; });
      let locationId = session.locationsEnabled && session.managementScope.kind === 'locations'
        ? this.requestedLocationId ?? session.managementScope.locations[0]?.id ?? null
        : null;
      let projection = await this.loadReadyData(session, undefined, locationId);
      let notice: Notice | null = null;
      if (projection.status === 'location_scope_forbidden') {
        const fallback = session.managementScope.kind === 'locations'
          ? session.managementScope.locations[0]?.id ?? null
          : null;
        if (fallback === null || fallback === locationId) {
          throw new Error('The reported management Location is unavailable');
        }
        locationId = fallback;
        this.requestedLocationId = fallback;
        projection = await this.loadReadyData(session, undefined, fallback);
        notice = { kind: 'info', text: 'Der angeforderte Standort gehört nicht zu Ihren Verwaltungsstandorten. Stattdessen wurde Ihr erster verfügbarer Standort geöffnet.' };
      }
      if (generation !== this.generation) { await this.safeSignOut(); return; }
      if (projection.status === 'rejected') {
        await this.rejectWithinAuthentication(generation, 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiterzuarbeiten.');
      } else if (projection.status === 'location_scope_forbidden') {
        throw new Error('The fallback management Location was rejected');
      } else if (
        projection.projection.status === 'succeeded'
        || projection.employeeProjection.status === 'succeeded'
        || session.availableSections.includes('own_time')
        || session.availableSections.includes('manual_capture')
      ) {
        const boundOrganization = projection.projection.status === 'succeeded'
          ? projection.projection.value.organization
          : projection.employeeProjection.status === 'succeeded'
            ? projection.employeeProjection.value.organization
            : { id: session.organizationId, name: 'Ihr Betrieb' };
        if (
          boundOrganization === null
          || boundOrganization.id !== session.organizationId
        ) throw new Error('Organization binding unavailable');
        const setupProjection = projection.projection.status === 'succeeded'
          ? projection.projection.value
          : emptyProjection(boundOrganization);
        const employeeProjection = projection.employeeProjection.status === 'succeeded'
          ? projection.employeeProjection.value
          : emptyEmployeeProjection(boundOrganization);
        const selectedLocation = session.managementScope.kind === 'locations'
          ? session.managementScope.locations.find((location) => location.id === locationId) ?? null
          : null;
        if (
          session.locationsEnabled
          && session.managementScope.kind === 'locations'
          && session.availableSections.includes('employees')
          && selectedLocation === null
        ) throw new Error('Selected management Location is absent from the Session');
        const next = readyState(
          session,
          selectedLocation,
          setupProjection,
          employeeProjection,
          projection.timeRecords.status === 'succeeded'
            ? projection.timeRecords.value
            : { items: [], nextCursor: null },
          projection.reviewItems.status === 'succeeded'
            ? projection.reviewItems.value
            : { items: [], nextCursor: null },
          projection.timeWindow,
          sectionStates(projection),
        );
        this.setState({ ...next, ...firstBrand, notice });
        await this.refreshLocationSetup();
      } else {
        const failure = readyDataFailureStatus(projection);
        this.setState({
          status: 'unavailable',
          message: administrationUnavailableMessage(failure),
        });
      }
    } catch {
      await this.safeSignOut();
      if (generation === this.generation) {
        this.membershipId = null;
        this.session = null;
    this.pendingManual = null;this.pendingStops.clear();this.pendingCreations.clear();this.pendingAssignments.clear();this.assignedTargets=null;
        this.setState({ status: 'unavailable', message: 'Die Anmeldung ist derzeit nicht erreichbar. Versuchen Sie es später erneut.' });
      }
    }
  }

  private async loadBranding(generation: number, organizationId: string, refreshEpoch: number, onLoading?: (fields: BrandFields) => void) {
    if (!this.api.branding) return;
    const result = await this.safeSectionRead(() => this.auth.withAccessToken(token => this.api.branding!(token)));
    if (this.generation !== generation || this.refreshEpoch !== refreshEpoch || this.session?.organizationId !== organizationId) return;
    if (result?.status === 'succeeded' && result.value.organizationId === organizationId) {
      const fields = {branding:result.value.branding ?? undefined,brandOrganizationName:result.value.branding ? result.value.organizationName : undefined};
      if (this.state.status === 'loading') onLoading?.(fields);
      else if (this.state.status === 'ready') this.setState({...this.state,...fields});
    }
  }

  private async rejectWithinAuthentication(generation: number, message: string, forbidden = false): Promise<void> {
    if (generation !== this.generation) { await this.safeSignOut(); return; }
    this.membershipId = null;
    this.session = null;
    this.pendingManual = null;this.pendingStops.clear();this.pendingCreations.clear();this.pendingAssignments.clear();this.assignedTargets=null;
    const invalidatedGeneration = ++this.generation;
    await this.safeSignOut();
    if (invalidatedGeneration === this.generation) this.setState({ status: forbidden ? 'forbidden' : 'unavailable', message });
  }

  private async rejectOutsideAuthentication(generation: number, message: string): Promise<void> {
    if (generation !== this.generation) return;
    this.membershipId = null;
    this.session = null;
    this.pendingManual = null;this.pendingStops.clear();this.pendingCreations.clear();this.pendingAssignments.clear();this.assignedTargets=null;
    this.generation += 1;
    this.setState({ status: 'unavailable', message });
    await this.enqueueAuthentication(() => this.safeSignOut());
  }

  private enqueueAuthentication(operation: () => Promise<void>): Promise<void> {
    const queued = this.authenticationQueue.then(operation, operation);
    this.authenticationQueue = queued.catch(() => undefined);
    return queued;
  }

  private async safeSignOut(): Promise<void> {
    // A pause invalidates in-flight projections but retains provider credentials for retry.
    // Explicit signOut() sets signed_out first and still clears the provider session.
    if (this.state.status === 'organization_paused') return;
    try { await this.auth.signOut(); } catch { /* local state remains invalidated */ }
  }

  private setState(requestedState: AdminWebState): void {
    if(requestedState.status!=='ready'||this.state.status!=='ready'||requestedState.membershipId!==this.state.membershipId||requestedState.role!==this.state.role||requestedState.selectedLocation?.id!==this.state.selectedLocation?.id) {
      this.searchedSetup={};this.searchedMembers=null;this.searchedProjects=null;
    }
    this.clearInvitationExpiryTimer();
    const previousInvitation = this.state.status === 'ready' ? this.state.invitation : null;
    let state = requestedState;
    if (state.status === 'ready' && state.invitation !== null) {
      const recordedEpoch = this.invitationDisclosureEpochs.get(state.invitation);
      if (recordedEpoch === undefined) {
        this.invitationDisclosureEpoch += 1;
        this.invitationDisclosureEpochs.set(state.invitation, this.invitationDisclosureEpoch);
      } else if (recordedEpoch !== this.invitationDisclosureEpoch) {
        state = {
          ...state,
          invitation: this.state.status === 'ready' ? this.state.invitation : null,
        };
      }
    }
    const nextInvitation = state.status === 'ready' ? state.invitation : null;
    if (previousInvitation !== null && nextInvitation === null) {
      this.invitationDisclosureEpoch += 1;
    }
    this.state = Object.freeze(state);
    if (state.status === 'ready' && state.invitation !== null) {
      const generation = this.generation;
      const invitation = state.invitation;
      const remaining = Date.parse(invitation.expiresAt) - Date.now();
      if (remaining <= 0) {
        this.state = Object.freeze({
          ...state,
          invitation: null,
          notice: { kind: 'error' as const, text: 'Die Einladung ist abgelaufen und kann nicht mehr verwendet werden. Erzeugen Sie eine neue Einladung.' },
        });
      } else {
        this.invitationExpiryTimer = setTimeout(() => {
          const current = this.state;
          if (
            generation === this.generation
            && current.status === 'ready'
            && current.invitation?.value === invitation.value
          ) {
            this.setState({
              ...current,
              invitation: null,
              notice: { kind: 'error' as const, text: 'Die Einladung ist abgelaufen und kann nicht mehr verwendet werden. Erzeugen Sie eine neue Einladung.' },
            });
          }
        }, Math.min(remaining, 2_147_483_647));
      }
    }
    for (const listener of this.listeners) listener();
  }

  private clearInvitationExpiryTimer(): void {
    if (this.invitationExpiryTimer !== null) {
      clearTimeout(this.invitationExpiryTimer);
      this.invitationExpiryTimer = null;
    }
  }
}

async function loadAllAssignableLocations(
  api: AdminWebApiPort,
  token: string,
  membershipId: string,
): Promise<readonly AdministrationLocation[] | null> {
  if (api.assignableLocations === undefined) return null;
  const locations: AdministrationLocation[] = [];
  let cursor: string | null = null;
  do {
    const page = await api.assignableLocations(token, membershipId, cursor);
    if (page.status !== 'succeeded') return null;
    locations.push(...page.value.items);
    cursor = page.value.nextCursor;
  } while (cursor !== null);
  return Object.freeze(locations);
}

async function loadAllLocationSetupItems(
  api: AdminWebApiPort,
  token: string,
  membershipId: string,
  kind: 'locations' | 'memberships' | 'work_targets' | 'activation_gaps',
): Promise<{ readonly locationsEnabled: boolean; readonly items: readonly unknown[] } | null> {
  if (api.locationSetupPage === undefined) return null;
  const items: unknown[] = [];
  let cursor: string | null = null;
  let locationsEnabled: boolean | null = null;
  do {
    const page = await api.locationSetupPage(token, membershipId, kind, cursor);
    if (page.status !== 'succeeded'
      || (locationsEnabled !== null && locationsEnabled !== page.value.locationsEnabled)) return null;
    locationsEnabled = page.value.locationsEnabled;
    items.push(...page.value.items);
    cursor = page.value.nextCursor;
  } while (cursor !== null);
  return { locationsEnabled: locationsEnabled ?? false, items: Object.freeze(items) };
}

function locationMutationNotice(code:
  | 'export_limit_exceeded'
  | 'location_required' | 'forbidden' | 'invalid_request'
  | 'command_id_conflict'
  | 'assignment_conflict'
  | 'assignment_in_use'
  | 'assignment_target_unavailable'
  | 'invitation_created_token_unavailable'
  | 'invitation_limit_reached'
  | 'time_review_conflict'
  | 'outside_window' | 'overlap' | 'review_open' | 'reason_required' | 'invalid_interval' | 'not_adjustable'
  | 'invalid_evidence'
  | 'project_in_use'
  | 'project_unavailable'
  | 'personnel_number_conflict'
  | 'stale_row_version'
  | 'already_departed' | 'running_time_active' | 'running_time_too_long' | 'stop_awaiting_archive' | 'after_departure'
  | 'last_administrator'
  | 'self_revocation_forbidden'
  | 'location_scope_forbidden'
  | 'home_work_conflict'
  | 'location_in_use'
  | 'location_unavailable'
  | 'management_role_required'
  | 'membership_unavailable'
  | 'setup_incomplete'
  | 'target_unavailable'
): string {
  switch (code) {
    case 'setup_incomplete': return 'Die Standort-Funktion bleibt ausgeschaltet. Mindestens eine der namentlich aufgeführten Bindungen fehlt noch.';
    case 'location_in_use': return 'Der Standort bleibt aktiv, weil noch eine aktuelle Bindung daran hängt. Weisen Sie diese zuerst einem anderen Standort zu.';
    case 'management_role_required': return 'Die Verwaltungszuweisung wurde abgewiesen. Sie ist ausschließlich für die Rolle Standortleitung zulässig.';
    case 'home_work_conflict': return 'Hauptarbeitsstandort und weitere erlaubte Arbeitsstandorte müssen getrennt bleiben. Widerrufen Sie zuerst die kollidierende Arbeitszuweisung.';
    case 'stale_row_version': return 'Der Standort wurde zwischenzeitlich geändert. Die aktuelle Fassung wurde neu geladen.';
    case 'location_unavailable': return 'Der gewählte Standort ist nicht mehr aktiv oder nicht verfügbar.';
    case 'membership_unavailable': return 'Die gewählte Zugehörigkeit ist nicht mehr aktiv oder nicht verfügbar.';
    case 'target_unavailable': return 'Das gewählte Arbeitsziel ist nicht mehr aktiv oder nicht verfügbar.';
    default: return 'Die Standort-Änderung kollidiert mit einem anderen Vorgang. Die aktuelle Fassung wurde neu geladen.';
  }
}

function readyState(
  session: Session,
  selectedLocation: AdministrationLocation | null,
  projection: SafeProjection,
  employeeProjection: SafeEmployeeProjection,
  timeRecords: CursorPage<SafeTimeRecord>,
  reviewItems: CursorPage<SafeReviewItem>,
  timeWindow: { readonly fromInclusive: string; readonly toExclusive: string },
  sections = sectionStatesWithValue(session.availableSections, { status: 'ready' } as const),
): Extract<AdminWebState, { readonly status: 'ready' }> {
  if (
    projection.organization.id !== employeeProjection.organization.id
    || projection.organization.name !== employeeProjection.organization.name
    || !isSafeEmployeeProjectionPage(employeeProjection, null)
  ) {
    throw new Error('Administration projections disagree about the Organization');
  }
  return {
    status: 'ready',
    role: session.role,
    membershipId: session.membershipId,
    locationsEnabled: session.locationsEnabled,
    workModeEnabled: session.workModeEnabled,
    availableSections: session.availableSections,
    managementScope: session.managementScope,
    selectedLocation,
    assignableLocations: [],
    locationSetup: null,
    locationSetupBusy: false,
    projection,
    employeeProjection,
    creating: false,
    creatingEmployee: false,
    invitation: null,
    reassignmentIntent: null,
    reassigning: false,
    timeRecords: timeRecords.items,
    timeRecordsNextCursor: timeRecords.nextCursor,
    reviewItems: reviewItems.items,
    reviewItemsNextCursor: reviewItems.nextCursor,
    sections,
    timeWindow,
    timeReviewBusy: false,
    correctionIntent: null,
    adjudicationIntent: null,
    notice: null,
    completedAction: null,
  };
}

function emptyProjection(
  organization: SafeProjection['organization'],
): SafeProjection {
  return Object.freeze({
    organization,
    customers: Object.freeze([]),
    nfcTags: Object.freeze([]),
    nextCursor: null,
    customersComplete: true,
    nfcTagsComplete: true,
  });
}

function emptyEmployeeProjection(
  organization: SafeEmployeeProjection['organization'],
): SafeEmployeeProjection {
  return Object.freeze({
    organization,
    employeeMemberships: Object.freeze([]),
    nextCursor: null,
  });
}

function normalizeSectionResult<Value>(
  result: ApiResult<Value> | { readonly status: 'closed' },
): ApiSectionResult<Value> {
  switch (result.status) {
    case 'succeeded':
    case 'closed':
    case 'unreachable':
    case 'invalid_response':
      return result;
    case 'rejected':
    case 'conflict':
      return { status: 'invalid_response' };
    default:
      return result satisfies never;
  }
}

function sectionStates(
  result: Extract<ReadyDataResult, { readonly projection: ApiSectionResult<SafeProjection> }>,
): Extract<AdminWebState, { readonly status: 'ready' }>['sections'] {
  return Object.freeze({
    setup: sectionStatus(result.projection, 'setup'),
    employees: sectionStatus(result.employeeProjection, 'employees'),
    timeRecords: sectionStatus(result.timeRecords, 'timeRecords'),
    reviewItems: sectionStatus(result.reviewItems, 'reviewItems'),
  });
}

function sectionStatesWithValue(
  availableSections: readonly AdministrationSection[],
  value: Extract<AdminWebState, { readonly status: 'ready' }>['sections'][AdminSection],
): Extract<AdminWebState, { readonly status: 'ready' }>['sections'] {
  return Object.freeze({
    setup: availableSections.includes('setup') ? value : { status: 'closed' },
    employees: availableSections.includes('employees') ? value : { status: 'closed' },
    timeRecords: availableSections.includes('time_records') ? value : { status: 'closed' },
    reviewItems: availableSections.includes('review_items') ? value : { status: 'closed' },
  });
}

function allSections(
  value: Extract<AdminWebState, { readonly status: 'ready' }>['sections'][AdminSection],
): Extract<AdminWebState, { readonly status: 'ready' }>['sections'] {
  return Object.freeze({
    setup: value,
    employees: value,
    timeRecords: value,
    reviewItems: value,
  });
}

function mergeRefreshResult(
  current: Extract<AdminWebState, { readonly status: 'ready' }>,
  result: Extract<ReadyDataResult, { readonly status: 'succeeded' | 'partial' }>,
): Extract<AdminWebState, { readonly status: 'ready' }> {
  let next = current;
  if (
    (result.projection.status === 'succeeded' && !sameOrganization(
      current.projection.organization,
      result.projection.value.organization,
    ))
    || (result.employeeProjection.status === 'succeeded' && !sameOrganization(
      current.projection.organization,
      result.employeeProjection.value.organization,
    ))
    || (
      result.projection.status === 'succeeded'
      && result.employeeProjection.status === 'succeeded'
      && !sameOrganization(
        result.projection.value.organization,
        result.employeeProjection.value.organization,
      )
    )
  ) {
    return {
      ...current,
      sections: allSections({
        status: 'unavailable',
        message: 'Die angeforderten Daten gehören nicht zum selben Betrieb und werden nicht angezeigt. Melden Sie sich ab und erneut an.',
      }),
    };
  }
  next = result.projection.status === 'succeeded'
    ? { ...next, projection: result.projection.value }
    : next;
  next = result.employeeProjection.status === 'succeeded'
    ? { ...next, employeeProjection: result.employeeProjection.value }
    : next;
  next = result.timeRecords.status === 'succeeded'
    ? {
        ...next,
        timeRecords: result.timeRecords.value.items,
        timeRecordsNextCursor: result.timeRecords.value.nextCursor,
        timeWindow: result.timeWindow,
      }
    : next;
  next = result.reviewItems.status === 'succeeded'
    ? {
        ...next,
        reviewItems: result.reviewItems.value.items,
        reviewItemsNextCursor: result.reviewItems.value.nextCursor,
      }
    : next;
  return {
    ...next,
    timeWindow: result.timeWindow,
    creating: false,
    creatingEmployee: false,
    reassigning: false,
    timeReviewBusy: false,
    sections: {
      setup: sectionStatus(result.projection, 'setup'),
      employees: sectionStatus(result.employeeProjection, 'employees'),
      timeRecords: sectionStatus(result.timeRecords, 'timeRecords'),
      reviewItems: sectionStatus(result.reviewItems, 'reviewItems'),
    },
  };
}

function sectionStatus(
  result: ApiSectionResult<unknown>,
  section: AdminSection,
): Extract<AdminWebState, { readonly status: 'ready' }>['sections'][AdminSection] {
  switch (result.status) {
    case 'succeeded': return { status: 'ready' };
    case 'closed': return { status: 'closed' };
    case 'unreachable':
    case 'invalid_response':
      return {
        status: 'unavailable',
        message: sectionUnavailableMessage(section, result.status),
      };
    default: return result satisfies never;
  }
}

function isAdminSectionAvailable(
  availableSections: readonly AdministrationSection[],
  section: AdminSection,
): boolean {
  if (section === 'setup') return availableSections.includes('setup');
  if (section === 'employees') return availableSections.includes('employees');
  if (section === 'timeRecords') return availableSections.includes('time_records');
  return availableSections.includes('review_items');
}

function sectionUnavailableMessage(
  section: AdminSection,
  failure: ApiFailureStatus,
): string {
  if (section === 'setup') return setupPageUnavailableMessage(failure, false);
  switch (failure) {
    case 'unreachable':
      switch (section) {
        case 'employees': return 'Die Mitarbeiter konnten nicht geladen werden; gespeicherte Daten bleiben erhalten. Laden Sie den Bereich erneut.';
        case 'timeRecords': return 'Die Arbeitszeiten konnten nicht geladen werden; gespeicherte Daten bleiben erhalten. Laden Sie den Bereich erneut.';
        case 'reviewItems': return 'Die ungeklärten Erfassungen konnten nicht geladen werden; gespeicherte Daten bleiben erhalten. Laden Sie den Bereich erneut.';
        default: return section satisfies never;
      }
    case 'invalid_response':
      switch (section) {
        case 'employees': return 'Die Mitarbeiter konnten nicht geladen werden; gespeicherte Daten bleiben erhalten. Laden Sie den Bereich erneut.';
        case 'timeRecords': return 'Die Arbeitszeiten konnten nicht geladen werden; gespeicherte Daten bleiben erhalten. Laden Sie den Bereich erneut.';
        case 'reviewItems': return 'Die ungeklärten Erfassungen konnten nicht geladen werden; gespeicherte Daten bleiben erhalten. Laden Sie den Bereich erneut.';
        default: return section satisfies never;
      }
    default: return failure satisfies never;
  }
}

function setupPageUnavailableMessage(failure: ApiFailureStatus, additionalPage: boolean): string {
  const subject = additionalPage ? 'Weitere Einrichtungsdaten' : 'Die Einrichtung';
  switch (failure) {
    case 'unreachable':
      return `${subject} konnte${additionalPage ? 'n' : ''} nicht abgerufen werden. Der Dienst ist derzeit nicht erreichbar. Laden Sie den Bereich erneut.`;
    case 'invalid_response':
      return `${subject} konnte${additionalPage ? 'n' : ''} nicht übernommen werden. Die Antwort des Dienstes ist nicht verwertbar. Laden Sie den Bereich erneut.`;
    default:
      return failure satisfies never;
  }
}

function apiFailureStatus(
  result: Exclude<ApiResult<unknown>, { readonly status: 'succeeded' | 'rejected' }>,
): ApiFailureStatus {
  switch (result.status) {
    case 'unreachable':
    case 'invalid_response': return result.status;
    case 'conflict': return 'invalid_response';
    default: return result satisfies never;
  }
}

function readyDataFailureStatus(
  result: Extract<ReadyDataResult, { readonly status: 'succeeded' | 'partial' }>,
): ApiFailureStatus {
  const sections = [
    result.projection,
    result.employeeProjection,
    result.timeRecords,
    result.reviewItems,
  ];
  if (sections.some((section) => section.status === 'invalid_response')) {
    return 'invalid_response';
  }
  if (sections.some((section) => section.status === 'unreachable')) {
    return 'unreachable';
  }
  throw new TypeError('Administration ready-data result has no failed section');
}

function administrationUnavailableMessage(failure: ApiFailureStatus): string {
  switch (failure) {
    case 'unreachable':
      return 'Die Verwaltung konnte nicht geladen werden; Ihre Betriebsdaten bleiben erhalten. Melden Sie sich erneut an oder versuchen Sie es später.';
    case 'invalid_response':
      return 'Die Verwaltung konnte nicht geladen werden; Ihre Betriebsdaten bleiben erhalten. Melden Sie sich erneut an oder laden Sie die Seite später neu.';
    default:
      return failure satisfies never;
  }
}

function applySectionResult(
  current: Extract<AdminWebState, { readonly status: 'ready' }>,
  section: AdminSection,
  value: unknown,
): Extract<AdminWebState, { readonly status: 'ready' }> {
  if (section === 'setup') {
    const projection = value as SafeProjection;
    if (!sameOrganization(current.projection.organization, projection.organization)) {
      return {
        ...current,
        sections: {
          ...current.sections,
          setup: {
            status: 'unavailable',
            message: 'Die Einrichtungsdaten gehören nicht zu Ihrem Betrieb und werden nicht angezeigt. Melden Sie sich ab und erneut an.',
          },
        },
      };
    }
    return {
      ...current,
      projection,
      sections: { ...current.sections, setup: { status: 'ready' } },
    };
  }
  if (section === 'employees') {
    const employeeProjection = value as SafeEmployeeProjection;
    if (!sameOrganization(current.projection.organization, employeeProjection.organization)) {
      return {
        ...current,
        sections: {
          ...current.sections,
          employees: {
            status: 'unavailable',
            message: 'Die Mitarbeiter gehören nicht zu Ihrem Betrieb und werden nicht angezeigt. Melden Sie sich ab und erneut an.',
          },
        },
      };
    }
    return {
      ...current,
      employeeProjection,
      sections: { ...current.sections, employees: { status: 'ready' } },
    };
  }
  if (section === 'timeRecords') {
    const page = value as CursorPage<SafeTimeRecord>;
    return {
      ...current,
      timeRecords: page.items,
      timeRecordsNextCursor: page.nextCursor,
      sections: { ...current.sections, timeRecords: { status: 'ready' } },
    };
  }
  const page = value as CursorPage<SafeReviewItem>;
  return {
    ...current,
    reviewItems: page.items,
    reviewItemsNextCursor: page.nextCursor,
    sections: { ...current.sections, reviewItems: { status: 'ready' } },
  };
}

function sameOrganization(
  left: { readonly id: string; readonly name: string },
  right: { readonly id: string; readonly name: string },
): boolean {
  return left.id === right.id && left.name === right.name;
}

function mergeCursorPage<Value extends Record<Key, string>, Key extends keyof Value>(
  current: readonly Value[],
  next: CursorPage<Value>,
  requestedCursor: string,
  key: Key,
): CursorPage<Value> | null {
  if (next.nextCursor === requestedCursor) return null;
  const ids = new Set(current.map((item) => item[key]));
  if (next.items.some((item) => ids.has(item[key]))) return null;
  return Object.freeze({
    items: Object.freeze([...current, ...next.items]),
    nextCursor: next.nextCursor,
  });
}

function mergeEmployeeProjection(
  current: SafeEmployeeProjection,
  next: SafeEmployeeProjection,
  requestedCursor: string,
): SafeEmployeeProjection | null {
  if (
    current.organization.id !== next.organization.id
    || current.organization.name !== next.organization.name
    || next.nextCursor === requestedCursor
    || !isSafeEmployeeProjectionPage(next, requestedCursor)
  ) return null;
  const membershipIds = new Set(current.employeeMemberships.map((membership) => membership.id));
  if (next.employeeMemberships.some((membership) => membershipIds.has(membership.id))) return null;
  return Object.freeze({
    organization: current.organization,
    employeeMemberships: Object.freeze([
      ...current.employeeMemberships,
      ...next.employeeMemberships,
    ]),
    nextCursor: next.nextCursor,
  });
}

function boundedTimeWindow(now: number): { readonly fromInclusive: string; readonly toExclusive: string } {
  const maximumRangeMilliseconds = 31 * 24 * 60 * 60 * 1_000;
  return Object.freeze({
    fromInclusive: new Date(now - maximumRangeMilliseconds).toISOString(),
    toExclusive: new Date(now).toISOString(),
  });
}

function isBoundedTimeWindow(fromInclusive: string, toExclusive: string): boolean {
  const from = Date.parse(fromInclusive);
  const to = Date.parse(toExclusive);
  return Number.isFinite(from)
    && Number.isFinite(to)
    && new Date(from).toISOString() === fromInclusive
    && new Date(to).toISOString() === toExclusive
    && from < to
    && to - from <= TIME_ENTRY_EXPORT_MAXIMUM_RANGE_MILLISECONDS;
}

function isClosedInterval(startedAt: string, stoppedAt: string, now: number): boolean {
  const canonical = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  if (!canonical.test(startedAt) || !canonical.test(stoppedAt)) return false;
  const start = Date.parse(startedAt);
  const stop = Date.parse(stoppedAt);
  return Number.isFinite(start) && Number.isFinite(stop)
    && new Date(start).toISOString() === startedAt
    && new Date(stop).toISOString() === stoppedAt
    && timeIntervalError(startedAt,stoppedAt,now) === null;
}

function buildResolution(intent: ReviewAdjudicationIntent): RestoreReviewResolution | null {
  if (intent.resolution === 'no_time_record_change' || intent.resolution === 'completeness_unconfirmed') return Object.freeze({ type: intent.resolution });
  if (intent.startedAt === null || intent.stoppedAt === null) return null;
  if (intent.resolution === 'create_recovered_time_record') {
    return Object.freeze({
      type: intent.resolution, ...(intent.workMode ? {workMode:intent.workMode} : {}), startedAt: intent.startedAt, stoppedAt: intent.stoppedAt,
    });
  }
  if (intent.timeRecord === null) return null;
  return Object.freeze({
    type: intent.resolution,
    ...(intent.workMode ? {workMode:intent.workMode} : {}),
    timeRecordId: intent.timeRecord.timeRecordId,
    expectedBaseRowVersion: intent.timeRecord.baseRowVersion,
    expectedRevisionNumber: intent.timeRecord.effectiveRevisionNumber,
    startedAt: intent.startedAt,
    stoppedAt: intent.stoppedAt,
  });
}

function correctionConflictNotice(code: string): string {
  if (code === 'outside_window' || code === 'review_open' || code === 'overlap') return timeEditMessages[code];
  if (code === 'reason_required') return 'Bitte geben Sie einen Grund mit 1 bis 500 Zeichen ein.';
  if (code === 'invalid_interval') return 'Das Ende liegt in der Zukunft oder die Zeit dauert länger als 24 Stunden.';
  if (code === 'after_departure') return 'Zeiten und Prüffälle dürfen nur bis zum Austritt der Person reichen.';
  if (code === 'not_adjustable') {
    return 'Die Korrektur wurde nicht gespeichert, weil die Arbeitszeit noch läuft. Wählen Sie eine abgeschlossene Arbeitszeit.';
  }
  if (code === 'command_id_conflict') {
    return 'Die Korrektur wurde nicht gespeichert, weil dieser Speichervorgang bereits verwendet wurde. Laden Sie die Arbeitszeiten neu und versuchen Sie es erneut.';
  }
  return 'Die Arbeitszeit wurde inzwischen geändert; Ihre Korrektur wurde nicht gespeichert. Prüfen Sie die neu geladenen Daten und versuchen Sie es erneut.';
}

function adjudicationConflictNotice(code: string, source: SafeReviewItem['source']): string {
  if (code === 'time_review_conflict' && requiresOrderedReview(source)) {
    return 'Ein älterer Fall dieser Person muss zuerst entschieden werden. Laden Sie „Zeiten prüfen“ neu.';
  }
  if (code === 'outside_window' || code === 'review_open' || code === 'overlap') return timeEditMessages[code];
  if (code === 'invalid_interval') return 'Das Ende liegt in der Zukunft oder die Zeit dauert länger als 24 Stunden.';
  if (code === 'after_departure') return 'Zeiten und Prüffälle dürfen nur bis zum Austritt der Person reichen.';
  if (code === 'invalid_evidence') {
    return 'Diese Arbeitszeit passt nicht zum Prüffall. Wählen Sie einen Eintrag derselben Person und desselben Arbeitsziels.';
  }
  if (code === 'command_id_conflict') {
    return 'Die Entscheidung wurde nicht gespeichert, weil dieser Speichervorgang bereits verwendet wurde. Laden Sie „Zeiten prüfen“ neu und versuchen Sie es erneut.';
  }
  return 'Der Prüffall wurde inzwischen geändert; Ihre Entscheidung wurde nicht gespeichert. Prüfen Sie die neu geladenen Daten und versuchen Sie es erneut.';
}

function signInFailureNotice(outcome: Exclude<AdminWebSignInOutcome, 'signed_in'>): string {
  switch (outcome) {
    case 'credentials_rejected':
    case 'email_not_confirmed':
    case 'access_blocked':
    case 'rate_limited':
    case 'service_unavailable':
      return SIGN_IN_FAILURE_NOTICES[outcome];
    default:
      return outcome satisfies never;
  }
}

function sameActiveRecord(a:MobileOwnTimeQueryResponse['activeRecord'],b:MobileOwnTimeQueryResponse['activeRecord']):boolean {
  if(a === null || b === null) return a === b;
  const ad=a.details,bd=b.details;
  if(ad===undefined || bd===undefined) {if(ad!==bd) return false;}
  else {
    if(['origin','baseRowVersion','effectiveRevisionNumber','comment','changed','overlapsAnotherRecord'].some(key=>ad[key as keyof typeof ad]!==bd[key as keyof typeof bd])) return false;
    if(ad.administrationStop?.at!==bd.administrationStop?.at || ad.administrationStop?.reason!==bd.administrationStop?.reason) return false;
    if(ad.change===null || bd.change===null) {if(ad.change!==bd.change) return false;}
    else if(ad.change.at!==bd.change.at || ad.change.reason!==bd.change.reason || ad.change.actor!==bd.change.actor) return false;
  }
  // Calendar durations are a fresh server-time projection on each page, not a record revision.
  // The merge retains the latest page's activeRecord; compare only its underlying record/details.
  return (Object.keys(a) as (keyof typeof a)[]).every(key=>key==='details' || key==='calendar' || a[key]===b[key]);
}
