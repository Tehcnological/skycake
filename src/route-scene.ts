// 3D Route Planner scene visualization and D-5 airspace emphasis controller.
// Renders geodesic 3D climb/cruise/descent path, waypoint pins, TOC/TOD markers, and conditional
// D-6 illustrative SID climb ribbons with explicit terrain conflict ticks. Disposes all GPU
// buffers and materials cleanly on update, clear, and unmount.
// Not for navigation.
import * as THREE from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { facilityAccessLabel, facilityKind, facilityKindLabel } from "./airport.js";
import { geodesicNm, unwrapLonNear } from "./geodesic.js";
import type {
  AirspaceCrossing,
  IllustrativeClimbProfile,
  RoutePlan,
  RouteProfileResult,
} from "./route.js";

const ROUTE_COLOR = 0xf59e0b;
const ROUTE_DEP_COLOR = 0x22c55e;
const ROUTE_DEST_COLOR = 0x38bdf8;
const ROUTE_TOC_COLOR = 0x38bdf8;
const ROUTE_TOD_COLOR = 0xa78bfa;
const ROUTE_ILLUSTRATIVE_COLOR = 0x7dd3fc;
const ROUTE_CONFLICT_COLOR = 0xef4444;
const ROUTE_OUTLINE_COLOR = 0x0b1017;

/** Default opacity multiplier for non-intersecting airspace when route emphasis (D-5) is active. */
export const ROUTE_DIM_OPACITY = 0.24;
/** Opacity multiplier when a route is active with zero airspace crossings. */
export const ROUTE_DIM_NO_CROSSINGS_OPACITY = 0.38;

export type RouteEmphasisSnapshot = {
  raised: Set<string>;
  emphasized: Set<string>;
  dimFactor: number;
};

/**
 * Pure D-5 airspace emphasis state machine.
 * Snapshots the user's pre-route raised airspace set on activation, raises and highlights
 * route-intersecting airspace while dimming non-intersecting areas, and restores exact
 * original raised areas and opacities when exiting route mode or clearing the route.
 */
export class RouteEmphasisController {
  private active = false;
  private preRaised: Set<string> | null = null;
  private emphasized = new Set<string>();
  private dimFactor = ROUTE_DIM_OPACITY;

  isActive(): boolean {
    return this.active;
  }

  emphasizedIds(): ReadonlySet<string> {
    return this.emphasized;
  }

  preRouteRaised(): ReadonlySet<string> | null {
    return this.preRaised;
  }

  activate(
    currentRaised: Iterable<string>,
    enteredIds: Iterable<string>,
    dimOpacity = ROUTE_DIM_OPACITY,
  ): RouteEmphasisSnapshot {
    if (!this.active) {
      this.preRaised = new Set(currentRaised);
      this.active = true;
    }
    this.emphasized = new Set(enteredIds);
    this.dimFactor = this.emphasized.size > 0 ? dimOpacity : ROUTE_DIM_NO_CROSSINGS_OPACITY;
    const raised = new Set(this.preRaised ?? []);
    for (const id of this.emphasized) raised.add(id);
    return {
      raised,
      emphasized: new Set(this.emphasized),
      dimFactor: this.dimFactor,
    };
  }

  restore(): { restored: boolean; raised: Set<string> | null } {
    if (!this.active) return { restored: false, raised: null };
    const raised = this.preRaised ? new Set(this.preRaised) : new Set<string>();
    this.active = false;
    this.preRaised = null;
    this.emphasized.clear();
    this.dimFactor = ROUTE_DIM_OPACITY;
    return { restored: true, raised };
  }

  currentDimFactor(): number {
    return this.active ? this.dimFactor : 1;
  }

  dimFor(areaId: string, baseDim = 1): number {
    if (!this.active) return baseDim;
    if (this.emphasized.has(areaId)) return 1;
    return baseDim * this.dimFactor;
  }
}

export type RouteSceneInput = {
  plan: RoutePlan;
  profile: RouteProfileResult;
  crossings: readonly AirspaceCrossing[];
  illustrativeClimb?: IllustrativeClimbProfile | null;
  /** Whether D-5 airspace dimming and emphasis should be active (default true). */
  emphasizeAirspace?: boolean;
};

