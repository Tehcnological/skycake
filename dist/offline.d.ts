export type CacheLike = {
    match(request: string): Promise<unknown>;
};
export type CacheStorageLike = {
    keys(): Promise<string[]>;
    open(name: string): Promise<CacheLike>;
    delete(name: string): Promise<boolean>;
};
export type LocksLike = {
    request(name: string, options: {
        ifAvailable?: boolean;
    }, callback: (lock: unknown) => Promise<unknown> | unknown): Promise<unknown>;
};
export declare const SAVED_MARK = "saved";
export declare const CACHE_LOCK_PREFIX = "skycake-cache:";
export declare const cacheLockName: (name: string) => string;
/**
 * Deletes incomplete orphan `data:*` caches left behind by interrupted downloads (caches lacking the `saved` marker
 * and not actively being written in this tab or another tab). Strictly preserves all complete saved caches, including
 * 1.2.0 and 1.3.0 formats. If cross-tab Web Locks are unavailable, skips pruning altogether so another tab's active
 * save can never be deleted.
 */
export declare function pruneOrphanCaches(storage: CacheStorageLike, active?: ReadonlySet<string>, locks?: LocksLike | null): Promise<string[]>;
