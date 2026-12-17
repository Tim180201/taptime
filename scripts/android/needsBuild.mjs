import { appendFileSync, readFileSync } from 'node:fs';
import { changedInputs } from '../changedInputs.mjs';

// Keep in sync with the production validation build's source pathspec.
const inputs = [
  'apps/mobile',
  'shared',
  'packages/core',
  'packages/administration-contract',
  'packages/mobile-work-contract',
  'packages/offline-sync-contract',
  'packages/time-review-contract',
  'package.json',
  'package-lock.json',
  '.github/workflows/ci.yml',
];

export function needsBuild(event, payload, cwd) {
  return changedInputs(inputs, event, payload, cwd);
}

if (import.meta.main) {
  let build = true;
  try {
    const payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? '', 'utf8'));
    build = needsBuild(process.env.GITHUB_EVENT_NAME, payload);
  } catch {
    console.warn('Cannot read the event comparison. Building Android.');
  }
  console.log(build ? 'Building Android (changed inputs or uncertain comparison).' : 'Android inputs unchanged. Skipping build.');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `build=${build}\n`);
}
