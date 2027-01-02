import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "three";
import {
  ROUTE_DIM_NO_CROSSINGS_OPACITY,
  ROUTE_DIM_OPACITY,
  RouteEmphasisController,
  buildRouteSceneModel,
  createRouteSceneLayer,
  type RouteSceneInput,
} from "./route-scene.js";
import {
  ILLUSTRATIVE_CLIMB_LABEL,
  type AirspaceCrossing,
  type IllustrativeClimbProfile,
  type RoutePlan,
  type RouteProfileResult,
} from "./route.js";

class FakeDomNode {
  tagName: string;
  className = "";
  textContent = "";
  style: Record<string, string> = {};
  children: FakeDomNode[] = [];
  parent: FakeDomNode | null = null;
  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }
  append(...kids: FakeDomNode[]) {
    for (const k of kids) {
      k.parent = this;
      this.children.push(k);
    }
  }
  remove() {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    if (idx >= 0) this.parent.children.splice(idx, 1);
    this.parent = null;
  }
}

function sampleRouteInput(overrides: Partial<RouteSceneInput> = {}): RouteSceneInput {
  const plan: RoutePlan = {
    points: [
      { id: "KPHX", name: "Phoenix Sky Harbor", lat: 33.434, lon: -112.012, kind: "airport", elevFt: 1135 },
      { id: "0AZ0", name: "Private Strip", lat: 33.8, lon: -112.15, kind: "airport", elevFt: 1900, use: "private", ppr: true },
      { id: "KPRC", name: "Prescott Regional", lat: 34.654, lon: -112.419, kind: "airport", elevFt: 5045 },
    ],
    rules: "vfr",
    cruiseFt: 7500,
    tasKt: 115,
    windDirDeg: 270,
    windKt: 10,
    gph: 8.5,
  };

  const profile: RouteProfileResult = {
    samples: [
      { distNm: 0, legIndex: 0, lat: 33.434, lon: -112.012, groundFt: 1135, maxGroundFt: 1200, plannedFt: 1135, cruiseFt: 7500, phase: "climb", meaFt: null, clearanceFt: 0, terrainWarning: false },
      { distNm: 18, legIndex: 0, lat: 33.75, lon: -112.13, groundFt: 1900, maxGroundFt: 2100, plannedFt: 7500, cruiseFt: 7500, phase: "cruise", meaFt: 7000, clearanceFt: 5400, terrainWarning: false },
      { distNm: 55, legIndex: 1, lat: 34.35, lon: -112.31, groundFt: 4200, maxGroundFt: 4500, plannedFt: 7500, cruiseFt: 7500, phase: "cruise", meaFt: 7000, clearanceFt: 3000, terrainWarning: false },
      { distNm: 76, legIndex: 1, lat: 34.654, lon: -112.419, groundFt: 5045, maxGroundFt: 5100, plannedFt: 5045, cruiseFt: 7500, phase: "descent", meaFt: null, clearanceFt: 0, terrainWarning: false },
    ],
    tuples: [],
    maxGroundFt: 5100,
    maxGroundByLeg: [2100, 5100],
    minClearanceFt: 3000,
    terrainWarnings: [],
    hasTerrainWarning: false,
    notObstacleCheck: true,
    disclaimer: "Not an obstacle check.",
    climbFtPerNm: 400,
    descentFtPerNm: 300,
    toc: { nm: 18, lat: 33.75, lon: -112.13, altFt: 7500, legIndex: 0, gsKt: 82, gradientFtPerNm: 512 },
    tod: { nm: 66, lat: 34.5, lon: -112.37, altFt: 7500, legIndex: 1, gsKt: 120, gradientFtPerNm: 250 },
    cruiseReached: true,
    peakAltFt: 7500,
    noSolution: false,
    sampleStepNm: 0.5,
    stepWidened: false,
  };

  const crossings: AirspaceCrossing[] = [
    {
      id: "phx-class-b-core",
      kind: "B",
      name: "PHOENIX CLASS B",
      isSpecialUse: false,
      floorText: "SFC",
      ceilingText: "10,000",
      entryNm: 0,
      exitNm: 14,
      legs: [0],
      requirements: { clearance: true, radio: true, transponder: true },
    },
    {
      id: "class-a",
      kind: "CLASS_A",
      name: "Class A",
      isSpecialUse: false,
      floorText: "18,000",
      ceilingText: "FL600",
      entryNm: 20,
      exitNm: 30,
      legs: [0],
      requirements: { clearance: true, radio: true, transponder: true },
    },
  ];

  const illustrativeClimb: IllustrativeClimbProfile = {
    label: ILLUSTRATIVE_CLIMB_LABEL,
    illustrative: true,
    climbRateFpm: 700,
    climbGsKt: 80,
    gradientFtPerNm: 525,
    noSolution: false,
    points: [
      { nm: 0, lat: 33.434, lon: -112.012, altFt: 1135, terrainFt: 1135, clearanceFt: 0, conflict: false, fixName: "KPHX" },
      { nm: 4, lat: 33.49, lon: -112.04, altFt: 3200, terrainFt: 3000, clearanceFt: 200, conflict: true, fixName: "RIDGE" },
      { nm: 9, lat: 33.58, lon: -112.08, altFt: 5800, terrainFt: 2200, clearanceFt: 3600, conflict: false, fixName: "EXIT1" },
    ],
    hasTerrainConflict: true,
    unknownConstraintFixes: ["RIDGE", "EXIT1"],
  };

  return {
    plan,
    profile,
    crossings,
    illustrativeClimb,
    emphasizeAirspace: true,
    ...overrides,
  };
}

