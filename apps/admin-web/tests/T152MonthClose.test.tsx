// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {afterEach,beforeAll,expect,it,vi} from 'vitest';
import type {MonthClosePage} from '@taptime/time-review-contract';
import {correctionCsv,MonthClose} from '../src/views/MonthClose';
import {reviewReasonLabel} from '../src/viewHelpers';
import {AdminWebApiClient} from '../src/AdminWebApiClient';
import type {AdminWebCapability} from '../src/contracts';

const month='2026-03',id='10000000-0000-4000-8000-000000000001';
const open:MonthClosePage={month,eligible:true,closedThrough:null,closed:null,blockers:[],overlaps:['Kim'],changes:[],nextCursor:null};
const closed:MonthClosePage={...open,eligible:false,closedThrough:month,closed:{people:1,seconds:3600,actor:'Lena',at:'2026-04-04T08:00:00.000Z'}};
const row={id,at:'2026-04-05T07:00:00.000000Z',person:'=A1',actor:'Lena',reason:' +1;"Termin"',before:{
  startedAt:'2026-03-01T10:00:00.000Z',stoppedAt:'2026-03-01T11:00:00.000Z',workMode:null,target:'Kurs'},after:null,deltaSeconds:-3600};
beforeAll(()=>{
  HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  HTMLDialogElement.prototype.close=function(){this.open=false;};
});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});
function setup(page:MonthClosePage){
  const monthClose=vi.fn<NonNullable<AdminWebCapability['monthClose']>>().mockResolvedValue(page);
  const send=vi.fn(async()=>{}),navigate=vi.fn();
  const administration={monthClose} as unknown as AdminWebCapability;
  const view=(selected:string)=><MonthClose administration={administration} month={selected}
    refreshKey="key" navigate={navigate} exportAction={(disabled,run)=>
      <button disabled={disabled} onClick={()=>run(send)}>Lohnexport</button>}/>;
  const {rerender}=render(view(month));
  return {monthClose,send,navigate,select:(selected:string)=>rerender(view(selected))};
}
function confirmClose(button:HTMLElement) {
  fireEvent.click(button);
  fireEvent.click(screen.getByRole('button',{name:'Endgültig abschließen'}));
}

it.each(['cancel','escape','month'] as const)('shows the first close and all overlap names, dismisses on %s without sending',async action=>{
  const {monthClose,select}=setup({...open,overlaps:['Kim','Sam']});
  const trigger=await screen.findByText('Monat abschließen');
  fireEvent.click(trigger);
  const dialog=screen.getByRole('alertdialog',{name:'März 2026 abschließen?'});
  const cancel=within(dialog).getByRole('button',{name:'Abbrechen'});
  expect(cancel).toHaveFocus();
  for (const text of ['ganzen Betrieb','nur Administratoren','Grund','nicht wieder öffnen','alle früheren Monate','Kim, Sam']) {
    expect(dialog).toHaveTextContent(text);
  }
  expect(monthClose.mock.calls).toEqual([[month,'query']]);
  if (action==='cancel') fireEvent.click(cancel);
  if (action==='escape') fireEvent(dialog,new Event('cancel',{cancelable:true}));
  if (action==='month') {
    monthClose.mockResolvedValueOnce({...open,month:'2026-04'});
    select('2026-04');
    await screen.findByText('Monat abschließen');
  }
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(monthClose.mock.calls).toEqual(action==='month' ? [[month,'query'],['2026-04','query']] : [[month,'query']]);
});

it('sends the displayed version exactly once on final confirmation even on double click',async()=>{
  const version='a'.repeat(64);
  const {monthClose}=setup({...open,closedThrough:'2026-02',overlapVersion:version});
  fireEvent.click(await screen.findByText('Monat abschließen'));
  const dialog=screen.getByRole('alertdialog');
  expect(dialog).not.toHaveTextContent('früheren Monate');
  expect(monthClose.mock.calls).toEqual([[month,'query']]);
  monthClose.mockResolvedValueOnce({...open,closedThrough:'2026-02',overlapVersion:version}).mockResolvedValueOnce(closed);
  const confirm=within(dialog).getByRole('button',{name:'Endgültig abschließen'});
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await screen.findByText(/Abgeschlossen am/);
  expect(monthClose.mock.calls).toEqual([[month,'query'],[month,'query'],[month,'close',null,version]]);
});

