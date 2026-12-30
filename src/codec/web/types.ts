import type { TGPCodecName } from "../../discovery.ts";
import type { TTemporalNamespace } from "../../internal/temporal.ts";

/** Encoded value payload plus optional Web Codec metadata. */
export interface TCodecEncodedPayload {
  readonly value: unknown;
  readonly meta?: TWebMeta;
}

/** Codec interface used by the client to encode arguments and decode envelopes. */
export interface TCodec {
  readonly name: TGPCodecName;
  encode(value: unknown): TCodecEncodedPayload;
  decodeEnvelope(value: unknown): unknown;
}

/** Temporal tag names defined by the Web Codec. */
export type TTemporalTagName =
  | "temporal.instant"
  | "temporal.zonedDateTime"
  | "temporal.plainDateTime"
  | "temporal.plainDate"
  | "temporal.plainTime"
  | "temporal.plainYearMonth"
  | "temporal.plainMonthDay"
  | "temporal.duration";

/** Fixed tag names defined by the Web Codec. */
export type TWebTagName =
  | "date"
  | "bigint"
  | "url"
  | "regexp"
  | "number"
  | TTemporalTagName
  | "undefined";

/** Metadata tag name. */
export type TWebMetaNode = TWebTagName;

/** Tag metadata for a root value or path-keyed nested values. */
export type TWebMetaValues = TWebMetaNode | Record<string, TWebMetaNode>;

/** Strict Web Codec metadata shape. Paths are relative to the envelope's args or data value. */
export interface TWebMeta {
  v: 1;
  values: TWebMetaValues;
}

/** Endpoint result/data envelope: `{ data, meta? }`. */
export interface TWebEnvelope {
  data: unknown; // strictly JSON-safe
  meta?: TWebMeta;
}

/** Endpoint arguments envelope: `{ args, meta? }`. */
export interface TWebArgsEnvelope {
  args: unknown[];
  meta?: TWebMeta;
}

/** Options for Web Codec encoding and decoding. */
export interface TWebCodecOptions {
  temporal?: TTemporalNamespace;
  maxDepth?: number;
  maxNodes?: number;
}

/** Wire payload for a BigInt value: decimal `toString()` followed by `n`. */
export type TBigIntPayload = string;

/** Wire payload for a RegExp value. */
export interface TRegExpPayload {
  readonly source: string;
  readonly flags: string;
}

/** Wire tokens for special number values. */
export type TSpecialNumberToken = "NaN" | "Infinity" | "-Infinity" | "NegZero";

/** Wire payload for a Temporal value: its canonical string representation. */
export type TTemporalPayload = string;

/** Context used while restoring tagged values. */
export interface TRestoreContext {
  readonly temporal?: TTemporalNamespace;
}

/** Definition of a Web Codec tagged value. */
export interface TWebTag {
  readonly name: TWebTagName;
  check(value: unknown): boolean;
  sanitize(value: unknown): unknown;
  restore(value: unknown, ctx: TRestoreContext): unknown;
}

/** Intermediate sanitized node used while encoding. */
export interface TSanitizeNode {
  readonly json: unknown;
  readonly type?: TWebTagName;
  readonly children?: Record<string, TWebMetaNode>;
}
