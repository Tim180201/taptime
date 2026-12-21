import type { ProductScanOutcome } from './contracts';

export interface ScanScreenPresentation {
  readonly title: string;
  readonly message: string;
  readonly tone: 'neutral' | 'success' | 'warning' | 'error';
}

export function presentOutcome(status: ProductScanOutcome['status']): ScanScreenPresentation {
  switch (status) {
    case 'unreadable':
      return { title: 'Karte nicht lesbar', message: 'Bitte versuche den Scan erneut.', tone: 'error' };
    case 'timed_out':
      return { title: 'Keine Karte erkannt', message: 'Versuche den Scan erneut.', tone: 'neutral' };
    case 'cancelled':
      return { title: 'Scan abgebrochen', message: 'Es hat sich nichts geändert.', tone: 'neutral' };
    case 'nfc_unavailable':
      return { title: 'NFC nicht verfügbar', message: 'Ein Scan ist gerade nicht möglich; deine Zeiten bleiben erhalten. Prüfe, ob NFC am Handy eingeschaltet ist.', tone: 'error' };
    case 'tag_not_assigned':
      return { title: 'Karte nicht zugeordnet', message: 'Die Karte gehört zu keinem verfügbaren Arbeitsziel; deine Zeiten bleiben unverändert. Bitte die Verwaltung, die Zuordnung zu prüfen.', tone: 'warning' };
    case 'scan_context_unavailable':
      return { title: 'Zuordnung nicht erreichbar', message: 'Es wurden noch keine Arbeitszeit-Daten gesendet. Bitte starte später einen neuen Scan.', tone: 'error' };
    case 'time_entry_started':
      return { title: 'Zeit läuft', message: '', tone: 'success' };
    case 'time_entry_stopped':
      return { title: 'Zeit beendet', message: '', tone: 'success' };
    case 'break_started':
      return { title: 'Pause läuft', message: '', tone: 'success' };
    case 'break_stopped':
      return { title: 'Zeit läuft', message: '', tone: 'success' };
    case 'duplicate_scan_ignored':
      return { title: 'Schon erfasst.', message: 'Es hat sich nichts geändert.', tone: 'neutral' };
    case 'active_entry_for_other_target_rejected':
      return { title: 'Andere Arbeitszeit ist aktiv', message: 'Beende zuerst die bereits aktive Arbeitszeit. Es wurde nichts verändert.', tone: 'warning' };
    case 'break_without_active_time_entry_rejected':
      return { title: 'Keine Arbeitszeit aktiv', message: 'Deine Zeiten bleiben unverändert. Starte zuerst eine Arbeitszeit, um eine Pause zu erfassen.', tone: 'warning' };
    case 'work_trigger_during_break_rejected':
      return { title: 'Pause ist aktiv', message: 'Dein Arbeitsziel bleibt unverändert. Beende die Pause über „Pause beenden“.', tone: 'warning' };
    case 'target_not_assigned':
      return { title: 'Zur Prüfung erfasst', message: 'Dieses Arbeitsziel ist dir nicht zugeordnet. Deine Erfassung wird von der Verwaltung geprüft.', tone: 'warning' };
    case 'work_location_unavailable':
      return { title: 'Arbeitsziel nicht verfügbar', message: 'Das Arbeitsziel ist keinem für dich berechtigten Standort zugeordnet. Deine Arbeitszeit bleibt unverändert; bitte die Verwaltung um Prüfung.', tone: 'warning' };
    case 'escalation_required':
      return { title: 'Wird von der Verwaltung geprüft', message: 'Deine Arbeitszeit bleibt unverändert.', tone: 'warning' };
    case 'server_review_pending':
      return { title: 'Wird von der Verwaltung geprüft', message: 'Deine Arbeitszeit bleibt vorerst unverändert.', tone: 'warning' };
    case 'session_rejected':
      return { title: 'Sitzung nicht mehr gültig', message: 'Bitte melde dich erneut an.', tone: 'error' };
    case 'queue_full':
      return {
        title: 'Lokaler Speicher ist voll',
        message: 'Der Scan wurde nicht als gespeichert bestätigt. Synchronisiere die offenen Vorgänge und versuche es anschließend erneut.',
        tone: 'error',
      };
    default:
      return status satisfies never;
  }
}
