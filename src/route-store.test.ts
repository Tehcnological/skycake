import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DRAFT_ROUTE_KEY,
  MAX_SAVED_ROUTES,
  ROUTE_STORE_VERSION,
  SAVED_ROUTES_KEY,
  clearDraftRoute,
  clearSavedRoutes,
  deleteSavedRoute,
  listSavedRoutes,
  loadDraftRoute,
  renameSavedRoute,
  sanitizeStoredRoutePlan,
  saveDraftRoute,
  saveRoute,
  type StorageLike,
} from "./route-store.js";
import type { RoutePlan } from "./route.js";

function createMemoryStorage(options?: { quotaAtBytes?: number }): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      if (options?.quotaAtBytes !== undefined && value.length > options.quotaAtBytes) {
        const err = new Error("Quota exceeded");
        err.name = "QuotaExceededError";
        throw err;
      }
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

const SAMPLE_PLAN: RoutePlan = {
  points: [
    { id: "KPHX", name: "PHOENIX SKY HARBOR", lat: 33.43428, lon: -112.01158, kind: "airport", elevFt: 1135, variationDeg: 11 },
    { id: "KPRC", name: "PRESCOTT RGNL", lat: 34.65447, lon: -112.41958, kind: "airport", elevFt: 5045, variationDeg: 11.2 },
    { id: "KFLG", name: "FLAGSTAFF PULLIAM", lat: 35.14032, lon: -111.66925, kind: "airport", elevFt: 7014, variationDeg: 11.1 },
  ],
  rules: "vfr",
  cruiseFt: 9500,
  tasKt: 115,
  windDirDeg: 270,
  windKt: 12,
  gph: 8.5,
  performance: {
    climbRateFpm: 700,
    climbTasKt: 80,
    climbGph: 10.5,
    cruiseTasKt: 115,
    cruiseGph: 8.5,
    descentRateFpm: 500,
    descentTasKt: 120,
    descentGph: 6.5,
    reserveMin: 45,
  },
  facilityFilter: { includePrivate: true },
};

test("route-store CRUD lifecycle: save, list, update, rename, delete, clear, and draft persistence", () => {
  const store = createMemoryStorage();
  assert.deepEqual(listSavedRoutes(store), []);
  assert.equal(loadDraftRoute(store), null);

  // Save route
  const s1 = saveRoute({ name: "  Phoenix to Flagstaff\u0007  ", areaId: "Phoenix", plan: SAMPLE_PLAN }, store);
  assert.equal(s1.ok, true);
  assert.ok(s1.route);
  assert.equal(s1.route.name, "Phoenix to Flagstaff");
  assert.equal(s1.route.areaId, "phoenix");
  assert.equal(s1.route.plan.points.length, 3);
  assert.equal(s1.route.plan.performance?.climbRateFpm, 700);
  assert.equal(s1.route.plan.facilityFilter?.includePrivate, true);

  // Save second route
  const s2 = saveRoute({ id: "custom_2", name: "Short Hop", plan: { ...SAMPLE_PLAN, points: SAMPLE_PLAN.points.slice(0, 2) } }, store);
  assert.equal(s2.ok, true);
  assert.equal(listSavedRoutes(store).length, 2);

  // Rename
  const renamed = renameSavedRoute("custom_2", "Prescott Hop", store);
  assert.equal(renamed.ok, true);
  assert.equal(renamed.route?.name, "Prescott Hop");
  assert.equal(listSavedRoutes(store).find((r) => r.id === "custom_2")?.name, "Prescott Hop");

  // Rename missing route
  const missing = renameSavedRoute("does_not_exist", "Nope", store);
  assert.equal(missing.ok, false);
  assert.equal(missing.error, "not_found");

  // Delete
  assert.equal(deleteSavedRoute("custom_2", store), true);
  assert.equal(deleteSavedRoute("custom_2", store), false);
  assert.equal(listSavedRoutes(store).length, 1);

  // Draft save/load/clear
  assert.equal(saveDraftRoute(SAMPLE_PLAN, "phoenix", store), true);
  const draft = loadDraftRoute(store);
  assert.ok(draft);
  assert.equal(draft.areaId, "phoenix");
  assert.equal(draft.plan.cruiseFt, 9500);
  assert.equal(clearDraftRoute(store), true);
  assert.equal(loadDraftRoute(store), null);

  // Clear saved routes
  assert.equal(clearSavedRoutes(store), true);
  assert.deepEqual(listSavedRoutes(store), []);
});

