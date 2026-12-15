import type { WorkMode } from '@taptime/core';
import type { CaptureBoundary } from '../lockScreen/contracts';
import { normalizeSearch } from '../search/search';
import type { SearchKind, SearchResponses, SearchRequests } from '@taptime/mobile-work-contract';
import type { ClientSearchRequest, PageResult } from '../search/search';
import { businessDay, dayStart, shiftMonth } from '@taptime/core';
import { captureFeedback, type MobileOwnTimeQueryResponse } from '@taptime/mobile-work-contract';
import type { CustomerHoursResult } from '@taptime/mobile-work-contract';
import type { SafeWorkTarget } from '@taptime/mobile-work-contract';
import type {
  MobileWorkApiPort,
  MobileWorkCapability,
  MobileWorkSessionReader,
  MobileWorkState,
} from './contracts';
import type { ManualOfflineCapturePort } from '../offline/OfflineCaptureCoordinator';

export interface CaptureConnectivityPort {
  get(): Promise<boolean>;
  subscribe(listener: (online:boolean) => void): () => void;
}

/** A newer read is distinct from a failed read: callers may still owe a native projection. */
export type PreservingRefreshResult = boolean | 'superseded';

// Reopening a tab may reuse RAM data briefly. Mutations, reconnects and the
// existing foreground/lock-screen reads bypass this age check; there is no timer.
const OWN_TIME_FRESH_MILLISECONDS = 30_000;
interface OwnTimeReadFlight {
  workModeEnabled: boolean;
  generation: number;
  sessionGeneration: number;
  invalidation: number;
  reportFailure: boolean;
  started: boolean;
  promise: Promise<PreservingRefreshResult>;
  next?: { reportFailure: boolean; promise: Promise<PreservingRefreshResult> };
}

export class MobileWorkCoordinator implements MobileWorkCapability {
  lockScreenBoundary?: CaptureBoundary;
  private checkingLockScreen = false;
  private ownTimeRead: OwnTimeReadFlight | null = null;
  private ownTimeInvalidation = 0;
  private refreshWorkModeAfterCapture = false;
  private ownTimeFreshAt: number | null = null;
  private state: MobileWorkState = Object.freeze({ status: 'inactive' });
  private readonly listeners = new Set<() => void>();
  private unsubscribe: (() => void) | null = null;
  private unsubscribeManualAcknowledgements: (() => void) | null = null;
  private generation = 0;
  private targetEpoch = 0;
  private assignedEpoch=0;
  private assignedTargets:{sessionGeneration:number;targets:readonly SafeWorkTarget[]}|null=null;
  private ownTimeCursors = new Set<string>();
  private boundSessionGeneration: number | null = null;
  private pendingManualEventIds: string[] = [];
  private readonly pendingCapture = new Map<string, {before:MobileOwnTimeQueryResponse; followup?:SafeWorkTarget}>();
  private manualAcknowledgementFlight: Promise<void> | null = null;
  private manualAcknowledgementRequested = false;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribeConnectivity: (() => void) | null = null;

  constructor(
    private readonly session: MobileWorkSessionReader,
    private readonly api: MobileWorkApiPort,
    private readonly offlineCapture: ManualOfflineCapturePort | null = null,
    private readonly connectivity?: CaptureConnectivityPort,
  ) {}

  getState(): MobileWorkState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private unsubscribeOwnTimeConfirmation:(()=>void)|null=null;

  start(): void {
    if (this.unsubscribe !== null) return;
    this.unsubscribe = this.session.subscribe(() => {
      const snapshot = this.session.capture();
      if (
        snapshot === null
        || (
          this.boundSessionGeneration !== null
          && snapshot.generation !== this.boundSessionGeneration
        )
      ) {
        this.generation += 1;
        this.invalidateOwnTime();
        this.ownTimeCursors.clear();
        this.boundSessionGeneration = snapshot?.generation ?? null;
        this.pendingManualEventIds = [];
        this.pendingCapture.clear();
        if(this.pendingTimer!==null)clearTimeout(this.pendingTimer);
        this.pendingTimer=null;
        this.setState({ status: 'inactive' });
      }
    });
    this.unsubscribeOwnTimeConfirmation=this.offlineCapture?.subscribeOwnTimeConfirmationRequests?.(()=>{this.invalidateOwnTime();void this.refreshPreservingActive().catch(()=>undefined);})??null;
    this.unsubscribeManualAcknowledgements =
      this.offlineCapture?.subscribeManualAcknowledgements?.(
        () => { void this.handleManualAcknowledgement(); },
      ) ?? null;
    this.unsubscribeConnectivity = this.connectivity?.subscribe(online => {this.invalidateOwnTime();if(!online)this.releasePendingScreen();}) ?? null;
  }

