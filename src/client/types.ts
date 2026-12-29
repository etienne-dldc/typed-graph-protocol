import type { TGPCodecName, TGPDiscovery, TGPGetMode } from "../discovery.ts";
import type { TTemporalNamespace } from "../internal/temporal.ts";

export interface TGPClientOptions {
  temporal?: TTemporalNamespace;
  init?: RequestInit;
  maxDepth?: number;
  maxNodes?: number;
  /**
   * Codec used by direct endpoint calls. Defaults to plain JSON.
   */
  codec?: TGPCodecName;
  /**
   * GET mode used by query calls. Defaults to `"never"`.
   */
  get?: TGPGetMode;
}

export interface TGPClient {
  getDiscovery(): Promise<TGPDiscovery>;
  execMutation<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): Promise<T>;
  execQuery<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): Promise<T>;
  execStream<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): AsyncIterable<T>;
}
