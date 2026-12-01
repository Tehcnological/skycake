# Fix Symbols and Speed Limits Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every shown procedure fix gets an FAA chart symbol, fix tags gain the CIFP speed limit, and text tags open only when zoomed in, pointed at, tapped, highlighted, or during a question.

**Architecture:** The data build reads two more things per fix from the CIFP (`kind`, `speed`) into the procedure JSON. The viewer adds a small SVG symbol tag per fix to the existing tag layer, placed before every other tag so tags yield to symbols, and gates each fix's text tag through one pure rule.

**Tech Stack:** TypeScript, three.js, node:test via tsx.

**Spec:** `docs/superpowers/specs/2026-11-30-fix-symbols-design.md`. Approved symbol art: the draft Chris reviewed on 2026-11-30, reproduced in Task 3.

## Global Constraints

- TypeScript, AGPL-3.0-only, no outside code. Symbols drawn fresh; no art from any EFB or Jeppesen.
- No em dashes in code, comments, docs or commit messages.
- `npm test`, `npm run typecheck`, `npm run build` pass; commit `dist/` with the change; `data/` stays committed.
- Each data file well under 25 MiB.
- Keep `var(--red, ...)` in `style.css`. No Garmin or G1000 names.
- Commit as `git -c user.name="Christopher DeFoe" -c user.email="243516562+Tehcnological@users.noreply.github.com"`.
- Speed text format: `210K` (at), `210K-` (at or below), `210K+` (at or above). Shown after the altitude: `5000+ 210K-`.

## Review Focus

- Touch screens have no hover: in free roam a tap on a fix must open its tag (Task 5 manual check on device emulation).
- A question open (`hints(false)`) with fix tags on: every shown fix's name tag shows, as today, so "tap ZEBOL" stays answerable (Task 4 test `question open shows every tag`).
- Hosts with procedure data built before this change (no `kind`): no symbol, and the text tag behaves exactly as today, always open (Task 4 test `no kind keeps today's tag`).
- A walkthrough-highlighted fix shows its tag at any zoom (Task 4 test `highlighted opens at any distance`).
- Tags off: text tags hide, symbols stay; accessibility mode draws symbols at 22 px (Task 5 manual check).

---

### Task 1: Fix kind and speed from the CIFP

**Files:**
- Modify: `src/cifp.ts` (add `cifpWaypointTypes`)
- Modify: `src/procedure.ts:13` (`Fix`), `:40-50` (`Row`), `:77-92` (`row`), `:348-350` (`parseProcedures`), `:507` (fix assembly)
- Modify: `src/index.ts:4` (export `FixKind`)
- Test: `src/procedure.test.ts`

**Interfaces:**
- Produces:
  - `export type FixKind = "flyby" | "flyover" | "vor" | "ndb" | "int";` in `src/procedure.ts`
  - `Fix` gains `kind?: FixKind | null; speed?: string | null;` (optional: data built before this change has neither)
  - `export function legSpeed(l: string): string | null` in `src/procedure.ts`
  - `export function legKind(l: string, types: Map<string, string>, airport: string): FixKind | null` in `src/procedure.ts`
  - `export function cifpWaypointTypes(lines: string[]): Map<string, string>` in `src/cifp.ts`, keyed like `cifpPositions` (`cifpFixKey` form), value: the waypoint record's type character at 0-based 26.

- [ ] **Step 1: Write the failing tests** in `src/procedure.test.ts`, using real CIFP 2612 lines:

