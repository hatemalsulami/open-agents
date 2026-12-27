// Lets Chrome start the connector itself, so nobody keeps a terminal open.
// Chrome's way to do that is native messaging: a small file (the host
// manifest) in a folder the browser reads names one program and the one
// extension allowed to start it. Pure: this only builds text and decides.
// connector/install-host.mjs writes the files, connector/native-host.mjs is
// the program Chrome starts, connector/server.mjs keeps the lifetime rule.

export const HOST_NAME = 'com.openagent.connector';
export const HOST_FILE = `${HOST_NAME}.json`;

// ------------------------------------------------------ which extension

const EXTENSION_ID = /^[a-p]{32}$/;
export const isExtensionId = (text: unknown): text is string => typeof text === 'string' && EXTENSION_ID.test(text);

/**
 * Chrome's id is the first 32 hex digits of a SHA-256, written with a to p.
 * What is hashed is the manifest's public "key" when it has one, otherwise the
 * full path of the folder the extension was loaded from.
 */
export function idFromHash(sha256Hex: string): string {
  return sha256Hex.slice(0, 32).toLowerCase().replace(/[0-9a-f]/g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));
}

// --------------------------------------------------- where browsers look

export interface HostPlace {
  browser: string;
  /** The browser's own data folder: it exists once that browser has been used. */
  data: string;
  /** The host manifest to write. */
  file: string;
}

const BROWSERS: { browser: string; darwin: string; linux: string; win32: string }[] = [
  { browser: 'Google Chrome', darwin: 'Google/Chrome', linux: 'google-chrome', win32: 'Google\\Chrome' },
  { browser: 'Chrome for Testing', darwin: 'Google/ChromeForTesting', linux: 'google-chrome-for-testing', win32: 'Google\\Chrome for Testing' },
  { browser: 'Chromium', darwin: 'Chromium', linux: 'chromium', win32: 'Chromium' },
  { browser: 'Microsoft Edge', darwin: 'Microsoft Edge', linux: 'microsoft-edge', win32: 'Microsoft\\Edge' },
  { browser: 'Brave', darwin: 'BraveSoftware/Brave-Browser', linux: 'BraveSoftware/Brave-Browser', win32: 'BraveSoftware\\Brave-Browser' },
];

const placeIn = (browser: string, data: string): HostPlace => ({ browser, data, file: `${data}/NativeMessagingHosts/${HOST_FILE}` });

/** A browser started with its own --user-data-dir looks inside that folder instead. */
export const profilePlace = (folder: string): HostPlace => placeIn('Browser profile', folder.replace(/\/+$/, ''));

/** Empty on a system where this does not write files (Windows uses the registry). */
export function hostPlaces(platform: string, home: string): HostPlace[] {
  if (platform === 'darwin') return BROWSERS.map((b) => placeIn(b.browser, `${home}/Library/Application Support/${b.darwin}`));
  if (platform === 'linux') return BROWSERS.map((b) => placeIn(b.browser, `${home}/.config/${b.linux}`));
  return [];
}

/** The commands a person on Windows would run themselves; nothing here runs them. */
export const windowsSteps = (manifestFile: string): string[] =>
  BROWSERS.filter((b) => b.browser === 'Google Chrome' || b.browser === 'Microsoft Edge').map(
    (b) => `REG ADD "HKCU\\Software\\${b.win32}\\NativeMessagingHosts\\${HOST_NAME}" /ve /t REG_SZ /d "${manifestFile}" /f`
  );

/** The manifest: one program, and one extension that may start it. */
export function hostManifest(launcher: string, extensionId: string): string {
  if (!isExtensionId(extensionId)) throw new Error(`Not an extension id: ${extensionId}`);
  return `${JSON.stringify(
    {
      name: HOST_NAME,
      description: 'Starts the OpenAgent connector on this computer',
      path: launcher,
      type: 'stdio',
      allowed_origins: [`chrome-extension://${extensionId}/`],
    },
    null,
    2
  )}\n`;
}

// ---------------------------------------------------------- the launcher

/** Settings of the connector that are kept from the terminal the install ran in. Never keys or tokens. */
export const KEPT_ENV = [
  'OPENAGENT_CLAUDE', 'OPENAGENT_FAST_MODEL', 'OPENAGENT_EFFORT', 'OPENAGENT_KEEP_SETTINGS', 'OPENAGENT_NO_RELOAD', 'OPENAGENT_IDLE_MINUTES',
];

const shellQuote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/**
 * Chrome started from the dock has almost no PATH, so the terminal's is written
 * down here, as are node's full path and the home folder, where agent apps look
 * for the running connector. What Chrome passes on the command line is dropped
 * on purpose.
 */
export function launcherScript(input: { node: string; script: string; home: string; pathEnv: string; port: number; env: Record<string, string | undefined> }): string {
  const lines = [`HOME=${shellQuote(input.home)}`, `PATH=${shellQuote(input.pathEnv)}`, `OPENAGENT_PORT=${shellQuote(String(input.port))}`];
  for (const name of KEPT_ENV) {
    const value = input.env[name];
    if (value) lines.push(`${name}=${shellQuote(value)}`);
  }
  return `#!/bin/sh
