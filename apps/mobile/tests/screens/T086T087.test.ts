// @vitest-environment jsdom
import { createCanonicalNfcUidPayload, createTimestamp } from '@taptime/core';
import { act, createElement, useEffect, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AdminSessionSnapshot, AdminSetupApiPort, AdminSetupState } from '../../src/administration/contracts';
import { AdminSetupCoordinator } from '../../src/administration/AdminSetupCoordinator';
import { TapTimeAdministrationApiClient } from '../../src/administration/TapTimeAdministrationApiClient';

const native = vi.hoisted(() => ({ scroll: vi.fn(), reduced: false, headingY: 648 }));
vi.mock('../../src/timeEditing/TimeVoidControls', () => ({ VoidedTimeRows: () => null }));
vi.mock('../../src/timeEditing/TimeEditingControls', () => ({ AddTimeControl: () => null, TimeRecordControls: () => null }));
vi.mock('react-native', () => {
  type Props = { children?: ReactNode; onPress?: () => void; disabled?: boolean; accessibilityRole?: string;
    accessibilityLabel?: string; accessibilityState?: { selected?: boolean }; onLayout?: (event: unknown) => void };
  const element = ({ children, onPress, disabled, accessibilityRole, accessibilityLabel, accessibilityState, onLayout }: Props) => {
    useEffect(() => { onLayout?.({ nativeEvent: { layout: { y: native.headingY, height: 844 } } }); }, []);
    return createElement(onPress ? 'button' : 'div', { onClick: onPress, disabled, role: accessibilityRole,
      'aria-label': accessibilityLabel, 'aria-selected': accessibilityState?.selected }, children);
  };
  return { Modal: element, RefreshControl: () => null, View: element, Text: element, Pressable: element,
    ScrollView: ({ ref, children }: { ref?: Ref<unknown>; children?: ReactNode }) => {
      useImperativeHandle(ref, () => ({ scrollTo: native.scroll })); return createElement('div', {}, children);
    },
    TextInput: ({ value, onChangeText, accessibilityLabel }: { value: string; onChangeText: (value: string) => void; accessibilityLabel: string }) =>
      createElement('input', { value, 'aria-label': accessibilityLabel, onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChangeText(event.target.value) }),
    StyleSheet: { create: (value: unknown) => value }, Platform: { OS: 'android' },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    AccessibilityInfo: { isReduceMotionEnabled: async () => native.reduced, addEventListener: () => ({ remove() {} }) },
  };
});
const { AdminSetupScreen, presentAdminSetupState } = await import('../../src/screens/AdminSetupScreen');
const { CustomersScreen } = await import('../../src/screens/CustomersScreen');
const { TimeCalendar } = await import('../../src/screens/TimeCalendar');
const locationA = '50000000-0000-4000-8000-000000000001';
const customer = { id: '40000000-0000-4000-8000-000000000001', displayName: 'Neuer Kunde', active: true };
const snapshot: AdminSessionSnapshot = { generation: 1, session: { userId: '10000000-0000-4000-8000-000000000001', membershipId: '20000000-0000-4000-8000-000000000001', organizationId: '30000000-0000-4000-8000-000000000001', role: 'standortleitung', nfcSetupAvailable: true, locationsEnabled: true } };
const empty = { status: 'succeeded' as const, organization: { id: snapshot.session.organizationId, name: 'Testbetrieb' }, customers: [] as typeof customer[], nfcTags: [], nextCursor: null };
function harness(locations = [{ id: locationA, displayName: 'Nord' }], administrator = false) {
  let current: AdminSessionSnapshot = administrator
    ? {...snapshot, session:{...snapshot.session, role:'administrator'}} : snapshot;
  const online = vi.fn(async () => true);
  const api = { manageCustomer: vi.fn<NonNullable<AdminSetupApiPort['manageCustomer']>>(async()=>({status:'succeeded'})), readProjection: vi.fn<AdminSetupApiPort['readProjection']>(async () => empty),
    readCustomerCreationProjection: vi.fn<NonNullable<AdminSetupApiPort['readCustomerCreationProjection']>>(async()=>empty),
    readCustomerLocations: vi.fn(async () => ({ status: 'succeeded' as const, locations, nextCursor: null })),
    createCustomer: vi.fn<NonNullable<AdminSetupApiPort['createCustomer']>>(async () => ({ status: 'succeeded', customer })),
    provisionTag: vi.fn<AdminSetupApiPort['provisionTag']>(async () => ({ status: 'succeeded', validationFingerprint:'ABCDEF123456' })) };
  const querySearch=vi.fn(async(kind:string,request:any)=>{
    const page=await (kind==='setup_customers'?api.readCustomerCreationProjection(request.expectedMembershipId,request.cursor,request.search):api.readProjection(request.expectedMembershipId,request.cursor));
    return page.status==='succeeded'?{status:'ready',value:page}:{status:page.status};
  });
  Object.assign(api,{querySearch});
  const nfc = { scan: vi.fn(async () => ({ status: 'captured' as const, payload: createCanonicalNfcUidPayload('04AABBCCDD1122') })), checkCapability: vi.fn(), cancelCapture: vi.fn(), stop: vi.fn() };
  const writer = { write: vi.fn<import('../../src/administration/NfcTagWriter').NfcTagWriter['write']>(async () => ({ status: 'written' })), cancel: vi.fn() };
  const coordinator = new AdminSetupCoordinator({ capture: () => current, isCurrent: candidate => candidate === current, subscribe: () => () => {} },
    nfc, api,
    () => '60000000-0000-4000-8000-000000000001', writer, online);
  return { api, coordinator, online, nfc, writer, replace() { current = { ...snapshot, generation: 2 }; } };
}
let root: Root, container: HTMLDivElement;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); native.scroll.mockClear(); native.reduced = false;
  container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const click = async (label: string) => { const button = [...container.querySelectorAll('button')].find(node => node.textContent === label || node.getAttribute('aria-label') === label); if (!button) throw Error(label); await act(async () => button.click()); };