```ts
const SPEED_BELOW = "SCANP CYXXCYEMADEE74KONAH 010KONAHK1EA0E       IF                                 + 16000     18000270               -     055052607";
const SPEED_ABOVE = "SUSAP KIAHK4EDOOBI35ALL   020HHARTK4PC0E       TF                                 B 1300010000     230               +     219542506";
const SPEED_AT = "SCANP PAFAPAEHRDNG46RW20R 020ROAADPAPC0EY      TF                                 B 0650005000     210                     076212310";
const VOR_LEG = "SCANP PAAQPADPALMR54RW16  020BGQ  PAD 0VE  R   DF                                 + 04000                                  056601812";
const NDB_LEG = "SCANP PACDPADCHUNA21RW08  020ELF  PADB0N   L   CFYCDB PA      3332001828000100D                                            061842010";

test("legSpeed reads the speed limit and its descriptor", () => {
  assert.equal(legSpeed(SPEED_BELOW), "270K-");
  assert.equal(legSpeed(SPEED_ABOVE), "230K+");
  assert.equal(legSpeed(SPEED_AT), "210K");
  assert.equal(legSpeed(VOR_LEG), null);
});

test("legKind: navaids, fly-over, intersections, fly-by, runways", () => {
  const lines = CIFP.split("\n").filter((l) => l[0] === "S");
  const types = cifpWaypointTypes(lines);
  const leg = (fix: string, seq: string) => lines.find((l) => l.slice(29, 34).trim() === fix && l.slice(26, 29) === seq)!;
  assert.equal(legKind(VOR_LEG, types, "PAAQ"), "vor");
  assert.equal(legKind(NDB_LEG, types, "PACD"), "ndb");
  assert.equal(legKind(leg("POPKE", "060"), types, "KPHX"), "flyover"); // "EY  "
  assert.equal(legKind(leg("BUDME", "030"), types, "KPHX"), "int"); // PC type R
  assert.equal(legKind(leg("FIXAR", "020"), types, "KPHX"), "int"); // PC type C: charted as an intersection
  assert.equal(legKind(leg("RW25L", "030"), types, "KPHX"), null); // runway
});
```

Add one fly-by case: append a `W` type terminal waypoint and a leg on it to a local copy of the fixture (from the cycle, any `PC` record with type `W` and a TF leg to it whose code has no `Y`/`B` 2nd character), asserting `"flyby"`. Then extend the existing KPHX ILS RWY 25L `parseProcedures` test to assert ZERLO has `kind: "int"` and `speed: null`.

- [ ] **Step 2: Run** `npx tsx --test src/procedure.test.ts`. Expected: FAIL, `legSpeed` not exported.

- [ ] **Step 3: Implement.**
  - `cifpWaypointTypes`: same record filter and key as `cifpPositions` for `EA` and `PC` only.
  - `legSpeed`: `l.slice(99, 102).trim()`; empty: null; else `${Number(s)}K` plus `l[117]` when it is `+` or `-`.
  - `legKind`, in order: section `l.slice(36, 38)` is `D ` or `l[39] === "V"`: `vor`; section `DB` or `PN` or `l[39] === "N"`: `ndb`; `l[39]` is `G` or `A`: null; `l[40]` is `Y` or `B`: `flyover`; waypoint type (via `cifpFixKey(l, airport, fix)`) `R` or `C`: `int`; else `flyby`. Blank fix: null.
  - `Row` gains `kind` and `speed`; `row()` takes the types map (`parseProcedures` builds it next to `at`).
  - Fix assembly at `src/procedure.ts:507` sets `kind: r.kind, speed: r.speed` from the winning row, under the existing rank rule.

- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: all pass.

- [ ] **Step 5: Commit** `Read fix kind and speed limit from the CIFP`.

### Task 2: Regenerate procedure data

**Files:**
- Modify: `data/*/procedures/*.json`

- [ ] **Step 1:** Find the CIFP cycle the committed data was built from (`data/manifest.json` edition, and `npm run data -- --cycle`). Regenerate procedures only, from that same cycle, so the diff is the two new fields and nothing else. If `scripts/build-area.ts` cannot rebuild procedures alone without new charts, stop and ask Chris rather than pulling a new cycle.
- [ ] **Step 2: Verify the diff is only the new fields.** A throwaway node script: for every changed procedure file, the `HEAD` version deep-equals the new version with `kind` and `speed` deleted from every fix. Expected: no differences. Also `git diff --stat` touches only `data/*/procedures/`.
- [ ] **Step 3: Verify size.** Largest `procedures/` file stays far under 25 MiB; report total growth per area.
- [ ] **Step 4: Commit** `Add fix kinds and speed limits to procedure data`.

