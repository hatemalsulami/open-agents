// The only door between an app and the browser. An app asks; the broker
// answers only what the app's manifest allows:
//   - read the adapters it declared, and nothing else
//   - open, show beside itself, or load as an image only addresses that an
//     adapter returned to it
//   - show a live piece of a page, only on the sites of those adapters
//   - keep its own small private storage
// The app has no network of its own, so data it reads cannot leave through it.

import type { Item, KeyValueStore } from '../adapters/types.js';
import { PLAYER_LIMIT, PLAYER_REFUSED, playerAddress, readPlayerBox, type PlayerEnd, type PlayerRequest } from './players.js';
import { PIECE_LIMIT, readPieceAsk, type PieceRequest } from './pieces.js';
import { pictureName, pictureSide, roomFor, PICTURE_LIMITS, type PictureStore } from './pictures.js';
import { readTriageRequest, triage } from './triage.js';
import { brief, group, readInsightRequest } from './insight.js';
import type { AppManifest } from './types.js';

/** A saved job as the app and the person see it: its name and what it needs, never its steps. */
export interface JobCard {
  id: string;
  name: string;
  description: string;
  site: string;
  inputs: Array<{ name: string; description: string }>;
  /** True for a job written without doing it, until a dry run has found its elements. */
  unchecked?: boolean;
}

export interface JobOutcome {
  ok: boolean;
  /** What happened, in a sentence. "The person said no." when they did. */
  text: string;
}

export interface AdapterReading {
  ok: boolean;
  items: Item[];
  fetchedAt?: string;
  /**
   * Present when the latest run failed (items may still hold older results),
   * and with ok true when the site changed and what came back may be incomplete.
   */
  problem?: string;
}

export interface BrokerDeps {
  store: KeyValueStore;
  runAdapter(id: string): Promise<AdapterReading>;
  lastReading(id: string): Promise<AdapterReading>;
  openUrl(url: string): Promise<void>;
  /** Shows the real page at this address in a pane beside the app. The app cannot read the pane. */
  showView(url: string): Promise<void>;
  closeView(): Promise<void>;
  /** Draws a site's own player over a box of the app's page. The app cannot read it. */
  showPlayer(request: PlayerRequest): Promise<void>;
  /** Takes a player away and tells the app why. */
  closePlayer(id: string, reason: PlayerEnd): Promise<void>;
  /** The sites of these adapters, for the pieces an app may show. */
  adapterSites(ids: readonly string[]): Promise<string[]>;
  /** Draws a live part of a real page over a box of the app's page. The app cannot read it. */
  showPiece(request: PieceRequest): Promise<void>;
  /** Takes a piece away and tells the app why. */
  closePiece(id: string, reason: PlayerEnd): Promise<void>;
  /** Returns the image as a data: address. */
  fetchImage(url: string): Promise<string>;
  language: () => { lang: string; dir: 'ltr' | 'rtl' };
  /** One message to the person's own model, with no tools. Resolves to its text. */
  askModel(prompt: string): Promise<string>;
  jobCard(id: string): Promise<JobCard | undefined>;
  /** Shows the person the job and the exact values, and resolves to their answer. */
  confirmJob(job: JobCard, values: Record<string, string>): Promise<boolean>;
  runJob(id: string, values: Record<string, string>): Promise<JobOutcome>;
  /** Where the person's own pictures are kept, per app. */
  pictures: PictureStore;
  /**
   * Lets the person choose one picture, outside the app, and resolves to it
   * scaled down as a data: address; null when they chose nothing.
   */
  choosePicture(side: number): Promise<string | null>;
}

export interface Broker {
  handle(method: string, params: unknown): Promise<unknown>;
}

const STORAGE_BYTES = 200_000;
const HTTP = /^https?:\/\//i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function text(params: unknown, key: string): string {
  const value = isRecord(params) ? params[key] : undefined;
  if (typeof value !== 'string' || !value) throw new Error(`"${key}" is required.`);
  return value;
}

