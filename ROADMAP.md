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

Last updated 2026-12-20. All work is on the branch `claude/beautiful-goodall-1anp17`; `main` does not have it yet.

The goal above was restated on 2026-12-20: the app a person builds is the product, and agent work serves it.

**Step 1 (An app runs).** An app is one piece of data (name, the sources it may read, its whole page). It opens as its own tab from the Apps view in the panel, or through the `list_apps` and `open_app` tools. It runs in a sandbox with no network and reaches the browser only through a broker that reads the sources the app declared, opens or loads only addresses those sources returned, and keeps a small private store. An app that did not ship with the extension asks first, naming what it will read. One app ships built in, "My feed" (YouTube, X, Instagram and TikTok in one page, in Arabic and English).

- *Proven* in Chromium with the extension loaded and two local pages standing in for the sites: the app opens as a tab, shows both sources, Refresh brings new items, filter, search and "opened" marks work and survive a reload. A second app written to steal what it read got nothing out by fetch, image, script, stylesheet, frame, form, pop-up, WebSocket or by sending its own frame elsewhere.
- *Known gap:* an app can still open a WebRTC connection, which the sandbox policy cannot switch off. It does not matter for the built-in app; it has to be closed, or stated to the person, before apps written by others are run (step 4).

**Step 1 is closed:** on 2026-12-20 the author opened "My feed" in the test Chrome and it showed the real YouTube and X.

**Step 2 (An app is built by asking) is built, and proven with the tools called by hand, not yet by a real agent.** The Apps view has Create, and each app has Open, Customize and Remix; these put the request in the agent's composer. The agent has `get_app` and `save_app`: saving opens the app in its own tab, asks the person the first time and again if it reads more than before, and an already open tab shows the new version. A built-in app that was customized becomes the person's copy and can be undone.

- *Proven* in Chromium: every button, a new app created, changed and widened through the tools, the built-in app customized and restored, and the agent told plainly when an app is broken or names a source that does not exist.
- *Not proven:* a real agent (Claude Code from the panel) writing a good app from one sentence. That is the author's run, and it is what closes step 2.

Asked for next by the author, in this order:
1. **A deeper view inside an app.** Built: an app can ask for the real page of an item (the video playing, the post with its replies) to be shown in a pane beside it, in the same tab, with the person signed in. The app cannot read the pane. It works for any site, because inside an app's tab the site's refusal to be framed is taken off. *Proven* with a stand-in page that refuses framing; *not proven* on the real sites, where a site may still resist being framed or not see the person as signed in.
2. **TikTok and Instagram in the main feed, so one page covers the social sites.** Both are now built-in sources (`instagram.feed`, `tiktok.following`) and "My feed" reads all four. They were written without seeing the live pages and are NOT proven: expect one or both to need their selectors corrected after the first live run. A source that fails says so in the app and does not stop the others.

