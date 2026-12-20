# ◆ OpenAgent — open-source AI browser agents for Chrome

AI agents that live in your Chrome side panel and **do things in your browser**: read pages, click, type, fill forms, take screenshots, work across tabs, and report back — like Claude in Chrome, but **open source, bring-your-own-model, and multi-agent**.

Where this is going: see [ROADMAP.md](ROADMAP.md).

**No API key required.** It can run a model entirely on your own machine — or use any cloud provider you already pay for.

| Where the model runs | Options |
|---|---|
| **On your device — no key, works offline** | **Chrome built-in AI (Gemini Nano)** · **WebLLM on WebGPU** (Qwen, Llama, Phi, Gemma) |
| **Cloud API — needs a key** | Anthropic (Claude Sonnet 5 / Opus 5 / Haiku 4.5) · Google (Gemini) · OpenAI (GPT-4o / 4.1) · any OpenAI-compatible endpoint (Ollama, OpenRouter, Groq, LM Studio, vLLM) |

No server, no telemetry, and nothing to build to use it (the compiled output is committed). Keys stay in `chrome.storage.local` and requests go **directly** from your browser to the provider you chose — or never leave your machine at all.

## Keeping and sharing an app

An app you made has **Save as a file** on its card: one file with the app and the sources it was taught. It holds none of your data. **Add from a file**, at the foot of the Apps tab, takes an app, a boost or a backup; the app runs on the other person's own accounts and still asks them for Allow. **Back up everything** writes all your apps and boosts to one file.

## What an app can ask for

Beyond reading its sources, an app may ask for three things, each shown to
you before it first runs:

- **Sorting by your AI** (`oa.sort`): what needs you and what is noise. The
  text goes to your own Claude Code through the connector, with no tools.
- **Acting on a site** (`oa.act`): runs one of your saved jobs, only after
  you say yes to the exact words, in a dialog the app cannot touch.
- **A schedule** (`refresh`): its sources are read again at a time of day or
  every so many minutes, while Chrome is open.

## Install

1. Clone or download this repo.
2. Open `chrome://extensions`, enable **Developer mode** (top right).
3. **Load unpacked** → select the repo folder.
4. Press `Cmd/Ctrl+Shift+Space` (or click the icon) to open the side panel.
5. Hit **⚙** in the panel, pick a provider, paste your key, press **⟳** to load the live model list, then **Test connection** → **Save**. You never need to leave the panel.

## Running with no API key at all

Pick either on-device provider in setup. Both need **one initial download**, then work with no network and no account.

### Chrome built-in AI (Gemini Nano) — nothing to install
Chrome ships a small model. Choose *"Chrome built-in AI"* and press **Test connection**; Chrome downloads the weights once (~2 GB) and manages them. Needs Chrome 138+ on desktop, roughly 22 GB free disk and 4 GB+ VRAM. If your build hides it, enable `chrome://flags/#prompt-api-for-gemini-nano`. The setup panel tells you exactly which of these is missing.

### WebLLM — genuinely open-source models on your GPU
Runs Qwen 3, Llama 3.2, Phi 3.5, or Gemma 2 locally via WebGPU. Chrome extensions may not load remote scripts, so fetch the runtime once:

```bash
./scripts/fetch-vendor.sh
```

Then reload the extension and pick *"Local open-source model (WebLLM + WebGPU)"*. The model weights (1.5–6 GB depending on choice) download on first use and are cached by the browser; after that it is fully offline.

**Be realistic about small models.** A 1.7B model on your laptop is not Claude. It handles short, concrete tasks ("read this page and summarize it", "find the price on this page") but drifts on long multi-step browsing. To compensate, on-device models get a **reduced 7-tool set** and a **strict JSON protocol** instead of native tool calling, which is far more reliable for them. Bigger local models do better if your GPU can hold them. Neither on-device engine can see screenshots, so the agent relies on page text.

## Adapters — read a site once, then never pay for it again

Driving a page click by click costs a model call per step. An **adapter** removes the model from the loop: it is a small JSON description of how to read one thing from one site (which page, which elements, which fields) plus a **contract** its output must meet. Running one opens a background tab in your own signed-in session, extracts, checks the contract, closes the tab, and returns clean items — zero model calls.

