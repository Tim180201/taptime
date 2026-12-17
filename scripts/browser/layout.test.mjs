import { verifyT055c } from './t055c.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, after, test } from 'node:test';
import { launchBrowser, buildWeb, measure } from './harness.mjs';
import { adminScenarios, operatorScenarios } from './scenarios.mjs';
import { verifyT122c } from './t122c.mjs';
import { verifyT127b } from './t127b.mjs';
import { verifyT123 } from './t123.mjs';
import { verifyT126 } from './t126.mjs';
import { verifyT138 } from './t138.mjs';
import { createLayoutShard } from './sharding.mjs';
import { build as buildJavaScript } from 'esbuild';
import mark from '../../shared/brand/mark.json' with { type: 'json' };
const apps = { 'admin-web': adminScenarios, 'operator-web': operatorScenarios };
const artifacts = process.env.TAPTIME_LAYOUT_ARTIFACTS;
const results = [];
let browser;
const webs = {};
const shard = createLayoutShard(process.env.TAPTIME_LAYOUT_SHARD);
const neededWebs = new Set();
function layoutTest(web, name, ...args) {
  if (!shard.register()) return;
  if (web) {
    neededWebs.add(web);
    // Preserve the genuine-entry build check for every selected fixture app.
    if (Object.hasOwn(apps, web)) neededWebs.add(web + '-configuration');
  }
  test(name, ...args);
}
layoutTest('operator-web','T149a operator previews, saves and removes branding',async () => {
  const page = await browser.newPage({viewport:{width:1280,height:900}});
  try {
    await page.goto(webs['operator-web'].origin+'/#t149a');
    const row = page.getByRole('row').filter({hasText:'Beispiel Gebäudereinigung'});
    await row.getByRole('button',{name:'Marke ändern'}).click();
    const panel = page.getByRole('dialog');
    await panel.getByLabel('Akzentfarbe Hell').fill('#EEEEEE');
    await panel.getByText(/mindestens 4,5/).waitFor();
    await panel.getByLabel('Akzentfarbe Hell').fill('#27486A');
    await panel.getByLabel('Akzentfarbe Dunkel').fill('#C6DFFF');
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width=8; canvas.height=4;
      return canvas.toDataURL().split(',')[1];
    });
    for (const theme of ['Hell','Dunkel']) {
      await panel.getByLabel('Logo '+theme+' (PNG)').setInputFiles({name:'logo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
      await panel.getByLabel('Vorschau '+theme).getByRole('img').waitFor();
    }
    await panel.getByLabel('Grund').fill('Ersteinrichtung');
    await panel.getByRole('button',{name:'Marke speichern'}).click();
    await row.getByText('Marke gesetzt').waitFor();
    const command = await page.evaluate(()=>window.brandingCommand);
    assert.equal(command.branding.light.logo,png);
    assert.equal(command.branding.dark.accent,'#C6DFFF');
    await row.getByRole('button',{name:'Marke entfernen'}).click();
    await panel.getByLabel('Grund').fill('Zurücksetzen');
    await panel.getByRole('button',{name:'Marke entfernen'}).click();
    await row.getByText('Keine Marke').waitFor();
    assert.equal(await page.evaluate(()=>window.brandingCommand.branding),null);
  } finally { await page.close(); }
});
layoutTest('admin-web', 'T149a brand colors, logo bounds, accessibility and sign-out', async () => {
  for (const width of [360,1440]) for (const shape of ['wide','square']) {
    const page = await browser.newPage({viewport:{width,height:900}});
    try {
      await page.goto(webs['admin-web'].origin + '/#t149a-' + shape);
      const shell = page.locator('.app-shell');
      const header = page.locator(width===360 ? '.mobile-top' : '.top-band');
      const logo = header.getByRole('img', {name:'Beispiel Gebäudereinigung'});
      await logo.waitFor();
      await page.locator('.metric-grid').waitFor();
      await logo.evaluate(image => image.decode());
      assert.equal(await header.getByText('von Taptura').isVisible(),true);
      const bounds = await logo.boundingBox(), band = await header.boundingBox();
      assert.ok(bounds.width>0 && bounds.height>0 && bounds.x>=band.x && bounds.x+bounds.width<=band.x+band.width);
      assert.ok(bounds.y>=band.y && bounds.y+bounds.height<=band.y+band.height);
      for (const [scheme,accent,ink] of [['light','#27486A','#FFFFFF'],['dark','#C6DFFF','#0E1512']]) {
        await page.emulateMedia({colorScheme:scheme});
        const colors = await shell.evaluate(el => ['--color-accent','--color-action','--color-on-action','--color-running'].map(name => getComputedStyle(el).getPropertyValue(name).trim()));
        assert.deepEqual(colors.slice(0,3),[accent,accent,ink]);
        assert.notEqual(colors[3],accent);
        if (width===1440) {
          const signOut = header.getByRole('button',{name:'Abmelden'});
          await signOut.hover();
          assert.equal(await signOut.evaluate(el=>getComputedStyle(el).color),'rgb(198, 223, 255)');
          await page.mouse.move(0,0);
        }
        const {geometry,axe} = await measure(page);
        assert.deepEqual(geometry,[]); assert.deepEqual(axe,[]);
      }
      if (width===360) await page.getByRole('button',{name:'Mehr',exact:true}).click();
      await page.getByRole('button',{name:'Abmelden',exact:true}).click();
      await page.getByRole('button',{name:'Anmelden',exact:true}).waitFor();
      assert.equal(await page.locator('[data-branded], .tenant-brand').count(),0);
      assert.equal(await page.locator('.login-card .brand').isVisible(),true);
    } finally { await page.close(); }
  }
});
for (const width of [320, 1440]) layoutTest('admin-web', `ordered reviews at ${width}px`, { skip: !!process.env.TAPTIME_LAYOUT_SOURCE }, async () => {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  try {
    await page.goto(webs['admin-web'].origin + '/pruefungen#ordered-reviews');
    const row = page.locator('.review-case').nth(1);
    const hint = row.getByText('Erst den älteren Fall dieser Person entscheiden. Er steht weiter oben.', { exact: true });
    await hint.waitFor();
    const buttons = row.locator('.entity-actions');
    assert.ok(await buttons.getByRole('button', { name: 'So lassen' }).isDisabled());
    const actionsBox = await buttons.boundingBox(), hintBox = await hint.boundingBox();
    assert.ok(hintBox.y >= actionsBox.y + actionsBox.height - 1);
    const { geometry, axe } = await measure(page);
    assert.deepEqual(geometry, []);
    assert.deepEqual(axe, []);
  } finally { await page.close(); }
});
layoutTest('admin-web', 'T055c recovery cases, keyboard focus and retained incomplete closure', { skip: !!process.env.TAPTIME_LAYOUT_SOURCE }, async () => {
  await verifyT055c(browser, webs['admin-web']);
});
layoutTest('admin-web', 'T127b archive, month markers and read-only former people', { skip: !!process.env.TAPTIME_LAYOUT_SOURCE }, async () => {
  await verifyT127b(browser, webs['admin-web'], artifacts ? join(artifacts, 't127b') : undefined);
});
layoutTest('admin-web', 'T123 payroll fields and monthly default in both themes', { skip: !!process.env.TAPTIME_LAYOUT_SOURCE }, async () => {
  await verifyT123(browser, webs['admin-web'], artifacts ? join(artifacts, 't123') : undefined);
});
layoutTest('admin-web', 'T126 membership rename, current names and payroll notices', { skip: !!process.env.TAPTIME_LAYOUT_SOURCE }, async () => {
  await verifyT126(browser, webs['admin-web'], artifacts ? join(artifacts, 't126') : undefined);
});
layoutTest('admin-web', 'T122c fixed shell, month controls and rendering recovery', { skip: !!process.env.TAPTIME_LAYOUT_SOURCE }, async () => {
  await verifyT122c(browser, webs['admin-web'], artifacts ? join(artifacts, 't122c') : undefined);
});
layoutTest('admin-web', 'T138 safe destructive dialogs and customer person days', { skip: !!process.env.TAPTIME_LAYOUT_SOURCE }, async () => {
  await verifyT138(browser, webs['admin-web'], artifacts ? join(artifacts, 't138') : undefined);
});
for (const app of Object.keys(apps)) for (const width of [390, 1440]) for (const variant of ['login', 'overview']) {
  layoutTest(app, `T120 ${app}/${variant}/${width}: source mark, favicons and doubled text`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    try {
      await page.addInitScript(value => { window.layoutScenario = value; }, variant);
      await page.goto(webs[app].origin + '/');
      await page.locator('.brand, .mobile-brand').first().waitFor({ state: 'attached' });
      const paths = await page.locator('.brand path, .mobile-brand path').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')));
      assert.ok(paths.includes(mark.compact.paths[0].d));
      assert.equal(await page.locator('link[rel="icon"],link[rel="apple-touch-icon"]').count(), 3);
      for (const scale of [1, 2]) {
        await page.evaluate(scale => {
          if (scale === 2) for (const el of document.querySelectorAll('body *')) {
            if (el instanceof HTMLElement) el.dataset.originalFontSize = getComputedStyle(el).fontSize;
          }
          if (scale === 2) for (const el of document.querySelectorAll('[data-original-font-size]')) el.style.fontSize = `${parseFloat(el.dataset.originalFontSize) * 2}px`;
        }, scale);
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        assert.deepEqual((await measure(page)).axe, []);
        if (artifacts) { mkdirSync(artifacts, { recursive: true }); await page.screenshot({ path: join(artifacts, `t120-${app}-${variant}-${width}-${scale}x.png`), fullPage: true }); }
      }
    } finally { await page.close(); }
  });
}
layoutTest(null, 'T090 shared creation-name normalizer runs in Chrome without Node globals', async () => {
  const bundle = await buildJavaScript({
    stdin: { contents: "export { normalizeCustomerNameV1 } from '@taptime/administration-contract/names';", resolveDir: process.cwd() },
    bundle: true, platform: 'browser', format: 'iife', globalName: 'creationNames', write: false,
  });
  const page = await browser.newPage();
  try {
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    assert.equal(await page.evaluate(() => typeof globalThis.Buffer), 'undefined');
    assert.deepEqual(await page.evaluate(() => [
      creationNames.normalizeCustomerNameV1('  Cafe\u0301  '),
      creationNames.normalizeCustomerNameV1('Projekt\nNord'),
      creationNames.normalizeCustomerNameV1('a'.repeat(4097)),
    ]), [{ status: 'valid', canonicalName: 'Café' }, { status: 'invalid' }, { status: 'invalid' }]);
  } finally { await page.close(); }
});
before(async () => {
  for (const app of Object.keys(apps)) if (neededWebs.has(app)) webs[app] = await buildWeb(app, true);
  // Build the genuine entries as well: configuration/storage fallbacks and fixture exclusion.
  for (const app of Object.keys(apps)) if (neededWebs.has(app+'-configuration')) webs[app+'-configuration'] = await buildWeb(app);
  if (neededWebs.has('operator-web-storage-error')) webs['operator-web-storage-error'] = await buildWeb('operator-web', false, true);
  browser = await launchBrowser();
});
after(async () => {
  if (artifacts) { mkdirSync(artifacts,{recursive:true}); writeFileSync(join(artifacts,'results.json'),JSON.stringify(results,null,2)); }
  await browser?.close();
  for (const web of Object.values(webs)) await web.close();
  const { part, parts, selected, total } = shard.summary();
  console.log(`Layout shard ${part}/${parts}: ${selected} tests selected of ${total} registered`);
});
for (const [app, scenarios] of Object.entries(apps)) for (const [width,height] of [[360,900],[390,900],[768,900],[1440,900],[768,390]]) for (const s of scenarios) {
  if (s.mobileOnly && width >= 1024) continue;
  if (process.env.TAPTIME_LAYOUT_SOURCE && s.mobileOnly) continue;
  if (process.env.TAPTIME_LAYOUT_FILTER && !`${app}/${s.id}/${width}`.includes(process.env.TAPTIME_LAYOUT_FILTER)) continue;
  layoutTest(s.production ? app+'-'+s.id : app, `${app}/${s.id}/${width}x${height}`, async () => {
    const page = await browser.newPage({ viewport: {width,height} });
    page.setDefaultTimeout(5000);
    const errors = [];
    const web = webs[s.production ? app+'-'+s.id : app];
    page.on('pageerror', e=>errors.push(e.message));
    await page.route('**/*', route => {
      if (route.request().url().startsWith(web.origin+'/')) return route.continue();
      errors.push('Unexpected external request'); return route.abort();
    });
    try {
      await page.clock.setFixedTime(new Date('2026-09-23T12:00:00Z'));
      await page.addInitScript(variant => {
        window.layoutScenario = variant; window.layoutCspViolations = [];
        document.addEventListener('securitypolicyviolation', event => window.layoutCspViolations.push(event.violatedDirective));
      },s.variant);
      if (s.id === 'storage-error') await page.addInitScript(() => {
        Storage.prototype.setItem = () => { throw new DOMException('Synthetic storage policy', 'SecurityError'); };
      });
      await page.goto(web.origin+s.path);
      await page.locator(s.wait).first().waitFor();
      for (const step of s.steps) await step(page);
      await page.evaluate(()=>document.fonts.ready);
      // All lazy chunks and React updates settle before measuring or capturing.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      errors.push(...await page.evaluate(() => window.layoutCspViolations));
      const markup = await page.locator('style,[style],script:not([src])').count();
      const measured = await measure(page);
      if (artifacts && [360,390,1440].includes(width) && height === 900) {
        mkdirSync(artifacts,{recursive:true});
        await page.screenshot({path:join(artifacts,`${app}-${s.id}-${width}.png`),fullPage:!(await page.locator('dialog:modal,.overlay').count())});
      }
      const result = { app,scenario:s.id,width,height,...measured,errors,inlineMarkup:markup };
      results.push(result);
      if (process.env.TAPTIME_LAYOUT_INVENTORY !== '1') assert.deepEqual({ ...measured, errors, inlineMarkup: markup }, { geometry:[],axe:[],errors:[],inlineMarkup:0 });
    } finally { await page.close(); }
  });
}
// Interaction checks use the same built fixture: opening UI must not create new authority.
layoutTest('admin-web', 'mobile navigation, sheet focus, Escape, and responsive resize', { skip: !!process.env.TAPTIME_LAYOUT_SOURCE }, async () => {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(5000);
  try {
    for (const [variant, path] of [
      ['overview','/uebersicht'], ['five-areas','/uebersicht'],
      ['employee-calendar','/meine-zeiten?monat=2026-09'], ['manager','/beschaeftigte'],
    ]) {
      await page.goto('about:blank');
      await page.goto(webs['admin-web'].origin+path+'#'+variant);
      const nav = page.locator('.mobile-navigation');
      await nav.waitFor();
      const expectedLinks = await page.locator('.sidebar nav a').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('href')).sort());
      const directLinks = await nav.getByRole('link').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('href')));
      assert.equal(new Set(directLinks).size,directLinks.length);
      const more = page.getByRole('button',{name:'Mehr',exact:true});
      await more.click();
      const sheet = page.getByRole('dialog',{name:'Mehr',exact:true});
      await sheet.waitFor();
      const remainingLinks = await sheet.getByRole('link').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('href')));
      assert.deepEqual([...directLinks,...remainingLinks].sort(),expectedLinks);
      assert.equal(await sheet.getByRole('button',{name:'Abmelden',exact:true}).isVisible(),true);
      assert.match(await page.locator('.workspace-footer').innerText(),/Deutsche Ortszeit/);
      await page.keyboard.press('Shift+Tab');
      assert.equal(await sheet.evaluate(el=>el.contains(document.activeElement)),true);
      await page.keyboard.press('Escape');
      assert.equal(await sheet.count(),0);
      assert.equal(await more.evaluate(el=>el===document.activeElement),true,`${variant}: focus after Escape = ${await page.evaluate(()=>document.activeElement?.outerHTML)}`);
    }
    await page.goto(webs['admin-web'].origin+'/beschaeftigte#employees');
    await page.getByRole('button',{name:'+ Mitarbeiter einladen',exact:true}).click();
    const invitation = page.getByRole('dialog');
    await page.getByLabel('Name',{exact:true}).fill('Unverändert Beispiel');
    await page.setViewportSize({width:1440,height:900});
    assert.equal(await page.getByLabel('Name',{exact:true}).inputValue(),'Unverändert Beispiel');
    await page.setViewportSize({width:390,height:400});
    assert.deepEqual((await measure(page)).geometry,[]);
    await page.keyboard.press('Escape');
    assert.equal(await invitation.count(),0);
    // Closing replaces the dialog with its trigger; focus returns on the next animation frame.
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '+ Mitarbeiter einladen');
    assert.equal(await page.getByRole('button',{name:'+ Mitarbeiter einladen',exact:true}).evaluate(el=>el===document.activeElement),true);
  } finally {await page.close();}
});

