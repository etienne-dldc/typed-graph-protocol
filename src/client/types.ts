import type { TGPCodecName, TGPGetMode } from "../discovery.ts";
import type { TTemporalNamespace } from "../internal/temporal.ts";

export interface TGPDiscoveryOptions {
  init?: RequestInit;
}

export interface TGPExecOptions {
  codec?: TGPCodecName;
  getSupport?: TGPGetMode;
  temporal?: TTemporalNamespace;
  maxDepth?: number;
  maxNodes?: number;
  init?: RequestInit;
}
