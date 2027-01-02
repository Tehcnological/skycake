// A scene: everything the view shows at one moment. Free roam starts from one; walkthrough steps and quiz questions
// each set one. resolve() fills in the defaults and checks every name against the area's data.
import { KINDS, chartsIn, drawn, modeOf, pickChart, resolveAreaId, type AirspaceFile, type ChartName, type Kind } from "./airspace.js";

export type ProcedureRef = { airport: string; name: string };
export type AreaRef = { area: string };
/** diagram: an airport diagram's area, by airport id. airport: an airport by id. */
export type Target = AreaRef | { fix: string } | { procedure: ProcedureRef } | { point: [lat: number, lon: number] } | { diagram: string } | { airport: string };
/** A procedure chart page. chart: the FAA's chart name as in charts/<airport>.json; page: 1-based. */
export type PlateRef = { airport: string; chart: string; page?: number };
export type Camera = "fit" | "top" | { frame: Target[]; tilt?: number } | { azimuth: number; tilt: number; distance: number; target: [lat: number, lon: number] };
export type Scene = {
  /** null: leave the camera where it is. */
  camera?: Camera | null;
  /** Raised; everything else lies flat on the chart. */
  raise?: (Kind | AreaRef)[];
  /** Any number at once. draw (leg by leg) plays in walkthroughs. */
  procedures?: (ProcedureRef & { draw?: boolean })[];
  /** Drawn emphasised; a highlighted area is raised too. */
  highlight?: Target[];
  /** A fixed spot, or flying a procedure for `seconds`. */
  airplane?: { at: [lat: number, lon: number, ft: number] } | { along: ProcedureRef; seconds: number };
  /** An airport id. */
  diagram?: string | null;
  height?: 1 | 4;
  tags?: boolean;
  /** "tac": the TAC over its own map area and the sectional outside it; "sectional": the sectional everywhere; "area": the IFR area chart over its own map and the low outside it; "low": the IFR low everywhere. */
  chart?: ChartName;
  /** Opens the plate panel to this chart in split; null closes it; left out, the panel stays as it is. */
  plate?: PlateRef | null;
};
/** What the viewer applies: every field filled in, names checked. raised holds area ids. keepRaised: the raised areas show
 * though the chart's rules would hide their kind (a lesson's Class B over the IFR chart its procedure picked). */
export type Resolved = { camera: Camera | null; raised: Set<string>; procedures: (ProcedureRef & { draw: boolean })[]; highlight: Target[]; airplane: Scene["airplane"] | null; diagram: string | null; height: 1 | 4; tags: boolean; chart: ChartName; keepRaised: boolean };

export class SceneError extends Error {}

export function resolve(scene: Scene, data: AirspaceFile): Resolved {
  const raised = new Set<string>(), known = new Set(data.areas.map((a) => a.id));
  for (const r of scene.raise ?? []) {
    if (typeof r === "string") {
      for (const a of data.areas) if (a.kind === r) raised.add(a.id);
    } else {
      const areaId = resolveAreaId(r.area, known);
      if (!known.has(areaId)) throw new SceneError(`no area ${r.area}`);
      raised.add(areaId);
    }
  }
  const procedures = (scene.procedures ?? []).map(({ airport, name, draw }) => {
    procedureOf({ airport, name }, data);
    return { airport, name, draw: draw ?? false };
  });
  const highlight = (scene.highlight ?? []).map((t) => {
    target(t, data, known);
    return "area" in t ? { area: resolveAreaId(t.area, known) } : t;
  });
  // A highlighted area stands up out of the chart: what a lesson or question is about is in 3D.
  for (const t of highlight) if ("area" in t) raised.add(t.area);
  const airplane = scene.airplane ?? null;
  if (airplane && "along" in airplane) procedureOf(airplane.along, data);
  if (airplane && "at" in airplane) {
    const [lat, lon] = airplane.at;
    const b = data.bounds;
    if (lat < b.s || lat > b.n || lon < b.w || lon > b.e) throw new SceneError(`airplane at ${lat}, ${lon} is outside the area`);
  }
  const diagram = scene.diagram ?? null;
  if (diagram !== null && !data.airports.find((a) => a.id === diagram)?.diagram) throw new SceneError(`no diagram for ${diagram}`);
  const plate = scene.plate;
  if (plate) {
    target({ airport: plate.airport }, data, known);
    if (plate.page !== undefined && !(Number.isInteger(plate.page) && plate.page >= 1)) throw new SceneError(`plate page ${plate.page} is not a page number`);
  }
  let camera = scene.camera;
  if (camera && typeof camera === "object" && "frame" in camera) {
    const frame = camera.frame.map((t) => {
      target(t, data, known);
      return "area" in t ? { area: resolveAreaId(t.area, known) } : t;
    });
    camera = { ...camera, frame };
  }
  // A scene that shows or flies a procedure and names no chart is on an IFR chart, with what it raises still shown.
  const ifr = scene.chart === undefined && (procedures.length > 0 || !!(airplane && "along" in airplane)) ? chartsIn(data.charts, "ifr")[0] : undefined;
  const chart = pickChart(data.charts, scene.chart ?? ifr);
  return { camera: camera === undefined ? "fit" : camera, raised, procedures, highlight, airplane, diagram, height: scene.height ?? 1, tags: scene.tags ?? true, chart, keepRaised: !!ifr && modeOf(chart) === "ifr" };
}

