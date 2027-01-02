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
/** Computes clamped target dimensions preserving aspect ratio when max(w, h) > maxTextureSize. */
export declare function clampTextureDimensions(width: number, height: number, maxTextureSize: number): {
    width: number;
    height: number;
    scaled: boolean;
};
/** Validates that a texture image source has positive dimensions and (for HTMLImageElement) completed decode. */
export declare function isValidImageSource(source: unknown): source is DecodedImageSource;
/** Releases an ImageBitmap backing store if the texture holds one. */
export declare function closeImageSource(source: unknown): void;
/**
 * Fetches and explicitly decodes an image with bounded retries, positive-dimension validation,
 * and automatic clamping to `maxTextureSize`. Prefers a pinned `ImageBitmap` (immune to Blink
 * detached-HTMLImageElement decoded-cache eviction) and falls back to strictly decoded
 * `HTMLImageElement` when `createImageBitmap` is unavailable or fails.
 */
export declare function loadDecodedImage(url: string, options: LoadImageOptions): Promise<LoadImageResult>;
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
export declare function uploadTextureSafe(renderer: UploadRendererLike, texture: THREE.Texture): UploadTextureResult;
/** Creates a Three.js sRGB Texture from a decoded chart image source. */
export declare function createChartTexture(decoded: LoadImageResult, maxAnisotropy: number): THREE.Texture;
/** Disposes a Three.js texture and closes its ImageBitmap backing store if present. */
export declare function disposeChartTexture(texture: THREE.Texture | null | undefined): void;