  stop(): void {
    this.unsubscribeOwnTimeConfirmation?.();this.unsubscribeOwnTimeConfirmation=null;
    if(this.pendingTimer!==null)clearTimeout(this.pendingTimer);
    this.pendingTimer=null;
    this.unsubscribeConnectivity?.();this.unsubscribeConnectivity=null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.unsubscribeManualAcknowledgements?.();
    this.unsubscribeManualAcknowledgements = null;
    this.generation += 1;
    this.invalidateOwnTime();
    this.ownTimeCursors.clear();
    this.boundSessionGeneration = null;
    this.pendingManualEventIds = [];
    this.pendingCapture.clear();
    this.setState({ status: 'inactive' });
  }

  async setCustomerQuota(customerId:string,minutes:number|null):Promise<import('@taptime/mobile-work-contract').SetCustomerQuotaResult> {
    const snapshot=this.session.capture();
    if(!snapshot || snapshot.session.role==='employee') return {status:'forbidden'};
    try {
      const result=await this.api.setCustomerQuota?.(snapshot.session.membershipId,customerId,minutes)??{status:'unavailable' as const};
      return this.session.isCurrent(snapshot)?result:{status:'forbidden'};
    } catch {return {status:'unavailable'};}
  }

  async querySearch<K extends SearchKind>(kind:K,request:ClientSearchRequest<K>):Promise<PageResult<SearchResponses[K]>> {
    const snapshot=this.session.capture();
    if(!snapshot)return {status:'authority_rejected'};
    const assigned=kind==='work_targets'&&'assignedOnly' in request&&request.assignedOnly===true&&'search' in request&&request.search===null;
    const epoch=assigned?++this.assignedEpoch:0;
    if(assigned&&request.cursor===null)this.assignedTargets=null;
    try {
      const result=await this.api.querySearch?.(kind,{...request,expectedMembershipId:snapshot.session.membershipId,limit:50} as SearchRequests[K])??{status:'unavailable'};
      if(!this.session.isCurrent(snapshot))return {status:'authority_rejected'};
      if(assigned&&epoch===this.assignedEpoch&&result.status==='ready'&&result.value) {
        this.assignedTargets={sessionGeneration:snapshot.generation,targets:[
          ...(request.cursor!==null&&this.assignedTargets?.sessionGeneration===snapshot.generation?this.assignedTargets.targets:[]),
          ...(result.value as SearchResponses['work_targets']).targets]};
      }
      if(assigned&&epoch===this.assignedEpoch&&result.status==='authority_rejected')this.assignedTargets=null;
      return result;
    } catch {return {status:'unavailable'};}
  }

  async readQuotaAlerts(month:string,cursor:string|null):Promise<PageResult<import('@taptime/mobile-work-contract').QuotaAlertsQueryResponse>> {
    const snapshot=this.session.capture();
    if(!snapshot)return {status:'authority_rejected'};
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return {status:'unavailable'};
    try {
      const result=await this.api.readQuotaAlerts?.({expectedMembershipId:snapshot.session.membershipId,cursor,limit:50,
        fromInclusive:new Date(dayStart(`${month}-01`)).toISOString(),toExclusive:new Date(dayStart(`${shiftMonth(month,1)}-01`)).toISOString()})??{status:'unavailable'};
      return this.session.isCurrent(snapshot)?result:{status:'authority_rejected'};
    }catch{return {status:'unavailable'};}
  }

  async readCustomerHours(month: string): Promise<CustomerHoursResult> {
    const snapshot = this.session.capture();
    if (!snapshot) return {status:'authority_rejected'};
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return {status:'unavailable'};
    try {
      const result = await this.api.readCustomerHours?.({responseVersion:'customer-hours.v2',expectedMembershipId:snapshot.session.membershipId,
        fromInclusive:new Date(dayStart(`${month}-01`)).toISOString(),
        toExclusive:new Date(dayStart(`${shiftMonth(month,1)}-01`)).toISOString()}) ?? {status:'unavailable' as const};
      return this.session.isCurrent(snapshot) ? result : {status:'authority_rejected'};
    } catch { return {status:'unavailable'}; }
  }

  invalidateOwnTime(): void {
    this.ownTimeInvalidation++;
    this.ownTimeFreshAt = null;
  }

