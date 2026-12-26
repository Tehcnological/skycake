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
function distance(on: Uint8Array, w: number, h: number, nm: Float32Array): Float32Array {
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

const ease = (v: number) => {
  const e = Math.min(1, Math.max(0, v));
  return e * e * (3 - 2 * e);
};

// Three box blurs, 5 cells wide, each way.
function smooth(a: Float32Array, w: number, h: number): Float32Array {
  for (let pass = 0; pass < 3; pass++) for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let b = -2; b <= 2; b++) sum += a[Math.min(h - 1, Math.max(0, y + b * dy)) * w + Math.min(w - 1, Math.max(0, x + b * dx))];
      o[y * w + x] = sum / 5;
    }
    a = o;
  }
  return a;
}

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
 * The fade picture. Strength: full to 12 NM off land, gone by 70, smoothed; in the Gulf measured from the chart's end instead.
 * Markings: whole on land, easing out over the last 8 NM of chart. land (ours), chart (0: white paper), gulf, ground
 * (any country's, or a lake above the sea): a byte a cell. nm: a cell's size by row. After those pairs, another
 * two: how the ground goes dark toward land no chart shows (Canada, Mexico, Cuba), seen from afar and up close.
 */
export function fadeOf(land: Uint8Array, chart: Uint8Array, gulf: Uint8Array, w: number, h: number, nm: Float32Array, ground: Uint8Array = new Uint8Array(w * h)): Uint8Array {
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
  const toLand = distance(land, w, h, nm), toEnd = distance(past, w, h, nm);
  // The charts end square in the Gulf: rounded, plain water filling the corners.
  const round = blur(land.map((v, k) => +(v || inGulf[k])), 60, w, h, nm);
  const strength = smooth(distance(land.map((v, k) => +(v || (gulfward[k] && round[k] > 0.5))), w, h, nm).map((d) => ease((70 - d) / 58)), w, h);
  // Small ground by our own land is ours: an islet or a cape's tip past the chart's end (Maine, Bristol Bay). It darkens nothing.
  const pieces = (on: Uint8Array) => {
    const seen = new Uint8Array(w * h);
    for (let k = 0; k < w * h; k++) if (on[k] && !seen[k]) {
      const piece = [k];
      let near = 1e9;
      seen[k] = 1;
      for (let i = 0; i < piece.length; i++) {
        const q = piece[i], x = q % w;
        near = Math.min(near, toLand[q]);
        for (const n of [x ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) if (n >= 0 && n < w * h && on[n] && !seen[n]) seen[n] = 1, piece.push(n);
      }
      if (piece.length < 60 && near < 8) for (const q of piece) on[q] = 0;
    }
    return on;
  };
  const dark = pieces(past.map((v, k) => +(v && ground[k]))), foreign = pieces(ground.map((v, k) => +(v && !land[k])));
  const toDark = distance(dark, w, h, nm), beyond = distance(past.map((v) => +!v), w, h, nm);
  // From afar the edge is our border's own line, not the charts' square ends: other countries' land is gone 30 NM out, and the
  // corners of what the charts leave dark are rounded. The water off their coasts goes with it.
  const abroad = blur(foreign, 20, w, h, nm), corners = blur(dark, 45, w, h, nm);
  const afar = Float32Array.from(toDark, (d, k) => (1 - Math.min(1, abroad[k] * 2) * ease((toLand[k] + 6) / 34)) * ease((0.5 - corners[k]) / 0.4) * ease(d / 26));
  // Past the chart, sooner: a strait between dark shores would show as a lit streak.
  const close = toDark.map((d, k) => ease(d / (12 + beyond[k] * 5)));
  const o = new Uint8Array(w * h * 4);
  for (let k = 0; k < w * h; k++) {
    o[(w * h + k) * 2] = Math.round(afar[k] * 255);
    o[(w * h + k) * 2 + 1] = Math.round(close[k] * 255);
    o[k * 2] = land[k] ? 255 : Math.round(strength[k] * 255);
    o[k * 2 + 1] = land[k] ? 255 : past[k] ? 0 : Math.round(ease(toEnd[k] / Math.min(8, toEnd[k] + toLand[k] * 1.5 + 1e-6)) * 255);
  }
  return o;
}