3. **Apps that change a site itself** (remove Shorts from YouTube, restyle it), like Arc's Boosts. First version built: a *boost* is a second kind of app in the same Apps list, with a name, a site, things to hide and CSS. It is created, changed and remixed by asking (`save_boost`, `list_boosts`, `set_boost`), switched on and off from the list, and applies at once to open tabs and on every later visit. One ships built in, "YouTube without Shorts", switched off. A boost is only CSS, and CSS that could load anything is refused, so a boost is safe to pass on. *Proven* in Chromium on a stand-in site; *not proven* on a real site, and the built-in one's selectors have not been checked against YouTube. **A boost can also add a feature** (asked for by the author on 2026-12-20): it may carry a script, run on each page of its site after it loads, through Chrome's user-scripts facility. The script sees the page but not the site's own code or the extension. It runs on the real site as the person and cannot be boxed in the way an app's page is, so: nothing of such a boost runs until the person presses Allow on it in the Apps list, where they are told what allowing means and can read the code; a changed script must be allowed again; plain ways of sending data out (fetch, sockets, cookies, building code from text) are refused when saving, which is a bar and not a wall. Chrome also has its own switch, "Allow User Scripts" on the extension's page in chrome://extensions, which the person turns on once; the panel and the agent say so when it is off. *Proven* in Chromium on a stand-in site that forbids every script of its own: saved, waited, allowed, ran in the open tab and after reload, switched off and on, changed and re-allowed, removed. *Not proven:* on a real site, or written by a real agent. *To settle before boosts are shared (step 4):* a script from someone else needs more than a bar.
4. **One item on its own.** Built: a source can say how one of its items is shown alone (the site's own player or post card), and the app's tab shows that as a centred pop-up instead of the whole page. The four built-in sources each have such a rule. *Not proven* on the real players.

**A fault that blocked building from the panel, found on 2026-12-20 and fixed.** With Claude Code as the agent, only the first message of a conversation could use the browser. Claude Code's own records on the author's Mac show its browser tools missing at the start of every later message (a new Claude Code process was started for each message, resuming the conversation, and it began before its tools had connected), so it told the author the extension was disconnected. Now one Claude Code process is kept per conversation and every message goes to it; a process that has just started gets its message only once it has asked for its tools. The fault did not reproduce away from the Mac, so the fix is *proven* only as far as: two real Claude Code versions (2.1.191, the Mac's, and 2.1.353) answering several messages, a stopped message and a continued conversation through the real connector with tools present each time, and the same in Chromium with a stand-in. *Not proven* on the Mac. The connector's window now says, for each message, how many browser tools Claude Code has, and says so plainly when it has none.

Found by the same run: the agent had no way to switch a boost on or off (now `set_boost`), and Customize, Remix and Create could be sent before the sentence was finished (now refused, with a note).

**The panel's agent starts without the person's own Claude Code set-up** (decided by the author on 2026-12-20). Their plugins, hooks and skills are for their coding; loaded into the panel's agent they put their own instructions in front of it. Claude Code is now started with none of the person's settings loaded; their sign-in is not a setting and still applies. `OPENAGENT_KEEP_SETTINGS=1` before `npm run connector` loads them as before. *Proven* with the Mac's Claude Code version through the real connector: a test hook that changed every reply was left out, and the tools and several messages still worked. *Not proven* on the Mac, where sign-in is by subscription. Cost: a model chosen in the person's settings is not used; the agent runs on Claude Code's default model. (Claude Code's `--safe-mode` was tried and cannot be used: it switches the browser tools off too.)

Building step 1 turned up two faults in reading sources, both fixed: two sources read at the same moment could overwrite each other's saved result, and about one such read in twenty failed because the tab was sent to the site before its first blank page had finished.

What exists to build on:
- **Sources.** YouTube and X read in hidden tabs through the extension's own code, proven live: 40 videos in about 5 seconds with thumbnails; 40 X posts in their original language in about 22 seconds. A signed-out site is reported at once (signs read from the live sites; a live signed-out run has not been done).
- **The agent, as Claude Code.** Drives the browser from a terminal and from the panel on a subscription, with the browser tools and none of its own (confirmed live). Several agents can run at once, each in its own tab, and each is told where it starts (run end to end with a stand-in; one real run from the panel looked right). Calls wait for approval when the user chose that. One browser is driven at a time.
- **The connector service** can start at sign-in with `npm run connector:install` (not yet run on a Mac).
- **The Feed tab** shows the two sources in a fixed layout inside the panel. The built-in app does the same job as a real app; the tab can go once that app is proven live.

**Speak, and it acts** (asked for by the author on 2026-12-20; first version built). The Agent tab's composer has a mic. Press it, say what to do, and when you pause the words are sent as a spoken command about the page in front of you. To make it quick: the page is read and handed to the agent with the command, so it does not spend a step looking; it is told to do the whole thing in one tool call and answer in one short sentence; Claude Code answers on a quicker model (`haiku`; `OPENAGENT_FAST_MODEL` changes it); and Claude Code is started when the mic is pressed, so it is ready by the time you have spoken. A pointer travels to whatever the agent clicks or types in, in any tab you can see. The reply is spoken back. Speech becomes text through Chrome's own speech recognition, which sends the audio to Chrome's speech service; the microphone is allowed once, in a tab the panel opens. *Not built:* hands-free listening (a wake word), speaking while the agent is still working, and the quick path for the built-in agent with an API key (there the mic only dictates and sends). *Not proven:* real speech, which a headless browser cannot give, on a real site. *Checked 2026-12-20* with the Mac's Claude Code version (2.1.191) through the real connector, a stand-in site and a faked recogniser: a spoken command is acted on 1.5 to 3 seconds after the person stops speaking and answered aloud in about 5, in English and in Arabic, and a pointer travels to what is clicked or typed in. Two faults found and fixed on the way: Claude Code's update check and usage reporting made the first message of any conversation wait about 25 seconds on a network that blocks them, so the connector now starts it with them off (`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`; set it to `0` in the connector's terminal to turn them back on); and a batch refused the prefixed tool names Claude Code uses. *Not checked:* a real microphone and Chrome's speech recognition, a real site, the author's Mac.

