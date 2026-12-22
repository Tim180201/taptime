import type {WorkMode} from '@taptime/core';
import {useClosedMonth} from './useClosedMonth';
import {WorkModeField} from './WorkModeField';
import {useAssignedTargets,combineTargets,targetLabel,targetKey} from '../../mobile/src/search/useAssignedTargets';
import {useSearchPages} from '../../mobile/src/search/useSearchPages';
import {SearchField,SearchStatus} from './SearchControls';
import {TimeFields,useTimeFields,advanceTimeField} from './TimeFields';
import { RequiredForm } from './RequiredForm';
import {VoidTimeForm} from './TimeVoidControls';
import type { Notice } from './contracts';
import { createContext,useContext,useEffect,useId,useRef,useState,type ReactNode } from 'react';
import { businessDay,formatZonedDateTime,toZonedMinuteInput,hasVisibleText } from '@taptime/core';
import { awaitAdministrationStopArchive, ADMINISTRATION_ARCHIVE_PENDING, ADMINISTRATION_ARCHIVE_TIMEOUT, administrationStopMessage, isAdministrationStopResult, type SafeOwnTimeRecord } from '@taptime/mobile-work-contract';
import type { AdminWebCapability,AdminWebState } from './contracts';
import { timeEditMessages,type TimeEditInput } from './timeEditing';
import { MobileSheet } from './MobileSheet';

type ReadyState=Pick<Extract<AdminWebState,{status:'ready'}>,'workModeEnabled'|'role'|'membershipId'|'timeEditBusy'|'workTargets'|'availableSections'|'calendar'>;
type Context={today:string;managedView:boolean;personLabel?:string;state:ReadyState;administration:AdminWebCapability;targetMembershipId:string;online:boolean};
export const TimeEditingContext=createContext<Context|null>(null);
export function TimeEditingProvider({state,administration,targetMembershipId,personLabel,children,readOnly=false}:{readOnly?:boolean;personLabel?:string;state:ReadyState;administration:AdminWebCapability;targetMembershipId?:string;children:ReactNode}) {
  const [online,setOnline]=useState(()=>navigator.onLine);
  useEffect(()=>{const update=()=>setOnline(navigator.onLine);window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};},[]);
  // The own-time window ends at the server snapshot, including when viewing the previous month.
  const calendar=state.calendar;
  const today=calendar?.status==='ready' && calendar.targetMembershipId===null
    ? businessDay(calendar.value.windowEndedAt) : businessDay(Date.now());
  return <TimeEditingContext.Provider value={state.membershipId && !readOnly?{today,managedView:targetMembershipId!==undefined,state,administration,targetMembershipId:targetMembershipId??state.membershipId,personLabel:personLabel??'Sie selbst',online}:null}>{children}</TimeEditingContext.Provider>;
}

