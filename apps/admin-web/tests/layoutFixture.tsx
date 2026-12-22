import {createArchiveCapability} from './T127Capability';
import {createPayrollCapability} from './T123Capability';
import {createRenameCapability} from './T126Capability';
import {createMonthRaceCapability} from './T122cCapability';
import {customerSearch,stateSearch} from './searchFixtures';
import { PasswordResetPage } from '../src/PasswordResetPage';
import { createRoot } from 'react-dom/client';
import { App } from '../src/App';
import { WelcomePage } from '../src/WelcomePage';
import { createApplicationPage } from '../src/ApplicationRoot';
import type { AdminWebCapability, AdminWebState, SafeTimeRecord } from '../src/contracts';
const organization = { id: '30000000-0000-4000-8000-000000000001', name: 'Taptura' };
const customer = {
  id: '40000000-0000-4000-8000-000000000001',
  displayName: 'Werkstatt',
  active: true,
};
const tag = {
  id: '50000000-0000-4000-8000-000000000001',
  displayName: 'Eingang',
  validationFingerprint: 'A1B2C3D4E5F6',
  assignmentState: 'assigned' as const,
  assignmentType: 'work' as const,
  targetCustomerId: customer.id,
  activeAssignmentId: '60000000-0000-4000-8000-000000000001',
};
const record = {
  timeRecordId: '80000000-0000-4000-8000-000000000001',
  employeeDisplayName: 'Employee Alpha',
  targetType: 'project' as const,
  targetDisplayName: 'Werkstatt',
  startedVia: null,
  stoppedVia: null,
  source: 'recovered' as const,
  status: 'stopped' as const,
  startedAt: '2026-07-20T08:00:00.000Z',
  stoppedAt: '2026-07-20T16:00:00.000Z',
  baseRowVersion: 0,
  effectiveRevisionNumber: 2,
  overlapsAnotherRecord: true,
};
const reviewItem = {
  employeeMembershipId: '70000000-0000-4000-8000-000000000001',
  reviewItemId: '90000000-0000-4000-8000-000000000001',
  source: 'offline_v2' as const,
  employeeDisplayName: 'Employee Alpha',
  targetType: 'project' as const,
  targetDisplayName: 'Werkstatt',
  triggerType: 'manual' as const,
  occurredAt: '2026-07-20T09:00:00.000Z',
  reviewReason: 'predecessor_requires_review',
  deviceSequence: 7,
  predecessorBlocked: true,
};
const readyState: Extract<AdminWebState, { readonly status: 'ready' }> = {
  role: 'administrator',
  status: 'ready',
  projection: {
    organization,
    customers: [customer],
    nfcTags: [tag],
    nextCursor: null,
    customersComplete: true,
    nfcTagsComplete: true,
  },
  employeeProjection: {
    organization,
    employeeMemberships: [{
      id: '70000000-0000-4000-8000-000000000001',
      displayName: 'Employee Alpha',
      role: 'employee',
      active: true,
      rowVersion: 1,
      location: null,
    }],
    nextCursor: null,
  },
  creating: false,
  reassignmentIntent: null,
  reassigning: false,
  locationsEnabled: false,
  availableSections: ['setup', 'employees', 'time_records', 'time_export', 'review_items'],
  managementScope: { kind: 'organization' },
  selectedLocation: null,
  assignableLocations: [],
  locationSetup: null,
  locationSetupBusy: false,
  timeRecords: [record],
  timeRecordsNextCursor: null,
  reviewItems: [reviewItem],
  reviewItemsNextCursor: null,
  sections: {
    setup: { status: 'ready' },
    employees: { status: 'ready' },
    timeRecords: { status: 'ready' },
    reviewItems: { status: 'ready' },
  },
  timeWindow: {
    fromInclusive: '2026-06-20T12:00:00.000Z',
    toExclusive: '2026-07-21T12:00:00.000Z',
  },
  timeReviewBusy: false,
  correctionIntent: null,
  adjudicationIntent: null,
  notice: null,
  completedAction: null,
};
class FakeCapability implements AdminWebCapability {
  querySearch:NonNullable<AdminWebCapability['querySearch']>=async(kind,request)=>{
    if(kind==='customer_person_days') {
      const month=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit'}).format(new Date((request as any).fromInclusive));
      const days=month==='2026-09'?[
        {date:'2026-09-22',workDurationSeconds:28800,running:false},
        {date:'2026-09-23',workDurationSeconds:86400,running:true},
      ]:[];
      return {status:'ready',value:{version:'customer-hours.person-days.v1',asOf:'2026-09-23T12:00:00.000Z',nextCursor:null,
        customer:{customerId:customer.id,displayName:'Werkstatt am Park'},
        person:{membershipId:(request as any).targetMembershipId,displayName:'Alex Beispiel',workDurationSeconds:days.reduce((sum,d)=>sum+d.workDurationSeconds,0),running:days.some(d=>d.running)},days}} as any;
    }
    if(variant.startsWith('t118-')&&(kind==='work_targets'||kind==='backfill_targets')) {
      const marker=kind==='work_targets'?'assignedToMe':'assignedToPerson';
      const targets=variant==='t118-person'?[
        {targetType:'customer',targetId:customer.id,displayName:'Schon zugeordnet',[marker]:true},
        {targetType:'project',targetId:'40000000-0000-4000-8000-000000000002',displayName:'Neue Zuordnung mit einem ausführlichen lesbaren Namen',[marker]:false},
      ]:[{targetType:'project',targetId:'40000000-0000-4000-8000-000000000003',displayName:'Zugeordnetes Projekt mit ausführlichem lesbarem Namen',[marker]:true}];
      return {status:'ready',value:{targets,nextCursor:null}} as any;
    }
    if(variant==='t118-customer'&&kind==='memberships')return {status:'ready',value:{employeeMemberships:[
      {id:'70000000-0000-4000-8000-000000000001',displayName:'Schon zugeordnet',role:'employee',active:true},
      {id:'70000000-0000-4000-8000-000000000002',displayName:'Neue Zuordnung mit einem ausführlichen lesbaren Namen',role:'employee',active:true},
    ],nextCursor:null}} as any;
    const result=kind==='customer_hours'||kind==='customer_detail'
      ?await customerSearch(()=>this.readCustomerHours())(kind,request)
      :await stateSearch(()=>this.state)(kind,request);
    if(result.status!=='ready'||!result.value)return result;
    if(kind==='customer_detail'){
      const detail=result.value as import('@taptime/mobile-work-contract').CustomerHoursDetailResponse;
      return detail.scope==='people' ? {status:'ready',value:{...detail,version:'customer-hours.detail.v3',customer:{...detail.customer,rowVersion:1}}} as typeof result : result;
    }
    const key=kind==='customer_hours'?'customers':kind==='setup_customers'?'customers':kind==='setup_tags'?'nfcTags':kind==='memberships'?'employeeMemberships':kind==='projects'?'projects':'targets';
    const value=result.value as any,search='search' in request&&typeof request.search==='string'?request.search:null;
    const rows=value[key] as any[];
    return {status:'ready',value:{...value,[key]:rows.filter(row=>!search||row.displayName.toLocaleLowerCase('de').includes(search.toLocaleLowerCase('de')))}} as any;
  };
  readTargetAssignments:NonNullable<AdminWebCapability['readTargetAssignments']>=async request=>{
    if(!variant.startsWith('t118-'))return {status:'forbidden'};
    const first='70000000-0000-4000-8000-000000000001';
    return {status:'ready',value:{items:'membershipId' in request
      ?request.membershipId===first?[{assignmentId:'60000000-0000-4000-8000-000000000011',displayName:'Schon zugeordnet',targetType:'customer',targetId:customer.id}]:[]
      :[{assignmentId:'60000000-0000-4000-8000-000000000011',displayName:'Schon zugeordnet',membershipId:first}],nextCursor:null}};
  };
  changeTargetAssignment:NonNullable<AdminWebCapability['changeTargetAssignment']>=async()=>({status:'succeeded'});
  readQuotaAlerts:NonNullable<AdminWebCapability['readQuotaAlerts']>=async()=>{
    const result=await this.readCustomerHours();
    return result.status==='ready'?{status:'ready',value:{version:'customer-quota-alerts.v1',scope:result.value.scope,asOf:result.value.asOf,
      customers:result.value.scope==='people'?result.value.customers.filter(c=>c.quotaStage==='warning'||c.quotaStage==='exceeded').map(({people,...c})=>c):[],nextCursor:null} as any}:{status:result.status};
  };
  refreshManagedPeople=async(isRunning:boolean|null=null,_append=false,month='2026-09',search:string|null=null)=>{
    if(this.state.status!=='ready'||ready.managedPeople?.status!=='ready')return;
    const source=ready.managedPeople.value;
    this.emit({...this.state,managedPeople:{status:'ready',month,isRunning,search,value:{...source,people:source.people.filter(person=>(isRunning===null||person.isRunning===isRunning)&&(!search||person.displayName.toLocaleLowerCase('de').includes(search.toLocaleLowerCase('de'))))}}});
  };
  loadWorkTargets=async(search:string|null=null)=>{
    if(this.state.status==='ready')this.emit({...this.state,workTargets:{status:'ready',value:!search||'Werkstatt am Beispielweg'.toLowerCase().includes(search.toLowerCase())?[{targetType:'customer',targetId:customer.id,displayName:'Werkstatt am Beispielweg'}]:[],search,nextCursor:null}});
  };

