# Roadmap

## Goal

The browser is the operating system, and the sites you are signed in to are
its data. OpenAgent lets a person **create a new app on the fly, inside
Chrome, on top of those sites**: describe it, get a working page, keep it, use
it whenever you like, change it by asking, and share it.

Think of what Replit does for building an app from a prompt, but the app
lives in your browser and is built from your own accounts instead of from a
server and a database.

An app is a page of your own. It can combine several sites into one view, be
interacted with, be changed at any time, and stay up to date. A page that
puts YouTube and X side by side is one example of such an app. It is not the
product. The product is being able to build that, or anything like it,
yourself.

## What everything else is for

- **Sources** (adapters) are how an app reads a site: learned once, reused
  with no model call. They are the parts apps are built from.
- **The agent** is how an app gets built and changed: it writes the page,
  learns a new site when the app needs one, and repairs what breaks. Doing
  one-off tasks in the browser is a side benefit, not the goal.
- **The connector** lets the agent be Claude Code, Gemini CLI or any harness
  that speaks the Model Context Protocol, on the user's own subscription.
  Rule: a new capability is not finished until it is reachable through the
  connector as a tool, so that an agent app can build apps too.
- **The panel** is where a person asks for an app and finds the ones they
  have.

Work that does not move a person closer to building their own app waits.

## Sequence

One step at a time. Each step ends with a test in a real signed-in browser.

1. **An app runs.** The app runtime is wired in: an app is a full page in a
   sandbox that can read only the sources it declares. One app ships built
   in, made by hand, to prove the runtime.
   *Done when* that app opens as its own tab, shows live data from two sites,
   and can be refreshed.
2. **An app is built by asking.** From the panel or a connected harness, a
   prompt produces a new app, and a second prompt changes it. The change
   stays.
   *Done when* a prompt produces a working app without a developer.
3. **An app can use any site.** When an app needs a site nobody has taught
   yet, the agent learns it and the app uses it.
4. **Apps are shared.** Export and import as one file, fork someone else's,
   with an app's permissions shown before install.
5. **Beyond the extension.** Only when the extension blocks us: the store
   rejects shared apps, apps must run with the browser closed, or we need
   network access an extension cannot get.

## Decided for now

- Interacting with an app means inside its own page: filter, sort, open,
  mark. Apps do not act on the sites themselves (like, post, buy) yet;
  sources are read-only.
- The agent may act on a site when the person asks it to (2026-12-20). It
  asks before anything is posted, sent or bought.
- Data stays in the browser.

## Not now

A hosted platform, mobile, a marketplace we run, re-hosting video, a Chromium
fork, polishing individual sources beyond what an app needs.

## Code map

| Folder | Role |
|---|---|
| `src/adapters/` → `dist/adapters/` | The engine: sources as data, contracts, runner (TypeScript). |
| `src/apps/` → `dist/apps/` | Apps as data, the permission broker, the registry, the in-app library, the built-in example (TypeScript). |
| `src/record/` → `dist/record/` | Recordings: a walk through a site kept screen by screen, and its export as one page (TypeScript). `apps/recording.*` is its page. |
| `src/log/` → `dist/log/` | The build log: one small record per request, its summary and export (TypeScript). |
| `src/jobs/` → `dist/jobs/` | Saved jobs: the trace of what the agent did, the job built from it, and how an element is found again (TypeScript). |
| `apps/` | The page an app opens in (`host`) and the sandbox it runs in. |
| `background/` | The agent, its tools, sessions, routines. |
| `providers/` | Model connections. |
| `connector/`, `src/connector/` | Lets agent apps on this computer (Claude Code, Gemini CLI) use the browser. |
| `panel/` | The side panel: Apps, Feed, Agent, Settings. |
| `content/` | Scripts that run in the sites: `boosts.js` applies boosts. |
| `ui/` | Shared strings (Arabic and English) and icons. |
| `sidepanel/` | The classic panel. Frozen: no new work. |

## Status

Last updated 2026-12-20, at the close of a long session. The work is on the
branch `claude/beautiful-goodall-1anp17`; the author's Mac has it on
`adapters`; `main` does not have it yet. The detailed record of how each piece
was built and checked is in `docs/history-2026-12.md`.

**Honest picture: this is a working demo, not a product.** Every piece of the
goal has a first version. Few have been used by the author on real sites, and
nobody else could install it. The author's words at the close: "it looked
like a demo project. It's not working fully… that's just a start."

