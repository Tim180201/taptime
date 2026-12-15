import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { scanRows, transferRows } from './T172States';
import { indicatorTone, syncIndicator, transferTitle } from '../../src/navigation/presentation';
import { TapMomentPresenter } from '../../src/screens/tapMoment';

vi.mock('react-native', () => ({
  AccessibilityInfo: {
    addEventListener: () => ({ remove() {} }),
    isReduceMotionEnabled: async () => false,
  },
  ActivityIndicator: () => null,
  Animated: {
    Value: class {},
    View: () => null,
    loop: () => ({ start() {}, stop() {} }),
    sequence: () => null,
    timing: () => null,
  },
  Easing: { inOut: () => null, sin: null },
  Pressable: () => null,
  StyleSheet: { create: <Value>(value: Value) => value },
  Text: () => null,
  TextInput: () => null,
  View: () => null,
}));

const {
  presentActor,
  presentScanState,
} = await import('../../src/screens/ScanScreen');

describe('ScanScreen presentation', () => {
  it('T-172 keeps transport copy out of capture surfaces', () => {
    const removed = /GESPEICHERT|Sicher gespeichert, wird nachgereicht|Bereit für den nächsten Tap|Wird übertragen|offline gespeichert|Sicher lokal gespeichert|Synchronisierung läuft|Scan wird sicher verarbeitet|Unveränderte Daten erneut senden|Offline bereit/;
    for (const name of ['ScanScreen','ManualCaptureScreen','OfflineManualCaptureScreen','ActiveTimeCard',
      'OfflineActiveTimeCard','CaptureConfirmation','ProvisionalTimePanel']) {
      const source = readFileSync(new URL('../../src/screens/' + name + '.tsx',import.meta.url),'utf8');
      expect(source.split('\n').filter(line => !line.includes('{history&&')).join('\n'),name).not.toMatch(removed);
    }
    for (const [state] of scanRows) {
      const {title,message} = presentScanState(state);
      expect(title + ' ' + message).not.toMatch(removed);
    }
  });

  it('T-095 D-121 explains the paused sequence without claiming storage progress',()=>{
    const state={status:'saved_locally' as const,queueCount:1,transmissionPaused:true,
      untransferred:[{workEventId:'failed',displayName:'Kunde X',occurredAt:'2026-10-05T06:12:00Z',reason:'lease_binding_conflict'}]};
    const result=presentScanState(state);
    expect(`${result.title}: ${result.message}`).toBe('Übertragung angehalten: 1 Erfassung konnte nicht übertragen werden. Bitte wende dich an deine Verwaltung.');
    expect(result.tone).toBe('warning');
  });
  it('T-095 D-120 explains waiting before sign-out separately from another account\'s unbooked events',()=>{
    expect(presentScanState({status:'archive_signout_pending'}).message).toBe('Deine Erfassungen werden noch gesichert. Abmelden ist gleich möglich.');
    expect(presentScanState({status:'protected_pending',reason:'identity_mismatch'}).title).toBe('Vorgänge eines anderen Kontos offen');
  });
  it('explains local storage protection without claiming a membership mismatch', () => {
    const local = presentScanState({ status: 'protected_pending', reason: 'local_evidence_protected' });
    const identity = presentScanState({ status: 'protected_pending', reason: 'identity_mismatch' });
    const legacy = presentScanState({ status: 'protected_pending', reason: 'legacy_membership_unknown' });
    expect(local.message).toContain('lokalen Speicher');
    expect(local.message).not.toContain('Mitgliedschaft');
    expect(new Set([local.message, identity.message, legacy.message]).size).toBe(3);
  });

  it('labels offline capture without disclosing a retained account identity', () => {
    expect(presentActor('administrator')).toBe('Administrator');
    expect(presentActor('employee')).toBe('Mitarbeiter');
    expect(presentActor('offline')).toBe('Offline-Erfassung');
  });

  it('shows the confirmed decision without treating retained evidence as pending work', () => {
    expect(presentScanState({ status: 'server_decision', queueCount: 0,
      outcome: { status: 'time_entry_started' } })).toEqual({
      title: 'Zeit läuft', tone: 'success',
      message: '',
    });
    expect(presentScanState({ status: 'server_review_pending', queueCount: 0 }).title)
      .toBe('Wird von der Verwaltung geprüft');
  });

  it.each(scanRows)('T-172 scan %j has tone %s and title %s', (state, tone, title) => {
    expect(presentScanState(state)).toMatchObject({title,tone});
  });

  it.each(transferRows)('T-172 indicator and transfer screen, %s', (_, scan, patch, tone, text, heading) => {
    const status = syncIndicator(scan, null, {...new TapMomentPresenter().view.getState(),...patch});
    expect(status.label).toBe('Übertragung: ' + text);
    expect(indicatorTone(status)).toBe(tone);
    expect(transferTitle(scan,status)).toBe(heading);
  });

  it('T-172 shows the new local failure while transfer remains paused', () => {
    const scan = {status:'ready',outcome:{status:'queue_full'},transmissionPaused:true} as const;
    expect(presentScanState(scan)).toMatchObject({title:'Lokaler Speicher ist voll',tone:'error'});
    expect(syncIndicator(scan).label).toBe('Übertragung: Übertragung angehalten');
  });

  it('T-172 neutral duplicate message and platform-specific idle prompt', () => {
    expect(presentScanState({status:'ready',outcome:{status:'duplicate_scan_ignored'}}).message)
      .toBe('Es hat sich nichts geändert.');
    expect(presentScanState({status:'scanning'},'ios')).toMatchObject({title:'Karte scannen',tone:'neutral'});
  });

  it('does not claim a local mutation for rejected, duplicate, escalation or deferred evidence', () => {
    for (const status of [
      'duplicate_scan_ignored',
      'active_entry_for_other_target_rejected',
      'break_without_active_time_entry_rejected',
      'work_trigger_during_break_rejected',
      'escalation_required',
      'server_review_pending',
    ] as const) {
      const message = presentScanState({ status: 'ready', outcome: { status } }).message;
      expect(message).not.toMatch(/lokal gestartet|lokal gestoppt|erfolgreich geändert/i);
    }
  });

  it('does not disclose protected evidence from another identity', () => {
    const presentation = presentScanState({
      status: 'protected_pending', reason: 'identity_mismatch',
    });
    expect(presentation.message).toContain('Melde dich mit diesem Konto an');
    expect(presentation.message).not.toMatch(/[0-9a-f]{8}-[0-9a-f-]{27,}/i);
    expect(presentation.message).not.toContain('nfc:uid');
  });

  it('gives protected legacy evidence support guidance without identifiers', () => {
    const presentation = presentScanState({
      status: 'protected_pending', reason: 'legacy_membership_unknown',
    });
    expect(presentation.message).toContain('keinem Konto zugeordnet');
    expect(presentation.message).toContain('Support');
    expect(presentation.message).not.toMatch(/[0-9a-f]{8}-[0-9a-f-]{27,}/i);
  });

  it('does not promise that restart repairs a persistent secure-storage failure', () => {
    const presentation = presentScanState({ status: 'secure_storage_unavailable' });
    expect(presentation.message).toContain('Bleibt die Meldung bestehen');
    expect(presentation.message).toContain('wende dich an den Support');
    expect(presentation.message).toContain('Lösche weder die App noch ihre Daten');
    expect(presentation.message).not.toContain('versuche es dann noch einmal');
  });

});


it('T-091 shows the location reason without a location name',()=>{
  const presentation=presentScanState({status:'server_decision',queueCount:0,outcome:{status:'work_location_unavailable'}});
  expect(presentation.title).toBe('Arbeitsziel nicht verfügbar');
  expect(presentation.message).toContain('keinem für dich berechtigten Standort');
  expect(presentation.tone).toBe('warning');
});

it('T-115 storage failure text does not require a process restart',()=>{
  expect(presentScanState({status:'secure_storage_unavailable'}).message).not.toMatch(/starte die App neu/);
});
