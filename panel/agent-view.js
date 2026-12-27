// Agent view: one conversation with the browser agent. All agent state lives
// in the service worker; this renders the event stream it sends and posts the
// user's instructions back.

import { renderMarkdown } from '../sidepanel/markdown.js';
import { createMentionController } from '../sidepanel/mentions.js';
import { icon } from '../ui/icons.js';
import { formatCost } from '../providers/pricing.js';
import { t, locale } from '../ui/i18n.js';
import { loadConfig } from '../ui/setup.js';
import { bindQuickSwitch, readQuick } from '../ui/quick.js';
import { PROVIDER_INFO, configProblem } from '../providers/index.js';
import { createVoice } from '../sidepanel/voice.js';
import { createVoiceInput } from './voice-input.js';

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** @param {{ onOpenSettings: () => void }} deps */
export function createAgentView({ onOpenSettings, onActivity = null, onConversation = null, welcome = null }) {
  let onFocused = null;
  const ui = {
    transcript: $('transcript'),
    input: $('input'),
    send: $('send'),
    mic: $('mic'),
    quick: $('quick'),
    stop: $('stop'),
    status: $('status'),
    statusText: $('status-text'),
    usage: $('usage'),
    approval: $('approval'),
    approvalQuestion: $('approval-question'),
    approvalArgs: $('approval-args'),
    model: $('model'),
    newChat: $('new-chat'),
    sessions: $('sessions'),
  };

  let port = null;
  let sessions = [];
  let sessionsListener = null;
  let activeId = null;
  let currency = 'USD';
  let starting = false;
  const snapshots = new Map(); // sessionId -> events[]
  const usageBySession = new Map();

  const mentions = createMentionController({
    textarea: ui.input,
    chipsEl: $('mention-chips'),
    overlayEl: $('mention-picker'),
  });

  // ------------------------------------------------------------------ port

  function connect() {
    port = chrome.runtime.connect({ name: 'panel' });
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(() => { port = null; });
    port.postMessage({ type: 'hello' });
  }

  let logListener = null;

  function post(message) {
    if (!port) connect();
    port.postMessage(message);
  }

  function onMessage(msg) {
    switch (msg.type) {
      case 'sessions': {
        sessions = msg.sessions;
        sessionsListener?.(sessions);
        // Agents run side by side; the newest is shown unless you pick another.
        if (!sessions.find((s) => s.id === activeId)) activeId = sessions.at(-1)?.id || null;
        renderSessions();
        renderStatus();
        if (activeId && !snapshots.has(activeId)) post({ type: 'get_session', sessionId: activeId });
        break;
      }
      case 'session_snapshot': {
        const { session, focus } = msg;
        snapshots.set(session.id, session.events);
        usageBySession.set(session.id, session.usage);
        if (focus) activeId = session.id;
        if (focus && onFocused) { onFocused(); onFocused = null; }
        if (session.id === activeId) renderTranscript();
        renderSessions();
        break;
      }
      case 'event': {
        const events = snapshots.get(msg.sessionId) || [];
        events.push(msg.event);
        snapshots.set(msg.sessionId, events);
        if (spokenTurn?.sessionId === msg.sessionId) {
          if (msg.event.kind === 'assistant') spokenTurn.text = msg.event.text;
          if (msg.event.kind === 'done' || msg.event.kind === 'error') {
            if (msg.event.kind === 'done' && spokenTurn.text) speaker.speak(spokenTurn.text, { lang: locale().slice(0, 2) });
            spokenTurn = null;
          }
        }
        if (msg.sessionId !== activeId) break;
        onActivity?.(msg.event);
        if (msg.event.kind === 'status') renderStatus(msg.event);
        else appendEvent(msg.event);
        if (msg.event.kind === 'usage') {
          usageBySession.set(msg.sessionId, msg.event.usage);
          renderStatus();
        }
        break;
      }
      case 'log_info':
        logListener?.(msg.runs);
        break;
      case 'log_data': {
        // The build log as one file, for whoever improves the extension.
        const blob = new Blob([JSON.stringify(msg.payload, null, 2)], { type: 'application/json' });
        const link = Object.assign(document.createElement('a'), {
          href: URL.createObjectURL(blob),
          download: `openagent-build-log-${new Date().toISOString().slice(0, 10)}.json`,
        });
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
        break;
      }
      case 'session_lost': {
        ui.input.value = msg.text;
        autosize();
        ui.transcript.appendChild(el('div', 'turn error', t('agent.sessionLost')));
        scrollToEnd();
        break;
      }
    }
  }

  // ------------------------------------------------------------- rendering

  const activeSession = () => sessions.find((s) => s.id === activeId);
  const scrollToEnd = () => { ui.transcript.scrollTop = ui.transcript.scrollHeight; };

  function selectSession(id) {
    activeId = id;
    renderSessions();
    if (snapshots.has(id)) renderTranscript();
    else post({ type: 'get_session', sessionId: id });
    renderStatus();
  }

  function renderSessions() {
    onConversation?.(activeSession());
    ui.sessions.hidden = sessions.length < 2 && !sessions.some((session) => session.tabCount > 0);
    ui.sessions.replaceChildren(
      ...sessions.flatMap((session) => {
        const chip = el('button', 'session');
        chip.setAttribute('aria-current', String(session.id === activeId));
        chip.title = session.title;
        chip.append(el('span', `dot ${session.status}`), el('span', 'name', session.title));
        const close = el('span', 'close');
        close.title = t('agent.closeChat');
        close.appendChild(icon('x', { size: 11 }));
        close.addEventListener('click', (event) => {
          event.stopPropagation();
          post({ type: 'close_session', sessionId: session.id, closeTabs: false });
          snapshots.delete(session.id);
        });
        chip.appendChild(close);
        chip.addEventListener('click', () => selectSession(session.id));
        if (!session.tabCount) return [chip];
        // Beside its conversation: opens the agent's tab group and brings its last tab up.
        const show = el('button', 'session-tabs', t('tabs.show', session.tabCount.toLocaleString(locale())));
        show.dataset.session = session.id;
        show.title = t('tabs.showFor', session.title);
        show.addEventListener('click', () => post({ type: 'show_tabs', sessionId: session.id }));
        const pair = el('span', 'session-pair');
        pair.append(chip, show);
        return [pair];
      })
    );
  }

  function renderStatus(statusEvent) {
    const session = activeSession();
    const running = session?.status === 'running' || session?.status === 'waiting';
    ui.status.hidden = !running;
    ui.send.disabled = !!running;
    if (!running) ui.approval.hidden = true;
    if (statusEvent?.kind === 'status') {
      ui.statusText.textContent = statusEvent.status === 'planning'
        ? t('status.planning')
        : t('status.thinking', statusEvent.step, statusEvent.maxSteps);
    }
    const usage = usageBySession.get(activeId);
    ui.usage.textContent = usage?.costUsd
      ? `${usage.rateKnown ? '≈' : '~'}${formatCost(usage.costUsd, currency)}`
      : '';
    ui.usage.title = usage?.calls
      ? t('status.usage', usage.calls, usage.input.toLocaleString(locale()), usage.output.toLocaleString(locale()))
      : '';
  }

  function renderTranscript() {
    ui.transcript.replaceChildren();
    const events = snapshots.get(activeId) || [];
    if (!events.length) {
      renderWelcome();
      return;
    }
    for (const event of events) appendEvent(event, false);
    scrollToEnd();
  }

  async function renderWelcome() {
    const problem = configProblem(await loadConfig());
    if (ui.transcript.children.length > 0) return; // a transcript arrived meanwhile

    const wrap = el('div', 'welcome');
    if (problem) {
      wrap.appendChild(el('h1', '', t('empty.connectTitle')));
      wrap.appendChild(el('p', '', t('empty.connectHint')));
      const cta = el('button', 'button', t('empty.openSetup'));
      cta.addEventListener('click', onOpenSettings);
      wrap.appendChild(cta);
    } else {
      // Whoever hosts the view (the builder) can say what this conversation is for.
      wrap.appendChild(el('h1', '', t(welcome?.title || 'empty.taskTitle')));
      wrap.appendChild(el('p', '', t(welcome?.hint || 'agent.welcomeHint')));
      const starters = el('div', 'starters');
      for (const key of welcome?.starters || ['empty.ex1', 'empty.ex2', 'empty.ex3']) {
        const starter = el('button', 'starter', t(key));
        // Loaded into the composer rather than sent, so nothing runs by surprise.
        starter.addEventListener('click', () => {
          ui.input.value = t(key);
          unfinished = null;
          autosize();
          ui.input.focus();
        });
        starters.appendChild(starter);
      }
      wrap.appendChild(starters);
    }
    ui.transcript.appendChild(wrap);
  }

  function appendEvent(event, follow = true) {
    ui.transcript.querySelector('.welcome')?.remove();
    let node = null;

    switch (event.kind) {
      case 'user':
        node = el('div', 'turn user', event.text);
        node.dir = 'auto';
        break;

      case 'assistant_delta': {
        // Tokens as they arrive, in a live block that the final answer replaces.
        let live = ui.transcript.querySelector(`[data-stream="${CSS.escape(event.id)}"]`);
        if (!live) {
          live = el('div', 'turn assistant streaming');
          live.dataset.stream = event.id;
          live.dir = 'auto';
          ui.transcript.appendChild(live);
        }
        live.textContent += event.text;
        if (follow) scrollToEnd();
        return;
      }

      case 'assistant': {
        const live = event.streamId
          ? ui.transcript.querySelector(`[data-stream="${CSS.escape(event.streamId)}"]`)
          : null;
        node = live || el('div');
        node.className = 'turn assistant';
        node.dir = 'auto';
        node.replaceChildren(renderMarkdown(event.text));
        delete node.dataset.stream;
        if (live) {
          if (follow) scrollToEnd();
          return;
        }
        break;
      }

      case 'system':
        node = el('div', 'turn note', event.text);
        break;

      case 'run_logged':
        node = renderVerdict(event);
        break;

      case 'error': {
        node = el('div', 'turn error', event.text);
        if (event.needsSetup) {
          const cta = el('button', 'button', t('empty.openSetup'));
          cta.addEventListener('click', onOpenSettings);
          node.appendChild(cta);
        }
        break;
      }

      case 'tool':
        node = renderStep(event);
        break;

      case 'plan':
        node = renderPlan(event.steps);
        break;

      case 'plan_step': {
        const plans = ui.transcript.querySelectorAll('.plan');
        const row = plans[plans.length - 1]?.querySelector(`[data-step="${event.index}"]`);
        if (row) row.className = `plan-step ${event.state}`;
        return;
      }

      case 'approval_request':
        ui.approvalQuestion.textContent = t('approval.question', event.call.name);
        ui.approvalArgs.textContent = JSON.stringify(event.call.input || {}, null, 2);
        ui.approval.hidden = false;
        ui.statusText.textContent = t('status.waitingApproval');
        return;

      case 'approval_closed':
        ui.approval.hidden = true;
        return;

      case 'done':
        ui.approval.hidden = true;
        if (event.stopped) node = el('div', 'turn note', t('msg.stopped'));
        break;

      default:
        return;
    }

    if (node) ui.transcript.appendChild(node);
    if (follow) scrollToEnd();
  }

  /**
   * Under a finished run: how long it took, and a place to say whether it was
   * good and why. The verdict goes into the build log, next to what the agent did.
   */
  function renderVerdict(event) {
    const row = el('div', 'turn verdict');
    const seconds = Math.max(1, Math.round((event.durationMs || 0) / 1000));
    row.append(el('span', 'verdict-time', t('log.took', seconds)));
    const note = Object.assign(document.createElement('input'), { type: 'text', className: 'verdict-note', placeholder: t('log.notePlaceholder'), hidden: true });
    let rating = '';
    const saved = el('span', 'verdict-saved', t('log.saved'));
    saved.hidden = true;
    const send = () => {
      post({ type: 'log_note', runId: event.runId, rating, note: note.value });
      saved.hidden = false;
    };
    const buttons = ['good', 'bad'].map((value) => {
      const button = el('button', 'verdict-button', t(value === 'good' ? 'log.good' : 'log.bad'));
      button.type = 'button';
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => {
        rating = rating === value ? '' : value;
        for (const other of buttons) other.setAttribute('aria-pressed', String(other === button && rating !== ''));
        note.hidden = false;
        send();
        if (rating) note.focus();
      });
      return button;
    });
    note.addEventListener('input', () => { saved.hidden = true; });
    note.addEventListener('change', send);
    note.addEventListener('keydown', (keyEvent) => { if (keyEvent.key === 'Enter') { send(); note.blur(); } });
    row.append(...buttons, saved, note);
    return row;
  }

  function renderPlan(steps) {
    const plan = el('div', 'plan');
    steps.forEach((step, index) => {
      const row = el('div', 'plan-step');
      row.dataset.step = String(index);
      row.append(el('span', '', `${index + 1}.`), el('span', '', step));
      plan.appendChild(row);
    });
    return plan;
  }

  // A tool event arrives twice (running, then its outcome); the second updates in place.
  function renderStep(event) {
    const existing = ui.transcript.querySelector(`[data-tool-id="${CSS.escape(event.id)}"]`);
    const details = existing || el('details', 'step');

    if (!existing) {
      details.dataset.toolId = event.id;
      const summary = el('summary');
      summary.append(el('span', 'mark'), el('span', 'name'), el('span', 'hint'));
      details.append(summary, el('pre'));
    }

    const state = event.state === 'running' ? 'is-running' : event.state === 'ok' ? '' : 'is-error';
    details.className = `step ${state}`.trim();
    details.querySelector('.name').textContent = event.name;
    details.querySelector('.hint').textContent =
      event.summary || String(event.input?.url || event.input?.text || event.input?.id || event.input?.ref || '').slice(0, 60);

    // What the step was given, then what it returned. A step with neither
    // (still running, or no input) has nothing to open, so it shows no box.
    const body = details.querySelector('pre');
    const parts = [];
    if (event.input && Object.keys(event.input).length > 0) parts.push(JSON.stringify(event.input, null, 2));
    if (event.detail) parts.push(event.detail);
    body.textContent = parts.join('\n\n');
    body.hidden = parts.length === 0;
    details.classList.toggle('is-empty', parts.length === 0 && !event.imageDataUrl);

    if (event.imageDataUrl && !details.querySelector('img')) {
      const img = el('img');
      img.src = event.imageDataUrl;
      img.alt = t('agent.screenshotAlt');
      details.appendChild(img);
    }
    return existing ? null : details;
  }

  // --------------------------------------------------------------- actions

  function autosize() {
    ui.input.style.height = 'auto';
    ui.input.style.height = `${Math.min(ui.input.scrollHeight, 130)}px`;
  }

  // A request handed over half-written (Customize, Remix, Create): it is sent
  // only once the person has said what they want.
  let unfinished = null;
  let hint = null;
  function showHint(show, text = t('agent.finishSentence')) {
    if (!hint && show) {
      hint = document.createElement('p');
      hint.className = 'composer-hint';
      hint.setAttribute('role', 'status');
      ui.input.closest('.composer-wrap')?.append(hint);
    }
    if (!hint) return;
    hint.textContent = show ? text : '';
    hint.hidden = !show;
    ui.input.classList.toggle('needs-more', show);
  }
  ui.input.addEventListener('input', () => showHint(false));

  // A spoken command: press the mic, say it, and it is sent when you stop.
  // The reply is spoken back, since the person is looking at the page.
  const speaker = createVoice();
  let spokenTurn = null; // the session whose reply is to be spoken, and the reply so far
  const listener = createVoiceInput({
    lang: () => locale(),
    onInterim: (text) => {
      ui.input.value = text;
      autosize();
    },
    onFinal: (text) => {
      ui.input.value = text;
      send({ voice: true });
    },
    onState: (listening) => {
      ui.mic.classList.toggle('listening', listening);
      ui.mic.setAttribute('aria-pressed', String(listening));
      if (listening) showHint(true, t('voice.listening'));
      else if (hint?.textContent === t('voice.listening')) showHint(false);
    },
    onError: (code) => {
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        showHint(true, t('voice.needsMic'));
        chrome.tabs.create({ url: chrome.runtime.getURL('panel/mic.html') });
      } else if (code === 'no-speech') showHint(true, t('voice.heardNothing'));
      else showHint(true, t('voice.failed'));
    },
  });
  if (!listener.supported) ui.mic.hidden = true;
  ui.mic.addEventListener('click', () => {
    speaker.stop();
    const session = activeSession();
    if (!listener.listening() && (session?.status === 'running' || session?.status === 'waiting')) return;
    if (!listener.listening()) {
      ui.input.value = '';
      unfinished = null;
      if (activeId) post({ type: 'warm', sessionId: activeId });
    }
    listener.toggle();
  });

  async function send({ voice = false } = {}) {
    const text = ui.input.value.trim();
    if (!text || !activeId || starting) return;
    if (unfinished && text === unfinished) {
      showHint(true);
      ui.input.focus();
      return;
    }
    const session = activeSession();
    if (session?.status === 'running' || session?.status === 'waiting') return;

    starting = true;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const isFirst = !(snapshots.get(activeId) || []).some((e) => e.kind === 'user');
      const quick = !voice && (await readQuick());
      post({
        type: 'start',
        sessionId: activeId,
        text,
        // A spoken command is about the page in front of the person, every time.
        tabId: isFirst || voice ? tab?.id : undefined,
        voice,
        quick,
        mentions: mentions.getMentions(),
        restrictOrigins: mentions.getRestrictOrigins(),
      });
      spokenTurn = voice ? { sessionId: activeId, text: '' } : null;
      ui.input.value = '';
      unfinished = null;
      autosize();
      mentions.clear();
    } finally {
      starting = false;
      ui.input.focus();
    }
  }

  async function refreshModel() {
    const config = await loadConfig();
    currency = config.currency || 'USD';
    const problem = configProblem(config);
    const settings = config.providers?.[config.provider] || {};
    const name = settings.model || PROVIDER_INFO[config.provider]?.label || '';
    ui.model.textContent = problem ? t('agent.connect') : t('agent.model', name);
    ui.model.classList.toggle('warn', !!problem);
    ui.model.title = problem || '';
    // Fast is a way of starting Claude Code, so it is offered only when that is the agent.
    if (ui.quick) ui.quick.hidden = config.provider !== 'claudecode' || !!problem;
  }

  // The Fast switch is remembered, shared with the builder and the home page,
  // and read as each request is sent.
  bindQuickSwitch(ui.quick);

  ui.send.addEventListener('click', send);
  ui.input.addEventListener('input', autosize);
  ui.input.addEventListener('keydown', (e) => {
    if (mentions.handleKeyDown(e)) return; // the tab picker consumed the key
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });
  ui.stop.addEventListener('click', () => post({ type: 'stop', sessionId: activeId }));
  $('approve').addEventListener('click', () => {
    ui.approval.hidden = true;
    post({ type: 'approval', sessionId: activeId, approved: true });
  });
  $('deny').addEventListener('click', () => {
    ui.approval.hidden = true;
    post({ type: 'approval', sessionId: activeId, approved: false });
  });
  ui.newChat.addEventListener('click', () => post({ type: 'create_session' }));
  ui.model.addEventListener('click', onOpenSettings);

  connect();

  return {
    /** Re-renders everything built in JavaScript, e.g. after a language change. */
    refresh() {
      mentions.refreshLabels();
      refreshModel();
      renderSessions();
      if (!(snapshots.get(activeId) || []).length) renderTranscript();
    },
    /**
     * Puts a ready-made instruction in the composer for the user to send.
     * With `unfinished`, it is the start of a sentence the person must finish.
     */
    compose(text, { unfinished: needsMore = false } = {}) {
      ui.input.value = text;
      unfinished = needsMore ? text.trim() : null;
      showHint(false);
      autosize();
      ui.input.focus();
      ui.input.setSelectionRange(text.length, text.length);
    },
    /** Sends a request that is already complete, as if the person had typed and sent it. */
    submit(text) {
      ui.input.value = text;
      unfinished = null;
      autosize();
      send();
    },
    /** Opens a conversation of its own and resolves once it is the one shown. */
    startNew(title) {
      return new Promise((resolve) => {
        onFocused = resolve;
        post({ type: 'create_session', title });
        setTimeout(resolve, 3000);
      });
    },
    reportError: (message, stack) => post({ type: 'panel_error', message, stack }),
    /** For the other views that talk to the worker: send a message, hear the list of conversations, show one. */
    post,
    onSessions(listener) {
      sessionsListener = listener;
      listener(sessions);
    },
    select: selectSession,
    /** The build log: how many runs it holds, as a file, or emptied. */
    log: {
      onCount(listener) { logListener = listener; },
      refresh: () => post({ type: 'log_get' }),
      export: () => post({ type: 'log_export' }),
      clear: () => post({ type: 'log_clear' }),
    },
  };
}
