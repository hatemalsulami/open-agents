#!/usr/bin/env node
// npm run install-host      lets Chrome start the OpenAgent connector itself
// npm run uninstall-host    undoes it
//
//   -- --id <extension id>   the id OpenAgent shows in Settings. Only needed when
//                            the extension was loaded from another folder.
//   -- --profile <folder>    also for a browser started with its own
//                            --user-data-dir (such as a test Chrome).
//
// Writes one launcher in ~/.openagent and one small file per browser found.
// Nothing outside your home folder, nothing that needs an administrator.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOST_FILE, hostManifest, hostPlaces, idFromHash, isExtensionId, launcherScript, profilePlace, windowsSteps } from '../dist/connector/native-host.js';
import { stop } from './native-host.mjs';

const say = (text = '') => process.stdout.write(`${text}\n`);
const fail = (text) => {
  process.stderr.write(`${text}\n`);
  process.exit(1);
};

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = fs.realpathSync.native(path.dirname(HERE)); // the folder as Chrome names it, links resolved
const HOME = os.homedir();
const STATE_DIR = path.join(HOME, '.openagent');
const LAUNCHER = path.join(STATE_DIR, 'native-host.sh');
const TEST_CHROME = path.join(STATE_DIR, 'test-chrome');

const args = process.argv.slice(2);
let removing = false;
let givenId = null;
const profiles = [];
for (let i = 0; i < args.length; i++) {
  const [name, joined] = args[i].split(/=(.*)/s);
  const value = () => joined ?? args[++i] ?? fail(`${name} needs a value.`);
  if (name === '--uninstall') removing = true;
  else if (name === '--id') givenId = value();
  else if (name === '--profile') profiles.push(path.resolve(value()));
  else fail(`Unknown option ${name}. Known: --id <extension id>, --profile <folder>`);
}
if (givenId !== null && !isExtensionId(givenId)) fail(`"${givenId}" is not an extension id: 32 letters from a to p, as shown in OpenAgent's Settings.`);

const exists = (file) => fs.existsSync(file);
for (const folder of profiles) if (!removing && !exists(folder)) fail(`No such folder: ${folder}`);
if (!profiles.includes(TEST_CHROME) && exists(TEST_CHROME)) profiles.push(TEST_CHROME);

/** This copy's id: from the manifest's public key when it has one, else from the folder it is loaded from. */
function ownId() {
  const { key } = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const [bytes, how] = key
    ? [Buffer.from(key, 'base64'), 'from the key in manifest.json']
    : [Buffer.from(ROOT, process.platform === 'win32' ? 'utf16le' : 'utf8'), `for the extension loaded from ${ROOT}`];
  return [idFromHash(createHash('sha256').update(bytes).digest('hex')), how];
}
const [id, how] = givenId ? [givenId, 'as given'] : ownId();

if (process.platform === 'win32') {
  const file = path.join(STATE_DIR, HOST_FILE);
  say('On Windows nothing is written: Chrome finds these files through the registry, and this has not been tried there.');
  say(`1. Save a launcher (.bat) that runs: "${process.execPath}" "${path.join(HERE, 'native-host.mjs')}"`);
  say(`2. Save this as ${file}, with "path" naming that launcher:`);
  say(hostManifest(path.join(STATE_DIR, 'native-host.bat'), id));
  say('3. Run the line for your browser:');
  for (const line of windowsSteps(file)) say(`   ${line}`);
  process.exit(1);
}

const places = hostPlaces(process.platform, HOME);
if (!places.length) fail(`This system (${process.platform}) is not known here. Use: npm run connector`);

if (removing) {
  // Everywhere it could have been written, not only where a browser is found now.
  const files = [...places, ...profiles.map(profilePlace)].map((place) => place.file).concat(LAUNCHER).filter(exists);
  const stopped = await stop().catch(() => null);
  for (const file of files) {
    fs.rmSync(file);
    say(`Removed ${file}`);
  }
  if (!files.length) say('Nothing to remove: Chrome was not set up to start the connector.');
  if (stopped?.startedBy === 'none' && files.length) say('No connector started by Chrome is running now.');
  process.exit(0);
}

const found = places.filter((place) => exists(place.data));
const targets = [...(found.length || profiles.length ? found : places.slice(0, 1)), ...profiles.map(profilePlace)];
const write = (file, content, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, { mode });
  fs.chmodSync(file, mode); // also when the file was already there
};
write(
  LAUNCHER,
  launcherScript({
    node: process.execPath,
    script: path.join(HERE, 'native-host.mjs'),
    home: HOME,
    pathEnv: process.env.PATH || '',
    port: Number(process.env.OPENAGENT_PORT) || 8791,
    env: process.env,
  }),
  0o700
);
say(`Wrote ${LAUNCHER}`);
for (const place of targets) {
  write(place.file, hostManifest(LAUNCHER, id), 0o644);
  say(`Wrote ${place.file}   (${place.browser})`);
}
say();
say(`Only this extension may use it: ${id} (${how})`);
say('Chrome now starts the connector itself, within half a minute if OpenAgent is on. No restart is needed.');
say(`Its messages go to ${path.join(STATE_DIR, 'connector.log')}. To undo: npm run uninstall-host`);
say('Run this again if you move this folder or change your Node version.');
