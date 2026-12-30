import type { TTemporalNamespace, TTemporalTypeName } from "../../internal/temporal.ts";

/** Codec interface used by the client to encode arguments and decode results. */
export interface TCodec {
  encode(value: unknown): unknown;
  decode(value: unknown): unknown;
}

/** Fixed tag names defined by the Web Codec. */
export type TWebTagName =
  | "date"
  | "bigint"
  | "url"
  | "regexp"
  | "number"
  | "temporal"
  | "undefined";

/** Metadata tag name. */
export type TWebMetaNode = TWebTagName;

/** Tag metadata for a root value or path-keyed nested values. */
export type TWebMetaValues = TWebMetaNode | Record<string, TWebMetaNode>;

/** Strict Web Codec wire envelope. */
export interface TWebEnvelope {
  json: unknown; // strictly JSON-safe
  meta?: {
    v: 1;
    values: TWebMetaValues;
  };
}

/** Options for Web Codec encoding and decoding. */
export interface TWebCodecOptions {
  temporal?: TTemporalNamespace;
  maxDepth?: number;
  maxNodes?: number;
}

/** Wire payload for a BigInt value. */
export interface TBigIntPayload {
  readonly negative: boolean;
  readonly digits: string;
}

/** Wire payload for a RegExp value. */
export interface TRegExpPayload {
  readonly source: string;
  readonly flags: string;
}

/** Wire tokens for special number values. */
export type TSpecialNumberToken = "NaN" | "Infinity" | "-Infinity" | "NegZero";

/** Wire payload for a Temporal value. */
export interface TTemporalPayload {
  readonly kind: TTemporalTypeName;
  readonly value: string;
}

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
