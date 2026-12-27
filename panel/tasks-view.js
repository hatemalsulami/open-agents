// The Tasks tab: give several tasks at once and watch one board. The rules
// are in tasks.js; the worker runs the tasks; this only draws and sends.

import { locale, t } from '../ui/i18n.js';
import { board, parseTasks } from './tasks.js';

const QUICK_KEY = 'agent.quick';

/**
 * @param {{form: HTMLFormElement, input: HTMLTextAreaElement, quick: HTMLInputElement, tally: HTMLElement,
 *   actions: HTMLElement, stopAll: HTMLElement, clear: HTMLElement, list: HTMLElement,
 *   post: (message: object) => void, onOpen: (sessionId: string) => void}} ui
 */
export function createTasksView(ui) {
  let summaries = [];

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  };

  function row({ summary, state }) {
    const item = el('li', `task ${state}`);
    item.dataset.task = summary.id;
    const head = el('div', 'task-head');
    const label = el('span', 'task-state', t(`tasks.state.${state}`));
    head.append(el('span', `dot ${state}`), label);
    const doing = state === 'working' ? [summary.activity?.action, summary.activity?.page].filter(Boolean).join(' · ') : '';
    if (doing) head.append(el('span', 'task-doing', doing));
    const title = el('strong', 'task-title', summary.task.text || summary.title);
    item.append(head, title);
    if (summary.lastMessage && state !== 'queued') item.append(el('p', 'task-said', summary.lastMessage));
    const buttons = el('div', 'task-buttons');
    if (state !== 'queued') {
      const open = el('button', 'button quiet small', t(state === 'needsYou' ? 'tasks.answer' : 'tasks.open'));
      open.addEventListener('click', () => ui.onOpen(summary.id));
      buttons.append(open);
    }
    if (state === 'working' || state === 'queued' || state === 'needsYou') {
      const stop = el('button', 'button quiet small', t(state === 'queued' ? 'tasks.skip' : 'tasks.stop'));
      stop.addEventListener('click', () => ui.post({ type: 'tasks_stop', sessionId: summary.id }));
      buttons.append(stop);
    }
    if (summary.tabCount > 0) {
      const show = el('button', 'button quiet small', t('tabs.show', summary.tabCount.toLocaleString(locale())));
      show.dataset.action = 'show-tabs';
      show.addEventListener('click', () => ui.post({ type: 'show_tabs', sessionId: summary.id }));
      buttons.append(show);
    }
    item.append(buttons);
    return item;
  }

  function render() {
    const { rows, count, active, finished } = board(summaries);
    const number = (value) => value.toLocaleString(locale());
    ui.tally.textContent = rows.length
      ? ['needsYou', 'working', 'queued', 'done', 'failed', 'stopped']
          .filter((state) => count[state])
          .map((state) => t(`tasks.count.${state}`, number(count[state])))
          .join(' · ')
      : t('tasks.none');
    ui.actions.hidden = rows.length === 0;
    ui.stopAll.hidden = active === 0;
    ui.clear.hidden = finished === 0;
    ui.list.replaceChildren(...rows.map(row));
  }

  ui.form.addEventListener('submit', (event) => {
    event.preventDefault();
    const texts = parseTasks(ui.input.value);
    if (!texts.length) return ui.input.focus();
    ui.post({ type: 'tasks_start', texts, quick: ui.quick.checked });
    ui.input.value = '';
  });
  ui.stopAll.addEventListener('click', () => ui.post({ type: 'tasks_stop' }));
  ui.clear.addEventListener('click', () => ui.post({ type: 'tasks_clear' }));
  ui.quick.addEventListener('change', () => chrome.storage.local.set({ [QUICK_KEY]: ui.quick.checked }));
  chrome.storage.local.get(QUICK_KEY).then((stored) => { ui.quick.checked = stored[QUICK_KEY] === true; });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[QUICK_KEY]) ui.quick.checked = changes[QUICK_KEY].newValue === true;
  });

  return {
    /** The worker's latest list of conversations. */
    update(next) {
      summaries = next || [];
      render();
    },
    refresh: render,
  };
}