  state: AdminWebState;
  private readonly listeners = new Set<() => void>();
  constructor(state: AdminWebState) { this.state = state; }
  loadReviewDays: NonNullable<AdminWebCapability['loadReviewDays']> = async ids => Object.fromEntries(ids.map(reviewItemId => [reviewItemId, {reviewItemId,status:'ready',value:{activeRecord:null,records:variant==='reviews-human'?[{timeRecordId:entry.timeRecordId,targetDisplayName:entry.targetDisplayName,startedAt:'2026-07-20T08:00:00.000Z',stoppedAt:'2026-07-20T10:00:00.000Z'}]:[],nextCursor:null,windowStartedAt:'2026-07-19T22:00:00.000Z',windowEndedAt:'2026-07-20T22:00:00.000Z'}}]));

  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  emit(state: AdminWebState) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
  readCustomerHours = async (): Promise<import('@taptime/mobile-work-contract').CustomerHoursResult> => {
    if (variant==='customers-error') return {status:'unavailable'};
    const quotaVariant=variant.startsWith('quota-') || variant==='t184-quota-stale';
    const base={customerId:customer.id,displayName:'Werkstatt am Park',active:true,workDurationSeconds:quotaVariant?(variant==='quota-exceeded'?144000:129600):115200,running:true};
    const empty={...base,customerId:'40000000-0000-4000-8000-000000000002',displayName:'Kunde ohne Stunden',workDurationSeconds:0,running:false};
    const former={...base,customerId:'40000000-0000-4000-8000-000000000003',displayName:'Ehemaliger Kunde',active:false,workDurationSeconds:3600,running:false};
    const common={version:quotaVariant?'customer-hours.v2' as const:'customer-hours.v1' as const,asOf:'2026-09-23T12:00:00.000Z'};
    if(this.state.status==='ready' && this.state.role==='employee') return {status:'ready',value:{...common,scope:'self',customers:[base,empty,former].map(c=>({...c,days:c.workDurationSeconds?[{date:'2026-09-23',workDurationSeconds:c.workDurationSeconds,running:c.running}]:[]}))}};
    return {status:'ready',value:{...common,scope:'people',customers:variant==='customers-empty'?[]:[base,empty,former].map(c=>({...c,...(quotaVariant?{quotaSeconds:c.customerId===customer.id?144000:null,quotaStage:c.customerId!==customer.id?'none' as const:variant==='quota-exceeded'?'exceeded' as const:'warning' as const}:{}),people:c.workDurationSeconds?[{membershipId:'70000000-0000-4000-8000-000000000001',displayName:'Alex Beispiel',workDurationSeconds:c.workDurationSeconds,running:c.running}]:[]}))}};
  };
  setCustomerQuota = async () => ({status:'succeeded' as const});
  signIn = async () => undefined;
  requestPasswordReset = async () => undefined;
  completePasswordRecovery = async () => undefined;
  signOut = async () => { if (variant.startsWith('t149a-')) this.emit({status:'signed_out'}); };
  refresh = async () => undefined;
  selectLocation = async () => undefined;
  // T-122b: the default month now changes the query; mirror the capability's result window.
  setTimeWindow = async (fromInclusive:string,toExclusive:string) => {
    if(this.state.status==='ready')this.emit({...this.state,timeWindow:{fromInclusive,toExclusive}});
  };
  loadPersonTime = async (targetMembershipId:string,month:string) => {
    if(this.state.status==='ready' && this.state.calendar?.status==='ready')
      this.emit({...this.state,calendar:{...this.state.calendar,targetMembershipId,month}});
  };
  loadOwnTime = async (month:string) => {
    if(this.state.status==='ready' && this.state.calendar?.status==='ready')
      this.emit({...this.state,calendar:{...this.state.calendar,targetMembershipId:null,month}});
  };
  retrySection = async () => undefined;
  loadMore = async () => undefined;
  createCustomer = async () => undefined;
  revokeMembership = async () => undefined;
  changeMembershipRole = async () => undefined;
  loadMoreEmployees = async () => undefined;
  prepareReassignment = () => undefined;
  cancelReassignment = () => undefined;
  removeTag = async (nfcTagId:string,expectedAssignmentId:string):Promise<import('@taptime/mobile-work-contract').RemoveNfcTagResult> => {
    if(this.state.status==='ready')this.emit({...this.state,projection:{...this.state.projection,nfcTags:this.state.projection.nfcTags.map(tag=>tag.id===nfcTagId&&tag.activeAssignmentId===expectedAssignmentId?{...tag,assignmentState:'unassigned',assignmentType:null,targetCustomerId:null,activeAssignmentId:null}:tag)}});
    return {status:'succeeded',removedAt:'2026-09-23T12:00:00.000Z'};
  };
  confirmReassignment = async () => undefined;
  prepareCorrection = () => undefined;
  cancelCorrection = () => undefined;
  confirmCorrection = async () => undefined;
  prepareAdjudication = () => undefined;
  cancelAdjudication = () => undefined;
  confirmAdjudication = async () => undefined;
  exportTimeRecords = async () => undefined;
  loadMoreTimeRecords = async () => undefined;
  loadMoreReviewItems = async () => undefined;
  refreshProjects = async () => undefined;
  refreshLocationSetup = async () => undefined;
  createLocation = async () => undefined;
  renameLocation = async () => undefined;
  deactivateLocation = async () => undefined;
  setHomeLocation = async () => undefined;
  setWorkLocation = async () => undefined;
  setManagementLocation = async () => undefined;
  setWorkTargetLocation = async () => undefined;
  setLocationsEnabled = async () => undefined;
}

