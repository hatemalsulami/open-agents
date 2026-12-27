// Adapter types. An adapter is DATA, not code: a declarative description of
// how to read one thing from one site, plus a contract its output must meet.
// Being data is what lets an agent write and repair adapters, lets users share
// them as plain JSON, and keeps the extension free of remotely loaded code.

/** One or more CSS selectors; the first that matches wins (cheap resilience). */
export type Selector = string | string[];

/** How to read one field out of an item element. */
export interface FieldSpec {
  /** Selector relative to the item. Omit to read from the item element itself. */
  sel?: Selector;
  /** "text" (default), "href", "src", or any attribute name. */
  attr?: string;
  /**
   * Used when the page gives no value: builds one from another field of the
   * same item. `match` is a regular expression run on that field, and `to` is
   * the result, where $1…$9 stand for what the expression captured. Example: a
   * video's picture address worked out from the video's own address.
   */
  fallback?: FieldFallback;
}

export interface FieldFallback {
  /** Name of the field to build from. */
  from: string;
  match: string;
  to: string;
}

export type FieldType = 'string' | 'url';

/** What a valid value of one field looks like. */
export interface FieldRule {
  type: FieldType;
  /** Defaults to true. An optional field may be missing but not malformed. */
  required?: boolean;
  /** Regular expression source the value must match. */
  pattern?: string;
  minLength?: number;
}

/** The promise an adapter makes about its output. Breaking it triggers repair. */
export interface Contract {
  /** Fewer valid items than this means the adapter is broken. */
  minItems: number;
  /** Share of extracted items that must be valid (0–1, default 0.8). */
  minValidRatio?: number;
  fields: Record<string, FieldRule>;
}

export interface SourceSpec {
  /** Page to open. Must be https and on the adapter's site. */
  url: string;
  /** Wait until this selector appears before extracting. */
  waitFor?: Selector;
  /** How long to wait for `waitFor`, in ms (default 10000, max 30000). */
  timeoutMs?: number;
  /** Elements to click before extracting (e.g. a "Following" tab). Missing ones are skipped. */
  clickFirst?: Selector[];
  /** Scroll down this many times to load more items (default 0, max 20). */
  scrolls?: number;
  /**
   * How the site looks when the user is signed out. When either sign shows
   * before the content does, the run stops at once and says so, instead of
   * waiting out the timeout.
   */
  signedOut?: SignedOutSpec;
}

export interface SignedOutSpec {
  /** Regular expression matched against the address the page ends up on. */
  url?: string;
  /** Something only the signed-out page has, such as its sign-in link. */
  sel?: Selector;
}

export interface ExtractSpec {
  /** Selector matching each repeated item on the page. */
  items: Selector;
  /** Maximum items to return (default 50, max 200). */
  limit?: number;
  fields: Record<string, FieldSpec>;
  /**
   * The field that tells items apart, usually the link. Give it for a list
   * that keeps only the items near the screen in the page: items are then
   * collected at every scroll step, one screen at a time, and counted once.
   */
  key?: string;
  /** Clicked once inside each item before it is read (e.g. "show original text"). */
  clickEach?: Selector;
}

/**
 * Reads the data the site itself loads, instead of what it draws. A dashboard
 * usually draws a few columns of what its own request brought back; this
 * takes the rest. The page makes its requests exactly as it always does, as
 * the signed-in person; nothing about their sign-in is read or kept.
 */
export interface DataSpec {
  /** Regular expression matched against the address of a request the page makes. */
  match: string;
  /** Where the list is inside the answer, as a dot path ("data", "data.orders"); "" when the answer is the list. */
  items: string;
  /** Field name to dot path inside one item ("customer.name"). */
  fields: Record<string, string>;
  /** Asks for further pages the same way the page asked for the first. */
  more?: { /** The page-number parameter in the request's address. */ param: string; /** Pages to read in all (2–10). */ pages: number };
}

export interface AdapterSpec {
  /** "<site>.<capability>", e.g. "youtube.subscriptions". */
  id: string;
  version: number;
  title: string;
  /** Registrable host the adapter is confined to, e.g. "youtube.com". */
  site: string;
  /** Read-only for now. Actions arrive later, behind user confirmation. */
  kind: 'read';
  source: SourceSpec;
  extract: ExtractSpec;
  /** When given, items come from the site's own data and `extract` is not used. */
  data?: DataSpec;
  /**
   * Only beside `data`: how to read the same list from the drawn page. Used
   * while the site's own data can no longer be read the way `data` says.
   */
  drawn?: ExtractSpec;
  contract: Contract;
  /** How one item is best shown on its own, when the site offers a way. */
  view?: ViewRule;
}

/**
 * Turns an item's address into the address of the site's own embeddable
 * player or card, so an app can show just the video or just the post instead
 * of the whole page.
 */
export interface ViewRule {
  /** Regular expression run against the item's address. */
  match: string;
  /** The embeddable address, with $1, $2… from the match. Must be https. */
  to: string;
  /** wide: a 16:9 video. tall: a 9:16 video. card: a post. */
  shape?: 'wide' | 'tall' | 'card';
  /** Some players only start when told which page they are shown on. */
  referer?: string;
}

