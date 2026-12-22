import { ClockInput } from './ClockInput';
import { WorkModeField } from '../screens/WorkModeField';
import type { WorkMode } from '@taptime/core';
import {useAssignedTargets,combineTargets,targetLabel,targetKey} from '../search/useAssignedTargets';
import {useSearchPages} from '../search/useSearchPages';
import {SearchField,SearchStatus} from '../search/SearchControls';
import {useSubviewBack} from '../navigation/SubviewBack';
import { hasVisibleText, timeIntervalError } from '@taptime/core';
import { useRequiredForm, RequiredField, RequiredTextField } from '../design/RequiredField';
import {VoidTimeForm} from './TimeVoidControls';
type Notice = { readonly kind: 'success' | 'info' | 'error'; readonly text: string };
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Keyboard, View } from 'react-native';
import { businessDay, BUSINESS_TIME_ZONE, formatZonedDateTime, parseZonedLocalTimestamp, toZonedMinuteInput, zonedLocalCandidates, shiftDay } from '@taptime/core';
import { awaitAdministrationStopArchive, ADMINISTRATION_ARCHIVE_PENDING, ADMINISTRATION_ARCHIVE_TIMEOUT, administrationStopMessage, isAdministrationStopResult, type SafeOwnTimeRecord, type SafeWorkTarget } from '@taptime/mobile-work-contract';
import type { MobileManagementScope } from '../auth/contracts';
import type { MobileWorkCapability } from '../work/contracts';
import { ActionButton, AppText as Text, Card } from '../design/primitives';
import type { TimeEditKind, TimeEditResult, TimeEditingCapability } from './TimeEditingCoordinator';

