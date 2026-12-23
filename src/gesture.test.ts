import { test } from "node:test";
import assert from "node:assert/strict";
import { flick, isTap, twoFingers, type Pt } from "./gesture.js";

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
/** Runs a gesture from its first two finger positions and returns what the last step did. */
const run = (...frames: [Pt, Pt][]) => {
  const step = twoFingers(frames[0][0], frames[0][1]);
  return frames.slice(1).map(([a, b]) => step(a, b));
};

test("spreading the fingers to twice the distance zooms in twice, about their midpoint", () => {
  const [first, m] = run([[100, 100], [200, 100]], [[80, 100], [220, 100]], [[50, 100], [250, 100]]);
  assert.ok(first && first.kind === "shape");
  assert.ok(m && m.kind === "shape");
  near(m.zoom, 200 / 140);
  near(m.twist, 0);
  assert.deepEqual(m.mid, [150, 100]);
});

test("a clockwise twist on screen is a positive turn, the same size as the fingers' turn", () => {
  // Past the threshold on the first step, then a quarter turn clockwise (screen y runs down).
  const [, m] = run([[100, 100], [200, 100]], [[100, 100], [200, 120]], [[150, 50], [150, 150]]);
  assert.ok(m && m.kind === "shape");
  near(m.twist, Math.PI / 2 - Math.atan2(20, 100));
});

test("a twist across the left of the circle stays small, not nearly a full turn", () => {
  const [, m] = run([[300, 100], [100, 100]], [[300, 100], [100, 84]], [[300, 100], [100, 116]]);
  assert.ok(m && m.kind === "shape");
  assert.ok(Math.abs(m.twist) < 0.3, `twist ${m.twist}`);
});

test("a small turn from one finger leading a swipe doesn't turn the map", () => {
  // Fingers close together, so a 16 px lead is nearly 15 degrees.
  const [a] = run([[100, 300], [160, 300]], [[100, 280], [160, 296]]);
  assert.ok(a && a.kind === "shape");
  near(a.twist, 0);
});

test("a clear turn starts turning the map, without jumping by what was held back", () => {
  const at = (deg: number): [Pt, Pt] => {
    const [x, y] = [50 * Math.cos((deg * Math.PI) / 180), 50 * Math.sin((deg * Math.PI) / 180)];
    return [[130 - x, 300 - y], [130 + x, 300 + y]];
  };
  const steps = run(at(0), at(12), at(24), at(36));
  assert.deepEqual(steps.map((s) => s?.kind), ["shape", "shape", "shape"]);
  const twists = steps.map((s) => (s && s.kind === "shape" ? s.twist : NaN));
  near(twists[0], 0);
  near(twists[1], (12 * Math.PI) / 180);
  near(twists[2], (12 * Math.PI) / 180);
});

test("both fingers moving up together tilt, and stay a tilt through some drift", () => {
  const [a, b] = run([[100, 300], [200, 300]], [[100, 280], [200, 281]], [[100, 270], [215, 271]]);
  assert.deepEqual(a, { kind: "tilt", dy: -19.5 });
  assert.deepEqual(b, { kind: "tilt", dy: -10 });
});

test("a pinch moving a little with the hand stays a pinch", () => {
  const [a, b] = run([[100, 300], [200, 300]], [[80, 300], [220, 300]], [[78, 285], [222, 285]]);
  assert.equal(a?.kind, "shape");
  assert.equal(b?.kind, "shape");
});

test("a swipe misread as a pinch at a jerky start corrects itself to a tilt", () => {
  const [a, b] = run([[100, 300], [200, 300]], [[100, 270], [200, 295]], [[100, 240], [200, 262]]);
  assert.equal(a?.kind, "shape");
  assert.equal(b?.kind, "tilt");
});

test("a pinch that becomes a clear swipe becomes a tilt", () => {
  const [a, b, c] = run([[100, 300], [200, 300]], [[80, 300], [220, 300]], [[80, 260], [220, 260]], [[80, 220], [220, 220]]);
  assert.equal(a?.kind, "shape");
  assert.equal(b?.kind, "tilt");
  assert.deepEqual(c, { kind: "tilt", dy: -40 });
});

test("a tilt that spreads clearly apart becomes a pinch", () => {
  const [a, b] = run([[100, 300], [200, 300]], [[100, 280], [200, 280]], [[70, 275], [230, 275]]);
  assert.equal(a?.kind, "tilt");
  assert.ok(b && b.kind === "shape");
  near(b.zoom, 160 / 100);
});