| Piece of the goal | Built | Tried by the author on real sites |
|---|---|---|
| An app runs in its own tab ("My feed": YouTube, X) | Yes | Yes, works |
| Instagram and TikTok in "My feed" | Yes, written blind | No |
| An item opens inside the app (pop-up of the video or post) | Yes | Not reported |
| Boosts: hide, restyle, add a feature to a site | Yes | Yes, works |
| Boost settings by hand, save as a file, add from a file | Yes | No |
| A good app from one sentence (kit, self-check, small edits) | Yes | No. Earlier tries gave "a simple, strange app" |
| The builder: conversation beside the app | Yes | No |
| Launcher and full-tab home | Yes | No |
| Saved jobs: a task kept as steps, run again with no model | Yes | No |
| Recording a walk through a site | Yes | No |
| Saved conversations and the build log | Yes | No |
| Follow-up messages, two agents at once, agent without the author's plugins | Yes | Yes, works |
| Voice | Yes | Yes: parked, "just a voice recording" |
| An app that uses a site nobody taught (step 3) | No | |
| Sharing apps (step 4) | No (boosts and recordings export only) | |

**What keeps it a demo, in the order it matters.**
1. *Unjudged work.* Nine rows above have never met a real site. Until they
   do, nobody knows which are good.
2. *Set-up.* It needs an unpacked extension, Node, a terminal running the
   connector, and Claude Code. Nobody else can use it.
3. *Nothing leaves the browser.* Apps, boosts, jobs and conversations live in
   one Chrome profile: no account, no sync, no backup, no sharing of apps.
   (The author named this as "no OAuth and saved thing".) Reading a site
   needs no OAuth, since the person is already signed in; an account would
   be for sync and sharing, and "Data stays in the browser" would have to be
   revisited.
4. *Reliability.* Sources break when a site changes; the agent takes one to
   three minutes to build an app; jobs work in one tab.
5. *Two agents to maintain.* The extension has its own built-in agent and
   also drives Claude Code through the connector.

**To decide at the start of the next session.**
- *Lean fully on existing harnesses?* The author pointed to T3 Code: an open
  control plane that builds no agent of its own and drives the ones already
  on the machine (Claude Code, Codex, any ACP agent) on the person's own
  subscriptions. OpenAgent's connector already works this way. The open
  question is whether to drop the built-in agent, support more harnesses
  through one protocol, and put all effort into what is ours: apps, sources,
  boosts, jobs. (Read from T3 Code's readme only, not its code.)
- *What "saved" means:* export and import files only, or an account with
  sync.
- *One thing to make real.* Pick one row and take it from demo to something
  the author uses weekly, before widening.

**The first real problem: the morning desk** (chosen by the author on
2026-12-20). The problem, in the author's terms: "I open several tabs every
morning to find out what needs me." The feed, the inbox, the numbers
dashboard, the Slack check and the community replies are one shape:
*read several signed-in sites → decide what matters → show it on one page →
act, with the person's yes → repeat without being asked.*

The desk is one page: Slack mentions, community posts waiting for a reply,
and the author's key numbers; each item marked "needs you" or "noise"; a
reply sent from the page after the exact words are shown; refreshed before
the author sits down. It is the first app, not the product: the product is
the building blocks it forces into existence, which every later app reuses.

| Building block | State |
|---|---|
| Read a site (sources) | Works for YouTube and X; Slack, the community and dashboards are untaught |
| Show it on one page (apps) | Works |
| Decide what matters: `oa.sort` | **Built 2026-12-20.** The app's items go to the person's own Claude Code, which gets no tools; only allowed labels come back; an item is never sent twice |
| Act from the page: `oa.act` | **Built 2026-12-20.** Runs a saved job after the person says yes to the exact values, in a dialog the app cannot reach |
| Run on a schedule: `refresh` | **Built 2026-12-20.** `{"at": "07:30"}` or `{"everyMinutes": 60}`; the sources are read with the app closed, while Chrome is open |
| Read a number, not only a list | Works as an ordinary source (tiles with label and value); nothing new was needed |

**Where the desk stands (2026-12-20).** The three missing blocks are built
and an app must be allowed again when it starts asking for any of them.
*Proven* in Chromium on stand-in chat, community and numbers sites: 35
checks with a stand-in model (sorted, asked before replying, No and Yes,
reply posted with the exact words, the job's tab closed, a job refused for
another site, the alarm firing with the app closed, Arabic and phone width).
A real Claude Code (2.1.191) sorted seven items in 7.5 s for under half a
cent and ignored an instruction planted in one of them. Asked in one
sentence, it built a working desk with AI labels (an Arabic question
included), the numbers, a reply box that goes through the yes dialog, and
the 07:30 schedule.
*Not proven:* any real site. The sources for Slack, the community and the
dashboards do not exist; they have to be taught on the author's Mac, signed
in, and that is the next step.
*Weak:* the real build took four tries on my side before the guide and the
self-check made the agent use `oa.sort` instead of its own keyword rule,
and the last build took 485 s. To let the person reply from a page, the
agent first has to do one reply on the site by hand (with their yes) so the
job can be saved. A job's whole address can now be an input, but only on
the site the job was saved on.

What is left, in order: teach the sources on the author's Mac, signed in
(Slack mentions, the community's unanswered posts, the dashboards' numbers);
save one reply job per site; ask for the desk in the builder; use it for a
week.

Rules for it: a reply never goes out without the person's yes, and that
block lives in the extension, not in an instruction to the model. The
schedule runs only while Chrome is open and the connector is running; say
so in the page. Out of scope for the first desk: mail, an account or sync,
anything that runs with the browser closed.

Other problems of the same shape, for after the desk: a waiting-on tracker
(things asked for and not yet answered), meeting prep, a competitor watch
that shows only what changed, a merchant's store desk, repeated form work
as saved jobs.

**Learning a site in one step, and a first test on a dashboard (2026-12-20).**
`suggest_adapter` looks at the open page and proposes its lists with a ready
spec. Checked on six fixture pages, and with a real Claude Code on a stand-in
store admin (top nav; orders, customers and number tiles):

- *Change the site:* "move the top navigation to the left as a sidebar" gave a
  CSS boost in 64 s; it holds on the site's other pages.
- *Build on the site:* one page with orders, customers, the day's numbers and
  one search took 93 s. Three sources were learned with three
  `suggest_adapter` calls and no selector probing (the author's earlier real
  run took 328 s, mostly probing).

Not tried on a real site. Still missing for "customize any
SaaS": a source that reads a site's own API with the signed-in session (today
sources read pages only), and one entry point so a person never chooses
between "app" and "boost".

