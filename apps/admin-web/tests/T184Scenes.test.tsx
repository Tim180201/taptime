// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import type { Root } from 'react-dom/client';

let root: Root;
vi.mock('react-dom/client', async importOriginal => {
  const client = await importOriginal<typeof import('react-dom/client')>();
  return { ...client, createRoot: (el: HTMLElement) => (root = client.createRoot(el)) };
});
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(new Date('2026-09-23T12:00:00Z'));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  HTMLElement.prototype.scrollIntoView = vi.fn();
  window.matchMedia = vi.fn().mockImplementation(() => ({matches:false,addEventListener(){},removeEventListener(){}}));
  document.body.innerHTML = '<div id="root"></div>';
});
afterEach(() => {
  root?.unmount();
  vi.useRealTimers();
  document.body.replaceChildren();
});
async function open(path:string, variant:string) {
  history.replaceState(null,'',path);
  Object.assign(window,{layoutScenario:variant});
  await import('./layoutFixture');
}
const click = async (name:string,role='button') => fireEvent.click(await screen.findByRole(role,{name}));
const change = (label:string,value:string) => fireEvent.change(screen.getByLabelText(label),{target:{value}});

it.each(['blocked','ready','closed'])('renders July records and closure state %s', async state => {
  await open('/lohnexport?monat=2026-07','t184-month-'+state);
  const section=within(await screen.findByRole('region',{name:'Monatsabschluss'}));
  await screen.findByRole('table',{name:'Geladene Arbeitszeiten'});
  expect(screen.getByText('Werkstatt')).toBeTruthy();
  if(state==='blocked'){
    expect(await section.findByRole('link',{name:/Prüffall/})).toBeTruthy();
    expect(section.getByRole('link',{name:/Laufende Zeit/})).toBeTruthy();
  } else if(state==='ready'){
    expect(await section.findByText(/Überschneidende Zeiten bei/)).toBeTruthy();
    expect(screen.getAllByText('Überschneidung mit einer weiteren Zeit')).toHaveLength(2);
  } else {
    expect(await section.findByText(/Abgeschlossen am/)).toBeTruthy();
    expect(within(screen.getByRole('table',{name:'Korrekturen'})).getByText(/Ende nach Rücksprache/)).toBeTruthy();
  }
  expect(!!section.queryByRole('button',{name:'Monat abschließen'})).toBe(state==='ready');
});
it('shows both assignment states including the actual count',async()=>{
  await open('/einrichtung','t184-strict');
  await click('Kunden und Projekte','tab');
  await screen.findByText(/^Ausgeschaltet · 2 Mitarbeiter/);
  await click('Strenge Zuordnung einschalten');
  await screen.findByText(/^Eingeschaltet · 2 Mitarbeiter/);
  expect(screen.getByRole('button',{name:'Strenge Zuordnung ausschalten'})).toBeTruthy();
});
it('shows the specific reason for an unassigned card',async()=>{
  await open('/pruefungen','t184-review-unassigned');
  await screen.findByText(/Das Arbeitsziel war .* nicht zugeordnet.*Vertretung vorlag/);
});
it.each(['quota','customer'])('displays the stale %s notice after saving',async kind=>{
  await open('/kunden','t184-'+kind+'-stale');
  await click('Werkstatt am Park');
  const quota=kind==='quota';
  await click(quota?'Ändern':'Kunde umbenennen');
  change(quota?'Stunden pro Monat (optional)':'Neuer Kundenname',quota?'45':'Werkstatt am See');
  await click(quota?'Kontingent speichern':'Namen speichern');
  const notice=await screen.findByText(quota?/Das Kontingent wurde inzwischen geändert/:/Der Kunde wurde inzwischen geändert/);
  expect(notice.closest('[role="alert"]')).toBeTruthy();
  expect(notice.textContent).not.toContain('Werkstatt');
});
it.each(['empty','set'])('renders archived personnel number %s',async state=>{
  await open('/archiv','t184-personnel-'+state);
  const row=await screen.findByRole('row',{name:/Erika Ehemalig/});
  fireEvent.click(within(row).getByRole('link',{name:/Zeiten ansehen/}));
  await screen.findByText('Diese Zeiten können nur noch angesehen werden.');
  await click('Personalnummer');
  const dialog=within(await screen.findByRole('dialog',{name:'Personalnummer'}));
  if(state==='empty'){
    await dialog.findByText(/nur einmal nachtragen/);
    expect(dialog.getByRole('textbox')).toMatchObject({value:'',readOnly:false,disabled:false});
  } else {
    await dialog.findByText('P-00417');
    expect(dialog.queryByRole('textbox')).toBeNull();
  }
});
it('selects two different offsets for a half-hour interval',async()=>{
  await open('/beschaeftigte/70000000-0000-4000-8000-000000000001?monat=2026-09','t184-repeated-hour');
  await click('Zeit hinzufügen');
  change('Datum','2025-10-26');
  for(const [label,minutes] of [['Von','45'],['Bis','15']]) {
    change(label+', Stunden','02');
    change(label+', Minuten',minutes);
  }
  const pick=(name:string,label:string)=>{
    const select=screen.getByRole('combobox',{name:name+' bei der Zeitumstellung'}) as HTMLSelectElement;
    const option=within(select).getByRole('option',{name:label}) as HTMLOptionElement;
    fireEvent.change(select,{target:{value:option.value}});
    return select;
  };
  const start=pick('Beginn','Erste Stunde (Sommerzeit)');
  const end=pick('Ende','Zweite Stunde (Winterzeit)');
  expect(Date.parse(end.value)-Date.parse(start.value)).toBe(30*60*1000);
});
it('keeps the selected month after late payroll replies without claiming closure',async()=>{
  vi.setSystemTime(new Date('2026-10-15T12:00:00Z'));
  await open('/lohnexport','t122c-month-race');
  await screen.findByText('Arbeitszeit 2026-09');
  const subtitle=()=>document.querySelector('.page-subtitle')?.textContent;
  expect(subtitle()).toBe('September 2026');
  for(let i=0;i<5;i++) await click('Voriger Monat');
  await screen.findByText('Arbeitszeit 2026-04');
  const reads=(window as unknown as {t122cReads:{month:string;finished:boolean}[]}).t122cReads;
  await vi.waitFor(()=>expect(reads.every(r=>r.finished)).toBe(true),{timeout:2500});
  expect(reads.map(r=>r.month)).toEqual(expect.arrayContaining(['2026-08','2026-07','2026-06','2026-05','2026-04']));
  expect(subtitle()).toBe('April 2026');
  expect(screen.getByText('Arbeitszeit 2026-04')).toBeTruthy();
});

// VORPRUEFUNG T-184 F2
it('loads the closure panel in the normal T122c payroll scene', async () => {
  vi.setSystemTime(new Date('2026-10-15T12:00:00Z'));
  await open('/lohnexport','t122c-month-race');
  await screen.findByText('Arbeitszeit 2026-09');
  const panel = await screen.findByRole('region',{name:'Monatsabschluss'});
  await vi.waitFor(() => expect(panel.getAttribute('aria-busy')).toBe('false'));
  expect(panel.querySelector('[role=alert]')?.textContent).toBeUndefined();
  expect(screen.getByRole('button',{name:'CSV herunterladen'})).toMatchObject({disabled:false});
});