for(const width of [320,360,390,1440]) layoutTest('admin-web', `T113 time form visibility and keyboard ${width}`,async()=>{
 const page=await browser.newPage({viewport:{width,height:900}});
 page.setDefaultTimeout(5000);
 try{
  await page.clock.setFixedTime(new Date('2026-09-23T12:00:00Z'));
  await page.addInitScript(()=>{window.layoutScenario='time-add';});
  await page.goto(webs['admin-web'].origin+'/beschaeftigte/70000000-0000-4000-8000-000000000001?monat=2026-09');
  await page.getByRole('button',{name:'Zeit hinzufügen',exact:true}).click();
  const form=page.getByRole('form',{name:'Zeit hinzufügen',exact:true});
  const heading=form.getByRole('heading',{name:'Zeit hinzufügen',exact:true});
  const top=await heading.boundingBox();assert.ok(top && top.y>=0 && top.y+top.height<=900,JSON.stringify(top));
  if(width===1440){
   const save=await form.getByRole('button',{name:'Speichern',exact:true}).boundingBox();assert.ok(save && save.y+save.height<=900,JSON.stringify(save));
   const boxes=await Promise.all(['Datum','Von, Stunden','Bis, Stunden'].map(label=>form.getByLabel(label,{exact:true}).boundingBox()));
   assert.ok(boxes.every(box=>box && Math.abs(box.y-boxes[0].y)<1));
  }
  assert.equal(await form.locator('input[type="datetime-local"]').count(),0);
  for(const [from,to] of [['Suchen','Datum'],['Datum','Von, Stunden'],['Von, Stunden','Von, Minuten'],['Von, Minuten','Bis, Stunden'],['Bis, Stunden','Bis, Minuten'],['Bis, Minuten','Grund (freiwillig)']]){
   await form.getByLabel(from,{exact:true}).press('Enter');
   assert.equal(await form.getByLabel(to,{exact:true}).evaluate(el=>el===document.activeElement),true,`${from} → ${to}`);
  }
  const hours=form.getByRole('spinbutton',{name:'Von, Stunden'});
  const minutes=form.getByRole('spinbutton',{name:'Von, Minuten'});
  await hours.click();
  await page.keyboard.type('0730');
  assert.equal(await hours.inputValue(),'07');
  assert.equal(await minutes.inputValue(),'30');
  assert.equal(await minutes.evaluate(el=>el===document.activeElement),true);
  await minutes.press('ArrowDown');
  assert.equal(await minutes.inputValue(),'29');
  const wheel=form.locator('.clock-wheel.minute').first();
  await wheel.hover();
  await page.mouse.wheel(0,100);
  await page.waitForFunction(()=>document.querySelector('.clock-input .minute').value==='30');
  assert.equal(await wheel.locator('span').nth(1).textContent(),'30');
  const bounds=await wheel.boundingBox();
  assert.ok(bounds);
  await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
  await page.mouse.down();
  await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/6);
  await page.mouse.up();
  assert.equal(await minutes.inputValue(),'31');
  await wheel.locator('span').first().click();
  assert.equal(await minutes.inputValue(),'30');
  await hours.focus();
  for(const field of [minutes,form.getByLabel('Bis, Stunden'),form.getByLabel('Bis, Minuten'),form.getByLabel('Grund (freiwillig)')]){
   await page.keyboard.press('Tab');
   assert.equal(await field.evaluate(el=>el===document.activeElement),true);
  }
  const {geometry,axe}=await measure(page);
  assert.deepEqual(geometry,[]);assert.deepEqual(axe,[]);
  await form.getByLabel('Grund (freiwillig)',{exact:false}).fill('Erste Zeile');
  await form.getByLabel('Grund (freiwillig)',{exact:false}).press('End');
  await form.getByLabel('Grund (freiwillig)',{exact:false}).press('Enter');
  assert.match(await form.getByLabel('Grund (freiwillig)',{exact:false}).inputValue(),/\n/);
  if(artifacts){mkdirSync(artifacts,{recursive:true});await page.screenshot({path:join(artifacts,`t113-time-add-${width}.png`)});}
 }finally{await page.close();}
});

