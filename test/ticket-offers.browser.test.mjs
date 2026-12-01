import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { browserHarness } from '../test-support/browser.mjs';
import { createStopRefresh } from '../src/stop-refresh-source.mjs';

test('venue-bound external tickets without page metadata render RU/EN prices, qualifications and source-only stock safely',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const source = 'https://www.openstreetmap.org/node/31', website = 'https://gallery.example/';
    const data = { '@context': 'https://schema.org', '@graph': [
      { '@id': '#museum', '@type': ['Museum', 'Organization'], name: 'Gallery', url: website, sameAs: 'https://www.wikidata.org/wiki/Q31' },
      { '@id': website + 'tickets', '@type': 'ItemPage', about: { '@id': '#museum' }, mainEntity: { '@id': '#adultTicket' } },
      { '@id': '#adultTicket', '@type': 'Product', name: 'Gallery admission ticket', offers: { '@id': '#adult' }, url: website + 'tickets#adult',
        description: 'Adults aged 18+. Special exhibitions cost extra. <img src=x onerror="window.injected=true">' },
      { '@id': '#adult', '@type': 'Offer', itemOffered: { '@id': '#adultTicket' }, name: 'Adult', price: '20.00', priceCurrency: 'EUR', validFrom: '2030-01-01', validThrough: '2030-03-31',
        valueAddedTaxIncluded: false, availability: { '@id': 'https://schema.org/SoldOut' } },
      { '@id': '#childTicket', '@type': 'Service', name: 'Child admission ticket', serviceType: 'Admission to the permanent collection', provider: { '@id': '#museum' },
        offers: { '@id': '#child' }, category: 'Children under 6 with an adult', url: website + 'tickets#child' },
      { '@id': '#child', '@type': 'Offer', itemOffered: { '@id': '#childTicket' }, price: 0, priceCurrency: 'EUR' },
    ] };
    const provider = 'https://tickets.example/gallery';
    const operatorData = structuredClone(data);
    operatorData['@graph'] = operatorData['@graph'].filter(node => ['#museum', '#adultTicket', '#adult'].includes(node['@id']));
    operatorData['@graph'].find(node => node['@id'] === '#museum').offers = { '@id': '#adult' };
    operatorData['@graph'].find(node => node['@type'] === 'Product').url = provider;
    operatorData['@graph'].find(node => node['@type'] === 'Offer').url = provider + '#adult';
    data['@graph'] = data['@graph'].filter(node => ['#museum', '#childTicket', '#child'].includes(node['@id']));
    const server = createStopRefresh({ query: async () => [{ type: 'node', id: 31, tags: { name: 'Gallery', website, wikidata: 'Q31', opening_hours: '24/7' } }],
      readPage: async url => ({ url: new URL(url.origin === new URL(website).origin ? website : provider), html: '<html lang="en"><script type="application/ld+json">' +
        JSON.stringify(url.origin === new URL(website).origin ? data : operatorData) + '</script>' +
        (url.origin === new URL(website).origin ? '<a href="' + provider + '">Buy tickets</a>' : '') + '</html>' }) });
    const response = await server({ timeZone: 'UTC', items: [{ key: '0', type: 'osm', url: source }] });
    const info = response.checks[0].officialInfo;
    const { evaluate, call, errors } = await browserHarness(t);
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await evaluate(`(async()=>{
      const {renderPlaceKnowledge}=await import('/place-knowledge.mjs'),{itineraryStop}=await import('/itinerary.mjs');
      const stop=itineraryStop({name:'Gallery',url:${JSON.stringify(source)},officialInfo:${JSON.stringify(info)}},'place');
      const details=document.createElement('details');renderPlaceKnowledge(details,stop,'ru');details.open=true;
      const host=document.createElement('section');host.className='city-workspace';host.style.maxWidth='26rem';host.append(details);
      document.querySelector('#results').replaceChildren(host);document.body.classList.add('workspace-active');
      const check=(ok,message)=>{if(!ok)throw Error(message);};
      check(details.querySelectorAll('table').length===2,'Adult and child tickets must remain separate');
      check(details.textContent.includes('Gallery admission ticket — Adult')&&details.textContent.includes('Admission to the permanent collection'),'Product titles and Service scope must survive source parsing and rendering');
      check(details.textContent.includes('20.00 EUR')&&details.textContent.includes('0 EUR'),'Published amounts must retain exact currency and precision');
      check(details.textContent.includes('Распродано')&&details.textContent.includes('Налог включён (по публикации)'),'Published stock and VAT must have readable Russian labels');
      check(details.textContent.includes('2030-03-31')&&details.textContent.includes('Children under 6 with an adult'),'Dates and child eligibility must remain published data');
      check(details.querySelector('thead th').lang==='ru'&&details.querySelector('table').lang==='en','Generated field labels and source values need distinct language tags');
      check([...details.querySelectorAll('td')].find(cell=>cell.textContent==='Распродано').lang==='ru','Translated stock labels must have their actual spoken language');
      check(details.querySelector('a[href="https://tickets.example/gallery#adult"]'),'Offer-specific operator links must be retained');
      check(details.textContent.includes('Билетный сервис · tickets.example (EN)')&&details.querySelector('a[href="https://gallery.example/"]'),'External prices must identify the operator domain and venue referral provenance');
      check(!details.querySelector('img')&&!window.injected,'Schema descriptions must be rendered as text');
      check(!details.textContent.includes('не найдены поддерживаемые'),'Offer-only pages must not be labelled empty');
      renderPlaceKnowledge(details,stop,'en');
      check(details.textContent.includes('Ticket provider')&&details.textContent.includes('Linked from the venue website'),'External provenance labels should be bilingual');
      check(details.open&&details.textContent.includes('Sold out')&&details.textContent.includes('Tax included (as published)'),'English labels must work after switching language');
      check(details.textContent.includes('applicability')||details.textContent.includes('Applicability'),'Source dates must not imply applicability to the trip');
      details.scrollIntoView({block:'start'});
    })()`);
    await mkdir('.cache', { recursive: true });
    const screenshot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile('.cache/ticket-offers.png', Buffer.from(screenshot.data, 'base64'));
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate(`(()=>{const node=document.querySelector('.place-knowledge');return node.getBoundingClientRect().right<=innerWidth&&node.scrollWidth<=node.clientWidth;})()`), true);
    assert.deepEqual(errors, []);
  });