export type RouteSceneWaypointPin = {
  index: number;
  lat: number;
  lon: number;
  altFt: number;
  label: string;
  role: "dep" | "wpt" | "dest";
  badge: string | null;
};

export type RouteScenePhaseMarker = {
  kind: "TOC" | "TOD";
  lat: number;
  lon: number;
  altFt: number;
  nm: number;
  label: string;
};

export type RouteSceneConflictTick = {
  lat: number;
  lon: number;
  altFt: number;
  terrainFt: number;
  clearanceFt: number;
};

export type RouteSceneIllustrativeModel = {
  label: "Illustrative climb";
  points: [lat: number, lon: number, altFt: number][];
  badgePoint: [lat: number, lon: number, altFt: number];
  conflicts: RouteSceneConflictTick[];
  hasTerrainConflict: boolean;
};

export type RouteSceneModel = {
  pathPoints: [lat: number, lon: number, altFt: number][];
  waypointPins: RouteSceneWaypointPin[];
  phaseMarkers: RouteScenePhaseMarker[];
  illustrative: RouteSceneIllustrativeModel | null;
  enteredAreaIds: string[];
};

function pointAltAtNm(profile: RouteProfileResult, targetNm: number, fallbackFt: number): number {
  const samples = profile.samples;
  if (!samples.length) return fallbackFt;
  if (targetNm <= samples[0].distNm) return samples[0].plannedFt;
  const last = samples[samples.length - 1];
  if (targetNm >= last.distNm) return last.plannedFt;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].distNm <= targetNm) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const span = b.distNm - a.distNm;
  if (!(span > 1e-9)) return a.plannedFt;
  const frac = (targetNm - a.distNm) / span;
  return a.plannedFt + (b.plannedFt - a.plannedFt) * frac;
}

function waypointBadge(pt: RoutePlan["points"][number]): string | null {
  const access = facilityAccessLabel(pt);
  const kind = facilityKind(pt);
  if (access && kind !== "airport") return `${access} ${facilityKindLabel(pt)}`;
  if (access) return access;
  if (kind !== "airport") return facilityKindLabel(pt);
  return null;
}

/**
 * Pure, DOM-free builder converting a computed route plan, profile, crossings, and optional D-6
 * illustrative SID climb into unwrapped 3D scene primitives and D-5 emphasized area IDs.
 */
