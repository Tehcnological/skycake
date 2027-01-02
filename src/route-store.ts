// Offline route persistence for SkyCake Route Planner 1.5.0.
// Pure TypeScript, zero DOM dependencies, injectable StorageLike (defaults to localStorage).
// Strictly versioned, sanitized on read and write, zero PII, resilient to corrupted JSON and QuotaExceededError.
import {
  FACILITY_KINDS,
  FACILITY_USES,
  facilityAccessWarning,
  type FacilityFilter,
  type FacilityKind,
  type FacilityUse,
} from "./airport.js";
import {
  MAX_ROUTE_POINTS,
  ROUTE_PERFORMANCE_LIMITS,
  norm360,
  type RoutePerformanceInput,
  type RoutePlan,
  type RoutePoint,
  type RoutePointKind,
  type RouteRules,
} from "./route.js";

export const ROUTE_STORE_VERSION = 1;
export const MAX_SAVED_ROUTES = 50;
export const SAVED_ROUTES_KEY = "skycake.routes.v1";
export const DRAFT_ROUTE_KEY = "skycake.routeDraft.v1";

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

const VALID_POINT_KINDS = new Set<string>(["airport", "waypoint", "custom"]);
const VALID_FACILITY_KINDS = new Set<string>(FACILITY_KINDS);
const VALID_FACILITY_USES = new Set<string>(FACILITY_USES);

function defaultStorage(): StorageLike | null {
  try {
    const g = globalThis as { localStorage?: StorageLike };
    if (
      g.localStorage &&
      typeof g.localStorage.getItem === "function" &&
      typeof g.localStorage.setItem === "function" &&
      typeof g.localStorage.removeItem === "function"
    ) {
      return g.localStorage;
    }
    return null;
  } catch {
    return null;
  }
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage === null) return null;
  return storage ?? defaultStorage();
}

function finiteInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

function cleanString(v: unknown, maxLen: number): string | null {
  if (typeof v !== "string") return null;
  const cleaned = v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : null;
}

function cleanRouteId(v: unknown): string | null {
  const s = cleanString(v, 64);
  if (!s) return null;
  const safe = s.replace(/[^A-Za-z0-9_-]/g, "");
  return safe.length > 0 ? safe : null;
}

function cleanAreaId(v: unknown): string | undefined {
  const s = cleanString(v, 48);
  if (!s) return undefined;
  return /^[a-z0-9-]+$/i.test(s) ? s.toLowerCase() : undefined;
}

function cleanIsoDate(v: unknown, fallback: string): string {
  if (typeof v !== "string") return fallback;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function sanitizePerformanceInput(raw: unknown): RoutePerformanceInput | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isPlainRecord(raw)) return undefined;
  const out: RoutePerformanceInput = {};
  const keys = Object.keys(ROUTE_PERFORMANCE_LIMITS) as (keyof typeof ROUTE_PERFORMANCE_LIMITS)[];
  for (const k of keys) {
    if (!Object.hasOwn(raw, k)) continue;
    const val = raw[k];
    const [min, max] = ROUTE_PERFORMANCE_LIMITS[k];
    if (!finiteInRange(val, min, max)) return undefined;
    out[k] = val;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeFacilityFilter(raw: unknown): FacilityFilter | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isPlainRecord(raw)) return undefined;
  const out: FacilityFilter = {};
  if (Object.hasOwn(raw, "includePrivate") && typeof raw.includePrivate === "boolean") {
    out.includePrivate = raw.includePrivate;
  }
  if (Object.hasOwn(raw, "includeHeliports") && typeof raw.includeHeliports === "boolean") {
    out.includeHeliports = raw.includeHeliports;
  }
  if (Object.hasOwn(raw, "includeOther") && typeof raw.includeOther === "boolean") {
    out.includeOther = raw.includeOther;
  }
  if (Object.hasOwn(raw, "includeMilitary") && typeof raw.includeMilitary === "boolean") {
    out.includeMilitary = raw.includeMilitary;
  }
  return out.includePrivate || out.includeHeliports || out.includeOther || out.includeMilitary
    ? out
    : undefined;
}

