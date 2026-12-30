/** Test whether a value is a plain object. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") {
    return false;
  }
  if (Object.prototype.toString.call(value) !== "[object Object]") {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

/** Test whether an object has an own string property. */
export function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** Define an enumerable own property without invoking prototype setters. */
export function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

/** Test whether a value is a strict JSON primitive. */
export function isJsonSafePrimitive(value: unknown): boolean {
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

/** Format a property access path for error reporting. */
export function formatPropertyPath(parent: string, key: string): string {
  return IDENTIFIER_KEY.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`;
}

/** Format an array index path for error reporting. */
export function formatIndexPath(parent: string, index: number): string {
  return `${parent}[${index}]`;
}

/** Describe a value for codec error messages. */
export function describeValue(value: unknown): string {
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

/** Extract a message from an unknown thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Safely stringify a value for error messages. */
export function safeJson(value: unknown): string {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? String(value) : json;
  } catch {
    return String(value);
  }
}

/** Test whether an object has exactly the expected own keys. */
export function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => hasOwn(value, key));
}