### Task 3: The symbols

**Files:**
- Create: `src/symbols.ts`
- Modify: `style.css` (after the `.fix` rules near line 356, and the `[data-a11y]` block near line 538)
- Test: `src/symbols.test.ts`

**Interfaces:**
- Consumes: `FixKind` (Task 1).
- Produces: `export const FIX_SVG: Record<FixKind, string>`: complete `<svg>` markup per kind, 16x16 viewBox, `currentColor` ink.

- [ ] **Step 1: Write the failing test:** every kind in `["flyby","flyover","vor","ndb","int"]` has markup starting `<svg` with `viewBox="0 0 16 16"` and containing `currentColor`; `vor` and `ndb` contain a center dot (`<circle cx="8" cy="8" r="1.4"`).
- [ ] **Step 2: Run** `npx tsx --test src/symbols.test.ts`. Expected: FAIL, module missing.
- [ ] **Step 3: Implement** with the approved geometry. Each symbol is a halo pass (stroke `#0b0d10`, width 3.6, opacity 0.9, fill `#14171c` at 0.55; NDB fill 0.35) then an ink pass (stroke `currentColor`, width 1.6), `stroke-linejoin="round"`:
  - flyby: `M8 1.2 L9.9 6.1 L14.8 8 L9.9 9.9 L8 14.8 L6.1 9.9 L1.2 8 L6.1 6.1 Z`
  - flyover: circle r 6.6 at 8,8 plus `M8 2.6 L9.4 6.6 L13.4 8 L9.4 9.4 L8 13.4 L6.6 9.4 L2.6 8 L6.6 6.6 Z`
  - vor: `M4.6 2.1 L11.4 2.1 L14.8 8 L11.4 13.9 L4.6 13.9 L1.2 8 Z` plus center dot
  - ndb: circles r 6.6 and r 3.9, dotted (`stroke-dasharray="0.1 2.2"`, round caps, ink width 2, halo 3.8), plus center dot
  - int: `M8 1.8 L14.6 13.6 L1.4 13.6 Z`
  - center dot: `<circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="#0b0d10" stroke-width="1"/>`

  CSS: `.skycake .view .sym` is 16 px square, color white; `.sym.g` `#22d36b`, `.sym.y` `#ffc21a`; `.sym.hl svg` gets `filter: drop-shadow(0 0 3px #fff) drop-shadow(0 0 6px rgb(255 255 255 / 0.7))`; `[data-a11y]` makes it 22 px.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `Draw FAA fix symbols`.

### Task 4: When a fix's text tag opens

**Files:**
- Modify: `src/roam.ts` (next to `fixTags`)
- Test: `src/roam.test.ts`

**Interfaces:**
- Produces:
  - `export const TAGS_OPEN_NM = 25;` (starting value; Task 5 tunes it by eye)
  - `export function tagOpen(o: { kind: FixKind | null | undefined; highlighted: boolean; pointed: boolean; question: boolean; cameraNm: number }): boolean`

- [ ] **Step 1: Write the failing tests:**

```ts
const base = { kind: "flyby" as const, highlighted: false, pointed: false, question: false, cameraNm: 80 };
test("far out, a fix shows only its symbol", () => assert.equal(tagOpen(base), false));
test("zoomed in opens tags", () => assert.equal(tagOpen({ ...base, cameraNm: TAGS_OPEN_NM - 1 }), true));
test("pointed at or tapped opens", () => assert.equal(tagOpen({ ...base, pointed: true }), true));
test("highlighted opens at any distance", () => assert.equal(tagOpen({ ...base, highlighted: true, cameraNm: 500 }), true));
test("question open shows every tag", () => assert.equal(tagOpen({ ...base, question: true }), true));
test("no kind keeps today's tag", () => {
  assert.equal(tagOpen({ ...base, kind: undefined }), true);
  assert.equal(tagOpen({ ...base, kind: null }), true);
});
```

  A fix with no symbol (runway, airport, old data) always opens, so it never vanishes.
