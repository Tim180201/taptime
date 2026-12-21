// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createPayrollCapability } from './T123Capability';
import { archiveIds, createArchiveCapability } from './T127Capability';
import { renameSelf, renameEmployee } from './T126Capability';
import { App } from '../src/App';
import { AdminWebApiClient } from '../src/AdminWebApiClient';
import { PersonnelNumberChange, PayrollExportSettings } from '../src/views/PayrollFields';
import TimeRecordsView from '../src/views/TimeRecordsView';
import { defaultRoute, monthTimeWindow } from '../src/navigation';
import type { AdminWebState } from '../src/contracts';
beforeAll(()=>{
  HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  HTMLDialogElement.prototype.close=function(){this.open=false;};
  window.matchMedia=vi.fn().mockImplementation(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
});
afterEach(()=>{cleanup();vi.restoreAllMocks();window.history.replaceState(null,'','/');});
it('keeps a legacy personnel number readable but rejects a new leading hyphen before sending', async () => {
  const cap = await createPayrollCapability();
  cap.numbers.set(renameEmployee, '-001');
  const save = vi.spyOn(cap.coordinator, 'setPersonnelNumber');
  render(<PersonnelNumberChange administration={cap.coordinator} membershipId={renameEmployee}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Personalnummer pflegen' }));
  const input = await screen.findByRole('textbox', { name: 'Personalnummer' });
  expect(input).toHaveValue('-001');
  fireEvent.change(input, { target: { value: '-002' } });
  fireEvent.click(screen.getByRole('button', { name: 'Personalnummer speichern' }));
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent(/Buchstaben.*Ziffer/);
  expect((await cap.coordinator.setPersonnelNumber(renameEmployee, 2, '-002', crypto.randomUUID())).status).toBe('error');
  expect(cap.payrollCommands).toEqual([]);
});

it('qualifies the removal hint when the access list predates a departure in another window', async () => {
  const cap = await createPayrollCapability();
  cap.numbers.set(renameEmployee, null);
  window.history.replaceState(null, '', '/beschaeftigte');
  render(<App administration={cap.coordinator}/>);
  fireEvent.click(await screen.findByRole('tab', { name: 'Zugänge' }));
  const table = await screen.findByRole('table', { name: 'Zugänge' });
  const row = (await within(table).findByText('Clara Beispiel')).closest('tr')!;
  const person = cap.people.find(p => p.id === renameEmployee)!;
  person.active = false;
  person.rowVersion++;
  fireEvent.click(within(row).getByRole('button', { name: 'Personalnummer pflegen' }));
  expect(await screen.findByRole('textbox', { name: 'Personalnummer' }))
    .toHaveAccessibleDescription(/nur bei aktivem Zugang.*entfernen/i);
});

it.each(['administrator', 'standortleitung'] as const)('limits archived payroll to one entry by an administrator (%s)', async role => {
  const { coordinator, api } = await createArchiveCapability(role);
  let number: string | null = null;
  api.readMembershipPayroll = vi.fn(async () => ({
    status: 'succeeded' as const, value: { personnelNumber: number, rowVersion: 3 },
  }));
  api.setPersonnelNumber = vi.fn(async (_token, _actor, _command, _id, _version, value) => {
    number = value;
    return { status: 'succeeded' as const, value: true as const };
  });
  window.history.replaceState(null, '', `/beschaeftigte/${archiveIds.former}?monat=2026-07`);
  render(<App administration={coordinator}/>);
  await screen.findByText('Diese Zeiten können nur noch angesehen werden.');
  expect(screen.queryByRole('button', { name: /Name ändern|Einladung erneut senden|Personalnummer pflegen/ })).toBeNull();
  if (role === 'standortleitung') {
    expect(screen.queryByRole('button', { name: /Personalnummer/ })).toBeNull();
    expect(api.readMembershipPayroll).not.toHaveBeenCalled();
    return;
  }
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Personalnummer' }));
  open();
  const input = await screen.findByRole('textbox', { name: 'Personalnummer' });
  expect(input).toHaveAccessibleDescription(/einmal.*weder ändern noch entfernen/);
  expect(screen.queryByText(/Leer lassen/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Personalnummer speichern' }));
  expect(api.setPersonnelNumber).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '003-A' } });
  fireEvent.click(screen.getByRole('button', { name: 'Personalnummer speichern' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.setPersonnelNumber).toHaveBeenCalledWith('synthetic', archiveIds.self, expect.any(String), archiveIds.former, 3, '003-A');
  open();
  expect(await screen.findByText('003-A')).toBeVisible();
  expect(screen.queryByRole('textbox', { name: 'Personalnummer' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Personalnummer speichern' })).toBeNull();
});

it('T123 carries a duplicate-number HTTP conflict through the real client to its actionable field message',async()=>{
  const cap=await createPayrollCapability();
  const client=new AdminWebApiClient(vi.fn<typeof fetch>(async()=>Response.json({error:{code:'personnel_number_conflict'}},{status:409})));
  vi.spyOn(cap.api,'setPersonnelNumber').mockImplementation((...args)=>client.setPersonnelNumber(...args) as ReturnType<typeof cap.api.setPersonnelNumber>);
  render(<PersonnelNumberChange administration={cap.coordinator} membershipId={renameEmployee}/>);
  fireEvent.click(screen.getByRole('button',{name:'Personalnummer pflegen'}));
  const input=await screen.findByRole('textbox',{name:'Personalnummer'});fireEvent.change(input,{target:{value:'FORMER-001'}});
  fireEvent.click(screen.getByRole('button',{name:'Personalnummer speichern'}));
  await screen.findByText('Diese Personalnummer ist bereits vergeben, möglicherweise an einen ehemaligen Mitarbeiter. Bitte verwenden Sie eine andere Nummer.');
  expect(input).toHaveValue('FORMER-001');expect(input).toHaveAttribute('aria-invalid','true');
});
it('T123 validates without a request, preserves leading zeroes, reuses uncertain requests and clears to null',async()=>{
  const cap=await createPayrollCapability();
  const save=vi.spyOn(cap.coordinator,'setPersonnelNumber').mockResolvedValueOnce({status:'error',message:'Bitte erneut versuchen.'});
  render(<PersonnelNumberChange administration={cap.coordinator} membershipId={renameEmployee}/>);
  fireEvent.click(screen.getByRole('button',{name:'Personalnummer pflegen'}));
  const input=await screen.findByRole('textbox',{name:'Personalnummer'});expect(input).toHaveValue('0002');
  fireEvent.change(input,{target:{value:'A_1'}});fireEvent.click(screen.getByRole('button',{name:'Personalnummer speichern'}));
  expect(input).toHaveAttribute('aria-invalid','true');expect(save).not.toHaveBeenCalled();
  fireEvent.change(input,{target:{value:'0003-A'}});fireEvent.click(screen.getByRole('button',{name:'Personalnummer speichern'}));
  await screen.findByText('Bitte erneut versuchen.');fireEvent.click(screen.getByRole('button',{name:'Personalnummer speichern'}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());expect(save.mock.calls[0]).toEqual(save.mock.calls[1]);
  expect(cap.numbers.get(renameEmployee)).toBe('0003-A');
  fireEvent.click(screen.getByRole('button',{name:'Personalnummer pflegen'}));
  fireEvent.change(await screen.findByRole('textbox',{name:'Personalnummer'}),{target:{value:''}});
  fireEvent.click(screen.getByRole('button',{name:'Personalnummer speichern'}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());expect(cap.numbers.get(renameEmployee)).toBeNull();
});
it('T123 defaults to the monthly export and exposes the missing-number count and maintenance link',async()=>{
  const cap=await createPayrollCapability();
  vi.spyOn(cap.coordinator,'monthClose').mockResolvedValue({month:'2026-09',closedThrough:null,closed:null,eligible:true,overlaps:[],blockers:[],changes:[],nextCursor:null});
  const exportCsv=vi.spyOn(cap.coordinator,'exportTimeRecords').mockResolvedValue();
  const state={...cap.coordinator.getState(),timeWindow:monthTimeWindow('2026-09')!} as Extract<AdminWebState,{status:'ready'}>;
  render(<TimeRecordsView state={state} administration={cap.coordinator} route={{...defaultRoute('lohnexport'),month:'2026-09'}} navigate={vi.fn()}/>);
  expect(screen.getByRole('combobox',{name:'Datei'})).toHaveValue('5');
  await screen.findByText(/1 Person ohne Personalnummer/);
  expect(screen.getByRole('link',{name:'Personalnummern bei den Mitarbeitern pflegen'})).toHaveAttribute('href','/beschaeftigte');
  fireEvent.click(screen.getByRole('button',{name:'CSV herunterladen'}));await waitFor(()=>expect(exportCsv).toHaveBeenCalledWith(5));
  fireEvent.change(screen.getByRole('combobox',{name:'Datei'}),{target:{value:'4'}});
  fireEvent.click(screen.getByRole('button',{name:'CSV herunterladen'}));await waitFor(()=>expect(exportCsv).toHaveBeenLastCalledWith(4));
});
it('T123 changes and clears the optional wage type without changing its leading zeroes',async()=>{
  const cap=await createPayrollCapability();
  render(<PayrollExportSettings administration={cap.coordinator} {...monthTimeWindow('2026-09')!} refreshKey={null} navigate={vi.fn()}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Lohnart pflegen'}));
  const input=await screen.findByRole('textbox',{name:'Lohnart für Arbeitsstunden'});
  fireEvent.change(input,{target:{value:'-1'}});fireEvent.click(screen.getByRole('button',{name:'Lohnart speichern'}));
  expect(cap.payrollCommands).toHaveLength(0);
  fireEvent.change(input,{target:{value:'001'}});fireEvent.click(screen.getByRole('button',{name:'Lohnart speichern'}));
  await screen.findByText('001');expect(cap.payrollCommands[0]?.value).toBe('001');
  fireEvent.click(screen.getByRole('button',{name:'Lohnart pflegen'}));
  fireEvent.change(await screen.findByRole('textbox',{name:'Lohnart für Arbeitsstunden'}),{target:{value:''}});
  fireEvent.click(screen.getByRole('button',{name:'Lohnart speichern'}));await screen.findByText('Nicht angegeben');
  expect(cap.payrollCommands.at(-1)?.value).toBeNull();
});
it('T123 hides payroll actions from location managers and ignores late session results',async()=>{
  window.history.replaceState(null,'','/beschaeftigte');const manager=await createPayrollCapability('standortleitung');
  render(<App administration={manager.coordinator}/>);fireEvent.click(await screen.findByRole('tab',{name:'Zugänge'}));
  await screen.findByRole('table',{name:'Zugänge'});expect(screen.queryByRole('button',{name:'Personalnummer pflegen'})).toBeNull();
  expect((await manager.coordinator.readMembershipPayroll(renameSelf)).status).toBe('error');
  const cap=await createPayrollCapability();let finish!:()=>void;
  vi.spyOn(cap.api,'readMembershipPayroll').mockImplementationOnce(()=>new Promise(resolve=>{finish=()=>resolve({status:'succeeded',value:{personnelNumber:'late',rowVersion:1}});}));
  const pending=cap.coordinator.readMembershipPayroll(renameSelf);await cap.coordinator.signOut();finish();
  expect((await pending).status).toBe('error');expect(cap.coordinator.getState().status).toBe('signed_out');
});

it('T183 shows a former employee’s legacy number verbatim without an edit form', async () => {
  const cap = await createPayrollCapability();
  cap.numbers.set(renameEmployee, '-0007');
  render(<PersonnelNumberChange administration={cap.coordinator} membershipId={renameEmployee} departed />);
  fireEvent.click(screen.getByRole('button', { name: 'Personalnummer' }));
  expect(await screen.findByText('-0007')).toBeVisible();
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
  expect(cap.payrollCommands).toEqual([]);
});

it('T183 keeps the one-time field usable after a duplicate and retains leading zeroes', async () => {
  const cap = await createPayrollCapability();
  cap.numbers.set(renameEmployee, null);
  const save = vi.spyOn(cap.coordinator, 'setPersonnelNumber')
    .mockResolvedValueOnce({ status: 'error', message: 'Diese Personalnummer ist bereits vergeben.' });
  render(<PersonnelNumberChange administration={cap.coordinator} membershipId={renameEmployee} departed />);
  fireEvent.click(screen.getByRole('button', { name: 'Personalnummer' }));
  const input = await screen.findByRole('textbox', { name: 'Personalnummer' });
  const enter = (value: string) => {
    fireEvent.change(input, { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Personalnummer speichern' }));
  };
  enter('-00');
  expect(save).not.toHaveBeenCalled();
  enter('0001');
  expect(await screen.findByRole('alert')).toHaveTextContent('vergeben');
  expect(input).toHaveValue('0001');
  enter('0001-A');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[0]![3]).not.toBe(save.mock.calls[1]![3]);
  expect(cap.numbers.get(renameEmployee)).toBe('0001-A');
});
