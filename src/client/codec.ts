import { webCodecDecode, webCodecEncode, type TCodec } from "../codec/web/index.ts";
import type { TGPDiscovery } from "../discovery.ts";
import type { TDirectCallResolution, TGPClientOptions, TGPClientState } from "./types.ts";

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

export function resolveClientCodec(discovery: TGPDiscovery, options: TGPClientOptions): TCodec {
  if (discovery.codec === "web") {
    return resolveWebCodec(options);
  }
  return baseJsonCodec;
}

export function resolveDirectCall(
  options: TGPClientOptions,
  cachedState: TGPClientState | undefined,
): TDirectCallResolution {
  let codec: TCodec;
  if (options.codec === "web") {
    codec = resolveWebCodec(options);
  } else if (cachedState !== undefined) {
    codec = cachedState.codec;
  } else {
    codec = baseJsonCodec;
  }

  if (cachedState !== undefined) {
    return {
      codec,
      getMode: cachedState.getMode,
      discoveryState: cachedState,
    };
  }
  return {
    codec,
    getMode: options.get ?? "never",
  };
}