test("route-store enforces MAX_SAVED_ROUTES = 50 cap and handles QuotaExceededError cleanly", () => {
  const store = createMemoryStorage();
  for (let i = 0; i < MAX_SAVED_ROUTES + 10; i++) {
    const res = saveRoute({ id: `r_${i}`, name: `Route ${i}`, plan: SAMPLE_PLAN }, store);
    assert.equal(res.ok, true);
  }
  const listed = listSavedRoutes(store);
  assert.equal(listed.length, MAX_SAVED_ROUTES);

  // QuotaExceededError recovery
  const tinyStore = createMemoryStorage({ quotaAtBytes: 64 });
  const quotaRes = saveRoute({ name: "Too Big", plan: SAMPLE_PLAN }, tinyStore);
  assert.equal(quotaRes.ok, false);
  assert.equal(quotaRes.error, "quota_exceeded");
  assert.equal(saveDraftRoute(SAMPLE_PLAN, "phoenix", tinyStore), false);
  assert.equal(listSavedRoutes(tinyStore).length, 0);
});

test("route-store recovers gracefully from corrupted JSON, wrong version, invalid plans, and prototype pollution", () => {
  const store = createMemoryStorage();

  // Corrupted JSON
  store.setItem(SAVED_ROUTES_KEY, "{not valid json[[[");
  assert.deepEqual(listSavedRoutes(store), []);
  store.setItem(DRAFT_ROUTE_KEY, "truncated{");
  assert.equal(loadDraftRoute(store), null);

  // Wrong schema version
  store.setItem(SAVED_ROUTES_KEY, JSON.stringify({ version: ROUTE_STORE_VERSION + 1, routes: [] }));
  assert.deepEqual(listSavedRoutes(store), []);

  // Prototype pollution attempt in stored payload
  const protoPayload = `{"version":1,"routes":[{"id":"p1","name":"Safe","createdAt":"2027-01-01T00:00:00Z","updatedAt":"2027-01-01T00:00:00Z","__proto__":{"polluted":true},"plan":{"points":[{"name":"A","lat":33,"lon":-112,"kind":"custom","__proto__":{"evil":1}}],"rules":"vfr","cruiseFt":5500,"tasKt":110,"windDirDeg":0,"windKt":0,"gph":8}}]}`;
  store.setItem(SAVED_ROUTES_KEY, protoPayload);
  const loaded = listSavedRoutes(store);
  assert.equal(({} as { polluted?: boolean }).polluted, undefined);
  assert.equal(({} as { evil?: number }).evil, undefined);
  assert.equal(loaded.length, 1);

  // Non-finite / out-of-range plan rejected cleanly
  assert.equal(sanitizeStoredRoutePlan({ ...SAMPLE_PLAN, cruiseFt: NaN }), null);
  assert.equal(sanitizeStoredRoutePlan({ ...SAMPLE_PLAN, points: [] }), null);
  assert.equal(
    sanitizeStoredRoutePlan({
      ...SAMPLE_PLAN,
      points: [{ name: "BAD", lat: 99, lon: -112, kind: "custom" }],
    }),
    null,
  );

  // Unavailable storage returns safe errors
  assert.deepEqual(listSavedRoutes(null), []);
  assert.equal(saveRoute({ name: "No Storage", plan: SAMPLE_PLAN }, null).error, "storage_unavailable");
  assert.equal(loadDraftRoute(null), null);
  assert.equal(saveDraftRoute(SAMPLE_PLAN, "phoenix", null), false);
});
