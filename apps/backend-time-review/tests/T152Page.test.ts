import {expect,it} from 'vitest';
import {MONTH_CLOSE_RESPONSE_BYTES,SELF_TIME_PAGE_SIZE,type MonthCorrection} from '@taptime/time-review-contract';
import {monthPage} from '../src/monthClose.js';

const id='10000000-0000-4000-8000-000000000001';
const header={month:'2026-03',closedThrough:null,closed:null,eligible:false,changes:[],blockers:[],overlaps:[]};
it('keeps long lists of earlier blockers and overlap names below the response budget without losing a group',()=>{
  const group={kind:'review' as const,membershipId:id,person:'Ä'.repeat(100),count:1,month:header.month};
  const count=Math.ceil(MONTH_CLOSE_RESPONSE_BYTES/Buffer.byteLength(JSON.stringify(group)));
  const blockers=Array.from({length:count},(_,i)=>({...group,person:group.person+i}));
  const overlaps=blockers.map(b=>b.person);
  let page=monthPage({...header,blockers,overlaps});
  const allBlockers=[],allOverlaps=[];
  expect(page.nextNoticeOffset).toBeDefined();
  for(;;) {
    expect(Buffer.byteLength(JSON.stringify({status:'ready',...page}))).toBeLessThanOrEqual(MONTH_CLOSE_RESPONSE_BYTES);
    allBlockers.push(...page.blockers);
    allOverlaps.push(...page.overlaps);
    if (!page.nextNoticeOffset) break;
    expect(page.nextNoticeOffset).toBe(allBlockers.length+allOverlaps.length);
    page=monthPage({...header,blockers,overlaps},page.nextNoticeOffset);
  }
  expect(allBlockers).toEqual(blockers);
  expect(allOverlaps).toEqual(overlaps);
});
it('pages very large escaped changes using the last visible correction and rejects unrepresentable rows',()=>{
  const change:MonthCorrection={id,at:'2026-04-04T08:00:00.123456Z',person:'Ä'.repeat(150),actor:'Ä'.repeat(150),
    before:null,after:{startedAt:'2026-03-20T08:00:00.000Z',stoppedAt:'2026-03-20T09:00:00.000Z',target:'Ä'.repeat(150),workMode:null},
    reason:'\u0001'.repeat(499)+'x',deltaSeconds:3600};
  const changes=Array.from({length:SELF_TIME_PAGE_SIZE},(_,i)=>({...change,id:String(i)}));
  const page=monthPage({...header,changes});
  expect(page.changes.length).toBeLessThan(changes.length);
  expect(page.nextCursor).toEqual({id:page.changes.at(-1)?.id,at:change.at});
  expect(Buffer.byteLength(JSON.stringify({status:'ready',...page}))).toBeLessThanOrEqual(MONTH_CLOSE_RESPONSE_BYTES);
  const huge='X'.repeat(MONTH_CLOSE_RESPONSE_BYTES);
  expect(()=>monthPage({...header,overlaps:[huge]})).toThrow('Oversized month notice');
  expect(()=>monthPage({...header,changes:[{...change,reason:huge}]})).toThrow('Oversized correction');
});