  /** Tab entry reuses only a complete confirmed frame belonging to this session. */
  async ensureOwnTime(): Promise<void> {
    const state = this.state, snapshot = this.session.capture(), now = Date.now();
    if (snapshot && snapshot.generation === this.boundSessionGeneration && state.status === 'ready'
      && !!state.workModeEnabled === !!snapshot.session.workModeEnabled
      && !state.capturePending && !state.refreshError && state.ownTime.nextCursor === null
      && this.ownTimeFreshAt !== null && now >= this.ownTimeFreshAt
      && now - this.ownTimeFreshAt < OWN_TIME_FRESH_MILLISECONDS
      && businessDay(Date.parse(state.ownTime.windowEndedAt) - 1) === businessDay(now)) return;
    await this.requestOwnTimeRead(true, false);
  }

  async refresh(): Promise<void> {
    await this.requestOwnTimeRead(true, false);
  }

  /** Concurrent readers share one flight. Authority needs a read begun after its suspend. */
  private requestOwnTimeRead(reportFailure: boolean, afterStart: boolean): Promise<PreservingRefreshResult> {
    const snapshot = this.session.capture();
    if (!snapshot) {
      if (reportFailure) this.setState({ status: 'inactive' });
      return Promise.resolve(false);
    }
    const workModeEnabled = snapshot.session.workModeEnabled === true;
    if (this.state.status === 'ready' && this.state.submitting) {
      if (!!this.state.workModeEnabled !== workModeEnabled) this.refreshWorkModeAfterCapture = true;
      return Promise.resolve(false);
    }
    const running = this.ownTimeRead;
    if (running && running.generation === this.generation && running.sessionGeneration === snapshot.generation && running.workModeEnabled === workModeEnabled) {
      if (running.started && (afterStart || running.invalidation !== this.ownTimeInvalidation)) {
        if (!running.next) {
          const next = { reportFailure, promise: Promise.resolve(false) as Promise<PreservingRefreshResult> };
          next.promise = running.promise.then(() => this.session.isCurrent(snapshot) && running.generation === this.generation
            ? this.requestOwnTimeRead(next.reportFailure, false) : 'superseded');
          running.next = next;
        }
        running.next.reportFailure ||= reportFailure;
        return running.next.promise;
      }
      running.reportFailure ||= reportFailure;
      return running.promise;
    }
    const flight: OwnTimeReadFlight = { workModeEnabled, generation: this.generation, sessionGeneration: snapshot.generation,
      invalidation: this.ownTimeInvalidation, reportFailure, started: false, promise: Promise.resolve(false) };
    this.ownTimeRead = flight;
    flight.promise = Promise.resolve().then(() => this.readPreservingActive(flight)).finally(() => {
      if (this.ownTimeRead === flight) this.ownTimeRead = null;
    });
    return flight.promise;
  }

  setCaptureBlockedReason(reason: string | null): void {
    if (this.state.status === 'ready' && this.state.captureBlockedReason !== reason)
      this.setState({...this.state, captureBlockedReason: reason});
  }

  setCaptureFeedback(message:string|null):void {
    if(this.state.status==='ready' && this.state.feedback!==message)this.setState({...this.state,feedback:message});
  }

  /** Replace an already visible calendar only when its new frame is complete. */
  async refreshPreservingActive(): Promise<PreservingRefreshResult> {
    return this.requestOwnTimeRead(false, true);
  }

