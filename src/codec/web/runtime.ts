import { guardDepthAndNodes, resolveGuardLimits, type TGuardLimits } from "../../internal/guard.ts";
import { restoreData } from "./decode.ts";
import { sanitizeData } from "./encode.ts";
import { wrapCodecError } from "./errors.ts";
import { createWebTags } from "./tags.ts";
import type { TRestoreContext, TWebCodecOptions, TWebCodecRuntime } from "./types.ts";

export function createWebRuntime(options: TWebCodecOptions): TWebCodecRuntime {
  const limits: TGuardLimits = resolveGuardLimits(options);
  const tags = createWebTags(options.temporal);
  const restoreCtx: TRestoreContext = { temporal: options.temporal };

  const encode = (value: unknown): unknown => {
    try {
      guardDepthAndNodes(value, limits);
      return sanitizeData(value, tags);
    } catch (error) {
      throw wrapCodecError(error, "encode");
    }
  };

  const decode = (value: unknown): unknown => {
    try {
      guardDepthAndNodes(value, limits);
      return restoreData(value, tags, restoreCtx);
    } catch (error) {
      throw wrapCodecError(error, "decode");
    }
  };

  return {
    name: "web",
    customTypes: Object.freeze(tags.map((tag) => tag.name)),
    encode,
    decode,
  };
}
