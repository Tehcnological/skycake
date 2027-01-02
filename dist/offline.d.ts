export type CacheLike = {
    match(request: string): Promise<unknown>;
};
export type CacheStorageLike = {
    keys(): Promise<string[]>;
    open(name: string): Promise<CacheLike>;
    delete(name: string): Promise<boolean>;
};
export declare const SAVED_MARK = "saved";
/**
 * Deletes incomplete orphan `data:*` caches left behind by interrupted downloads (caches lacking the `saved` marker
 * and not actively being written). Strictly preserves all complete saved caches, including 1.2.0 and 1.3.0 formats.
 */
export declare function pruneOrphanCaches(storage: CacheStorageLike, active?: ReadonlySet<string>): Promise<string[]>;