// Only imported by the browser-test build. No fixture is reachable from src/main.tsx.
const variant = window.location.hash.slice(1) || (window as unknown as { layoutScenario: string }).layoutScenario;
const own = '10000000-0000-4000-8000-000000000001';
const person = readyState.employeeProjection.employeeMemberships[0]!;
const location = { id: '31000000-0000-4000-8000-000000000001', name: 'Standort am langen Beispielweg' };
const details = { origin: 'backfilled' as const, baseRowVersion: 0, effectiveRevisionNumber: 2,
  comment: 'Beim Kunden vor Ort', changed: true, change: { at: '2026-09-23T10:00:00.000Z', reason: 'Vergessenen Beginn berichtigt', actor: 'administration' as const }, overlapsAnotherRecord: true };
const entry = { ...record, employeeMembershipId:person.id, calendar:{asOf:'2026-09-23T12:00:00.000Z',workDurationSeconds:5400,breakDurationSeconds:1800,breakIntervals:[{startedAt:'2026-09-23T09:00:00.000Z',stoppedAt:'2026-09-23T09:30:00.000Z'}]}, employeeDisplayName: 'Alexandra Beispiel', targetDisplayName: 'Werkstatt am Beispielweg',
  startedAt: '2026-09-23T08:00:00.000Z', stoppedAt: '2026-09-23T10:00:00.000Z', details };
