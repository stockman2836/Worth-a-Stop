import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { browserHarness } from '../test-support/browser.mjs';
import { visitorPublication } from '../src/official-visitor.mjs';

test('published tables render accessible original categories and conditions in RU/EN, with safe text and contained narrow scrolling',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, call, errors } = await browserHarness(t);
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const document = { url: new URL('https://gallery.example/tickets'), html: `<html lang="en"><h2>Admission tickets — winter 2030</h2>
      <p>Valid 1 January–31 March 2030. Special exhibitions cost extra.</p><table><thead><tr><th rowspan="2">Visitor</th><th colspan="2">Admission tickets (€)</th></tr>
      <tr><th>Online</th><th>At the door</th></tr></thead>
      <tr><th>Adults (18+)</th><td>20</td><td>25</td></tr><tr><th>Children under 6*</th><td>Free</td><td>Free</td></tr>
      <tr><th>Students with valid ID</th><td>12</td><td>15</td></tr></table><p>* Adult supervision required. &lt;img src=x onerror="window.injected=true"&gt;</p></html>` };
    const table = visitorPublication(document).ticketTables[0];
    const localized = ['sk', 'cs'].map(language => {
      const amount = language === 'sk' ? '15 €' : '250 Kč';
      const publication = visitorPublication({ url: document.url, html: `<html lang="${language}"><h2>Vstupné</h2><table>
        <tr><th>Kate${language === 'sk' ? 'gória' : 'gorie'}</th><th>Cena</th></tr>
        <tr><td>${language === 'sk' ? 'Dospelí' : 'Dospělí'}</td><td>${amount}</td></tr><tr><td>Deti / Děti</td><td>zdarma</td></tr></table></html>` });
      return { language, amount, table: publication.ticketTables[0] };
    });
    const place = { name: 'Gallery', url: 'https://www.openstreetmap.org/node/31', officialInfo: {
      source: 'https://www.openstreetmap.org/node/31', website: document.url.href, state: 'checked', checkedAt: Date.now() - 1000, facts: [], ticketTables: [table],
    } };
    await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await evaluate(`(async()=>{
      const {renderPlaceKnowledge}=await import('/place-knowledge.mjs');
      const {itineraryStop}=await import('/itinerary.mjs');
      const stop=itineraryStop(${JSON.stringify(place)},'place');
      const element=document.createElement('details');renderPlaceKnowledge(element,stop,'ru');element.open=true;
      const host=document.createElement('section');host.className='city-workspace';host.style.maxWidth='26rem';host.append(element);
      document.querySelector('#results').replaceChildren(host);document.body.classList.add('workspace-active');
      const check=(ok,message)=>{if(!ok)throw Error(message);};
      check(element.querySelector('table caption').textContent===stop.officialInfo.ticketTables[0].title,'The published title must remain intact');
      check(element.querySelectorAll('thead th[scope=col]').length===3&&element.querySelectorAll('tbody th[scope=row]').length===3,'Headers must preserve category and price column relationships');
      check([...element.querySelectorAll('thead th')].map(cell=>cell.textContent).join('|')==='Visitor|Admission tickets (€) / Online|Admission tickets (€) / At the door','Every merged header level must remain attached to its price column');
      check(element.querySelector('tbody tr').textContent==='Adults (18+)2025','Adults must keep their two distinct published prices');
      check(element.textContent.includes('31 March 2030')&&element.textContent.includes('Special exhibitions cost extra')&&element.textContent.includes('Adult supervision'),'All source conditions must be displayed');
      check(element.querySelector('.ticket-publication').lang==='en'&&element.textContent.includes('Сайт из OSM (EN)'),'The source language must remain explicit in Russian');
      check(!element.textContent.includes('не найдены поддерживаемые'),'Table-only publications must not be described as empty');
      check(!element.querySelector('img')&&!window.injected,'Source text must never execute as markup');
      for(const fixture of ${JSON.stringify(localized)}) {
        const localized=structuredClone(stop);localized.officialInfo.ticketTables=[fixture.table];
        for(const uiLanguage of ['ru','en']) {
          renderPlaceKnowledge(element,localized,uiLanguage);
          check(element.querySelector('table').lang===fixture.language&&element.textContent.includes(fixture.amount)&&element.textContent.includes('zdarma'),'Czech/Slovak prices and conditional source values must survive both UI languages');
          check(element.textContent.includes('('+fixture.language.toUpperCase()+')'),'Original source language must stay visible');
        }
      }
      const headerless=structuredClone(stop);headerless.officialInfo.ticketTables[0].headers=['',''];
      headerless.officialInfo.ticketTables[0].rows=headerless.officialInfo.ticketTables[0].rows.map(row=>row.slice(0,2));
      renderPlaceKnowledge(element,headerless,'ru');
      check(element.querySelector('thead th').textContent==='Категория посетителей'&&element.querySelector('thead th').lang==='ru','Missing source labels need bilingual accessible UI headings');
      renderPlaceKnowledge(element,stop,'en');check(element.open&&element.textContent.includes('Website listed in OSM'),'Switching language must preserve the opened table');
      check(element.querySelector('a').href==='https://gallery.example/tickets','The exact source page must remain linked');
      element.scrollIntoView({block:'start'});
    })()`);
    await mkdir('.cache', { recursive: true });
    const screenshot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile('.cache/ticket-tables.png', Buffer.from(screenshot.data, 'base64'));
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate(`(()=>{const element=document.querySelector('.place-knowledge'),scroll=element.querySelector('.ticket-table-scroll');return element.getBoundingClientRect().right<=innerWidth&&element.scrollWidth<=element.clientWidth&&scroll.scrollWidth>=scroll.clientWidth;})()`), true);
    assert.deepEqual(errors, []);
  });
