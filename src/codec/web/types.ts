import type { TTemporalNamespace, TTemporalTypeName } from "../../internal/temporal.ts";

export interface TCodec {
  encode(value: unknown): unknown;
  decode(value: unknown): unknown;
}

export type TWebTagName =
  | "date"
  | "bigint"
  | "url"
  | "regexp"
  | "number"
  | "temporal"
  | "undefined";

export type TWebMetaNode =
  | [name: TWebTagName]
  | [name: TWebTagName, children: Record<string, TWebMetaNode>];

export type TWebMetaValues = TWebMetaNode | Record<string, TWebMetaNode>;

export interface TWebEnvelope {
  json: unknown; // strictly JSON-safe
  meta?: {
    v: 1;
    values?: TWebMetaValues;
  };
}

export interface TWebCodecOptions {
  temporal?: TTemporalNamespace;
  maxDepth?: number;
  maxNodes?: number;
}

export interface TBigIntPayload {
  readonly negative: boolean;
  readonly digits: string;
}

export interface TRegExpPayload {
  readonly source: string;
  readonly flags: string;
}

export type TSpecialNumberToken = "NaN" | "Infinity" | "-Infinity" | "NegZero";

export interface TTemporalPayload {
  readonly kind: TTemporalTypeName;
  readonly value: string;
}

export interface TWebCodecRuntime extends TCodec {
  readonly name: "web";
  readonly customTypes: readonly TWebTagName[];
}

export interface TRestoreContext {
  readonly temporal?: TTemporalNamespace;
}

export interface TWebTag {
  readonly name: TWebTagName;
  check(value: unknown): boolean;
  sanitize(value: unknown): unknown;
  restore(value: unknown, ctx: TRestoreContext): unknown;
}

export interface TSanitizeNode {
  readonly json: unknown;
  readonly type?: string;
  readonly children?: Record<string, unknown>;
}
