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
  let menu = false;
  let muted = false; // the mic, as the person left it
  let listening = false;
  let heardText = '';
  let voiceNote = ''; // why it is not listening, when there is something to say
  let voiceLang = 'en'; // what it listens for: 'en' or 'ar'
  let where = 'menu'; // where the heard words show: the list, or the box
  let auto = false; // it started listening by itself after an answer
  let spoken = false; // the running request was spoken, so its answer is read out
  const HOLD_MS = 500;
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
    :host { all: initial; position: fixed; bottom: 16px; right: 16px; z-index: 2147483646; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: #17151f; }
    * { box-sizing: border-box; font: inherit; }
    button { cursor: pointer; }
    .fab { inline-size: 44px; block-size: 44px; border-radius: 50%; border: none; background: #4a3fd6; color: #fff; font-size: 20px; box-shadow: 0 4px 14px rgba(20, 16, 60, .28); display: grid; place-items: center; transition: transform .12s; }
    .fab:hover { transform: scale(1.06); }
    .fab.held { box-shadow: 0 0 0 6px rgba(74, 63, 214, .3); }
    .fab { touch-action: none; user-select: none; -webkit-user-select: none; }
    /* The button and its row keep to the right edge in every language. */
    .bar { position: relative; display: flex; justify-content: flex-end; }
    .menu { position: absolute; bottom: 56px; right: 0; display: flex; flex-direction: column; align-items: stretch; gap: 6px; inline-size: max-content; max-inline-size: min(300px, calc(100vw - 32px)); }
    .heard { background: #17152b; color: #fff; border-radius: 14px; padding: 10px 12px; display: flex; align-items: center; gap: 10px; box-shadow: 0 6px 20px rgba(20, 16, 60, .3); font-size: 14px; line-height: 1.45; animation: pop .14s ease-out both; }
    .heard .words { flex: 1; min-inline-size: 0; overflow-wrap: anywhere; }
    .lang { flex: none; min-inline-size: 34px; block-size: 28px; border-radius: 8px; border: 1px solid rgba(255, 255, 255, .28); background: transparent; color: #fff; font-size: 12px; font-weight: 600; padding: 0 6px; }
    .lang:hover, .lang:focus-visible { background: rgba(255, 255, 255, .14); outline: none; }
    .talk { flex: none; inline-size: 36px; block-size: 36px; border-radius: 50%; border: 1px solid #dcd9e6; background: #fff; display: grid; place-items: center; padding: 0; }
    .talk svg { inline-size: 18px; block-size: 18px; fill: none; stroke: #4a3fd6; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
    .talk.on { background: #4a3fd6; border-color: #4a3fd6; animation: pulse 1.2s ease-in-out infinite; }
    .talk.on svg { stroke: #fff; }
    .bars { display: inline-flex; align-items: center; gap: 3px; block-size: 18px; flex: none; }
    .bars i { inline-size: 3px; block-size: 6px; border-radius: 2px; background: #8f86ff; }
    .heard.on .bars i { animation: wave .9s ease-in-out infinite; }
    .heard.on .bars i:nth-child(2) { animation-delay: .15s; }
    .heard.on .bars i:nth-child(3) { animation-delay: .3s; }
    .heard.on .bars i:nth-child(4) { animation-delay: .45s; }
    @keyframes wave { 0%, 100% { block-size: 5px; } 50% { block-size: 18px; } }
    .act { display: flex; align-items: center; gap: 10px; min-block-size: 40px; padding: 8px 12px; border-radius: 12px; border: 1px solid #dcd9e6; background: #fff; color: #1a1830; font-size: 14px; text-align: start; box-shadow: 0 3px 10px rgba(20, 16, 60, .14); animation: pop .14s ease-out both; }
    .act:hover, .act:focus-visible { background: #f0eeff; border-color: #4a3fd6; outline: none; }
    .act svg { inline-size: 18px; block-size: 18px; flex: none; fill: none; stroke: #4a3fd6; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
    .act.off svg { stroke: #c0392b; }
    @keyframes pop { from { opacity: 0; transform: translateY(8px); } }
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
      .act { background: #1d1b27; border-color: #353246; color: #ecebf5; }
      .act:hover, .act:focus-visible { background: #2a2738; }
      .act svg { stroke: #a79fff; }
      .talk { background: #1d1b27; border-color: #353246; }
      .talk svg { stroke: #a79fff; }
      .asked, .icon, .link { color: #9a96ad; }
      .step { color: #a79fff; }
      .go.stop { background: #eeecf6; color: #17151f; }
      .error { color: #ff8a80; }
    }
    @media (prefers-reduced-motion: reduce) { .fab, .fab.busy, .dot, .act, .heard, .heard.on .bars i { animation: none; transition: none; } }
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
    fab.setAttribute('aria-label', t('widget.fabTitle'));
    fab.title = t('widget.fabTitle');
    fab.setAttribute('aria-haspopup', 'true');
    // What one press offers, top to bottom. Add an entry to add an action.
    const ICONS = {
      mic: 'M12 4a3 3 0 0 1 3 3v4a3 3 0 0 1-6 0V7a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v3',
      micOff: 'M9 9v2a3 3 0 0 0 5 2.2M15 10V7a3 3 0 0 0-5.7-1.3M6 11a6 6 0 0 0 9.6 4.8M18 11a6 6 0 0 1-.4 2.1M12 17v3M4 4l16 16',
      ask: 'M4 7h16v10H4zM7 10h.01M10 10h.01M13 10h.01M16 10h.01M8 14h8',
      pick: 'M5 3l14 8-6 2-2 6z',
      summarize: 'M5 7h14M5 12h14M5 17h9',
    };
    const ACTIONS = [
      { id: 'mic', run: () => setMuted(!muted), keep: true },
      { id: 'ask', run: () => setOpen(true) },
      { id: 'pick', run: () => { setOpen(true); window.__openagentPick?.begin?.(); } },
      { id: 'summarize', run: () => ask(t('widget.act.summarizePrompt')) },
    ];
    const row = el('div', 'menu');
    row.setAttribute('role', 'menu');
    const heard = el('div', 'heard');
    heard.setAttribute('role', 'status');
    heard.setAttribute('aria-live', 'polite');
    const bars = el('span', 'bars');
    for (let i = 0; i < 4; i++) bars.append(el('i'));
    const words = el('span', 'words');
    const langChip = el('button', 'lang');
    langChip.type = 'button';
    langChip.title = t('widget.voice.lang');
    langChip.setAttribute('aria-label', t('widget.voice.lang'));
    langChip.addEventListener('click', async () => {
      voiceLang = voiceLang === 'ar' ? 'en' : 'ar';
      if (!muted) listen('menu');
      render();
      const { widget } = await chrome.storage.local.get('widget');
      await chrome.storage.local.set({ widget: { ...(widget || {}), voiceLang } });
    });
    heard.append(bars, words, langChip);
    row.append(heard);
    const acts = {};
    for (const action of ACTIONS) {
      const button = el('button', `act act-${action.id}`);
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', ICONS[action.id]);
      svg.append(path);
      const label = el('span', 'label', action.id === 'mic' ? '' : t(`widget.act.${action.id}`));
      button.append(svg, label);
      button.addEventListener('click', () => {
        if (!action.keep) setMenu(false);
        action.run();
      });
      acts[action.id] = { button, path, label };
      row.append(button);
    }
    const bar = el('div', 'bar');
    bar.append(row, fab);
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
    const talk = el('button', 'talk');
    talk.type = 'button';
    talk.title = t('widget.voice.mic');
    talk.setAttribute('aria-label', t('widget.voice.mic'));
    {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M12 4a3 3 0 0 1 3 3v4a3 3 0 0 1-6 0V7a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v3');
      svg.append(path);
      talk.append(svg);
    }
    // Pressing it while the answer is being read out cuts the reading and listens.
    talk.addEventListener('click', () => (listening ? hush() : listen('card'), render()));
    form.append(input, talk, go);
    const foot = el('div', 'foot');
    const panel = el('button', 'link', t('widget.panel'));
    const hide = el('button', 'link', t('widget.hideHere'));
    panel.type = hide.type = 'button';
    foot.append(panel, hide);
    card.append(head, out, form, foot);
    root.append(style, card, bar);
    ui = { fab, bar, row, heard, words, langChip, talk, acts, ICONS, card, out, asked, step, stepText, say, error, input, go };
    // Pick by clicking (content/picker.js) adds its own controls to this box.
    window.__openagentPick?.attach({ host, root, card, form, t, ask, setOpen, busy: () => state.running });

    // One press shows the row of actions. Holding the button opens the side panel: the
    // panel may only be opened by the person's own gesture, so it is asked for on release.
    let holdTimer = null;
    let held = false;
    const endHold = () => {
      clearTimeout(holdTimer);
      holdTimer = null;
      fab.classList.remove('held');
    };
    fab.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      held = false;
      holdTimer = setTimeout(() => {
        held = true;
        fab.classList.add('held');
      }, HOLD_MS);
    });
    fab.addEventListener('pointerup', () => {
      const wasHeld = held;
      endHold();
      if (wasHeld) {
        setMenu(false);
        chrome.runtime.sendMessage({ type: 'oa-widget-panel' }).catch(() => {});
      }
    });
    fab.addEventListener('pointerleave', endHold);
    fab.addEventListener('pointercancel', endHold);
    fab.addEventListener('contextmenu', (event) => event.preventDefault());
    fab.addEventListener('click', () => {
      if (held) {
        held = false; // that press was a hold, not a click
        return;
      }
      setMenu(!menu);
    });
    bar.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        setMenu(false);
        fab.focus();
      }
    });
    close.addEventListener('click', () => setOpen(false));
    input.addEventListener('input', () => {
      if (listening && where === 'card') hush(); // typing takes over from speaking
      speechSynthesis.cancel();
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
    hide.addEventListener('click', muteHere);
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

  /** Takes the button off this site until Settings brings it back. */
  async function muteHere() {
    const { widget } = await chrome.storage.local.get('widget');
    const hiddenSites = [...new Set([...(widget?.hiddenSites || []), SITE])];
    await chrome.storage.local.set({ widget: { ...(widget || {}), hiddenSites } });
  }

  // A press anywhere else on the page closes the row.
  const outside = (event) => {
    if (menu && event.target !== host) setMenu(false);
  };
  function setMenu(value) {
    menu = value;
    document.removeEventListener('pointerdown', outside, true);
    if (menu) document.addEventListener('pointerdown', outside, true);
    // Opening it is asking to be heard; closing it throws away what was heard so far.
    if (menu && !muted) listen('menu');
    else if (!menu) hush();
    render();
  }

  const voiceSend = (type) => chrome.runtime.sendMessage({ type }).catch(() => {});
  function listen(target = 'menu', byItself = false) {
    speechSynthesis.cancel();
    where = target;
    auto = byItself;
    heardText = '';
    voiceNote = '';
    listening = true;
    chrome.runtime.sendMessage({ type: 'oa-voice-start', lang: voiceLang }).catch(() => {});
  }
  function hush() {
    if (listening) voiceSend('oa-voice-stop');
    listening = false;
    heardText = '';
  }
  async function setMuted(value) {
    muted = value;
    voiceNote = '';
    if (muted) hush();
    else if (menu) listen('menu');
    render();
    const { widget } = await chrome.storage.local.get('widget');
    await chrome.storage.local.set({ widget: { ...(widget || {}), micMuted: muted } });
  }
  // A few things need no thinking: they are done on the spot.
  const QUICK = [
    [/^(scroll |go )?down$|^(انزل|نزل|نزّل|تحت)( تحت| شوي)?$/i, () => window.scrollBy({ top: innerHeight * 0.8, behavior: 'smooth' }), 'scroll'],
    [/^(scroll |go )?up$|^(اطلع|طلّع|فوق)( فوق| شوي)?$/i, () => window.scrollBy({ top: -innerHeight * 0.8, behavior: 'smooth' }), 'scroll'],
    [/^(scroll |go )?(to )?(the )?top$|^(أول|اول|بداية) الصفحة$/i, () => window.scrollTo({ top: 0, behavior: 'smooth' }), 'scroll'],
    [/^(scroll |go )?(to )?(the )?bottom$|^(آخر|اخر|نهاية) الصفحة$/i, () => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' }), 'scroll'],
    [/^(go )?back$|^(ارجع|رجوع)( ورا)?$/i, () => history.back(), 'back'],
    [/^(go )?forward$|^(قدام|للأمام)$/i, () => history.forward(), 'forward'],
    [/^(reload|refresh)( the| this)?( page)?$|^(حدّث|حدث|تحديث)( الصفحة)?$/i, () => location.reload(), 'reload'],
  ];

  /** What the hidden page heard, relayed by the worker. */
  function onVoice(message) {
    if (!host) return;
    if (!listening && (message.kind === 'interim' || message.kind === 'final')) return;
    const inBox = where === 'card';
    if (message.kind === 'interim') {
      heardText = message.text || '';
      if (inBox) ui.input.value = heardText;
    } else if (message.kind === 'final') {
      const text = (message.text || '').trim();
      listening = false;
      if (inBox) ui.input.value = '';
      if (text) {
        const quick = QUICK.find(([pattern]) => pattern.test(text.replace(/[.،؟?!]/g, '').trim()));
        if (quick && !inBox) {
          quick[1]();
          listen('menu'); // stay ready for the next one
          voiceNote = t(`widget.voice.did.${quick[2]}`);
          return render();
        }
        if (menu) setMenu(false);
        spoken = true;
        return ask(text, { voice: true });
      }
    } else if (message.kind === 'state') {
      listening = !!message.listening;
    } else if (message.kind === 'error') {
      listening = false;
      const code = message.code;
      if (inBox) ui.input.value = '';
      // Listening that started by itself after an answer gives up quietly.
      if (!(auto && code === 'no-speech')) {
        voiceNote = code === 'not-allowed' || code === 'service-not-allowed' ? t('widget.voice.needsMic') : code === 'no-speech' ? t('widget.voice.nothing') : code === 'network' ? t('widget.voice.offline') : t('widget.voice.failed');
        if (inBox && code !== 'no-speech') state = { ...state, error: voiceNote };
      }
    }
    render();
  }

  /** Reads an answer out, briefly, in the best voice this computer has, then listens for what comes next. */
  function speak(text) {
    const again = () => {
      if (host && open && !muted && !state.running && !listening) {
        listen('card', true);
        render();
      }
    };
    if (!text || muted || !('speechSynthesis' in window)) return again();
    const arabic = /[\u0600-\u06FF]/.test(text);
    const lang = arabic ? 'ar' : 'en';
    const rank = (voice) => (/premium/i.test(voice.name) ? 8 : 0) + (/enhanced|natural|neural/i.test(voice.name) ? 6 : 0) + (/google/i.test(voice.name) ? 3 : 0) + (/samantha|daniel|karen|majed|maged|tarik|laila/i.test(voice.name) ? 1 : 0) + (arabic && /SA/i.test(voice.lang) ? 1 : 0) - (/compact|eloquence|novelty/i.test(voice.voiceURI + voice.name) ? 5 : 0);
    const voice = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith(lang)).sort((a, b) => rank(b) - rank(a))[0];
    // Two sentences at most: the rest is on screen.
    const brief = (text.match(/[^.!?؟]+[.!?؟]?/g) || [text]).slice(0, 2).join(' ').slice(0, 320);
    const utterance = new SpeechSynthesisUtterance(brief);
    utterance.lang = voice?.lang || (arabic ? 'ar-SA' : 'en-US');
    if (voice) utterance.voice = voice;
    utterance.onend = again;
    utterance.onerror = again;
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  }
  speechSynthesis.getVoices(); // the list loads late: ask for it early

  function setOpen(value) {
    open = value;
    if (!open) {
      speechSynthesis.cancel();
      if (where === 'card') hush();
    }
    if (open && menu) setMenu(false);
    render();
    if (open) ui.input.focus();
  }

  function render() {
    if (!ui) return;
    const shown = open || state.running;
    ui.card.hidden = !shown;
    ui.bar.hidden = shown;
    ui.row.hidden = !menu;
    ui.heard.classList.toggle('on', listening && where === 'menu');
    ui.words.textContent = heardText || voiceNote || (muted ? t('widget.voice.muted') : t('widget.voice.listening'));
    ui.langChip.textContent = voiceLang === 'ar' ? 'ع' : 'EN';
    ui.talk.classList.toggle('on', listening && where === 'card');
    ui.talk.hidden = state.running;
    ui.acts.mic.label.textContent = t(muted ? 'widget.act.micOn' : 'widget.act.micOff');
    ui.acts.mic.path.setAttribute('d', muted ? ui.ICONS.micOff : ui.ICONS.mic);
    ui.acts.mic.button.classList.toggle('off', muted);
    ui.acts.mic.button.setAttribute('aria-pressed', String(muted));
    ui.fab.setAttribute('aria-expanded', String(menu));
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
      if (wasRunning && !state.running) {
        open = true; // keep the answer on screen
        if (spoken) speak(state.say);
        spoken = false;
      }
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

  let pendingLang = false; // no listening language chosen yet: follow the panel's language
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
    if (pendingLang && (reply.lang === 'ar' || reply.lang === 'en')) voiceLang = reply.lang;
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
    muted = widget?.micMuted === true;
    if (widget?.voiceLang === 'ar' || widget?.voiceLang === 'en') voiceLang = widget.voiceLang;
    else if (!host) pendingLang = true;
    if (wanted) start().then(render);
    else remove();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.widget) sync();
  });
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'oa-voice') onVoice(message);
  });
  window.addEventListener('pagehide', () => hush());
  sync();
})();
