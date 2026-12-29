import { describe, test } from "vite-plus/test";
import { Temporal } from "temporal-polyfill";
import {
  CodecErreur,
  createWebCodec,
  TEMPORAL_TYPE_NAMES,
  webCodec,
  type TCodecErrorCode,
  type TWebCodec,
  type TTemporalTypeName,
} from "typed-graph-protocol/codec/web";
import { jsonCodec } from "typed-graph-protocol/codec/json";
import { assertEquals, assertJsonSafe, assertStringIncludes } from "./utils/assert.ts";

function withoutGlobalTemporal<T>(fn: () => T): T {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Temporal");
  try {
    delete (globalThis as { Temporal?: unknown }).Temporal;
    assertEquals((globalThis as { Temporal?: unknown }).Temporal, undefined);
    return fn();
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, "Temporal", descriptor);
    } else {
      delete (globalThis as { Temporal?: unknown }).Temporal;
    }
  }
}

function expectCodecError(fn: () => unknown, label: string): Error {
  try {
    fn();
  } catch (error) {
    if (CodecErreur.has(error)) {
      return error as Error;
    }
    throw new Error(`Expected CodecErreur for ${label}, got ${String(error)}`);
  }
  throw new Error(`Expected CodecErreur for ${label}, but nothing was thrown`);
}

function codecRoundTrip<T>(codec: TWebCodec, value: T): T {
  const encoded = codec.encode(value);
  assertJsonSafe(encoded);
  const parsed = JSON.parse(JSON.stringify(encoded));
  return codec.decode(parsed) as T;
}

function assertCodecError(
  error: Error,
  expected: {
    code: TCodecErrorCode;
    tag?: string;
    path?: string;
    messageIncludes?: string;
    hasCause?: boolean;
  },
): void {
  const data = CodecErreur.get(error);
  if (!data) {
    throw new Error(`Expected error tagged in CodecErreur (${error.message})`);
  }
  assertEquals(data.code, expected.code, `code (${error.message})`);
  if (expected.tag !== undefined) {
    assertEquals(data.tag, expected.tag, `tag (${error.message})`);
  }
  if (expected.path !== undefined) {
    assertEquals(data.path, expected.path, `path (${error.message})`);
  }
  if (expected.hasCause) {
    assertEquals(error.cause instanceof Error, true, `cause should be an Error (${error.message})`);
  }
  if (expected.messageIncludes !== undefined) {
    assertStringIncludes(error.message, expected.messageIncludes);
  }
}

function makeSparseArray(): unknown[] {
  const sparse: unknown[] = [1];
  sparse[2] = 3;
  return sparse;
}

class Point {
  constructor(
    public x: number,
    public y: number,
  ) {}
}

describe("codec metadata", () => {
  test("webCodec is the strict web codec with the seven fixed tags", () => {
    assertEquals(webCodec.name, "web");
    assertEquals(
      [...webCodec.customTypes],
      ["date", "bigint", "url", "regexp", "number", "temporal", "undefined"],
    );
    assertEquals(CodecErreur.has(new Error("plain")), false);
    assertEquals(CodecErreur.get(new Error("plain")), undefined);
    assertEquals(CodecErreur.has(null), false);
  });

  test("jsonCodec is permissive identity with no traversal", () => {
    assertEquals(jsonCodec.name, "json");
    assertEquals([...jsonCodec.customTypes], []);
    const map = new Map([["a", 1]]);
    assertEquals(jsonCodec.encode(map), map);
    const cyclic: any = { name: "cycle" };
    cyclic.self = cyclic;
    assertEquals(jsonCodec.encode(cyclic), cyclic);
    assertEquals(jsonCodec.decode(cyclic), cyclic);
    const invalid = new Date("invalid");
    assertEquals(jsonCodec.encode(invalid), invalid);
    assertEquals(jsonCodec.decode(invalid), invalid);
  });
});

