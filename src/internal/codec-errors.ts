// Adapted from @dldc/erreur (MIT, Copyright (c) 2023 Etienne Dldc) and the
// CodecErreur catalog. See THIRD_PARTY_NOTICES.md.

/** Error codes produced by the Web Codec. */
export type TCodecErrorCode =
  | "InvalidJsonValue"
  | "InvalidResult"
  | "InvalidMetaPath"
  | "CustomTypeNotFound"
  | "InvalidCustomTypeValue"
  | "CycleDetected"
  | "MaxDepthExceeded"
  | "MaxNodesExceeded"
  | "TemporalUnavailable"
  | "InvalidCodecOptions"
  | "EncodeFailed"
  | "DecodeFailed";

/** Codec metadata attached to an error. */
export interface TCodecErreurData {
  readonly code: TCodecErrorCode;
  readonly tag?: string;
  readonly path?: string;
}

/** Initialization data for a codec error. */
export interface TCodecErrorInit extends TCodecErreurData {
  readonly cause?: unknown;
}

/** Read-only store for attaching and reading codec error metadata. */
export interface TReadonlyCodecErreurStore {
  /** Test whether an error has codec metadata. */
  has(error: unknown): boolean;
  /** Read an error's codec metadata, if present. */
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

/** Store for reading codec error metadata attached to thrown errors. */
export const CodecErreur: TReadonlyCodecErreurStore = Object.freeze({
  has: (error: unknown): boolean => CodecErreurInternal.has(error),
  get: (error: unknown): TCodecErreurData | undefined => CodecErreurInternal.get(error),
});

/** Create an `Error` with codec metadata attached. */
export function createCodecError(message: string, init: TCodecErrorInit): Error {
  const { cause, code, tag, path } = init;
  const error = new Error(message, cause !== undefined ? { cause } : undefined);
  return CodecErreurInternal.setAndReturn(error, { code, tag, path });
}
