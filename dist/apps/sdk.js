import { KIT_CSS, KIT_GUIDE, KIT_SOURCE } from './kit.js';
// The small library every app gets as `window.oa`. It is injected ahead of the
// app's own page inside the sandbox and only relays requests to the broker.
export const SDK_SOURCE = `(() => {
  const pending = new Map();
  let next = 0;
  addEventListener('message', (event) => {
    if (event.source !== parent) return;
    const message = event.data;
    if (!message || message.type !== 'oa:reply') return;
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.ok) waiter.resolve(message.value);
    else waiter.reject(new Error(message.error));
  });
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, { resolve, reject });
    parent.postMessage({ type: 'oa:call', id, method, params }, '*');
  });
  // What went wrong in the app, kept so that whoever built it can be told.
  const problems = [];
  const note = (text) => { if (problems.length < 12) problems.push(String(text).slice(0, 300)); };
  addEventListener('error', (event) => note(event.message + (event.lineno ? ' (line ' + event.lineno + ')' : '')));
  addEventListener('unhandledrejection', (event) => note('Unhandled promise rejection: ' + ((event.reason && event.reason.message) || event.reason)));
  const consoleError = console.error.bind(console);
  console.error = (...args) => { note('console.error: ' + args.map(String).join(' ')); consoleError(...args); };
  // The host asks what the page looks like; the answer is a description, never the page itself.
  addEventListener('message', (event) => {
    if (event.source !== parent || !event.data || event.data.type !== 'oa:inspect') return;
    const root = document.documentElement;
    const body = document.body;
    // A slot for the person's own picture that they have not filled is not a broken picture.
    const images = [...document.images].filter((img) => !(unfilled && !img.getAttribute('src')));
    parent.postMessage({ type: 'oa:inspected', id: event.data.id, report: {
      problems: problems.slice(),
      title: document.title,
      lang: root.lang, dir: root.dir,
      text: body ? body.innerText.replace(/[ \\t]+/g, ' ').replace(/\\n\\s*\\n+/g, '\\n').trim().slice(0, 1400) : '',
      textLength: body ? body.innerText.trim().length : 0,
      elements: document.querySelectorAll('body *').length,
      controls: document.querySelectorAll('button, input, select, [role="button"]').length,
      images: images.length,
      imagesShown: images.filter((img) => img.complete && img.naturalWidth > 0).length,
      width: innerWidth,
      overflowsSideways: root.scrollWidth > innerWidth + 4,
      emptyColumns: (() => { const out = []; for (const table of document.querySelectorAll('table')) { const rows = [...table.querySelectorAll('tbody tr')]; if (rows.length < 3) continue; const heads = [...table.querySelectorAll('thead th')].map((th) => th.innerText.trim()); const width = Math.max(...rows.map((row) => row.cells.length)); for (let i = 0; i < width; i++) { const blank = rows.every((row) => { const cell = row.cells[i]; return !cell || (/^[\\s\u2014\u2013\\-–—.…]*$/.test(cell.innerText) && !cell.querySelector('img, svg, button, input, a')); }); if (blank && heads[i]) out.push(heads[i]); } } return out.slice(0, 8); })(),
      pageHeight: root.scrollHeight,
      look: (() => { try { return window.oa.ui.look(); } catch (error) { return null; } })(),
    } }, '*');
  });
  // The person's own pictures, kept per app under a name. A name is never an address.
  let unfilled = false;
  const own = (address) => { unfilled = !address; return address; };
  // What of an item is sent to the AI: its words, never its addresses.
  const textOf = (item) => typeof item === 'string' ? item
    : Object.entries(item || {}).filter(([key, value]) => typeof value === 'string' && value && key !== 'source' && !/^(https?:|data:)/i.test(value)).map(([, value]) => value).join(' — ');
  // Something the browser draws over a box of this page (a player, a piece of a
  // site). The box is measured here and followed for as long as the thing lives;
  // the page never holds the thing itself.
  // A sticky or fixed part of the page drawn over this point of the box (a header the box scrolls under).
  const coverAt = (element, x, y) => {
    let found = document.elementFromPoint(x, y);
    if (!found || found === element || element.contains(found) || found.contains(element)) return null;
    for (; found && found !== document.documentElement; found = found.parentElement) {
      const position = getComputedStyle(found).position;
      if (position === 'sticky' || position === 'fixed') return found.getBoundingClientRect();
    }
    return null;
  };
  // The dialog or drawer the person is looking at: the kit's oa.ui.modal, or one the app made. The last in the page is the one on top.
  const openDialog = () => [...document.querySelectorAll('dialog[open], .oa-modal, [role="dialog"], [role="alertdialog"], [aria-modal="true"]')]
    .filter((node) => node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && node.getBoundingClientRect().width > 0).pop();
  const boxOf = (element, dialog = openDialog()) => {
    const rect = element.getBoundingClientRect();
    const box = { x: rect.left, y: rect.top, width: rect.width, height: rect.height, radius: parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0, cutTop: 0, cutBottom: 0, covered: Boolean(dialog) && !dialog.contains(element) };
    if (box.covered) return box;
    const x = Math.min(Math.max(rect.left + rect.width / 2, 0), innerWidth - 1);
    const top = Math.max(rect.top, 0);
    const bottom = Math.min(rect.bottom, innerHeight);
    if (bottom - top < 2) return box;
    const above = coverAt(element, x, top + 1);
    const below = coverAt(element, x, bottom - 1);
    if (above) box.cutTop = Math.max(0, above.bottom - rect.top);
    if (below) box.cutBottom = Math.max(0, rect.bottom - below.top);
    return box;
  };
  const keyOf = (box) => [box.x, box.y, box.width, box.height, box.radius, box.cutTop, box.cutBottom, box.covered].join(',');
  // kind is 'player' or 'piece': the request, its '.close', and the 'oa:<kind>:move' and ':ended' messages.
  const follower = (kind) => {
    const live = new Map();
    const early = new Map(); // ended before this page heard that it had started
    let looping = false;
    const end = (id) => {
      const entry = live.get(id);
      if (!entry || entry.closing) return;
      entry.closing = true;
      call(kind + '.close', { id }).catch(() => {});
    };
    const watch = () => {
      if (!live.size) { looping = false; return; }
      const dialog = openDialog();
      for (const [id, entry] of live) {
        if (entry.closing) continue;
        const box = entry.element.isConnected ? boxOf(entry.element, dialog) : null;
        if (!box || box.width < 1 || box.height < 1) { end(id); continue; }
        const key = keyOf(box);
        if (key === entry.key) continue;
        entry.key = key;
        parent.postMessage({ type: 'oa:' + kind + ':move', id, box }, '*');
      }
      requestAnimationFrame(watch);
    };
    addEventListener('message', (event) => {
      if (event.source !== parent || !event.data || event.data.type !== 'oa:' + kind + ':ended') return;
      const entry = live.get(event.data.id);
      if (!entry) { early.set(event.data.id, event.data.reason); return; }
      live.delete(event.data.id);
      entry.done(event.data.reason);
    });
    return async (element, params) => {
      if (!(element instanceof Element) || !element.isConnected) throw new Error('oa.' + kind + ' needs an element that is on the page.');
      for (const [id, entry] of live) if (entry.element === element) end(id);
      const box = boxOf(element);
      const started = await call(kind, { ...params, box });
      let done;
      const ended = new Promise((resolve) => { done = resolve; });
      if (early.has(started.id)) { done(early.get(started.id)); early.delete(started.id); }
      else live.set(started.id, { element, done, closing: false, key: keyOf(box) });
      if (live.size && !looping) { looping = true; requestAnimationFrame(watch); }
      return { started, ended, close: () => { end(started.id); return ended; } };
    };
  };
  window.oa = {
    info: () => call('app.info'),
    adapters: {
      run: (id) => call('adapters.run', { id }),
      last: (id) => call('adapters.last', { id }),
    },
    open: (url) => call('open', { url }),
    view: (url) => (url ? call('view', { url }) : call('view.close')),
    // The site's own player, drawn by the browser over a box of this page.
    player: (() => {
      const start = follower('player');
      return async (element, item) => {
        const { started, ended, close } = await start(element, { url: typeof item === 'string' ? item : item && item.url });
        return { site: started.site, ended, close };
      };
    })(),
    // A live, signed-in part of a real page, drawn over a box of this page. What
    // it shows is between the person and the site: this page only learns that it ended.
    piece: (() => {
      const start = follower('piece');
      return async (element, options) => {
        const { url, selector, height } = options || {};
        if (selector) {
          try { document.createDocumentFragment().querySelector(selector); }
          catch { throw new Error('"' + selector + '" is not a CSS selector.'); }
        }
        if (element instanceof HTMLElement) {
          if (height > 0) element.style.blockSize = height + 'px';
          else if (element.getBoundingClientRect().height < 1) element.style.blockSize = '320px';
        }
        const { ended, close } = await start(element, { url, selector });
        return { ended, close };
      };
    })(),
    image: (ref) => (/^https?:/i.test(String(ref)) ? call('image', { url: ref }) : call('pictures.get', { name: ref }).then(own)),
    storage: {
      get: (key) => call('storage.get', { key }),
      set: (key, value) => call('storage.set', { key, value }),
    },
    pickImage: (name, options) => call('pictures.pick', { name, maxSize: options && options.maxSize }).then((address) => { if (address) unfilled = false; return address; }),
    removeImage: (name) => call('pictures.remove', { name }),
    // (textOf, above the library: only the text of an item is ever sent to the AI.)
    // Items go in as they are (objects from a source, or plain texts) and come
    // back in the same order with .label and .why added; label is null where
    // the AI could not decide. Only the text of an item is sent, never its addresses.
    sort: async (items, question, labels) => {
      const list = Array.isArray(items) ? items : [];
      const answers = await call('model.sort', { items: list.map(textOf), question, labels });
      return list.map((item, index) => {
        const answer = answers[index] || { label: null, why: '' };
        return typeof item === 'string' ? { text: item, label: answer.label, why: answer.why } : { ...item, label: answer.label, why: answer.why };
      });
    },
    // A short brief of the items: {headline, points: [{text, items: [the items it rests on]}]}.
    brief: async (items, ask) => {
      const list = Array.isArray(items) ? items : [];
      const result = await call('model.brief', { items: list.map(textOf), ask });
      return { headline: result.headline, points: result.points.map((point) => ({ text: point.text, items: point.items.map((index) => list[index]).filter(Boolean) })) };
    },
    // Items about the same thing, together: [{title, items: [...]}], every item in exactly one group.
    group: async (items, by) => {
      const list = Array.isArray(items) ? items : [];
      const groups = await call('model.group', { items: list.map(textOf), by });
      return groups.map((entry) => ({ title: entry.title, items: entry.items.map((index) => list[index]).filter(Boolean) }));
    },
    job: (id) => call('jobs.info', { id }),
    act: (id, values) => call('jobs.run', { id, values }),
  };
})();`;
/**
 * The page handed to the sandbox: the kit's look, the library, the kit's
 * helpers, then the app as written. The doctype goes first so the page is
 * laid out by today's rules; the app's own is dropped.
 */