test("reversing a tilt while the fingers drift apart a little stays a tilt", () => {
  const [a, b] = run([[100, 300], [200, 300]], [[100, 280], [200, 280]], [[100, 295], [218, 295]]);
  assert.equal(a?.kind, "tilt");
  assert.equal(b?.kind, "tilt");
});

test("reversing a tilt stays a tilt", () => {
  const [a, b, c] = run([[100, 300], [200, 300]], [[100, 270], [200, 270]], [[100, 285], [200, 285]], [[100, 300], [200, 300]]);
  assert.equal(a?.kind, "tilt");
  assert.equal(b?.kind, "tilt");
  assert.equal(c?.kind, "tilt");
});

test("fingers moving up at different ends of a pinch are a pinch, not a tilt", () => {
  const [a] = run([[100, 300], [100, 400]], [[100, 280], [100, 430]]);
  assert.equal(a?.kind, "shape");
});

test("a swipe with one finger starting late still tilts, carrying the movement so far", () => {
  const [a, b, c] = run([[100, 300], [200, 300]], [[100, 290], [200, 300]], [[100, 275], [200, 288]], [[100, 265], [200, 277]]);
  assert.equal(a, null);
  assert.equal(b, null);
  assert.deepEqual(c, { kind: "tilt", dy: -29 });
});

test("a pinch drifting up with the hand stays a pinch", () => {
  const [a, b] = run([[100, 300], [200, 300]], [[95, 288], [205, 288]], [[90, 278], [210, 278]]);
  assert.equal(a, null);
  assert.equal(b?.kind, "shape");
});

test("one finger moving alone, with the other held still, is a pinch", () => {
  const [a] = run([[100, 300], [200, 300]], [[100, 280], [200, 300]]);
  assert.equal(a?.kind, "shape");
});

test("two fingers sliding sideways together end the wait, as a move and not a tilt", () => {
  const [a] = run([[100, 300], [200, 300]], [[135, 300], [235, 300]]);
  assert.equal(a?.kind, "shape");
});

test("a few pixels of jitter do nothing until the gesture shows what it is", () => {
  const [a, b] = run([[100, 300], [200, 300]], [[101, 301], [199, 299]], [[100, 298], [201, 301]]);
  assert.equal(a, null);
  assert.equal(b, null);
});

test("the step that decides carries the movement so far", () => {
  const [a] = run([[100, 100], [200, 100]], [[90, 100], [210, 100]]);
  assert.ok(a && a.kind === "shape");
  near(a.zoom, 120 / 100);
});

test("a tap is one finger, barely moved, soon lifted", () => {
  assert.equal(isTap({ fingers: 1, moved: 3, ms: 120 }), true);
  assert.equal(isTap({ fingers: 1, moved: 20, ms: 120 }), false, "a drag");
  assert.equal(isTap({ fingers: 1, moved: 3, ms: 900 }), false, "a long press");
  assert.equal(isTap({ fingers: 2, moved: 0, ms: 120 }), false, "the end of a pinch");
});
test("loose taps: further and without a time limit", () => {
  assert.equal(isTap({ fingers: 1, moved: 12, ms: 100 }), false);
  assert.equal(isTap({ fingers: 1, moved: 12, ms: 100 }, true), true);
  assert.equal(isTap({ fingers: 1, moved: 4, ms: 2000 }, true), true);
  assert.equal(isTap({ fingers: 1, moved: 17, ms: 100 }, true), false);
  assert.equal(isTap({ fingers: 2, moved: 0, ms: 100 }, true), false);
});

test("a sure pinch carries the map with the fingers' midpoint", () => {
  const [first, m] = run([[100, 100], [200, 100]], [[90, 100], [230, 100]], [[130, 120], [290, 120]]);
  assert.ok(first?.kind === "shape" && m?.kind === "shape");
  assert.deepEqual(first.from, first.mid);
  assert.deepEqual([m.from, m.mid], [[160, 100], [210, 120]]);
});

test("a swipe misread as a pinch does not carry the map", () => {
  // One finger starts 17 px late: a pinch at first, though the fingers' distance hardly changes.
  const steps = run([[100, 300], [250, 300]], [[100, 283], [250, 300]], [[100, 270], [250, 285]], [[100, 250], [250, 262]]);
  assert.equal(steps[0]?.kind, "shape");
  for (const s of steps) if (s?.kind === "shape") assert.deepEqual(s.from, s.mid);
});

test("a flick glides at the drag's last speed", () => {
  const f = flick();
  f.move(5, 0, 0); // long before the lift: not counted
  for (let t = 200; t <= 260; t += 10) f.move(0.1, -0.2, t);
  const v = f.lift(265)!;
  near(Math.round(v[0] * 1e6) / 1e6, 10);
  near(Math.round(v[1] * 1e6) / 1e6, -20);
  assert.equal(f.lift(266), null);
});

