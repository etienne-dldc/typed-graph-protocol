// Adapted from @dldc/erreur (MIT, Copyright (c) 2023 Etienne Dldc) and the
// CodecErreur catalog from @dldc/ts-api. See THIRD_PARTY_NOTICES.md.

export type TCodecErrorCode =
  | "InvalidJsonValue"
  | "InvalidResult"
  | "InvalidMetaPath"
  | "CustomTypeNotFound"
  | "InvalidCustomTypeValue"
  | "InvalidSanitizedValue"
  | "CycleDetected"
  | "MaxDepthExceeded"
  | "MaxNodesExceeded"
  | "DuplicateCustomType"
  | "InvalidCustomType"
  | "UnsupportedCustomType"
  | "TemporalUnavailable"
  | "InvalidCodecOptions"
  | "EncodeFailed"
  | "DecodeFailed";

export interface TCodecErreurData {
  readonly code: TCodecErrorCode;
  readonly tag?: string;
  readonly path?: string;
}

export interface TCodecErrorInit extends TCodecErreurData {
  readonly cause?: unknown;
}

export interface TReadonlyCodecErreurStore {
  has(error: unknown): boolean;
  get(error: unknown): TCodecErreurData | undefined;
}

interface TCodecErreurStore extends TReadonlyCodecErreurStore {
  setAndReturn(error: Error, data: TCodecErreurData): Error;
}

function isWeakKey(value: unknown): value is object {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

function createCodecErreurStore(): TCodecErreurStore {
  const storage = new WeakMap<object, TCodecErreurData>();

  const has = (error: unknown): boolean => {
    return isWeakKey(error) && storage.has(error);
  };

  const get = (error: unknown): TCodecErreurData | undefined => {
    return isWeakKey(error) ? storage.get(error) : undefined;
  };

  return {
    has,
    get,
    setAndReturn(error: Error, data: TCodecErreurData): Error {
      storage.set(error, data);
      return error;
    },
  };
}

const CodecErreurInternal = createCodecErreurStore();

export const CodecErreur: TReadonlyCodecErreurStore = Object.freeze({
  has: (error: unknown): boolean => CodecErreurInternal.has(error),
  get: (error: unknown): TCodecErreurData | undefined => CodecErreurInternal.get(error),
});

export function createCodecError(message: string, init: TCodecErrorInit): Error {
  const { cause, code, tag, path } = init;
  const error = new Error(message, cause !== undefined ? { cause } : undefined);
  return CodecErreurInternal.setAndReturn(error, { code, tag, path });
}
