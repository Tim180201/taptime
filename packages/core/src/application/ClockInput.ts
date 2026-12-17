export type ClockPart = 'hour' | 'minute';
export const clockSize = { hour: 24, minute: 60 } as const;

// A draft may have a missing or single digit part. Only HH:MM reaches the time parser as a valid minute.
export function clockDigits(value: string, part: ClockPart): string {
  return value.split(':')[part === 'hour' ? 0 : 1] ?? '';
}

export function isClockComplete(value: string): boolean {
  return /^\d{2}:\d{2}$/.test(value);
}

function replacePart(value: string, part: ClockPart, digits: string): string {
  const hour = part === 'hour' ? digits : clockDigits(value, 'hour');
  const minute = part === 'minute' ? digits : clockDigits(value, 'minute');
  return hour || minute ? `${hour}:${minute}` : '';
}

/** The input supplies the new text of one segment, including replacement and deletion. */
export function editClock(value: string, part: ClockPart, text: string) {
  const previous = clockDigits(value, part);
  // A tap can place the caret inside a completed segment instead of selecting it.
  if (previous.length === 2 && text.length === 3) {
    const inserted = [...text].findIndex((_, i) => text.slice(0, i) + text.slice(i + 1) === previous);
    if (inserted >= 0) text = text.charAt(inserted);
  }
  if (!/^\d{0,2}$/.test(text) || Number(text) >= clockSize[part]) return { value, focus: part };
  const digits = text.length === 1 && Number(text) * 10 >= clockSize[part] ? '0' + text : text;
  let focus = part;
  if (part === 'hour' && digits.length === 2) focus = 'minute';
  if (part === 'minute' && !digits) focus = 'hour';
  return { value: replacePart(value, part, digits), focus };
}

export function wheelDigits(part: ClockPart, index: number): string {
  const size = clockSize[part];
  return String(((index % size) + size) % size).padStart(2, '0');
}

export function selectClockRow(value: string, part: ClockPart, index: number): string {
  return replacePart(value, part, wheelDigits(part, index));
}

/** Wheels rotate independently. Passing midnight never changes the date or the other part. */
export function turnClock(value: string, part: ClockPart, steps: number): string {
  const index = Number(clockDigits(value, part)) + steps;
  return selectClockRow(value, part, index);
}
