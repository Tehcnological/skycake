// Free roam's search box finds airports by id or name ("kiwa", "gateway") and procedures by name ("25L", "bnyrd");
// airports are also picked from a list or by tapping their tag on the chart. An airport lists every procedure there. Results are grouped by airport, then Approaches,
// Arrivals, Departures.
import type { Airport, ProcType } from "./procedure.js";

export type Hit = { airport: string; procedure: { type: ProcType; name: string } };
export type Group = { airport: string; type: ProcType; hits: Hit[] };

const ORDER: ProcType[] = ["IAP", "STAR", "SID"];
const squash = (s: string) => s.toUpperCase().replace(/\s+/g, "");

type IndexedProc = { name: string; sq: string };
type IndexedAirport = {
  a: Airport;
  id: string;
  nameUp: string;
  parts: string[];
  procs: Record<ProcType, IndexedProc[]>;
};

const airportCache = new WeakMap<Airport, IndexedAirport>();
const listCache = new WeakMap<Airport[], { len: number; withProcs: IndexedAirport[] }>();

function indexAirport(a: Airport): IndexedAirport {
  let cached = airportCache.get(a);
  if (!cached) {
    const nameUp = a.name.toUpperCase();
    const procs: Record<ProcType, IndexedProc[]> = { IAP: [], STAR: [], SID: [] };
    for (let i = 0; i < a.procedures.length; i++) {
      const p = a.procedures[i];
      procs[p.type].push({ name: p.name, sq: squash(p.name) });
    }
    cached = { a, id: a.id, nameUp, parts: nameUp.split(/[^A-Z0-9]+/), procs };
    airportCache.set(a, cached);
  }
  return cached;
}

function indexList(airports: Airport[]): IndexedAirport[] {
  const cached = listCache.get(airports);
  if (cached && cached.len === airports.length) return cached.withProcs;
  const withProcs: IndexedAirport[] = [];
  for (let i = 0; i < airports.length; i++) {
    const a = airports[i];
    if (a.procedures.length > 0) withProcs.push(indexAirport(a));
  }
  listCache.set(airports, { len: airports.length, withProcs });
  return withProcs;
}

function groupsIndexed(ia: IndexedAirport, q: string | null, limit = Infinity): Group[] {
  const out: Group[] = [];
  let left = limit;
  for (let oi = 0; oi < ORDER.length && left > 0; oi++) {
    const type = ORDER[oi];
    const list = ia.procs[type];
    if (!list.length) continue;
    const hits: Hit[] = [];
    for (let i = 0; i < list.length && hits.length < left; i++) {
      const p = list[i];
      if (q === null || p.sq.includes(q)) hits.push({ airport: ia.id, procedure: { type, name: p.name } });
    }
    if (!hits.length) continue;
    out.push({ airport: ia.id, type, hits });
    left -= hits.length;
  }
  return out;
}

/** Airports with procedures that the query names: the id first (IWA finds KIWA), then a name with every word of it. */
export function findAirports(query: string, airports: Airport[], limit = 8): Airport[] {
  const q = query.trim().toUpperCase(), words = q.split(/[^A-Z0-9]+/).filter(Boolean);
  if (q.length < 2 || !words.length) return [];
  const kq = `K${q}`;
  const indexed = indexList(airports);
  const scored: { a: Airport; r: number }[] = [];
  for (let i = 0; i < indexed.length; i++) {
    const ia = indexed[i];
    const idRank = ia.id === q || ia.id === kq ? 0 : ia.id.startsWith(q) || ia.id.startsWith(kq) ? 1 : 9;
    let nameRank = 9;
    if (idRank > 2) {
      if (ia.nameUp.startsWith(q)) nameRank = 2;
      else if (words.every((w) => ia.parts.some((p) => p.startsWith(w)))) nameRank = 3;
    }
    const r = idRank < nameRank ? idRank : nameRank;
    if (r < 9) scored.push({ a: ia.a, r });
  }
  scored.sort((x, y) => x.r - y.r);
  const out: Airport[] = [];
  const n = Math.min(limit, scored.length);
  for (let i = 0; i < n; i++) out.push(scored[i].a);
  return out;
}

/** Procedures whose name contains the query, at most `limit` across all airports. */
export function search(query: string, airports: Airport[], limit = 30): Group[] {
  const q = squash(query);
  if (!q) return [];
  const indexed = indexList(airports);
  const out: Group[] = [];
  let left = limit;
  for (let i = 0; i < indexed.length && left > 0; i++) {
    const gs = groupsIndexed(indexed[i], q, left);
    for (let j = 0; j < gs.length; j++) {
      out.push(gs[j]);
      left -= gs[j].hits.length;
    }
  }
  return out;
}

/** The airports to pick from: those with procedures, by id. */
export function airportList(airports: Airport[]): Airport[] {
  return indexList(airports).map((ia) => ia.a).sort((a, b) => a.id.localeCompare(b.id));
}

/** Every procedure at one airport. */
export function proceduresAt(airport: Airport): Group[] {
  return groupsIndexed(indexAirport(airport), null);
}
