// Quiz questions drawn from the FAA data: seeded and pure, so the same seed asks the same questions. Every answer and
// every wrong choice comes from the area's airspace, terrain and procedures; the class rules live in airclass.ts.
import { areaCeilingText, areaFloorText, ceilingFtAt, deepest, floorFtAt, groundOf, hundreds, inArea, isSurface, KINDS, tappable as canTap, type AirspaceFile, type Area, type Kind } from "./airspace.js";
import { classAt, groundFt, nearBoundary, needs } from "./airclass.js";
import { flightLine } from "./fly.js";
import type { Procedure } from "./procedure.js";
import type { Question } from "./question.js";
import { LABELS, type Labels } from "./ui.js";

export type Rng = () => number;
export type QuestionType = "find" | "read" | "airplane" | "procedure";
/** kinds: the area kinds that may be asked about (default all). airports: the airports whose procedures may be asked about (default all). facts: the answer card's line (default LABELS.facts). */
export type Gen = { data: AirspaceFile; grid: Int16Array | null; procedures: Procedure[]; ask: Labels["ask"]; kinds?: Kind[]; airports?: string[]; facts?: Labels["facts"] };
type Made = Question & { facts: string | null };

/** mulberry32 */
export function seeded(seed: number): Rng {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const shuffled = <T>(xs: T[], rng: Rng): T[] => {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** The right choice among up to 3 distinct wrong ones, in random order; null with no wrong choice to offer. */
function choose(right: string, wrong: string[], rng: Rng): { choices: string[]; answer: number } | null {
  const w = [...new Set(wrong)].filter((x) => x !== right).slice(0, 3);
  if (!w.length) return null;
  const choices = shuffled([right, ...w], rng);
  return { choices, answer: choices.indexOf(right) };
}

/** The answer card's line for an area: its name, floor and ceiling ("CHANDLER CLASS D · SFC to 3,900"). */
export const areaFacts = (facts: Labels["facts"], data: AirspaceFile, a: Area) => facts(a.name, areaFloorText(a, groundOf(a, data)), areaCeilingText(a, groundOf(a, data)));
const factsOf = (g: Gen, a: Area) => areaFacts(g.facts ?? LABELS.facts, g.data, a);
const allowed = (g: Gen) => g.data.areas.filter((a) => (g.kinds ?? KINDS).includes(a.kind));
const procs = (g: Gen) => g.procedures.filter((p) => !g.airports || g.airports.includes(p.airport));
const sceneOf = (p: Procedure) => ({ procedures: [{ airport: p.airport, name: p.name }] });

function find(g: Gen, rng: Rng): Made | null {
  // Only volumes can be tapped. Names are drawn evenly, not pieces: Phoenix B has 21.
  const tappable = allowed(g).filter((a) => canTap(a.kind));
  const areas = [...new Set(tappable.map((a) => a.name))];
  const ps = procs(g).filter((p) => p.fixes.some((f) => p.fixes.filter((o) => o.name === f.name).length === 1));
  if (ps.length && (!areas.length || rng() < 0.5)) {
    const p = ps[Math.floor(rng() * ps.length)];
    // By role about half the time, where the procedure has one: the student finds the FAF or MAP from the picture.
    const roles = (["FAF", "MAP"] as const).flatMap((role) => p.fixes.filter((f) => f.role === role).slice(0, 1).map((f) => ({ role, fix: f.name })));
    if (roles.length && rng() < 0.5) {
      const { role, fix } = roles[Math.floor(rng() * roles.length)];
      return { type: "find", prompt: (role === "FAF" ? g.ask.findFaf : g.ask.findMap)(p.name), answer: { fix }, scene: { ...sceneOf(p), tags: true }, facts: null };
    }
    const ones = p.fixes.filter((f) => p.fixes.filter((o) => o.name === f.name).length === 1);
    const fix = ones[Math.floor(rng() * ones.length)].name;
    return { type: "find", prompt: g.ask.findFix(fix), answer: { fix }, scene: { ...sceneOf(p), tags: true }, facts: null };
  }
  if (!areas.length) return null;
  const name = areas[Math.floor(rng() * areas.length)];
  const pieces = tappable.filter((a) => a.name === name);
  const others = (xs: Area[], one: Area) => (xs.length > 1 ? { also: xs.filter((x) => x !== one).map((x) => x.id) } : {});
  // A name in many pieces is asked two ways: any piece (beginner), or, where the chart prints both altitudes (B, C), the
  // piece at those altitudes (advanced).
  if (pieces.length === 1 || !READS.floor.includes(pieces[0].kind) || rng() < 0.5) {
    if (pieces.length === 1) return { type: "find", prompt: g.ask.findArea(name), answer: { area: pieces[0].id }, facts: factsOf(g, pieces[0]) };
    const lowPiece = pieces.reduce((a, b) => (b.floor < a.floor ? b : a));
    const highPiece = pieces.reduce((a, b) => (b.ceiling > a.ceiling ? b : a));
    const floorStr = pieces.some((x) => isSurface(x, groundOf(x, g.data))) ? "SFC" : areaFloorText(lowPiece, groundOf(lowPiece, g.data));
    const ceilStr = pieces.some((x) => x.ceilRef === "UNLTD") ? "UNLTD" : areaCeilingText(highPiece, groundOf(highPiece, g.data));
    return { type: "find", prompt: g.ask.findArea(name), answer: { area: pieces[0].id }, ...others(pieces, pieces[0]), facts: (g.facts ?? LABELS.facts)(name, floorStr, ceilStr) };
  }
  const p = pieces[Math.floor(rng() * pieces.length)];
  const same = pieces.filter((x) => x.floor === p.floor && x.ceiling === p.ceiling);
  return { type: "find", prompt: g.ask.findPiece(name, areaFloorText(p, groundOf(p, g.data)), areaCeilingText(p, groundOf(p, g.data))), answer: { area: p.id }, ...others(same, p), facts: factsOf(g, p) };
}

const middles = new WeakMap<Area, number[]>();
const middle = (a: Area) => middles.get(a) ?? (middles.set(a, deepest(a.rings[0], a.holes?.[0])), middles.get(a)!);
const CLASSES = ["B", "C", "D", "E"];
/** The kinds whose floor or ceiling is asked: one charted and meaningful (a Class D floor is the surface). */
const READS = { floor: ["B", "C"], ceiling: ["B", "C", "D"] };

function read(g: Gen, rng: Rng): Made | null {
  const { data, ask } = g;
  const areas = allowed(g);
  for (const sub of shuffled(["floor", "ceiling", "cls"] as const, rng)) {
    for (const a of shuffled(areas, rng)) {
      let made: { choices: string[]; answer: number } | null;
      if (sub === "cls") {
        if (!CLASSES.includes(a.kind)) continue;
        made = choose(a.kind, shuffled(data.areas.map((x) => x.kind).filter((k) => CLASSES.includes(k)), rng), rng);
      } else {
        if (!READS[sub].includes(a.kind)) continue;
        const show = (x: Area) => hundreds(x[sub], groundOf(x, data), sub === "floor" ? x.floorRef : x.ceilRef, sub === "floor" ? x.floorAgl : x.ceilAgl);
        const [y, x] = middle(a);
        const away = (o: Area) => Math.hypot(middle(o)[0] - y, middle(o)[1] - x);
        const near = data.areas.filter((o) => o.kind === a.kind && o !== a).sort((p, q) => away(p) - away(q));
        made = choose(show(a), near.map(show), rng);
      }
      if (made) return { type: "read", prompt: ask[sub], scene: { highlight: [{ area: a.id }] }, ...made, facts: factsOf(g, a) };
    }
  }
  return null;
}

/** An area's outline box, inside the data's bounds. */
function boxOf(data: AirspaceFile, a: Area) {
  const ys = a.rings.flat().map((p) => p[0]), xs = a.rings.flat().map((p) => p[1]);
  return { s: Math.max(data.bounds.s, Math.min(...ys)), n: Math.min(data.bounds.n, Math.max(...ys)), w: Math.max(data.bounds.w, Math.min(...xs)), e: Math.min(data.bounds.e, Math.max(...xs)) };
}

function airplane(g: Gen, rng: Rng): Made | null {
  const { data, grid, ask } = g;
  // A uniform draw is nearly all Class E, so about half the questions aim inside a B, C or D area's slab (decided once
  // per question, as aimed draws are skipped more often); after 100 misses the draw goes uniform.
  const targets = allowed(g).filter((a) => ["B", "C", "D"].includes(a.kind));
  const aim = targets.length > 0 && rng() < 0.5;
  for (let i = 0; i < 200; i++) {
    const t = aim && i < 100 ? targets[Math.floor(rng() * targets.length)] : null;
    const { s, w, n, e } = t ? boxOf(data, t) : data.bounds;
    const [lat, lon] = [s + rng() * (n - s), w + rng() * (e - w)];
    if (t && !inArea(t, lat, lon)) continue;
    const localG = groundFt(data, grid, lat, lon);
    const ground = Math.ceil((localG + 500) / 100) * 100;
    const tFloor = t ? floorFtAt(t, localG, data.ground) : ground;
    const [lo, hi] = t ? [Math.max(ground, Math.ceil(tFloor / 100) * 100), Math.min(17500, ceilingFtAt(t, localG))] : [ground, 17500];
    if (lo >= hi) continue;
    const ft = lo + Math.floor((rng() * (hi - lo)) / 100) * 100;
    if (nearBoundary(data, grid, lat, lon, ft)) continue;
    const c = classAt(data, grid, lat, lon, ft);
    const area = data.areas.find((a) => a.id === c.area);
    const base = { type: "airplane" as const, scene: { airplane: { at: [lat, lon, ft] as [number, number, number] } }, facts: area ? factsOf(g, area) : null, ...(area && { answerArea: area.id }) };
    const kind = (["class", "clearance", "radio", "transponder"] as const)[Math.floor(rng() * 4)];
    if (kind === "class") return { ...base, prompt: ask.airplaneClass, ...choose(c.kind, shuffled(["B", "C", "D", "E", "G"], rng), rng)! };
    return { ...base, prompt: ask[kind], choices: [ask.yes, ask.no], answer: needs(c, ft)[kind] ? 0 : 1 };
  }
  return null;
}

/** The fix names along points, in order. */
const named = (p: Procedure, pts: Procedure["paths"][number]["pts"]) => {
  const names = pts.map((pt) => p.fixes.find((f) => Math.abs(f.lat - pt[0]) < 1e-4 && Math.abs(f.lon - pt[1]) < 1e-4)?.name);
  return names.filter((x): x is string => !!x).filter((x, i, a) => x !== a[i - 1]); // a hold repeats its fix
};
/** Fixes with more than one next fix across the paths, missed approach aside: where transitions split, "after" has no one answer. */
const splits = (p: Procedure) => {
  const next = new Map<string, Set<string>>();
  for (const path of p.paths) if (path.seg !== "missed") named(p, path.pts).forEach((x, i, a) => i && next.set(a[i - 1], (next.get(a[i - 1]) ?? new Set()).add(x)));
  return new Set([...next].filter(([, v]) => v.size > 1).map(([k]) => k));
};

function procedure(g: Gen, rng: Rng): Made | null {
  const { ask } = g;
  for (const p of shuffled(procs(g), rng)) {
    const names = p.fixes.map((f) => f.name);
    const once = (n: string) => names.filter((x) => x === n).length === 1;
    const make = (prompt: string, right: string, wrong: string[]): Made | null => {
      const c = choose(right, shuffled(wrong, rng), rng);
      return c && { type: "procedure", prompt, scene: sceneOf(p), ...c, facts: null };
    };
    const line = named(p, flightLine(p));
    const split = splits(p);
    const subs = {
      alt: () => {
        const f = shuffled(p.fixes.filter((x) => x.alt && once(x.name)), rng)[0];
        return f && make(ask.altAt(f.name), f.alt!, p.fixes.map((x) => x.alt).filter((x): x is string => !!x));
      },
      after: () => {
        const i = shuffled(line.map((_, k) => k).filter((k) => k < line.length - 1 && once(line[k]) && !split.has(line[k])), rng)[0];
        return i === undefined ? null : make(ask.after(line[i]), line[i + 1], names.filter((x) => x !== line[i]));
      },
      faf: () => {
        const f = p.fixes.find((x) => x.role === "FAF");
        return f && make(ask.faf, f.name, names);
      },
      missed: () => {
        const f = p.fixes.find((x) => x.seg === "missed");
        // Wrong choices leave out the MAP and every other missed approach fix (the hold is on the missed approach too).
        return f && make(ask.missed, f.name, p.fixes.filter((x) => x.role !== "MAP" && x.seg !== "missed").map((x) => x.name));
      },
    };
    for (const k of shuffled(Object.keys(subs) as (keyof typeof subs)[], rng)) {
      const q = subs[k]();
      if (q) return q;
    }
  }
  return null;
}

/** One question of the type, or null when the filters leave nothing to ask. */
export function generate(type: QuestionType, g: Gen, rng: Rng): Made | null {
  return { find, read, airplane, procedure }[type](g, rng);
}
