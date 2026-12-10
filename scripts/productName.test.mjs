import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dotted = 'TapTim' + '.e';
const plain = 'Tap' + 'Time';
const oldNames = new RegExp(
  dotted.replace('.', '\\.') + '|' + `(?<![\\p{L}\\p{N}_-])${plain}(?![\\p{L}\\p{N}_-])`, 'gu',
);

// Each excerpt preserves one historical reference or fixed test input.
const exceptions = new Map([
  ['ADO/DECISIONS.md', `„${dotted}“ entfällt`],
  ['acceptance.yml', `rejects an unsafe ${dotted} API base URL http://api.example.com`],
  ['apps/mobile/tests/runtime/runtimeConfiguration.test.ts', `rejects an unsafe ${dotted} API base URL %s`],
  ['apps/backend-bootstrap/tests/C3BNameAndCoordinator.test.ts', `'${dotted} GmbH',`],
  ['packages/administration-contract/tests/AdministrationContract.test.ts', `'${dotted} GmbH',`],
  ['apps/backend-identity/tests/B4IdentityResolution.test.ts', `${plain} roles must not be SUPERUSER`],
]);

for (const migration of [
  '004_identity_membership_resolver',
  '006_secure_organization_bootstrap',
  '007_normal_administration',
  '008_employee_membership_enrollment',
  '009_explicit_nfc_tag_reassignment',
  '010_complete_offline_synchronization',
  '011_tenant_safe_time_entry_export',
  '012_append_only_time_record_correction_and_review_adjudication',
  '016_people_management',
  '023_offsite_wal_archive_acknowledgement',
]) {
  exceptions.set(`apps/backend-schema/migrations/${migration}.sql`,
    migration === '016_people_management' ? `${plain} people-management roles` : `${plain} roles must not be SUPERUSER`);
}

test('tracked texts use the current product name', () => {
  const paths = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0');
  const remaining = new Map(exceptions);
  const errors = [];

  for (const path of paths) {
    if (!path || path === 'ADO/TASK.md') continue;
    const bytes = readFileSync(join(root, path));
    if (bytes.includes(0)) continue;
    const lines = bytes.toString('utf8').split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      for (const match of line.matchAll(oldNames)) {
        const excerpt = remaining.get(path);
        if (excerpt && excerpt.includes(match[0]) && line.includes(excerpt)) {
          remaining.delete(path);
        } else {
          errors.push(`${path}:${index + 1}: ${line}`);
        }
      }
    }
  }
  for (const [path, excerpt] of remaining) {
    errors.push(`${path}: missing expected occurrence of "${excerpt}"`);
  }
  assert.equal(errors.length, 0, errors.join('\n'));
});