describe("strict codec round-trips", () => {
  test("Date, BigInt, URL, RegExp, special numbers and undefined", () => {
    const codec = createWebCodec();
    const date = new Date("2024-01-15T12:34:56.789Z");
    const validDate = codecRoundTrip(codec, date);
    assertEquals(validDate instanceof Date, true);
    assertEquals(validDate.toISOString(), date.toISOString());

    for (const bigint of [0n, 1n, -1n, 123456789012345678901234567890n, -98765432109876543210n]) {
      assertEquals(codecRoundTrip(codec, bigint), bigint);
    }

    const url = new URL("https://example.com/a/b?x=1&y=two#frag");
    const restoredUrl = codecRoundTrip(codec, url);
    assertEquals(restoredUrl instanceof URL, true);
    assertEquals(restoredUrl.href, url.href);

    const regexp = /ab+c/gi;
    const restoredRegExp = codecRoundTrip(codec, regexp);
    assertEquals(restoredRegExp instanceof RegExp, true);
    assertEquals(restoredRegExp.source, regexp.source);
    assertEquals(restoredRegExp.flags, regexp.flags);

    assertEquals(codecRoundTrip(codec, Infinity), Infinity);
    assertEquals(codecRoundTrip(codec, -Infinity), -Infinity);
    assertEquals(Number.isNaN(codecRoundTrip(codec, NaN)), true);
    assertEquals(Object.is(codecRoundTrip(codec, -0), -0), true);
    assertEquals(Object.is(codecRoundTrip(codec, 0), 0), true);
    assertEquals(codecRoundTrip(codec, 42), 42);

    assertEquals(codecRoundTrip(codec, undefined), undefined);
    const withUndefined = codecRoundTrip(codec, { a: undefined, b: 1 });
    assertEquals(Object.hasOwn(withUndefined, "a"), true);
    assertEquals(withUndefined.a, undefined);
    assertEquals(withUndefined.b, 1);
    assertEquals(codecRoundTrip(codec, [1, undefined, 2]), [1, undefined, 2]);
  });

  test("encoded payloads match the documented spec shapes", () => {
    const codec = createWebCodec();
    assertEquals(codec.encode("hello"), { json: "hello" });
    assertEquals(codec.encode(42), { json: 42 });
    assertEquals(codec.encode([1, "a", true, null]), { json: [1, "a", true, null] });
    assertEquals(codec.encode({ a: 1 }), { json: { a: 1 } });
    assertEquals(codec.encode(new Date("2024-01-15T00:00:00.000Z")), {
      json: "2024-01-15T00:00:00.000Z",
      meta: { v: 1, values: ["date"] },
    });
    assertEquals(codec.encode(123n), {
      json: { negative: false, digits: "123" },
      meta: { values: ["bigint"], v: 1 },
    });
    assertEquals(codec.encode(-123n), {
      json: { negative: true, digits: "123" },
      meta: { values: ["bigint"], v: 1 },
    });
    assertEquals(codec.encode(new URL("https://example.com/a?x=1")), {
      json: "https://example.com/a?x=1",
      meta: { values: ["url"], v: 1 },
    });
    assertEquals(codec.encode(/ab/gi), {
      json: { source: "ab", flags: "gi" },
      meta: { values: ["regexp"], v: 1 },
    });
    assertEquals(codec.encode(NaN), {
      json: "NaN",
      meta: { values: ["number"], v: 1 },
    });
    assertEquals(codec.encode(-0), {
      json: "NegZero",
      meta: { values: ["number"], v: 1 },
    });
    assertEquals(codec.encode(undefined), {
      json: null,
      meta: { values: ["undefined"], v: 1 },
    });
    assertEquals(codec.encode({ a: undefined, b: 1 }), {
      json: { a: null, b: 1 },
      meta: { values: { a: ["undefined"] }, v: 1 },
    });
    assertEquals(codec.encode([1, undefined, 2]), {
      json: [1, null, 2],
      meta: { values: { 1: ["undefined"] }, v: 1 },
    });
    assertEquals(
      codec.encode({ at: new Date("2024-01-15T00:00:00.000Z"), items: [undefined, 2n] }),
      {
        json: {
          at: "2024-01-15T00:00:00.000Z",
          items: [null, { negative: false, digits: "2" }],
        },
        meta: {
          v: 1,
          values: {
            at: ["date"],
            "items.0": ["undefined"],
            "items.1": ["bigint"],
          },
        },
      },
    );
  });

  test("restore accepts documented envelopes and both NegZero and -0 tokens", () => {
    const codec = createWebCodec();
    assertEquals(codec.decode({ json: "hello" }), "hello");
    const date = codec.decode({
      json: "2024-01-15T00:00:00.000Z",
      meta: { v: 1, values: ["date"] },
    }) as Date;
    assertEquals(date instanceof Date, true);
    assertEquals(date.toISOString(), "2024-01-15T00:00:00.000Z");
    assertEquals(
      codec.decode({ json: [1, null, 2], meta: { v: 1, values: { 1: ["undefined"] } } }),
      [1, undefined, 2],
    );
    assertEquals(
      Object.is(codec.decode({ json: "NegZero", meta: { v: 1, values: ["number"] } }), -0),
      true,
    );
    assertEquals(
      Object.is(codec.decode({ json: "-0", meta: { v: 1, values: ["number"] } }), -0),
      true,
    );
  });

  test("nested values, own constructor/__proto__ keys and escaped metadata keys", () => {
    const codec = createWebCodec();
    const input: any = JSON.parse(
      '{"constructor":"own-constructor-string","__proto__":"own-proto-string"}',
    );
    input["a.b"] = new Date("2024-01-02T03:04:05.006Z");
    input["a\\b"] = 99n;
    input["dots.and\\slashes."] = undefined;
    input.nested = {
      constructor: new Date("2020-02-29T00:00:00.000Z"),
      list: [NaN, -0, Infinity, { "x.y": /foo/g }],
    };
    const decoded = codecRoundTrip(codec, input);
    assertEquals(decoded.constructor, "own-constructor-string");
    assertEquals(Object.getPrototypeOf(decoded), Object.prototype);
    assertEquals(Object.hasOwn(decoded, "__proto__"), true);
    assertEquals(decoded.__proto__, "own-proto-string");
    assertEquals(decoded["a.b"] instanceof Date, true);
    assertEquals(decoded["a.b"].toISOString(), "2024-01-02T03:04:05.006Z");
    assertEquals(decoded["a\\b"], 99n);
    assertEquals(Object.hasOwn(decoded, "dots.and\\slashes."), true);
    assertEquals(decoded["dots.and\\slashes."], undefined);
    assertEquals(decoded.nested.constructor instanceof Date, true);
    assertEquals(decoded.nested.constructor.toISOString(), "2020-02-29T00:00:00.000Z");
    assertEquals(Number.isNaN(decoded.nested.list[0]), true);
    assertEquals(Object.is(decoded.nested.list[1], -0), true);
    assertEquals(decoded.nested.list[2], Infinity);
    assertEquals(decoded.nested.list[3]["x.y"] instanceof RegExp, true);
    assertEquals(decoded.nested.list[3]["x.y"].source, "foo");
  });

  test("all 8 Temporal types round-trip with injected namespace and no globalThis.Temporal", () => {
    withoutGlobalTemporal(() => {
      const codec = createWebCodec({ temporal: Temporal as any });
      const values: [TTemporalTypeName, any][] = [
        ["Instant", Temporal.Instant.from("2024-01-15T12:34:56.789Z")],
        [
          "ZonedDateTime",
          Temporal.ZonedDateTime.from("2024-01-15T12:34:56.789+01:00[Europe/Paris]"),
        ],
        ["PlainDateTime", Temporal.PlainDateTime.from("2024-01-15T12:34:56.789")],
        ["PlainDate", Temporal.PlainDate.from("2024-01-15")],
        ["PlainTime", Temporal.PlainTime.from("12:34:56.789")],
        ["PlainYearMonth", Temporal.PlainYearMonth.from("2024-01")],
        ["PlainMonthDay", Temporal.PlainMonthDay.from("01-15")],
        ["Duration", Temporal.Duration.from({ days: 2, hours: 3, minutes: 4 })],
      ];
      assertEquals(
        values.map(([kind]) => kind),
        [...TEMPORAL_TYPE_NAMES],
      );
      for (const [kind, value] of values) {
        const encoded = codec.encode(value) as any;
        assertJsonSafe(encoded);
        assertEquals(encoded.json, { kind, value: value.toString() });
        assertEquals(encoded.meta, { values: ["temporal"], v: 1 });
        const decoded = codec.decode(JSON.parse(JSON.stringify(encoded))) as any;
        assertEquals(decoded instanceof (Temporal as any)[kind], true, `${kind} instance`);
        assertEquals(decoded.toString(), value.toString(), `${kind} toString`);
        if (typeof decoded.equals === "function") {
          assertEquals(decoded.equals(value), true, `${kind} equals`);
        }
        assertEquals((globalThis as { Temporal?: unknown }).Temporal, undefined);
      }
    });
  });

  test("Temporal restore uses the injected namespace and errors clearly when absent", () => {
    withoutGlobalTemporal(() => {
      const fakeTemporal = {
        PlainDate: {
          from: (value: string) => ({ fakePlainDate: value }),
        },
      };
      const codec = createWebCodec({ temporal: fakeTemporal });
      const decoded = codec.decode({
        json: { kind: "PlainDate", value: "2024-01-15" },
        meta: { v: 1, values: ["temporal"] },
      });
      assertEquals(decoded, { fakePlainDate: "2024-01-15" });

      const missing = expectCodecError(
        () =>
          createWebCodec().decode({
            json: { kind: "PlainDate", value: "2024-01-15" },
            meta: { v: 1, values: ["temporal"] },
          }),
        "missing temporal namespace",
      );
      assertCodecError(missing, {
        code: "TemporalUnavailable",
        tag: "temporal",
        messageIncludes: "Temporal.PlainDate",
        hasCause: true,
      });
      assertStringIncludes(missing.message, "not available");

      const partial = createWebCodec({ temporal: { Instant: Temporal.Instant as any } });
      const missingKind = expectCodecError(
        () =>
          partial.decode({
            json: { kind: "PlainDate", value: "2024-01-15" },
            meta: { v: 1, values: ["temporal"] },
          }),
        "missing temporal kind",
      );
      assertCodecError(missingKind, {
        code: "TemporalUnavailable",
        tag: "temporal",
        messageIncludes: "Temporal.PlainDate",
      });
    });
  });

  test("Temporal values are detected by toStringTag, not instanceof", () => {
    const value = {
      [Symbol.toStringTag]: "Temporal.PlainDate",
      toString: () => "2024-01-15",
    };
    const encoded = webCodec.encode(value) as any;
    assertEquals(encoded.json, { kind: "PlainDate", value: "2024-01-15" });
    assertEquals(encoded.meta, { values: ["temporal"], v: 1 });
  });

  test("shared references are duplicated, not preserved", () => {
    const codec = createWebCodec();
    const shared = { x: 1 };
    const decoded = codecRoundTrip(codec, [shared, shared]);
    assertEquals(decoded, [{ x: 1 }, { x: 1 }]);
    assertEquals(decoded[0] === decoded[1], false);

    const sharedDate = new Date("2024-01-15T00:00:00.000Z");
    const decodedDates = codecRoundTrip(codec, { a: sharedDate, b: sharedDate });
    assertEquals(decodedDates.a instanceof Date, true);
    assertEquals(decodedDates.b instanceof Date, true);
    assertEquals(decodedDates.a === decodedDates.b, false);
  });
});

