// OpenAgent content script — injected on demand by the background service worker.
// Provides page reading (an indexed outline of interactive elements) and input
// actions (click, type, select, scroll, key presses) for the agent loop.
//
// Everything here treats page content as untrusted data. The script never
// executes instructions found in the page; it only reports what it sees.

(() => {
  if (window.__openAgent) return;

  const state = {
    refs: new Map(), // "ref12" -> Element, rebuilt on every read_page
    refCounter: 0,
  };
  window.__openAgent = state;


  // ---------------------------------------------------------------- overlay
  //
  // Visible feedback on the page itself: a scanning sweep while the agent
  // reads, and a pulse around whatever it clicks or types into. Everything
  // lives in a shadow root so page styles cannot alter it and it cannot alter
  // the page — and it is pointer-events:none so it never intercepts a click.

  let overlayRoot = null;

  function ensureOverlay() {
    if (overlayRoot?.host?.isConnected) return overlayRoot;

    const host = document.createElement('div');
    host.id = '__openagent_overlay';
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    (document.body || document.documentElement).appendChild(host);

    overlayRoot = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      :host { pointer-events: none; }
      .frame {
        position: fixed; inset: 0; pointer-events: none;
        border: 2px solid rgba(124,108,245,.85);
        box-shadow: inset 0 0 22px rgba(124,108,245,.32);
        opacity: 0; transition: opacity .18s ease;
      }
      .frame.on { opacity: 1; }
      .sweep {
        position: fixed; left: 0; right: 0; height: 130px; pointer-events: none;
        background: linear-gradient(180deg, transparent, rgba(124,108,245,.28), transparent);
        opacity: 0; will-change: transform;
      }
      .sweep.on { opacity: 1; animation: scan 1.5s cubic-bezier(.4,0,.6,1) infinite; }
      @keyframes scan { from { transform: translateY(-130px); } to { transform: translateY(100vh); } }
      .badge {
        position: fixed; top: 14px; inset-inline-end: 14px; pointer-events: none;
        display: flex; align-items: center; gap: 8px;
        background: rgba(17,19,25,.92); color: #e8eaf0;
        font: 600 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        padding: 8px 13px; border-radius: 999px;
        box-shadow: 0 6px 22px rgba(0,0,0,.4);
        opacity: 0; transform: translateY(-6px); transition: opacity .18s, transform .18s;
        max-width: 320px;
      }
      .badge.on { opacity: 1; transform: none; }
      .badge .dot {
        width: 8px; height: 8px; border-radius: 50%; background: #7c6cf5;
        animation: pulse 1s ease-in-out infinite; flex: none;
      }
      @keyframes pulse { 50% { opacity: .25; transform: scale(.72); } }
      .badge .label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .spot {
        position: fixed; pointer-events: none; border-radius: 7px;
        border: 2px solid #7c6cf5; background: rgba(124,108,245,.16);
        box-shadow: 0 0 0 3px rgba(124,108,245,.22);
        animation: spot .9s ease-out forwards;
      }
      @keyframes spot {
        0% { opacity: 0; transform: scale(1.28); }
        22% { opacity: 1; transform: scale(1); }
        100% { opacity: 0; transform: scale(1); }
      }
      @media (prefers-reduced-motion: reduce) {
        .sweep.on { animation: none; opacity: .3; }
        .badge .dot, .spot { animation: none; }
        .spot { opacity: 1; }
      }
    `;

    const frame = document.createElement('div');
    frame.className = 'frame';
    const sweep = document.createElement('div');
    sweep.className = 'sweep';
    const badge = document.createElement('div');
    badge.className = 'badge';
    const dot = document.createElement('span');
    dot.className = 'dot';
    const label = document.createElement('span');
    label.className = 'label';
    badge.append(dot, label);

    overlayRoot.append(style, frame, sweep, badge);
    overlayRoot.__parts = { frame, sweep, badge, label };
    return overlayRoot;
  }

  let busyTimer = null;

  function showActivity(text, { scanning = false } = {}) {
    const { frame, sweep, badge, label } = ensureOverlay().__parts;
    label.textContent = text;
    badge.classList.add('on');
    frame.classList.add('on');
    sweep.classList.toggle('on', scanning);

    // Self-clearing: if the agent dies mid-step the page is not left glowing.
    clearTimeout(busyTimer);
    busyTimer = setTimeout(hideActivity, 8000);
  }

  function hideActivity() {
    if (!overlayRoot?.host?.isConnected) return;
    const { frame, sweep, badge } = overlayRoot.__parts;
    badge.classList.remove('on');
    frame.classList.remove('on');
    sweep.classList.remove('on');
  }

  // A pointer the person can follow: it travels to the thing the agent is
  // about to click or type in, so they see where it is acting. Only in a tab
  // they can see; a hidden tab gains nothing and its timers are slowed.
  let pointerNode = null;
  let pointerAt = null;
  let pointerIdle = null;
  function movePointerTo(el) {
    if (document.visibilityState !== 'visible') return Promise.resolve();
    const rect = el.getBoundingClientRect();
    const to = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    if (!pointerNode || !pointerNode.isConnected) {
      pointerNode = document.createElement('div');
      pointerNode.id = 'oa-pointer';
      pointerNode.setAttribute('aria-hidden', 'true');
      pointerNode.style.cssText =
        'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:28px;height:28px;margin:-3px 0 0 -3px;' +
        'transition:transform 260ms cubic-bezier(.2,.8,.2,1),opacity 300ms;will-change:transform;opacity:0;' +
        'filter:drop-shadow(0 2px 6px rgba(0,0,0,.35));';
      pointerNode.innerHTML =
        '<svg width="28" height="28" viewBox="0 0 28 28"><path d="M4 3l7.5 20 3-8.2 8.2-3z" fill="#5b45e0" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
      document.documentElement.appendChild(pointerNode);
      pointerAt = pointerAt || { x: window.innerWidth / 2, y: window.innerHeight * 0.8 };
      pointerNode.style.transform = `translate(${pointerAt.x}px, ${pointerAt.y}px)`;
      void pointerNode.offsetWidth; // start the journey from here, not from the corner
    }
    pointerNode.style.opacity = '1';
    pointerNode.style.transform = `translate(${to.x}px, ${to.y}px)`;
    pointerAt = to;
    clearTimeout(pointerIdle);
    pointerIdle = setTimeout(() => { if (pointerNode) pointerNode.style.opacity = '0'; }, 2500);
    return new Promise((resolve) => setTimeout(resolve, 280));
  }

  function flashElement(el) {
    const rect = el.getBoundingClientRect();
    const spot = document.createElement('div');
    spot.className = 'spot';
    spot.style.cssText = `top:${rect.top - 3}px; left:${rect.left - 3}px; width:${rect.width + 6}px; height:${rect.height + 6}px;`;
    ensureOverlay().appendChild(spot);
    setTimeout(() => spot.remove(), 950);
  }

  const INTERACTIVE_SELECTOR = [
    'a[href]', 'button', 'input', 'select', 'textarea', 'summary',
    '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]',
    '[role="combobox"]', '[role="listbox"]', '[role="menuitem"]', '[role="tab"]',
    '[role="switch"]', '[role="option"]', '[role="searchbox"]', '[role="textbox"]',
    '[contenteditable="true"]', '[onclick]',
  ].join(',');

  const OUTLINE_SELECTOR = `h1, h2, h3, ${INTERACTIVE_SELECTOR}`;

  function isVisible(el) {
    if (!el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  }

  // ---- finding what repeats on a page
  // A class worth putting in a selector: a readable name, not a generated hash
  // or a utility class with punctuation in it.
  const steadyClass = (name) =>
    /^[A-Za-z][A-Za-z0-9_-]{1,40}$/.test(name) && !/\d{3,}/.test(name) && !/^(css|sc|jsx|svelte|emotion|styled)-/i.test(name) &&
    !/^(is|has|js|active|selected|hover|focus|open|hidden|visible|first|last|odd|even)(-|$)/i.test(name) &&
    !/^(flex|grid|block|inline|relative|absolute|w|h|p|m|px|py|pt|pb|mx|my|mt|mb|gap|text|font|bg|border|rounded|items|justify|col|row|sm|md|lg|xl)(-|$)/i.test(name);
  const steadyClasses = (el) => [...el.classList].filter(steadyClass).slice(0, 2);
  const cssName = (el) => el.tagName.toLowerCase() + steadyClasses(el).map((name) => `.${CSS.escape(name)}`).join('');
  const ownText = (el) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();

  /** A selector for the group, checked against the page: the same elements, or close to it. */
  function groupSelector(members) {
    const wanted = new Set(members);
    const fits = (selector) => {
      let found;
      try { found = [...document.querySelectorAll(selector)]; } catch { return false; }
      const hits = found.filter((el) => wanted.has(el)).length;
      return hits >= members.length * 0.9 && found.length <= members.length * 1.25;
    };
    const own = cssName(members[0]);
    if (fits(own)) return own;
    // The same tag is used elsewhere: say where these ones live.
    for (let up = members[0].parentElement, depth = 0; up && up !== document.body && depth < 4; up = up.parentElement, depth += 1) {
      const anchor = up.id && /^[A-Za-z][\w-]{1,40}$/.test(up.id) && !/\d{3,}/.test(up.id) ? `#${CSS.escape(up.id)}` : steadyClasses(up).length ? cssName(up) : '';
      if (!anchor) continue;
      for (const joiner of [' > ', ' ']) if (fits(anchor + joiner + own)) return anchor + joiner + own;
    }
    return null;
  }

  /** A selector that finds this part first inside its item, or null when none of the simple ones does. */
  function partSelector(item, part) {
    const name = cssName(part);
    const first = (selector) => {
      try { return item.querySelector(selector) === part; } catch { return false; }
    };
    if (first(name)) return name;
    const parent = part.parentElement;
    const tag = part.tagName.toLowerCase();
    const nth = parent ? [...parent.children].filter((child) => child.tagName === part.tagName).indexOf(part) + 1 : 0;
    const options = [];
    if (parent && parent !== item) options.push(`${cssName(parent)} > ${name}`);
    if (nth > 0) options.push(`${name}:nth-of-type(${nth})`);
    if (parent && parent !== item && nth > 0) options.push(`${cssName(parent)} > ${tag}:nth-of-type(${nth})`);
    const simple = options.find(first);
    if (simple) return simple;
    // Last resort: the way down from the item, step by step. It always finds
    // this part, and holds as long as the items keep the same shape.
    const steps = [];
    for (let el = part; el && el !== item; el = el.parentElement) {
      const up = el.parentElement;
      if (!up) return null;
      steps.unshift(`${el.tagName.toLowerCase()}:nth-of-type(${[...up.children].filter((child) => child.tagName === el.tagName).indexOf(el) + 1})`);
      if (steps.length > 6) return null;
    }
    const path = `:scope > ${steps.join(' > ')}`;
    return first(path) ? path : null;
  }

  /** The parts found in most of the items, each with a selector relative to the item and a name. */
  function groupFields(members) {
    const sample = members.slice(0, 12);
    const seen = new Map(); // relative selector -> { hits, values, kind }
    const note = (selector, attr, value, hint) => {
      if (!value) return;
      const key = `${selector}|${attr || ''}`;
      const entry = seen.get(key) || { selector, attr, values: [], items: new Set(), hint };
      seen.set(key, entry);
      return entry;
    };
    sample.forEach((item, index) => {
      const parts = item.matches('a[href]') ? [item, ...item.querySelectorAll('*')] : [...item.querySelectorAll('*')];
      const taken = new Set();
      for (const part of parts) {
        if (part !== item && !isVisible(part) && part.tagName !== 'TIME') continue;
        const selector = part === item ? '' : partSelector(item, part);
        if (selector === null) continue; // a field reads the first match only, and this one cannot be told apart
        const tag = part.tagName.toLowerCase();
        const cls = part.className && typeof part.className === 'string' ? part.className : '';
        const add = (attr, value, hint) => {
          const key = `${selector}|${attr || ''}`;
          if (taken.has(key)) return;
          taken.add(key);
          const entry = note(selector, attr, value, hint);
          if (entry) {
            entry.items.add(index);
            entry.values.push(String(value));
            // Which link this text sits in, so a headline is paired with its own address.
            const link = part.closest('a[href]');
            if (!attr && link && (link === item || item.contains(link))) entry.link = link === item ? '' : partSelector(item, link);
          }
        };
        if (tag === 'a' && part.href && /^https?:/.test(part.href)) add('href', part.href, 'url');
        if (tag === 'img' && (part.currentSrc || part.src) && /^https?:/.test(part.currentSrc || part.src)) add('src', part.currentSrc || part.src, 'image');
        if (tag === 'time') add(part.dateTime ? 'datetime' : '', part.dateTime || ownText(part), 'time');
        const leaf = ![...part.children].some((child) => ownText(child).length > 0) || /^(a|h[1-6]|p|time|strong|b|span|em|small|label|td|th)$/.test(tag);
        const words = ownText(part);
        if (part !== item && leaf && words && words.length <= 600 && tag !== 'time' && tag !== 'img') {
          add('', words, /^h[1-6]$/.test(tag) || /title|headline|subject/i.test(cls) ? 'title'
            : /author|byline|user|channel|sender|who|name/i.test(cls) ? 'author'
            : /label|caption|kicker|category|tag/i.test(cls) ? 'label'
            : /price|amount|value|count|total|number|figure/i.test(cls) ? 'value'
            : /date|time|ago|when/i.test(cls) ? 'time' : 'text');
        }
      }
    });
    const enough = Math.max(2, Math.ceil(sample.length * 0.7));
    const kept = [...seen.values()].filter((entry) => entry.items.size >= enough);
    const varied = (entry) => new Set(entry.values).size > 1 || sample.length < 3;
    const average = (entry) => entry.values.reduce((sum, value) => sum + value.length, 0) / entry.values.length;
    const fields = {};
    const use = (name, entry) => {
      if (!entry || fields[name]) return false;
      fields[name] = { ...(entry.selector ? { sel: entry.selector } : {}), ...(entry.attr ? { attr: entry.attr } : {}) };
      entry.used = true;
      return true;
    };
    const texts = kept.filter((entry) => !entry.attr && varied(entry));
    const links = kept.filter((entry) => entry.attr === 'href' && varied(entry));
    // The headline: a marked title, else the link with the most to say, else the longest varied text.
    const linked = texts.filter((entry) => entry.link !== undefined && entry.link !== null && entry.hint !== 'label' && entry.hint !== 'author');
    const headline = texts.filter((entry) => entry.hint === 'title').sort((a, b) => b.items.size - a.items.size)[0]
      || linked.sort((a, b) => average(b) - average(a))[0];
    use('title', headline);
    use('url', links.find((link) => headline && headline.link !== undefined && link.selector === headline.link) || links.sort((a, b) => b.items.size - a.items.size)[0]);
    use('image', kept.find((entry) => entry.attr === 'src'));
    use('time', kept.find((entry) => entry.hint === 'time' && entry.attr === 'datetime') || kept.find((entry) => entry.hint === 'time' && varied(entry)));
    for (const hint of ['author', 'value', 'label']) use(hint, texts.filter((entry) => entry.hint === hint && !entry.used).sort((a, b) => b.items.size - a.items.size)[0]);
    // What is left that says something: body text, longest first, skipping parts that repeat a field already taken.
    const takenValues = () => new Set(Object.values(fields).map((field) => JSON.stringify(field)));
    let extra = 0;
    for (const entry of texts.filter((entry) => !entry.used).sort((a, b) => average(b) - average(a))) {
      if (extra >= 3 || Object.keys(fields).length >= 8) break;
      const same = [...seen.values()].some((other) => other.used && !other.attr && other.values.join('|') === entry.values.join('|'));
      if (same || takenValues().has(JSON.stringify({ sel: entry.selector }))) continue;
      use(!fields.title ? 'title' : extra === 0 ? 'text' : `text${extra + 1}`, entry);
      extra += 1;
    }
    return fields;
  }

  const readField = (item, field) => {
    const part = field.sel ? item.querySelector(field.sel) : item;
    if (!part) return null;
    const attr = field.attr;
    const value = !attr ? ownText(part) : attr === 'href' ? part.href : attr === 'src' ? part.currentSrc || part.src : part.getAttribute(attr);
    return value ? String(value).slice(0, 160) : null;
  };

  /**
   * Everything readable in the rows of a list, column by column: which selector
   * and attribute, and what it says in each row, as a source would read it.
   * Used to tell which of a page's lists shows the data the page loaded.
   */
  function readParts(members) {
    const rows = members.slice(0, 40);
    const clean = (value) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text && text.length <= 300 ? text : null; };
    const read = (row, sel, attr) => {
      const part = sel ? row.querySelector(sel) : row;
      if (!part) return null;
      return clean(!attr ? part.textContent : attr === 'href' || attr === 'src' ? (typeof part[attr] === 'string' && part[attr]) || part.getAttribute(attr) : part.getAttribute(attr));
    };
    const ways = new Map(); // "selector|attribute" -> { sel, attr, heading }
    // Rows differ (a missing badge, an extra note), so several are looked at.
    for (const row of new Set([0, 1, 2, Math.floor(rows.length / 2), rows.length - 1].map((at) => rows[at]).filter(Boolean))) {
      for (const part of [row, ...[...row.querySelectorAll('*')].slice(0, 80)]) {
        const sel = part === row ? '' : partSelector(row, part);
        if (sel === null) continue;
        const cell = part.closest('td, th');
        const heading = cell && row.contains(cell) ? clean(cell.closest('table')?.querySelector('tr')?.children[cell.cellIndex]?.textContent) : null;
        const note = (attr) => { if (ways.size < 120 && !ways.has(`${sel}|${attr}`)) ways.set(`${sel}|${attr}`, { ...(sel ? { sel } : {}), ...(attr ? { attr } : {}), ...(heading ? { heading } : {}) }); };
        // A part with no words of its own only says what its parts say, run together.
        if (clean(part.textContent) && isVisible(part) && [...part.childNodes].some((node) => node.nodeType === 3 && node.nodeValue.trim())) note('');
        for (const { name } of part.attributes) if (/^(href|src|datetime|title|value|data-[a-z0-9-]+)$/.test(name)) note(name);
      }
    }
    return { rows: rows.length, parts: [...ways.values()].map((way) => ({ ...way, values: rows.map((row) => read(row, way.sel, way.attr)) })) };
  }

  function suggestSources(most = 4, describe = null) {
    const groups = new Map();
    for (const el of document.body.querySelectorAll('article, li, tr, section, div, a, [role="listitem"], [role="row"], [role="article"]')) {
      if (el.closest('nav, header, footer, [role="navigation"], [role="banner"], [aria-hidden="true"], #__openagent')) continue;
      const words = ownText(el);
      if (words.length < 3 || words.length > 3000 || !isVisible(el)) continue;
      const tag = el.tagName.toLowerCase();
      if ((tag === 'div' || tag === 'section' || tag === 'a') && !steadyClasses(el).length) continue;
      // Grouped by what it is and where it sits, so two lists of the same tag stay apart.
      const key = `${cssName(el)}@${el.parentElement ? cssName(el.parentElement) : ''}`;
      (groups.get(key) || groups.set(key, []).get(key)).push(el);
    }
    const candidates = [];
    for (const members of groups.values()) {
      if (members.length < 3) continue;
      const outer = members.filter((el) => !members.some((other) => other !== el && other.contains(el)));
      if (outer.length < 3) continue;
      const selector = groupSelector(outer);
      if (!selector) continue;
      let all;
      try { all = [...document.querySelectorAll(selector)].filter(isVisible); } catch { continue; }
      const fields = groupFields(all);
      if (!Object.keys(fields).length) continue;
      const averageWords = all.reduce((sum, el) => sum + Math.min(ownText(el).length, 300), 0) / all.length;
      const linked = all.filter((el) => el.matches('a[href]') || el.querySelector('a[href]')).length / all.length;
      const score = Math.min(all.length, 40) * (20 + averageWords) * (0.6 + linked) * (1 + Math.min(Object.keys(fields).length, 5) / 5);
      candidates.push({ selector, members: all, fields, score });
    }
    candidates.sort((a, b) => b.score - a.score);
    // A list and the card inside each of its rows are one finding: keep the outer one.
    const chosen = [];
    for (const candidate of candidates) {
      const inside = chosen.some((other) => candidate.members.every((el) => other.members.some((outer) => outer.contains(el))) || other.members.every((el) => candidate.members.some((outer) => outer.contains(el))));
      if (!inside) chosen.push(candidate);
      if (chosen.length >= most) break;
    }
    if (describe) return chosen.map(describe);
    return {
      url: location.href,
      title: document.title,
      site: location.hostname.replace(/^www\./, ''),
      candidates: chosen.map((candidate) => ({
        items: candidate.selector,
        count: candidate.members.length,
        fields: candidate.fields,
        sample: candidate.members.slice(0, 3).map((item) => Object.fromEntries(Object.entries(candidate.fields).map(([name, field]) => [name, readField(item, field)]))),
      })),
    };
  }

  function truncate(text, max = 90) {
    text = (text || '').replace(/\s+/g, ' ').trim();
    return text.length > max ? text.slice(0, max - 1) + '…' : text;
  }

  function describeElement(el) {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role');
    let kind = role || tag;
    if (tag === 'input') kind = `input(${el.type || 'text'})`;
    if (tag === 'a') kind = 'link';

    const parts = [];
    const label =
      el.getAttribute('aria-label') ||
      // A field is known by its <label>; without it a form reads as a row of nameless boxes.
      truncate(el.labels?.[0]?.innerText) ||
      truncate(el.innerText) ||
      el.getAttribute('placeholder') ||
      el.getAttribute('alt') ||
      el.getAttribute('title') ||
      el.getAttribute('name') ||
      '';
    if (label) parts.push(`"${truncate(label)}"`);

    if (tag === 'input' || tag === 'textarea') {
      if (el.placeholder && el.placeholder !== label) parts.push(`placeholder="${truncate(el.placeholder, 50)}"`);
      if (el.value) parts.push(`value="${truncate(el.value, 50)}"`);
      if (el.checked) parts.push('checked');
    }
    if (tag === 'select') {
      const selected = el.selectedOptions[0];
      if (selected) parts.push(`selected="${truncate(selected.textContent, 50)}"`);
    }
    if (tag === 'a') {
      const href = el.getAttribute('href');
      if (href && !href.startsWith('javascript:')) parts.push(`href=${truncate(href, 80)}`);
    }
    if (el.disabled) parts.push('disabled');
    return { kind, detail: parts.join(' ') };
  }

  function readPage(input) {
    const filter = input.filter || 'interactive';
    showActivity('Reading this page…', { scanning: true });
    state.refs.clear();
    state.refCounter = 0;

    const lines = [
      `Page: ${truncate(document.title, 150)}`,
      `URL: ${location.href}`,
      `Scroll: ${Math.round(window.scrollY)}px of ${Math.max(0, document.documentElement.scrollHeight - window.innerHeight)}px`,
      '',
    ];

    const elements = document.querySelectorAll(filter === 'all' ? OUTLINE_SELECTOR : INTERACTIVE_SELECTOR);
    // The caller sets the budget from the model's context size: a small
    // on-device model cannot swallow a page like YouTube whole.
    let budget = Math.max(400, Number(input.max_chars) || 16000);
    const needle = (input.query || '').toLowerCase();
    let skipped = 0;

    for (const el of elements) {
      if (!isVisible(el)) continue;
      let line;
      const tag = el.tagName.toLowerCase();
      if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
        line = `${'#'.repeat(Number(tag[1]))} ${truncate(el.innerText, 120)}`;
      } else {
        const ref = `ref${++state.refCounter}`;
        state.refs.set(ref, el);
        const { kind, detail } = describeElement(el);
        line = `[${ref}] ${kind} ${detail}`.trimEnd();
      }
      if (needle && !line.toLowerCase().includes(needle)) { skipped++; continue; }
      if (budget - line.length < 0) { skipped++; continue; }
      budget -= line.length + 1;
      lines.push(line);
    }

    if (state.refCounter === 0) lines.push('(no interactive elements found — try get_page_text or screenshot)');
    if (skipped > 0) {
      lines.push(
        `…${skipped} more elements not shown. Use find("what you are looking for") to jump straight to one, ` +
        'or read_page with a query filter — do not just re-read the whole page.'
      );
    }
    return lines.join('\n');
  }

  function getPageText(input = {}) {
    showActivity('Reading this page…', { scanning: true });
    
    // Readability heuristic: temporarily hide noisy elements to clean up innerText
    const noisySelectors = ['nav', 'header', 'footer', 'aside', 'form', '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]', '.ad', '.ads', '.sidebar', '.menu'];
    const hiddenElements = [];
    
    for (const selector of noisySelectors) {
      document.querySelectorAll(selector).forEach(el => {
        if (el.style.display !== 'none') {
          hiddenElements.push({ el, origDisplay: el.style.display });
          el.style.display = 'none';
        }
      });
    }

    const root = document.querySelector('main, article, [role="main"]') || document.body;
    const text = (root.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
    
    // Restore original visibility so the page doesn't break
    for (const { el, origDisplay } of hiddenElements) {
      el.style.display = origDisplay;
    }

    const max = Math.max(400, Number(input.max_chars) || 20000);
    const header = `Page: ${truncate(document.title, 150)}\nURL: ${location.href}\n\n`;
    return header + (text.length > max ? text.slice(0, max) + `\n\n…truncated (${text.length} chars total)` : text);
  }


  // Targeted lookups that return a handful of lines instead of a whole page —
  // the difference between usable and unusable on a small-context model.

  function scoreMatch(haystack, tokens) {
    const text = haystack.toLowerCase();
    let score = 0;
    for (const token of tokens) if (text.includes(token)) score += token.length;
    return score;
  }

  function findElements(input) {
    const query = String(input.query || '').trim();
    if (!query) throw new Error('find needs a "query" describing what you are looking for.');
    showActivity(`Looking for “${truncate(query, 30)}”`, { scanning: true });

    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const limit = Math.min(Math.max(Number(input.limit) || 6, 1), 15);

    // Refs must stay valid, so this extends the existing map instead of
    // clearing it — find() and read_page() can be interleaved safely.
    const scored = [];
    for (const el of document.querySelectorAll(INTERACTIVE_SELECTOR)) {
      if (!isVisible(el)) continue;
      const { kind, detail } = describeElement(el);
      const score = scoreMatch(`${kind} ${detail}`, tokens);
      if (score > 0) scored.push({ el, kind, detail, score });
    }
    scored.sort((a, b) => b.score - a.score);

    if (!scored.length) {
      return `No visible element matches "${query}". Try get_page_text to see what is on the page, or scroll first.`;
    }

    const lines = scored.slice(0, limit).map(({ el, kind, detail }) => {
      let ref = null;
      for (const [key, value] of state.refs) if (value === el) ref = key;
      if (!ref) {
        ref = `ref${++state.refCounter}`;
        state.refs.set(ref, el);
      }
      return `[${ref}] ${kind} ${detail}`.trimEnd();
    });
    return `Best matches for "${query}":\n${lines.join('\n')}`;
  }

  function extractLinks(input) {
    showActivity('Collecting links…', { scanning: true });
    const tokens = String(input.query || '').toLowerCase().split(/\s+/).filter(Boolean);
    const limit = Math.min(Math.max(Number(input.limit) || 15, 1), 40);
    const seen = new Set();
    const rows = [];

    for (const a of document.querySelectorAll('a[href]')) {
      if (!isVisible(a)) continue;
      const href = a.href;
      if (!/^https?:/i.test(href) || seen.has(href)) continue;
      const label = truncate(a.innerText || a.getAttribute('aria-label') || a.title, 70);
      if (!label) continue;
      if (tokens.length && !scoreMatch(`${label} ${href}`, tokens)) continue;
      seen.add(href);
      rows.push(`- ${label} → ${href}`);
      if (rows.length >= limit) break;
    }
    return rows.length ? rows.join('\n') : 'No matching links found on this page.';
  }

  function readSection(input) {
    const query = String(input.query || '').trim();
    if (!query) throw new Error('read_section needs a "query" naming the section you want.');
    showActivity(`Reading “${truncate(query, 30)}”`, { scanning: true });

    const max = Math.max(300, Number(input.max_chars) || 1500);
    const root = document.querySelector('main, article, [role="main"]') || document.body;
    const blocks = [...root.querySelectorAll('p, li, h1, h2, h3, h4, td, dd, blockquote')]
      .filter(isVisible)
      .map((el) => (el.innerText || '').replace(/\s+/g, ' ').trim())
      .filter((text) => text.length > 20);

    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = blocks
      .map((text, index) => ({ text, index, score: scoreMatch(text, tokens) }))
      .filter((hit) => hit.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);

    if (!hits.length) return `Nothing on this page mentions "${query}".`;

    let out = '';
    for (const hit of hits.sort((a, b) => a.index - b.index)) {
      if (out.length + hit.text.length > max) break;
      out += `${hit.text}\n\n`;
    }
    return out.trim() || blocks[hits[0].index].slice(0, max);
  }

  function elementRect(input) {
    const el = resolveRef(input.ref);
    if (input.guardPassword && el instanceof HTMLInputElement && el.type === 'password') {
      throw new Error('Refusing to type into a password field. Ask the user to sign in themselves.');
    }
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) {
      throw new Error(`Element ${input.ref} has no size or is off-screen; look again.`);
    }
    const { kind, detail } = describeElement(el);
    // CSS pixels relative to the viewport — what CDP Input expects.
    return {
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
      w: r.width,
      h: r.height,
      label: (detail || kind).slice(0, 60),
    };
  }

  function targetOf(el) {
    const tag = el.tagName.toLowerCase();
    const clean = (value, max = 80) => {
      const text = String(value || '').replace(/\s+/g, ' ').trim();
      return text ? text.slice(0, max) : undefined;
    };
    // An id a framework made up changes on every load, so it identifies nothing.
    const id = el.id && !/\d{3,}|[:.]|^(ember|react|radix|mui|headlessui|__)/i.test(el.id) ? el.id : undefined;
    let href;
    if (tag === 'a') {
      try {
        const url = new URL(el.getAttribute('href') || '', location.href);
        href = clean(url.pathname + url.search, 200);
      } catch { /* no usable address */ }
    }
    const field = tag === 'input' || tag === 'textarea' || tag === 'select';
    const target = {
      tag,
      type: tag === 'input' ? (el.type || 'text') : undefined,
      role: clean(el.getAttribute('role'), 30),
      id,
      name: clean(el.getAttribute('name')),
      testid: clean(el.getAttribute('data-testid') || el.getAttribute('data-test') || el.getAttribute('data-qa')),
      label: clean(el.getAttribute('aria-label') || el.labels?.[0]?.innerText),
      placeholder: clean(el.getAttribute('placeholder')),
      text: field ? undefined : clean(el.innerText, 60),
      href,
    };
    for (const key of Object.keys(target)) if (target[key] === undefined) delete target[key];
    return target;
  }

  function resolveRef(ref) {
    const el = state.refs.get(ref);
    if (!el || !el.isConnected) {
      throw new Error(`Unknown or stale ref "${ref}". Call read_page to get fresh refs.`);
    }
    return el;
  }

  function dispatchClickSequence(el) {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const rect = el.getBoundingClientRect();
    const opts = {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
      button: 0,
    };
    el.dispatchEvent(new PointerEvent('pointerdown', opts));
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    el.dispatchEvent(new PointerEvent('pointerup', opts));
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    el.click();
  }

  // Sets the value through the native setter so frameworks like React that
  // patch the value property still see the change, then fires input events.
  function setNativeValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value); else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function typeText(input) {
    const el = resolveRef(input.ref);
    if (el instanceof HTMLInputElement && el.type === 'password') {
      throw new Error('Refusing to type into a password field. Ask the user to sign in themselves.');
    }
    el.scrollIntoView({ block: 'center' });
    showActivity(`Typing “${truncate(input.text, 30)}”`);
    flashElement(el);
    el.focus();

    if (el.isContentEditable) {
      el.textContent = input.text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: input.text, inputType: 'insertText' }));
    } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      setNativeValue(el, input.text);
    } else {
      throw new Error(`Element ${input.ref} is not a text input.`);
    }

    if (input.press_enter) {
      pressKeyOn(el, 'Enter');
      const form = el.form;
      if (form && el.isConnected && document.activeElement === el) {
        try { form.requestSubmit(); } catch { /* some forms have no submitter */ }
      }
    }
    const field = truncate(el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('name') || '', 60);
    return `Typed into ${input.ref}${field ? ` "${field}"` : ''}${input.press_enter ? ' and pressed Enter' : ''}.`;
  }

  const KEY_CODES = {
    Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, ' ': 32,
    ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39,
    Home: 36, End: 35, PageUp: 33, PageDown: 34,
  };

  function pressKeyOn(el, key) {
    const keyCode = KEY_CODES[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
    const opts = { bubbles: true, cancelable: true, composed: true, key, code: key, keyCode, which: keyCode };
    el.dispatchEvent(new KeyboardEvent('keydown', opts));
    el.dispatchEvent(new KeyboardEvent('keypress', opts));
    el.dispatchEvent(new KeyboardEvent('keyup', opts));
  }

  const handlers = {
    ping: () => 'pong',
    activity: (input) => {
      if (input.done) hideActivity();
      else showActivity(input.text || 'Working…', { scanning: !!input.scanning });
      return 'ok';
    },
    read_page: readPage,
    get_page_text: getPageText,
    find: findElements,
    extract_links: extractLinks,
    read_section: readSection,
    // What an element really is: its classes, attributes, computed look and
    // HTML. Needed before restyling or rebuilding a part of a site.
    inspect_element: (input) => {
      let el = null;
      if (input.ref) el = resolveRef(String(input.ref));
      else {
        const selector = String(input.selector || '').trim();
        if (!selector) throw new Error('inspect_element needs a "selector" or a "ref".');
        let all;
        try { all = document.querySelectorAll(selector); } catch (e) { throw new Error(`Invalid CSS selector: "${selector}"`); }
        if (!all.length) return `No element matches "${selector}".`;
        el = all[Math.min(Math.max(Number(input.index) || 0, 0), all.length - 1)];
        if (all.length > 1) var matched = all.length;
      }
      if (!el) throw new Error('That element is no longer on the page. Read the page again.');
      const name = (node) => {
        const cls = typeof node.className === 'string' && node.className.trim() ? '.' + node.className.trim().split(/\s+/).slice(0, 6).join('.') : '';
        return node.tagName.toLowerCase() + (node.id ? '#' + node.id : '') + cls;
      };
      const attrs = (node) => [...node.attributes].filter((a) => a.name !== 'class' && a.name !== 'style' && a.name !== 'd').map((a) => `${a.name}="${truncate(a.value, 80)}"`).join(' ');
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const KEYS = ['display', 'position', 'flex-direction', 'justify-content', 'align-items', 'gap', 'background-color', 'color', 'font-family', 'font-size', 'font-weight', 'line-height', 'padding', 'margin', 'border', 'border-radius', 'box-shadow', 'z-index', 'overflow', 'direction', 'top', 'right', 'bottom', 'left', 'inline-size', 'block-size'];
      const looks = KEYS.map((key) => [key, style.getPropertyValue(key)]).filter(([key, value]) => value && value !== 'none' && value !== 'normal' && value !== 'auto' && value !== '0px' && !(key === 'position' && value === 'static'));
      const path = [];
      for (let node = el; node && node.nodeType === 1 && path.length < 6; node = node.parentElement) path.unshift(name(node));
      const depth = Math.min(Math.max(Number(input.depth) || 2, 0), 4);
      const lines = [];
      const walk = (node, level) => {
        const kids = [...node.children];
        for (const kid of kids.slice(0, 14)) {
          const own = [...kid.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ');
          const cs = getComputedStyle(kid);
          const shown = cs.display === 'none' ? ' (hidden)' : '';
          const extra = kid.tagName === 'A' ? ` href="${truncate(kid.getAttribute('href') || '', 70)}"` : kid.tagName === 'IMG' ? ` src="${truncate(kid.getAttribute('src') || '', 70)}"` : '';
          lines.push(`${'  '.repeat(level)}- ${name(kid)}${extra}${own ? ` "${truncate(own, 40)}"` : ''}${shown} [color ${cs.color}, bg ${cs.backgroundColor}]`);
          if (level < depth) walk(kid, level + 1);
        }
        if (kids.length > 14) lines.push(`${'  '.repeat(level)}- … ${kids.length - 14} more`);
      };
      walk(el, 1);
      const rootStyle = getComputedStyle(document.documentElement);
      const tokens = [];
      for (const sheet of document.styleSheets) {
        let rules; try { rules = sheet.cssRules; } catch (e) { continue; }
        for (const rule of rules) {
          if (rule.selectorText !== ':root' && rule.selectorText !== 'html') continue;
          for (const prop of rule.style) if (prop.startsWith('--') && tokens.length < 24 && /color|primary|brand|bg|text|accent/i.test(prop)) tokens.push(`${prop}: ${rootStyle.getPropertyValue(prop).trim()}`);
        }
      }
      return [
        `${name(el)}${matched ? `  (first of ${matched} matches; pass "index" for another)` : ''}`,
        `path: ${path.join(' > ')}`,
        attrs(el) ? `attributes: ${attrs(el)}` : '',
        `box: ${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.width)}x${Math.round(box.height)} (page is ${document.documentElement.dir || getComputedStyle(document.body).direction}, window ${innerWidth}x${innerHeight})`,
        `computed: ${looks.map(([key, value]) => `${key}: ${truncate(value, 60)}`).join('; ')}`,
        lines.length ? `inside:\n${lines.join('\n')}` : '',
        tokens.length ? `site colour tokens: ${tokens.join('; ')}` : '',
        `html: ${truncate(el.outerHTML.replace(/\s+/g, ' ').replace(/ d="[^"]{60,}"/g, ' d="…"'), Math.min(Math.max(Number(input.html) || 1200, 200), 4000))}`,
      ].filter(Boolean).join('\n');
    },
    query_dom: (input) => {
      const selector = String(input.selector || '').trim();
      if (!selector) throw new Error('query_dom needs a "selector".');
      showActivity(`Querying DOM for “${truncate(selector, 30)}”`, { scanning: true });
      const limit = Math.min(Math.max(Number(input.limit) || 10, 1), 50);
      
      let elements;
      try {
        elements = document.querySelectorAll(selector);
      } catch (e) {
        throw new Error(`Invalid CSS selector: "${selector}"`);
      }
      
      if (!elements.length) return `No elements found matching "${selector}".`;
      
      const results = [];
      for (const el of elements) {
        if (!isVisible(el)) continue;
        const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
        if (text) {
          let ref = null;
          for (const [key, value] of state.refs) if (value === el) ref = key;
          if (!ref) {
            ref = `ref${++state.refCounter}`;
            state.refs.set(ref, el);
          }
          results.push(`[${ref}] ${text}`);
          if (results.length >= limit) break;
        }
      }
      
      if (!results.length) return `Elements matching "${selector}" were found, but they are all invisible or empty.`;
      return `Results for "${selector}":\n${results.join('\n')}`;
    },
    element_rect: async (input) => {
      const rect = elementRect(input); // scrolls it into view
      await movePointerTo(resolveRef(input.ref));
      return rect;
    },

    // What an element is, in terms that survive a reload: a saved job finds it again by these.
    describe_target: (input) => {
      const el = resolveRef(input.ref);
      const target = targetOf(el);
      // Several elements can read the same (a "Reply" button under every post): note which one this is.
      const same = JSON.stringify(target);
      const alike = [...document.querySelectorAll(INTERACTIVE_SELECTOR)].filter((other) => other.tagName === el.tagName && isVisible(other) && JSON.stringify(targetOf(other)) === same);
      if (alike.length > 1) target.nth = alike.indexOf(el);
      return target;
    },
    // The repeated things on this page (stories, posts, rows, tiles), each with
    // the selectors that read them, so a source can be saved without probing.
    suggest_source: () => {
      showActivity('Looking for the repeated items on this page', { scanning: true });
      return suggestSources();
    },
    // The same lists with everything their rows hold, to be compared with the data the page loaded.
    drawn_lists: () => suggestSources(8, (candidate) => ({ items: candidate.selector, ...readParts(candidate.members) })),
    // Every visible element of one kind, each with a ref, for a saved job to pick its element from.
    target_candidates: (input) => {
      const out = [];
      // A written job may name its element by a selector, or leave the kind of element open.
      let all;
      try { all = document.querySelectorAll(input.selector || INTERACTIVE_SELECTOR); } catch { throw new Error(`"${input.selector}" is not a valid CSS selector.`); }
      for (const el of all) {
        if ((input.tag && el.tagName.toLowerCase() !== input.tag) || !isVisible(el)) continue;
        const target = targetOf(el);
        if (!input.loose && (target.type || '') !== (input.type || '')) continue;
        let ref = null;
        for (const [key, value] of state.refs) if (value === el) ref = key;
        if (!ref) {
          ref = `ref${++state.refCounter}`;
          state.refs.set(ref, el);
        }
        out.push({ ref, target });
        if (out.length >= 400) break;
      }
      return out;
    },

    click: async (input) => {
      const el = resolveRef(input.ref);
      const { kind, detail } = describeElement(el);
      showActivity(`Clicking ${truncate(detail || kind, 40)}`);
      el.scrollIntoView({ block: 'center', inline: 'center' });
      await movePointerTo(el);
      flashElement(el);
      dispatchClickSequence(el);
      return `Clicked [${input.ref}] ${kind} ${detail}`.trimEnd();
    },

    type_text: async (input) => {
      const el = resolveRef(input.ref);
      el.scrollIntoView({ block: 'center' });
      await movePointerTo(el);
      return typeText(input);
    },

    select_option: (input) => {
      const el = resolveRef(input.ref);
      if (!(el instanceof HTMLSelectElement)) throw new Error(`${input.ref} is not a <select> element.`);
      const target = [...el.options].find(
        (o) => o.value === input.value || o.textContent.trim() === input.value
      );
      if (!target) {
        const available = [...el.options].map((o) => o.textContent.trim()).slice(0, 30).join(' | ');
        throw new Error(`Option "${input.value}" not found. Available: ${available}`);
      }
      el.value = target.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return `Selected "${truncate(target.textContent, 60)}" in ${input.ref}.`;
    },

    scroll: (input) => {
      if (input.ref) {
        resolveRef(input.ref).scrollIntoView({ block: 'center' });
        return `Scrolled ${input.ref} into view.`;
      }
      const page = window.innerHeight * 0.85;
      switch (input.direction) {
        case 'top': window.scrollTo(0, 0); break;
        case 'bottom': window.scrollTo(0, document.documentElement.scrollHeight); break;
        case 'up': window.scrollBy(0, -(input.amount ?? page)); break;
        default: window.scrollBy(0, input.amount ?? page);
      }
      return `Scrolled. Now at ${Math.round(window.scrollY)}px of ${Math.max(0, document.documentElement.scrollHeight - window.innerHeight)}px.`;
    },

    press_key: (input) => {
      pressKeyOn(document.activeElement || document.body, input.key);
      return `Pressed ${input.key}.`;
    },

    fetch_api: async (input) => {
      const url = String(input.url || '').trim();
      if (!url) throw new Error('fetch_api needs a "url".');
      showActivity(`Fetching API: ${truncate(url, 30)}`, { scanning: true });
      
      try {
        const res = await fetch(url, {
          method: input.method || 'GET',
          headers: { 'Accept': 'application/json, text/plain, */*' }
        });
        if (!res.ok) return `HTTP Error: ${res.status} ${res.statusText}`;
        const text = await res.text();
        try {
          const obj = JSON.parse(text);
          return JSON.stringify(obj, null, 2);
        } catch {
          return text;
        }
      } catch (err) {
        return `Fetch failed: ${err.message}`;
      }
    },

    customize_page: async (input) => {
      const hostname = location.hostname;
      if (!hostname) throw new Error('Cannot customize this page (no hostname).');
      
      showActivity('Customizing page styling…', { scanning: true });
      
      const storageKey = `customizer_${hostname}`;
      
      if (input.clear) {
        await chrome.storage.local.remove(storageKey);
        return `Cleared all customizations for ${hostname}.`;
      }
      
      // Fetch existing config so we don't overwrite unrelated fields (e.g., if we only want to change font)
      const data = await chrome.storage.local.get([storageKey]);
      const currentConfig = data[storageKey] || {};
      
      const nextConfig = {
        theme: { ...(currentConfig.theme || {}), ...(input.theme || {}) },
        hide_selectors: input.hide_selectors ? [...new Set([...(currentConfig.hide_selectors || []), ...input.hide_selectors])] : currentConfig.hide_selectors,
        custom_css: input.custom_css || currentConfig.custom_css
      };
      
      await chrome.storage.local.set({ [storageKey]: nextConfig });
      return `Customization applied to ${hostname}. The page style has updated permanently.`;
    },

    extract_artifact: async (input) => {
      const selector = String(input.selector || '').trim();
      const title = String(input.title || '').trim();
      const targetBoard = String(input.boardName || 'Default').trim();
      if (!selector) throw new Error('extract_artifact needs a "selector".');
      
      showActivity(`Extracting “${truncate(title || selector, 30)}” to ${targetBoard} Canvas`, { scanning: true });
      
      // Verify the element exists
      const element = document.querySelector(selector);
      if (!element) {
        throw new Error(`Could not find any element matching selector "${selector}" on this page.`);
      }
      
      const STORAGE_KEY = 'canvas_boards';
      const data = await chrome.storage.local.get(STORAGE_KEY);
      const boards = data[STORAGE_KEY] || [];
      
      let board = boards.find(b => b.name === targetBoard);
      if (!board) {
        board = { id: 'board_' + Date.now(), name: targetBoard, widgets: [] };
        boards.push(board);
      }
      
      board.widgets.push({
        url: location.href,
        selector: selector,
        title: title || document.title
      });
      
      await chrome.storage.local.set({ [STORAGE_KEY]: boards });
      
      flashElement(element);
      return `Successfully extracted the component to the "${targetBoard}" Canvas dashboard.`;
    },

    zen_mode: (input) => {
      showActivity('Activating Zen Mode…', { scanning: true });
      
      // Heuristic: Find the main content
      const root = document.querySelector('article, [role="main"]') || document.querySelector('main') || document.body;
      
      // Clone the root so we can strip noise without breaking the real page
      const clone = root.cloneNode(true);
      
      // Strip noisy elements
      const noisySelectors = ['nav', 'header', 'footer', 'aside', 'form', '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]', '.ad', '.ads', '.sidebar', '.menu', 'script', 'style', 'iframe', '.comments'];
      for (const selector of noisySelectors) {
        clone.querySelectorAll(selector).forEach(el => el.remove());
      }
      
      // Build Zen Overlay
      const host = document.createElement('div');
      host.id = '__openagent_zen_overlay';
      host.style.cssText = 'all:initial; position:fixed; inset:0; z-index:2147483647; background: #fafafa; overflow-y:auto;';
      
      const shadow = host.attachShadow({ mode: 'closed' });
      
      const style = document.createElement('style');
      style.textContent = `
        :host {
          font-family: -apple-system, BlinkMacSystemFont, "Georgia", serif;
          color: #333;
          line-height: 1.6;
        }
        .zen-container {
          max-width: 700px;
          margin: 0 auto;
          padding: 60px 20px;
          font-size: 19px;
        }
        .zen-container h1 { font-size: 32px; line-height: 1.2; margin-bottom: 30px; font-weight: 700; font-family: -apple-system, sans-serif; letter-spacing:-0.5px; }
        .zen-container h2 { font-size: 24px; margin-top: 40px; margin-bottom: 20px; font-weight: 600; font-family: -apple-system, sans-serif; }
        .zen-container h3 { font-size: 20px; margin-top: 30px; font-family: -apple-system, sans-serif; }
        .zen-container p { margin-bottom: 24px; color: #1f1f1f; letter-spacing: 0.1px; }
        .zen-container img, .zen-container picture, .zen-container video {
          max-width: 100%;
          height: auto;
          border-radius: 8px;
          margin: 30px 0;
          display: block;
        }
        .zen-container a { color: #7c6cf5; text-decoration: none; }
        .zen-container a:hover { text-decoration: underline; }
        .zen-container blockquote {
          border-left: 4px solid #7c6cf5;
          margin: 0;
          padding-left: 20px;
          font-style: italic;
          color: #555;
        }
        .close-btn {
          position: fixed;
          top: 20px;
          right: 30px;
          background: rgba(0,0,0,0.05);
          border: none;
          padding: 10px 16px;
          border-radius: 99px;
          font-family: -apple-system, sans-serif;
          font-size: 14px;
          font-weight: 600;
          cursor: pointer;
          color: #555;
          transition: all 0.2s;
        }
        .close-btn:hover { background: rgba(0,0,0,0.1); color: #000; }
        
        @media (prefers-color-scheme: dark) {
          :host { background: #111; color: #eee; }
          .zen-container p { color: #d0d0d0; }
          .zen-container blockquote { color: #aaa; }
          .close-btn { background: rgba(255,255,255,0.1); color: #eee; }
          .close-btn:hover { background: rgba(255,255,255,0.2); color: #fff; }
        }
      `;
      
      const container = document.createElement('div');
      container.className = 'zen-container';
      
      const title = document.createElement('h1');
      title.textContent = document.title;
      container.appendChild(title);
      
      const content = document.createElement('div');
      // Using innerHTML from the cleaned clone is relatively safe here since it's just a reader view
      // of the same page's DOM, and it's isolated in shadow DOM. 
      // But to be completely safe, we could walk and only append text and safe tags. 
      // For simplicity in a reader mode, we append the sanitized clone.
      content.appendChild(clone);
      container.appendChild(content);
      
      const closeBtn = document.createElement('button');
      closeBtn.className = 'close-btn';
      closeBtn.textContent = '✕ Close Zen Mode';
      closeBtn.onclick = () => host.remove();
      
      shadow.appendChild(style);
      shadow.appendChild(closeBtn);
      shadow.appendChild(container);
      
      document.documentElement.appendChild(host);
      
      return 'Zen Mode activated successfully. The page is now clutter-free.';
    },
    
    start_snipping: () => {
      if (document.getElementById('openagent-snipper-overlay')) return 'Already snipping';
      
      const overlay = document.createElement('div');
      overlay.id = 'openagent-snipper-overlay';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;cursor:crosshair;';
      
      const highlight = document.createElement('div');
      highlight.style.cssText = 'position:fixed;pointer-events:none;border:3px dashed #7c6cf5;background:rgba(124,108,245,0.15);transition:all 0.1s ease;display:none;';
      overlay.appendChild(highlight);
      
      const badge = document.createElement('div');
      badge.style.cssText = 'position:absolute;bottom:-30px;right:0;background:#7c6cf5;color:#fff;padding:4px 8px;font-size:12px;border-radius:4px;font-family:sans-serif;white-space:nowrap;';
      highlight.appendChild(badge);
      
      document.body.appendChild(overlay);
      
      let currentTarget = null;
      
      function getSelector(el) {
        if (el.id) return '#' + el.id;
        if (el.tagName === 'BODY') return 'body';
        let sel = el.tagName.toLowerCase();
        if (el.className && typeof el.className === 'string') {
          const classes = el.className.trim().split(/\s+/).filter(c => !c.startsWith('openagent-') && c.length > 0);
          if (classes.length > 0) sel += '.' + classes.join('.');
        }
        return sel;
      }
      
      const mouseMoveHandler = (e) => {
        if (e.target.closest('#openagent-snipper-overlay')) return;
        const target = e.target;
        if (target === currentTarget) return;
        currentTarget = target;
        
        const rect = target.getBoundingClientRect();
        highlight.style.display = 'block';
        highlight.style.top = rect.top + 'px';
        highlight.style.left = rect.left + 'px';
        highlight.style.width = rect.width + 'px';
        highlight.style.height = rect.height + 'px';
        badge.textContent = getSelector(target);
      };
      
      const clickHandler = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        
        const selector = getSelector(e.target);
        cleanup();
        
        const boardName = prompt('Snip successful! Which Canvas Board would you like to save this to?', 'Default');
        if (boardName) {
          const STORAGE_KEY = 'canvas_boards';
          const data = await chrome.storage.local.get(STORAGE_KEY);
          const boards = data[STORAGE_KEY] || [];
          
          let board = boards.find(b => b.name === boardName.trim());
          if (!board) {
            board = { id: 'board_' + Date.now(), name: boardName.trim(), widgets: [] };
            boards.push(board);
          }
          
          board.widgets.push({
            url: location.href,
            selector: selector,
            title: document.title
          });
          
          await chrome.storage.local.set({ [STORAGE_KEY]: boards });
          alert(`Saved to ${boardName} Canvas!`);
        }
      };
      
      const keydownHandler = (e) => {
        if (e.key === 'Escape') cleanup();
      };
      
      function cleanup() {
        document.removeEventListener('mousemove', mouseMoveHandler, true);
        document.removeEventListener('click', clickHandler, true);
        document.removeEventListener('keydown', keydownHandler, true);
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        document.body.style.cursor = 'default';
      }
      
      document.addEventListener('mousemove', mouseMoveHandler, true);
      document.addEventListener('click', clickHandler, true);
      document.addEventListener('keydown', keydownHandler, true);
      document.body.style.cursor = 'crosshair';
      
      return 'Snipping mode started';
    },
  };

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.__openAgent !== true) return false;
    
    const handler = handlers[msg.name];
    if (!handler) {
      sendResponse({ ok: false, error: `Unknown page tool: ${msg.name}` });
      return false;
    }
    
    try {
      const result = handler(msg.input || {});
      if (result instanceof Promise) {
        result
          .then(res => sendResponse({ ok: true, result: res }))
          .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
        return true; // Keep message channel open for async response
      }
      sendResponse({ ok: true, result });
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
    return false;
  });
})();
