import { createCodecError } from "../../internal/codec-errors.ts";
import type { TWebCodecOptions } from "./types.ts";

/** Validate that Web Codec options are an object. */
export function assertWebCodecOptions(options: TWebCodecOptions): void {
  if (options === null || typeof options !== "object") {
    throw createCodecError("Invalid web codec options: expected an object", {
      code: "InvalidCodecOptions",
    });
  }
}
