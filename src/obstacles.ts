// Compact binary encoder/decoder for FAA Digital Obstacle File (DOF) structures >= 500 ft AGL.
// Pure: no DOM or runtime dependencies.
// Note: Visualization layer only (500 ft AGL display threshold does NOT establish obstacle clearance
// or comprehensive terrain safety; SkyCake is not for navigation).

export type Obstacle = {
  lat: number;
  lon: number;
  agl: number;
  amsl: number;
};

export type ObstacleSet = {
  minAgl: number;
  items: Obstacle[];
};

const MAGIC = [0x53, 0x43, 0x4f, 0x31]; // "SCO1"
const HEADER_BYTES = 12;
const RECORD_BYTES = 12;

/** Encode obstacle records to compact little-endian SCO1 binary (12-byte header + 12 bytes/record). */
export function encodeObstacles(items: Obstacle[], minAgl = 500): Uint8Array {
  const buf = new ArrayBuffer(HEADER_BYTES + items.length * RECORD_BYTES);
  const u8 = new Uint8Array(buf);
  u8.set(MAGIC, 0);
  const dv = new DataView(buf);
  dv.setUint32(4, items.length, true);
  dv.setUint16(8, Math.max(0, Math.min(65535, Math.round(minAgl))), true);
  dv.setUint16(10, 0, true);
  for (let i = 0; i < items.length; i++) {
    const o = HEADER_BYTES + i * RECORD_BYTES;
    const it = items[i];
    dv.setFloat32(o, it.lat, true);
    dv.setFloat32(o + 4, it.lon, true);
    dv.setUint16(o + 8, Math.max(0, Math.min(65535, Math.round(it.agl))), true);
    dv.setUint16(o + 10, Math.max(0, Math.min(65535, Math.round(it.amsl))), true);
  }
  return u8;
}

/** Decode an SCO1 binary buffer back into obstacle records. */
export function decodeObstacles(input: ArrayBuffer | Uint8Array): ObstacleSet {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < HEADER_BYTES) throw new Error("obstacles: truncated SCO1 header");
  if (bytes[0] !== MAGIC[0] || bytes[1] !== MAGIC[1] || bytes[2] !== MAGIC[2] || bytes[3] !== MAGIC[3]) {
    throw new Error("obstacles: invalid SCO1 magic");
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = dv.getUint32(4, true);
  const minAgl = dv.getUint16(8, true);
  const expected = HEADER_BYTES + count * RECORD_BYTES;
  if (bytes.byteLength < expected) throw new Error(`obstacles: expected ${expected} bytes, got ${bytes.byteLength}`);
  const items: Obstacle[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const o = HEADER_BYTES + i * RECORD_BYTES;
    items[i] = {
      lat: dv.getFloat32(o, true),
      lon: dv.getFloat32(o + 4, true),
      agl: dv.getUint16(o + 8, true),
      amsl: dv.getUint16(o + 10, true),
    };
  }
  return { minAgl, items };
}
