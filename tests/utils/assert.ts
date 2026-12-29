import assert from "node:assert/strict";

export function assertEquals<T>(actual: T, expected: T, message?: string): void {
  assert.deepStrictEqual(actual, expected, message);
}

export function assertStringIncludes(actual: string, expected: string, message?: string): void {
  assert.ok(
    actual.includes(expected),
    message ?? `Expected ${JSON.stringify(actual)} to include ${JSON.stringify(expected)}`,
  );
}

export function assertThrows(
  fn: () => unknown,
  ErrorClass: new (...args: any[]) => Error = Error,
  messageIncludes?: string,
  message?: string,
): Error {
  let caught: unknown;
  let thrown = false;
  try {
    fn();
  } catch (error) {
    caught = error;
    thrown = true;
  }
  if (!thrown) {
    throw new Error(message ?? "Expected function to throw, but it returned normally");
  }
  if (!(caught instanceof ErrorClass)) {
    throw new Error(
      message ??
        `Expected error instance of ${ErrorClass.name}, got ${caught instanceof Error ? caught.constructor.name : String(caught)}`,
    );
  }
  if (messageIncludes !== undefined) {
    assertStringIncludes((caught as Error).message, messageIncludes, message);
  }
  return caught as Error;
}

export async function assertRejects<T = Error>(
  fn: () => unknown,
  ErrorClass: new (...args: any[]) => Error = Error,
  messageIncludes?: string,
  message?: string,
): Promise<T> {
  let caught: unknown;
  let thrown = false;
  try {
    await fn();
  } catch (error) {
    caught = error;
    thrown = true;
  }
  if (!thrown) {
    throw new Error(message ?? "Expected function to reject, but it resolved");
  }
  if (!(caught instanceof ErrorClass)) {
    throw new Error(
      message ??
        `Expected error instance of ${ErrorClass.name}, got ${caught instanceof Error ? caught.constructor.name : String(caught)}`,
    );
  }
  if (messageIncludes !== undefined) {
    assertStringIncludes((caught as Error).message, messageIncludes, message);
  }
  return caught as T;
}

export function assertJsonSafe(value: unknown, path = "$"): void {
  if (value === null) return;
  const type = typeof value;
  if (type === "string" || type === "boolean") return;
  if (type === "number") {
    assertEquals(
      Number.isFinite(value) && !Object.is(value, -0),
      true,
      `${path} is not a JSON-safe number`,
    );
    return;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      assertEquals(index in value, true, `${path}[${index}] is a sparse hole`);
      assertJsonSafe(value[index], `${path}[${index}]`);
    }
    return;
  }
  if (type === "object") {
    const proto = Object.getPrototypeOf(value);
    assertEquals(
      proto === Object.prototype || proto === null,
      true,
      `${path} is not a plain object`,
    );
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      assertEquals(item !== undefined, true, `${path}.${key} is undefined`);
      assertJsonSafe(item, `${path}.${key}`);
    }
    return;
  }
  throw new Error(`${path} has non-JSON type ${type}`);
}