it('links blockers, includes earlier months, suppresses the button and leaves export available',async()=>{
  const {send,navigate}=setup({...open,eligible:false,blockers:[
    {kind:'running',person:'Pia',count:1,membershipId:id,month:'2026-02'},
    {kind:'recovery',person:'Ali',count:2,membershipId:id,month}]});
  await screen.findByText(/3 offene Fälle/);
  expect(screen.queryByText('Monat abschließen')).toBeNull();
  fireEvent.click(screen.getByRole('link',{name:/Pia/}));
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining({personId:id,month:'2026-02'}));
  expect(screen.getByRole('link',{name:/Ali/})).toHaveAttribute('href','/pruefungen?monat='+month+'&mitarbeiter='+id+'&fall=recovery');
  fireEvent.click(screen.getByText('Lohnexport')); await waitFor(()=>expect(send).toHaveBeenCalledOnce());
});
it('shows overlap names before export and close, then the saved receipt and corrections',async()=>{
  const {monthClose,send}=setup(open);
  await screen.findByText(/Überschneidende Zeiten bei Kim/);
  fireEvent.click(screen.getByText('Lohnexport')); await waitFor(()=>expect(send).toHaveBeenCalledOnce());
  monthClose.mockResolvedValueOnce(open).mockResolvedValueOnce({...closed,changes:[row]});
  confirmClose(screen.getByText('Monat abschließen'));
  await screen.findByText(/Abgeschlossen am .*Lena/);
  expect(monthClose).toHaveBeenLastCalledWith(month,'close');
  expect(screen.getByText('-1,00')).toBeVisible();
  expect(screen.queryByText('Monat abschließen')).toBeNull();
  expect(screen.getByText('Korrekturen als CSV')).toBeEnabled();
  expect(reviewReasonLabel('month_closed')).toContain('nach dem Monatsabschluss');
});
it('requires newly discovered overlaps to be shown before downloading and excludes partial CSV data',async()=>{
  const {monthClose,send}=setup({...closed,changes:[row]});
  const csv=await screen.findByText('Korrekturen als CSV');
  monthClose.mockResolvedValueOnce({...closed,changes:[row],nextCursor:{id,at:row.at}}).mockResolvedValueOnce(null);
  fireEvent.click(csv);
  await screen.findByText(/nicht vollständig geladen/);
  expect(monthClose).toHaveBeenLastCalledWith(month,'query',{id,at:row.at});
  monthClose.mockResolvedValueOnce({...closed,overlaps:['Sam']});
  fireEvent.click(screen.getByText('Lohnexport'));
  await screen.findByText(/Überschneidende Zeiten bei Sam/);
  expect(send).not.toHaveBeenCalled();
});
it('rechecks authority and downloads the new first page even when the displayed page was complete',async()=>{
  const {monthClose}=setup({...closed,changes:[row]});
  const csv=await screen.findByText('Korrekturen als CSV');
  const createObjectURL=vi.fn((_blob:Blob)=>'blob:test');
  vi.stubGlobal('URL',{createObjectURL,revokeObjectURL:vi.fn()});
  const download=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  monthClose.mockResolvedValueOnce(null);
  fireEvent.click(csv);
  await screen.findByText(/nicht vollständig geladen/);
  expect(download).not.toHaveBeenCalled();
  monthClose.mockResolvedValueOnce({...closed,changes:[{...row,reason:'Neu geprüft'}]});
  fireEvent.click(csv);
  await waitFor(()=>expect(download).toHaveBeenCalledOnce());
  const reader=new FileReader();
  const text=await new Promise(resolve=>{
    reader.onload=()=>resolve(reader.result);
    reader.readAsText(createObjectURL.mock.calls[0]![0]);
  });
  expect(text).toContain('Neu geprüft');
  expect(text).not.toContain('Termin');
});
it('quotes formulas, embedded delimiters and quotes without changing a negative numeric delta',()=>{
  const text=correctionCsv([row]);
  expect(text).toContain('"\'=A1"');
  expect(text).toContain('"\' +1;""Termin"""');
  expect(text).toContain('"-1,00"');
});
it('collects all notice pages with read-only requests and rejects non-advancing offsets',async()=>{
  const input={expectedMembershipId:id,month,cursor:null};
  const fetcher=vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({status:'ready',...closed,nextNoticeOffset:1}))
    .mockResolvedValueOnce(Response.json({status:'ready',...closed,overlaps:['Sam']}))
    .mockResolvedValueOnce(Response.json({status:'ready',...closed,nextNoticeOffset:2}));
  const client=new AdminWebApiClient(fetcher);
  expect(await client.monthClose('a',input,true)).toMatchObject({status:'succeeded',value:{overlaps:['Kim','Sam']}});
  expect(fetcher.mock.calls[1]![0]).toBe('/v1/administration/month-close/query');
  expect(JSON.parse(String(fetcher.mock.calls[1]![1]?.body))).toEqual({...input,noticeOffset:1});
  expect(await client.monthClose('a',input,false)).toMatchObject({status:'invalid_response'});
});
it('rejects a response for a different month and calls only the requested endpoint',async()=>{
  const fetcher=vi.fn<typeof fetch>(async()=>Response.json({status:'ready',...closed}));
  const client=new AdminWebApiClient(fetcher);
  const request={expectedMembershipId:id,month,cursor:null};
  expect(await client.monthClose('a',request,true)).toMatchObject({status:'succeeded',value:closed});
  expect(await client.monthClose('a',{...request,month:'2026-04'},false)).toMatchObject({status:'invalid_response'});
  expect(fetcher.mock.calls.map(([url])=>String(url))).toEqual(['/v1/administration/month-close','/v1/administration/month-close/query']);
});

