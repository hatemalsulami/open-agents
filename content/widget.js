// The OpenAgent button on every site: press it, say what you want done, and
// watch it happen on the page. The page cannot read or style it (closed
// shadow root); the service worker runs the request and sends back progress.
(() => {
  if (window.top !== window || window.__openagentWidget) return;
  window.__openagentWidget = true;

  const SITE = location.hostname;
  let port = null;
  let strings = {};
  let state = { running: false, step: '', say: '', error: '', asked: '' };
  let open = false;
  let host = null;
  let ui = null;

  const t = (key) => strings[key] || key;
  const send = (message) => {
    try {
      port?.postMessage(message);
    } catch {
      // the extension was reloaded; this page's widget is gone until the page reloads
    }
  };

  const CSS = `
    :host { all: initial; position: fixed; inset-block-end: 16px; inset-inline-end: 16px; z-index: 2147483646; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: #17151f; }
    * { box-sizing: border-box; font: inherit; }
    button { cursor: pointer; }
    .fab { inline-size: 44px; block-size: 44px; border-radius: 50%; border: none; background: #4a3fd6; color: #fff; font-size: 20px; box-shadow: 0 4px 14px rgba(20, 16, 60, .28); display: grid; place-items: center; transition: transform .12s; }
    .fab:hover { transform: scale(1.06); }
    .fab.busy { animation: pulse 1.2s ease-in-out infinite; }
    @keyframes pulse { 50% { box-shadow: 0 0 0 8px rgba(74, 63, 214, .18); } }
    .card { inline-size: min(340px, calc(100vw - 32px)); background: #fff; border: 1px solid #dcd9e6; border-radius: 14px; box-shadow: 0 10px 34px rgba(20, 16, 60, .22); padding: 12px; }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-block-end: 8px; }
    .head strong { font-weight: 650; }
    .icon { background: none; border: none; color: #676479; font-size: 18px; line-height: 1; padding: 2px 6px; border-radius: 6px; }
    .icon:hover { background: #f0eef6; }
    .out { margin-block-end: 8px; max-block-size: 40vh; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
    .asked { color: #676479; font-size: 13px; margin-block-end: 4px; }
    .step { color: #4a3fd6; font-size: 13px; display: flex; align-items: center; gap: 6px; }
    .dot { inline-size: 8px; block-size: 8px; border-radius: 50%; background: currentColor; animation: blink 1s ease-in-out infinite; flex: none; }
    @keyframes blink { 50% { opacity: .25; } }
    .error { color: #b3261e; }
    form { display: flex; gap: 6px; align-items: flex-end; }
    textarea { flex: 1; min-inline-size: 0; resize: none; border: 1px solid #dcd9e6; border-radius: 10px; padding: 8px 10px; background: #fff; color: inherit; outline: none; max-block-size: 120px; }
    textarea:focus { border-color: #4a3fd6; }
    .go { border: none; border-radius: 10px; padding: 8px 12px; background: #4a3fd6; color: #fff; font-weight: 600; }
    .go.stop { background: #17151f; }
    .foot { display: flex; justify-content: space-between; gap: 8px; margin-block-start: 8px; }
    .link { background: none; border: none; padding: 0; color: #676479; font-size: 12px; text-decoration: underline; }
    [hidden] { display: none !important; }
    @media (prefers-color-scheme: dark) {
      :host { color: #eeecf6; }
      .card { background: #1d1b27; border-color: #353246; }
      textarea { background: #14121c; border-color: #353246; }
      .icon:hover { background: #2a2738; }
      .asked, .icon, .link { color: #9a96ad; }
      .step { color: #a79fff; }
      .go.stop { background: #eeecf6; color: #17151f; }
      .error { color: #ff8a80; }
    }
    @media (prefers-reduced-motion: reduce) { .fab, .fab.busy, .dot { animation: none; transition: none; } }
  `;

  function build(dir) {
    host = document.createElement('openagent-widget');
    host.setAttribute('dir', dir);
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    const el = (tag, cls, text) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text) node.textContent = text;
      return node;
    };
    const fab = el('button', 'fab', '✦');
    fab.setAttribute('aria-label', t('widget.open'));
    fab.title = t('widget.open');
    const card = el('div', 'card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'OpenAgent');
    const head = el('div', 'head');
    const close = el('button', 'icon', '×');
    close.setAttribute('aria-label', t('widget.close'));
    head.append(el('strong', '', 'OpenAgent'), close);
    const out = el('div', 'out');
    const asked = el('div', 'asked');
    const step = el('div', 'step');
    const dot = el('span', 'dot');
    const stepText = el('span');
    step.append(dot, stepText);
    const say = el('div', 'say');
    const error = el('div', 'error');
    out.append(asked, step, say, error);
    const form = el('form');
    const input = el('textarea');
    input.rows = 1;
    input.placeholder = t('widget.placeholder');
    input.setAttribute('aria-label', t('widget.placeholder'));
    const go = el('button', 'go', t('widget.send'));
    go.type = 'submit';
    form.append(input, go);
    const foot = el('div', 'foot');
    const panel = el('button', 'link', t('widget.panel'));
    const hide = el('button', 'link', t('widget.hideHere'));
    panel.type = hide.type = 'button';
    foot.append(panel, hide);
    card.append(head, out, form, foot);
    root.append(style, card, fab);
    ui = { fab, card, out, asked, step, stepText, say, error, input, go };
    // Pick by clicking (content/picker.js) adds its own controls to this box.
    window.__openagentPick?.attach({ host, root, card, form, t, ask, setOpen, busy: () => state.running });

    fab.addEventListener('click', () => setOpen(true));
    close.addEventListener('click', () => setOpen(false));
    input.addEventListener('input', () => {
      input.style.blockSize = 'auto';
      input.style.blockSize = `${Math.min(input.scrollHeight, 120)}px`;
    });
    // Keys typed here are for the widget, not the site's shortcuts.
    for (const type of ['keydown', 'keyup', 'keypress']) card.addEventListener(type, (event) => event.stopPropagation());
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        form.requestSubmit();
      } else if (event.key === 'Escape') {
        setOpen(false);
      }
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (state.running) return send({ type: 'stop' });
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      input.style.blockSize = 'auto';
      ask(text);
    });
    // Opening the side panel needs the click itself, so it goes as a message, not through the port.
    panel.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'oa-widget-panel' }).catch(() => {}));
    hide.addEventListener('click', async () => {
      const { widget } = await chrome.storage.local.get('widget');
      const hiddenSites = [...new Set([...(widget?.hiddenSites || []), SITE])];
      await chrome.storage.local.set({ widget: { ...(widget || {}), hiddenSites } });
    });
    (document.body || document.documentElement).append(host);
    render();
  }

  /** Sends a request to the worker and shows it as running. `extra` rides along with it (a picked element). */
  function ask(text, extra = {}) {
    state = { running: true, step: t('widget.starting'), say: '', error: '', asked: text };
    render();
    link();
    send({ type: 'ask', text, ...extra });
  }

  function setOpen(value) {
    open = value;
    render();
    if (open) ui.input.focus();
  }

  function render() {
    if (!ui) return;
    const shown = open || state.running;
    ui.card.hidden = !shown;
    ui.fab.hidden = shown;
    ui.fab.classList.toggle('busy', state.running);
    ui.asked.textContent = state.asked;
    ui.asked.hidden = !state.asked;
    ui.step.hidden = !state.running;
    ui.stepText.textContent = state.step;
    ui.say.textContent = state.say;
    ui.error.textContent = state.error;
    ui.out.hidden = !state.asked && !state.say && !state.error;
    ui.go.textContent = state.running ? t('widget.stop') : t('widget.send');
    ui.go.classList.toggle('stop', state.running);
    ui.input.disabled = state.running;
    ui.out.scrollTop = ui.out.scrollHeight;
  }

  function remove() {
    window.__openagentPick?.detach();
    host?.remove();
    host = null;
    ui = null;
    try {
      port?.disconnect();
    } catch {
      // already gone
    }
    port = null;
  }

  // A link to the worker is held only while a request is running, so idle tabs
  // never keep the extension awake.
  function link() {
    if (port) return;
    try {
      port = chrome.runtime.connect({ name: 'widget' });
    } catch {
      return;
    }
    port.onMessage.addListener((message) => {
      if (message.type !== 'state') return;
      const wasRunning = state.running;
      state = { ...state, ...message.state };
      if (wasRunning && !state.running) open = true; // keep the answer on screen
      render();
      if (!state.running) {
        try {
          port?.disconnect();
        } catch {
          // already gone
        }
        port = null;
      }
    });
    port.onDisconnect.addListener(() => {
      port = null;
      if (state.running && host && chrome.runtime?.id) setTimeout(rejoin, 800);
    });
  }

  /** Pick up a request that is still running: after a page change, or a dropped link. */
  function rejoin() {
    link();
    send({ type: 'sync' });
  }

  let starting = false;
  async function start() {
    if (host || starting) return;
    starting = true;
    let reply;
    try {
      reply = await chrome.runtime.sendMessage({ type: 'oa-widget-init' });
    } catch {
      reply = null; // the extension was reloaded or removed
    }
    starting = false;
    if (!reply || host) return;
    strings = reply.strings || {};
    state = { ...state, ...(reply.state || {}) };
    build(reply.dir === 'rtl' ? 'rtl' : 'ltr');
    if (state.running) rejoin();
  }

  async function sync() {
    let widget;
    try {
      ({ widget } = await chrome.storage.local.get('widget'));
    } catch {
      return remove(); // the extension was reloaded or removed
    }
    const wanted = widget?.enabled !== false && !(widget?.hiddenSites || []).includes(SITE);
    if (wanted) start();
    else remove();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.widget) sync();
  });
  sync();
})();
