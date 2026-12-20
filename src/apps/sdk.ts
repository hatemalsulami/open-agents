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
  window.oa = {
    info: () => call('app.info'),
    adapters: {
      run: (id) => call('adapters.run', { id }),
      last: (id) => call('adapters.last', { id }),
    },
    open: (url) => call('open', { url }),
    image: (url) => call('image', { url }),
    storage: {
      get: (key) => call('storage.get', { key }),
      set: (key, value) => call('storage.set', { key, value }),
    },
  };
})();`;

/** The page handed to the sandbox: the library first, then the app as written. */
export const buildAppPage = (html: string): string => `<script>${SDK_SOURCE}</script>${html}`;

/** What an agent needs to know to write an app. Kept next to the library it describes. */
export const APP_GUIDE =
  'An app is {"id":"calm-feed","name":"…","description":"…","permissions":{"adapters":["youtube.subscriptions"]},"html":"<!doctype html>…"}. ' +
  '"html" is one complete page with inline <style> and <script>; it runs in a sandbox with NO network, no external scripts, fonts or images, and no access to any site. ' +
  'It reaches data only through window.oa: await oa.info() → {lang, dir, adapters}; await oa.adapters.last(id) and await oa.adapters.run(id) → {ok, items, fetchedAt, problem} (items are flat objects of strings, see list_adapters for the fields; run opens the site in a background tab and takes a few seconds, last is instant); ' +
  'await oa.image(url) → a data: address usable as <img src> (only for addresses an adapter returned); await oa.open(url) opens a returned address in a tab (plain <a href> links do not work); await oa.storage.get(key) / oa.storage.set(key, value) keep small private state. ' +
  'Show adapters.last first, then offer a refresh button that calls adapters.run. Respect oa.info().dir, use CSS logical properties, support light and dark with prefers-color-scheme, and fit a 360px wide panel.';
