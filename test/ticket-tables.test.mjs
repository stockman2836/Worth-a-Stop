import test from 'node:test';
import assert from 'node:assert/strict';
import { visitorPublication, createOfficialVisitorReader } from '../src/official-visitor.mjs';
import { validOfficialVisitorInfo } from '../src/official-visitor-data.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { refreshSelectedStops } from '../src/stop-refresh.mjs';
import { recommendationRequest } from '../src/recommendation-request.mjs';

const website = 'https://museum.example/tickets', source = 'https://www.openstreetmap.org/node/31';
const document = html => ({ url: new URL(website), html: `<html lang="en">${html}</html>` });
const heading = '<h2>Admission tickets — winter 2030</h2>';
const header = '<tr><th>Visitor</th><th>Online (€)</th><th>At the door (€)</th></tr>';
const rows = '<tr><th>Adults (18+)</th><td>20</td><td>25</td></tr><tr><th>Children under 6*</th><td>Free</td><td>Free</td></tr><tr><th>Students with valid ID</th><td>12</td><td>15</td></tr>';
const markup = `${heading}<p>Valid 1 January–31 March 2030; temporary exhibitions cost extra.</p><table>${header}${rows}
  <tfoot><tr><td colspan="3">Ticket valid for one entry on the booked day.</td></tr></tfoot></table><p>* Children must be accompanied by an adult.</p><h2>Gift shop</h2><p>Souvenir prices €50</p>`;
const read = html => visitorPublication(document(html));
const snapshot = table => ({ source, website, state: 'checked', checkedAt: 1000, facts: [], ticketTables: [table] });

test('keeps complete visitor rows, currency headers, age and ID conditions, dates and adjacent/tfoot notes', () => {
  const data = read(markup), table = data.ticketTables[0];
  assert.equal(table.title, 'Admission tickets — winter 2030');assert.equal(table.language, 'en');assert.equal(table.url, website);
  assert.deepEqual(table.headers, ['Visitor', 'Online (€)', 'At the door (€)']);
  assert.deepEqual(table.rows, [['Adults (18+)', '20', '25'], ['Children under 6*', 'Free', 'Free'], ['Students with valid ID', '12', '15']]);
  assert.equal(table.notes.length, 3);assert(table.notes.some(note => note.includes('temporary exhibitions cost extra')));
  assert(table.notes.some(note => note.includes('booked day')));assert(table.notes.some(note => note.includes('accompanied')));
  assert.equal(data.facts.some(fact => fact.text.includes('Students')), false);
  assert.equal(validOfficialVisitorInfo(snapshot(table), source), true);
});

test('uses captions and explicit note links without inventing a currency or flattening different ticket options', () => {
  const data = read(`<table aria-describedby="validity"><caption>Admission tickets</caption>
    <thead><tr><th>Category</th><th>Permanent collection</th><th>Special exhibition</th></tr></thead>
    <tbody><tr><th>Adult<br>18+</th><td>CHF 20</td><td>CHF 35<sup><a href="#eligibility">1</a></sup></td></tr></tbody></table>
    <div id="validity">Valid until 31 December 2030.</div><div id="eligibility">Special exhibition includes the permanent collection.</div>`);
  assert.equal(data.ticketTables.length, 1);assert.equal(data.ticketTables[0].rows[0][0], 'Adult 18+');
  assert.equal(data.ticketTables[0].rows[0][2], 'CHF 35[1]');
  assert(data.ticketTables[0].notes.includes('Special exhibition includes the permanent collection.'));
  assert.equal(read(`${heading}<table><tr><th>Visitor</th><th>Price</th></tr><tr><td>Adults 18+</td><td>20</td></tr></table>`).ticketTables, undefined);
  const headerless = read('<h3>Single ticket</h3><p>Admission to the permanent collection only.</p><table><tr><td>Adults</td><td>25€</td></tr><tr><td>Reduced — eligibility criteria apply</td><td>2€</td></tr></table>');
  assert.deepEqual(headerless.ticketTables[0].headers, ['', '']);assert.equal(headerless.ticketTables[0].rows.length, 2);
  const wrapped = read('<h3>Single ticket</h3><div><div><p>Personal, non-transferable ticket. Mandatory reservation. Non-refundable.</p></div></div><table><tr><td>Adults</td><td>25€</td></tr></table>');
  assert(wrapped.ticketTables[0].notes[0].includes('Mandatory reservation. Non-refundable.'));
});