/** Validate and sanitize an untrusted RoutePlan object; returns a clean copy or null if invalid. */
export function sanitizeStoredRoutePlan(raw: unknown): RoutePlan | null {
  if (!isPlainRecord(raw)) return null;
  const rulesRaw = Object.hasOwn(raw, "rules") ? raw.rules : null;
  if (rulesRaw !== "vfr" && rulesRaw !== "ifr") return null;
  const rules: RouteRules = rulesRaw;

  const cruiseFt = Object.hasOwn(raw, "cruiseFt") ? raw.cruiseFt : NaN;
  const tasKt = Object.hasOwn(raw, "tasKt") ? raw.tasKt : NaN;
  const windDirDeg = Object.hasOwn(raw, "windDirDeg") ? raw.windDirDeg : NaN;
  const windKt = Object.hasOwn(raw, "windKt") ? raw.windKt : NaN;
  const gph = Object.hasOwn(raw, "gph") ? raw.gph : NaN;

  if (!finiteInRange(cruiseFt, -1000, 60000)) return null;
  if (!finiteInRange(tasKt, 10, 1000)) return null;
  if (!finiteInRange(windDirDeg, -360, 720)) return null;
  if (!finiteInRange(windKt, 0, 300)) return null;
  if (!finiteInRange(gph, 0, 500)) return null;

  const rawPoints = Object.hasOwn(raw, "points") ? raw.points : null;
  if (!Array.isArray(rawPoints) || rawPoints.length < 1 || rawPoints.length > MAX_ROUTE_POINTS) return null;

  const points: RoutePoint[] = [];
  for (const item of rawPoints) {
    if (!isPlainRecord(item)) return null;
    const kind = Object.hasOwn(item, "kind") ? item.kind : null;
    if (typeof kind !== "string" || !VALID_POINT_KINDS.has(kind)) return null;
    const lat = Object.hasOwn(item, "lat") ? item.lat : NaN;
    const lon = Object.hasOwn(item, "lon") ? item.lon : NaN;
    if (!finiteInRange(lat, -90, 90)) return null;
    if (!finiteInRange(lon, -195, 180)) return null;
    const name = cleanString(Object.hasOwn(item, "name") ? item.name : null, 64);
    if (!name) return null;

    const pt: RoutePoint = {
      name,
      lat: Math.round(lat * 1e5) / 1e5,
      lon: Math.round(lon * 1e5) / 1e5,
      kind: kind as RoutePointKind,
    };

    if (Object.hasOwn(item, "id") && item.id !== undefined && item.id !== null) {
      const id = cleanString(item.id, 16);
      if (id) pt.id = id;
    }
    if (Object.hasOwn(item, "elevFt") && item.elevFt !== undefined && item.elevFt !== null) {
      if (!finiteInRange(item.elevFt, -1500, 30000)) return null;
      pt.elevFt = Math.round(item.elevFt);
    }
    if (Object.hasOwn(item, "variationDeg") && item.variationDeg !== undefined && item.variationDeg !== null) {
      if (!finiteInRange(item.variationDeg, -45, 45)) return null;
      pt.variationDeg = Math.round(item.variationDeg * 10) / 10;
    }
    if (Object.hasOwn(item, "facility") && item.facility !== undefined && item.facility !== null) {
      if (typeof item.facility !== "string" || !VALID_FACILITY_KINDS.has(item.facility)) return null;
      if (item.facility !== "airport") pt.facility = item.facility as FacilityKind;
    }
    if (Object.hasOwn(item, "use") && item.use !== undefined && item.use !== null) {
      if (typeof item.use !== "string" || !VALID_FACILITY_USES.has(item.use)) return null;
      if (item.use !== "public") pt.use = item.use as FacilityUse;
    }
    if (Object.hasOwn(item, "ppr") && item.ppr === true) {
      pt.ppr = true;
    }
    const warning = facilityAccessWarning({
      facility: pt.facility,
      use: pt.use,
      ppr: pt.ppr,
    });
    if (warning) pt.accessWarning = warning;

    points.push(pt);
  }

  const out: RoutePlan = {
    points,
    rules,
    cruiseFt: Math.round(cruiseFt),
    tasKt: Math.round(tasKt * 10) / 10,
    windDirDeg: Math.round(norm360(windDirDeg)),
    windKt: Math.round(windKt * 10) / 10,
    gph: Math.round(gph * 10) / 10,
  };

  if (Object.hasOwn(raw, "legAlts") && raw.legAlts !== undefined && raw.legAlts !== null) {
    if (!Array.isArray(raw.legAlts) || raw.legAlts.length !== Math.max(0, points.length - 1)) return null;
    const legAlts: (number | null)[] = [];
    for (const alt of raw.legAlts) {
      if (alt === null) legAlts.push(null);
      else if (finiteInRange(alt, -1000, 60000)) legAlts.push(Math.round(alt));
      else return null;
    }
    if (legAlts.some((v) => v !== null)) out.legAlts = legAlts;
  }

  if (Object.hasOwn(raw, "climbFpm") && raw.climbFpm !== undefined && raw.climbFpm !== null) {
    if (!finiteInRange(raw.climbFpm, 50, 10000)) return null;
    out.climbFpm = Math.round(raw.climbFpm);
  }
  if (Object.hasOwn(raw, "descentFpm") && raw.descentFpm !== undefined && raw.descentFpm !== null) {
    if (!finiteInRange(raw.descentFpm, 50, 10000)) return null;
    out.descentFpm = Math.round(raw.descentFpm);
  }
  if (Object.hasOwn(raw, "performance") && raw.performance !== undefined) {
    const perf = sanitizePerformanceInput(raw.performance);
    if (perf) out.performance = perf;
  }
  if (Object.hasOwn(raw, "facilityFilter") && raw.facilityFilter !== undefined) {
    const ff = sanitizeFacilityFilter(raw.facilityFilter);
    if (ff) out.facilityFilter = ff;
  }

  return out;
}