  private async readPreservingActive(flight: OwnTimeReadFlight): Promise<PreservingRefreshResult> {
    const snapshot = this.session.capture(), previous = this.state;
    if (!snapshot || previous.status === 'ready' && previous.submitting) return false;
    const generation = flight.generation;
    if (generation !== this.generation || snapshot.generation !== flight.sessionGeneration
      || !!snapshot.session.workModeEnabled !== flight.workModeEnabled) return 'superseded';
    flight.started = true;
    if (previous.status !== 'ready' && flight.reportFailure) this.setState({ status: 'loading' });
    this.boundSessionGeneration = snapshot.generation;
    const current=()=>this.ownTimeRead === flight && generation===this.generation && this.session.isCurrent(snapshot)
      && !!this.session.capture()?.session.workModeEnabled === flight.workModeEnabled;
    const failed=async(status:'authority_rejected'|'unavailable'='unavailable'):Promise<false>=>{
      if(!flight.reportFailure || !current())return false;
      if(status==='authority_rejected') {
        this.setState({status:'unavailable',message:'Die Sitzung ist nicht mehr gültig.'});
        return false;
      }
      if (this.state.status !== 'ready') {
        this.setState({status:'unavailable',message:'Arbeitsdaten sind derzeit nicht erreichbar.'});
        return false;
      }
      // A failed server read must not keep an already confirmed local capture "transferring".
      const capturePending=await this.hasUnconfirmedCapture();
      if(current() && this.state.status==='ready')this.setState({...this.state,capturePending,
        outcome:capturePending?'pending':null,refreshError:'Arbeitsdaten sind derzeit nicht erreichbar.'});
      return false;
    };
    const capturePending = this.offlineCapture?.hasUnconfirmedCapture
      ? await this.hasUnconfirmedCapture() : this.pendingManualEventIds.length>0;
    const ownFence=this.offlineCapture?.ownTimeReadFence?.()??0;
    const confirmedAt=this.offlineCapture?.ownTimeReadStartedAt
      ? await this.offlineCapture.ownTimeReadStartedAt().catch(()=>null) : null;
    const result = await this.api.read(snapshot.session.membershipId,
      previous.status === 'ready' ? previous.targetsSearch : null, ...(snapshot.session.workModeEnabled ? [true] as const : [])).catch(() => ({status:'unavailable' as const}));
    if (!current()) return 'superseded';
    if (result.status !== 'ready') return failed(result.status);
    if (!validOwnTimeProjection(result.ownTime)) return failed();
    let ownTime=result.ownTime;
    {
      const cursors=new Set<string>();
      while(ownTime.nextCursor!==null) {
        const cursor=ownTime.nextCursor;
        if(cursors.has(cursor))return failed();
        cursors.add(cursor);
        const next=await this.api.readOwnTimePage(snapshot.session.membershipId,cursor, ...(snapshot.session.workModeEnabled ? [true] as const : []))
          .catch(()=>({status:'unavailable' as const}));
        if(!current())return 'superseded';
        if(next.status!=='ready')return failed(next.status);
        if(!sameOwnTimeFrame(ownTime,next.ownTime) || !validOwnTimeContinuation(ownTime,next.ownTime))return failed();
        ownTime={...next.ownTime,records:[...ownTime.records,...next.ownTime.records]};
      }
    }
    if(!capturePending)await this.offlineCapture?.confirmOwnTime?.(snapshot.session,ownTime,ownFence,confirmedAt).catch(()=>undefined);
    if(!current())return 'superseded';
    this.generation++; // An old pagination/capture result cannot replace this complete frame.
    flight.generation = this.generation;
    if (!capturePending && flight.invalidation === this.ownTimeInvalidation) this.ownTimeFreshAt = Date.now();
    this.ownTimeCursors.clear();
    this.setState({...(previous.status === 'ready' ? previous : {}),status:'ready',
      ...(flight.reportFailure?{feedback:null}:{}),refreshError:null,
      workModeEnabled:snapshot.session.workModeEnabled,ownTime:freezeOwnTime(ownTime),targets:result.targets,targetsSearch:previous.status==='ready'?previous.targetsSearch??null:null,targetsBusy:false,targetsFailed:false,
      submitting:false,loadingMore:false,capturePending,outcome:capturePending?'pending':null});
    return true;
  }

  private guardCapture(action: () => Promise<void>): Promise<void> {
    const boundary = this.lockScreenBoundary;
    if (!boundary) return action(); // iOS retains its existing execution path.
    if (this.checkingLockScreen || this.state.status !== 'ready' || this.state.submitting) return Promise.resolve();
    this.checkingLockScreen = true;
    return (async () => {
      let allowed = false;
      try { allowed = await boundary.beforeCapture(); if (allowed) await action(); }
      finally { try { if (allowed) await boundary.afterCapture(); } finally { this.checkingLockScreen = false; } }
    })();
  }

  async loadMoreOwnTime(): Promise<void> {
    const snapshot = this.session.capture();
    const current = this.state;
    if (
      snapshot === null
      || current.status !== 'ready'
      || current.submitting
      || current.loadingMore
      || current.ownTime.nextCursor === null
      || this.ownTimeCursors.has(current.ownTime.nextCursor)
    ) return;
    const generation = this.generation;
    const cursor = current.ownTime.nextCursor;
    this.ownTimeCursors.add(cursor);
    this.setState({ ...current, loadingMore: true });
    const result = await this.api.readOwnTimePage(snapshot.session.membershipId, cursor, ...(snapshot.session.workModeEnabled ? [true] as const : []));
    if (
      generation !== this.generation
      || !this.session.isCurrent(snapshot)
    ) return;
    const latest = this.state;
    if (latest.status !== 'ready') return;
    if (
      result.status !== 'ready'
      || !sameOwnTimeFrame(latest.ownTime, result.ownTime)
      || !validOwnTimeContinuation(latest.ownTime, result.ownTime)
      || (
        result.ownTime.nextCursor !== null
        && this.ownTimeCursors.has(result.ownTime.nextCursor)
      )
    ) {
      this.setState({
        status: 'unavailable',
        message: result.status === 'authority_rejected'
          ? 'Die Sitzung ist nicht mehr gültig.'
          : 'Arbeitsdaten sind derzeit nicht erreichbar.',
      });
      return;
    }
    this.setState({
      ...latest,
      loadingMore: false,
      ownTime: freezeOwnTime({
        ...result.ownTime,
        records: [...latest.ownTime.records, ...result.ownTime.records],
      }),
    });
  }