- [ ] **Step 2: Run** `npx tsx --test src/roam.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as one boolean expression.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `Open fix tags when close, pointed at, highlighted or asked`.

### Task 5: Symbols and gated tags in the viewer

**Files:**
- Modify: `src/viewer.ts`: `Tag` type `:151`, `place()` `:359-378`, `fixAt` `:932`, pointermove `:984`, tap `:1094`, fix tags `:1244-1252`, `focus` `:1343`, `hints` `:1371`
- Modify: `style.css` (fix tag `.speed` span, if it needs its own rule)
- Modify: `docs/accessibility.md` (one line: fix symbols draw at 22 px in accessibility mode)

**Interfaces:**
- Consumes: `FIX_SVG` (Task 3), `tagOpen`, `TAGS_OPEN_NM` (Task 4), `Fix.kind`, `Fix.speed` (Task 1).

- [ ] **Step 1: Tag placement.** `Tag` gains `centered?: boolean`: when set, `place()` centers the box on the point (`y = py - h / 2`) instead of above it. Fix text tags with a symbol sit above it clear of the symbol: lift 12 px instead of 6 (a `lift?: number` on `Tag`, default 6).
- [ ] **Step 2: Symbol tags.** In the fix loop at `:1245`, for a fix with a `kind`, add a `div.tag.sym.<cls>` holding `FIX_SVG[kind]` (plus ` hl` when highlighted, same 0.3 dim rule) to `approachTags` with `pri: -1`, `centered: true`, and the same `live` as its text tag, but visible when `tagsOn` is false too (extend the `plane` exception in `place()` to `.sym`). `approachTags.sort` at `:1271` already puts `pri -1` first, so symbols claim space before any tag.
- [ ] **Step 3: Speed.** Append `el("span", "alt", f.speed)` after the altitude span when `f.speed` is set, separated by a space, so `sc-no-hints` hides it with the altitude.
- [ ] **Step 4: Gate text tags.** Keep viewer state `pointedFix: Fix | null` (set by hover) and `openedFix: Fix | null` (set by a free-roam tap that `fixAt` resolves, and by `focus()` on a fix candidate; cleared by a tap elsewhere and by `apply`), and `question` (`hints(false)` sets it, `hints(true)` clears it). Each fix text tag's `live` becomes `() => tNow >= from && tagOpen({ kind: f.kind, highlighted: hlFix(f.name), pointed: f === pointedFix || f === openedFix, question, cameraNm: camera.position.distanceTo(controls.target) })`. Mark `dirty` when any of these change and when the camera distance crosses `TAGS_OPEN_NM`.
- [ ] **Step 5: Hover.** In pointermove (mouse, no buttons), set `pointedFix` from `fixAt(e)`; `fixAt` must also hit a visible symbol's box, since a closed fix has no visible text tag. Leave the quiz tap path (`tapFn`) unchanged.
- [ ] **Step 6: Check by eye** with `npm run app && npm run demo`, Phoenix, KPHX ILS RWY 25L and the SUNSS8 arrival, at desktop and with phone device emulation:
  - far out: symbols only; zoom in: tags open; tune `TAGS_OPEN_NM` so tags open about when they stop colliding
  - hover and tap open one tag; tap elsewhere closes it
  - a walkthrough step highlighting a fix shows its tag far out
  - a generated "tap the fix" question shows every name
  - tags off: symbols stay; accessibility mode: 22 px symbols
  - airspace tags never cover a symbol
- [ ] **Step 7: Run** `npm test && npm run typecheck && npm run build`. Expected: all pass, `dist/` updated.
- [ ] **Step 8: Commit** `Show fix symbols and open fix tags on demand`, with `dist/`, the spec and this plan.

### Task 6: Pull request

- [ ] Branch from main, push, open the PR with screenshots from Step 6 (far out, zoomed in, highlighted). CI `build-and-test` must pass. After merge, rebuild and deploy skycake-site (see memory: engine merges need a skycake-site deploy).
