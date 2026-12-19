# Roadmap

## Goal

An open-source agentic layer for the browser, where the web is your operating
system: agents do your tasks in it, you reshape any site, and you build and
share your own mini apps on top of the sites you already use.

## Three pillars, one engine

| Pillar | What the user does |
|---|---|
| **Agents** | Hands over a task; several agents work across tabs. |
| **Customize** | Changes how any site looks and behaves. |
| **Build** | Makes a mini app from their own accounts, then shares or forks it. |

The shared engine: every site the system learns to read or act on becomes a
reusable piece (an *adapter*). An agent uses it to do a task without re-reading
the page, a customization hooks onto it, and an app is built from it.

## Two front doors

Everything the platform can do is offered two ways, from the same engine:

- **The panel**, for people: Feed, Agent, Settings.
- **The connector**, for agent apps: Claude Code, Gemini CLI or any harness
  that speaks the Model Context Protocol gets the browser's tools, signed in
  as the user, and keeps its own sign-in and subscription.

Rule: a new capability is not finished until it is reachable through the
connector as a tool. That is what lets other harnesses build on the platform.

## Where open source wins

- **Cost and speed on repeated work.** A learned site is reused with no model
  call. Measured as tokens per repeated task.
- **Any model and any harness**, including local models and other agent apps.
- **Extensible by users**: sources, apps and tools.
- **Data stays in the browser.**

## Sequence

One step at a time. Each step ends with a test in a real signed-in browser.

1. **Agents.** A capable model connected, through an API key or through the
   connector; several agents side by side in the panel; the agent reaches for
   learned sources before reading a page.
   *Done when* a real multi-step task finishes on live sites, and a repeated
   read costs no model calls.
2. **Build.** Apps as full pages in a sandbox that can read only the sources
   they declare; the agent writes an app from a prompt, from the panel or from
   a connected harness; export and import as one file.
   *Done when* a prompt produces a working app without a developer.
3. **Customize.** Site changes made by prompt and saved as shareable pieces.
4. **Community.** Share and fork through files and GitHub, with an app's
   permissions shown before install.
5. **Browser.** Only when the extension blocks us: the store rejects shared
   apps, apps must run with the browser closed, or we need network access an
   extension cannot get.

## First target

Ten people other than the author still using it after 30 days.

## Not now

A hosted platform, mobile, a marketplace we run, re-hosting video, a Chromium
fork.

## Code map

| Folder | Role |
|---|---|
| `src/adapters/` → `dist/adapters/` | The engine: sources as data, contracts, runner (TypeScript). |
| `src/apps/` → `dist/apps/` | Apps, permission broker, in-app library (step 2). |
| `background/` | The agent, its tools, sessions, routines. |
| `providers/` | Model connections. |
| `connector/`, `src/connector/` | Lets agent apps on this computer (Claude Code, Gemini CLI) use the browser. |
| `panel/` | The side panel: Feed, Agent, Settings. |
| `ui/` | Shared strings (Arabic and English) and icons. |
| `sidepanel/` | The classic panel. Frozen: no new work. |
