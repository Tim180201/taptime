import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { measure } from '../../../scripts/browser/harness.mjs';

const copy = JSON.parse(readFileSync(new URL('./landing-copy.json', import.meta.url), 'utf8'));
const packages = [[5, 0], [10, 25], [20, 49], [35, 85], [50, 119], [75, 175], [100, 229], [150, 339], [200, 449]];
const normalize = text => text.replace(/\s+/gu, ' ').trim();

export async function checkCopy(page) {
  for (const [selector, expected] of Object.entries(copy)) {
    const actual = (await page.locator(selector).allTextContents()).map(normalize);
    assert.deepEqual(actual, expected.map(text => text.replace('{Jahr}', new Date().getFullYear())), selector);
  }
  assert.doesNotMatch(await page.locator('body').textContent(), /ab T-073|Einen Moment|Vom Server bestätigt/);
}

// Keep element identities across trips to a public page and back. Include the
// mobile links only while open, and newly revealed controls in every state.
function installInventory() {
  const selector = [
    'a[href]', 'button', 'input', 'textarea', 'select', 'summary', '[onclick]', '[contenteditable=true]',
    '[tabindex]:not([tabindex="-1"]):not([role=tabpanel])',
    ...['button', 'link', 'tab', 'slider', 'checkbox', 'radio', 'switch', 'menuitem', 'combobox', 'spinbutton']
      .map(role => '[role="' + role + '"]'),
  ].join(',');
  window.controlKey = node => {
    const path = [];
    for (let el = node; el && el !== document.body; el = el.parentElement) {
      path.push(el.localName + ':' + [...el.parentElement.children].indexOf(el));
    }
    return path.reverse().join('/');
  };
  window.inventory = () => [...document.querySelectorAll(selector)]
    .filter(el => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.getClientRects().length)
    .map(el => [window.controlKey(el), el.getAttribute('aria-label') || el.innerText || el.id]);
}

async function setup(browser, origin, width, reducedMotion = 'reduce') {
  const page = await browser.newPage({
    viewport: { width, height: width === 390 ? 844 : 960 }, hasTouch: width === 390, reducedMotion,
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', r => { if (!r.ok()) errors.push([r.status(), r.url()]); });
  await page.route('**/*', route => {
    if (route.request().url().startsWith(origin + '/')) return route.continue();
    errors.push(route.request().url());
    return route.abort();
  });
  await page.addInitScript(installInventory);
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', event => console.error(event.violatedDirective));
  });
  return { page, errors };
}

async function photo(page, name, section) {
  const folder = process.env.T161_SCREENSHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  const path = join(folder, page.viewportSize().width + '-' + name + '.png');
  if (section) {
    const area = page.locator(section);
    await area.evaluate(el => el.scrollIntoView({ block: 'start' }));
    await area.screenshot({ path, animations: 'disabled' });
  } else {
    await page.screenshot({ path, fullPage: name === 'seite', animations: 'disabled' });
  }
}

async function quality(page, errors) {
  assert.deepEqual(await measure(page), { geometry: [], axe: [] });
  const narrow = await page.locator('a[href], button, summary, input').evaluateAll(elements => elements
    .filter(el => el.checkVisibility() && getComputedStyle(el).clipPath !== 'inset(50%)'
      && el.getBoundingClientRect().width < 44)
    .map(el => el.outerHTML));
  assert.deepEqual(narrow, [], 'Controls must also be at least 44px wide');
  assert.deepEqual(await page.context().cookies(), []);
  assert.deepEqual(errors, []);
}

async function verifyExample(page, state) {
  const expected = {
    ready: ['Tippen Sie auf die Karte', 'Bereit', 'Bereit zum Erfassen ––:–– Handy an die Karte halten', 'Kunde Müller – –'],
    running: ['Zeit läuft · 07:58', 'Erfasst', 'Zeit läuft 07:58 seit 07:58 bei Kunde Müller', 'Kunde Müller 07:58 – läuft'],
    ended: ['Zeit beendet · 12:04 · 4:06 h', 'Erfasst', 'Zeit beendet 12:04 4:06 h bei Kunde Müller', 'Kunde Müller 07:58 – 12:04 4:06 h'],
  }[state];
  const visible = await page.locator('.screen .status, .reading:visible, .feedback, .portal .entry').allInnerTexts();
  assert.deepEqual(visible.map(normalize), expected);
  assert.equal(await page.locator('.entry .running').isVisible(), state === 'running');
}

