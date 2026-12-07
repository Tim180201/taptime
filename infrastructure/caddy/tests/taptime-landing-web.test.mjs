import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, chmodSync, cpSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { build } from 'vite';
import { localListeners, requestSite } from './localCaddy.mts';
const id=`t031-landing-${process.pid}`;
const root=mkdtempSync(join(process.cwd(),'.t031-local-'));
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
const oldPassword='testpass11111111', newPassword='testpass22222222';
let port, oldHash;
function requestHost(host, path, password) {
  const headers = password ? { Authorization: 'Basic ' + Buffer.from('pilot:' + password).toString('base64') } : {};
  return requestSite(port, host, path, headers);
}
// Exercise the same landing state (including password rotation and rollback) on both hosts.
async function request(path, password) {
  const [original, alias] = await Promise.all(['tb-infra.de', 'taptura.de'].map(host => requestHost(host, path, password)));
  assert.equal(alias.status, original.status, path);
  const headers = response => [...response.headers].filter(([name]) => name !== 'date');
  assert.deepEqual(headers(alias), headers(original), path);
  assert.deepEqual(await alias.arrayBuffer(), await original.clone().arrayBuffer(), path);
  return original;
}
function tool(mode='', input=newPassword+'\n'+newPassword+'\n', args=[]) {
  return spawnSync('docker',['run','--rm','-i','--network',id,'--volume',`${id}-auth:/opt/taptime/landing-auth`,'--volume',`${id}-trace:/trace`,
    '--volume','/var/run/docker.sock:/var/run/docker.sock','--volume',`${root}/fault:/fault:ro`,'--volume',`${resolve('infrastructure/operations/taptime-landing-password')}:/tool:ro`,
    '--env',`TAPTIME_LANDING_PROJECT=${id}`,'--env','TAPTIME_LANDING_ORIGIN=http://tb-infra.de:8080','--env',`FAULT=${mode}`,
    '--env','PATH=/fault:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin','--entrypoint','bash','taptime-t031-tools:local','/tool',...args],{input,encoding:'utf8'});
}
const authFile=()=>docker('exec',id,'cat','/srv/landing-auth/password.hash');
const resetTrace=()=>docker('run','--rm','--volume',`${id}-trace:/trace`,'--entrypoint','sh','taptime-t031-tools:local','-c','rm -f /trace/*');
before(async()=>{
  const production = readFileSync(process.env.TAPTIME_TEST_CADDY_SOURCE ?? 'infrastructure/caddy/Caddyfile', 'utf8');
  writeFileSync(join(root, 'Caddyfile'), '{\n auto_https off\n}\n' + localListeners(production));
  mkdirSync(join(root,'landing-web/releases/abcdef0/assets'),{recursive:true});
  mkdirSync(join(root,'landing-web/releases/abcdef0/app-assets'),{recursive:true});
  mkdirSync(join(root,'landing-web/releases/abcdef0/tag-assets/fonts'),{recursive:true});
  for(const [file,body] of Object.entries({'app.html':'<!doctype html><title>app</title>','app-assets/app-ABC123.js':'/* app */','app-assets/app-ABC123.css':'body {}','index.html':'<!doctype html><title>private</title>','tag.html':'<!doctype html><title>tag</title>','robots.txt':'User-agent: *\nDisallow: /','version.txt':'abcdef0','assets/private.js':'private','tag-assets/tag.css':'body {}','tag-assets/fonts.css':'/* local */','tag-assets/fonts/manrope-400.ttf':'synthetic-font'})) writeFileSync(join(root,'landing-web/releases/abcdef0',file),body);
  await build({ root: resolve('apps/landing-web'), envDir: false, logLevel: 'warn', base: '/releases/abcdef0/', build: { outDir: join(root, 'built'), emptyOutDir: true } });
  for (const path of ['app.html', 'app-assets', 'tag-assets', 'favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'brand']) cpSync(join(root, 'built', path), join(root, 'landing-web/releases/abcdef0', path), {recursive:true});
  mkdirSync(join(root,'landing-web/releases/abcdef0/.well-known'),{recursive:true});
  const linksPath='apps/landing-web/public/.well-known/assetlinks.json';
  const links=readFileSync(linksPath,'utf8');
  writeFileSync(join(root,'landing-web/releases/abcdef0/.well-known/assetlinks.json'),links);
  mkdirSync(join(root,'fault'));
  writeFileSync(join(root,'fault/docker'),`#!/bin/sh
printf '%s\\n' "$*" >> /trace/argv
case " $* " in
  *" caddy reload "*)
    if [ "$FAULT" = reload ] && [ ! -f /trace/failed ]; then
      touch /trace/failed
      /usr/bin/docker "$@" >/dev/null 2>&1
      exit 77
    fi;;
esac
exec /usr/bin/docker "$@"
`);
  writeFileSync(join(root,'fault/curl'),`#!/bin/sh
if [ "$FAULT" = check ] && [ ! -f /trace/failed ]; then touch /trace/failed; exit 28; fi
exec /usr/bin/curl "$@"
`);
  chmodSync(join(root,'fault/docker'),0o755);chmodSync(join(root,'fault/curl'),0o755);
  docker('network','create',id);docker('volume','create',`${id}-auth`);docker('volume','create',`${id}-trace`);
  oldHash=execFileSync('docker',['run','--rm','-i','--entrypoint','caddy','taptime-t031-tools:local','hash-password'],{input:oldPassword+'\n',encoding:'utf8'}).trim();
  execFileSync('docker',['run','--rm','-i','--volume',`${id}-auth:/auth`,'--entrypoint','sh','taptime-t031-tools:local','-c','chmod 700 /auth; umask 077; cat > /auth/password.hash'],{input:oldHash+'\n'});
  docker('run','-d','--name',id,'--label',`com.docker.compose.project=${id}`,'--label','com.docker.compose.service=caddy','--network',id,'--network-alias','tb-infra.de','-p','127.0.0.1:0:8080',
    '--volume',`${root}/Caddyfile:/etc/caddy/Caddyfile:ro`,'--volume',`${root}/landing-web:/srv/landing-web`,'--volume',`${id}-auth:/srv/landing-auth:ro`,'caddy:2.10.2-alpine');
  docker('exec',id,'ln','-s','releases/abcdef0','/srv/landing-web/current');
  port=docker('inspect','--format','{{(index (index .NetworkSettings.Ports "8080/tcp") 0).HostPort}}',id);
  for(let attempt=0;attempt<30;attempt++){try {if((await requestHost('tb-infra.de','/')).status===401)return;} catch{} await new Promise(resolve=>setTimeout(resolve,100));}
  throw new Error('Local landing Caddy did not start');
});
after(()=>{try{docker('rm','-f',id);}catch{}for(const resource of ['auth','trace'])try{docker('volume','rm',`${id}-${resource}`);}catch{}try{docker('network','rm',id);}catch{}rmSync(root,{recursive:true,force:true});});
test('T120 named brand assets are public on the landing/tag host, with identical bytes and unchanged CSP; adjacent files stay private', async () => {
  const expected = { 'favicon.svg': 'web/favicon.svg', 'favicon.ico': 'web/favicon.ico', 'apple-touch-icon.png': 'web/apple-touch-icon.png', 'brand/app-icon.png': 'app/icon.png' };
  const csp = (await request('/tag')).headers.get('content-security-policy');
  for (const prefix of ['/', '/releases/abcdef0/']) for (const [name, source] of Object.entries(expected)) {
    const response = await request(prefix + name);
    assert.equal(response.status, 200, prefix + name);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), readFileSync(resolve('shared/brand', source)));
    assert.equal(response.headers.get('content-security-policy'), csp);
    assert.match(response.headers.get('content-type'), name.endsWith('.svg') ? /image\/svg\+xml/ : name.endsWith('.png') ? /image\/png/ : /image\/(x-icon|vnd.microsoft.icon)/);
  }
  for (const path of ['/brand/private.png', '/favicon.svg/private', '/favicon.svg.bak', '/releases/abcdef0/brand/private.png', '/releases/abcdef0/favicon.svg.bak', '/releases/abcdef0/index.html', '/']) assert.equal((await request(path)).status, 401, path);
});
test('private homepage and release assets require auth; only named public pages and their assets bypass it',async()=>{
  for(const path of ['/','/app.html','/index.html','/tag.html','/releases/abcdef0/index.html','/releases/abcdef0/assets/private.js']){
    assert.equal((await request(path)).status,401,path);assert.equal((await request(path,oldPassword)).status,200,path);
  }
  for(const path of ['/app','/releases/abcdef0/app-assets/app-ABC123.js','/releases/abcdef0/app-assets/app-ABC123.css','/tag','/robots.txt','/version.txt','/releases/abcdef0/tag-assets/tag.css','/releases/abcdef0/tag-assets/fonts.css','/releases/abcdef0/tag-assets/fonts/manrope-400.ttf'])assert.equal((await request(path)).status,200,path);
  assert.equal((await request('/app/unknown')).status,401);
  assert.equal((await request('/app/unknown',oldPassword)).status,404);
  for(const path of ['/v1/session','/health','/v1/operator','/v1/operator/session'])assert.equal((await request(path,oldPassword)).status,404,path);
});
test('T116b redirects only the public page trailing slashes',async()=>{
  for(const path of ['/app','/tag']) {
    const response=await request(path+'/');
    assert.equal(response.status,308);
    assert.equal(response.headers.get('location'),path);
  }
  assert.equal((await request('/app/unknown')).status,401);
});
test('T-109 serves every resource of the real download build without authentication',async()=>{
  const response = await request('/app?redirect=https://foreign.invalid');
  assert.equal(response.status,200);
  assert.equal(response.headers.get('location'),null);
  const html = await response.text();
  assert.match(html, /Die App erhalten Sie von Ihrer Verwaltung/);
  assert.doesNotMatch(html, /foreign.invalid|%APP_NAME%/);
  const resources = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match=>match[1]);
  assert.ok(resources.some(path=>path.endsWith('.js')));
  for (const path of resources) {
    const asset = await request(path);
    assert.equal(asset.status,200,path);
    assert.equal(asset.headers.get('content-security-policy'),response.headers.get('content-security-policy'));
    if (path.endsWith('.js')) assert.match(asset.headers.get('content-type'), /javascript/);
    if (path.endsWith('.css')) assert.match(asset.headers.get('content-type'), /css/);
  }
  assert.equal(response.headers.get('content-security-policy'),(await request('/tag')).headers.get('content-security-policy'));
  for (const path of ['/app-assets/app-ABC123.js','/releases/abcdef0/assets/private.js','/releases/abcdef0/app-assets/private.json']) assert.equal((await request(path)).status,401,path);
});
test('T-096 Android association is public JSON without redirects, with configured fingerprints and unique packages',async()=>{
  const response=await request('/.well-known/assetlinks.json');
  assert.equal(response.status,200);assert.equal(response.headers.get('location'),null);
  assert.match(response.headers.get('content-type'),/^application\/json/);
  const links=await response.json();
  assert.deepEqual(links,JSON.parse(readFileSync('apps/landing-web/public/.well-known/assetlinks.json','utf8')));
  assert.deepEqual(links.map(link=>link.target.package_name).sort(),[
    'com.tim180201.mobile',
    'com.tim180201.mobile.productionvalidation',
    'com.tim180201.mobile.validation'
  ]);
  for(const link of links){
    assert.deepEqual(link.relation,['delegate_permission/common.handle_all_urls']);
    assert.equal(link.target.namespace,'android_app');
    assert.ok(link.target.sha256_cert_fingerprints.length>0);
    for(const fingerprint of link.target.sha256_cert_fingerprints){
      assert.notEqual(fingerprint,'EAS_SHA256_NOT_CONFIGURED',`nicht ausgefüllt: EAS-Fingerabdruck für ${link.target.package_name}`);
      assert.match(fingerprint,/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    }
  }
  assert.equal((await request('/')).status,401);
});
test('strict CSP and noindex include authentication failures, public responses and redirects',async()=>{
  for(const path of ['/','/app','/tag','/robots.txt','/version.txt','/health']){
    const response=await request(path);assert.equal(response.headers.get('x-robots-tag'),'noindex, nofollow');
    assert.equal(response.headers.get('x-frame-options'),'DENY');const csp=response.headers.get('content-security-policy');assert.match(csp,/connect-src 'none'/);assert.doesNotMatch(csp,/https:|unsafe-|data:/);
  }
  for (const apex of ['tb-infra.de', 'taptura.de']) {
    const redirected = await requestHost('www.' + apex, '/tag?x=1');
    assert.equal(redirected.status, 301);
    assert.equal(redirected.headers.get('location'), 'https://' + apex + '/tag?x=1');
    assert.equal(redirected.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(redirected.headers.get('content-security-policy'), (await requestHost(apex, '/tag')).headers.get('content-security-policy'));
  }
});
for(const mode of ['reload','check'])test(`${mode} failure restores the old hash AND the provisioned login`,async()=>{
  resetTrace();const result=tool(mode);assert.notEqual(result.status,0);assert.equal(authFile(),oldHash);
  assert.equal((await request('/',oldPassword)).status,200);assert.equal((await request('/',newPassword)).status,401);
  const trace=docker('run','--rm','--volume',`${id}-trace:/trace`,'--entrypoint','cat','taptime-t031-tools:local','/trace/argv');
  assert.equal(trace.split('\n').filter(line=>line.includes('caddy reload --config - --force')).length,2);
  for(const output of [trace,result.stdout,result.stderr]){assert.ok(!output.includes(newPassword));assert.ok(!output.includes(oldHash));}
});
test('stdin password set and disable are atomic, force-provisioned, and quiet',async()=>{
  resetTrace();let result=tool();assert.equal(result.status,0,result.stderr);assert.equal(result.stdout,'gesetzt\n');assert.equal(result.stderr,'');
  assert.equal((await request('/',newPassword)).status,200);assert.equal((await request('/',oldPassword)).status,401);
  result=tool('', '', ['--disable']);assert.equal(result.status,0,result.stderr);assert.equal(result.stdout,'gesperrt\n');assert.equal((await request('/',newPassword)).status,401);assert.equal((await request('/tag')).status,200);
});
test('no active landing closes every path, including retained releases',async()=>{
  docker('exec',id,'rm','/srv/landing-web/current');
  for(const path of ['/','/app','/releases/abcdef0/app-assets/app-ABC123.js','/tag','/.well-known/assetlinks.json','/version.txt','/releases/abcdef0/tag-assets/tag.css'])assert.equal((await request(path)).status,404);
});
test('missing hash prevents provisioning even when the landing is disabled',()=>{
  docker('run','--rm','--volume',`${id}-auth:/auth`,'--entrypoint','rm','taptime-t031-tools:local','/auth/password.hash');
  const result=spawnSync('docker',['exec',id,'caddy','validate','--config','/etc/caddy/Caddyfile','--adapter','caddyfile'],{encoding:'utf8'});
  assert.notEqual(result.status,0);assert.match(result.stderr,/file|hash/);
});
