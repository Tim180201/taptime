import {readSearch} from '../search/readSearch';
import type {ClientSearchCapability,ClientSearchRequest,PageResult} from '../search/search';
import type {SearchKind,SearchRequests,SearchResponses} from '@taptime/mobile-work-contract';
import {isVoidTimeRequest,isVoidTimeResult,isVoidedTimeResponse,loadVoidedTimePages,type VoidTimeResult,type VoidedTimeSelection} from '@taptime/mobile-work-contract';
import { isAdministrationStopRequest, isAdministrationStopResult, type AdministrationStopResult, isBackfillTimeRequestV2, isBackfillTimeRequest, isCommentTimeRequest, isTimeSupplementResult, type TimeSupplementResult } from '@taptime/mobile-work-contract';
import { validateTimeRecordCorrectionRequestV3, validateTimeRecordCorrectionRequestV2, validateTimeRecordCorrectionRequest } from '@taptime/time-review-contract';
import type { AuthenticatedJsonPostPort } from '../transport/AuthenticatedHttpRequestExecutor';
import type { InternalAuthenticatedSessionSnapshot } from '../auth/contracts';
import type { MobileWorkSessionReader } from '../work/contracts';
export type TimeEditKind = 'backfill'|'comment'|'correct'|'stop'|'void';
export type TimeEditResult = TimeSupplementResult | AdministrationStopResult | VoidTimeResult | {readonly status:'offline'|'busy'|'conflict'|'not_adjustable'};
const correctionValidators = {
  1: validateTimeRecordCorrectionRequest,
  2: validateTimeRecordCorrectionRequestV2,
  3: validateTimeRecordCorrectionRequestV3,
};
export interface TimeEditingState { readonly online: boolean; readonly busy: boolean }
export interface TimeEditingCapability extends ClientSearchCapability {
  getState(): TimeEditingState;
  subscribe(listener:()=>void):()=>void;
  loadVoided?(targetMembershipId:string,fromInclusive:string,toExclusive:string):Promise<VoidedTimeSelection>;
  save(kind:TimeEditKind,input:Record<string,unknown>):Promise<TimeEditResult>;
}
export class TimeEditingCoordinator implements TimeEditingCapability {
  private state:TimeEditingState={online:false,busy:false};
  private listeners=new Set<()=>void>();
  private unsubscribe:(()=>void)|undefined;
  private generation=0;
  private readonly pendingCommands=new Map<string,string>();
  private commandOwner:InternalAuthenticatedSessionSnapshot|null=null;
  private last:{key:string;commandId:string}|undefined;
  constructor(private readonly base:URL,private readonly requests:AuthenticatedJsonPostPort,
    private readonly session:MobileWorkSessionReader,private readonly createUuid:()=>string,
    private readonly network:{get():Promise<boolean>;subscribe(listener:(online:boolean)=>void):()=>void}) {}
  getState=()=>this.state;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};};
  async start() {
    const generation=++this.generation;
    this.unsubscribe?.();
    const offNetwork=this.network.subscribe(online=>this.publish({...this.state,online}));
    const offSession=this.session.subscribe(()=>this.discardStaleCommands());
    this.unsubscribe=()=>{offNetwork();offSession();};
    try { const online=await this.network.get(); if(generation===this.generation) this.publish({...this.state,online}); }
    catch { if(generation===this.generation) this.publish({...this.state,online:false}); }
  }
  stop() { ++this.generation; this.unsubscribe?.();this.unsubscribe=undefined;this.last=undefined;this.pendingCommands.clear();this.commandOwner=null;this.publish({online:false,busy:false}); }
  async querySearch<K extends SearchKind>(kind:K,request:ClientSearchRequest<K>):Promise<PageResult<SearchResponses[K]>> {
    const snapshot=this.session.capture(),generation=this.generation;
    if(!snapshot||!this.session.isCurrent(snapshot))return {status:'authority_rejected'};
    if(!await this.network.get())return {status:'offline'};
    if(generation!==this.generation||!this.session.isCurrent(snapshot))return {status:'authority_rejected'};
    const result=await readSearch(this.requests,this.base,kind,{...request,expectedMembershipId:snapshot.session.membershipId,limit:50} as SearchRequests[K]);
    return generation===this.generation&&this.session.isCurrent(snapshot)?result:{status:'authority_rejected'};
  }
  async loadVoided(targetMembershipId:string,fromInclusive:string,toExclusive:string):Promise<VoidedTimeSelection> {
    const snapshot=this.session.capture(),generation=this.generation;
    const current=()=>generation===this.generation&&snapshot!==null&&this.session.isCurrent(snapshot);
    if(!snapshot||!current())return {status:'authority_rejected'};
    try {
      if(!await this.network.get())return {status:'offline'};
      return await loadVoidedTimePages({expectedMembershipId:snapshot.session.membershipId,targetMembershipId,fromInclusive,toExclusive},async query=>{
        if(!current())return {status:'authority_rejected'};
        const response=await this.requests.post(new URL('/v1/time-records/voided/query',this.base),JSON.stringify(query));
        if(!current()||response.status==='authority_rejected')return {status:'authority_rejected'};
        if(response.status!=='response'||!response.contentType?.startsWith('application/json'))return {status:'unavailable'};
        const value:unknown=JSON.parse(response.body);return isVoidedTimeResponse(value)?value:{status:'unavailable'};
      });
    }catch{return {status:'unavailable'};}
  }

  async save(kind:TimeEditKind,input:Record<string,unknown>):Promise<TimeEditResult> {
    const snapshot=this.session.capture();
    if(!snapshot || !this.session.isCurrent(snapshot)) return {status:'authority_rejected'};
    if(kind==='stop' && snapshot.session.role!=='administrator'
      && !(snapshot.session.role==='standortleitung' && snapshot.session.managementScope!=null)) return {status:'authority_rejected'};
    if(this.state.busy) return {status:'busy'};
    const generation=this.generation;
    this.publish({...this.state,busy:true});
    try {
      const online=await this.network.get();
      if(generation!==this.generation || !this.session.isCurrent(snapshot)) return {status:'authority_rejected'};
      this.publish({online,busy:true});
      if(!online) return {status:'offline'};
      this.discardStaleCommands();
      this.commandOwner=snapshot;
      const key=JSON.stringify([snapshot.generation,snapshot.session.membershipId,kind,input]);
      let commandId:string;
      const keepCommand=kind==='stop' || kind==='correct';
      if(keepCommand) {
        commandId=this.pendingCommands.get(key)??this.createUuid();
      } else {
        if(this.last?.key!==key) this.last={key,commandId:this.createUuid()};
        commandId=this.last.commandId;
      }
      const request={...input,expectedMembershipId:snapshot.session.membershipId,commandId};
      const withMode = snapshot.session.workModeEnabled === true && input.workMode !== undefined;
      if (input.workMode !== undefined && !withMode) return {status:'invalid_request'};
      if (kind === 'backfill' && snapshot.session.workModeEnabled && !withMode) return {status:'invalid_request'};
      const backfill = withMode ? isBackfillTimeRequestV2 : isBackfillTimeRequest;
      const withTarget = kind === 'correct' && input.targetId !== undefined;
      const version = withTarget ? 3 : withMode ? 2 : 1;
      const correction = correctionValidators[version];
      if(!(kind==='backfill'?backfill(request):kind==='comment'?isCommentTimeRequest(request):kind==='stop'?isAdministrationStopRequest(request):kind==='void'?isVoidTimeRequest(request):correction(request).status==='valid')) return {status:'invalid_request'};
      const path = kind === 'correct' ? `/v${version}/administration/time-records/correct` : `/v${version}/time-records/${kind}`;
      if(keepCommand) this.pendingCommands.set(key,commandId);
      const result=await this.requests.post(new URL(path,this.base),JSON.stringify(request));
      if(generation!==this.generation || !this.session.isCurrent(snapshot)) return {status:'authority_rejected'};
      if(result.status==='authority_rejected') return result;
      if(result.status!=='response' || !result.contentType?.startsWith('application/json')) return {status:'unavailable'};
      const value:unknown=JSON.parse(result.body);
      if(kind==='void' && isVoidTimeResult(value)) {if(value.status==='committed')this.last=undefined;return value;}
      if(kind==='stop' && isAdministrationStopResult(value)) {
        if(value.status==='committed' && value.offsiteArchived) this.pendingCommands.delete(key);
        return value;
      }
      if(kind!=='correct' && kind!=='stop' && isTimeSupplementResult(value)) {
        if(value.status==='committed') this.last=undefined;
        return value;
      }
      if(kind==='correct' && typeof value==='object' && value!==null) {
        const v=value as Record<string,unknown>;
        if(result.statusCode===200 && v.status==='committed' && v.timeRecordId===input.timeRecordId
          && Number.isSafeInteger(v.revisionNumber) && v.startedAt===input.startedAt && v.stoppedAt===input.stoppedAt
          && typeof v.idempotentRetry==='boolean' && Object.keys(v).length===6) {
          this.pendingCommands.delete(key);
          return {status:'committed',timeRecordId:v.timeRecordId as string,idempotentRetry:v.idempotentRetry};
        }
        const code=(v.error as {code?:string}|undefined)?.code;
        if(code==='outside_window' || code==='overlap' || code==='review_open' || code==='reason_required' || code==='invalid_interval' || code==='after_departure' || code==='conflict' || code==='not_adjustable' || code==='command_id_conflict') return {status:code};
      }
      return {status:result.statusCode===403?'authority_rejected':'unavailable'};
    } catch { return {status:'unavailable'}; }
    finally { if(generation===this.generation) this.publish({...this.state,busy:false}); }
  }
  private discardStaleCommands() {
    if(this.commandOwner && !this.session.isCurrent(this.commandOwner)) {
      this.last=undefined;
      this.pendingCommands.clear();
      this.commandOwner=null;
    }
  }
  private publish(value:TimeEditingState) {this.state=Object.freeze(value);this.listeners.forEach(l=>l());}
}
