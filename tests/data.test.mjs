// Sources that read a site's own data instead of the drawn page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { asText, mapItems, pathGet, runAdapter, suggestData, validateSpec } from '../dist/adapters/index.js';

const orders = (page = 1) => ({
  status: 200,
  data: Array.from({ length: 15 }, (_, i) => ({
    id: 274275000 + (page - 1) * 15 + i,
    reference_id: 1000 + (page - 1) * 15 + i,
    status: { id: 1, name: 'New' },
    total: { amount: 120.5 + i, currency: 'SAR' },
    customer: { name: `Customer ${i}`, city: 'Riyadh', mobile: null },
    payment_method: 'mada',
    items: [{ name: 'Shirt' }],
    created_at: '2026-12-20 10:00:00',
  })),
  pagination: { page, total: 60 },
});

const spec = (over = {}) => ({
  id: 'shop.orders',
  version: 1,
  title: 'Orders',
  site: 'shop.example',
  kind: 'read',
  source: { url: 'https://shop.example/orders' },
  data: { match: '/api/orders(\\?|$)', items: 'data', fields: { number: 'reference_id', customer: 'customer.name', total: 'total.amount', status: 'status' } },
  contract: { minItems: 3, fields: { number: { type: 'string' } } },
  ...over,
});

test('data: paths and values read as text', () => {
  const answer = orders();
  assert.equal(pathGet(answer, 'data.2.customer.name'), 'Customer 2');
  assert.equal(pathGet(answer, 'nope.deeper'), undefined);
  assert.equal(asText({ id: 1, name: 'New' }), 'New');
  assert.equal(asText(120.5), '120.5');
  assert.equal(asText(null), null);
  assert.equal(asText([1, 2]), null);
  const items = mapItems(answer, spec().data);
  assert.equal(items.length, 15);
  assert.deepEqual(items[0], { number: '1000', customer: 'Customer 0', total: '120.5', status: 'New' });
  assert.deepEqual(mapItems({ data: 'not a list' }, spec().data), []);
});

test('data: the lists in what a page loaded are offered, richest first, with a way back to them', () => {
  const seen = [
    { url: 'https://api.shop.example/v2/me', body: JSON.stringify({ name: 'Me', roles: ['a', 'b'] }) },
    { url: 'https://api.shop.example/v2/menu', body: JSON.stringify([{ a: 1, b: 2 }, { a: 1, b: 2 }, { a: 1, b: 2 }]) },
    { url: 'https://api.shop.example/v2/orders?page=1&per_page=15', body: JSON.stringify(orders()) },
    { url: 'https://api.shop.example/v2/broken', body: '<html>' },
  ];
  const found = suggestData(seen);
  assert.equal(found[0].items, 'data');
  assert.equal(found[0].count, 15);
  assert.equal(found[0].pageParam, 'page');
  assert.equal(new RegExp(found[0].match).test('https://api.shop.example/v2/orders?page=3'), true);
  assert.equal(new RegExp(found[0].match).test('https://api.shop.example/v2/orders/274275130'), false);
  assert.equal(found[0].fields.customer_name, 'customer.name');
  assert.equal(found[0].fields.total_amount, 'total.amount');
  assert.equal(found[0].sample.status, 'New');
  assert.equal(found.some((c) => c.url.endsWith('/menu')), true);
  assert.equal(found.some((c) => c.url.endsWith('/me')), false);
  assert.deepEqual(suggestData([{ url: 'x', body: 'nope' }]), []);
});

test('data: the spec is checked, and needs no selectors', () => {
  const good = validateSpec(spec());
  assert.equal(good.ok, true, JSON.stringify(good));
  assert.deepEqual(Object.keys(good.spec.extract.fields), ['number', 'customer', 'total', 'status']);
  assert.equal(validateSpec(spec({ data: { ...spec().data, more: { param: 'page', pages: 4 } } })).ok, true);
  for (const data of [
    { ...spec().data, match: '(' },
    { ...spec().data, items: 'data[0]' },
    { ...spec().data, fields: {} },
    { ...spec().data, fields: { 'bad name': 'x' } },
    { ...spec().data, fields: { ok: 'a..b' } },
    { ...spec().data, more: { param: 'page', pages: 50 } },
    { ...spec().data, more: { param: 'page; drop', pages: 3 } },
  ]) {
    assert.equal(validateSpec(spec({ data })).ok, false, JSON.stringify(data));
  }
  // A contract may only name fields the data gives.
  assert.equal(validateSpec(spec({ contract: { minItems: 1, fields: { missing: { type: 'string' } } } })).ok, false);
});

test('data: a run hands the data rules to the browser and checks the result like any source', async () => {
  const good = validateSpec(spec()).spec;
  const calls = [];
  const driver = {
    extract: async (source, extract, options) => {
      calls.push(options);
      return { ready: true, url: source.url, itemCount: 15, items: mapItems(orders(), options.data) };
    },
  };
  const result = await runAdapter(good, driver);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.items.length, 15);
  assert.equal(result.items[3].customer, 'Customer 3');
  assert.deepEqual(calls[0].data.fields, good.data.fields);

  const empty = await runAdapter(good, { extract: async (source) => ({ ready: false, url: source.url, itemCount: 0, items: [] }) });
  assert.equal(empty.ok, false);
  assert.match(empty.violations[0], /never loaded data/);
});
