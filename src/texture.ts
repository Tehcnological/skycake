// Resilient chart/diagram image decoding, dimension clamping, and WebGL texture upload helpers.
// Prevents silent black ground textures caused by undecoded/evicted HTMLImageElement bitmaps
// triggering WebGL INVALID_VALUE (1281) in texSubImage2D, oversized textures exceeding
// MAX_TEXTURE_SIZE, or uploads attempted while the WebGL context is lost.
import * as THREE from "three";

export type DecodedImageSource = ImageBitmap | HTMLImageElement | HTMLCanvasElement;

export type LoadImageResult = {
  source: DecodedImageSource;
  /** True when the image needs WebGL UNPACK_FLIP_Y_WEBGL (HTMLImageElement/Canvas); false for pre-flipped ImageBitmap. */
  flipY: boolean;
  width: number;
  height: number;
};

export type LoadImageDeps = {
  fetch?: typeof globalThis.fetch;
  createImageBitmap?: typeof globalThis.createImageBitmap;
  loadElement?: (url: string) => Promise<HTMLImageElement>;
  resizeCanvas?: (source: HTMLImageElement, width: number, height: number) => HTMLCanvasElement;
  sleep?: (ms: number) => Promise<void>;
};

export type LoadImageOptions = {
  maxTextureSize: number;
  maxAttempts?: number;
  retryDelaysMs?: readonly number[];
  deps?: LoadImageDeps;
};

const DEFAULT_RETRY_DELAYS = [150, 400] as const;

/** Computes clamped target dimensions preserving aspect ratio when max(w, h) > maxTextureSize. */
export function clampTextureDimensions(width: number, height: number, maxTextureSize: number): { width: number; height: number; scaled: boolean } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid image dimensions: ${width}x${height}`);
  }
  const cap = Number.isFinite(maxTextureSize) && maxTextureSize > 0 ? Math.floor(maxTextureSize) : 4096;
  const longest = Math.max(width, height);
  if (longest <= cap) return { width: Math.floor(width), height: Math.floor(height), scaled: false };
  const scale = cap / longest;
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
    scaled: true,
  };
}

/** Validates that a texture image source has positive dimensions and (for HTMLImageElement) completed decode. */
export function isValidImageSource(source: unknown): source is DecodedImageSource {
  if (!source || typeof source !== "object") return false;
  const s = source as { width?: unknown; height?: unknown; naturalWidth?: unknown; naturalHeight?: unknown; complete?: unknown };
  if (typeof s.naturalWidth === "number" || typeof s.naturalHeight === "number" || typeof s.complete === "boolean") {
    return s.complete === true && typeof s.naturalWidth === "number" && s.naturalWidth > 0 && typeof s.naturalHeight === "number" && s.naturalHeight > 0;
  }
  return typeof s.width === "number" && s.width > 0 && typeof s.height === "number" && s.height > 0;
}

/** Releases an ImageBitmap backing store if the texture holds one. */
export function closeImageSource(source: unknown): void {
  if (source && typeof source === "object" && "close" in source && typeof (source as ImageBitmap).close === "function") {
    try {
      (source as ImageBitmap).close();
    } catch {
      // Ignore already-closed ImageBitmap.
    }
  }
}

function defaultLoadElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

function defaultResizeCanvas(source: HTMLImageElement, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable for texture downsample");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

async function decodeViaBitmap(
  url: string,
  maxTextureSize: number,
  reload: boolean,
  fetchFn: typeof globalThis.fetch,
  createBitmapFn: typeof globalThis.createImageBitmap,
): Promise<LoadImageResult> {
  const res = await fetchFn(url, reload ? { cache: "reload" } : undefined);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const blob = await res.blob();
  const raw = await createBitmapFn(blob, { imageOrientation: "flipY" });
  if (!isValidImageSource(raw)) {
    closeImageSource(raw);
    throw new Error(`Decoded ImageBitmap has invalid dimensions for ${url}`);
  }
  const target = clampTextureDimensions(raw.width, raw.height, maxTextureSize);
  if (!target.scaled) {
    return { source: raw, flipY: false, width: raw.width, height: raw.height };
  }
  let resized: ImageBitmap;
  try {
    resized = await createBitmapFn(raw, {
      resizeWidth: target.width,
      resizeHeight: target.height,
      resizeQuality: "high",
    });
  } finally {
    closeImageSource(raw);
  }
  if (!isValidImageSource(resized)) {
    closeImageSource(resized);
    throw new Error(`Resized ImageBitmap has invalid dimensions for ${url}`);
  }
  return { source: resized, flipY: false, width: resized.width, height: resized.height };
}

async function decodeViaElement(
  url: string,
  maxTextureSize: number,
  loadElementFn: (url: string) => Promise<HTMLImageElement>,
  resizeCanvasFn: (source: HTMLImageElement, width: number, height: number) => HTMLCanvasElement,
): Promise<LoadImageResult> {
  const img = await loadElementFn(url);
  if (typeof img.decode === "function") {
    // Do NOT swallow decode() errors: a rejected decode leaves a broken backing store
    // that causes WebGL INVALID_VALUE (1281) in texSubImage2D.
    await img.decode();
  }
  const { naturalWidth, naturalHeight } = img;
  if (!isValidImageSource(img)) {
    throw new Error(`Decoded HTMLImageElement has invalid dimensions (${naturalWidth}x${naturalHeight}) for ${url}`);
  }
  const target = clampTextureDimensions(naturalWidth, naturalHeight, maxTextureSize);
  if (!target.scaled) {
    return { source: img, flipY: true, width: naturalWidth, height: naturalHeight };
  }
  const canvas = resizeCanvasFn(img, target.width, target.height);
  if (!isValidImageSource(canvas)) {
    throw new Error(`Downsampled canvas has invalid dimensions for ${url}`);
  }
  return { source: canvas, flipY: true, width: canvas.width, height: canvas.height };
}

/**
 * Fetches and explicitly decodes an image with bounded retries, positive-dimension validation,
 * and automatic clamping to `maxTextureSize`. Prefers a pinned `ImageBitmap` (immune to Blink
 * detached-HTMLImageElement decoded-cache eviction) and falls back to strictly decoded
 * `HTMLImageElement` when `createImageBitmap` is unavailable or fails.
 */
export async function loadDecodedImage(url: string, options: LoadImageOptions): Promise<LoadImageResult> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS;
  const fetchFn = options.deps?.fetch ?? (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : undefined);
  const createBitmapFn =
    options.deps?.createImageBitmap ?? (typeof globalThis.createImageBitmap === "function" ? globalThis.createImageBitmap.bind(globalThis) : undefined);
  const loadElementFn = options.deps?.loadElement ?? (typeof Image !== "undefined" ? defaultLoadElement : undefined);
  const resizeCanvasFn = options.deps?.resizeCanvas ?? defaultResizeCanvas;
  const sleep = options.deps?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    // Attempt 0 & 1 use default cache (preserving offline service-worker reads under transient OOM);
    // final attempt bypasses HTTP cache with cache: "reload" if online, falling back to default if offline.
    const tryReload = attempt === maxAttempts - 1 && attempt > 0;
    if (fetchFn && createBitmapFn) {
      try {
        return await decodeViaBitmap(url, options.maxTextureSize, tryReload, fetchFn, createBitmapFn);
      } catch (err) {
        lastError = err;
        if (tryReload) {
          // Offline fallback if cache: "reload" failed due to no network.
          try {
            return await decodeViaBitmap(url, options.maxTextureSize, false, fetchFn, createBitmapFn);
          } catch (err2) {
            lastError = err2;
          }
        }
      }
    }
    if (loadElementFn) {
      try {
        return await decodeViaElement(url, options.maxTextureSize, loadElementFn, resizeCanvasFn);
      } catch (err) {
        lastError = err;
      }
    }
    if (attempt + 1 < maxAttempts) {
      await sleep(delays[Math.min(attempt, delays.length - 1)] ?? 150);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Failed to decode texture ${url}: ${String(lastError)}`);
}