**Updates apply by themselves (2026-12-20).** The connector watches the files
on disk. When its own code changes it starts the new code once no agent is
working; when the extension's files change the extension reloads itself and
opens its tabs (apps, home, builder) again. Apps, sources and conversations
stay. `OPENAGENT_NO_RELOAD=1` switches it off. Checked live for the connector;
for the extension, the reload and the reopening were checked separately,
because the test browser cannot bring a self-reloaded extension back. The
first real proof is the next merge on the author's Mac. The side panel closes
on a reload and has to be opened again by hand.

**Apps as files (2026-12-20).** An app the person made has "Save as a file":
one file with the app and the sources it was taught, and no data, approval or
saved job. "Add from a file" at the foot of the Apps tab takes an app, a boost
or a backup; "Back up everything" writes all apps and boosts to one file.
Nothing already in the browser is written over (a clashing app is added
beside it), an added app still asks for Allow, and an added boost is off.
Checked in a test browser across two profiles. Not carried yet: saved jobs,
recordings and conversations. Opening an app on a phone still needs a hosted
snapshot, which is undecided.

**One box, and no wait on Allow (2026-12-20).** The self-update was proven on
the author's Mac. The Apps tab now starts with one box, "What do you want to
change or build?": what is typed goes to the agent as it is, in a
conversation of its own, beside the site in view, and the agent works out
whether it is a page, a change to a site, a task or a recording. The separate
Create, New boost, Save a job and Record buttons are gone; four starters fill
the box for someone who does not know how to begin. Empty Saved jobs and
Recordings sections are not shown. An app the agent saves that only reads
runs at once (a page with no network cannot send what it reads anywhere), so
the agent checks its work straight away; an app that asks for the AI, a saved
job or a schedule still waits for Allow, and so does anything added from a
file. The builder tab is now reached from the home page and from Customize
and Remix. Checked in a test browser with a stand-in agent; not with a real
agent and not on a real site.

**Sources can read a site's own data (2026-12-20).** The author's first real
run on a store dashboard gave a thin page: the source read the 15 rows and 5
columns the page drew. A source can now carry `data` instead of `extract`: it
reads the JSON the page itself loads (address pattern, path to the list,
field paths) and can ask for further pages the way the page asked for the
first. The page makes its requests as it always does; what a request carried
stays in the page and is never stored or shown to the agent. `suggest_adapter`
loads the page again and offers these lists (D1, D2…) beside the drawn ones.
On a stand-in dashboard that loads orders from its own API with a token: 60
orders with all fields instead of 15 with three; a real Claude Code chose the
data source by itself and built an orders page with totals, filters and
search in 92 s. Not tried on a real site. Limits: reading only (GET), at most
10 pages, and a site that loads its data in a way the note-taking does not
see (a web socket, a worker) still needs the drawn page.

The same run showed the agent reporting a nav change that the page did not
show: "to the right" was read as moving items inside the bar. It is now told
to ask when a layout request can mean two things, to check a boost with a
screenshot without loading the page again, and never to report a change the
screenshot does not show.

