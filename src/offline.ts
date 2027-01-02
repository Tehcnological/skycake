// Offline Cache Storage maintenance helpers for SkyCake Viewer (app/main.ts). Pure: injectable CacheStorage.

export type CacheLike = {
  match(request: string): Promise<unknown>;
};
export type CacheStorageLike = {
  keys(): Promise<string[]>;
  open(name: string): Promise<CacheLike>;
  delete(name: string): Promise<boolean>;
};

export const SAVED_MARK = "saved";

/**
 * Deletes incomplete orphan `data:*` caches left behind by interrupted downloads (caches lacking the `saved` marker
 * and not actively being written). Strictly preserves all complete saved caches, including 1.2.0 and 1.3.0 formats.
 */
export async function pruneOrphanCaches(
  storage: CacheStorageLike,
  active: ReadonlySet<string> = new Set(),
): Promise<string[]> {
  const deleted: string[] = [];
  const keys = await storage.keys();
  for (const key of keys) {
    if (!key.startsWith("data:") || active.has(key)) continue;
    const cache = await storage.open(key);
    const mark = await cache.match(SAVED_MARK);
    if (!mark) {
      await storage.delete(key);
      deleted.push(key);
    }
  }
  return deleted;
}
