// @vitest-environment jsdom
import axe from 'axe-core';
import { within } from '@testing-library/react';
import { act, createElement, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TimeEditingCoordinator, type TimeEditingCapability } from '../../src/timeEditing/TimeEditingCoordinator';
import type { SafeOwnTimeRecord } from '@taptime/mobile-work-contract';
vi.mock('../../src/design/LineIcon',()=>({LineIcon:()=>null}));
vi.mock('react-native',()=>({
  BackHandler:{addEventListener:()=>({remove(){}})},
  Modal:({children}:{children?:ReactNode})=>createElement('div',null,children),
  findNodeHandle:()=>null,
  View:({children,ref,style,focusable,onLayout}:{children?:ReactNode;onLayout?:(event:unknown)=>void;ref?:React.Ref<HTMLDivElement>;style?:unknown;focusable?:boolean})=>{useEffect(()=>{onLayout?.({nativeEvent:{layout:{height:844}}});},[]);return createElement('div',{ref,tabIndex:focusable?0:undefined,'data-style':JSON.stringify(style)},children);},
  ScrollView:({children,ref,style,focusable}:{children?:ReactNode;ref?:React.Ref<HTMLDivElement>;style?:unknown;focusable?:boolean})=>createElement('div',{ref,tabIndex:focusable?0:undefined,'data-style':JSON.stringify(style)},children),
  AccessibilityInfo: { isReduceMotionEnabled: async () => true, addEventListener: () => ({ remove() {} }) },
    Keyboard: { dismiss: vi.fn() }, StyleSheet:{create:(v:unknown)=>v},
}));
vi.mock('../../src/design/primitives',()=>({
  Card:({children}:{children?:ReactNode})=>createElement('div',null,children),
  AppText:({children,accessibilityRole,accessibilityLiveRegion}:{children?:ReactNode;accessibilityRole?:string;accessibilityLiveRegion?:string})=>createElement('span',{role:accessibilityRole,'aria-live':accessibilityLiveRegion},children),
  TextField:({ref,value,onChangeText,accessibilityLabel,editable}:{ref?:React.Ref<HTMLInputElement>;editable?:boolean;value:string;onChangeText:(s:string)=>void;accessibilityLabel:string})=>createElement('input',{ref,'aria-label':accessibilityLabel,value,disabled:editable===false,onChange:(e:React.ChangeEvent<HTMLInputElement>)=>onChangeText(e.target.value)}),
  ActionButton:({title,onPress,disabled}:{title:string;onPress:()=>void;disabled?:boolean})=>createElement('button',{onClick:onPress,disabled},title),
  TouchTarget:({children,onPress,accessibilityLabel}:{children?:ReactNode;onPress:()=>void;accessibilityLabel?:string})=>createElement('button',{onClick:onPress,'aria-label':accessibilityLabel},children),
}));
const {TimeCalendar}=await import('../../src/screens/TimeCalendar');
const {TimeEditingContext}=await import('../../src/timeEditing/TimeEditingControls');
const id='10000000-0000-4000-8000-000000000001';
const record:SafeOwnTimeRecord={timeRecordId:id,source:'recovered',targetType:'customer',targetDisplayName:'Kunde',status:'stopped',startedAt:'2026-09-21T08:00:00.000Z',stoppedAt:'2026-09-21T09:00:00.000Z',startedVia:null,stoppedVia:null,
  details:{origin:'backfilled',baseRowVersion:0,effectiveRevisionNumber:2,changed:true,comment:'Vorhanden',change:{at:'2026-09-21T10:00:00.000Z',reason:'Ende berichtigt',actor:'administration'},overlapsAnotherRecord:true}};
let root:Root,container:HTMLDivElement;
const save=vi.fn<TimeEditingCapability['save']>(async()=>({status:'committed' as const,timeRecordId:id,idempotentRetry:false}));
const refresh=vi.fn(async()=>{});
beforeEach(()=>{vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-09-24T12:00:00Z'));vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);container=document.createElement('div');document.body.appendChild(container);root=createRoot(container);save.mockClear();refresh.mockClear();});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.unstubAllGlobals();vi.restoreAllMocks();});
async function render(role:'employee'|'administrator'|'standortleitung',online=true,entry=record,targetMembershipId:string|null=role==='employee'?null:'10000000-0000-4000-8000-000000000002', scoped=true, windowEndedAt='2026-09-21T12:00:00.000Z', workModeEnabled=false) {
  const state={online,busy:false};
  const ownTargets = [
    {targetType:'customer', targetId:id, displayName:'Kunde'},
    {targetType:'project', targetId:id, displayName:'Projekt'},
  ] as const;
  await act(async()=>root.render(createElement(TimeEditingContext.Provider,{value:{role,workModeEnabled,membershipId:id,managementScope:scoped?{kind:'location',locationId:id,locationName:'Eins'}:null,targets:[{targetType:'customer',targetId:id,displayName:'Kunde'}],...state,capability:{querySearch:async(kind,request)=>({status:'ready' as const,value:{targets:'search' in request && request.search==='Ohne Treffer'?[]:kind==='backfill_targets'?[{targetType:'customer' as const,targetId:'20000000-0000-4000-8000-000000000002',displayName:'Zielperson C2'}]:ownTargets,nextCursor:null}}) as any,save,getState:()=>state,subscribe:()=>()=>{}}}},
    createElement(TimeCalendar,{value:{activeRecord:entry.status==='started'?entry:null,records:entry.status==='stopped'?[entry]:[],nextCursor:null,windowStartedAt:'2026-08-01T00:00:00.000Z',windowEndedAt},onRefresh:refresh,targetMembershipId:targetMembershipId??undefined}))));
}
function button(text:string) {return [...container.querySelectorAll('button')].find(b=>b.textContent===text);}
async function press(text:string) {expect(button(text),text).toBeDefined();await act(async()=>button(text)!.click());}
function inputFor(label: string) {
  return container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
}
function requiredGroup(label: string) {
  return label === 'Beginn' || label === 'Ende'
    ? inputFor(label + ', Stunden').parentElement!.parentElement!
    : inputFor(label).parentElement!;
}
async function fill(label:string,value:string) {
  if (label === 'Beginn' || label === 'Ende') {
    await fill(label + ', Stunden', value.slice(0, 2));
    await fill(label + ', Minuten', value.slice(3));
    return;
  }
  const input=container.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
  expect(input,label).toBeTruthy();
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});
}
it('shows durable provenance, correction reason, current comment and overlap; employee can save own comment',async()=>{
  await render('employee');
  for(const text of ['nachgetragen','Geändert','Ende berichtigt','Kommentar: Vorhanden','überschneidet sich']) expect(container.textContent).toContain(text);
  expect(button('Ändern')).toBeDefined();
  await press('Kommentar schreiben');await fill('Kommentar','Neue Fassung');await press('Speichern');
  expect(save).toHaveBeenCalledWith('comment',{timeRecordId:id,comment:'Neue Fassung'});expect(refresh).toHaveBeenCalled();
});
it.each(['administrator','standortleitung'] as const)('%s corrects a completed entry with reason and concurrency versions',async role=>{
  await render(role);expect(button('Kommentar schreiben')).toBeUndefined();await press('Ändern');await fill(role==='administrator'?'Grund (freiwillig)':'Grund der Änderung (Pflicht)','Prüfung');await press('Speichern');
  expect(save).toHaveBeenCalledWith('correct',expect.objectContaining({timeRecordId:id,expectedBaseRowVersion:0,expectedRevisionNumber:2,reason:'Prüfung'}));
});
it('running entries have the D-071 hint and no change action',async()=>{
  await render('administrator',true,{...record,status:'started',stoppedAt:null},id);
  expect(button('Ändern')).toBeUndefined();expect(container.textContent).toContain('Läuft noch — erst beenden, dann ändern');
});
it('location managers without a session scope have no management actions',async()=>{
  await render('standortleitung',true,record,'10000000-0000-4000-8000-000000000002',false);for(const text of ['Ändern','Zeit hinzufügen','Kommentar schreiben']) expect(button(text)).toBeUndefined();
  expect(container.textContent).toContain('überschneidet sich');
});
it('backfills with optional employee comment and preserves inputs after rejection; cancel closes',async()=>{
  await render('employee');await press('Zeit hinzufügen');await press('Kunde');await fill('Kommentar (optional)','Vergessen');
  save.mockResolvedValueOnce({status:'overlap'} as never);await press('Speichern');expect(container.textContent).toContain('überschneidet sich mit einem anderen');
  expect((container.querySelector('input[aria-label="Kommentar (optional)"]') as HTMLInputElement).value).toBe('Vergessen');
  await press('Speichern');expect(save).toHaveBeenLastCalledWith('backfill',expect.objectContaining({targetMembershipId:id,comment:'Vergessen',reason:null}));
  await press('Zeit hinzufügen');await press('Abbrechen');expect(button('Speichern')).toBeUndefined();
});
it('offline remains visibly disabled and sends nothing',async()=>{
  await render('employee',false);expect(button('Zeit hinzufügen')?.disabled).toBe(true);expect(button('Kommentar schreiben')?.disabled).toBe(true);
  expect(container.textContent).toContain('Nur online möglich');await press('Zeit hinzufügen');expect(save).not.toHaveBeenCalled();
});
it('invalid dates are shown as a field problem even for overnight time',async()=>{
  await render('employee');await press('Zeit hinzufügen');await press('Kunde');await fill('Datum (JJJJ-MM-TT)','falsch');await fill('Beginn','22:00');await fill('Ende','06:00');await press('Speichern');
  expect(container.textContent).toContain('Datum und Uhrzeit in deutscher Ortszeit');expect(save).not.toHaveBeenCalled();
});

