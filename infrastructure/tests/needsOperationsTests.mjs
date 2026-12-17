import { appendFileSync, readFileSync } from 'node:fs';
import { changedInputs } from '../../scripts/changedInputs.mjs';

export function needsOperationsTests(event, payload, cwd) {
  return changedInputs(['infrastructure', 'scripts/changedInputs.mjs', '.github/workflows/ci.yml'], event, payload, cwd);
}

if (import.meta.main) {
  let test = true;
  try {
    const payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? '', 'utf8'));
    test = needsOperationsTests(process.env.GITHUB_EVENT_NAME, payload);
  } catch {
    console.warn('Cannot read the event comparison. Running operations tests.');
  }
  console.log(test ? 'Running operations tests (changed inputs or uncertain comparison).' : 'Operations inputs unchanged. Skipping tests.');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `test=${test}\n`);
}
