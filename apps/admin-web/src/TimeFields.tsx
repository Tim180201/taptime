import {businessDay, formatZonedDateTime, isClockComplete, shiftDay, timeIntervalError, toZonedMinuteInput, zonedLocalCandidates} from '@taptime/core';
import { ClockInput } from './ClockInput';
import {useMemo, useState, type KeyboardEvent} from 'react';

export const overnightHint='Liegt „bis“ vor oder gleich „von“, endet die Zeit am nächsten Tag.';
type Values={date:string;start:string;end:string;originalStart?:string|null;originalEnd?:string|null;stopOnly?:boolean};

function minuteOptions({date,start,end,originalStart,originalEnd,stopOnly}: Values) {
  const starts = stopOnly ? [] : zonedLocalCandidates(`${date}T${start}`);
  const overnight = !stopOnly && starts.length > 0 && end <= start;
  // A shift can cross the clock change even when its end reads earlier than its start.
  const sameFold = overnight && starts.length === 2 && end.slice(0,2) === start.slice(0,2);
  const initialDate = stopOnly ? originalEnd : originalStart;
  const previous = originalEnd && initialDate && date === businessDay(initialDate) ? toZonedMinuteInput(originalEnd) : '';
  const endDate = sameFold ? date : previous && previous.slice(11) === end ? previous.slice(0,10)
    : overnight ? shiftDay(date,1) : date;
  const ends = zonedLocalCandidates(`${endDate}T${end}`);
  return {starts, ends: sameFold && ends.length === 2
    ? [...ends, ...zonedLocalCandidates(`${shiftDay(date,1)}T${end}`)] : ends};
}

function matchingMinute(choices:readonly string[], instant?:string|null) {
  if (!instant) return undefined;
  const minute = Math.floor(Date.parse(instant) / 60000);
  return choices.find(value => Math.floor(Date.parse(value) / 60000) === minute);
}

/** An unchanged minute retains the original seconds and offset. */
function resolveMinute(choices: readonly string[], picked?:string, original?:string|null) {
  const prior = matchingMinute(choices, original);
  const selected = choices.length === 1 ? choices[0] : picked && choices.includes(picked) ? picked : prior;
  return prior && selected === prior ? original! : selected ?? null;
}

export function resolveTimeFields(values:Values, options=minuteOptions(values), startChoice?:string, endChoice?:string) {
  return {
    startedAt: resolveMinute(options.starts, startChoice, values.originalStart),
    stoppedAt: resolveMinute(options.ends, endChoice, values.originalEnd),
  };
}

export function useTimeFields(values:Values) {
  const [startChoice,pickStart]=useState<string>();
  const [endChoice,pickEnd]=useState<string>();
  const {date,start,end,originalStart,originalEnd,stopOnly}=values;
  const times = useMemo(() => {
    const input={date,start,end,originalStart,originalEnd,stopOnly};
    const options=minuteOptions(input);
    return {...options,...resolveTimeFields(input,options,startChoice,endChoice)};
  }, [date,start,end,originalStart,originalEnd,stopOnly,startChoice,endChoice]);
  return {...values,...times,pickStart,pickEnd,reset:()=>{pickStart(undefined);pickEnd(undefined);}};
}

const hourLabels = ['Erste Stunde (Sommerzeit)', 'Zweite Stunde (Winterzeit)', 'Am Folgetag'];

/** Show the same distinction in the confirmation, including the previous time. */
export function formatReviewTime(instant:string) {
  const local = formatZonedDateTime(instant);
  const choices = zonedLocalCandidates(toZonedMinuteInput(instant));
  if (choices.length < 2) return local;
  const selected = matchingMinute(choices,instant);
  return `${local} · ${hourLabels[selected === choices[0] ? 0 : 1]}`;
}

function HourChoice({label,choices,value,pick,disabled}:{
  label:string;choices:readonly string[];value:string|null;pick:(value:string)=>void;disabled?:boolean
}) {
  if(choices.length<2) return null;
  const selected=matchingMinute(choices,value);
  return <label className="full-field">{label} bei der Zeitumstellung
    <select required disabled={disabled} value={selected??''} onChange={event=>pick(event.target.value)}>
      <option value="" disabled>Bitte Stunde wählen</option>
      {choices.map((instant,i)=><option key={instant} value={instant}>{hourLabels[i]}</option>)}
    </select>
  </label>;
}

/** Local to time forms: Enter advances single-line controls; textareas keep newlines. */
export function advanceTimeField(event:KeyboardEvent<HTMLFormElement>) {
  if(event.key!=='Enter' || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if(!(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) return;
  const fields=Array.from(event.currentTarget.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>('input:not(:disabled):not([type="hidden"]),select:not(:disabled),textarea:not(:disabled)'));
  const index=fields.indexOf(event.target);
  if(index<0) return;
  event.preventDefault();
  if(fields[index+1]) fields[index+1]!.focus();
  else event.currentTarget.requestSubmit();
}
export function TimeFields(props:ReturnType<typeof useTimeFields> & {onDate:(v:string)=>void;onStart:(v:string)=>void;onEnd:(v:string)=>void;disabled?:boolean;checkInterval?:boolean;minDate?:string;maxDate?:string}) {
  const {date,start,end,onDate,onStart,onEnd,disabled,stopOnly,checkInterval,startedAt,stoppedAt,starts,ends}=props;
  const error=(checkInterval || ends.length>1) && startedAt && stoppedAt ? timeIntervalError(startedAt,stoppedAt) : null;
  const endDay=useMemo(()=>stoppedAt && businessDay(stoppedAt),[stoppedAt]);
  return <div className="time-fields full-field">
    <label>Datum<input required type="date" min={props.minDate} max={props.maxDate} value={date} disabled={disabled} onChange={e=>{props.reset();onDate(e.target.value);}}/></label>
    {!stopOnly && <ClockInput label="Von" value={start} onChange={v=>{props.pickStart(undefined);onStart(v);}} disabled={disabled}
      error={date && starts.length===0 ? 'Bitte Beginn in deutscher Ortszeit prüfen (Zeitumstellung).' : undefined}/>}
    <ClockInput label="Bis" value={end} onChange={v=>{props.pickEnd(undefined);onEnd(v);}} disabled={disabled}
      error={error ?? (date && (stopOnly || isClockComplete(start)) && ends.length===0 ? 'Bitte Ende in deutscher Ortszeit prüfen (Zeitumstellung).' : undefined)}/>
    <HourChoice label="Beginn" choices={starts} value={startedAt} pick={props.pickStart} disabled={disabled}/>
    <HourChoice label="Ende" choices={ends} value={stoppedAt} pick={props.pickEnd} disabled={disabled}/>
    {!stopOnly && date && startedAt && endDay && endDay!==date ? <p className="supporting full-field">Endet am {endDay.split('-').reverse().join('.')}.</p>:null}
  </div>;
}