it.each([['nfc','gescannt'],['manual','manuell'],['backfilled','nachgetragen'],['recovered','wiederhergestellt']] as const)('shows the explicit %s provenance as %s',async(origin,label)=>{
  await render('employee',true,{...record,details:{...record.details!,origin,changed:false,change:null,overlapsAnotherRecord:false}});
  expect(container.textContent).toContain(label);expect(container.textContent).not.toContain('überschneidet sich');
});
it.each(['administrator','standortleitung'] as const)('%s backfills for the selected person with a required reason and no employee comment',async role=>{
  await render(role);await press('Zeit hinzufügen');await press('Zielperson C2');await fill(role==='administrator'?'Grund (freiwillig)':'Grund der Änderung (Pflicht)','Tag ergänzt');await press('Speichern');
  expect(save).toHaveBeenCalledWith('backfill',expect.objectContaining({targetMembershipId:'10000000-0000-4000-8000-000000000002',reason:'Tag ergänzt',comment:null}));
  expect(container.querySelector('input[aria-label="Kommentar (optional)"]')).toBeNull();
});
it('a first self backfill remains visibly distinct from an administrative correction',async()=>{
  await render('employee',true,{...record,details:{...record.details!,changed:false,effectiveRevisionNumber:1,change:{at:'2026-09-21T10:00:00.000Z',reason:'Selbst nachgetragen',actor:'self'}}});
  expect(container.textContent).toContain('Nachgetragen');expect(container.textContent).toContain('· selbst');expect(container.textContent).not.toContain('Selbst nachgetragen');
});

it.each(['administrator','standortleitung'] as const)('%s can comment their own entry, never another person’s',async role=>{
  await render(role,true,record,id);
  await press('Kommentar schreiben');await fill('Kommentar','Eigene Notiz');await press('Speichern');
  expect(save).toHaveBeenCalledWith('comment',{timeRecordId:id,comment:'Eigene Notiz'});
  await render(role);expect(button('Kommentar schreiben')).toBeUndefined();
});


it.each(['administrator','standortleitung'] as const)('T-069 lets an %s stop another person online, preserves errors and reloads on success',async role=>{
  const active={...record,source:'canonical' as const,status:'started' as const,stoppedAt:null,details:{...record.details!,baseRowVersion:3}};
  await render(role,true,active);
  expect(container.textContent).not.toContain('Läuft noch — erst beenden');
  await press('Beenden');
  expect(container.querySelector('input[aria-label="Beginn, Stunden"]')).toBeNull();
  await fill('Ende am (JJJJ-MM-TT)','2026-09-21');await fill('Ende','14:00');
  if(role==='standortleitung'){await press('Zeit beenden');expect(save).not.toHaveBeenCalled();expect(container.textContent).toContain('Grund');}
  await fill(role==='administrator'?'Grund (freiwillig)':'Grund der Änderung (Pflicht)','Pause vergessen');save.mockResolvedValueOnce({status:'end_before_break'} as never);
  await press('Zeit beenden');expect(container.textContent).toContain('Die Endzeit liegt vor einer erfassten Pause');
  expect((container.querySelector(`input[aria-label="${role==='administrator'?'Grund (freiwillig)':'Grund der Änderung (Pflicht)'}"]`) as HTMLInputElement).value).toBe('Pause vergessen');
  save.mockResolvedValueOnce({status:'committed',timeRecordId:id,idempotentRetry:false,requiredWalFile:'000000010000000000000002',offsiteArchived:true} as never);
  await press('Zeit beenden');
  expect(save).toHaveBeenLastCalledWith('stop',{targetMembershipId:'10000000-0000-4000-8000-000000000002',timeRecordId:id,
    expectedRowVersion:3,stoppedAt:'2026-09-21T12:00:00.000Z',reason:'Pause vergessen'});
  expect(refresh).toHaveBeenCalled();
});
it('T-069 retains own running hint and prevents offline stopping',async()=>{
  const active={...record,status:'started' as const,stoppedAt:null};
  await render('employee',true,active);expect(button('Beenden')).toBeUndefined();expect(container.textContent).toContain('Läuft noch');
  await render('administrator',false,active);expect(button('Beenden')?.disabled).toBe(true);
  await press('Beenden');expect(save).not.toHaveBeenCalled();
});
it('T-069 shows the employee the administration mark independently of later corrections',async()=>{
  await render('employee',true,{...record,stoppedVia:'administration',details:{...record.details!,administrationStop:{at:'2026-09-21T10:00:00.000Z',reason:'Stopp vergessen'}}});
  expect(container.textContent).toContain('Von der Verwaltung beendet');expect(container.textContent).toContain('Stopp vergessen');
  expect(container.textContent).toContain('Ende berichtigt');
});


