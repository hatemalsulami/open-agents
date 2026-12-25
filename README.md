# OpenAgent

**Build your own apps inside Chrome, on top of the sites you are signed in to.**

The browser is the operating system, and the sites you use are its data. OpenAgent is a Chrome extension that lets you describe an app, get a working page, keep it, change it by asking, and share it as a file. It also lets you change the sites themselves: hide parts, restyle them, or add a feature.

Open source (MIT), no server of ours, no telemetry. Arabic and English, right to left throughout.

> **Status: early.** It works on the author's machine and in automated browser checks. Much of it has not been proven on real sites by anyone else. See [What is proven and what is not](#what-is-proven-and-what-is-not) before relying on it, and [ROADMAP.md](ROADMAP.md) for where it is going.

## What you can do with it

| You want | You get | How |
|---|---|---|
| A page of your own built from several sites | An **app**: its own tab, reading only the sources it declares, in a sandbox with no network | Ask in one sentence |
| A site to look or behave differently every time you visit | A **boost**: hide, restyle, or add a button or shortcut | Ask, or edit it by hand |
| A task done again without the AI | A **saved job**: the steps replayed in your tab, with boxes for what changes | Ask the agent to save what it just did |
| A flow documented screen by screen | A **recording**: a picture and a note per screen | Ask the agent to record a walk |
| Things done in your browser for you | An **agent** that reads, clicks, types and works across tabs | Type, or speak |

You do not need to know which of these you are asking for. The Apps tab has one box: say what you want to change or build.

## Quick start

1. Clone this repository.
2. Open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and pick the folder. Nothing needs building: the compiled output is committed.
3. Open the side panel (click the icon, or `Cmd/Ctrl+Shift+Space`).
4. In **Settings**, choose where the AI runs (next section) and press **Test connection**.
5. Go to **Apps**, type what you want, press Enter.

For boosts that add a feature, Chrome needs one switch: `chrome://extensions` → OpenAgent → **Details** → **Allow User Scripts**.

## Where the AI runs

| Option | Needs | Good for |
|---|---|---|
| **Claude Code on this computer** (through the connector) | Claude Code installed and signed in, Node 18+ | Building apps and boosts. This is the path the author uses and tests. |
| **A cloud API** (Anthropic, Google, OpenAI, or any OpenAI-compatible endpoint such as Ollama or OpenRouter) | Your own API key | The built-in agent: browsing tasks |
| **On your device** (Chrome built-in AI, or WebLLM on WebGPU) | A one-time model download | Short, concrete tasks, offline. Small models drift on long ones. |

Keys stay in `chrome.storage.local`. Requests go straight from your browser to the provider you chose.

### The connector

The connector lets an agent app on your computer drive this browser with its own sign-in. It is a small Node service with no dependencies that listens only on `127.0.0.1`.

```bash
npm run connector
```

Leave it running, then in **Settings** turn on **Let Claude Code and Gemini CLI use this browser** and choose **Claude Code on this computer**.

Claude Code is started with the browser tools only: no shell, no file access, and none of your own Claude Code plugins or hooks. After a `git pull`, the connector restarts itself and the extension reloads itself.

To use the browser tools from another agent app instead (Claude Code, Claude Desktop, Gemini CLI, Cursor, or anything that speaks MCP), open **Settings → Connect your AI apps**. Each app has its exact line or config with your paths filled in and a copy button, and shows **Connected ✓** once it has called in. For Claude Code that line is:

```bash
claude mcp add --scope user openagent -- node "$(pwd)/connector/server.mjs"
```

Only Claude Code is verified. The Claude Desktop, Gemini CLI and Cursor rows are untested.

Settings you can pass when starting the connector:

| Variable | Effect |
|---|---|
| `OPENAGENT_PORT` | Port (default 8791) |
| `OPENAGENT_EFFORT=low` | Claude Code thinks less: faster for changing a site, worse for building a page. The **Fast** switch under the Agent box does this per request. |
| `OPENAGENT_KEEP_SETTINGS=1` | Load your own Claude Code settings |
| `OPENAGENT_NO_RELOAD=1` | Do not restart or reload after an update |

`npm run connector:install` starts it at sign-in on macOS and Linux; `npm run connector:uninstall` undoes that.

**About subscriptions.** OpenAgent never uses a site's signed-in web session as a model API. A Claude subscription works only through an app that is itself signed in with it, such as Claude Code. Check that app's usage terms.

## How it works

**Sources (adapters).** A source is a small JSON description of how to read one thing from one site, plus a contract its output must meet. Running one opens a background tab in your signed-in session, reads, checks the contract and returns clean items, with no model call. A source reads either what the page draws or the data the site itself loads, which usually has more fields. When a site changes, the contract fails loudly and the agent is told to repair it. The agent learns a new site with one tool, `suggest_adapter`.