export type Item = Record<string, string>;

/** What the in-page extractor hands back before validation. */
export interface RawExtraction {
  url: string;
  /** False when `waitFor` never appeared — usually a login wall or a redesign. */
  ready: boolean;
  /** True when the page showed the adapter's signed-out signs instead. */
  signedOut?: boolean;
  itemCount: number;
  items: Array<Record<string, string | null>>;
}

/** One part found inside the rows of a drawn list, and what it says in each row. */
export interface DrawnPart {
  /** Relative to the row; none for the row itself. */
  sel?: string;
  attr?: string;
  /** Its column's heading, in a table. */
  heading?: string;
  values: Array<string | null>;
}

/** A list the page draws, with everything readable in its rows. Held in memory only. */
export interface DrawnList {
  /** Selector matching each row. */
  items: string;
  /** Rows read: every part has this many values. */
  rows: number;
  parts: DrawnPart[];
}

export type FailureStage = 'open' | 'signed-out' | 'extract' | 'contract';

/** What every run says about the source beside its items. */
export interface RunHealth {
  /** How this answer compares with what the source used to bring. Set when it differs. */
  drift?: Drift;
  /** Set when the source is stale: one sentence for whoever reads it. */
  problem?: string;
}

export interface RunSuccess extends RunHealth {
  ok: true;
  adapterId: string;
  version: number;
  fetchedAt: string;
  items: Item[];
  /** Items extracted but dropped for failing the contract. */
  dropped: number;
  /** True when the site's own data failed and these came from the drawn page. */
  fromPage?: true;
  /** With `fromPage`: fields only the data had. No item carries them. */
  absent?: string[];
}

export interface RunFailure extends RunHealth {
  ok: false;
  adapterId: string;
  version: number;
  fetchedAt: string;
  stage: FailureStage;
  /** Human- and agent-readable reasons, most useful first. */
  violations: string[];
  /** A few raw items, so a repairing agent can see what came back. */
  sample: Array<Record<string, string | null>>;
}

export type RunResult = RunSuccess | RunFailure;

export interface ExtractOptions {
  visible?: boolean;
  data?: DataSpec;
  onDrawn?: (lists: DrawnList[], items: RawExtraction['items']) => boolean;
}

/** The browser, as far as the runner is concerned. Faked in tests. */
export interface PageDriver {
  /**
   * Opens the source page, runs the extractor in it, and cleans up.
   * `visible` asks for a page the user can see: some sites draw nothing while
   * their tab is hidden. `onDrawn`, beside `data`, is handed the lists the
   * same page draws once its data is in; false asks to look again shortly.
   */
  extract(source: SourceSpec, extract: ExtractSpec, options?: ExtractOptions): Promise<RawExtraction>;
}

/** Key-value persistence. chrome.storage.local in the extension, a Map in tests. */
export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
}

/** Per-adapter reliability record — the raw data behind "days an adapter survives". */
export interface AdapterHealth {
  firstOkAt?: string;
  lastOkAt?: string;
  lastFailAt?: string;
  lastFailure?: string;
  okCount: number;
  failCount: number;
  /** The version of the source this is about. Another version learns its shape anew. */
  version?: number;
  /** Failed runs in a row, being signed out not counted. */
  failures?: number;
  /** Breaking results in a row. */
  breaks?: number;
  /** Runs in a row where the only thing wrong was a short list. */
  short?: number;
  /** When it was marked stale. Gone again after a good run. */
  staleSince?: string;
  /** What the last breaking result showed. */
  drift?: Drift;
  /** True while it is read from the drawn page instead of the site's data. */
  readsPage?: true;
  /** With `readsPage`: how many items the page draws. */
  pageItems?: number;
  /**
   * The one look, per version, for a drawn reading of a data source that has
   * none. `missing`: required fields the page does not show, which is why
   * there is still none; empty when the page draws no such list.
   */
  looked?: { version: number; missing?: string[] };
  shape?: LearnedShape;
}

export type ValueKind = 'url' | 'date' | 'number' | 'text' | 'mixed';

/** What good answers look like: kinds and counts, never a value. */
export interface LearnedShape {
  /** Good runs it was learned from. */
  runs: number;
  items: { typical: number; least: number };
  /** Per field: the share of items that have it (0–1), and what it holds. */
  fields: Record<string, { present: number; kind?: ValueKind }>;
}

/** How one answer differs from the shape learned. */
export interface Drift {
  /** minor: different, and harmless. breaking: something needed is gone, changed or far too short. */
  level: 'fine' | 'minor' | 'breaking';
  gone: string[];
  changed: Array<{ field: string; was: ValueKind; now: ValueKind }>;
  few?: { now: number; typical: number };
  /** Nothing at all was found. */
  empty?: true;
  /** The source cannot tell a signed-out page from a changed one. */
  maybeSignedOut?: true;
  /** Harmless differences, in words. */
  notes: string[];
}
