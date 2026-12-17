import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { needsBuild } from './needsBuild.mjs';

function repository(t) {
  const cwd = mkdtempSync(join(process.cwd(), '.android-ci-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=CI', '-c', 'user.email=ci@example.invalid', '-c', 'commit.gpgSign=false', ...args,
  ], { cwd, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  function commit(path) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), 'test');
    git('add', path);
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  }
  return { git, commit, push: (before, after) => needsBuild('push', { before, after }, cwd),
    pr: (base, head) => needsBuild('pull_request', { pull_request: { base: { sha: base }, head: { sha: head } } }, cwd) };
}

test('every production validation input and the CI workflow trigger a native build', t => {
  const { commit, push } = repository(t);
  const source = readFileSync('apps/mobile/scripts/buildProductionValidationAndroid.mjs', 'utf8');
  const pathspec = source.match(/const sourcePathspec = \[([^\]]+)\]/u)?.[1];
  assert.ok(pathspec);
  const paths = [...pathspec.matchAll(/'([^']+)'/gu)].map(([, path]) => path);
  assert.ok(paths.includes('apps/mobile') && paths.includes('shared'));
  let before = commit('README.md');
  for (const path of [...paths, '.github/workflows/ci.yml']) {
    const after = commit(path.includes('.') ? path : `${path}/src/example.kt`);
    assert.equal(push(before, after), true, path);
    before = after;
  }
});

test('main compares the full push, including a move out of the app, and ignores unrelated paths', t => {
  const { commit, git, push } = repository(t);
  const before = commit('README.md');
  commit('apps/mobile-web/index.js');
  commit('packages/core-extra/package.json');
  commit('apps/backend-api/package.json');
  commit('packages/time-entry-export-contract/index.ts');
  const unrelated = commit('.github/workflows/other.yml');
  assert.equal(push(before, unrelated), false);
  const mobile = commit('apps/mobile/index.js');
  assert.equal(push(unrelated, commit('CHANGELOG.md')), true);
  git('mv', 'apps/mobile/index.js', 'moved.js');
  assert.equal(push(mobile, commit('notes.md')), true);
});

test('PR compares all commits from the merge base, ignoring changes only on main', t => {
  const { commit, git, pr } = repository(t);
  const fork = commit('README.md');
  const main = commit('shared/brand.json');
  git('checkout', '-qb', 'topic', fork);
  assert.equal(pr(main, commit('apps/admin-web/index.js')), false);
  commit('apps/mobile/plugins/plugin.js');
  assert.equal(pr(main, commit('notes.md')), true);
});

test('missing event data, unknown commits and unavailable merge bases default to building', t => {
  const { commit, git, push, pr } = repository(t);
  const head = commit('README.md');
  assert.equal(push(undefined, head), true);
  assert.equal(push('0'.repeat(40), head), true);
  assert.equal(pr(head, undefined), true);
  assert.equal(pr('f'.repeat(40), head), true);
  git('checkout', '--orphan', 'unrelated', '-q');
  assert.equal(pr(head, commit('other.md')), true);
  assert.equal(needsBuild('unknown', {}), true);
});
