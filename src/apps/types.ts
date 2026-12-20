// An app is data: one manifest that carries its permissions and its whole
// page. It can be exported as a single JSON file, shared, and installed
// elsewhere. It runs in a sandbox and reaches the browser only through the
// broker, which grants exactly what the manifest declares.

import type { RefreshPlan } from './refresh.js';

export interface AppPermissions {
  /** Adapter ids this app may read. Nothing else on any site is reachable. */
  adapters: string[];
  /** May ask the person's own model to sort the items it read into labels. */
  model?: boolean;
  /** Saved jobs this app may run. Each run waits for the person's yes. */
  jobs?: string[];
}

export interface AppManifest {
  id: string;
  name: string;
  version: number;
  description: string;
  permissions: AppPermissions;
  /** The complete page: HTML with inline style and script. */
  html: string;
  /** When the app's sources are read again without being asked. */
  refresh?: RefreshPlan;
}

export interface AppSummary {
  id: string;
  name: string;
  version: number;
  description: string;
  adapters: string[];
  model: boolean;
  jobs: string[];
  refresh?: RefreshPlan;
  origin: 'builtin' | 'user';
  /** False until the user has agreed to this app's current permissions. */
  approved: boolean;
}
