// Strict web codec envelope/metadata engine adapted from @dldc/zenjson and a
// reference implementation (MIT, Copyright (c) 2023 Etienne Dldc), reduced to
// the seven TGP v1 fixed tags with no runtime dependencies.
// See THIRD_PARTY_NOTICES.md.

import {
  CodecErreur,
  createCodecError,
  type TCodecErrorCode,
  type TCodecErrorInit,
  type TCodecErreurData,
} from "../../internal/codec-errors.ts";
import { decodeWebValue } from "./decode.ts";
import { encodeWebValue } from "./encode.ts";
import type { TWebCodecOptions } from "./types.ts";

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
  TRegExpPayload,
  TSpecialNumberToken,
  TTemporalPayload,
  TWebCodecOptions,
  TWebEnvelope,
  TWebMetaNode,
  TWebMetaValues,
  TWebTagName,
} from "./types.ts";

/** Encode a value using the strict Web Codec envelope. */
export function webCodecEncode(value: unknown, options: TWebCodecOptions = {}): unknown {
  return encodeWebValue(value, options);
}

/** Decode a Web Codec envelope back into its runtime value. */
export function webCodecDecode(value: unknown, options: TWebCodecOptions = {}): unknown {
  return decodeWebValue(value, options);
}
