// Chart comparison (one B, one E under a shelf, the G point against the Phoenix TAC, edition 2026-10-29): NOT yet done by eye; to do in the demo before release.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { areasAt, ceilingFtAt, deepest, floorFtAt, groundOf, inArea, inRing, isSurface, type AirspaceFile, type Area, type Ring } from "./airspace.js";
import { classAt, groundFt, nearBoundary, needs, type Class } from "./airclass.js";
import { decodeDem } from "./dem.js";
import { geodesicNm } from "./geodesic.js";

const data: AirspaceFile = JSON.parse(readFileSync("data/phoenix/area.json", "utf8"));
const grid = await decodeDem(readFileSync("data/phoenix/dem.bin"));
const inside = (id: string) => { const a = data.areas.find((x) => x.id === id)!; return deepest(a.rings[0]) as [number, number]; };

test("ground comes from the grid, row 0 north; flat without it", () => {
  assert.equal(groundFt(data, null, 33, -112), data.ground);
  const { n, w, s, e } = data.bounds;
  assert.equal(groundFt(data, grid, n, w), grid[0]);
  assert.equal(groundFt(data, grid, s, e), grid[grid.length - 1]);
});
test("inside a Class B shelf, between its floor and ceiling", () => {
  const [lat, lon] = inside("b-phoenix-class-b-50-90-4");
  assert.equal(classAt(data, grid, lat, lon, 7000).kind, "B");
});
test("a shelf is half-open: floor in, ceiling out", () => {
  const a = data.areas.find((x) => x.id === "b-phoenix-class-b-50-90-4")!;
  const [lat, lon] = inside(a.id);
  assert.equal(classAt(data, grid, lat, lon, a.floor).area, a.id);
  assert.notEqual(classAt(data, grid, lat, lon, a.ceiling).area, a.id);
});
test("under a Class B shelf: Class E above 700 AGL inside the E700 area, G below", () => {
  const [lat, lon] = inside("b-phoenix-class-b-50-90-4");
  const g = groundFt(data, grid, lat, lon);
  assert.equal(classAt(data, grid, lat, lon, 4500).kind, "E"); // 5,000 floor, ground near 1,100
  assert.equal(classAt(data, grid, lat, lon, g + 500).kind, "G"); // below both the 700 and the 1,200 AGL floor
});
test("Class E from 1,200 AGL outside E700, and above 14,500 MSL", () => {
  const [lat, lon] = [data.bounds.s + 0.02, data.bounds.w + 0.02];
  const g = groundFt(data, grid, lat, lon);
  assert.equal(classAt(data, grid, lat, lon, g + 1100).kind, "G");
  assert.equal(classAt(data, grid, lat, lon, g + 1300).kind, "E");
  assert.equal(classAt(data, grid, lat, lon, 14500).kind, "E");
  // "At and above": the floors themselves are Class E.
  assert.equal(classAt(data, grid, lat, lon, g + 1200).kind, "E");
});
test("Class A from 18,000 MSL: clearance, radio and transponder", () => {
  const [lat, lon] = [data.bounds.s + 0.02, data.bounds.w + 0.02];
  assert.equal(classAt(data, grid, lat, lon, 17900).kind, "E");
  const a = classAt(data, grid, lat, lon, 18000);
  assert.equal(a.kind, "A");
  assert.deepEqual(needs(a, 18000), { clearance: true, radio: true, transponder: true });
});
test("Class G near the chart's edge at 500 AGL", () => {
  const [lat, lon] = [data.bounds.s + 0.02, data.bounds.w + 0.02];
  assert.ok(!data.areas.some((a) => a.kind === "E700" && a.rings.some((r) => inRing([lat, lon], r))), "corner is in an E700 outline: pick another");
  assert.equal(classAt(data, grid, lat, lon, groundFt(data, grid, lat, lon) + 500).kind, "G");
});
test("inside the Mode C veil: transponder below 10,000, and above it too when more than 2,500 AGL", () => {
  const veil = data.areas.find((a) => a.kind === "MODEC")!;
  const [lat, lon] = deepest(veil.rings[0]) as [number, number];
  assert.equal(needs(classAt(data, grid, lat, lon, 9000), 9000).transponder, true);
  assert.equal(needs(classAt(data, grid, lat, lon, 11000), 11000).transponder, true); // 91.215(b)(5)(i)
});
const at = (c: Partial<Class>): Class => ({ kind: "G", area: null, veil: false, overBC: false, agl: 3000, ...c });
test("what a point needs", () => {
  assert.deepEqual(needs(at({ kind: "B", area: "x", veil: true, overBC: true }), 5000), { clearance: true, radio: true, transponder: true });
  assert.deepEqual(needs(at({ kind: "C", area: "x", overBC: true }), 3000), { clearance: false, radio: true, transponder: true });
  assert.deepEqual(needs(at({ kind: "D", area: "x" }), 3000), { clearance: false, radio: true, transponder: false });
  assert.deepEqual(needs(at({ agl: 1500 }), 1500), { clearance: false, radio: false, transponder: false });
  assert.equal(needs(at({ kind: "E", overBC: true }), 9500).transponder, true); // above a B or C, within its outline: (b)(4)
  assert.equal(needs(at({ kind: "E", overBC: true }), 10500).transponder, true); // (b)(5)(i) from here
  assert.equal(needs(at({ kind: "E", agl: 5000 }), 11000).transponder, true); // (b)(5)(i)
  assert.equal(needs(at({ kind: "E", agl: 2000 }), 11000).transponder, false); // at or below 2,500 AGL: excepted
  assert.equal(needs(at({ kind: "E", agl: 2500 }), 10000).transponder, false); // 2,500 AGL exactly is excepted
  assert.equal(needs(at({ kind: "E", agl: 9000 }), 9999).transponder, false); // below 10,000, no veil, not over B or C
  assert.equal(needs(at({ kind: "E", veil: true, agl: 2000 }), 10000).transponder, false); // the veil stops below 10,000
});
test("over a B or C: inside any piece's outline (shelves too), at or above that piece's ceiling", () => {
  const c = data.areas.find((a) => a.id === "c-tucson-international-airport-class-c-sfc-66")!;
  const [lat, lon] = deepest(c.rings[0]) as [number, number];
  assert.equal(classAt(data, grid, lat, lon, c.ceiling - 100).overBC, false);
  assert.equal(classAt(data, grid, lat, lon, c.ceiling + 100).overBC, true);
});
test("Tucson Class C outer shelf, outside the core and the veil: 7,500 MSL needs a transponder, 3,500 does not", () => {
  const core = data.areas.find((a) => a.id === "c-tucson-international-airport-class-c-sfc-66")!;
  const shelf = data.areas.find((a) => a.id === "c-tucson-international-airport-class-c-42-66")!;
  const veils = data.areas.filter((a) => a.kind === "MODEC");
  const [s, n, w, e] = [Math.min(...shelf.rings[0].map((p) => p[0])), Math.max(...shelf.rings[0].map((p) => p[0])), Math.min(...shelf.rings[0].map((p) => p[1])), Math.max(...shelf.rings[0].map((p) => p[1]))];
  let pt: [number, number] | null = null;
  for (let i = 0; i <= 40 && !pt; i++) for (let j = 0; j <= 40 && !pt; j++) {
    const p: [number, number] = [s + ((n - s) * i) / 40, w + ((e - w) * j) / 40];
    if (inRing(p, shelf.rings[0]) && !inRing(p, core.rings[0]) && !veils.some((v) => inRing(p, v.rings[0])) && !nearBoundary(data, grid, p[0], p[1], 7500) && !nearBoundary(data, grid, p[0], p[1], 3500)) pt = p;
  }
  assert.ok(pt, "no clear point in the shelf");
  const hi = classAt(data, grid, pt![0], pt![1], 7500); // above the 6,600 ceiling, below 10,000
  assert.equal(hi.overBC, true);
  assert.equal(needs(hi, 7500).transponder, true);
  const lo = classAt(data, grid, pt![0], pt![1], 3500); // below the 4,200 floor
  assert.notEqual(lo.kind, "C");
  assert.equal(lo.overBC, false);
  assert.equal(needs(lo, 3500).transponder, false);
});
test("near a shelf's floor or edge counts as near a boundary", () => {
  const [lat, lon] = inside("b-phoenix-class-b-50-90-4");
  assert.equal(nearBoundary(data, grid, lat, lon, 5100), true);
  assert.equal(nearBoundary(data, grid, lat, lon, 7000), false);
});
test("near an outline edge, and near 14,500 and 10,000 MSL", () => {
  const a = data.areas.find((x) => x.id === "b-phoenix-class-b-50-90-4")!;
  const [p, q] = [a.rings[0][0], a.rings[0][1]];
  assert.equal(nearBoundary(data, grid, p[0], p[1], 7000), true); // on a vertex
  assert.equal(nearBoundary(data, grid, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 7000), true); // on an edge
  const [lat, lon] = [data.bounds.s + 0.02, data.bounds.w + 0.02];
  assert.equal(nearBoundary(data, grid, lat, lon, 14300), true);
  assert.equal(nearBoundary(data, grid, lat, lon, 12500), false);
  assert.equal(nearBoundary(data, grid, lat, lon, 10200), true);
  assert.equal(nearBoundary(data, grid, lat, lon, 9500), false);
});
test("near the E floor and 2,500 AGL", () => {
  const [lat, lon] = [data.bounds.s + 0.02, data.bounds.w + 0.02];
  const g = groundFt(data, grid, lat, lon);
  assert.equal(nearBoundary(data, grid, lat, lon, g + 1200 + 250), true);
  assert.equal(nearBoundary(data, grid, lat, lon, g + 1200 + 400), false);
  const { n, w, s, e } = data.bounds; // the highest grid point (column 443, row 433, 9,032 ft): 2,500 AGL is above 10,000 MSL there
  const [hl, ho] = [n - (433 / (data.dem.ny - 1)) * (n - s), w + (443 / (data.dem.nx - 1)) * (e - w)];
  const [bare, top] = [{ ...data, areas: [] }, groundFt(data, grid, hl, ho) + 2500]; // no areas, so only the levels count
  assert.equal(nearBoundary(bare, grid, hl, ho, top + 250), true);
  assert.equal(nearBoundary(bare, grid, hl, ho, top + 700), false);
});

