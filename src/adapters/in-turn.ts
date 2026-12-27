// Several sources can finish at the same moment, and each one saves by
// reading a whole record, changing its own entry and writing it all back.
// Done at once, the last writer would undo the others. This makes such
// updates take turns, one key at a time, within a page.

const queues = new Map<string, Promise<unknown>>();

export function inTurn<T>(key: string, update: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).then(update, update);
  queues.set(key, run.catch(() => undefined));
  return run;
}
