// The Apps view: the apps a person has. Each can be opened as its own tab,
// customized, or remixed into a new one; Create starts from nothing. Making
// and changing an app is asked of the agent, so those buttons only prepare
// the request. Listing and opening are decided in dist/apps.

import { BUILTIN_ADAPTERS, createChromeStore, listAdapters, readHealth } from '../dist/adapters/index.js';
import {
  BUILTIN_APPS,
  BUILTIN_BOOSTS,
  listApps,
  listBoosts,
  openAppTab,
  removeApp,
  removeBoost,
  allowBoost, boostScriptsAvailable, exportAll, exportApp, importFile, setBoostOn,
} from '../dist/apps/index.js';
import { getPicture, listRecordings, removeRecording } from '../dist/record/index.js';
import { listJobs, readyToAct, removeJob, sayStep } from '../dist/jobs/index.js';
import { getLanguage, t } from '../ui/i18n.js';
import { jobProblem, jobRepairRequest, lastWorked, sourceProblem, sourceRepairRequest, whatChanged } from '../ui/repair.js';

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const builtInIds = new Set(BUILTIN_APPS.map((app) => app.id));
const builtInBoostIds = new Set(BUILTIN_BOOSTS.map((boost) => boost.id));

/** A steady colour for something with no picture, from its name. */
const hueOf = (text) => [...String(text)].reduce((sum, ch) => (sum * 31 + ch.codePointAt(0)) % 360, 7);

/** The square that stands for an app: its picture when there is one, its first letter when not. */
function art(label, picture, seed) {
  const box = el('div', 'app-art');
  if (picture) box.append(Object.assign(document.createElement('img'), { src: picture, alt: '', loading: 'lazy' }));
  else {
    box.classList.add('is-letter');
    box.style.setProperty('--hue', String(hueOf(seed)));
    box.append(el('span', '', [...String(label).trim()][0]?.toUpperCase() || '•'));
  }
  return box;
}

// Ways to begin a sentence, for someone who does not know what to ask. They
// only fill the box: the person finishes the sentence, and the agent works
// out whether it is a page, a change to a site, a task or a recording.
const STARTERS = ['page', 'site', 'task', 'record'];