test("H-4 & M-3: E700 with floorRef MSL honors MSL floor, terrain callback sampler works, and antimeridian lon wraps cleanly", async () => {
  // Synthetic E700 with floorRef="MSL" at 700 MSL over 500 ft island terrain: 800 MSL must be Class E (not G).
  const synth: AirspaceFile = {
    ...data,
    bounds: { s: 50, w: -190, n: 72, e: -128 },
    ground: 0,
    areas: [
      {
        id: "e700-offshore-msl",
        kind: "E700",
        name: "OFFSHORE TEST",
        floor: 700,
        ceiling: 700,
        floorRef: "MSL",
        ceilRef: "MSL",
        ground: 0,
        rings: [[[52, -187], [52, -185], [53, -185], [53, -187]]],
      },
    ],
  };
  const sampler = (_lat: number, _lon: number) => 500;
  assert.equal(groundFt(synth, sampler, 52.5, -186), 500);
  assert.equal(classAt(synth, sampler, 52.5, -186, 800).kind, "E");
  assert.equal(classAt(synth, sampler, 52.5, -186, 650).kind, "G");
  // Positive east longitude (+174 deg = -186 deg) matches the exact same area and boundary.
  assert.equal(classAt(synth, sampler, 52.5, 174.0, 800).kind, "E");
  assert.equal(nearBoundary(synth, sampler, 52.5, 174.0, 800), true); // within 300 ft of 700 MSL floor

  // Live check on maps/alaska around Shemya (+174.11361 E == -185.88639 W).
  const ak: AirspaceFile = JSON.parse(readFileSync("maps/alaska/area.json", "utf8"));
  const akFar = await decodeDem(readFileSync("maps/alaska/far.bin"));
  assert.equal(groundFt(ak, akFar, 52.71222, 174.11361), groundFt(ak, akFar, 52.71222, -185.88639));
  assert.deepEqual(
    classAt(ak, akFar, 52.71222, 174.11361, 900),
    classAt(ak, akFar, 52.71222, -185.88639, 900),
  );
});

