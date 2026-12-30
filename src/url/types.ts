export interface TJsonURLLimits {
  readonly maxChars: number;
  readonly maxValues: number;
  readonly maxDepth: number;
}

export interface TTryBuildGetUrlOptions {
  maxUrlLength?: number;
}
