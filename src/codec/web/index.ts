// Strict web codec envelope/metadata engine adapted from @dldc/zenjson and
// @dldc/ts-api (MIT, Copyright (c) 2023 Etienne Dldc), reduced to the seven
// TGP v1 fixed tags with no runtime dependencies. See THIRD_PARTY_NOTICES.md.

import {
  CodecErreur,
  createCodecError,
  type TCodecErrorCode,
  type TCodecErrorInit,
  type TCodecErreurData,
} from "../../internal/codec-errors.ts";
import { createWebRuntime } from "./runtime.ts";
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
  TWebTagName,
} from "./types.ts";

function prepareWebRuntime(options: TWebCodecOptions = {}) {
  if (options === null || typeof options !== "object") {
    throw createCodecError("Invalid web codec options: expected an object", {
      code: "InvalidCodecOptions",
    });
  }
  return createWebRuntime(options);
}

export function webCodecEncode(value: unknown, options: TWebCodecOptions = {}): unknown {
  return prepareWebRuntime(options).encode(value);
}

export function webCodecDecode(value: unknown, options: TWebCodecOptions = {}): unknown {
  return prepareWebRuntime(options).decode(value);
}