const fill = async (label: string, value: string) => { await act(async () => fireEvent.change(container.querySelector(`[aria-label="${label}"]`)!, { target: { value } })); };

it.each([1, 2])('T100 creates from Customers and immediately assigns a tag (%s locations)', async count => {
  const h = harness(count === 1 ? undefined : [{ id: locationA, displayName: 'Nord' }, { id: '50000000-0000-4000-8000-000000000002', displayName: 'Süd' }]);
  await h.coordinator.start();
  await act(async () => root.render(createElement(CustomersScreen, { administration: h.coordinator, authorityContext: snapshot.session, work: {readCustomerHours: async () => ({status:'ready', value:{version:'customer-hours.v1',scope:'people',asOf:new Date().toISOString(),customers:[]}})} as unknown as import('../../src/work/contracts').MobileWorkCapability })));
  await click('+ Kunde hinzufügen'); await fill('Name des neuen Kunden', customer.displayName);
  if (count === 2) await click('Nord');
  h.api.readCustomerCreationProjection.mockResolvedValue({ ...empty, customers: [customer] });
  await click('Karte einrichten');
  expect(h.api.createCustomer).toHaveBeenCalledWith({ expectedMembershipId: snapshot.session.membershipId,
    commandId: '60000000-0000-4000-8000-000000000001', displayName: customer.displayName, locationId: locationA });
  expect(h.api.provisionTag).toHaveBeenCalledWith(expect.objectContaining({customerId:customer.id, displayName:customer.displayName}));
  expect(container.textContent).not.toContain('Admin-Web');
});
it('shows the offline hint, preserves the name and never queues or sends a customer command', async () => {
  const h = harness(); await h.coordinator.start();
  await act(async () => root.render(createElement(CustomersScreen, { administration: h.coordinator, authorityContext: snapshot.session, work: {readCustomerHours: async () => ({status:'ready', value:{version:'customer-hours.v1',scope:'people',asOf:new Date().toISOString(),customers:[]}})} as unknown as import('../../src/work/contracts').MobileWorkCapability })));
  await click('+ Kunde hinzufügen'); await fill('Name des neuen Kunden', 'Noch offline');
  h.online.mockResolvedValue(false); await click('Nur anlegen');
  expect(container.textContent).toContain('Du bist offline');
  expect((container.querySelector('[aria-label="Name des neuen Kunden"]') as HTMLInputElement).value).toBe('Noch offline');
  expect(h.api.createCustomer).not.toHaveBeenCalled();
  expect(h.coordinator.getState().status).toBe('ready');
});
it('retries an ambiguous result with the same command and ignores a late response after account change', async () => {
  const h = harness(); await h.coordinator.start();
  h.api.createCustomer.mockResolvedValueOnce({ status: 'transient_failure' });
  await h.coordinator.createCustomer(customer.displayName, locationA);
  await h.coordinator.createCustomer(customer.displayName, locationA);
  expect(h.api.createCustomer.mock.calls[0]).toEqual(h.api.createCustomer.mock.calls[1]);
  let resolve!: (result: Awaited<ReturnType<NonNullable<AdminSetupApiPort['createCustomer']>>>) => void;
  h.api.createCustomer.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const pending = h.coordinator.createCustomer('Spät', locationA);
  await vi.waitFor(() => expect(resolve).toBeDefined()); h.replace(); resolve({ status: 'succeeded', customer }); await pending;
  expect((h.coordinator.getState() as Extract<AdminSetupState, { status: 'ready' }>).outcome).toBeUndefined();
});
it('uses the strict HTTP customer/location contract without altering the existing projection', async () => {
  const request = { post: vi.fn(async (_endpoint: URL, _body: string) => ({ status: 'response' as const, statusCode: 200, contentType: 'application/json',
    body: JSON.stringify({ status: 'succeeded', customer, idempotentRetry: false }) })) };
  const api = new TapTimeAdministrationApiClient('https://test.invalid/', request);
  const command = { expectedMembershipId: snapshot.session.membershipId, commandId: '60000000-0000-4000-8000-000000000001', displayName: customer.displayName, locationId: locationA };
  await expect(api.createCustomer(command)).resolves.toEqual({ status: 'succeeded', customer });
  expect(JSON.parse(request.post.mock.calls[0]![1] as string)).toEqual(command);
  request.post.mockResolvedValueOnce({ status: 'response', statusCode: 400, contentType: 'application/json', body: JSON.stringify({ error: { code: 'location_required' } }) });
  await expect(api.createCustomer(command)).resolves.toEqual({ status: 'location_required' });
});
it.each([false, true])('scrolls a selected calendar day to its measured heading (reduced motion: %s), never on month change', async reduced => {
  native.reduced = reduced;
  const changeMonth = vi.fn();
  const value = { records: [], activeRecord: null, nextCursor: null, windowStartedAt: '2026-09-01T00:00:00.000Z', windowEndedAt: '2026-09-30T22:00:00.000Z' };
  await act(async () => root.render(createElement(TimeCalendar, { value, onMonthChange: changeMonth, onRefresh: async () => {} })));
  expect(native.scroll).not.toHaveBeenCalled();
  const day = container.querySelector('[aria-label^="15.09.2026"]') as HTMLButtonElement;
  await act(async () => day.click());
  expect(native.scroll).toHaveBeenLastCalledWith({ y: native.headingY, animated: !reduced });
  native.scroll.mockClear(); await click('Voriger Monat');
  expect(changeMonth).toHaveBeenCalledWith('2026-08'); expect(native.scroll).not.toHaveBeenCalled();
});

