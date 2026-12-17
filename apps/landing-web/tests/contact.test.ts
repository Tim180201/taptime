// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { landingHtml } from '../src/contact';

const source = readFileSync(resolve(import.meta.dirname, '../index.html'), 'utf8');
const page = new DOMParser().parseFromString(landingHtml(source), 'text/html');
const link = (selector: string) => new URL(page.querySelector(selector)!.getAttribute('href')!);

test('the start request includes empty fields and a visible fallback address', () => {
  const start = link('.invitation a');
  expect(start.protocol).toBe('mailto:');
  expect(start.pathname).toBe('kontakt@taptura.de');
  expect([...start.searchParams]).toEqual([
    ['subject', 'Taptura kostenlos starten'],
    ['body', 'Betrieb:\r\n\r\nIhr Name:\r\n\r\nE-Mail-Adresse für die Einladung:\r\n\r\nUngefähre Zahl der Mitarbeiter:\r\n\r\nBranche:'],
  ]);
  expect(page.querySelector('.invitation p')!.textContent).toContain(start.pathname);
});

test('the demo and direct contact have separate, complete mail links', () => {
  expect(link('.demo a').href).toBe('mailto:kontakt@taptura.de?subject=Taptura%20Demo');
  expect(link('footer a[href^="mailto:"]').href).toBe('mailto:kontakt@taptura.de');
});
