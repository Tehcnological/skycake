import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  clampTextureDimensions,
  createChartTexture,
  disposeChartTexture,
  isValidImageSource,
  loadDecodedImage,
  uploadTextureSafe,
  type UploadRendererLike,
} from "./texture.js";

test("clampTextureDimensions preserves valid sizes and clamps oversized charts cleanly", () => {
  assert.deepEqual(clampTextureDimensions(3827, 4096, 4096), { width: 3827, height: 4096, scaled: false });
  assert.deepEqual(clampTextureDimensions(4096, 3793, 2048), { width: 2048, height: 1896, scaled: true });
  assert.deepEqual(clampTextureDimensions(3827, 4096, 2048), { width: 1913, height: 2048, scaled: true });
  assert.throws(() => clampTextureDimensions(0, 4096, 4096), /Invalid image dimensions/);
  assert.throws(() => clampTextureDimensions(4096, -1, 4096), /Invalid image dimensions/);
});

test("isValidImageSource rejects incomplete, zero-sized, and null images", () => {
  assert.equal(isValidImageSource(null), false);
  assert.equal(isValidImageSource(undefined), false);
  assert.equal(isValidImageSource({ complete: false, naturalWidth: 4096, naturalHeight: 4096 }), false);
  assert.equal(isValidImageSource({ complete: true, naturalWidth: 0, naturalHeight: 4096 }), false);
  assert.equal(isValidImageSource({ complete: true, naturalWidth: 4096, naturalHeight: 3793 }), true);
  assert.equal(isValidImageSource({ width: 0, height: 512 }), false);
  assert.equal(isValidImageSource({ width: 3827, height: 4096, close() {} }), true);
});

test("loadDecodedImage retries after transient decode/OOM failures and succeeds with pinned ImageBitmap", async () => {
  let fetchCalls = 0;
  let bitmapCalls = 0;
  const fakeBlob = new Blob([new Uint8Array([1, 2, 3])]);
  const res = await loadDecodedImage("data/phoenix/sectional.webp", {
    maxTextureSize: 4096,
    maxAttempts: 3,
    retryDelaysMs: [0, 0],
    deps: {
      sleep: async () => {},
      fetch: (async () => {
        fetchCalls++;
        return { ok: true, status: 200, blob: async () => fakeBlob } as Response;
      }) as typeof fetch,
      createImageBitmap: (async () => {
        bitmapCalls++;
        if (bitmapCalls === 1) throw new DOMException("The source image cannot be decoded.", "EncodingError");
        return { width: 3827, height: 4096, close() {} } as unknown as ImageBitmap;
      }) as typeof createImageBitmap,
      loadElement: async () => {
        throw new Error("element fallback also fails on attempt 1");
      },
    },
  });
  assert.equal(fetchCalls, 2);
  assert.equal(bitmapCalls, 2);
  assert.equal(res.flipY, false);
  assert.equal(res.width, 3827);
  assert.equal(res.height, 4096);
});

test("loadDecodedImage clamps oversized ImageBitmap to maxTextureSize and closes the oversized original", async () => {
  let closedOriginal = false;
  const res = await loadDecodedImage("data/phoenix/tac.webp", {
    maxTextureSize: 2048,
    deps: {
      sleep: async () => {},
      fetch: (async () => ({ ok: true, status: 200, blob: async () => new Blob([new Uint8Array(4)]) }) as Response) as typeof fetch,
      createImageBitmap: (async (_src: unknown, opts?: ImageBitmapOptions) => {
        if (opts && "resizeWidth" in opts && opts.resizeWidth) {
          return { width: opts.resizeWidth, height: opts.resizeHeight, close() {} } as unknown as ImageBitmap;
        }
        return {
          width: 4096,
          height: 3793,
          close() {
            closedOriginal = true;
          },
        } as unknown as ImageBitmap;
      }) as typeof createImageBitmap,
    },
  });
  assert.equal(closedOriginal, true, "oversized raw ImageBitmap must be closed immediately after downsampling");
  assert.equal(res.width, 2048);
  assert.equal(res.height, 1896);
  assert.equal(res.flipY, false);
});