function allowsOlder(context:Context) { return context.managedView && context.state.role==='administrator'; }
function canManageTime(state:ReadyState) {
  return state.role==='administrator' || (state.role==='standortleitung' && state.availableSections.includes('time_records'));
}
export function AddTimeControl({day}:{day:string}) {
  const context=useContext(TimeEditingContext),[open,setOpen]=useState(false),button=useRef<HTMLButtonElement>(null);
  if(!context || (context.targetMembershipId!==context.state.membershipId && !canManageTime(context.state)) || !context.administration.saveTimeEdit) return null;
  if (context.targetMembershipId===context.state.membershipId && !allowsOlder(context) && day.slice(0,7)!==context.today.slice(0,7)) return null;
  const close=()=>{setOpen(false);button.current?.focus();};
  return <div className="time-edit-controls">
    <button className={open?"secondary":"primary-action"} ref={button} disabled={!context.online||context.state.timeEditBusy} onClick={()=>setOpen(true)}>Zeit hinzufügen</button>
    {!context.online?<p role="status">Nur online möglich. Verbinden Sie sich mit dem Internet, um Zeit nachzutragen.</p>:null}
    {open?<TimeEditForm key={`${context.state.membershipId}/${context.targetMembershipId}/${context.state.role}`} kind="backfill" day={day} onClose={close}/>:null}
  </div>;
}
export function TimeRecordControls({record,directStop=false,inline=false}:{record:SafeOwnTimeRecord;directStop?:boolean;inline?:boolean}) {
  const context=useContext(TimeEditingContext),[form,setForm]=useState<'comment'|'correct'|'stop'|'void'|null>(null);
  const opener=useRef<HTMLButtonElement|null>(null);
  const own=context && context.targetMembershipId===context.state.membershipId;
  const older=own && businessDay(record.startedAt).slice(0,7)!==context.today.slice(0,7);
  const canChange=context && (own ? !older || allowsOlder(context) : canManageTime(context.state));
  const canEdit=context && canManageTime(context.state);
  const canStop=canEdit && (!own || context?.state.role==='standortleitung');
  const details=record.details;
  const close=()=>{setForm(null);opener.current?.focus();};
  if(directStop) return !own && canStop && details && context.administration.saveTimeEdit && record.status==='started' ? <div className="time-edit-controls">
    <button ref={opener} disabled={!context.online||context.state.timeEditBusy} onClick={()=>setForm('stop')}>Zeit beenden</button>
    {form==='stop'?<TimeEditForm kind="stop" record={record} onClose={close}/>:null}
  </div> : null;
  return <div className="time-edit-controls">
    {!inline && details?.overlapsAnotherRecord?<p className="time-overlap">überschneidet sich</p>:null}
    {details?.change || details?.administrationStop || details?.comment || details?.lockScreenActions?.length ? <details className="time-history"><summary>Verlauf</summary>
    {details?.lockScreenActions?.map(event=><p key={event.workEventId}>{event.action==='pause'?'Pause begonnen':event.action==='resume'?'Pause beendet':'Zeit beendet'} · {formatZonedDateTime(event.at)} · vom Sperrbildschirm</p>)}
    {details?.change?<p className="verbatim-reason">{details.changed?'Geändert':details.origin==='backfilled'?'Nachgetragen':'Wiederhergestellt'} · {formatZonedDateTime(details.change.at)} · {details.change.actor==='self'?'selbst':'durch Verwaltung'}{['Selbst nachgetragen','Selbst geändert','Selbst beendet'].includes(details.change.reason)?'':`: ${details.change.reason}`}</p>:null}
    {details?.administrationStop?<p className="verbatim-reason">Von der Verwaltung beendet · {formatZonedDateTime(details.administrationStop.at)} · {details.administrationStop.reason==='Selbst beendet'?'selbst':details.administrationStop.reason}</p>:null}
    {details?.comment?<p className="verbatim-reason">Kommentar: {details.comment}</p>:null}
    </details>:null}
    {own && details && context.administration.saveTimeEdit?<button className="quiet" disabled={!context.online||context.state.timeEditBusy} onClick={e=>{opener.current=e.currentTarget;setForm('comment');}}>Kommentar schreiben</button>:null}
    {canChange && details && context.administration.saveTimeEdit && record.status==='stopped'?<button className={inline?'icon-button':'quiet'} aria-label="Ändern" title="Zeit ändern" disabled={!context.online||context.state.timeEditBusy} onClick={e=>{opener.current=e.currentTarget;setForm('correct');}}>{inline?<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><path d="m16 3 5 5-12 12-6 1 1-6Z M13 6l5 5"/></svg>:'Ändern'}</button>:null}
    {canStop && details && context.administration.saveTimeEdit && record.status==='started'?<button className="quiet" disabled={!context.online||context.state.timeEditBusy} onClick={e=>{opener.current=e.currentTarget;setForm('stop');}}>Beenden</button>:null}
    {older && !allowsOlder(context) && record.status==='stopped'?<p>Zeiten aus früheren Monaten ändert die Verwaltung.</p>:null}
    {canChange && context.administration.saveTimeEdit && record.status==='stopped'?<button className={inline?'icon-button':'secondary'} aria-label="Zeit löschen" title="Zeit löschen" disabled={context.state.timeEditBusy} onClick={e=>{opener.current=e.currentTarget;setForm('void');}}>{inline?<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg>:'Zeit löschen'}</button>:null}
    {record.status==='started' && own && !canStop?<p>Läuft noch — erst beenden, dann ändern</p>:null}
    {record.status==='started' && canStop && !context.online?<p role="status">Nur online möglich. Verbinden Sie sich mit dem Internet, um die Zeit zu beenden.</p>:null}
    {form==='void' && context?<VoidTimeForm trigger={opener.current} key={`${context.state.membershipId}/${context.targetMembershipId}/${context.state.role}/${record.timeRecordId}`} record={record} onClose={close}/>:form && form!=='void' && context?<TimeEditForm key={`${context.state.membershipId}/${context.targetMembershipId}/${context.state.role}/${record.timeRecordId}`} kind={form} record={record} onClose={close}/>:null}
  </div>;
}
function TimeEditForm({kind,day,record,onClose}:{kind:Exclude<TimeEditInput['kind'],'void'>;day?:string;record?:SafeOwnTimeRecord;onClose:()=>void}) {
  const context=useContext(TimeEditingContext)!;
  const commentHint = useId();
  const [workMode,setWorkMode]=useState<WorkMode|''>('');
  const modeVisible=!!context.state.workModeEnabled && (kind==='backfill'||kind==='correct');
  const selectedMode=modeVisible && workMode ? {workMode} : {};
  const [originalEnd]=useState(()=>kind==='stop'?new Date().toISOString():record?.stoppedAt);
  const [date,setDate]=useState(()=>(kind==='stop'?originalEnd:record?.startedAt)?toZonedMinuteInput((kind==='stop'?originalEnd:record?.startedAt)!).slice(0,10):day??'');
  const [start,setStart]=useState(()=>record?toZonedMinuteInput(record.startedAt).slice(11):'08:00');
  const [end,setEnd]=useState(()=>originalEnd?toZonedMinuteInput(originalEnd).slice(11):'17:00');
  const [selected,setSelected]=useState(''),[comment,setComment]=useState(kind==='comment'?record?.details?.comment??'':'');
  const [reason,setReason]=useState(''),[notice,setNotice]=useState<Notice|null>(null),[saving,setSaving]=useState(false);
  const form=useRef<HTMLFormElement>(null),mounted=useRef(true);
  const [archivePending,setArchivePending]=useState(false);
  const pendingInput=useRef<TimeEditInput|null>(null);
  const member=useRef(context.state.membershipId);member.current=context.state.membershipId;
  useEffect(()=>{mounted.current=true;form.current?.querySelector<HTMLElement>('select,input,textarea')?.focus({preventScroll:true});form.current?.scrollIntoView?.({block:'start'});return()=>{mounted.current=false;};},[]);
  const own=context.targetMembershipId===context.state.membershipId;
  const chooseTarget=kind==='backfill' || (kind==='correct' && own);
  const managedBackfill=kind==='backfill' && context.state.role!=='employee' && context.targetMembershipId!==context.state.membershipId;
  const page=useSearchPages((search,cursor)=>managedBackfill
    ?context.administration.querySearch?.('backfill_targets',{search,cursor,targetMembershipId:context.targetMembershipId})??Promise.resolve({status:'unavailable'} as const)
    :context.administration.querySearch?.('work_targets',{search,cursor})??Promise.resolve({status:'unavailable'} as const),
    value=>value.targets,t=>`${t.targetType}:${t.targetId}`,[context.administration,context.state.membershipId,context.targetMembershipId],chooseTarget);
  const assigned=useAssignedTargets(context.administration,managedBackfill?context.targetMembershipId:null,page.state.search,[context.state.membershipId,context.state.role],chooseTarget);
  const favorites=page.state.search===null?assigned.state.items:[];
  const target=combineTargets(page.state.items,favorites).find(t=>`${t.targetType}:${t.targetId}`===selected);
  useEffect(()=>{if(page.state.status==='ready'&&!page.state.busy&&!page.state.failed&&!assigned.state.busy&&selected&&!target)setSelected('');},[page.state,selected,target]);
  // A comment cannot move the entry into another payroll month.
  const priorStart=kind==='comment'?undefined:record?.startedAt;
  const olderOwn=own && (date.slice(0,7)!==context.today.slice(0,7) || (!!priorStart && businessDay(priorStart).slice(0,7)!==context.today.slice(0,7)));
  const restrictMonth=own && !allowsOlder(context) && (kind==='backfill'||kind==='correct');
  const changingMode=kind==='correct' && !!selectedMode.workMode;
  const closed=useClosedMonth(context, date.slice(0,7), priorStart);
  const reasonRequired=closed || (own ? olderOwn && (kind==='backfill'||kind==='correct') : changingMode || context.state.role==='standortleitung');
  const times=useTimeFields({date,start,end,originalStart:record?.startedAt,originalEnd,stopOnly:kind==='stop'});
  const {startedAt,stoppedAt}=times;
  const save=async()=>{
    if(saving) return;
    if(!context.online || navigator.onLine===false){setNotice({ kind: 'error', text: timeEditMessages.offline });return;}
    let input:TimeEditInput;
    if(kind==='comment') input={kind,record:record!,targetMembershipId:context.targetMembershipId,comment};
    else if(kind==='stop') {
      if(!stoppedAt){setNotice({ kind: 'error', text: 'Prüfen Sie Datum und Uhrzeit in deutscher Ortszeit.' });return;}
      if((reasonRequired && !hasVisibleText(reason)) || Array.from(reason).length>500){setNotice({ kind: 'error', text: 'Bitte geben Sie einen Grund mit 1 bis 500 Zeichen ein.' });return;}
      input={kind,record:record!,targetMembershipId:context.targetMembershipId,stoppedAt,reason:own?null:reason};
    } else {
      if(!startedAt || !stoppedAt){setNotice({ kind: 'error', text: 'Prüfen Sie Datum und Uhrzeiten in deutscher Ortszeit.' });return;}
      if(kind==='backfill') {
        if(page.state.busy||page.state.failed||!target){setNotice({ kind: 'error', text: 'Wählen Sie einen Kunden oder ein Projekt.' });return;}
        if (modeVisible && !workMode) return;
        input={kind,...selectedMode,targetMembershipId:context.targetMembershipId,target,startedAt,stoppedAt,reason:own&&!reasonRequired?null:reason,comment:own&&comment.trim()?comment:null};
      } else input={kind,...selectedMode,...(target?{target}:{}),record:record!,targetMembershipId:context.targetMembershipId,startedAt,stoppedAt,reason:own&&!reasonRequired?null:reason};
    }
    setSaving(true);
    try {
      const stableInput=pendingInput.current??input;
      const owner=context.state.membershipId;
      const isCurrent=()=>mounted.current && member.current===owner;
      const initial=await context.administration.saveTimeEdit!(stableInput);
      const result=kind==='stop'?await awaitAdministrationStopArchive(initial,()=>context.administration.saveTimeEdit!(stableInput),isCurrent,()=>{
        if(isCurrent()){pendingInput.current=stableInput;setArchivePending(true);setNotice({ kind: 'info', text: ADMINISTRATION_ARCHIVE_PENDING });}
      }):initial;
      if(!isCurrent())return;
      if(kind==='stop' && result.status==='committed' && (!isAdministrationStopResult(result) || !result.offsiteArchived)) {
        setNotice({ kind: 'info', text: ADMINISTRATION_ARCHIVE_TIMEOUT });return;
      }
      if(result.status==='committed') onClose();
      else setNotice({ kind: result.status === 'busy' ? 'info' : 'error', text: kind==='stop' && isAdministrationStopResult(result)?administrationStopMessage(result):timeEditMessages[result.status] });
    } catch {if(mounted.current)setNotice({ kind: 'error', text: timeEditMessages.unavailable });}
    finally {if(mounted.current)setSaving(false);}
  };
  const label=kind==='backfill'?'Zeit hinzufügen':kind==='comment'?'Kommentar schreiben':kind==='stop'?'Zeit beenden':'Zeit ändern';
  return <MobileSheet className="right-sheet" label={label} onCancel={onClose} busy={saving}><RequiredForm ref={form} className="form-grid time-edit-form" aria-label={label} onKeyDown={advanceTimeField} onSubmit={e=>{e.preventDefault();void save();}}>
    <h3 className="full-field">{label}</h3>
    {kind==='stop' && record ? <p className="full-field">{context.personLabel} · {record.targetDisplayName} · {formatZonedDateTime(record.startedAt)} – läuft</p> : null}
    {chooseTarget?<div className="full-field">
      <SearchField value={page.input} onChange={page.setSearch}/>{!favorites.length||page.state.failed||page.state.busy?<SearchStatus state={page.state} onRetry={page.pager.retry} onClear={()=>page.setSearch('')}/>:null}
      {page.state.search===null&&assigned.state.failed?<SearchStatus state={assigned.state} onRetry={assigned.pager.retry}/>:null}
      {favorites.length?<fieldset data-required-choice tabIndex={-1} aria-label="Kunde oder Projekt" data-field-error={kind==='correct'||target?'':'Bitte einen Kunden oder ein Projekt wählen.'} style={{border:0,padding:0,margin:0}}><h4>{managedBackfill?'Zugeordnete Kunden und Projekte':'Meine Kunden und Projekte'}</h4>
        {favorites.map(t=><button type="button" className="target-choice secondary" key={targetKey(t)} aria-pressed={selected===targetKey(t)} disabled={saving||assigned.state.busy||assigned.state.failed} onClick={()=>setSelected(targetKey(t))}>{t.displayName}</button>)}
        {assigned.state.nextCursor?<button type="button" disabled={assigned.state.busy||saving} onClick={()=>void assigned.pager.loadMore()}>Weitere zugeordnete laden</button>:null}
        <p>Weitere Kunden und Projekte über die Suche</p>
      </fieldset>:null}
      {!favorites.length?<fieldset data-required-choice tabIndex={-1} aria-label="Kunde oder Projekt" data-field-error={kind==='correct'||target?'':'Bitte einen Kunden oder ein Projekt wählen.'} className="target-picker">
        <legend>{page.state.search?'Treffer':'Alle Kunden und Projekte'}</legend>
        <ul className="target-list">{page.state.items.map(t=><li key={targetKey(t)}><button type="button" className="target-choice secondary" aria-pressed={selected===targetKey(t)} disabled={saving||archivePending||page.state.busy||page.state.failed} onClick={()=>setSelected(targetKey(t))}>{targetLabel(t,page.state.search)}{selected===targetKey(t)?<span className="selected-tick" aria-hidden="true">✓</span>:null}</button></li>)}</ul>
        {page.state.nextCursor?<button className="text-button" type="button" disabled={page.state.busy} onClick={()=>void page.pager.loadMore()}>Weitere laden</button>:null}
      </fieldset>:null}
    </div>:null}
    {kind==='correct' && record?<p className="full-field">{target?.displayName??record.targetDisplayName}</p>:null}
    {modeVisible ? <WorkModeField required={kind==='backfill'} value={workMode} onChange={setWorkMode} disabled={saving}/> : null}
    {kind!=='comment'?<><TimeFields {...times} minDate={restrictMonth?context.today.slice(0,7)+'-01':undefined} maxDate={restrictMonth?context.today:undefined} onDate={setDate} onStart={setStart} onEnd={setEnd} disabled={saving||archivePending} checkInterval={kind==='correct'}/>
</>:null}
    {kind==='comment'||(kind==='backfill'&&own)?<div className="full-field">
      <label>{kind==='comment'?'Kommentar':'Kommentar (optional)'}<textarea aria-describedby={commentHint} required={kind==='comment'} value={comment} disabled={saving||archivePending} onChange={e=>setComment(e.target.value)}/></label>
      <p className="supporting" id={commentHint}>Ihr Büro sieht diesen Kommentar. Er steht auch in der Datei mit den Einzelzeiten.</p>
    </div>:null}
    {kind!=='comment'&&(!own||reasonRequired)?<label className="full-field">{reasonRequired?'Grund (Pflicht)':'Grund (freiwillig)'}<textarea required={reasonRequired} data-field-error={Array.from(reason).length>500?'Bitte höchstens 500 Zeichen eingeben.':undefined} value={reason} disabled={saving||archivePending} onChange={e=>setReason(e.target.value)}/></label>:null}
    {notice?<p className={notice.kind==='error'?'full-field field-error':'full-field'} role={notice.kind==='error'?'alert':'status'}>{notice.text}</p>:null}
    {!context.online?<p role="status">Nur online möglich. Ihre Eingaben bleiben erhalten.</p>:null}
    <button className="primary-action" disabled={saving||!context.online} aria-busy={saving}>{saving?(archivePending?ADMINISTRATION_ARCHIVE_PENDING:'Wird gespeichert …'):archivePending?'Erneut prüfen':kind==='stop'?'Zeit beenden':'Speichern'}</button>
    <button className="quiet" type="button" disabled={saving} onClick={onClose}>Abbrechen</button>
  </RequiredForm></MobileSheet>;
}
