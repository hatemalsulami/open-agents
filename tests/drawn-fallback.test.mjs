// A data source keeps a second way: the same list as its page draws it. How
// drawn rows are matched to the data's items, what is mapped and what is left
// out, what is learned on a healthy run, and what a reading then says.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawnFor, formatList, formatRun, getAdapter, keepDrawn, likeness, listAdapters, matchCandidate, matchDrawn, readHealth, runAdapter, saveAdapter, sayFallback, suggestData, validateSpec } from '../dist/adapters/index.js';

const memoryStore = () => {
  const data = new Map();
  return { get: async (key) => structuredClone(data.get(key)), set: async (key, value) => void data.set(key, structuredClone(value)) };
};
const FIELDS = { id: 'id', number: 'reference_id', customer: 'customer.name', city: 'customer.city', total: 'total.amount', status: 'status.name', placed: 'created_at' };
/** Sixty orders as the site's data has them. */
const ORDERS = Array.from({ length: 60 }, (_, i) => ({
  id: String(900100 + i), number: String(1001 + i), customer: `Customer ${String.fromCharCode(65 + (i % 26))}${i}`, city: ['Riyadh', 'Jeddah', 'Abha'][i % 3],
  total: String(1210.5 + i), status: i % 4 ? 'New' : 'Paid', placed: `2026-12-${String(1 + (i % 28)).padStart(2, '0')}T10:00:00`,
}));
const column = (sel, value, more = {}) => ({ sel, values: ORDERS.slice(0, 15).map(value), ...more });
/** The fifteen of them the page draws, with fewer columns and its own way of writing. */
const drawnList = (parts, rows = 15) => ({ items: 'tr.order', rows, parts });
const PARTS = [
  column('td.ref', (o) => `#${o.number}`),
  column('td.who', (o) => o.customer),
  column('td.sum', (o) => `${Number(o.total).toLocaleString('en', { minimumFractionDigits: 2 })} SAR`),
  column('td.state', (o) => o.status),
  column('td.act', () => 'View'),
];
const MENU = { items: 'li.menu', rows: 6, parts: [{ sel: 'a', values: ['Home', 'Orders', 'Products', 'Paid', 'New', 'Riyadh'] }] };
const spec = (over = {}) => ({
  id: 'shop.orders', version: 1, title: 'Orders', site: 'shop.example', kind: 'read', source: { url: 'https://shop.example/orders' },
  data: { match: '/api/orders', items: 'data', fields: FIELDS }, contract: { minItems: 3, fields: { number: { type: 'string' } } }, ...over,
});
const made = (over) => { const checked = validateSpec(spec(over)); assert.equal(checked.ok, true, checked.errors?.join()); return checked.spec; };

test('drawn: the same thing written another way is the same thing; near things are not', () => {
  for (const [shown, held] of [['#1001', '1001'], ['1,210.50 SAR', '1210.5'], ['١٬٢١٠٫٥٠ ر.س', '1210.5'], ['new', 'New'], ['20 Dec 2026', '2026-12-20T10:00:00'], ['20/12/2026', '2026-12-20'], ['https://shop.example/o/5', '/o/5'], ['A very long product na…', 'A very long product name'], ['-5 SAR', '-5']]) {
    assert.equal(likeness(shown, held), 1, `${shown} = ${held}`);
  }
  assert.equal(likeness('New', 'New'), 2);
  for (const [shown, held] of [['1002', '1001'], ['ORD-1001', '-1001'], ['1,210 of 1,300', '1210'], ['1211 SAR', '1210.5'], ['Customer 1', 'Customer 10'], ['21 Dec 2026', '2026-12-20'], ['5 SAR', '-5'], ['', '1']]) {
    assert.equal(likeness(shown, held), 0, `${shown} ≠ ${held}`);
  }
});

test('drawn: the list that shows the items is found among others, and each column gets its field', () => {
  const match = matchDrawn([MENU, drawnList(PARTS)], ORDERS, FIELDS);
  assert.deepEqual(match.drawn, { items: 'tr.order', limit: 200, fields: { number: { sel: 'td.ref' }, customer: { sel: 'td.who' }, total: { sel: 'td.sum' }, status: { sel: 'td.state' } } });
  assert.deepEqual([match.rows, match.paired, match.absent, match.unclear], [15, 15, ['id', 'city', 'placed'], []]);
});

test('drawn: a header row or an advert among the rows does no harm; rows in another order are still paired', () => {
  const parts = PARTS.map((part) => ({ ...part, values: [null, ...[...part.values].reverse()] }));
  const match = matchDrawn([drawnList(parts, 16)], ORDERS, FIELDS);
  assert.equal(match.paired, 15);
  assert.equal(match.drawn.fields.total.sel, 'td.sum');
});

