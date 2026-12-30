import type { TWebMeta } from "../codec/web/types.ts";
import type { TGPCodecName } from "../discovery.ts";

/** Limits enforced while parsing AQF JSON URL input. */
export interface TJsonURLLimits {
  readonly maxChars: number;
  readonly maxValues: number;
  readonly maxDepth: number;
}

/** Options for building a GET endpoint URL. */
export interface TTryBuildGetUrlOptions {
  maxUrlLength?: number;
  meta?: unknown;
}

/** Options for parsing a GET endpoint query string. */
export interface TParseGetQueryOptions {
  codec?: TGPCodecName;
}

/** Parsed GET endpoint query values. */
export interface TGetQuery {
  readonly args: unknown[];
  readonly meta?: TWebMeta;
}