let ready: Extract<AdminWebState, { status: 'ready' }> = { ...readyState,
  membershipId: own,
  projection: { ...readyState.projection, organization: { ...organization, name: 'Beispiel Gebäudereinigung' } },
  availableSections: ['setup','employees','time_records','time_export','review_items','own_time','manual_capture'],
  timeRecords: [entry],
  projects: [{ projectId: customer.id, displayName: 'Projekt Nord', active: true, rowVersion: 1 }], projectsNextCursor: null,
  workTargets: { status: 'ready', value: [{ targetType: 'customer', targetId: customer.id, displayName: 'Werkstatt am Beispielweg' }] },
  manual: { busy: false, pending: false, message: null },
  managedPeople: { month:'2026-09',status: 'ready', isRunning: null, value: { packageUsage:{packageSize:10,activeAccessCount:12,monthlyUsage:{months:[{month:'2026-10',people:8},{month:'2026-09',people:3},{month:'2026-08',people:2},{month:'2026-07',people:2}],average:2.3}}, serverTime: '2026-09-23T11:00:00.000Z', runningCount: 1, totalCount: 2, nextCursor: null,
    people: [{ membershipId: person.id, displayName: 'Alexandra Beispiel', role: 'employee', location, isRunning: true, runningSince: entry.startedAt, runningTargetDisplayName: entry.targetDisplayName },
      { membershipId: own, displayName: 'Martin Beispiel', role: 'administrator', location: null, isRunning: false, runningSince: null, runningTargetDisplayName: null }] } },
  calendar: { status: 'ready', canManageTime: true, targetMembershipId: window.location.pathname.includes('/beschaeftigte/') ? person.id : null, month: '2026-09',
    value: { records: [entry], activeRecord: null, nextCursor: null, windowStartedAt: '2026-08-31T22:00:00.000Z', windowEndedAt: '2026-09-23T12:00:00.000Z' } },
  assignableLocations: [location],
  locationSetup: { locations: [{ id: location.id, displayName: location.name, active: true, rowVersion: 1 }],
    memberships: [{ id: own, displayName: 'Martin Beispiel', role: 'administrator', homeLocationId: location.id, workLocationIds: [location.id], managementLocationIds: [] }],
    workTargets: [{ targetType: 'customer', targetId: customer.id, displayName: 'Werkstatt', locationId: location.id }], activationGaps: [] },
};
// Synthetic T-105 states: never signed in, signed in, lead and revoked access.
if (variant.startsWith('t105-')) {
  const accessMembers = [
    { ...person, displayName: 'Alexandra Beispiel', location, firstSignedInAt: '2026-09-10T08:00:00.000Z', lastSignedInAt: '2026-09-22T08:00:00.000Z' },
    { ...person, id: '70000000-0000-4000-8000-000000000002', displayName: 'Bettina Neu eingeladen', location, firstSignedInAt: null, lastSignedInAt: null },
    { ...person, id: '70000000-0000-4000-8000-000000000003', displayName: 'Claudia Standortleitung', role: 'standortleitung' as const, location, firstSignedInAt: '2026-09-01T08:00:00.000Z', lastSignedInAt: '2026-09-21T08:00:00.000Z' },
    { ...person, id: '70000000-0000-4000-8000-000000000004', displayName: 'Erika Ausgeschieden', location, active: false, firstSignedInAt: '2026-08-01T08:00:00.000Z', lastSignedInAt: '2026-08-31T08:00:00.000Z' },
  ];
  ready = { ...ready, locationsEnabled: true, employeeProjection: { ...ready.employeeProjection, employeeMemberships: accessMembers },
    managedPeople: { ...ready.managedPeople!, status: 'ready', value: { ...ready.managedPeople!.value!,
      people: ready.managedPeople!.value!.people.map(person => ({ ...person, monthWorkDurationSeconds: person.isRunning ? 129600 : 0 })) } } };
  if (variant === 't105-manager') ready = { ...ready, role: 'standortleitung',
    availableSections: ['employees', 'own_time', 'manual_capture', 'time_records', 'review_items'],
    selectedLocation: location, managementScope: { kind: 'locations', locations: [location] } };
}
if (variant.startsWith('t110-next-')) {
  const step=Number(variant.slice('t110-next-'.length));
  ready={...ready,locationsEnabled:step>1,
    locationSetup:{...ready.locationSetup!,memberships:[{...ready.locationSetup!.memberships[0]!,role:'standortleitung',managementLocationIds:step>2?[location.id]:[]}]},
    projection:{...ready.projection,customers:step>3?[customer]:[],nfcTags:step>4?[tag]:[]},projects:[],
    employeeProjection:{...ready.employeeProjection,employeeMemberships:step>5?[person]:[]},timeRecords:[],reviewItems:[]};
}
if (variant==='t110-role') ready={...ready,roleAssignmentMembershipId:person.id,notice:{kind:'success',text:'Rolle geändert. Weisen Sie jetzt die Standorte zu, die diese Person verwalten darf.'}};
if (variant==='t110-review-context') ready={...ready,reviewDay:{reviewItemId:reviewItem.reviewItemId,status:'ready',value:{activeRecord:null,records:[record],nextCursor:null,windowStartedAt:'2026-07-19T22:00:00.000Z',windowEndedAt:'2026-07-20T22:00:00.000Z'}}};
if (variant==='departed') ready={...ready,managedPeople:{month:'2026-09',status:'ready',isRunning:null,value:{...ready.managedPeople!.value!,
  people:[...ready.managedPeople!.value!.people,{membershipId:'70000000-0000-4000-8000-000000000002',displayName:'Erika Ausgeschieden',
    role:'employee',location,isRunning:false,runningSince:null,runningTargetDisplayName:null,departedAt:'2026-09-01T12:00:00.000Z'}]}}};