export interface TimeEditingContextValue {
  readonly workModeEnabled?: boolean;
  readonly capability:TimeEditingCapability;
  readonly membershipId:string;
  readonly role:'employee'|'administrator'|'standortleitung';
  readonly managementScope?: MobileManagementScope | null;
  readonly targets:readonly SafeWorkTarget[];
  readonly online:boolean;
  readonly busy:boolean;
}
export const TimeEditingContext=createContext<TimeEditingContextValue|null>(null);
const inactive={status:'inactive'} as const;
const offline={online:false,busy:false};
const noSubscribe=()=>()=>{};
export function TimeEditingProvider({capability,work,membershipId,role,managementScope,workModeEnabled,children}:{capability?:TimeEditingCapability;work?:MobileWorkCapability;workModeEnabled?:boolean;membershipId:string;role:TimeEditingContextValue['role'];managementScope?:MobileManagementScope|null;children:ReactNode}) {
  const state=useSyncExternalStore(capability?.subscribe??noSubscribe,capability?.getState??(()=>offline),()=>offline);
  const workState=useSyncExternalStore(work?(l)=>work.subscribe(l):noSubscribe,()=>work?.getState()??inactive,()=>inactive);
  return <TimeEditingContext.Provider value={capability?{capability,membershipId,role,managementScope,workModeEnabled,targets:workState.status==='ready'?workState.targets.targets:[],...state}:null}>{children}</TimeEditingContext.Provider>;
}
export const timeEditMessages:Record<TimeEditResult['status'],string>={
  forbidden:'Du darfst diesen Zeiteintrag nicht löschen.',
  running:'Die Zeit läuft noch. Beende sie zuerst.',
  review_open:'Wird von der Verwaltung geprüft. Warte bitte auf das Ergebnis.',
  already_voided:'Dieser Zeiteintrag wurde bereits gelöscht. Aktualisiere die Ansicht.',
  end_before_break:'Die Endzeit liegt vor einer erfassten Pause.',
  committed:'Gespeichert.',offline:'Zeit hinzufügen und ändern geht nur online. Deine Eingaben bleiben erhalten.',busy:'Ein Eintrag wird noch gespeichert.',
  authority_rejected:'Deine Berechtigung ist nicht mehr gültig. Aktualisiere deine Sitzung.',invalid_request:'Prüfe Datum, Uhrzeiten und die Texte (höchstens 500 Zeichen).',
  after_departure:'Zeiten dürfen nur bis zum Austritt der Person reichen.',
  invalid_interval:'Die Zeit muss beendet sein, in der Vergangenheit liegen und darf höchstens 24 Stunden dauern.',outside_window:'Das geht nur für Zeiten im laufenden Monat. Ältere Zeiten ändert die Verwaltung.',
  reason_required:'Bitte gib einen Grund mit 1 bis 500 Zeichen ein.',invalid_comment:'Der Kommentar braucht 1 bis 500 Zeichen.',overlap:'Die Zeit überschneidet sich mit einem anderen Eintrag. Prüfe die Zeiten dieses Tages.',
  command_id_conflict:'Dieser Speichervorgang wurde bereits mit anderen Angaben verwendet. Aktualisiere die Ansicht.',unavailable:'Die Speicherung konnte nicht bestätigt werden. Versuche es erneut; deine Eingaben bleiben erhalten.',
  conflict:'Der Eintrag wurde inzwischen geändert. Aktualisiere die Ansicht.',not_adjustable:'Dieser Eintrag kann nicht geändert werden. Aktualisiere die Ansicht.',
};
function canManageTime(context:TimeEditingContextValue) {
  return context.role==='administrator' || (context.role==='standortleitung' && context.managementScope!=null);
}
function changeAccess(context:TimeEditingContextValue, targetMembershipId:string|undefined, day:string, currentMonth:string) {
  if (targetMembershipId !== undefined && targetMembershipId !== context.membershipId) {
    return canManageTime(context) ? 'managed' : 'read_only';
  }
  const month = day.slice(0,7);
  if (month === currentMonth) return 'self';
  if (month < currentMonth && targetMembershipId !== undefined && context.role === 'administrator') return 'older_self';
  return 'read_only';
}
export function AddTimeControl({day,currentMonth,targetMembershipId,onSaved}:{day:string;currentMonth:string;targetMembershipId?:string;onSaved:()=>Promise<void>}) {
  const context=useContext(TimeEditingContext);
  const [open,setOpen]=useState(false);
  if(!context || changeAccess(context,targetMembershipId,day,currentMonth)==='read_only') return null;
  return <Card><ActionButton title="Zeit hinzufügen" disabled={!context.online || context.busy} onPress={()=>setOpen(true)} />
    {!context.online?<Text>Nur online möglich. Verbinde dich mit dem Internet, um Zeit nachzutragen.</Text>:null}
    {open?<TimeEditForm key={`${context.membershipId}/${targetMembershipId??context.membershipId}/${context.role}/${day}`} kind="backfill" day={day} currentMonth={currentMonth} personMembershipId={targetMembershipId} onSaved={onSaved} onClose={()=>setOpen(false)} />:null}
  </Card>;
}
export function TimeRecordControls({record,currentMonth=businessDay(Date.now()).slice(0,7),targetMembershipId,onSaved,directStop=false,personName}:{currentMonth?:string;directStop?:boolean;personName?:string;record:SafeOwnTimeRecord;targetMembershipId?:string;onSaved:()=>Promise<void>}) {
  const context=useContext(TimeEditingContext);
  const [voidY,setVoidY]=useState<number>();
  const [form,setForm]=useState<'comment'|'correct'|'stop'|'void'|null>(null);
  const details=record.details;
  const own=context && (targetMembershipId===undefined || targetMembershipId===context.membershipId);
  const access=context && changeAccess(context,targetMembershipId,businessDay(record.startedAt),currentMonth);
  const canChange=context && access!=='read_only' && record.status==='stopped';
  const canCorrect=canChange && !!details;
  const canEdit=context!==null && canManageTime(context);
  const canStop=canEdit && (!own || context?.role==='standortleitung');
  if(directStop) return context && !own && canStop && details && record.status==='started' ? <View style={{gap:8}}>
    <ActionButton title="Zeit beenden" disabled={!context.online || context.busy} onPress={()=>setForm('stop')}/>
    {form==='stop'?<TimeEditForm kind="stop" personName={personName} record={record} currentMonth={currentMonth} personMembershipId={targetMembershipId} onSaved={onSaved} onClose={()=>setForm(null)}/>:null}
  </View> : null;
  return <View style={{gap:8}}>
    {details?.overlapsAnotherRecord?<Text accessibilityRole="alert">überschneidet sich</Text>:null}
    {details?.change?<Text>{details.changed?'Geändert':details.origin==='backfilled'?'Nachgetragen':'Wiederhergestellt'} · {new Intl.DateTimeFormat('de-DE',{dateStyle:'short',timeStyle:'short',timeZone:BUSINESS_TIME_ZONE}).format(new Date(details.change.at))} · {details.change.actor==='self'?'selbst':'durch Verwaltung'}{['Selbst nachgetragen','Selbst geändert','Selbst beendet'].includes(details.change.reason)?'':`: ${details.change.reason}`}</Text>:null}
    {details?.administrationStop?<Text>Von der Verwaltung beendet · {new Intl.DateTimeFormat('de-DE',{dateStyle:'short',timeStyle:'short',timeZone:BUSINESS_TIME_ZONE}).format(new Date(details.administrationStop.at))} · {details.administrationStop.reason==='Selbst beendet'?'selbst':details.administrationStop.reason}</Text>:null}
    {details?.comment?<Text>Kommentar: {details.comment}</Text>:null}
    {own && details?<ActionButton title="Kommentar schreiben" tone="quiet" disabled={!context?.online || context.busy} onPress={()=>setForm('comment')} />:null}
    {canCorrect ? <ActionButton title="Ändern" tone="quiet" disabled={!context.online || context.busy} onPress={()=>setForm('correct')} /> : null}
    {canStop && details && record.status==='started' ? <ActionButton title="Beenden" tone="quiet" disabled={!context.online || context.busy} onPress={()=>setForm('stop')} /> : null}
    {canChange ? <ActionButton title="Zeiteintrag löschen" tone="warning" disabled={context.busy} onPress={event=>{setVoidY(event.nativeEvent?.pageY);setForm('void');}}/> : null}
    {own && access==='read_only' && record.status==='stopped' ? <Text>Zeiten aus früheren Monaten ändert die Verwaltung.</Text> : null}
    {record.status==='started' && own && !canStop?<Text>Läuft noch — erst beenden, dann ändern</Text>:null}
    {record.status==='started' && context && canStop && !context.online?<Text>Nur online möglich. Verbinde dich mit dem Internet, um die Zeit zu beenden.</Text>:null}
    {form==='void' && canChange ? <VoidTimeForm triggerY={voidY} reasonRequired={access==='older_self'} key={`${context.membershipId}/${targetMembershipId??context.membershipId}/${context.role}/${record.timeRecordId}`} record={record} onSaved={onSaved} onClose={()=>setForm(null)}/> : null}
    {context && form && form!=='void' && (form!=='correct' || canCorrect) ? <TimeEditForm key={`${context.membershipId}/${targetMembershipId??context.membershipId}/${context.role}/${record.timeRecordId}`} kind={form} record={record} currentMonth={currentMonth} personMembershipId={targetMembershipId} onSaved={onSaved} onClose={()=>setForm(null)} /> : null}
  </View>;
}
function useLocalMinute(label: 'Beginn' | 'Ende', local: string, original?: string | null, overnight?: string) {
  const [picked, setPicked] = useState<string>();
  const instants = zonedLocalCandidates(local);
  // A shift can cross the clock change even when its end reads earlier than its start.
  const choices = overnight && instants.length === 2 ? [...instants, overnight] : instants;
  const unchanged = original && toZonedMinuteInput(original) === local ? original : null;
  const originalMinute = unchanged && choices.find(instant =>
    Math.floor(Date.parse(instant) / 60000) === Math.floor(Date.parse(unchanged) / 60000));
  const selected = choices.length === 1 ? choices[0]
    : picked && choices.includes(picked) ? picked : originalMinute;
  const value = selected === originalMinute ? unchanged : selected ?? null;
  const labels = ['erste Stunde', 'zweite Stunde', 'am Folgetag'];
  return {
    value, repeated: choices.length > 1,
    reset: () => setPicked(undefined),
    field: (disabled: boolean) => choices.length > 1 ? <View style={{gap: 8}}>
      <Text>Diese Uhrzeit gibt es zweimal. Welche meinst du?</Text>
      {choices.map((instant, index) => <ActionButton key={instant} title={label + ' · ' + labels[index]}
        accessibilityState={{selected: selected === instant}} tone={selected === instant ? 'primary' : 'secondary'}
        disabled={disabled} onPress={() => setPicked(instant)} />)}
    </View> : null,
  };
}

