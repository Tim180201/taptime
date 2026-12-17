import { expect, it } from 'vitest';
import { clockDigits, editClock, turnClock } from '../../src/application/ClockInput';

it('keeps incomplete digits distinct from midnight and advances only on a complete hour', () => {
  const first = editClock('', 'hour', '0');
  expect(first).toEqual({ value: '0:', focus: 'hour' });
  const hour = editClock(first.value, first.focus, '07');
  expect(hour).toEqual({ value: '07:', focus: 'minute' });
  const minute = editClock(hour.value, hour.focus, '3');
  expect(minute).toEqual({ value: '07:3', focus: 'minute' });
  expect(editClock(minute.value, minute.focus, '30')).toEqual({ value: '07:30', focus: 'minute' });
});

it('advances for 3–9, pads minute digits 6–9, and waits for every possible tens digit', () => {
  for (let n = 0; n <= 9; n++) {
    expect(editClock('12:34', 'hour', String(n))).toEqual({
      value: n < 3 ? `${n}:34` : `0${n}:34`, focus: n < 3 ? 'hour' : 'minute',
    });
    expect(editClock('12:34', 'minute', String(n))).toEqual({
      value: n < 6 ? `12:${n}` : `12:0${n}`, focus: 'minute',
    });
  }
});

it('accepts 20 through 23 and ignores 24 through 29 without advancing', () => {
  for (let n = 20; n <= 29; n++) {
    expect(editClock('2:15', 'hour', String(n))).toEqual(
      n < 24 ? { value: `${n}:15`, focus: 'minute' } : { value: '2:15', focus: 'hour' },
    );
  }
});

it('does not accept malformed, overlong or out-of-range replacements', () => {
  for (const invalid of ['a', '12:00', '1234', ' 4', '60', '99', '1a', '3.']) {
    expect(editClock('07:05', 'minute', invalid)).toEqual({ value: '07:05', focus: 'minute' });
  }
  expect(editClock('07:05', 'hour', '123').value).toBe('07:05');
});

it('restarts a complete segment even when a tap placed the caret between digits', () => {
  for (const text of ['807', '087', '078']) {
    expect(editClock('07:05', 'hour', text)).toEqual({ value: '08:05', focus: 'minute' });
  }
});

it('deletes back into hours and allows a completely empty draft', () => {
  expect(editClock('07:30', 'minute', '3')).toEqual({ value: '07:3', focus: 'minute' });
  expect(editClock('07:3', 'minute', '')).toEqual({ value: '07:', focus: 'hour' });
  expect(editClock('07:', 'minute', '')).toEqual({ value: '07:', focus: 'hour' });
  expect(editClock('07:', 'hour', '').value).toBe('');
  expect(clockDigits('', 'minute')).toBe('');
});

it('rotates every minute and hour independently in both directions, including multiple turns', () => {
  expect(turnClock('23:59', 'hour', 1)).toBe('00:59');
  expect(turnClock('00:00', 'minute', -1)).toBe('00:59');
  expect(turnClock('00:00', 'hour', -49)).toBe('23:00');
  expect(turnClock('23:59', 'minute', 121)).toBe('23:00');
  const start = turnClock('', 'hour', 7);
  expect(start).toBe('07:');
  expect(turnClock(start, 'minute', 0)).toBe('07:00');
  for (let i = 0; i < 60; i++) {
    const value = turnClock('23:00', 'minute', i);
    expect(value).toBe('23:' + String(i).padStart(2, '0'));
    expect(turnClock(value, 'minute', -i)).toBe('23:00');
  }
});
