import { guardDepthAndNodes, resolveGuardLimits } from "../../internal/guard.ts";
import { createCodecError } from "../../internal/codec-errors.ts";
import {
  throwCycleDetected,
  throwInvalidJsonValue,
  throwUnsupportedObjectProperty,
  wrapCodecError,
  wrapTagError,
} from "./errors.ts";
import {
  formatIndexPath,
  formatPropertyPath,
  isJsonSafePrimitive,
  isPlainObject,
  setOwn,
} from "./helpers.ts";
import { addAnnotations } from "./metadata.ts";
import { assertWebCodecOptions } from "./options.ts";
import { createWebTags } from "./tags.ts";
import type {
  TCodecEncodedPayload,
  TSanitizeNode,
  TWebCodecOptions,
  TWebMeta,
  TWebMetaNode,
  TWebTag,
} from "./types.ts";

/** Encode an arguments array into a Web Codec payload. */
export function encodeWebArgs(args: unknown, options: TWebCodecOptions): TCodecEncodedPayload {
  if (!Array.isArray(args)) {
    throw createCodecError("Expected an arguments array for Web Codec encoding", {
      code: "EncodeFailed",
    });
  }
  return encodeWebPayload(args, options);
}

/** Encode a value into a Web Codec payload (encoded value plus optional metadata). */
export function encodeWebPayload(value: unknown, options: TWebCodecOptions): TCodecEncodedPayload {
  assertWebCodecOptions(options);
  const limits = resolveGuardLimits(options);
  const tags = createWebTags(options.temporal);
  try {
    guardDepthAndNodes(value, limits);
    return sanitizeData(value, tags);
  } catch (error) {
    throw wrapCodecError(error, "encode");
  }
}

function sanitizeData(data: unknown, tags: readonly TWebTag[]): TCodecEncodedPayload {
  const active = new WeakSet<object>();

  const traverse = (item: unknown, path: string): TSanitizeNode => {
    const trackable = (typeof item === "object" && item !== null) || typeof item === "function";
    if (trackable) {
      if (active.has(item as object)) return throwCycleDetected();
      active.add(item as object);
    }
    try {
      let matched: TWebTag | undefined;
      for (const tag of tags) {
        let isMatch: boolean;
        try {
          isMatch = tag.check(item);
        } catch (error) {
          throw wrapTagError(error, tag.name, "check");
        }
        if (isMatch) {
          matched = tag;
          break;
        }
      }
      if (matched !== undefined) {
        let payload: unknown;
        try {
          payload = matched.sanitize(item);
        } catch (error) {
          throw wrapTagError(error, matched.name, "serialize");
        }
        return {
          json: payload,
          type: matched.name,
        };
      }
      if (Array.isArray(item)) return traverseArray(item, path);
      if (isPlainObject(item)) return traverseObject(item, path);
      if (!isJsonSafePrimitive(item)) return throwInvalidJsonValue(path, item);
      return { json: item };
    } finally {
      if (trackable) active.delete(item as object);
    }
  };

  const traverseArray = (items: unknown[], path: string): TSanitizeNode => {
    for (let index = 0; index < items.length; index += 1) {
      if (!(index in items)) {
        return throwInvalidJsonValue(formatIndexPath(path, index), undefined);
      }
    }
    const children: Record<string, TWebMetaNode> = {};
    let hasChildren = false;
    const json = items.map((item, index) => {
      const result = traverse(item, formatIndexPath(path, index));
      if (addAnnotations(children, String(index), result)) hasChildren = true;
      return result.json;
    });
    return hasChildren ? { json, children } : { json };
  };

  const traverseObject = (item: Record<string, unknown>, path: string): TSanitizeNode => {
    for (const key of Reflect.ownKeys(item)) {
      if (typeof key === "symbol" || !Object.getOwnPropertyDescriptor(item, key)?.enumerable) {
        throwUnsupportedObjectProperty(path, key);
      }
    }
    const children: Record<string, TWebMetaNode> = {};
    let hasChildren = false;
    const json: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(item)) {
      const result = traverse(value, formatPropertyPath(path, key));
      if (addAnnotations(children, key, result)) hasChildren = true;
      setOwn(json, key, result.json);
    }
    return hasChildren ? { json, children } : { json };
  };

  const result = traverse(data, "$");
  let meta: TWebMeta | undefined;
  if (result.type !== undefined) {
    meta = { v: 1, values: result.type };
  } else if (result.children) {
    meta = { v: 1, values: result.children };
  }
  return meta === undefined ? { value: result.json } : { value: result.json, meta };
}