# Written by "npm run install-host" in the open-agents folder. Chrome runs this
# to start the OpenAgent connector. "npm run uninstall-host" removes it.
${lines.map((line) => `export ${line}`).join('\n')}
exec ${shellQuote(input.node)} ${shellQuote(input.script)}
`;
}

// ------------------------------------------------ what Chrome may ask for

export const VERBS = ['status', 'start', 'stop', 'version', 'log'] as const;
export type Verb = (typeof VERBS)[number];

/** One of the fixed words, or null. Nothing else in a message is ever read. */
export function verbOf(message: unknown): Verb | null {
  if (typeof message !== 'object' || message === null || Array.isArray(message)) return null;
  const verb = (message as { verb?: unknown }).verb;
  return VERBS.find((known) => known === verb) ?? null;
}

/** Messages on stdio: a length in four bytes (little-endian on every machine Chrome runs on), then JSON in UTF-8. */
export const MAX_FROM_CHROME = 64 * 1024; // ours are a few dozen bytes; anything big is not from our extension

export function frame(message: unknown): Uint8Array {
  const body = new TextEncoder().encode(JSON.stringify(message));
  const out = new Uint8Array(4 + body.length);
  new DataView(out.buffer).setUint32(0, body.length, true);
  out.set(body, 4);
  return out;
}

/** Collects bytes as they arrive and returns each whole message. Throws on a length or JSON it cannot trust. */
export function createUnframer(maxBytes = MAX_FROM_CHROME) {
  let held = new Uint8Array(0);
  return (chunk: Uint8Array): unknown[] => {
    const joined = new Uint8Array(held.length + chunk.length);
    joined.set(held);
    joined.set(chunk, held.length);
    held = joined;
    const messages: unknown[] = [];
    while (held.length >= 4) {
      const size = new DataView(held.buffer, held.byteOffset, 4).getUint32(0, true);
      if (size > maxBytes) throw new Error(`Message of ${size} bytes refused`);
      if (held.length < 4 + size) break;
      messages.push(JSON.parse(new TextDecoder().decode(held.subarray(4, 4 + size))));
      held = held.slice(4 + size);
    }
    return messages;
  };
}

/** The last lines of a log, short enough to show in Settings. */
export const logTail = (text: string, lines = 20, width = 300): string[] =>
  text.split('\n').map((line) => line.trimEnd()).filter(Boolean).slice(-lines).map((line) => line.slice(0, width));

// ------------------------------------------------------- how long it lives

export const IDLE_MINUTES = 10;
/** How often a tool server started by an agent app says it is still there. */
export const HERE_MS = 60_000;

/**
 * A connector Chrome started has no window to close, so it ends by itself: once
 * no browser has asked for work, no agent app has had a tool server open, and
 * no agent has been working, all for `idleMs`. One started any other way stays
 * until the person stops it.
 */
export function createLifetime(options: { startedBy: string; idleMs: number; now: number; tickMs: number }) {
  let lastUsed = options.now;
  let lastTick = options.now;
  return {
    /** A browser asked for work, or an agent app's tool server spoke. */
    used(now: number): void {
      lastUsed = now;
    },
    /** Called every `tickMs`; true when it is time to end. */
    over(now: number, working: boolean): boolean {
      // The computer was asleep: nobody could have called, so start counting again.
      const slept = now - lastTick > options.tickMs * 3;
      lastTick = now;
      if (working || slept) lastUsed = now;
      return options.startedBy === 'chrome' && now - lastUsed >= options.idleMs;
    },
  };
}
