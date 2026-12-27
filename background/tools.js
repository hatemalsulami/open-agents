// Browser tool definitions (JSON Schema, provider-neutral) and their executors.
// Page tools are proxied to the content script; tab/navigation/screenshot tools
// run here in the service worker.

import { checkTabAllowed, checkUrlAllowed, admitTab } from './scope.js';
import { searchKnowledge, addDoc } from './knowledge.js';
import * as cdp from './cdp.js';
// Compiled from TypeScript (src/adapters). A service worker cannot import()
// lazily, so this is a static import and dist/ is committed to the repo.
import * as adapters from '../dist/adapters/index.js';
import * as apps from '../dist/apps/index.js';
import * as record from '../dist/record/index.js';
import * as jobs from '../dist/jobs/index.js';
import { arrivalNotes, forgetSiteNote, learnFrom, rememberSite } from './site-memory.js';

const INPUT_TOOLS = new Set(['click', 'type_text', 'press_key']);

const RESTRICTED_URL = /^(chrome|chrome-extension|edge|about|devtools|view-source):/i;

export const TOOL_DEFINITIONS = [
  {
    name: 'batch',
    description:
      'Run several actions in ONE call — the cheapest way to work. Example: click a field, type into it, wait, then read the result. Actions run in order and STOP at the first failure (element refs go stale after a page changes), and you get the result of each. Use this whenever you already know the next 2-6 actions; it saves the user real money. Do not nest a batch inside a batch.',
    input_schema: {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          description: 'Up to 8 actions, run in order.',
          items: {
            type: 'object',
            properties: {
              tool: { type: 'string', description: 'Any tool name except "batch".' },
              input: { type: 'object', description: "That tool's arguments." },
            },
            required: ['tool'],
          },
        },
      },
      required: ['actions'],
    },
  },
  {
    name: 'search_knowledge',
    description:
      "Search the user's own saved notes and files (their knowledge base) for facts about their work: store URLs, account details, project context, data dictionaries, past decisions. Check here BEFORE browsing or guessing — it is free, instant, and authoritative for anything about the user.",
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What you want to know, in plain words.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'save_to_knowledge',
    description:
      'Save important information, extracted data, or research to the user\'s persistent Knowledge Base. The user can see this in their UI, and you can search it later across different sessions. Use this to take notes across tasks or build lists.',
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'A short, clear title for the document.' },
        text: { type: 'string', description: 'The text content to save. Markdown is recommended for structure.' },
      },
      required: ['name', 'text'],
    },
  },
  {
    name: 'download_file',
    description: 'Trigger a file download to the user\'s local computer. Use this when the user asks you to extract data, compile a list, or generate a report (e.g. CSV, JSON, TXT). You provide the raw file content and the desired filename.',
    input_schema: {
      type: 'object',
      properties: {
        filename: { type: 'string', description: 'The name of the file to save (e.g. "leads.csv", "report.md").' },
        content: { type: 'string', description: 'The raw text content of the file.' },
      },
      required: ['filename', 'content']
    }
  },
  {
    name: 'navigate',
    description: 'Navigate the current tab to a URL, or go "back"/"forward" in history. Waits for the page to load.',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full URL (https://…), or the literal string "back" or "forward".' },
      },
      required: ['url'],
    },
  },
  {
    name: 'read_page',
    description:
      'Read the current page as an indexed outline. Interactive elements get [refN] ids to use with click/type_text/select_option. Call this again after any navigation or page change — refs go stale.',
    input_schema: {
      type: 'object',
      properties: {
        filter: {
          type: 'string',
          enum: ['interactive', 'all'],
          description: '"interactive" (default) lists only actionable elements; "all" also includes headings for context.',
        },
      },
    },
  },
  {
    name: 'get_page_text',
    description: 'Extract the readable text content of the current page (article/main content first). Use for reading, not for finding things to click.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'find',
    description:
      'Find elements on the page by describing them ("search box", "sign in button", "first video title"). Returns only the few best matches with their [refN] ids. PREFER THIS over read_page on big pages — it returns a handful of lines instead of the whole page.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What you are looking for, in plain words.' },
        limit: { type: 'number', description: 'Max matches to return (default 6).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_section',
    description:
      'Read only the part of the page that talks about something ("price", "ingredients", "opening hours"). Returns a few short passages instead of the entire text. Use this instead of get_page_text when you know what you are after.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The topic or heading you want to read about.' },
        max_chars: { type: 'number', description: 'Maximum characters to return.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'extract_links',
    description: 'List the links on the page as "text → url", optionally filtered by a query. Compact — good for picking a search result or navigating a listing page.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Only return links matching this (optional).' },
        limit: { type: 'number', description: 'Max links (default 15).' },
      },
    },
  },
  {
    name: 'click',
    description: 'Click an element by its [refN] id from the latest read_page.',
    input_schema: {
      type: 'object',
      properties: { ref: { type: 'string', description: 'Element ref, e.g. "ref12".' } },
      required: ['ref'],
    },
  },
  {
    name: 'type_text',
    description: 'Type text into an input, textarea, or contenteditable element (replaces its current value). Refuses password fields.',
    input_schema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Element ref from read_page.' },
        text: { type: 'string' },
        press_enter: { type: 'boolean', description: 'Press Enter after typing (submits most search boxes and forms).' },
      },
      required: ['ref', 'text'],
    },
  },
  {
    name: 'select_option',
    description: 'Choose an option in a <select> dropdown by visible text or value.',
    input_schema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        value: { type: 'string', description: 'Option text or value attribute.' },
      },
      required: ['ref', 'value'],
    },
  },
  {
    name: 'scroll',
    description: 'Scroll the page (down/up/top/bottom), or scroll a specific ref into view.',
    input_schema: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'] },
        amount: { type: 'number', description: 'Pixels to scroll (default: ~one viewport).' },
        ref: { type: 'string', description: 'If set, scrolls this element into view instead.' },
      },
    },
  },
  {
    name: 'press_key',
    description: 'Press a keyboard key on the focused element. Supported: Enter, Escape, Tab, Backspace, Delete, ArrowUp/Down/Left/Right, Home, End, PageUp, PageDown, or a single character.',
    input_schema: {
      type: 'object',
      properties: { key: { type: 'string' } },
      required: ['key'],
    },
  },
  {
    name: 'screenshot',
    description: 'Take a screenshot of the current tab. Use when the page layout matters or read_page is not enough (canvas apps, images, visual checks).',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'fetch_api',
    description: 'Make a fetch request from the current page to any API URL. This automatically uses the user\'s logged-in cookies and bypasses CORS. Use this to quickly extract JSON data directly from the website\'s backend APIs instead of parsing the messy DOM.',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The API URL to fetch (e.g. "https://api.twitter.com/...").' },
        method: { type: 'string', description: 'GET, POST, etc. Defaults to GET.' },
      },
      required: ['url']
    }
  },
  {
    name: 'query_dom',
    description:
      'Run a CSS selector to quickly extract text from the page without reading the entire DOM. Use this to surgically extract structured data (like prices, product names, or table rows) if you know the CSS class or tag. It returns the innerText of the matched elements.',
    input_schema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'A valid CSS selector (e.g. ".price-tag", "table tr td").' },
        limit: { type: 'number', description: 'Max matches to return (default 10).' }
      },
      required: ['selector'],
    },
  },
  {
    name: 'list_tabs',
    description: 'List open tabs in the current window with their ids, titles, and URLs.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'open_tab',
    description: 'Open a new tab at a URL and make it the tab the agent acts on.',
    input_schema: {
      type: 'object',
      properties: { url: { type: 'string' } },
      required: ['url'],
    },
  },
  {
    name: 'switch_tab',
    description: 'Switch the agent to act on a different tab (id from list_tabs).',
    input_schema: {
      type: 'object',
      properties: { tab_id: { type: 'number' } },
      required: ['tab_id'],
    },
  },
  {
    name: 'close_tab',
    description: 'Close a tab by id.',
    input_schema: {
      type: 'object',
      properties: { tab_id: { type: 'number' } },
      required: ['tab_id'],
    },
  },
  {
    name: 'wait',
    description: 'Wait for the page to settle (dynamic content, redirects). Max 10 seconds.',
    input_schema: {
      type: 'object',
      properties: { seconds: { type: 'number', description: 'Default 2, max 10.' } },
    },
  },
  {
    name: 'spawn_agent',
    description: 'SPAWN A BACKGROUND AGENT: Delegate a sub-task to a parallel background tab. The spawned agent will navigate to the URL, complete the task, and return its final written answer to you. Use this to open and process multiple links simultaneously.',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The starting URL for the background agent.' },
        task: { type: 'string', description: 'The exact instruction for the background agent.' },
      },
      required: ['url', 'task'],
    },
  },
  {
    name: 'customize_page',
    description: 'Customize the visual appearance of the current page or remove annoying elements permanently. These changes will be saved and automatically applied every time the user visits this domain. Use this when the user asks to change colors, hide sidebars, or "zap" elements.',
    input_schema: {
      type: 'object',
      properties: {
        theme: {
          type: 'object',
          description: 'Global theme changes for the page.',
          properties: {
            bg: { type: 'string', description: 'Background color (CSS color value like #000000 or red).' },
            color: { type: 'string', description: 'Text color (CSS color value).' },
            font: { type: 'string', description: 'Font family name.' }
          }
        },
        hide_selectors: {
          type: 'array',
          description: 'A list of CSS selectors for elements that should be permanently hidden (e.g. [".ad-banner", "#cookie-popup"]).',
          items: { type: 'string' }
        },
        custom_css: {
          type: 'string',
          description: 'Any additional raw CSS to inject into the page.'
        },
        clear: {
          type: 'boolean',
          description: 'If true, clears all previous customizations for this domain.'
        }
      }
    }
  },
  {
    name: 'extract_artifact',
    description: 'Extract a specific visual component (widget) from the current webpage and save it to the user\'s Live Canvas dashboard. Use this when the user asks to "save this chart", "add this widget to my board", or "extract the news list". You must provide a CSS selector that isolates the requested component.',
    input_schema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'The CSS selector of the component to extract (e.g., .weather-widget, #main-chart, .news-feed).' },
        title: { type: 'string', description: 'A short, human-readable name for this widget to display on the dashboard.' },
        boardName: { type: 'string', description: 'Optional. The name of the Canvas board to add this widget to (e.g., "News", "Stocks"). If omitted, it goes to the default board.' }
      },
      required: ['selector', 'title']
    }
  },
  {
    name: 'zen_mode',
    description: 'Trigger a distraction-free, beautiful reading overlay on the current page. The extension will automatically extract the main article and hide all ads, sidebars, and noise. Use this when the user asks to "declutter the page", "enter reader mode", or "turn on zen mode".',
    input_schema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'open_canvas',
    description: 'Open the user\'s Live Canvas dashboard in a new browser tab. Call this tool after you have finished extracting artifacts/widgets for the user, so they can immediately see the board you created.',
    input_schema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'list_adapters',
    description:
      'List the installed adapters: ready-made, tested readers for specific sites (e.g. the YouTube subscriptions feed, the X following timeline). CHECK THIS FIRST when the user wants a feed, list or timeline from a site — an adapter returns clean structured items with no page reading at all, which is far cheaper and more reliable than browsing. It also says which sources need repair, and which have the drawn page to fall back on.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'run_adapter',
    description:
      'Run one adapter by id and get its items as compact lines. It opens the page in a background tab using the user\'s own signed-in session, extracts, verifies the result against the adapter\'s contract, and closes the tab — no page reading, no model calls. Each answer is compared with what the source used to bring: if it says NEEDS REPAIR the site changed, and it tells you what is gone; repair it when the user asks. If it says the items were read from the drawn page instead, they are only what the page shows: tell the user so. If it reports FAILED, the site probably changed: inspect the page and repair it with save_adapter.',
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Adapter id from list_adapters, e.g. "youtube.subscriptions".' },
        limit: { type: 'number', description: 'Max items to return (default 20).' },
      },
      required: ['id'],
    },
  },
  {
    name: 'suggest_adapter',
    description:
      'TEACHING A NEW SITE STARTS HERE. On the page that shows the list the user wants (stories, posts, messages, orders, tiles of numbers), call this once: it finds what repeats on the page and returns, for each list it sees, the item selector, the fields with their selectors, three sample items, and a spec ready for save_adapter. ' +
      'It also loads the page again and lists the data the site itself loaded (candidates D1, D2…): on a dashboard or any app-like site these carry far more fields and items than the drawn list, so prefer them when they hold what the user wants. When the page draws the same list, the spec comes with a matched "drawn" part: keep it, it is what the source reads if the site\'s data ever moves. ' +
      'Pick the candidate whose samples are what the user wants, give it an id and a title, then save_adapter and run_adapter. Do not probe the page with query_dom or find first; use them only to repair a field this got wrong. If no candidate fits, scroll or open the right page and call it again.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'save_adapter',
    description:
      'Create or repair an adapter so a read never has to be worked out again. Call suggest_adapter on the page first: it hands you a spec to start from. An adapter reads either the drawn page ("extract") or the site\'s own data ("data": {"match": regex for the request address, "items": dot path to the list, "fields": {name: dot path}, "more": {"param": "page", "pages": 4}}); suggest_adapter gives both kinds ready-made. A data adapter may also carry "drawn" (the same shape as "extract", with field names taken from data.fields and at least the required ones): the drawn list it is read from if the site\'s data ever changes; suggest_adapter fills it in, so keep it. Read-only, https, one site. Spec shape: {"id":"site.capability","version":1,"title":"…","site":"example.com","kind":"read","source":{"url":"https://…","waitFor":"css","scrolls":0},"extract":{"items":"css for each item","limit":40,"fields":{"title":{"sel":"css"},"url":{"sel":"css","attr":"href"}}},"contract":{"minItems":3,"fields":{"title":{"type":"string"},"url":{"type":"url","pattern":"regex"}}}}. Any "sel" may be a list of fallbacks. Optional: source.signedOut {"url":"regex","sel":"css"} describes the signed-out page so a run says "signed out" at once; extract.key names the field that tells items apart, for lists that keep only the items near the screen (they are then collected while scrolling); extract.clickEach is clicked once inside each item before reading; a field may carry "fallback" {"from":"other field","match":"regex","to":"text with $1"}  to fill it when the page gives nothing. Saving under an existing id replaces it. Always run_adapter afterwards to prove it works.',
    input_schema: {
      type: 'object',
      properties: {
        spec: { type: 'object', description: 'The full adapter spec.' },
      },
      required: ['spec'],
    },
  },
  {
    name: 'list_apps',
    description:
      'List the user\'s apps: pages built on top of the sites they are signed in to, each reading only the adapters it declares. Use it when the user asks what apps they have or wants one opened.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_app',
    description:
      'Read one app in full, including its page, by id from list_apps. Call this before changing or remixing an app, so the new version starts from what is there.',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'App id from list_apps.' } },
      required: ['id'],
    },
  },
  {
    name: 'save_app',
    description:
      'WRITE THE PAGE WITH oa.ui COMPONENTS FROM THE FIRST LINE (oa.ui.page, stats, chart, table, card, row, search…; the list and a full example are below): no <style> block, no colours, no own buttons, cards or tables. A page that styles itself is sent back to you to redo, which costs the user minutes. ' +
      'Create an app, or change one, when the user asks for a page of their own built on the sites they are signed in to. ' +
      'To CHANGE an app: get_app, then edit_app for a small change or save_app under the SAME id for a rewrite. To REMIX: get_app, edit, save under a NEW id and name so the original stays. To CREATE: write a new one. ' +
      'Saving opens the app in its own tab; the user is asked to allow it the first time, and again if it reads more than before. ' +
      apps.APP_GUIDE,
    input_schema: {
      type: 'object',
      properties: { app: { type: 'object', description: 'The full app: id, name, description, permissions {adapters, and when needed model: true and jobs: [ids]}, html, and when needed refresh.' } },
      required: ['app'],
    },
  },
  {
    name: 'list_boosts',
    description: 'List the user\'s boosts in full: changes applied to a site whenever they visit it (hide parts, restyle). Call this before changing or remixing one.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'inspect_element',
    description:
      'What an element really is: its tag, classes and attributes, where it sits, its computed colours, font, layout and spacing, what is inside it (with links and each child\'s colours), the site\'s colour tokens, and its HTML. Call it before writing CSS or a script for a site, so that selectors, colours and structure are read, not guessed. Give a CSS selector (or a ref from read_page); "depth" (0-4) is how far inside to list, "html" how many characters of HTML to return.',
    input_schema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector of the element, e.g. "header", "header nav", "header img".' },
        ref: { type: 'string', description: 'A ref from read_page or find, instead of a selector.' },
        index: { type: 'number', description: 'Which match, when the selector matches several (0 is the first).' },
        depth: { type: 'number', description: 'How many levels inside to list (default 2).' },
        html: { type: 'number', description: 'Characters of HTML to return (default 1200, at most 4000).' },
      },
    },
  },
  {
    name: 'try_boost',
    description:
      'Try a change to the site in the open tab WITHOUT saving it and without asking the user for anything: the tab is loaded afresh, the css, hide list and script are applied to it, and you get back any script error and a screenshot. Send css and script in full only the first time. To fix something after that, send only "edits" (small find/replace pairs against what you tried last): it is much faster than writing the script out again. When the screenshot is right, call save_boost with from_try: true, which saves exactly what was tried last without you sending it again. Nothing tried here stays: it is gone when the tab reloads. Same rules for css and script as save_boost. To move or rebuild a site\'s navigation: read the items with inspect_element, build your own list of links that call site.go, mark the current one in site.onPage, hide the original. A script that watches the whole page with a MutationObserver, or waits with setInterval, is flagged: use site.when and site.onPage. If a saved boost for this site is on, name it in "instead_of" so it is switched off while you work.',
    input_schema: {
      type: 'object',
      properties: {
        css: { type: 'string', description: 'CSS to apply.' },
        hide: { type: 'array', items: { type: 'string' }, description: 'Selectors to hide.' },
        script: { type: 'string', description: 'JavaScript to run, as in a boost (the site object is available: site.onPage, site.go, site.data, site.when, site.keep; so are openagent.onRoute, whenReady and press).' },
        edits: {
          type: 'array',
          description: 'To change what you tried last WITHOUT sending it all again: small replacements in the last tried script or css. Leave css and script out when you use this.',
          items: { type: 'object', properties: { in: { type: 'string', enum: ['script', 'css'] }, find: { type: 'string', description: 'Text that occurs exactly once in the last tried script or css.' }, replace: { type: 'string' } }, required: ['in', 'find', 'replace'] },
        },
        instead_of: { type: 'string', description: 'Id of a saved boost to switch off while trying.' },
        alongside: { type: 'boolean', description: 'true when another boost is already on for this site and this one is a separate change that should run beside it.' },
        wait_ms: { type: 'number', description: 'How long to let the page and script settle before the screenshot (default 1500, at most 6000).' },
      },
    },
  },
  {
    name: 'save_boost',
    description:
      'Create or change a boost when the user wants an EXISTING SITE to look, be arranged or behave differently every time they visit it (remove Shorts from YouTube, hide a sidebar, change colours or sizes, add a button or a shortcut). Use save_app instead when they want a new page of their own. ' +
      'To CHANGE one: list_boosts, edit, save under the SAME id. To REMIX: save under a NEW id and name. Saving switches it on at once, including in tabs already open, unless it carries a script: that waits for the user to allow it. ' +
      apps.BOOST_GUIDE,
    input_schema: {
      type: 'object',
      properties: {
        boost: { type: 'object', description: 'The full boost: id, name, description, site, hide, css, and script only if it adds a feature. With from_try, only id, name and description.' },
        from_try: { type: 'boolean', description: 'Save what try_boost tried last in this tab: its css, hide list and script are taken as they were tried, so do not send them.' },
      },
      required: ['boost'],
    },
  },
  {
    name: 'set_boost',
    description: 'Switch one of the user\'s boosts on or off, by id from list_boosts, without changing it. Use this when a boost already does what the user asks but is off (list_boosts says "on" or "off" for each). It takes effect at once, including in tabs already open.',
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Boost id from list_boosts, e.g. "youtube-no-shorts".' },
        on: { type: 'boolean', description: 'true to switch it on, false to switch it off.' },
      },
      required: ['id', 'on'],
    },
  },
  {
    name: 'edit_app',
    description:
      'Change part of an app without sending the whole page again: each edit replaces one exact piece of the app\'s html with new text. Use this for fixes and small changes (it is much faster than save_app); use save_app for a new app or a rewrite. ' +
      '"find" must be copied exactly from the app\'s current html (get_app shows it) and must occur exactly once; include enough around the spot to make it unique. Edits apply in order. The app is then saved, run and checked exactly as save_app does. name and description can be changed too.',
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'App id from list_apps.' },
        edits: {
          type: 'array',
          description: 'Replacements in the app\'s html, applied in order.',
          items: {
            type: 'object',
            properties: { find: { type: 'string' }, replace: { type: 'string' } },
            required: ['find', 'replace'],
          },
        },
        name: { type: 'string', description: 'A new name, if it should change.' },
        description: { type: 'string', description: 'A new one-line description, if it should change.' },
        jobs: { type: 'array', items: { type: 'string' }, description: 'Saved-job ids to add to the app\'s permissions.jobs, when an edit adds a button that calls oa.act. The user is asked to allow the app again.' },
      },
      required: ['id', 'edits'],
    },
  },
  {
    name: 'check_app',
    description:
      'Run one of the user\'s apps and report what it actually shows: script errors, what each adapter returned, the visible text, whether it fits a phone-width screen, and a picture. save_app already does this; use check_app when the user had to press Allow first, or to look at an app again. Read the report and fix what is wrong with edit_app.',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'App id from list_apps.' } },
      required: ['id'],
    },
  },
  {
    name: 'start_recording',
    description:
      'Start recording a walk through a site, for when the user asks you to record, document or capture a flow or an experience step by step (a sign-up, a checkout, an onboarding). From now until stop_recording, every page you open and everything you click, type or choose is kept as a screen with a picture, in order. Start it BEFORE the first step of the walk, then do the walk as usual.',
    input_schema: {
      type: 'object',
      properties: { title: { type: 'string', description: 'A short name for the walk, in the user\'s language, e.g. "Sign-up to first product".' } },
      required: ['title'],
    },
  },
  {
    name: 'note_step',
    description:
      'While recording: add what you notice about the screen you are on now to the recording (what the screen asks for, anything confusing, slow, missing or broken, how many fields). One or two plain sentences, in the user\'s language. Use it on every screen that matters; the pictures and the actions are kept without it.',
    input_schema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'What you notice about this screen.' } },
      required: ['text'],
    },
  },
  {
    name: 'stop_recording',
    description:
      'Finish the recording and open it for the user. Call it when the walk is done, or when you have to stop and hand over for good. If you only pause to ask the user for something (a password to type), do NOT stop: the recording carries on with their next message.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'save_job',
    description:
      'Keep the browser task you just did in this conversation as a saved job the user can run again with one click, with no model. Everything you did to a page here (opened, clicked, typed, chose, pressed) was traced; this turns it into steps. Call it when the user asks to save, remember or reuse a task, or after you offered and they agreed. Do the task first: there is nothing to save before that. Name what changes from one run to the next as inputs, each with the exact value you used this time (the search words, the title, the amount). The result lists the traced steps by number: if a step was a mistake or belongs to another task, call save_job again with the same id and "keep".',
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Short lower-case English id, e.g. "search-youtube". Use the same id to replace a job.' },
        name: { type: 'string', description: 'What the job does, in the user\'s language, e.g. "Search YouTube".' },
        description: { type: 'string', description: 'One sentence: what it does and where it ends.' },
        inputs: {
          type: 'array',
          description: 'What the user will change each time. Leave out for a job that is always the same.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Lower-case name, e.g. "query".' },
              value: { type: 'string', description: 'The exact value used this time, as it was typed or as it appears in the address.' },
              description: { type: 'string', description: 'What to enter, in the user\'s language.' },
            },
            required: ['name', 'value'],
          },
        },
        keep: { type: 'array', items: { type: 'number' }, description: 'Numbers of the traced steps to keep, in order. Leave out to keep everything done since the last saved job.' },
      },
      required: ['name'],
    },
  },
  {
    name: 'write_job',
    description:
      'Write a saved job from looking at the page, WITHOUT doing the action: nothing is pressed, typed or sent on the user\'s account. Use it when an app needs an action on a site (like, save, follow, mark, archive) and list_jobs has no job for it; never do the action by hand just to record it. ' +
      'How: open one real item of the kind the button will act on, read_page or find to see the control, then write the steps: first navigate to the item\'s address given as an input ({{post}}), then click the control. Name the control by its ref from read_page or find (best: it is described exactly as the page has it), or by target {label or text, and tag}, or target {selector}. Give each input an example: the real value from the item you looked at. ' +
      'Then call dry_run_job and fix the steps until every one is found exactly once. Only then put the id in the app\'s permissions.jobs and call oa.act from the button. The first real press is the user\'s own, in their app, after the browser shows them the action and they say yes.',
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Short lower-case English id, e.g. "like-post". Use the same id to replace a job.' },
        name: { type: 'string', description: 'What the job does, in the user\'s language, e.g. "Like a post". The user sees it when asked to say yes.' },
        description: { type: 'string', description: 'One sentence: what it does and where.' },
        inputs: {
          type: 'array',
          description: 'What changes each time, usually the item\'s address.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Lower-case name, e.g. "post".' },
              example: { type: 'string', description: 'A real value from the page you looked at, e.g. the full address of one post. The dry run uses it.' },
              description: { type: 'string', description: 'What it is, in the user\'s language.' },
            },
            required: ['name', 'example'],
          },
        },
        steps: {
          type: 'array',
          description: 'The steps in order. The first must be navigate.',
          items: {
            type: 'object',
            properties: {
              tool: { type: 'string', enum: ['navigate', 'click', 'type_text', 'select_option', 'press_key'] },
              url: { type: 'string', description: 'navigate: the address; "{{post}}" when the whole address is an input.' },
              ref: { type: 'string', description: 'click, type_text, select_option: the element\'s ref from read_page or find on the page open now. It is only described, never pressed.' },
              target: {
                type: 'object',
                description: 'Instead of ref: what the element is. Everything given must match. label or text is what the control reads; tag narrows it ("button"); nth picks one, counted from 0, when several match; selector is a CSS selector and may hold {{input}} marks, e.g. "[data-id=\\"{{id}}\\"] button.like".',
                properties: { label: { type: 'string' }, text: { type: 'string' }, tag: { type: 'string' }, testid: { type: 'string' }, id: { type: 'string' }, name: { type: 'string' }, placeholder: { type: 'string' }, href: { type: 'string' }, selector: { type: 'string' }, nth: { type: 'number' } },
              },
              text: { type: 'string', description: 'type_text: what to type; may hold {{input}} marks.' },
              press_enter: { type: 'boolean', description: 'type_text: press Enter afterwards.' },
              value: { type: 'string', description: 'select_option: the option.' },
              key: { type: 'string', description: 'press_key: the key.' },
              says: { type: 'string', description: 'The step in plain words, in the user\'s language.' },
            },
            required: ['tool'],
          },
        },
      },
      required: ['name', 'steps'],
    },
  },
  {
    name: 'dry_run_job',
    description:
      'Check a saved job without acting: in your current tab it opens the job\'s address and looks for each step\'s element, and reports per step whether it was found exactly once. NOTHING is pressed, typed, chosen or submitted. Call it after write_job, and again after each fix, until every step is found. When the control may differ from one item to the next, try a second item\'s address in inputs too. A job you wrote cannot be used by an app before this passes. Never use run_job to test a job you wrote: that would do the action.',
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Job id.' },
        inputs: { type: 'object', description: 'Values to try with, by name. Leave out to use the examples saved with the job.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'list_jobs',
    description: 'List the saved jobs, and which need repair because their site changed: tasks done before on a site and kept to run again. Check it before doing a browser task by hand: if one fits, run_job does it in one call instead of many. When an app needs an action that has no job, write_job makes one without doing the action.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'run_job',
    description:
      'Run a saved job by id from list_jobs, in your current tab, with no model: its steps are done one after another and you are told where it ended. If a step cannot be done (the site changed), it stops and tells you which, so you carry on by hand from there. A job that posts, sends, buys or deletes needs the user\'s yes first, like doing it by hand.',
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Job id from list_jobs.' },
        inputs: { type: 'object', description: 'A value for each of the job\'s inputs, by name.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'set_new_tab',
    description:
      'Make one of the user\'s apps the page every NEW TAB shows, or put the browser\'s own new tab page back. Use it when the user wants an app as their start page, home page or new tab ("a new Google home page", "when I open a tab I want to see…"). OpenAgent CAN do this: never tell the user Chrome does not allow it. The first new tab afterwards, Chrome itself asks the user once to keep the change; tell them to press "Keep it".',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'App id from list_apps to show on new tabs. Leave out (or empty) to go back to the browser\'s own new tab page.' } },
    },
  },
  {
    name: 'open_app',
    description: 'Open one of the user\'s apps as its own tab, by id from list_apps. The app shows its own data; nothing is returned to you.',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'App id from list_apps, e.g. "my-feed".' } },
      required: ['id'],
    },
  },
  {
    name: 'remember_site',
    description:
      'Keep 1 to 5 short notes about the site in the current tab, so the next run there does not work it out again. Call it once, after you got something to work that took probing. Kinds: "page" (which address shows what), "selector" (a CSS selector that held, and what it matches), "data" (the address that feeds a list, and where the list is in the answer), "trap" (what looks right and is not), "how" (the way that worked). Write the selector or address exactly as you used it: later calls then confirm the note or drop it. Notes are about how the site works, never about the user: no names, emails, phone or order numbers, message contents, passwords, tokens or cookies. Put {id} where an address holds an identifier.',
    input_schema: {
      type: 'object',
      properties: {
        notes: {
          type: 'array',
          description: '1 to 5 notes.',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['page', 'selector', 'data', 'trap', 'how'] },
              text: { type: 'string', description: 'One sentence, at most 240 characters. Example: "Order rows on /orders are `table.orders tr[data-id]`".' },
            },
            required: ['kind', 'text'],
          },
        },
      },
      required: ['notes'],
    },
  },
  {
    name: 'forget_site_note',
    description: 'Drop one note about the site in the current tab, by the id shown in "What you learned here before", when the page shows it is wrong.',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The note\'s id, e.g. "n4k2".' } },
      required: ['id'],
    },
  },
];