test('rejects ambiguous, unrelated and incomplete tables as a whole rather than dropping rows or footnotes', () => {
  for (const html of [
    `${heading}<table>${header}<tr><td rowspan="2">Adults</td><td>€20</td><td>€25</td></tr><tr><td>€10</td><td>€15</td></tr></table>`,
    `${heading}<table>${header}<tr><td>Adults</td><td colspan="2">€20</td></tr></table>`,
    `${heading}<table>${header}<tr><td>Adults*</td><td>€20</td><td>€25</td></tr></table>`,
    `${heading}<table aria-describedby="missing">${header}${rows}</table><p>* Adult supervision required.</p>`,
    `${heading}<table>${header}<tr><td>Adults</td><td><s>€20</s> €25</td><td>€30</td></tr></table>`,
    `<h2>Shop prices</h2><table>${header}<tr><td>Souvenir</td><td>€20</td><td>€25</td></tr></table>`,
    `${heading}<table>${header}${rows.repeat(9)}</table><p>* Adult supervision required.</p>`,
    `${heading}<table>${header}${rows}</table><p>* ${'Long booking condition. '.repeat(30)}</p>`,
  ]) assert.equal(read(html).ticketTables, undefined, html.slice(0, 120));
});

test('resolves nested merged headers without mixing visitor categories, sales channels or currencies', () => {
  const data = read(`${heading}<table><thead>
    <tr><th rowspan="3">Visitor</th><th colspan="4">Admission tickets — permanent collection</th></tr>
    <tr><th colspan="2">Weekdays</th><th colspan="2">Weekends</th></tr>
    <tr><th>Online (€)</th><th>At the door (€)</th><th>Online (CHF)</th><th>At the door (CHF)</th></tr></thead>
    <tbody><tr><th>Adults 18+</th><td>20</td><td>25</td><td>30</td><td>35</td></tr>
    <tr><th>Students with ID*</th><td>10</td><td>15</td><td>20</td><td>25</td></tr></tbody>
    <tfoot><tr><td colspan="5">One entry only.</td></tr></tfoot></table><p>* Valid student ID required.</p>`);
  const table = data.ticketTables[0];
  assert.deepEqual(table.headers, ['Visitor',
    'Admission tickets — permanent collection / Weekdays / Online (€)',
    'Admission tickets — permanent collection / Weekdays / At the door (€)',
    'Admission tickets — permanent collection / Weekends / Online (CHF)',
    'Admission tickets — permanent collection / Weekends / At the door (CHF)']);
  assert.deepEqual(table.rows, [['Adults 18+', '20', '25', '30', '35'], ['Students with ID*', '10', '15', '20', '25']]);
  assert.deepEqual(table.notes, ['* Valid student ID required.', 'One entry only.']);
  assert(validOfficialVisitorInfo(snapshot(table), source));
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  itineraryStore(31, storage).add('2030-06-10', itineraryStop({ name: 'Museum', url: source, officialInfo: snapshot(table) }, 'place'));
  assert.deepEqual(itineraryStore(31, storage).read('2030-06-10').stops[0].officialInfo.ticketTables[0], table);
});

test('supports implicit multi-row headings, repeated labels and footnotes without losing header conditions', () => {
  const table = read(`${heading}<table>
    <tr><th rowspan="2">Visitor</th><th colspan="2">Admission in EUR<sup>1</sup></th></tr>
    <tr><th>Online</th><th>Online</th></tr>${rows.replaceAll('*', '')}</table>
    <p>1 Booking fee applies to every ticket.</p>`).ticketTables[0];
  assert.deepEqual(table.headers, ['Visitor', 'Admission in EUR[1] / Online', 'Admission in EUR[1] / Online']);
  assert(table.notes[0].includes('Booking fee'));
});

