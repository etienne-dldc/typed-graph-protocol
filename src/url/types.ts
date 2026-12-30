/** Limits enforced while parsing AQF JSON URL input. */
export interface TJsonURLLimits {
  readonly maxChars: number;
  readonly maxValues: number;
  readonly maxDepth: number;
}

/** Options for building a GET endpoint URL. */
export interface TTryBuildGetUrlOptions {
  maxUrlLength?: number;
}
