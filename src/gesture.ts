// Reading fingers on the view, in screen pixels (y runs down). The viewer turns the results into camera moves.
export type Pt = [x: number, y: number];
/** tilt: both fingers moved up or down together, by dy. shape: a pinch and twist about the fingers' midpoint, which carries
 * the map along from `from`; the two are the same until the pinch is sure. */
export type TwoFingerStep = { kind: "tilt"; dy: number } | { kind: "shape"; zoom: number; twist: number; from: Pt; mid: Pt };

// Fingers rarely start together, so a tilt only has to be clearly more together than apart, and a pinch waits a little.
const TILT_PX = 10;
const PINCH_PX = 16;
const WAIT_PX = 30;
// A first guess can be wrong, so the last stretch of movement keeps judging it, and takes more to change it than to make it.
const WINDOW_PX = 40;
const SWITCH_TILT_PX = 24;
const SWITCH_PINCH_PX = 30;
// One finger leading a swipe, or a pinch drifting, reads as a turn, and a turn swings the whole map. So a turn counts once
// the fingers, moving opposite ways, have gone around each other far enough, in degrees and on screen, and further around
// than apart; or, past the larger angle, whatever else they do (a turn about a still thumb).
const TWIST_RAD = (10 * Math.PI) / 180;
const TWIST_PX = 24;
const TWIST_SURE_RAD = (20 * Math.PI) / 180;
// A shape zooms or turns, never both at once: fingers going around also drift apart. The last stretch of movement switches
// it, once clearly more the other.
const ZOOM_PX = 14;
const SWITCH_SHAPE_PX = 18;
const SHAPE_WINDOW_PX = 14;
const SWITCH_ONE_PX = 30;
const SWITCH_RATIO = 2;
// A misread tilt must not drag the map, so a pinch only carries it once the fingers' distance has clearly changed.
const SURE_ZOOM = Math.log(1.15);
const TAP_PX = 8;
const TAP_MS = 500;
// Accessibility mode: a slow or shaky tap still counts.
const TAP_PX_LOOSE = 16;

/**
 * Returns null until the gesture shows what it is, then what it is now, judged on the fingers' recent movement.
 * Call it with both fingers current, not per finger: each finger's move is its own event, and seen alone a two-finger
 * swipe looks like one finger pulling away from the other.
 */