it('T-069 stop form has no axe violations in the accessible native-control DOM harness',async()=>{
  await render('administrator',true,{...record,status:'started',stoppedAt:null});await press('Beenden');
  expect((await axe.run(container,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']},rules:{'color-contrast':{enabled:false}}})).violations).toEqual([]);
});

it('D-078 keeps the form pending and polls before reloading the calendar',async()=>{
  vi.useFakeTimers();
  try {
    await render('administrator',true,{...record,status:'started',stoppedAt:null});await press('Beenden');
    await fill('Grund (freiwillig)','Vergessen');
    const pending={status:'committed',timeRecordId:id,idempotentRetry:false,requiredWalFile:'000000010000000000000002',offsiteArchived:false};
    save.mockResolvedValueOnce(pending as never).mockResolvedValueOnce({...pending,idempotentRetry:true,offsiteArchived:true} as never);
    await press('Zeit beenden');
    expect(container.textContent).toContain('Wird gesichert …');expect(refresh).not.toHaveBeenCalled();
    await act(async()=>{await vi.advanceTimersByTimeAsync(5000);});
    expect(save.mock.calls[0]).toEqual(save.mock.calls[1]);expect(refresh).toHaveBeenCalled();
  } finally {vi.useRealTimers();}
});
it('D-078 stops polling after three minutes, retains the command inputs and permits checking again',async()=>{
  vi.useFakeTimers();
  try {
    await render('administrator',true,{...record,status:'started',stoppedAt:null});await press('Beenden');await fill('Grund (freiwillig)','Vergessen');
    save.mockResolvedValue({status:'committed',timeRecordId:id,idempotentRetry:true,requiredWalFile:'000000010000000000000002',offsiteArchived:false} as never);
    await press('Zeit beenden');await act(async()=>{await vi.advanceTimersByTimeAsync(180000);});
    expect(container.textContent).toContain('Noch nicht extern gesichert — bitte später prüfen');expect(refresh).not.toHaveBeenCalled();
    expect(inputFor('Ende, Stunden').disabled).toBe(true);
    expect(inputFor('Ende, Minuten').disabled).toBe(true);
    const calls=save.mock.calls.length;await act(async()=>{await vi.advanceTimersByTimeAsync(60000);});expect(save).toHaveBeenCalledTimes(calls);
    save.mockResolvedValue({status:'committed',timeRecordId:id,idempotentRetry:true,requiredWalFile:'000000010000000000000002',offsiteArchived:true} as never);
    await press('Erneut prüfen');expect(refresh).toHaveBeenCalled();
  } finally {save.mockResolvedValue({status:'committed',timeRecordId:id,idempotentRetry:false});vi.useRealTimers();}
});

it('T-062 manager can stop their own entry and retains the existing rejection text',async()=>{
 await render('standortleitung',true,{...record,status:'started',stoppedAt:null},id);
 await press('Beenden');expect(container.querySelector('input[aria-label^="Grund"]')).toBeNull();
 save.mockResolvedValueOnce({status:'authority_rejected'} as never);await press('Zeit beenden');
 expect(save).toHaveBeenCalledWith('stop',expect.objectContaining({targetMembershipId:id,reason:null}));
 expect(container.textContent).toContain('Die Berechtigung zum Beenden fehlt.');
 expect(refresh).not.toHaveBeenCalled();
});

it.each(['administrator','standortleitung'] as const)('D-092 %s uses the target person choices, not the actor choices',async role=>{
 await render(role);await press('Zeit hinzufügen');
 expect(button('Zielperson C2')).toBeDefined();expect(button('Kunde')).toBeUndefined();
 await press('Zielperson C2');await fill(role==='administrator'?'Grund (freiwillig)':'Grund der Änderung (Pflicht)','Zielperson');await press('Speichern');
 expect(save).toHaveBeenCalledWith('backfill',expect.objectContaining({targetId:'20000000-0000-4000-8000-000000000002'}));
});

it('T079 splits dates and minute clocks while preserving exact unchanged values',async()=>{
 const precise={...record,startedAt:'2026-09-21T08:00:37.123Z',stoppedAt:'2026-09-21T09:00:48.987Z'};
 await render('administrator',true,precise);await press('Ändern');
 for(const [label,value] of [['Beginn am (JJJJ-MM-TT)','2026-09-21'],['Ende am (JJJJ-MM-TT)','2026-09-21'],['Beginn, Stunden','10'],['Beginn, Minuten','00'],['Ende, Stunden','11'],['Ende, Minuten','00']])
  expect((container.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement).value).toBe(value);
 await fill('Grund (freiwillig)','Nur Grund');await press('Speichern');
 expect(save).toHaveBeenCalledWith('correct',expect.objectContaining({startedAt:precise.startedAt,stoppedAt:precise.stoppedAt}));
});
it.each(['2026-10-25','2027-03-28'])('T079 rejects newly edited ambiguous or absent time on %s',async day=>{
 await render('administrator');await press('Ändern');await fill('Beginn am (JJJJ-MM-TT)',day);await fill('Beginn','02:30');await fill('Grund (freiwillig)','Prüfung');await press('Speichern');
 expect(save).not.toHaveBeenCalled();expect(requiredGroup('Beginn').querySelector('[role="alert"]')?.textContent).toContain('Zeitumstellung');
 expect(inputFor('Beginn, Stunden').value).toBe('02');
 expect(inputFor('Beginn, Minuten').value).toBe('30');
});

it.each(['employee','administrator','standortleitung'] as const)('T-088 %s validates a selected other reason and preserves the form until confirmed success',async role=>{
 await render(role);await press('Zeiteintrag löschen');
 await press('Sonstiges');await press('Löschen bestätigen');expect(save).not.toHaveBeenCalled();await fill('Kurze Begründung','Falscher Tag');
 save.mockResolvedValueOnce({status:'review_open'} as never);await press('Löschen bestätigen');expect(container.textContent).toContain('Wird von der Verwaltung geprüft');
 expect((container.querySelector('input[aria-label="Kurze Begründung"]') as HTMLInputElement).value).toBe('Falscher Tag');
 await press('Löschen bestätigen');expect(save).toHaveBeenLastCalledWith('void',{timeRecordId:id,reasonCode:'other',reasonText:'Falscher Tag'});expect(refresh).toHaveBeenCalled();
});
it('T-088 running time has no void action; offline cannot send and cancellation keeps data',async()=>{
 await render('employee',true,{...record,status:'started',stoppedAt:null});expect(button('Zeiteintrag löschen')).toBeUndefined();
 await render('employee',false);await press('Zeiteintrag löschen');await press('Fehlscan');await press('Löschen bestätigen');expect(save).not.toHaveBeenCalled();expect(container.textContent).toContain('Löschen geht nur online');
 await press('Abbrechen');expect(button('Löschen bestätigen')).toBeUndefined();
});
it.each([['misscan','Fehlscan'],['none','Kein Grund angegeben']] as const)('T-088 renders %s cancellation history with who and why, without a duration',async(reasonCode,label)=>{
 const {VoidedTimeRows}=await import('../../src/timeEditing/TimeVoidControls');
 const loadVoided=vi.fn(async()=>({status:'ready' as const,records:[{timeRecordId:id,targetDisplayName:'Gelöschter Kunde',startedAt:record.startedAt,stoppedAt:record.stoppedAt!,voidedAt:'2026-09-21T10:00:00.000Z',actorDisplayName:'Alex Beispiel',reasonCode,reasonText:null}]}));
 await act(async()=>root.render(createElement(TimeEditingContext.Provider,{value:{membershipId:id,role:'employee',targets:[],online:true,busy:false,capability:{querySearch:async(kind:string)=>({status:'ready' as const,value:{targets:kind==='backfill_targets'?[{targetType:'customer' as const,targetId:'20000000-0000-4000-8000-000000000002',displayName:'Zielperson C2'}]:[{targetType:'customer' as const,targetId:id,displayName:'Kunde'}],nextCursor:null}}) as any,save,getState:()=>({online:true,busy:false}),subscribe:()=>()=>{},loadVoided}}},createElement(VoidedTimeRows,{day:'2026-09-21',value:{records:[],activeRecord:null,nextCursor:null,windowStartedAt:'2026-09-01T00:00:00.000Z',windowEndedAt:'2026-09-21T12:00:00.000Z'}}))));
 expect(container.textContent).toContain('Gelöscht am');expect(container.textContent).toContain(`von Alex Beispiel · ${label}`);expect(container.textContent).not.toMatch(/1,0 h|1:00 h|08:00|09:00/);
 expect(loadVoided).toHaveBeenCalledWith(id,'2026-09-20T22:00:00.000Z','2026-09-21T12:00:00.000Z');
});

it.each(['backfill','correct','stop','comment'] as const)('T101 %s marks each required input, focuses the first and clears on valid input',async kind=>{
 await render('administrator',true,kind==='stop'?{...record,status:'started',stoppedAt:null}:record,kind==='stop'?'10000000-0000-4000-8000-000000000002':id);
 await press(kind==='backfill'?'Zeit hinzufügen':kind==='correct'?'Ändern':kind==='stop'?'Beenden':'Kommentar schreiben');
 if(kind==='backfill')await press('Kunde');
 const labels=kind==='comment'?['Kommentar']:kind==='stop'?['Ende am (JJJJ-MM-TT)','Ende']:kind==='correct'?['Beginn am (JJJJ-MM-TT)','Beginn','Ende am (JJJJ-MM-TT)','Ende']:['Datum (JJJJ-MM-TT)','Beginn','Ende'];
 for(const label of labels)await fill(label,'');await press(kind==='stop'?'Zeit beenden':'Speichern');expect(save).not.toHaveBeenCalled();
 expect(document.activeElement).toBe(container.querySelector(`input[aria-label="${labels[0]}"]`));
 for(const label of labels){const group=requiredGroup(label);expect(group.getAttribute('data-style')).toContain('#FF8F8F');expect(group.querySelector('[role="alert"]')?.getAttribute('aria-live')).toBe('polite');}
 for(const label of labels)await fill(label,label.includes('JJJJ')?'2026-09-21':label==='Beginn'?'10:00':label==='Ende'?'11:00':'Berichtigt');
 for(const label of labels)expect(requiredGroup(label).querySelector('[role="alert"]')).toBeNull();
});

it('T101 review: an empty clock leaves the valid date alone and focuses Von',async()=>{
 await render('employee',true,record,id);await press('Zeit hinzufügen');await press('Kunde');await fill('Beginn','');await press('Speichern');expect(save).not.toHaveBeenCalled();
 const date=container.querySelector('input[aria-label="Datum (JJJJ-MM-TT)"]')!,clock=container.querySelector('input[aria-label="Beginn, Stunden"]')!;
 expect(date.parentElement?.querySelector('[role="alert"]')).toBeNull();expect(requiredGroup('Beginn').querySelector('[role="alert"]')).not.toBeNull();expect(document.activeElement).toBe(clock);
});
it.each([
 ['2026-09-22','11:01','Höchstens 24 Stunden.'],
 ['2099-09-21','11:00','Das Ende liegt in der Zukunft.'],
])('T106: correction end %s %s is rejected at the field',async(date,time,message)=>{
 await render('administrator');await press('Ändern');
 await fill('Ende am (JJJJ-MM-TT)',date);await fill('Ende',time);await fill('Grund (freiwillig)','Beleg geprüft');await press('Speichern');
 expect(save).not.toHaveBeenCalled();expect(container.textContent).toContain(message);
});
it('T106: required reasons cannot consist only of controls and spaces',async()=>{
 await render('standortleitung');await press('Ändern');await fill('Grund der Änderung (Pflicht)','\u00a0\t\u0001');await press('Speichern');
 expect(save).not.toHaveBeenCalled();expect(container.textContent).toContain('Bitte Grund der Änderung (Pflicht) eingeben.');
});

it('T106 shows invisible void reason at the required field',async()=>{
 await render('employee');await press('Zeiteintrag löschen');await press('Sonstiges');await fill('Kurze Begründung','\u0001\u0085\u200b');await press('Löschen bestätigen');
 expect(save).not.toHaveBeenCalled();expect(document.body.textContent).toContain('Bitte gib eine Begründung mit 1 bis 500 Zeichen ein.');
});

it.each(['administrator','standortleitung'] as const)('T113 %s hides own reason and sends own comment',async role=>{
 await render(role,true,record,id);await press('Ändern');
 expect(container.querySelector('input[aria-label="Grund der Änderung (Pflicht)"]')).toBeNull();
 await press('Speichern');expect(save).toHaveBeenCalledWith('correct',expect.objectContaining({reason:null}));
 await press('Zeit hinzufügen');await press('Kunde');await fill('Kommentar (optional)','Eigene Notiz');await press('Speichern');
 expect(save).toHaveBeenLastCalledWith('backfill',expect.objectContaining({reason:null,comment:'Eigene Notiz'}));
});

it('T116 administrator corrects foreign time with an optional blank reason',async()=>{
 await render('administrator');await press('Ändern');expect(container.querySelector('input[aria-label="Grund (freiwillig)"]')).not.toBeNull();await press('Speichern');
 expect(save).toHaveBeenCalledWith('correct',expect.objectContaining({reason:''}));
});
it.each(['employee','administrator','standortleitung'] as const)('T116 %s confirms deletion without a reason',async role=>{
 await render(role);await press('Zeiteintrag löschen');expect(container.textContent).toContain('Zeiteintrag löschen?');expect(container.textContent).toContain('Grund (freiwillig)');await press('Löschen bestätigen');
 expect(save).toHaveBeenCalledWith('void',{timeRecordId:id,reasonCode:null,reasonText:null});
});
it('T116 shows own administrative stop as selbst',async()=>{
 await render('employee',true,{...record,details:{...record.details!,administrationStop:{at:record.startedAt,reason:'Selbst beendet'}}});
 expect(container.textContent).toContain('· selbst');expect(container.textContent).not.toContain('Selbst beendet');
});

const outsideMonth = 'Das geht nur für Zeiten im laufenden Monat. Ältere Zeiten ändert die Verwaltung.';
const earlierTime = 'Zeiten aus früheren Monaten ändert die Verwaltung.';
const septemberStart = {...record, startedAt:'2026-08-31T22:00:00.000Z', stoppedAt:'2026-08-31T23:00:00.000Z'};
const augustEnd = {...record, startedAt:'2026-08-31T21:30:00.000Z', stoppedAt:'2026-08-31T22:30:00.000Z'};

it.each([
  ['employee',false], ['standortleitung',false], ['standortleitung',true], ['administrator',true],
] as const)('T147b own calendar uses the Berlin server month for %s (scope %s)',async (role,scope)=>{
  vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-10-02T00:00:00Z'));
  const check=(allowed:boolean,add:boolean)=>{
    expect(!!button('Zeit hinzufügen')).toBe(add);
    expect(!!button('Ändern')).toBe(allowed);
    expect(!!button('Zeiteintrag löschen')).toBe(allowed);
    expect(container.textContent?.includes(earlierTime)).toBe(!allowed);
  };
  // At Berlin midnight the calendar still displays the last loaded day of August.
  await render(role,true,augustEnd,null,scope,'2026-08-31T22:00:00.000Z');
  check(false,false);
  await act(async()=>container.querySelector<HTMLButtonElement>('[aria-label="Nächster Monat"]')!.click());
  await render(role,true,augustEnd,null,scope,'2026-08-31T23:30:00.000Z');
  check(false,true); // This record crosses midnight, but its start belongs to August.
  await render(role,true,septemberStart,null,scope,'2026-08-31T23:30:00.000Z');
  check(true,true);
});

it.each(['backfill','correct'] as const)('T147b own %s rejects a previous-month start at the date field',async kind=>{
  await render('administrator',true,record,null);
  await press(kind==='backfill'?'Zeit hinzufügen':'Ändern');
  if(kind==='backfill') await press('Kunde');
  const label=kind==='backfill'?'Datum (JJJJ-MM-TT)':'Beginn am (JJJJ-MM-TT)';
  await fill(label,'2026-08-31');
  await press('Speichern');
  expect(container.querySelector(`input[aria-label="${label}"]`)?.parentElement?.textContent).toContain(outsideMonth);
  expect(save).not.toHaveBeenCalled();
});

it('T147b own correction keeps the displayed target or sends the selection and retries without a reason',async()=>{
  await render('employee',true,{...record,targetDisplayName:'Bisheriges Projekt'},null,false,undefined,true);
  await press('Ändern');
  expect(button('Speichern')!.parentElement?.textContent).toContain('Bisheriges Projekt');
  await press('Online');
  expect(container.querySelector('input[aria-label^="Grund"]')).toBeNull();
  save.mockResolvedValueOnce({status:'outside_window'} as never);
  await press('Speichern');
  expect(save).toHaveBeenLastCalledWith('correct',expect.objectContaining({reason:null,workMode:'online'}));
  expect(save).toHaveBeenLastCalledWith('correct',expect.not.objectContaining({targetId:expect.anything()}));
  expect(container.textContent).toContain(outsideMonth);
  await press('Kunde');
  await fill('Suchen','Ohne Treffer');
  await act(async()=>{ await new Promise(resolve=>setTimeout(resolve,350)); });
  expect(button('Kunde')).toBeUndefined();
  save.mockResolvedValueOnce({status:'overlap'} as never);
  await press('Speichern');
  expect(save).toHaveBeenLastCalledWith('correct',expect.objectContaining({reason:null,targetId:id,targetType:'customer',workMode:'online'}));
  expect(button('Speichern')!.parentElement?.textContent).toContain('Kunde');
  await press('Speichern');
  expect(save.mock.calls.at(-1)).toEqual(save.mock.calls.at(-2));
});

it.each(['correct','backfill','void'] as const)('T147b older own %s in the person view needs the administrator’s reason',async kind=>{
  vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-09-30T22:00:00Z'));
  await render('administrator',true,record,id);
  await press(kind==='backfill'?'Zeit hinzufügen':kind==='correct'?'Ändern':'Zeiteintrag löschen');
  if(kind==='backfill') await press('Kunde');
  const confirm=kind==='void'?'Löschen bestätigen':'Speichern';
  await press(confirm);
  expect(container.textContent).toContain('Pflicht');
  expect(save).not.toHaveBeenCalled();
  if(kind==='void') await press('Fehlscan');
  else await fill('Grund der Änderung (Pflicht)','Berichtigt');
  await press(confirm);
  expect(save).toHaveBeenLastCalledWith(kind,expect.objectContaining(kind==='void'?{reasonCode:'misscan'}:{reason:'Berichtigt'}));
});

it.each(['into','out of'] as const)('T147b administrator moving a start %s the earlier month needs a reason',async direction=>{
  const startedAt=direction==='into'?septemberStart.startedAt:augustEnd.startedAt;
  await render('administrator',true,{...septemberStart,startedAt},id,true,'2026-09-01T04:00:00.000Z');
  await press('Ändern');
  await fill('Beginn am (JJJJ-MM-TT)',direction==='into'?'2026-08-31':'2026-09-01');
  await fill('Beginn',direction==='into'?'23:45':'00:15');
  await press('Speichern');
  expect(save).not.toHaveBeenCalled();
  await fill('Grund der Änderung (Pflicht)','Beginn berichtigt');
  await press('Speichern');
  expect(save).toHaveBeenLastCalledWith('correct',expect.objectContaining({reason:'Beginn berichtigt'}));
});

it('T147b location manager sees the older own person entry read-only even with management scope',async()=>{
  vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-09-30T22:00:00Z'));
  await render('standortleitung',true,record,id);
  expect(container.textContent).toContain(earlierTime);
  for(const label of ['Ändern','Zeiteintrag löschen','Zeit hinzufügen']) expect(button(label)).toBeUndefined();
});

it('T147b foreign correction keeps its target and requires a reason for a mode change',async()=>{
  await render('administrator',true,record,undefined,true,undefined,true);
  await press('Ändern');
  expect(container.querySelector('input[aria-label="Suchen"]')).toBeNull();
  await press('Online');
  await press('Speichern');
  expect(save).not.toHaveBeenCalled();
  await fill('Grund der Änderung (Pflicht)','Modus berichtigt');
  await press('Speichern');
  expect(save).toHaveBeenCalledWith('correct',expect.objectContaining({reason:'Modus berichtigt',workMode:'online'}));
});

it.each(['correct','void'] as const)('T147b an open %s form closes when the refreshed server month makes it read-only',async kind=>{
  await render('employee',true,record,null);
  await press(kind==='correct'?'Ändern':'Zeiteintrag löschen');
  const confirm=kind==='correct'?'Speichern':'Löschen bestätigen';
  expect(button(confirm)).toBeDefined();
  await render('employee',true,record,null,true,'2026-09-30T22:00:00.000Z');
  expect(container.textContent).toContain(earlierTime);
  expect(button(confirm)).toBeUndefined();
});
it('T147b the administrator’s own person calendar hides next month’s add action',async()=>{
  await render('administrator',true,record,id);
  await act(async()=>container.querySelector<HTMLButtonElement>('[aria-label="Nächster Monat"]')!.click());
  expect(button('Zeit hinzufügen')).toBeUndefined();
});
it.each([
  ['outside_window',outsideMonth],['overlap','Die Zeit überschneidet sich mit einem anderen Eintrag. Prüfe die Zeiten dieses Tages.'],
  ['review_open','Wird von der Verwaltung geprüft. Warte bitte auf das Ergebnis.'],['reason_required','Bitte gib einen Grund mit 1 bis 500 Zeichen ein.'],
] as const)('T147b displays the specific correction message for %s',async (code,message)=>{
  await render('employee',true,record,null);
  await press('Ändern');
  save.mockResolvedValueOnce({status:code} as never);
  await press('Speichern');
  expect([...container.querySelectorAll('[role="alert"]')].map(e=>e.textContent)).toContain(message);
});

it('T147b a completed entry without revision details offers deletion only',async()=>{
  await render('employee',true,{...record,details:undefined});
  expect(button('Ändern')).toBeUndefined();
  expect(button('Zeiteintrag löschen')).toBeDefined();
});
it('T147b a backfill still marks a missing target at the picker',async()=>{
  await render('employee');
  await press('Zeit hinzufügen');
  await press('Speichern');
  expect(container.textContent).toContain('Bitte einen Kunden oder ein Projekt wählen.');
  expect(save).not.toHaveBeenCalled();
});
it('T147b older own running time keeps its stop hint and comment without a target picker',async()=>{
  await render('employee',true,{...record,status:'started',stoppedAt:null},null,true,'2026-09-30T22:00:00.000Z');
  expect(container.textContent).toContain('Läuft noch — erst beenden, dann ändern');
  expect(container.textContent).not.toContain(earlierTime);
  await press('Kommentar schreiben');
  expect(container.querySelector('input[aria-label="Suchen"]')).toBeNull();
  expect(container.querySelector('input[aria-label^="Grund"]')).toBeNull();
});

it('T147b a target-only correction keeps the revision and times from opening the form',async()=>{
  await render('employee',true,record,null);
  await press('Ändern');
  await press('Kunde');
  const refreshed={...record,stoppedAt:'2026-09-21T09:30:00.000Z',
    details:{...record.details!,baseRowVersion:3,effectiveRevisionNumber:3}};
  await render('employee',true,refreshed,null);
  await press('Speichern');
  expect(save).toHaveBeenLastCalledWith('correct',expect.objectContaining({
    targetId:id,startedAt:record.startedAt,stoppedAt:record.stoppedAt,
    expectedBaseRowVersion:record.details!.baseRowVersion,expectedRevisionNumber:record.details!.effectiveRevisionNumber,
  }));
});

it.each(['assigned', 'search'])('T158 deselects the %s target and posts the correction without target fields', async source => {
  await render('employee', true, {...record, targetDisplayName:'Altes Projekt'}, null);
  await press('Ändern');
  const target = source === 'search' ? 'Projekt' : 'Kunde';
  await press(source === 'search' ? 'Kunde' : 'Projekt');
  if (source === 'search') {
    await fill('Suchen', target);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  }
  const form = button('Speichern')!.parentElement!;
  await press(target);
  expect(within(form).getByText(target, {selector:'span'})).toBeDefined();
  await press(source === 'search' ? `✓ ${target}` : target);
  expect.soft(within(form).queryByText('Altes Projekt')).not.toBeNull();

  const session = {userId:id, organizationId:id, membershipId:id, role:'employee' as const, nfcSetupAvailable:false};
  const post = vi.fn(async (_url:URL, _body:string) => ({status:'unavailable' as const}));
  const coordinator = new TimeEditingCoordinator(new URL('https://example.invalid'), {post},
    {capture:() => ({generation:1, session}), isCurrent:() => true, subscribe:() => () => {}},
    () => id, {get:async () => true, subscribe:() => () => {}});
  save.mockImplementationOnce(coordinator.save.bind(coordinator));
  await fill('Ende', '11:15');
  await press('Speichern');
  expect(post).toHaveBeenCalledTimes(1);
  const [url, body] = post.mock.calls[0]!;
  expect.soft(url.pathname).toBe('/v1/administration/time-records/correct');
  const request = JSON.parse(body);
  expect(request.stoppedAt).toBe('2026-09-21T09:15:00.000Z');
  expect.soft(request).not.toHaveProperty('targetId');
  expect.soft(request).not.toHaveProperty('targetType');
});

it.each(['correct', 'backfill'])('T158 keeps the reason for the last valid date during %s', async kind => {
  await render('administrator', true, record, id);
  await press(kind === 'correct' ? 'Ändern' : 'Zeit hinzufügen');
  const label = kind === 'correct' ? 'Beginn am (JJJJ-MM-TT)' : 'Datum (JJJJ-MM-TT)';
  const reason = () => container.querySelector<HTMLInputElement>('input[aria-label="Grund der Änderung (Pflicht)"]');
  expect(reason()).toBeNull();
  for (const date of ['', '2026-08-', '2026-02-30']) {
    await fill(label, date);
    expect.soft(reason()).toBeNull();
  }
  await fill(label, '2026-08-31');
  await fill('Grund der Änderung (Pflicht)', 'Tag berichtigt');
  for (const date of ['2026-09', '2026-09-31']) {
    await fill(label, date);
    expect.soft(reason()?.value).toBe('Tag berichtigt');
  }
  await press('Speichern');
  expect(save).not.toHaveBeenCalled();
  await fill(label, '2026-09-21');
  expect(reason()).toBeNull();
});

it.each([true,false])('requires a reason after server rejection, preserves the correction and saves (own=%s)', async own => {
  await render('administrator',true,record,own?id:undefined);
  await press('Ändern');
  await fill('Beginn','09:15');
  save.mockResolvedValueOnce({status:'reason_required'});
  await press('Speichern');
  expect(inputFor('Grund (freiwillig)')).toBeNull();
  const label='Grund der Änderung (Pflicht)';
  expect(inputFor(label)).toBeTruthy();
  await fill(label,'  ');
  await press('Speichern');
  expect(save).toHaveBeenCalledOnce();
  await fill(label,'Dienstbeginn berichtigt');
  await press('Speichern');
  expect(save.mock.calls).toHaveLength(2);
  expect(save.mock.calls[1]).toEqual(['correct',{...save.mock.calls[0]![1],reason:'Dienstbeginn berichtigt'}]);
  expect(refresh).toHaveBeenCalledOnce();
});

it('keeps the selected target and requires the reason on a managed backfill', async () => {
  await render('administrator');
  await press('Zeit hinzufügen');
  await press('Zielperson C2');
  save.mockResolvedValueOnce({status:'reason_required'});
  await press('Speichern');
  expect(inputFor('Grund (freiwillig)')).toBeNull();
  await press('Speichern');
  expect(save).toHaveBeenCalledOnce();
  await fill('Grund der Änderung (Pflicht)','Dienst nachgetragen');
  await press('Speichern');
  expect(save.mock.calls[1]).toEqual(['backfill',{...save.mock.calls[0]![1],reason:'Dienst nachgetragen'}]);
  expect(refresh).toHaveBeenCalledOnce();
});

it.each([true,false])('requires a selection after a rejected deletion and saves on retry (own=%s)', async own => {
  await render('administrator',true,record,own?id:undefined);
  await press('Zeiteintrag löschen');
  save.mockResolvedValueOnce({status:'reason_required'});
  await press('Löschen bestätigen');
  expect(container.textContent).toContain('Grund (Pflicht)');
  expect(container.textContent).not.toContain('Grund (freiwillig)');
  await press('Löschen bestätigen');
  expect(save).toHaveBeenCalledOnce();
  await press('Fehlscan');
  await press('Löschen bestätigen');
  expect(save).toHaveBeenLastCalledWith('void',{timeRecordId:id,reasonCode:'misscan',reasonText:null});
  expect(refresh).toHaveBeenCalledOnce();
});

it('T158 asks for a choice when deletion returns reason_required', async () => {
  await render('employee');
  await press('Zeiteintrag löschen');
  save.mockResolvedValueOnce({status:'reason_required'});
  await press('Löschen bestätigen');
  expect(within(container).getAllByRole('alert').map(alert => alert.textContent)).toContain('Bitte wähle einen Grund aus.');
});

it('T158 keeps the required backfill target selected after a second tap', async () => {
  await render('employee');
  await press('Zeit hinzufügen');
  await press('Kunde');
  await press('Kunde');
  await press('Speichern');
  expect(save).toHaveBeenCalledWith('backfill', expect.objectContaining({targetId:id, targetType:'customer'}));
});

it.each([
  ['2026-09-20','22:00','06:00','2026-09-20T20:00:00.000Z','2026-09-21T04:00:00.000Z'],
  ['2026-03-29','01:30','03:30','2026-03-29T00:30:00.000Z','2026-03-29T01:30:00.000Z'],
  ['2025-10-26','01:30','03:30','2025-10-25T23:30:00.000Z','2025-10-26T02:30:00.000Z'],
])('saves the Berlin instants of a backfill on %s', async (date, start, end, startedAt, stoppedAt) => {
  await render('administrator');
  await press('Zeit hinzufügen');
  await press('Zielperson C2');
  await fill('Datum (JJJJ-MM-TT)', date);
  await fill('Beginn', start);
  await fill('Ende', end);
  await press('Speichern');
  expect(save).toHaveBeenCalledWith('backfill', expect.objectContaining({ startedAt, stoppedAt }));
});

it('preserves both original instants when the repeated autumn minute is re-entered', async () => {
  const startedAt = '2025-10-26T00:30:37.123Z', stoppedAt = '2025-10-26T01:30:48.987Z';
  await render('administrator', true, { ...record, startedAt, stoppedAt }, 'other', true, '2025-10-26T12:00:00Z');
  await press('Ändern');
  await fill('Beginn', '02:31');
  await fill('Beginn', '02:30');
  await press('Speichern');
  expect(save).toHaveBeenCalledWith('correct', expect.objectContaining({ startedAt, stoppedAt }));
});

it('T174 requests missing minutes on submit without showing a DST error', async () => {
  await render('administrator');
  await press('Ändern');
  await fill('Beginn', '07:');
  expect(container.textContent).not.toContain('Zeitumstellung');
  expect(requiredGroup('Beginn').querySelector('[role="alert"]')).toBeNull();

  await press('Speichern');
  expect(requiredGroup('Beginn').querySelector('[role="alert"]')?.textContent).toBe('Bitte Beginn vollständig eingeben.');
  expect(container.textContent).not.toContain('Zeitumstellung');
  expect(save).not.toHaveBeenCalled();
});

it('marks a nonexistent stop minute at the end field without sending', async () => {
  await render('administrator', true, { ...record, status: 'started', stoppedAt: null });
  await press('Beenden');
  await fill('Ende am (JJJJ-MM-TT)', '2026-03-29');
  await fill('Ende', '02:30');
  await press('Zeit beenden');
  expect(save).not.toHaveBeenCalled();
  expect(requiredGroup('Ende').querySelector('[role="alert"]')?.textContent).toContain('Zeitumstellung');
});

it.each(['Kommentar schreiben','Zeit hinzufügen'])('explains who can read the comment in %s',async action=>{
  await render('employee'); await press(action);
  expect(container.textContent).toContain('Dein Büro sieht diesen Kommentar. Er steht auch in der Datei mit den Einzelzeiten.');
  await press('Abbrechen');
  expect(container.textContent).not.toContain('Dein Büro sieht');
});

it.each([['02:45','02:15'],['02:30','02:30'],['02:15','02:45']])('can backfill across the repeated hour from %s to %s',async(start,end)=>{
  await render('administrator'); await press('Zeit hinzufügen'); await press('Zielperson C2');
  await fill('Datum (JJJJ-MM-TT)','2025-10-26');
  await fill('Beginn',start); await fill('Ende',end);
  await press('Speichern'); expect(save).not.toHaveBeenCalled();
  await press('Beginn · erste Stunde');
  await press('Speichern'); expect(save).not.toHaveBeenCalled();
  await press('Ende · zweite Stunde'); await press('Speichern');
  expect(save).toHaveBeenCalledWith('backfill',expect.objectContaining({
    startedAt:'2025-10-26T00'+start.slice(2)+':00.000Z',stoppedAt:'2025-10-26T01'+end.slice(2)+':00.000Z',
  }));
});

it('does not submit a reversed repeated hour and keeps the overnight option',async()=>{
  await render('administrator'); await press('Zeit hinzufügen'); await press('Zielperson C2');
  await fill('Datum (JJJJ-MM-TT)','2025-10-26');
  await fill('Beginn','02:45'); await fill('Ende','02:15');
  await press('Beginn · zweite Stunde'); await press('Ende · erste Stunde'); await press('Speichern');
  expect(save).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Das Ende muss nach dem Beginn liegen.');
  await press('Ende · am Folgetag'); await press('Speichern');
  expect(save).toHaveBeenCalledWith('backfill',expect.objectContaining({
    startedAt:'2025-10-26T01:45:00.000Z',stoppedAt:'2025-10-27T01:15:00.000Z',
  }));
});

it('can change only the occurrence of an existing time while retaining the other exact instant',async()=>{
  const startedAt='2025-10-26T00:15:37.123Z', stoppedAt='2025-10-26T01:30:48.987Z';
  await render('administrator',true,{...record,startedAt,stoppedAt},'other',true,'2025-10-26T12:00:00Z');
  await press('Ändern'); await press('Beginn · zweite Stunde'); await press('Speichern');
  expect(save).toHaveBeenCalledWith('correct',expect.objectContaining({startedAt:'2025-10-26T01:15:00.000Z',stoppedAt}));
});

it('asks for the end occurrence when an overnight shift ends during the clock change',async()=>{
  await render('administrator'); await press('Zeit hinzufügen'); await press('Zielperson C2');
  await fill('Datum (JJJJ-MM-TT)','2025-10-25');
  await fill('Beginn','22:00'); await fill('Ende','02:15');
  await press('Ende · erste Stunde'); await fill('Ende','02:30'); await fill('Ende','02:15');
  await press('Speichern'); expect(save).not.toHaveBeenCalled();
  await fill('Ende','02:30'); await press('Speichern');
  expect(save).not.toHaveBeenCalled();
  await press('Ende · zweite Stunde'); await press('Speichern');
  expect(save).toHaveBeenCalledWith('backfill',expect.objectContaining({
    startedAt:'2025-10-25T20:00:00.000Z',stoppedAt:'2025-10-26T01:30:00.000Z',
  }));
});

it('asks again after changing the start minute or date and returning to the repeated hour',async()=>{
  await render('administrator'); await press('Zeit hinzufügen'); await press('Zielperson C2');
  await fill('Datum (JJJJ-MM-TT)','2025-10-26');
  await fill('Beginn','02:15'); await fill('Ende','03:15');
  await press('Beginn · erste Stunde');
  await fill('Beginn','02:35'); await fill('Beginn','02:15'); await press('Speichern');
  expect(save).not.toHaveBeenCalled();
  await press('Beginn · erste Stunde');
  await fill('Datum (JJJJ-MM-TT)','2025-10-25'); await fill('Datum (JJJJ-MM-TT)','2025-10-26');
  await press('Speichern');
  expect(save).not.toHaveBeenCalled();
  await press('Beginn · zweite Stunde'); await press('Speichern');
  expect(save).toHaveBeenCalledWith('backfill',expect.objectContaining({startedAt:'2025-10-26T01:15:00.000Z'}));
});

it('can stop in the second hour and resets this choice on a change of end date',async()=>{
  await render('administrator',true,{...record,status:'started',startedAt:'2025-10-26T00:15:00.000Z',stoppedAt:null},'other',true,'2025-10-26T12:00:00Z');
  await press('Beenden');
  await fill('Ende am (JJJJ-MM-TT)','2025-10-26');
  await fill('Ende','02:30'); await press('Ende · erste Stunde');
  await fill('Ende am (JJJJ-MM-TT)','2025-10-25'); await fill('Ende am (JJJJ-MM-TT)','2025-10-26');
  await press('Zeit beenden'); expect(save).not.toHaveBeenCalled();
  await press('Ende · zweite Stunde'); await press('Zeit beenden');
  expect(save).toHaveBeenCalledWith('stop',expect.objectContaining({stoppedAt:'2025-10-26T01:30:00.000Z'}));
});

it('resets the repeated end when the backfill date changes',async()=>{
  await render('administrator'); await press('Zeit hinzufügen'); await press('Zielperson C2');
  await fill('Datum (JJJJ-MM-TT)','2025-10-26');
  await fill('Beginn','01:15'); await fill('Ende','02:15'); await press('Ende · erste Stunde');
  await fill('Datum (JJJJ-MM-TT)','2025-10-25'); await fill('Datum (JJJJ-MM-TT)','2025-10-26');
  await press('Speichern');
  expect(save).not.toHaveBeenCalled();
});

it('retains the independent end choice when adjusting only the start date of a correction',async()=>{
  const startedAt='2025-10-25T23:15:00.000Z', stoppedAt='2025-10-26T00:30:00.000Z';
  await render('administrator',true,{...record,startedAt,stoppedAt},'other',true,'2025-10-26T12:00:00Z');
  await press('Ändern'); await press('Ende · zweite Stunde');
  await fill('Beginn am (JJJJ-MM-TT)','2025-10-25'); await fill('Beginn am (JJJJ-MM-TT)','2025-10-26');
  await press('Speichern');
  expect(save).toHaveBeenCalledWith('correct',expect.objectContaining({startedAt,stoppedAt:'2025-10-26T01:30:00.000Z'}));
});

// VORPRUEFUNG T-181 F4
it('T181 F4 distinguishes both hours in the calendar after saving a backwards-looking shift',async()=>{
  const asOf='2026-10-25T12:00:00.000Z';
  await render('administrator',true,{...record,startedAt:'2026-10-25T00:45:00.000Z',stoppedAt:'2026-10-25T01:15:00.000Z',
    calendar:{asOf,workDurationSeconds:1800,breakDurationSeconds:0,breakIntervals:[]}},'other',true,asOf);
  const line = [...container.querySelectorAll('span')].find(e=>e.textContent?.includes('02:45'));
  expect(line?.textContent).toContain('02:15');
  expect(line?.textContent).toMatch(/erste|zweite|MESZ|MEZ|GMT|UTC|Zeitumstellung/i);
});

it('T181 keeps comment and audience hint on a network failure',async()=>{
  await render('employee'); await press('Kommentar schreiben');
  await fill('Kommentar','Testtext');
  save.mockResolvedValueOnce({status:'unavailable'});
  await press('Speichern');
  expect(inputFor('Kommentar').value).toBe('Testtext');
  expect(container.textContent).toContain('Dein Büro sieht diesen Kommentar');
  expect(container.textContent).toContain('Einzelzeiten');
  expect(container.textContent).not.toContain('unavailable');
});

it('labels both occurrences in calendar sections including a pause across the clock change', async () => {
  const asOf = '2026-10-25T12:00:00.000Z';
  await render('administrator', true, {...record, startedAt:'2026-10-24T23:45:00.000Z', stoppedAt:'2026-10-25T02:15:00.000Z',
    calendar:{asOf, workDurationSeconds:7200, breakDurationSeconds:1800, breakIntervals:[
      {startedAt:'2026-10-25T00:45:00.000Z', stoppedAt:'2026-10-25T01:15:00.000Z'},
    ]}}, 'other', true, asOf);
  expect(container.textContent).toContain('01:45–02:45 (erste Stunde)');
  expect(container.textContent).toContain('02:45 (erste Stunde)–02:15 (zweite Stunde) · Pause');
  expect(container.textContent).toContain('02:15 (zweite Stunde)–03:15');
});

it('T181 selects both repeated minutes on a night shift with exact UTC duration',async()=>{
  vi.mocked(Date.now).mockReturnValue(Date.parse('2026-10-25T12:00:00Z'));
  await render('administrator'); await press('Zeit hinzufügen'); await press('Zielperson C2');
  await fill('Datum (JJJJ-MM-TT)','2026-10-25'); await fill('Beginn','02:59'); await fill('Ende','02:00');
  await press('Beginn · erste Stunde'); await press('Ende · zweite Stunde'); await press('Speichern');
  expect(save).toHaveBeenCalledExactlyOnceWith('backfill',expect.objectContaining({
    startedAt:'2026-10-25T00:59:00.000Z',stoppedAt:'2026-10-25T01:00:00.000Z',
  }));
});

it('T181 stale end from the next day cannot be reused when the start moves earlier',async()=>{
  await render('administrator'); await press('Zeit hinzufügen'); await press('Zielperson C2');
  await fill('Datum (JJJJ-MM-TT)','2025-10-26');
  await fill('Beginn','02:45'); await fill('Ende','02:15');
  await press('Ende · am Folgetag'); await fill('Beginn','02:05');
  await press('Beginn · erste Stunde'); await press('Speichern');
  expect(save).not.toHaveBeenCalled();
  expect(requiredGroup('Ende').textContent).toContain('Bitte wähle die Stunde');
  await press('Ende · zweite Stunde'); await press('Speichern');
  expect(save).toHaveBeenCalledExactlyOnceWith('backfill',expect.objectContaining({stoppedAt:'2025-10-26T01:15:00.000Z'}));
});

it('T181 changed original must not be sent for a missing spring minute',async()=>{
  await render('administrator'); await press('Ändern');
  await fill('Beginn am (JJJJ-MM-TT)','2026-03-29'); await fill('Beginn','02:30');
  await press('Speichern');
  expect(save).not.toHaveBeenCalled();
  expect(requiredGroup('Beginn').textContent).toContain('Zeitumstellung');
});

it('T181 field alerts identify each unselected hour',async()=>{
  await render('administrator'); await press('Zeit hinzufügen'); await press('Zielperson C2');
  await fill('Datum (JJJJ-MM-TT)','2025-10-26');
  await fill('Beginn','02:45'); await fill('Ende','02:15'); await press('Speichern');
  for(const name of ['Beginn','Ende']) {
    expect(requiredGroup(name).querySelector('[role="alert"]')?.textContent).toContain('Bitte wähle die Stunde');
  }
  expect(save).not.toHaveBeenCalled();
});

it('T181 administrator backfill does not offer a personal comment on another person’s entry',async()=>{
  await render('administrator'); await press('Zeit hinzufügen');
  expect(button('Zielperson C2')).toBeDefined();
  expect(container.textContent).not.toContain('Dein Büro');
  expect(inputFor('Kommentar (optional)')).toBeNull();
});

it('explains a rejected reason that was already filled in when correcting', async () => {
  await render('administrator');
  await press('Ändern');
  await fill('Beginn','09:15');
  await fill('Grund (freiwillig)','Selbst geändert');
  save.mockResolvedValueOnce({status:'reason_required'});
  await press('Speichern');
  expect(save).toHaveBeenCalledOnce();
  expect(inputFor('Grund der Änderung (Pflicht)').value).toBe('Selbst geändert');
  expect([...container.querySelectorAll('[role=alert]')].some(alert=>alert.textContent?.includes('Dieser Grund reicht nicht'))).toBe(true);
});

it('explains a rejected justification that was already filled in when deleting', async () => {
  await render('administrator');
  await press('Zeiteintrag löschen');
  await press('Sonstiges');
  await fill('Kurze Begründung','Selbst geändert');
  save.mockResolvedValueOnce({status:'reason_required'});
  await press('Löschen bestätigen');
  expect(save).toHaveBeenCalledOnce();
  expect(inputFor('Kurze Begründung').value).toBe('Selbst geändert');
  expect([...container.querySelectorAll('[role=alert]')].some(alert=>alert.textContent?.includes('Dieser Grund reicht nicht'))).toBe(true);
});

it('explains a rejected backfill reason until the next save attempt and keeps the entry', async () => {
  await render('administrator');
  await press('Zeit hinzufügen');
  await press('Zielperson C2');
  await fill('Beginn','09:15');
  await fill('Grund (freiwillig)','Selbst geändert');
  save.mockResolvedValueOnce({status:'reason_required'});
  await press('Speichern');
  const message='Dieser Grund reicht nicht. Bitte beschreibe kurz, warum du die Zeit nachträgst.';
  expect(within(container).getAllByRole('alert').map(alert=>alert.textContent)).toContain(message);
  const label='Grund der Änderung (Pflicht)';
  expect(inputFor(label).value).toBe('Selbst geändert');
  await fill(label,'');
  await press('Speichern');
  expect(container.textContent).not.toContain(message);
  expect(save).toHaveBeenCalledOnce();
  await fill(label,'Dienst am Montag vergessen');
  await press('Speichern');
  expect(save.mock.calls[1]).toEqual(['backfill',{...save.mock.calls[0]![1],reason:'Dienst am Montag vergessen'}]);
  expect(refresh).toHaveBeenCalledOnce();
});
