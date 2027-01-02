import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { cacheLockName, pruneOrphanCaches, SAVED_MARK, type LocksLike } from "./offline.js";

/** app/sw.js at a data format, answering one request for an area file from what is saved. */
async function answer(format: number, saved: string[]): Promise<string> {
  const on: Record<string, (e: unknown) => void> = {}, origin = "https://x";
  runInNewContext(`const VERSION = "t", SHELL = [], DATA_FORMAT = ${format};\n${readFileSync(new URL("../app/sw.js", import.meta.url), "utf8")}`, {
    URL, location: { origin }, self: { addEventListener: (k: string, f: (e: unknown) => void) => (on[k] = f) },
    caches: { match: async (url: string) => (saved.includes(url.replace(`${origin}/data/phoenix/`, "")) ? url : undefined) },
    fetch: async () => "network",
  });
  let got: unknown;
  on.fetch({ request: { method: "GET", cache: "default", mode: "cors", url: `${origin}/data/phoenix/dem.bin` }, respondWith: (r: unknown) => (got = r) });
  return String(await got).replace(`${origin}/data/phoenix/`, "");
}

test("a saved area file answers only a viewer that can read its format", async () => {
  assert.equal(await answer(2, ["dem.bin?format=2", "dem.bin"]), "dem.bin?format=2");
  assert.equal(await answer(2, ["dem.bin"]), "dem.bin", "a copy 1.2.0 saved still opens after the update");
  assert.equal(await answer(2, ["dem.bin?format=3"]), "network", "one saved before a rollback does not");
  assert.equal(await answer(1, ["dem.bin?format=2"]), "network");
});

test("W9: immutable content-hashed chunks serve cache-first without waiting on network; HTML stays network-first", async () => {
  const on: Record<string, (e: unknown) => void> = {}, origin = "https://x";
  let netCalls = 0;
  runInNewContext(`const VERSION = "t", SHELL = [], DATA_FORMAT = 2;\n${readFileSync(new URL("../app/sw.js", import.meta.url), "utf8")}`, {
    URL,
    setTimeout,
    location: { origin },
    self: { addEventListener: (k: string, f: (e: unknown) => void) => (on[k] = f) },
    caches: {
      match: async (req: { url: string } | string) => {
        const u = typeof req === "string" ? req : req.url;
        return u.includes("viewer-K4L5QMDV.js") || u.includes("chunk-ZM5SYKJP.js") || u.includes("plane-ABCDEF12.js") || u.endsWith("/index.html")
          ? `cached:${u}`
          : undefined;
      },
    },
    fetch: async (req: { url: string } | string) => {
      netCalls++;
      const u = typeof req === "string" ? req : req.url;
      return { ok: true, body: `net:${u}` };
    },
  });

  // Hashed chunks must answer immediately from cache with zero network fetches.
  for (const file of ["viewer-K4L5QMDV.js", "chunk-ZM5SYKJP.js", "plane-ABCDEF12.js"]) {
    let got: unknown;
    on.fetch({ request: { method: "GET", cache: "default", mode: "cors", url: `${origin}/${file}` }, respondWith: (r: unknown) => (got = r) });
    assert.equal(await got, `cached:${origin}/${file}`);
  }
  assert.equal(netCalls, 0, "hashed chunks must not touch the network when cached");

  // Uncached hashed chunk falls back to network.
  let miss: unknown;
  on.fetch({ request: { method: "GET", cache: "default", mode: "cors", url: `${origin}/quizui-NEW12345.js` }, respondWith: (r: unknown) => (miss = r) });
  assert.equal(((await miss) as { body: string }).body, `net:${origin}/quizui-NEW12345.js`);
  assert.equal(netCalls, 1);

  // HTML page still tries network first.
  let html: unknown;
  on.fetch({ request: { method: "GET", cache: "default", mode: "navigate", url: `${origin}/index.html` }, respondWith: (r: unknown) => (html = r) });
  assert.equal(((await html) as { body: string }).body, `net:${origin}/index.html`);
  assert.equal(netCalls, 2);
});

