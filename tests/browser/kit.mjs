// A browser check for the kit (oa.ui), with no model and no connector: one gallery app holds every
// component and runs in the real app host, in English and Arabic, light and dark, at 360 and 1280 px.
//   NODE_PATH=$(npm root -g) node tests/browser/kit.mjs
// Then the app check itself: a real save_app on a badly styled page must name its faults, and on the
// guide's own example must find none. Pictures are left in a temporary folder, named at the end.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), PORT = 28600 + Math.floor(Math.random() * 90), WEB = PORT + 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = []; const check = (name, ok, note = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note && !ok ? '  — ' + String(note).replace(/\s+/g, ' ').slice(0, 900) : ''}`); };
const until = async (fn, ms = 15000) => { for (let i = 0; i < ms / 100; i++) { if (await fn().catch(() => false)) return true; await sleep(100); } return false; };
const shots = mkdtempSync(path.join(tmpdir(), 'oa-kit-shots-'));

// ---- stand-in pictures: a different two-tone landscape for each number
const crcOf = (bytes) => { let c = ~0; for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crcOf(body), body.length + 4); return out; };
const picture = (n) => {
  const [w, h] = [320, 180]; const raw = Buffer.alloc((w * 3 + 1) * h);
  const sky = [[38, 70, 120], [196, 98, 60], [30, 110, 100], [120, 80, 150], [70, 90, 60], [170, 130, 60]][n % 6];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const hill = y > 110 + 26 * Math.sin((x + n * 47) / 38) + 12 * Math.sin((x + n * 19) / 13);
    const sun = (x - 220 + n * 21) ** 2 + (y - 58) ** 2 < 500;
    for (let k = 0; k < 3; k++) raw[y * (w * 3 + 1) + 1 + x * 3 + k] = sun ? 240 : hill ? sky[k] * 0.45 : Math.min(255, sky[k] + y * 0.7);
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};
const site = http.createServer((req, res) => { res.setHeader('content-type', 'image/png'); res.end(picture(Number(/\d+/.exec(req.url)?.[0] ?? 0))); }).listen(WEB);

const ar = (yes, a, b) => (yes ? a : b);
const readingsFor = (yes) => {
  const at = (hours) => new Date(Date.now() - hours * 3600e3).toISOString();
  return {
    'youtube.subscriptions': { adapterId: 'youtube.subscriptions', fetchedAt: at(0.1), items: [
      ar(yes, 'كيف تبني متجرًا يحمّل في أقل من ثانيتين', 'How we cut a storefront’s load time to under two seconds'), ar(yes, 'جولة في سوق الزل', 'A walk through the old market at dawn'), ar(yes, 'مراجعة عدسة ٣٥ ملم بعد سنة من الاستخدام اليومي في السفر والتصوير الليلي والأعمال التجارية', 'A 35mm lens after one year of daily use: travel, night work, and what finally broke on it'), ar(yes, 'خبز الصاج', 'Flatbread'),
    ].map((title, n) => ({ title, url: `https://www.youtube.com/watch?v=aaaaaaaaaa${n}`, channel: ar(yes, 'قناة التجربة', 'Field Notes'), thumbnail: `http://127.0.0.1:${WEB}/p${n}.png`, published: at(3 + n * 20) })) },
    'x.following': { adapterId: 'x.following', fetchedAt: at(1), items: [
      { text: ar(yes, 'نصيحة: قبل ما تضيف ميزة جديدة، احذف وحدة ما يستخدمها أحد.', 'Before you add a feature, delete one that nobody uses.'), url: 'https://x.com/a/status/1', author: '@someone', postedAt: at(2) },
      { text: 'https://example.com/a/very/long/address/without/any/space/that/has/to/wrap/somewhere/on/a/phone', url: 'https://x.com/a/status/2', author: '@another_person_with_a_long_name', postedAt: at(5) },
    ] },
  };
};

