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

## Status

Last updated 2026-12-20. All work is on the branch `claude/beautiful-goodall-1anp17` (it continues `claude/gallant-bardeen-47o5r2`); `main` does not have it yet.

Step 1 (Agents) is in progress.

Proven on live sites:
- The YouTube and X sources read in a quiet background tab in 4 to 6 seconds (40 videos, 13 posts), three runs in a row. This was measured before the X source learned to step down the page; see below.
- Claude Code, on a subscription, drives the browser from a terminal and from the panel's Agent tab.

Still to prove before step 1 is done. Each needs an agent run, which is the author's action:
1. Asked about subscriptions, does Claude Code call the learned source first, or read the page? Read it off the panel: the first step should be `list_adapters` or `run_adapter`, not `read_page`.
2. Two agents at once through Claude Code. They share one tab context today (`ctx` in `background/connector.js` is one object for every call), so expect them to fight over a tab. Fix after the check shows how it fails.
3. Claude Code said it had shell and file access when started from the panel. It is started with `--tools ""`, which its own help (2.1.191) describes as "disable all tools". The connector now prints, at the start of each run, the tools Claude Code itself reports; the next run settles it.

Known faults: all five are fixed in code, with unit tests and a run of the extension in a test Chromium against the real connector. What each still needs in the test Chrome on live sites:
1. One browser at a time. *Fixed and run end to end* with two browser profiles: the second is told "another browser is already connected" and takes over when the first switches off (within 30 seconds). Nothing more to prove.
2. "Signed out" at once. The signed-out signs were read from the live sites on 2026-12-19 (X sends `/home` to its front page; YouTube shows a "Sign in" link). *To prove live:* sign out of one test site and refresh its source; it should say signed out in about a second.
3. YouTube thumbnails are worked out from the video address when the page gives none. *To prove live:* refresh the source and look for pictures on the lower rows.
4. Calls through Claude Code wait for approval when "Ask me before every action" is chosen. *Run end to end* with a stand-in agent app. `npm run connector:install` makes the service start at sign-in; the file it writes is unit-tested, but *installing it on a Mac has not been run*.
5. X is collected one screen at a time (up to 40 posts) and the "Show original" control is clicked once per post. The control's place in the page was read from the live site; *clicking it, and how many posts a hidden tab yields, are unproven.* Expect the read to take longer than before (about 10 seconds for 40 posts).

Step 2 (Build) has a first draft of the app runtime in `docs/drafts/app-runtime.patch`. It is unwired and does not build as is; treat it as notes.

## How we work

- Build and unit-test in the repository (`npm test`). There is no linter.
- Live checks run in a separate test Chrome on the author's Mac: its own profile at `~/.openagent/test-chrome`, a local control port (9333), OpenAgent loaded unpacked, signed in to the test sites only, Chrome sync off. The author starts that window; it is closed when not testing.
- An inspection connection keeps a hidden tab awake, so never judge hidden-tab behaviour through one. Run the extension's own code and read its result.
- Starting an agent run is the author's action. Reading pages and running sources can be automated.
- A site's signed-in web session is never used as a model API. Subscriptions are used only through the vendor's own app, by way of the connector.
- Hidden tabs get no animation frames. The page driver replaces them with a timer as the page starts loading (`src/adapters/chrome-driver.ts`).
