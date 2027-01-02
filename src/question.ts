// A question: what it asks, how an answer is scored, and the scenes it shows. Pure; card.ts draws it.
import { LEGACY_AREA_IDS, resolveAreaId, type AirspaceFile } from "./airspace.js";
import { nm } from "./cifp.js";
import type { Procedure } from "./procedure.js";
import type { AreaRef, Scene, Target } from "./scene.js";

/** answerArea: an area the reveal raises though the question never names it (a generated airplane point's class area).
 * also: on a find question for an area, other areas that are right too (every piece of the Phoenix Class B). */
/** Plate choice regions in image coordinates, normalized to 0–1, in the same order as choices. */
export type PlateRegion = [left: number, top: number, right: number, bottom: number];

export type Question = { id?: string; prompt: string; scene?: Scene; explanation?: string; hint?: string; answerArea?: string } & (
  | { type: "find"; answer: Target; also?: string[] }
  | { type: "read" | "airplane" | "procedure"; choices: string[]; answer: number; plateRegions?: PlateRegion[] }
  | { type: "read"; number: { answer: number; tolerance: number; unit?: string } }
);
export type Answer = { choice: number } | { number: number } | { area: string | null; at: [lat: number, lon: number] | null };
/** A fix or airport's position; the caller builds it from the area's airports, waypoints and loaded procedure fixes. */
export type Locate = (t: Target) => [lat: number, lon: number] | null;

export function plateChoice(regions: PlateRegion[], [x, y]: [number, number]): number {
  return regions.findIndex(([left, top, right, bottom]) => x >= left && x <= right && y >= top && y <= bottom);
}

/** Locate from the area: a fix in the loaded procedures or the area's waypoints, an airport, a point. */
export const locator = (data: Pick<AirspaceFile, "airports" | "waypoints">, procedures: Procedure[]): Locate => (t) => {
  if ("point" in t) return t.point;
  const p = "airport" in t ? data.airports.find((a) => a.id === t.airport) : "fix" in t ? (procedures.flatMap((x) => x.fixes).find((f) => f.name === t.fix) ?? data.waypoints.find((w) => w.name === t.fix)) : undefined;
  return p ? [p.lat, p.lon] : null;
};

const FIND_NM = 1.5;
const CANONICAL_LEGACY_IDS: ReadonlySet<string> = new Set(Object.values(LEGACY_AREA_IDS));
const normalizeAreaId = (id: string) => resolveAreaId(id, CANONICAL_LEGACY_IDS);

/** A malformed question (one validateQuiz would reject) scores false with a warning: the quiz goes on. */
export function score(q: Question, a: Answer, locate: Locate): boolean {
  try {
    if ("choices" in q) return "choice" in a && a.choice === q.answer;
    if ("number" in q) return "number" in a && Math.abs(a.number - q.number.answer) <= q.number.tolerance;
    if (!("area" in a)) return false;
    if ("area" in q.answer) {
      if (a.area === null) return false;
      const tapped = normalizeAreaId(a.area);
      const matches = (expected: string) => tapped === normalizeAreaId(expected);
      return matches(q.answer.area) || !!q.also?.some(matches);
    }
    const p = locate(q.answer);
    return !!(p && a.at && nm(p[0], p[1], a.at[0], a.at[1]) <= FIND_NM);
  } catch (e) {
    console.warn(`skycake: cannot score "${q?.prompt}": ${e instanceof Error ? e.message : e}`);
    return false;
  }
}

/** A typed number in US style: commas and spaces dropped ("3,000" is 3000); null when it is not a number. */
export function typedNumber(text: string): number | null {
  const t = text.replace(/[,\s]/g, "");
  const n = Number(t);
  return t && Number.isFinite(n) ? n : null;
}

const around = (lat: number, lon: number): Target[] => {
  const dLat = 5 / 60;
  const dLon = dLat / Math.cos((lat * Math.PI) / 180);
  return [[lat + dLat, lon], [lat - dLat, lon], [lat, lon + dLon], [lat, lon - dLon]].map((point) => ({ point: point as [number, number] }));
};

function defaults(q: Question): Scene {
  const flat = { raise: [], tags: false };
  const top = { camera: "top" as const, ...flat };
  // Fix tags on for a fix answer: the keyboard list only offers fixes whose tags show.
  // A fix is looked for on its procedure, framed from above; an area on the whole chart.
  const procs = q.scene?.procedures ?? [];
  if (q.type === "find" && q.answer && "fix" in q.answer) return { ...top, ...(procs.length && { camera: { frame: procs.map(({ airport, name }) => ({ procedure: { airport, name } })), tilt: 90 } }), tags: true };
  if (q.type === "find") return top;
  if (q.type === "procedure") return q.scene?.procedures?.length ? { camera: { frame: q.scene.procedures.map((procedure) => ({ procedure: { airport: procedure.airport, name: procedure.name } })) } } : {};
  const plane = q.scene?.airplane;
  // At an angle, so the airplane's height above the ground shows.
  if (plane && "at" in plane) return { camera: { frame: around(plane.at[0], plane.at[1]), tilt: 50 }, ...flat };
  // The area asked about stands up out of the chart, four times as tall, seen at an angle; its tags stay off, so the
  // chart is read.
  if (q.type === "read" && q.scene?.highlight?.length) return { camera: { frame: q.scene.highlight, tilt: 40 }, raise: q.scene.highlight.filter((t): t is AreaRef => "area" in t), height: 4, tags: false };
  return top;
}

/** The type's default scene with the question's own fields laid over it. */
export const questionScene = (q: Question): Scene => ({ ...defaults(q), ...q.scene });

/** After the answer: the answer raised, tags on, tilted to 3D on the frame the question showed. */
export function revealScene(q: Question): Scene {
  const s = questionScene(q);
  const areas = (ts: Target[]) => ts.filter((t): t is AreaRef => "area" in t);
  const answer = q.type === "find" && q.answer ? [q.answer, ...(q.also ?? []).map((area) => ({ area }))] : [];
  const raise = areas([...answer, ...(q.scene?.highlight ?? []), ...(q.answerArea ? [{ area: q.answerArea }] : [])]);
  const frame = s.camera && typeof s.camera === "object" && "frame" in s.camera ? s.camera.frame : [...answer, ...(q.scene?.highlight ?? [])];
  return { ...s, raise, tags: true, camera: frame.length ? { frame, tilt: 32 } : s.camera };
}