export type UploadContextLike = {
  readonly NO_ERROR: number;
  isContextLost(): boolean;
  getError(): number;
};

export type UploadRendererLike = {
  getContext(): UploadContextLike;
  initTexture(texture: THREE.Texture): void;
};

export type UploadTextureResult = {
  ok: boolean;
  glError: number;
  reason?: "context-lost" | "invalid-image" | "gl-error";
};

/**
 * Uploads a texture to the GPU only when the WebGL context is live and the backing image is valid,
 * then inspects `gl.getError()` so a failed `texSubImage2D` (such as GL_INVALID_VALUE 1281 or
 * GL_OUT_OF_MEMORY 1285) never silently leaves a black texture marked as uploaded in Three.js.
 */
export function uploadTextureSafe(renderer: UploadRendererLike, texture: THREE.Texture): UploadTextureResult {
  const gl = renderer.getContext();
  if (gl.isContextLost()) {
    return { ok: false, glError: gl.NO_ERROR, reason: "context-lost" };
  }
  if (!isValidImageSource(texture.image)) {
    return { ok: false, glError: gl.NO_ERROR, reason: "invalid-image" };
  }
  // Drain pre-existing unrelated GL errors so we only observe errors raised by this upload.
  let prior = gl.getError();
  for (let guard = 0; guard < 16 && prior !== gl.NO_ERROR; guard++) {
    prior = gl.getError();
  }
  texture.needsUpdate = true;
  renderer.initTexture(texture);
  if (gl.isContextLost()) {
    return { ok: false, glError: gl.NO_ERROR, reason: "context-lost" };
  }
  const err = gl.getError();
  if (err !== gl.NO_ERROR) {
    // Release the broken/zeroed GPU texture object so a subsequent retry allocates cleanly.
    texture.dispose();
    return { ok: false, glError: err, reason: "gl-error" };
  }
  return { ok: true, glError: gl.NO_ERROR };
}

/** Creates a Three.js sRGB Texture from a decoded chart image source. */
export function createChartTexture(decoded: LoadImageResult, maxAnisotropy: number): THREE.Texture {
  const texture = new THREE.Texture(decoded.source);
  texture.flipY = decoded.flipY;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
}

/** Disposes a Three.js texture and closes its ImageBitmap backing store if present. */
export function disposeChartTexture(texture: THREE.Texture | null | undefined): void {
  if (!texture) return;
  const img = texture.image;
  texture.dispose();
  closeImageSource(img);
}
