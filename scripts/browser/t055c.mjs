import assert from 'node:assert/strict';
import { measure } from './harness.mjs';
export async function verifyT055c(browser,web) {
  for(const width of [390,1440])for(const theme of ['light','dark']) {
    const page=await browser.newPage({viewport:{width,height:900},colorScheme:theme});
    try {
      await page.goto(`${web.origin}/pruefungen#t055c`);
      await page.getByText('Arbeitszeit erfasst',{exact:true}).waitFor();
      await page.getByText(/laut Gerät: war bestätigt/).waitFor();
      await page.getByText(/Laut Server bestand zur Erfassungszeit/).waitFor();
      for(const name of ['Keine Änderung','Zeit ändern','Zeit nachtragen','Vollständigkeit unbestätigt']) {
        const trigger=page.getByRole('button',{name,exact:true});await trigger.focus();await page.keyboard.press('Enter');
        assert.equal(await page.getByRole('textbox',{name:'Begründung',exact:true}).evaluate(el=>el===document.activeElement),true);
        if(name==='Zeit nachtragen') {
          assert.equal(await page.getByLabel('Datum',{exact:true}).inputValue(),'2026-07-20');
          // Capture supplies one timestamp; an end is never guessed.
          for (const name of ['Bis, Stunden','Bis, Minuten']) {
            assert.equal(await page.getByRole('spinbutton',{name}).inputValue(),'');
          }
        }
        const measured=await measure(page);assert.deepEqual(measured.geometry,[]);assert.deepEqual(measured.axe,[]);
        if(name==='Keine Änderung'||name==='Vollständigkeit unbestätigt'){
          await page.getByRole('textbox',{name:'Begründung',exact:true}).fill('Belegfolge mit der Person geprüft');
          await page.getByRole('button',{name:'Änderung prüfen',exact:true}).click();
          const dialog=page.getByRole('alertdialog');await dialog.waitFor();
          assert.equal(await dialog.getByRole('button',{name:'Abbrechen',exact:true}).evaluate(el=>el===document.activeElement),true);
          await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
          assert.equal(await page.getByRole('button',{name:'Änderung prüfen',exact:true}).evaluate(el=>el===document.activeElement),true);
        }
        await page.getByRole('button',{name:'Entscheidung schließen',exact:true}).click();
        assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
      }
      await page.goto('about:blank');
      await page.goto(`${web.origin}/pruefungen#t055c-closed`);
      await page.getByText('Vollständigkeit unbestätigt',{exact:true}).waitFor();
      assert.equal(await page.getByRole('button',{name:'Keine Änderung',exact:true}).count(),0);
      await page.getByText(/0 offene Fälle/).waitFor();
      const measured=await measure(page);assert.deepEqual(measured.geometry,[]);assert.deepEqual(measured.axe,[]);
      await page.goto('about:blank');
      await page.goto(`${web.origin}/#t055c-closed-page`);
      await page.getByText('Weitere Fälle vorhanden',{exact:true}).waitFor();
      assert.equal(await page.getByText('Keine offenen Fälle.',{exact:true}).count(),0);
      assert.ok((await page.locator('.nav-count').allTextContents()).includes('…'));
    } finally {await page.close();}
  }
}
