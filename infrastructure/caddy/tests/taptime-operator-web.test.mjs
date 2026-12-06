import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { globSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { parse } from 'yaml';
import { requestSite } from './localCaddy.mts';
const supabaseOrigin = new URL(JSON.parse(readFileSync('apps/mobile/eas.json', 'utf8')).build['production-validation'].env.EXPO_PUBLIC_SUPABASE_URL).origin;
const id=`t068b-caddy-${process.pid}`;
const root=mkdtempSync(join(tmpdir(),'t068b-caddy-'));
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
let port, redirectPort, ca;
function request(host, path) {
  return requestSite(port, host, path, { 'X-Forwarded-Host': 'api.tb-infra.de', 'X-TapTime-Proxy-Secret': 'forged' }, ca);
}
before(async()=>{
  const production=readFileSync(process.env.TAPTIME_TEST_CADDY_SOURCE??'infrastructure/caddy/Caddyfile','utf8');
  // Keep the production listeners and automatic HTTPS. Only the certificate issuer is local.
  const config='{\n local_certs\n skip_install_trust\n}\n'+production;
  writeFileSync(join(root,'Caddyfile'),config);
  mkdirSync(join(root,'landing-auth'));
  const hash=execFileSync('docker',['run','--rm','-i','caddy:2.10.2-alpine','caddy','hash-password'],{input:'test-only-discarded-value\n',encoding:'utf8'});
  writeFileSync(join(root,'landing-auth/password.hash'),hash);
  writeFileSync(join(root,'secret'),'synthetic-proxy-proof');
  for(const web of ['admin-web','operator-web']){
    mkdirSync(join(root,web,'current'),{recursive:true});mkdirSync(join(root,web,'releases','abcdef0','assets'),{recursive:true});
    writeFileSync(join(root,web,'current','index.html'),`<!doctype html><title>${web}</title>`);
    writeFileSync(join(root,web,'current','version.txt'),'abcdef0');
    writeFileSync(join(root,web,'releases','abcdef0','index.html'),'<!doctype html><title>versioned</title>');
    writeFileSync(join(root,web,'releases','abcdef0','assets','app.js'),'synthetic-bundle');
  }
  for (const path of ['status', 'assets']) mkdirSync(join(root, 'admin-web', path));
  writeFileSync(join(root, 'admin-web/status/ready.txt'), 'ready');
  writeFileSync(join(root, 'admin-web/assets/legacy.js'), 'legacy');
  docker('network','create',id);
  docker('run','-d','--name',`${id}-backend`,'--network',id,'--network-alias','backend-api','node:24.17.0-alpine','node','-e',"require('node:http').createServer((req,res)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify({headers:req.headers,path:req.url}));}).listen(3000)");
  docker('create','--name',id,'--network',id,'-p','127.0.0.1:0:443','-p','127.0.0.1:0:80','caddy:2.10.2-alpine','caddy','run','--config','/tmp/Caddyfile','--adapter','caddyfile');
  docker('cp',join(root,'Caddyfile'),`${id}:/tmp/Caddyfile`);
  // docker cp requires the destination parent, so use existing /srv for web data.
  docker('cp',join(root,'admin-web'),`${id}:/srv/admin-web`);docker('cp',join(root,'operator-web'),`${id}:/srv/operator-web`);
  docker('cp',join(root,'landing-auth'),`${id}:/srv/landing-auth`);
  docker('start',id);docker('exec',id,'mkdir','-p','/run/secrets');docker('cp',join(root,'secret'),`${id}:/run/secrets/taptime_proxy_shared_secret`);
  port=docker('inspect','--format','{{(index (index .NetworkSettings.Ports "443/tcp") 0).HostPort}}',id);
  redirectPort=docker('inspect','--format','{{(index (index .NetworkSettings.Ports "80/tcp") 0).HostPort}}',id);
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      ca = docker('exec', id, 'cat', '/data/caddy/pki/authorities/local/root.crt');
      if ((await request('admin.tb-infra.de', '/version.txt')).status === 200) return;
    } catch { /* Wait for the local issuer and the HTTPS listener. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Local Caddy did not start');
});
after(()=>{for(const name of [id,`${id}-backend`]){try{docker('rm','-fv',name);}catch{}}try{docker('network','rm',id);}catch{}rmSync(root,{recursive:true,force:true});});
for(const host of ['api.tb-infra.de','admin.tb-infra.de','api.taptura.de','portal.taptura.de'])test(`${host} explicitly rejects operator routes`,async()=>{
  for (const path of ['/v1/operator/', '/v1/operator/session', '/v1/operator/organizations/create']) {
    assert.equal((await request(host, path)).status, 404, host + path);
  }
  if (host.startsWith('api.')) assert.equal((await request(host, '/v1/operator')).status, 404);
});
test('operator host proxies only operator routes with trusted forwarding',async()=>{
  const res=await request('betreiber.tb-infra.de','/v1/operator/session');assert.equal(res.status,200);
  const body=await res.json();assert.equal(body.path,'/v1/operator/session');assert.equal(body.headers['x-forwarded-host'],'betreiber.tb-infra.de');assert.equal(body.headers['x-taptime-proxy-secret'],'synthetic-proxy-proof');
  for(const path of ['/v1/session','/v2/session','/v3/time-entries/export','/v4/lifecycle-events/offline','/health'])assert.equal((await request('betreiber.tb-infra.de',path)).status,404,path);
});
test('operator static paths serve version, SPA and assets with strict headers',async()=>{
  for(const path of ['/','/protokoll','/index.html','/releases/abcdef0/index.html']){
    const res=await request('betreiber.tb-infra.de',path);assert.equal(res.status,200,path);assert.equal(res.headers.get('cache-control'),'no-store',path);
    for(const [header,value] of [['x-frame-options','DENY'],['strict-transport-security','max-age=31536000; includeSubDomains']])assert.equal(res.headers.get(header),value);
    const csp=res.headers.get('content-security-policy');assert.ok(csp);assert.match(csp,/script-src 'self'/);assert.equal(csp.split(';').map(value => value.trim()).find(value => value.startsWith('connect-src ')), `connect-src 'self' ${supabaseOrigin}`);assert.doesNotMatch(csp,/unsafe-inline|unsafe-eval/);
  }
  const version=await request('betreiber.tb-infra.de','/version.txt');assert.equal(await version.text(),'abcdef0');assert.equal(version.headers.get('cache-control'),'no-store');
  const asset=await request('betreiber.tb-infra.de','/releases/abcdef0/assets/app.js');assert.equal(await asset.text(),'synthetic-bundle');assert.match(asset.headers.get('cache-control'),/immutable/);
  assert.equal((await request('betreiber.tb-infra.de','/releases/abcdef0/assets/missing.js')).status,404);
});
test('server Compose mounts operator web read-only',()=>{
  const compose=parse(readFileSync('infrastructure/docker-compose.server.yml','utf8'));
  assert.ok(compose.services.caddy.volumes.includes('/opt/taptime/operator-web:/srv/operator-web:ro'));
});
test('disabled operator web has no SPA, release assets or operator API',async()=>{
  docker('exec',id,'rm','-r','/srv/operator-web/current');
  for(const path of ['/','/version.txt','/protokoll','/releases/abcdef0/assets/app.js','/v1/operator/session'])assert.equal((await request('betreiber.tb-infra.de',path)).status,404,path);
});

test('T090 forwards every versioned Admin-Web client path through the production admin block', async () => {
  const paths = new Set(globSync('apps/admin-web/src/**/*Client.ts').flatMap(file =>
    [...readFileSync(file, 'utf8').matchAll(/["'`]([/]v[0-9]+[/][a-z0-9/-]+)["'`]/g)].map(match => match[1])));
  // Expand the client's export template from its declared version union (no copied version list).
  const client = readFileSync('apps/admin-web/src/AdminWebApiClient.ts', 'utf8');
  const versions = client.match(/version:\s*([0-9 |]+)\s*=/)?.[1].match(/[0-9]+/g);
  const template = client.match(/`(\/v\$\{version\}[^`]+)`/)?.[1];
  assert.ok(versions && template, 'Export path/version declaration changed: update path discovery');
  for (const version of versions) paths.add(template.replace('${version}', version));
  assert.ok(paths.size > 0, 'No client API paths discovered');
  for (const host of ['admin.tb-infra.de', 'portal.taptura.de']) for (const path of paths) {
    const response = await request(host, path);
    assert.equal(response.headers.get('content-type'), 'application/json', path);
    const body = await response.json();
    assert.equal(body.path, path);
    assert.equal(body.headers['x-taptime-proxy-secret'], 'synthetic-proxy-proof');
  }
});

test('HTTP redirects keep the path, query and HTTPS destination of each host', async () => {
  const path = '/tag?x=1&y=2';
  for (const host of ['api.tb-infra.de', 'api.taptura.de', 'admin.tb-infra.de', 'portal.taptura.de',
    'betreiber.tb-infra.de', 'tb-infra.de', 'taptura.de', 'www.tb-infra.de', 'www.taptura.de']) {
    const response = await requestSite(redirectPort, host, path);
    const destination = host.replace(/^www\./, '');
    assert.equal(response.status, 301, host);
    assert.equal(response.headers.get('location'), 'https://' + destination + path);
    assert.equal(response.headers.get('server'), null);
  }
});

test('unknown hosts redirect to themselves on HTTP and fail the TLS handshake for their SNI', async () => {
  const path = '/v1/operator/session?x=1';
  const known = await request('portal.taptura.de', '/version.txt');
  assert.equal(known.status, 200);
  assert.equal(await known.text(), 'abcdef0');
  for (const host of ['unknown.invalid', 'betreiber.taptura.de']) {
    const response = await requestSite(redirectPort, host, path);
    assert.equal(response.status, 308, host);
    assert.equal(response.headers.get('location'), 'https://' + host + path);
    assert.equal(await response.text(), '');
    await assert.rejects(request(host, path), /tlsv1 alert internal error/i);
  }
});

test('API and portal serve their production content and security headers on each address', async () => {
  for (const host of ['api.tb-infra.de', 'api.taptura.de', 'admin.tb-infra.de', 'portal.taptura.de']) {
    const response = await request(host, '/health');
    assert.equal(response.status, 200, host);
    assert.equal(response.headers.get('content-type'), 'application/json', host);
    assert.equal((await response.json()).path, '/health');
    assert.equal(response.headers.get('server'), null);
    assert.equal(response.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    const csp = response.headers.get('content-security-policy');
    if (host.startsWith('api.')) {
      assert.equal(csp, "default-src 'none'; frame-ancestors 'none'");
    } else {
      assert.ok(csp.includes("connect-src 'self' " + supabaseOrigin + ';'));
      assert.equal(response.headers.get('x-frame-options'), 'DENY');
    }
  }
  for (const host of ['admin.tb-infra.de', 'portal.taptura.de']) {
    for (const [path, content, cache] of [
      ['/', '<!doctype html><title>admin-web</title>', 'no-store'],
      ['/version.txt', 'abcdef0', 'no-store'],
      ['/status/ready.txt', 'ready', 'no-store'],
      ['/assets/legacy.js', 'legacy', 'public, max-age=300, must-revalidate'],
      ['/releases/abcdef0/assets/app.js', 'synthetic-bundle', 'public, max-age=31536000, immutable'],
    ]) {
      const response = await request(host, path);
      assert.equal(response.status, 200, host + path);
      assert.equal(await response.text(), content, host + path);
      assert.equal(response.headers.get('cache-control'), cache, host + path);
    }
  }
});