function sanitizeSavedRoute(raw: unknown): SavedRoute | null {
  if (!isPlainRecord(raw)) return null;
  const id = cleanRouteId(Object.hasOwn(raw, "id") ? raw.id : null);
  if (!id) return null;
  const plan = sanitizeStoredRoutePlan(Object.hasOwn(raw, "plan") ? raw.plan : null);
  if (!plan) return null;
  const now = new Date().toISOString();
  const name = cleanString(Object.hasOwn(raw, "name") ? raw.name : null, 80) ?? "Untitled Route";
  const areaId = cleanAreaId(Object.hasOwn(raw, "areaId") ? raw.areaId : undefined);
  const createdAt = cleanIsoDate(Object.hasOwn(raw, "createdAt") ? raw.createdAt : null, now);
  const updatedAt = cleanIsoDate(Object.hasOwn(raw, "updatedAt") ? raw.updatedAt : null, createdAt);

  return {
    id,
    name,
    ...(areaId ? { areaId } : {}),
    plan,
    createdAt,
    updatedAt,
  };
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === "QuotaExceededError" ||
    e.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    e.code === 22 ||
    e.code === 1014
  );
}

function writeSavedRoutesPayload(store: StorageLike, routes: SavedRoute[]): "ok" | "quota_exceeded" | "storage_error" {
  try {
    const payload = JSON.stringify({
      version: ROUTE_STORE_VERSION,
      routes: routes.slice(0, MAX_SAVED_ROUTES),
    });
    store.setItem(SAVED_ROUTES_KEY, payload);
    return "ok";
  } catch (err) {
    return isQuotaError(err) ? "quota_exceeded" : "storage_error";
  }
}

let idCounter = 0;
function generateRouteId(existingIds: ReadonlySet<string>): string {
  const base = Date.now().toString(36);
  for (;;) {
    idCounter = (idCounter + 1) % 1_000_000;
    const candidate = `rt_${base}_${idCounter.toString(36)}`;
    if (!existingIds.has(candidate)) return candidate;
  }
}

/**
 * List all saved routes from offline storage, newest updated first.
 * Gracefully recovers from corrupted JSON, wrong schema versions, or malformed entries without throwing.
 */
export function listSavedRoutes(storage?: StorageLike | null): SavedRoute[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const rawText = store.getItem(SAVED_ROUTES_KEY);
    if (!rawText) return [];
    const parsed: unknown = JSON.parse(rawText);
    if (!isPlainRecord(parsed)) return [];
    if (parsed.version !== ROUTE_STORE_VERSION) return [];
    if (!Array.isArray(parsed.routes)) return [];

    const out: SavedRoute[] = [];
    const seen = new Set<string>();
    for (const item of parsed.routes) {
      const clean = sanitizeSavedRoute(item);
      if (!clean || seen.has(clean.id)) continue;
      seen.add(clean.id);
      out.push(clean);
      if (out.length >= MAX_SAVED_ROUTES) break;
    }
    return out.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  } catch {
    return [];
  }
}

/**
 * Save a new route or update an existing route by `id`.
 * Enforces `MAX_SAVED_ROUTES` (50) by evicting oldest routes beyond the cap.
 * Validates/sanitizes all fields and handles QuotaExceededError cleanly without throwing.
 */
