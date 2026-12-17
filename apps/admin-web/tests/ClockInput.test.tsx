// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { ClockInput } from '../src/ClockInput';
import { RequiredForm } from '../src/RequiredForm';

afterEach(cleanup);

function setup(initial = '', disabled = false) {
  const submitted = vi.fn();
  function Editor() {
    const [value, setValue] = useState(initial);
    return <RequiredForm onSubmit={event => { event.preventDefault(); submitted(value); }}>
      <ClockInput label="Von" value={value} onChange={setValue} disabled={disabled}/>
      <button>Speichern</button>
    </RequiredForm>;
  }
  const { container } = render(<Editor/>);
  return {
    submitted,
    hours: screen.getByRole('spinbutton', { name: 'Von, Stunden' }) as HTMLInputElement,
    minutes: screen.getByRole('spinbutton', { name: 'Von, Minuten' }) as HTMLInputElement,
    hourWheel: container.querySelector('.clock-wheel.hour')!,
    minuteWheel: container.querySelector('.clock-wheel.minute')!,
  };
}

it('opens empty with numeric segments and does not save partial input as midnight', async () => {
  const { hours, minutes, submitted } = setup();
  for (const [field, max] of [[hours, '23'], [minutes, '59']] as const) {
    expect(field.value).toBe('');
    expect(field.placeholder).toBe('--');
    expect(field).toHaveAttribute('inputmode', 'numeric');
    expect(field).toHaveAttribute('aria-valuemin', '0');
    expect(field).toHaveAttribute('aria-valuemax', max);
    expect(field).toHaveAttribute('aria-valuetext', 'Keine Angabe');
  }
  await userEvent.type(hours, '2');
  await userEvent.click(screen.getByText('Speichern'));
  expect(submitted).not.toHaveBeenCalled();
  expect(hours).toHaveFocus();
  expect(hours).toHaveAttribute('aria-invalid', 'true');
});

it('advances to minutes, rejects 24, deletes back into hours and handles single-digit shortcuts', async () => {
  const { hours, minutes, submitted } = setup();
  await userEvent.type(hours, '24');
  expect(hours.value).toBe('2');
  expect(hours).toHaveFocus();
  expect(screen.queryByRole('alert')).toBeNull();
  await userEvent.keyboard('3');
  expect(hours.value).toBe('23');
  expect(minutes).toHaveFocus();
  await userEvent.keyboard('{Backspace}');
  expect(hours).toHaveFocus();
  await userEvent.keyboard('76');
  expect(hours.value).toBe('07');
  expect(minutes.value).toBe('06');
  expect(minutes).toHaveFocus();
  await userEvent.keyboard('{Backspace}{Backspace}');
  expect(hours).toHaveFocus();
  await userEvent.keyboard('0730');
  expect(hours).toHaveAttribute('aria-valuenow', '7');
  expect(minutes).toHaveAttribute('aria-valuetext', '30 Minuten');
  await userEvent.click(screen.getByText('Speichern'));
  expect(submitted).toHaveBeenCalledWith('07:30');
});

it('synchronizes both wheels, arrow keys and the displayed minute in both directions', async () => {
  const { hours, minutes, hourWheel, minuteWheel } = setup('23:00');
  hours.focus();
  await userEvent.keyboard('{ArrowUp}');
  expect(hours.value).toBe('00');
  expect(hourWheel.children[1]).toHaveTextContent('00');
  await userEvent.tab();
  expect(minutes).toHaveFocus();
  await userEvent.keyboard('{ArrowDown}');
  expect(minutes.value).toBe('59');
  expect(minuteWheel.children[1]).toHaveTextContent('59');
  expect(fireEvent.wheel(minuteWheel, { deltaY: 100, ctrlKey: true })).toBe(true);
  expect(minutes.value).toBe('59');
  expect(fireEvent.wheel(minuteWheel, { deltaY: 100 })).toBe(false);
  fireEvent.wheel(hourWheel, { deltaY: -100 });
  expect(hours.value).toBe('23');
  expect(minutes.value).toBe('00');
  expect(minuteWheel.children[1]).toHaveTextContent('00');
  await userEvent.tab();
  expect(screen.getByText('Speichern')).toHaveFocus();
});

it('leaves locked times untouched even for wheel and keyboard events', () => {
  const { hours, minutes, hourWheel, minuteWheel } = setup('07:30', true);
  expect(hours).toBeDisabled();
  expect(minutes).toBeDisabled();
  fireEvent.keyDown(hours, { key: 'ArrowUp' });
  fireEvent.wheel(hourWheel, { deltaY: 100 });
  fireEvent.wheel(minuteWheel, { deltaY: -100 });
  fireEvent.change(minutes, { target: { value: '00' } });
  expect(hours.value).toBe('07');
  expect(minutes.value).toBe('30');
});