export function createBroker(app: AppManifest, deps: BrokerDeps): Broker {
  const allowed = new Set(app.permissions.adapters);
  const seen = new Set<string>();
  const dataKey = `apps.data.${app.id}`;

  const remember = (reading: AdapterReading): AdapterReading => {
    for (const item of reading.items) {
      for (const value of Object.values(item)) if (HTTP.test(value)) seen.add(value);
    }
    return reading;
  };

  const adapterId = (params: unknown): string => {
    const id = text(params, 'id');
    if (!allowed.has(id)) throw new Error(`This app has no permission to read "${id}".`);
    return id;
  };

  const knownUrl = (params: unknown): string => {
    const url = text(params, 'url');
    if (!seen.has(url)) throw new Error('Apps can only use addresses that one of their adapters returned.');
    return url;
  };

  const jobs = new Set(app.permissions.jobs ?? []);
  const jobId = (params: unknown): string => {
    const id = text(params, 'id');
    if (!jobs.has(id)) throw new Error(`This app has no permission to run the job "${id}".`);
    return id;
  };
  let acting = false;
  /** The players on screen, oldest first. */
  const players: string[] = [];
  let nextPlayer = 0;
  /** The pieces on screen, oldest first. */
  const pieces: string[] = [];
  let nextPiece = 0;
  let choosing = false;

  const readData = async (): Promise<Record<string, unknown>> =>
    (await deps.store.get<Record<string, unknown>>(dataKey)) ?? {};

  return {
    async handle(method, params) {
      switch (method) {
        case 'app.info':
          return {
            id: app.id,
            name: app.name,
            version: app.version,
            adapters: [...allowed],
            model: app.permissions.model === true,
            jobs: [...jobs],
            ...deps.language(),
          };
        case 'adapters.run':
          return remember(await deps.runAdapter(adapterId(params)));
        case 'adapters.last':
          return remember(await deps.lastReading(adapterId(params)));
        case 'open':
          await deps.openUrl(knownUrl(params));
          return true;
        case 'view':
          await deps.showView(knownUrl(params));
          return true;
        case 'view.close':
          await deps.closeView();
          return true;
        case 'player': {
          const original = knownUrl(params);
          const found = playerAddress(original);
          if (!found) throw new Error(PLAYER_REFUSED);
          const box = readPlayerBox(isRecord(params) ? params.box : undefined);
          // A newer player takes the place of the oldest; the app is told, so it can show its picture again.
          while (players.length >= PLAYER_LIMIT) await deps.closePlayer(players.shift()!, 'replaced');
          const id = `p${++nextPlayer}`;
          players.push(id);
          try {
            await deps.showPlayer({ id, original, box, ...found });
          } catch (error) {
            players.splice(players.indexOf(id), 1);
            throw error;
          }
          return { id, site: found.site };
        }
        case 'player.close': {
          const at = players.indexOf(text(params, 'id'));
          if (at < 0) return false;
          await deps.closePlayer(players.splice(at, 1)[0]!, 'closed');
          return true;
        }
        case 'piece': {
          const sites = await deps.adapterSites([...allowed]);
          const ask = readPieceAsk(params, sites);
          while (pieces.length >= PIECE_LIMIT) await deps.closePiece(pieces.shift()!, 'replaced');
          const id = `s${++nextPiece}`;
          pieces.push(id);
          try {
            await deps.showPiece({ id, sites, ...ask });
          } catch (error) {
            pieces.splice(pieces.indexOf(id), 1);
            throw error;
          }
          return { id };
        }
        case 'piece.close': {
          const at = pieces.indexOf(text(params, 'id'));
          if (at < 0) return false;
          await deps.closePiece(pieces.splice(at, 1)[0]!, 'closed');
          return true;
        }
        case 'image':
          return deps.fetchImage(knownUrl(params));
        case 'storage.get':
          return (await readData())[text(params, 'key')] ?? null;
        case 'storage.set': {
          const data = await readData();
          data[text(params, 'key')] = isRecord(params) ? params.value ?? null : null;
          if (JSON.stringify(data).length > STORAGE_BYTES) throw new Error('This app\'s storage is full.');
          await deps.store.set(dataKey, data);
          return true;
        }
        // The person's own pictures: chosen by them, kept for this app alone.
        case 'pictures.pick': {
          const name = pictureName(isRecord(params) ? params.name : undefined);
          const side = pictureSide(isRecord(params) ? params.maxSize : undefined);
          if (!roomFor(await deps.pictures.names(app.id), name)) {
            throw new Error(`An app keeps at most ${PICTURE_LIMITS.perApp} pictures. Remove one first with oa.removeImage(name).`);
          }
          if (choosing) throw new Error('Another picture is still being chosen.');
          choosing = true;
          try {
            const address = await deps.choosePicture(side);
            if (!address) return null;
            if (!address.startsWith('data:image/')) throw new Error('That file is not a picture.');
            await deps.pictures.write(app.id, name, address);
            return address;
          } finally {
            choosing = false;
          }
        }
        case 'pictures.get':
          return deps.pictures.read(app.id, pictureName(isRecord(params) ? params.name : undefined));
        case 'pictures.remove':
          return deps.pictures.remove(app.id, pictureName(isRecord(params) ? params.name : undefined));
        case 'model.sort': {
          if (!app.permissions.model) throw new Error('This app has no permission to ask the model. Add "model": true to its permissions.');
          const { answers } = await triage(deps.store, app.id, readTriageRequest(params), deps.askModel);
          return answers;
        }
        case 'model.brief': {
          if (!app.permissions.model) throw new Error('This app has no permission to ask the model. Add "model": true to its permissions.');
          return (await brief(deps.store, app.id, readInsightRequest(params, 'ask'), deps.askModel)).brief;
        }
        case 'model.group': {
          if (!app.permissions.model) throw new Error('This app has no permission to ask the model. Add "model": true to its permissions.');
          return (await group(deps.store, app.id, readInsightRequest(params, 'by'), deps.askModel)).groups;
        }
        case 'jobs.info': {
          const card = await deps.jobCard(jobId(params));
          if (!card) throw new Error('That job is no longer saved.');
          return card;
        }
        case 'jobs.run': {
          // The lock: nothing is done on a site from an app until the person
          // has seen the job and the exact values, and said yes, every time.
          const id = jobId(params);
          const card = await deps.jobCard(id);
          if (!card) return { ok: false, text: 'That job is no longer saved.' } satisfies JobOutcome;
          // A job nobody ever did, and whose elements were never found on the site, presses nothing.
          if (card.unchecked) return { ok: false, text: 'This action has not been checked on the site yet, so nothing was done. Ask the agent to check it.' } satisfies JobOutcome;
          const given = isRecord(params) && isRecord(params.values) ? params.values : {};
          const values: Record<string, string> = {};
          for (const input of card.inputs) {
            const value = given[input.name];
            if (typeof value !== 'string' || !value.trim()) return { ok: false, text: `The job needs "${input.name}".` } satisfies JobOutcome;
            values[input.name] = value.slice(0, 4000);
          }
          if (acting) return { ok: false, text: 'Another action is still waiting for an answer.' } satisfies JobOutcome;
          acting = true;
          try {
            if (!(await deps.confirmJob(card, values))) return { ok: false, text: 'The person said no.' } satisfies JobOutcome;
            return await deps.runJob(id, values);
          } finally {
            acting = false;
          }
        }
        default:
          throw new Error(`Unknown request "${method}".`);
      }
    },
  };
}
