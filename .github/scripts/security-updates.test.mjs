import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

const read = path => readFileSync(path, 'utf8');
const { database, caddy } = parse(read('infrastructure/docker-compose.server.yml')).services;

test('restore, local PostgreSQL and CI use the server minor release', () => {
  const image = database.image;
  assert.ok(read('infrastructure/backup/backup.conf.example').includes(`RESTORE_IMAGE='${image}'`));
  assert.ok(read('infrastructure/postgres/Dockerfile').startsWith(`FROM ${image}\n`));
  for (const { services } of Object.values(parse(read('.github/workflows/ci.yml')).jobs)) {
    if (services?.postgres) assert.equal(services.postgres.image, image.replace('-bookworm', '-alpine'));
  }
});

test('local Node, EAS, CI and build stages agree', () => {
  const node = read('.nvmrc').trim();
  assert.equal(JSON.parse(read('apps/mobile/eas.json')).build.base.node, node);
  for (const file of globSync('.github/workflows/*.yml')) {
    for (const [, version] of read(file).matchAll(/node-version: (\S+)/g)) assert.equal(version, node, file);
  }
  for (const file of globSync('infrastructure/*/Dockerfile')) {
    for (const [, version] of read(file).matchAll(/^FROM node:([^-]+)/gm)) assert.equal(version, node, file);
  }
});

test('Caddy helpers use the server image', () => {
  for (const [, image] of read('infrastructure/deploy').matchAll(/\b(caddy:[\d.]+-alpine)/g)) {
    assert.equal(image, caddy.image);
  }
});

test('weekly update groups cover the workspaces, Actions and container definitions', () => {
  const updates = parse(read('.github/dependabot.yml')).updates;
  for (const ecosystem of ['github-actions', 'npm', 'docker', 'docker-compose']) {
    const update = updates.find(entry => entry['package-ecosystem'] === ecosystem);
    assert.equal(update?.schedule.interval, 'weekly', ecosystem);
    assert.ok(Object.values(update.groups ?? {}).some(group => group.patterns.includes('*')), ecosystem);
  }
});

test('the weekly audit is separate from delivery and checks npm and images', () => {
  const workflow = parse(read('.github/workflows/audit.yml'));
  assert.ok(workflow.on.schedule[0].cron);
  assert.deepEqual(Object.keys(workflow.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  const commands = workflow.jobs.audit.steps.map(step => step.run).join('\n');
  assert.match(commands, /npm audit/);
  assert.match(commands, /trivy/);
  assert.match(commands, /docker-compose.server.yml/);
  assert.match(commands, /Dockerfile/);
});

test('compression stays inside static file handlers', () => {
  const lines = read('infrastructure/caddy/Caddyfile').split('\n').map(line => line.trim());
  assert.ok(lines.includes('file_server'));
  for (const [i, line] of lines.entries()) {
    if (line === 'file_server') assert.equal(lines[i-1], 'encode zstd gzip');
    if (line.startsWith('encode ')) assert.equal(lines[i+1], 'file_server');
  }
});

test('TCP listeners only advertise HTTP/1.1 and HTTP/2', () => {
  assert.match(read('infrastructure/caddy/Caddyfile'), /^\{\s+servers\s*\{\s+protocols h1 h2\s+\}/);
  assert.ok(caddy.ports.every(port => !port.endsWith('/udp')));
});
