import { expect, it } from 'vitest';
import { parseRestoreReviewsV1 } from '../src/restoreRecovery.js';

const row = {workEventId:'10000000-0000-4000-8000-000000000001',occurredAt:'2026-11-29T08:00:00.000Z'};
it('accepts a complete page or the oldest fifty with the full count',()=>{
  const reviews = Array.from({length:50},(_,i)=>({...row,workEventId:`10000000-0000-4000-8000-${String(i).padStart(12,'0')}`}));
  for (const page of [{reviews:[],totalCount:0},{reviews:[row],totalCount:1},{reviews,totalCount:51}])
    expect(parseRestoreReviewsV1(page)).toEqual(page);
});
it.each([
  null,{reviews:{},totalCount:0},{reviews:[],totalCount:0,extra:true},
  {reviews:[],totalCount:-1},{reviews:[],totalCount:0.1},{reviews:[],totalCount:2},
  {reviews:Array(51).fill(row),totalCount:51},{reviews:[row,row],totalCount:2},
  {reviews:[{...row,workEventId:'unknown'}],totalCount:1},
  {reviews:[{...row,occurredAt:'2026-02-31T08:00:00.000Z'}],totalCount:1},
  {reviews:[{...row,name:'private'}],totalCount:1},
])('rejects a malformed review page %#',value=>expect(parseRestoreReviewsV1(value)).toBeNull());
it('rejects unsafe and fractional counts on a full page',()=>{
  const reviews = Array.from({length:50},(_,i)=>({...row,workEventId:`10000000-0000-4000-8000-${String(i).padStart(12,'0')}`}));
  for (const totalCount of [51.5,Number.MAX_SAFE_INTEGER+1,'51']) {
    expect(parseRestoreReviewsV1({reviews,totalCount})).toBeNull();
  }
});