it('T100 removes customer creation from Karten and hides customer actions from employees', async () => {
  const h = harness(); await h.coordinator.start();
  await act(async () => root.render(createElement(AdminSetupScreen, {administration:h.coordinator})));
  await click('Karte einrichten'); expect(container.textContent).not.toContain('+ Neuer Kunde');
  await act(async () => root.render(createElement(CustomersScreen, {administration:h.coordinator,
    authorityContext:{role:'employee'}, work:{} as unknown as import('../../src/work/contracts').MobileWorkCapability})));
  expect(container.textContent).not.toContain('+ Kunde hinzufügen');
});
it('T100 only creates without reading or writing a tag', async () => {
  const h = harness(); await h.coordinator.start();
  await act(async () => root.render(createElement(CustomersScreen, {administration:h.coordinator,
    authorityContext:snapshot.session, work:{} as unknown as import('../../src/work/contracts').MobileWorkCapability})));
  await click('+ Kunde hinzufügen'); await fill('Name des neuen Kunden', customer.displayName);
  h.api.readCustomerCreationProjection.mockResolvedValue({...empty,customers:[customer]});
  await click('Nur anlegen'); expect(h.api.createCustomer).toHaveBeenCalledTimes(1);
  expect(h.api.provisionTag).not.toHaveBeenCalled(); expect(h.nfc.scan).not.toHaveBeenCalled(); expect(h.writer.write).not.toHaveBeenCalled(); expect(container.textContent).toContain('Kunde angelegt');
});