function mockLocks(held: ReadonlySet<string> = new Set()): { locks: LocksLike; requested: { name: string; ifAvailable?: boolean }[] } {
  const requested: { name: string; ifAvailable?: boolean }[] = [];
  const locks: LocksLike = {
    request: async (name, options, callback) => {
      requested.push({ name, ifAvailable: options.ifAvailable });
      if (held.has(name) && options.ifAvailable) return callback(null);
      return callback({ name });
    },
  };
  return { locks, requested };
}

test("W9: pruneOrphanCaches deletes incomplete data:* caches while preserving valid 1.2.0/1.3.0 and active saves", async () => {
  const store = new Map<string, Set<string>>([
    ["shell:abc123", new Set(["index.html"])],
    ["data:phoenix:old120", new Set([SAVED_MARK, "data/phoenix/dem.bin"])], // valid 1.2.0 format-1 cache
    ["data:new-york:cur130", new Set([SAVED_MARK, "data/new-york/dem.bin?format=2"])], // valid 1.3.0 format-2 cache
    ["data:boston:orphan1", new Set(["data/boston/sectional.webp?format=2"])], // interrupted download (no marker)
    ["data:miami:inprog", new Set(["data/miami/area.json?format=2"])], // actively downloading now
  ]);
  const storage = {
    keys: async () => [...store.keys()],
    open: async (name: string) => ({ match: async (req: string) => (store.get(name)?.has(req) ? { ok: true } : undefined) }),
    delete: async (name: string) => store.delete(name),
  };
  const { locks } = mockLocks();

  const deleted = await pruneOrphanCaches(storage, new Set(["data:miami:inprog"]), locks);
  assert.deepEqual(deleted, ["data:boston:orphan1"]);
  assert.deepEqual([...store.keys()].sort(), [
    "data:miami:inprog",
    "data:new-york:cur130",
    "data:phoenix:old120",
    "shell:abc123",
  ]);
});

test("H1: pruneOrphanCaches skips pruning safely when Web Locks are unavailable", async () => {
  const store = new Map<string, Set<string>>([
    ["data:boston:orphan1", new Set(["data/boston/sectional.webp?format=2"])],
    ["data:phoenix:inprog-other-tab", new Set(["data/phoenix/dem.bin?format=2"])],
  ]);
  const storage = {
    keys: async () => [...store.keys()],
    open: async (name: string) => ({ match: async (req: string) => (store.get(name)?.has(req) ? { ok: true } : undefined) }),
    delete: async (name: string) => store.delete(name),
  };

  assert.deepEqual(await pruneOrphanCaches(storage, new Set(), null), []);
  assert.deepEqual(await pruneOrphanCaches(storage, new Set(), undefined), []);
  assert.deepEqual([...store.keys()].sort(), ["data:boston:orphan1", "data:phoenix:inprog-other-tab"]);
});

test("H1: pruneOrphanCaches skips caches locked by another tab while pruning unlocked orphans", async () => {
  const store = new Map<string, Set<string>>([
    ["data:phoenix:tab-a-saving", new Set(["data/phoenix/dem.bin?format=2"])], // no marker yet, held by Tab A
    ["data:boston:orphan", new Set(["data/boston/dem.bin?format=2"])], // no marker, unlocked orphan
    ["data:denver:complete", new Set([SAVED_MARK, "data/denver/dem.bin?format=2"])], // complete saved cache
  ]);
  const storage = {
    keys: async () => [...store.keys()],
    open: async (name: string) => ({ match: async (req: string) => (store.get(name)?.has(req) ? { ok: true } : undefined) }),
    delete: async (name: string) => store.delete(name),
  };
  const { locks, requested } = mockLocks(new Set([cacheLockName("data:phoenix:tab-a-saving")]));

  const deleted = await pruneOrphanCaches(storage, new Set(), locks);
  assert.deepEqual(deleted, ["data:boston:orphan"]);
  assert.deepEqual([...store.keys()].sort(), ["data:denver:complete", "data:phoenix:tab-a-saving"]);
  assert.ok(
    requested.some((r) => r.name === "skycake-cache:data:phoenix:tab-a-saving" && r.ifAvailable === true),
    "must probe cross-tab cache lock with ifAvailable: true",
  );
});

