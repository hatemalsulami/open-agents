// Start without a terminal: what is written on disk, what Chrome may say, and how long the connector lives.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  createLifetime, createUnframer, frame, HOST_NAME, hostManifest, hostPlaces, idFromHash, isExtensionId, launcherScript, logTail, profilePlace, verbOf, VERBS, windowsSteps,
} from '../dist/connector/index.js';
import { whyClosed } from '../background/native-host.js';
import { hostView, installCommand } from '../panel/native-host.js';
import { stringsFor } from '../ui/i18n.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ID = 'abcdefghijklmnopabcdefghijklmnop';
const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), name));

test('host manifest: one program, one extension, nothing wider', () => {
  const manifest = JSON.parse(hostManifest('/Users/a b/.openagent/native-host.sh', ID));
  assert.deepEqual(manifest, {
    name: HOST_NAME,
    description: 'Starts the OpenAgent connector on this computer',
    path: '/Users/a b/.openagent/native-host.sh',
    type: 'stdio',
    allowed_origins: [`chrome-extension://${ID}/`],
  });
  assert.match(HOST_NAME, /^[a-z0-9_]+(\.[a-z0-9_]+)*$/);
  for (const bad of ['*', '', `${ID}a`, 'ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP', 'abcdefghijklmnopabcdefghijklmnoz', `${ID}/","chrome-extension://*`]) {
    assert.throws(() => hostManifest('/x', bad), undefined, bad);
  }
});

test('host manifest: where each browser looks, per platform', () => {
  const mac = Object.fromEntries(hostPlaces('darwin', '/Users/me').map((p) => [p.browser, p.file]));
  const base = '/Users/me/Library/Application Support';
  assert.deepEqual(mac, {
    'Google Chrome': `${base}/Google/Chrome/NativeMessagingHosts/com.openagent.connector.json`,
    'Chrome for Testing': `${base}/Google/ChromeForTesting/NativeMessagingHosts/com.openagent.connector.json`,
    Chromium: `${base}/Chromium/NativeMessagingHosts/com.openagent.connector.json`,
    'Microsoft Edge': `${base}/Microsoft Edge/NativeMessagingHosts/com.openagent.connector.json`,
    Brave: `${base}/BraveSoftware/Brave-Browser/NativeMessagingHosts/com.openagent.connector.json`,
  });
  const linux = hostPlaces('linux', '/home/me').map((p) => p.data);
  assert.deepEqual(linux, ['google-chrome', 'google-chrome-for-testing', 'chromium', 'microsoft-edge', 'BraveSoftware/Brave-Browser'].map((d) => `/home/me/.config/${d}`));
  assert.deepEqual(hostPlaces('win32', 'C:\\Users\\me'), []);
  assert.equal(windowsSteps('C:\\h.json')[0], 'REG ADD "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.openagent.connector" /ve /t REG_SZ /d "C:\\h.json" /f');
  assert.equal(profilePlace('/p/test/').file, '/p/test/NativeMessagingHosts/com.openagent.connector.json');
});

test('extension id: a hash written with a to p', () => {
  assert.equal(idFromHash(`0123456789abcdef0123456789abcdef${'f'.repeat(32)}`), ID);
  assert.ok(isExtensionId(ID));
  assert.ok(!isExtensionId(undefined));
});

test('launcher: quoted for the shell, settings kept, keys left out', () => {
  const folder = temp("oa it's $HOME `x` ");
  const probe = path.join(folder, 'probe.mjs');
  fs.writeFileSync(probe, 'console.log(JSON.stringify([process.env.HOME, process.env.PATH, process.env.OPENAGENT_PORT, process.env.OPENAGENT_CLAUDE, process.argv.length]))');
  const text = launcherScript({ node: process.execPath, script: probe, home: '/h', pathEnv: "/a b:/it's:$(touch nope)", port: 9001, env: { OPENAGENT_CLAUDE: '/c "d"', ANTHROPIC_API_KEY: 'secret', OPENAGENT_RUN: 'r' } });
  assert.ok(!/secret|OPENAGENT_RUN/.test(text));
  const file = path.join(folder, 'l.sh');
  fs.writeFileSync(file, text, { mode: 0o700 });
  const said = JSON.parse(execFileSync(file, ['chrome-extension://x/', '--eval=1'], { encoding: 'utf8' }));
  assert.deepEqual(said, ['/h', "/a b:/it's:$(touch nope)", '9001', '/c "d"', 2]); // what Chrome puts on the command line is dropped
});

