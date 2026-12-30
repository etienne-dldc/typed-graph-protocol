import {
  CodecErreur,
  createCodecError,
  type TCodecErrorInit,
} from "../../internal/codec-errors.ts";
import { describeValue, errorMessage } from "./helpers.ts";
import type { TWebTagName } from "./types.ts";

function throwWithCause(message: string, init: Omit<TCodecErrorInit, "cause">): never {
  throw createCodecError(message, { ...init, cause: new Error(message) });
}

/** Create a codec error for an invalid tagged value. */
export function invalidCustomTypeValue(tag: TWebTagName, message: string, cause?: unknown): Error {
  // Thrown directly as CodecErreur; callers may rely on `cause` being set for
  // underlying conversion errors and on the exact code/tag metadata.
  return createCodecError(message, { code: "InvalidCustomTypeValue", tag, cause });
}

/** Wrap a failure that occurred while processing a Web Codec tag. */
export function wrapTagError(error: unknown, tag: string, action: string): Error {
  if (CodecErreur.has(error)) {
    return error as Error;
  }
  return createCodecError(`Failed to ${action} custom type "${tag}": ${errorMessage(error)}`, {
    code: "InvalidCustomTypeValue",
    tag,
    cause: error,
  });
}

/** Throw an error for a malformed Web Codec envelope or metadata value. */
export function throwInvalidResult(reason: string): never {
  const message = `Invalid zenjson result: ${reason}`;
  throwWithCause(message, { code: "InvalidResult" });
}

/** Throw an error for an invalid metadata path. */
export function throwInvalidMetaPath(path: string): never {
  const message = `Invalid metadata path: "${path}"`;
  throwWithCause(message, { code: "InvalidMetaPath", path });
}

/** Throw an error for a value that is not strictly JSON-compatible. */
export function throwInvalidJsonValue(path: string, value: unknown): never {
  const message = `Expected a JSON-compatible value at ${path}, received ${describeValue(value)}`;
  throwWithCause(message, { code: "InvalidJsonValue", path });
}

/** Throw an error for an object with a symbol key or non-enumerable property. */
export function throwUnsupportedObjectProperty(path: string, key: PropertyKey): never {
  const rendered = typeof key === "symbol" ? key.toString() : JSON.stringify(key);
  const message = `Object at ${path} has unsupported own property ${rendered}: only enumerable string keys are allowed`;
  throwWithCause(message, { code: "InvalidJsonValue", path });
}

/** Throw an error for cyclic data. */
export function throwCycleDetected(): never {
  const message = "Cannot sanitize cyclic data: cycle detected";
  throwWithCause(message, { code: "CycleDetected" });
}

/** Throw an error for an unknown Web Codec tag name. */
export function throwCustomTypeNotFound(typeName: string): never {
  const message = `Unexpected: custom type "${typeName}" not found`;
  throwWithCause(message, { code: "CustomTypeNotFound", tag: typeName });
}

/** Ensure an encoding or decoding failure is tagged as a codec error. */
export function wrapCodecError(error: unknown, operation: "encode" | "decode"): Error {
  if (CodecErreur.has(error)) {
    return error as Error;
  }
  return createCodecError(errorMessage(error), {
    code: operation === "encode" ? "EncodeFailed" : "DecodeFailed",
    cause: error,
  });
}
