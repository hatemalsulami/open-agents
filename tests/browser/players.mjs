// A browser check for inline players (oa.player), with no model and no connector:
// load the extension in Chromium, give "My feed" a saved reading, press thumbnails.
//   NODE_PATH=$(npm root -g) node tests/browser/players.mjs
// The real sites are not reached: what is checked is the frame the host page makes
// (its address, where it sits, that it follows the box), not the player loading.
import { createRequire } from 'node:module';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), WEB = 28500 + Math.floor(Math.random() * 90);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// One small picture stands in for every thumbnail.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const site = http.createServer((req, res) => { res.setHeader('content-type', 'image/png'); res.end(PNG); }).listen(WEB);
const thumb = (n) => `http://127.0.0.1:${WEB}/t${n}.png`;
const now = new Date().toISOString();
const video = (n) => `https://www.youtube.com/watch?v=aaaaaaaaaa${n}`;
const readings = {
  'youtube.subscriptions': { adapterId: 'youtube.subscriptions', fetchedAt: now, items: [
    ...[1, 2, 3, 4].map((n) => ({ title: `Video ${n}`, url: video(n), channel: 'Channel', thumbnail: thumb(n) })),
    { title: 'Elsewhere', url: 'https://vimeo.com/123456789', channel: 'Channel', thumbnail: thumb(9) },
  ] },
  'x.following': { adapterId: 'x.following', fetchedAt: now, items: [] },
  'instagram.feed': { adapterId: 'instagram.feed', fetchedAt: now, items: [{ text: 'A reel', url: 'https://www.instagram.com/reel/CxYz_12-ab/', author: 'someone', thumbnail: thumb(5) }] },
  'tiktok.following': { adapterId: 'tiktok.following', fetchedAt: now, items: [{ text: 'A clip', url: 'https://www.tiktok.com/@someone/video/7412345678901234567', author: 'someone', thumbnail: thumb(6) }] },
};
const profile = mkdtempSync(path.join(tmpdir(), 'oa-players-'));
const context = await chromium.launchPersistentContext(profile, { headless: false, viewport: { width: 1000, height: 700 }, args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server'] });
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
// Video 1's player is answered here with something that plays, to see what a dialog does to it. YouTube is not reached.
const wav = Buffer.alloc(44 + 80000, 128); wav.write('RIFF', 0); wav.writeUInt32LE(80036, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(80000, 40);
let embeds = 0;
await context.route('https://www.youtube.com/embed/aaaaaaaaaa1**', (route) => { embeds += 1; return route.fulfill({ contentType: 'text/html', body: `<!doctype html><body style="background:#0a0"><audio id="a" autoplay muted loop src="data:audio/wav;base64,${wav.toString('base64')}"></audio><audio id="b" muted loop src="data:audio/wav;base64,${wav.toString('base64')}"></audio>` }); });
const errors = [];
const results = []; const check = (name, ok, note = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? '  — ' + String(note).slice(0, 320) : ''}`); };
const until = async (fn, ms = 8000) => { for (let i = 0; i < ms / 100; i++) { if (await fn()) return true; await sleep(100); } return false; };

const setup = await context.newPage();
await setup.goto(`chrome-extension://${id}/apps/home.html`);
await setup.evaluate((data) => chrome.storage.local.set({ config: { language: 'en' }, widget: { enabled: false }, 'adapters.results': data }), readings);
let page; let app;
const open = async () => {
  page = await context.newPage();
  page.on('pageerror', (e) => errors.push('page ' + e));
  page.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy/.test(m.text())) errors.push('csp ' + m.text()); });
  await page.goto(`chrome-extension://${id}/apps/host.html?id=my-feed`);
  await until(() => page.frames().some((f) => f !== page.mainFrame() && f.parentFrame() === page.mainFrame() && /sandbox\.html/.test(f.url())));
  app = page.frames().find((f) => /sandbox\.html/.test(f.url()));
  await until(async () => (await app.locator('.card img').count()) === 7 && (await app.locator('.card img').evaluateAll((all) => all.every((img) => img.src.startsWith('data:')))));
};
// What the host page drew: one entry per player, with the address inside and where it sits.
const players = () => page.evaluate(() => [...document.querySelectorAll('#players .player')].map((node) => {
  const r = node.getBoundingClientRect();
  const inner = node.querySelector('iframe');
  return { id: node.dataset.player, outer: inner.getAttribute('src'), address: inner.contentDocument?.getElementById('site')?.getAttribute('src') ?? '', x: r.x, y: r.y, width: r.width, height: r.height, radius: node.style.borderRadius, label: node.querySelector('button').getAttribute('aria-label') };
}));
const card = (text) => app.locator('.card', { hasText: text });
const boxOf = (text) => card(text).locator('img').boundingBox();
const near = (a, b) => a && b && ['x', 'y', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) <= 1.5);
const say = (a, b) => `box ${JSON.stringify(a && Object.fromEntries(Object.entries(a).map(([k, v]) => [k, Math.round(v)])))} player ${JSON.stringify(b && { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) })}`;
const settle = () => sleep(250);

