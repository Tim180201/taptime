import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { launchBrowser, measure } from '../../../scripts/browser/harness.mjs';
import { build } from 'vite';
import axe from 'axe-core';

const root = resolve(import.meta.dirname, '..');
const output = mkdtempSync(join(tmpdir(), 't031-browser-'));
const actualLinks = JSON.parse(readFileSync(join(root, 'src/appLinks.json'), 'utf8'));
const product = JSON.parse(readFileSync(resolve(root, '../../shared/product.json'), 'utf8'));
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
    if (screenshots) { mkdirSync(screenshots, { recursive: true }); await page.screenshot({ path: join(screenshots, `t120-landing-${route.slice(1) || 'home'}-${width}-2x.png`), fullPage: true }); }
    assert.deepEqual(overflow, []);
    assert.deepEqual((await measure(page)).axe, []);
    if (screenshots) { mkdirSync(screenshots, { recursive: true }); await page.screenshot({ path: join(screenshots, `t120-landing-${route.slice(1) || 'home'}-${width}-2x.png`), fullPage: true }); }
  } finally { await page.close(); }
});
before(async () => {
  await build({ root, envDir: false, logLevel: 'warn', plugins: [{ name: 'test-empty-app-links', enforce: 'pre', transform(_code, id) {
    if (id === join(root, 'src/appLinks.json')) return JSON.stringify({ ios: '', android: '' });
  } }], build: { emptyOutDir:true, outDir: join(output, 'empty') } });
  await build({ root, envDir: false, logLevel: 'warn', plugins: [{ name: 'test-contact-configuration', enforce: 'pre', transform(code, id) {
    if (id === join(root, 'src/config.ts')) return code.replace("contactEmail = ''", "contactEmail = 'pilot@example.invalid'");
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
  } else if (route === '/') assert.equal(await page.locator('#contact a').count(), 0);
  else {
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
for (const width of [390, 1440]) for (const [theme, label] of [['light', 'Hell'], ['dark', 'Dunkel']]) test(`T129 landing ${theme}/${width}: announcement, images, FAQ, axe and local resources`, async () => {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce', colorScheme: theme === 'light' ? 'dark' : 'light' });
  const foreign = [], errors = [], failed = [];
  page.on('request', request => { if (!request.url().startsWith(origin + '/')) foreign.push(request.url()); });
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (!response.ok()) failed.push([response.status(), response.url()]); });
  try {
    await page.goto(origin);
    await page.evaluate(() => document.fonts.ready);
    await page.getByRole('button', { name: label, exact: true }).click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
    assert.equal(await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme), theme);
    const section = page.getByRole('region', { name: 'Ihr Stempelpunkt. Ohne Kabel.' });
    assert.equal(await section.getAttribute('id'), 'stempelpunkte');
    assert.equal(await section.evaluate(el => el.previousElementSibling.id), 'ohne-tag');
    await section.scrollIntoViewIfNeeded();
    assert.equal(await section.locator('.eyebrow').textContent(), 'Bald verfügbar');
    assert.equal(await section.locator('.eyebrow').isVisible(), true);
    assert.equal(await section.locator('button, video, iframe').count(), 0);
    assert.deepEqual(await section.locator('h3').allTextContents(), ['Einfach anbringen', 'Mit dem Handy stempeln', 'Flexibel erweitern']);
    assert.deepEqual(await section.locator('figcaption b').allTextContents(), ['Wandrahmen', 'Tischkeil']);
    const figures = section.locator('figure');
    for (const figure of await figures.all()) {
      assert.equal(await figure.locator('figcaption span').innerText(), 'Entwurf');
      assert.equal(await figure.locator('figcaption').isVisible(), true);
      const img = figure.getByRole('img');
      assert.match(await img.getAttribute('alt'), /Entwurf.+(Wandrahmen|Tischkeil)/);
      assert.equal(await img.getAttribute('loading'), 'lazy');
      await img.scrollIntoViewIfNeeded();
      await img.evaluate(el => el.decode());
      const dimensions = await img.evaluate(el => ({ width: el.naturalWidth, height: el.naturalHeight }));
      assert.ok(dimensions.width > 0 && dimensions.height > 0);
      assert.equal(Number(await img.getAttribute('width')), dimensions.width);
      assert.equal(Number(await img.getAttribute('height')), dimensions.height);
      const url = new URL(await img.getAttribute('src'), origin);
      assert.equal(url.origin, origin);
      assert.equal(extname(url.pathname), '.jpg');
      assert.ok(readFileSync(join(output, 'empty', url.pathname)).length <= 60_000, 'concept image exceeds 60 KB');
    }
    const faq = page.locator('details').filter({ has: page.getByText('Was ist ein Stempelpunkt?', { exact: true }) });
    await faq.locator('summary').click();
    assert.equal(await faq.locator('p').innerText(), `Eine ${product.name}-Karte in einem festen Halter für Wand oder Schreibtisch. Er braucht weder Strom noch Netzwerk. Gestempelt wird mit dem Handy und der ${product.name}-App, wie bei jeder Karte. Die Stempelpunkte sind in Vorbereitung.`);
    assert.equal(await faq.locator('p').isVisible(), true);
    await section.scrollIntoViewIfNeeded();
    assert.equal(await page.locator('[style], style, script:not([src])').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual((await measure(page)).axe, []);
    if (screenshots) {
      mkdirSync(screenshots, { recursive: true });
      // Fit the whole section below the sticky navigation for an unobscured section photo.
      const sectionHeight = await section.evaluate(el => el.getBoundingClientRect().height);
      await page.setViewportSize({ width, height: Math.ceil(sectionHeight) + 100 });
      await section.evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
      await section.screenshot({ path: join(screenshots, `t129-stempelpunkte-${theme}-${width}.png`) });
    }
    const contact = section.getByRole('link', { name: 'Interesse? Sprechen Sie uns an.', exact: true });
    assert.equal(await section.getByRole('link').count(), 1);
    assert.equal(await contact.getAttribute('href'), '#anfrage');
    await contact.click();
    assert.equal(new URL(page.url()).hash, '#anfrage');
    assert.deepEqual(foreign, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(failed, []);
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
test('pause cancels motion, resumes once, and reduced motion responds dynamically', async () => {
  const page = await browser.newPage(); await page.goto(origin);
  const pause = page.locator('#pauseBtn');
  assert.equal(await pause.getAttribute('aria-label'), 'Animation anhalten');
  await pause.click();
  assert.equal(await pause.getAttribute('aria-pressed'), 'true');
  const still = await page.locator('.hero .phone').evaluate(el=>getComputedStyle(el).transform);
  await page.waitForTimeout(180);
  assert.equal(await page.locator('.hero .phone').evaluate(el=>getComputedStyle(el).transform), still);
  assert.ok(await page.locator('.headline .l2').evaluate(el=>getComputedStyle(el).animationPlayState.split(',').every(state=>state.trim()==='paused')));
  await pause.click();
  assert.equal(await pause.getAttribute('aria-pressed'), 'false');
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await pause.isVisible(), false);
  assert.equal(await page.locator('.hero .phone').evaluate(el=>getComputedStyle(el).animationName), 'none');
  await page.emulateMedia({reducedMotion:'no-preference'});
  assert.equal(await pause.isVisible(), true);
  await page.locator('#sicherheit').scrollIntoViewIfNeeded();
  assert.equal(await page.locator('[style]').count(), 0);
  await page.close();
});
test('a configured build renders the mailto button and purpose sentence', async () => {
  const page=await browser.newPage(); await page.goto(origin+'/configured/');
  assert.equal(await page.locator('#contact a').getAttribute('href'),'mailto:pilot@example.invalid');
  assert.match(await page.locator('#contact').innerText(),/Wir verwenden Ihre Angaben nur, um Ihre Anfrage zu beantworten\./);
  await page.close();
});

const legalPages = [
  { path: '/impressum', title: 'Impressum', source: 'Impressum.md' },
  { path: '/datenschutz', title: 'Datenschutzerklärung', source: 'Datenschutzerklaerung.md' },
];
const normalize = text => text.replace(/\s+/gu, ' ').trim();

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
        await page.getByRole('contentinfo').getByRole('link', { name: title, exact: true }).click();
        assert.equal(page.url(), origin + path);
        assert.ok(await page.getByRole('heading', { name: title, level: 1 }).isVisible());
      }
    }
    assert.deepEqual(foreign, []);
  } finally { await contactPage.close(); await page.close(); }
});
