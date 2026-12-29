import type { ApiEndpointType, TGPCodecName, TGPDiscovery, TGPGetMode } from "../discovery.ts";
import type { TCodec } from "../codec/web/index.ts";
import type { TTemporalNamespace } from "../internal/temporal.ts";

export interface TGPClientOptions {
  temporal?: TTemporalNamespace;
  init?: RequestInit;
  maxDepth?: number;
  maxNodes?: number;
  /**
   * Codec used by direct calls when discovery is not loaded. Defaults to the
   * cached discovery codec when available, otherwise plain JSON.
   */
  codec?: TGPCodecName;
  /**
   * GET mode used by direct query calls when discovery is not loaded. Defaults
   * to `"never"`. When discovery is cached, its `get` field takes precedence.
   */
  get?: TGPGetMode;
}

export interface TGPClient {
  readonly baseUrl: string;
  getDiscovery(): Promise<TGPDiscovery>;
  refreshDiscovery(): Promise<TGPDiscovery>;
  exec<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): Promise<T>;
  query<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): Promise<T>;
  mutation<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): Promise<T>;
  stream<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): AsyncIterable<T>;
}

export type TEndpointKindEntry = ApiEndpointType | "invalid";

export interface TGPClientState {
  discovery: TGPDiscovery;
  codec: TCodec;
  getMode: TGPGetMode;
  endpointTypes: Map<string, TEndpointKindEntry>;
}

export interface TDirectCallResolution {
  readonly codec: TCodec;
  readonly getMode: TGPGetMode;
  readonly discoveryState?: TGPClientState;
}
