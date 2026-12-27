// Pick by clicking: point at a part of the site instead of describing it.
// "Pick" in the OpenAgent box starts it: the part under the pointer is
// outlined with a small label, a click chooses it (the site's own click does
// not happen), Escape cancels, arrow up widens to the parent and arrow down
// narrows back. With the keyboard alone: Tab through the page, Enter chooses.
// After a pick the box offers "Hide this", which needs no model, and a field
// for anything else, which goes to the agent with the picked part's details.
//
// This file draws inside the widget's closed shadow root (content/widget.js
// hands it over), reads the page and checks selectors against it. Which
// selectors to try is decided by the engine in src/pick/engine.ts, which the
// worker puts in this page when Pick is first pressed.
(() => {
  if (window.top !== window || window.__openagentPick) return;

  let w = null; // what the widget handed over: host, root, card, form, t, ask, setOpen, busy
  let ui = null;
  let mode = 'idle'; // idle | picking | picked | hidden
  let current = null; // the element outlined while picking
  let hovered = null; // the element under the pointer or holding the focus
  let stack = []; // what arrow down goes back to
  let picked = null; // { el, one, all: { selector, members } | null, scope, label, kind }
  let hiddenSelector = '';
  let boxes = [];
  let timer = null;
  let watcher = null;

  const say = (key, ...args) => args.reduce((text, arg, index) => text.replace(`$${index + 1}`, String(arg)), w.t(`widget.pick.${key}`));
  const engine = () => globalThis.__openagentPickEngine;

  const CSS = `
    .pick { margin-block-end: 8px; display: grid; gap: 8px; }
    .pickbtn { inline-size: 100%; border: 1px dashed #b9b4d6; background: none; color: #4a3fd6; border-radius: 10px; padding: 7px 10px; font-weight: 600; text-align: start; }
    .pickbtn:hover, .pickbtn:focus-visible { background: #f0eef6; }
    .what { overflow-wrap: anywhere; }
    .what span { color: #676479; font-size: 13px; }
    .scope { display: flex; flex-wrap: wrap; gap: 4px 14px; border: none; padding: 0; margin: 0; }
    .scope label { display: flex; align-items: center; gap: 5px; cursor: pointer; }
    .scope input { margin: 0; accent-color: #4a3fd6; }
    .acts { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .hide { border: 1px solid #17151f; background: #17151f; color: #fff; border-radius: 10px; padding: 7px 12px; font-weight: 600; }
    .pickform input { flex: 1; min-inline-size: 0; border: 1px solid #dcd9e6; border-radius: 10px; padding: 8px 10px; background: #fff; color: inherit; outline: none; }
    .pickform input:focus { border-color: #4a3fd6; }
    .note { font-size: 13px; color: #676479; }
    .note.bad { color: #b3261e; }
    button:focus-visible, .scope input:focus-visible { outline: 2px solid #4a3fd6; outline-offset: 2px; }
    .card.oa-picking { display: none; }
    .card.oa-pick-on > form, .card.oa-pick-on > .out { display: none; }
    .oa-box { position: fixed; pointer-events: none; box-sizing: border-box; border: 2px solid #4a3fd6; background: rgba(74, 63, 214, .12); border-radius: 3px; }
    .oa-tag { position: fixed; pointer-events: none; background: #4a3fd6; color: #fff; font-size: 12px; line-height: 1.3; padding: 2px 6px; border-radius: 4px; white-space: nowrap; max-inline-size: 70vw; overflow: hidden; text-overflow: ellipsis; }
    .oa-hint { position: fixed; inset-block-start: 12px; inset-inline: 0; margin-inline: auto; inline-size: fit-content; max-inline-size: calc(100vw - 24px); display: flex; align-items: center; gap: 10px; background: #17151f; color: #fff; border-radius: 999px; padding-block: 6px; padding-inline: 14px 6px; font-size: 13px; box-shadow: 0 6px 20px rgba(20, 16, 60, .3); }
    .oa-hint.low { inset-block: auto 12px; }
    .oa-hint button { border: none; border-radius: 999px; background: #3a3750; color: #fff; padding: 4px 12px; flex: none; }
    @media (prefers-color-scheme: dark) {
      .pickbtn { color: #a79fff; border-color: #4a4660; }
      .pickbtn:hover, .pickbtn:focus-visible { background: #2a2738; }
      .what span, .note { color: #9a96ad; }
      .note.bad { color: #ff8a80; }
      .hide { background: #eeecf6; border-color: #eeecf6; color: #17151f; }
      .pickform input { background: #14121c; border-color: #353246; }
    }
  `;

  const make = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  };

  function attach(widget) {
    detach();
    w = widget;
    const style = make('style');
    style.textContent = CSS;
    const wrap = make('div', 'pick');
    const start = make('button', 'pickbtn', `⌖ ${say('start')}`);
    start.type = 'button';
    const what = make('div', 'what');
    const whatLead = make('span', '', `${say('picked')} `);
    const whatName = make('strong');
    what.append(whatLead, whatName);
    const scope = make('fieldset', 'scope');
    scope.setAttribute('aria-label', say('picked'));
    const radio = (value) => {
      const label = make('label');
      const input = make('input');
      input.type = 'radio';
      input.name = 'oa-pick-scope';
      input.value = value;
      const text = make('span');
      label.append(input, text);
      return { label, input, text };
    };
    const one = radio('one');
    const all = radio('all');
    one.text.textContent = say('one');
    scope.append(one.label, all.label);
    const acts = make('div', 'acts');
    const hide = make('button', 'hide', say('hide'));
    const again = make('button', 'link', say('again'));
    const undo = make('button', 'hide', say('undo'));
    hide.type = again.type = undo.type = 'button';
    acts.append(hide, undo, again);
    const form = make('form', 'pickform');
    const field = make('input');
    field.type = 'text';
    field.placeholder = say('what');
    field.setAttribute('aria-label', say('what'));
    const change = make('button', 'go', say('change'));
    change.type = 'submit';
    form.append(field, change);
    const note = make('div', 'note');
    note.setAttribute('role', 'status');
    note.setAttribute('aria-live', 'polite');
    wrap.append(start, what, scope, acts, form, note);
    const hint = make('div', 'oa-hint');
    const cancel = make('button', '', say('cancel'));
    cancel.type = 'button';
    hint.append(make('span', '', say('hint')), cancel);
    const tag = make('div', 'oa-tag');
    hint.hidden = tag.hidden = true;
    w.card.insertBefore(wrap, w.form);
    w.root.append(style, hint, tag);
    ui = { style, wrap, start, what, whatName, scope, one, all, acts, hide, again, undo, form, field, note, hint, tag };

    start.addEventListener('click', begin);
    again.addEventListener('click', begin);
    cancel.addEventListener('click', () => finish(true));
    hide.addEventListener('click', hideIt);
    undo.addEventListener('click', undoIt);
    for (const { input } of [one, all]) {
      input.addEventListener('change', () => {
        if (!picked || !input.checked) return;
        picked.scope = input.value === 'all' && picked.all ? 'all' : 'one';
        render();
      });
    }
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') reset();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = field.value.trim();
      if (!text || !picked || w.busy()) return;
      const pick = details();
      field.value = '';
      reset();
      w.ask(text, { pick });
    });
    // Closing the box ends a pick: nothing stays outlined on the page.
    watcher = new MutationObserver(() => {
      if (w.card.hidden && (mode === 'picked' || mode === 'hidden')) reset();
      else render();
    });
    watcher.observe(w.card, { attributes: true, attributeFilter: ['hidden'] });
    render();
  }

  function detach() {
    if (!w) return;
    listen(false);
    clearInterval(timer);
    watcher?.disconnect();
    for (const node of [ui.style, ui.wrap, ui.hint, ui.tag, ...boxes]) node.remove();
    w = ui = picked = current = hovered = watcher = timer = null;
    boxes = [];
    stack = [];
    mode = 'idle';
  }

  // ------------------------------------------------------------ reading the page

  const attr = (el, name) => Element.prototype.getAttribute.call(el, name);
  const sameTag = (el) => (el.parentElement ? [...el.parentElement.children].filter((other) => other.localName === el.localName) : [el]);

  /** An element as the engine wants it: plain data, nothing of the page itself. */
  function describe(el) {
    const attrs = {};
    for (const { name, value } of [...el.attributes].slice(0, 40)) {
      if (name !== 'class' && name !== 'id' && name !== 'style') attrs[name] = value.slice(0, 200);
    }
    const same = sameTag(el);
    return { tag: el.localName, id: attr(el, 'id') || '', classes: [...el.classList].slice(0, 12), attrs, nth: same.indexOf(el) + 1, ofType: same.length };
  }

  /** From the element up to the child of <body>. */
  function chainOf(el) {
    const out = [];
    for (let node = el; node && node !== document.body && node !== document.documentElement; node = node.parentElement) out.push(node);
    return out;
  }

  /** What may be picked: a real element of the page, not the page as a whole and not this box. */
  function pickable(target) {
    if (!(target instanceof Element) || target === w.host) return null;
    if (target === document.body || target === document.documentElement) return null;
    // A shape inside a drawing is not what anyone means: take the drawing.
    return (target instanceof SVGElement && target.localName !== 'svg' && target.closest('svg')) || target;
  }

  const sameKind = (a, b) => {
    if (a.localName !== b.localName || (attr(a, 'role') || '') !== (attr(b, 'role') || '')) return false;
    if (!a.classList.length && !b.classList.length) return true;
    return [...a.classList].some((name) => b.classList.contains(name));
  };

  /**
   * The elements like this one: the nearest level, from the element upward,
   * that repeats among its siblings (list items, cards, shelves), and in each
   * of those the element standing where the picked one stands in its own.
   */
  function likeIt(el) {
    const els = chainOf(el);
    for (let level = 0; level < Math.min(els.length, 5); level++) {
      const top = els[level];
      if (!top.parentElement) break;
      const siblings = [...top.parentElement.children].filter((other) => sameKind(top, other));
      if (siblings.length < 2) continue;
      const steps = els.slice(0, level).reverse().map((node) => ({ tag: node.localName, nth: sameTag(node).indexOf(node) }));
      const members = siblings
        .map((sibling) => steps.reduce((node, step) => node && [...node.children].filter((child) => child.localName === step.tag)[step.nth], sibling))
        .filter(Boolean);
      if (members.length >= 2 && members.includes(el)) return { level, siblings, members };
    }
    return null;
  }

  /** What every member of a set shares, for the engine to name the set by. */
  function shared(siblings) {
    const [first] = siblings;
    const attrs = {};
    for (const { name, value } of [...first.attributes].slice(0, 40)) {
      if (name !== 'class' && name !== 'id' && name !== 'style' && siblings.every((other) => attr(other, name) === value)) attrs[name] = value.slice(0, 200);
    }
    return { classes: [...first.classList].filter((name) => siblings.every((other) => other.classList.contains(name))), attrs };
  }

  /** Whether a selector matches exactly these elements in the page as it is now. */
  function matchesExactly(selector, expected) {
    let found;
    try {
      found = document.querySelectorAll(selector);
    } catch {
      return false;
    }
    if (found.length !== expected.length) return false;
    const set = new Set(found);
    return expected.every((el) => set.has(el));
  }

  const squeeze = (text, max) => {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
  };
  const nameOf = (el) => squeeze(attr(el, 'aria-label') || attr(el, 'alt') || attr(el, 'title') || el.innerText || el.textContent || attr(el, 'placeholder') || attr(el, 'value'), 40);
  const kindOf = (el) => say(`kind.${engine().kindOf({ tag: el.localName, attrs: { role: attr(el, 'role') || '', type: attr(el, 'type') || '' } })}`);

  /** What the agent is told about the pick, so that it does not look for it. */
  function details() {
    const el = picked.el;
    const rect = el.getBoundingClientRect();
    const step = (node) => node.localName + (attr(node, 'id') ? `#${attr(node, 'id')}` : '') + [...node.classList].slice(0, 4).map((name) => `.${name}`).join('');
    return {
      site: location.hostname,
      selector: picked.one,
      allSelector: picked.all?.selector || '',
      allCount: picked.all?.members.length || 0,
      scope: picked.scope,
      tag: el.localName,
      label: picked.label,
      text: squeeze(el.innerText || el.textContent, 240),
      box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      path: chainOf(el).slice(0, 7).reverse().map(step).join(' > '),
      html: squeeze(el.outerHTML, 600),
    };
  }

  // ------------------------------------------------------------------- picking

  const BLOCKED = ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'auxclick', 'contextmenu'];
  const KEYS = ['keydown', 'keyup', 'keypress'];
  const ours = (event) => event.target === w.host;

  /** A press on the page while picking belongs to the pick: the site never sees it. */
  function onPress(event) {
    if (ours(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== 'click' || event.button !== 0) return;
    const target = pickable(event.target);
    choose(current && (target === hovered || !target) ? current : target);
  }

  function onMove(event) {
    // The hint gets out of the way of what it would cover: near the top it drops to the bottom, and back.
    if (event.clientY < 80) ui.hint.classList.add('low');
    else if (event.clientY > window.innerHeight - 80) ui.hint.classList.remove('low');
    if (ours(event)) return;
    const target = pickable(event.target);
    if (target === hovered) return;
    hovered = target;
    stack = [];
    outline(target);
  }

  function onFocus(event) {
    const target = pickable(event.target);
    if (!target) return;
    hovered = target;
    stack = [];
    outline(target);
  }

  function onKey(event) {
    if (!['Escape', 'ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) return;
    if (ours(event) && event.key !== 'Escape') return; // Enter on Cancel presses Cancel
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== 'keydown') return;
    if (event.key === 'Escape') return finish(true);
    if (event.key === 'Enter') return void (current && choose(current));
    if (!current) return;
    if (event.key === 'ArrowUp') {
      const parent = pickable(current.parentElement);
      if (!parent) return;
      stack.push(current);
      outline(parent);
    } else if (stack.length) {
      outline(stack.pop());
    }
  }

  function listen(on) {
    const act = on ? window.addEventListener : window.removeEventListener;
    for (const type of BLOCKED) act.call(window, type, onPress, true);
    for (const type of KEYS) act.call(window, type, onKey, true);
    act.call(window, 'mousemove', onMove, true);
    act.call(window, 'focusin', onFocus, true);
  }

  function outline(el) {
    current = el;
    place();
  }

  async function begin() {
    if (!w || w.busy()) return;
    if (!engine()) {
      // The worker puts the selector engine in this page the first time it is needed.
      const reply = await chrome.runtime.sendMessage({ type: 'oa-pick-start' }).catch(() => null);
      if (!w) return;
      if (!reply?.ok || !engine()) return tell(say('failed', reply?.error || ''), true);
    }
    reset();
    mode = 'picking';
    listen(true);
    render();
  }

  /** Ends pick mode. Cancelled, the box comes back as it was. */
  function finish(cancelled) {
    listen(false);
    current = hovered = null;
    stack = [];
    if (cancelled) {
      mode = 'idle';
      render();
      w.setOpen(true);
      ui.start.focus();
    }
  }

  function choose(el) {
    if (!el) return;
    const chain = chainOf(el).map(describe);
    const one = engine().candidates(chain).find((selector) => matchesExactly(selector, [el]));
    if (!one) {
      ui.tag.textContent = say('noSelector');
      return;
    }
    let all = null;
    const like = likeIt(el);
    if (like) {
      const withShared = chain.map((node, index) => (index === like.level ? { ...node, common: shared(like.siblings) } : node));
      const selector = engine().candidates(withShared, like.level).find((candidate) => matchesExactly(candidate, like.members));
      if (selector) all = { selector, members: like.members };
    }
    const name = nameOf(el);
    picked = { el, one, all, scope: 'one', kind: kindOf(el), label: `${kindOf(el)}${name ? ` “${name}”` : ''}` };
    finish(false);
    mode = 'picked';
    tell('');
    w.setOpen(true);
    render();
    ui.field.focus();
  }

  const chosenSelector = () => (picked.scope === 'all' && picked.all ? picked.all.selector : picked.one);

  async function hideIt() {
    if (!picked) return;
    const selector = chosenSelector();
    const reply = await chrome.runtime.sendMessage({ type: 'oa-pick-hide', selector }).catch(() => null);
    if (!w || !picked) return;
    if (!reply?.ok) return tell(say('failed', reply?.error || ''), true);
    hiddenSelector = selector;
    mode = 'hidden';
    tell(say('hidden'));
    render();
    ui.undo.focus();
  }

  async function undoIt() {
    if (!picked || !hiddenSelector) return;
    const reply = await chrome.runtime.sendMessage({ type: 'oa-pick-undo', selector: hiddenSelector }).catch(() => null);
    if (!w || !picked) return;
    if (!reply?.ok) return tell(say('failed', reply?.error || ''), true);
    hiddenSelector = '';
    mode = 'picked';
    tell(say('restored'));
    render();
    ui.hide.focus();
  }

  function reset() {
    listen(false);
    mode = 'idle';
    picked = current = hovered = null;
    hiddenSelector = '';
    stack = [];
    if (ui) tell('');
    render();
  }

  function tell(text, bad = false) {
    ui.note.textContent = text;
    ui.note.classList.toggle('bad', bad);
    ui.note.hidden = !text;
  }

  // ------------------------------------------------------------------- drawing

  /** Outlines follow what they mark. They are placed by measured window coordinates, which have no direction. */
  function place() {
    if (!ui) return;
    const marked = mode === 'picking' ? (current ? [current] : []) : mode === 'picked' ? (picked.scope === 'all' && picked.all ? picked.all.members : [picked.el]) : [];
    const shown = marked.filter((el) => el.isConnected).slice(0, 60);
    while (boxes.length < shown.length) {
      const box = make('div', 'oa-box');
      w.root.append(box);
      boxes.push(box);
    }
    boxes.forEach((box, index) => {
      const el = shown[index];
      box.hidden = !el;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      Object.assign(box.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    });
    const first = mode === 'picking' ? shown[0] : null;
    ui.tag.hidden = !first;
    if (first) {
      const rect = first.getBoundingClientRect();
      ui.tag.textContent = `${kindOf(first)} · ${Math.round(rect.width)} × ${Math.round(rect.height)}`;
      const top = rect.top >= 24 ? rect.top - 22 : Math.min(rect.bottom + 2, window.innerHeight - 22);
      Object.assign(ui.tag.style, { left: `${Math.max(2, Math.min(rect.left, window.innerWidth - 160))}px`, top: `${Math.max(2, top)}px` });
    }
  }

  function render() {
    if (!ui) return;
    const on = mode === 'picked' || mode === 'hidden';
    w.card.classList.toggle('oa-picking', mode === 'picking');
    w.card.classList.toggle('oa-pick-on', on);
    ui.hint.hidden = mode !== 'picking';
    ui.start.hidden = mode !== 'idle';
    ui.what.hidden = !on;
    ui.scope.hidden = mode !== 'picked' || !picked?.all;
    ui.acts.hidden = !on;
    ui.hide.hidden = mode !== 'picked';
    ui.undo.hidden = mode !== 'hidden';
    ui.form.hidden = mode !== 'picked';
    ui.note.hidden = !ui.note.textContent;
    if (picked) {
      ui.whatName.textContent = picked.label;
      ui.one.input.checked = picked.scope === 'one';
      ui.all.input.checked = picked.scope === 'all';
      if (picked.all) ui.all.text.textContent = say('all', picked.all.members.length);
    }
    clearInterval(timer);
    // Pages move under an outline (scrolling, images arriving), so it is placed again while it shows.
    timer = mode === 'picking' || mode === 'picked' ? setInterval(place, 200) : null;
    place();
  }

  window.addEventListener('scroll', () => mode !== 'idle' && place(), { capture: true, passive: true });
  window.addEventListener('resize', () => mode !== 'idle' && place(), { passive: true });

  window.__openagentPick = { attach, detach, begin };
})();
