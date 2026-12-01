import { shiftMonth } from './TimeCalendar';

export interface MonthlyUsage {
  readonly months: readonly { readonly month: string; readonly people: number }[];
  readonly average: number | null;
}

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;

export function isMonthlyUsage(value: unknown): value is MonthlyUsage {
  if (!object(value) || Object.keys(value).length !== 2 || !Array.isArray(value.months) || value.months.length !== 4) return false;
  const [current] = value.months;
  if (!object(current) || typeof current.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(current.month)) return false;
  const month = current.month;
  return value.months.every((row, i) => object(row) && Object.keys(row).length === 2
    && row.month === shiftMonth(month,-i) && count(row.people))
    && (value.average === null || typeof value.average === 'number' && count(value.average * 10));
}