for(const width of [390,1440])layoutTest('admin-web', `T116b manual start stays visible after scrolling at ${width}px`,async()=>{
 const page=await browser.newPage({viewport:{width,height:900}});
 try {
  await page.goto(webs['admin-web'].origin+'/manuell#manual');
  const start=page.getByRole('button',{name:/Zeit starten/});await start.waitFor();
  const sticky=await start.evaluate(node=>{for(let el=node;el;el=el.parentElement)if(getComputedStyle(el).position==='sticky')return true;return false;});
  assert.equal(sticky,true);
  await page.evaluate(()=>{document.documentElement.style.fontSize='200%';window.scrollTo(0,document.body.scrollHeight);});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
  const bounds=await start.boundingBox();assert.ok(bounds&&bounds.height>0&&bounds.y>=0);
  const nav=page.locator('.mobile-navigation');
  const navBounds=await nav.isVisible()?await nav.boundingBox():null;
  assert.ok(bounds.y+bounds.height<=(navBounds?.y??900));
 }finally{await page.close();}
});

// Runs synchronously after all registrations, before builds or Chrome startup.

layoutTest('admin-web', 'T148a requires a keyboard-accessible choice on a narrow manual start', {skip:!!process.env.TAPTIME_LAYOUT_SOURCE},async()=>{
  const page=await browser.newPage({viewport:{width:360,height:900}});
  try {
    await page.goto(webs['admin-web'].origin+'/manuell#t148a');
    const field=page.getByRole('combobox',{name:'Online / vor Ort'});
    await field.waitFor();
    assert.equal(await field.inputValue(),'');
    assert.equal(await field.evaluate(select=>select.validity.valueMissing),true);
    await field.focus();
    await page.keyboard.press('o');
    assert.equal(await field.inputValue(),'online');
    assert.equal(await field.evaluate(select=>select.checkValidity()),true);
    await page.keyboard.press('Tab');
    assert.equal(await field.evaluate(select=>document.activeElement!==select),true);
    const {geometry,axe}=await measure(page);
    assert.deepEqual(geometry,[]);assert.deepEqual(axe,[]);
  } finally {await page.close();}
});

layoutTest('admin-web', 'login and workspace open each legal page in a separate browser tab', async () => {
  const context = await browser.newContext();
  try {
    await context.route('https://taptura.de/**', route => route.fulfill({ contentType: 'text/html', body: 'Testseite' }));
    const page = await context.newPage();
    for (const [view, scope] of [['/#login', 'main'], ['/#ready', 'footer']]) {
      await page.goto(webs['admin-web'].origin + view);
      // The fixture picks its state at startup, also when only the hash changes.
      await page.reload();
      for (const [name, path] of [['Impressum', '/impressum'], ['Datenschutzerklärung', '/datenschutz']]) {
        const [opened] = await Promise.all([
          context.waitForEvent('page'),
          page.locator(scope).getByRole('link', { name, exact: true }).click(),
        ]);
        await opened.waitForURL('https://taptura.de' + path);
        await opened.close();
      }
    }
  } finally { await context.close(); }
});

shard.assertNotEmpty();