test("D-5: RouteEmphasisController snapshots pre-route raised areas, dims non-intersecting airspace, and restores cleanly on exit", () => {
  const ctrl = new RouteEmphasisController();
  assert.equal(ctrl.isActive(), false);
  assert.equal(ctrl.dimFor("any-area", 1), 1);

  // User starts with Class B core and Class D raised.
  const s1 = ctrl.activate(["b-core", "d-sdl"], ["b-shelf-1", "moa-north"]);
  assert.equal(ctrl.isActive(), true);
  assert.equal(s1.dimFactor, ROUTE_DIM_OPACITY);
  assert.deepEqual([...s1.raised].sort(), ["b-core", "b-shelf-1", "d-sdl", "moa-north"]);
  assert.equal(ctrl.dimFor("b-shelf-1", 1), 1);
  assert.equal(ctrl.dimFor("moa-north", 1), 1);
  assert.equal(ctrl.dimFor("b-core", 1), ROUTE_DIM_OPACITY);
  assert.equal(ctrl.dimFor("d-sdl", 1), ROUTE_DIM_OPACITY);

  // Route edits update entered airspace without losing the original pre-route snapshot.
  const s2 = ctrl.activate(["b-core", "b-shelf-1", "d-sdl", "moa-north"], ["c-tus"]);
  assert.deepEqual([...s2.raised].sort(), ["b-core", "c-tus", "d-sdl"]);
  assert.equal(ctrl.dimFor("c-tus", 1), 1);
  assert.equal(ctrl.dimFor("moa-north", 1), ROUTE_DIM_OPACITY);

  // Route with zero crossings still dims gently so 3D route stands out.
  const s3 = ctrl.activate(["b-core", "c-tus", "d-sdl"], []);
  assert.equal(s3.dimFactor, ROUTE_DIM_NO_CROSSINGS_OPACITY);
  assert.equal(ctrl.dimFor("b-core", 1), ROUTE_DIM_NO_CROSSINGS_OPACITY);

  // Exiting Route mode or clearing route restores exact original raised areas and 1.0 opacity.
  const restored = ctrl.restore();
  assert.equal(restored.restored, true);
  assert.deepEqual([...(restored.raised ?? [])].sort(), ["b-core", "d-sdl"]);
  assert.equal(ctrl.isActive(), false);
  assert.equal(ctrl.dimFor("b-core", 1), 1);
  assert.equal(ctrl.dimFor("moa-north", 1), 1);

  // Second restore is a clean no-op.
  assert.deepEqual(ctrl.restore(), { restored: false, raised: null });
});

