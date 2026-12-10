// @vitest-environment jsdom
import {createElement as h} from 'react';
import {render,screen,fireEvent,cleanup,waitFor,within} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {dayStart,shiftMonth} from '../../src/screens/ownTimeCalendar';
import type {MobileOwnTimeQueryResponse} from '@taptime/mobile-work-contract';
import type {MobileWorkCapability} from '../../src/work/contracts';
import type {ProductScanCapability} from '../../src/scan/contracts';
vi.mock('react-native',async()=>({...await vi.importActual<typeof import('react-native')>('react-native-web'),AccessibilityInfo:{announceForAccessibility:vi.fn(),isReduceMotionEnabled:async()=>true,addEventListener:()=>({remove(){}})}}));
vi.mock('../../src/design/ScanRing',()=>({ScanRing:()=>h('div',{'data-testid':'scan-ring'})}));
vi.mock('../../src/design/AppBuildIdentity',()=>({AppBuildIdentity:()=>null}));
const {AccessibilityInfo}=await import('react-native');
const {ScanScreen}=await import('../../src/screens/ScanScreen');
const {TimeCalendar}=await import('../../src/screens/TimeCalendar');
const {LoginScreen}=await import('../../src/screens/LoginScreen');
const {SynchronizationScreen}=await import('../../src/screens/SynchronizationScreen');
const active={timeRecordId:'entry',targetId:'target',source:'canonical' as const,targetType:'customer' as const,targetDisplayName:'Kunde X',status:'started' as const,startedAt:'2026-10-04T06:12:00.000Z',stoppedAt:null,startedVia:'manual' as const,stoppedVia:null,breakStartedAt:null};
const ownTime:MobileOwnTimeQueryResponse={activeRecord:active,records:[],nextCursor:null,windowStartedAt:'2026-09-30T22:00:00.000Z',windowEndedAt:'2026-10-31T23:00:00.000Z'};
const scanState={status:'ready' as const,outcome:null};
const scan={subscribe:()=>()=>{},getState:()=>scanState,scan:vi.fn(),cancel:vi.fn(),retry:vi.fn()} as unknown as ProductScanCapability;
afterEach(()=>{cleanup();vi.clearAllMocks();});
it.each([null,'2026-10-04T08:30:00.000Z'])('puts active actions before NFC and calls the same work capability (%s)',async breakStartedAt=>{
 const state={status:'ready' as const,ownTime:{...ownTime,activeRecord:{...active,breakStartedAt}},targets:{targets:[],nextCursor:null},submitting:false,outcome:null,loadingMore:false};
 const work={subscribe:()=>()=>{},getState:()=>state,refresh:vi.fn(),stopActiveTime:vi.fn(),triggerBreak:vi.fn()} as unknown as MobileWorkCapability;
 render(h(ScanScreen,{actor:'employee',scan,work,signOut:async()=>{},retryRecovery:async()=>{}}));
 const stop=screen.getByRole('button',{name:'Zeit beenden'});
 expect(stop.compareDocumentPosition(screen.getByTestId('scan-ring')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 fireEvent.click(stop);expect(work.stopActiveTime).toHaveBeenCalledOnce();
 fireEvent.click(screen.getByRole('button',{name:breakStartedAt?'Pause beenden':'Pause starten'}));expect(work.triggerBreak).toHaveBeenCalledOnce();
});
it.each(['2026-02','2026-06','2026-10'])('renders fixed rows of seven slots in %s',month=>{
 const end=new Date(dayStart(`${shiftMonth(month,1)}-01`));
 render(h(TimeCalendar,{value:{...ownTime,activeRecord:null,windowEndedAt:end.toISOString()},onRefresh:async()=>{}}));
 expect(screen.getByTestId('calendar-weekdays').children).toHaveLength(7);
 const first=screen.getAllByTestId('calendar-week')[0]!;
 const firstDay=month==='2026-02'?6:month==='2026-06'?0:3;
 expect(first.children[firstDay]?.textContent).toContain('1');
 for(const row of screen.getAllByTestId('calendar-week'))expect(row.children).toHaveLength(7);
 expect(screen.getByText(/Zeiten vom/)).toBeDefined();expect(screen.queryByText(/Abfragezeitraum/)).toBeNull();
});
it('Abnahme LK-9: the calendar shows the selected day, week and month totals from individual bookings', () => {
  const booking = (date: string, startHour: number, minutes: number) => {
    const startedAt = `${date}T${startHour}:00:00Z`;
    const stoppedAt = new Date(Date.parse(startedAt) + minutes * 60_000).toISOString();
    return { ...active, timeRecordId: startedAt, status: 'stopped' as const, startedAt, stoppedAt,
      stoppedVia: 'manual' as const, calendar: { asOf: stoppedAt, workDurationSeconds: minutes * 60,
        breakDurationSeconds: 0, breakIntervals: [] } };
  };
  const records = [booking('2026-10-10', 10, 120), booking('2026-10-28', 10, 60),
    booking('2026-10-31', 10, 30), booking('2026-10-31', 12, 15)];
  render(h(TimeCalendar, { value: { ...ownTime, activeRecord: null, records }, onRefresh: async () => {} }));
  expect(screen.getByText('0:45 h Arbeitszeit · 0:00 h Pause')).toBeDefined();
  const day = screen.getByRole('button', { name: '31.10.2026, 0:45 Stunden' });
  expect(within(day).getByText('0:45')).toBeDefined();
  const week = screen.getByText('Woche vom 26.10.2026').parentElement!;
  expect(within(week).getByText('1:45 h')).toBeDefined();
  const month = screen.getByText('3:45 h').parentElement!;
  expect(within(month).getByText('Oktober 2026')).toBeDefined();
});
it('keeps reported evidence separate from outstanding transfers',()=>{
 const entry={workEventId:'failed',displayName:'Kunde X',occurredAt:'2026-10-04T08:00:00Z',reason:'rejected',reported:true};
 const reported={...scanState,untransferred:[entry]};
 render(h(SynchronizationScreen,{scan:{...scan,getState:()=>reported} as ProductScanCapability}));
 expect(screen.getByText('Wird von der Verwaltung geprüft. Der Originalbeleg bleibt auf dem Handy erhalten.')).toBeDefined();
 expect(screen.queryByText(/sperrt den Kontowechsel/)).toBeNull();
 expect(screen.queryByText(/wartet auf Bestätigung/)).toBeNull();
});
it('announces reset success once without an alert',async()=>{
 render(h(LoginScreen,{signIn:vi.fn(),disabled:false,requestPasswordReset:async()=> 'requested' as const}));
 fireEvent.change(screen.getByLabelText('E-Mail-Adresse'),{target:{value:'test@example.invalid'}});
 fireEvent.click(screen.getByRole('button',{name:'Passwort vergessen'}));
 await screen.findByText(/Wir haben dir eine E-Mail/);
 // The announcement runs in an effect after the text is committed (flaky CI on 09.10.).
 await waitFor(()=>expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1));
 expect(screen.queryByRole('alert')).toBeNull();
});
it('offers a direct administrative stop at the person status with its context',async()=>{
 const {PersonTimeScreen}=await import('../../src/screens/PersonTimeScreen');
 const {TimeEditingContext}=await import('../../src/timeEditing/TimeEditingControls');
 const entry={...active,details:{origin:'nfc' as const,baseRowVersion:1,effectiveRevisionNumber:0,comment:null,changed:false,change:null,overlapsAnotherRecord:false}};
 const context={membershipId:'manager',role:'administrator' as const,online:true,busy:false,targets:[],capability:{save:vi.fn(),subscribe:()=>()=>{},getState:()=>({online:true,busy:false})}};
 render(h(TimeEditingContext.Provider,{value:context},h(PersonTimeScreen,{person:{membershipId:'other',displayName:'Erika Beispiel',role:'employee',location:null,isRunning:true,runningSince:active.startedAt,runningTargetDisplayName:'Kunde X'},value:{...ownTime,activeRecord:entry},onBack:()=>{},onRefresh:async()=>{}})));
 fireEvent.click(screen.getByRole('button',{name:'Zeit beenden'}));
 expect(screen.getByLabelText('Grund (freiwillig)')).toBeDefined();
 expect(screen.getByText(/Erika Beispiel · Kunde X ·/)).toBeDefined();
});

it('does not start a manual action while the NFC operation is in progress',()=>{
 const scanning={status:'scanning' as const};
 const state={status:'ready' as const,ownTime,targets:{targets:[],nextCursor:null},submitting:false,outcome:null,loadingMore:false};
 const work={subscribe:()=>()=>{},getState:()=>state,refresh:vi.fn(),stopActiveTime:vi.fn(),triggerBreak:vi.fn()} as unknown as MobileWorkCapability;
 render(h(ScanScreen,{actor:'employee',scan:{...scan,getState:()=>scanning},work,signOut:async()=>{},retryRecovery:async()=>{}}));
 fireEvent.click(screen.getByRole('button',{name:'Zeit beenden'}));
 expect(work.stopActiveTime).not.toHaveBeenCalled();
});

it.each([['owner',false],['owner',true],['other',true]] as const)('T147b person access with no management authority uses ownership for %s (scope %s)',async (who,scoped)=>{
 const {PersonTimeScreen}=await import('../../src/screens/PersonTimeScreen');
 const {TimeEditingContext}=await import('../../src/timeEditing/TimeEditingControls');
 const clock=vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-10-04T14:00:00Z'));
 const entry={...active,status:'stopped' as const,stoppedAt:'2026-10-04T07:00:00.000Z',
   details:{origin:'manual' as const,baseRowVersion:1,effectiveRevisionNumber:0,comment:null,changed:false,change:null,overlapsAnotherRecord:false}};
 const context={membershipId:'owner',role:'standortleitung' as const,managementScope:scoped?{kind:'location' as const,locationId:'location',locationName:'Nord'}:null,targets:[],online:true,busy:false,
   capability:{save:vi.fn(),subscribe:()=>()=>{},getState:()=>({online:true,busy:false})}};
 try {
   render(h(TimeEditingContext.Provider,{value:context},h(PersonTimeScreen,{person:{membershipId:who,displayName:'Testperson',role:'standortleitung',location:null,isRunning:true,runningSince:entry.stoppedAt,runningTargetDisplayName:active.targetDisplayName},
     value:{...ownTime,windowEndedAt:'2026-10-04T12:00:00.000Z',records:[entry],activeRecord:{...active,timeRecordId:'running',startedAt:entry.stoppedAt,details:entry.details},canManageTime:false},onBack:()=>{},onRefresh:async()=>{}})));
   for(const name of ['Ändern','Zeit hinzufügen','Zeiteintrag löschen']) expect(!!screen.queryByRole('button',{name})).toBe(who==='owner');
   expect(screen.queryByRole('button',{name:'Beenden'})).toBeNull();
 } finally {clock.mockRestore();}
});

it('offers sign-in and password reset as the only login actions', () => {
  render(h(LoginScreen, { signIn: vi.fn(), requestPasswordReset: vi.fn(), disabled: false }));
  expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Anmelden', 'Passwort vergessen']);
  expect(screen.queryByText(/Einladung erhalten/)).toBeNull();
});

it('explains the per-person cooldown when resending an invitation', async () => {
  const { PersonTimeScreen } = await import('../../src/screens/PersonTimeScreen');
  const person = { membershipId: 'other', displayName: 'Testperson', role: 'employee' as const,
    location: null, isRunning: false, runningSince: null, runningTargetDisplayName: null };
  render(h(PersonTimeScreen, { person, value: null, onBack() {}, onRefresh: async () => {},
    onResend: async () => 'invitation_rate_limited' }));
  fireEvent.click(screen.getByRole('button', { name: 'Einladung erneut senden' }));
  expect(await screen.findByText('Eine Einladung an diese Person kann höchstens alle zehn Minuten verschickt werden. Bitte versuche es später erneut.')).toBeDefined();
});

it('only offers to resend the invitation while the person is active', async () => {
  const { PersonTimeScreen } = await import('../../src/screens/PersonTimeScreen');
  const person = { membershipId: 'other', displayName: 'Testperson', role: 'employee' as const,
    location: null, isRunning: false, runningSince: null, runningTargetDisplayName: null };
  const props = { value: null, onBack: vi.fn(), onRefresh: vi.fn(), onResend: vi.fn() };
  const button = { name: 'Einladung erneut senden' };
  const { rerender } = render(h(PersonTimeScreen, { ...props, person: { ...person, departedAt: null } }));
  expect(screen.getByRole('button', button)).toBeDefined();

  rerender(h(PersonTimeScreen, { ...props, person: { ...person, departedAt: '2026-10-04T08:30:00Z' } }));
  expect(screen.queryByRole('button', button)).toBeNull();
});