**Changing a site, after the author's run on a real store dashboard failed six times (nav into a
right side bar).** The agent had been working blind: it could not read an
element's classes, colours or HTML, every script change needed Allow before it
could be seen, and a failing script said nothing. Now:
- `inspect_element` gives the real tag, classes, attributes, computed look,
  what is inside (links, colours), the site's colour tokens and the HTML.
- `try_boost` applies css and script to the open tab only, with no Allow and
  nothing saved, loading the page the way a saved boost would. It reports by
  itself: a script error, a script that never started, nothing of the agent's
  on the page, the old part still showing beside the new one, items that go
  nowhere, content covered, sideways scroll, a full reload on each press, no
  handling of page changes, a menu copied by hand. It returns a screenshot.
- Every boost script is given `openagent.onRoute`, `openagent.whenReady` and
  `openagent.press` (press the site's own item by its label), and reports its
  errors.
- The guide has a recipe for rebuilding a part of a site: build your own
  element, hide the old one, take the real logo, icons, links and colours,
  use it before saving.

Proven on a stand-in dashboard made awkward on purpose (Arabic, right to left,
hashed class names, menus on buttons with no address, redrawn on every page
change): 35 checks without a model, and a real Claude Code on the author's own
sentence. Five runs, 157–343 s each; each run's fault became a finding the
next trial reports. The last run's side bar moves the site without reloading,
marks the current section, opens submenus inside itself and hides the old nav.
Still weak: results differ from run to run, icons came out dark on the dark
bar, and four minutes is slow. NOT tried on that dashboard: a real one may
resist in ways the stand-in does not. Not built: picking by clicking on the
site, and running a script in the page's own world.

**Speed.** The build log now records, for each step, how long the agent took
before it and how much it wrote. A real run showed the tools take under 3 s
each; the time is the agent thinking between steps (30-100 s each). So:
- `try_boost` takes small edits to what was tried last, and `save_boost` with
  `from_try` saves the last trial without it being written out again.
- A trial's open findings (script error, old part still showing, dead items,
  covered content, emoji, a marked item that will go stale) block the save.
- `OPENAGENT_EFFORT=low|medium|high` on the connector sets how hard Claude
  Code thinks. Default unchanged.
- Self-checks added on the way: a page reports columns empty in every row; a
  source's test run names fields empty in every item.

Measured with a real Claude Code on the stand-in dashboard, the nav request:
default effort 250-534 s; low 76, 151, 143 s (one of three fully clean, one
with an emoji, since gated); medium 73, 318, 66 s (uneven). Building the
orders page at low effort took 76-130 s against 92 s, but was worse: wrong
field paths or dropped fields, and fewer orders. So low effort is good for
changing a site and not yet for building a page; it is a setting, not the
default. Not tried on real sites.

**Fast switch.** A switch in the Agent composer, shown when Claude Code is
the agent and remembered. On, the next request starts Claude Code at low
effort on the same model and carries on the same conversation; off, the next
one is back to normal. The build log marks which requests were Fast. Its
tooltip says what it trades: good for changing a site, off for building a
page. Checked in a browser with a stand-in (14 checks) and with a real Claude
Code switching mid-conversation. Not in the builder tab or the home page.

**An app as the new tab page.** The author asked for "a new Google home page"
and the agent built a start page, then said Chrome does not allow replacing the
new tab. That was wrong: OpenAgent had not built it. Now the manifest
overrides the new tab with a page that shows the chosen app, or hands the tab
back to the browser's own page when none is chosen. A card action and a tool
(`set_new_tab`) choose it. 15 checks pass in Chromium. Not tried in the
author's Chrome. Known: Chrome asks once to keep the change, and "Change
back" there disables the extension; the address bar keeps the focus, so an
app's own search box needs a click.

**Connect section.** Settings lists Claude Code, Claude Desktop, Gemini CLI
and Cursor, each with its exact line or config (this computer's real paths,
reported by the connector), a copy button, and "Connected ✓" once that app has
really called in (the connector records the name each app introduces itself
with). 16 checks pass in Chromium, including real Claude Code turning its own
row on. Claude Desktop, Gemini CLI and Cursor are untried: their config
locations and the names they give are from memory, not verified.

**The button on every site.** A content script (`content/widget.js`) puts a
small button on every page, in a closed shadow root. Press it, type what you
want, and it is done on that page; the box follows the request across page
changes and shows the answer. It reuses the spoken-command path: the page is
given up front and the request runs on the quick model. The link to the worker
is held only while a request runs. Settings has a switch and "hide on this
site". 24 checks pass with a stand-in agent; real Claude Code did three
requests on a stand-in shop in 1.6-5.4 s to act. Not tried on real sites.
Known: the quick model is weak on long jobs; no voice in the box; "Open the
panel" is unproven (headless has no side panel); a request that needs a yes
can only be answered in the panel.