// ---- the gallery: every component, from oa.ui only
const GALLERY = `<body><script>(async () => { await oa.ready(); const ui = oa.ui; const A = document.documentElement.lang === 'ar'; const T = (en, ar) => A ? ar : en;
const log = window.log = []; let state = { items: [], sources: {}, loading: true };
const page = ui.page({ title: T('Morning desk', 'مكتب الصباح'), subtitle: T('What needs you today', 'اللي يحتاجك اليوم'),
  actions: [{ label: T('Add a note', 'أضف ملاحظة'), icon: 'plus', iconOnly: true, onclick: () => openForm() }, { label: T('Refresh', 'تحديث'), icon: 'refresh', kind: 'primary', onclick: () => feed.refresh() }],
  tabs: ui.tabs({ label: T('Views', 'العروض'), value: 'all', items: [{ id: 'all', label: T('Everything', 'الكل'), count: 12 }, { id: 'needs', label: T('Needs you', 'يحتاجك'), count: 3 }, { id: 'done', label: T('Done', 'تم') }], onChange: (id) => log.push('tab ' + id) }),
  toolbar: ui.toolbar(ui.search({ onChange: (text) => log.push('search ' + text) }), ui.chips({ label: T('Sources', 'المصادر'), value: 'all', items: [{ id: 'all', label: T('All', 'الكل'), count: 6 }, { id: 'yt', label: 'YouTube', source: 'youtube.subscriptions', count: 4 }, { id: 'x', label: 'X', source: 'x.following', count: 2 }], onChange: (id) => log.push('chip ' + id) }), ui.select({ label: T('Sort', 'الترتيب'), items: [{ id: 'new', label: T('Newest first', 'الأحدث أول') }, { id: 'old', label: T('Oldest first', 'الأقدم أول') }], onChange: (id) => log.push('select ' + id) })) });
document.body.append(page);
const days = T(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']);
const orders = [['Noura A.', 'نورة', 1240.5, 'paid', 2], ['Company with a rather long trading name', 'شركة اسمها التجاري طويل جدًا فعلًا', 98, 'late', 30], ['Salem', 'سالم', 12900, 'paid', 5], ['Huda', 'هدى', '', 'new', 1]].map((o, n) => ({ name: T(o[0], o[1]), total: o[2], state: o[3], placed: new Date(Date.now() - o[4] * 3600e3).toISOString(), url: 'https://x.com/a/status/' + n }));
const openForm = () => { const w = ui.modal({ title: T('New note', 'ملاحظة جديدة'), side: true }, ui.form({ fields: [
  { name: 'title', label: T('Title', 'العنوان'), required: true, help: T('Shown in the list.', 'يظهر في القائمة.') }, { name: 'about', label: T('About', 'عن'), type: 'select', items: [{ id: 'a', label: T('An order', 'طلب') }, { id: 'b', label: T('A post', 'منشور') }] },
  { name: 'amount', label: T('Amount', 'المبلغ'), type: 'number' }, { name: 'text', label: T('Details', 'التفاصيل'), type: 'textarea' }, { name: 'pin', label: T('Keep at the top', 'خلّها فوق'), type: 'checkbox' }],
  submit: T('Add the note', 'أضف الملاحظة'), onCancel: () => w.close(), onSubmit: (values) => { log.push('form ' + JSON.stringify(values)); w.close(); ui.toast(T('Note added', 'انضافت الملاحظة'), { action: { label: T('Undo', 'تراجع'), onclick: () => log.push('undo') } }); } })); window.lastModal = w; };
const card = (item) => ui.card({ title: item.title || item.text, image: item.thumbnail, video: !!item.thumbnail, length: item.thumbnail ? '12:40' : '', source: item.source, meta: [item.channel || item.author, oa.ago(item.published || item.postedAt)], url: item.url, done: /aaaaaaaaaa1$/.test(item.url), onOpen: () => { log.push('open ' + item.url); return false; }, badge: /status.1$/.test(item.url) ? ui.badge(T('Needs you', 'يحتاجك'), 'warn') : '', actions: [{ label: T('Save', 'احفظ'), icon: 'save', iconOnly: true, pressed: /aaaaaaaaaa0$/.test(item.url), onclick: () => log.push('save') }, { label: T('Reply', 'رد'), icon: 'reply', onclick: () => log.push('reply') }] });
function render() { page.show(ui.sources(state),
  ui.stats(ui.stat({ label: T('Sales today', 'مبيعات اليوم'), value: 48210, delta: '+12%', note: T('vs yesterday', 'عن أمس'), trend: [4, 6, 5, 8, 7, 9, 12] }), ui.stat({ label: T('Average reply time', 'متوسط وقت الرد'), value: T('14 min', '14 دقيقة'), delta: '+3', good: 'down', note: T('minutes', 'دقائق'), trend: [9, 8, 10, 11, 12, 14] }), ui.stat({ label: T('Open questions', 'أسئلة مفتوحة'), value: 7, source: 'slack.mentions', delta: '-2', good: 'down' }), ui.stat({ label: T('New followers', 'متابعون جدد'), value: '1.2K' })),
  ui.section({ title: T('Latest', 'الجديد'), count: state.items.length, actions: [{ label: T('Mark all seen', 'علّم الكل كمشاهد'), kind: 'quiet', icon: 'check' }] }, ui.content(state, state.items, (all) => ui.grid(all.map(card)))),
  ui.split(ui.chart({ type: 'line', title: T('Visits', 'الزيارات'), note: T('Last seven days', 'آخر سبعة أيام'), labels: days, series: [{ name: T('This week', 'هذا الأسبوع'), values: [120, 180, 160, 240, 300, 280, 340] }, { name: T('Last week', 'الأسبوع الماضي'), values: [100, 140, 170, 200, 190, 220, 210] }] }), ui.chart({ type: 'bar', title: T('Orders by city', 'الطلبات حسب المدينة'), data: T(['Riyadh', 'Jeddah', 'Dammam', 'A city with a long name', 'Abha'], ['الرياض', 'جدة', 'الدمام', 'مدينة اسمها طويل جدًا', 'أبها']).map((label, n) => ({ label, value: [18200, 12400, 7300, 2100, 900][n] })) })),
  ui.section({ title: T('Orders', 'الطلبات') }, ui.table({ label: T('Orders', 'الطلبات'), columns: [{ key: 'name', label: T('Customer', 'العميل') }, { key: 'total', label: T('Total', 'الإجمالي') }, { key: 'state', label: T('State', 'الحالة'), show: (value) => ui.badge(T({ paid: 'Paid', late: 'Late', new: 'New' }, { paid: 'مدفوع', late: 'متأخر', new: 'جديد' })[value], { paid: 'good', late: 'danger' }[value]) }, { key: 'placed', label: T('Placed', 'الوقت'), type: 'date' }], rows: orders, sort: { key: 'total', dir: 'desc' }, onOpen: (row) => log.push('row ' + row.name) })),
  ui.split(ui.section({ title: T('Messages', 'الرسائل') }, ui.list(ui.row({ title: T('Can the invoice show the tax number?', 'ممكن الفاتورة تعرض الرقم الضريبي؟'), text: T('Asked twice this week, no answer yet.', 'انسأل مرتين هالأسبوع وما فيه رد.'), source: 'slack.mentions', meta: [oa.ago(Date.now() - 4e6)], url: 'https://x.com/a/status/9', actions: [{ label: T('Done', 'تم'), icon: 'check', iconOnly: true }] }), ui.row({ title: T('Store plan', 'باقة المتجر'), value: 299, icon: 'clock', done: true }))),
    ui.section({ title: T('States', 'الحالات') }, ui.problem({ source: 'instagram.feed', text: 'You are signed out of Instagram.', onRetry: () => log.push('retry') }), ui.empty({ action: { label: T('Add a source', 'أضف مصدر'), icon: 'plus' } }), ui.skeleton('rows', 2))),
  ui.surface(ui.badge(T('Plain', 'عادي')), ' ', ui.source('my-shop.orders'), ' ', ui.button({ label: T('Delete', 'احذف'), icon: 'trash', kind: 'danger' }), ' ', ui.button({ label: T('Working', 'جاري'), icon: 'refresh', busy: true })), ui.skeleton('cards', 2), ui.skeleton('stats', 2)); }
const feed = oa.feed(['youtube.subscriptions', 'x.following'], (next) => { state = next; render(); }); window.openForm = openForm; })();</script></body>`;

