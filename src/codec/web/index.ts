// Strict web codec envelope/metadata engine adapted from @dldc/zenjson and a
// reference implementation (MIT, Copyright (c) 2023 Etienne Dldc), reduced to
// the fixed TGP v1 tags with no runtime dependencies.
// See THIRD_PARTY_NOTICES.md.

import {
  CodecErreur,
  createCodecError,
  type TCodecErrorCode,
  type TCodecErrorInit,
  type TCodecErreurData,
} from "../../internal/codec-errors.ts";
import { decodeWebArgs, decodeWebValue } from "./decode.ts";
import { encodeWebArgs, encodeWebPayload } from "./encode.ts";
import type { TWebArgsEnvelope, TWebCodecOptions, TWebEnvelope } from "./types.ts";

export type { TCodecErrorCode, TCodecErrorInit, TCodecErreurData };
export { CodecErreur, createCodecError };
export {
  TEMPORAL_TYPE_NAMES,
  getTemporalKind,
  isTemporalTypeName,
  type TTemporalConstructor,
  type TTemporalNamespace,
  type TTemporalTypeName,
} from "../../internal/temporal.ts";
export type {
  TBigIntPayload,
  TCodec,
  TCodecEncodedPayload,
  TRegExpPayload,
  TSpecialNumberToken,
  TTemporalPayload,
  TTemporalTagName,
  TWebArgsEnvelope,
  TWebCodecOptions,
  TWebEnvelope,
  TWebMeta,
  TWebMetaNode,
  TWebMetaValues,
  TWebTagName,
} from "./types.ts";

/** Encode a value into a Web Codec data envelope (`{ data, meta? }`). */
export function webCodecEncode(value: unknown, options: TWebCodecOptions = {}): TWebEnvelope {
  const payload = encodeWebPayload(value, options);
  return payload.meta === undefined
    ? { data: payload.value }
    : { data: payload.value, meta: payload.meta };
}

/** Decode a Web Codec data envelope (`{ data, meta? }`) back into its runtime value. */
export function webCodecDecode(value: unknown, options: TWebCodecOptions = {}): unknown {
  return decodeWebValue(value, options);
}

/** Encode an arguments array into a Web Codec arguments envelope (`{ args, meta? }`). */
export function webCodecEncodeArgs(
  args: unknown,
  options: TWebCodecOptions = {},
): TWebArgsEnvelope {
  const payload = encodeWebArgs(args, options);
  return payload.meta === undefined
    ? { args: payload.value as unknown[] }
    : { args: payload.value as unknown[], meta: payload.meta };
}

/** Decode a Web Codec arguments envelope (`{ args, meta? }`) into its arguments array. */
export function webCodecDecodeArgs(value: unknown, options: TWebCodecOptions = {}): unknown[] {
  return decodeWebArgs(value, options);
}