test("1.4.0 offline compatibility: 1.2.0 and 1.3.0 saved copies open offline, and rollback to 1.3.0 or 1.2.0 is safe", async () => {
  // Verify scripts/app.mjs keeps DATA_FORMAT = 2 for 1.4.0 so 1.3.0 caches remain directly compatible.
  const appScript = readFileSync(new URL("../scripts/app.mjs", import.meta.url), "utf8");
  assert.match(appScript, /\bconst DATA_FORMAT = 2;/, "1.4.0 must keep DATA_FORMAT = 2 for seamless 1.3.0 compatibility");

  // 1. Upgrade 1.2.0 (unversioned format-1 URLs) -> 1.4.0 (DATA_FORMAT = 2): opens offline without network fetch.
  const files120 = ["area.json", "dem.bin", "sectional.webp", "tac.webp"];
  for (const file of files120) {
    const on: Record<string, (e: unknown) => void> = {}, origin = "https://x";
    let netCalls = 0;
    runInNewContext(`const VERSION = "1.4.0", SHELL = [], DATA_FORMAT = 2;\n${readFileSync(new URL("../app/sw.js", import.meta.url), "utf8")}`, {
      URL,
      location: { origin },
      self: { addEventListener: (k: string, f: (e: unknown) => void) => (on[k] = f) },
      caches: { match: async (url: string) => (url === `${origin}/data/phoenix/${file}` ? `saved120:${file}` : undefined) },
      fetch: async () => {
        netCalls++;
        return "network";
      },
    });
    let got: unknown;
    on.fetch({ request: { method: "GET", cache: "default", mode: "cors", url: `${origin}/data/phoenix/${file}` }, respondWith: (r: unknown) => (got = r) });
    assert.equal(await got, `saved120:${file}`, `1.2.0 saved ${file} must open offline in 1.4.0`);
    assert.equal(netCalls, 0);
  }

  // 2. Upgrade 1.3.0 (?format=2 URLs) -> 1.4.0 (DATA_FORMAT = 2): opens offline seamlessly without re-downloading.
  assert.equal(await answer(2, ["dem.bin?format=2"]), "dem.bin?format=2");

  // 3. Rollback 1.4.0 (DATA_FORMAT = 2) -> 1.3.0 (DATA_FORMAT = 2): opens saved copy directly from cache.
  assert.equal(await answer(2, ["dem.bin?format=2"]), "dem.bin?format=2");

  // 4. Rollback 1.4.0 (DATA_FORMAT = 2) -> 1.2.0 (DATA_FORMAT = 1): safely bypasses incompatible format-2 files to network
  //    without deleting or corrupting the saved cache (so 1.2.0 start screen offers the update button cleanly).
  assert.equal(await answer(1, ["dem.bin?format=2"]), "network");
  const storeAfterRollback = new Map<string, Set<string>>([
    ["data:phoenix:rev120", new Set([SAVED_MARK, "data/phoenix/dem.bin"])],
    ["data:phoenix:rev140", new Set([SAVED_MARK, "data/phoenix/dem.bin?format=2"])],
  ]);
  const storage = {
    keys: async () => [...storeAfterRollback.keys()],
    open: async (name: string) => ({ match: async (req: string) => (storeAfterRollback.get(name)?.has(req) ? { ok: true } : undefined) }),
    delete: async (name: string) => storeAfterRollback.delete(name),
  };
  const { locks } = mockLocks();
  assert.deepEqual(await pruneOrphanCaches(storage, new Set(), locks), []);
  assert.equal(storeAfterRollback.has("data:phoenix:rev120"), true, "1.2.0 saved cache must never be pruned");
  assert.equal(storeAfterRollback.has("data:phoenix:rev140"), true, "1.4.0 saved cache must remain intact");
});