test("buildRouteSceneModel preserves pins, facility badges, TOC/TOD, D-6 illustrative climb conflicts, and antimeridian continuity", () => {
  const model = buildRouteSceneModel(sampleRouteInput());

  assert.equal(model.pathPoints.length, 4);
  assert.equal(model.waypointPins.length, 3);
  assert.equal(model.waypointPins[0].role, "dep");
  assert.equal(model.waypointPins[0].badge, null);
  assert.equal(model.waypointPins[1].role, "wpt");
  assert.equal(model.waypointPins[1].badge, "Private (PPR)");
  assert.equal(model.waypointPins[2].role, "dest");

  assert.deepEqual(model.phaseMarkers.map((m) => m.kind), ["TOC", "TOD"]);
  assert.ok(model.illustrative);
  assert.equal(model.illustrative.label, "Illustrative climb");
  assert.equal(model.illustrative.hasTerrainConflict, true);
  assert.equal(model.illustrative.conflicts.length, 1);
  assert.equal(model.illustrative.conflicts[0].clearanceFt, 200);

  // Entered area IDs exclude synthetic CLASS_A and deduplicate.
  assert.deepEqual(model.enteredAreaIds, ["phx-class-b-core"]);

  // Antimeridian continuity: 179.5 E to -179.5 W stays continuous without a 360-degree jump.
  const akInput = sampleRouteInput({
    plan: {
      points: [
        { id: "PASY", name: "Shemya", lat: 52.712, lon: 174.113, kind: "airport", elevFt: 98 },
        { id: "PADK", name: "Adak", lat: 51.878, lon: -176.646, kind: "airport", elevFt: 18 },
      ],
      rules: "ifr",
      cruiseFt: 10000,
      tasKt: 155,
      windDirDeg: 0,
      windKt: 0,
      gph: 13.5,
    },
    profile: {
      ...sampleRouteInput().profile,
      samples: [
        { distNm: 0, legIndex: 0, lat: 52.712, lon: 174.113, groundFt: 98, maxGroundFt: 98, plannedFt: 10000, cruiseFt: 10000, phase: "cruise", meaFt: null, clearanceFt: 9902, terrainWarning: false },
        { distNm: 200, legIndex: 0, lat: 52.3, lon: 179.5, groundFt: 0, maxGroundFt: 0, plannedFt: 10000, cruiseFt: 10000, phase: "cruise", meaFt: null, clearanceFt: 10000, terrainWarning: false },
        { distNm: 260, legIndex: 0, lat: 52.1, lon: -179.5, groundFt: 0, maxGroundFt: 0, plannedFt: 10000, cruiseFt: 10000, phase: "cruise", meaFt: null, clearanceFt: 10000, terrainWarning: false },
        { distNm: 360, legIndex: 0, lat: 51.878, lon: -176.646, groundFt: 18, maxGroundFt: 18, plannedFt: 10000, cruiseFt: 10000, phase: "cruise", meaFt: null, clearanceFt: 9982, terrainWarning: false },
      ],
      toc: null,
      tod: null,
    },
    illustrativeClimb: null,
  });
  const akModel = buildRouteSceneModel(akInput);
  for (let i = 1; i < akModel.pathPoints.length; i++) {
    assert.ok(
      Math.abs(akModel.pathPoints[i][1] - akModel.pathPoints[i - 1][1]) < 15,
      `antimeridian jump detected between ${akModel.pathPoints[i - 1][1]} and ${akModel.pathPoints[i][1]}`,
    );
  }
});

