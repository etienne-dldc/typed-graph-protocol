import type { TJsonURLLimits } from "./types.ts";

/** Default parsing limits for AQF JSON URL values. */
export const JSONURL_LIMITS: TJsonURLLimits = {
  maxChars: 1 << 15,
  maxValues: 1 << 12,
  maxDepth: 128,
};

/** Default maximum URL length for GET request encoding. */
export const DEFAULT_MAX_URL_LENGTH = 2000;

/** Maximum nesting depth supported by AQF stringification. */
export const MAX_STRINGIFY_DEPTH = 512;

/** AQF encoding of the empty string. */
export const EMPTY_STRING_AQF = "!e";
