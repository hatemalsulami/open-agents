// Turns what the adapter runtime keeps into what an app is handed.
export function readingFromLastRun(last) {
    if (!last)
        return { ok: false, items: [] };
    return {
        ok: !last.failure && Boolean(last.fetchedAt),
        items: last.items,
        ...(last.fetchedAt ? { fetchedAt: last.fetchedAt } : {}),
        ...(last.failure ? { problem: last.failure.reason } : {}),
    };
}
