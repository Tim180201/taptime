import { expect, it } from 'vitest';
import { parseEditedZonedMinute, toZonedMinuteInput, formatZonedDateTime } from '../../src/domain/BusinessLocalTime';
it.each(['2026-09-23T10:00:37.123456Z','2026-10-25T00:30:37.123Z','2026-10-25T01:30:37.987Z'])('preserves an unchanged minute as the exact original %s', original=>{
  expect(parseEditedZonedMinute(toZonedMinuteInput(original),original)).toBe(original);
});
it.each(['2026-10-25T02:31','2027-03-28T02:30'])('rejects newly entered ambiguous or nonexistent %s',value=>{
  expect(parseEditedZonedMinute(value,'2026-10-25T00:30:37.123Z')).toBeNull();
});
it('changes only the edited minute and presents ordinary Berlin dates',()=>{
  expect(parseEditedZonedMinute('2026-09-23T12:01','2026-09-23T10:00:37.123Z')).toBe('2026-09-23T10:01:00.000Z');
  expect(formatZonedDateTime('2026-09-23T10:00:37.123Z')).toBe('23.09.2026, 12:00');
});

it('offers the real Berlin instants in time order, without inventing a spring minute',async()=>{
  const {zonedLocalCandidates}=await import('../../src/domain/BusinessLocalTime');
  expect(zonedLocalCandidates('2026-10-25T02:30')).toEqual(['2026-10-25T00:30:00.000Z','2026-10-25T01:30:00.000Z']);
  expect(zonedLocalCandidates('2026-03-29T02:30')).toEqual([]);
  expect(zonedLocalCandidates('2026-03-29T03:30')).toEqual(['2026-03-29T01:30:00.000Z']);
});

it('T181 round trips every minute of the Berlin fold without changing the strict parser', async () => {
  const {zonedLocalCandidates,parseZonedLocalTimestamp} = await import('../../src/domain/BusinessLocalTime');
  for(let m=0;m<60;m++) {
    const minute=String(m).padStart(2,'0');
    const local='2026-10-25T02:'+minute;
    const choices=zonedLocalCandidates(local);
    expect(choices).toEqual(['2026-10-25T00:'+minute+':00.000Z','2026-10-25T01:'+minute+':00.000Z']);
    expect(choices.map(toZonedMinuteInput)).toEqual([local,local]);
    expect(parseZonedLocalTimestamp(local)).toBeNull();
    expect(zonedLocalCandidates('2026-03-29T02:'+minute)).toEqual([]);
  }
  expect(zonedLocalCandidates('2026-02-29T02:25')).toEqual([]);
  expect(zonedLocalCandidates('2026-10-25T02:99')).toEqual([]);
});