test('framing: length in four bytes, any split, several at once, Arabic', () => {
  const messages = [{ verb: 'status' }, { text: 'شغّال' }, { n: 1 }];
  const bytes = Buffer.concat(messages.map((m) => Buffer.from(frame(m))));
  assert.equal(bytes.readUInt32LE(0), Buffer.byteLength(JSON.stringify(messages[0])));
  assert.deepEqual(createUnframer()(bytes), messages);
  const slow = createUnframer();
  assert.deepEqual([...bytes].flatMap((b) => slow(Uint8Array.of(b))), messages);
  assert.throws(() => createUnframer()(Uint8Array.of(255, 255, 255, 127)), /refused/);
  assert.throws(() => createUnframer()(Buffer.concat([Buffer.from([2, 0, 0, 0]), Buffer.from('no')])));
});

test('verbs: the fixed words and nothing else', () => {
  assert.deepEqual(VERBS, ['status', 'start', 'stop', 'version', 'log']);
  for (const verb of VERBS) assert.equal(verbOf({ verb, cmd: 'rm -rf /' }), verb);
  for (const bad of [null, 'start', ['start'], {}, { verb: 'exec' }, { verb: 'START' }, { verb: ['start'] }, { verb: '__proto__' }, { verb: 'constructor' }, { command: 'start' }]) assert.equal(verbOf(bad), null);
});

test('lifetime: ends after the idle time, only when Chrome started it', () => {
  const at = (startedBy) => createLifetime({ startedBy, idleMs: 60000, now: 0, tickMs: 15000 });
  const run = (life, from, to, working = false) => {
    for (let now = from; now <= to; now += 15000) if (life.over(now, working)) return now;
    return null;
  };
  assert.equal(run(at('chrome'), 15000, 600000), 60000);
  assert.equal(run(at('terminal'), 15000, 6000000), null);

  const used = at('chrome'); // a poll, or an agent app's tool server saying it is there
  assert.equal(run(used, 15000, 45000), null);
  used.used(50000);
  assert.equal(run(used, 60000, 600000), 120000);

  const working = at('chrome'); // an agent still at work counts as use
  assert.equal(run(working, 15000, 600000, true), null);
  assert.equal(run(working, 615000, 900000), 660000);

  const slept = at('chrome'); // a lid closed for the night is not ten idle minutes
  assert.equal(slept.over(15000, false), false);
  assert.equal(slept.over(8 * 3600000, false), false);
});

test('log tail: the last lines, cut to size', () => {
  assert.deepEqual(logTail('a\n\nb\nc\n', 2), ['b', 'c']);
  assert.equal(logTail('x'.repeat(999))[0].length, 300);
});

