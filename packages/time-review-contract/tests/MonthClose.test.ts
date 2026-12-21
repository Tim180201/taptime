import {expect,it} from 'vitest';
import {isMonthClosePage,isMonthCloseRequest} from '../src/index.js';

const id='10000000-0000-4000-8000-000000000001';
const cursor={at:'2026-04-04T08:00:00.123456Z',id};
const change={...cursor,person:'Person',actor:'Verwaltung',reason:'Doppelt erfasst',deltaSeconds:-3600,after:null,
  before:{target:'Ziel',startedAt:'2026-03-20T08:00:00.000Z',stoppedAt:'2026-03-20T09:00:00.000Z',workMode:null}};
const page={month:'2026-03',closedThrough:'2026-04',eligible:false,closed:{at:'2026-04-02T08:00:00.000Z',actor:'Admin',people:1,seconds:3600},
  changes:[change],nextCursor:cursor,blockers:[],overlaps:['Person']};
it('binds pagination to the last correction, never to a mutation',()=>{
  const query={expectedMembershipId:id,month:'2026-03',cursor};
  expect(isMonthCloseRequest(query,false)).toBe(true);
  expect(isMonthCloseRequest(query,true)).toBe(false);
  expect(isMonthCloseRequest({...query,cursor:null},true)).toBe(true);
  expect(isMonthClosePage(page)).toBe(true);
  expect(isMonthCloseRequest({...query,noticeOffset:1},false)).toBe(true);
  expect(isMonthCloseRequest({...query,cursor:null,noticeOffset:1},true)).toBe(false);
  expect(isMonthCloseRequest({...query,noticeOffset:0},false)).toBe(false);
  expect(isMonthCloseRequest({...query,noticeOffset:-1},false)).toBe(false);
  expect(isMonthClosePage({...page,nextNoticeOffset:1})).toBe(true);
  expect(isMonthClosePage({...page,nextNoticeOffset:0})).toBe(false);
  expect(isMonthClosePage({...page,nextNoticeOffset:1.5})).toBe(false);
});
it.each([{closedThrough:null},{eligible:true},{closed:null},{closed:{...page.closed,people:-1}},
  {changes:[{...change,reason:''}]},{changes:[{...change,before:null}]},{changes:[{...change,deltaSeconds:Infinity}]},
  {changes:[{...change,before:{...change.before,extra:'x'}}]}, {changes:[{...change,at:'invalid'}]},
  {overlaps:[{}]}, {blockers:[{count:0}]}, {nextCursor:{...cursor,id:'invalid'}},{unexpected:true}])(
  'rejects malformed or contradictory data %#',delta=>expect(isMonthClosePage({...page,...delta})).toBe(false));

it('accepts a complete overlap version only on a close without pagination',()=>{
  const overlapVersion='b'.repeat(64);
  const request={expectedMembershipId:id,month:page.month,cursor:null,overlapVersion};
  expect(isMonthCloseRequest(request,true)).toBe(true);
  expect(isMonthClosePage({...page,overlapVersion})).toBe(true);
  expect(isMonthCloseRequest(request,false)).toBe(false);
  expect(isMonthCloseRequest({...request,cursor},true)).toBe(false);
  expect(isMonthCloseRequest({...request,noticeOffset:1},true)).toBe(false);
  expect(isMonthCloseRequest({...request,month:'2026-13'},true)).toBe(false);
  for (const invalid of [null,[],[overlapVersion],'',overlapVersion+'1','z'.repeat(64)]) {
    expect(isMonthCloseRequest({...request,overlapVersion:invalid},true)).toBe(false);
    expect(isMonthClosePage({...page,overlapVersion:invalid})).toBe(false);
  }
});