describe("strict codec rejections", () => {
  test("encode rejects Map, Set, Error, class, function, symbol and sparse arrays", () => {
    class MyClass {
      constructor(public x: number) {}
    }
    const cases: [string, unknown, string, string][] = [
      ["Map", new Map([["a", 1]]), "Map", "$"],
      ["Set", new Set([1]), "Set", "$"],
      ["Error", new Error("boom"), "Error", "$"],
      ["class", new MyClass(1), "MyClass", "$"],
      ["function", function namedFn() {}, "function namedFn", "$"],
      ["symbol", Symbol("s"), "Symbol(s)", "$"],
      ["sparse", makeSparseArray(), "undefined", "$[1]"],
    ];
    const codec = createWebCodec();
    for (const [label, value, fragment, path] of cases) {
      const error = expectCodecError(() => codec.encode(value), label);
      assertCodecError(error, {
        code: "InvalidJsonValue",
        path,
        messageIncludes: fragment,
        hasCause: true,
      });
      assertEquals(CodecErreur.get(error)?.tag, undefined);
    }

    const nested = expectCodecError(() => codec.encode({ x: { y: new Map() } }), "nested Map");
    assertCodecError(nested, {
      code: "InvalidJsonValue",
      path: "$.x.y",
      messageIncludes: "Expected a JSON-compatible value at $.x.y",
    });
  });

  test("encode rejects invalid Date values", () => {
    const codec = createWebCodec();
    const error = expectCodecError(() => codec.encode(new Date("invalid")), "invalid Date");
    assertCodecError(error, {
      code: "InvalidCustomTypeValue",
      tag: "date",
      messageIncludes: "invalid Date",
    });
  });

  test("encode detects cycles via wrapped CycleDetected", () => {
    const codec = createWebCodec();
    const cyclicObject: any = { name: "root" };
    cyclicObject.self = cyclicObject;
    const objectError = expectCodecError(() => codec.encode(cyclicObject), "cyclic object");
    assertCodecError(objectError, { code: "CycleDetected", hasCause: true });
    assertEquals(CodecErreur.get(objectError)?.tag, undefined);

    const cyclicArray: any[] = [];
    cyclicArray.push(cyclicArray);
    const arrayError = expectCodecError(() => codec.encode(cyclicArray), "cyclic array");
    assertCodecError(arrayError, { code: "CycleDetected", hasCause: true });
  });

  test("decode rejects non-JSON json trees with paths", () => {
    const codec = createWebCodec();
    const invalidTrees: [string, unknown][] = [
      ["Map", { json: new Map([["a", 1]]) }],
      ["nested Map", { json: { x: new Set([1]) } }],
      ["Error", { json: new Error("x") }],
      ["Date", { json: new Date() }],
      ["undefined", { json: { a: undefined } }],
      ["NaN", { json: NaN }],
      ["-0", { json: -0 }],
      ["Infinity", { json: Infinity }],
      ["bigint", { json: 1n }],
      ["sparse array", { json: makeSparseArray() }],
      ["function", { json: { f: () => 1 } }],
      ["class", { json: { p: new Point(1, 2) } }],
      ["symbol", { json: Symbol("s") }],
    ];
    for (const [label, input] of invalidTrees) {
      const error = expectCodecError(() => codec.decode(input), label);
      assertCodecError(error, {
        code: "InvalidJsonValue",
        messageIncludes: "Expected a JSON-compatible value",
        hasCause: true,
      });
      assertEquals(CodecErreur.get(error)?.tag, undefined);
    }
    const nested = expectCodecError(
      () => codec.decode({ json: { a: { b: undefined } } }),
      "nested invalid json",
    );
    assertCodecError(nested, { code: "InvalidJsonValue", path: "$.a.b" });

    const cyclic: any = { json: {} };
    cyclic.json.self = cyclic.json;
    const cycleError = expectCodecError(() => codec.decode(cyclic), "cyclic json");
    assertCodecError(cycleError, { code: "InvalidJsonValue" });
  });

  test("decode rejects malformed envelopes and invalid metadata", () => {
    const codec = createWebCodec();
    const cases: [string, unknown][] = [
      ["missing json", { notJson: 1 }],
      ["null", null],
      ["array", []],
      ["bad meta", { json: 1, meta: [] }],
      ["bad version", { json: 1, meta: { v: 2 } }],
      ["missing version with values", { json: 1, meta: { values: ["number"] } }],
      ["bad meta values", { json: 1, meta: { v: 1, values: "number" } }],
      ["bad meta node", { json: 1, meta: { v: 1, values: ["number", "extra", "third"] } }],
      ["non-string tag", { json: 1, meta: { v: 1, values: [42] } }],
      ["bad node children", { json: 1, meta: { v: 1, values: ["date", []] } }],
      ["invalid meta path", { json: 1, meta: { v: 1, values: { "a\\x": ["undefined"] } } }],
    ];
    for (const [label, input] of cases.slice(0, 9)) {
      const error = expectCodecError(() => codec.decode(input), label);
      assertCodecError(error, { code: "InvalidResult", hasCause: true });
    }
    const badChild = expectCodecError(() => codec.decode(cases[9][1]), "bad node children");
    assertCodecError(badChild, { code: "InvalidResult", hasCause: true });
    const badPath = expectCodecError(() => codec.decode(cases[10][1]), "invalid meta path");
    assertCodecError(badPath, {
      code: "InvalidMetaPath",
      path: "a\\x",
      hasCause: true,
    });
  });

  test("decode rejects unknown tags via CustomTypeNotFound", () => {
    const codec = createWebCodec();
    for (const tag of ["map", "set", "error", "bogus"]) {
      const error = expectCodecError(
        () => codec.decode({ json: null, meta: { v: 1, values: [tag] } }),
        tag,
      );
      assertCodecError(error, {
        code: "CustomTypeNotFound",
        tag,
        messageIncludes: `custom type "${tag}" not found`,
        hasCause: true,
      });
    }
    const nested = expectCodecError(
      () => codec.decode({ json: { x: 1 }, meta: { v: 1, values: { x: ["bogus"] } } }),
      "nested unknown tag",
    );
    assertCodecError(nested, { code: "CustomTypeNotFound", tag: "bogus" });
  });

  test("decode applies children metadata to payloads and exposes unknown nested tags", () => {
    const codec = createWebCodec();
    const unknownNested = expectCodecError(
      () =>
        codec.decode({
          json: { kind: "PlainDate", value: null },
          meta: { v: 1, values: ["temporal", { value: ["bogus"] }] } as any,
        }),
      "unknown nested child",
    );
    assertCodecError(unknownNested, { code: "CustomTypeNotFound", tag: "bogus" });
  });

  test("decode rejects bad payloads for every standard custom type", () => {
    withoutGlobalTemporal(() => {
      const codec = createWebCodec({ temporal: Temporal as any });
      const badPayloads: [string, string, unknown][] = [
        ["date non-string", "date", 42],
        ["date invalid", "date", "not-a-date"],
        ["date loose", "date", "2024-01-15"],
        ["date non-canonical", "date", "2024-01-15T00:00:00Z"],
        ["date normalized", "date", "2024-02-30T00:00:00.000Z"],
        ["bigint non-object", "bigint", "123"],
        ["bigint missing field", "bigint", { digits: "1" }],
        ["bigint extra field", "bigint", { negative: false, digits: "1", extra: true }],
        ["bigint bad negative", "bigint", { negative: "no", digits: "1" }],
        ["bigint leading zero", "bigint", { negative: false, digits: "01" }],
        ["bigint signed digits", "bigint", { negative: false, digits: "-1" }],
        ["bigint empty digits", "bigint", { negative: false, digits: "" }],
        ["bigint negative zero", "bigint", { negative: true, digits: "0" }],
        ["url non-string", "url", 42],
        ["url invalid", "url", "not a url"],
        ["regexp non-object", "regexp", "/a/"],
        ["regexp missing flags", "regexp", { source: "a" }],
        ["regexp extra field", "regexp", { source: "a", flags: "", extra: 1 }],
        ["regexp bad flags", "regexp", { source: "a", flags: "gg" }],
        ["regexp bad pattern", "regexp", { source: "(", flags: "" }],
        ["number unknown token", "number", "42"],
        ["number numeric", "number", 42],
        ["number null", "number", null],
        ["temporal non-object", "temporal", "2024-01-15"],
        ["temporal bad kind", "temporal", { kind: "Bogus", value: "x" }],
        ["temporal missing value", "temporal", { kind: "PlainDate" }],
        ["temporal extra field", "temporal", { kind: "PlainDate", value: "2024-01-15", extra: 1 }],
        ["temporal non-string value", "temporal", { kind: "PlainDate", value: 42 }],
        ["temporal invalid value", "temporal", { kind: "PlainDate", value: "not-a-date" }],
        ["undefined non-null", "undefined", false],
        ["undefined number", "undefined", 0],
      ];
      for (const [label, tag, payload] of badPayloads) {
        const error = expectCodecError(
          () => codec.decode({ json: payload, meta: { v: 1, values: [tag] } }),
          label,
        );
        assertCodecError(error, {
          code: "InvalidCustomTypeValue",
          tag,
          hasCause: tag === "temporal" && label === "temporal invalid value",
        });
      }
      assertEquals(
        (
          codec.decode({
            json: { kind: "PlainDate", value: "2024-01-15" },
            meta: { v: 1, values: ["temporal"] },
          }) as any
        ).toString(),
        "2024-01-15",
      );
    });
  });

  test("metadata compatibility: extra envelope/meta fields and unreachable tags", () => {
    const codec = createWebCodec();
    assertEquals(codec.decode({ json: 1, extra: true, meta: { v: 1, extra: true } }), 1);
    assertEquals(codec.decode({ json: 1, meta: {} }), 1);
    // Reference lazy tag lookup: metadata paths under a primitive are not reached.
    assertEquals(codec.decode({ json: 1, meta: { v: 1, values: { unreachable: ["bogus"] } } }), 1);
  });
});

