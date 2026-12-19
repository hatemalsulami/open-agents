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
  /** Scroll to the bottom this many times to load more items (default 0, max 10). */
  scrolls?: number;
}

export interface ExtractSpec {
  /** Selector matching each repeated item on the page. */
  items: Selector;
  /** Maximum items to return (default 50, max 200). */
  limit?: number;
  fields: Record<string, FieldSpec>;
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
  contract: Contract;
}

export type Item = Record<string, string>;

/** What the in-page extractor hands back before validation. */
export interface RawExtraction {
  url: string;
  /** False when `waitFor` never appeared — usually a login wall or a redesign. */
  ready: boolean;
  itemCount: number;
  items: Array<Record<string, string | null>>;
}

export type FailureStage = 'open' | 'extract' | 'contract';

export interface RunSuccess {
  ok: true;
  adapterId: string;
  version: number;
  fetchedAt: string;
  items: Item[];
  /** Items extracted but dropped for failing the contract. */
  dropped: number;
}

export interface RunFailure {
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

/** The browser, as far as the runner is concerned. Faked in tests. */
export interface PageDriver {
  /**
   * Opens the source page, runs the extractor in it, and cleans up.
   * `visible` asks for a page the user can see: some sites draw nothing while
   * their tab is hidden.
   */
  extract(source: SourceSpec, extract: ExtractSpec, options?: { visible?: boolean }): Promise<RawExtraction>;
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
}
