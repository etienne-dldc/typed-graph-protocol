import { guardDepthAndNodes, resolveGuardLimits } from "../../internal/guard.ts";
import {
  throwCustomTypeNotFound,
  throwInvalidJsonValue,
  throwInvalidResult,
  wrapCodecError,
  wrapTagError,
} from "./errors.ts";
import {
  formatIndexPath,
  formatPropertyPath,
  hasOwn,
  isJsonSafePrimitive,
  isPlainObject,
  setOwn,
} from "./helpers.ts";
import { buildTrie, parseMetaPath, type TMetaAnnotation, type TTrieNode } from "./metadata.ts";
import { assertWebCodecOptions } from "./options.ts";
import { createWebTags, findWebTag } from "./tags.ts";
import type { TRestoreContext, TWebCodecOptions, TWebTag } from "./types.ts";

export function decodeWebValue(value: unknown, options: TWebCodecOptions): unknown {
  assertWebCodecOptions(options);
  const limits = resolveGuardLimits(options);
  const tags = createWebTags(options.temporal);
  const restoreCtx: TRestoreContext = { temporal: options.temporal };
  try {
    guardDepthAndNodes(value, limits);
    return restoreData(value, tags, restoreCtx);
  } catch (error) {
    throw wrapCodecError(error, "decode");
  }
}

function restoreData(
  data: unknown,
  tags: readonly TWebTag[],
  restoreCtx: TRestoreContext,
): unknown {
  const findTag = (name: string): TWebTag | undefined => findWebTag(tags, name);

  const readResult = (): {
    json: unknown;
    values?: unknown;
  } => {
    if (!isPlainObject(data) || !hasOwn(data, "json")) {
      return throwInvalidResult("expected an object with a json property");
    }
    const json = data.json;
    const meta = data.meta;
    if (meta === undefined) return { json };
    if (!isPlainObject(meta)) return throwInvalidResult("meta must be an object");
    if (meta.v !== undefined && meta.v !== 1) {
      return throwInvalidResult(`unsupported metadata version: ${JSON.stringify(meta.v)}`);
    }
    const values = meta.values;
    if (values === undefined) return { json };
    if (meta.v !== 1) return throwInvalidResult("meta.v must be 1 when meta.values is present");
    validateMetaValues(values);
    return { json, values };
  };

  const validateMetaValues = (values: unknown): void => {
    if (Array.isArray(values)) {
      validateMetaNode(values);
      return;
    }
    if (!isPlainObject(values)) {
      return throwInvalidResult("meta.values must be an object or a metadata node");
    }
    for (const [path, node] of Object.entries(values)) {
      parseMetaPath(path);
      validateMetaNode(node);
    }
  };

  const validateMetaNode = (value: unknown): void => {
    if (!Array.isArray(value) || (value.length !== 1 && value.length !== 2)) {
      return throwInvalidResult("metadata nodes must be [typeName] or [typeName, children]");
    }
    if (typeof value[0] !== "string") {
      return throwInvalidResult("metadata node type names must be strings");
    }
    if (value.length === 2) {
      const children = value[1];
      if (!isPlainObject(children)) {
        return throwInvalidResult("metadata node children must be an object");
      }
      validateMetaChildren(children);
    }
  };

  const validateMetaChildren = (children: Record<string, unknown>): void => {
    for (const [path, node] of Object.entries(children)) {
      parseMetaPath(path);
      validateMetaNode(node);
    }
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

  const restoreNode = (value: unknown, node: unknown): unknown => {
    const [typeName, children] = node as TMetaAnnotation;
    const tag = findTag(typeName);
    if (!tag) return throwCustomTypeNotFound(typeName);
    const payload =
      children !== undefined
        ? restoreWithTrie(value, buildTrie(children as Record<string, unknown>))
        : copyJson(value);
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
  if (Array.isArray(values)) {
    return restoreNodeWithAnnotation(json, values as unknown as TMetaAnnotation);
  }
  return restoreWithTrie(json, buildTrie(values as Record<string, unknown>));

  function restoreNodeWithAnnotation(value: unknown, node: TMetaAnnotation): unknown {
    return restoreNode(value, node);
  }
}