test("a finger that rests before lifting leaves no glide, nor does a single move", () => {
  const f = flick();
  for (let t = 0; t <= 50; t += 10) f.move(1, 1, t);
  assert.equal(f.lift(150), null);
  f.move(1, 1, 200);
  assert.equal(f.lift(201), null);
});

test("a turn with the fingers apart starts within about 10 degrees", () => {
  const at = (deg: number): [Pt, Pt] => {
    const [x, y] = [100 * Math.cos((deg * Math.PI) / 180), 100 * Math.sin((deg * Math.PI) / 180)];
    return [[200 - x, 300 - y], [200 + x, 300 + y]];
  };
  const steps = run(at(0), at(6), at(11), at(16));
  const twists = steps.map((s) => (s?.kind === "shape" ? s.twist : NaN));
  near(twists[0] || 0, 0);
  near(twists[2], (5 * Math.PI) / 180);
});

test("a pinch that drifts around 12 degrees does not turn the map", () => {
  const at = (deg: number, r: number): [Pt, Pt] => {
    const [x, y] = [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
    return [[200 - x, 300 - y], [200 + x, 300 + y]];
  };
  for (const s of run(at(0, 60), at(4, 80), at(8, 100), at(12, 120))) assert.ok(s?.kind === "shape" && s.twist === 0);
});

test("a turn after a tilt has to be clear again", () => {
  const turned: [Pt, Pt][] = [[[100, 300], [300, 300]], [[104, 330], [296, 270]], [[110, 350], [290, 250]]];
  const steps = run(...turned, [[110, 320], [290, 220]], [[110, 280], [290, 180]], [[110, 240], [290, 140]], [[104, 240], [330, 125]]);
  assert.ok(steps[1]?.kind === "shape" && steps[1].twist !== 0);
  assert.equal(steps[4]?.kind, "tilt");
  const last = steps[5];
  assert.ok(last?.kind !== "shape" || last.twist === 0);
});

/** Fingers around (200, 300), each r from it, turned by deg. */
const around = (deg: number, r: number): [Pt, Pt] => {
  const [x, y] = [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
  return [[200 - x, 300 - y], [200 + x, 300 + y]];
};

test("a turn does not zoom, though the fingers drift apart", () => {
  const steps = run(...Array.from({ length: 13 }, (_, i) => around(i * 5, 80 + i)));
  for (const s of steps) if (s) assert.ok(s.kind === "shape" && s.zoom === 1);
  const last = steps[steps.length - 1];
  assert.ok(last?.kind === "shape" && last.twist > 0);
});

test("without lifting, a pinch becomes a turn and a turn becomes a pinch, never both in one step", () => {
  const pinch = Array.from({ length: 11 }, (_, i) => around(0, 60 + 5 * i));
  const turn = Array.from({ length: 12 }, (_, i) => around(5 * (i + 1), 110));
  const back = Array.from({ length: 11 }, (_, i) => around(60, 110 - 5 * (i + 1)));
  const steps = run(...pinch, ...turn, ...back);
  for (const s of steps) if (s) assert.ok(s.kind === "shape" && (s.zoom === 1 || s.twist === 0));
  const did = (i: number) => steps[i]!.kind === "shape" && (steps[i] as { zoom: number }).zoom !== 1 ? "zoom" : "turn";
  assert.deepEqual([did(9), did(21), did(32)], ["zoom", "turn", "zoom"]);
});

test("a pinch becomes a turn, and a turn a pinch, about a still thumb", () => {
  const thumb: Pt = [100, 300];
  const at = (deg: number, gap: number): [Pt, Pt] => [thumb, [100 + gap * Math.cos((deg * Math.PI) / 180), 300 + gap * Math.sin((deg * Math.PI) / 180)]];
  const out = Array.from({ length: 13 }, (_, i) => at(0, 100 + 5 * i));
  const turn = Array.from({ length: 18 }, (_, i) => at(5 * (i + 1), 160));
  const back = Array.from({ length: 14 }, (_, i) => at(90, 160 - 5 * (i + 1)));
  const steps = run(...out, ...turn, ...back);
  const [a, b, c] = [steps[11], steps[29], steps[43]];
  assert.ok(a?.kind === "shape" && a.zoom > 1 && a.twist === 0);
  assert.ok(b?.kind === "shape" && b.twist > 0 && b.zoom === 1);
  assert.ok(c?.kind === "shape" && c.zoom < 1 && c.twist === 0);
});
