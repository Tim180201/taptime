import type {WorkMode} from '@taptime/core';
import {WorkModeField,workModeLabel} from '../WorkModeField';
import { useReviewDays } from '../reviewDays';
import { reviewsWithEarlierCase } from '../reviewOrder';
import { useArchiveStatus } from '../archiveStatus';
import {MissingNameNotice, MissingNameLink} from './MissingName';
import type {AdminRoute} from '../navigation';
import {SelfTimeChanges} from './SelfTimeChanges';
import {MonthSwitch} from '../MonthSwitch';
import {monthRange, selectedMonth} from '../navigation';
import {TimeFields,resolveTimeFields,advanceTimeField} from '../TimeFields';
import { RequiredForm } from '../RequiredForm';
import { isTimeReviewRole, isKnownTimeReviewReason } from '@taptime/time-review-contract';
import {
	useEffect,
	useRef,
	useState,
	type MouseEvent as ReactMouseEvent
} from 'react';
import type {
	AdminWebCapability,
	SafeReviewItem
} from '../contracts';
import {
	formatZonedDateTime,
	toZonedMinuteInput,
} from '../timeZone';
import { Confirmation,DataTable,Pill,SectionBoundary } from '../ui';
import { resolutionLabel,returnFocus,reviewReasonLabel,useIntentFocusReturn } from '../viewHelpers';
import {PageHeader} from '../PageHeader';
type ReadyState = Extract<ReturnType<AdminWebCapability['getState']>, { status: 'ready' }>;
export default function ReviewsView({state,administration,navigate,route}: {readonly route?:AdminRoute;readonly state:ReadyState;readonly administration:AdminWebCapability;readonly navigate?:(route:AdminRoute)=>void}) {
  const openCount=state.reviewItems.filter(item=>item.recovery?.state!=='completeness_unconfirmed').length;
  const archive=useArchiveStatus(administration,state.reviewItems.map(item=>item.employeeMembershipId),state.reviewItems.flatMap(item=>item.targetId && (item.targetType==='customer'||item.targetType==='project')?[{targetType:item.targetType,targetId:item.targetId}]:[]));
  const retry=useRef<HTMLButtonElement>(null);
  const [selectedCase,setSelectedCase]=useState<string|null>(state.adjudicationIntent?.reviewItem.reviewItemId??null);
  const days=useReviewDays(state,administration);

  // Keep the full list and its predecessor rules. Find the first matching
  // open case even when the month link points beyond the first page.
  const target=route?.reviewTarget;
  const focused=useRef<string|null>(null);
  const requested=useRef<string|null>(null);
  useEffect(()=>{
    if (!target || !route?.month) {focused.current=null;requested.current=null;return;}
    if (state.sections.reviewItems.status!=='ready' || state.timeReviewBusy || state.adjudicationIntent) return;
    const match=state.reviewItems.find(item=>item.employeeMembershipId===target.membershipId
      && (item.source==='restore_recovery')===(target.kind==='recovery')
      && item.recovery?.state!=='completeness_unconfirmed'
      && toZonedMinuteInput(item.occurredAt).slice(0,7)===route.month);
    if (match) {
      if (focused.current!==match.reviewItemId) {
        focused.current=match.reviewItemId;
        document.getElementById('review-'+match.reviewItemId)?.focus();
      }
    } else if (state.reviewItemsNextCursor && requested.current!==state.reviewItemsNextCursor) {
      requested.current=state.reviewItemsNextCursor;
      void administration.loadMoreReviewItems();
    }
  },[administration,target,route?.month,state.reviewItems,state.reviewItemsNextCursor,
    state.sections.reviewItems.status,state.timeReviewBusy,state.adjudicationIntent]);

  const focusFallback=useRef<HTMLElement>(null);
  const lastIntent=useRef(state.adjudicationIntent?.reviewItem.reviewItemId ?? null);
  useEffect(()=>{
    if(state.adjudicationIntent !== null) {lastIntent.current=state.adjudicationIntent.reviewItem.reviewItemId;return;}
    if(lastIntent.current === null || state.sections.reviewItems.status === 'loading') return;
    if(state.sections.reviewItems.status === 'unavailable' || !state.reviewItems.some(item=>item.reviewItemId === lastIntent.current)) {
      (retry.current ?? focusFallback.current)?.focus();
    }
    lastIntent.current=null;
  },[state.adjudicationIntent,state.sections.reviewItems.status,state.reviewItems]);
  if (!isTimeReviewRole(state.role)) return null;
  const blockedCases = reviewsWithEarlierCase(state.reviewItems);
  return <><PageHeader organization={state.projection.organization.name} title="Zeiten prüfen"
    subtitle={`${openCount===0&&state.reviewItemsNextCursor?'Weitere Fälle vorhanden':`${state.reviewItemsNextCursor?'Mindestens ':''}${openCount} ${openCount===1?'offener Fall':'offene Fälle'}`}${state.reviewItems.length>openCount?` · ${state.reviewItems.length-openCount} mit unbestätigter Vollständigkeit`:''}`}
    onRefresh={()=>void administration.refresh()}/><section ref={focusFallback} tabIndex={-1} aria-label="Ungeklärte Erfassungen"><SectionBoundary state={state.sections.reviewItems} retryButtonRef={retry} onRetry={()=>void administration.retrySection('reviewItems')}>
      {state.reviewItems.some(item => !item.employeeDisplayName.trim()) ? <MissingNameNotice /> : null}
      {archive.notice}
      <ul className="review-list">{state.reviewItems.map(item=><ReviewDecisionRow key={item.reviewItemId}
        hasEarlierCase={blockedCases.has(item.reviewItemId)}
        archive={archive} navigate={navigate} item={item} state={state} administration={administration} selected={selectedCase===item.reviewItemId}
        setOpen={open=>setSelectedCase(open?item.reviewItemId:null)} day={days.day(item)}
        retryDay={()=>days.retry(item.reviewItemId)}/>)}</ul>
      {state.reviewItems.length === 0 && state.reviewItemsNextCursor === null ? <p className="empty">Keine ungeklärten Erfassungen.</p> : null}
      {state.reviewItemsNextCursor === null ? null : <button className="secondary" onClick={()=>void administration.loadMoreReviewItems()}>Weitere Erfassungen laden</button>}
  </SectionBoundary></section>{administration.loadSelfTimeChanges &&
    <SelfTimeChanges key={[state.projection.organization.id,state.membershipId,state.role,state.selectedLocation?.id,state.sections.reviewItems.status].join('/')} administration={administration}/>}</>;
}
function ReviewDecisionRow({archive,item,state,administration,day,selected,setOpen,retryDay,navigate,hasEarlierCase}: {readonly archive:ReturnType<typeof useArchiveStatus>;readonly navigate?:(route:AdminRoute)=>void;readonly item:SafeReviewItem;readonly state:ReadyState;readonly administration:AdminWebCapability;readonly hasEarlierCase:boolean;
  readonly day:ReadyState['reviewDay'];readonly selected:boolean;readonly setOpen:(open:boolean)=>void;readonly retryDay:()=>void}) {
  const recovery=item.recovery;
  const open = selected && !hasEarlierCase;
  const decisionsDisabled = hasEarlierCase || state.timeReviewBusy || state.adjudicationIntent !== null;
  const [workMode,setWorkMode]=useState<WorkMode|''>('');
  const closed=recovery?.state==='completeness_unconfirmed';
  const noteOnly=item.source!=='restore_recovery' && (item.source==='offline_skip' || item.targetType==='break');
  const canCreate=!noteOnly && (item.source!=='restore_recovery' || item.targetType!=='break' && !!item.targetId);
  const [resolution,setResolution]=useState<'no_time_record_change'|'adjust_existing_time_record'|'create_recovered_time_record'|'completeness_unconfirmed'>('no_time_record_change');
  const [month,setMonth]=useState(selectedMonth(toZonedMinuteInput(item.occurredAt).slice(0,7),'pruefungen'));
  const selection=state.reviewCorrectionRecords?.reviewItemId===item.reviewItemId ? state.reviewCorrectionRecords : undefined;
  const records=selection?.records ?? [];
  const loadRecords=(nextMonth=month,append=false)=>void administration.loadReviewCorrectionRecords?.(item.reviewItemId,nextMonth,append);
  const changeResolution=(next:typeof resolution)=>{
    setWorkMode('');setResolution(next);setRecordId('');setDate('');setStartedAt('');setStoppedAt('');setOriginalStart(null);setOriginalStop(null);
    if(next==='create_recovered_time_record' && recovery) {setDate(toZonedMinuteInput(item.occurredAt).slice(0,10));setStartedAt(toZonedMinuteInput(item.occurredAt).slice(11));}
    if(next==='adjust_existing_time_record') loadRecords();
  };
  const [recordId,setRecordId]=useState('');
  const [date,setDate]=useState('');
  const [startedAt,setStartedAt]=useState('');
  const [stoppedAt,setStoppedAt]=useState('');
  const [reason,setReason]=useState('');
  const [originalStart,setOriginalStart]=useState<string|null>(null);
  const [originalStop,setOriginalStop]=useState<string|null>(null);
  const [timeError,setTimeError]=useState<string|null>(null);
  const prepareButton=useRef<HTMLButtonElement>(null);
  const rowTrigger=useRef<HTMLButtonElement>(null);
  const reasonInput=useRef<HTMLTextAreaElement>(null);
  useIntentFocusReturn(state.adjudicationIntent?.reviewItem.reviewItemId === item.reviewItemId,prepareButton,rowTrigger);
  useEffect(()=>{ if(open) reasonInput.current?.focus(); },[open]);
  const format=formatZonedDateTime;
  const formatExact=formatZonedDateTime;
  const choose=(event:ReactMouseEvent<HTMLButtonElement>,next:typeof resolution)=>{
    rowTrigger.current=event.currentTarget;changeResolution(next);setOpen(true);
  };
  return <li className="review-case" id={`review-${item.reviewItemId}`} tabIndex={-1}><div className="review-case-heading"><div>
    <h2>{item.employeeDisplayName.trim() || <MissingNameLink membershipId={item.employeeMembershipId} locationId={state.selectedLocation?.id ?? null} month={toZonedMinuteInput(item.occurredAt).slice(0,7)} navigate={navigate}/>} {archive.person(item.employeeMembershipId)?<Pill>ehemalig</Pill>:null} · {item.targetDisplayName} {archive.target(item.targetType,item.targetId)?<Pill>gelöscht</Pill>:null}</h2>
    <h3>Was ist passiert</h3>
    <p className="review-reason">{reviewReasonLabel(item.reviewReason,item)}</p>
    {recovery ? <section aria-label="Angaben des Geräts">
      <p><strong>{item.targetType==='break'?'Pause erfasst':'Arbeitszeit erfasst'}</strong> · {format(item.occurredAt)} · {item.targetDisplayName}</p>
      <p>Angaben des Geräts, durch diese Prüfung noch nicht bestätigt.</p>
      <p>Gerät {recovery.deviceId.slice(0,12)} · Erfassung Nr. {item.deviceSequence} · laut Gerät: {recovery.localState==='confirmed'?'war bestätigt':'war noch offen'}</p>
      {item.restoreReference ? <p>Wiederherstellung am {format(item.restoreReference.activatedAt)}</p> : null}
      <p>{recovery.serverContext ? `Laut Server bestand zur Erfassungszeit eine Arbeitszeit seit ${format(recovery.serverContext.startedAt)} für ${recovery.serverContext.targetDisplayName}.` : 'Laut Server bestand zur Erfassungszeit keine laufende Arbeitszeit.'}</p>
      {closed ? <><Pill>Vollständigkeit unbestätigt</Pill><p>Dieser Fall ist geklärt. Weitere Geräte der Person können noch Erfassungen haben.</p>
        <p>Abgeschlossen am {format(recovery.closedAt!)}.</p><p className="verbatim-reason">{recovery.closureReason}</p></> : null}
    </section> : null}
    {!recovery && !isKnownTimeReviewReason(item.reviewReason)?<p className="review-support">Für Rückfragen: {item.reviewReason}</p>:null}
    {closed ? null : <section aria-label={`Tageszeiten von ${item.employeeDisplayName}`}>
      <h3>Was heute dort steht</h3>
      {day?.status==='ready' ? <>
        {day.value.records.length===0 && !day.value.activeRecord ? <p>Keine Arbeitszeiten an diesem Tag.</p> : <DataTable label={`Tageszeiten von ${item.employeeDisplayName}`} headers={['Von–Bis','Kunde oder Projekt']}>
          {[...day.value.records,...(day.value.activeRecord ? [day.value.activeRecord] : [])].map(record=><tr key={record.timeRecordId}>
            <td>{format(record.startedAt)} – {record.stoppedAt ? format(record.stoppedAt) : 'Zeit läuft'}</td><td>{record.targetDisplayName}{record.workMode !== undefined ? <p>{workModeLabel(record.workMode)}</p> : null}</td>
          </tr>)}
        </DataTable>}
      </> : !day || day.status==='loading' ? <p role="status">Tageszeiten werden geladen …</p> : <>
        {day?.status==='unavailable' ? <p role="alert">{day.message}</p> : null}
        <button className="secondary" disabled={state.timeReviewBusy || state.adjudicationIntent!==null} onClick={retryDay}>Tageszeiten erneut laden</button>
      </>}
    </section>}
    {item.source==='offline_skip' ? <p className="supporting">Fehlende Zeit über „Zeit hinzufügen“ bei der Person ergänzen, danach diesen Fall mit Notiz schließen.</p> : null}
  </div>{closed ? null : <div className="entity-actions">
    {!canCreate ? null : <button className={open&&resolution==='create_recovered_time_record'?'primary-action':'secondary'} aria-pressed={open&&resolution==='create_recovered_time_record'} disabled={decisionsDisabled} onClick={event=>choose(event,'create_recovered_time_record')}>{recovery?'Zeit nachtragen':'Ende nachtragen'}</button>}
    {noteOnly ? null : <button className={open&&resolution==='adjust_existing_time_record'?'primary-action':'secondary'} aria-pressed={open&&resolution==='adjust_existing_time_record'} disabled={decisionsDisabled} onClick={event=>choose(event,'adjust_existing_time_record')}>Zeit ändern</button>}
    <button className={open&&resolution==='no_time_record_change'?'primary-action':'secondary'} aria-pressed={open&&resolution==='no_time_record_change'} disabled={decisionsDisabled} onClick={event=>choose(event,'no_time_record_change')}>{recovery?'Keine Änderung':'So lassen'}</button>
    {recovery ? <button className="secondary" aria-pressed={open&&resolution==='completeness_unconfirmed'} disabled={decisionsDisabled} onClick={event=>choose(event,'completeness_unconfirmed')}>Vollständigkeit unbestätigt</button> : null}
  </div>}</div>
  {hasEarlierCase && <p className="supporting">Erst den älteren Fall dieser Person entscheiden. Er steht weiter oben.</p>}
  {open && !closed ? <div className="row-decision">
    <p className="supporting">{resolutionLabel(resolution)}. Bitte begründen Sie Ihre Entscheidung.</p>
    {resolution==='completeness_unconfirmed' ? <p>Sie klären diesen Fall, ohne Arbeitszeiten zu ändern. Weitere Geräte der Person können noch Erfassungen haben.</p> : null}
    {day?.status!=='ready' && resolution==='no_time_record_change' ? <p role="note">Die Tageszeiten fehlen. Sie schließen den Fall mit Ihrer Notiz, ohne Arbeitszeiten zu ändern.</p> : null}
      <RequiredForm className="form-grid" onKeyDown={advanceTimeField} onSubmit={(event) => {
        event.preventDefault();
        let canonicalStart: string | null = null;
        let canonicalStop: string | null = null;
        if (resolution !== 'no_time_record_change' && resolution !== 'completeness_unconfirmed') {
          if (day?.status !== 'ready') return;
          ({startedAt:canonicalStart,stoppedAt:canonicalStop}=resolveTimeFields({date,start:startedAt,end:stoppedAt,originalStart:resolution==='adjust_existing_time_record'?originalStart:null,originalEnd:resolution==='adjust_existing_time_record'?originalStop:null}));
          if (canonicalStart === null || canonicalStop === null) {
            setTimeError('Die Uhrzeit ist wegen der Zeitumstellung ungültig oder nicht eindeutig. Ihre Eingaben bleiben erhalten; prüfen Sie Beginn und Ende.');
            return;
          }
        }
        setTimeError(null);
        administration.prepareAdjudication(
          item.reviewItemId,
          resolution,
          resolution === 'adjust_existing_time_record' ? recordId : null,
          canonicalStart,
          canonicalStop,
          reason, ...(recovery && state.workModeEnabled && workMode ? [workMode] as const : []),
        );
      }}>
        {state.workModeEnabled && recovery && (resolution==='create_recovered_time_record'||resolution==='adjust_existing_time_record')
          ? <WorkModeField required={resolution==='create_recovered_time_record'} value={workMode} onChange={setWorkMode}/> : null}
        {resolution === 'adjust_existing_time_record' ? <>
          <div><p>Monat der Arbeitszeit</p><MonthSwitch label="Monat der Arbeitszeit" value={month} {...monthRange()}
            disabled={state.timeReviewBusy || state.adjudicationIntent !== null}
            onChange={month=>{setMonth(month);setRecordId('');setDate('');setStartedAt('');setStoppedAt('');loadRecords(month);}}/></div>
          <p className="supporting">Arbeitszeiten von {item.employeeDisplayName}</p>
          {selection?.status==='loading' ? <p role="status">Arbeitszeiten werden geladen …</p> : null}
          {selection?.status==='unavailable' ? <div role="alert"><p>{selection.message}</p><button type="button" className="secondary" onClick={()=>loadRecords(month,selection.records.length>0)}>Erneut laden</button></div> : null}
          {selection?.status==='ready' && records.length===0 ? <p>Keine abgeschlossenen Arbeitszeiten in diesem Monat.</p> : null}
          <label>Bestehende Arbeitszeit
          <select required value={recordId}
            disabled={state.timeReviewBusy || state.adjudicationIntent !== null}
            onChange={(event) => {
              const id = event.target.value;
              const selected = records.find((record) => record.timeRecordId === id);
              setRecordId(id);
              setOriginalStart(selected?.startedAt??null);
              setOriginalStop(selected?.stoppedAt??null);
              setDate(selected === undefined ? '' : toZonedMinuteInput(selected.startedAt).slice(0,10));
              setStartedAt(selected === undefined ? '' : toZonedMinuteInput(selected.startedAt).slice(11));
              setStoppedAt(selected?.stoppedAt == null ? '' : toZonedMinuteInput(selected.stoppedAt).slice(11));
            }}>
            <option value="">Arbeitszeit auswählen</option>
            {records.map((record) =>
              <option key={record.timeRecordId} value={record.timeRecordId}>
                {record.employeeDisplayName} · {format(record.startedAt)}
              </option>)}
          </select>
        </label>
          {selection?.nextCursor ? <button type="button" className="secondary"
            disabled={selection.status==='loading' || state.timeReviewBusy || state.adjudicationIntent !== null}
            onClick={()=>loadRecords(month,true)}>Weitere Arbeitszeiten laden</button> : null}
        </> : null}
        {resolution === 'no_time_record_change' || resolution === 'completeness_unconfirmed' ? null : <>
          {timeError === null ? null : <p id={`review-time-error-${item.reviewItemId}`}
            className="field-error" role="alert">{timeError}</p>}
          <TimeFields date={date} start={startedAt} end={stoppedAt} originalStart={resolution==='adjust_existing_time_record'?originalStart:null} originalEnd={resolution==='adjust_existing_time_record'?originalStop:null}
            onDate={setDate} onStart={setStartedAt} onEnd={setStoppedAt} checkInterval
            disabled={state.timeReviewBusy || state.adjudicationIntent !== null}/>
        </>}
        <label className="full-field">Begründung
          <textarea ref={reasonInput} required maxLength={500} value={reason}
            disabled={state.timeReviewBusy || state.adjudicationIntent !== null}
            onChange={(event) => setReason(event.target.value)} />
        </label>
        <button ref={prepareButton} disabled={(resolution!=='no_time_record_change' && resolution!=='completeness_unconfirmed' && day?.status!=='ready') || state.timeReviewBusy || state.adjudicationIntent !== null}>
          Änderung prüfen
        </button>
      </RequiredForm>
      {state.adjudicationIntent?.reviewItem.reviewItemId !== item.reviewItemId ? null : <Confirmation
        warning={!!recovery}
        trigger={prepareButton.current}
        label="Entscheidung ausdrücklich bestätigen"
        title="Entscheidung speichern?"
        confirmLabel={state.adjudicationIntent.resolution==='no_time_record_change' || state.adjudicationIntent.resolution==='completeness_unconfirmed' ? 'Abschluss bestätigen' : 'Änderung bestätigen'}
        busyLabel="Wird protokolliert …"
        busy={state.timeReviewBusy}
        onConfirm={() => void administration.confirmAdjudication()}
        onCancel={() => {
          administration.cancelAdjudication();
          returnFocus(prepareButton, prepareButton);
        }}
      >
        <dl>
          <dt>Prüffall</dt><dd>{item.employeeDisplayName} · {format(state.adjudicationIntent.reviewItem.occurredAt)}</dd>
          <dt>Entscheidung</dt><dd>{resolutionLabel(state.adjudicationIntent.resolution)}</dd>
          {state.adjudicationIntent.timeRecord === null ? null : <>
            <dt>Vorher</dt><dd>{formatExact(state.adjudicationIntent.timeRecord.startedAt)} – {formatExact(state.adjudicationIntent.timeRecord.stoppedAt!)}</dd>
          </>}
          {state.adjudicationIntent.startedAt === null ? null : <>
            <dt>Nachher</dt><dd>{formatExact(state.adjudicationIntent.startedAt)} – {formatExact(state.adjudicationIntent.stoppedAt!)}</dd>
          </>}
          <dt>Begründung</dt><dd className="verbatim-reason">{state.adjudicationIntent.reason}</dd>
        </dl>
      </Confirmation>}

    <button className="quiet" disabled={state.timeReviewBusy} onClick={()=>{administration.cancelAdjudication();setOpen(false);rowTrigger.current?.focus();}}>Entscheidung schließen</button>
  </div> : null}</li>;
}
