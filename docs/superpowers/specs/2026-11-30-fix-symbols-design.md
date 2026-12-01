# Fix symbols and speed limits

Approved by Chris 2026-11-30. Idea from Ascent EFB 1.9.15, studied for features only: no code, art or text copied.

## Why

skycake teaches procedures. On a plate a student reads each fix's symbol (fly-by, fly-over, VOR, NDB, intersection)
and its restrictions; in 3D the student sees how those shape the path. Today fix tags show name, role (IAF/IF/FAF/MAP)
and altitude, but no symbol and no speed, and every tag competes for space at once.

## Goals

- A chart symbol at every shown procedure fix, always visible when the fix is on screen.
- Speed limits from the CIFP next to the altitude in the fix tag.
- Less clutter: the text tag only shows when the student is close, points at it, or a lesson highlights it.

## Non-goals

- Compulsory reporting points: the CIFP doesn't flag them (checked against the 2026-11-26 cycle, procedure and airway
  legs). The FAA NASR fix file does; a separate job if wanted.
- Symbols on airway fixes (free roam IFR). Later, if wanted; same symbols would apply.
- Fly-along camera and SEO: separate work.

## Anti-goals

- Symbols that look like Jeppesen or any EFB's art. Shapes follow the FAA Chart User's Guide, drawn fresh as SVG.
- A walkthrough or quiz losing a tag it depends on: a highlighted fix always shows its tag; quiz mode keeps today's
  rule (name only, no altitude or role, now no speed either).

## Approaches

- **A. Symbols in the tag layer (picked).** Small SVG symbols as DOM elements placed by `place()` in `src/viewer.ts`,
  ahead of every other tag in the overlap order. Crisp at any zoom, scales with accessibility mode, reuses the tag
  layer's overlap hiding and the existing fix tap target. Like today's tags, not hidden by terrain.
- **B. Symbols as scene objects.** Terrain occlusion and perspective size, but new textures and picking, harder
  accessibility sizing, and far fixes shrink to nothing. Rejected.

## Data (verified in FAACIFP18, cycle 2611/2612)

Procedure leg records (PD/PE/PF, primary 0 or 1 at column 39):

- Waypoint description code, columns 40-43 (0-based 39-42). 2nd character `Y` (fly-over) or `B` (fly-over, end of
  route): fly-over. 1st character `V`: VHF navaid, `N`: NDB, `G`: runway, `A`: airport.
- Speed limit, columns 100-102 (0-based 99-101); descriptor column 118 (0-based 117): `-` at or below (nearly all),
  `+` at or above, blank at.
- The fix's section (0-based 36-37): `D ` VHF navaid, `DB`/`PN` NDB, `EA`/`PC` waypoint, `PG` runway.

Waypoint records (EA, PC), type at 0-based 26: `W` RNAV waypoint, `R` named intersection, `C` both.

`Fix` gains `kind` and `speed`:

```ts
kind: "flyby" | "flyover" | "vor" | "ndb" | "int" | null; // null: runway, airport, unknown: no symbol
speed: string | null; // "210K-", "250K", "200K+"
```

Kind: VOR or NDB from the section or the description code; else fly-over if the 2nd character says so; else `int` for
waypoint type R or C (ground-based, charted as a triangle); else `flyby`. A fix on several legs keeps the kind and
speed of the leg that wins today's rank rule (final over common over transition), the same way alt does.

Procedure JSON grows by two short fields per fix: a few percent, far under the 25 MiB cap. Regenerate with
`npm run data`.

## Symbols

FAA Chart User's Guide shapes, about 14 px, white stroke with a dark halo like today's tags, highlight color when the
fix is highlighted:

- fly-by waypoint: four-point star
- fly-over waypoint: four-point star in a circle
- VOR: hexagon (one shape for VOR, VOR/DME, VORTAC: the procedure leg doesn't say which)
- NDB: dotted circle with center dot
- intersection: open triangle

**Gate: Chris sees the drawn symbols before they go into the viewer.**

## Tag behaviour

- Symbol: shown whenever the fix is shown and on screen; first in the overlap order, so tags yield to symbols.
- Text tag (name, role, altitude, speed): placed beside the symbol rather than over it. Shows when any of:
  - the camera is close: fix within a set distance of the camera target, scaled by camera distance (builder picks the
    number by eye at a few areas; one constant);
  - the pointer hovers the symbol or tag, or the fix was tapped (the tap target already exists: `fixAt`);
  - the current walkthrough step or scene highlights the fix (`hl`).
- Tags off (the existing toggle) hides text tags; symbols stay, as they're part of the path.
- Speed sits after the altitude: `5000+ 210K-`. Format is Chris's to override.

## Left to the builder

- Exact distance threshold and symbol size, by eye.
- Whether symbols live in `approachTags` with a high priority or in their own list ahead of it.
- Tests: kind and speed parsing from real CIFP lines (fixtures from the cycle), tag visibility rule as a pure function.
