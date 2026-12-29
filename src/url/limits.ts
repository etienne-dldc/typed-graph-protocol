import type { TJsonURLLimits } from "./types.ts";

export const JSONURL_LIMITS: TJsonURLLimits = {
  maxChars: 1 << 15,
  maxValues: 1 << 12,
  maxDepth: 128,
};

export const DEFAULT_MAX_URL_LENGTH = 2000;

export const MAX_STRINGIFY_DEPTH = 512;

export const EMPTY_STRING_AQF = "!e";
