// @vitest-environment jsdom
import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import type { ScrollViewProps, TextInputProps, ViewProps } from 'react-native';
import { ClockInput } from '../../src/timeEditing/ClockInput';
import { useRequiredForm } from '../../src/design/RequiredField';

vi.mock('react-native', () => ({
  View: ({ children, style, accessibilityRole, accessibilityLabel, accessibilityValue, accessibilityActions, accessibilityState, onAccessibilityAction }: ViewProps) =>
    <div data-height={(style as { height?: number })?.height} data-role={accessibilityRole} aria-label={accessibilityLabel} data-value={accessibilityValue?.text} aria-disabled={accessibilityState?.disabled}
      data-actions={accessibilityActions?.map(a => a.name).join(',')}
      onKeyDown={e => onAccessibilityAction?.({ nativeEvent: { actionName: e.key } } as never)}>{children}</div>,
  ScrollView: ({ ref, children, onScrollBeginDrag, onScroll, onScrollEndDrag, onMomentumScrollEnd, snapToOffsets, scrollEnabled }:
    ScrollViewProps & { ref: Ref<unknown> }) => {
    const node = useRef<HTMLDivElement>(null);
    useImperativeHandle(ref, () => ({ scrollTo: ({ y }: { y: number }) => { node.current!.scrollTop = y; } }));
    const offset = () => ({ nativeEvent: { contentOffset: { y: node.current!.scrollTop } } } as never);
    return <div ref={node} data-offsets={JSON.stringify(snapToOffsets)} data-enabled={scrollEnabled}
      onPointerDown={() => onScrollBeginDrag?.(offset())} onScroll={() => onScroll?.(offset())}
      onPointerUp={() => {
        const y = node.current!.scrollTop;
        onScrollEndDrag?.({ nativeEvent: { contentOffset: { y }, targetContentOffset: { y } } } as never);
      }}
      onTransitionEnd={() => onMomentumScrollEnd?.(offset())}>{children}</div>;
  },
}));
vi.mock('../../src/design/primitives', () => ({
  AppText: 'span',
  TextField: ({ ref, value, keyboardType, editable, accessibilityLabel, onChangeText, onKeyPress, placeholder, selectTextOnFocus }:
    TextInputProps & { ref: Ref<HTMLInputElement> }) =>
    <input ref={ref} value={value} data-keyboard={keyboardType} disabled={!editable} placeholder={placeholder}
      aria-label={accessibilityLabel} onFocus={e => { if (selectTextOnFocus) e.currentTarget.select(); }}
      onChange={e => onChangeText?.(e.target.value)}
      onKeyDown={e => onKeyPress?.({ nativeEvent: { key: e.key } } as never)}/>,
}));

afterEach(cleanup);

function setup(initial = '', disabled = false) {
  function Editor() {
    const form = useRequiredForm();
    const [value, setValue] = useState(initial);
    return <ClockInput label="Beginn" value={value} onChange={setValue} disabled={disabled} form={form} error={null}/>;
  }
  const { container } = render(<Editor/>);
  const [hoursWheel, minutesWheel] = container.querySelectorAll<HTMLElement>('[data-role="adjustable"]');
  return {
    hours: screen.getByLabelText('Beginn, Stunden') as HTMLInputElement,
    minutes: screen.getByLabelText('Beginn, Minuten') as HTMLInputElement,
    hoursWheel, minutesWheel,
  };
}

function wheel(w: HTMLElement) {
  const list = w.querySelector<HTMLElement>('[data-offsets]')!;
  const row = Number(list.firstElementChild!.getAttribute('data-height'));
  const offsets: number[] = JSON.parse(list.dataset.offsets!);
  return {
    list, offsets, row,
    selected: () => list.children[Math.round(list.scrollTop / row)]!.textContent,
    drag: (steps: number) => {
      fireEvent.pointerDown(list);
      fireEvent.scroll(list, { target: { scrollTop: list.scrollTop + steps * row } });
    },
    finish: () => fireEvent.transitionEnd(list),
  };
}

