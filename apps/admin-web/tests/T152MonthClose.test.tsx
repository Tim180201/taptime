// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {afterEach,expect,it,vi} from 'vitest';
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
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});
function setup(page:MonthClosePage){
  const monthClose=vi.fn<NonNullable<AdminWebCapability['monthClose']>>().mockResolvedValue(page);
  const send=vi.fn(async()=>{}),navigate=vi.fn();
  render(<MonthClose administration={{monthClose} as unknown as AdminWebCapability} month={month}
    refreshKey="key" navigate={navigate} exportAction={(disabled,run)=>
      <button disabled={disabled} onClick={()=>run(send)}>Lohnexport</button>}/>);
  return {monthClose,send,navigate};
}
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
  fireEvent.click(screen.getByText('Monat abschließen'));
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