test('Settings: each state has its line, its buttons, and words in both languages', () => {
  const see = (host, connected) => hostView({ host, connected });
  assert.deepEqual([see({ state: 'running', startedBy: 'chrome' }).line, see({ state: 'running', startedBy: 'chrome' }).stop], ['host.by.chrome', true]);
  assert.deepEqual([see({ state: 'running', startedBy: 'terminal' }).line, see({ state: 'running', startedBy: 'terminal' }).stop], ['host.by.terminal', false]);
  assert.deepEqual([see({ state: 'missing' }).line, see({ state: 'missing' }).install, see({ state: 'missing' }).start], ['host.missing', true, false]);
  assert.equal(see({ state: 'missing' }, true).line, 'host.byOther');
  assert.equal(see({ state: 'stopped' }).start, true);
  const failed = see({ state: 'failed', reason: 'ended', detail: 'exit code 1', lines: ['boom'] });
  assert.deepEqual([failed.why, failed.lines, failed.install, failed.start], ['host.why.ended', ['boom'], false, true]);
  assert.equal(see({ state: 'failed', reason: 'new thing' }).why, 'host.why.unknown');
  assert.equal(see(undefined).line, 'host.checking');
  const source = fs.readFileSync(path.join(ROOT, 'ui/i18n.js'), 'utf8');
  const keys = [...new Set([...source.matchAll(/^ {4}'(host\.[^']+)'/gm)].map((m) => m[1]))];
  const [en, ar] = ['en', 'ar'].map((language) => stringsFor(language, keys).strings);
  assert.ok(keys.length > 15);
  for (const key of keys) assert.ok(/[\u0600-\u06ff]/.test(ar[key]) && en[key] !== ar[key], key);
});

test('Settings: the command to copy names this extension, and the folder once known', () => {
  assert.equal(installCommand(ID), `npm run install-host -- --id ${ID}`);
  assert.equal(installCommand(ID, '/Users/a $b/open-agents/connector/server.mjs'), `cd "/Users/a \\$b/open-agents" && npm run install-host -- --id ${ID}`);
});

test('why Chrome closed the line', () => {
  assert.equal(whyClosed('Specified native messaging host not found.'), 'missing');
  assert.equal(whyClosed('Access to the specified native messaging host is forbidden.'), 'forbidden');
  assert.equal(whyClosed('Native host has exited.'), 'quit');
  assert.equal(whyClosed('Failed to start native messaging host.'), 'quit');
  assert.equal(whyClosed(''), 'unknown');
});

test('install and uninstall: only browsers that are there, every file named, all of it removed', { skip: process.platform !== 'linux' }, () => {
  const home = temp('oa-nh-');
  const run = (...args) => execFileSync(process.execPath, [path.join(ROOT, 'connector/install-host.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, OPENAGENT_PORT: '9' } });
  fs.mkdirSync(path.join(home, '.config/chromium'), { recursive: true });
  fs.mkdirSync(path.join(home, '.openagent/test-chrome'), { recursive: true });
  const said = run();
  const files = ['.openagent/native-host.sh', '.config/chromium/NativeMessagingHosts/com.openagent.connector.json', '.openagent/test-chrome/NativeMessagingHosts/com.openagent.connector.json'].map((f) => path.join(home, f));
  for (const file of files) assert.ok(said.includes(`Wrote ${file}`) && fs.existsSync(file), file);
  assert.ok(!fs.existsSync(path.join(home, '.config/google-chrome')));
  const id = idFromHash(createHash('sha256').update(fs.realpathSync(ROOT)).digest('hex'));
  assert.deepEqual(JSON.parse(fs.readFileSync(files[1])).allowed_origins, [`chrome-extension://${id}/`]);
  assert.equal(fs.statSync(files[0]).mode & 0o777, 0o700);
  run('--id', ID);
  assert.deepEqual(JSON.parse(fs.readFileSync(files[1])).allowed_origins, [`chrome-extension://${ID}/`]);
  assert.throws(() => execFileSync(process.execPath, [path.join(ROOT, 'connector/install-host.mjs'), '--id', '*'], { env: { ...process.env, HOME: home }, stdio: 'pipe' }));
  const gone = run('--uninstall');
  for (const file of files) assert.ok(gone.includes(`Removed ${file}`) && !fs.existsSync(file), file);
  assert.match(run('--uninstall'), /Nothing to remove/);
});

test('launcher program: refuses unknown words, says what is there, leaves when the line closes', async () => {
  const child = spawn(process.execPath, [path.join(ROOT, 'connector/native-host.mjs')], { env: { ...process.env, HOME: temp('oa-nh-'), OPENAGENT_PORT: '9' }, stdio: ['pipe', 'pipe', 'inherit'] });
  const read = createUnframer();
  const got = [];
  child.stdout.on('data', (chunk) => got.push(...read(chunk)));
  for (const message of [{ verb: 'exec', cmd: 'touch /tmp/no' }, { verb: 'status' }, { verb: 'version' }, { verb: 'log' }]) child.stdin.write(frame(message));
  child.stdin.end();
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 0);
  assert.deepEqual(got[0], { ok: false, reason: 'unknown-verb' });
  assert.deepEqual(got[1], { verb: 'status', ok: true, running: false, startedBy: 'none', port: 9 });
  assert.equal(got[2].node, process.version);
  assert.deepEqual(got[3], { verb: 'log', ok: true, lines: [] });
});
