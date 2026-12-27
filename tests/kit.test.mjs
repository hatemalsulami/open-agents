import assert from 'node:assert/strict';
import test from 'node:test';
import { BUILTIN_APPS, KIT_CSS, KIT_GUIDE, KIT_SOURCE, contrastOf, designFaults, labelStep, layColour, lookFaults, niceScale, readColour, readNumber, readableColour, sortRows } from '../dist/apps/index.js';

test('chart scale: round steps that hold every value', () => {
  assert.deepEqual(niceScale(0, 340, 4, true).ticks, [0, 100, 200, 300, 400]);
  assert.deepEqual(niceScale(900, 18200, 4, true).ticks, [0, 5000, 10000, 15000, 20000]);
  assert.deepEqual(niceScale(0, 0.3, 3, true).ticks, [0, 0.1, 0.2, 0.3], 'no 0.30000000000000004');
  for (const [low, high] of [[-35, 80], [97, 103], [1e-4, 7e-4], [-9, -2], [1, 1e9]]) {
    const scale = niceScale(low, high, 4, false);
    assert.ok(scale.min <= low && scale.max >= high, `${low}..${high}`);
    assert.ok(scale.ticks.length >= 2 && scale.ticks.length <= 7, `${scale.ticks}`);
  }
});

test('chart scale: bars start at zero, and flat or missing data still gives an axis', () => {
  assert.equal(niceScale(90, 100, 4, true).min, 0);
  assert.equal(niceScale(-20, -5, 4, true).max, 0);
  assert.ok(niceScale(90, 100, 4, false).min >= 80);
  for (const [low, high] of [[0, 0], [5, 5], [-5, -5], [Infinity, -Infinity], [NaN, NaN]]) {
    const scale = niceScale(low, high, 4, false);
    assert.ok(scale.max > scale.min && scale.ticks.every(Number.isFinite), `${low}..${high}`);
  }
});

test('chart labels: every one when they fit, fewer when they do not', () => {
  assert.equal(labelStep(7, 30, 600), 1);
  assert.equal(labelStep(30, 40, 300), 6);
  assert.equal(labelStep(3, 40, 0) >= 1, true);
});

test('numbers are read the way sites write them', () => {
  const cases = { '1,204': 1204, 'SAR 40.50': 40.5, '$1.2': 1.2, '12.9K': 12900, '-4%': -4, '−3': -3, '+12%': 12, '٣٫٥': 3.5, '١٬٢٠٤ ر.س': 1204, '1.2 مليون': 1200000, 'ر.س 12': 12 };
  for (const [text, value] of Object.entries(cases)) assert.equal(readNumber(text), value, text);
  for (const text of ['', '—', '2026-12-20', '14 of 20', 'Order 12', 'Riyadh', null, undefined, NaN]) assert.equal(readNumber(text), null, String(text));
});

test('table order: the column decides, empty cells are last both ways, equal rows keep their place', () => {
  const by = (list, dir, lang = 'en') => sortRows(list, (value) => value, dir, lang);
  assert.deepEqual(by(['98', '1,240', '12.9K', ''], 'asc'), ['98', '1,240', '12.9K', '']);
  assert.deepEqual(by(['98', '', '1,240', '—'], 'desc'), ['1,240', '98', '', '—']);
  assert.deepEqual(by(['Item 10', 'item 9', 'Apple'], 'asc'), ['Apple', 'item 9', 'Item 10']);
  assert.deepEqual(by(['3 Jan 2027', '20 Dec 2026', '1 Feb 2026'], 'asc'), ['1 Feb 2026', '20 Dec 2026', '3 Jan 2027']);
  assert.deepEqual(by(['هدى', 'أحمد', 'سالم'], 'asc', 'ar'), ['أحمد', 'سالم', 'هدى']);
  const rows = [{ n: 1, k: 'a' }, { n: 1, k: 'b' }, { n: 0, k: 'c' }];
  assert.deepEqual(sortRows(rows, (row) => row.n, 'desc', 'en').map((row) => row.k), ['a', 'b', 'c']);
  assert.deepEqual(rows.map((row) => row.k), ['a', 'b', 'c'], 'the rows given are not changed');
});

test('contrast: the WCAG numbers, colours in every form the browser reports, and layers', () => {
  const at = (a, b) => contrastOf(readColour(a), readColour(b));
  assert.equal(at('#000', '#fff'), 21);
  assert.equal(at('#777777', 'rgb(255, 255, 255)').toFixed(2), '4.48');
  assert.deepEqual(readColour('rgba(10, 20, 30, 0.5)'), [10, 20, 30, 0.5]);
  assert.deepEqual(readColour('rgb(10 20 30 / 50%)'), [10, 20, 30, 0.5]);
  assert.deepEqual(readColour('color(srgb 1 0 0.2)'), [255, 0, 51, 1]);
  assert.equal(readColour('transparent')[3], 0);
  assert.equal(readColour('oklch(0.5 0.1 20)'), null);
  assert.deepEqual(layColour([0, 0, 0, 0.5], [255, 255, 255, 1]), [127.5, 127.5, 127.5, 1]);
});

test('an accent of any colour is stepped until it can be read', () => {
  const grounds = [[246, 245, 250, 1], [255, 255, 255, 1]];
  for (const text of ['#ffd400', '#ffffff', '#5b47d6', '#00ffcc']) {
    const accent = readableColour(readColour(text), grounds, 4.5);
    assert.ok(grounds.every((ground) => contrastOf(accent, ground) >= 4.5), text);
  }
  assert.deepEqual(readableColour(readColour('#5b47d6'), grounds, 4.5), [91, 71, 214, 1], 'one that passes is kept');
});

