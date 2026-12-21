// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';

it('contains the synthetic failure without exposing details in the fallback',async()=>{
  document.body.innerHTML='<div id="root"></div>';
  Object.assign(window,{layoutScenario:'t184-render-error'});
  const logged=vi.spyOn(console,'error').mockImplementation(()=>{});
  try {
    await import('./layoutFixture');
    const alert=await screen.findByRole('alert');
    expect(alert.closest('main')).toBeTruthy();
    expect(within(alert).getByRole('heading').textContent).toBe('Diese Seite konnte nicht angezeigt werden.');
    expect(within(alert).getByRole('button',{name:'Neu laden'})).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Synthetic render failure|Beispiel Gebäudereinigung/);
  } finally { logged.mockRestore(); }
});
