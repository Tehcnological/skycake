import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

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
