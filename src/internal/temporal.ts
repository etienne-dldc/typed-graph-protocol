/** Temporal type names supported by the Web Codec. */
export const TEMPORAL_TYPE_NAMES = [
  "Instant",
  "ZonedDateTime",
  "PlainDateTime",
  "PlainDate",
  "PlainTime",
  "PlainYearMonth",
  "PlainMonthDay",
  "Duration",
] as const;

/** A supported Temporal type name. */
export type TTemporalTypeName = (typeof TEMPORAL_TYPE_NAMES)[number];

/** Minimal Temporal constructor shape needed to restore values. */
export interface TTemporalConstructor {
  from(value: string): unknown;
}

/** Subset of the Temporal namespace used by the Web Codec. */
export type TTemporalNamespace = {
  readonly [K in TTemporalTypeName]?: TTemporalConstructor | undefined;
};

/** Test whether a value is a supported Temporal type name. */
export function isTemporalTypeName(value: unknown): value is TTemporalTypeName {
  return typeof value === "string" && (TEMPORAL_TYPE_NAMES as readonly string[]).includes(value);
}

/** Return the Temporal type name for a Temporal value, if recognized. */
export function getTemporalKind(value: unknown): TTemporalTypeName | undefined {
  const tag = Object.prototype.toString.call(value);
  if (!tag.startsWith("[object Temporal.") || !tag.endsWith("]")) {
    return undefined;
  }
  const kind = tag.slice("[object Temporal.".length, -1);
  return isTemporalTypeName(kind) ? kind : undefined;
}

/** Return the global Temporal namespace when available. */
export function getGlobalTemporal(): TTemporalNamespace | undefined {
  const temporal = (globalThis as { Temporal?: unknown }).Temporal;
  if (temporal === null || (typeof temporal !== "object" && typeof temporal !== "function")) {
    return undefined;
  }
  return temporal as TTemporalNamespace;
}