export async function checkAutoplay(browser, origin) {
  const { page, errors } = await setup(browser, origin, 1440, 'no-preference');
  try {
    const now = Date.now();
    await page.clock.install({ time: new Date(now) });
    await page.clock.pauseAt(new Date(now + 60000));
    await page.goto(origin);
    const playback = page.locator('.playback');
    const card = page.locator('button.nfc-card');
    await verifyExample(page, 'ready');
    assert.equal(await playback.innerText(), 'Anhalten');
    await page.clock.runFor(2500);
    await verifyExample(page, 'running');
    await page.clock.runFor(4500);
    await verifyExample(page, 'ended');
    await page.clock.fastForward(30000);
    await verifyExample(page, 'ended');
    assert.equal(await playback.innerText(), 'Ablauf abspielen');
    await playback.click();
    await page.clock.runFor(2100);
    await playback.click();
    await page.clock.fastForward(10000);
    await verifyExample(page, 'running');
    await playback.click();
    await verifyExample(page, 'ready');
    await card.dblclick();
    await page.clock.fastForward(10000);
    await verifyExample(page, 'running');
    await card.press('Enter');
    await verifyExample(page, 'ended');
    await playback.click();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Ablauf abspielen' }).waitFor();
    await page.clock.fastForward(10000);
    await verifyExample(page, 'ready');
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    await page.reload();
    await page.clock.fastForward(10000);
    await verifyExample(page, 'ready');
    assert.equal(await playback.innerText(), 'Ablauf abspielen');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

export async function checkLanding(browser, origin, width) {
  const { page, errors } = await setup(browser, origin, width);
  const mobile = width === 390;
  const seen = new Map(), used = new Set();
  const by = selector => page.locator(selector);
  async function inventory() {
    for (const [key, name] of await page.evaluate(() => window.inventory())) seen.set(key, name);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  async function activate(control, action, navigates = false) {
    await inventory();
    const key = await control.evaluate(el => window.controlKey(el));
    assert.ok(seen.has(key), 'Visible control: ' + key);
    if (action) await action(control);
    else if (mobile) await control.tap();
    else await control.click();
    used.add(key);
    if (!navigates) await inventory();
  }
  async function jump(control, target) {
    assert.equal(await control.getAttribute('href'), target);
    await activate(control);
    await page.waitForURL(origin + '/' + target);
    const position = await by(target).evaluate(el => ({
      top: el.getBoundingClientRect().top, header: document.querySelector('header').getBoundingClientRect().bottom,
      height: innerHeight,
    }));
    assert.ok(position.top >= position.header - 1 && position.top < position.height, target + JSON.stringify(position));
  }
  async function outbound(control, expected) {
    await control.evaluate(el => {
      window.destination = undefined;
      el.addEventListener('click', event => {
        event.preventDefault();
        window.destination = el.href;
      }, { once: true });
    });
    await activate(control);
    assert.equal(await page.evaluate(() => window.destination), expected);
  }
  async function focused(control) {
    assert.ok(await control.evaluate(el => el === document.activeElement && el.matches(':focus-visible')
      && getComputedStyle(el).outlineStyle !== 'none'), 'Keyboard focus: ' + control);
  }

  try {
    await page.goto(origin);
    await page.evaluate(() => document.fonts.ready);
    await verifyExample(page, 'ready');
    const sizes = await page.evaluate(() => {
      const entries = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')];
      return {
        bytes: entries.filter(e => !e.name.endsWith('.ttf')).reduce((n, e) => n + e.transferSize, 0),
        images: entries.filter(e => e.initiatorType === 'img' || /\.(svg|png|jpe?g|webp|ico)$/.test(e.name)).map(e => e.decodedBodySize),
      };
    });
    assert.ok(sizes.bytes > 0 && sizes.bytes <= 250000);
    assert.ok(sizes.images.every(bytes => bytes <= 100000));
    assert.ok(await by('.nfc-card').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
    await photo(page, 'seite');
    await quality(page, errors);
    if (![390, 1440].includes(width)) return;

    await page.keyboard.press('Tab');
    await focused(by('.skip'));
    await jump(by('.skip'), '#inhalt');
    await jump(by('header .brand'), '#inhalt');
    await photo(page, 'bereit');
    const playback = by('.playback'), card = by('button.nfc-card');
    assert.equal(await playback.innerText(), 'Ablauf abspielen');
    await activate(playback);
    assert.equal(await playback.innerText(), 'Anhalten');
    await photo(page, 'wiedergabe');
    await activate(playback);
    assert.equal(await playback.innerText(), 'Ablauf abspielen');
    await verifyExample(page, 'ready');
    await activate(card);
    await verifyExample(page, 'running');
    await photo(page, 'zeit-laeuft');
    if (mobile) await photo(page, 'portal-laeuft', '.example');
    await quality(page, errors);
    // A separate tap away from the first point, not the double tap checked above.
    if (mobile) await page.evaluate(() => window.scrollTo(0, 0));
    await activate(card, mobile ? el => el.tap({ position: { x: 25, y: 25 } }) : undefined);
    await verifyExample(page, 'ended');
    await photo(page, 'zeit-beendet');
    if (mobile) await photo(page, 'portal-beendet', '.example');
    await quality(page, errors);
    if (mobile) await page.evaluate(() => window.scrollTo(0, 0));
    await card.focus();
    await page.keyboard.press('Tab');
    await focused(playback);
    await page.keyboard.press('Shift+Tab');
    await focused(card);
    await card.press('Space');
    await verifyExample(page, 'running');
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);

    const nav = mobile ? '.menu nav' : '.navigation';
    const toggle = by('.menu summary');
    if (mobile) {
      await activate(toggle);
      assert.ok(await by(nav).isVisible());
      await photo(page, 'menue');
      await quality(page, errors);
      await page.keyboard.press('Tab');
      await focused(by(nav + ' a').first());
      await page.keyboard.press('Escape');
      assert.ok(!await by(nav).isVisible());
      await focused(toggle);
      await activate(toggle);
      await activate(toggle);
      assert.ok(!await by(nav).isVisible());
      await activate(toggle);
      await page.keyboard.press('Shift+Tab');
      await focused(by('header .primary'));
      assert.ok(!await by(nav).isVisible());
      await activate(toggle);
      await by('.intro .note').tap();
      assert.ok(!await by(nav).isVisible());
    }
    for (const [text, target] of [
      ['Warum Taptura', '#warum'], ['So funktioniert es', '#ablauf'], ['Funktionen', '#funktionen'],
      ['Preise', '#preise'], ['Fragen', '#fragen'], ['Portal', 'https://portal.taptura.de/'],
    ]) {
      if (mobile) await activate(toggle);
      const link = by(nav).getByRole('link', { name: text, exact: true });
      if (target.startsWith('#')) await jump(link, target);
      else await outbound(link, target);
      if (mobile) assert.ok(!await by(nav).isVisible());
    }
    await jump(by('header .primary'), '#starten');
    await jump(by('.actions .primary'), '#starten');
    await jump(by('.actions .btn:not(.primary)'), '#ablauf');

    const features = [
      ['Erfassen', 'erfassen', 'Meine Zeiten · Heute'], ['Prüfen', 'pruefen', 'Zeiten prüfen'],
      ['Auswerten', 'auswerten', 'Monatsstunden · November'], ['Verwalten', 'verwalten', 'Mitarbeiter'],
    ];
    const tab = index => page.getByRole('tab', { name: features[index][0], exact: true });
    async function verifyTab(index) {
      const [name, id, preview] = features[index];
      const panel = page.getByRole('tabpanel', { name, exact: true });
      assert.equal(await page.getByRole('tabpanel').count(), 1);
      assert.equal(await panel.getAttribute('id'), id);
      assert.equal(await tab(index).getAttribute('aria-selected'), 'true');
      assert.equal(await panel.locator('figcaption strong').innerText(), preview);
      assert.ok(await panel.locator('h3').isVisible());
    }
    for (const [index, [, id]] of features.entries()) {
      await activate(tab(index));
      await verifyTab(index);
      await quality(page, errors);
      await photo(page, id, '#funktionen');
    }
    await tab(3).focus();
    for (const [key, index] of [['ArrowRight', 0], ['ArrowLeft', 3], ['Home', 0], ['ArrowDown', 1], ['ArrowUp', 0], ['End', 3]]) {
      await page.keyboard.press(key);
      await verifyTab(index);
      await focused(tab(index));
    }
    await page.keyboard.press('Tab');
    await focused(page.getByRole('tabpanel'));
    await page.keyboard.press('Shift+Tab');
    await focused(tab(3));

    for (const color of ['Himmelblau', 'Flieder', 'Sonnengelb', 'Koralle']) {
      const swatch = page.getByRole('button', { name: color, exact: true });
      await activate(swatch);
      assert.equal(await swatch.getAttribute('aria-pressed'), 'true');
      assert.equal(await by('.palette [aria-pressed=true]').count(), 1);
      assert.equal(await by('.selection').innerText(), 'Gewählt: ' + color);
      const sample = await swatch.evaluate(el => getComputedStyle(el.parentElement).backgroundColor);
      assert.equal(await by('.custom .brand').evaluate(el => getComputedStyle(el).color), sample);
      assert.equal(await by('.custom').evaluate(el => getComputedStyle(el).borderTopColor), sample);
      await quality(page, errors);
      await photo(page, color, '#marke');
    }

    const slider = page.getByRole('slider', { name: 'Wie viele aktive Zugänge brauchen Sie?' });
    async function price(count) {
      const selected = packages.find(([limit]) => count <= limit);
      const [limit, euros] = selected ?? [];
      assert.equal(await slider.inputValue(), String(count));
      assert.equal(await by('.team-size').innerText(), selected ? String(count) : '200+');
      const text = selected
        ? [euros ? `Paket bis ${limit} aktive Zugänge` : '', `${euros} €`, euros ? 'pro Monat zzgl. 19 % USt.' : 'für bis zu fünf aktive Zugänge']
        : ['Mehr als 200 aktive Zugänge', 'Auf Anfrage', 'Wir machen Ihnen ein Angebot für Ihr Team.'];
      assert.deepEqual(await by('.quote > *').allInnerTexts(), text);
      assert.deepEqual(await by('.packages [aria-pressed=true]').allInnerTexts(), selected ? [`bis ${limit} · ${euros} €`] : []);
    }
    await price(5);
    await activate(slider);
    const middle = Number(await slider.inputValue());
    assert.ok(middle >= 100 && middle <= 102, 'Track centre selects approximately half the range');
    await price(middle);
    await slider.press('Home');
    await price(1);
    for (const [limit, euros] of packages) {
      const button = by('.packages').getByRole('button', { name: `bis ${limit} · ${euros} €`, exact: true });
      await activate(button);
      await price(limit);
      await quality(page, errors);
      await photo(page, 'preis-' + limit, '#preise');
      await slider.press('ArrowRight');
      await price(limit + 1);
      await slider.press('ArrowLeft');
      await price(limit);
    }
    await slider.press('End');
    await price(201);
    await photo(page, 'preis-anfrage', '#preise');
    await quality(page, errors);
    await jump(by('.pricing .btn'), '#starten');

    // Navigate in both directions across a tab panel, swatches, slider,
    // package choices, start link, and native disclosures.
    await tab(3).focus();
    const stops = [tab(3), page.getByRole('tabpanel'), ...await by('.palette button').all(),
      slider, ...await by('.packages button').all(), by('.pricing .btn'), by('#fragen summary').first()];
    for (const element of stops.slice(1)) {
      await page.keyboard.press('Tab');
      await focused(element);
    }
    await page.keyboard.press('Enter');
    assert.ok(!await by('#fragen details p').first().isVisible());
    await page.keyboard.press('Space');
    assert.ok(await by('#fragen details p').first().isVisible());
    for (const element of stops.slice(0, -1).reverse()) {
      await page.keyboard.press('Shift+Tab');
      await focused(element);
    }

    for (const [index, question] of copy['#fragen summary'].entries()) {
      const detail = by('#fragen details').filter({ hasText: question });
      const answer = detail.locator('p');
      const control = detail.locator('summary');
      assert.equal(await control.innerText(), question);
      if (await answer.isVisible()) await activate(control);
      await activate(control);
      assert.ok(await answer.isVisible());
      assert.equal(normalize(await answer.innerText()), copy.p[copy.p.indexOf('Fragen') + index + 1]);
      await photo(page, 'frage-' + (index + 1), '#fragen');
      await quality(page, errors);
      await activate(control);
      assert.ok(!await answer.isVisible());
    }
    const body = ['Betrieb:', 'Ihr Name:', 'E-Mail-Adresse für die Einladung:', 'Ungefähre Zahl der Mitarbeiter:', 'Branche:'].join('\r\n\r\n');
    const mail = 'mailto:kontakt@taptura.de';
    await outbound(by('.invitation a'), mail + '?subject=Taptura%20kostenlos%20starten&body=' + encodeURIComponent(body));
    await outbound(by('.demo a'), mail + '?subject=Taptura%20Demo');
    await outbound(by('footer a[href^="mailto:"]'), mail);
    await outbound(by('footer a[href^="https:"]'), 'https://portal.taptura.de/');
    await quality(page, errors);
    for (const [label, path, heading] of [
      ['App laden', '/app', /App/], ['Impressum', '/impressum', 'Impressum'], ['Datenschutz', '/datenschutz', 'Datenschutzerklärung'],
    ]) {
      const link = by('footer').getByRole('link', { name: label, exact: true });
      await activate(link, undefined, true);
      await page.waitForURL(origin + path);
      assert.ok(await page.getByRole('heading', { level: 1, name: heading }).isVisible());
      await page.goBack();
      await page.waitForURL(origin + '/**');
    }
    await inventory();
    assert.deepEqual([...seen].filter(([key]) => !used.has(key)), [], 'Visible controls without an exercised outcome');
    assert.deepEqual(errors, []);
    console.log(`T161 ${width}px: ${used.size} controls exercised, ${sizes.bytes} bytes excluding fonts`);
  } finally { await page.close(); }
}