const service = spawn(process.execPath, [`${EXT}/connector/server.mjs`, '--serve'], { env: { ...process.env, HOME: mkdtempSync(path.join(tmpdir(), 'oa-h-')), OPENAGENT_PORT: String(PORT), OPENAGENT_NO_RELOAD: '1', OPENAGENT_CLAUDE: path.join(EXT, 'tests/browser/fake-claude.mjs') } });
let serviceLog = ''; service.stderr.on('data', (c) => { serviceLog += c; });
while (!serviceLog.includes('is running')) await sleep(100);
const context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'oa-kit-')), { headless: false, viewport: { width: 1280, height: 900 }, args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server'] });
context.setDefaultTimeout(6000);
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const errors = [];
const watch = (page, name) => { page.on('pageerror', (e) => errors.push(`${name} ${e}`)); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`${name} ${m.text()}`); }); return page; };
const panel = watch(await context.newPage(), 'panel');
await panel.goto(`chrome-extension://${id}/panel/index.html`);
await panel.evaluate(async ({ port, html }) => {
  await chrome.storage.local.set({ config: { provider: 'claudecode', language: 'en' }, connector: { enabled: true, port }, widget: { enabled: false } });
  const { saveApp, approveApp, getApp } = await import('../dist/apps/index.js');
  const { createChromeStore } = await import('../dist/adapters/index.js');
  const store = createChromeStore();
  const saved = await saveApp(store, { id: 'gallery', name: 'Gallery', description: 'Every component.', permissions: { adapters: ['youtube.subscriptions', 'x.following'] }, html });
  if (!saved.ok) throw new Error(saved.errors.join(' '));
  await approveApp(store, await getApp(store, 'gallery'));
}, { port: PORT, html: GALLERY });