export function saveRoute(input: SaveRouteInput, storage?: StorageLike | null): RouteStoreResult {
  const store = resolveStorage(storage);
  if (!store) return { ok: false, route: null, error: "storage_unavailable" };

  const cleanPlan = sanitizeStoredRoutePlan(input?.plan);
  if (!cleanPlan) return { ok: false, route: null, error: "invalid_plan" };

  const existing = listSavedRoutes(store);
  const existingIds = new Set(existing.map((r) => r.id));
  const now = new Date().toISOString();
  const requestedId = input.id !== undefined ? cleanRouteId(input.id) : null;
  const id = requestedId ?? generateRouteId(existingIds);
  const name = cleanString(input.name, 80) ?? "Untitled Route";
  const areaId = cleanAreaId(input.areaId);

  const prev = existing.find((r) => r.id === id);
  const saved: SavedRoute = {
    id,
    name,
    ...(areaId ? { areaId } : {}),
    plan: cleanPlan,
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
  };

  const next = [saved, ...existing.filter((r) => r.id !== id)]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, MAX_SAVED_ROUTES);

  const status = writeSavedRoutesPayload(store, next);
  if (status !== "ok") return { ok: false, route: null, error: status };
  return { ok: true, route: saved };
}

/** Delete a saved route by id. Returns true when an entry was removed, false otherwise. */
export function deleteSavedRoute(id: string, storage?: StorageLike | null): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  const targetId = cleanRouteId(id);
  if (!targetId) return false;
  const existing = listSavedRoutes(store);
  const filtered = existing.filter((r) => r.id !== targetId);
  if (filtered.length === existing.length) return false;
  return writeSavedRoutesPayload(store, filtered) === "ok";
}

/** Rename an existing saved route by id. */
export function renameSavedRoute(
  id: string,
  newName: string,
  storage?: StorageLike | null,
): RouteStoreResult {
  const store = resolveStorage(storage);
  if (!store) return { ok: false, route: null, error: "storage_unavailable" };
  const targetId = cleanRouteId(id);
  if (!targetId) return { ok: false, route: null, error: "not_found" };

  const existing = listSavedRoutes(store);
  const idx = existing.findIndex((r) => r.id === targetId);
  if (idx < 0) return { ok: false, route: null, error: "not_found" };

  const updated: SavedRoute = {
    ...existing[idx],
    name: cleanString(newName, 80) ?? existing[idx].name,
    updatedAt: new Date().toISOString(),
  };
  const next = [updated, ...existing.filter((r) => r.id !== targetId)];
  const status = writeSavedRoutesPayload(store, next);
  if (status !== "ok") return { ok: false, route: null, error: status };
  return { ok: true, route: updated };
}

/** Remove all saved routes from offline storage. */
export function clearSavedRoutes(storage?: StorageLike | null): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    store.removeItem(SAVED_ROUTES_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Load the active draft route from offline storage, or null if absent/corrupted. */
export function loadDraftRoute(storage?: StorageLike | null): DraftRoute | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const rawText = store.getItem(DRAFT_ROUTE_KEY);
    if (!rawText) return null;
    const parsed: unknown = JSON.parse(rawText);
    if (!isPlainRecord(parsed)) return null;
    if (parsed.version !== ROUTE_STORE_VERSION) return null;
    const plan = sanitizeStoredRoutePlan(Object.hasOwn(parsed, "plan") ? parsed.plan : null);
    if (!plan) return null;
    const areaId = cleanAreaId(Object.hasOwn(parsed, "areaId") ? parsed.areaId : undefined);
    const updatedAt = cleanIsoDate(
      Object.hasOwn(parsed, "updatedAt") ? parsed.updatedAt : null,
      new Date().toISOString(),
    );
    return {
      plan,
      ...(areaId ? { areaId } : {}),
      updatedAt,
    };
  } catch {
    return null;
  }
}

/** Persist the active draft route to offline storage (returns false on invalid plan or QuotaExceededError). */
export function saveDraftRoute(
  plan: RoutePlan,
  areaId?: string,
  storage?: StorageLike | null,
): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  const cleanPlan = sanitizeStoredRoutePlan(plan);
  if (!cleanPlan) return false;
  const cleanArea = cleanAreaId(areaId);
  try {
    store.setItem(
      DRAFT_ROUTE_KEY,
      JSON.stringify({
        version: ROUTE_STORE_VERSION,
        plan: cleanPlan,
        ...(cleanArea ? { areaId: cleanArea } : {}),
        updatedAt: new Date().toISOString(),
      }),
    );
    return true;
  } catch {
    return false;
  }
}

/** Remove the stored draft route. */
export function clearDraftRoute(storage?: StorageLike | null): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    store.removeItem(DRAFT_ROUTE_KEY);
    return true;
  } catch {
    return false;
  }
}