// VORPRUEFUNG T-152 F2
it.each([
  ['Zeitumstellung','2026-10-25T00:15:00.000Z','2026-10-25T00:45:00.000Z','2026-10-25T01:15:00.000Z','2026-10-25T01:45:00.000Z'],
  ['Sekunden','2026-03-10T10:15:00.000Z','2026-03-10T10:45:00.000Z','2026-03-10T10:15:30.000Z','2026-03-10T10:45:30.000Z'],
])('F2 unterscheidet Vorher und Nachher in der CSV bei %s',(_,start,end,newStart,newEnd)=>{
  const change={...row,person:'Test',reason:'Zeit verschoben',deltaSeconds:0,
    before:{...row.before,startedAt:start,stoppedAt:end},after:{...row.before,startedAt:newStart,stoppedAt:newEnd}};
  const [,before,after]=correctionCsv([change]).split('\r\n')[1]!.split(';');
  expect(before).toContain('Kurs');
  expect(after).toContain('Kurs');
  expect(after).not.toEqual(before);
});

it('Vorprüfung unterbricht den Abschluss bei einer seit dem Laden neuen Überschneidung',async()=>{
  const {monthClose}=setup({...open,overlaps:[]});
  const button=await screen.findByText('Monat abschließen');
  monthClose.mockResolvedValueOnce(open);
  confirmClose(button);
  await screen.findByText(/Überschneidende Zeiten bei Kim/);
  expect(monthClose.mock.calls.map(args=>args[1])).toEqual(['query','query']);
  monthClose.mockResolvedValueOnce(open).mockResolvedValueOnce(closed);
  confirmClose(button);
  await screen.findByText(/Abgeschlossen am/);
  expect(monthClose).toHaveBeenLastCalledWith(month,'close');
});

it('Vorprüfung prüft neue laufende Zeiten vor dem Abschluss erneut',async()=>{
  const {monthClose}=setup(open);
  const button=await screen.findByText('Monat abschließen');
  monthClose.mockResolvedValueOnce({...open,eligible:false,blockers:[
    {kind:'running',person:'Pia',count:1,membershipId:id,month}]});
  confirmClose(button);
  await screen.findByText(/1 offener Fall/);
  expect(monthClose.mock.calls.map(args=>args[1])).toEqual(['query','query']);
  expect(screen.queryByText('Monat abschließen')).toBeNull();
});