test("loadDecodedImage element fallback rejects naturalWidth===0 and failed decode() before retrying", async () => {
  let calls = 0;
  const res = await loadDecodedImage("data/phoenix/sectional.webp", {
    maxTextureSize: 4096,
    maxAttempts: 3,
    retryDelaysMs: [0, 0],
    deps: {
      sleep: async () => {},
      loadElement: async () => {
        calls++;
        if (calls === 1) {
          // Simulates broken HTMLImageElement where decode() rejects (previously swallowed by .catch(() => {}))
          return {
            complete: true,
            naturalWidth: 3827,
            naturalHeight: 4096,
            decode: async () => {
              throw new Error("EncodingError: bad image data");
            },
          } as unknown as HTMLImageElement;
        }
        if (calls === 2) {
          // Simulates onload with naturalWidth === 0
          return {
            complete: true,
            naturalWidth: 0,
            naturalHeight: 0,
            decode: async () => {},
          } as unknown as HTMLImageElement;
        }
        return {
          complete: true,
          naturalWidth: 3827,
          naturalHeight: 4096,
          decode: async () => {},
        } as unknown as HTMLImageElement;
      },
    },
  });
  assert.equal(calls, 3);
  assert.equal(res.flipY, true);
  assert.equal(res.width, 3827);
  assert.equal(res.height, 4096);
});

test("uploadTextureSafe guards lost WebGL contexts, rejects invalid images, and catches GL 1281 errors", () => {
  let initCalls = 0;
  let lost = true;
  let nextGlErr = 0;
  const renderer: UploadRendererLike = {
    getContext: () => ({
      NO_ERROR: 0,
      isContextLost: () => lost,
      getError: () => {
        const e = nextGlErr;
        nextGlErr = 0;
        return e;
      },
    }),
    initTexture: () => {
      initCalls++;
    },
  };

  // 1. Context lost -> skips upload cleanly without touching WebGL
  const validTex = createChartTexture({ source: { width: 512, height: 512, close() {} } as unknown as ImageBitmap, flipY: false, width: 512, height: 512 }, 4);
  assert.deepEqual(uploadTextureSafe(renderer, validTex), { ok: false, glError: 0, reason: "context-lost" });
  assert.equal(initCalls, 0);

  // 2. Live context but invalid image (naturalWidth === 0) -> blocked before initTexture
  lost = false;
  const badTex = new THREE.Texture({ complete: true, naturalWidth: 0, naturalHeight: 0 } as unknown as HTMLImageElement);
  assert.deepEqual(uploadTextureSafe(renderer, badTex), { ok: false, glError: 0, reason: "invalid-image" });
  assert.equal(initCalls, 0);

  // 3. GL_INVALID_VALUE (1281) raised during texSubImage2D -> caught and texture disposed for retry
  let disposed = false;
  validTex.addEventListener("dispose", () => {
    disposed = true;
  });
  const renderer1281: UploadRendererLike = {
    getContext: () => ({
      NO_ERROR: 0,
      isContextLost: () => false,
      getError: () => {
        const e = nextGlErr;
        nextGlErr = 0;
        return e;
      },
    }),
    initTexture: () => {
      initCalls++;
      nextGlErr = 1281; // GL_INVALID_VALUE
    },
  };
  assert.deepEqual(uploadTextureSafe(renderer1281, validTex), { ok: false, glError: 1281, reason: "gl-error" });
  assert.equal(disposed, true, "broken GPU texture must be disposed when GL 1281 occurs");

  // 4. Clean upload returns ok: true
  const cleanRes = uploadTextureSafe(renderer, validTex);
  assert.deepEqual(cleanRes, { ok: true, glError: 0 });

  // 5. disposeChartTexture closes ImageBitmap cleanly
  let closed = false;
  const bmpTex = createChartTexture(
    {
      source: {
        width: 256,
        height: 256,
        close() {
          closed = true;
        },
      } as unknown as ImageBitmap,
      flipY: false,
      width: 256,
      height: 256,
    },
    4,
  );
  disposeChartTexture(bmpTex);
  assert.equal(closed, true);
});