function procedureOf({ airport, name }: ProcedureRef, data: AirspaceFile) {
  if (!data.airports.find((a) => a.id === airport)?.procedures.some((p) => p.name === name)) throw new SceneError(`no procedure ${name} at ${airport}`);
}

function target(t: Target, data: AirspaceFile, known?: ReadonlySet<string>) {
  if ("area" in t) {
    const ids = known ?? new Set(data.areas.map((a) => a.id));
    if (!ids.has(resolveAreaId(t.area, ids))) throw new SceneError(`no area ${t.area}`);
  }
  if ("airport" in t && !data.airports.some((a) => a.id === t.airport)) throw new SceneError(`no airport ${t.airport}`);
  if ("procedure" in t) procedureOf(t.procedure, data);
  if ("diagram" in t && !data.airports.find((a) => a.id === t.diagram)?.diagram) throw new SceneError(`no diagram for ${t.diagram}`);
}

/** The scene without playback (highlight, airplane, draw) or its chart: free roam gets a still scene, panel closed. */
export function stripPlayback(scene: Scene): Scene {
  const { highlight, airplane, plate, ...rest } = scene;
  return scene.procedures ? { ...rest, procedures: scene.procedures.map(({ airport, name }) => ({ airport, name })) } : rest;
}

/**
 * The chart for step or item `i`, whatever way the student came to it: its own plate, else the nearest earlier one's
 * (null closes the panel); none earlier closes it too.
 */
export function inheritedPlate(scenes: (Scene | undefined)[], i: number): PlateRef | null {
  for (let j = i; j >= 0; j--) {
    const p = scenes[j]?.plate;
    if (p !== undefined) return p;
  }
  return null;
}

/** Procedures the camera frames that the scene does not show: their files load for framing only. */
export function framedOnly(scene: Scene): ProcedureRef[] {
  const cam = scene.camera;
  if (!cam || typeof cam !== "object" || !("frame" in cam)) return [];
  const shown = scene.procedures ?? [];
  const out: ProcedureRef[] = [];
  for (const t of cam.frame) {
    if (!("procedure" in t)) continue;
    const { airport, name } = t.procedure;
    if (![...shown, ...out].some((p) => p.airport === airport && p.name === name)) out.push({ airport, name });
  }
  return out;
}

/** Every procedure a scene loads: drawn, framed only, and the one the airplane flies. */
export const sceneRefs = (scene: Scene): ProcedureRef[] => [...(scene.procedures ?? []), ...framedOnly(scene), ...(scene.airplane && "along" in scene.airplane ? [scene.airplane.along] : [])];

/**
 * The scene without each field that names something the data lacks, so the rest still shows; warn() says what was
 * left out. hasFix: whether a fix name is known (fixes live in the procedure files, which resolve() does not read).
 */
export function usable(scene: Scene, data: AirspaceFile, hasFix: (name: string) => boolean, warn: (message: string) => void): Scene {
  const out = { ...scene };
  for (const k of Object.keys(scene) as (keyof Scene)[]) {
    try {
      resolve({ [k]: scene[k] } as Scene, data);
      const cam = scene.camera;
      const targets = k === "highlight" ? (scene.highlight ?? []) : k === "camera" && cam && typeof cam === "object" && "frame" in cam ? cam.frame : [];
      for (const t of targets) if ("fix" in t && !hasFix(t.fix)) throw new SceneError(`no fix ${t.fix}`);
    } catch (e) {
      if (!(e instanceof SceneError)) throw e;
      warn(`${e.message}; leaving out the scene's ${k}`);
      delete out[k];
    }
  }
  return out;
}

/** Free roam's first view: every airspace type in the area raised, the whole chart in view. */
export function freeRoamScene(data: AirspaceFile): Scene {
  return { camera: "fit", raise: KINDS.filter((k) => drawn(k) && data.areas.some((a) => a.kind === k)) };
}

/** mount()'s older options as a first scene; undefined when none is given. */
export function shorthand(o: { types?: Kind[]; airport?: string; approach?: string }, data: AirspaceFile): Scene | undefined {
  if (!o.types && !o.airport && !o.approach) return undefined;
  const scene: Scene = { camera: "fit", raise: o.types ?? freeRoamScene(data).raise };
  const airport = o.airport ?? "KPHX";
  if (o.approach) {
    scene.procedures = [{ airport, name: o.approach }];
    scene.camera = { frame: [{ procedure: { airport, name: o.approach } }] };
  }
  return scene;
}

/**
 * The first scene from mount()'s options. A name the data no longer has (an FAA cycle renamed an approach, a typo)
 * falls back to free roam's first view, and warn() says why, so the embed still works.
 */
export function firstScene(o: { scene?: Scene; types?: Kind[]; airport?: string; approach?: string }, data: AirspaceFile, warn: (message: string) => void): Scene {
  // A scene can come from a link (SkyCake Viewer's ?scene=), so anything that is not a plain object, or that resolve()
  // trips over, is set aside the same way.
  if (o.scene !== undefined && (typeof o.scene !== "object" || o.scene === null || Array.isArray(o.scene))) {
    warn("skycake: the scene is not an object; showing the whole chart instead");
    return freeRoamScene(data);
  }
  const scene = o.scene ?? shorthand(o, data) ?? freeRoamScene(data);
  try {
    resolve(scene, data);
    return scene;
  } catch (e) {
    warn(`skycake: ${e instanceof SceneError ? e.message : `the scene could not be read (${String(e)})`}; showing the whole chart instead`);
    return freeRoamScene(data);
  }
}