**The task list.** A Tasks tab takes several tasks at once, one per line.
Each becomes a conversation of its own in a tab of its own (never the tab the
person is using), three at a time, the rest waiting their turn. One board
shows each task: waiting, working (with what it is doing), needs you, done,
failed or stopped, with what its agent said; Open goes to the conversation.
Skip, Stop, Stop all and Clear finished. The board survives a restart; a task
that was waiting or working then shows as stopped. Rules in `panel/tasks.js`,
queue in the worker. 18 checks pass with a stand-in agent. Known: tasks run in
background tabs of the same window, so an agent that takes a picture briefly
brings its tab to the front; no list from the on-page button yet; the built-in
(API key) agent was not tried with it.

### Work in flight (parallel sessions)

Four pieces are being built at once, each by its own session on its own
branch, cut from `claude/beautiful-goodall-1anp17`. The lead session merges
each branch back there once its checks pass; the author then merges on the
Mac as before. This table is the tracker: the lead keeps it current.

| # | Piece | Branch | State |
|---|---|---|---|
| A | Inline players in apps: an app shows a site's official player inside a card | `claude/oa-inline-players` | merged to lead branch |
| B | Actions without asking: the agent records an action as a saved job itself, acts before it asks, and a starter set (like, save) | `claude/oa-actions` | merged to lead branch |
| C | Pick by clicking: point at a part of a site and say hide, restyle or move. Also the widget itself: always on the right, hold opens the panel, one press fans out Ask, Pick, Summarize, Mute | `claude/oa-pick` | merged to lead branch |
| D | Your own image in an app, and the Fast switch in the builder tab and home page | `claude/oa-image-fast` | merged to lead branch |
| E | Real pieces of sites inside apps: a live, signed-in part of a real page (a post, a video, a table) inside an app card | `claude/oa-site-pieces` | merged to lead branch 2026-12-26, untried on real sites |
| F | Boosts in the site's own world: hooks for page changes and the site's data, so a boost can rebuild a part of a site | `claude/oa-site-world` | merged to lead branch 2026-12-26, untried on real sites |
| G | A design system for apps: real components the agent must build from, and a look check before it answers | `claude/oa-design-system` | merged to lead branch 2026-12-26, untried on real sites |
| H | Site memory: a few lines kept per site after a task, loaded only on that site, readable and editable by the person | `claude/oa-site-memory` | merged to lead branch 2026-12-26, untried on real sites |
| I | Sources and saved jobs that notice a site changed: each answer is compared with the shape learned, a broken one is marked stale and said so, with a repair path | `claude/oa-site-drift` | merged to lead branch 2026-12-27, untried on real sites |
| J | A tab group per agent: the tabs a running task owns are grouped and named, and the Tasks tab jumps to them | `claude/oa-tab-groups` | merged to lead branch 2026-12-27, untried on real sites |
| K | Start without a terminal: Chrome starts the connector itself through native messaging, with the local port kept as a fallback | `claude/oa-native-start` | merged to lead branch 2026-12-27, untried on real sites |
| L | A data source keeps a drawn-page fallback: `suggest_adapter` and `save_adapter` record how to read the same list from the drawn page, so a source whose data address changed still shows something | `claude/oa-drawn-fallback` | merged to lead branch 2026-12-27; stand-in sites only |
| M | Loose ends: the Tasks check's timing race, "Show tabs" in the builder, an open player covering a dialog | `claude/oa-loose-ends` | merged to lead branch 2026-12-27; stand-in sites only |

States: started, checks pass, merged to lead branch, on the Mac, tried on real sites.

Notes from the merged pieces:
- **A, inline players.** `oa.player(element, item)`: the host page draws the
  site's official player over a box in the app; the address is derived by
  OpenAgent (`src/apps/players.ts`), never given by the app. YouTube, TikTok
  and Instagram; at most three at once. 27 browser checks pass. The players
  never loaded here (the network blocks those sites), so real playback, sound
  and X posts are unverified.
- **B, actions.** The agent can write a job's steps without doing them, and
  dry-run it: each target is looked for on the page and nothing is pressed.
  An app's button presses only after the person's yes. 26 browser checks
  pass on a stand-in site. No real model and no real site tried; no ready-made
  like or save for real sites ships.
- **C, pick by clicking.** In the widget's box, Pick outlines the part under
  the pointer; a click selects it. "Hide this" needs no model: it adds a
  selector to one "My changes to <site>" boost, at once, with Undo; "all like
  it" hides the whole set. A typed change goes to the agent with the part's
  details up front. 49 browser checks pass on a stand-in page with hashed
  class names. Not tried on real sites.