const PAGE_TOOLS = new Set([
  'read_page', 'get_page_text', 'find', 'read_section', 'extract_links',
  'click', 'type_text', 'select_option', 'scroll', 'press_key', 'query_dom', 'fetch_api', 'customize_page', 'extract_artifact', 'zen_mode'
]);

// Page tools whose output scales with page size, so it must be capped.
const BULKY_TOOLS = new Set(['read_page', 'get_page_text', 'read_section', 'extract_links']);

// Small on-device models degrade badly when given all 14 tools, so they get
// this core set — enough to browse, read, and fill in forms.
// Deliberately leads with the targeted lookups rather than read_page: a small
// model that reaches for read_page on a large site immediately runs out of room.
const CORE_TOOL_NAMES = new Set([
  'navigate', 'find', 'read_section', 'extract_links', 'click', 'type_text', 'scroll', 'read_page',
  'search_knowledge', 'save_to_knowledge', 'query_dom', 'fetch_api', 'download_file', 'spawn_agent', 'customize_page', 'extract_artifact', 'zen_mode', 'open_canvas',
  'list_adapters', 'run_adapter'
]);

export function toolsFor({ compact = false, hasKnowledge = false } = {}) {
  const base = compact ? TOOL_DEFINITIONS.filter((t) => CORE_TOOL_NAMES.has(t.name)) : TOOL_DEFINITIONS;
  // Offering a tool that can only ever return "empty" wastes a model call.
  // Exception: we always want to be able to save knowledge, even if we don't have any yet.
  return base;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getTab(tabId) {
  try {
    return await chrome.tabs.get(tabId);
  } catch {
    throw new Error('The tab the agent was working on no longer exists. Use list_tabs or open_tab.');
  }
}

function assertScriptable(tab) {
  if (RESTRICTED_URL.test(tab.url || '')) {
    throw new Error(`Cannot access ${tab.url} — Chrome blocks extensions on internal pages. Navigate to a normal website first.`);
  }
}

async function ensureContentScript(tabId) {
  const tab = await getTab(tabId);
  assertScriptable(tab);
  try {
    const pong = await chrome.tabs.sendMessage(tabId, { __openAgent: true, name: 'ping' });
    if (pong?.ok) return;
  } catch {
    // not injected yet
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content/content-script.js'] });
}

async function callPageTool(tabId, name, input) {
  await ensureContentScript(tabId);
  const response = await chrome.tabs.sendMessage(tabId, { __openAgent: true, name, input });
  if (!response) throw new Error('No response from the page. It may have navigated — try read_page again.');
  if (!response.ok) throw new Error(response.error);
  return response.result;
}

// Resolves when the tab finishes loading, or after `timeoutMs` — navigation
// that outlives the timeout is not an error, the agent just proceeds.
function waitForLoad(tabId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve();
    };
    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === 'complete') finish();
    }).catch(finish);
  });
}

