import { guardDepthAndNodes, resolveGuardLimits } from "../../internal/guard.ts";
import {
  throwCustomTypeNotFound,
  throwInvalidJsonValue,
  throwInvalidResult,
  throwUnsupportedObjectProperty,
  wrapCodecError,
  wrapTagError,
} from "./errors.ts";
import {
  formatIndexPath,
  formatPropertyPath,
  hasExactKeys,
  hasOwn,
  isJsonSafePrimitive,
  isPlainObject,
  setOwn,
} from "./helpers.ts";
import { buildTrie, parseMetaPath, type TTrieNode } from "./metadata.ts";
import { assertWebCodecOptions } from "./options.ts";
import { createWebTags, findWebTag } from "./tags.ts";
import type {
  TRestoreContext,
  TWebCodecOptions,
  TWebMeta,
  TWebMetaNode,
  TWebMetaValues,
  TWebTag,
} from "./types.ts";

/** Decode a Web Codec data envelope (`{ data, meta? }`) with validated options and limits. */
export function decodeWebValue(value: unknown, options: TWebCodecOptions): unknown {
  return decodeWebEnvelope(value, "data", options, false);
}

/** Decode a Web Codec arguments envelope (`{ args, meta? }`) into an arguments array. */
export function decodeWebArgs(value: unknown, options: TWebCodecOptions): unknown[] {
  return decodeWebEnvelope(value, "args", options, true) as unknown[];
}

/** Validate a Web Codec metadata object without decoding a payload. */
export function validateWebMeta(meta: unknown, options: TWebCodecOptions = {}): TWebMeta {
  assertWebCodecOptions(options);
  const tags = createWebTags(options.temporal);
  try {
    return parseMetaObject(meta, tags);
  } catch (error) {
    throw wrapCodecError(error, "decode");
  }
}

function parseMetaObject(meta: unknown, tags: readonly TWebTag[]): TWebMeta {
  if (!isPlainObject(meta) || !hasExactKeys(meta, ["v", "values"]) || meta.v !== 1) {
    return throwInvalidResult("meta must contain exactly v: 1 and values");
  }
  return { v: 1, values: validateMetaValues(meta.values, tags) };
}

function validateMetaValues(values: unknown, tags: readonly TWebTag[]): TWebMetaValues {
  const validateMetaNode = (value: unknown): TWebMetaNode => {
    if (typeof value !== "string") {
      return throwInvalidResult("metadata tags must be strings");
    }
    if (!findWebTag(tags, value)) {
      return throwCustomTypeNotFound(value);
    }
    return value as TWebMetaNode;
  };

  if (typeof values === "string") {
    return validateMetaNode(values);
  }
  if (!isPlainObject(values)) {
    return throwInvalidResult("meta.values must be an object or a tag string");
  }
  for (const [path, node] of Object.entries(values)) {
    parseMetaPath(path);
    validateMetaNode(node);
  }
  return values as Record<string, TWebMetaNode>;
}

function decodeWebEnvelope(
  data: unknown,
  field: "args" | "data",
  options: TWebCodecOptions,
  requireArray: boolean,
): unknown {
  assertWebCodecOptions(options);
  const limits = resolveGuardLimits(options);
  const tags = createWebTags(options.temporal);
  const restoreCtx: TRestoreContext = { temporal: options.temporal };
  try {
    guardDepthAndNodes(data, limits);
    const restored = restoreData(data, field, tags, restoreCtx);
    if (requireArray && !Array.isArray(restored)) {
      return throwInvalidResult("args must be an array");
    }
    return restored;
  } catch (error) {
    throw wrapCodecError(error, "decode");
  }
}

function restoreData(
  data: unknown,
  field: "args" | "data",
  tags: readonly TWebTag[],
  restoreCtx: TRestoreContext,
): unknown {
  const findTag = (name: string): TWebTag | undefined => findWebTag(tags, name);

  const readResult = (): {
    json: unknown;
    values?: TWebMetaValues;
  } => {
    if (!isPlainObject(data) || !hasOwn(data, field)) {
      return throwInvalidResult(`expected an object with a ${field} property`);
    }
    const envelopeKeys = hasOwn(data, "meta") ? [field, "meta"] : [field];
    if (!hasExactKeys(data, envelopeKeys)) {
      return throwInvalidResult(`envelope must contain only ${field} and optional meta`);
    }
    const json = data[field];
    const meta = data.meta;
    if (meta === undefined) return { json };
    const validatedMeta = parseMetaObject(meta, tags);
    return { json, values: validatedMeta.values };
  };

  const restoreWithTrie = (value: unknown, trie: TTrieNode): unknown => {
    if (trie.annotation !== undefined) {
      return restoreNode(value, trie.annotation);
    }
    if (!trie.children) return copyJson(value);
    if (Array.isArray(value)) {
      return value.map((item, index) => {
        const child = trie.children?.get(String(index));
        return child ? restoreWithTrie(item, child) : copyJson(item);
      });
    }
    if (isPlainObject(value)) {
      const result: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        const child = trie.children.get(key);
        setOwn(result, key, child ? restoreWithTrie(item, child) : copyJson(item));
      }
      return result;
    }
    return copyJson(value);
  };

  const restoreNode = (value: unknown, typeName: TWebMetaNode): unknown => {
    const tag = findTag(typeName);
    if (!tag) return throwCustomTypeNotFound(typeName);
    const payload = copyJson(value);
    try {
      return tag.restore(payload, restoreCtx);
    } catch (error) {
      throw wrapTagError(error, typeName, "deserialize");
    }
  };

  const copyJson = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map((item) => copyJson(item));
    if (isPlainObject(value)) {
      const result: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) setOwn(result, key, copyJson(item));
      return result;
    }
    return value;
  };

  const assertJsonValue = (json: unknown): void => {
    const active = new WeakSet<object>();
    const visit = (value: unknown, path: string): void => {
      if (isJsonSafePrimitive(value)) return;
      if (!Array.isArray(value) && !isPlainObject(value)) {
        return throwInvalidJsonValue(path, value);
      }
      if (active.has(value)) return throwInvalidJsonValue(path, value);
      active.add(value);
      try {
        if (Array.isArray(value)) {
          for (let index = 0; index < value.length; index += 1) {
            const itemPath = formatIndexPath(path, index);
            if (!(index in value)) return throwInvalidJsonValue(itemPath, undefined);
            visit(value[index], itemPath);
          }
          return;
        }
        for (const key of Reflect.ownKeys(value)) {
          if (typeof key === "symbol" || !Object.getOwnPropertyDescriptor(value, key)?.enumerable) {
            return throwUnsupportedObjectProperty(path, key);
          }
        }
        for (const [key, item] of Object.entries(value)) {
          visit(item, formatPropertyPath(path, key));
        }
      } finally {
        active.delete(value);
      }
    };
    visit(json, "$");
  };

  const { json, values } = readResult();
  assertJsonValue(json);
  if (values === undefined) return copyJson(json);
  if (typeof values === "string") {
    return restoreNode(json, values);
  }
  return restoreWithTrie(json, buildTrie(values));
}