- **D, your own picture and Fast.** `oa.pickImage`, `oa.image`,
  `oa.removeImage`: the host page takes one picture, scales it down and keeps
  it for that app only. Fast is now in the builder tab and the home page. 47
  browser checks pass. A real file dialog and a real Claude Code run were not
  tried.
- **The widget, by the lead.** Always bottom-right in every language. One
  press fans out Ask, Pick, Summarize and Mute; holding it opens the side
  panel on release. 30 browser checks pass. That the hold really opens the
  panel is unproven (the test browser has no side panel).
- **Voice in the widget, by the lead.** One press listens at once and shows
  a labelled list: the words as they are heard, Mute the mic, Type instead,
  Pick, Summarize. The finished sentence is sent; the answer is read out in
  the best voice the computer has. Listening runs in the extension's hidden
  page, so the microphone is allowed once for OpenAgent, not per site. 17
  browser checks pass with heard words fed in. **Real listening is unproven:**
  the test browser has no microphone or speech service, so whether Chrome
  lets the hidden page hear after the permission is given is the first thing
  to try. Second pass, free only (the author chose no paid voice service):
  it keeps hearing through pauses and ends after 1.3 s of quiet; the
  listening language is its own switch (EN / ع); Claude Code is warmed while
  the person speaks; scroll, back, forward and reload are done on the spot
  with no agent; the box has a mic that listens again after each answer and
  cuts the reading when pressed; answers are asked for in one sentence and
  read in the best installed voice. 24 browser checks pass. Still not Sky:
  no live speech model, so no true interrupting and a system voice.
- **Deeper pages, by the lead.** With the same "model" permission as
  sorting, an app can ask for a brief of what it read (`oa.brief`: a
  headline and points, each tied to the items it rests on) and for items
  about the same thing to be put together (`oa.group`: one story told by
  three sources is one card). No tools for the model, site text fenced as
  data, answers accepted only in that shape, remembered for the same items.
  9 browser checks and 6 unit tests pass with a stand-in AI. Not tried with
  a real model or on real sites.
- **Fonts, by the lead.** IBM Plex Sans and IBM Plex Sans Arabic on every
  extension page, files kept in `ui/fonts` (no network). Not in the on-page
  widget (a site could then detect the extension) and not in apps the agent
  builds (their sandbox takes no outside files).

Shared test kit: `tests/browser/fake-claude.mjs` stands in for Claude Code;
`tests/browser/tasks.mjs` is the pattern for a browser check.

**Start the next session here.**
1. The author runs the builder once on real sites (Apps → Create, one
   sentence), marks the reply Good or Not good, and exports the build log
   (Settings → Build log). That one file says whether step 2 is closed.
2. Decide the three questions above.
3. Then build the morning desk, in the order given above. Its sources are
   step 3 (an app that needs a new site) done for real.

**Parked, with the reason in the history file:** voice as a real assistant;
command memory, site notes and smaller page snapshots (a faster, cheaper
agent); click-to-pick for boosts; putting recorded screens into Figma;
deeper apps (store desk, one inbox, price watch, research board).

**What E, F and H added (2026-12-26), and what they have not proven.**
All three passed their own browser checks against stand-in sites; none has
met a real site or a real model.

- *Pieces* (`oa.piece(element, { url, selector?, height? })`): the app page
  draws a live, signed-in frame of a real page over a box in the app,
  cropped to `selector`; https only, only on the sites of the app's own
  sources, four at once; the app gets only `close()` and `ended`. Known
  failure: a site that refuses framing and whose service worker answers page
  loads does not show (a note and an Open button appear). An app that shows
  pieces of more than one site keeps Allow, because a piece's address is
  sent to its site.
