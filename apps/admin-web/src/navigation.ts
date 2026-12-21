import { BUSINESS_TIME_ZONE, businessDay, shiftMonth } from '@taptime/core';
import { parseZonedLocalTimestamp } from './timeZone';
import type { AdministrationSection } from './contracts';

export const adminViews = [
  { slug: 'uebersicht', label: 'Übersicht' },
  { slug: 'kunden', label: 'Kunden' },
  { slug: 'beschaeftigte', label: 'Mitarbeiter' },
  { slug: 'pruefungen', label: 'Zeiten prüfen' },
  { slug: 'meine-zeiten', label: 'Meine Zeiten' },
  { slug: 'manuell', label: 'Manuell' },
  { slug: 'einrichtung', label: 'Einrichtung' },
  { slug: 'lohnexport', label: 'Lohnexport' },
  { slug: 'archiv', label: 'Archiv' },
] as const;

export type AdminView = (typeof adminViews)[number]['slug'];
export type TimeRecordStatusFilter = 'alle' | 'laufend' | 'abgeschlossen';
export type CaptureTypeFilter = 'alle' | 'gescannt' | 'manuell-erfasst';

const allowedViews = new Set<string>(adminViews.map((view) => view.slug));
const allowedStatuses = new Set<string>(['alle', 'laufend', 'abgeschlossen']);
const allowedCaptureTypes = new Set<string>(['alle', 'gescannt', 'manuell-erfasst']);

export interface AdminRoute {
  readonly view: AdminView;
  readonly archiveTab?: 'mitarbeiter' | 'ziele';
  readonly setupTab?: 'standorte'|'tags';
  readonly setupMembershipId?: string;
  readonly personId?: string;
  readonly reviewTarget?: { readonly membershipId: string; readonly kind: 'review'|'recovery' };
  readonly customerId?: string;
  readonly customerPersonId?: string;
  readonly locationId: string | null;
  readonly month: string | null;
  readonly status: TimeRecordStatusFilter;
  readonly captureType: CaptureTypeFilter;
}

export function routeFromLocation(pathname: string, search: string): AdminRoute {
  const raw = pathname.replace(/^\/+|\/+$/g, '');
  const personId = raw.startsWith('beschaeftigte/') ? validLocationId(raw.slice('beschaeftigte/'.length)) : null;
  const candidate = personId !== null ? 'beschaeftigte' : raw === 'arbeitszeiten' ? 'lohnexport' : raw;
  const view = allowedViews.has(candidate) ? candidate as AdminView : 'uebersicht';
  const parameters = new URLSearchParams(search);
  const locationId = validLocationId(parameters.get('standort'));
  if (view === 'pruefungen') {
    const membershipId = validLocationId(parameters.get('mitarbeiter'));
    const month = validMonth(parameters.get('monat'));
    const kind = parameters.get('fall');
    if (month && membershipId && (kind === 'review' || kind === 'recovery')) {
      return {...defaultRoute(view, locationId), month, reviewTarget: {membershipId, kind}};
    }
  }
  if (view !== 'lohnexport') return { ...(view==='archiv' ? {archiveTab:parameters.get('bereich')==='ziele' ? 'ziele' as const : 'mitarbeiter' as const} : {}), ...(view==='einrichtung' ? {setupTab:parameters.get('bereich')==='standorte' ? 'standorte' as const : parameters.get('bereich')==='tags' ? 'tags' as const : undefined,setupMembershipId:validLocationId(parameters.get('mitarbeiter')) ?? undefined} : {}), ...defaultRoute(view, locationId), month: validMonth(parameters.get('monat')), ...(personId === null ? {} : {personId}), ...(view==='kunden' && validLocationId(parameters.get('kunde')) ? {customerId:validLocationId(parameters.get('kunde'))!,customerPersonId:validLocationId(parameters.get('person'))??undefined} : {}) };
  const month = validMonth(parameters.get('monat'));
  const statusCandidate = parameters.get('status') ?? 'alle';
  const captureCandidate = parameters.get('erfassungsart') ?? 'alle';
  return Object.freeze({
    view,
    locationId,
    month,
    status: allowedStatuses.has(statusCandidate)
      ? statusCandidate as TimeRecordStatusFilter
      : 'alle',
    captureType: allowedCaptureTypes.has(captureCandidate)
      ? captureCandidate as CaptureTypeFilter
      : 'alle',
  });
}