test("W4: indexed classAt and nearBoundary match brute-force bit-for-bit across USA, Alaska, and regions", () => {
  const normLon = (d: AirspaceFile, lon: number) => (d.bounds.w < -180 && lon > d.bounds.e ? lon - 360 : lon);
  const edgeNmBrute = (lat: number, lon: number, r: Ring) => {
    const k = Math.cos((lat * Math.PI) / 180);
    let best = Infinity;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [ay, ax, by, bx] = [(r[j][0] - lat) * 60, (r[j][1] - lon) * 60 * k, (r[i][0] - lat) * 60, (r[i][1] - lon) * 60 * k];
      const [dy, dx] = [by - ay, bx - ax];
      const t = Math.max(0, Math.min(1, -(ay * dy + ax * dx) / (dy * dy + dx * dx || 1)));
      const approx = Math.hypot(ay + t * dy, ax + t * dx);
      if (approx < best + 0.1) {
        best = Math.min(best, geodesicNm(lat, lon, r[j][0] + t * (r[i][0] - r[j][0]), r[j][1] + t * (r[i][1] - r[j][1])));
      }
    }
    return best;
  };
  const classEFloor = (ins: Area[], localGround: number, d: AirspaceFile) => {
    if (ins.some((a) => a.kind === "E" && isSurface(a, groundOf(a, d)))) return localGround;
    const floors: number[] = [];
    for (const a of ins) {
      if (a.kind === "E700") floors.push(a.floorRef === "MSL" ? floorFtAt(a, localGround, groundOf(a, d)) : localGround + (a.floorAgl ?? 700));
      else if (a.kind === "EFLOOR" || a.kind === "E") floors.push(floorFtAt(a, localGround, groundOf(a, d)));
    }
    return floors.length ? Math.min(14500, ...floors) : Math.min(localGround + 1200, 14500);
  };
  const bruteClassAt = (d: AirspaceFile, lat: number, lon: number, ft: number): Class => {
    const nLon = normLon(d, lon);
    const g = groundFt(d, null, lat, nLon);
    const agl = ft - g;
    const ins = d.areas.filter((a) => inArea(a, lat, nLon));
    const slab = (a: Area) => floorFtAt(a, g, groundOf(a, d)) <= ft && ft < ceilingFtAt(a, g);
    const overBC = ins.some((a) => (a.kind === "B" || a.kind === "C") && ft >= ceilingFtAt(a, g));
    const veil = ins.some((a) => a.kind === "MODEC" && slab(a));
    const hit = (k: Area["kind"]) => ins.find((a) => a.kind === k && slab(a) && (k !== "E" || isSurface(a, groundOf(a, d))));
    if (ft >= 18000) return { kind: "A", area: null, veil, overBC, agl };
    for (const k of ["B", "C", "D", "E"] as const) {
      const a = hit(k);
      if (a) return { kind: k, area: a.id, veil, overBC, agl };
    }
    return { kind: ft >= classEFloor(ins, g, d) ? "E" : "G", area: null, veil, overBC, agl };
  };
  const bruteNear = (d: AirspaceFile, lat: number, lon: number, ft: number): boolean => {
    const nLon = normLon(d, lon);
    const KINDS = ["B", "C", "D", "E", "E700", "EFLOOR", "MODEC"];
    const outlines = d.areas.filter((a) => KINDS.includes(a.kind));
    if (outlines.some((a) => a.rings.some((r) => edgeNmBrute(lat, nLon, r) <= 0.5) || a.holes?.some((hs) => hs.some((h) => edgeNmBrute(lat, nLon, h) <= 0.5)))) return true;
    const g = groundFt(d, null, lat, nLon);
    const ins = d.areas.filter((a) => inArea(a, lat, nLon));
    const levels = [14500, 10000];
    for (const a of ins) if (["B", "C", "D", "E"].includes(a.kind)) levels.push(floorFtAt(a, g, groundOf(a, d)), ceilingFtAt(a, g));
    levels.push(classEFloor(ins, g, d));
    if (ft >= 10000) levels.push(g + 2500);
    return levels.some((l) => Math.abs(ft - l) <= 300);
  };

  let seed = 424242;
  const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

  // USA (6,244 areas, holes, E700, EFLOOR, MODEC)
  const usa: AirspaceFile = JSON.parse(readFileSync("maps/usa/area.json", "utf8"));
  const usaPts: [number, number, number][] = [
    [33.434, -112.012, 3500], [40.641, -73.778, 2500], [32.899, -97.040, 2500], // DFW hole + Class B
    [45.449, -98.421, 1800], // Aberdeen SD EFLOOR
    [39.856, -104.673, 7500], [47.450, -122.308, 3000], [38.851, -77.040, 2000],
  ];
  for (let i = 0; i < 60; i++) usaPts.push([25 + rng() * 23, -124 + rng() * 54, 1200 + Math.floor(rng() * 170) * 100]);
  for (let i = 0; i < usaPts.length; i++) {
    const [lat, lon, ft] = usaPts[i];
    assert.deepEqual(
      areasAt(usa, lat, lon).map((a) => a.id),
      usa.areas.filter((a) => inArea(a, lat, lon)).map((a) => a.id),
      `usa areasAt mismatch at (${lat}, ${lon})`,
    );
    assert.deepEqual(classAt(usa, null, lat, lon, ft), bruteClassAt(usa, lat, lon, ft), `usa classAt mismatch at (${lat}, ${lon}, ${ft})`);
    if (i < 15) {
      assert.equal(nearBoundary(usa, null, lat, lon, ft), bruteNear(usa, lat, lon, ft), `usa nearBoundary mismatch at (${lat}, ${lon}, ${ft})`);
    }
  }

  // Alaska (380 areas, antimeridian bounds.w < -180, both positive east and unwrapped negative west lons)
  const ak: AirspaceFile = JSON.parse(readFileSync("maps/alaska/area.json", "utf8"));
  const akPts: [number, number, number][] = [
    [52.71222, 174.11361, 900], [52.71222, -185.88639, 900],
    [52.83, 173.17, 1500], [61.174, -149.996, 2500], [64.815, -147.856, 3000],
  ];
  for (let i = 0; i < 30; i++) akPts.push([51 + rng() * 20, -188 + rng() * 56, 800 + Math.floor(rng() * 140) * 100]);
  for (const [lat, lon, ft] of akPts) {
    assert.deepEqual(classAt(ak, null, lat, lon, ft), bruteClassAt(ak, lat, lon, ft), `alaska classAt mismatch at (${lat}, ${lon}, ${ft})`);
    assert.equal(nearBoundary(ak, null, lat, lon, ft), bruteNear(ak, lat, lon, ft), `alaska nearBoundary mismatch at (${lat}, ${lon}, ${ft})`);
  }

  // Regional datasets with holes & EFLOOR (DFW, Hawaii)
  for (const region of ["dallas-fort-worth", "hawaii"]) {
    const reg: AirspaceFile = JSON.parse(readFileSync(`data/${region}/area.json`, "utf8"));
    for (let i = 0; i < 20; i++) {
      const lat = reg.bounds.s + rng() * (reg.bounds.n - reg.bounds.s);
      const lon = reg.bounds.w + rng() * (reg.bounds.e - reg.bounds.w);
      const ft = 1000 + Math.floor(rng() * 120) * 100;
      assert.deepEqual(classAt(reg, null, lat, lon, ft), bruteClassAt(reg, lat, lon, ft), `${region} classAt mismatch`);
      assert.equal(nearBoundary(reg, null, lat, lon, ft), bruteNear(reg, lat, lon, ft), `${region} nearBoundary mismatch`);
    }
  }
});
