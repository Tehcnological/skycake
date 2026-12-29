// Free roam's search box finds airports by id or name ("kiwa", "gateway") and procedures by name ("25L", "bnyrd");
// airports are also picked from a list or by tapping their tag on the chart. An airport lists every procedure there. Results are grouped by airport, then Approaches,
// Arrivals, Departures.
import type { Airport, ProcType } from "./procedure.js";

export type Hit = { airport: string; procedure: { type: ProcType; name: string } };
export type Group = { airport: string; type: ProcType; hits: Hit[] };

const ORDER: ProcType[] = ["IAP", "STAR", "SID"];
const squash = (s: string) => s.toUpperCase().replace(/\s+/g, "");

function groups(a: Airport, match: (name: string) => boolean, limit = Infinity): Group[] {
  const out: Group[] = [];
  let left = limit;
  for (const type of ORDER) {
    const hits = a.procedures.filter((p) => p.type === type && match(p.name)).slice(0, left).map((p) => ({ airport: a.id, procedure: { type, name: p.name } }));
    if (!hits.length) continue;
    out.push({ airport: a.id, type, hits });
    left -= hits.length;
  }
  return out;
}

/** Airports with procedures that the query names: the id first (IWA finds KIWA), then a name with every word of it. */
export function findAirports(query: string, airports: Airport[], limit = 8): Airport[] {
  const q = query.trim().toUpperCase(), words = q.split(/[^A-Z0-9]+/).filter(Boolean);
  if (q.length < 2 || !words.length) return [];
  const rank = (a: Airport) => {
    const id = a.id === q || a.id === `K${q}` ? 0 : a.id.startsWith(q) || a.id.startsWith(`K${q}`) ? 1 : 9;
    const name = a.name.toUpperCase(), parts = name.split(/[^A-Z0-9]+/);
    return Math.min(id, name.startsWith(q) ? 2 : words.every((w) => parts.some((p) => p.startsWith(w))) ? 3 : 9);
  };
  return airports.filter((a) => a.procedures.length).map((a) => ({ a, r: rank(a) })).filter((x) => x.r < 9).sort((x, y) => x.r - y.r).slice(0, limit).map((x) => x.a);
}

/** Procedures whose name contains the query, at most `limit` across all airports. */
export function search(query: string, airports: Airport[], limit = 30): Group[] {
  const q = squash(query);
  if (!q) return [];
  const out: Group[] = [];
  for (const a of airports) {
    const left = limit - out.reduce((n, g) => n + g.hits.length, 0);
    if (left <= 0) break;
    out.push(...groups(a, (name) => squash(name).includes(q), left));
  }
  return out;
}

/** The airports to pick from: those with procedures, by id. */
export function airportList(airports: Airport[]): Airport[] {
  return airports.filter((a) => a.procedures.length > 0).sort((a, b) => a.id.localeCompare(b.id));
}

/** Every procedure at one airport. */
export function proceduresAt(airport: Airport): Group[] {
  return groups(airport, () => true);
}
