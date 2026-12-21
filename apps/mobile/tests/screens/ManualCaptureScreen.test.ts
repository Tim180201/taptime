// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MobileWorkCapability, MobileWorkState } from '../../src/work/contracts';

vi.mock('react-native', () => {
  const element = ({ children, accessibilityRole }: {
    children?: ReactNode; accessibilityRole?: string;
  }) => createElement('div', { role: accessibilityRole }, children);
  return {
    findNodeHandle:()=>null, AccessibilityInfo:{announceForAccessibility:vi.fn()},
    View: element, Text: element, TextInput: () => null,
    ScrollView: ({ children }: {children?: ReactNode}) => createElement('div', {'data-scroll-view': true}, children),
    ActivityIndicator: () => null,
    Keyboard: { dismiss: vi.fn() }, StyleSheet: { create: (value: unknown) => value, flatten: () => ({}) },
    Pressable: ({ children, onPress, disabled, accessibilityLabel, accessibilityState, accessibilityHint }: {
      children?: ReactNode; onPress?: () => void; disabled?: boolean;
      accessibilityLabel?: string; accessibilityState?: { selected?: boolean }; accessibilityHint?: string;
    }) => createElement('button', { onClick: onPress, disabled,
      'aria-label': accessibilityLabel, 'aria-pressed': accessibilityState?.selected, 'aria-description': accessibilityHint }, children),
  };
});

const { ManualCaptureScreen } = await import('../../src/screens/ManualCaptureScreen');
const target = { targetType: 'general_work' as const, targetId: 'general', displayName: 'Allgemeine Arbeit' };
const state: MobileWorkState = {
  status: 'ready', submitting: false, loadingMore: false, outcome: null,
  targets: { targets: [target], nextCursor: null },
  ownTime: { activeRecord: null, records: [], nextCursor: null,
    windowStartedAt: '2026-09-01T00:00:00Z', windowEndedAt: '2026-09-18T12:00:00Z' },
};
let container: HTMLDivElement;
let root: Root;
let work: MobileWorkCapability;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  root = createRoot(container);
  work = { getState: () => state, subscribe: () => () => {},
    refresh: vi.fn(async () => {}), loadMoreOwnTime: vi.fn(async () => {}),
    triggerManual: vi.fn(async () => {}), triggerBreak: vi.fn(async () => {}), stopActiveTime: vi.fn(async () => {}) };
  await act(async () => { root.render(createElement(ManualCaptureScreen, { work })); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  vi.unstubAllGlobals();
});
function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent === label);
  expect(found, `button ${label}`).toBeDefined();
  return found!;
}
async function press(label: string) {
  await act(async () => { button(label).click(); });
}

describe('T103 ManualCaptureScreen states', () => {
  it('Abnahme LK-4: starts only a selected work target, without a pause entry', async () => {
    expect([...container.querySelectorAll('button')].some(b=>b.textContent==='Pause')).toBe(false);
    expect([...container.querySelectorAll('button')].some(b=>b.textContent==='Zeit starten')).toBe(false);
    await press(target.displayName);
    const card = container.querySelector('[data-scroll-view]')?.nextElementSibling;
    expect([...card!.querySelectorAll('button')].map(item => item.textContent)).toEqual(['Zeit starten']);
    await press('Zeit starten');
    expect(work.triggerManual).toHaveBeenCalledExactlyOnceWith(target);
  });
  it.each([null,'2026-10-04T08:30:00.000Z'])('shows the running state and locks every button (%s)', async breakStartedAt => {
    const active={timeRecordId:'entry',source:'canonical' as const,targetType:'general_work' as const,targetId:'general',targetDisplayName:'Allgemeine Arbeit',status:'started' as const,startedAt:'2026-10-04T06:12:00.000Z',stoppedAt:null,startedVia:'manual' as const,stoppedVia:null,breakStartedAt};
    const running={...state,status:'ready' as const,ownTime:{...(state as Extract<MobileWorkState,{status:'ready'}>).ownTime,activeRecord:active},submitting:false};
    work.getState=()=>running;
    await act(async()=>root.render(createElement(ManualCaptureScreen,{work})));
    expect(container.textContent).toContain(breakStartedAt?'Pause seit 10:30 · Allgemeine Arbeit':'Läuft seit 08:12 · Allgemeine Arbeit');
    expect(button('Zeit beenden')).toBeDefined();expect(button(breakStartedAt?'Pause beenden':'Pause starten')).toBeDefined();
    const busy={...running,submitting:true};
    work.getState=()=>busy;
    await act(async()=>root.render(createElement(ManualCaptureScreen,{work})));
    expect([...container.querySelectorAll('button')].every(b=>b.disabled)).toBe(true);
  });
});

it.each([
  ['Vor Ort starten', 'onsite'],
  ['Online starten', 'online'],
] as const)('starts the selected target with a single press on %s in the fixed card', async (label, mode) => {
  const longTarget = {...target, displayName:'Musikunterricht für Fortgeschrittene am städtischen Gymnasium'};
  const enabled = {...state,workModeEnabled:true,targets:{targets:[longTarget],nextCursor:null}};
  work.getState = () => enabled;
  await act(async () => root.render(createElement(ManualCaptureScreen, {work})));
  await press(longTarget.displayName);

  const list = container.querySelector('[data-scroll-view]')!;
  const card = list.nextElementSibling!;
  const nameArea = card.querySelector('[data-scroll-view]')!;
  expect(nameArea.textContent).toBe(longTarget.displayName);
  expect(container.textContent).not.toContain('Zeit starten');
  for (const title of ['Vor Ort starten','Online starten']) {
    const start = button(title);
    expect(card.contains(start)).toBe(true);
    expect(list.contains(start)).toBe(false);
    expect(nameArea.contains(start)).toBe(false);
    expect(start.getAttribute('aria-label')).toBe(title);
  }
  await press(label);
  expect(work.triggerManual).toHaveBeenCalledExactlyOnceWith(longTarget, mode);

  const submitting = {...enabled,submitting:true};
  work.getState = () => submitting;
  await act(async () => root.render(createElement(ManualCaptureScreen, {work})));
  for (const title of ['Vor Ort starten','Online starten']) {
    expect(button(title).disabled).toBe(true);
    await press(title);
  }
  expect(work.triggerManual).toHaveBeenCalledTimes(1);
});