  async searchTargets(input:string|null,more=false):Promise<void> {
    const current=this.state,snapshot=this.session.capture();
    if(!snapshot||current.status!=='ready'||current.submitting)return;
    const search=normalizeSearch(input??'');
    const cursor=more&&current.targetsSearch===search?current.targets.nextCursor:null;
    if(more&&(current.targetsBusy||cursor===null))return;
    const epoch=++this.targetEpoch,generation=this.generation;
    this.setState({...current,targetsSearch:search,targetsBusy:true,targetsFailed:false,
      targets:more?current.targets:{targets:[],nextCursor:null}});
    const result=await this.querySearch('work_targets',{search,cursor});
    if(epoch!==this.targetEpoch||generation!==this.generation||!this.session.isCurrent(snapshot)||this.state.status!=='ready')return;
    const page=result.status==='ready'?result.value:undefined;
    const targets=page?[...(more?current.targets.targets:[]),...page.targets]:[];
    if(!page||page.nextCursor!==null&&page.nextCursor===cursor||new Set(targets.map(t=>`${t.targetType}:${t.targetId}`)).size!==targets.length){
      this.setState({...this.state,targetsBusy:false,targetsFailed:true,...(result.status==='authority_rejected'?{targets:{targets:[],nextCursor:null}}:{})});return;
    }
    this.setState({...this.state,targetsBusy:false,targetsFailed:false,targets:{targets,nextCursor:page.nextCursor}});
  }

  async triggerManual(target: SafeWorkTarget, workMode?: WorkMode): Promise<void> {
    const current = this.state;
    if (current.status !== 'ready' || current.targetsBusy || current.targetsFailed || ![...current.targets.targets,...(current.targetsSearch==null&&this.assignedTargets?.sessionGeneration===this.session.capture()?.generation?this.assignedTargets?.targets??[]:[])].some(candidate =>
      candidate.targetType === target.targetType && candidate.targetId === target.targetId)) return;
    const active = current.ownTime.activeRecord;
    const starting = !active || active.targetType !== target.targetType || active.targetId !== target.targetId;
    const snapshot = this.session.capture();
    if (!snapshot) return;
    const needsMode = snapshot.session.workModeEnabled === true && starting;
    if (needsMode && !workMode) return;
    await this.guardCapture(async () => {
      if (this.session.isCurrent(snapshot) && !!snapshot.session.workModeEnabled === !!this.session.capture()?.session.workModeEnabled) {
        await this.capture(target, undefined, needsMode ? workMode : undefined);
      }
    });
  }

  async triggerBreak(): Promise<void> { await this.guardCapture(() => this.capture('break')); }

  async stopActiveTime(): Promise<void> {
    return this.guardCapture(() => this.captureActiveStop());
  }

  private async captureActiveStop(): Promise<void> {
    const current = this.state;
    if (current.status !== 'ready' || !current.ownTime.activeRecord?.targetId) return;
    const active = current.ownTime.activeRecord;
    const target:SafeWorkTarget = {targetType:active.targetType,targetId:active.targetId!,displayName:active.targetDisplayName};
    await this.capture(active.breakStartedAt ? 'break' : target, active.breakStartedAt ? target : undefined);
  }