if (['employees','manager','departed'].includes(variant)) ready={...ready,locationsEnabled:true,
  managedPeople:{...ready.managedPeople!,status:'ready',value:{...ready.managedPeople!.value!,
    people:ready.managedPeople!.value!.people.map((person,index)=>({...person,departedAt:person.departedAt??null,
      location:variant==='manager'?location:person.location,monthWorkDurationSeconds:index===0?129600:0}))}}};
if (['employee-revoke-running','employee-revoke-long'].includes(variant)) ready={...ready,calendar:{...ready.calendar!,status:'ready',value:{...ready.calendar!.value!,
  activeRecord:{...entry,status:'started',stoppedAt:null,startedAt:variant==='employee-revoke-long'?'2026-09-22T11:59:00.000Z':'2026-09-22T12:01:00.000Z'}}}};
if(variant.startsWith('t055c')) {
  const item={...reviewItem,source:'restore_recovery' as const,targetId:customer.id,targetType:'customer' as const,
    reviewReason:'decision_lost',restoreReference:{operationId:customer.id,activatedAt:'2026-07-21T12:00:00.000Z'},
    recovery:{evidenceDigest:'a'.repeat(64),deviceId:'b'.repeat(64),localState:'confirmed' as const,state:'open' as const,
      closedAt:null,closureReason:null,serverContext:{startedAt:'2026-07-20T08:00:00.000Z',stoppedAt:null,targetDisplayName:'Werkstatt'}}};
  ready={...ready,reviewItemsNextCursor:variant==='t055c-closed-page'?'next-page':null,reviewItems:variant.startsWith('t055c-closed')?[{...item,recovery:{...item.recovery,state:'completeness_unconfirmed',closedAt:'2026-07-21T14:00:00.000Z',closureReason:'Mit der Person geklärt; ein weiteres Gerät ist nicht erreichbar.'}}]:[item]};
}
if (variant==='review-location') ready={...ready,reviewItems:[{...reviewItem,reviewReason:'work_location_unavailable',predecessorBlocked:false}]};
if (variant==='t184-review-unassigned') ready={...ready,reviewItems:[{
  ...reviewItem,employeeDisplayName:entry.employeeDisplayName,triggerType:'nfc',targetType:'customer',
  targetId:customer.id,targetDisplayName:customer.displayName,reviewReason:'target_not_assigned',predecessorBlocked:false,
}]};
if (variant === 'ordered-reviews') ready = { ...ready, reviewItems: [
  reviewItem, { ...reviewItem, reviewItemId: '90000000-0000-4000-8000-000000000002', deviceSequence: 8 },
] };
if (variant==='customers-employee' || variant==='quota-employee') ready={...ready,role:'employee',availableSections:['own_time','manual_capture']};
if (variant==='customers-manager' || variant==='quota-manager') ready={...ready,role:'standortleitung',availableSections:['employees','own_time','manual_capture','review_items']};
if (['employee-calendar','employee-backfill','employee-comment','employee-void'].includes(variant)) ready = { ...ready, role: 'employee', availableSections: ['own_time','manual_capture'] };
if (variant.startsWith('manager')) ready = { ...ready, role: 'standortleitung', availableSections: ['employees','own_time','manual_capture','time_records','review_items'], locationsEnabled: true,
  selectedLocation: location, managementScope: { kind: 'locations', locations: [location, { ...location, id: '31000000-0000-4000-8000-000000000002', name: 'Nord' }] } };
