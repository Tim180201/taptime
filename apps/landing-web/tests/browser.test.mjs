import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { launchBrowser, measure } from '../../../scripts/browser/harness.mjs';
import { build } from 'vite';
import axe from 'axe-core';
import { checkCopy, checkAutoplay, checkLanding } from './landing.browser.mjs';

const root = resolve(import.meta.dirname, '..');
const output = mkdtempSync(join(tmpdir(), 't031-browser-'));
const actualLinks = JSON.parse(readFileSync(join(root, 'src/appLinks.json'), 'utf8'));
const normalize = text => text.replace(/\s+/gu, ' ').trim();
const screenshots = process.env.TAPTIME_SCREENSHOTS;
const caddy = readFileSync(resolve(root, '../../infrastructure/caddy/Caddyfile'), 'utf8');
const csp = caddy.split('(landing_headers)')[1].match(/Content-Security-Policy "([^"]+)"/)[1];
let browser, server, origin;
for (const width of [390, 1440]) for (const route of ['/', '/app', '/tag', '/impressum', '/datenschutz']) test(`T120 ${route}/${width}: icons, doubled text and axe`, async () => {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  try {
    await page.goto(origin + route);
    assert.equal(await page.locator('link[rel="icon"],link[rel="apple-touch-icon"]').count(), 3);
    if (route !== '/') {
      const image = page.locator('main img');
      assert.equal(await image.getAttribute('alt'), '');
      assert.equal(await image.evaluate(img => img.complete && img.naturalWidth > 0), true);
    }
    await page.evaluate(() => {
      const elements = [...document.querySelectorAll('body *')].filter(el => el instanceof HTMLElement);
      const sizes = elements.map(el => parseFloat(getComputedStyle(el).fontSize));
      elements.forEach((el, index) => { el.style.fontSize = `${sizes[index] * 2}px`; });
    });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth ? [] : [...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth + 1).map(el => [el.tagName, String(el.className), Math.round(el.getBoundingClientRect().right)]));
    if (process.env.T161_SCREENSHOTS && route === '/') {
      await page.screenshot({ fullPage: true, path: join(process.env.T161_SCREENSHOTS, width + '-text-2x.png') });
    }
    assert.deepEqual(overflow, []);
    assert.deepEqual((await measure(page)).axe, []);
    if (screenshots) { mkdirSync(screenshots, { recursive: true }); await page.screenshot({ path: join(screenshots, `t120-landing-${route.slice(1) || 'home'}-${width}-2x.png`), fullPage: true }); }
  } finally { await page.close(); }
});
before(async () => {
  await build({ root, envDir: false, logLevel: 'warn', plugins: [{ name: 'test-empty-app-links', enforce: 'pre', transform(_code, id) {
    if (id === join(root, 'src/appLinks.json')) return JSON.stringify({ ios: '', android: '' });
  } }], build: { emptyOutDir:true, outDir: join(output, 'empty') } });
  await build({ root, envDir: false, logLevel: 'warn', plugins: [{ name: 'test-app-configuration', enforce: 'pre', transform(_code, id) {
    if (id === join(root, 'src/appLinks.json')) return JSON.stringify({ ios: 'https://testflight.apple.com/join/Synthetic', android: 'https://play.google.com/apps/testing/com.example.synthetic' });
  } }], build: { emptyOutDir:true, outDir: join(output, 'set') } });
  await build({ root, envDir: false, logLevel: 'warn', build: { emptyOutDir:true, outDir: join(output, 'actual') } });
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://local');
    const prefix = ['/configured', '/actual'].find(prefix => url.pathname.startsWith(prefix + '/'));
    const variant = prefix === '/configured' ? 'set' : prefix === '/actual' ? 'actual' : 'empty';
    let path = prefix ? url.pathname.slice(prefix.length) : url.pathname;
    if (path === '/') path = '/index.html';
    if (path === '/tag') path = '/tag.html';
    if (path === '/app') path = '/app.html';
    if (path === '/impressum' || path === '/datenschutz') path += '.html';
    // Assets have content-derived names; locate them across all fixture builds.
    let file = join(output, variant, path);
    if (!existsSync(file) && /^\/(assets|app-assets)\//.test(path)) {
      file = ['empty', 'set', 'actual'].map(variant => join(output, variant, path)).find(existsSync) ?? file;
    }
    if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('Content-Type', ({ '.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.ttf':'font/ttf','.svg':'image/svg+xml','.ico':'image/x-icon','.png':'image/png','.jpg':'image/jpeg' })[extname(file)] ?? 'text/plain');
    res.end(readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await launchBrowser();
});
after(async () => { await browser?.close(); await new Promise(resolve => server ? server.close(resolve) : resolve()); rmSync(output, { recursive:true,force:true }); });
for (const width of [320,360,390,1440]) for (const route of ['/', '/tag', '/app', '/configured/app']) test(`${route} at ${width}px: axe, overflow, same-origin resources, strict markup`, async () => {
  const page = await browser.newPage({ viewport: { width, height:900 } });
  const foreign = [], errors = [];
  page.on('request', request => { if (!request.url().startsWith(origin + '/')) foreign.push(request.url()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + route); await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('[style], style, script:not([src])').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.evaluate(axe.source);
  const results = await page.evaluate(() => axe.run(document, { runOnly: {type:'tag',values:['wcag2a','wcag2aa','wcag21aa']} }));
  assert.deepEqual(results.violations.map(v => ({id:v.id,nodes:v.nodes.map(n=>n.target)})), []);
  assert.deepEqual(foreign, []); assert.deepEqual(errors, []);
  if (route === '/tag') {
    assert.equal(await page.locator('script, a:not(footer a)').count(), 0);
    const before = await page.locator('main').innerText();
    await page.goto(origin+'/tag?tag=must-not-be-read#private');
    assert.equal(await page.locator('main').innerText(), before);
  } else if (route === '/') {
    assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'noindex, nofollow');
    assert.deepEqual((await measure(page)).geometry, []);
  } else {
    assert.deepEqual((await measure(page)).geometry, []);
    if (route === '/app') {
      assert.equal(await page.locator('#app-download a').count(), 0);
      assert.match(await page.locator('#app-download').innerText(), /Die App erhalten Sie von Ihrer Verwaltung/);
    } else {
      assert.equal(await page.getByRole('link', {name:'App Store'}).getAttribute('href'), 'https://testflight.apple.com/join/Synthetic');
      assert.equal(await page.getByRole('link', {name:'Google Play'}).getAttribute('href'), 'https://play.google.com/apps/testing/com.example.synthetic');
    }
  }
  if (screenshots && width !== 320) {
    mkdirSync(screenshots, {recursive:true});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.screenshot({ path: join(screenshots, `${route==='/'?'landing':route.slice(1).replaceAll('/','-')}-${width}.png`), fullPage:true });
  }
  await page.close();
});
for (const width of [390, 768, 1024, 1440]) test(`landing at ${width}px: content without JavaScript under the landing CSP`, async () => {
  const page = await browser.newPage({
    viewport: { width, height: width === 390 ? 844 : 900 },
    javaScriptEnabled: false, reducedMotion: 'reduce', colorScheme: 'light',
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('response', response => { if (!response.ok()) errors.push(response.url()); });
  await page.route('**/*', route => {
    if (route.request().url().startsWith(origin + '/')) return route.continue();
    errors.push(route.request().url());
    return route.abort();
  });
  try {
    await page.goto(origin);
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme), 'dark');
    assert.equal(await page.locator('#theme-control, #stempelpunkte, [role=tab], input[type=range]').count(), 0);
    assert.doesNotMatch(await page.locator('body').textContent(), /Stempelpunkt|Tischkeil|Wandrahmen/);
    const card = page.locator('.nfc-card');
    assert.ok(await card.isVisible());
    if (width === 390) assert.ok(await card.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
    assert.deepEqual(await page.locator('.results li').allTextContents(), ['Zeit läuft · 07:58', 'Zeit beendet · 12:04 · 4:06 h']);
    assert.equal(normalize(await page.locator('.portal .entry').innerText()), 'Kunde Müller 07:58 – 12:04 4:06 h');
    for (const id of ['erfassen', 'pruefen', 'auswerten', 'verwalten']) {
      assert.ok(await page.locator(`#${id} h3`).isVisible());
      assert.ok(await page.locator(`#${id} figcaption`).getByText(/Beispielansicht/).isVisible());
    }
    const prices = await page.locator('#preise tbody tr').evaluateAll(rows => rows.map(row => [...row.cells].map(cell => cell.innerText)));
    assert.deepEqual(prices, [
      ['bis 5', '0 €'], ['bis 10', '25 €'], ['bis 20', '49 €'], ['bis 35', '85 €'], ['bis 50', '119 €'],
      ['bis 75', '175 €'], ['bis 100', '229 €'], ['bis 150', '339 €'], ['bis 200', '449 €'],
    ]);
    assert.equal(await page.locator('#preise tfoot td').innerText(), 'Auf Anfrage');
    assert.ok(await page.getByText('Was passiert ohne Empfang?', { exact: true }).isVisible());
    assert.match(await page.locator('.invitation').innerText(), /kontakt@taptura\.de/);
    if (process.env.T161_SCREENSHOTS) {
      await page.screenshot({ fullPage: true, path: join(process.env.T161_SCREENSHOTS, width + '-ohne-skript.png') });
    }
    const question = page.locator('#fragen details').last();
    await question.locator('summary').click();
    assert.ok(await question.locator('p').isVisible());
    for (const link of await page.locator('.feature-links a').all()) {
      const hash = await link.getAttribute('href');
      await link.click();
      await page.waitForURL(origin + '/' + hash);
      assert.ok(await page.locator(hash + ' h3').evaluate(el => el.getBoundingClientRect().top < innerHeight));
    }
    if (width === 390) {
      await page.locator('.menu summary').click();
      await page.locator('.menu a[href="#preise"]').click();
      await page.waitForURL(origin + '/#preise');
      assert.ok(await page.locator('#preise h2').evaluate(el => {
        const top = el.getBoundingClientRect().top;
        return top > document.querySelector('.menu nav').getBoundingClientRect().bottom && top < innerHeight;
      }));
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(await page.context().cookies(), []);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('the built page redirects only to the file-configured destinations under strict CSP', async () => {
  for (const [userAgent, target] of [
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'https://testflight.apple.com/join/Synthetic'],
    ['Mozilla/5.0 (Linux; Android 15)', 'https://play.google.com/apps/testing/com.example.synthetic'],
  ]) {
    const page = await browser.newPage({ userAgent });
    const external = [];
    await page.route('**/*', route => {
      if (route.request().url().startsWith(origin + '/')) return route.continue();
      external.push(route.request().url());
      return route.fulfill({ body: 'Synthetic store destination' });
    });
    await page.goto(origin + '/configured/app?redirect=https://foreign.invalid#ios=https://foreign.invalid');
    await page.waitForURL(target);
    assert.deepEqual(external, [target]);
    await page.goto(origin + '/app?redirect=https://foreign.invalid');
    await page.getByText('Die App erhalten Sie von Ihrer Verwaltung.').waitFor();
    assert.deepEqual(external, [target]);
    await page.close();
  }
});
test('the real configuration renders its available desktop destinations and redirects each device only when configured', async () => {
  const desktop = await browser.newPage();
  await desktop.goto(origin + '/actual/app');
  await desktop.locator('.app-actions').waitFor({ state: 'attached' });
  const expectedLinks = [actualLinks.ios, actualLinks.android].filter(Boolean);
  assert.deepEqual(await desktop.locator('#app-download a').evaluateAll(links => links.map(link => link.getAttribute('href'))), expectedLinks);
  assert.equal(await desktop.getByText('Die App erhalten Sie von Ihrer Verwaltung.').count(), expectedLinks.length < 2 ? 1 : 0);
  await desktop.close();
  for (const [userAgent, target] of [
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', actualLinks.ios],
    ['Mozilla/5.0 (Linux; Android 15)', actualLinks.android],
  ]) {
    const page = await browser.newPage({ userAgent });
    const external = [];
    await page.route('**/*', route => {
      if (route.request().url().startsWith(origin + '/')) return route.continue();
      external.push(route.request().url());
      return route.fulfill({ body: 'Intercepted configured destination' });
    });
    await page.goto(origin + '/actual/app?redirect=https://foreign.invalid');
    if (target) await page.waitForURL(target);
    else await page.getByText('Die App erhalten Sie von Ihrer Verwaltung.').waitFor();
    assert.deepEqual(external, target ? [target] : []);
    await page.close();
  }
});
const legalPages = [
  { path: '/impressum', title: 'Impressum', source: 'Impressum.md' },
  { path: '/datenschutz', title: 'Datenschutzerklärung', source: 'Datenschutzerklaerung.md' },
];

test('the privacy notice explains card verification and iPhone notifications', async () => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  try {
    await page.goto(origin + '/datenschutz');
    const items = (await page.getByRole('article').getByRole('listitem').allInnerTexts()).map(normalize);
    for (const text of [
      `die Kennung der Karte, die Sie antippen, und bei Karten mit Echtheitsnachweis, ob die Prüfung bestanden hat,
       samt Zähler der Karte;`,
      `Beim Antippen einer Karte liest die App deren Seriennummer und die auf der Karte gespeicherte Adresse. Bei
       Karten mit Echtheitsnachweis enthält die Adresse einen Code, den die Karte bei jeder Berührung neu bildet; die
       App schickt ihn mit der Erfassung an unseren Server, der damit die Echtheit der Karte prüft. Beim Einrichten
       einer Karte liest die App zusätzlich technische Angaben zur Karte, sonst nichts.`,
      `Auf dem iPhone kann das System die Adresse einer Karte auch ohne geöffnete App lesen und eine Mitteilung
       zeigen. Tippen Sie darauf, öffnet sich Taptura mit dieser Adresse; mit Netz erkennt unser Server daraus die
       Karte. Damit dieselbe Mitteilung nur einmal zählt, merkt sich die App auf dem Gerät einen nicht umkehrbaren
       Fingerabdruck der Adresse.`,
    ]) assert.ok(items.includes(normalize(text)), normalize(text));
  } finally { await page.close(); }
});

for (const width of [320, 1440]) test(`legal pages at ${width}px are readable without scripts and all links work`, async () => {
  const page = await browser.newPage({ viewport: { width, height: 900 }, javaScriptEnabled: false });
  const contactPage = await browser.newPage({ viewport: { width, height: 900 } });
  const foreign = [];
  page.on('request', request => { if (!request.url().startsWith(origin + '/')) foreign.push(request.url()); });
  try {
    for (const { path, title, source } of legalPages) {
      await page.goto(origin + path);
      const article = page.getByRole('article');
      const markdown = readFileSync(resolve(root, '../../ADO/06_Recht', source), 'utf8').split('\n---\n')[1];
      const plain = markdown.replace(/^\|[-|]+\|$/gm, '').replace(/^#+ |^- |\*\*|\|/gm, ' ');
      assert.equal(normalize(await article.innerText()), normalize(plain));
      assert.ok(await article.getByRole('heading', { name: title, level: 1 }).isVisible());
      assert.equal(await page.locator('script').count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await article.getByRole('table').count(), path === '/datenschutz' ? 1 : 0);
      // Exercise protocol links without opening an external phone or mail application.
      await contactPage.goto(origin + path);
      for (const link of await contactPage.getByRole('article').getByRole('link').all()) {
        const label = await link.innerText();
        const expected = label.includes('@') ? 'mailto:' + label : 'tel:' + label.replace(/\s+/g, '');
        await link.evaluate(el => el.addEventListener('click', event => {
          event.preventDefault();
          el.dataset.activated = el.href;
        }, { once: true }));
        await link.click();
        assert.equal(await link.getAttribute('data-activated'), expected);
      }
      assert.equal(await article.locator('a[href^="tel:"]').count(), 1);
      assert.equal(await article.locator('a[href^="mailto:"]').count(), markdown.split('kontakt@taptura.de').length - 1);
      if (screenshots) {
        mkdirSync(screenshots, { recursive: true });
        await page.screenshot({ path: join(screenshots, `${path.slice(1)}-${width}.png`), fullPage: true });
      }
    }
    for (const from of ['/', '/app', '/tag', ...legalPages.map(page => page.path)]) {
      for (const { path, title } of legalPages) {
        await page.goto(origin + from);
        const name = from === '/' && path === '/datenschutz' ? 'Datenschutz' : title;
        await page.getByRole('contentinfo').getByRole('link', { name, exact: true }).click();
        assert.equal(page.url(), origin + path);
        assert.ok(await page.getByRole('heading', { name: title, level: 1 }).isVisible());
      }
    }
    assert.deepEqual(foreign, []);
  } finally { await contactPage.close(); await page.close(); }
});

test('T161: every approved heading, paragraph, feature, link and question in the built HTML', async () => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  try {
    await page.goto(origin);
    await checkCopy(page);
  } finally { await page.close(); }
});
test('T161: one automatic example, pause, replay, double click, takeover and reduced motion', () => checkAutoplay(browser, origin));
for (const width of [390, 768, 1024, 1440]) {
  test(`T161: landing at ${width}px under the production CSP`, () => checkLanding(browser, origin, width));
}

test('T161: incomplete feature targets keep the readable sections instead of installing broken tabs', async () => {
  for (const replacement of ['missing-target', 'no-links']) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.route(origin + '/', async route => {
        const response = await route.fetch();
        const html = await response.text();
        const body = replacement === 'missing-target'
          ? html.replace('href="#pruefen"', 'href="#absent"')
          : html.replace(/(<nav class="feature-links"[^>]*>)[\s\S]*?<\/nav>/, '$1</nav>');
        assert.notEqual(body, html);
        await route.fulfill({ response, body });
      });
      await page.goto(origin);
      assert.ok(await page.getByRole('slider').isVisible());
      assert.equal(await page.getByRole('tablist').count(), 0);
      for (const heading of await page.locator('.feature h3').all()) assert.ok(await heading.isVisible());
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  }
});