it('Vorprüfung lädt für die CSV auch die dritte Korrekturseite einmal und in Reihenfolge',async()=>{
  const {monthClose}=setup({...closed,changes:[row]});
  const csv=await screen.findByText('Korrekturen als CSV');
  const createObjectURL=vi.fn((_blob:Blob)=>'blob:test');
  vi.stubGlobal('URL',{createObjectURL,revokeObjectURL:vi.fn()});
  const click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  for(const n of [3,2,1]){
    const change={...row,id:id.slice(0,-1)+n,reason:'Seite '+n};
    monthClose.mockResolvedValueOnce({...closed,changes:[change],nextCursor:n>1?{id:change.id,at:change.at}:null});
  }
  fireEvent.click(csv);
  await waitFor(()=>expect(click).toHaveBeenCalledOnce());
  const reader=new FileReader();
  const text=await new Promise(resolve=>{
    reader.onload=()=>resolve(reader.result);
    reader.readAsText(createObjectURL.mock.calls[0]![0]);
  });
  expect(String(text).match(/Seite \d/g)).toEqual(['Seite 3','Seite 2','Seite 1']);
});

it('shows both occurrences of a repeated local time and seconds in the correction table',async()=>{
  setup({...closed,changes:[{...row,deltaSeconds:0,
    before:{...row.before,startedAt:'2026-10-25T00:15:30.000Z',stoppedAt:'2026-10-25T00:45:30.000Z'},
    after:{...row.before,startedAt:'2026-10-25T01:15:30.000Z',stoppedAt:'2026-10-25T01:45:30.000Z'}}]});
  const times=await screen.findAllByText(/Kurs .*02:15:30.*02:45:30/);
  expect(times).toHaveLength(2);
  expect(times[0]!.textContent).not.toEqual(times[1]!.textContent);
});

it('shows changed notices returned under lock and only retries on another click',async()=>{
  const {monthClose}=setup({...open,overlaps:[]});
  const button=await screen.findByText('Monat abschließen');
  const updated={...open,overlapVersion:'a'.repeat(64)};
  monthClose.mockResolvedValueOnce({...open,overlaps:[]}).mockResolvedValueOnce(updated);
  confirmClose(button);
  await screen.findByText(/Überschneidende Zeiten bei Kim/);
  expect(screen.getByRole('alert')).toHaveTextContent('Der Monat ist noch offen');
  expect(screen.queryByText(/Abgeschlossen am/)).toBeNull();
  expect(monthClose).toHaveBeenCalledTimes(3);
  monthClose.mockResolvedValueOnce(updated).mockResolvedValueOnce(closed);
  confirmClose(button);
  await screen.findByText(/Abgeschlossen am/);
  expect(monthClose).toHaveBeenLastCalledWith(month,'close',null,updated.overlapVersion);
});

it('rechecks the version even when the new person has the same name',async()=>{
  const {monthClose}=setup({...open,overlapVersion:'a'.repeat(64)});
  const button=await screen.findByText('Monat abschließen');
  monthClose.mockResolvedValueOnce({...open,overlapVersion:'b'.repeat(64)});
  confirmClose(button);
  await screen.findByText(/Überschneidungen haben sich geändert/);
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(button).toBeEnabled();
  expect(monthClose.mock.calls.map(args=>args[1])).toEqual(['query','query']);
});

it('does not combine different overlap versions across pages or repeat a version on reads',async()=>{
  const input={expectedMembershipId:id,month,cursor:null};
  const fetcher=vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({status:'ready',...open,overlapVersion:'b'.repeat(64),nextNoticeOffset:1}))
    .mockResolvedValueOnce(Response.json({status:'ready',...open,overlapVersion:'c'.repeat(64)}));
  const client=new AdminWebApiClient(fetcher);
  const request={...input,overlapVersion:'a'.repeat(64)};
  expect(await client.monthClose('a',request,true)).toMatchObject({status:'invalid_response'});
  expect(JSON.parse(String(fetcher.mock.calls[0]![1]?.body))).toEqual(request);
  expect(JSON.parse(String(fetcher.mock.calls[1]![1]?.body))).toEqual({...input,noticeOffset:1});
});
