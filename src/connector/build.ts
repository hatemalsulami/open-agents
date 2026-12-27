// Which build is on disk. The connector restarts itself when its own code
// changes, and tells the extension when the extension's files changed, so a
// person never has to restart or reload anything after an update.

export type BuildPart = 'connector' | 'extension';

const SKIP = new Set(['.git', 'node_modules', 'src', 'tests', 'docs', 'scripts', 'landing']);
const CODE = /\.(js|mjs|json|html|css|svg|png|woff2?)$/;

/** Which running part a file belongs to; null for files neither part loads. */
export function partsOf(file: string): BuildPart[] {
  const parts = file.split(/[\\/]/);
  if (parts.some((p) => SKIP.has(p)) || !CODE.test(file)) return [];
  if (parts[0] === 'connector') return ['connector'];
  if (parts[0] === 'dist') return parts[1] === 'connector' ? ['connector'] : ['extension'];
  if (parts.length === 1) return parts[0] === 'manifest.json' ? ['extension'] : [];
  return ['extension'];
}

/** Folders worth walking at all. */
export const skipFolder = (name: string): boolean => SKIP.has(name);

export interface FileFact {
  file: string;
  size: number;
  changed: number;
}

/** A short name for one part's files as they are now. */
export function stampOf(files: FileFact[], part: BuildPart): string {
  let hash = 2166136261;
  const mine = files.filter((f) => partsOf(f.file).includes(part)).sort((a, b) => (a.file < b.file ? -1 : 1));
  for (const f of mine) {
    const line = `${f.file}|${f.size}|${Math.round(f.changed)}\n`;
    for (let i = 0; i < line.length; i++) hash = Math.imul(hash ^ line.charCodeAt(i), 16777619);
  }
  return `${mine.length}-${(hash >>> 0).toString(16)}`;
}

/**
 * A stamp is only believed once it has stayed the same for a while: an update
 * writes many files, and acting half-way would load a broken mix.
 */
export function createSettler(first: string, quietMs = 2500) {
  let settled = first;
  let seen = first;
  let since = 0;
  return {
    /** Feed the latest reading; returns the settled stamp. */
    read(stamp: string, now: number): string {
      if (stamp !== seen) {
        seen = stamp;
        since = now;
      } else if (seen !== settled && now - since >= quietMs) {
        settled = seen;
      }
      return settled;
    },
    settled: () => settled,
  };
}
