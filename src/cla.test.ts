// Published CLA versions are immutable (docs/cla.md): each cla/v*.md matches its hash in cla/SHA256SUMS, and CLA.md is the
// newest version word for word. Hashes are over the text with LF line ends, so Windows checkouts pass too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

const dir = new URL("../cla/", import.meta.url);
const text = (url: URL) => readFileSync(url, "utf8").replace(/\r\n/g, "\n");
const sums = new Map(text(new URL("SHA256SUMS", dir)).trim().split("\n").map((l) => {
  const [hash, file] = l.split(/\s+/);
  return [file, hash] as const;
}));
const versions = readdirSync(dir).filter((f) => /^v\d+\.\d+\.md$/.test(f))
  .sort((a, b) => a.slice(1).localeCompare(b.slice(1), undefined, { numeric: true }));

test("every published CLA version is listed and unchanged", () => {
  assert.deepEqual([...sums.keys()].sort(), [...versions].sort());
  for (const f of versions) assert.equal(createHash("sha256").update(text(new URL(f, dir))).digest("hex"), sums.get(f), f);
});

test("CLA.md is the newest version", () => {
  const newest = versions.at(-1)!;
  assert.equal(text(new URL("../CLA.md", import.meta.url)), text(new URL(newest, dir)));
  assert.match(text(new URL(newest, dir)), new RegExp(`^Version ${newest.slice(1, -3).replace(".", "\\.")},`, "m"));
});
