// The only door between an app and the browser. An app asks; the broker
// answers only what the app's manifest allows:
//   - read the adapters it declared, and nothing else
//   - open, show beside itself, or load as an image only addresses that an
//     adapter returned to it
//   - keep its own small private storage
// The app has no network of its own, so data it reads cannot leave through it.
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
    const readData = async () => (await deps.store.get(dataKey)) ?? {};
    return {
        async handle(method, params) {
            switch (method) {
                case 'app.info':
                    return { id: app.id, name: app.name, version: app.version, adapters: [...allowed], ...deps.language() };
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
                default:
                    throw new Error(`Unknown request "${method}".`);
            }
        },
    };
}