it('T100 retries tag writing without creating another customer', async () => {
  const h=harness(); await h.coordinator.start();
  await act(async()=>root.render(createElement(CustomersScreen,{administration:h.coordinator,
    authorityContext:snapshot.session,work:{} as import('../../src/work/contracts').MobileWorkCapability})));
  await click('+ Kunde hinzufügen'); await fill('Name des neuen Kunden', customer.displayName);
  h.api.readCustomerCreationProjection.mockResolvedValue({...empty,customers:[customer]});
  h.writer.write.mockResolvedValueOnce({status:'failed',reason:'write_failed'});
  await click('Karte einrichten'); expect(container.textContent).toContain('Karte konnte nicht beschrieben');
  await click('Kartenzuordnung erneut versuchen');
  expect(h.api.createCustomer).toHaveBeenCalledTimes(1); expect(h.api.provisionTag).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain('Kunde angelegt. Karte eingerichtet');
  expect(container.textContent).toContain('ohne Echtheitsnachweis');
});
it('T100 reloads a confirmed customer before retrying a failed list refresh, without another insert', async () => {
  const h=harness(); await h.coordinator.start();
  await act(async()=>root.render(createElement(CustomersScreen,{administration:h.coordinator,
    authorityContext:snapshot.session,work:{} as import('../../src/work/contracts').MobileWorkCapability})));
  await click('+ Kunde hinzufügen'); await fill('Name des neuen Kunden', customer.displayName);
  await click('Karte einrichten'); expect(h.nfc.scan).not.toHaveBeenCalled();
  h.api.readCustomerCreationProjection.mockResolvedValue({...empty,customers:[customer]});
  await click('Kartenzuordnung erneut versuchen');
  expect(h.api.createCustomer).toHaveBeenCalledTimes(1); expect(h.api.provisionTag).toHaveBeenCalledTimes(1);
});
it('T100 cancels a running setup scan when leaving Customers', async () => {
  const h=harness(); await h.coordinator.start();
  await act(async()=>root.render(createElement(CustomersScreen,{administration:h.coordinator,
    authorityContext:snapshot.session,work:{} as import('../../src/work/contracts').MobileWorkCapability})));
  await click('+ Kunde hinzufügen'); await fill('Name des neuen Kunden', customer.displayName);
  h.api.readCustomerCreationProjection.mockResolvedValue({...empty,customers:[customer]});
  h.nfc.scan.mockImplementationOnce(()=>new Promise(()=>{}));
  await click('Karte einrichten'); h.nfc.cancelCapture.mockClear();
  await act(async()=>root.render(createElement('div')));
  expect(h.nfc.cancelCapture).toHaveBeenCalledTimes(1);
});

it('T100 finishes Only create even when the following list refresh fails', async () => {
  const h=harness(); await h.coordinator.start();
  await act(async()=>root.render(createElement(CustomersScreen,{administration:h.coordinator,
    authorityContext:snapshot.session,work:{} as import('../../src/work/contracts').MobileWorkCapability})));
  await click('+ Kunde hinzufügen'); await fill('Name des neuen Kunden', customer.displayName);
  await click('Nur anlegen'); expect(h.api.createCustomer).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[aria-label="Name des neuen Kunden"]')).toBeNull();
  expect(container.textContent).toContain('Kunde angelegt');
  expect(h.nfc.scan).not.toHaveBeenCalled();
});

