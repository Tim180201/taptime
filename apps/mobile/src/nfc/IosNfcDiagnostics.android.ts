import { requireOptionalNativeModule } from 'expo-modules-core';
import type { NfcDiagnosticPhase } from './IosNfcDiagnostics';

export function recordNfcDiagnostic(phase: NfcDiagnosticPhase, _elapsedMs: number, _code: number): void {
  if (phase !== 'sun_not_configured') return;
  try {
    requireOptionalNativeModule<{ setupNotConfigured(): void }>('TapTimeNfcIngress')?.setupNotConfigured();
  } catch { /* Diagnostics do not change the result of setup. */ }
}