test('rejects overlapping, incomplete, unbounded and cross-body merged headers as complete tables', () => {
  const body = '<tr><td>Adults</td><td>€20</td><td>€25</td></tr>';
  for (const header of [
    '<tr><th>Visitor</th><th rowspan="2">Online</th><th>Door</th></tr><tr><th colspan="2">Admission EUR</th><th>Door</th></tr>',
    '<tr><th rowspan="2">Visitor</th><th colspan="2">Admission EUR</th></tr><tr><th>Online</th></tr>',
    '<tr><th rowspan="3">Visitor</th><th colspan="2">Admission EUR</th></tr><tr><th>Online</th><th>Door</th></tr>',
    '<tr><th rowspan="0">Visitor</th><th colspan="2">Admission EUR</th></tr>',
    '<tr><th>Visitor</th><th colspan="0">Admission EUR</th></tr>',
    '<tr><th>Visitor</th><th colspan="7">Admission EUR</th></tr>',
    '<tr><th>Visitor</th><th colspan="2x">Admission EUR</th></tr>',
    '<tr><th scope="rowgroup" colspan="3">Admission EUR</th></tr>',
    '<tr><th>Visitor</th><td>Admission EUR</td><th>Door</th></tr>',
    Array.from({ length: 5 }, () => '<tr><th>Visitor</th><th>Admission EUR</th><th>Door</th></tr>').join(''),
    `<tr><th>Visitor</th><th>${'Admission EUR '.repeat(20)}</th><th>Door</th></tr>`,
  ]) assert.equal(read(`${heading}<table><thead>${header}</thead><tbody>${body}</tbody></table>`).ticketTables, undefined, header);
});

test('the bounded crawler and cache retain complete tables with original retrieval dates', async () => {
  let now = 1000, calls = 0;
  const reader = createOfficialVisitorReader({ now: () => now, readPage: async () => { calls++;return document(markup); } });
  const first = await reader(website);now = 2000;
  assert.deepEqual(await reader(website), first);assert.equal(calls, 1);assert.equal(first.checkedAt, 1000);
  assert.deepEqual(first.ticketTables[0].rows[1], ['Children under 6*', 'Free', 'Free']);
});

test('tables survive route storage, changes require review and invalid citations cannot enter saved data', async () => {
  const table = read(markup).ticketTables[0], original = snapshot(table);
  const old = { ...itineraryStop({ name: 'Museum', url: source, hours: '24/7', latitude: 0, longitude: 0, officialInfo: original }, 'place'), duration: 30 };
  const changed = { ...table, rows: table.rows.map((row, index) => index ? row : ['Adults (18+)', '22', '27']) };
  const result = await refreshSelectedStops([old], 'UTC', { fetchResponse: async () => Response.json({ checks: [{ key: '0', url: source, state: 'checked', checkedAt: 2000,
    availability: 'available', hours: '24/7', officialInfo: { ...snapshot(changed), checkedAt: 2000 } }] }) });
  assert.equal(result.rows[0].changed, true);assert.equal(old.officialInfo.ticketTables[0].rows[0][1], '20');
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const store = itineraryStore(89112, storage);store.add('2030-06-10', old);store.refresh('2030-06-10', result.stops, [old]);
  const restored = itineraryStore(89112, storage).read('2030-06-10').stops[0];
  assert.deepEqual(restored.officialInfo.ticketTables[0].rows[0], ['Adults (18+)', '22', '27']);
  assert.deepEqual(restored.officialInfo.ticketTables[0].notes, table.notes);
  for (const invalid of [{ ...table, url: 'https://reseller.example/tickets' }, { ...table, rows: [['Adults', '€20']] }, { ...table, notes: ['x'.repeat(401)] }])
    assert.equal(validOfficialVisitorInfo(snapshot(invalid), source), false);
});

test('large published tables stay out of bounded model requests and cannot become one universal ticket price', () => {
  const request = recommendationRequest({ id: 1, name: 'Town', timezone: 'UTC', latitude: 0, longitude: 0 },
    { day: '2030-06-10', startTime: '09:00', endTime: '17:00', origin: null },
    { places: [{ name: 'Museum', url: source, hours: '24/7', latitude: 0, longitude: 0, officialInfo: snapshot(read(markup).ticketTables[0]) }], events: [] },
    { language: 'en', pace: 'balanced', interests: [] });
  assert.equal(request.places[0].officialInfo.ticketTables, undefined);assert.equal(request.places[0].price, undefined);
});