export const buildAppPage = (html) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${KIT_CSS}</style><script>${SDK_SOURCE}</script><script>${KIT_SOURCE}</script>` +
    html.replace(/^\s*<!doctype[^>]*>/i, '');
/** What an agent needs to know to write an app. Kept next to the library it describes. */
export const APP_GUIDE = 'An app is {"id":"calm-feed","name":"…","description":"one line","permissions":{"adapters":["youtube.subscriptions"]},"html":"<body>…</body>"}. ' +
    '"html" is ONE page with an inline <script> that builds it from the kit\'s components (oa.ui, below). It runs in a sandbox with NO network: no fetch, no external scripts, fonts, images, frames or embeds, and plain links do not work. ' +
    'It reaches the browser only through window.oa (already defined when the page loads): ' +
    'await oa.adapters.last(id) (instant, the saved reading) and await oa.adapters.run(id) (reads the site now in a background tab; seconds) → {ok, items, fetchedAt, problem}; problem is a sentence for the user, and it can come with ok true and items (the site changed and the source needs repairing): show it beside the items, never hide it (oa.ui.content does); items are flat objects of strings whose fields list_adapters shows, so call list_adapters BEFORE writing and use only fields it lists; ' +
    'await oa.image(url) → a data: address for <img src>, only for an address an adapter returned; ' +
    'await oa.view(url) shows the REAL item at an address an adapter returned (the video playing, the post with its replies) over your page, inside the same tab, with the user signed in; call it when the user clicks an item, so they stay in the app; oa.view(null) closes it; ' +
    'const player = await oa.player(box, item.url) plays the item INSIDE your page instead: the browser draws the site\'s own player (YouTube, X, Instagram or TikTok only) over the element box, keeps it there on scroll and resize, and takes it away when box leaves the page or on player.close(). Use it when the user wants a video to play inside the card: make box the thumbnail\'s place with the size the player should have (aspect-ratio 16/9; 9/16 for TikTok and reels) and call it from the click. ' +
    'It throws for any other address: catch that and call oa.view(url). At most 3 play at once and a fourth ends the oldest, so player.ended.then(() => { /* show the thumbnail again */ }); ' +
    'const piece = await oa.piece(box, { url: item.url, selector: "article", height: 420 }) shows a LIVE, signed-in part of a real page inside the element box: the real post, table or chart instead of a text copy, and what the user presses in it happens on the site; url is any https address on a site of your permissions.adapters (another site throws a sentence), selector is the part to show (leave it out for the whole page; use one you saw on the site with read_page), height is the box\'s height in pixels; at most 4 at once and a fifth ends the oldest (piece.ended resolves), so start one from a click or for the one item in focus, never for a whole list, and never cover the box with text of your own because your page cannot see what the piece shows. ' +
    'await oa.open(url) opens such an address in a new tab instead; ' +
    'await oa.storage.get(key) / oa.storage.set(key, value) keep small private state between visits. ' +
    'THE USER\'S OWN PICTURE (a background, a logo, a photo): const address = await oa.pickImage("background"); // call it ONLY from a click on your own button; the browser lets the user choose one picture, scales it down (longest side 1920; {maxSize: 800} for a smaller one), keeps it for this app under that name and resolves to a data: address, or null when they chose nothing; it rejects with a sentence to show when the file is not a picture. ' +
    'await oa.image("background") gives the kept picture back on every later visit (null when there is none) and await oa.removeImage("background") deletes it; use the address as <img src> or element.style.backgroundImage = "url(" + JSON.stringify(address) + ")". Never put the address in oa.storage or oa.saved (too large); at most 8 names per app. ' +
    'Only adapters listed in permissions.adapters can be read; if the site the user wants has none, build one first with save_adapter. A number on a dashboard is a source too: items are the tiles, with fields such as label and value. ' +
    'THREE THINGS AN APP MAY ASK FOR, each shown to the user before the app first runs. ' +
    '(1) THE USER\'S OWN AI READS THE ITEMS. Put "model": true in permissions. There are exactly three calls; pick by what the user asked for and never write your own rule, summary or duplicate-finder from keywords, counts, senders or matching titles (such rules are wrong in Arabic and in every case you did not think of): ' +
    '(a) "catch me up", a brief, a summary, what is going on, what is new, the gist -> const b = await oa.brief(items, "What is going on, in four points"); // resolves to {headline, points: [{text, items: [the items that point rests on]}]}. Draw the headline and the points at the top, and under each point the people or titles of its items. A count of items is NOT a brief. ' +
    '(b) the same thing told more than once, items about the same question, story, customer or topic put together -> const groups = await oa.group(items, "they are about the same question"); // resolves to [{title, items}], every item in exactly one group, biggest first. Draw one card per group: its title, its first item, and the rest under it or as "+N more". Grouping by source is NOT this. ' +
    '(c) each item marked, ranked or separated (needs me / noise, urgent, worth reading) -> const sorted = await oa.sort(items, "Which of these need a reply or an action from me?", ["needs you", "noise"]); // the third argument is an ARRAY of 2 to 6 label strings; you get the SAME items back in the SAME order, each with .label (one of your labels, or null where undecided) and .why (a few words to show under the item). ' +
    'For all three: pass the items exactly as oa.feed gave them (an array of the item objects, at most 60), never a string you built. Answers are remembered, so call them again freely after a refresh. They take seconds: draw the items first, then draw again when the answer arrives, and show the error text if one throws. A page may use two or all three together. ' +
    '(2) ACTING ON A SITE THROUGH A SAVED JOB. Put the job ids in permissions.jobs (call list_jobs; if the job does not exist, make it yourself in this same request, WITHOUT doing the action and without asking first: open one real item on the site, read_page, write_job with the item\'s address as an input, then dry_run_job and fix the job until every step is found; a job that has not passed its dry run is refused). ' +
    'const result = await oa.act("reply-post", { post: item.url, words: box.value }); // the input names are the job\'s own, from list_jobs. The user is shown the job and these exact values and must say yes; resolves to {ok, text}; show text when not ok. ' +
    'Call oa.act only from a click, never when the page loads; give the user a box to write or edit the words first; do not build your own confirmation, the browser shows one. This is the ONLY way an app can change anything on a site. ' +
    '(3) FRESH DATA WITHOUT BEING ASKED: add "refresh": {"at": "07:30"} or {"everyMinutes": 60} (15 at least) beside "permissions". The sources are then read in the background while the browser is open, and oa.feed shows the saved reading at once. ' +
    'START FROM THE COMPLETE EXAMPLE BELOW and change it into what was asked: keep its oa.ready, oa.strings, oa.feed and oa.ui components. ' +
    KIT_GUIDE +
    ' Rules: every visible text goes through oa.strings with "en" and "ar" (Saudi Arabic) entries, whatever language the user wrote in; use CSS logical properties; it must work from 360px wide to a full tab; never innerHTML with data from a site. ' +
    'Make it a real app, not a list: give it what the request implies (search, filters or tabs, grouping, sorting, marking or saving things, an empty state, each source’s problem shown). ' +
    'save_app runs the app and tells you what it shows and any errors: read that, and if anything is wrong or missing, fix just that part with edit_app (do not send the whole page again) BEFORE you answer the user. Then answer in two or three sentences saying what the app does; never paste code to the user.';