export function buildRouteSceneModel(input: RouteSceneInput): RouteSceneModel {
  const { plan, profile, crossings } = input;
  const pathPoints: [number, number, number][] = [];

  if (profile.samples.length >= 2) {
    let prevLon = profile.samples[0].lon;
    for (const s of profile.samples) {
      const lon = unwrapLonNear(s.lon, prevLon);
      prevLon = lon;
      pathPoints.push([s.lat, lon, s.plannedFt]);
    }
  } else if (plan.points.length >= 2) {
    let prevLon = plan.points[0].lon;
    for (const p of plan.points) {
      const lon = unwrapLonNear(p.lon, prevLon);
      prevLon = lon;
      pathPoints.push([p.lat, lon, p.elevFt ?? plan.cruiseFt]);
    }
  }

  const waypointPins: RouteSceneWaypointPin[] = [];
  let cumNm = 0;
  let prevPinLon = plan.points[0]?.lon ?? 0;
  for (let i = 0; i < plan.points.length; i++) {
    const p = plan.points[i];
    if (i > 0) {
      const prev = plan.points[i - 1];
      cumNm += geodesicNm(prev.lat, prev.lon, p.lat, p.lon);
    }
    const lon = i === 0 ? p.lon : unwrapLonNear(p.lon, prevPinLon);
    prevPinLon = lon;
    const altFt =
      profile.samples.length > 0
        ? pointAltAtNm(profile, cumNm, p.elevFt ?? plan.cruiseFt)
        : (p.elevFt ?? plan.cruiseFt);
    const role: RouteSceneWaypointPin["role"] =
      i === 0 ? "dep" : i === plan.points.length - 1 && plan.points.length > 1 ? "dest" : "wpt";
    waypointPins.push({
      index: i,
      lat: p.lat,
      lon,
      altFt,
      label: p.id || p.name,
      role,
      badge: waypointBadge(p),
    });
  }

  const phaseMarkers: RouteScenePhaseMarker[] = [];
  const refLon = waypointPins[0]?.lon ?? 0;
  if (profile.toc) {
    phaseMarkers.push({
      kind: "TOC",
      lat: profile.toc.lat,
      lon: unwrapLonNear(profile.toc.lon, refLon),
      altFt: profile.toc.altFt,
      nm: profile.toc.nm,
      label: `TOC ${Math.round(profile.toc.altFt).toLocaleString("en-US")}`,
    });
  }
  if (profile.tod) {
    phaseMarkers.push({
      kind: "TOD",
      lat: profile.tod.lat,
      lon: unwrapLonNear(profile.tod.lon, refLon),
      altFt: profile.tod.altFt,
      nm: profile.tod.nm,
      label: `TOD ${Math.round(profile.tod.altFt).toLocaleString("en-US")}`,
    });
  }

  let illustrative: RouteSceneIllustrativeModel | null = null;
  const rawIll = input.illustrativeClimb ?? profile.illustrativeClimb ?? null;
  if (rawIll && rawIll.points.length >= 2) {
    const illPts: [number, number, number][] = [];
    const conflicts: RouteSceneConflictTick[] = [];
    let pLon = unwrapLonNear(rawIll.points[0].lon, refLon);
    for (const pt of rawIll.points) {
      const lon = unwrapLonNear(pt.lon, pLon);
      pLon = lon;
      illPts.push([pt.lat, lon, pt.altFt]);
      if (pt.conflict && pt.terrainFt !== null && pt.clearanceFt !== null) {
        conflicts.push({
          lat: pt.lat,
          lon,
          altFt: pt.altFt,
          terrainFt: pt.terrainFt,
          clearanceFt: pt.clearanceFt,
        });
      }
    }
    const midIdx = Math.min(illPts.length - 1, Math.max(1, Math.floor(illPts.length / 2)));
    illustrative = {
      label: "Illustrative climb",
      points: illPts,
      badgePoint: illPts[midIdx],
      conflicts,
      hasTerrainConflict: rawIll.hasTerrainConflict,
    };
  }

  const enteredAreaIds: string[] = [];
  const seen = new Set<string>();
  for (const c of crossings) {
    if (c.kind === "CLASS_A" || !c.id || seen.has(c.id)) continue;
    seen.add(c.id);
    enteredAreaIds.push(c.id);
  }

  return {
    pathPoints,
    waypointPins,
    phaseMarkers,
    illustrative,
    enteredAreaIds,
  };
}

/** Disposes every geometry and material inside a Three.js subtree; returns counts for leak checks. */
export function disposeRouteObject(root: THREE.Object3D): { geometries: number; materials: number } {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === "function") {
      geos.add(mesh.geometry);
    }
    const rawMat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (rawMat) {
      for (const m of Array.isArray(rawMat) ? rawMat : [rawMat]) {
        if (m && typeof m.dispose === "function") mats.add(m);
      }
    }
  });
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
  return { geometries: geos.size, materials: mats.size };
}

export type RouteSceneTag = {
  el: HTMLElement;
  at: THREE.Vector3;
  pri: number;
  live: () => boolean;
  w: number;
  h: number;
  shown: boolean;
  tx: string;
  centered?: boolean;
};

export type RouteSceneLayerDeps = {
  world: THREE.Group;
  tagBox: HTMLElement;
  toMap: (lat: number, lon: number) => [x: number, z: number];
  groundAt: (x: number, z: number) => number;
  nm: (ft: number) => number;
  onDirty: () => void;
};

export type RouteSceneLayer = {
  readonly group: THREE.Group;
  readonly tags: RouteSceneTag[];
  update(input: RouteSceneInput | null): RouteSceneModel | null;
  clear(): { geometries: number; materials: number };
  dispose(): { geometries: number; materials: number };
};

function makeTagEl(cls: string, primary: string, secondary?: string | null): HTMLElement {
  const node = document.createElement("div");
  node.className = cls;
  const b = document.createElement("b");
  b.textContent = primary;
  node.append(b);
  if (secondary) {
    const span = document.createElement("span");
    span.className = "rt-badge";
    span.textContent = secondary;
    node.append(span);
  }
  node.style.visibility = "hidden";
  return node;
}