test("createRouteSceneLayer creates 3D meshes/tags and disposes all GPU geometries, materials, and tags on clear/dispose", () => {
  const prevDoc = (globalThis as Record<string, unknown>).document;
  (globalThis as Record<string, unknown>).document = {
    createElement: (tag: string) => new FakeDomNode(tag),
  };

  try {
    const world = new THREE.Group();
    const tagBox = new FakeDomNode("div");
    let dirtyCount = 0;

    const layer = createRouteSceneLayer({
      world,
      tagBox: tagBox as unknown as HTMLElement,
      toMap: (lat, lon) => [lon * 50, -lat * 60],
      groundAt: () => 0.1,
      nm: (ft) => ft / 6076.115,
      onDirty: () => dirtyCount++,
    });

    const model = layer.update(sampleRouteInput());
    assert.ok(model);
    assert.ok(layer.group.children.length > 0, "3D route overlay should populate Three.js objects");
    assert.equal(layer.tags.length, 6, "3 waypoints + TOC + TOD + illustrative climb badge");
    assert.equal(tagBox.children.length, 6);
    assert.ok(dirtyCount > 0);

    // Updating again disposes previous objects cleanly before rebuilding.
    layer.update(sampleRouteInput({ illustrativeClimb: null }));
    assert.equal(layer.tags.length, 5, "illustrative climb badge removed when cleared");
    assert.equal(tagBox.children.length, 5);

    // Clear disposes all remaining geometries, materials, and tag nodes.
    const cleared = layer.clear();
    assert.ok(cleared.geometries > 0, "clear() must dispose Three.js geometries");
    assert.ok(cleared.materials > 0, "clear() must dispose Three.js materials");
    assert.equal(layer.group.children.length, 0);
    assert.equal(layer.tags.length, 0);
    assert.equal(tagBox.children.length, 0);

    // Dispose removes overlay group from world.
    layer.dispose();
    assert.equal(world.children.includes(layer.group), false);
  } finally {
    (globalThis as Record<string, unknown>).document = prevDoc;
  }
});

test("M-3 & M-4: viewer.ts raycasts before shelf tags in Add Point mode and dims lazy national far layers under active Route emphasis", () => {
  // M-4: RouteEmphasisController exposes currentDimFactor() for newly created lazy far layers.
  const ctrl = new RouteEmphasisController();
  assert.equal(ctrl.currentDimFactor(), 1);
  ctrl.activate(["b-core"], ["b-shelf-1"]);
  assert.equal(ctrl.currentDimFactor(), ROUTE_DIM_OPACITY);
  ctrl.activate(["b-core"], []);
  assert.equal(ctrl.currentDimFactor(), ROUTE_DIM_NO_CROSSINGS_OPACITY);
  ctrl.restore();
  assert.equal(ctrl.currentDimFactor(), 1);

  const viewerSrc = readFileSync(new URL("./viewer.ts", import.meta.url), "utf8");

  // M-4: Inside drawFar(), newly created far layers immediately receive emphasis dim opacity when active.
  const drawFarMatch = viewerSrc.match(/const drawFar = \(\) => \{[\s\S]*?\n  \};/);
  assert.ok(drawFarMatch, "drawFar() must exist in src/viewer.ts");
  assert.match(
    drawFarMatch[0],
    /if \(emphasis\.isActive\(\)\) fade\(layer\.group, emphasis\.currentDimFactor\(\)\);/,
    "drawFar() must apply RouteEmphasisController dim opacity immediately to newly created lazy far layers",
  );

  // M-3: Inside pick(), ray.setFromCamera(...) executes BEFORE checking shelfTags, and Add Point mode bypasses shelf-tag early return.
  const pickMatch = viewerSrc.match(/const pick = \(e: MouseEvent, bypassShelfTags = false\): Live \| null => \{[\s\S]*?\n  \};/);
  assert.ok(pickMatch, "pick() must accept bypassShelfTags in src/viewer.ts");
  const rayIdx = pickMatch[0].indexOf("ray.setFromCamera(");
  const shelfIdx = pickMatch[0].indexOf("for (const t of shelfTags)");
  assert.ok(rayIdx > 0 && shelfIdx > rayIdx, "ray.setFromCamera() must run BEFORE shelfTags check");
  assert.match(pickMatch[0], /if \(!bypassShelfTags\) \{[\s\S]*for \(const t of shelfTags\)/);
  assert.match(viewerSrc, /const addPointPicking = host\.closest\("\.sc-route-picking"\) !== null \|\| \(tapFn !== null && !quizzing\);\s*\n\s*const l = pick\(e, addPointPicking\);/);
});