async function describeTab(tabId) {
  const tab = await getTab(tabId);
  return `Now on: "${tab.title || ''}" — ${tab.url}`;
}

/**
 * Execute one tool call.
 * @param {string} name
 * @param {object} input
 * @param {{ tabId: number, setTabId: (id: number) => void }} ctx — the agent's current tab
 * @returns {Promise<{ text: string, imageDataUrl?: string }>}
 */
/** Clears the on-page activity overlay. Best-effort: never throws. */
export async function clearPageActivity(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { __openAgent: true, name: 'activity', input: { done: true } });
  } catch {
    // tab closed, navigated, or script not injected — nothing to clear
  }
}

/**
 * Decides whether to use trusted CDP input for the current tab, and attaches
 * on demand. Never throws — a false return means "use synthetic input".
 *   off  — never; on — always; auto — only on sites that ignore synthetic input.
 */
async function useTrusted(ctx) {
  const mode = ctx.cdpMode || 'off';
  if (mode === 'off') return false;

  let tab;
  try {
    tab = await getTab(ctx.tabId);
  } catch {
    return false;
  }
  assertScriptable(tab);
  if (mode === 'auto' && !cdp.siteNeedsTrusted(tab.url)) return false;

  const attached = await cdp.attach(ctx.tabId);
  if (attached && !ctx.trustedNotified) {
    ctx.trustedNotified = true;
    ctx.onTrusted?.(tab.url); // lets the UI note the debugging banner once
  }
  return attached;
}

async function trustedAction(name, input, ctx) {
  const tabId = ctx.tabId;

  if (name === 'press_key') {
    await cdp.trustedKey(tabId, input.key);
    return `Pressed ${input.key} (trusted input).`;
  }

  // click and type_text both need the element's on-screen position.
  const rect = await callPageTool(tabId, 'element_rect', {
    ref: input.ref,
    guardPassword: name === 'type_text',
  });

  if (name === 'click') {
    await cdp.trustedClick(tabId, rect.x, rect.y);
    return `Clicked (trusted input) "${rect.label || input.ref}".`;
  }

  // type_text: focus with a real click, clear, then insert as trusted text.
  await cdp.trustedClick(tabId, rect.x, rect.y);
  await sleep(60);
  await cdp.trustedClear(tabId);
  await cdp.trustedType(tabId, input.text);
  if (input.press_enter) {
    await sleep(50);
    await cdp.trustedKey(tabId, 'Enter');
  }
  return `Typed (trusted input) into "${rect.label || input.ref}"${input.press_enter ? ' and pressed Enter' : ''}.`;
}

/**
 * Opens an app in its tab, waits for it to settle, and says what it shows.
 * This is how whoever built the app finds out whether it works.
 * @returns {Promise<{ text: string, imageDataUrl?: string }>}
 */
/**
 * An app the person just asked the agent for, that only reads, runs at once:
 * they asked for it, and a page with no network cannot send what it reads
 * anywhere. Anything more (their AI, a saved job, a schedule) keeps Allow.
 * So does a page that shows live pieces of more than one site: a piece's
 * address is sent to its site, so what was read on one could reach another.
 */
