import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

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
  const pr = event === 'pull_request';
  if (!pr && event !== 'push') return true;
  const before = pr ? payload.pull_request?.base?.sha : payload.before;
  const after = pr ? payload.pull_request?.head?.sha : payload.after;
  if (![before, after].every(sha => /^[0-9a-f]{40}$/u.test(sha))) return true;

  // Compare the entire PR from its fork point, or the entire push from its old tip.
  // Only a successful, empty diff can skip the build (including on shallow clones).
  const diff = spawnSync('git', [
    'diff', '--quiet', '--no-renames', ...(pr ? ['--merge-base'] : []),
    before, after, '--', ...inputs,
  ], { cwd, stdio: 'ignore' });
  return diff.status !== 0;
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