/**
 * Manages the 3D route path, translucent altitude curtain, waypoint stems/pins, TOC/TOD markers,
 * D-6 illustrative SID climb dashed ribbon + conflict ticks, and floating route tags.
 */
export function createRouteSceneLayer(deps: RouteSceneLayerDeps): RouteSceneLayer {
  const { world, tagBox, toMap, groundAt, nm, onDirty } = deps;
  const group = new THREE.Group();
  group.name = "skycake-route-overlay";
  world.add(group);
  const tags: RouteSceneTag[] = [];

  const toVec = (lat: number, lon: number, altFt: number): THREE.Vector3 => {
    const [x, z] = toMap(lat, lon);
    return new THREE.Vector3(x, nm(altFt), z);
  };

  const pushTag = (el: HTMLElement, at: THREE.Vector3, pri: number) => {
    tagBox.append(el);
    tags.push({
      el,
      at,
      pri,
      live: () => true,
      w: 0,
      h: 0,
      shown: false,
      tx: "",
    });
  };

  const addCurtain = (pts: THREE.Vector3[], color: number, opacity: number) => {
    if (pts.length < 2) return;
    const verts: number[] = [];
    const index: number[] = [];
    let n = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const steps = Math.max(1, Math.min(8, Math.ceil(a.distanceTo(b) / 0.8)));
      for (let s = 0; s <= steps; s++) {
        const p = a.clone().lerp(b, s / steps);
        const gy = groundAt(p.x, p.z) - 0.02;
        verts.push(p.x, p.y, p.z, p.x, gy, p.z);
        if (s < steps) index.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
        n += 2;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    geo.setIndex(index);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 0.15;
    group.add(mesh);
  };

  const addPolyline = (
    pts: THREE.Vector3[],
    color: number,
    options: { dashed?: boolean; linewidth?: number; outlineWidth?: number; dashSize?: number; gapSize?: number } = {},
  ) => {
    if (pts.length < 2) return;
    const positions = pts.flatMap((p) => [p.x, p.y, p.z]);
    const under = new Line2(
      new LineGeometry().setPositions(positions),
      new LineMaterial({
        color: ROUTE_OUTLINE_COLOR,
        linewidth: options.outlineWidth ?? 7.5,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }),
    );
    under.renderOrder = 0.24;

    const top = new Line2(
      new LineGeometry().setPositions(positions),
      new LineMaterial({
        color,
        linewidth: options.linewidth ?? 4.5,
        transparent: true,
        opacity: 1,
        dashed: Boolean(options.dashed),
        dashSize: options.dashSize ?? 0.4,
        gapSize: options.gapSize ?? 0.35,
      }),
    );
    top.renderOrder = 0.28;
    if (options.dashed) top.computeLineDistances();
    group.add(under, top);
  };

  const clear = (): { geometries: number; materials: number } => {
    const counts = disposeRouteObject(group);
    group.clear();
    for (const t of tags) t.el.remove();
    tags.length = 0;
    onDirty();
    return counts;
  };

  const update = (input: RouteSceneInput | null): RouteSceneModel | null => {
    clear();
    if (!input || input.plan.points.length === 0) return null;
    const model = buildRouteSceneModel(input);

    // 1. Main geodesic climb/cruise/descent route path + translucent altitude curtain.
    if (model.pathPoints.length >= 2) {
      const pathVecs = model.pathPoints.map(([lat, lon, alt]) => toVec(lat, lon, alt));
      addCurtain(pathVecs, ROUTE_COLOR, 0.14);
      addPolyline(pathVecs, ROUTE_COLOR, { linewidth: 4.5, outlineWidth: 7.5 });
    }

    // 2. Waypoint vertical stems, pins, and floating tags.
    const stemPositions: number[] = [];
    for (const pin of model.waypointPins) {
      const at = toVec(pin.lat, pin.lon, pin.altFt);
      const gy = groundAt(at.x, at.z);
      stemPositions.push(at.x, gy, at.z, at.x, at.y, at.z);

      const pinColor =
        pin.role === "dep" ? ROUTE_DEP_COLOR : pin.role === "dest" ? ROUTE_DEST_COLOR : ROUTE_COLOR;
      const pinMesh = new THREE.Mesh(
        new THREE.SphereGeometry(pin.role === "wpt" ? 0.22 : 0.3, 12, 8),
        new THREE.MeshBasicMaterial({ color: pinColor }),
      );
      pinMesh.position.copy(at);
      pinMesh.renderOrder = 0.32;
      group.add(pinMesh);

      const pri = pin.role === "dep" || pin.role === "dest" ? 0 : 1;
      const el = makeTagEl(`tag rt-pin rt-${pin.role}`, pin.label, pin.badge);
      pushTag(el, at, pri);
    }

    // 3. TOC & TOD phase markers.
    for (const m of model.phaseMarkers) {
      const at = toVec(m.lat, m.lon, m.altFt);
      const gy = groundAt(at.x, at.z);
      stemPositions.push(at.x, gy, at.z, at.x, at.y, at.z);
      const color = m.kind === "TOC" ? ROUTE_TOC_COLOR : ROUTE_TOD_COLOR;
      const marker = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.28, 0),
        new THREE.MeshBasicMaterial({ color }),
      );
      marker.position.copy(at);
      marker.renderOrder = 0.34;
      group.add(marker);

      const el = makeTagEl(`tag rt-phase rt-${m.kind.toLowerCase()}`, m.label);
      pushTag(el, at, 0.5);
    }

    if (stemPositions.length > 0) {
      const stems = new LineSegments2(
        new LineSegmentsGeometry().setPositions(stemPositions),
        new LineMaterial({ color: ROUTE_COLOR, linewidth: 1.5, transparent: true, opacity: 0.72 }),
      );
      stems.renderOrder = 0.22;
      group.add(stems);
    }

    // 4. D-6 Conditional Illustrative SID Climb Ribbon + explicit conflict ticks.
    if (model.illustrative && model.illustrative.points.length >= 2) {
      const illVecs = model.illustrative.points.map(([lat, lon, alt]) => toVec(lat, lon, alt));
      addCurtain(illVecs, ROUTE_ILLUSTRATIVE_COLOR, 0.08);
      addPolyline(illVecs, ROUTE_ILLUSTRATIVE_COLOR, {
        dashed: true,
        linewidth: 4.0,
        outlineWidth: 6.8,
        dashSize: 0.35,
        gapSize: 0.35,
      });

      const badgeAt = toVec(...model.illustrative.badgePoint);
      const illTag = makeTagEl(
        `tag rt-illustrative${model.illustrative.hasTerrainConflict ? " rt-conflict" : ""}`,
        model.illustrative.label,
        model.illustrative.hasTerrainConflict ? "Terrain conflict" : null,
      );
      pushTag(illTag, badgeAt, 0.2);

      if (model.illustrative.conflicts.length > 0) {
        const conflictStems: number[] = [];
        for (const c of model.illustrative.conflicts) {
          const at = toVec(c.lat, c.lon, c.altFt);
          const terrY = nm(c.terrainFt);
          conflictStems.push(at.x, Math.min(at.y, terrY), at.z, at.x, Math.max(at.y, terrY) + 0.25, at.z);
          const tick = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.24, 0),
            new THREE.MeshBasicMaterial({ color: ROUTE_CONFLICT_COLOR }),
          );
          tick.position.set(at.x, Math.max(at.y, terrY) + 0.15, at.z);
          tick.renderOrder = 0.36;
          group.add(tick);
        }
        const tickLines = new LineSegments2(
          new LineSegmentsGeometry().setPositions(conflictStems),
          new LineMaterial({ color: ROUTE_CONFLICT_COLOR, linewidth: 2.5, transparent: true, opacity: 0.95 }),
        );
        tickLines.renderOrder = 0.35;
        group.add(tickLines);
      }
    }

    tags.sort((a, b) => a.pri - b.pri);
    onDirty();
    return model;
  };

  const dispose = (): { geometries: number; materials: number } => {
    const counts = clear();
    world.remove(group);
    return counts;
  };

  return { group, tags, update, clear, dispose };
}
