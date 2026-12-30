// Lossless DEM binary codec: 2D planar predictor + ZigZag + gzip ("SCD1" header), with transparent
// fallback for legacy uncompressed Int16Array .bin files. Works in both browser (DecompressionStream)
// and Node without adding any runtime dependency.

const MAGIC = [0x53, 0x43, 0x44, 0x31] as const; // "SCD1"
const HEADER_BYTES = 8;

export function isCompressedDem(bytes: Uint8Array): boolean {
  return bytes.byteLength >= HEADER_BYTES &&
    bytes[0] === MAGIC[0] &&
    bytes[1] === MAGIC[1] &&
    bytes[2] === MAGIC[2] &&
    bytes[3] === MAGIC[3];
}

/** Forward 2D planar predictor (left + up - upLeft) with ZigZag mapping to Uint16Array. Exact modulo 2^16. */
export function predict2dEncode(grid: Int16Array, nx: number, ny: number): Uint16Array {
  const out = new Uint16Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const row = j * nx;
    for (let i = 0; i < nx; i++) {
      const idx = row + i;
      const pred =
        j === 0
          ? i === 0 ? 0 : grid[idx - 1]
          : i === 0 ? grid[idx - nx] : grid[idx - 1] + grid[idx - nx] - grid[idx - nx - 1];
      // Exact 16-bit signed residual (wraps cleanly in Int16 domain so decode is bit-exact for all Int16 inputs).
      const diff = ((grid[idx] - pred) << 16) >> 16;
      out[idx] = ((diff << 1) ^ (diff >> 31)) & 0xffff;
    }
  }
  return out;
}

/** Inverse 2D planar predictor from ZigZag Uint16Array back to exact Int16Array. */
export function predict2dDecode(encoded: Uint16Array, nx: number, ny: number): Int16Array {
  const out = new Int16Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const row = j * nx;
    for (let i = 0; i < nx; i++) {
      const idx = row + i;
      const zz = encoded[idx];
      const diff = (zz >>> 1) ^ -(zz & 1);
      const pred =
        j === 0
          ? i === 0 ? 0 : out[idx - 1]
          : i === 0 ? out[idx - nx] : out[idx - 1] + out[idx - nx] - out[idx - nx - 1];
      out[idx] = (pred + diff) & 0xffff;
    }
  }
  return out;
}

async function gzipCompress(data: Uint8Array): Promise<Uint8Array> {
  const payload = new Uint8Array(data.buffer, data.byteOffset, data.byteLength) as Uint8Array<ArrayBuffer>;
  const stream = new Blob([payload]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gzipDecompress(data: Uint8Array): Promise<Uint8Array> {
  const payload = new Uint8Array(data.buffer, data.byteOffset, data.byteLength) as Uint8Array<ArrayBuffer>;
  const stream = new Blob([payload]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Encode an Int16Array elevation grid into a compact lossless SCD1 buffer (8-byte header + gzipped 2D residuals). */
export async function encodeDem(grid: Int16Array, nx: number, ny: number): Promise<Uint8Array> {
  if (grid.length !== nx * ny) throw new Error(`DEM length ${grid.length} does not match ${nx}x${ny}`);
  const residuals = predict2dEncode(grid, nx, ny);
  const gz = await gzipCompress(new Uint8Array(residuals.buffer, residuals.byteOffset, residuals.byteLength));
  const out = new Uint8Array(HEADER_BYTES + gz.byteLength);
  out.set(MAGIC, 0);
  const view = new DataView(out.buffer);
  view.setUint16(4, nx, true);
  view.setUint16(6, ny, true);
  out.set(gz, HEADER_BYTES);
  return out;
}

/** Decode either a lossless SCD1-compressed DEM or a legacy uncompressed Int16Array .bin buffer. */
export async function decodeDem(buffer: ArrayBuffer | Uint8Array): Promise<Int16Array> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!isCompressedDem(bytes)) {
    // Legacy uncompressed little-endian Int16Array.
    const copy = bytes.byteOffset % 2 === 0 ? bytes : bytes.slice();
    return new Int16Array(copy.buffer, copy.byteOffset, copy.byteLength / 2);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, HEADER_BYTES);
  const nx = view.getUint16(4, true);
  const ny = view.getUint16(6, true);
  const raw = await gzipDecompress(bytes.subarray(HEADER_BYTES));
  const aligned = raw.byteOffset % 2 === 0 ? raw : raw.slice();
  const residuals = new Uint16Array(aligned.buffer, aligned.byteOffset, aligned.byteLength / 2);
  if (residuals.length !== nx * ny) throw new Error(`corrupt SCD1 DEM: got ${residuals.length} samples, expected ${nx}x${ny}`);
  return predict2dDecode(residuals, nx, ny);
}