The **Apps** tab is the home screen of the side panel. An app is a page built on top of the sites you are signed in to: it opens as its own tab, reads only the adapters it declares, and runs in a sandbox with no network of its own. One example ships built in ("My feed": YouTube, X, Instagram and TikTok in one page). A **boost** is the other kind of app: it changes a site itself whenever you visit it (hide parts, restyle), and is switched on and off from the same list. One that only hides and restyles is CSS, and safe to pass on. One that adds a feature carries a script that runs on the real site as you: it does nothing until you press Allow on it, where you can read its code, and Chrome needs its own switch turned on once (chrome://extensions → OpenAgent → Details → Allow User Scripts).

The **Feed** tab sits next to it: it lists every adapter with its health, runs them with one button, and shows the items they return. It needs no AI provider at all. A broken adapter offers a one-click hand-off to the agent with a ready-made repair task.

The agent has three tools for the same runtime:

- `list_adapters` — what is installed, and whether each one is currently working.
- `run_adapter` — run one and get its items.
- `suggest_adapter` — looks at the open page and proposes the lists on it (items, fields, a ready spec), so the agent does not hunt for selectors.
- `save_adapter` — the agent writes a new adapter, or repairs a broken one, after working out the selectors once. An adapter reads either the drawn page (`extract`) or the data the site itself loads (`data`: an address pattern, the path to the list, field paths, and optionally further pages). The second kind gives far more fields on dashboards; nothing about your sign-in is read or kept.

When a site changes, the contract fails loudly instead of returning wrong data, and the agent is told to repair the adapter. Adapters are data, not code: read-only, https-only, confined to their own site, and validated before they are stored.

Built in: `youtube.subscriptions` and `x.following`, both verified against the live sites on 2026-12-19. Sites change; when one does, the contract fails and the adapter needs a repair.

### Working on the adapter runtime

The runtime is TypeScript in `src/adapters/`, compiled to `dist/adapters/` (committed, so loading the extension needs no build).

```bash
npm install
```

```bash
npm test
```

`npm test` rebuilds and runs the unit tests. Commit the regenerated `dist/` with any change to `src/`.

## What it does

### Arabic and English, fully RTL
Press **🌐** in the panel (or pick a language in Settings) to switch. Arabic is a real translation, not a transliteration: the whole interface flips to RTL, dates and numbers use Arabic locale formatting, and URLs, model ids and element refs stay left-to-right so they remain readable inside Arabic text. The agent is also told to reply in your language.

### Mention tabs with @ — and scope the agent to them
Type **@** in the composer to pick from your open tabs. Mentioned tabs become the agent's **scope**: it starts there instead of opening a blank tab, and `list_tabs` shows it nothing else. Click the **🔓** chip to turn it into **🔒** and the agent is *hard-locked* to those sites — navigation anywhere else is refused by the tool layer, not merely discouraged by the prompt.

### Plan mode — for long tasks and small models
The agent writes a short numbered plan, then executes **one step at a time with a fresh context per step**, carrying forward only a one-line finding from each. This is what makes on-device models usable: context stops growing with the task. On by default for on-device models (`auto`), and switchable to always/never in Settings.

### You can see it working
The tab being driven shows a live overlay: a scanning sweep while the agent reads, a pulse around whatever it clicks or types into, and a badge naming the current action. It lives in a closed shadow root with `pointer-events: none`, so it cannot affect the page or intercept your clicks, and it clears itself if a run ends unexpectedly.

### Streaming answers
Replies appear word by word as the model writes them, with a live caret, instead of arriving in one silent block after twenty seconds. When the turn completes the live text is replaced in place by properly rendered markdown — no duplicate bubbles. Streaming changes nothing about what you are charged; turn it off in Settings if you prefer whole answers. On-device models always arrive complete.

### Cost meter and spend cap
The status bar shows the **estimated money** spent, not just token counts — in USD or SAR. Set **"Stop an agent after spending"** in Settings and an agent halts the moment its estimated spend reaches your limit and tells you why, rather than quietly burning credit. Costs also appear on every board card and in history. Estimates use public list prices and are marked with ≈; on-device models are always free.

### The interface
The side panel (`panel/`) has four screens: **Apps**, **Feed**, **Agent** and **Settings** (provider, model, language). It is written from scratch with system fonts, CSS logical properties for right-to-left, and light and dark themes. Board, Routines and Knowledge live in the older **classic panel** (`sidepanel/`), which Settings opens in a tab.

### Precise input mode — makes Google Sheets, Docs & Notion actually work
Apps like Google Docs/Sheets/Slides, Notion and Figma ignore ordinary automated clicks (they check `event.isTrusted`). Precise input mode sends **real hardware-level input** through the Chrome DevTools Protocol, so the agent can genuinely edit them — the capability that lets Claude in Chrome fill spreadsheets. It is **automatic**: on by default only for the specific apps that need it, off everywhere else, so most browsing never triggers it. On those sites Chrome shows a *"started debugging this browser"* banner while the agent works — that is expected and safe, and clicking **Cancel** on it stops the agent immediately. Every debugging session is dropped the moment work finishes. Switch it to always-on or fully off in Settings. Password fields stay blocked in this mode too.

### Task board — live mission control
The **📋** tab is a board of every agent: a card each showing its status (working / needs you / idle / error), **what it is doing right now** with the step count, and **the page it is on** — click the page to jump to that tab. Running agents update live. Below the live cards, **History** keeps the last 100 finished tasks (first task, final answer, tokens spent, when) and survives Chrome restarting the extension, since it is persisted rather than held in memory.

### Voice — have answers read to you
Press **🔈** in the panel to turn on automatic reading, or **🔊** under any single answer to replay just that one. It uses the voices already installed on your machine (`speechSynthesis`) — no API, no network, nothing leaves the device — and picks an Arabic voice when the UI is Arabic. Answers are rewritten for ears first: code blocks and raw URLs are dropped instead of being spelled out, and link text is read in place of the link. Voice and speed are configurable in Settings.

### Batching — the biggest cost saver
The `batch` tool runs up to 8 actions in a single model call (click → type → wait → find). Since every separate tool call is another round trip through the model, batching is where most of the token savings live. A batch **stops at the first failure** and reports which action failed and what was skipped, so a stale element ref costs one batch instead of a whole task.

### Multiple agents at once
Press **＋** to spawn another agent. Each one gets **its own Chrome tab group** (color-coded to its chip) and works in parallel — research a product in one, monitor a dashboard in another, fill a form in a third. Click a chip to switch; double-click to rename.

### Routines — agents on a schedule
The **🕒** tab lets you save a task and a schedule: every day at 08:00, weekdays, weekly, every N minutes, or once at a specific time. Optionally give it a starting URL. Chrome fires the routine via `chrome.alarms`, the agent runs in the background, and you get a desktop notification with the result.

### Record a walk through a site
Ask the agent to record a flow (a sign-up, a checkout, an onboarding) and it keeps every screen it passes: a picture, what it did there, and what it noticed. The recording opens as its own page and stays under Apps → Recordings, where you can rewrite the notes, copy a picture to paste into Figma or a document, download the pictures, or download the whole walk as one page. The agent never types a password: it asks you to, then carries on.

### The builder
Create, Customize and Remix open the builder: a full tab with the conversation on one side and the app on the other. Say what you want; four steps (Read, Write, Check, Ready) show what the agent is at, and the app opens beside the conversation as soon as it is saved, so you watch it being checked and fixed. Keep asking for changes there, or open the app in its own tab. A request typed on the home page is built the same way.

### Save a job and run it again
After the agent has done something on a site (added a product, filed a form, opened a report), ask it to save that as a job. It keeps the steps, and what changes each time (a name, a price, the search words) becomes a box to fill in. The job appears under Apps → Saved jobs: fill the boxes, press Run, and the steps are done again in your tab without the AI, in seconds. If the site has changed, it stops and says at which step. The agent also uses saved jobs itself when you ask for the same thing again.

### Your apps, as a home page
Everything you have built is a card with a picture: pages, boosts and recordings. Open it as a full tab (Alt+Shift+H, or the grid button in the panel), type what you want to build, and the side panel opens and builds it; the new app appears among the cards.

### Changing a site by asking
Ask in plain words ("turn the top nav into a side bar on the right"). The agent reads the part of the site involved (`inspect_element`), tries its change in your open tab as often as it needs (`try_boost`: nothing is saved and you are asked for nothing), and saves once it holds. A trial reports its own faults: a script error, an old part left showing, items that go nowhere, content covered. You press Allow once, on the saved result, if it carries a script.

### Boosts you can set by hand
A boost changes a site every time you visit it. Besides asking the agent, each boost has a Settings page: untick or remove what it hides, add your own, edit its CSS and script, switch it on or off, and save it as a file. Add someone else's from a file in the Apps tab; it arrives switched off.

### Nothing is lost on a restart, and a build log to improve from
Conversations are saved and come back after the browser or the extension restarts. Every request leaves a small record (the tools that ran, how long each took, how it ended, what it cost) with your Good / Not good and a note. Settings → Build log exports it as one file.

### Export everything
The **⭳** button turns a session into a **self-contained HTML report** — full chat, every tool call with its arguments and output, and **every screenshot the agent took**, all embedded so a single file is shareable. **{ }** exports the raw JSON (conversation, context, usage) for pipelines.

### Custom agent instructions
In Settings, add persistent instructions applied to every agent — language, tone, preferred sites, output format, sites to avoid. Safety rules always take precedence over them.

### Token discipline
Agent runs cost real money, so the extension actively manages context: old screenshots are dropped from what the model sees (they're the single biggest cost) while staying in exports, older tool output is truncated, and live token usage is shown in the status bar. Tune both in Settings.

### Tools the model gets
**Targeted lookups (cheap, context-friendly):** `find` — locate elements by description, returns a handful of refs · `read_section` — read only the passages about a topic · `extract_links` — compact link list

**Whole-page reads (expensive):** `read_page` · `get_page_text` · `screenshot`

**Actions:** `navigate` · `click` · `type_text` · `select_option` · `scroll` · `press_key`

**Tabs:** `list_tabs` · `open_tab` · `switch_tab` · `close_tab` · `wait`

Page reads are capped to a character budget derived from the model's context window (1,500 for Gemini Nano, 16,000 for cloud models), and a result that still overruns is truncated with a pointer to `find`. On-device models get a reduced 8-tool set that leads with the targeted lookups, because a small model that reaches for `read_page` on YouTube exhausts its window in one call.

## Connector — use Claude Code or Gemini CLI as the agent

Agent apps on your computer can drive this browser through OpenAgent. The app keeps its own sign-in (including a Claude or Google subscription); OpenAgent supplies the browser tools: read a page, click, type, work across tabs, run an adapter. Needs Node 18+. First, in the side panel, open **Settings** and turn on **Let Claude Code and Gemini CLI use this browser**.

### Type in the OpenAgent panel

```
OpenAgent panel  ⇄  connector service  ⇄  Claude Code
                          ⇅
                   OpenAgent extension (127.0.0.1 only)
```

1. In a terminal, from this folder, start the service and leave it open:

   ```bash
   npm run connector
   ```

2. In **Settings**, choose **Claude Code on this computer** as the AI provider and press **Test connection**.
3. Type your task in the **Agent** tab.

Claude Code is started for each message with the browser tools only: no shell and no file access. Follow-up messages continue the same conversation.

### Type in the agent app

Register the connector once, then use the app as usual:

```bash
claude mcp add openagent -- node "$(pwd)/connector/server.mjs"
```

```bash
gemini mcp add openagent node "$(pwd)/connector/server.mjs"
```

Both ways work together when the service is running. Without the service, one agent app can use the browser at a time.

### Safety

The connector has no dependencies, holds no credentials and listens only on `127.0.0.1` (port 8791; set `OPENAGENT_PORT` to change it). Browser-facing requests must come from a browser extension; the service's own route needs a secret kept in `~/.openagent/connector.json`, readable only by you. It is off until you turn it on. Agents started from the panel each work in their own tab, so several can run at once. Only one browser is driven at a time: a second browser with the switch on is told that another is connected. With **Ask me before every action** chosen in the settings, each action an agent app asks for waits for your answer in the panel, the same as the built-in agent's; if the panel is closed, the action is refused.

The mic in the Agent tab takes a spoken command: say what to do on the page in front of you, and it is done and answered aloud. Chrome turns your speech into text with its own speech service.

Claude Code started from the panel runs with the browser tools only, and without your own Claude Code settings (plugins, hooks, skills), which are for your coding and get in the way here; your sign-in still applies. Start the connector with `OPENAGENT_KEEP_SETTINGS=1` to load them. It also runs without Claude Code's update check and usage reporting, which could hold up the first message.

Most of a build's time is Claude Code thinking between steps. `OPENAGENT_EFFORT=low npm run connector` makes it think less: changing a site gets about three times faster, building a page gets worse, so it is off unless you set it. The **Fast** switch under the Agent box does the same for one request at a time, with no restart. Settings → Build log → Export shows, per step, how long the agent thought and how much it wrote.

After an update (a pull or a merge) nothing needs restarting: the connector starts its new code by itself, and the extension reloads itself and opens its tabs again. Start the connector with `OPENAGENT_NO_RELOAD=1` to switch this off.

To have the service start by itself whenever you sign in to your computer (macOS and Linux), run `npm run connector:install` once; `npm run connector:uninstall` undoes it. Its messages go to `~/.openagent/connector.log`.

## Can I use my Claude Pro / Max subscription?

**Not from the website session, and not as an API key.** Anthropic subscriptions sign in to Anthropic's own apps; OpenAgent's built-in agent needs an **API key** from the [Anthropic Console](https://console.anthropic.com/settings/keys), billed separately. Any tool that spends your subscription by reusing your browser session risks your account. The same applies to ChatGPT Plus and Gemini Advanced.

What does work is the **Connector** above: an app that is itself signed in with your subscription, such as Claude Code, uses OpenAgent's browser tools. Check that app's own usage terms and limits.

## Safety model

- **Password fields are hard-blocked** in the content script — the model cannot override it.
- **Approval mode** — switch to *"Ask me before every action"* to approve or deny each tool call.
- **Prompt-injection defense** — the system prompt treats page content as data, never instructions, and tells the agent to report injection attempts. This is a mitigation, not a guarantee: **don't leave an agent unattended on sensitive logged-in sessions (banking, email).**
- **No middleman** — no backend exists; the only network calls are to your chosen provider.
- Chrome internal pages (`chrome://`) are inaccessible by design.

## Architecture

```
manifest.json      MV3, no build step — plain ES modules

background/
  service-worker.js  owns all sessions; port protocol; routine alarms
  agent.js           the loop: model → tools → results → model
  tools.js           tool schemas + tab/navigation/screenshot executors
  session.js         per-agent state, event log, context pruning
  routines.js        schedules ⇄ chrome.alarms

providers/
  index.js           registry, shared message format, config validation,
                     actionable API-error messages
  models.js          curated catalogs + live model listing
  anthropic.js · gemini.js · openai.js (also all compatible endpoints)
  local.js           on-device adapter (built-in AI + WebLLM)
  json-tools.js      tool calling for models with no native tool API

offscreen/           invisible page hosting on-device inference
                     (WebGPU is unavailable in service workers)
vendor/              WebLLM runtime — fetched, never committed

content/
  content-script.js  page reading (indexed outline) + DOM actions

sidepanel/           chat UI, session chips, routines view
  markdown.js        safe renderer (builds DOM, never innerHTML)
  export.js          HTML report + JSON export
ui/setup.js          provider setup form — shared by panel and options
ui/i18n.js           English + Arabic strings, RTL switching
background/scope.js  tab/origin boundary enforcement for @-mentions
options/             advanced settings
scripts/dev-harness.html   runs the setup form outside Chrome, with assertions
```

**One internal message format.** Everything is Anthropic-style content blocks (`text` / `image` / `tool_use` / `tool_result`); each adapter converts to its wire format. Adding a provider is one file implementing `chat()`.

**Typing that frameworks see.** `type_text` sets values through the native setter and fires `input`/`change`, so React/Vue forms register it.

**Model lists are fetched, not hardcoded.** Provider catalogs drift and vary by billing tier, so once a key is entered the extension loads the models that key can really call and silently switches away from one that has become unavailable. A model or quota error explains which setting to change rather than echoing the raw API text.

## Development

No toolchain required. To exercise the setup form without loading the extension:

```bash
python3 -m http.server 8899
```

then open `http://localhost:8899/scripts/dev-harness.html` — it runs the real component against a stubbed `chrome.storage` and prints assertions.

## Known limitations (roadmap)

- Responses are non-streaming (each step appears when it completes).
- Sessions live in the service worker; Chrome may discard them after long idle periods.
- No cross-origin iframe access (Chrome restriction; would need the `debugger` API).
- Routines only fire while Chrome is running.
- Scope locking covers extension-driven navigation; it is not a substitute for browser-level site blocking.

## Contributing

PRs welcome. Keep the no-build-step rule, keep files focused, and never weaken the safety model (password block, approval gating, injection defenses).

## License

[MIT](LICENSE)