export function createAppsView({ list, ask = null, onAsk, onSend = null, onBuild = null, onRepair = (_title, prompt) => onAsk(prompt) }) {
  const store = createChromeStore();
  let thumbs = {};
  let newTabApp = '';
  let staleIds = new Set(); // sources whose site changed

  if (ask?.form && onSend) {
    const fill = (text) => {
      ask.input.value = text;
      ask.input.focus();
      ask.input.setSelectionRange(text.length, text.length);
    };
    ask.form.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = ask.input.value.trim();
      // A starter on its own is half a sentence: nothing to send yet.
      if (!text || STARTERS.some((name) => text === t(`ask.start.${name}`).trim())) return ask.input.focus();
      ask.input.value = '';
      return onSend(text);
    });
    ask.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); ask.form.requestSubmit(); }
    });
    // Drawn with the cards, so they follow the language the person chose.
    ask.draw = () => {
      ask.input.setAttribute('aria-label', t('ask.label'));
      ask.starters?.replaceChildren(...STARTERS.map((name) => {
        const chip = el('button', 'idea', t(`ask.chip.${name}`));
        chip.type = 'button';
        chip.dataset.starter = name;
        chip.addEventListener('click', () => fill(t(`ask.start.${name}`)));
        return chip;
      }));
    };
  }

  function row(app, titles) {
    const card = el('article', 'app');
    card.dataset.app = app.id;

    const head = el('div', 'app-head');
    head.append(el('h2', '', app.name));
    // A built-in app the person changed is their copy; removing it brings the original back.
    const changedBuiltIn = app.origin === 'user' && builtInIds.has(app.id);
    if (app.origin === 'user') head.append(el('span', 'tag', t(changedBuiltIn ? 'apps.changed' : 'apps.yours')));

    const actions = el('div', 'app-actions');
    const button = (className, label, onClick) => {
      const node = el('button', className, label);
      node.addEventListener('click', onClick);
      actions.append(node);
      return node;
    };
    button('button', t('apps.open'), () => openAppTab(app.id)).dataset.action = 'open';
    button('button quiet', t('apps.customize'), () => (onBuild ? onBuild({ ask: 'customize', app: app.id }) : onAsk(t('apps.customizePrompt', app.name, app.id)))).dataset.action = 'customize';
    button('button quiet', t('apps.remix'), () => (onBuild ? onBuild({ ask: 'remix', app: app.id }) : onAsk(t('apps.remixPrompt', app.name, app.id)))).dataset.action = 'remix';
    // The person's own choice of what a new tab shows. One app at a time.
    const isNewTab = newTabApp === app.id;
    button('link', t(isNewTab ? 'newtab.stop' : 'newtab.use'), async () => {
      if (isNewTab) await chrome.storage.local.remove('apps.newtab');
      else await chrome.storage.local.set({ 'apps.newtab': app.id });
      refresh();
    }).dataset.action = 'newtab';
    if (isNewTab) head.append(el('span', 'tag', t('newtab.tag')));
    if (app.adapters.some((id) => staleIds.has(id))) head.append(mark());
    if (app.origin === 'user') {
      // One file with the app and the sources it was taught: a copy to keep or to give away.
      button('link', t('share.save'), async () => download(`${app.id}.app.json`, await exportApp(store, app.id))).dataset.action = 'save-file';
      button('link', t(changedBuiltIn ? 'apps.reset' : 'apps.remove'), async () => {
        await removeApp(store, app.id);
        refresh();
      }).dataset.action = 'remove';
    }

    const picture = art(app.name, thumbs[app.id], app.id);
    picture.dataset.action = 'open-art';
    picture.tabIndex = 0;
    picture.setAttribute('role', 'button');
    picture.setAttribute('aria-label', `${t('apps.open')}: ${app.name}`);
    picture.addEventListener('click', () => openAppTab(app.id));
    picture.addEventListener('keydown', (event) => { if (event.key === 'Enter') openAppTab(app.id); });
    card.append(
      picture,
      head,
      el('p', '', app.description),
      el('p', 'reads', t('apps.reads', app.adapters.map((id) => titles.get(id) || id).join(' · '))),
      ...(also(app).length ? [el('p', 'reads also', also(app).join(' · '))] : []),
      actions,
    );
    return card;
  }

  const mark = () => {
    const tag = el('span', 'tag needs-repair', t('drift.mark'));
    tag.dataset.mark = 'stale';
    return tag;
  };

  function repairButton(title, request) {
    const button = el('button', 'button small', t('drift.repair'));
    button.type = 'button';
    button.dataset.action = 'repair';
    button.addEventListener('click', () => onRepair(t('drift.repairTitle', title), request));
    return button;
  }

  /** The sources whose site changed, first in the list: every app that reads one shows less than it should. */
  function repairSection(sources, health) {
    const section = el('section', 'group repairs');
    section.dataset.group = 'repairs';
    const words = el('div');
    words.append(el('h2', '', t('drift.mark')), el('p', 'hint', t('drift.hint')));
    const head = el('div', 'section-head');
    head.append(words);
    const rows = el('div', 'repair-rows');
    rows.append(...sources.map((source) => {
      const record = health[source.id];
      const row = el('article', 'repair-row');
      row.dataset.stale = source.id;
      const said = el('div');
      said.append(el('strong', '', source.title), el('p', '', sourceProblem(source.site, record)), el('p', 'reads', `${lastWorked(record.lastOkAt)} · ${whatChanged(record.drift, record.readsPage)}`));
      row.append(said, repairButton(source.title, sourceRepairRequest(source, record)));
      return row;
    }));
    section.append(head, rows);
    return section;
  }

  /** What an app asks for beyond reading, as short tags for its card. */
  function also(app) {
    return [
      app.model ? t('apps.also.model') : '',
      app.jobs?.length ? t('apps.also.jobs', String(app.jobs.length)) : '',
      app.refresh?.at ? t('apps.also.refreshAt', app.refresh.at) : app.refresh?.everyMinutes ? t('apps.also.refreshEvery', String(app.refresh.everyMinutes)) : '',
    ].filter(Boolean);
  }

  let scriptsAvailable = true;
  let importSaid = '';

  // A boost changes a site instead of being a page, so it is switched on and
  // off rather than opened.
  function boostRow(boost) {
    const card = el('article', 'app is-boost');
    card.dataset.boost = boost.id;
    const head = el('div', 'app-head');
    head.append(el('h2', '', boost.name), el('span', 'tag', t('boosts.tag', boost.site)));

    const actions = el('div', 'app-actions');
    const button = (className, label, onClick) => {
      const node = el('button', className, label);
      node.addEventListener('click', onClick);
      actions.append(node);
      return node;
    };
    if (boost.needsAllow) {
      // Its script has not been allowed as it stands, so none of it is applied.
      button('button', t('boosts.allow'), async () => {
        await allowBoost(store, boost.id);
        refresh();
      }).dataset.action = 'allow';
    } else {
      const toggle = button(boost.on ? 'button' : 'button quiet', t(boost.on ? 'boosts.on' : 'boosts.off'), async () => {
        await setBoostOn(store, boost.id, !boost.on);
        refresh();
      });
      toggle.dataset.action = 'toggle';
      toggle.setAttribute('aria-pressed', String(boost.on));
    }
    button('button quiet', t('boostSet.open'), () => chrome.tabs.create({ url: chrome.runtime.getURL(`apps/boost.html?id=${encodeURIComponent(boost.id)}`) })).dataset.action = 'settings';
    button('button quiet', t('apps.customize'), () => onAsk(t('boosts.customizePrompt', boost.name, boost.id, boost.site))).dataset.action = 'customize';
    button('button quiet', t('apps.remix'), () => onAsk(t('boosts.remixPrompt', boost.name, boost.id, boost.site))).dataset.action = 'remix';
    if (boost.origin === 'user') {
      button('link', t(builtInBoostIds.has(boost.id) ? 'apps.reset' : 'apps.remove'), async () => {
        await removeBoost(store, boost.id);
        refresh();
      }).dataset.action = 'remove';
    }

    const does = [
      boost.hide.length ? t('boosts.hides', boost.hide.length) : '',
      boost.css.trim() ? t('boosts.restyles') : '',
      boost.script ? t('boosts.addsFeature') : '',
    ].filter(Boolean).join(' · ');
    card.append(art(boost.site, '', boost.site), head, el('p', '', boost.description), el('p', 'reads', does));
    if (boost.script) {
      // What it means to let code run on a site, said before the button, and the code itself for anyone who wants it.
      if (boost.needsAllow) card.append(el('p', 'notice', t('boosts.allowWhy', boost.site)));
      if (!scriptsAvailable) card.append(el('p', 'notice', t('boosts.needsSwitch')));
      const code = el('details', 'code');
      code.append(el('summary', '', t('boosts.seeCode')), el('pre', '', boost.script));
      card.append(code);
    }
    card.append(actions);
    return card;
  }

  // A recording is a walk the agent made: it is opened to read, edit and export.
  function recordingRow(recording) {
    const card = el('article', 'app is-recording');
    card.dataset.recording = recording.id;
    const head = el('div', 'app-head');
    head.append(el('h2', '', recording.title));
    if (recording.endedAt === null) head.append(el('span', 'tag', t('rec.recording')));
    const actions = el('div', 'app-actions');
    const open = el('button', 'button', t('rec.open'));
    open.dataset.action = 'open';
    open.addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL(`apps/recording.html?id=${encodeURIComponent(recording.id)}`) }));
    const remove = el('button', 'link', t('apps.remove'));
    remove.dataset.action = 'remove';
    remove.addEventListener('click', async () => { await removeRecording(store, recording.id); refresh(); });
    actions.append(open, remove);
    // Its first screen stands for it.
    const picture = art(recording.title, '', recording.id);
    const first = recording.screens.find((screen) => screen.hasPicture);
    if (first) {
      getPicture(store, recording.id, first.n).then((src) => {
        if (!src) return;
        picture.classList.remove('is-letter');
        picture.replaceChildren(Object.assign(document.createElement('img'), { src, alt: '', loading: 'lazy' }));
      });
    }
    card.append(picture, head, el('p', 'reads', t('rec.count', recording.screens.length, new Date(recording.startedAt).toLocaleDateString(getLanguage()))), actions);
    return card;
  }

  // A saved job is a task the agent did once, kept as steps. Run does them
  // again in the tab the person is on, with no model.
  const jobSaid = new Map(); // job id -> how its last run from here ended
  const jobBusy = new Set();
  function jobRow(job) {
    const card = el('article', 'app is-job');
    card.dataset.job = job.id;
    const head = el('div', 'app-head');
    head.append(el('h2', '', job.name));
    if (job.site) head.append(el('span', 'tag', job.site));
    if (job.health?.staleSince) head.append(mark());

    const form = el('form', 'job-form');
    const fields = job.inputs.map((input) => {
      const label = el('label', 'job-field');
      const box = Object.assign(document.createElement('input'), { type: 'text', name: input.name, value: input.example, required: true });
      box.setAttribute('aria-label', input.description || input.name);
      box.dir = 'auto';
      label.append(el('span', '', input.description || input.name), box);
      form.append(label);
      return box;
    });
    const actions = el('div', 'app-actions');
    const run = el('button', 'button', t(jobBusy.has(job.id) ? 'jobs.running' : 'jobs.run'));
    run.type = 'submit';
    run.dataset.action = 'run';
    run.disabled = jobBusy.has(job.id);
    const remove = el('button', 'link', t('apps.remove'));
    remove.type = 'button';
    remove.dataset.action = 'remove';
    remove.addEventListener('click', async () => { jobSaid.delete(job.id); await removeJob(store, job.id); refresh(); });
    actions.append(run, remove);
    form.append(actions);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (jobBusy.has(job.id)) return;
      jobBusy.add(job.id);
      jobSaid.delete(job.id);
      refresh();
      const values = Object.fromEntries(fields.map((box) => [box.name, box.value]));
      let result;
      try {
        result = await chrome.runtime.sendMessage({ type: 'oa-job-run', id: job.id, values });
      } catch (error) {
        result = { ok: false, text: String(error?.message || error) };
      }
      jobBusy.delete(job.id);
      jobSaid.set(job.id, result?.ok
        ? { ok: true, text: t('jobs.done', job.steps.length) }
        : { ok: false, text: result?.step ? t('jobs.stopped', result.step, job.steps.length, sayStep(job.steps[result.step - 1], values)) : (result?.text || t('jobs.failed')) });
      refresh();
    });

    const examples = Object.fromEntries(job.inputs.map((input) => [input.name, `‹${input.description || input.name}›`]));
    const steps = el('details', 'code');
    const listing = el('ol', 'job-steps');
    listing.append(...job.steps.map((step) => el('li', '', sayStep(step, examples))));
    steps.append(el('summary', '', t('jobs.seeSteps', job.steps.length)), listing);

    card.append(art(job.name, '', job.id), head);
    if (job.description) card.append(el('p', '', job.description));
    card.append(el('p', 'reads', job.runs ? t('jobs.ran', job.runs) : t('jobs.never')));
    if (job.authored) {
      const state = el('p', 'reads', t(readyToAct(job) ? 'jobs.checked' : 'jobs.unchecked'));
      state.dataset.check = job.check?.state || 'none';
      card.append(state);
    }
    if (job.health?.staleSince) {
      const line = el('div', 'notice');
      line.append(el('p', '', jobProblem(job)), repairButton(job.name, jobRepairRequest(job)));
      card.append(line);
    }
    card.append(steps, form);
    const said = jobSaid.get(job.id);
    if (said) {
      const line = el('p', said.ok ? 'job-said' : 'job-said notice', said.text);
      line.setAttribute('role', 'status');
      card.append(line);
    }
    return card;
  }

  function jobsSection(jobs) {
    const section = el('section', 'recordings jobs');
    section.dataset.group = 'jobs';
    const head = el('div', 'section-head');
    const words = el('div');
    words.append(el('h2', '', t('jobs.heading')), el('p', 'hint', t('jobs.hint')));
    head.append(words);
    const cards = el('div', 'cards');
    cards.append(...jobs.slice().reverse().map(jobRow));
    section.append(head, cards);
    return section;
  }

  function download(name, text) {
    if (!text) return;
    const href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(href), 10000);
  }

  /** What a file brought, in one sentence. */
  function sayImport(result) {
    if (!result.ok) return t('boostSet.importFailed', result.errors[0]);
    if (result.kind === 'boost') return t('boostSet.imported', result.name);
    if (result.kind === 'backup') return t('share.restored', String(result.apps.filter((a) => !a.same).length), String(result.boosts.length));
    const app = result.app;
    if (app.same) return t('share.same', app.name);
    return [
      t(app.copy ? 'share.addedCopy' : 'share.added', app.name),
      app.sourcesMissing.length ? t('share.missingSources', app.sourcesMissing.join(', ')) : '',
      app.jobsMissing.length ? t('share.missingJobs') : '',
    ].filter(Boolean).join(' ');
  }

  // One place to bring a file in, whatever it holds: an app, a boost or a
  // backup. Nothing arrives agreed to: an app asks for Allow, a boost is off.
  function importRow() {
    const row = el('div', 'import-row');
    const pick = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json', hidden: true });
    const open = el('button', 'link', t('share.import'));
    open.dataset.action = 'import';
    const backup = el('button', 'link', t('share.backup'));
    backup.dataset.action = 'backup';
    const said = el('span', 'hint');
    said.dataset.role = 'import-said';
    open.addEventListener('click', () => pick.click());
    backup.addEventListener('click', async () => download(`openagent-backup-${new Date().toISOString().slice(0, 10)}.json`, await exportAll(store)));
    pick.addEventListener('change', async () => {
      const file = pick.files?.[0];
      if (!file) return;
      importSaid = sayImport(await importFile(store, await file.text(), (await listJobs(store)).map((job) => job.id)));
      refresh();
    });
    said.textContent = importSaid;
    row.append(open, backup, pick, said);
    return row;
  }

  function recordingsSection(recordings) {
    const section = el('section', 'recordings');
    const head = el('div', 'section-head');
    const words = el('div');
    words.append(el('h2', '', t('rec.heading')), el('p', 'hint', t('rec.hint')));
    head.append(words);
    const cards = el('div', 'cards');
    cards.append(...recordings.slice().reverse().map(recordingRow));
    section.append(head, cards);
    return section;
  }

  async function refresh() {
    ask?.draw?.();
    const [health, apps, adapters, boosts, recordings, saved, jobs] = await Promise.all([readHealth(store), listApps(store), listAdapters(store), listBoosts(store), listRecordings(store), chrome.storage.local.get('apps.thumbs'), listJobs(store)]);
    const stale = adapters.filter((adapter) => health[adapter.id]?.staleSince);
    staleIds = new Set(stale.map((adapter) => adapter.id));
    thumbs = saved['apps.thumbs'] || {};
    newTabApp = (await chrome.storage.local.get('apps.newtab'))['apps.newtab'] || '';
    scriptsAvailable = boosts.some((boost) => boost.script) ? await boostScriptsAvailable() : true;
    const titles = new Map([...BUILTIN_ADAPTERS, ...adapters].map((adapter) => [adapter.id, adapter.title]));
    const group = (name, title, hint, cards, tail, start) => {
      const section = el('section', 'group');
      section.dataset.group = name;
      const head = el('div', 'section-head');
      const words = el('div');
      words.append(el('h2', '', title), el('p', 'hint', hint));
      head.append(words);
      if (start) head.append(start);
      const grid = el('div', 'cards');
      grid.append(...cards);
      section.append(head, grid);
      if (tail) section.append(tail);
      return section;
    };
    list.replaceChildren(
      ...(stale.length ? [repairSection(stale, health)] : []),
      group('pages', t('launch.pages'), t('launch.pagesHint'), apps.map((app) => row(app, titles))),
      group('boosts', t('launch.boosts'), t('launch.boostsHint'), boosts.map(boostRow)),
      // Things the person has not made yet are not explained to them in advance.
      ...(jobs.length ? [jobsSection(jobs)] : []),
      ...(recordings.length ? [recordingsSection(recordings)] : []),
      importRow(),
    );
  }

  // Health is written on every read; the list is only drawn again when what it says about a stale source changed.
  const staleIn = (health) => JSON.stringify(Object.entries(health ?? {}).filter(([, record]) => record.staleSince).map(([id, record]) => [id, record.drift, record.readsPage, record.pageItems]));

  // An app saved by the agent shows up without the panel being reopened.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes['apps.user'] || changes['apps.approved'] || changes['boosts.user'] || changes['boosts.on'] || changes['recordings.index'] || changes['apps.thumbs'] || changes['jobs.saved'])) refresh();
    else if (area === 'local' && changes['adapters.health'] && staleIn(changes['adapters.health'].oldValue) !== staleIn(changes['adapters.health'].newValue)) refresh();
  });

  return { refresh };
}