await open();
check('My feed shows the saved items with their pictures, and no player to begin with', (await app.locator('.card').count()) === 7 && (await players()).length === 0, `${await app.locator('.card').count()} cards`);

await card('Video 1').locator('img').click();
await until(async () => (await players()).length === 1 && (await players())[0].address);
let list = await players();
check('pressing a thumbnail makes one player with YouTube\'s embed address', list.length === 1 && list[0].address === 'https://www.youtube.com/embed/aaaaaaaaaa1?autoplay=1', list[0]?.address);
check('the host page frames only its own in-between page; the site is one level further in', list[0]?.outer === 'viewer.html' && (await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')) === "frame-src 'self'", list[0]?.outer);
check('the app\'s own page holds no frame', (await app.locator('iframe, embed, object').count()) === 0);
check('the player sits exactly over the thumbnail', near(await boxOf('Video 1'), list[0]), say(await boxOf('Video 1'), list[0]));
check('it takes the card\'s rounded corner', list[0].radius === (await card('Video 1').locator('img').evaluate((img) => getComputedStyle(img).borderTopLeftRadius)), list[0].radius);
check('the pop-up did not open', await page.locator('#pane').isHidden());
check('the player can be closed by its own button, named in English', list[0].label === 'Close the player', list[0].label);

const before = list[0];
await app.evaluate(() => scrollBy(0, 60)); await settle();
list = await players();
check('it follows the box when the app scrolls', Math.abs(before.y - list[0].y - 60) <= 1.5 && near(await boxOf('Video 1'), list[0]), say(await boxOf('Video 1'), list[0]));
await app.evaluate(() => scrollBy(0, 40)); await settle();
list = await players();
const layer = await page.locator('#players').boundingBox(); const frameBox = await page.locator('#frame').boundingBox();
const header = await app.locator('header').boundingBox();
const shown = await page.evaluate(() => { const node = document.querySelector('#players .player'); const r = node.getBoundingClientRect(); const cut = parseFloat(/inset\(([\d.]+)px/.exec(node.style.clipPath)?.[1] ?? '0'); return { cut, top: r.y + cut, hit: document.elementFromPoint(r.x + r.width / 2, r.y + cut - 4)?.id, below: Boolean(document.elementFromPoint(r.x + r.width / 2, r.y + cut + 4)?.closest('.player')) }; });
check('scrolled under the app\'s sticky header, the player stays with the box and the part under the header is not drawn', list.length === 1 && near(await boxOf('Video 1'), list[0]) && list[0].y < header.y + header.height && Math.abs(shown.top - (header.y + header.height)) <= 1.5 && shown.hit === 'frame' && shown.below, `header ends ${Math.round(header.y + header.height)}, player drawn from ${Math.round(shown.top)}, above it: ${shown.hit}`);
check('the layer covers the app\'s frame exactly and cuts off what leaves it', near(layer, frameBox) && (await page.locator('#players').evaluate((n) => getComputedStyle(n).overflow)) === 'hidden', say(frameBox, layer));
await app.evaluate(() => scrollTo(0, 0)); await settle();
await page.setViewportSize({ width: 620, height: 700 }); await settle(); await settle();
list = await players();
check('it follows the box when the window is resized', near(await boxOf('Video 1'), list[0]) && Math.abs(list[0].width - before.width) > 5, say(await boxOf('Video 1'), list[0]));
await page.setViewportSize({ width: 1000, height: 700 }); await settle();

// Three at most.
for (const n of [2, 3]) { await card(`Video ${n}`).locator('img').click(); await until(async () => (await players()).length === n); }
list = await players();
check('three players at once, each over its own card', list.length === 3 && (await Promise.all([1, 2, 3].map(async (n, i) => near(await boxOf(`Video ${n}`), list[i])))).every(Boolean), list.map((p) => p.address.slice(30, 41)).join(' '));
await card('Video 4').locator('img').click();
await until(async () => (await players()).some((p) => /aaaaaaaaaa4/.test(p.address)));
await settle(); list = await players();
check('a fourth ends the oldest: still three, the first one gone', list.length === 3 && !list.some((p) => /aaaaaaaaaa1/.test(p.address)) && [2, 3, 4].every((n) => list.some((p) => p.address.includes(`aaaaaaaaaa${n}`))), list.map((p) => p.address.slice(30, 41)).join(' '));
{ const first = await boxOf('Video 1'); check('where the ended one was, nothing covers the thumbnail any more', !list.some((p) => near(first, p)), say(first, null)); }

// Other sites, and the fallback.
await card('A clip').locator('img').click();
await until(async () => (await players()).some((p) => /tiktok/.test(p.address)));
await settle(); await settle(); list = await players();
const clip = list.find((p) => /tiktok/.test(p.address));
check('a TikTok item gets TikTok\'s embed, in a tall box the player follows', clip?.address === 'https://www.tiktok.com/embed/v2/7412345678901234567' && clip.height > clip.width * 1.5 && near(await boxOf('A clip'), clip), `${clip?.address} ${say(await boxOf('A clip'), clip)}`);
check('the app was told the oldest ended (still three)', list.length === 3 && !list.some((p) => /aaaaaaaaaa2/.test(p.address)));
await page.locator(`#players .player[data-player="${clip.id}"] .player-close`).click({ force: true });
await until(async () => !(await players()).some((p) => /tiktok/.test(p.address)));
await settle();
check('the close button ends a player, and the app puts its picture back as it was', (await players()).length === 2 && !(await card('A clip').locator('img').evaluate((img) => img.classList.contains('tall'))));
await card('A reel').locator('img').click();
await until(async () => (await players()).some((p) => /instagram/.test(p.address)));
list = await players();
check('an Instagram reel gets Instagram\'s embed; a closed player freed its place', list.length === 3 && list.some((p) => p.address === 'https://www.instagram.com/reel/CxYz_12-ab/embed'), list.map((p) => p.address).join(' '));
await card('Elsewhere').locator('img').click();
await until(() => page.locator('#pane').isVisible());
check('an address with no player is refused, and the app falls back to the pop-up', (await page.locator('#pane').isVisible()) && (await players()).length === 3 && !(await players()).some((p) => /vimeo/.test(p.address)), await page.locator('#pane-site').innerText());
await page.locator('#pane-close').click();
const refusal = await setup.evaluate(() => new Promise((resolve) => chrome.runtime.sendMessage({ type: 'oa-app-inspect', app: 'my-feed' }, resolve)));
const refused = refusal?.calls?.find((c) => c.method === 'player' && c.result.startsWith('REFUSED'));
check('the refusal says why and what to do instead', /no inline player/.test(refused?.result ?? '') && /oa\.view/.test(refused?.result ?? ''), refused?.result);
await card('Video 1').locator('.title').click();
await until(() => page.locator('#pane').isVisible());
check('pressing a card\'s text still opens the pop-up, above the players', (await page.locator('#pane').isVisible()) && (await page.evaluate(() => { const pane = document.getElementById('pane').getBoundingClientRect(); const top = document.elementFromPoint(pane.x + pane.width / 2, pane.y + 10); return Boolean(top?.closest('#pane')); })));
await page.locator('#pane-close').click();

// The box goes away.
await app.locator('.chip', { hasText: 'TikTok' }).click();
await until(async () => (await players()).length === 0);
check('when the app redraws and the boxes are gone, the players are removed', (await players()).length === 0 && (await app.locator('.card').count()) === 1);
await card('A clip').locator('img').click();
await until(async () => (await players()).length === 1);
check('and a new one can start afterwards', (await players()).length === 1);

// A dialog of the app's own: the browser draws players above the app's whole page, so they step aside.
await app.locator('.chip').first().click();
await until(async () => (await app.locator('.card').count()) === 7);
await until(async () => (await players()).length === 0);
await card('Video 1').locator('img').click();
const video1 = () => page.frames().find((f) => /embed\/aaaaaaaaaa1/.test(f.url()));
const sound = () => video1()?.evaluate(() => ({ playing: !a.paused, other: !b.paused, at: a.currentTime })).catch(() => null);
await until(async () => (await sound())?.playing);
const drawnNow = () => page.evaluate(() => [...document.querySelectorAll('#players .player')].map((n) => getComputedStyle(n).visibility).join());
const loads = embeds;
check('to begin with it is drawn and playing', (await drawnNow()) === 'visible' && (await sound())?.playing === true);
await app.evaluate(() => { window.w = oa.ui.modal({ title: 'A window' }, 'Some words'); });
await until(async () => (await sound())?.playing === false);
check('oa.ui.modal opens: the player is hidden and paused, not taken away', (await drawnNow()) === 'hidden' && (await sound())?.playing === false && (await players()).length === 1, `${await drawnNow()} ${JSON.stringify(await sound())}`);
const heldAt = (await sound()).at;
await app.locator('.oa-modal-head button').click();
await until(async () => (await sound())?.playing);
let heard = await sound();
check('it closes: the same player is back where it was and plays on; what was not playing is not started', (await drawnNow()) === 'visible' && heard.playing && !heard.other && heard.at >= heldAt && embeds === loads, `${JSON.stringify(heard)} loads ${embeds - loads}`);
await app.evaluate(() => { window.w = oa.ui.modal({ title: 'A drawer', side: true }, 'Some words'); });
await until(async () => (await drawnNow()) === 'hidden');
await video1().evaluate(() => location.reload()); await until(() => embeds > loads); await sleep(1200);
check('a drawer does the same, also to a video that only starts while it is open', (await drawnNow()) === 'hidden' && (await sound())?.playing === false, JSON.stringify(await sound()));
await app.evaluate(() => w.close()); await until(async () => (await sound())?.playing);
check('and it starts when the drawer closes', (await drawnNow()) === 'visible' && (await sound())?.playing === true);
const over = await boxOf('Video 1');
await app.evaluate((at) => { const d = document.createElement('div'); d.setAttribute('role', 'dialog'); d.style.cssText = `position:fixed;inset:0;z-index:50;background:#0008`; const b = document.createElement('button'); b.style.cssText = `position:fixed;left:${at.x}px;top:${at.y}px;width:${at.width}px;height:${at.height}px`; b.textContent = 'Close it'; b.onclick = () => d.remove(); d.append(b); document.body.append(d); }, await app.evaluate(() => { const r = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes('Video 1')).querySelector('img').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }));
await until(async () => (await drawnNow()) === 'hidden');
await page.mouse.click(over.x + over.width / 2, over.y + over.height / 2); await settle();
check('a dialog the app made itself, right over the player: its button takes the press, then the player is back', (await app.locator('[role="dialog"]').count()) === 0 && (await drawnNow()) === 'visible');
await app.evaluate((url) => { const inside = document.createElement('div'); inside.style.cssText = 'inline-size:320px;block-size:180px'; window.w = oa.ui.modal({ title: 'With a player' }, inside); return oa.player(inside, url).then(() => {}); }, video(2));
await until(async () => (await drawnNow()) === 'hidden,visible');
check('a player inside the dialog is drawn; the one behind it is not', (await drawnNow()) === 'hidden,visible', await drawnNow());
await app.evaluate(() => w.close()); await until(async () => (await players()).length === 1); await settle();
check('that one ends with its dialog, and the other is back', (await drawnNow()) === 'visible', await drawnNow());
await page.close();

// Arabic, right to left, at a phone's width.
await setup.evaluate(() => chrome.storage.local.set({ config: { language: 'ar' } }));
await open();
await page.setViewportSize({ width: 390, height: 800 }); await settle();
await card('Video 2').locator('img').click();
await until(async () => (await players()).length === 1 && (await players())[0].address);
await settle(); list = await players();
check('in Arabic at phone width: right to left, the player over its box, the button named in Arabic', (await app.evaluate(() => document.documentElement.dir)) === 'rtl' && near(await boxOf('Video 2'), list[0]) && list[0].label === 'أغلق المشغّل', `${say(await boxOf('Video 2'), list[0])} ${list[0]?.label}`);
await app.evaluate(() => scrollBy(0, 90)); await settle();
list = await players();
check('and it follows the scroll there too', near(await boxOf('Video 2'), list[0]), say(await boxOf('Video 2'), list[0]));
check('no page errors and nothing blocked by a content security policy of ours', errors.length === 0, errors.join(' | '));
await context.close(); site.close();
console.log(results.every(Boolean) ? `ALL PASS (${results.length})` : `FAILED ${results.filter((r) => !r).length} of ${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
