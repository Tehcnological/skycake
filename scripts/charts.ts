// The pure parts of scripts/build-charts.ts: the fade picture from where land and chart lie, and where a TAC ends.

/**
 * Where charts lie on tiles of plain paper: a byte a pixel, 1 on a chart. Paper is white reached from a tile's neighbor that is all
 * paper, so white inside a chart stays the chart's; a pixel more is taken off its edge, where paper bleeds in. white: by tile,
 * 1 where a pixel is as white as paper. A tile not in it is all paper. least: a piece of fewer pixels is print on the paper round
 * a chart (Portland's TAC came with its whole legend), not chart, and goes too.
 */
export function chartMask(white: Map<string, Uint8Array>, size: number, least = 0): Map<string, Uint8Array> {
  const paper = new Map([...white.keys()].map((k) => [k, new Uint8Array(size * size)])), todo: [x: number, y: number][] = [];
  const at = (m: Map<string, Uint8Array>, x: number, y: number) => {
    const tx = Math.floor(x / size), ty = Math.floor(y / size), tile = m.get(`${tx}/${ty}`);
    return tile && { tile, i: (y - ty * size) * size + x - tx * size };
  };
  const visit = (x: number, y: number) => {
    const w = at(white, x, y), p = at(paper, x, y);
    if (!w || !p || !w.tile[w.i] || p.tile[p.i]) return;
    p.tile[p.i] = 1;
    todo.push([x, y]);
  };
  for (const k of white.keys()) {
    const [tx, ty] = k.split("/").map(Number), [x0, y0] = [tx * size, ty * size], end = size - 1;
    for (let i = 0; i < size; i++) {
      if (!white.has(`${tx - 1}/${ty}`)) visit(x0, y0 + i);
      if (!white.has(`${tx + 1}/${ty}`)) visit(x0 + end, y0 + i);
      if (!white.has(`${tx}/${ty - 1}`)) visit(x0 + i, y0);
      if (!white.has(`${tx}/${ty + 1}`)) visit(x0 + i, y0 + end);
    }
  }
  for (let p = todo.pop(); p; p = todo.pop()) {
    const [x, y] = p;
    visit(x + 1, y), visit(x - 1, y), visit(x, y + 1), visit(x, y - 1);
  }
  const isPaper = (x: number, y: number) => {
    const p = at(paper, x, y);
    return !p || p.tile[p.i];
  };
  const mask = new Map([...white.keys()].map((k): [string, Uint8Array] => {
    const [tx, ty] = k.split("/").map(Number);
    return [k, Uint8Array.from({ length: size * size }, (_, i) => {
      const x = tx * size + (i % size), y = ty * size + Math.floor(i / size);
      return +!(isPaper(x, y) || isPaper(x + 1, y) || isPaper(x - 1, y) || isPaper(x, y + 1) || isPaper(x, y - 1));
    })];
  }));
  if (!least) return mask;
  // The pieces: each pixel points toward the first of its piece, joined to the one left of it and the one above, tiles' edges included.
  const n = size * size, tiles = [...mask], base = new Map(tiles.map(([k], i) => [k, i * n]));
  const to = new Int32Array(tiles.length * n).map((_, i) => i), count = new Int32Array(to.length);
  const first = (i: number) => {
    while (to[i] !== i) i = to[i] = to[to[i]];
    return i;
  };
  const join = (a: number, b: number) => {
    const [p, q] = [first(a), first(b)];
    to[Math.max(p, q)] = Math.min(p, q);
  };
  for (const [k, m] of tiles) {
    const [tx, ty] = k.split("/").map(Number), b = base.get(k)!, left = `${tx - 1}/${ty}`, above = `${tx}/${ty - 1}`, ml = mask.get(left), ma = mask.get(above);
    for (let i = 0; i < n; i++) if (m[i]) {
      if (i % size) m[i - 1] && join(b + i, b + i - 1);
      else if (ml?.[i + size - 1]) join(b + i, base.get(left)! + i + size - 1);
      if (i >= size) m[i - size] && join(b + i, b + i - size);
      else if (ma?.[n - size + i]) join(b + i, base.get(above)! + n - size + i);
    }
  }
  for (const [k, m] of tiles) for (let i = 0, b = base.get(k)!; i < n; i++) if (m[i]) count[first(b + i)]++;
  for (const [k, m] of tiles) for (let i = 0, b = base.get(k)!; i < n; i++) if (m[i] && count[first(b + i)] < least) m[i] = 0;
  return mask;
}

