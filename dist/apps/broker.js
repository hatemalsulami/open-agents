// The only door between an app and the browser. An app asks; the broker
// answers only what the app's manifest allows:
//   - read the adapters it declared, and nothing else
//   - open, show beside itself, or load as an image only addresses that an
//     adapter returned to it
//   - show a live piece of a page, only on the sites of those adapters
//   - keep its own small private storage
// The app has no network of its own, so data it reads cannot leave through it.
import { PLAYER_LIMIT, PLAYER_REFUSED, playerAddress, readPlayerBox } from './players.js';
import { PIECE_LIMIT, readPieceAsk } from './pieces.js';
import { pictureName, pictureSide, roomFor, PICTURE_LIMITS } from './pictures.js';
import { readTriageRequest, triage } from './triage.js';
import { brief, group, readInsightRequest } from './insight.js';
const STORAGE_BYTES = 200_000;
const HTTP = /^https?:\/\//i;
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
function text(params, key) {
    const value = isRecord(params) ? params[key] : undefined;
    if (typeof value !== 'string' || !value)
        throw new Error(`"${key}" is required.`);
    return value;
}
export function createBroker(app, deps) {
    const allowed = new Set(app.permissions.adapters);
    const seen = new Set();
    const dataKey = `apps.data.${app.id}`;
    const remember = (reading) => {
        for (const item of reading.items) {
            for (const value of Object.values(item))
                if (HTTP.test(value))
                    seen.add(value);
        }
        return reading;
    };
    const adapterId = (params) => {
        const id = text(params, 'id');
        if (!allowed.has(id))
            throw new Error(`This app has no permission to read "${id}".`);
        return id;
    };
    const knownUrl = (params) => {
        const url = text(params, 'url');
        if (!seen.has(url))
            throw new Error('Apps can only use addresses that one of their adapters returned.');
        return url;
    };
    const jobs = new Set(app.permissions.jobs ?? []);
    const jobId = (params) => {
        const id = text(params, 'id');
        if (!jobs.has(id))
            throw new Error(`This app has no permission to run the job "${id}".`);
        return id;
    };
    let acting = false;
    /** The players on screen, oldest first. */
    const players = [];
    let nextPlayer = 0;
    /** The pieces on screen, oldest first. */
    const pieces = [];
    let nextPiece = 0;
    let choosing = false;
    const readData = async () => (await deps.store.get(dataKey)) ?? {};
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
                    if (!found)
                        throw new Error(PLAYER_REFUSED);
                    const box = readPlayerBox(isRecord(params) ? params.box : undefined);
                    // A newer player takes the place of the oldest; the app is told, so it can show its picture again.
                    while (players.length >= PLAYER_LIMIT)
                        await deps.closePlayer(players.shift(), 'replaced');
                    const id = `p${++nextPlayer}`;
                    players.push(id);
                    try {
                        await deps.showPlayer({ id, original, box, ...found });
                    }
                    catch (error) {
                        players.splice(players.indexOf(id), 1);
                        throw error;
                    }
                    return { id, site: found.site };
                }
                case 'player.close': {
                    const at = players.indexOf(text(params, 'id'));
                    if (at < 0)
                        return false;
                    await deps.closePlayer(players.splice(at, 1)[0], 'closed');
                    return true;
                }
                case 'piece': {
                    const sites = await deps.adapterSites([...allowed]);
                    const ask = readPieceAsk(params, sites);
                    while (pieces.length >= PIECE_LIMIT)
                        await deps.closePiece(pieces.shift(), 'replaced');
                    const id = `s${++nextPiece}`;
                    pieces.push(id);
                    try {
                        await deps.showPiece({ id, sites, ...ask });
                    }
                    catch (error) {
                        pieces.splice(pieces.indexOf(id), 1);
                        throw error;
                    }
                    return { id };
                }
                case 'piece.close': {
                    const at = pieces.indexOf(text(params, 'id'));
                    if (at < 0)
                        return false;
                    await deps.closePiece(pieces.splice(at, 1)[0], 'closed');
                    return true;
                }
                case 'image':
                    return deps.fetchImage(knownUrl(params));
                case 'storage.get':
                    return (await readData())[text(params, 'key')] ?? null;
                case 'storage.set': {
                    const data = await readData();
                    data[text(params, 'key')] = isRecord(params) ? params.value ?? null : null;
                    if (JSON.stringify(data).length > STORAGE_BYTES)
                        throw new Error('This app\'s storage is full.');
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
                    if (choosing)
                        throw new Error('Another picture is still being chosen.');
                    choosing = true;
                    try {
                        const address = await deps.choosePicture(side);
                        if (!address)
                            return null;
                        if (!address.startsWith('data:image/'))
                            throw new Error('That file is not a picture.');
                        await deps.pictures.write(app.id, name, address);
                        return address;
                    }
                    finally {
                        choosing = false;
                    }
                }
                case 'pictures.get':
                    return deps.pictures.read(app.id, pictureName(isRecord(params) ? params.name : undefined));
                case 'pictures.remove':
                    return deps.pictures.remove(app.id, pictureName(isRecord(params) ? params.name : undefined));
                case 'model.sort': {
                    if (!app.permissions.model)
                        throw new Error('This app has no permission to ask the model. Add "model": true to its permissions.');
                    const { answers } = await triage(deps.store, app.id, readTriageRequest(params), deps.askModel);
                    return answers;
                }
                case 'model.brief': {
                    if (!app.permissions.model)
                        throw new Error('This app has no permission to ask the model. Add "model": true to its permissions.');
                    return (await brief(deps.store, app.id, readInsightRequest(params, 'ask'), deps.askModel)).brief;
                }
                case 'model.group': {
                    if (!app.permissions.model)
                        throw new Error('This app has no permission to ask the model. Add "model": true to its permissions.');
                    return (await group(deps.store, app.id, readInsightRequest(params, 'by'), deps.askModel)).groups;
                }
                case 'jobs.info': {
                    const card = await deps.jobCard(jobId(params));
                    if (!card)
                        throw new Error('That job is no longer saved.');
                    return card;
                }
                case 'jobs.run': {
                    // The lock: nothing is done on a site from an app until the person
                    // has seen the job and the exact values, and said yes, every time.
                    const id = jobId(params);
                    const card = await deps.jobCard(id);
                    if (!card)
                        return { ok: false, text: 'That job is no longer saved.' };
                    // A job nobody ever did, and whose elements were never found on the site, presses nothing.
                    if (card.unchecked)
                        return { ok: false, text: 'This action has not been checked on the site yet, so nothing was done. Ask the agent to check it.' };
                    const given = isRecord(params) && isRecord(params.values) ? params.values : {};
                    const values = {};
                    for (const input of card.inputs) {
                        const value = given[input.name];
                        if (typeof value !== 'string' || !value.trim())
                            return { ok: false, text: `The job needs "${input.name}".` };
                        values[input.name] = value.slice(0, 4000);
                    }
                    if (acting)
                        return { ok: false, text: 'Another action is still waiting for an answer.' };
                    acting = true;
                    try {
                        if (!(await deps.confirmJob(card, values)))
                            return { ok: false, text: 'The person said no.' };
                        return await deps.runJob(id, values);
                    }
                    finally {
                        acting = false;
                    }
                }
                default:
                    throw new Error(`Unknown request "${method}".`);
            }
        },
    };
}