if (variant.startsWith('invitation-')) ready = { ...ready, locationsEnabled: true, selectedLocation: null, assignableLocations: [location, { ...location, id: '31000000-0000-4000-8000-000000000002', name: 'Nord' }] };
if (variant === 'setup-targets-locations') ready = { ...ready, locationsEnabled: true,
  assignableLocations: [location, { ...location, id: '31000000-0000-4000-8000-000000000002', name: 'Nord' }] };
if (variant === 'reviews-human') ready={...ready,reviewItems:[{...reviewItem,employeeDisplayName:'Alex Berger',reviewReason:'future_reason',predecessorBlocked:false}]};
if (variant === 'payroll') ready = { ...ready, timeWindow: {fromInclusive:'2026-08-25T12:00:00.000Z',toExclusive:'2026-09-25T12:00:00.000Z'} };
if (variant === 'payroll-month') ready = { ...ready, timeWindow: {fromInclusive:'2026-08-31T22:00:00.000Z',toExclusive:'2026-09-30T22:00:00.000Z'} };
const monthBlocked = variant==='t184-month-blocked';
const monthReady = variant==='t184-month-ready';
const monthActor = 'Martin Beispiel';
if (variant.startsWith('t184-month-')) {
  const first = {...record,employeeMembershipId:person.id,employeeDisplayName:entry.employeeDisplayName,
    overlapsAnotherRecord:monthReady};
  const second = {...first,timeRecordId:'80000000-0000-4000-8000-000000000002',targetDisplayName:'Projekt Nord'};
  const timeRecords: SafeTimeRecord[] = [first];
  if (monthBlocked) timeRecords.push({...second,employeeMembershipId:own,employeeDisplayName:monthActor,
    status:'started',stoppedAt:null});
  if (monthReady) timeRecords.push({...second,startedAt:'2026-07-20T15:30:00.000Z',stoppedAt:'2026-07-20T17:00:00.000Z'});
  ready = {...ready,
    timeRecords,
    reviewItems:monthBlocked ? [{...reviewItem,employeeDisplayName:first.employeeDisplayName}] : [],
  };
}
if (variant === 'five-areas') ready = { ...ready, availableSections: readyState.availableSections };
if (['time-stop','manager-time-stop','manager-own-stop'].includes(variant)) ready = { ...ready, calendar: { ...ready.calendar!, status: 'ready', value: { ...ready.calendar!.value!, records: [], activeRecord: { ...entry, status: 'started', stoppedAt: null } } } };
if (variant === 'empty') ready = { ...ready, employeeProjection: { ...ready.employeeProjection, employeeMemberships: [] }, managedPeople: { ...ready.managedPeople!, status: 'ready', value: { ...ready.managedPeople!.value!, people: [], totalCount: 0, runningCount: 0 } } };
if (variant === 'section-error') ready = { ...ready, sections: { ...ready.sections, employees: { status: 'unavailable', message: 'Die Verbindung ist unterbrochen. Bitte versuchen Sie es erneut.' } } };
if (variant === 'section-loading') ready = { ...ready, sections: { ...ready.sections, employees: { status: 'loading' } } };
if (variant === 'correction-confirm') ready = { ...ready, correctionIntent: { commandId: 'test', timeRecord: entry, startedAt: entry.startedAt, stoppedAt: entry.stoppedAt, reason: 'Vergessenen Beginn berichtigt' } };
if (['review-confirm','manager-review-confirm'].includes(variant)) ready = { ...ready, adjudicationIntent: { commandId: 'test', reviewItem, resolution: 'no_time_record_change', timeRecord: null, startedAt: null, stoppedAt: null, reason: 'Doppelten Vorgang geprüft' } };
if (variant === 'tag-confirm') ready = { ...ready, reassignmentIntent: { commandId: 'test', nfcTagId: tag.id, expectedActiveAssignmentId: tag.activeAssignmentId, targetCustomerId: customer.id } };
if (variant === 't148a') ready = {...ready, workModeEnabled:true,
  calendar:{...ready.calendar!,status:'ready',value:{...ready.calendar!.value!,activeRecord:null}}};
