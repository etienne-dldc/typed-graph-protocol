// Strict web codec envelope/metadata engine adapted from @dldc/zenjson and
// @dldc/ts-api (MIT, Copyright (c) 2023 Etienne Dldc), reduced to the seven
// TGP v1 fixed tags with no runtime dependencies. See THIRD_PARTY_NOTICES.md.

import {
  CodecErreur,
  createCodecError,
  type TCodecErrorCode,
  type TCodecErrorInit,
  type TCodecErreurData,
} from "../internal/codec-errors.ts";
import { guardDepthAndNodes, resolveGuardLimits, type TGuardLimits } from "../internal/guard.ts";
import {
  getGlobalTemporal,
  getTemporalKind,
  isTemporalTypeName,
  type TTemporalNamespace,
  type TTemporalTypeName,
} from "../internal/temporal.ts";

export type { TCodecErrorCode, TCodecErrorInit, TCodecErreurData };
export { CodecErreur, createCodecError };
export {
  TEMPORAL_TYPE_NAMES,
  getTemporalKind,
  isTemporalTypeName,
  type TTemporalConstructor,
  type TTemporalNamespace,
  type TTemporalTypeName,
} from "../internal/temporal.ts";

export interface TCodec {
  encode(value: unknown): unknown;
  decode(value: unknown): unknown;
}

export type TWebTagName =
  | "date"
  | "bigint"
  | "url"
  | "regexp"
  | "number"
  | "temporal"
  | "undefined";

export interface TWebCodecOptions {
  temporal?: TTemporalNamespace;
  maxDepth?: number;
  maxNodes?: number;
}

interface TWebCodecRuntime extends TCodec {
  readonly name: "web";
  readonly customTypes: readonly TWebTagName[];
}

interface TRestoreContext {
  readonly temporal?: TTemporalNamespace;
}

interface TWebTag {
  readonly name: TWebTagName;
  check(value: unknown): boolean;
  sanitize(value: unknown): unknown;
  restore(value: unknown, ctx: TRestoreContext): unknown;
}

export interface TBigIntPayload {
  readonly negative: boolean;
  readonly digits: string;
}

export interface TRegExpPayload {
  readonly source: string;
  readonly flags: string;
}

export type TSpecialNumberToken = "NaN" | "Infinity" | "-Infinity" | "NegZero";