export function twoFingers(a0: Pt, b0: Pt): (a: Pt, b: Pt) => TwoFingerStep | null {
  let kind: TwoFingerStep["kind"] | null = null;
  let [pa, pb] = [a0, b0];
  let turned = 0;
  let doing: "zoom" | "turn" | null = null;
  const angleOf = (a: Pt, b: Pt) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  // Clockwise on screen is positive; across the left of the circle atan2 jumps by a full turn.
  const turnOf = (a: Pt, b: Pt, c: Pt, d: Pt) => Math.atan2(Math.sin(angleOf(c, d) - angleOf(a, b)), Math.cos(angleOf(c, d) - angleOf(a, b)));
  const gap = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  let gap0 = gap(a0, b0);
  let sure = false;
  const recent: [Pt, Pt][] = [[a0, b0]];
  const travel = ([ra, rb]: [Pt, Pt], a: Pt, b: Pt) => Math.max(Math.hypot(a[0] - ra[0], a[1] - ra[1]), Math.hypot(b[0] - rb[0], b[1] - rb[1]));
  return (a, b) => {
    recent.push([a, b]);
    while (travel(recent[1], a, b) >= WINDOW_PX) recent.shift();
    const [ra, rb] = recent[0];
    const [dax, day, dbx, dby] = [a[0] - ra[0], a[1] - ra[1], b[0] - rb[0], b[1] - rb[1]];
    const [x, y] = [Math.abs(dax + dbx) / 2, Math.abs(day + dby) / 2]; // moved together
    const apart = Math.hypot(dax - dbx, day - dby); // moved relative to each other
    const swipe = y >= TILT_PX && y >= 2 * x && y >= 2 * apart;
    if (!kind) {
      if (swipe) kind = "tilt";
      else if (apart >= PINCH_PX || travel(recent[0], a, b) >= WAIT_PX) kind = "shape";
      else return null;
    } else if (kind === "shape" && swipe && y >= SWITCH_TILT_PX) kind = "tilt";
    else if (kind === "tilt" && apart >= SWITCH_PINCH_PX && apart >= y) kind = "shape";
    const [qa, qb] = [pa, pb];
    [pa, pb] = [a, b];
    if (kind === "tilt") {
      [gap0, sure, turned, doing] = [gap(a, b), false, 0, null];
      return { kind, dy: (a[1] - qa[1] + b[1] - qb[1]) / 2 };
    }
    const twist = turnOf(qa, qb, a, b);
    turned += twist;
    const opposite = dax * dbx + day * dby < 0;
    if (!doing) {
      const angle = Math.abs(turned), around = angle * gap(a, b), out = Math.abs(gap(a, b) - gap0);
      if (angle >= TWIST_SURE_RAD || (opposite && angle >= TWIST_RAD && around >= TWIST_PX && around >= out)) doing = "turn";
      else if (out >= ZOOM_PX && out >= around) doing = "zoom";
    } else {
      // With one finger still, the other has only its own movement to show it, so that takes the longer stretch.
      const [sa, sb] = [...recent].reverse().find((f) => travel(f, a, b) >= SHAPE_WINDOW_PX) ?? recent[0];
      const clearly = (most: "zoom" | "turn", [fa, fb]: [Pt, Pt], px: number) => {
        const round = Math.abs(turnOf(fa, fb, a, b)) * gap(a, b), out = Math.abs(gap(a, b) - gap(fa, fb));
        return most === "turn" ? round >= px && round >= SWITCH_RATIO * out : out >= px && out >= SWITCH_RATIO * round;
      };
      const other = doing === "zoom" ? "turn" : "zoom";
      if (((opposite || other === "zoom") && clearly(other, [sa, sb], SWITCH_SHAPE_PX)) || clearly(other, recent[0], SWITCH_ONE_PX)) {
        doing = other;
        recent.splice(0, recent.length - 1); // what came before the switch must not switch it back
      }
    }
    const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const from: Pt = sure ? [(qa[0] + qb[0]) / 2, (qa[1] + qb[1]) / 2] : mid;
    sure ||= doing === "turn" || Math.abs(Math.log(gap(a, b) / gap0)) >= SURE_ZOOM;
    return { kind, zoom: doing === "zoom" ? gap(a, b) / gap(qa, qb) : 1, twist: doing === "turn" ? twist : 0, from, mid };
  };
}

// A glide runs on from the last stretch of the drag; a finger that rested before lifting leaves the map where it is.
const GLIDE_MS = 100;
const REST_MS = 50;
/** How fast a drag was moving the map when its finger lifted: the map's shifts, each with its time in ms. */
export function flick() {
  let moves: [x: number, z: number, t: number][] = [];
  return {
    move(x: number, z: number, t: number) {
      moves = [...moves.filter((m) => t - m[2] <= GLIDE_MS), [x, z, t]];
    },
    clear() {
      moves = [];
    },
    /** Shift per second, or null for no glide. */
    lift(t: number): [x: number, z: number] | null {
      const [first, ...rest] = moves;
      moves = [];
      if (!rest.length || t - rest[rest.length - 1][2] > REST_MS) return null;
      const s = Math.max(rest[rest.length - 1][2] - first[2], 1) / 1000;
      return [rest.reduce((n, m) => n + m[0], 0) / s, rest.reduce((n, m) => n + m[1], 0) / s];
    },
  };
}

/** Fingers: the most on the view at once. Lifting after a pinch or a long press is not a tap. loose: accessibility mode. */
export const isTap = (t: { fingers: number; moved: number; ms: number }, loose = false) =>
  t.fingers === 1 && (loose ? t.moved <= TAP_PX_LOOSE : t.moved <= TAP_PX && t.ms < TAP_MS);