it('uses number pads, jumps across empty parts and keeps the selected rows aligned while typing', async () => {
  const { hours, minutes, hoursWheel, minutesWheel } = setup();
  for (const field of [hours, minutes]) {
    expect(field.placeholder).toBe('--');
    expect(field.dataset.keyboard).toBe('number-pad');
  }
  await userEvent.type(hours, '24');
  expect(hours.value).toBe('2');
  expect(hours).toHaveFocus();
  await userEvent.keyboard('3');
  expect(minutes).toHaveFocus();
  await userEvent.keyboard('{Backspace}');
  expect(hours).toHaveFocus();
  await userEvent.keyboard('76');
  expect(hours.value).toBe('07');
  expect(minutes.value).toBe('06');
  await userEvent.keyboard('{Backspace}{Backspace}');
  expect(hours).toHaveFocus();
  await userEvent.keyboard('0730');
  expect(minutes).toHaveFocus();
  expect(wheel(hoursWheel).selected()).toBe('07');
  expect(wheel(minutesWheel).selected()).toBe('30');
  expect(hoursWheel).toHaveAttribute('aria-label', 'Beginn');
  expect(hoursWheel).toHaveAttribute('data-value', '7 Uhr 30, Stunden');
});

it('updates during the drag, recentres after wrapping and ignores programmatic scroll events', () => {
  const { hours, minutes, hoursWheel, minutesWheel } = setup('23:00');
  const h = wheel(hoursWheel), m = wheel(minutesWheel);
  h.drag(1);
  expect(hours.value).toBe('00');
  h.finish();
  expect(h.selected()).toBe('00');
  m.drag(-1);
  expect(minutes.value).toBe('59');
  m.finish();
  expect(m.selected()).toBe('59');
  fireEvent.scroll(m.list, { target: { scrollTop: 0 } });
  expect(minutes.value).toBe('59');
});

it('exposes adjustable hours and minutes, including both accessibility actions', () => {
  const { hours, minutes, hoursWheel, minutesWheel } = setup('07:30');
  for (const w of [hoursWheel, minutesWheel]) expect(w.dataset.actions).toBe('increment,decrement');
  fireEvent.keyDown(hoursWheel, { key: 'increment' });
  fireEvent.keyDown(minutesWheel, { key: 'decrement' });
  expect(hours.value).toBe('08');
  expect(minutes.value).toBe('29');
  expect(wheel(minutesWheel).selected()).toBe('29');
  expect(minutesWheel).toHaveAttribute('data-value', '8 Uhr 29, Minuten');
});

it('locks numeric input, scrolling and accessibility actions together', () => {
  const { hours, minutes, hoursWheel, minutesWheel } = setup('07:30', true);
  expect(hours).toBeDisabled();
  expect(minutes).toBeDisabled();
  expect(hoursWheel).toHaveAttribute('aria-disabled', 'true');
  expect(wheel(minutesWheel).list.dataset.enabled).toBe('false');
  fireEvent.change(hours, { target: { value: '00' } });
  fireEvent.keyDown(hoursWheel, { key: 'increment' });
  wheel(minutesWheel).drag(-1);
  expect(hours.value).toBe('07');
  expect(minutes.value).toBe('30');
});

it('aligns the rendered rows and absolute Android snap positions at 420 dpi', () => {
  const { minutesWheel, minutes } = setup('07:59');
  const { list, offsets, row, selected } = wheel(minutesWheel);
  const density = 420 / 160;
  expect(selected()).toBe('59');
  expect(offsets.length).toBe(list.children.length);
  let top = 0;
  for (const [i, child] of Array.from(list.children).entries()) {
    // Yoga rounds absolute layout positions. ReactScrollViewManager truncates each snap offset.
    const snapped = Math.trunc(offsets[i] * density);
    expect(Math.abs(snapped - Math.round(top * density))).toBeLessThanOrEqual(1);
    top += Number(child.getAttribute('data-height'));
  }
  const next = offsets.indexOf(list.scrollTop) + 1;
  fireEvent.pointerDown(list);
  fireEvent.scroll(list, { target: { scrollTop: Math.trunc(offsets[next] * density) / density } });
  expect(minutes.value).toBe('00');
  expect(list.children[Math.round(list.scrollTop / row)].textContent).toBe('00');
});

it('recentres iOS drags without momentum and keeps wrapping after repeated slow gestures', () => {
  const { hoursWheel, hours } = setup('23:30');
  const h = wheel(hoursWheel);
  const last = h.list.scrollTop;
  for (let expected = 0; expected <= 23; expected++) {
    h.drag(1);
    fireEvent.pointerUp(h.list);
    expect(hours.value).toBe(String(expected).padStart(2, '0'));
    expect(h.selected()).toBe(hours.value);
    expect(h.list.scrollTop).toBeLessThanOrEqual(last);
  }
  expect(h.list.scrollTop).toBe(last);
  fireEvent.scroll(h.list, { target: { scrollTop: 0 } });
  expect(hours.value).toBe('23');
});