async function allowIfOnlyReads(store, app) {
  if (apps.asksBeyondReading(app)) return false;
  if (/\boa\.piece\s*\(/.test(app.html)) {
    const sources = await Promise.all(app.permissions.adapters.map((id) => adapters.getAdapter(store, id)));
    if (apps.pieceSites(sources).length > 1) return false;
  }
  await apps.approveApp(store, app);
  return true;
}

async function checkApp(id, { allowWaitMs = 12_000 } = {}) {
  // With a builder open for this app it is shown there, beside the conversation; otherwise in its own tab.
  const shown = await chrome.runtime.sendMessage({ type: 'oa-builder-show', app: id }).catch(() => null);
  if (!shown?.ok) await apps.openAppTab(id, { fresh: true });
  const ask = () => chrome.runtime.sendMessage({ type: 'oa-app-inspect', app: id }).catch(() => null);
  const began = Date.now();
  let report = null;
  let allowedAt = 0;
  for (;;) {
    await sleep(700);
    report = await ask();
    const waited = Date.now() - began;
    // An answer from the page as it was before the reload is not about this version.
    if (report?.state === 'running' && report.runningMs > waited + 300) report = null;
    if (report?.state === 'running') {
      allowedAt ||= Date.now();
      // Settled: nothing asked of the browser for a moment. A source can take half a minute to read.
      if (report.pending === 0 && report.quietMs > 1500 && report.runningMs > 2500) break;
      if (Date.now() - allowedAt > 40_000) break;
    } else if (report?.state === 'needs-allow') {
      if (waited > allowWaitMs) {
        const waiting = await apps.getApp(adapters.createChromeStore(), id).catch(() => null);
        const unready = waiting ? await jobFaults(waiting) : [];
        return { text: `${unready.length ? `FIX FIRST, before telling the user anything:\n- ${unready.join('\n- ')}\n\n` : ''}The app is saved and open in front of the user, but it has NOT run: it asks for more than reading (their AI, a saved job or a schedule), so the user has to press Allow on it first. Tell them in one sentence what it asks for and to press Allow, and when they say they have, call check_app to see whether it works.` };
      }
    } else if (waited > 20_000) {
      return { text: 'The app is saved, but its tab did not answer, so it could not be checked. Call check_app to try again.' };
    }
  }

  const page = report.wide;
  const lines = [];
  const faults = [];
  if (!page) faults.push('The page did not answer: its script is probably stuck in a loop or failed before loading.');
  for (const problem of page?.problems ?? []) faults.push(`Script error: ${problem}`);
  const reads = report.calls.filter((call) => call.method === 'adapters.run' || call.method === 'adapters.last');
  // A player refused for an address with no embed is expected: the app falls back to oa.view.
  for (const call of report.calls) if (call.result.startsWith('REFUSED') && call.method !== 'player') faults.push(`${call.method}(${call.about}) was ${call.result}`);
  if (!reads.length) faults.push('The app read no adapter at all, so it has no data to show. Its script ran without an error but never reached oa.feed / oa.adapters: look for a step that never happens (a promise not awaited, a callback never called, an event that never fires).');
  // An app that only shows the saved reading is empty the first time, and the user is left to work out why.
  const itemsOf = (call) => Number(/(\d+) items/.exec(call.result)?.[1] ?? 0);
  for (const source of new Set(reads.map((call) => call.about))) {
    const mine = reads.filter((call) => call.about === source);
    const got = Math.max(0, ...mine.map(itemsOf));
    const ran = mine.some((call) => call.method === 'adapters.run');
    if (got === 0 && !ran) {
      faults.push(`"${source}" has no saved reading yet and the app never read it, so the user sees an EMPTY app. An app must read a source by itself when there is nothing saved (oa.feed does this), not tell the user to press Refresh.`);
    } else if (got === 0) {
      faults.push(`"${source}" was read and returned no items: ${mine.find((call) => call.method === 'adapters.run')?.result}. Run it with run_adapter to see why.`);
    }
  }
  if (report.pending) faults.push(`${report.pending} request(s) to the browser were still unanswered after 40 seconds.`);
  if (page && page.textLength < 60) faults.push('The page shows almost nothing.');
  if (page?.overflowsSideways) faults.push('The page is wider than a full tab and scrolls sideways.');
  if (page?.emptyColumns?.length) faults.push(`These columns are empty in every row: ${page.emptyColumns.map((name) => `"${name}"`).join(', ')}. Call run_adapter for the source: if the field is empty there too, the source's path or selector is wrong and must be fixed with save_adapter; if it has a value there, the page reads it under the wrong name (items are flat: item.customer_name, exactly as run_adapter printed).`);
  if (report.narrow?.overflowsSideways) faults.push('At phone width (390px) the page is wider than the screen and scrolls sideways.');
  if (page && page.images > 0 && page.imagesShown === 0) {
    faults.push(`None of the ${page.images} pictures are showing. A plain <img src> of a site's address cannot load in the sandbox: use oa.thumb(url) or set src from await oa.image(url).`);
  }
  // How it looks: at full width, at a phone's width, and in both themes.
  const looks = apps.lookFaults(page?.look, report.narrow?.look);
  faults.push(...looks);
  if (page && !page.lang) faults.push('The page never set its language and direction (await oa.ready()).');
  const written = await apps.getApp(adapters.createChromeStore(), id).catch(() => null);
  if (written) faults.push(...appMismatches(written), ...(await jobFaults(written)));

  lines.push(faults.length ? `THE APP HAS ${faults.length} FAULT(S). Fix them with edit_app (small, exact replacements) before answering the user:` : 'The app ran with no faults found.');
  for (const fault of faults) lines.push(`- ${fault}`);
  lines.push('', 'What it asked of the browser:');
  const seen = new Map();
  for (const call of report.calls) {
    const key = `${call.method}(${call.about}) → ${call.result}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const [key, count] of [...seen].slice(0, 14)) lines.push(`- ${key}${count > 1 ? ` ×${count}` : ''}`);
  if (page) {
    lines.push(
      '',
      `Page: language "${page.lang || 'not set'}" ${page.dir || ''}, ${page.elements} elements, ${page.controls} buttons and inputs, ${page.imagesShown} of ${page.images} pictures shown, ${page.pageHeight}px tall.`,
      page.look && report.narrow?.look
        ? `Look check (${page.look.width}px and ${report.narrow.look.width}px wide; light and dark): ${looks.length ? `${looks.length} fault(s), listed above` : 'nothing sticks out, no text cut off, everything to press is large enough, text is readable, pictures keep their room'}.`
        : 'Look check: the page did not answer it, so how it looks is NOT checked.',
      'What a person sees (start of the visible text):',
      page.text || '(nothing)',
      '',
      'Check this against what the user asked for: is everything they asked for there and working, with real data in it? If not, fix it and save again.',
    );
  }

  let imageDataUrl;
  try {
    const tab = (await chrome.tabs.query({})).find((entry) => entry.url === apps.appPageUrl(id));
    if (tab?.active) imageDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 55 });
  } catch {
    // A picture is a help, not a need.
  }
  return { text: lines.join('\n'), imageDataUrl };
}

// ---------------------------------------------------------------------------
// Recording a walk: after each thing the agent does on a page, the screen it
// led to is kept with a picture. What is kept, and how screens are told
// apart, is decided in dist/record.
// ---------------------------------------------------------------------------

const ACTING_TOOLS = new Set(['navigate', 'click', 'type_text', 'select_option', 'press_key', 'open_tab', 'switch_tab']);
const recordingOwner = (ctx) => String(ctx.owner?.id ?? 'shared');

/** A picture of a tab, no wider than 1280 px, as a data: address. */
/** OpenAgent's own button on the page stays out of pictures the agent takes. */
const widgetHidden = (tabId, hidden) =>
  chrome.scripting
    .executeScript({
      target: { tabId },
      func: (hide) => {
        for (const node of document.querySelectorAll('openagent-widget')) node.style.visibility = hide ? 'hidden' : '';
        return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      },
      args: [hidden],
    })
    .catch(() => {});

export async function pictureOfTab(tabId, maxWidth = 1280) {
  const tab = await getTab(tabId);
  // captureVisibleTab only sees the active tab, so focus is borrowed and handed back.
  const [previouslyActive] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (!tab.active) {
    await chrome.tabs.update(tabId, { active: true });
    await sleep(350);
  }
  // The agent's own marks on the page (its frame, pointer and "Typing…" label) stay out of the picture.
  const marks = (hidden) =>
    chrome.scripting
      .executeScript({
        target: { tabId },
        func: (hide) => {
          for (const id of ['__openagent_overlay', 'oa-pointer']) {
            const node = document.getElementById(id);
            if (node) node.style.visibility = hide ? 'hidden' : '';
          }
          // So does OpenAgent's own button on the page.
          for (const node of document.querySelectorAll('openagent-widget')) node.style.visibility = hide ? 'hidden' : '';
          return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        },
        args: [hidden],
      })
      .catch(() => {});
  let dataUrl;
  try {
    await marks(true);
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 80 });
  } finally {
    await marks(false);
    if (previouslyActive && previouslyActive.id !== tabId) await chrome.tabs.update(previouslyActive.id, { active: true }).catch(() => {});
  }
  try {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    if (bitmap.width <= maxWidth) return dataUrl;
    const canvas = new OffscreenCanvas(maxWidth, Math.round((bitmap.height * maxWidth) / bitmap.width));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:image/jpeg;base64,${btoa(binary)}`;
  } catch {
    return dataUrl; // the full-size picture is better than none
  }
}

/** What an action was, in words a person reads in the recording. */
function describeAction(name, input, text) {
  const said = String(text || '');
  const quoted = (said.match(/"([^"]{1,80})"/) || [])[1];
  switch (name) {
    case 'navigate':
      return input.url === 'back' ? 'Went back' : `Opened ${input.url}`;
    case 'open_tab':
      return `Opened ${input.url || 'a new tab'}`;
    case 'switch_tab':
      return 'Switched tab';
    case 'click': {
      const what = said.replace(/^Clicked (\(trusted input\) )?(\[[^\]]+\] )?/, '').split(/ href=| Now on:|\n/)[0].replace(/\.$/, '');
      return `Clicked ${what || input.ref}`;
    }
    case 'type_text':
      return `Typed "${String(input.text ?? '').slice(0, 80)}"${quoted ? ` into "${quoted}"` : ''}${input.press_enter ? ' and pressed Enter' : ''}`;
    case 'select_option':
      return quoted ? `Chose "${quoted}"` : 'Chose an option';
    case 'press_key':
      return `Pressed ${input.key}`;
    default:
      return '';
  }
}

async function captureForRecording(ctx, action) {
  const store = adapters.createChromeStore();
  const open = await record.activeRecording(store, recordingOwner(ctx));
  if (!open || !ctx.tabId) return null;
  // Let the page the action led to arrive and draw.
  await sleep(250);
  const before = await getTab(ctx.tabId);
  if (before.status === 'loading') await waitForLoad(ctx.tabId, 8000);
  await sleep(350);
  const tab = await getTab(ctx.tabId);
  if (!/^https?:/i.test(tab.url || '')) return null;
  const picture = await pictureOfTab(ctx.tabId).catch(() => undefined);
  return record.recordCapture(store, open.id, { url: tab.url, title: tab.title || '', action, picture });
}

// What is traced for a saved job, and which of those act on one element.
const TRACED_TOOLS = new Set(['navigate', 'click', 'type_text', 'select_option', 'press_key']);
const TARGET_TOOLS = new Set(['click', 'type_text', 'select_option']);

/** A tool's arguments as a saved job keeps them: plain values, and never a ref. */
function plainInput(input) {
  const out = {};
  for (const [key, value] of Object.entries(input || {})) {
    if (key !== 'ref' && (typeof value === 'string' || typeof value === 'boolean')) out[key] = value;
  }
  return out;
}

const sayTarget = jobs.sayTarget;

/** An adapter as save_adapter takes it: a data source without the copy of its fields kept in "extract". */
function savedSpec(spec) {
  if (!spec.data) return spec;
  const { extract: _mirror, ...rest } = spec;
  return rest;
}

// What suggest_adapter found drawn for each data list, kept for save_adapter
// while the browser is open: addresses, selectors and paths, never a value.
const DRAWN_KEY = 'adapters.drawnSeen';
const DRAWN_KEPT = 12;

async function rememberDrawn(entries) {
  if (!entries.length) return;
  const before = (await chrome.storage.session.get(DRAWN_KEY))[DRAWN_KEY] || [];
  const fresh = new Set(entries.map((entry) => `${entry.url}|${entry.items}`));
  await chrome.storage.session.set({ [DRAWN_KEY]: [...entries, ...before.filter((entry) => !fresh.has(`${entry.url}|${entry.items}`))].slice(0, DRAWN_KEPT) });
}

/** What to say about a data source saved without a drawn reading: the one its page was seen to have, in the source's own field names. */
async function offerDrawn(spec) {
  const later = ' The next good run_adapter looks once for one by itself.';
  const seen = (await chrome.storage.session.get(DRAWN_KEY))[DRAWN_KEY] || [];
  const pattern = new RegExp(spec.data.match);
  const entry = seen.find((one) => one.site === spec.site && one.items === spec.data.items && pattern.test(one.url));
  const fields = Object.fromEntries(Object.entries(spec.data.fields).flatMap(([name, path]) => (entry?.byPath[path] ? [[name, entry.byPath[path]]] : [])));
  if (!Object.keys(fields).length) return ` It has no "drawn" part, so nothing can be read if the site moves its data.${later}`;
  const missing = Object.entries(spec.contract.fields).filter(([name, rule]) => rule.required !== false && !(name in fields)).map(([name]) => `"${name}"`);
  const fits = missing.length
    ? ` The contract requires ${missing.join(', ')}, which the page does not show: mark it "required": false in contract.fields to use this.`
    : later;
  return `\nIt was saved without "drawn", but its page draws this same list, so it could still be read if the site moves its data. To add it now, save again with: "drawn": ${JSON.stringify({ ...entry.drawn, fields })}.${fits}`;
}

/** What the agent needs to mend a stale job: what is missing, and the steps as saved. */
function staleJobNote(job) {
  const problem = jobs.jobProblem(job);
  if (!problem) return '';
  return ` NEEDS REPAIR: ${problem} It last worked on ${jobs.jobLastWorked(job)}. When the user asks: open its page, look at the control, write_job with the SAME id and inputs, then dry_run_job. Its steps now: ${JSON.stringify(job.steps)}`;
}

/** The elements on the page a target could mean. A written target may be a selector, or leave the kind open. */
const targetCandidates = (tabId, target, written) =>
  callPageTool(tabId, 'target_candidates', written ? { tag: target.tag, selector: target.selector, loose: true } : { tag: target.tag, type: target.type });

/** Finds on the page the element a saved step was done on, waiting for it to appear. */
async function locateTarget(tabId, target, waitMs = 8000, written = false) {
  const deadline = Date.now() + waitMs;
  let looked = false; // a page that could not be read at all says nothing about its elements
  for (;;) {
    const found = await targetCandidates(tabId, target, written).then((all) => { looked = true; return all; }, () => []);
    const { pick, count } = jobs.resolveTarget(target, found, written);
    if (pick) return pick.ref;
    if (Date.now() > deadline) {
      // A written job never presses a guess: several that fit is as much a stop as none.
      throw Object.assign(new Error(count > 1 ? `${count} elements fit ${sayTarget(target)}, so none was touched` : `${sayTarget(target)} is not on the page`), { notFound: looked });
    }
    await sleep(500);
  }
}