**The author's verdict on voice (2026-12-20), and it is parked.** What was built is dictation that sends a command, not an assistant: it does not hold a conversation, cannot be interrupted, and the spoken reply uses the browser's own voice, which sounds poor. Making it a real assistant (live two-way speech, a good voice, acting while it talks) is its own piece of work and waits behind the goal.

**Saved for later: a faster, cheaper agent** (looked into on 2026-12-20 from other projects' documentation, not their code; no independent measure of the savings was found). Three ideas, in the order they would be built:
1. *Command memory.* Save what a command resolved to on a site (the instruction and the address, then the element and the action), check the page still fits, and replay it with no model call; ask the model only when it no longer fits. As in Stagehand's local action cache, Browser Use's cached script and HyperAgent's action cache.
2. *Site notes.* After a task the agent saves a few lines about the site (stable selectors, traps, where sign-in gets in the way) in the extension's storage, loaded only for that site, readable and editable by the person. As in Browser Use's Browser Skills, ego-lite's learning packs and the site-memory skill.
3. *Smaller page snapshots.* Hand the agent only what can be acted on, each with a short ref, as agent-browser does.

**A good app from one sentence: first pass done on 2026-12-20, and it is what closes step 2 once the author has tried it.** A real Claude Code (the Mac's version, 2.1.191) was asked for apps in one sentence each, through the real connector and panel, against stand-in sites. Before: of three requests, one app crashed on a script error nobody saw and showed an empty page, and two were answered with code for a Node server to copy, because Claude Code took "app" for a coding job. What changed:
- *The agent is told what an app is.* The tool server's own introduction and a brief given to Claude Code when the panel starts it both say: an "app" is an OpenAgent app made with `save_app`, a changed site is a boost, and no code is ever handed to the person.
- *The agent sees what it built.* `save_app` now runs the app and answers with a report: script errors, what each source returned, the visible text, whether it fits a phone's width, whether pictures show, and a picture of the page. Faults are listed first (an app that shows no data is a fault, not something to leave to the Refresh button). `check_app` does the same on request.
- *A kit in every app* (`src/apps/kit.ts`): a look (light and dark, Arabic and English, phone to full tab) and helpers on `window.oa` for loading sources, relative time, pictures, saved state and strings. The guide holds one complete small app built on it.
- *Small edits.* `edit_app` replaces exact pieces of an app's page, so a fix or a small change does not mean writing the whole page again.

After: the same three requests each gave a working app with real data in it: a reading list grouped by channel with watched marks (151 s, before the last fixes), a timeline of X and YouTube with search (64 s) that was then given tabs and save-for-later by a second request (76 s), and, asked in Arabic, a board of columns by channel with drag to "watch later" (136 s). *Not proven:* the real sites, the author's Mac, and whether the author finds the apps good. The agent often writes its own styles instead of the kit's classes, and usually rewrites the page instead of using `edit_app`; both work, and both cost time.

**Saved conversations and the build log: built on 2026-12-20, not yet on the author's Mac.** Conversations are kept in the extension's storage (the last 20) and come back after the browser or the extension restarts; one that was cut off says so, and the next message continues it. Every request leaves one small record in the build log (`src/log/`): what was asked, each tool that ran and how long it took, what an app check reported, how many saves it needed, how it ended, and what Claude Code says it cost. What a step returned is not kept, only what went wrong. Under each finished reply the panel shows how long it took, Good / Not good, and a line for a note. Settings has the count, Export (one file, summary first) and Empty. *Proven* in Chromium with the real panel and connector and a stand-in for Claude Code, across a full browser restart. *Not proven:* an in-place extension update on the Mac, and real Claude Code's cost figures.

**The agent does a real job on a site and records it: built on 2026-12-20 (night), not yet on the author's Mac.** Asked through the panel, a real Claude Code (2.1.191) opened a store on a stand-in store site across six screens (landing, sign-up, verify, name the store, dashboard, first product), and the site's own state confirmed the account, the store and the product. Unrecorded it took about 55 s over two messages; recorded, about 90 to 120 s, asked in English and in Arabic. It stopped once, as designed, to have the person type the password: **the rule from v1 that the agent never types a password is kept**, and the walk carries on with the person's next message.
*Recording* (`src/record/`, tools `start_recording`, `note_step`, `stop_recording`): while one is open, each thing the agent does (open, click, type, choose) is kept on the screen it was done on, with a picture of where it led (1280 px wide, without the agent's own frame, pointer and label), and the agent's note on the screen. A recording belongs to its conversation, so a pause for the person does not break it. It opens as its own page (`apps/recording.html`) and is listed under Apps → Recordings: rename it, rewrite the notes, remove a screen, **copy a picture to paste into Figma or a document**, download the pictures, or download the whole walk as one page with the pictures inside. Pictures stay in the extension's storage (the manifest now asks for `unlimitedStorage`; it shows no warning).
*Proven* in Chromium: a fixed-order check of the whole path (24 checks, Arabic and right to left included) and the two real-agent walks above. *Not proven:* any real site (Salla's own sign-up has a phone code and far heavier pages), the Mac, and a file name in Arabic for the download (this test browser names it "download"; an English title is named properly). *Not built:* putting the screens into Figma by itself (today: copy and paste, or drag the downloaded pictures in); recording what the person does by hand; a full-page picture (it is what is on screen).
*Posting as the person:* the agent is now told to show the exact words and wait for a yes before it posts, replies, sends, buys or deletes. That is an instruction to the model, not a lock in the extension.

**Boosts can be set by hand, saved as a file and added from one: built on 2026-12-20 (night), not yet on the author's Mac.** Each boost has a Settings page (`apps/boost.html`): its name and site, every thing it hides as a line that can be unticked (kept, not applied) or removed, new lines, its CSS and its script open to editing, its on/off switch, and Save as a file. A hand edit goes through the same rules as the agent's (CSS that loads anything is refused; a changed script waits for Allow) and does not flip the switch. The Apps tab adds a boost from a file; it arrives switched off with its script not allowed. *Proven* in Chromium on a stand-in site (18 checks, in Arabic): changes reach an open tab at once. *Not built:* picking what to hide by clicking on the site, and options inside a boost. *Not proven:* a real site.

**The Apps view as a launcher, and a full-tab home: first version built on 2026-12-20, not yet on the author's Mac.** Apps are cards with a picture, in three groups (Pages, Boosts, Recordings). A page's picture is taken once it has settled in a tab the person is looking at (`apps.thumbs`, 640 px); one never opened shows its first letter on a colour; a recording shows its first screen. The same cards fill a new home page (`apps/home.html`, also Alt+Shift+H and a button in the panel) as a grid, under a box that asks "What do you want to build?": the sentence is handed to the side panel, which opens by itself and runs it, and the new app appears among the cards. Customize and Remix on the home page start their sentence in the panel. *Proven* in Chromium (15 checks, English and Arabic), including the real side panel opening and running a request from the home page. *Not built:* the builder itself (the app taking shape beside the request), pinned and recent, pictures for boosts. *Not proven:* the Mac, and whether the author finds it good; this was built without the layouts being shown first.
*Known limit met on the way:* only the last panel to connect is sent the agent's events, so the classic panel and the side panel open together would show a reply in only one.

**The author's notes of 2026-12-20 (night), in the order now being worked.**
1. *The agent cannot yet do my real work in Chrome.* The author's own examples: reply to posts on social media and in a Slack community; walk the Salla experience from the site through sign-up to creating an account, record it, and put it in Figma step by step. Wanted: a real multi-step job finishes on a site, and the walk is recorded step by step (a picture and what was done at each step) into something that is kept, opened again and exported. **First version built (above).** It changes one earlier decision: the agent may act on a site when asked (type, submit, reply), with the person's approval before anything is posted or sent; apps stay read-only.
2. *Taking over a site for real.* Instagram and TikTok today are "all ads and strange data"; the author wants them rebuilt for his own use, not a thin feed. Needs the live sites, so it needs the author awake: the two sources are still unproven there.
3. *The more context and data it has, the more tools it should make for itself.* **First version built: saved jobs.** While the agent works on a page, each thing it does (open, click, type, choose, press) is traced with a lasting description of the element, not the ref from one page reading. `save_job` turns the trace into steps and the values that change into named inputs; `run_job`, or Run on the job's card under Apps → Saved jobs, does the steps again with no model, and stops and says where if the site no longer fits. Proven in Chromium on a stand-in site (27 checks) and with a real Claude Code 2.1.191: a task took 20 s and 7 tool calls the first time, and 8 s and one call when asked again. *Not proven:* any real site; a fresh conversation finding the job through `list_jobs`. *Known limits:* one tab only (no tab switching); what a job reads back is only where it ended; a job that posts runs without asking when started from its card (that click is the person's); jobs are not exported or shared yet, and a saved step keeps what was typed, so sharing needs a review first; a heavy page that redraws its lists may defeat the element match. Command memory (below) is this without the asking: the same trace, saved by itself.

**Asked for by the author on 2026-12-20, after the first pass at building apps. Item 1 is built (above); the rest not started, in the order proposed.**
1. *Nothing is lost on an update, and the extension keeps a record to improve from.* Today a conversation lives only in the extension's memory, so reloading or updating the extension wipes it. Wanted: conversations saved in the extension's storage and restored; and a **build log**: for every request, what was asked, which tools ran, how long each took, what the checks reported, how many tries it needed and how it ended, kept small (no page contents, no noise), with a note the person can add ("this was wrong because…"). It can be exported as one file. That file is what a later Claude session reads to see where the agent wastes time and tokens and what to fix; it is also where site notes and command memory (saved above) would get their evidence.
2. *Boosts with settings, like Arc's.* **First version built (above); click-to-pick is still to do.** Before this a boost could only be made and changed by asking. Wanted: a boost opens to its own page where the person can see and switch each thing it hides, edit its CSS and script by hand, pick what to hide by clicking on the site, give it options, save, export it as a file and import one.
3. *The Apps view needs real design work.* **First version built (above); the builder view is still to do.** The author's verdict on the earlier one: "not good at all". It was a plain list. Wanted: a home that looks like a launcher (a picture of each app, pinned and recent, pages and boosts apart), a builder where the app takes shape beside the request, and apps reachable without opening the panel.
4. *Deeper apps that show what this can do.* Candidates, each needing sources that do not exist yet: an inbox across mail, messages and mentions; a store desk for a merchant (orders, stock and reviews from the dashboards they are signed in to); a price and stock watch across shops; a research board that collects what was read on a topic; a calendar-and-tasks day view. Each one is also the test of "an app can use any site" (step 3).

**What is missing for the goal, as of 2026-12-20, in priority order.** (Item 1 has had its first pass, above.)
1. *A good app from one sentence.* The author's own tries gave "a simple, strange app". Nothing has yet shown a real agent building a good page-app by asking: the agent has no design kit to build from, no worked examples, and no way to look at what it built and repair it. This is the product, and it comes first.
2. *Building happens in a chat, not in a builder.* Create puts a sentence in the Agent tab. There is no view where the app takes shape beside the request and is changed in place.
3. *Any site.* The agent learning a new source because an app needs it has never been tried; Instagram and TikTok are unproven live.
4. *Sharing.* Not started.
5. *Set-up for anyone else.* Building needs Claude Code, Node and a terminal running the connector.

Left open from the earlier plan, to pick up only if an app needs it: whether Claude Code reaches for a learned source before reading a page; a real multi-step task on live sites.

**The builder: built on 2026-12-20, not yet on the author's Mac.** `apps/builder.html` is a full tab: the panel's own Agent view in a frame on one side, and the app's host page on the other. Create, Customize and Remix (pages) and the home page's build box open it; a boost is asked for with New boost, in the panel's conversation. The agent's check (`save_app`, `edit_app`, `check_app`) shows the app in an open builder instead of a tab of its own, and four steps (Read, Write, Check, Ready) follow the agent's tool calls. Along the way: every open panel now hears the agent (it was only the last one to connect), an agent never takes one of the extension's own pages as its working tab, and a blank tab opened for an agent that never used it is closed when the run ends. *Proven* in Chromium with a stand-in agent (23 checks, English and Arabic, phone width) and with a real Claude Code 2.1.191 on stand-in sites: one sentence gave a working three-tab board in 199 s, with the two refused saves and three fixes visible as they happened. *Not proven:* real sites, the author's Mac. *Known limits:* with the app also open in its own tab, the check may read either copy; the builder takes no launcher picture; the steps are inferred from tool calls, so the long stretch while the model writes shows as Write only after its first look at the sources.

## How we work

- Build and unit-test in the repository (`npm test`). There is no linter.
- Live checks run in a separate test Chrome on the author's Mac: its own profile at `~/.openagent/test-chrome`, a local control port (9333), OpenAgent loaded unpacked, signed in to the test sites only, Chrome sync off. The author starts that window; it is closed when not testing.
- An inspection connection keeps a hidden tab awake, so never judge hidden-tab behaviour through one. Run the extension's own code and read its result.
- Starting an agent run is the author's action. Reading pages and running sources can be automated.
- A site's signed-in web session is never used as a model API. Subscriptions are used only through the vendor's own app, by way of the connector.
- Hidden tabs get no animation frames. The page driver replaces them with a timer as the page starts loading (`src/adapters/chrome-driver.ts`).