  private async capture(target: SafeWorkTarget | 'break', followup?: SafeWorkTarget, workMode?: WorkMode): Promise<void> {
    const snapshot = this.session.capture(), current = this.state;
    if (!snapshot || current.status !== 'ready' || current.submitting || current.capturePending) return;
    const generation = ++this.generation, before = current.ownTime;
    this.ownTimeCursors.clear();
    this.setState({...current, submitting:true, loadingMore:false, outcome:null, feedback:null});
    if(this.offlineCapture?.hasUnconfirmedCapture && await this.hasUnconfirmedCapture()) {
      if(generation===this.generation && this.state.status==='ready' && this.session.isCurrent(snapshot))this.setState({...this.state,submitting:false,capturePending:true,outcome:'pending'});
      return;
    }
    if(generation!==this.generation || !this.session.isCurrent(snapshot))return;
    try {
      if (this.offlineCapture) {
        await this.enqueueCapture(target, before, followup, workMode);
        return;
      }
      let result = target === 'break' ? await this.api.triggerBreak?.(snapshot.session.membershipId)
        : await this.api.triggerManual(snapshot.session.membershipId,target,...(workMode ? [workMode] as const : []));
      if (generation !== this.generation || !this.session.isCurrent(snapshot)) return;
      if (followup && result?.status === 'accepted' && result.outcome === 'break_stopped') {
        result = await this.api.triggerManual(snapshot.session.membershipId,followup);
        if (generation !== this.generation || !this.session.isCurrent(snapshot)) return;
      }
      const outcome = result?.status === 'accepted' ? result.outcome : result?.status === 'authority_rejected' ? 'rejected' : 'pending';
      await this.reloadAfterCapture(outcome,before,generation);
    } catch {
      if (generation === this.generation && this.session.isCurrent(snapshot) && this.state.status === 'ready')
        this.setState({...this.state,submitting:false,outcome:'pending'});
    }
  }

  private async enqueueCapture(target: SafeWorkTarget | 'break', before:MobileOwnTimeQueryResponse, followup?:SafeWorkTarget, workMode?: WorkMode):Promise<void> {
    const snapshot=this.session.capture(), generation=this.generation;
    const result=target==='break' ? await this.offlineCapture!.captureBreak?.(...(followup ? [true] as const : [])) : await this.offlineCapture!.captureManual(target,...(workMode ? [workMode] as const : []));
    if (!snapshot || generation!==this.generation || !this.session.isCurrent(snapshot) || this.state.status!=='ready') return;
    if (result?.status==='saved') {
      this.pendingCapture.set(result.workEventId,{before,followup});
      this.pendingManualEventIds.push(result.workEventId);
    }
    this.setState({...this.state,submitting:result?.status==='saved' && this.offlineCapture?.readManualAcknowledgement!==undefined,
      capturePending:result?.status==='saved',outcome:result?.status==='saved'?'pending':'rejected'});
    if(result?.status==='saved')this.armPendingScreen();
    if(result?.status==='saved') await this.handleManualAcknowledgement();
  }

  private async reloadAfterCapture(outcome:import('./contracts').ManualTriggerOutcome, before:MobileOwnTimeQueryResponse, generation:number):Promise<void> {
    const snapshot=this.session.capture();if(!snapshot)return;
    const invalidation=this.ownTimeInvalidation;
    const targetsSearch=this.state.status==='ready'?this.state.targetsSearch??null:null;
    const capturePending=this.offlineCapture?.hasUnconfirmedCapture
      ? await this.hasUnconfirmedCapture() : this.pendingManualEventIds.length>0;
    const ownFence=this.offlineCapture?.ownTimeReadFence?.()??0;
    const confirmedAt=this.offlineCapture?.ownTimeReadStartedAt
      ? await this.offlineCapture.ownTimeReadStartedAt().catch(()=>null) : null;
    const result=await this.api.read(snapshot.session.membershipId,targetsSearch, ...(snapshot.session.workModeEnabled ? [true] as const : [])).catch(()=>({status:'unavailable' as const}));
    if(generation!==this.generation || !this.session.isCurrent(snapshot) || this.state.status!=='ready')return;
    this.ownTimeCursors.clear();
    if(result.status==='ready' && validOwnTimeProjection(result.ownTime)) {
      // Keep the visible calendar until every page of the capture's new frame is ready,
      // with the same continuation checks as readPreservingActive.
      let ownTime=result.ownTime;
      const cursors=new Set<string>();
      const failed=()=>this.setState({status:'unavailable',message:'Bestätigte Zeiten konnten nicht neu geladen werden. Bitte erneut laden.'});
      while(ownTime.nextCursor!==null) {
        const cursor=ownTime.nextCursor;
        if(cursors.has(cursor)){failed();return;}
        cursors.add(cursor);
        const next=await this.api.readOwnTimePage(snapshot.session.membershipId,cursor, ...(snapshot.session.workModeEnabled ? [true] as const : []))
          .catch(()=>({status:'unavailable' as const}));
        if(generation!==this.generation || !this.session.isCurrent(snapshot) || this.state.status!=='ready')return;
        if(next.status!=='ready' || !sameOwnTimeFrame(ownTime,next.ownTime)
          || !validOwnTimeContinuation(ownTime,next.ownTime)){failed();return;}
        ownTime={...next.ownTime,records:[...ownTime.records,...next.ownTime.records]};
      }
      if(!capturePending)await this.offlineCapture?.confirmOwnTime?.(snapshot.session,ownTime,ownFence,confirmedAt).catch(()=>undefined);
      if(generation!==this.generation||!this.session.isCurrent(snapshot)||this.state.status!=='ready')return;
      if (!capturePending && invalidation===this.ownTimeInvalidation) this.ownTimeFreshAt = Date.now();
      this.setState({...this.state,workModeEnabled:snapshot.session.workModeEnabled,ownTime:freezeOwnTime(ownTime),targets:result.targets,targetsSearch,targetsBusy:false,targetsFailed:false,
        submitting:false,capturePending,loadingMore:false,outcome:capturePending?'pending':outcome,feedback:capturePending?null:captureFeedback(outcome,before,ownTime)});
    } else this.setState({status:'unavailable',message:'Bestätigte Zeiten konnten nicht neu geladen werden. Bitte erneut laden.'});
  }

