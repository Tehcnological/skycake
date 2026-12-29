export declare function isCompressedDem(bytes: Uint8Array): boolean;
/** Forward 2D planar predictor (left + up - upLeft) with ZigZag mapping to Uint16Array. Exact modulo 2^16. */
export declare function predict2dEncode(grid: Int16Array, nx: number, ny: number): Uint16Array;
/** Inverse 2D planar predictor from ZigZag Uint16Array back to exact Int16Array. */
export declare function predict2dDecode(encoded: Uint16Array, nx: number, ny: number): Int16Array;
/** Encode an Int16Array elevation grid into a compact lossless SCD1 buffer (8-byte header + gzipped 2D residuals). */
export declare function encodeDem(grid: Int16Array, nx: number, ny: number): Promise<Uint8Array>;
/** Decode either a lossless SCD1-compressed DEM or a legacy uncompressed Int16Array .bin buffer. */
export declare function decodeDem(buffer: ArrayBuffer | Uint8Array): Promise<Int16Array>;
