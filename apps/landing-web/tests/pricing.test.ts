// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { initPricing } from '../src/pricing';

function prices() {
  const html = readFileSync(resolve(import.meta.dirname, '../index.html'), 'utf8');
  return new DOMParser().parseFromString(html, 'text/html').querySelector<HTMLElement>('.rates')!;
}

test.each([
  ['empty table', 'tbody', ''],
  ['missing cap', 'tbody th', 'bis ?'],
  ['invalid cap', 'tbody th', 'bis 0'],
  ['duplicate cap', 'tbody tr:nth-child(2) th', 'bis 5'],
  ['decreasing cap', 'tbody tr:nth-child(2) th', 'bis 4'],
  ['invalid price', 'tbody td', '–'],
])('keeps the HTML table and offer without creating an unusable slider for %s', (_, selector, value) => {
  const rates = prices();
  rates.querySelector(selector)!.textContent = value;
  const fallback = rates.innerHTML;
  initPricing(rates);
  expect(rates.innerHTML).toBe(fallback);
  expect(rates.querySelector('input')).toBeNull();
});

test('both the slider and the package buttons use the limits and prices from the HTML', () => {
  const rates = prices();
  rates.querySelector('tbody tr:nth-child(2) th')!.textContent = 'bis 12';
  rates.querySelector('tbody tr:nth-child(2) td')!.textContent = '26 €';
  initPricing(rates);
  rates.querySelectorAll('button')[1].click();
  expect(rates.querySelector('input')!.valueAsNumber).toBe(12);
  expect(rates.querySelector('.package-name')!.textContent).toBe('Paket bis 12 aktive Zugänge');
  expect(rates.querySelector('strong')!.textContent).toBe('26 €');
});
