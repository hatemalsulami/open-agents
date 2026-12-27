// A person's own pictures in an app (a background, a logo): the rules, and
// where they are kept. A picture is chosen by the person in the host page,
// scaled down there, and kept per app under a name the app gives. It lives in
// IndexedDB, apart from the app's record, and never travels in an app's file.

export const PICTURE_LIMITS = {
  /** Pictures one app may keep. */
  perApp: 8,
  /** A file larger than this is refused before it is read. */
  fileBytes: 15_000_000,
  /** The longest side after scaling, unless the app asks for another. */
  defaultSide: 1920,
  minSide: 64,
  maxSide: 4096,
} as const;

const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

/** The name an app keeps a picture under: letters, digits, - and _, so it can never be mistaken for an address. */
export function pictureName(value: unknown): string {
  if (typeof value !== 'string' || !NAME.test(value)) {
    throw new Error('A picture needs a short name: letters, digits, "-" or "_", 40 at most (for example "background").');
  }
  return value.toLowerCase();
}

/** The longest side to scale to, from what the app asked for. */
export function pictureSide(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return PICTURE_LIMITS.defaultSide;
  return Math.min(PICTURE_LIMITS.maxSide, Math.max(PICTURE_LIMITS.minSide, Math.round(value)));
}

/** The size a picture is drawn at so that its longest side is at most `side`. Never scaled up. */
export function fitWithin(width: number, height: number, side: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (!(longest > side)) return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  const scale = side / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Why a chosen file is refused, judged from its kind and size alone, before it is read. Null when it may be read. */
export function refuseFile(file: { type: string; size: number }): 'not-image' | 'too-large' | null {
  if (!/^image\//i.test(file.type)) return 'not-image';
  if (file.size > PICTURE_LIMITS.fileBytes) return 'too-large';
  return null;
}

/** Whether an app may keep one more picture under this name. Writing over a kept name is always allowed. */
export const roomFor = (names: string[], name: string): boolean =>
  names.includes(name) || names.length < PICTURE_LIMITS.perApp;

/** Kept pictures, as data: addresses, per app. */
export interface PictureStore {
  names(app: string): Promise<string[]>;
  read(app: string, name: string): Promise<string | null>;
  write(app: string, name: string, address: string): Promise<void>;
  remove(app: string, name: string): Promise<boolean>;
  clear(app: string): Promise<void>;
}

/** Pictures kept in memory, for tests. */
export function createMemoryPictureStore(): PictureStore {
  const kept = new Map<string, Map<string, string>>();
  const of = (app: string): Map<string, string> => kept.get(app) ?? kept.set(app, new Map()).get(app)!;
  return {
    names: async (app) => [...of(app).keys()],
    read: async (app, name) => of(app).get(name) ?? null,
    write: async (app, name, address) => void of(app).set(name, address),
    remove: async (app, name) => of(app).delete(name),
    clear: async (app) => void kept.delete(app),
  };
}

const DATABASE = 'openagent.pictures';
const TABLE = 'pictures';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(TABLE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('The pictures could not be opened.'));
  });
}

/** Pictures kept in the extension's own IndexedDB, under [app, name]. */
export function createBrowserPictureStore(): PictureStore {
  let database: Promise<IDBDatabase> | undefined;
  const run = async <T>(mode: IDBTransactionMode, work: (table: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await (database ??= openDatabase());
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(TABLE, mode);
      const request = work(transaction.objectStore(TABLE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error ?? new Error('The picture could not be kept.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('The picture could not be kept.'));
    });
  };
  // Every key of one app, and no other app's: [app] sorts before [app, name], and [app, []] after them all.
  const all = (app: string): IDBKeyRange => IDBKeyRange.bound([app], [app, []]);
  return {
    names: async (app) => (await run('readonly', (table) => table.getAllKeys(all(app)))).map((key) => String((key as string[])[1])),
    read: async (app, name) => {
      const found = await run('readonly', (table) => table.get([app, name]) as IDBRequest<unknown>);
      return typeof found === 'string' ? found : null;
    },
    write: async (app, name, address) => void (await run('readwrite', (table) => table.put(address, [app, name]))),
    remove: async (app, name) => {
      const had = (await run('readonly', (table) => table.count([app, name]))) > 0;
      await run('readwrite', (table) => table.delete([app, name]));
      return had;
    },
    clear: async (app) => void (await run('readwrite', (table) => table.delete(all(app)))),
  };
}

/** Removes every picture an app kept. Does nothing where there is no IndexedDB (tests). */
export async function forgetPictures(app: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  await createBrowserPictureStore().clear(app).catch(() => undefined);
}
