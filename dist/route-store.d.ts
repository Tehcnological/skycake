import { type RoutePlan } from "./route.js";
export declare const ROUTE_STORE_VERSION = 1;
export declare const MAX_SAVED_ROUTES = 50;
export declare const SAVED_ROUTES_KEY = "skycake.routes.v1";
export declare const DRAFT_ROUTE_KEY = "skycake.routeDraft.v1";
export type StorageLike = {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
};
export type SavedRoute = {
    id: string;
    name: string;
    areaId?: string;
    plan: RoutePlan;
    createdAt: string;
    updatedAt: string;
};
export type DraftRoute = {
    plan: RoutePlan;
    areaId?: string;
    updatedAt: string;
};
export type SaveRouteInput = {
    id?: string;
    name: string;
    areaId?: string;
    plan: RoutePlan;
};
export type RouteStoreResult = {
    ok: boolean;
    route: SavedRoute | null;
    error?: "invalid_plan" | "not_found" | "storage_unavailable" | "quota_exceeded" | "storage_error";
};
/** Validate and sanitize an untrusted RoutePlan object; returns a clean copy or null if invalid. */
export declare function sanitizeStoredRoutePlan(raw: unknown): RoutePlan | null;
/**
 * List all saved routes from offline storage, newest updated first.
 * Gracefully recovers from corrupted JSON, wrong schema versions, or malformed entries without throwing.
 */
export declare function listSavedRoutes(storage?: StorageLike | null): SavedRoute[];
/**
 * Save a new route or update an existing route by `id`.
 * Enforces `MAX_SAVED_ROUTES` (50) by evicting oldest routes beyond the cap.
 * Validates/sanitizes all fields and handles QuotaExceededError cleanly without throwing.
 */
export declare function saveRoute(input: SaveRouteInput, storage?: StorageLike | null): RouteStoreResult;
/** Delete a saved route by id. Returns true when an entry was removed, false otherwise. */
export declare function deleteSavedRoute(id: string, storage?: StorageLike | null): boolean;
/** Rename an existing saved route by id. */
export declare function renameSavedRoute(id: string, newName: string, storage?: StorageLike | null): RouteStoreResult;
/** Remove all saved routes from offline storage. */
export declare function clearSavedRoutes(storage?: StorageLike | null): boolean;
/** Load the active draft route from offline storage, or null if absent/corrupted. */
export declare function loadDraftRoute(storage?: StorageLike | null): DraftRoute | null;
/** Persist the active draft route to offline storage (returns false on invalid plan or QuotaExceededError). */
export declare function saveDraftRoute(plan: RoutePlan, areaId?: string, storage?: StorageLike | null): boolean;
/** Remove the stored draft route. */
export declare function clearDraftRoute(storage?: StorageLike | null): boolean;
