import { guardDepthAndNodes, resolveGuardLimits } from "../../internal/guard.ts";
import {
  throwCycleDetected,
  throwInvalidJsonValue,
  throwInvalidSanitizedValue,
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
import { addAnnotations, createMetaNode } from "./metadata.ts";
import { assertWebCodecOptions } from "./options.ts";
import { createWebTags } from "./tags.ts";
import type { TSanitizeNode, TWebCodecOptions, TWebTag } from "./types.ts";

export function encodeWebValue(value: unknown, options: TWebCodecOptions): unknown {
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

function sanitizeData(data: unknown, tags: readonly TWebTag[]): unknown {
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
        const sanitizedPayload = traverseCustomPayload(payload, matched.name, path);
        return {
          json: sanitizedPayload.json,
          type: matched.name,
          children: sanitizedPayload.children,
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
    const children: Record<string, unknown> = {};
    let hasChildren = false;
    const json = items.map((item, index) => {
      const result = traverse(item, formatIndexPath(path, index));
      if (addAnnotations(children, String(index), result)) hasChildren = true;
      return result.json;
    });
    return hasChildren ? { json, children } : { json };
  };

  const traverseObject = (item: Record<string, unknown>, path: string): TSanitizeNode => {
    const children: Record<string, unknown> = {};
    let hasChildren = false;
    const json: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(item)) {
      const result = traverse(value, formatPropertyPath(path, key));
      if (addAnnotations(children, key, result)) hasChildren = true;
      setOwn(json, key, result.json);
    }
    return hasChildren ? { json, children } : { json };
  };

  const traverseCustomPayload = (
    payload: unknown,
    typeName: string,
    path: string,
  ): TSanitizeNode => {
    if (Array.isArray(payload)) return traverseArray(payload, path);
    if (isPlainObject(payload)) return traverseObject(payload, path);
    if (isJsonSafePrimitive(payload)) return { json: payload };
    return throwInvalidSanitizedValue(typeName, payload);
  };

  const result = traverse(data, "$");
  if (result.type !== undefined) {
    return {
      json: result.json,
      meta: {
        values: createMetaNode(result.type, result.children),
        v: 1,
      },
    };
  }
  if (result.children) {
    return {
      json: result.json,
      meta: {
        values: result.children,
        v: 1,
      },
    };
  }
  return { json: result.json };
}