it('T100 recovers customer creation after initial setup loading failed', async () => {
  const h=harness(); h.api.readProjection.mockResolvedValueOnce({status:'unavailable'});
  await h.coordinator.start(); expect(h.coordinator.getState().status).toBe('inactive');
  await act(async()=>root.render(createElement(CustomersScreen,{administration:h.coordinator,
    authorityContext:snapshot.session,work:{} as import('../../src/work/contracts').MobileWorkCapability})));
  await click('+ Kunde hinzufügen'); await fill('Name des neuen Kunden',customer.displayName);
  h.api.readCustomerCreationProjection.mockResolvedValue({...empty,customers:[customer]});
  await click('Nur anlegen'); expect(h.api.createCustomer).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain('Kunde angelegt');
});
it('T100 shows and retries a failed setup reload without losing the name', async () => {
  const h=harness(); h.api.readProjection.mockResolvedValue({status:'unavailable'});
  await h.coordinator.start();
  await act(async()=>root.render(createElement(CustomersScreen,{administration:h.coordinator,
    authorityContext:snapshot.session,work:{} as import('../../src/work/contracts').MobileWorkCapability})));
  await click('+ Kunde hinzufügen'); await fill('Name des neuen Kunden',customer.displayName);
  expect(container.textContent).toContain('Kundeneinrichtung konnte nicht geladen');
  expect(h.api.createCustomer).not.toHaveBeenCalled();
  h.api.readProjection.mockResolvedValue(empty); await click('Erneut laden');
  expect((container.querySelector('[aria-label="Name des neuen Kunden"]') as HTMLInputElement).value).toBe(customer.displayName);
  await click('Nur anlegen'); expect(h.api.createCustomer).toHaveBeenCalledTimes(1);
});

it.each(['succeeded','unavailable'] as const)('T100 keeps confirmed creation during a deferred management reload (%s)',async reloadStatus=>{
 const h=harness();await h.coordinator.start();
 let finishManagement!:(value:{status:'succeeded'})=>void;
 let finishCreation!:(value:{status:'succeeded';customer:typeof customer})=>void;
 let finishReload!:(value:Awaited<ReturnType<AdminSetupApiPort['readProjection']>>)=>void;
 h.api.manageCustomer.mockImplementationOnce(()=>new Promise(resolve=>{finishManagement=resolve;}));
 h.api.createCustomer.mockImplementationOnce(()=>new Promise(resolve=>{finishCreation=resolve;}));
 const management=h.coordinator.manageCustomer('40000000-0000-4000-8000-000000000002',{action:'deactivate'});
 await vi.waitFor(()=>expect(finishManagement).toBeDefined());
 await act(async()=>root.render(createElement(CustomersScreen,{administration:h.coordinator,
   authorityContext:snapshot.session,work:{} as import('../../src/work/contracts').MobileWorkCapability})));
 await click('+ Kunde hinzufügen');await fill('Name des neuen Kunden',customer.displayName);
 await click('Nur anlegen');expect(h.api.createCustomer).toHaveBeenCalledOnce();
 await act(async()=>{finishManagement({status:'succeeded'});await management;});
 h.api.readCustomerCreationProjection.mockResolvedValueOnce({...empty,customers:[customer]})
   .mockImplementationOnce(()=>new Promise(resolve=>{finishReload=resolve;}));
 await act(async()=>finishCreation({status:'succeeded',customer}));
 expect(h.coordinator.getState().status).toBe('loading');
 await act(async()=>finishReload(reloadStatus==='succeeded'?{...empty,customers:[customer]}:{status:'unavailable'}));
 expect(container.textContent).toContain('Kunde angelegt.');
 expect(container.querySelector('[aria-label="Name des neuen Kunden"]')).toBeNull();
 expect(h.api.createCustomer).toHaveBeenCalledOnce();
});
it('T118 confirms the new customer by name and preserves the card projection',async()=>{
 const h=harness();
 const tag={id:locationA,displayName:'Vorhandene Karte',validationFingerprint:'ABCDEF123456',assignmentState:'unassigned' as const,assignmentType:null,targetCustomerId:null,activeAssignmentId:null};
 h.api.readProjection.mockResolvedValue({...empty,nfcTags:[tag],nextCursor:'card-next'});
 const readCustomerCreationProjection=vi.fn(async()=>({...empty,customers:[customer],nextCursor:null}));
 Object.assign(h.api,{readCustomerCreationProjection});await h.coordinator.start();
 await h.coordinator.createCustomer(customer.displayName,locationA);
 expect(readCustomerCreationProjection).toHaveBeenCalledWith(snapshot.session.membershipId,null,customer.displayName);
 expect(h.coordinator.getState()).toMatchObject({status:'ready',projection:{nfcTags:[tag],nextCursor:'card-next'},outcome:{status:'customer_created',refreshFailed:false}});
});