  private async enqueueFollowup(continuedFrom:string,target:SafeWorkTarget,before:MobileOwnTimeQueryResponse,generation:number):Promise<void> {
    const snapshot=this.session.capture();
    const result=await this.offlineCapture!.captureManual(target,undefined,continuedFrom).catch(()=>({status:'unavailable' as const}));
    if(!snapshot || generation!==this.generation || !this.session.isCurrent(snapshot) || this.state.status!=='ready')return;
    if(result.status==='saved') {
      this.pendingCapture.set(result.workEventId,{before});this.pendingManualEventIds.push(result.workEventId);
      this.setState({...this.state,submitting:true,capturePending:true,outcome:'pending'});
      this.armPendingScreen();
    } else await this.reloadAfterCapture('rejected',before,generation);
  }

  private setState(state: MobileWorkState): void {
    this.state = Object.freeze(state);
    for (const listener of this.listeners) listener();
    if (this.refreshWorkModeAfterCapture && (state.status !== 'ready' || !state.submitting)) {
      this.refreshWorkModeAfterCapture = false;
      if (state.status === 'ready' && !!state.workModeEnabled !== !!this.session.capture()?.session.workModeEnabled) {
        void this.refresh();
      }
    }
  }

  private armPendingScreen(): void {
    if(this.pendingTimer!==null)clearTimeout(this.pendingTimer);
    this.pendingTimer=setTimeout(()=>{this.pendingTimer=null;this.releasePendingScreen();},1_500);
    const generation=this.generation;
    void this.connectivity?.get().then(online=>{if(!online && generation===this.generation)this.releasePendingScreen();}).catch(()=>undefined);
  }

  private releasePendingScreen(): void {
    if(this.state.status==='ready' && this.pendingManualEventIds.length>0)
      this.setState({...this.state,submitting:false,capturePending:true,outcome:'pending'});
  }

  private async hasUnconfirmedCapture():Promise<boolean> {
    if(!this.offlineCapture?.hasUnconfirmedCapture)return this.pendingManualEventIds.length>0;
    try {
      const pending=await this.offlineCapture.hasUnconfirmedCapture();
      if(!pending) {this.pendingManualEventIds=[];this.pendingCapture.clear();}
      return pending;
    }
    catch {return true;}
  }

  private handleManualAcknowledgement(): Promise<void> {
    this.manualAcknowledgementRequested = true;
    if (this.manualAcknowledgementFlight !== null) {
      return this.manualAcknowledgementFlight;
    }
    let flight!: Promise<void>;
    flight = (async () => {
      do { this.manualAcknowledgementRequested = false; await this.processManualAcknowledgements(); }
      while (this.manualAcknowledgementRequested);
    })().finally(() => {
      if (this.manualAcknowledgementFlight === flight) {
        this.manualAcknowledgementFlight = null;
        if (this.manualAcknowledgementRequested) {
          void this.handleManualAcknowledgement();
        }
      }
    });
    this.manualAcknowledgementFlight = flight;
    return flight;
  }

