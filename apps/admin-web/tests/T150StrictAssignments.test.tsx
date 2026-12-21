// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AdminWebApiClient } from '../src/AdminWebApiClient';
import { reviewReasonLabel } from '../src/viewHelpers';
import SetupView, { StrictAssignments } from '../src/views/SetupView';

afterEach(cleanup);
it('uses the bound portal commands and opts into the new review contract', async () => {
  const request = vi.fn<typeof fetch>(async () => Response.json({enabled:false,unassignedCount:2,updateRequiredCount:0}));
  const client = new AdminWebApiClient(request);
  const expectedMembershipId = '00000000-0000-4000-8000-000000000001';
  const commandId = '00000000-0000-4000-8000-000000000002';
  const change = {expectedMembershipId,commandId,enabled:true};
  expect((await client.strictAssignments('token',{expectedMembershipId})).status).toBe('succeeded');
  expect((await client.strictAssignments('token',change)).status).toBe('succeeded');
  await client.reviewItems('token',expectedMembershipId,null);
  expect(request.mock.calls.map(([path])=>path)).toEqual(['/v1/administration/strict-assignments/query',
    '/v1/administration/strict-assignments/change','/v5/administration/review-items/query']);
  expect(request.mock.calls[1]?.[1]?.body).toBe(JSON.stringify(change));
  expect(request.mock.calls[2]?.[1]).toMatchObject({headers:{Accept:'application/vnd.taptime.time-details.v4+json'}});
  expect((await client.strictAssignments('token',{...change,commandId:''})).status).toBe('invalid_response');
  expect(request).toHaveBeenCalledTimes(3);
});

it.each(['administrator','standortleitung'] as const)('shows the organization switch only to administrators (%s)', async role => {
  const strictAssignments = vi.fn(async () => ({enabled:false,unassignedCount:0,updateRequiredCount:0}));
  const state = {status:'ready',role,membershipId:'member',managementScope:{kind:'locations'},assignableLocations:[],
    projection:{organization:{id:'org',name:'Betrieb'},nfcTags:[],customers:[]},reassignmentIntent:null,
    sections:{setup:{status:'ready'}},locationSetup:null};
  render(<SetupView state={state as never} administration={{strictAssignments} as never}/>);
  await screen.findByRole('tab',{name:'Kunden und Projekte'});
  if (role === 'administrator') await screen.findByRole('button',{name:/einschalten/i});
  else expect(screen.queryByRole('region',{name:'Strenge Zuordnung'})).toBeNull();
  expect(strictAssignments).toHaveBeenCalledTimes(role==='administrator'?1:0);
});
it('warns before activation and waits for the server to confirm each change', async () => {
  const strictAssignments = vi.fn(async (enabled = false) => ({ enabled, unassignedCount: 2, updateRequiredCount: 0 }));
  render(<StrictAssignments load={strictAssignments}/>);
  const enable = await screen.findByRole('button', { name: /einschalten/i });
  expect(screen.getByText(/2 Mitarbeiter.*keine Zuordnung/)).toBeTruthy();
  expect(strictAssignments).toHaveBeenCalledTimes(1);
  fireEvent.click(enable);
  await screen.findByText(/App.*mit Netz.*öffnen.*Offline-Freigabe/);
  fireEvent.click(await screen.findByRole('button', { name: /ausschalten/i }));
  await screen.findByRole('button', { name: /einschalten/i });
  expect(strictAssignments.mock.calls).toEqual([[],[true],[false]]);
});
it('never offers activation without a confirmed count', async () => {
  render(<StrictAssignments load={async () => null}/>);
  await screen.findByRole('button', { name: /erneut/i });
  expect(screen.queryByRole('button', { name: /einschalten/i })).toBeNull();
});
it('explains why an unassigned card needs review', () => {
  expect(reviewReasonLabel('target_not_assigned', { employeeDisplayName: 'Ada' })).toMatch(/Ada.*nicht zugeordnet/);
});

it.each(['projectBusy','locationSetupBusy'])('refreshes the preflight count across changes to %s', async field => {
  let unassignedCount = 0;
  const strictAssignments = vi.fn(async () => ({enabled:false,unassignedCount,updateRequiredCount:0}));
  const administration = {strictAssignments};
  const setup = (busy:boolean) => <SetupView administration={administration as never} state={{
    status:'ready',role:'administrator',membershipId:'member',managementScope:{kind:'locations'},assignableLocations:[],
    projection:{organization:{id:'org',name:'Betrieb'},nfcTags:[],customers:[]},reassignmentIntent:null,
    sections:{setup:{status:'ready'}},locationSetup:null,[field]:busy,
  } as never}/>;
  const page = render(setup(false));
  await screen.findByText(/0 Mitarbeiter haben/);
  page.rerender(setup(true));
  expect(screen.queryByRole('button',{name:/einschalten/i})).toBeNull();
  unassignedCount = 1;
  page.rerender(setup(false));
  await screen.findByText(/1 Mitarbeiter hat/);
  expect(screen.getByRole('button',{name:/einschalten/i})).toBeTruthy();
});

it('counts devices before activation and rechecks without changing the setting', async () => {
  const load = vi.fn().mockResolvedValueOnce({enabled:false,unassignedCount:0,updateRequiredCount:2})
    .mockResolvedValueOnce({enabled:false,unassignedCount:0,updateRequiredCount:0})
    .mockResolvedValueOnce({enabled:false,unassignedCount:0,updateRequiredCount:1});
  render(<StrictAssignments load={load}/>);
  await screen.findByText(/2 Geräten.*aktualisieren/);
  expect(screen.queryByRole('button',{name:/einschalten/i})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:/erneut prüfen/i}));
  fireEvent.click(await screen.findByRole('button',{name:/einschalten/i}));
  await screen.findByText(/1 Gerät .*aktualisieren/);
  expect(screen.queryByRole('button',{name:/einschalten/i})).toBeNull();
  expect(load.mock.calls).toEqual([[],[undefined],[true]]);
});

it('shows the current device count if activation loses the race against an old app',async()=>{
  const state = {enabled:false,unassignedCount:0,updateRequiredCount:1};
  const client = new AdminWebApiClient(async()=>Response.json(state,{status:409}));
  const request = {enabled:true,expectedMembershipId:'00000000-0000-4000-8000-000000000001',
    commandId:'00000000-0000-4000-8000-000000000002'};
  expect(await client.strictAssignments('token',request)).toEqual({status:'succeeded',value:state});
});