describe("limits and options", () => {
  test("maxDepth is enforced iteratively on encode and decode", () => {
    const codec = createWebCodec({ maxDepth: 2 });
    const nested = { a: { b: { c: 1 } } };
    const encodeError = expectCodecError(() => codec.encode(nested), "maxDepth encode");
    assertCodecError(encodeError, {
      code: "MaxDepthExceeded",
      path: "$.a.b.c",
    });
    assertEquals(codec.encode({ a: { b: 1 } }), { json: { a: { b: 1 } } });

    const decodeError = expectCodecError(
      () => codec.decode({ json: { a: { b: { c: 1 } } } }),
      "maxDepth decode",
    );
    assertCodecError(decodeError, { code: "MaxDepthExceeded" });
    assertStringIncludes(CodecErreur.get(decodeError)?.path ?? "", "$.json.a.b");

    const deep: any = {};
    let cursor = deep;
    for (let index = 0; index < 200; index += 1) {
      cursor.next = {};
      cursor = cursor.next;
    }
    const deepError = expectCodecError(
      () => createWebCodec().encode(deep),
      "default maxDepth deep input",
    );
    assertCodecError(deepError, { code: "MaxDepthExceeded" });
  });

  test("maxNodes is enforced on encode and decode", () => {
    const codec = createWebCodec({ maxNodes: 3 });
    const encodeError = expectCodecError(() => codec.encode([1, 2, 3]), "maxNodes encode");
    assertCodecError(encodeError, { code: "MaxNodesExceeded" });
    assertEquals(codec.encode([1, 2]), { json: [1, 2] });

    const decodeError = expectCodecError(
      () => codec.decode({ json: [1, 2, 3, 4] }),
      "maxNodes decode",
    );
    assertCodecError(decodeError, { code: "MaxNodesExceeded" });
  });

  test("invalid limit options fail fast", () => {
    assertCodecError(
      expectCodecError(() => createWebCodec({ maxDepth: -1 }), "negative maxDepth"),
      { code: "InvalidCodecOptions" },
    );
    assertCodecError(
      expectCodecError(() => createWebCodec({ maxNodes: 1.5 }), "fractional maxNodes"),
      { code: "InvalidCodecOptions" },
    );
    assertCodecError(
      expectCodecError(() => createWebCodec({ maxDepth: Number.NaN }), "NaN maxDepth"),
      { code: "InvalidCodecOptions" },
    );
  });

  test("codec instances isolate temporal configuration and limits", () => {
    const codecA = createWebCodec({ maxDepth: 1 });
    const codecB = createWebCodec();
    assertCodecError(
      expectCodecError(() => codecA.encode({ a: { b: 1 } }), "A depth"),
      {
        code: "MaxDepthExceeded",
      },
    );
    assertEquals(codecB.encode({ a: { b: 1 } }), {
      json: { a: { b: 1 } },
    });
  });
});