if (variant === 'manual-pending') ready = { ...ready, manual: { busy: false, pending: true, message: 'Wird gesichert …' } };
if (variant === 'notice-saved') ready = { ...ready, notice: { kind: 'success', text: 'Gespeichert.' } };
if (variant === 'notice-location') ready = { ...ready, notice: { kind: 'success', text: 'Hauptarbeitsstandort wurde zugewiesen.' } };
if (variant === 'notice-info') ready = { ...ready, notice: { kind: 'info', text: 'Änderung wurde verworfen.' } };
const authStates: Record<string, AdminWebState> = {
  login: { status: 'signed_out' }, 'login-error': { status: 'signed_out', notice: { kind: 'error', text: 'E-Mail-Adresse oder Passwort stimmen nicht. Bitte prüfen Sie Ihre Eingaben.' } },
  'forgot-password': { status: 'signed_out', notice: { kind: 'success', text: 'Wenn ein Zugang zu dieser E-Mail-Adresse besteht, wurde eine Nachricht zum Zurücksetzen verschickt.' } },
  'signing-in': { status: 'signing_in' }, recovery: { status: 'password_recovery', completing: false, notice: null },
  'recovery-employee': { status: 'password_recovery', completing:false,notice:null },
  'recovery-standortleitung': { status:'password_recovery',completing:false,notice:null },
  'recovery-administrator': { status:'password_recovery',completing:false,notice:null },
  'recovery-busy': { status: 'password_recovery', completing: true, notice: null }, paused: { status: 'organization_paused' },
  'recovery-success': { status: 'signed_out', passwordResetCompleted: true },
  forbidden: { status: 'forbidden', message: 'Für diesen Zugang ist die Verwaltung nicht verfügbar.' },
  unavailable: { status: 'unavailable', message: 'Die Verwaltung ist vorübergehend nicht erreichbar.' }, loading: { status: 'loading' },
};
// T-122c: long, entirely synthetic data for scroll geometry and ellipsis checks.
if (variant === 't122c-long') ready = {...ready,
  projection: {...ready.projection, organization: {...organization, name: 'Beispielbetrieb mit einem sehr langen vollständigen Namen für die Verwaltung'}},
  employeeProjection: {...ready.employeeProjection, employeeMemberships: [...ready.employeeProjection.employeeMemberships,
    {...person,id:own,role:'administrator',displayName:'Alexandra Beispiel mit einem sehr langen vollständigen Namen'}]},
  managedPeople: {...ready.managedPeople!,status:'ready',value:{...ready.managedPeople!.value!,people:
    Array.from({length:40},(_,i)=>({...ready.managedPeople!.value!.people[0]!,membershipId:`70000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,displayName:`Person ${i+1} Beispiel`}))}},
};
if (variant === 't122c-own') ready = {...ready, role:'employee',availableSections:['own_time','manual_capture'],calendar:{...ready.calendar!,status:'ready',value:{...ready.calendar!.value!,windowStartedAt:'2026-07-31T22:00:00.000Z'}}};
if (variant === 't122c-old-review') ready = {...ready,reviewItems:ready.reviewItems.map(item=>({...item,occurredAt:'2020-07-20T09:00:00.000Z'}))};
if (variant === 't122c-render-error') ready = {...ready,timeRecords:null as never};
if (variant.startsWith('t149a-')) {
  const logo = document.createElement('canvas');
  logo.width = variant==='t149a-wide' ? 768 : 248;
  logo.height = variant==='t149a-wide' ? 48 : 256;
  const context = logo.getContext('2d')!;
  const sample = (color:string) => {
    context.fillStyle = color;
    context.fillRect(0,0,logo.width,logo.height);
    return logo.toDataURL('image/png').split(',')[1]!;
  };
  ready = {...ready,branding:{
    light:{accent:'#27486A',onAccent:'#FFFFFF',logo:sample('#27486A')},
    dark:{accent:'#C6DFFF',onAccent:'#0E1512',logo:sample('#C6DFFF')},
  }};
}
const stateful = new FakeCapability(authStates[variant] ?? ready);
const capability: AdminWebCapability = Object.assign(stateful, { loadBackfillTargets: async () => ({ status: 'ready' as const, targets: [{targetType:'customer' as const,targetId:customer.id,displayName:'Werkstatt am Beispielweg'}] }), saveTimeEdit: async () => ({ status: 'unavailable' as const }) });
if (variant.startsWith('t184-month-')) {
  const closed = variant==='t184-month-closed';
  const after = {target:record.targetDisplayName,startedAt:record.startedAt,stoppedAt:record.stoppedAt,workMode:null};
  Object.assign(capability, {
    monthClose: async month => ({
      month, eligible:monthReady, closedThrough:closed ? month : null, nextCursor:null,
      blockers:monthBlocked ? [
        {kind:'review',membershipId:person.id,person:entry.employeeDisplayName,month,count:1},
        {kind:'running',membershipId:own,person:monthActor,month,count:1},
      ] : [],
      overlaps:monthReady ? [entry.employeeDisplayName] : [],
      closed:closed ? {actor:monthActor,at:'2026-08-03T08:00:00.000Z',people:1,seconds:27000} : null,
      changes:closed ? [{
        id:'90000000-0000-4000-8000-000000000003',at:'2026-08-04T10:00:00.000000Z',actor:monthActor,
        person:entry.employeeDisplayName,reason:'Ende nach Rücksprache mit der Mitarbeiterin berichtigt.',
        before:{...after,stoppedAt:'2026-07-20T15:30:00.000Z'},after,deltaSeconds:1800,
      }] : [],
    }),
  } satisfies Pick<AdminWebCapability,'monthClose'>);
}
if (variant==='t184-customer-stale') capability.manageCustomer=async()=>({status:'stale'});
if (variant==='t184-quota-stale') capability.setCustomerQuota=async()=>({status:'stale'});
if (variant==='t184-strict') capability.strictAssignments=async(enabled=false)=>({enabled,unassignedCount:2,updateRequiredCount:0});
if(variant==='t138')Object.assign(capability,{manageCustomer:async()=>{
  const probe=window as unknown as {t138Mutations:number};probe.t138Mutations=(probe.t138Mutations??0)+1;
  return {status:'unavailable' as const};
}});
if(variant.endsWith('-void')) {
  const history:import('@taptime/mobile-work-contract').VoidedTimeRecord[]=[];
  Object.assign(capability,{loadVoidedTime:async()=>({status:'ready',records:[...history]}),
  saveTimeEdit:async(input:import('../src/timeEditing').TimeEditInput)=>{
    if(input.kind!=='void')return {status:'unavailable'};
    history.push({timeRecordId:entry.timeRecordId,targetDisplayName:entry.targetDisplayName,
      startedAt:entry.startedAt,stoppedAt:entry.stoppedAt!,voidedAt:'2026-09-23T12:00:00.000Z',actorDisplayName:'Martin Beispiel',reasonCode:input.reasonCode??'none',reasonText:input.reasonText});
    ready={...ready,calendar:{...ready.calendar!,status:'ready',value:{...ready.calendar!.value!,records:[]}},notice:{kind:'success',text:'Zeiteintrag gelöscht.'}};
    stateful.emit(ready);
    return {status:'committed',timeRecordId:entry.timeRecordId,idempotentRetry:false};
  }} satisfies Pick<AdminWebCapability,'loadVoidedTime'|'saveTimeEdit'>);
}
if(variant.startsWith('t055c')) {
  capability.prepareAdjudication=(id,resolution,_record,startedAt,stoppedAt,reason)=>{
    if(stateful.state.status!=='ready')return;
    const item=stateful.state.reviewItems.find(item=>item.reviewItemId===id)!;
    stateful.emit({...stateful.state,adjudicationIntent:{commandId:'test',reviewItem:item,resolution,timeRecord:null,startedAt,stoppedAt,reason}});
  };
  Object.assign(capability,{loadReviewCorrectionRecords:async (id:string)=>{
    if(stateful.state.status==='ready')stateful.emit({...stateful.state,reviewCorrectionRecords:{status:'ready',reviewItemId:id,targetMembershipId:reviewItem.employeeMembershipId,month:'2026-07',toExclusive:'2026-08-01T00:00:00.000Z',usedCursors:[],message:null,records:[{...record,employeeMembershipId:reviewItem.employeeMembershipId}],nextCursor:null}});
  }});
}
capability.cancelCorrection = () => stateful.emit({ ...ready, correctionIntent: null });
capability.cancelAdjudication = () => stateful.emit({ ...ready, adjudicationIntent: null });
capability.cancelReassignment = () => stateful.emit({ ...ready, reassignmentIntent: null });
const root = createRoot(document.getElementById('root')!);
if(variant.startsWith('t184-personnel-'))void createArchiveCapability().then(({coordinator,api})=>{
  api.readMembershipPayroll=async()=>({status:'succeeded',value:{
    personnelNumber:variant==='t184-personnel-set' ? 'P-00417' : null,rowVersion:1,
  }});
  root.render(<App administration={coordinator}/>);
});
else if(variant.startsWith('t127-'))void createArchiveCapability(variant.includes('manager')?'standortleitung':'administrator',variant.includes('empty')).then(({coordinator,requests})=>{Object.assign(window,{t127Requests:requests});root.render(<App administration={coordinator}/>);});
else if(variant==='t123-admin')void createPayrollCapability().then(({coordinator})=>root.render(<App administration={coordinator}/>));
else if(variant.startsWith('t126-'))void createRenameCapability(variant==='t126-manager'?'standortleitung':'administrator').then(({coordinator})=>root.render(<App administration={coordinator}/>));
else if(variant==='t122c-month-race')void createMonthRaceCapability(entry).then(administration=>root.render(<App administration={administration}/>));
else root.render(variant === 'configuration' ? createApplicationPage(null) : variant.startsWith('welcome')
  ? <WelcomePage invitation={variant === 'welcome-unavailable' ? null : { hasInvitation: variant !== 'welcome-invalid', setPassword: async () => variant === 'welcome-error' ? 'weak_password' : variant === 'welcome-busy' ? new Promise(() => {}) : 'succeeded' }} />
  : variant.startsWith('password-reset') ? <PasswordResetPage recovery={{hasRecovery: true, setPassword: async () => 'succeeded'}} />
  : <App administration={capability} accountInvitations={{ invite: async () => variant === 'invitation-busy' ? new Promise(() => {}) : ({ status: 'failed', code: 'invitation_needs_attention' }) }} />);
