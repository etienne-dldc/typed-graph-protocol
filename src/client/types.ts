import type { TGPCodecName, TGPGetMode } from "../discovery.ts";
import type { TTemporalNamespace } from "../internal/temporal.ts";

/** Options for `getDiscovery`. */
export interface TGPDiscoveryOptions {
  init?: RequestInit;
}

/** Options for direct endpoint execution. */
export interface TGPExecOptions {
  codec?: TGPCodecName;
  getSupport?: TGPGetMode;
  temporal?: TTemporalNamespace;
  maxDepth?: number;
  maxNodes?: number;
  init?: RequestInit;
}