test('drawn: another list, or one with nothing that tells its rows apart, is not taken for it', () => {
  assert.equal(matchDrawn([MENU], ORDERS, FIELDS), undefined);
  assert.equal(matchDrawn([drawnList([PARTS[3]])], ORDERS, FIELDS), undefined);
  const others = PARTS.map((part) => ({ ...part, values: part.values.map((value) => `${value}x`) }));
  assert.equal(matchDrawn([drawnList(others)], ORDERS, FIELDS), undefined);
  assert.equal(matchDrawn([], ORDERS, FIELDS), undefined);
  // Rows numbered 1 to 15, beside data that has a small number of its own.
  assert.equal(matchDrawn([drawnList([column('td.n', (_, i) => String(i + 1)), PARTS[3]])], ORDERS.map((o, i) => ({ ...o, place: String(i + 1) })), { ...FIELDS, place: 'place' }), undefined);
});

test('drawn: two fields that read the same today are not guessed between, unless the part is named after one', () => {
  const items = ORDERS.map((order) => ({ ...order, subtotal: order.total }));
  const paths = { ...FIELDS, subtotal: 'subtotal.amount' };
  const blind = matchDrawn([drawnList(PARTS)], items, paths);
  assert.deepEqual(blind.unclear.sort(), ['subtotal', 'total']);
  assert.ok(!('total' in blind.drawn.fields) && !('subtotal' in blind.drawn.fields));
  const headed = PARTS.map((part) => (part.sel === 'td.sum' ? { ...part, heading: 'Total' } : part));
  const told = matchDrawn([drawnList(headed)], items, paths);
  assert.equal(told.drawn.fields.total.sel, 'td.sum');
  assert.deepEqual(told.unclear, ['subtotal']);
  // "status" and "status.name" are one thing, so both may be read from one part.
  const both = matchDrawn([drawnList(PARTS)], ORDERS.map((order) => ({ ...order, state: order.status })), { ...FIELDS, state: 'status' });
  assert.deepEqual([both.drawn.fields.state, both.drawn.fields.status], [{ sel: 'td.state' }, { sel: 'td.state' }]);
});

test('drawn: a lone number or yes/no that is the same in every row proves nothing; a word does', () => {
  const items = ORDERS.map((order) => ({ ...order, count: '1', paid: 'true', currency: 'SAR' }));
  const parts = [...PARTS, column('.n', () => '1'), column('.p', () => 'true'), column('.c', () => 'SAR')];
  const { drawn } = matchDrawn([drawnList(parts)], items, { ...FIELDS, count: 'count', paid: 'paid', currency: 'currency' });
  assert.ok(!('count' in drawn.fields) && !('paid' in drawn.fields));
  assert.deepEqual(drawn.fields.currency, { sel: '.c' });
});

test('drawn: a value as the data writes it is preferred to a dressed one', () => {
  const { drawn } = matchDrawn([drawnList([...PARTS, column('td.sum', (o) => o.total, { attr: 'data-value' })])], ORDERS, FIELDS);
  assert.deepEqual(drawn.fields.total, { sel: 'td.sum', attr: 'data-value' });
});

test('drawn: a candidate from the page\'s answers is matched, and the spec it makes passes the check', () => {
  const body = JSON.stringify({ data: ORDERS.map((o) => ({ id: Number(o.id), reference_id: Number(o.number), customer: { name: o.customer, city: o.city }, total: { amount: Number(o.total) }, status: { name: o.status } })) });
  const seen = [{ url: 'https://shop.example/api/orders', body }];
  const [candidate] = suggestData(seen);
  const match = matchCandidate(candidate, seen, [MENU, drawnList(PARTS)]);
  assert.deepEqual(Object.keys(match.drawn.fields).sort(), ['customer', 'customer_name', 'reference_id', 'status', 'status_name', 'total', 'total_amount']);
  const saved = validateSpec(spec({ data: { match: candidate.match, items: candidate.items, fields: candidate.fields }, drawn: match.drawn, contract: { minItems: 3, fields: { reference_id: { type: 'string' } } } }));
  assert.equal(saved.ok, true, saved.errors?.join());
  assert.equal(matchCandidate(candidate, seen, [MENU]), undefined);
});

test('drawn: what is learned must meet the contract; a field written another way is dropped when it may be', () => {
  const lists = [drawnList(PARTS)];
  assert.deepEqual(Object.keys(drawnFor(made(), lists, ORDERS).drawn.fields), ['number', 'customer', 'total', 'status']);
  assert.deepEqual(drawnFor(made({ contract: { minItems: 3, fields: { id: { type: 'string' } } } }), lists, ORDERS), { missing: ['id'] });
  const strict = { number: { type: 'string' }, total: { type: 'string', required: false, pattern: '^[\\d.]+$' } };
  assert.deepEqual(Object.keys(drawnFor(made({ contract: { minItems: 3, fields: strict } }), lists, ORDERS).drawn.fields), ['number', 'customer', 'status']);
  assert.deepEqual(drawnFor(made(), [MENU], ORDERS), { missing: [] });
});