it('requires a fresh choice for a different offline target and skips the choice for stop and pause', async () => {
  const { OfflineManualCaptureScreen } = await import('../../src/screens/OfflineManualCaptureScreen');
  const other = {...target,targetId:'other',displayName:'Anderes Ziel'};
  const active = {timeRecordId:'entry',source:'canonical' as const,targetType:target.targetType,targetId:target.targetId,
    targetDisplayName:target.displayName,status:'started' as const,startedAt:'2026-09-18T08:00:00Z',
    stoppedAt:null,startedVia:'manual' as const,stoppedVia:null};
  const manual = {
    readOfflineManualTargets: async () => ({status:'ready' as const,targets:[target,other],workModeEnabled:true}),
    captureManual: vi.fn(async () => ({status:'saved' as const,workEventId:'event'})),
    captureBreak: vi.fn(async () => ({status:'saved' as const,workEventId:'break'})),
  };
  const confirmedOwnTime = {...state.ownTime,activeRecord:active};
  await act(async()=>root.render(createElement(OfflineManualCaptureScreen,{manual,confirmedOwnTime,restorationKey:'account'})));
  await press(other.displayName);
  expect(container.textContent).toContain('Online / vor Ort');
  expect(button('Jetzt erfassen').disabled).toBe(true);
  await press('Online');
  await press(target.displayName);
  expect(container.textContent).not.toContain('Online / vor Ort');
  await press('Jetzt erfassen');
  expect(manual.captureManual).toHaveBeenLastCalledWith(target);
  await press(other.displayName);
  expect(button('Jetzt erfassen').disabled).toBe(true);
  await press('Vor Ort');
  await press('Jetzt erfassen');
  expect(manual.captureManual).toHaveBeenLastCalledWith(other,'onsite');
  await press('Pause');
  expect(container.textContent).not.toContain('Online / vor Ort');
  await press('Jetzt erfassen');
  expect(manual.captureBreak).toHaveBeenCalledOnce();
});

it('T150 clears the displayed name and selection as soon as the offline lease expires', async () => {
  const { OfflineManualCaptureScreen } = await import('../../src/screens/OfflineManualCaptureScreen');
  vi.useFakeTimers();
  try {
    const customer = {targetType:'customer' as const,targetId:'private',displayName:'Testkunde'};
    const manual = {
      readOfflineManualTargets: async () => ({status:'ready' as const,targets:[customer,target],validUntil:Date.now()+1000}),
      captureManual:vi.fn(async () => ({status:'saved' as const,workEventId:'event'})),
    };
    await act(async () => root.render(createElement(OfflineManualCaptureScreen,{manual,restorationKey:'owner'})));
    await press(customer.displayName);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(container.textContent).not.toContain(customer.displayName);
    expect(container.textContent).toContain('Noch kein Arbeitsziel ausgewählt');
    expect(container.textContent).toContain('Pause');
    await press(target.displayName);
    await press('Jetzt erfassen');
    expect(manual.captureManual).toHaveBeenCalledExactlyOnceWith(target);
  } finally { vi.useRealTimers(); }
});

// VORPRUEFUNG T-150 F2
it('T150 keeps a selected general work target usable across lease expiry', async () => {
  const { OfflineManualCaptureScreen } = await import('../../src/screens/OfflineManualCaptureScreen');
  vi.useFakeTimers();
  try {
    const manual = {
      readOfflineManualTargets: async () => ({status:'ready' as const,targets:[target],validUntil:Date.now()+1000}),
      captureManual:vi.fn(async () => ({status:'saved' as const,workEventId:'event'})),
    };
    await act(async () => root.render(createElement(OfflineManualCaptureScreen,{manual,restorationKey:'owner'})));
    await press(target.displayName);
    expect(button(target.displayName).getAttribute('aria-pressed')).toBe('true');
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await press('Jetzt erfassen');
    expect(manual.captureManual).toHaveBeenCalledExactlyOnceWith(target);
  } finally { vi.useRealTimers(); }
});

it('T150 keeps the selected work mode with general work across expiry', async () => {
  const { OfflineManualCaptureScreen } = await import('../../src/screens/OfflineManualCaptureScreen');
  vi.useFakeTimers();
  try {
    const manual = {
      readOfflineManualTargets: async () => ({status:'ready' as const,targets:[target],validUntil:Date.now()+1000,workModeEnabled:true}),
      captureManual:vi.fn(async () => ({status:'saved' as const,workEventId:'event'})),
    };
    await act(async () => root.render(createElement(OfflineManualCaptureScreen,{manual,restorationKey:'owner'})));
    await press(target.displayName);
    await press('Online');
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await press('Jetzt erfassen');
    expect(manual.captureManual).toHaveBeenCalledExactlyOnceWith(target,'online');
  } finally { vi.useRealTimers(); }
});
