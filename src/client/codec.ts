import { webCodecDecode, webCodecEncode, type TCodec } from "../codec/web/index.ts";
import type { TGPClientOptions } from "./types.ts";

const baseJsonCodec: TCodec = {
  encode: (value: unknown) => value,
  decode: (value: unknown) => value,
};

function resolveWebCodec(options: TGPClientOptions): TCodec {
  if (
    options.temporal === undefined &&
    options.maxDepth === undefined &&
    options.maxNodes === undefined
  ) {
    return {
      encode: (value: unknown) => webCodecEncode(value),
      decode: (value: unknown) => webCodecDecode(value),
    };
  }
  const webOptions = {
    temporal: options.temporal,
    maxDepth: options.maxDepth,
    maxNodes: options.maxNodes,
  };
  return {
    encode: (value: unknown) => webCodecEncode(value, webOptions),
    decode: (value: unknown) => webCodecDecode(value, webOptions),
  };
}

export function resolveClientCodec(options: TGPClientOptions): TCodec {
  if (options.codec === "web") {
    return resolveWebCodec(options);
  }
  return baseJsonCodec;
}
