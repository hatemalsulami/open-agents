// An app is data: one manifest that carries its permissions and its whole
// page. It can be exported as a single JSON file, shared, and installed
// elsewhere. It runs in a sandbox and reaches the browser only through the
// broker, which grants exactly what the manifest declares.

export interface AppPermissions {
  /** Adapter ids this app may read. Nothing else on any site is reachable. */
  adapters: string[];
}

export interface AppManifest {
  id: string;
  name: string;
  version: number;
  description: string;
  permissions: AppPermissions;
  /** The complete page: HTML with inline style and script. */
  html: string;
}

export interface AppSummary {
  id: string;
  name: string;
  version: number;
  description: string;
  adapters: string[];
  origin: 'builtin' | 'user';
  /** False until the user has agreed to this app's current permissions. */
  approved: boolean;
}