  private async processManualAcknowledgements(): Promise<void> {
    const offlineCapture = this.offlineCapture;
    if (offlineCapture?.readManualAcknowledgement === undefined) return;
    while (this.pendingManualEventIds.length > 0) {
      const workEventId = this.pendingManualEventIds[0]!;
      const acknowledgement = offlineCapture.readManualAcknowledgement(workEventId);
      if (
        acknowledgement === null
        || acknowledgement.status === 'pending'
        || acknowledgement.status === 'review_pending'
        || acknowledgement.status === 'protected'
      ) {
        if(acknowledgement?.status==='review_pending' || acknowledgement?.status==='protected') {
          const context=this.pendingCapture.get(workEventId);
          if(context)this.pendingCapture.set(workEventId,{before:context.before});
          if(this.state.status==='ready')this.setState({...this.state,submitting:false,outcome:'pending'});
          if(this.offlineCapture?.hasUnconfirmedCapture && !await this.hasUnconfirmedCapture())await this.refresh();
        }
        return;
      }
      if(acknowledgement.status==='rejected') {
        const context=this.pendingCapture.get(workEventId);
        if(context)this.pendingCapture.set(workEventId,{before:context.before});
        this.releasePendingScreen();
        return;
      }
      const snapshot = this.session.capture();
      const current = this.state;
      if (
        snapshot === null
        || current.status !== 'ready'
        || !this.session.isCurrent(snapshot)
        || workEventId !== this.pendingManualEventIds[0]
      ) return;
      this.pendingManualEventIds.shift();
      const context=this.pendingCapture.get(workEventId);
      this.pendingCapture.delete(workEventId);
      const outcome='outcome' in acknowledgement ? acknowledgement.outcome : acknowledgement.status === 'not_transferred' ? 'not_transferred' : 'pending';
      const generation = ++this.generation;
      this.ownTimeCursors.clear();
      this.setState({...current,submitting:true,loadingMore:false});
      if (context?.followup && outcome==='break_stopped') {
        await this.enqueueFollowup(workEventId,context.followup,context.before,generation);
        continue;
      }
      await this.reloadAfterCapture(outcome,context?.before??current.ownTime,generation);
    }
    if(this.state.status==='ready' && this.state.capturePending && !await this.hasUnconfirmedCapture())await this.refresh();
  }
}

function validOwnTimeProjection(
  ownTime: Extract<MobileWorkState, { status: 'ready' }>['ownTime'],
): boolean {
  const identities = new Set<string>();
  if (ownTime.activeRecord !== null) identities.add(ownTime.activeRecord.timeRecordId);
  for (const record of ownTime.records) {
    if (identities.has(record.timeRecordId)) return false;
    identities.add(record.timeRecordId);
  }
  return true;
}

function validOwnTimeContinuation(
  current: Extract<MobileWorkState, { status: 'ready' }>['ownTime'],
  next: Extract<MobileWorkState, { status: 'ready' }>['ownTime'],
): boolean {
  const identities = new Set(current.records.map((record) => record.timeRecordId));
  if (current.activeRecord !== null) identities.add(current.activeRecord.timeRecordId);
  for (const record of next.records) {
    if (identities.has(record.timeRecordId)) return false;
    identities.add(record.timeRecordId);
  }
  return true;
}

function sameOwnTimeFrame(
  current: Extract<MobileWorkState, { status: 'ready' }>['ownTime'],
  next: Extract<MobileWorkState, { status: 'ready' }>['ownTime'],
): boolean {
  return current.windowStartedAt === next.windowStartedAt
    && current.windowEndedAt === next.windowEndedAt
    && (
      current.activeRecord === null
        ? next.activeRecord === null
        : next.activeRecord !== null
          && sameOwnTimeRecord(current.activeRecord, next.activeRecord)
    );
}

function sameOwnTimeRecord(
  left: NonNullable<Extract<MobileWorkState, { status: 'ready' }>['ownTime']['activeRecord']>,
  right: NonNullable<Extract<MobileWorkState, { status: 'ready' }>['ownTime']['activeRecord']>,
): boolean {
  return left.targetId === right.targetId && left.breakStartedAt === right.breakStartedAt
    && left.timeRecordId === right.timeRecordId
    && left.source === right.source
    && left.targetType === right.targetType
    && left.targetDisplayName === right.targetDisplayName
    && left.status === right.status
    && left.startedAt === right.startedAt
    && left.stoppedAt === right.stoppedAt
    && left.startedVia === right.startedVia
    && left.stoppedVia === right.stoppedVia;
}

function freezeOwnTime(
  ownTime: Extract<MobileWorkState, { status: 'ready' }>['ownTime'],
): Extract<MobileWorkState, { status: 'ready' }>['ownTime'] {
  return Object.freeze({
    ...ownTime,
    activeRecord: ownTime.activeRecord === null
      ? null
      : Object.freeze({ ...ownTime.activeRecord }),
    records: Object.freeze(ownTime.records.map((record) => Object.freeze({ ...record }))),
  });
}