it('keeps the same calm card message through writing and booking and only announces a final success', () => {
  const writing = presentAdminSetupState({status:'writing', projection:empty});
  expect(writing).toEqual({title:'Karte wird eingerichtet …', message:'Bitte nicht wegnehmen.'});
  expect(presentAdminSetupState({status:'submitting', projection:empty})).toEqual(writing);
  const retry = presentAdminSetupState({status:'ready', projection:empty, outcome:{status:'tag_interrupted'}});
  expect(retry.message).toBe('Halte die Karte noch einmal kurz an dein Handy.');
  const result = presentAdminSetupState({status:'ready', projection:empty, outcome:{status:'tag_provisioned',validationFingerprint:'private',cardKind:'uid'}});
  expect(result.title).toBe('Karte eingerichtet');
  expect(result.message).toContain('ohne Echtheitsnachweis');
  expect(JSON.stringify([writing,retry,result])).not.toMatch(/APDU|SUN|Schlüssel|private|UID|ISO.?7816/i);
});

it('confirms an active SUN card on the same target without asking for another tap', () => {
  expect(presentAdminSetupState({status:'ready',projection:empty,
    outcome:{status:'tag_provisioned',validationFingerprint:'private',cardKind:'sun',alreadyConfigured:true}}))
    .toEqual({title:'Karte ist bereits eingerichtet.',message:'Karte mit Echtheitsnachweis. Die bisherige Zuordnung bleibt erhalten.'});
});

it('keeps the selected customer available through removal, SUN reuse and immediate setup on the same screen', async () => {
  const h = harness(undefined, true);
  let assignment: string | null = 'original';
  const tag = {id:'card',displayName:'Eingang',validationFingerprint:'ABCDEF123456'};
  // The actual setup_tags page never includes setup_customers and vice versa.
  h.api.readProjection.mockImplementation(async () => ({...empty,nfcTags:[{...tag,
    assignmentState:assignment ? 'assigned' : 'unassigned', assignmentType:assignment ? 'work' : null,
    targetCustomerId:assignment ? customer.id : null, activeAssignmentId:assignment}]}));
  h.api.readCustomerCreationProjection.mockResolvedValue({...empty,customers:[customer]});
  const removeTag = vi.fn(async () => { assignment = null; return {status:'succeeded',removedAt:new Date().toISOString()}; });
  const reuseTag = vi.fn(async () => { assignment = 'replacement'; return {status:'succeeded',validationFingerprint:tag.validationFingerprint}; });
  const inspectSetupTag = vi.fn(async () => ({status:'succeeded',cardKind:'sun',nfcTagId:tag.id,activeAssignmentId:assignment}));
  const sunRound = vi.fn();
  Object.assign(h.api,{removeTag,reuseTag,inspectSetupTag,sunRound});
  Object.assign(h.nfc,{scanWithTagAction:async (action:import('../../src/nfc/IosNfcSession').CapturedTagAction) => {
    const capture = {...await h.nfc.scan(), capturedAt:createTimestamp('2026-07-14T08:30:00.000Z')};
    await action(capture,undefined,{reviewPersonalisation:vi.fn(),connect:vi.fn(),transceive:vi.fn(),close:vi.fn()});
    return capture;
  }});
  await h.coordinator.start();
  await act(async () => root.render(createElement(AdminSetupScreen,{administration:h.coordinator})));
  await click('Karte einrichten');
  await click('Abbrechen');
  await click('Karte Eingang entfernen');
  await click('Entfernen bestätigen');
  expect(removeTag).toHaveBeenCalledOnce();
  expect(h.coordinator.getState()).toMatchObject({projection:{customers:[customer]}});
  await click('Karte einrichten');
  await click(customer.displayName);
  await click('Karte einrichten');
  expect(reuseTag).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({customerId:customer.id}));
  expect(container.textContent).toContain('Karte eingerichtet');
  expect(container.textContent).not.toContain('Karte entfernt.');
  expect(h.coordinator.getState()).toMatchObject({projection:{customers:[customer],nfcTags:[{activeAssignmentId:'replacement'}]}});
  await click('Karte einrichten');
  await click(customer.displayName);
  await click('Karte einrichten');
  expect(container.textContent).toContain('Karte ist bereits eingerichtet.');
  expect(inspectSetupTag).toHaveBeenCalledTimes(2);
  expect(h.writer.write).not.toHaveBeenCalled();
  expect(sunRound).not.toHaveBeenCalled();
  await click('Karte einrichten');
  await act(async () => { await h.coordinator.querySearch('setup_customers',{kind:'customers',search:'Neuer',cursor:null}); });
  expect(container.textContent).toContain('NFC-Karte einrichten');
});