/** Faults in the saved jobs an app's buttons call, said to whoever wrote the app. */
async function jobFaults(app) {
  const store = adapters.createChromeStore();
  const allowed = app.permissions.jobs ?? [];
  const called = [...app.html.matchAll(/\boa\.act\s*\(\s*(["'`])([a-z0-9-]+)\1/g)].map((match) => match[2]);
  const faults = [];
  for (const id of new Set(called)) {
    if (!allowed.includes(id)) faults.push(`A button calls oa.act("${id}") but "${id}" is not in permissions.jobs, so the call is refused. Add it (edit_app with jobs: ["${id}"]).`);
  }
  for (const id of new Set([...allowed, ...called])) {
    const job = await jobs.getJob(store, id);
    if (!job) { faults.push(`No saved job named "${id}", so oa.act("${id}") will fail. Make it with write_job (open one item, look at the control, write the steps), then dry_run_job; or fix the id.`); continue; }
    if (job.steps[0]?.tool !== 'navigate') faults.push(`The job "${id}" does not begin by opening a page, so it cannot run from an app. Save it again starting from navigate.`);
    if (!job.authored) continue;
    if (!job.check) faults.push(`A button calls oa.act("${id}"), but that job was written and NEVER DRY-RUN, so the browser refuses it and the button does nothing. Call dry_run_job with id "${id}" and fix the job until every step is found.`);
    else if (job.check.state === 'failed') faults.push(`A button calls oa.act("${id}"), but that job's last dry run FAILED (${job.check.result}), so the browser refuses it and the button does nothing. Fix it with write_job and call dry_run_job again.`);
    else if (job.check.state === 'partial') faults.push(`The job "${id}" was dry-run only in part: ${job.check.result} Its first real use is the test of the rest, so say that to the user in one sentence.`);
  }
  return faults;
}

/**
 * Walks a job on the real page without acting: addresses are opened, and each
 * step's element is looked for and counted. Nothing is pressed, typed, chosen
 * or submitted. The outcome is kept on the job.
 * @returns {Promise<{ state: 'ok' | 'partial' | 'failed', text: string }>}
 */
export async function dryRunJob(job, given, ctx) {
  const store = adapters.createChromeStore();
  const values = { ...Object.fromEntries(job.inputs.map((input) => [input.name, input.example])), ...(given || {}) };
  const written = job.authored === true;
  const lines = [];
  const bad = [];
  const unsure = [];
  let pressed = false; // a press that was skipped: what comes after may only appear once it is done
  const wasReplaying = ctx.replaying;
  ctx.replaying = true;
  try {
    for (const [index, step] of job.steps.entries()) {
      const n = index + 1;
      const says = jobs.sayStep(step, values);
      const filled = jobs.fillStep(step, values, job.site);
      if (!filled.ok) {
        bad.push(n);
        lines.push(`${n}. ${says} — NOT CHECKED: ${filled.problem || `no value for ${filled.missing.join(', ')}`}.`);
        if (step.tool === 'navigate') break;
        continue;
      }
      if (step.tool === 'navigate') {
        try {
          await runTool('navigate', filled.input, ctx);
          lines.push(`${n}. ${says} — opened (${(await getTab(ctx.tabId)).url}).`);
          pressed = false;
        } catch (err) {
          bad.push(n);
          lines.push(`${n}. ${says} — COULD NOT OPEN: ${err?.message || err}. The steps after it were not checked.`);
          break;
        }
        continue;
      }
      if (!step.target) {
        lines.push(`${n}. ${says} — not done (a key press has no element to find).`);
        pressed = true;
        continue;
      }
      const aimed = jobs.fillTarget(step.target, values);
      if (!aimed.ok) { bad.push(n); lines.push(`${n}. ${says} — NOT CHECKED: no value for ${aimed.missing.join(', ')}.`); continue; }
      let found = [];
      let resolved = { count: 0, fits: [] };
      let fault = '';
      const deadline = Date.now() + 5000;
      for (;;) {
        try { found = await targetCandidates(ctx.tabId, aimed.target, written); } catch (err) { fault = String(err?.message || err); }
        resolved = jobs.resolveTarget(aimed.target, found, written);
        // Fault here means a selector the page cannot read: waiting will not mend it.
        if (resolved.count || /valid CSS selector/.test(fault) || Date.now() > deadline) break;
        await sleep(500);
      }
      const what = sayTarget(aimed.target);
      if (resolved.pick && (resolved.count === 1 || aimed.target.nth !== undefined)) {
        lines.push(`${n}. ${says} — FOUND${resolved.count > 1 ? ` (number ${aimed.target.nth + 1} of ${resolved.count} alike)` : ' once'}: ${sayTarget(resolved.pick.target)}. Not ${step.tool === 'click' ? 'pressed' : step.tool === 'type_text' ? 'typed' : 'chosen'}.`);
      } else if (resolved.count > 1) {
        bad.push(n);
        lines.push(`${n}. ${says} — FOUND ${resolved.count} TIMES, so it is not clear which is meant: ${resolved.fits.slice(0, 4).map((fit) => sayTarget(fit.target)).join(', ')}. If this page lists many items, open ONE item's own address instead; or name one with a selector, or with nth (counted from 0).`);
      } else if (pressed) {
        unsure.push(n);
        lines.push(`${n}. ${says} — could not be checked: ${what} is not on the page, and it may only appear after the step before it is really done.`);
      } else {
        bad.push(n);
        const near = found.slice(0, 12).map((candidate) => sayTarget(candidate.target)).join(', ');
        lines.push(`${n}. ${says} — NOT FOUND: ${fault || `${what} is not on the page`}.${near ? ` On the page: ${near}.` : aimed.target.selector ? '' : ' Nothing of that kind is on the page: is the address right, and is the user signed in?'}`);
      }
      if (step.tool === 'click' || step.input.press_enter === true) pressed = true;
    }
  } finally {
    ctx.replaying = wasReplaying;
  }
  const state = bad.length ? 'failed' : unsure.length ? 'partial' : 'ok';
  const result = state === 'ok' ? 'Every step was found.'
    : state === 'partial' ? `Step(s) ${unsure.join(', ')} could not be checked without pressing.`
      : `Step(s) ${bad.join(', ')} not found exactly once.`;
  await jobs.noteCheck(store, job.id, state, result);
  const verdict = state === 'ok'
    ? `PASSED. "${job.id}" can now be used by an app: put it in permissions.jobs and call oa.act("${job.id}", {${job.inputs.map((input) => `${input.name}: …`).join(', ')}}) from the button's click.`
    : state === 'partial'
      ? `PASSED IN PART. ${result} An app may use "${job.id}", but tell the user in one sentence that the first use is the test of those steps.`
      : `FAILED. ${result} Fix those steps with write_job (same id) and call dry_run_job again; an app cannot use this job until it passes.`;
  return { state, text: [`Dry run of "${job.name}" (${job.id}) — nothing was pressed, typed or sent.`, ...lines, verdict].join('\n') };
}

/** Where what an app asks for and what its page does do not match, said to whoever wrote it. */
function appMismatches(app) {
  const html = app.html;
  const sorts = /\boa\.(sort|brief|group)\s*\(/.test(html);
  const acts = /\boa\.act\s*\(/.test(html);
  const notes = [];
  if (app.permissions.model && !sorts) notes.push('The app asks for the AI but its page never calls oa.sort, oa.brief or oa.group. Call one, or drop "model" from permissions.');
  if (!app.permissions.model && sorts) notes.push('The page calls oa.sort, oa.brief or oa.group but permissions has no "model": true, so every call is refused.');
  if (app.permissions.jobs?.length && !acts) notes.push('The app asks to run saved jobs but its page never calls oa.act, so nothing it does reaches the site. Call oa.act(id, values) from the button, or drop "jobs".');
  if (!app.permissions.jobs?.length && acts) notes.push('The page calls oa.act but permissions.jobs is empty, so every call is refused.');
  // What the page says it shows, against what it calls.
  const words = html.replace(/<style[\s\S]*?<\/style>/gi, ' ');
  if (!/\boa\.brief\s*\(/.test(html) && /\b(brief|summar(y|ies|ize|ise)|catch(es|ing)?[- ]?(me )?up|digest|tl;?dr|what'?s (new|going on))\b|ملخص|موجز|وش صاير/i.test(words)) {
    notes.push('The page offers a brief or summary but never calls oa.brief, so what it shows is a count or a rule of your own, not a brief. Call const b = await oa.brief(items, "what the user wants to know") with "model": true in permissions, and draw b.headline and b.points (each point has .text and .items). Save again with save_app, since permissions change.');
  }
  if (!/\boa\.group\s*\(/.test(html) && /\b(same (question|story|topic|thing|issue|customer)|similar (items|posts|questions|stories)|duplicates?|dedup\w*|related (items|posts|questions))\b|نفس (السؤال|الموضوع|الخبر)/i.test(words)) {
    notes.push('The page says it puts items about the same thing together but never calls oa.group. Call const groups = await oa.group(items, "they are about the same question") with "model": true in permissions, and draw one card per group (.title, .items). Grouping by source is not this.');
  }
  if (!sorts && /(classif|triage|isNoise|isUrgent|needs(Me|You|Reply|Action)|priorit)\w*\s*(=|\()/i.test(html)) {
    notes.push('The page decides what matters with its own rule (keywords, question marks or senders). That is wrong in Arabic and in every case the rule did not foresee. Delete the rule and use oa.sort(texts, question, labels) with "model": true in permissions; save the app again with save_app, since permissions change.');
  }
  notes.push(...apps.designFaults(html));
  return notes;
}

/**
 * Runs a saved job in ctx's tab, step by step, with no model.
 * Never throws for a step that fails: says where it stopped.
 * @returns {Promise<{ ok: boolean, text: string, step?: number }>}
 */
export async function runJob(job, values, ctx) {
  const store = adapters.createChromeStore();
  const filled = job.steps.map((step) => jobs.fillStep(step, values || {}, job.site));
  const problem = filled.find((fill) => !fill.ok && fill.problem)?.problem;
  if (problem) return { ok: false, text: `"${job.name}" was not run: ${problem}` };
  const missing = [...new Set(filled.flatMap((fill) => (fill.ok ? [] : fill.missing)))];
  if (missing.length) {
    return { ok: false, text: `"${job.name}" needs a value for: ${missing.join(', ')}. Its inputs: ${job.inputs.map((i) => `${i.name} (${i.description || `e.g. "${i.example}"`})`).join('; ')}.` };
  }
  const wasReplaying = ctx.replaying;
  ctx.replaying = true; // a job being run is not traced as new work
  const said = job.steps.map((step) => jobs.sayStep(step, values || {}));
  try {
    for (const [index, step] of job.steps.entries()) {
      try {
        const input = { ...filled[index].input };
        if (step.target) {
          const aimed = jobs.fillTarget(step.target, values || {});
          if (!aimed.ok) throw new Error(`no value for ${aimed.missing.join(', ')}`);
          input.ref = await locateTarget(ctx.tabId, aimed.target, 8000, job.authored === true);
        }
        await executeTool(step.tool, input, ctx);
      } catch (err) {
        const where = await describeTab(ctx.tabId).catch(() => '');
        await jobs.noteRun(store, job.id, `Stopped at step ${index + 1} of ${job.steps.length}: ${said[index]}`, Date.now(),
          err?.notFound ? { ok: false, missing: { step: index + 1, what: sayTarget(step.target) } } : undefined);
        const broken = jobs.jobProblem((await jobs.getJob(store, job.id)) ?? job);
        return {
          ok: false,
          step: index + 1,
          text: [
            broken ? `NEEDS REPAIR: ${broken}` : '',
            `"${job.name}" stopped at step ${index + 1} of ${job.steps.length}: ${said[index]} — ${err?.message || err}.`,
            index ? `Done before it: ${said.slice(0, index).join('; ')}.` : '',
            index < job.steps.length - 1 ? `Not done: ${said.slice(index).join('; ')}.` : '',
            where,
            'Carry on by hand from here (find or read_page first). If the site changed for good, save the job again afterwards.',
          ].filter(Boolean).join('\n'),
        };
      }
    }
  } finally {
    ctx.replaying = wasReplaying;
  }
  await jobs.noteRun(store, job.id, `Done: ${job.steps.length} steps`, Date.now(), { ok: true });
  return { ok: true, text: `Ran "${job.name}": ${job.steps.length} steps, no model.\n${await describeTab(ctx.tabId).catch(() => '')}\nRead the page if you need what it shows.` };
}

export async function executeTool(name, input, ctx, options = {}) {
  const tracing = TRACED_TOOLS.has(name) && !ctx.replaying && ctx.tabId != null && !(name === 'navigate' && /^(back|forward)$/.test(String(input?.url || '').trim()));
  let on = '';
  let target;
  if (tracing) {
    // Taken before the action: afterwards the element, or the page, may be gone.
    on = (await chrome.tabs.get(ctx.tabId).catch(() => null))?.url || '';
    if (TARGET_TOOLS.has(name) && input?.ref) target = await callPageTool(ctx.tabId, 'describe_target', { ref: input.ref }).catch(() => undefined);
  }
  let result;
  try {
    result = await runTool(name, input, ctx, options);
  } catch (error) {
    await learnFrom(name, input, ctx, { error: String(error?.message || error) });
    throw error;
  }
  await learnFrom(name, input, ctx, { text: result?.text });
  if (tracing && (!TARGET_TOOLS.has(name) || target)) {
    await jobs.traceStep(adapters.createChromeStore(), recordingOwner(ctx), {
      tool: name, input: plainInput(input), ...(target ? { target } : {}), on, says: describeAction(name, input, result?.text),
    }).catch(() => {});
  }
  if (ACTING_TOOLS.has(name)) {
    // Recording never fails the action it records.
    await captureForRecording(ctx, describeAction(name, input, result?.text)).catch(() => {});
  }
  // On a site it has not been told about in this run, the agent gets that site's notes with the answer.
  const learned = options.inBatch ? '' : await arrivalNotes(name, ctx);
  return learned ? { ...result, text: `${result.text}\n\n${learned}` } : result;
}

async function runTool(name, input, ctx, { inBatch = false } = {}) {
  switch (name) {
    case 'batch': {
      if (inBatch) throw new Error('A batch cannot contain another batch.');
      const actions = Array.isArray(input.actions) ? input.actions.slice(0, 8) : [];
      if (!actions.length) throw new Error('batch needs a non-empty "actions" array.');

      const lines = [];
      let lastImage;
      let failed = false;

      for (const [index, action] of actions.entries()) {
        // An agent that reaches these tools through the connector knows them by a
        // prefixed name, and tends to use that name inside a batch too.
        const tool = String(action?.tool ?? '').replace(/^mcp__[^_]+(?:_[^_]+)*__/, '');
        const step = `${index + 1}. ${tool}`;
        try {
          const result = await executeTool(tool, action.input || {}, ctx, { inBatch: true });
          if (result.imageDataUrl) lastImage = result.imageDataUrl;
          lines.push(`${step}: ${result.text.slice(0, 700)}`);
        } catch (err) {
          // Stop rather than plough on: later actions almost always depend on
          // earlier ones, and stale refs would make their results meaningless.
          lines.push(`${step}: FAILED — ${err?.message || err}`);
          failed = true;
          if (index < actions.length - 1) {
            lines.push(`(stopped — ${actions.length - index - 1} remaining action(s) skipped)`);
          }
          break;
        }
      }

      const header = failed
        ? 'Batch stopped early. Re-check the page (find/read_page) before retrying the rest.'
        : `Batch completed all ${actions.length} actions.`;
      return { text: `${header}\n${lines.join('\n')}`, imageDataUrl: lastImage };
    }

    case 'navigate': {
      const url = String(input.url || '').trim();
      if (url === 'back' || url === 'forward') {
        await (url === 'back' ? chrome.tabs.goBack(ctx.tabId) : chrome.tabs.goForward(ctx.tabId)).catch(() => {
          throw new Error(`Cannot go ${url} — no history in that direction.`);
        });
      } else {
        if (!/^https?:\/\//i.test(url)) throw new Error('URL must start with http:// or https://');
        checkUrlAllowed(ctx.scope, url);
        await chrome.tabs.update(ctx.tabId, { url });
      }
      await waitForLoad(ctx.tabId);
      await sleep(400);
      return { text: `${await describeTab(ctx.tabId)}\nCall read_page to see the page.` };
    }

    case 'screenshot': {
      const tab = await getTab(ctx.tabId);
      // captureVisibleTab only sees the active tab, so focus is borrowed and
      // handed back — otherwise parallel agents would fight over the window.
      const [previouslyActive] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
      if (!tab.active) {
        await chrome.tabs.update(ctx.tabId, { active: true });
        await sleep(350);
      }
      try {
        await widgetHidden(ctx.tabId, true);
        const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 60 });
        return { text: `Screenshot of ${tab.url}`, imageDataUrl: dataUrl };
      } finally {
        await widgetHidden(ctx.tabId, false);
        if (previouslyActive && previouslyActive.id !== ctx.tabId) {
          await chrome.tabs.update(previouslyActive.id, { active: true }).catch(() => {});
        }
      }
    }

    case 'list_tabs': {
      const all = await chrome.tabs.query({ currentWindow: true });
      // A scoped agent should not even see tabs it may not touch.
      const inScope = ctx.scope?.active ? all.filter((t) => ctx.scope.tabIds.has(t.id)) : all;
      // Nor the tabs another agent has, unless the person pointed at them.
      const tabs = inScope.filter((t) => ctx.scope?.active || !ctx.tabs?.isOthers(t.id));
      const lines = tabs.map(
        (t) => `${t.id === ctx.tabId ? '→' : ' '} [${t.id}] "${(t.title || '').slice(0, 80)}" ${t.url}${ctx.tabs?.mine(t.id) ? ' (opened by you)' : ''}`
      );
      const hidden = inScope.length - tabs.length;
      if (hidden) lines.push(`(${hidden} more belong to other agents and are not yours to use)`);
      return { text: `Open tabs (→ = agent's current tab):\n${lines.join('\n')}` };
    }

    case 'open_tab': {
      if (!/^https?:\/\//i.test(input.url || '')) throw new Error('URL must start with http:// or https://');
      checkUrlAllowed(ctx.scope, input.url);
      const tab = await chrome.tabs.create({ url: input.url, active: false });
      admitTab(ctx.scope, tab.id);
      ctx.setTabId(tab.id);
      await ctx.onTabOpened(tab.id, { own: true });
      await waitForLoad(tab.id);
      await sleep(400);
      return { text: `Opened tab [${tab.id}]. ${await describeTab(tab.id)}` };
    }

    case 'switch_tab': {
      checkTabAllowed(ctx.scope, input.tab_id);
      if (!ctx.scope?.active) ctx.tabs?.checkUse(input.tab_id); // with a scope, the person pointed at this tab
      const tab = await getTab(input.tab_id);
      ctx.setTabId(tab.id);
      await chrome.tabs.update(tab.id, { active: true });
      return { text: await describeTab(tab.id) };
    }

    case 'close_tab': {
      if (input.tab_id === ctx.tabId) {
        throw new Error("Refusing to close the agent's current tab. switch_tab to another tab first.");
      }
      checkTabAllowed(ctx.scope, input.tab_id);
      ctx.tabs?.checkClose(await getTab(input.tab_id));
      await chrome.tabs.remove(input.tab_id);
      return { text: `Closed tab [${input.tab_id}].` };
    }

    case 'search_knowledge':
      return { text: await searchKnowledge(input.query, { maxChars: ctx.limits?.pageChars || 4000 }) };

    case 'save_to_knowledge':
      await addDoc({ name: input.name, text: input.text, kind: 'note' });
      return { text: `Saved "${input.name}" to the knowledge base. You can retrieve it later with search_knowledge.` };

    case 'download_file': {
      let base64Content;
      try {
        base64Content = btoa(unescape(encodeURIComponent(input.content || '')));
      } catch (e) {
        throw new Error('Failed to encode file content. Ensure it is valid text.');
      }
      
      let mimeType = 'text/plain';
      if (input.filename.endsWith('.csv')) mimeType = 'text/csv';
      else if (input.filename.endsWith('.json')) mimeType = 'application/json';
      else if (input.filename.endsWith('.md')) mimeType = 'text/markdown';
      else if (input.filename.endsWith('.html')) mimeType = 'text/html';
      
      const url = `data:${mimeType};base64,${base64Content}`;
      await chrome.downloads.download({ url: url, filename: input.filename, saveAs: false });
      return { text: `Successfully triggered download for "${input.filename}".` };
    }

    case 'list_adapters': {
      const store = adapters.createChromeStore();
      return { text: adapters.formatList(await adapters.listAdapters(store), await adapters.readHealth(store)) };
    }

    case 'run_adapter': {
      const store = adapters.createChromeStore();
      const spec = await adapters.getAdapter(store, String(input.id || ''));
      if (!spec) throw new Error(`No adapter named "${input.id}". Call list_adapters to see what is installed.`);
      checkUrlAllowed(ctx.scope, spec.source.url);
      const driver = adapters.createChromeDriver({
        onTabOpened: async (tabId) => {
          admitTab(ctx.scope, tabId);
          await ctx.onTabOpened?.(tabId);
        },
      });
      const result = await adapters.runAdapter(spec, driver, { store });
      // What was just read is what the apps that use this source open with, so a repair shows there at once.
      if (result.ok) await adapters.saveLastRun(store, result);
      const limit = Math.min(Math.max(Number(input.limit) || 20, 1), 100);
      // A field the spec names that comes back empty in every item is a wrong
      // selector or path, and a page built on it shows an empty column.
      const names = Object.keys(spec.data?.fields ?? spec.extract?.fields ?? {});
      const items = result.items ?? [];
      const blank = items.length >= 2 ? names.filter((name) => items.every((item) => item[name] == null || String(item[name]).trim() === '')) : [];
      const warn = blank.length
        ? `\n\nNOT RIGHT YET — ${blank.length} field(s) are empty in EVERY item: ${blank.join(', ')}. ` +
          (spec.data
            ? `Their paths are wrong. A path is where the value sits inside one item of the site's data, with dots for nesting (customer.name, total.amount), exactly as suggest_adapter listed it; the name on the left is yours to choose, the path on the right is not. Fix the paths with save_adapter and run_adapter again; do not drop the fields, and keep "more" so every page is still read.`
            : 'Their selectors match nothing inside an item. Fix them with save_adapter (suggest_adapter lists selectors that do match) and run_adapter again; drop a field only if the page truly does not show it.')
        : '';
      // A repair starts from what the source is now, not from nothing.
      const now = result.problem ? `\n\nThe source as it is saved, to repair from: ${JSON.stringify(savedSpec(spec))}` : '';
      // Read again: a good run may just have learned the drawn reading.
      const fallback = adapters.sayFallback((await adapters.getAdapter(store, spec.id)) ?? spec, (await adapters.readHealth(store))[spec.id]);
      return { text: adapters.formatRun(result, limit) + (result.fromPage || result.problem ? '' : warn) + (result.fromPage ? '' : fallback) + now };
    }

    case 'suggest_adapter': {
      // First what the site itself loads: the page is loaded again while its
      // own requests are noted. That is usually richer than what is drawn.
      const seen = await adapters.seeAnswers(ctx.tabId).catch(() => []);
      const dataFound = adapters.suggestData(seen);
      const found = await callPageTool(ctx.tabId, 'suggest_source', {});
      const dataLines = [];
      const drawnSeen = [];
      if (dataFound.length) {
        const lists = await adapters.seeDrawn(ctx.tabId);
        const here = new URL(found?.url || (await chrome.tabs.get(ctx.tabId)).url);
        const site = found?.site || here.hostname.replace(/^www\./, '');
        const slugOf = site.split('.').slice(-2, -1)[0]?.replace(/[^a-z0-9]/g, '') || 'site';
        dataLines.push(`\nTHE SITE'S OWN DATA, loaded by this page (${here.href}). Prefer one of these when it holds what the user wants: it has more fields than the drawn list, and "more" reads further pages.`);
        dataFound.forEach((candidate, index) => {
          const names = Object.keys(candidate.fields);
          // The same list as the page draws it: what the source is read from if this data ever moves.
          const match = adapters.matchCandidate(candidate, seen, lists);
          if (match) {
            const { fields, ...rest } = match.drawn;
            drawnSeen.push({ site, url: candidate.url, items: candidate.items, drawn: rest, byPath: Object.fromEntries(Object.entries(fields).map(([name, field]) => [candidate.fields[name], field])) });
          }
          const shown = names.filter((name) => match?.drawn.fields[name]);
          const required = (shown.length ? shown : names).find((name) => candidate.sample[name]) || shown[0] || names[0];
          const spec = {
            id: `${slugOf}.items`,
            version: 1,
            title: (found?.title || site).slice(0, 60),
            site,
            kind: 'read',
            source: { url: here.href },
            data: { match: candidate.match, items: candidate.items, fields: candidate.fields, ...(candidate.pageParam ? { more: { param: candidate.pageParam, pages: 4 } } : {}) },
            ...(match ? { drawn: match.drawn } : {}),
            contract: { minItems: Math.min(3, candidate.count), fields: { [required]: { type: 'string' } } },
          };
          dataLines.push(
            `\nD${index + 1}. ${candidate.count} items from ${candidate.url.slice(0, 160)}${candidate.pageParam ? ` (pages by "${candidate.pageParam}")` : ''}`,
            `   one item: ${names.map((name) => `${name}: ${String(candidate.sample[name] ?? '(empty)').slice(0, 40)}`).join(' | ')}`,
            match
              ? `   the page draws this list too (${match.rows} rows), and "drawn" reads it if the data ever moves. It shows ${shown.join(', ')}${match.absent.length ? `; not on the page: ${match.absent.join(', ')}` : ''}${match.unclear.length ? `; left out because the page does not tell them apart: ${match.unclear.join(', ')}` : ''}.`
              : '   the page was not seen drawing this list, so there is no "drawn" part.',
            `   spec: ${JSON.stringify(spec)}`,
          );
        });
        await rememberDrawn(drawnSeen).catch(() => undefined);
        dataLines.push('\nFor a data spec: keep "data.match", "data.items" and the paths as given; rename or drop fields in "data.fields", and name the same fields in "contract.fields". Keep "drawn" when it is given, with the same renames and drops; a field that "drawn" lacks must be "required": false in the contract. It has no "extract". Raise "more.pages" (up to 10) when the user wants more than one page of the list.');
      }
      if (!found?.candidates?.length && dataLines.length) return { text: dataLines.join('\n') };
      if (!found?.candidates?.length) {
        return { text: `Nothing repeats on this page (${found?.url || 'no page'}) in a way that can be read as a list. Open the page that shows the list, wait for it to load or scroll once, and call suggest_adapter again.` };
      }
      const slug = found.site.split('.').slice(-2, -1)[0]?.replace(/[^a-z0-9]/g, '') || 'site';
      const lines = [`Lists found on "${found.title}" (${found.url}), most likely first:`];
      found.candidates.forEach((candidate, index) => {
        const spec = {
          id: `${slug}.items`,
          version: 1,
          title: found.title.slice(0, 60),
          site: found.site,
          kind: 'read',
          source: { url: found.url, waitFor: candidate.items, scrolls: 0 },
          extract: { items: candidate.items, limit: 40, fields: candidate.fields },
          contract: {
            minItems: Math.min(3, candidate.count),
            fields: Object.fromEntries(Object.keys(candidate.fields).filter((name) => name === 'title' || name === 'url').map((name) => [name, { type: name === 'url' ? 'url' : 'string' }])),
          },
        };
        lines.push(
          `\n${index + 1}. ${candidate.count} items matching ${candidate.items}`,
          ...candidate.sample.map((item) => `   - ${Object.entries(item).map(([name, value]) => `${name}: ${value ?? '(empty)'}`).join(' | ')}`),
          `   spec: ${JSON.stringify(spec)}`,
        );
      });
      lines.push('\nChoose the one whose samples are what the user wants, set "id" (site.capability) and "title", drop or rename fields, then save_adapter and run_adapter. A field that reads (empty) for every sample needs fixing or dropping.');
      return { text: [...lines, ...dataLines].join('\n') };
    }

    case 'save_adapter': {
      const saved = await adapters.saveAdapter(adapters.createChromeStore(), input.spec);
      if (!saved.ok) throw new Error(`Adapter refused:\n- ${saved.errors.join('\n- ')}`);
      const drawn = !saved.spec.data ? '' : saved.spec.drawn ? ' It keeps the drawn page to fall back on.' : await offerDrawn(saved.spec).catch(() => ''); // the source is saved either way
      return {
        text: `${saved.replaced ? 'Replaced' : 'Saved'} adapter "${saved.spec.id}" v${saved.spec.version}. Now call run_adapter to prove it works.${drawn}`,
      };
    }

    case 'list_apps':
      return { text: apps.formatAppList(await apps.listApps(adapters.createChromeStore())) };

    case 'get_app': {
      const app = await apps.getApp(adapters.createChromeStore(), String(input.id || ''));
      if (!app) throw new Error(`No app named "${input.id}". Call list_apps to see what is there.`);
      return { text: JSON.stringify(app) };
    }

    case 'save_app': {
      const store = adapters.createChromeStore();
      const saved = await apps.saveApp(store, input.app);
      if (!saved.ok) throw new Error(`App refused:\n- ${saved.errors.join('\n- ')}`);
      const known = new Set((await adapters.listAdapters(store)).map((adapter) => adapter.id));
      const unknown = saved.app.permissions.adapters.filter((id) => !known.has(id));
      const head =
        `${saved.replaced ? 'Updated' : 'Created'} app "${saved.app.name}" (${saved.app.id}) v${saved.app.version} and opened it in its own tab. ` +
        (unknown.length ? `WARNING: no adapter named ${unknown.join(', ')} is installed, so the app will show nothing for it. Build it with save_adapter or fix the id. ` : '');
      await allowIfOnlyReads(store, saved.app);
      const checked = await checkApp(saved.app.id);
      return { text: `${head}\n\n${checked.text}`, imageDataUrl: checked.imageDataUrl };
    }

    case 'edit_app': {
      const store = adapters.createChromeStore();
      const app = await apps.getApp(store, String(input.id || ''));
      if (!app) throw new Error(`No app named "${input.id}". Call list_apps to see what is there.`);
      const edits = Array.isArray(input.edits) ? input.edits : [];
      if (!edits.length) throw new Error('edit_app needs at least one edit: {find, replace}.');
      let html = app.html;
      for (const [index, edit] of edits.entries()) {
        const find = String(edit?.find ?? '');
        if (!find) throw new Error(`Edit ${index + 1} has no "find".`);
        const count = html.split(find).length - 1;
        if (count !== 1) {
          throw new Error(
            `Edit ${index + 1} was not applied, and nothing was saved: its "find" occurs ${count} times in the app's html, and it must occur exactly once. ` +
              (count ? 'Include more of the text around it.' : 'Copy it exactly from get_app, including spaces and line breaks.'),
          );
        }
        html = html.replace(find, () => String(edit.replace ?? ''));
      }
      const saved = await apps.saveApp(store, {
        id: app.id,
        name: typeof input.name === 'string' && input.name ? input.name : app.name,
        description: typeof input.description === 'string' && input.description ? input.description : app.description,
        permissions: Array.isArray(input.jobs) && input.jobs.length
          ? { ...app.permissions, jobs: [...new Set([...(app.permissions.jobs ?? []), ...input.jobs.map(String)])] }
          : app.permissions,
        html,
        refresh: app.refresh,
      });
      if (!saved.ok) throw new Error(`App refused:\n- ${saved.errors.join('\n- ')}`);
      await allowIfOnlyReads(store, saved.app);
      const checked = await checkApp(saved.app.id);
      return { text: `Applied ${edits.length} edit(s) to "${saved.app.name}" (${saved.app.id}), now v${saved.app.version}.\n\n${checked.text}`, imageDataUrl: checked.imageDataUrl };
    }

    case 'check_app': {
      const app = await apps.getApp(adapters.createChromeStore(), String(input.id || ''));
      if (!app) throw new Error(`No app named "${input.id}". Call list_apps to see what is there.`);
      return checkApp(app.id);
    }

    case 'list_boosts':
      return { text: apps.formatBoostList(await apps.listBoosts(adapters.createChromeStore())) };

    case 'inspect_element':
      return { text: await callPageTool(ctx.tabId, 'inspect_element', input) };

    case 'try_boost': {
      const tab = await getTab(ctx.tabId);
      let host;
      try { host = new URL(tab.url).hostname; } catch { host = ''; }
      if (!/^https?:/.test(tab.url || '') || !host) throw new Error('Open the site in the tab first: try_boost works on the page the tab is showing.');
      // Checked by the same rules as a saved boost, so what works here will save.
      const draftKey = `boost.try.${ctx.tabId}`;
      const site = host.replace(/^www\./, '');
      const last = (await chrome.storage.session.get(draftKey))[draftKey];
      const edits = Array.isArray(input.edits) ? input.edits : [];
      let draft = { site, hide: input.hide ?? [], css: String(input.css ?? ''), script: String(input.script ?? '') };
      if (edits.length) {
        if (!last || last.site !== site) throw new Error('There is nothing tried in this tab to edit yet. Send css and script in full first.');
        // Whatever is sent in full replaces that part; edits change the rest in place.
        draft = { site, hide: input.hide ?? last.hide, css: input.css != null ? String(input.css) : last.css, script: input.script != null ? String(input.script) : last.script };
        for (const [index, edit] of edits.entries()) {
          const part = edit?.in === 'css' ? 'css' : 'script';
          const find = String(edit?.find ?? '');
          if (!find) throw new Error(`Edit ${index + 1} has no "find".`);
          const count = draft[part].split(find).length - 1;
          if (count !== 1) {
            throw new Error(`Edit ${index + 1} was not applied and nothing was tried: its "find" occurs ${count} times in the last tried ${part}, and it must occur exactly once. ` + (count ? 'Include more of the text around it.' : `Copy it exactly, including spaces and line breaks. The ${part} starts: ${draft[part].slice(0, 300)}`));
          }
          draft[part] = draft[part].replace(find, () => String(edit.replace ?? ''));
        }
      }
      const checked = apps.validateBoost({ id: 'oa-try', name: 'try', description: 'try', ...draft });
      if (!checked.ok) throw new Error(`Not tried:\n- ${checked.errors.join('\n- ')}`);
      await chrome.storage.session.set({ [draftKey]: { site, hide: checked.boost.hide, css: checked.boost.css, script: checked.boost.script } });
      const notes = [];
      // A trial on top of a boost that is already changing this page shows a mix
      // of the two, and the agent takes the old boost's work for its own.
      if (!input.instead_of && !input.alongside) {
        const onHere = (await apps.listBoosts(adapters.createChromeStore())).filter((entry) => entry.on && entry.site.replace(/^www\./, '') === site);
        // One that only hides or restyles is said; one with a script rebuilds the page, and that is where the mix misleads.
        const already = onHere.filter((entry) => entry.script);
        const plain = onHere.filter((entry) => !entry.script);
        if (plain.length) notes.push(`Already on for ${site}, and part of what you see: ${plain.map((entry) => `"${entry.name}" (id ${entry.id})`).join(', ')}.`);
        if (already.length) {
          throw new Error(
            `Not tried: ${already.length === 1 ? 'a boost is' : `${already.length} boosts are`} already on for ${site} and changing this page: ` +
              already.map((entry) => `"${entry.name}" (id ${entry.id}): ${entry.description}`).join('; ') +
              `. What you inspected and saw includes ${already.length === 1 ? 'it' : 'them'}. If the request is to redo or fix that boost, read it with list_boosts, then call try_boost again with instead_of:"${already[0].id}" ` +
              '(it is switched off while you work, and save_boost under its id replaces it). If the request is a separate change that should live beside it, try again with alongside:true.',
          );
        }
      }
      if (input.instead_of) {
        const store = adapters.createChromeStore();
        const saved = (await apps.listBoosts(store)).find((entry) => entry.id === String(input.instead_of));
        if (saved?.on) {
          await apps.setBoostOn(store, saved.id, false);
          notes.push(`The saved boost "${saved.name}" is switched off while you work; save_boost under its id switches it on again.`);
        }
      }
      // The script is run the way a saved boost's is: registered for the site and
      // started by the browser as the page loads. A script that only works when
      // started late would pass a looser trial and then fail for real.
      let scriptNote = '';
      const tryId = 'oa-try';
      const scripts = typeof chrome.userScripts?.register === 'function' ? chrome.userScripts : null;
      let endSiteTrial = async () => {};
      const clearTry = async () => { await endSiteTrial(); try { await scripts?.unregister({ ids: [tryId] }); } catch { /* not there */ } };
      if (checked.boost.script) {
        if (!scripts) {
          scriptNote = 'This browser does not let OpenAgent run scripts on sites yet, so only the css was tried. Ask the user to open chrome://extensions, press Details on OpenAgent and switch on "Allow User Scripts"; then try again.';
        } else {
          try {
            await clearTry();
            if (apps.usesSite(checked.boost.script)) endSiteTrial = await apps.startSiteTrial(host);
            await scripts.register([{ id: tryId, matches: [`*://${host}/*`], js: [{ code: apps.wrapBoostScript(`try-${Date.now()}`, checked.boost.script) }], runAt: 'document_idle', world: 'USER_SCRIPT' }]);
          } catch (error) {
            scriptNote = `The script could not be started (${error.message}), so only the css was tried. If it says user scripts are not allowed, ask the user to open chrome://extensions, press Details on OpenAgent and switch on "Allow User Scripts".`;
          }
        }
      }
      try {
        await chrome.tabs.reload(ctx.tabId);
        for (let i = 0; i < 60; i++) {
          await sleep(250);
          if (i > 1 && (await chrome.tabs.get(ctx.tabId)).status === 'complete') break;
        }
        const css = apps.boostCss(checked.boost);
        if (css.trim()) await chrome.scripting.insertCSS({ target: { tabId: ctx.tabId }, css });
      } finally {
        await clearTry();
      }
      await sleep(Math.min(Math.max(Number(input.wait_ms) || 1500, 300), 6000));
      const [probe] = await chrome.scripting.executeScript({
        target: { tabId: ctx.tabId },
        func: () => {
          const mine = (node) => !!node.closest?.('[id^="oa-"], [class^="oa-"], [class*=" oa-"]');
          const shown = (node) => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(node).visibility !== 'hidden'; };
          const label = (node) => (node.textContent || '').replace(/\s+/g, ' ').trim();
          const roots = [...document.querySelectorAll('[id^="oa-"], [class^="oa-"], [class*=" oa-"]')];
          const own = [...new Set(roots.flatMap((node) => [node, ...node.querySelectorAll('*')]))];
          // The same words showing twice (in what was added and in the site's own bar) means the old part was not hidden.
          const said = new Set(own.filter((node) => !node.children.length || node.matches('a, button')).map(label).filter((text) => text.length > 1 && text.length < 40));
          const twice = new Set();
          for (const node of document.querySelectorAll('header a, header button, nav a, nav button, aside a, aside button, [role="navigation"] a, [role="navigation"] button')) {
            if (!mine(node) && shown(node) && said.has(label(node))) twice.add(label(node));
          }
          const fixed = own.filter((node) => getComputedStyle(node).position === 'fixed' && shown(node)).map((node) => node.getBoundingClientRect()).sort((x, y) => y.width * y.height - x.width * x.height)[0];
          let covered = '';
          if (fixed && fixed.width < innerWidth * 0.6) {
            const x = Math.min(Math.max(fixed.left + fixed.width / 2, 1), innerWidth - 2);
            for (const y of [innerHeight * 0.3, innerHeight * 0.6]) {
              const under = document.elementsFromPoint(x, y).find((node) => !mine(node) && node !== document.body && node !== document.documentElement && label(node).length > 0 && node.getBoundingClientRect().width < innerWidth * 0.95);
              if (under) { covered = label(under).slice(0, 50); break; }
            }
          }
          return {
            ran: document.documentElement.hasAttribute('data-oa-boost-ran'),
            items: own.filter((node) => node.matches('a[href], button, [role="button"], [data-href]') && shown(node)).length,
            error: document.documentElement.getAttribute('data-oa-boost-error'),
            added: roots.length,
            dead: own.filter((node) => node.matches('a') && shown(node) && (!node.getAttribute('href') || /^(#|javascript:)/.test(node.getAttribute('href')))).map(label).filter(Boolean).slice(0, 8),
            twice: [...twice].slice(0, 6),
            covered,
            overflow: document.documentElement.scrollWidth > innerWidth + 4,
          };
        },
      }).catch(() => [null]);
      const found = probe?.result ?? {};
      if (found.error) scriptNote = `SCRIPT ERROR — fix it and try again: ${found.error.replace(/^try-\d+: /, '')}`;
      else if (checked.boost.script && !scriptNote && !found.ran) scriptNote = 'SCRIPT DID NOT START — it is almost certainly not valid JavaScript (a syntax error stops the whole script before any of it runs). Read it again, fix it and try again.';
      else if (checked.boost.script && !scriptNote) scriptNote = found.added ? `The script ran without an error and the page now holds ${found.added} element(s) of yours (id or class starting with "oa-").` : 'The script ran without an error but NOTHING of yours is on the page (no element with an id or class starting with "oa-"). The page probably draws itself after your script starts, or draws again and wipes what you added: build inside site.when(selector, fn), add your element with site.keep(element, "body"), not inside the site\'s own containers, and give it an id starting with "oa-".';
      if (found.twice?.length >= 2) notes.push(`NOT DONE — the old part is still showing: ${found.twice.map((text) => `"${text}"`).join(', ')} appear both in what you added and in the site's own bar. Hide the site's old part with css (inspect_element gives its selector) and try again.`);
      if (found.dead?.length) notes.push(`NOT DONE — ${found.dead.length} of your items go nowhere (a link with no address or "#"): ${found.dead.map((text) => `"${text}"`).join(', ')}. If the site's own item is a button, make yours call site.go("/its-address") on a press, or openagent.press("css of the site's buttons", "its label") when it has no address.`);
      if (found.covered) notes.push(`NOT DONE — what you added sits on top of the page's content (it covers "${found.covered}"). Move the page content over by the width of what you added.`);
      const code = checked.boost.script;
      if (code && /location\s*\.\s*(href\s*=|assign\s*\(|replace\s*\()|location\s*=[^=]/.test(code)) notes.push('Your script sets location itself, which loads the whole site again on every press (slow, and it flashes). Use site.go("/address") instead, or press the site\'s own item with openagent.press, so the site moves without reloading.');
      if (code) notes.push(...apps.heavyHabits(code));
      if (code && /oa-/.test(code) && !/\bonRoute\b|\bonPage\b/.test(code)) notes.push(`${/active|current|selected/i.test(code + checked.boost.css) ? 'NOT DONE — your' : 'Your'} script never uses site.onPage, so on a site that changes pages without reloading, the marked item will be wrong after the first move. Mark the current item inside site.onPage as well.`);
      if (code && /oa-/.test(code) && !/\bwhenReady\b|\bsite\s*\.\s*when\b/.test(code) && /<svg|viewBox|innerHTML\s*=/.test(code)) notes.push('Your script writes the icons, labels or addresses out by hand. Copied by hand they go stale the day the site changes its menu: read them from the site at run time inside site.when (clone the icons, take the labels and links from the real items).');
      if (code && /\p{Extended_Pictographic}/u.test(code + checked.boost.css)) notes.push('NOT DONE — your script or css uses emoji as icons or as a logo. Take the site\'s real ones: clone its svg or img elements at run time (cloneNode(true)).');
      if (found.overflow) notes.push('The page is now wider than the window (it scrolls sideways): something you added or moved is pushing it out.');
      // What is still open after this trial. A boost is not saved over these.
      const open = [/^SCRIPT (ERROR|DID NOT START)|NOTHING of yours/.test(scriptNote) ? scriptNote : '', ...notes.filter((note) => note.startsWith('NOT DONE'))].filter(Boolean);
      await chrome.storage.session.set({ [draftKey]: { site, hide: checked.boost.hide, css: checked.boost.css, script: checked.boost.script, open } });
      if (open.length) notes.push(`${open.length} thing(s) above must be fixed before this can be saved: save_boost will refuse until a trial comes back without them.`);
      const shot = await executeTool('screenshot', {}, ctx);
      return {
        text: [`Tried on ${tab.url} (not saved).`, scriptNote, ...notes, 'Look at the screenshot: is every part there, readable, and where the user asked? If not, change it and try_boost again.', found.items ? `Before saving, USE it: what you tried is still live in this tab. Press one of your ${found.items} item(s) with click, take a screenshot, and check that the page went there, your element is still there and the right item is marked; open one menu too.` : '', 'To fix something, send only edits ([{in:"script"|"css", find, replace}]), not the whole script again. Only when all of it holds, save_boost with from_try: true and boost: {id, name, description}.'].filter(Boolean).join(' '),
        imageDataUrl: shot.imageDataUrl,
      };
    }

    case 'save_boost': {
      let wanted = input.boost;
      if (input.from_try) {
        const key = `boost.try.${ctx.tabId}`;
        const tried = (await chrome.storage.session.get(key))[key];
        if (!tried) throw new Error('Nothing has been tried in this tab, so there is nothing to save with from_try. Call try_boost first, or send the full boost.');
        if (tried.open?.length) throw new Error(`Not saved: the last trial still had ${tried.open.length} thing(s) open. Fix them with try_boost (send only edits), and save when a trial comes back clean:\n- ${tried.open.map((note) => note.slice(0, 260)).join('\n- ')}`);
        wanted = { ...(input.boost ?? {}), site: tried.site, hide: tried.hide, css: tried.css, script: tried.script };
      } else if (input.boost?.script) {
        // A script written out in full is held to the same rule when it is the one that was tried.
        const key = `boost.try.${ctx.tabId}`;
        const tried = (await chrome.storage.session.get(key))[key];
        if (tried?.open?.length && tried.script === String(input.boost.script)) throw new Error(`Not saved: this is the script from the last trial, which still had ${tried.open.length} thing(s) open. Fix them with try_boost and save when a trial comes back clean:\n- ${tried.open.map((note) => note.slice(0, 260)).join('\n- ')}`);
      }
      const saved = await apps.saveBoost(adapters.createChromeStore(), wanted);
      if (!saved.ok) throw new Error(`Boost refused:\n- ${saved.errors.join('\n- ')}`);
      const what = `${saved.replaced ? 'Updated' : 'Created'} boost "${saved.boost.name}" (${saved.boost.id}) for ${saved.boost.site}.`;
      if (saved.needsAllow) {
        const ready = await apps.boostScriptsAvailable();
        return {
          text: `${what} It carries a script, so NOTHING of it is running yet: the user must press Allow on it in the Apps tab of the OpenAgent panel. Tell them that now, in one sentence, and stop; do not check the page until they say they allowed it.` +
            (ready ? '' : ' Also tell them this browser does not let OpenAgent run scripts on sites yet: open chrome://extensions, press Details on OpenAgent, and switch on "Allow User Scripts".'),
        };
      }
      return {
        text: `${what} It is on now, including in open tabs of that site${saved.boost.script ? ' (a page that already ran its earlier script shows the new one after a reload)' : ''}. Look at the page to confirm it did what was asked.`,
      };
    }

    case 'set_boost': {
      const store = adapters.createChromeStore();
      const boost = (await apps.listBoosts(store)).find((entry) => entry.id === String(input.id || ''));
      if (!boost) throw new Error(`No boost named "${input.id}". Call list_boosts to see what is there.`);
      if (typeof input.on !== 'boolean') throw new Error('Say whether to switch it on (on: true) or off (on: false).');
      await apps.setBoostOn(store, boost.id, input.on);
      if (input.on && boost.needsAllow) {
        return { text: `"${boost.name}" is switched on, but it carries a script the user has not allowed, so nothing of it is running. Ask them to press Allow on it in the Apps tab of the OpenAgent panel.` };
      }
      return { text: `"${boost.name}" is now ${input.on ? 'on' : 'off'} for ${boost.site}, including in open tabs of that site.` };
    }

    case 'save_job': {
      const store = adapters.createChromeStore();
      const owner = recordingOwner(ctx);
      const trace = await jobs.readTrace(store, owner);
      const id = jobs.jobIdOf({ id: input.id, name: String(input.name || '') });
      const numbered = trace.map((step, index) => `${index + 1}. ${step.says}${step.job && step.job !== id ? ` (already in "${step.job}")` : ''}`);
      // Left to itself, a job is everything done since the last job was saved.
      const keep = Array.isArray(input.keep) && input.keep.length
        ? input.keep.map(Number)
        : trace.flatMap((step, index) => (!step.job || step.job === id ? [index + 1] : []));
      const built = jobs.buildJob({ id, name: String(input.name || ''), description: input.description, inputs: Array.isArray(input.inputs) ? input.inputs : [], keep }, trace);
      if (!built.ok) {
        return { text: `Not saved:\n- ${built.errors.join('\n- ')}${numbered.length ? `\nTraced steps in this conversation:\n${numbered.join('\n')}` : ''}` };
      }
      await jobs.saveJob(store, built.job);
      await jobs.markSaved(store, owner, keep, built.job.id);
      return {
        text: [
          `Saved "${built.job.name}" (id ${built.job.id}) for ${built.job.site || 'this site'}: ${built.job.steps.length} steps${built.job.inputs.length ? `, inputs: ${built.job.inputs.map((i) => i.name).join(', ')}` : ', no inputs'}.`,
          'Its steps:',
          ...built.job.steps.map((step, index) => `${index + 1}. ${step.says}`),
          'The user can run it from the Apps tab, and you can with run_job. Tell them it is saved, in one sentence.',
          `If a step is a mistake or belongs elsewhere, call save_job again with id "${built.job.id}" and keep = the numbers to keep from this list of traced steps:`,
          ...numbered,
        ].join('\n'),
      };
    }

    case 'write_job': {
      const store = adapters.createChromeStore();
      const steps = [];
      for (const [index, step] of (Array.isArray(input.steps) ? input.steps : []).entries()) {
        if (!step?.ref) { steps.push(step); continue; }
        // Described as the page has it, the way a traced step is. The element is not touched.
        let target;
        try { target = await callPageTool(ctx.tabId, 'describe_target', { ref: String(step.ref) }); } catch (err) {
          throw new Error(`Step ${index + 1}: ${err?.message || err} Refs belong to the page open now: open the item, read_page, then write_job.`);
        }
        steps.push({ ...step, target });
      }
      const built = jobs.writeJob({ id: input.id, name: String(input.name || ''), description: input.description, inputs: Array.isArray(input.inputs) ? input.inputs : [], steps });
      if (!built.ok) throw new Error(`Job not saved:\n- ${built.errors.join('\n- ')}`);
      await jobs.saveJob(store, built.job);
      return {
        text: [
          `Wrote "${built.job.name}" (id ${built.job.id}) for ${built.job.site}: ${built.job.steps.length} steps${built.job.inputs.length ? `, inputs: ${built.job.inputs.map((i) => i.name).join(', ')}` : ', no inputs'}. Nothing was done on the site.`,
          ...built.job.steps.map((step, index) => `${index + 1}. ${step.says}`),
          `It is NOT checked yet, and an app cannot use it until it is: call dry_run_job with id "${built.job.id}" now.`,
        ].join('\n'),
      };
    }

    case 'dry_run_job': {
      const job = await jobs.getJob(adapters.createChromeStore(), String(input.id || ''));
      if (!job) throw new Error(`No saved job "${input.id}". Call list_jobs.`);
      const dry = await dryRunJob(job, input.inputs && typeof input.inputs === 'object' ? input.inputs : {}, ctx);
      return { text: dry.text };
    }

    case 'list_jobs': {
      const all = await jobs.listJobs(adapters.createChromeStore());
      if (!all.length) return { text: 'No saved jobs yet. After doing a browser task the user will repeat, save_job keeps it.' };
      return {
        text: all.map((job) => `${job.id} — ${job.name}${job.site ? ` (${job.site})` : ''}: ${job.description || `${job.steps.length} steps`}${job.inputs.length ? ` Inputs: ${job.inputs.map((i) => `${i.name}${i.description ? ` — ${i.description}` : ''} (e.g. "${i.example}")`).join('; ')}.` : ' No inputs.'}${job.authored ? (jobs.readyToAct(job) ? ' Written and dry-run: an app can use it.' : ' WRITTEN, NOT DRY-RUN: call dry_run_job before an app uses it.') : ''}${staleJobNote(job)}`).join('\n'),
      };
    }

    case 'run_job': {
      const job = await jobs.getJob(adapters.createChromeStore(), String(input.id || ''));
      if (!job) throw new Error(`No saved job "${input.id}". Call list_jobs.`);
      if (!jobs.readyToAct(job)) throw new Error(`"${job.id}" was written and has not passed a dry run, so it was not run. Call dry_run_job first. To test a job you wrote, use dry_run_job, never run_job: run_job does the action on the user's account.`);
      const ran = await runJob(job, input.inputs && typeof input.inputs === 'object' ? input.inputs : {}, ctx);
      return { text: ran.text };
    }

    case 'start_recording': {
      const store = adapters.createChromeStore();
      const started = await record.startRecording(store, { title: String(input.title || ''), owner: recordingOwner(ctx) });
      const first = await captureForRecording(ctx, '').catch(() => null);
      return {
        text:
          `Recording "${started.title}" has started${first ? `, with the page you are on as screen 1 (${first.title || first.url})` : ''}. ` +
          'Every page you open and everything you click, type or choose is now kept with a picture. ' +
          'Do the walk as usual. On each screen that matters, call note_step with what you notice. Call stop_recording when the walk is finished.',
      };
    }

    case 'note_step': {
      const store = adapters.createChromeStore();
      const open = await record.activeRecording(store, recordingOwner(ctx));
      if (!open) throw new Error('Nothing is being recorded. Call start_recording first.');
      // The screen may have changed without an action of yours (a redirect): look again first.
      await captureForRecording(ctx, '').catch(() => {});
      const screen = await record.noteScreen(store, open.id, String(input.text || ''));
      if (!screen) throw new Error('The recording has no screen yet. Open the page first.');
      return { text: `Noted on screen ${screen.n} (${screen.title || screen.url}).` };
    }

    case 'stop_recording': {
      const store = adapters.createChromeStore();
      const open = await record.activeRecording(store, recordingOwner(ctx));
      if (!open) throw new Error('Nothing is being recorded.');
      await captureForRecording(ctx, '').catch(() => {});
      const done = await record.stopRecording(store, open.id);
      await chrome.tabs.create({ url: chrome.runtime.getURL(`apps/recording.html?id=${encodeURIComponent(done.id)}`), active: false }).catch(() => {});
      const lines = done.screens.map((screen) => `${screen.n}. ${screen.title || screen.url}: ${screen.actions.length} action(s)${screen.note ? ', noted' : ''}${screen.hasPicture ? '' : ', NO PICTURE'}`);
      return {
        text:
          `Recording "${done.title}" is finished: ${done.screens.length} screen(s).\n${lines.join('\n')}\n` +
          'It is open in its own tab, and the user finds it again in OpenAgent → Apps → Recordings, where they can edit the notes, copy each picture (to paste into Figma or a document) and download the whole walk as one page. Tell them that in one or two sentences; do not repeat the screens.',
      };
    }

    case 'set_new_tab': {
      const id = String(input.id || '');
      if (!id) {
        await chrome.storage.local.remove('apps.newtab');
        return { text: 'New tabs show the browser\'s own page again.' };
      }
      const app = await apps.getApp(adapters.createChromeStore(), id);
      if (!app) throw new Error(`No app named "${id}". Call list_apps to see what is there.`);
      await chrome.storage.local.set({ 'apps.newtab': app.id });
      return { text: `Every new tab now shows "${app.name}". Tell the user: open a new tab to see it; the first time, Chrome asks whether to keep the change, and they should press "Keep it". They can undo it in the Apps tab ("Stop using as new tab").` };
    }

    case 'open_app': {
      const app = await apps.getApp(adapters.createChromeStore(), String(input.id || ''));
      if (!app) throw new Error(`No app named "${input.id}". Call list_apps to see what is there.`);
      await apps.openAppTab(app.id);
      return { text: `Opened "${app.name}" in its own tab.` };
    }

    case 'remember_site':
      return { text: await rememberSite(input, ctx) };

    case 'forget_site_note':
      return { text: await forgetSiteNote(input, ctx) };

    case 'wait': {
      const seconds = Math.min(Math.max(input.seconds ?? 2, 0.5), 10);
      await sleep(seconds * 1000);
      return { text: `Waited ${seconds}s.` };
    }

    case 'spawn_agent': {
      if (!ctx.spawnAgent) throw new Error('Swarming is not supported in this context.');
      const result = await ctx.spawnAgent(input.url, input.task);
      return { text: `Background agent on ${input.url} completed its task. Result:\n${result}` };
    }

    case 'open_canvas': {
      const url = chrome.runtime.getURL('canvas/canvas.html');
      await chrome.tabs.create({ url });
      return { text: 'Live Canvas dashboard successfully opened in a new tab.' };
    }

    default: {
      if (!PAGE_TOOLS.has(name)) throw new Error(`Unknown tool: ${name}`);

      // Trusted-input path: click/type/press_key go through CDP on sites that
      // ignore synthetic events (Google Docs/Sheets, Notion, …). Falls back to
      // the synthetic path below whenever CDP is off or cannot attach.
      if (INPUT_TOOLS.has(name) && (await useTrusted(ctx))) {
        const out = await trustedAction(name, input, ctx);
        if (name === 'click' || (name === 'type_text' && input.press_enter)) {
          await sleep(600);
          await waitForLoad(ctx.tabId, 8000);
          return { text: `${out}\n${await describeTab(ctx.tabId)}` };
        }
        return { text: out };
      }

      const budget = ctx.limits?.pageChars;
      const payload = budget && BULKY_TOOLS.has(name)
        ? { ...input, max_chars: Math.min(Number(input.max_chars) || budget, budget) }
        : input;

      let result = await callPageTool(ctx.tabId, name, payload);

      // Last line of defence: never hand back more than the model can hold.
      if (budget && typeof result === 'string' && result.length > budget) {
        result =
          `${result.slice(0, budget)}\n…[truncated to fit the model's context. ` +
          'Use find("…") or read_section("…") to get just the part you need.]';
      }
      // Clicks often trigger navigation — give the page a moment, then report
      // where we ended up so the model knows to re-read.
      if (name === 'click' || (name === 'type_text' && input.press_enter)) {
        await sleep(600);
        await waitForLoad(ctx.tabId, 8000);
        return { text: `${result}\n${await describeTab(ctx.tabId)}` };
      }
      return { text: String(result) };
    }
  }
}