const open = async (appId, name) => {
  const page = watch(await context.newPage(), name);
  await page.goto(`chrome-extension://${id}/apps/host.html?id=${appId}`);
  await until(async () => page.frames().some((f) => /sandbox\.html/.test(f.url())));
  const app = page.frames().find((f) => /sandbox\.html/.test(f.url()));
  return { page, app };
};
const spots = () => {
  // Text drawn in a chart, against the chart's own edges and its neighbours on the same line.
  const bad = [];
  for (const svg of document.querySelectorAll('.oa-plot svg')) {
    const box = svg.getBoundingClientRect(); const texts = [...svg.querySelectorAll('text')].map((t) => ({ t: t.textContent, r: t.getBoundingClientRect() }));
    for (const a of texts) { if (a.r.left < box.left - 1 || a.r.right > box.right + 1 || a.r.bottom > box.bottom + 1 || a.r.top < box.top - 1) bad.push(`${a.t} leaves the chart`); for (const b of texts) if (a !== b && a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 2 && b.r.top < a.r.bottom - 2) bad.push(`${a.t} over ${b.t}`); }
  }
  return bad;
};

// One language after the other: presses do not reliably reach a page in a tab behind another one.
for (const language of ['en', 'ar']) {
  await panel.evaluate(({ lang, data }) => chrome.storage.local.set({ config: { provider: 'claudecode', language: lang }, 'adapters.results': data }), { lang: language, data: readingsFor(language === 'ar') });
  const { page, app } = await open('gallery', `gallery ${language}`);
  for (const width of [360, 1280]) for (const scheme of ['light', 'dark']) {
    const at = `${language} ${scheme} ${width}px`;
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 900 });
    await until(async () => (await app.locator('.oa-media').count()) >= 6 && (await app.locator('.oa-plot svg').count()) === 2);
    await sleep(250);
    const look = await app.evaluate(() => oa.ui.look());
    const flat = await app.evaluate(() => ({ wide: document.documentElement.scrollWidth, inner: innerWidth, dir: document.documentElement.dir, bg: getComputedStyle(document.body).backgroundColor }));
    check(`${at}: no sideways scroll, and nothing sticks out`, flat.wide <= flat.inner && flat.inner === width && !look.overflow.length, JSON.stringify([flat, look.overflow]));
    check(`${at}: right direction and theme`, flat.dir === (language === 'ar' ? 'rtl' : 'ltr') && flat.bg === (scheme === 'dark' ? 'rgb(16, 15, 23)' : 'rgb(246, 245, 250)'), JSON.stringify(flat));
    check(`${at}: no text cut off`, !look.clipped.length, look.clipped.join('; '));
    check(`${at}: all text has AA contrast`, !look.contrast.length, look.contrast.join('; '));
    check(`${at}: everything to press is 40px or more, and pictures keep their room`, !look.small.length && !look.unsized.length, [...look.small, ...look.unsized].join('; '));
    // English words in an Arabic page too: a title that is centred, or starts at the other side, is wrong.
    const starts = await app.evaluate(() => { const rtl = document.documentElement.dir === 'rtl'; return [...document.querySelectorAll('.oa-open,.oa-title,p.oa-text,.oa-problem p')].filter((n) => n.getClientRects().length).map((n) => { const range = document.createRange(); range.selectNodeContents(n); const line = range.getClientRects()[0]; const box = n.getBoundingClientRect(); return [n.className, n.textContent.slice(0, 30), Math.round(rtl ? box.right - Math.max(...[...range.getClientRects()].map((r) => r.right)) : line.left - box.left)]; }); });
    check(`${at}: titles and texts start where the page starts`, starts.length > 8 && starts.every((one) => Math.abs(one[2]) <= 2), JSON.stringify(starts.filter((one) => Math.abs(one[2]) > 2)));
    const texts = await app.evaluate(spots);
    check(`${at}: chart labels stay inside and apart`, !texts.length, texts.join('; '));
    for (let y = 0; y < 6000; y += 700) { await app.evaluate((to) => scrollTo(0, to), y); await sleep(40); } // pictures load as they come near
    await app.evaluate(() => scrollTo(0, 0));
    const tall = await app.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width, height: Math.min(tall, 5200) }); await sleep(200);
    await page.screenshot({ path: path.join(shots, `gallery-${language}-${scheme}-${width}.png`) });
    await page.setViewportSize({ width, height: 900 });
  }
  // The contrast in one theme is read from the other's too: the look check sets and restores it.
  check(`${language}: the look check leaves the page as it was`, await app.evaluate(() => { const before = document.documentElement.outerHTML; oa.ui.look(); return before === document.documentElement.outerHTML; }));

  // Keyboard: Tab follows the order things are read in, and every stop shows a ring.
  await page.emulateMedia({ colorScheme: 'light' });
  await app.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
  await app.locator('.oa-bar button').nth(1).focus(); await page.keyboard.press('Shift+Tab');
  const stops = [];
  for (let i = 0; i < 60; i++) {
    const stop = await app.evaluate(() => { const n = document.activeElement; if (!n || n === document.body) return null; const all = [...document.querySelectorAll('*')]; const s = getComputedStyle(n); const a = getComputedStyle(n, '::after'); return { at: all.indexOf(n), name: `${n.className} ${(n.getAttribute('aria-label') || n.innerText || '').slice(0, 24)}`, ring: (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2) || (a.outlineStyle !== 'none' && parseFloat(a.outlineWidth) >= 2) }; });
    if (!stop) break;
    if (stops.length && stop.at <= stops.at(-1).at) { if (stop.at < stops.at(-1).at) stops.push(stop); break; }
    stops.push(stop); await app.evaluate(() => { window.was = document.activeElement; }); await page.keyboard.press('Tab'); await until(() => app.evaluate(() => document.activeElement !== window.was), 1000);
  }
  const inOrder = stops.every((stop, n) => !n || stop.at > stops[n - 1].at);
  check(`${language}: Tab goes through the page in reading order (${stops.length} stops)`, stops.length > 25 && inOrder, stops.map((s) => s.name).join(' > '));
  check(`${language}: every stop has a visible ring`, stops.every((s) => s.ring), stops.filter((s) => !s.ring).map((s) => s.name).join('; '));
  // Arrow keys in tabs run the way the page is read.
  await app.locator('.oa-tab').first().focus();
  await page.keyboard.press(language === 'ar' ? 'ArrowLeft' : 'ArrowRight');
  check(`${language}: the arrow key ahead picks the next tab`, (await until(async () => (await app.locator('.oa-tab').nth(1).getAttribute('aria-selected')) === 'true', 3000)) && (await app.evaluate(() => document.activeElement.classList.contains('oa-tab'))) && (await app.evaluate(() => log.includes('tab needs'))));
  // A chart is read point by point.
  await app.locator('.oa-plot').first().focus();
  await page.keyboard.press(language === 'ar' ? 'ArrowLeft' : 'ArrowRight'); await page.keyboard.press(language === 'ar' ? 'ArrowLeft' : 'ArrowRight');
  const tip = app.locator('.oa-tip').first();
  check(`${language}: arrow keys on a chart show the second point, inside the chart`, (await until(async () => (await tip.isVisible()) && /Mon|الاثنين/.test(await tip.innerText()), 3000)) && (await app.evaluate(() => { const t = document.querySelector('.oa-tip').getBoundingClientRect(); const p = document.querySelector('.oa-plot').getBoundingClientRect(); return t.left >= p.left - 1 && t.right <= p.right + 1; })), await tip.innerText().catch(() => ''));
  // The first day is where reading starts.
  const xs = await app.evaluate(() => [...document.querySelectorAll('.oa-plot')[0].querySelectorAll('circle')].slice(0, 7).map((c) => Number(c.getAttribute('cx'))));
  check(`${language}: time runs in reading direction`, language === 'ar' ? xs[0] > xs[6] : xs[0] < xs[6], xs.join());
  await app.locator('.oa-fold summary').first().click();
  check(`${language}: a chart opens as a table`, await until(async () => (await app.locator('.oa-chart').first().locator('tbody tr').count()) === 7, 2000));

  // Table: numbers in number order, the empty one last both ways; on a phone it is sorted from a list.
  const totals = () => app.locator('.oa-section .oa-table').first().locator('tbody tr td:nth-child(2)').allInnerTexts();
  const first = await totals();
  await app.locator('.oa-section .oa-table').first().locator('.oa-sort').nth(1).click();
  // The sandbox is a process of its own: what a press did is waited for, not read at once.
  await until(async () => (await totals())[2] === first[0], 3000);
  const second = await totals();
  check(`${language}: a table sorts by number, empty cells last both ways`, first[3].trim() === '—' && second[3].trim() === '—' && first[0] === second[2] && first[2] === second[0] && (await app.locator('.oa-section .oa-table th').nth(1).getAttribute('aria-sort')) === 'ascending', JSON.stringify([first, second]));
  await page.setViewportSize({ width: 360, height: 900 }); await sleep(250);
  const wrap = app.locator('.oa-section > .oa-table-wrap').first();
  await wrap.locator('select').selectOption('total desc');
  check(`${language}: on a phone the table is blocks with its labels, sorted from a list`, (await wrap.locator('thead').isHidden()) && (await totals())[0] === first[0] && (await wrap.locator('td').nth(1).evaluate((n) => getComputedStyle(n, '::before').content)) !== 'none');

  // A drawer with a form: focus goes in, Enter sends, a missing field is said, focus comes back.
  await app.locator('.oa-bar .oa-btn.only').click();
  await app.locator('dialog').waitFor();
  await app.evaluate(() => Promise.all(document.getAnimations().filter((one) => one.effect.getTiming().iterations !== Infinity).map((one) => one.finished)));
  await page.screenshot({ path: path.join(shots, `form-${language}.png`) });
  const inDrawer = await app.evaluate(() => { const d = document.querySelector('dialog'); const r = d.getBoundingClientRect(); return { inside: d.contains(document.activeElement), wide: r.width, left: r.left, look: oa.ui.look() }; });
  check(`${language}: the drawer takes the focus, fits a phone and passes the look check`, inDrawer.inside && inDrawer.wide <= 360 && inDrawer.left >= 0 && !inDrawer.look.clipped.length && !inDrawer.look.contrast.length && !inDrawer.look.small.length, JSON.stringify(inDrawer));
  await app.locator('dialog input').first().focus(); await page.keyboard.press('Enter');
  check(`${language}: a missing field is said and gets the focus`, await until(async () => (await app.locator('dialog .oa-wrong').first().isVisible()) && (await app.evaluate(() => document.activeElement.getAttribute('aria-invalid'))) === 'true', 3000));
  await page.keyboard.type('Call back'); await app.locator('dialog input[type=number]').fill('12.5'); await app.locator('dialog input[type=checkbox]').check(); await app.locator('dialog input[type=number]').press('Enter');
  await until(async () => (await app.locator('dialog').count()) === 0);
  const sent = await app.evaluate(() => log.filter((line) => line.startsWith('form ')).at(-1));
  check(`${language}: Enter sends the form, with typed values`, sent === 'form {"title":"Call back","about":"a","amount":12.5,"text":"","pin":true}', sent);
  check(`${language}: closing gives the focus back to the button that opened it`, await until(() => app.evaluate(() => document.activeElement?.matches('.oa-btn.only') ?? false), 3000));
  await app.locator('.oa-toast .oa-btn').click();
  check(`${language}: the toast's action runs and the toast goes`, await until(async () => (await app.evaluate(() => log.includes('undo'))) && (await app.locator('.oa-toast').count()) === 0, 3000));
  await app.evaluate(() => { window.openForm(); }); await page.keyboard.press('Escape');
  check(`${language}: Escape closes a window`, await until(async () => (await app.locator('dialog').count()) === 0, 2000));
  await app.locator('.oa-media .oa-actions .oa-btn').first().click();
  check(`${language}: an action in a card does not open the card`, (await until(() => app.evaluate(() => log.includes('save')), 3000)) && (await app.evaluate(() => !log.some((line) => line.startsWith('open ')))));
  await app.locator('.oa-media .oa-meta').first().click({ force: true });
  check(`${language}: a press anywhere else on a card opens it`, await until(() => app.evaluate(() => log.some((line) => line.startsWith('open '))), 3000));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  check(`${language}: with reduced motion nothing moves`, (await app.locator('.oa-skeleton').first().evaluate((n) => getComputedStyle(n).animationName)) === 'none');
  await page.close();
}
// A person's colour, too light for white paper, is made readable in both themes.
{
  const { page, app } = await open('gallery', 'theme'); await until(async () => (await app.locator('.oa-media').count()) >= 6);
  for (const accent of ['#ffd400', '#0a0a3c', '#0a7d5a']) { const faint = await app.evaluate((colour) => { oa.ui.theme({ accent: colour }); return oa.ui.look().contrast; }, accent); check(`accent ${accent} stays readable in both themes`, !faint.length, faint.join('; ')); }
  await page.close();
}
// My feed, in its new clothes.
for (const [language, width, scheme] of [['en', 1280, 'light'], ['ar', 390, 'dark']]) {
  await panel.evaluate(({ lang, data }) => chrome.storage.local.set({ config: { provider: 'claudecode', language: lang }, 'adapters.results': data }), { lang: language, data: { ...readingsFor(language === 'ar'), 'instagram.feed': { adapterId: 'instagram.feed', fetchedAt: new Date().toISOString(), items: [] }, 'tiktok.following': { adapterId: 'tiktok.following', fetchedAt: new Date().toISOString(), items: [] } } });
  const { page, app } = await open('my-feed', 'my-feed'); await page.setViewportSize({ width, height: 900 }); await page.emulateMedia({ colorScheme: scheme });
  await until(async () => (await app.locator('.card').count()) === 6 && (await app.locator('.card img').first().getAttribute('src'))); await sleep(400);
  const look = await app.evaluate(() => oa.ui.look()); const { width: _, ...found } = look;
  check(`My feed (${language}, ${width}px) passes the look check`, Object.values(found).every((list) => !list.length), JSON.stringify(found));
  await page.screenshot({ path: path.join(shots, `my-feed-${language}-${width}.png`) });
  await page.close();
}
check('no errors in any page, and no option a component does not know', !errors.length, errors.join(' | '));

