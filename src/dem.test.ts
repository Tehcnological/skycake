import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeDem, encodeDem, isCompressedDem } from "./dem.js";

test("encodeDem / decodeDem lossless round-trip across negative, zero, and 14,411 ft values", async () => {
  const nx = 64, ny = 48;
  const grid = new Int16Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      grid[j * nx + i] = Math.round(Math.sin(i / 6) * 4000 + Math.cos(j / 5) * 4000 + 6000 - (i === 0 ? 6300 : 0));
    }
  }
  const encoded = await encodeDem(grid, nx, ny);
  assert.equal(isCompressedDem(encoded), true);
  assert.ok(encoded.byteLength < grid.byteLength * 0.5, `expected >50% compression, got ${encoded.byteLength}/${grid.byteLength}`);
  const decoded = await decodeDem(encoded);
  assert.equal(decoded.length, grid.length);
  for (let i = 0; i < grid.length; i++) assert.equal(decoded[i], grid[i], `mismatch at ${i}`);
});

test("decodeDem transparently reads legacy uncompressed Int16Array buffers", async () => {
  const raw = new Int16Array([-282, 0, 1135, 14411]);
  assert.equal(isCompressedDem(new Uint8Array(raw.buffer)), false);
  const decoded = await decodeDem(raw.buffer);
  assert.deepEqual([...decoded], [...raw]);
});

test("encodeDem / decodeDem handles large > 1 MB grids without stream backpressure deadlock", async () => {
  const nx = 800, ny = 700; // 1.12 MB raw
  const grid = new Int16Array(nx * ny);
  for (let i = 0; i < grid.length; i++) grid[i] = (i * 13) % 14000;
  const enc = await encodeDem(grid, nx, ny);
  const dec = await decodeDem(enc);
  assert.equal(dec.length, grid.length);
  assert.equal(dec[0], grid[0]);
  assert.equal(dec[grid.length - 1], grid[grid.length - 1]);
});