- *Boosts in the site's own world*: a boost script gets `site.onPage(fn)`,
  `site.go(path)`, `site.data(match, fn)`, `site.when(selector, fn)` and
  `site.keep(element)`. The boost's code stays isolated; a fixed shim in the
  page's world does these five things for it over a private port. A
  page-wide MutationObserver now blocks a save. Unknown: real routers
  (`go()` reloads if nothing redraws in 1.5 s), lag on heavy sites.
  One real Claude Code run on the stand-in dashboard ("move the nav from top
  to the right with clear ui") used `site.go`, `site.onPage` and `site.keep`,
  no page-wide observer and no emoji, tried four times before saving, and
  took 217 s. The saved boost was not then allowed and looked at.
- *Site memory*: `remember_site` and `forget_site_note`; notes for a site
  are shown to the agent when a run starts or arrives there (at most 600
  characters), confirmed by ordinary tool calls, dropped after two misses or
  45 days; listed and editable in Settings; in the build log export. It
  costs about 2,000 characters on every run for the brief and tools. The
  saving in steps is unproven: run one task twice on a real site and compare
  step counts in the build log.

- *Design system* (piece G): pages are composed from `oa.ui.*` (page,
  section, tabs, toolbar, search, chips, card, row, stats, table, chart,
  form, empty, problem, skeleton, toast, modal) over shared tokens, light
  and dark, Arabic and English, 360px to a full tab. `save_app` now reports
  a page that brings its own styling, and a look check (overflow, cut text,
  targets under 40px, contrast, unsized pictures) at the open width and at
  390px. The phone-width check now really narrows the page, so it finds
  faults it used to miss. My feed is rebuilt on the kit (version 4). About
  63 KB of kit per app page; system fonts only.
  A real Claude Code run showed pages came out tidy but plain (content
  flush to the edge, a brief run together in one paragraph, hand-made group
  headings), so the kit gained `oa.ui.brief(result)`, `oa.ui.groups(result,
  draw)`, a centred reading column for pages of words and lists, and
  `page.append` now lands under the header. A second real run used both with
  no styling of its own. It took 467 s, slower than before; not yet looked
  into.
  Three more real runs on a numbers page (stat tiles, a chart, a searchable
  table of 60 orders) showed where the time goes: the agent wrote its own
  styling first and redid it (330 s), then, once told up front to use the
  components, misused them in guessable ways (`page('Title', […])`,
  `stats([{label, value}])`, column names as plain strings, rows as lists,
  `page.add`, a search `placeholder`). The kit now takes all of those as
  meant, the table has its own `search:true`, and the rule "components from
  the first line" leads `save_app`. The third run took 162 s. That page
  still added its parts straight to `document.body`, so it had no title or
  margins; the check now says so. Two more runs after that: one looped for
  over 13 minutes on option names from other libraries (`datasets`, `cols`,
  rows as lists), so those are now taken as meant and every wrong-option
  error shows the whole right call; the next took 164 s and its page has
  the title, margins, five tiles in a row, the chart and a searchable
  table. Run times still vary a lot between runs of the same sentence.
  Pieces L and M (2026-12-27): a data source now keeps the drawn page as a
  fallback (values come back as the page writes them, e.g. "1,211.50 SAR");
  a Stop pressed before a run existed was ignored and is now carried out;
  the builder has "Show tabs"; a player or piece hides and pauses under a
  dialog. Known and left: a conversation started elsewhere takes over an
  open builder.

**What I, J and K added (2026-12-27), and what they have not proven.**

- *Sources and jobs that notice a site changed*: a source learns its shape
  over its first three good runs; two breaking results in a row mark it
  stale, and an app reading it gets "X changed its page; this source needs
  repairing" instead of an empty list. The Apps tab has a Needs repair
  section with a Repair button that starts an agent conversation. A job
  step that cannot find its element twice marks the job stale. Signed out or
  offline never counts. Limits: a server error page or an unrecognised
  signed-out page can look like a change; existing data sources have no
  drawn-page fallback until rebuilt.
- *A tab group per agent*: each run's tabs sit in one group named after the
  task, folded when it ends; the person's own tab is never grouped or
  closed; an agent cannot use another agent's tabs; outside apps each get
  their own group (before, two shared one tab). "Show tabs (n)" in the Tasks
  tab and the conversation list. It also fixed a fault from an earlier
  commit: every text answer of the built-in agent ended in "stream is not
  defined". Untried in a normal, headed Chrome.
- *Start without a terminal*: `npm run install-host` writes a native
  messaging host that lets Chrome start the connector itself; without it
  everything works as before. A connector Chrome started ends after ten idle
  minutes. Settings shows how it was started, the command to copy, Start and
  Stop. The manifest gains `nativeMessaging`. Nothing was run on a Mac: its
  paths are from documentation, and Claude Code's sign-in when Chrome starts
  it is the first thing to check. For a store release the permission should
  become optional, and `install-host` needs `--id`.
- *From the author's Salla run (2026-12-27)*: the agent tried a new sidebar
  on top of an older sidebar boost that was still on, and took the old
  boost's work for its own. `try_boost` now refuses to run on top of a
  script boost for the same site and says how to rework it (`instead_of`) or
  run beside it (`alongside`); a boost that only hides or restyles is
  mentioned, not refused.

### Extension or our own browser: decided on 2026-12-26, stay an extension for now

The author asked whether apps and site changes feel basic because OpenAgent
is an extension, and whether a Chromium fork would fix it. Answer after
reading the code and what forks cost: **the limits felt today are choices
made in this code, not limits of an extension.**

| What feels basic | Real cause | An extension can do it? |
|---|---|---|
| A site cannot be fully changed | Boost scripts run in a separate world from the site's own code, so they cannot reach its router, data or components | Yes: the same Chrome API can run them in the site's own world |
| Apps show text, not the real thing | Apps were given no network and no frames, for safety; only three official players were let in | Yes: a real piece of a signed-in site can be shown inside an app |
| Pages look strange | Each page's look is written fresh by the agent; the kit is thin and often ignored | Yes: this is design work, not a platform limit |
| The site's own data is not fully used | Sources read a site's data; nothing writes through it | Partly: reading is done; writing stays behind saved jobs on purpose |

What only a browser of our own gives: its own tab strip, address bar and
sidebar; no install step, no "Keep it" prompt, no Allow User Scripts switch;
no store review; engine-level hooks. What it costs: C++ and a 100 GB build;
a security release to follow every week or two for ever; signing and
auto-update on each platform; no Google sign-in sync; protected video
(Netflix and the like) not playing; and every user has to change browser.
BrowserOS, the open-source fork closest to this idea, is a funded company
and still keeps its agent outside the browser code, driving it from a
separate program.

**Rule for revisiting:** fork only when the product is proven in the
extension and the blocker is the browser's own chrome or the store. The
cheap path then is a Chromium build that ships this same extension inside
it with a handful of patches, so nothing built now is thrown away.

**Order of work from here** (replaces the earlier list):
1. *Real pieces of sites inside apps.* Show a live, signed-in part of a real
   page (a post, a video, a table) inside an app card, not a text copy.
2. *Boosts in the site's own world.* Hooks for page changes and the site's
   own data, so a boost can rebuild a part of a site, not only restyle it.
3. *A design system for apps.* Real components (media card, table, chart,
   tabs, form) the agent must build from, and a look check before it answers.
4. *Site memory*, then *sources and jobs that notice a site changed* (from
   the note below).
5. *Start without a terminal*; *a tab group per agent*.

Parked: voice, and more widget features.

### What other open-source browser agents do better (read on 2026-12-26)

Read from the READMEs of twelve projects, not their code, and not run. Their
numbers are their own claims.

**The finding that matters:** no browser tool is far ahead. Browser Use's own
test of four tools on 100 tasks, with the same model, gave every tool about
60 out of 100 and 11% of tasks fully solved; they differed two- to threefold
in tokens (2.1M to 6.7M input tokens a task), not in success. So the engine
is not what to swap. What is worth taking, in the order it would be built:

1. **Site memory** (Webcmd's "sitemap memory", Browser Use's domain skills,
   site-memory). After a task, keep a few lines per site: what pages exist,
   which selectors held, the traps. Load them only on that site. This is
   aimed at our own measured waste: most of a slow run is the agent probing
   a site it has already seen. Ours would live in the extension's storage,
   readable and editable by the person, and be exported with the build log.
2. **Sources and jobs that notice when a site changed** (Schrute). It learns
   the request behind a page, as our data sources do, and then keeps the
   result honest: it compares each answer with the shape it learned, marks a
   skill stale when a field it needs goes missing, lets unused skills fade,
   and falls back to the browser when the direct call stops working. We have
   the first half (a source's contract) and none of the upkeep.
3. **One step that does many** (Playwriter, Browser Harness, Webcmd). The
   agent sends one short program for a whole multi-step job instead of one
   tool call per click. Browser Harness had the lowest token use this way.
   We have `batch`; the gap is that our agent seldom uses it, and that 28
   tool descriptions are sent on every run.
4. **Start without a terminal** (BrowserCtrl). Chrome itself starts the
   helper through native messaging, so there is no `npm run connector` and
   no local port. This would remove the step people fail at first.
5. **A tab group per agent** (Playwriter), so the person sees which tabs a
   running task owns. Small, and fits the Tasks tab.

Not worth taking: a second planner agent on top of the one that acts
(Nanobrowser and its forks), a vector search over open tabs (mcp-chrome),
and anything that defeats bot checks (Schrute's stealth transports), which
is against how this project treats the sites it sits on.

## How we work

- Build and unit-test in the repository (`npm test`). There is no linter.
- Live checks run in a separate test Chrome on the author's Mac: its own profile at `~/.openagent/test-chrome`, a local control port (9333), OpenAgent loaded unpacked, signed in to the test sites only, Chrome sync off. The author starts that window; it is closed when not testing.
- An inspection connection keeps a hidden tab awake, so never judge hidden-tab behaviour through one. Run the extension's own code and read its result.
- Starting an agent run is the author's action. Reading pages and running sources can be automated.
- A site's signed-in web session is never used as a model API. Subscriptions are used only through the vendor's own app, by way of the connector.
- Hidden tabs get no animation frames. The page driver replaces them with a timer as the page starts loading (`src/adapters/chrome-driver.ts`).
