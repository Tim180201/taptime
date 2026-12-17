import { spawnSync } from 'node:child_process';

export function changedInputs(inputs, event, payload, cwd) {
  const pr = event === 'pull_request';
  if (!pr && event !== 'push') return true;
  const before = pr ? payload.pull_request?.base?.sha : payload.before;
  const after = pr ? payload.pull_request?.head?.sha : payload.after;
  if (![before, after].every(sha => /^[0-9a-f]{40}$/u.test(sha))) return true;

  // Compare the entire PR from its fork point, or the entire push from its old tip.
  // Only a successful, empty diff can skip the job (including on shallow clones).
  const diff = spawnSync('git', [
    'diff', '--quiet', '--no-renames', ...(pr ? ['--merge-base'] : []),
    before, after, '--', ...inputs,
  ], { cwd, stdio: 'ignore' });
  return diff.status !== 0;
}
