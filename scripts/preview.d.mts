import type { Server } from "node:http";

export declare const VIEWER_CSP: string;

export declare function previewHeaders(pathname?: string): Record<string, string>;

export declare function isLoopbackHost(host: unknown, port?: number): boolean;

export declare function createPreviewServer(options?: {
  root?: string;
  useWww?: boolean;
}): Promise<Server>;
