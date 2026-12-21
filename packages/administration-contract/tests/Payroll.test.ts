import { expect, it } from 'vitest';
import { isPersonnelNumber, isStoredPersonnelNumber } from '../src/payroll.js';

it('still reads stored numbers with a leading hyphen using the original limits', () => {
  expect(isStoredPersonnelNumber('-003')).toBe(true);
  expect(isStoredPersonnelNumber('-')).toBe(true);
  expect(isStoredPersonnelNumber('-'.repeat(21))).toBe(false);
  expect(isStoredPersonnelNumber('-_')).toBe(false);
});

it('allows a hyphen only after the first letter or digit of a new personnel number', () => {
  for (const value of ['-', '-003', '--A', '', 'A_1', 'A\n', 'A'.repeat(21), 123]) {
    expect(isPersonnelNumber(value), String(value)).toBe(false);
  }
  for (const value of [null, '0', 'a', 'Z', '0001-A', 'a-0-', '9'.repeat(20)]) {
    expect(isPersonnelNumber(value), String(value)).toBe(true);
  }
});

it('T183 accepts exactly ASCII letters or digits at the start and preserves the old read alphabet', () => {
  const first = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  for (const char of [...Array.from({ length: 128 }, (_, code) => String.fromCharCode(code)), 'ä', '１', '🙂']) {
    const value = char + '-'.repeat(19);
    expect(isPersonnelNumber(value), JSON.stringify(char)).toBe(first.includes(char));
    expect(isStoredPersonnelNumber(value), JSON.stringify(char)).toBe((first + '-').includes(char));
    expect(isPersonnelNumber(value + '0')).toBe(false);
  }
});