const page = (items, over = {}) => ({ url: 'https://shop.example/orders', ready: true, itemCount: items.length, items, ...over });
/** A browser that shows these lists beside its data, and counts how often it was asked for them. */
const browser = (lists, state = { looks: 0, moved: false }) => ({
  state,
  extract: async (_source, extract, options) => {
    if (!options.data) return page(ORDERS.slice(0, 15).map((o, row) => Object.fromEntries(Object.entries(extract.fields).map(([name, field]) => [name, PARTS.find((part) => part.sel === field.sel).values[row]]))));
    if (state.moved) return page([], { ready: false });
    if (options.onDrawn) { state.looks += 1; options.onDrawn(lists, ORDERS); }
    return page(ORDERS);
  },
});

test('drawn: an old source learns it on a good run, once, with its version and its health untouched', async () => {
  const store = memoryStore();
  await saveAdapter(store, spec({ contract: { minItems: 30, fields: { number: { type: 'string' } } } }));
  const chrome = browser([MENU, drawnList(PARTS)]);
  const run = async () => runAdapter(await getAdapter(store, 'shop.orders'), chrome, { store });
  assert.match(formatList(await listAdapters(store), {}), /no fallback yet/);
  assert.equal((await run()).items.length, 60);
  const learned = await getAdapter(store, 'shop.orders');
  assert.deepEqual([learned.version, Object.keys(learned.drawn.fields)], [1, ['number', 'customer', 'total', 'status']]);
  await run();
  assert.equal(chrome.state.looks, 1);
  assert.equal((await readHealth(store))['shop.orders'].shape.runs, 2);
  assert.match(formatList(await listAdapters(store), await readHealth(store)), /working.*fallback: the drawn page \(number, customer, total, status\)/);
  assert.match(sayFallback(learned, undefined), /fallback: the drawn page/);
  assert.ok(!JSON.stringify(await readHealth(store)).includes('Customer'), 'no value is kept');

  // The data moves. A page that draws fifteen is not held to the thirty the data had to bring.
  chrome.state.moved = true;
  assert.equal((await run()).ok, false);
  const result = await run();
  assert.deepEqual([result.ok, result.fromPage, result.items.length, result.absent], [true, true, 15, ['id', 'city', 'placed']]);
  assert.deepEqual(result.items[0], { number: '#1001', customer: 'Customer A0', total: '1,210.50 SAR', status: 'Paid' });
  assert.match(result.problem, /showing the 15 the page draws; the full list needs a repair/);
  assert.match(formatRun(result), /Not on the page, so not in these items: id, city, placed/);
  const health = (await readHealth(store))['shop.orders'];
  assert.deepEqual([health.readsPage, health.pageItems, Boolean(health.staleSince)], [true, 15, true]);
  chrome.state.moved = false;
  assert.equal((await run()).problem, undefined);
  assert.equal((await readHealth(store))['shop.orders'].pageItems, undefined);
});

test('drawn: a page that does not show it is looked at once per version, and the reason is said', async () => {
  const store = memoryStore();
  await saveAdapter(store, spec({ contract: { minItems: 3, fields: { id: { type: 'string' } } } }));
  const chrome = browser([drawnList(PARTS)]);
  const run = async () => runAdapter(await getAdapter(store, 'shop.orders'), chrome, { store });
  await run(); await run(); await run();
  assert.equal(chrome.state.looks, 1);
  assert.equal((await getAdapter(store, 'shop.orders')).drawn, undefined);
  assert.match(formatList(await listAdapters(store), await readHealth(store)), /no fallback: its page does not show "id", which the contract requires/);
  await saveAdapter(store, spec());
  await run();
  assert.equal(chrome.state.looks, 2, 'a new version is looked at again');
  assert.ok((await getAdapter(store, 'shop.orders')).drawn);
});

test('drawn: nothing is learned from a bad run, for another version, or over a reading already there', async () => {
  const store = memoryStore();
  await saveAdapter(store, spec({ contract: { minItems: 61, fields: { number: { type: 'string' } } } }));
  const chrome = browser([drawnList(PARTS)]);
  await runAdapter(await getAdapter(store, 'shop.orders'), chrome, { store });
  assert.equal((await getAdapter(store, 'shop.orders')).drawn, undefined);
  const drawn = { items: 'tr', fields: { number: { sel: 'td' } } };
  assert.equal(await keepDrawn(store, 'shop.orders', 7, drawn), false);
  assert.equal(await keepDrawn(store, 'shop.orders', 1, { items: 'tr', fields: { other: {} } }), false, 'the usual check still applies');
  assert.equal(await keepDrawn(store, 'shop.orders', 1, drawn), true);
  assert.equal(await keepDrawn(store, 'shop.orders', 1, { ...drawn, items: 'li' }), false);
  assert.equal((await getAdapter(store, 'shop.orders')).drawn.items, 'tr');
  assert.equal(formatList([{ id: 'a.b', title: 'A', site: 'a.b', version: 1, origin: 'user', fields: ['x'], reads: 'page' }], {}).includes('fallback'), false);
});
