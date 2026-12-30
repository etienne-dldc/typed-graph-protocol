import { webCodecDecode, webCodecEncodeArgs, type TCodec } from "../codec/web/index.ts";
import { hasExactKeys, hasOwn, isPlainObject } from "../codec/web/helpers.ts";
import { createCodecError } from "../internal/codec-errors.ts";
import type { TGPExecOptions } from "./types.ts";

function invalidJsonEnvelope(reason: string): never {
  throw createCodecError(`Invalid JSON endpoint envelope: ${reason}`, { code: "InvalidResult" });
}

const baseCodec: TCodec = {
  name: "json",
  encode: (value: unknown) => ({ value }),
  decodeEnvelope: (envelope: unknown) => {
    if (!isPlainObject(envelope) || !hasOwn(envelope, "data")) {
      return invalidJsonEnvelope("expected an object with a data property");
    }
    const envelopeKeys = hasOwn(envelope, "meta") ? ["data", "meta"] : ["data"];
    if (!hasExactKeys(envelope, envelopeKeys)) {
      return invalidJsonEnvelope("envelope must contain only data and optional meta");
    }
    return envelope.data;
  },
};

function resolveWebCodec(options: TGPExecOptions): TCodec {
  const webOptions = {
    temporal: options.temporal,
    maxDepth: options.maxDepth,
    maxNodes: options.maxNodes,
  };
  if (
    options.temporal === undefined &&
    options.maxDepth === undefined &&
    options.maxNodes === undefined
  ) {
    return {
      name: "web",
      encode: (value: unknown) => {
        const envelope = webCodecEncodeArgs(value);
        return envelope.meta === undefined
          ? { value: envelope.args }
          : { value: envelope.args, meta: envelope.meta };
      },
      decodeEnvelope: (value: unknown) => webCodecDecode(value),
    };
  }
  return {
    name: "web",
    encode: (value: unknown) => {
      const envelope = webCodecEncodeArgs(value, webOptions);
      return envelope.meta === undefined
        ? { value: envelope.args }
        : { value: envelope.args, meta: envelope.meta };
    },
    decodeEnvelope: (value: unknown) => webCodecDecode(value, webOptions),
  };
}

/** Resolve the codec configured in execution options, defaulting to plain JSON. */
export function resolveClientCodec(options: TGPExecOptions): TCodec {
  if (options.codec === "web") {
    return resolveWebCodec(options);
  }
  // Omitted codec and explicit "json" both use the strict plain-JSON envelope codec.
  return baseCodec;
}
