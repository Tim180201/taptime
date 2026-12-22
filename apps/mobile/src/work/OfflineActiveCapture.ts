import type {MobileOwnTimeQueryResponse,SafeOwnTimeRecord} from '@taptime/mobile-work-contract';
import type {ManualOfflineCapturePort,ManualOfflineCaptureResult} from '../offline/OfflineCaptureCoordinator';
import {manualCaptureOutcome} from './manualCaptureFeedback';

const sameRecord=(a:SafeOwnTimeRecord|null|undefined,b:SafeOwnTimeRecord)=>!!a&&a.timeRecordId===b.timeRecordId&&a.startedAt===b.startedAt&&a.targetId===b.targetId&&(a.breakStartedAt??null)===(b.breakStartedAt??null);

type State={busy:boolean;pending:boolean;feedback:string|null;actionFailed?:boolean};
/** Owned by the account shell, across offline/online transitions; disposed on account change. */
export class OfflineActiveCapture {
  private state:State={busy:false,pending:false,feedback:null};
  private listeners=new Set<()=>void>();
  private unsubscribe?:()=>void;
  private disposed=false;
  private pendingId:string|null=null;
  private snapshot:MobileOwnTimeQueryResponse|null=null;
  private acknowledgementWork=Promise.resolve();
  constructor(private readonly manual:ManualOfflineCapturePort){}
  getState=()=>this.state;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  start(){this.disposed=false;this.unsubscribe=this.manual.subscribeManualAcknowledgements?.(this.check);}
  dispose(){this.disposed=true;this.unsubscribe?.();}
  updateSnapshot(value:MobileOwnTimeQueryResponse){
    if(value!==this.snapshot && !this.pendingId && !this.state.busy)this.publish({...this.state,pending:false});
    this.snapshot=value;
  }
  private publish(state:State){if(this.disposed)return;this.state=state;this.listeners.forEach(listener=>listener());}
  stop=(record:SafeOwnTimeRecord)=>this.trigger(record,true);
  pause=(record:SafeOwnTimeRecord)=>this.trigger(record,false);
  private async trigger(record:SafeOwnTimeRecord,stop:boolean){
    const provisional=this.manual.getOwnTimeDisplay?.();
    const canContinue=provisional?.known===true&&sameRecord(provisional.activeRecord,record);
    if(this.disposed || this.state.busy || this.state.pending&&!canContinue || !record.targetId)return;
    const target={targetType:record.targetType,targetId:record.targetId};
    const pausedStop = stop && record.breakStartedAt;
    const save = pausedStop ? this.manual.preparePausedStop?.(target) : undefined;
    this.publish({busy:true,pending:false,feedback:null});
    let allowed = false;
    try {
      if(this.manual.prepareActiveCapture && !await this.manual.prepareActiveCapture()) {
        const rejection=this.manual.activeCaptureRejection?.();
        this.publish({busy:false,actionFailed:true,pending:rejection?.blocked??false,feedback:rejection?.message??'Die Erfassung ist gerade nicht möglich. Bitte erneut versuchen.'});return;
      }
      allowed = true;
      if(!canContinue&&(!this.manual.hasUnconfirmedCapture || await this.manual.hasUnconfirmedCapture())){
        this.publish({busy:false,actionFailed:true,pending:true,feedback:'Deine letzte Erfassung wartet noch auf Bestätigung.'});return;
      }
      if(this.disposed)return;
      if(canContinue&&(!sameRecord(this.manual.getOwnTimeDisplay?.().activeRecord,record)||this.manual.getOwnTimeDisplay?.().owner!==provisional?.owner)){
        this.publish({busy:false,actionFailed:true,pending:false,feedback:'Der Stand hat sich geändert. Bitte prüfe die angezeigte Zeit.'});return;
      }
      if (pausedStop) await this.save(() => save?.() ?? Promise.resolve({status:'unavailable'}), true);
      else await this.save(stop ? () => this.manual.captureManual(target)
        : () => this.manual.captureBreak?.() ?? Promise.resolve({status:'unavailable'}));
    } catch {this.publish({busy:false,actionFailed:true,pending:true,feedback:'Die Erfassung konnte nicht bestätigt werden. Prüfe „Übertragung“.'});}
    finally {if(allowed)await this.manual.finishActiveCapture?.();}
  }
  private async save(capture:()=>Promise<ManualOfflineCaptureResult>, pausedStop=false){
    if(this.disposed)return;
    this.publish({...this.state,busy:true});
    const result=await capture();if(this.disposed)return;
    if(result.status!=='saved'){
      this.publish({busy:false,actionFailed:true,pending:false,feedback:'Die Erfassung konnte nicht gespeichert werden. Prüfe „Übertragung“.'});return;
    }
    this.pendingId=result.workEventId;
    const feedback = result.localBreakOutcome ? manualCaptureOutcome(result.localBreakOutcome)
      : pausedStop ? 'Pausenende gespeichert. Nach seiner Bestätigung wird die Zeit beendet.'
      : 'Deine Erfassung ist gespeichert, wird übertragen.';
    this.publish({busy:false,pending:true,feedback});
    this.check();
  }
  private check=()=>{
    this.acknowledgementWork=this.acknowledgementWork.then(()=>{
      if(this.disposed || !this.pendingId)return;
      const ack=this.manual.readManualAcknowledgement?.(this.pendingId);
      if(!ack || ack.status==='pending')return;
      this.pendingId=null;
      this.publish({busy:false,pending:true,feedback:ack.status==='server_decision'
        ? manualCaptureOutcome(ack.outcome)
        : ack.status==='review_pending' ? 'Wird von der Verwaltung geprüft' : 'Die Erfassung konnte nicht bestätigt werden. Prüfe „Übertragung“.'});
    }).catch(()=>{this.publish({busy:false,pending:true,feedback:'Die Erfassung konnte nicht bestätigt werden. Prüfe „Übertragung“.'});});
  };
}
