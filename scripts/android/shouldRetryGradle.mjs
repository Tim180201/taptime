import { readFileSync } from 'node:fs';

const buildErrors = [
  /(?:^|\s)e:\s|\bcompilation (?:error|failed)|Kotlin compiler error|\bunresolved reference\b/i,
  /\.(?:kts?|java|cpp|h):\d+.*\berror:/i,
  /\blint (?:(?:found|reported) .*errors?|errors?|failed)|\bfailing tests\b|\btests failed\b/i,
  /\bverification failed\b|\bAssertionError\b/i,
  /(?:> Task |Execution failed for task ')(?::[\w.-]+)*:(?:compile|lint|test|check|verify|validate)\w*(?: FAILED|')/i,
];

function resolutionFailed(failure) {
  // GET and HEAD are HTTP methods. "Could not get unknown property" is a script error.
  return /\b[Cc]ould not (?:resolve|GET|HEAD|download)\b/.test(failure)
    || /\b(?:429 Too Many Requests|(?:HTTP(?:\/[\d.]+)?|status code) 429)\b/i.test(failure)
    || /\b(?:connect(?:ion)?|read|socket) (?:timed out|timeout|reset|aborted|closed|refused)\b/i.test(failure)
    || /\bSocketTimeoutException\b|\btimeout connecting to\b/i.test(failure);
}

export function shouldRetryGradle(log) {
  // Never mask code failures with a concurrent or previously recovered download failure.
  if (buildErrors.some(pattern => pattern.test(log))) return false;
  const reports = log.split('* What went wrong:').slice(1);
  return reports.length ? reports.every(resolutionFailed) : resolutionFailed(log);
}

if (import.meta.main) {
  process.exitCode = shouldRetryGradle(readFileSync(process.argv[2], 'utf8')) ? 0 : 1;
}