// Distance to the nearest marked cell, NM: two passes over eight neighbors and the knight's moves. nm: a cell's size, by row.
export function distance(on: Uint8Array, w: number, h: number, nm: Float32Array): Float32Array {
  const d = Float32Array.from(on, (v) => (v ? 0 : 1e9));
  const near = [[1, 0], [0, 1], [1, 1], [-1, 1], [2, 1], [1, 2], [-1, 2], [-2, 1]].map(([i, j]) => [i, j, Math.hypot(i, j)]);
  for (let round = 0; round < 2; round++) for (const s of [1, -1]) for (let a = 0; a < h; a++) for (let b = 0; b < w; b++) {
    const y = s > 0 ? a : h - 1 - a, x = s > 0 ? b : w - 1 - b;
    let least = d[y * w + x];
    for (const [i, j, c] of near) {
      const px = x - s * i, py = y - s * j;
      if (px >= 0 && py >= 0 && px < w && py < h) least = Math.min(least, d[py * w + px] + c * nm[y]);
    }
    d[y * w + x] = least;
  }
  return d;
}

const FILL = 65; // NM
const ease = (v: number) => {
  const e = Math.min(1, Math.max(0, v));
  return e * e * (3 - 2 * e);
};

// Three box blurs each way, about reach NM out.
function blur(on: ArrayLike<number>, reach: number, w: number, h: number, nm: Float32Array): Float32Array {
  let a = Float32Array.from(on);
  for (let pass = 0; pass < 3; pass++) for (const down of [false, true]) {
    const o = new Float32Array(w * h), [lines, length] = down ? [w, h] : [h, w], at = (line: number, i: number) => (down ? i * w + line : line * w + i);
    for (let line = 0; line < lines; line++) {
      const sums = new Float64Array(length + 1);
      for (let i = 0; i < length; i++) sums[i + 1] = sums[i] + a[at(line, i)];
      for (let i = 0; i < length; i++) {
        const r = Math.max(1, Math.round(reach / nm[down ? i : line])), from = Math.max(0, i - r), to = Math.min(length, i + r + 1);
        o[at(line, i)] = (sums[to] - sums[from]) / (to - from);
      }
    }
    a = o;
  }
  return a;
}

/**
 * The fade picture. Strength: whole on our land and the charted Gulf, gone 36 NM off them, by one rule all the way round, bays and
 * straits filled so that it stays one smooth line. Markings: whether the FAA's chart shows: whole on our land it covers, easing
 * out over the last 8 NM elsewhere. land, chart (0: white paper), gulf: a byte a cell. nm: a cell's size by row.
 */
export function fadeOf(land: Uint8Array, chart: Uint8Array, gulf: Uint8Array, w: number, h: number, nm: Float32Array): Uint8Array {
  // Past the chart: white reached from the map's edge, so salt flats stay; a cell wider, so none of it shows.
  const out = new Uint8Array(w * h), todo: number[] = [];
  const push = (x: number, y: number) => {
    const k = y * w + x;
    if (x < 0 || y < 0 || x >= w || y >= h || chart[k] || out[k]) return;
    out[k] = 1;
    todo.push(k);
  };
  for (let x = 0; x < w; x++) push(x, 0), push(x, h - 1);
  for (let y = 0; y < h; y++) push(0, y), push(w - 1, y);
  for (let k = todo.pop(); k !== undefined; k = todo.pop()) {
    const x = k % w, y = Math.floor(k / w);
    push(x + 1, y), push(x - 1, y), push(x, y + 1), push(x, y - 1);
  }
  const past = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) if (out[k]) {
    const x = k % w, y = Math.floor(k / w);
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (x + a >= 0 && x + a < w && y + b >= 0 && y + b < h) past[k + b * w + a] = 1;
  }
  const inGulf = gulf.map((v, k) => +(v && !past[k]));
  // The Gulf and as far past the charts' end as the rounding reaches.
  const gulfward = distance(inGulf, w, h, nm).map((d) => +(d < 90));
  const toEnd = distance(past, w, h, nm);
  // The charts end square in the Gulf: rounded, plain water filling the corners.
  const round = blur(land.map((v, k) => +(v || inGulf[k])), 60, w, h, nm), whole = land.map((v, k) => +(v || (gulfward[k] && round[k] > 0.5)));
  // Grown and shrunk again, which fills what is narrower than twice as much.
  const grown = distance(whole, w, h, nm).map((d) => +(d < FILL)), filled = distance(Uint8Array.from(grown, (v) => +!v), w, h, nm).map((d) => +(d > FILL));
  const off = blur(distance(Uint8Array.from(filled, (v, k) => +(v || whole[k])), w, h, nm), 16, w, h, nm);
  const o = new Uint8Array(w * h * 2);
  for (let k = 0; k < w * h; k++) {
    o[k * 2] = land[k] && !out[k] ? 255 : Math.round(ease((36 - off[k]) / 32) * 255);
    o[k * 2 + 1] = land[k] ? (out[k] ? 0 : 255) : past[k] ? 0 : Math.round(ease(toEnd[k] / 8) * 255);
  }
  return o;
}