**Apps.** An app is `{id, name, permissions, html}`. It runs in a sandboxed frame with no network; the only door is a broker that gives it the sources it declared. Beyond reading, an app can ask for three things, each shown to you before it first runs: your AI reading what it read (sorting items, a short brief of them, or putting items about the same thing together), acting on a site through one of your saved jobs (after you approve the exact words), and a refresh schedule. The agent checks its own work before answering: script errors, empty pages, empty columns, sideways scroll.

**Boosts.** A boost is `{site, hide, css, script}`. One that only hides and restyles is CSS. One with a script runs on the real site as you, so it does nothing until you press **Allow**, where you can read its code. The agent inspects the real element, tries a change in your open tab without saving, and saves only when the trial comes back clean.

**Several tasks at once.** The Tasks tab takes one task per line and runs them side by side, three at a time, each in a tab of its own, never the one you are using. One board shows which are working, which need you, and what each found.

**A button on every site.** A small OpenAgent button sits in the corner of every page. Press it, say what you want done there, and watch it happen; it follows the job across pages. It uses the quick model, so it is fast and best for short jobs. Switch it off in Settings, or hide it per site.

**An app as your new tab.** Any app's card has **Use as my new tab**; the agent can set it too. With no app chosen, new tabs stay the browser's own page. The first time, Chrome asks whether to keep the change: press **Keep it** ("Change back" switches the whole extension off).

**Keeping and sharing.** An app saves as one file: the app and the sources it was taught, none of your data. Someone who adds it runs it on their own accounts and is still asked to allow it. **Back up everything** writes all apps and boosts to one file.

## Safety and privacy

- **Nothing leaves your browser except to the AI you chose.** There is no backend and no analytics.
- **The agent never types into a password field.** This is enforced in the page, not in the prompt.
- **Apps are sandboxed** with no network of their own, and read only the sources they declare.
- **Scripts on a site need your Allow**, again each time the script changes.
- **Acting as you needs your yes** to the exact words, in a dialog the app cannot touch.
- **Ask me before every action** makes every tool call wait for your approval.
- **The connector** listens on `127.0.0.1` only, holds no credentials, and is off until you turn it on.
- **Page content is treated as data, not instructions.** This reduces prompt injection; it does not eliminate it. Do not leave an agent unattended on sensitive signed-in sessions such as banking or email.

A source reading a site's own data re-asks with the page's own sign-in inside the page. The sign-in is never read out, stored or shown to the model.

To report a security problem, see [SECURITY.md](SECURITY.md).

## What is proven and what is not

Honest status, as of December 2026:

| Part | State |
|---|---|
| Agent reads, clicks, types across tabs | Works on real sites |
| Apps: build by asking, open, change, keep, share as a file | Works in automated browser checks and with a real Claude Code on stand-in sites. Lightly tried on real sites. |
| Sources reading a site's own data | Works on a stand-in dashboard. Not proven on real ones. |
| Boosts: hide and restyle | Works on a real site |
| Boosts that rebuild a part of a site (a nav into a side bar) | Works on a hard stand-in. Failed repeatedly on a real dashboard before the current tools; not retried since. |
| Saved jobs, recordings, build log, self-update | Work in automated checks. Lightly tried by the author. |
| Built-in sources for YouTube and X | Verified against the live sites in December 2026. Sites change. |
| Built-in sources for Instagram and TikTok | Written without live verification. Expect repairs. |
| Voice | Dictation that sends a command. Not an assistant. |
| Anyone but the author installing it | Not tried |

Known limits: a scheduled refresh runs only while Chrome and the connector are running; there is no account, sync or phone view; building an app takes one to three minutes; results vary between runs.

## Development

```bash
npm install
```

```bash
npm test
```

`npm test` builds and runs the unit tests. There is no linter.

- Plain JavaScript in `background/`, `panel/`, `apps/`, `content/`, `ui/` and `connector/server.mjs`.
- TypeScript (strict) in `src/`, compiled to `dist/`. **`dist/` is committed**, so rebuild before committing a change under `src/`.
- Strings live in `ui/i18n.js`, in English and Arabic. Layout uses CSS logical properties.

| Folder | What it holds |
|---|---|
| `background/` | Service worker, agent loop, tools, connector client |
| `panel/` | The side panel: Apps, Feed, Agent, Settings |
| `apps/` | Pages for an app's tab, the builder, the home page, boost settings, recordings |
| `content/` | Scripts that run in sites: page reading, actions, boosts |
| `connector/` | The local service that links Claude Code or Gemini CLI to the browser |
| `src/adapters/` | Sources: spec, runner, contract, reading drawn pages and site data |
| `src/apps/` | Apps, boosts, the broker, sharing |
| `src/jobs/`, `src/record/`, `src/log/` | Saved jobs, recordings, the build log |
| `providers/` | Cloud and on-device model providers |
| `sidepanel/`, `options/` | The older classic panel (task board, routines, knowledge) |
| `tests/` | Unit tests |

`CLAUDE.md` and `ROADMAP.md` say how the project is worked on, and `docs/history-2026-12.md` is the record of how it got here.

## Contributing

Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). The most useful contribution right now is trying it on your own sites and reporting what broke, with the build log (Settings → Build log → Export).

## License

[MIT](LICENSE)