// ---- the app check, through the real tools
for (let i = 0; i < 60 && !(await panel.evaluate(() => chrome.storage.local.get('connectorStatus'))).connectorStatus?.connected; i++) await sleep(250);
await panel.evaluate((data) => chrome.storage.local.set({ config: { provider: 'claudecode', language: 'en' }, 'adapters.results': data }), readingsFor(false));
// The tools are called in the worker's own code, so the whole report is read, not the chat's short form of it.
const tool = async (name, input) => panel.evaluate(async ({ name: called, input: given }) => {
  const { executeTool } = await import('../background/tools.js');
  const tab = await chrome.tabs.getCurrent();
  return (await executeTool(called, given, { tabId: tab.id, setTabId: () => {} })).text;
}, { name, input });
const UGLY = `<body><style>body{font-family:Georgia,serif;background:#fffbe6}.box{height:20px;width:120px;overflow:hidden;color:#cccccc}.wide{width:900px}.tiny{height:18px;padding:0;font-size:10px;background:white;color:black;border:0}img{width:200px}</style><h1>Videos from my channels, all of them</h1><p class="box">This line is far too long for the little box that it was put into</p><div class="wide">A strip that is nine hundred pixels wide</div><button class="tiny">Go</button><img alt="" id="i"><script>(async () => { await oa.ready(); const r = await oa.adapters.last('youtube.subscriptions'); document.getElementById('i').src = await oa.image(r.items[0].thumbnail); })();</script></body>`;
const ask = (html, appId) => tool('save_app', { app: { id: appId, name: appId, description: 'x', permissions: { adapters: ['youtube.subscriptions'] }, html } });
const ugly = await ask(UGLY, 'ugly');
for (const [what, pattern] of [['its own colours', /sets its own colours/], ['its own font', /sets its own font/], ['no components', /uses none of the components/], ['cut text', /this text is cut off: <p\.box>/], ['a small button', /too small to press on a phone[^\n]*<button\.tiny> "Go"/], ['faint text', /too faint to read: [^\n]*<p\.box>/], ['a part past the edge at phone width', /stick out of the page sideways: <div\.wide>[^\n]*at phone width/], ['sideways scroll at phone width', /At phone width \(390px\) the page is wider/], ['a picture without room', /keep no room before they load[^\n]*<img#i>/]]) check(`save_app on a badly styled page reports ${what}`, pattern.test(ugly), ugly);
const example = await panel.evaluate(async () => { const { KIT_GUIDE } = await import('../dist/apps/index.js'); return KIT_GUIDE.slice(KIT_GUIDE.lastIndexOf('<body>'), KIT_GUIDE.lastIndexOf('</body>') + 7); });
const good = await ask(example, 'example');
check('save_app on the guide\'s own example finds no fault, and says the look was checked at both widths', /ran with no faults/.test(good) && /Look check \(\d+px and 390px wide; light and dark\): nothing/.test(good), good);
{ const page = context.pages().find((p) => p.url().includes('id=example')); await page.setViewportSize({ width: 1280, height: 900 }); const app = page.frames().find((f) => /sandbox\.html/.test(f.url())); await until(async () => app.locator('.oa-media img').first().getAttribute('src')); await sleep(300); await page.screenshot({ path: path.join(shots, 'guide-example.png') });
  await app.locator('.oa-media .oa-btn').first().click(); check('the example works: Save marks the card and offers Undo', await until(async () => (await app.locator('.oa-media .oa-btn').first().getAttribute('aria-pressed')) === 'true' && (await app.locator('.oa-toast').isVisible()), 3000)); }
await context.close(); site.close(); service.kill();
console.log(`Pictures: ${shots}`);
console.log(results.every(Boolean) ? `ALL PASS (${results.length})` : `FAILED ${results.filter((r) => !r).length} of ${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