it('promises a retry without the card only when the registration command is still pending', () => {
  const failed = {status:'ready' as const,projection:empty,outcome:{status:'request_failed' as const}};
  expect(presentAdminSetupState(failed).message).not.toContain('nicht erneut antippen');
  expect(presentAdminSetupState({...failed,pendingTag:{customerId:customer.id,displayName:'Eingang'}}).message)
    .toContain('nicht erneut antippen');
});

it('distinguishes namesakes even with matching short IDs and assigns the selected customer',async()=>{
  const h=harness();
  const second={...customer,id:'40000000-0000-4000-8001-000000000001'};
  const third={...customer,id:'40000000-0000-4000-8000-000000000003'};
  h.api.readCustomerCreationProjection.mockResolvedValue({...empty,customers:[customer,second,third]});
  await h.coordinator.start();
  await act(async()=>root.render(createElement(AdminSetupScreen,{administration:h.coordinator})));
  await click('Karte einrichten');
  const labels=[...container.querySelectorAll('button')].map(b=>b.textContent!).filter(t=>t.startsWith(customer.displayName));
  expect(new Set(labels).size).toBe(3);
  expect(labels[1]).toContain('8001');
  await click(labels[1]);
  await click('Karte einrichten');
  expect(h.api.provisionTag).toHaveBeenCalledWith(expect.objectContaining({customerId:second.id,displayName:customer.displayName}));
});

it('explains changed contents without claiming another card or a registration result',()=>{
  const changed=presentAdminSetupState({status:'ready',projection:empty,outcome:{status:'tag_write_failed',reason:'tag_changed'}});
  expect(changed.message).toContain('Karte oder ihr Inhalt');
  expect(changed.title).not.toContain('registriert');
  const cancelled=presentAdminSetupState({status:'ready',projection:empty,outcome:{status:'cancelled'}});
  expect(cancelled.message).not.toContain('keine Kartendaten gesendet');
});

it('T181 long namesakes retain the selected identifier and report a plain card',async()=>{
  const h=harness();
  const name='Beispiel '.repeat(12).trim();
  const a={...customer,displayName:name}, b={...a,id:'40000000-0000-4000-8000-000000000002'};
  h.api.readCustomerCreationProjection.mockResolvedValue({...empty,customers:[a,b,{...a,id:locationA,active:false}]});
  await h.coordinator.start();
  await act(async()=>root.render(createElement(AdminSetupScreen,{administration:h.coordinator})));
  await click('Karte einrichten');
  const label=name+' · Kennung '+b.id.slice(-6);
  await click(label);
  const options=[...container.querySelectorAll('[role="button"]')].filter(o=>o.textContent?.startsWith(name));
  expect(options.map(o=>[o.textContent,o.getAttribute('aria-selected')])).toEqual([
    [name+' · Kennung '+a.id.slice(-6),'false'],[label,'true'],
  ]);
  await click('Karte einrichten');
  expect(h.api.provisionTag).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({customerId:b.id}));
  expect(container.textContent).toContain('Karte ohne Echtheitsnachweis.');
  expect(container.textContent).not.toContain('ABCDEF123456');
});

it('T181 customer creation reports missing proof without an extra step',async()=>{
  const h=harness();
  await h.coordinator.start();
  await act(async()=>root.render(createElement(CustomersScreen,{administration:h.coordinator,authorityContext:snapshot.session,
    work:{readCustomerHours:async()=>({status:'ready',value:{version:'customer-hours.v1',scope:'people',asOf:new Date().toISOString(),customers:[]}})} as unknown as import('../../src/work/contracts').MobileWorkCapability})));
  await click('+ Kunde hinzufügen'); await fill('Name des neuen Kunden',customer.displayName);
  h.api.readCustomerCreationProjection.mockResolvedValue({...empty,customers:[customer]});
  await click('Karte einrichten');
  expect(h.api.provisionTag).toHaveBeenCalledOnce();
  expect(container.textContent).toContain('Kunde angelegt. Karte eingerichtet. Karte ohne Echtheitsnachweis.');
});
