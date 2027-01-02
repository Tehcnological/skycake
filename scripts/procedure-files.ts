import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";

const AIRPORT_ID_RE = /^[A-Z0-9]{3,4}$/;

/** Valid FAA/ICAO airport identifiers that are safe as bare JSON file stems. */
export function isValidAirportId(id: string): boolean {
  return AIRPORT_ID_RE.test(id);
}

/**
 * Resolves `<dir>/<id>.json` fail-closed: validates the identifier against `/^[A-Z0-9]{3,4}$/`
 * and asserts strict containment inside `dir` (rejecting `..`, path separators, and sibling prefixes).
 */
export function safeAirportJsonPath(dir: string, id: string): string {
  if (!isValidAirportId(id)) {
    throw new Error(`invalid airport identifier for file name: ${JSON.stringify(id)}`);
  }
  const baseDir = resolve(dir);
  const outPath = resolve(join(baseDir, `${id}.json`));
  const prefix = baseDir.endsWith(sep) ? baseDir : baseDir + sep;
  if (!outPath.startsWith(prefix)) {
    throw new Error(`airport output path escapes target directory: ${JSON.stringify(id)}`);
  }
  return outPath;
}

/**
 * Filters airport identifiers fail-closed BEFORE writing `<dir>/<id>.json`, enforcing strict
 * directory containment on every written file.
 */
export async function writeAirportProcedures<A extends { id: string }, P extends { airport: string }>(
  dir: string,
  airports: A[],
  procedures: P[],
): Promise<{ valid: A[]; rejected: A[] }> {
  const valid: A[] = [];
  const rejected: A[] = [];
  for (const a of airports) {
    if (isValidAirportId(a.id)) valid.push(a);
    else rejected.push(a);
  }
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  for (const a of valid) {
    const outPath = safeAirportJsonPath(dir, a.id);
    await writeFile(outPath, JSON.stringify(procedures.filter((p) => p.airport === a.id)));
  }
  return { valid, rejected };
}