export interface TTemporalPayload {
  readonly kind: TTemporalTypeName;
  readonly value: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") {
    return false;
  }
  if (Object.prototype.toString.call(value) !== "[object Object]") {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function isJsonSafePrimitive(value: unknown): boolean {
  if (value === null) {
    return true;
  }
  switch (typeof value) {
    case "string":
    case "boolean":
      return true;
    case "number":
      return Number.isFinite(value) && !Object.is(value, -0);
    default:
      return false;
  }
}

const IDENTIFIER_KEY = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function formatPropertyPath(parent: string, key: string): string {
  return IDENTIFIER_KEY.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`;
}

function formatIndexPath(parent: string, index: number): string {
  return `${parent}[${index}]`;
}

function describeValue(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  switch (typeof value) {
    case "bigint":
      return `bigint ${value.toString()}`;
    case "number":
      return Object.is(value, -0) ? "number -0" : `number ${String(value)}`;
    case "symbol":
      return value.toString();
    case "function":
      return value.name ? `function ${value.name}` : "function";
    case "object": {
      const tag = Object.prototype.toString.call(value).slice(8, -1);
      if (tag !== "Object") return tag;
      const proto = Object.getPrototypeOf(value);
      if (proto && proto !== Object.prototype && typeof proto.constructor === "function") {
        return proto.constructor.name || "Object";
      }
      return tag;
    }
    default:
      return typeof value;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function safeJson(value: unknown): string {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? String(value) : json;
  } catch {
    return String(value);
  }
}

function throwWithCause(message: string, init: Omit<TCodecErrorInit, "cause">): never {
  throw createCodecError(message, { ...init, cause: new Error(message) });
}

function invalidCustomTypeValue(tag: TWebTagName, message: string, cause?: unknown): Error {
  // Thrown directly as CodecErreur; callers may rely on `cause` being set for
  // underlying conversion errors and on the exact code/tag metadata.
  return createCodecError(message, { code: "InvalidCustomTypeValue", tag, cause });
}

function wrapTagError(error: unknown, tag: string, action: string): Error {
  if (CodecErreur.has(error)) {
    return error as Error;
  }
  return createCodecError(`Failed to ${action} custom type "${tag}": ${errorMessage(error)}`, {
    code: "InvalidCustomTypeValue",
    tag,
    cause: error,
  });
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => hasOwn(value, key));
}

const BIGINT_DIGITS = /^(?:0|[1-9][0-9]*)$/;

function createTemporalTag(injectedTemporal?: TTemporalNamespace): TWebTag {
  return {
    name: "temporal",
    check: (value) => getTemporalKind(value) !== undefined,
    sanitize: (value) => {
      const kind = getTemporalKind(value);
      if (!kind) {
        throw invalidCustomTypeValue("temporal", "Invalid Temporal value");
      }
      const textual = (value as { toString(): string }).toString();
      if (typeof textual !== "string") {
        throw invalidCustomTypeValue(
          "temporal",
          "Invalid Temporal value: toString() did not return a string",
        );
      }
      return { kind, value: textual };
    },
    restore: (value, ctx) => {
      if (
        !isPlainObject(value) ||
        !hasExactKeys(value, ["kind", "value"]) ||
        !isTemporalTypeName(value.kind) ||
        typeof value.value !== "string"
      ) {
        throw invalidCustomTypeValue(
          "temporal",
          `Invalid serialized Temporal value: ${safeJson(value)}`,
        );
      }
      const kind = value.kind;
      const namespace =
        injectedTemporal !== undefined
          ? injectedTemporal
          : ctx.temporal !== undefined
            ? ctx.temporal
            : getGlobalTemporal();
      const ctor = namespace?.[kind];
      if (!ctor || typeof ctor.from !== "function") {
        throw createCodecError(
          `Cannot restore Temporal.${kind}: Temporal constructor is not available`,
          {
            code: "TemporalUnavailable",
            tag: "temporal",
            cause: new Error(`Temporal.${kind} is not available`),
          },
        );
      }
      try {
        return ctor.from(value.value);
      } catch (error) {
        throw invalidCustomTypeValue(
          "temporal",
          `Invalid serialized Temporal.${kind} value: ${JSON.stringify(value.value)}`,
          error,
        );
      }
    },
  };
}

function createWebTags(temporal?: TTemporalNamespace): readonly TWebTag[] {
  const dateTag: TWebTag = {
    name: "date",
    check: (value) => value instanceof Date,
    sanitize: (value) => {
      try {
        if (Number.isNaN((value as Date).getTime())) {
          throw invalidCustomTypeValue("date", "Cannot serialize an invalid Date");
        }
        return (value as Date).toISOString();
      } catch (error) {
        if (CodecErreur.has(error)) throw error;
        throw invalidCustomTypeValue("date", "Cannot serialize an invalid Date", error);
      }
    },
    restore: (value) => {
      if (typeof value !== "string") {
        throw invalidCustomTypeValue(
          "date",
          `Invalid serialized date: expected a string, received ${safeJson(value)}`,
        );
      }
      const parsed = new Date(value);
      if (Number.isNaN(parsed.getTime())) {
        throw invalidCustomTypeValue("date", `Invalid serialized date: ${JSON.stringify(value)}`);
      }
      let canonical: string;
      try {
        canonical = parsed.toISOString();
      } catch (error) {
        throw invalidCustomTypeValue(
          "date",
          `Invalid serialized date: ${JSON.stringify(value)}`,
          error,
        );
      }
      if (canonical !== value) {
        throw invalidCustomTypeValue(
          "date",
          `Invalid serialized date: expected canonical ISO string, received ${JSON.stringify(value)}`,
        );
      }
      return parsed;
    },
  };

  const bigintTag: TWebTag = {
    name: "bigint",
    check: (value) => typeof value === "bigint",
    sanitize: (value) => {
      const bigint = value as bigint;
      const negative = bigint < 0n;
      const digits = (negative ? -bigint : bigint).toString();
      return { negative, digits };
    },
    restore: (value) => {
      if (!isPlainObject(value) || !hasExactKeys(value, ["negative", "digits"])) {
        throw invalidCustomTypeValue("bigint", `Invalid serialized bigint: ${safeJson(value)}`);
      }
      const { negative, digits } = value;
      if (typeof negative !== "boolean" || typeof digits !== "string") {
        throw invalidCustomTypeValue("bigint", `Invalid serialized bigint: ${safeJson(value)}`);
      }
      if (!BIGINT_DIGITS.test(digits)) {
        throw invalidCustomTypeValue(
          "bigint",
          `Invalid serialized bigint digits: ${JSON.stringify(digits)}`,
        );
      }
      if (negative && digits === "0") {
        throw invalidCustomTypeValue(
          "bigint",
          "Invalid serialized bigint: negative zero is not canonical",
        );
      }
      return BigInt(negative ? `-${digits}` : digits);
    },
  };

  const urlTag: TWebTag = {
    name: "url",
    check: (value) => typeof URL !== "undefined" && value instanceof URL,
    sanitize: (value) => (value as URL).href,
    restore: (value) => {
      if (typeof value !== "string") {
        throw invalidCustomTypeValue(
          "url",
          `Invalid serialized URL: expected a string, received ${safeJson(value)}`,
        );
      }
      try {
        return new URL(value);
      } catch (error) {
        throw invalidCustomTypeValue(
          "url",
          `Invalid serialized URL: ${JSON.stringify(value)}`,
          error,
        );
      }
    },
  };

  const regexpTag: TWebTag = {
    name: "regexp",
    check: (value) => value instanceof RegExp,
    sanitize: (value) => ({
      source: (value as RegExp).source,
      flags: (value as RegExp).flags,
    }),
    restore: (value) => {
      if (
        !isPlainObject(value) ||
        !hasExactKeys(value, ["source", "flags"]) ||
        typeof value.source !== "string" ||
        typeof value.flags !== "string"
      ) {
        throw invalidCustomTypeValue("regexp", `Invalid serialized RegExp: ${safeJson(value)}`);
      }
      try {
        return new RegExp(value.source, value.flags);
      } catch (error) {
        throw invalidCustomTypeValue(
          "regexp",
          `Invalid serialized RegExp: ${safeJson(value)}`,
          error,
        );
      }
    },
  };

  const numberTag: TWebTag = {
    name: "number",
    check: (value) =>
      typeof value === "number" &&
      (Number.isNaN(value) || !Number.isFinite(value) || Object.is(value, -0)),
    sanitize: (value) => {
      const number = value as number;
      if (Number.isNaN(number)) return "NaN";
      if (number === Infinity) return "Infinity";
      if (number === -Infinity) return "-Infinity";
      if (Object.is(number, -0)) return "NegZero";
      throw invalidCustomTypeValue("number", `Unexpected special number value ${String(number)}`);
    },
    restore: (value) => {
      if (value === "NaN") return NaN;
      if (value === "Infinity") return Infinity;
      if (value === "-Infinity") return -Infinity;
      if (value === "NegZero" || value === "-0") return -0;
      throw invalidCustomTypeValue(
        "number",
        `Invalid serialized special number: ${safeJson(value)}`,
      );
    },
  };

  const undefinedTag: TWebTag = {
    name: "undefined",
    check: (value) => value === undefined,
    sanitize: () => null,
    restore: (value) => {
      if (value !== null) {
        throw invalidCustomTypeValue(
          "undefined",
          `Invalid serialized undefined value: expected null, received ${safeJson(value)}`,
        );
      }
      return undefined;
    },
  };

  return [
    dateTag,
    bigintTag,
    urlTag,
    regexpTag,
    numberTag,
    createTemporalTag(temporal),
    undefinedTag,
  ];
}

function throwInvalidResult(reason: string): never {
  const message = `Invalid zenjson result: ${reason}`;
  throwWithCause(message, { code: "InvalidResult" });
}

function throwInvalidMetaPath(path: string): never {
  const message = `Invalid metadata path: "${path}"`;
  throwWithCause(message, { code: "InvalidMetaPath", path });
}

function throwInvalidSanitizedValue(typeName: string, value: unknown): never {
  const message = `Custom type "${typeName}" must return a JSON-safe value at the root of its sanitized payload`;
  throw createCodecError(message, {
    code: "InvalidSanitizedValue",
    tag: typeName,
    cause: new Error(`${message}: ${describeValue(value)}`),
  });
}

function throwInvalidJsonValue(path: string, value: unknown): never {
  const message = `Expected a JSON-compatible value at ${path}, received ${describeValue(value)}`;
  throwWithCause(message, { code: "InvalidJsonValue", path });
}

function throwCycleDetected(): never {
  const message = "Cannot sanitize cyclic data: cycle detected";
  throwWithCause(message, { code: "CycleDetected" });
}

function throwCustomTypeNotFound(typeName: string): never {
  const message = `Unexpected: custom type "${typeName}" not found`;
  throwWithCause(message, { code: "CustomTypeNotFound", tag: typeName });
}

function escapeMetaKey(key: string): string {
  return key.replace(/\\/g, "\\\\").replace(/\./g, "\\.");
}

function parseMetaPath(path: string): string[] {
  const segments: string[] = [];
  let segment = "";
  for (let i = 0; i < path.length; i++) {
    const char = path.charAt(i);
    if (char === "\\") {
      const escaped = path.charAt(i + 1);
      if (escaped === "\\" || escaped === ".") {
        segment += escaped;
        i++;
        continue;
      }
      return throwInvalidMetaPath(path);
    }
    if (char === ".") {
      segments.push(segment);
      segment = "";
      continue;
    }
    segment += char;
  }
  segments.push(segment);
  return segments;
}

function wrapCodecError(error: unknown, operation: "encode" | "decode"): Error {
  if (CodecErreur.has(error)) {
    return error as Error;
  }
  return createCodecError(errorMessage(error), {
    code: operation === "encode" ? "EncodeFailed" : "DecodeFailed",
    cause: error,
  });
}

type TMetaAnnotation = readonly [string] | readonly [string, Record<string, unknown>];

interface TTrieNode {
  annotation?: unknown;
  children?: Map<string, TTrieNode>;
}

interface TSanitizeNode {
  readonly json: unknown;
  readonly type?: string;
  readonly children?: Record<string, unknown>;
}

function createWebRuntime(options: TWebCodecOptions): TWebCodecRuntime {
  const limits: TGuardLimits = resolveGuardLimits(options);
  const tags = createWebTags(options.temporal);
  const restoreCtx: TRestoreContext = { temporal: options.temporal };

  const findTag = (name: string): TWebTag | undefined => tags.find((tag) => tag.name === name);

  const sanitizeInternal = (data: unknown): unknown => {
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
  };

  const restoreInternal = (data: unknown): unknown => {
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

    const buildTrie = (annotations: Record<string, unknown>): TTrieNode => {
      const root: TTrieNode = {};
      for (const [path, node] of Object.entries(annotations)) {
        let current = root;
        for (const segment of parseMetaPath(path)) {
          if (!current.children) current.children = new Map();
          let next = current.children.get(segment);
          if (!next) {
            next = {};
            current.children.set(segment, next);
          }
          current = next;
        }
        current.annotation = node;
      }
      return root;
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
  };

  const encode = (value: unknown): unknown => {
    try {
      guardDepthAndNodes(value, limits);
      return sanitizeInternal(value);
    } catch (error) {
      throw wrapCodecError(error, "encode");
    }
  };

  const decode = (value: unknown): unknown => {
    try {
      guardDepthAndNodes(value, limits);
      return restoreInternal(value);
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

function addAnnotations(
  children: Record<string, unknown>,
  key: string,
  result: TSanitizeNode,
): boolean {
  if (result.type !== undefined) {
    setOwn(children, escapeMetaKey(key), createMetaNode(result.type, result.children));
    return true;
  }
  if (!result.children) return false;
  const prefix = `${escapeMetaKey(key)}.`;
  let added = false;
  for (const [path, node] of Object.entries(result.children)) {
    setOwn(children, prefix + path, node);
    added = true;
  }
  return added;
}

function createMetaNode(typeName: string, children?: Record<string, unknown>): TMetaAnnotation {
  if (children) return [typeName, children];
  return [typeName];
}

function prepareWebRuntime(options: TWebCodecOptions = {}): TWebCodecRuntime {
  if (options === null || typeof options !== "object") {
    throw createCodecError("Invalid web codec options: expected an object", {
      code: "InvalidCodecOptions",
    });
  }
  return createWebRuntime(options);
}

export function webCodecEncode(value: unknown, options: TWebCodecOptions = {}): unknown {
  return prepareWebRuntime(options).encode(value);
}

export function webCodecDecode(value: unknown, options: TWebCodecOptions = {}): unknown {
  return prepareWebRuntime(options).decode(value);
}
