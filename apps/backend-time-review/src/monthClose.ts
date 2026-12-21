import {MONTH_CLOSE_RESPONSE_BYTES,SELF_TIME_PAGE_SIZE,type MonthClosePage} from '@taptime/time-review-contract';

// A first close can span years of outstanding cases. Bound both lists by their
// encoded size, including JSON escaping, without dropping names or corrections.
export function monthPage(data:Omit<MonthClosePage,'nextCursor'>,offset=0):MonthClosePage {
  const {changes,blockers,overlaps,...header}=data;
  const budget=(MONTH_CLOSE_RESPONSE_BYTES-Buffer.byteLength(JSON.stringify({status:'ready',...header,
    changes:[],blockers:[],overlaps:[],nextCursor:changes[0]??null,nextNoticeOffset:Number.MAX_SAFE_INTEGER})))/2;
  const visible=changes.slice(0,SELF_TIME_PAGE_SIZE);
  while (visible.length && Buffer.byteLength(JSON.stringify(visible))>budget) visible.pop();
  const last=visible.at(-1);
  if (!last && changes.length) throw new Error('Oversized correction');
  let end=offset, bytes=0;
  while (end<blockers.length+overlaps.length) {
    const item=end<blockers.length ? blockers[end] : overlaps[end-blockers.length];
    bytes+=Buffer.byteLength(JSON.stringify(item))+1;
    if (bytes>budget) break;
    end++;
  }
  const more=end<blockers.length+overlaps.length;
  if (more && end===offset) throw new Error('Oversized month notice');
  return {...header,changes:visible,nextCursor:last && changes.length>visible.length ? {at:last.at,id:last.id}:null,
    blockers:blockers.slice(offset,end),overlaps:overlaps.slice(Math.max(0,offset-blockers.length),Math.max(0,end-blockers.length)),
    ...(more ? {nextNoticeOffset:end} : {})};
}

/** Guard failures abort the whole command, including adjudications and receipts.
 * Only return statuses supported by the installed editing clients. */
export function monthError(error: unknown) {
  if (error instanceof Error && 'code' in error) {
    if (error.code === 'P0152') return {status:'outside_window'} as const;
    if (error.code === 'P0153') return {status:'reason_required'} as const;
  }
  return null;
}
