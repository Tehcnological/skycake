// Offline Cache Storage maintenance helpers for SkyCake Viewer (app/main.ts). Pure: injectable CacheStorage and Web Locks.

export type CacheLike = {
  match(request: string): Promise<unknown>;
};
export type CacheStorageLike = {
  keys(): Promise<string[]>;
  open(name: string): Promise<CacheLike>;
  delete(name: string): Promise<boolean>;
};
export type LocksLike = {
  request(
    name: string,
    options: { ifAvailable?: boolean },
    callback: (lock: unknown) => Promise<unknown> | unknown,
  ): Promise<unknown>;
};

export const SAVED_MARK = "saved";
export const CACHE_LOCK_PREFIX = "skycake-cache:";
export const cacheLockName = (name: string) => `${CACHE_LOCK_PREFIX}${name}`;

/**
 * Deletes incomplete orphan `data:*` caches left behind by interrupted downloads (caches lacking the `saved` marker
 * and not actively being written in this tab or another tab). Strictly preserves all complete saved caches, including
 * 1.2.0 and 1.3.0 formats. If cross-tab Web Locks are unavailable, skips pruning altogether so another tab's active
 * save can never be deleted.
 */
export async function pruneOrphanCaches(
  storage: CacheStorageLike,
  active: ReadonlySet<string> = new Set(),
  locks?: LocksLike | null,
): Promise<string[]> {
  const lockManager =
    arguments.length >= 3
      ? locks
      : (globalThis as { navigator?: { locks?: LocksLike } }).navigator?.locks;
  if (!lockManager || typeof lockManager.request !== "function") return [];
  const deleted: string[] = [];
  const keys = await storage.keys();
  for (const key of keys) {
    if (!key.startsWith("data:") || active.has(key)) continue;
    await lockManager.request(cacheLockName(key), { ifAvailable: true }, async (lock) => {
      if (!lock || active.has(key)) return;
      const cache = await storage.open(key);
      const mark = await cache.match(SAVED_MARK);
      if (!mark) {
        await storage.delete(key);
        deleted.push(key);
      }
    });
  }
  return deleted;
}