export function canonicalRoutePath(route: AdminRoute): string {
  const pathname = route.view === 'beschaeftigte' && route.personId
    ? `${canonicalViewPath(route.view)}/${route.personId}` : canonicalViewPath(route.view);
  const parameters = new URLSearchParams();
  if (route.locationId !== null) parameters.set('standort', route.locationId);
  if (route.month !== null) parameters.set('monat', route.month);
  if (route.view==='pruefungen' && route.reviewTarget) {
    parameters.set('mitarbeiter',route.reviewTarget.membershipId);
    parameters.set('fall',route.reviewTarget.kind);
  }
  if (route.view==='kunden' && route.customerId) {parameters.set('kunde',route.customerId);if(route.customerPersonId)parameters.set('person',route.customerPersonId);}
  if (route.view==='archiv' && route.archiveTab) parameters.set('bereich',route.archiveTab);
  if (route.view==='einrichtung') {
    if (route.setupTab) parameters.set('bereich',route.setupTab);
    if (route.setupMembershipId) parameters.set('mitarbeiter',route.setupMembershipId);
  }
  if (route.view !== 'lohnexport') {
    const search = parameters.toString();
    return search.length === 0 ? pathname : `${pathname}?${search}`;
  }
  if (route.month !== null) parameters.set('monat', route.month);
  if (route.status !== 'alle') parameters.set('status', route.status);
  if (route.captureType !== 'alle') parameters.set('erfassungsart', route.captureType);
  const search = parameters.toString();
  return search.length === 0 ? pathname : `${pathname}?${search}`;
}

export function canonicalViewPath(view: AdminView): `/${AdminView}` {
  return `/${view}`;
}

export function defaultRoute(view: AdminView, locationId: string | null = null): AdminRoute {
  return Object.freeze({ view, locationId, month: null, status: 'alle', captureType: 'alle' });
}

export function visibleAdminViews(
  availableSections: readonly AdministrationSection[],
): readonly (typeof adminViews)[number][] {
  return adminViews.filter((view) => {
    switch (view.slug) {
      case 'kunden': return true;
      case 'uebersicht': return availableSections.includes('employees');
      case 'archiv': return availableSections.includes('employees');
      case 'beschaeftigte': return availableSections.includes('employees');
      case 'pruefungen': return availableSections.includes('review_items');
      case 'einrichtung': return availableSections.includes('setup');
      case 'lohnexport': return availableSections.includes('time_export');
      case 'meine-zeiten': return availableSections.includes('own_time');
      case 'manuell': return availableSections.includes('manual_capture');
    }
  });
}

export function monthTimeWindow(month: string): {
  readonly fromInclusive: string;
  readonly toExclusive: string;
} | null {
  if (validMonth(month) === null) return null;
  const [year, monthNumber] = month.split('-').map(Number);
  const nextMonth = monthNumber === 12
    ? `${year! + 1}-01`
    : `${year}-${String(monthNumber! + 1).padStart(2, '0')}`;
  const fromInclusive = parseZonedLocalTimestamp(`${month}-01T00:00`);
  const toExclusive = parseZonedLocalTimestamp(`${nextMonth}-01T00:00`);
  if (fromInclusive === null || toExclusive === null) return null;
  return Object.freeze({ fromInclusive, toExclusive });
}

export function monthLabel(month: string): string {
  const window = monthTimeWindow(month);
  return window === null
    ? month
    : new Intl.DateTimeFormat('de-DE', {
        month: 'long', year: 'numeric', timeZone: BUSINESS_TIME_ZONE,
      }).format(new Date(window.fromInclusive));
}

/** Keep valid linked months even outside the offered range. Only malformed values fall back. */
export function selectedMonth(value: string | null | undefined, view: AdminView, now = Date.now()): string {
  if (value && monthTimeWindow(value)) return value;
  const current = businessDay(now).slice(0, 7);
  return view === 'lohnexport' ? shiftMonth(current, -1) : current;
}

export function monthRange(now = Date.now()): { min: string; max: string } {
  const max = businessDay(now).slice(0, 7);
  return { min: shiftMonth(max, -24), max };
}

function validMonth(value: string | null): string | null {
  if (value === null || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return null;
  const year = Number(value.slice(0, 4));
  return year >= 2000 && year <= 2200 ? value : null;
}

function validLocationId(value: string | null): string | null {
  return value !== null
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
    ? value : null;
}
