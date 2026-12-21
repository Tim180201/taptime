import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const read = file => JSON.parse(readFileSync(file, 'utf8'));

// npm reports one row per package. A row can include several advisories, or
// point at a dependency whose own row identifies the underlying advisories.
function fingerprint(finding, packages) {
  const nodes = finding.nodes.map(path => `${path}@${packages[path].version}`).sort();
  const via = finding.via.map(item => typeof item === 'string'
    ? `via ${item}`
    : `${item.url.replace(/^https:\/\/github.com\/advisories\//, '')} #${item.source} ${item.severity}`).sort();
  return { severity: finding.severity, direct: finding.isDirect, nodes, via };
}

export function auditStatus(report, exit, packages, deferred, today) {
  const findings = report.vulnerabilities;
  const count = Object.keys(findings).length;
  if (report.error || report.auditReportVersion !== 2 || typeof findings !== 'object' || Array.isArray(findings)
      || report.metadata.vulnerabilities.total !== count || exit !== (count ? 1 : 0)) {
    throw new Error('npm audit failed or returned an inconsistent report');
  }

  const lines = [];
  let failed = false;
  for (const [name, finding] of Object.entries(findings)) {
    const current = fingerprint(finding, packages);
    const entry = deferred[name];
    const label = `${name} (${current.severity})`;
    if (!isDeepStrictEqual(entry?.finding, current)) {
      failed = true;
      lines.push(`NEU/GEÄNDERT ${label} ${JSON.stringify(current)}`);
      continue;
    }
    const { reason, expires } = entry;
    if (!reason.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(expires)
        || new Date(expires).toISOString().slice(0, 10) !== expires) {
      throw new Error(`Invalid deferral for ${name}`);
    }
    const expired = today >= expires;
    failed ||= expired;
    lines.push(`${expired ? 'ABGELAUFEN' : 'ZURÜCKGESTELLT'} ${label} bis ${expires} – ${reason}`);
  }
  for (const name of Object.keys(deferred)) {
    if (!Object.hasOwn(findings, name)) lines.push(`ENTFALLEN ${name} – Eintrag entfernen`);
  }
  return { failed, lines };
}

if (import.meta.main) {
  const result = auditStatus(read(0), Number(process.argv[2]), read('package-lock.json').packages,
    read('.github/audit-deferred.json'), new Date().toISOString().slice(0, 10));
  for (const line of result.lines) console.log(line);
  if (result.failed) process.exitCode = 1;
}
