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

export function invalidCustomTypeValue(tag: TWebTagName, message: string, cause?: unknown): Error {
  // Thrown directly as CodecErreur; callers may rely on `cause` being set for
  // underlying conversion errors and on the exact code/tag metadata.
  return createCodecError(message, { code: "InvalidCustomTypeValue", tag, cause });
}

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

export function throwInvalidResult(reason: string): never {
  const message = `Invalid zenjson result: ${reason}`;
  throwWithCause(message, { code: "InvalidResult" });
}

export function throwInvalidMetaPath(path: string): never {
  const message = `Invalid metadata path: "${path}"`;
  throwWithCause(message, { code: "InvalidMetaPath", path });
}

export function throwInvalidSanitizedValue(typeName: string, value: unknown): never {
  const message = `Custom type "${typeName}" must return a JSON-safe value at the root of its sanitized payload`;
  throw createCodecError(message, {
    code: "InvalidSanitizedValue",
    tag: typeName,
    cause: new Error(`${message}: ${describeValue(value)}`),
  });
}

export function throwInvalidJsonValue(path: string, value: unknown): never {
  const message = `Expected a JSON-compatible value at ${path}, received ${describeValue(value)}`;
  throwWithCause(message, { code: "InvalidJsonValue", path });
}

export function throwCycleDetected(): never {
  const message = "Cannot sanitize cyclic data: cycle detected";
  throwWithCause(message, { code: "CycleDetected" });
}

export function throwCustomTypeNotFound(typeName: string): never {
  const message = `Unexpected: custom type "${typeName}" not found`;
  throwWithCause(message, { code: "CustomTypeNotFound", tag: typeName });
}

export function wrapCodecError(error: unknown, operation: "encode" | "decode"): Error {
  if (CodecErreur.has(error)) {
    return error as Error;
  }
  return createCodecError(errorMessage(error), {
    code: operation === "encode" ? "EncodeFailed" : "DecodeFailed",
    cause: error,
  });
}