test('the kit\'s own colours pass AA in both themes', () => {
  const tokens = (css) => Object.fromEntries([...css.matchAll(/--oa-([a-z0-9-]+):(#[0-9a-f]{3,8})/g)].map((match) => [match[1], readColour(match[2])]));
  const light = tokens(KIT_CSS.slice(0, KIT_CSS.indexOf('@media')));
  const dark = tokens(KIT_CSS.slice(KIT_CSS.indexOf('@media'), KIT_CSS.indexOf('*,*::before')));
  for (const [name, set] of [['light', light], ['dark', dark]]) {
    for (const ink of ['text', 'muted']) for (const ground of ['bg', 'surface', 'raised', 'soft']) assert.ok(contrastOf(set[ink], set[ground]) >= 4.5, `${name}: ${ink} on ${ground}`);
    for (const ink of ['accent', 'good', 'warn', 'danger']) for (const ground of ['bg', 'surface']) assert.ok(contrastOf(set[ink], set[ground]) >= 4.5, `${name}: ${ink} on ${ground}`);
    assert.ok(contrastOf(set['accent-text'], set.accent) >= 4.5, `${name}: text on accent`);
    assert.ok(contrastOf(set.control, set.surface) >= 3, `${name}: a control's edge`);
    for (const n of [1, 2, 3, 4]) assert.ok(contrastOf(set[`series-${n}`], set.surface) >= 3, `${name}: series ${n}`);
  }
});

test('the guide names only components that exist, and both texts are complete', () => {
  const made = /oa\.ui = \{([^}]+)\}/.exec(KIT_SOURCE)[1].split(',').map((name) => name.trim());
  for (const [, name] of KIT_GUIDE.matchAll(/\b(?:oa\.)?ui\.([a-z]+)/g)) assert.ok(made.includes(name), `oa.ui.${name}`);
  for (const name of made) assert.ok(KIT_GUIDE.includes(`ui.${name}`) || name === 'icon', `the guide says nothing about oa.ui.${name}`);
  const keys = (part) => [...part.matchAll(/\b([a-zA-Z]+): '/g)].map((match) => match[1]).sort();
  const table = KIT_SOURCE.slice(KIT_SOURCE.indexOf("search: 'Search'"), KIT_SOURCE.indexOf("const lang = ()"));
  const [en, ar] = table.split('ar: {');
  assert.deepEqual(keys(en), keys(ar));
  assert.doesNotThrow(() => new Function(KIT_SOURCE));
  assert.ok(!/<\/script/i.test(KIT_SOURCE));
  assert.ok(!/(margin|padding|border|inset)-(left|right):|[;{](left|right):|text-align:(left|right)/.test(KIT_CSS), 'logical properties only');
});

test('design check: the guide\'s example and the built-in apps are clean', () => {
  const example = KIT_GUIDE.slice(KIT_GUIDE.lastIndexOf('<body>'), KIT_GUIDE.lastIndexOf('</body>') + 7);
  assert.deepEqual(designFaults(example), []);
  for (const app of BUILTIN_APPS) assert.deepEqual(designFaults(app.html), [], app.id);
});

test('design check: own colours, fonts, much css and no components are said; tokens and tweaks are not', () => {
  const page = (style, script = 'oa.ui.page({})') => `<body><style>${style}</style><script>${script}</script></body>`;
  const says = (html, pattern) => designFaults(html).some((fault) => pattern.test(fault));
  assert.deepEqual(designFaults(page('.two{display:grid;grid-template-columns:2fr 1fr;gap:var(--oa-gap);color:var(--oa-muted, #888)}')), []);
  assert.ok(says(page('.a{color:#333}'), /own colours/));
  assert.ok(says(page('.a{background:white}'), /own colours/));
  assert.ok(says(page('', 'oa.ui.page({}); x.style.color = "red";'), /own colours/));
  assert.ok(says(page('', 'oa.h("p", { style: "background:rgb(1,2,3)" }); oa.ui.page({})'), /own colours/));
  assert.ok(says(page('body{font-family:Georgia,serif}'), /own font/));
  assert.ok(says(page('body{font:15px/1.5 Arial}'), /own font/));
  assert.deepEqual(designFaults(page('.a{font:600 14px/1.4 var(--oa-font)}.b{font:inherit}')), []);
  assert.ok(says(page('.x{padding:1px 2px 3px 4px;display:flex}'.repeat(30)), /of its own CSS/));
  assert.ok(says('<body><p>hi</p></body>', /none of the components/));
  assert.deepEqual(designFaults('<body><script>oa.ui.page({}); oa.ui.theme({ accent: "#0a7d5a" }); const id = "#abc";</script></body>'), [], 'a colour asked for by the user, and a hash that is not a style');
});

test('look check: each kind of fault is one line, phone findings are marked, and a clean or missing report says nothing', () => {
  const clean = { width: 1280, overflow: [], clipped: [], small: [], contrast: [], unsized: [] };
  assert.deepEqual(lookFaults(clean, { ...clean, width: 390 }), []);
  assert.deepEqual(lookFaults(null, undefined), []);
  const faults = lookFaults({ ...clean, clipped: ['<p> "a"'], small: ['<a> wide only'] }, { ...clean, clipped: ['<p> "a"', '<p> "b"'], small: ['<button> "Go" is 20×18'], contrast: ['<p> 2.0:1'] });
  assert.equal(faults.length, 3);
  assert.match(faults[0], /cut off: <p> "a"; <p> "b" \(at phone width\)/);
  assert.match(faults[1], /too small to press on a phone.*"Go"/);
  assert.ok(!faults[1].includes('wide only'));
});