function TimeEditForm({kind,day,record:initialRecord,currentMonth,personMembershipId,onSaved,onClose,personName}:{personName?:string;kind:Exclude<TimeEditKind,'void'>;day?:string;record?:SafeOwnTimeRecord;currentMonth:string;personMembershipId?:string;onSaved:()=>Promise<void>;onClose:()=>void}) {
  // An open editor must send the revision that supplied its initial field values.
  const [record]=useState(initialRecord);
  const form = useRequiredForm();
  const context=useContext(TimeEditingContext)!;
  const [target,setTarget]=useState<SafeWorkTarget|null>(null);
  function selectTarget(next: SafeWorkTarget) {
    Keyboard.dismiss();
    setTarget(previous => kind === 'correct' && previous && targetKey(previous) === targetKey(next) ? null : next);
  }
  const targetMembershipId=personMembershipId??context.membershipId;
  const own=targetMembershipId===context.membershipId;
  const [choice, setChoice] = useState<WorkMode>();
  const workMode = context.workModeEnabled ? choice : undefined;
  const changingMode = kind === 'correct' && workMode !== undefined && workMode !== record?.details?.workMode;
  const chooseTarget=kind==='backfill' || (kind==='correct' && own);
  const managedBackfill=kind==='backfill' && context.role!=='employee' && targetMembershipId!==context.membershipId;
  const page=useSearchPages((search,cursor)=>managedBackfill
    ?context.capability.querySearch?.('backfill_targets',{targetMembershipId,search,cursor})??Promise.resolve({status:'unavailable'} as const)
    :context.capability.querySearch?.('work_targets',{search,cursor})??Promise.resolve({status:'unavailable'} as const),
    value=>value.targets,target=>`${target.targetType}:${target.targetId}`,[context.capability,targetMembershipId,managedBackfill],chooseTarget);
  const assigned=useAssignedTargets(context.capability,managedBackfill?targetMembershipId:null,page.state.search,[context.membershipId,context.role],chooseTarget);
  const favorites=page.state.search===null?assigned.state.items:[];
  const targets=combineTargets(page.state.items,favorites);
  useEffect(()=>{
    if (kind==='backfill' && page.state.status==='ready' && !page.state.busy && !page.state.failed && !assigned.state.busy
      && target && !targets.some(t=>targetKey(t)===targetKey(target))) setTarget(null);
  },[kind,page.state,assigned.state.busy,target,targets]);

  const [originalEnd]=useState(()=>kind==='stop'?new Date().toISOString():record?.stoppedAt);
  const [date,setDate]=useState(record?toZonedMinuteInput(record.startedAt).slice(0,10):day??'');
  const [lastValidDate,setLastValidDate]=useState(date);
  function changeDate(value: string) {
    setDate(value);
    beginning.reset();
    if (kind === 'backfill') finish.reset();
    if (parseZonedLocalTimestamp(`${value}T12:00`)) setLastValidDate(value);
  }
  const enteredAccess=changeAccess(context,personMembershipId,lastValidDate,currentMonth);
  const originalOlder=kind==='correct' && record && businessDay(record.startedAt).slice(0,7)!==currentMonth;
  const [serverReason,setServerReason]=useState<'required'|'rejected'|null>(null);
  const serverRequiresReason=serverReason!==null;
  const reasonRequired=serverRequiresReason || (own ? (kind==='correct' || kind==='backfill') && (enteredAccess==='older_self' || !!originalOlder)
    : changingMode || context.role==='standortleitung');
  const [endDate,setEndDate]=useState(()=>originalEnd?toZonedMinuteInput(originalEnd).slice(0,10):day??'');
  const [start,setStart]=useState(record?toZonedMinuteInput(record.startedAt).slice(11):'08:00');
  const [end,setEnd]=useState(()=>originalEnd?toZonedMinuteInput(originalEnd).slice(11):'17:00');
  const [comment,setComment]=useState(kind==='comment'?record?.details?.comment??'':'');
  const [reason,setReason]=useState('');
  const [notice,setNotice]=useState<Notice|null>(null);
  const [saving,setSaving]=useState(false);
  const [archivePending,setArchivePending]=useState(false);
  const mounted=useRef(true);
  const member=useRef(context.membershipId);member.current=context.membershipId;
  useSubviewBack(()=>{if(!saving&&!archivePending)onClose();},2);
  const pendingInput=useRef<Record<string,unknown>|null>(null);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  const dateValue=parseZonedLocalTimestamp(`${date}T12:00`);
  const monthError=dateValue && enteredAccess==='read_only' ? timeEditMessages.outside_window : null;
  const endDateValue=parseZonedLocalTimestamp(`${endDate}T12:00`);
  const beginning = useLocalMinute('Beginn', `${date}T${start}`, record?.startedAt);
  const overnight = kind === 'backfill' && dateValue && end <= start;
  const nextDay = overnight ? shiftDay(date, 1) : null;
  const sameRepeatedHour = nextDay && beginning.repeated && start.slice(0,2) === end.slice(0,2);
  const until = kind !== 'backfill' ? endDate : sameRepeatedHour ? date : nextDay ?? date;
  const finish = useLocalMinute('Ende', `${until}T${end}`, originalEnd,
    sameRepeatedHour ? parseZonedLocalTimestamp(`${nextDay}T${end}`) ?? undefined : undefined);
  const startedAt = beginning.value, stoppedAt = finish.value;
  const intervalError = startedAt && stoppedAt && (kind === 'correct' || (kind === 'backfill' && finish.repeated))
    ? timeIntervalError(startedAt, stoppedAt) : null;
  const timeError = 'Bitte Datum und Uhrzeit in deutscher Ortszeit prüfen (Zeitumstellung).';
  const chooseHour = 'Zeitumstellung. Bitte wähle die Stunde.';
  const save=async()=>{
    if(saving) return;
    if(serverReason==='rejected') setServerReason('required');
    if(!form.validate() || kind === 'backfill' && context.workModeEnabled && !workMode) return;
    if(!context.online) {setNotice({ kind: 'error', text: timeEditMessages.offline });return;}
    const input:Record<string,unknown>={};
    if(kind==='comment') {input.timeRecordId=record!.timeRecordId;input.comment=comment;}
    else if(kind==='stop') {
      if(!stoppedAt) {setNotice({ kind: 'error', text: timeError });return;}
      if((reasonRequired && !hasVisibleText(reason)) || Array.from(reason).length>500) {setNotice({ kind: 'error', text: 'Bitte gib einen Grund mit 1 bis 500 Zeichen ein.' });return;}
      Object.assign(input,{targetMembershipId,timeRecordId:record!.timeRecordId,expectedRowVersion:record!.details!.baseRowVersion,stoppedAt,reason:own?null:reason});
    }
    else {
      if(!startedAt || !stoppedAt) {setNotice({ kind: 'error', text: timeError });return;}
      Object.assign(input,{startedAt,stoppedAt,reason:own && !reasonRequired ? null : reason});
      if (workMode && (kind === 'backfill' || changingMode)) input.workMode = workMode;
      if(kind==='backfill') {
        if(page.state.busy || page.state.failed || !target || !targets.some(t=>t.targetType===target.targetType && t.targetId===target.targetId)) {setNotice({ kind: 'error', text: 'Wähle einen Kunden oder ein Projekt.' });return;}
        Object.assign(input,{targetMembershipId,targetType:target.targetType,targetId:target.targetId,comment:own&&comment.trim()?comment:null});
      } else {
        Object.assign(input,{timeRecordId:record!.timeRecordId,expectedBaseRowVersion:record!.details!.baseRowVersion,expectedRevisionNumber:record!.details!.effectiveRevisionNumber});
        if(target) Object.assign(input,{targetType:target.targetType,targetId:target.targetId});
      }
    }
    setSaving(true);
    try {
      const stableInput=pendingInput.current??input;
      const owner=context.membershipId;
      const isCurrent=()=>mounted.current && member.current===owner;
      const initial=await context.capability.save(kind,stableInput);
      const result=kind==='stop'?await awaitAdministrationStopArchive(initial,()=>context.capability.save(kind,stableInput),isCurrent,()=>{
        if(isCurrent()) {pendingInput.current=stableInput;setArchivePending(true);setNotice({ kind: 'info', text: ADMINISTRATION_ARCHIVE_PENDING });}
      }):initial;
      if(!isCurrent()) return;
      if(result.status==='reason_required' && (kind==='correct' || kind==='backfill')) {
        setServerReason(hasVisibleText(reason) ? 'rejected' : 'required');
        setNotice(null);
        return;
      }
      if(kind==='stop' && result.status==='committed') {
        if(!isAdministrationStopResult(result) || !result.offsiteArchived) {setNotice({ kind: 'info', text: ADMINISTRATION_ARCHIVE_TIMEOUT });return;}
      }
      setNotice({ kind: result.status === 'committed' ? 'success' : result.status === 'busy' ? 'info' : 'error', text: kind==='stop' && isAdministrationStopResult(result)?administrationStopMessage(result,true):timeEditMessages[result.status] });
      if(result.status==='committed') {onClose();await onSaved();}
    } finally {if(mounted.current) setSaving(false);}
  };
  const field=(label:string,value:string,set:(s:string)=>void,multiline=false,invalidTime=false,extraError:string|null=null,optional=false)=><View style={{gap:4}}><Text>{label}</Text><RequiredTextField form={form} error={extraError ?? (optional ? (Array.from(value).length>500 ? "Bitte höchstens 500 Zeichen eingeben." : null) : label.includes("optional") ? (value && !hasVisibleText(value) ? "Bitte einen Kommentar eingeben." : null) : !hasVisibleText(value) ? `Bitte ${label} eingeben.` : multiline && Array.from(value).length>500 ? "Bitte höchstens 500 Zeichen eingeben." : invalidTime ? timeError : null)} accessibilityLabel={label} value={value} onChangeText={set} multiline={multiline} editable={!saving&&!archivePending} /></View>;
  return <View style={{gap:12}}>
    {kind==='stop' && record ? <Text>{personName ? `${personName} · ` : ''}{record.targetDisplayName} · {formatZonedDateTime(record.startedAt)} – läuft</Text> : null}
    {chooseTarget?<RequiredField form={form} error={kind==='backfill' && (!target || !targets.some(t=>t.targetType===target.targetType && t.targetId===target.targetId)) ? "Bitte einen Kunden oder ein Projekt wählen." : null}><Text accessibilityRole="header">Kunde oder Projekt</Text>
      <SearchField value={page.input} onChange={page.setSearch}/>
      {!favorites.length||page.state.failed||page.state.busy?<SearchStatus state={page.state} onRetry={page.pager.retry} onClear={()=>page.setSearch('')}/>:null}
      {page.state.search===null&&assigned.state.failed?<SearchStatus state={assigned.state} onRetry={assigned.pager.retry}/>:null}
      {favorites.length?<View><Text accessibilityRole="header">{managedBackfill?'Zugeordnete Kunden und Projekte':'Meine Kunden und Projekte'}</Text>
        {favorites.map(t=><ActionButton key={targetKey(t)} title={t.displayName} accessibilityState={{selected:target!==null&&targetKey(target)===targetKey(t)}} disabled={saving||assigned.state.busy||assigned.state.failed} onPress={()=>selectTarget(t)}/>)}
        {assigned.state.nextCursor?<ActionButton title="Weitere zugeordnete laden" disabled={assigned.state.busy||saving} onPress={()=>assigned.pager.loadMore()}/>:null}
        <Text>Weitere Kunden und Projekte über die Suche</Text>
      </View>:null}
      {!favorites.length?<><Text accessibilityRole="header">{page.state.search?'Treffer':'Alle Kunden und Projekte'}</Text>
      {(['customer','project','general_work'] as const).map(type=>{
        const group=page.state.items.filter(t=>t.targetType===type);
        return group.length?<View key={type} accessibilityRole="list"><Text accessibilityRole="header">{type==='customer'?'Kunden':type==='project'?'Projekte':'Allgemeine Arbeitszeit'}</Text>{group.map(t=><ActionButton key={`${t.targetType}/${t.targetId}`} title={`${target?.targetType===t.targetType&&target.targetId===t.targetId?'✓ ':''}${targetLabel(t,page.state.search)}`} tone="quiet" disabled={saving||page.state.busy||page.state.failed} onPress={()=>selectTarget(t)}/>)}</View>:null;
      })}
      {page.state.nextCursor?<ActionButton title="Weitere laden" disabled={page.state.busy} onPress={()=>page.pager.loadMore()}/>:null}
      </>:null}
      </RequiredField>:null}
    {kind==='correct' && own ? <Text>{target?.displayName??record?.targetDisplayName}</Text> : null}
    {kind==='backfill'?field('Datum (JJJJ-MM-TT)',date,changeDate,false,!dateValue,monthError):null}
    {kind!=='comment'?<>{kind==='correct'?field('Beginn am (JJJJ-MM-TT)',date,changeDate,false,!dateValue,monthError):null}
      {kind!=='stop'?<>
        <ClockInput form={form} label="Beginn" value={start} onChange={value => { beginning.reset(); setStart(value); }}
          disabled={saving||archivePending} error={dateValue&&!startedAt ? beginning.repeated ? chooseHour : timeError : null}/>
        {beginning.field(saving||archivePending)}
      </>:null}
      {kind!=='backfill'?field('Ende am (JJJJ-MM-TT)',endDate,value => { finish.reset(); setEndDate(value); },false,!endDateValue):null}
      <ClockInput form={form} label="Ende" value={end} onChange={value => { finish.reset(); setEnd(value); }} disabled={saving||archivePending}
        error={intervalError??((kind==='backfill'?dateValue:endDateValue)&&!stoppedAt ? finish.repeated ? chooseHour : timeError : null)}/>
      {finish.field(saving||archivePending)}
      <Text>Deutsche Ortszeit{kind!=='backfill' ? '' : sameRepeatedHour ? ' · Pausen bitte als Lücke zwischen zwei Einträgen lassen.'
        : ' · Liegt „bis“ vor oder gleich „von“, endet die Zeit am nächsten Tag. Pausen bitte als Lücke zwischen zwei Einträgen lassen.'}</Text></>:null}
    {context.workModeEnabled && (kind === 'correct' || kind === 'backfill') ?
      <WorkModeField value={choice ?? (kind === 'correct' ? record?.details?.workMode ?? undefined : undefined)}
        onChange={setChoice} disabled={saving}/> : null}
    {kind==='comment'||(kind==='backfill'&&own)?<>
      {field(kind==='comment'?'Kommentar':'Kommentar (optional)',comment,setComment,true)}
      <Text>Dein Büro sieht diesen Kommentar. Er steht auch in der Datei mit den Einzelzeiten.</Text>
    </>:null}
    {kind!=='comment'&&(!own || reasonRequired)?field(reasonRequired?'Grund der Änderung (Pflicht)':'Grund (freiwillig)',reason,setReason,true,false,
      serverRequiresReason && !hasVisibleText(reason) ? timeEditMessages.reason_required : null,!reasonRequired):null}
    {serverReason==='rejected'?<Text accessibilityRole="alert">{kind==='backfill'
      ? 'Dieser Grund reicht nicht. Bitte beschreibe kurz, warum du die Zeit nachträgst.'
      : 'Dieser Grund reicht nicht. Bitte beschreibe kurz, warum du die Zeit änderst.'}</Text>:null}
    {notice?<Text accessibilityRole={notice.kind==='error'?'alert':'text'}>{notice.text}</Text>:null}
    {!context.online?<Text>Nur online möglich. Deine Eingaben bleiben erhalten.</Text>:null}
    <ActionButton title={saving?(archivePending?ADMINISTRATION_ARCHIVE_PENDING:'Wird gespeichert …'):archivePending?'Erneut prüfen':kind==='stop'?'Zeit beenden':'Speichern'} loading={saving} disabled={saving || !context.online || Boolean(context.workModeEnabled && kind === 'backfill' && !workMode)} onPress={()=>{void save();}} />
    <ActionButton title="Abbrechen" tone="quiet" disabled={saving} onPress={onClose} />
  </View>;
}
