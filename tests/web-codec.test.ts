import { describe, test } from "vite-plus/test";
import { Temporal } from "temporal-polyfill";
import {
  CodecErreur,
  TEMPORAL_TYPE_NAMES,
  webCodecDecode,
  webCodecEncode,
  type TCodecErrorCode,
  type TWebCodecOptions,
  type TTemporalTypeName,
} from "typed-graph-protocol/codec/web";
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

function codecRoundTrip<T>(value: T, options?: TWebCodecOptions): T {
  const encoded = webCodecEncode(value, options);
  assertJsonSafe(encoded);
  const parsed = JSON.parse(JSON.stringify(encoded));
  return webCodecDecode(parsed, options) as T;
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

describe("codec errors", () => {
  test("CodecErreur marker helpers distinguish codec errors", () => {
    assertEquals(CodecErreur.has(new Error("plain")), false);
    assertEquals(CodecErreur.get(new Error("plain")), undefined);
    assertEquals(CodecErreur.has(null), false);
  });
});

describe("strict codec round-trips", () => {
  test("Date, BigInt, URL, RegExp, special numbers and undefined", () => {
    const date = new Date("2024-01-15T12:34:56.789Z");
    const validDate = codecRoundTrip(date);
    assertEquals(validDate instanceof Date, true);
    assertEquals(validDate.toISOString(), date.toISOString());

    for (const bigint of [0n, 1n, -1n, 123456789012345678901234567890n, -98765432109876543210n]) {
      assertEquals(codecRoundTrip(bigint), bigint);
    }

    const url = new URL("https://example.com/a/b?x=1&y=two#frag");
    const restoredUrl = codecRoundTrip(url);
    assertEquals(restoredUrl instanceof URL, true);
    assertEquals(restoredUrl.href, url.href);

    const regexp = /ab+c/gi;
    const restoredRegExp = codecRoundTrip(regexp);
    assertEquals(restoredRegExp instanceof RegExp, true);
    assertEquals(restoredRegExp.source, regexp.source);
    assertEquals(restoredRegExp.flags, regexp.flags);

    assertEquals(codecRoundTrip(Infinity), Infinity);
    assertEquals(codecRoundTrip(-Infinity), -Infinity);
    assertEquals(Number.isNaN(codecRoundTrip(NaN)), true);
    assertEquals(Object.is(codecRoundTrip(-0), -0), true);
    assertEquals(Object.is(codecRoundTrip(0), 0), true);
    assertEquals(codecRoundTrip(42), 42);

    assertEquals(codecRoundTrip(undefined), undefined);
    const withUndefined = codecRoundTrip({ a: undefined, b: 1 });
    assertEquals(Object.hasOwn(withUndefined, "a"), true);
    assertEquals(withUndefined.a, undefined);
    assertEquals(withUndefined.b, 1);
    assertEquals(codecRoundTrip([1, undefined, 2]), [1, undefined, 2]);
  });

  test("encoded payloads match the documented spec shapes", () => {
    assertEquals(webCodecEncode("hello"), { json: "hello" });
    assertEquals(webCodecEncode(42), { json: 42 });
    assertEquals(webCodecEncode([1, "a", true, null]), { json: [1, "a", true, null] });
    assertEquals(webCodecEncode({ a: 1 }), { json: { a: 1 } });
    assertEquals(webCodecEncode(new Date("2024-01-15T00:00:00.000Z")), {
      json: "2024-01-15T00:00:00.000Z",
      meta: { v: 1, values: "date" },
    });
    assertEquals(webCodecEncode(123n), {
      json: { negative: false, digits: "123" },
      meta: { values: "bigint", v: 1 },
    });
    assertEquals(webCodecEncode(-123n), {
      json: { negative: true, digits: "123" },
      meta: { values: "bigint", v: 1 },
    });
    assertEquals(webCodecEncode(new URL("https://example.com/a?x=1")), {
      json: "https://example.com/a?x=1",
      meta: { values: "url", v: 1 },
    });
    assertEquals(webCodecEncode(/ab/gi), {
      json: { source: "ab", flags: "gi" },
      meta: { values: "regexp", v: 1 },
    });
    assertEquals(webCodecEncode(NaN), {
      json: "NaN",
      meta: { values: "number", v: 1 },
    });
    assertEquals(webCodecEncode(-0), {
      json: "NegZero",
      meta: { values: "number", v: 1 },
    });
    assertEquals(webCodecEncode(undefined), {
      json: null,
      meta: { values: "undefined", v: 1 },
    });
    assertEquals(webCodecEncode({ a: undefined, b: 1 }), {
      json: { a: null, b: 1 },
      meta: { values: { a: "undefined" }, v: 1 },
    });
    assertEquals(webCodecEncode([1, undefined, 2]), {
      json: [1, null, 2],
      meta: { values: { 1: "undefined" }, v: 1 },
    });
    assertEquals(
      webCodecEncode({ at: new Date("2024-01-15T00:00:00.000Z"), items: [undefined, 2n] }),
      {
        json: {
          at: "2024-01-15T00:00:00.000Z",
          items: [null, { negative: false, digits: "2" }],
        },
        meta: {
          v: 1,
          values: {
            at: "date",
            "items.0": "undefined",
            "items.1": "bigint",
          },
        },
      },
    );
  });

  test("restore accepts documented envelopes", () => {
    assertEquals(webCodecDecode({ json: "hello" }), "hello");
    const date = webCodecDecode({
      json: "2024-01-15T00:00:00.000Z",
      meta: { v: 1, values: "date" },
    }) as Date;
    assertEquals(date instanceof Date, true);
    assertEquals(date.toISOString(), "2024-01-15T00:00:00.000Z");
    assertEquals(
      webCodecDecode({ json: [1, null, 2], meta: { v: 1, values: { 1: "undefined" } } }),
      [1, undefined, 2],
    );
    assertEquals(
      Object.is(webCodecDecode({ json: "NegZero", meta: { v: 1, values: "number" } }), -0),
      true,
    );
  });

  test("nested values, own constructor/__proto__ keys and escaped metadata keys", () => {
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
    const decoded = codecRoundTrip(input);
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
      const options: TWebCodecOptions = { temporal: Temporal as any };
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
        const encoded = webCodecEncode(value, options) as any;
        assertJsonSafe(encoded);
        assertEquals(encoded.json, { kind, value: value.toString() });
        assertEquals(encoded.meta, { values: "temporal", v: 1 });
        const decoded = webCodecDecode(JSON.parse(JSON.stringify(encoded)), options) as any;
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
      const options: TWebCodecOptions = { temporal: fakeTemporal };
      const decoded = webCodecDecode(
        {
          json: { kind: "PlainDate", value: "2024-01-15" },
          meta: { v: 1, values: "temporal" },
        },
        options,
      );
      assertEquals(decoded, { fakePlainDate: "2024-01-15" });

      const missing = expectCodecError(
        () =>
          webCodecDecode({
            json: { kind: "PlainDate", value: "2024-01-15" },
            meta: { v: 1, values: "temporal" },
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

      const partialOptions: TWebCodecOptions = {
        temporal: { Instant: Temporal.Instant as any },
      };
      const missingKind = expectCodecError(
        () =>
          webCodecDecode(
            {
              json: { kind: "PlainDate", value: "2024-01-15" },
              meta: { v: 1, values: "temporal" },
            },
            partialOptions,
          ),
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
    const encoded = webCodecEncode(value) as any;
    assertEquals(encoded.json, { kind: "PlainDate", value: "2024-01-15" });
    assertEquals(encoded.meta, { values: "temporal", v: 1 });
  });

  test("shared references are duplicated, not preserved", () => {
    const shared = { x: 1 };
    const decoded = codecRoundTrip([shared, shared]);
    assertEquals(decoded, [{ x: 1 }, { x: 1 }]);
    assertEquals(decoded[0] === decoded[1], false);

    const sharedDate = new Date("2024-01-15T00:00:00.000Z");
    const decodedDates = codecRoundTrip({ a: sharedDate, b: sharedDate });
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
    for (const [label, value, fragment, path] of cases) {
      const error = expectCodecError(() => webCodecEncode(value), label);
      assertCodecError(error, {
        code: "InvalidJsonValue",
        path,
        messageIncludes: fragment,
        hasCause: true,
      });
      assertEquals(CodecErreur.get(error)?.tag, undefined);
    }

    const nested = expectCodecError(() => webCodecEncode({ x: { y: new Map() } }), "nested Map");
    assertCodecError(nested, {
      code: "InvalidJsonValue",
      path: "$.x.y",
      messageIncludes: "Expected a JSON-compatible value at $.x.y",
    });
  });

  test("encode rejects objects with symbol keys or non-enumerable properties", () => {
    const symbolKeyed: Record<PropertyKey, unknown> = { a: 1 };
    symbolKeyed[Symbol("hidden")] = 2;

    const nonEnumerable: Record<string, unknown> = { a: 1 };
    Object.defineProperty(nonEnumerable, "hidden", { value: 2, enumerable: false });

    const cases: [string, unknown, string][] = [
      ["symbol key", symbolKeyed, "$"],
      ["non-enumerable property", nonEnumerable, "$"],
      ["nested symbol key", { nested: symbolKeyed }, "$.nested"],
      ["nested non-enumerable property", { nested: nonEnumerable }, "$.nested"],
    ];
    for (const [label, value, path] of cases) {
      const error = expectCodecError(() => webCodecEncode(value), label);
      assertCodecError(error, {
        code: "InvalidJsonValue",
        path,
        messageIncludes: "only enumerable string keys are allowed",
        hasCause: true,
      });
    }
  });

  test("encode rejects invalid Date values", () => {
    const error = expectCodecError(() => webCodecEncode(new Date("invalid")), "invalid Date");
    assertCodecError(error, {
      code: "InvalidCustomTypeValue",
      tag: "date",
      messageIncludes: "invalid Date",
    });
  });

  test("encode detects cycles via wrapped CycleDetected", () => {
    const cyclicObject: any = { name: "root" };
    cyclicObject.self = cyclicObject;
    const objectError = expectCodecError(() => webCodecEncode(cyclicObject), "cyclic object");
    assertCodecError(objectError, { code: "CycleDetected", hasCause: true });
    assertEquals(CodecErreur.get(objectError)?.tag, undefined);

    const cyclicArray: any[] = [];
    cyclicArray.push(cyclicArray);
    const arrayError = expectCodecError(() => webCodecEncode(cyclicArray), "cyclic array");
    assertCodecError(arrayError, { code: "CycleDetected", hasCause: true });
  });

  test("decode rejects non-JSON json trees with paths", () => {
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
      const error = expectCodecError(() => webCodecDecode(input), label);
      assertCodecError(error, {
        code: "InvalidJsonValue",
        messageIncludes: "Expected a JSON-compatible value",
        hasCause: true,
      });
      assertEquals(CodecErreur.get(error)?.tag, undefined);
    }
    const nested = expectCodecError(
      () => webCodecDecode({ json: { a: { b: undefined } } }),
      "nested invalid json",
    );
    assertCodecError(nested, { code: "InvalidJsonValue", path: "$.a.b" });

    const symbolJson: Record<PropertyKey, unknown> = { a: 1 };
    symbolJson[Symbol("hidden")] = 2;
    const nonEnumerableJson: Record<string, unknown> = { a: 1 };
    Object.defineProperty(nonEnumerableJson, "hidden", { value: 2, enumerable: false });
    for (const [label, json, path] of [
      ["symbol key", symbolJson, "$"],
      ["non-enumerable property", nonEnumerableJson, "$"],
      ["nested symbol key", { nested: symbolJson }, "$.nested"],
      ["nested non-enumerable property", { nested: nonEnumerableJson }, "$.nested"],
    ] as [string, unknown, string][]) {
      const error = expectCodecError(() => webCodecDecode({ json }), label);
      assertCodecError(error, {
        code: "InvalidJsonValue",
        path,
        messageIncludes: "only enumerable string keys are allowed",
        hasCause: true,
      });
    }

    const cyclic: any = { json: {} };
    cyclic.json.self = cyclic.json;
    const cycleError = expectCodecError(() => webCodecDecode(cyclic), "cyclic json");
    assertCodecError(cycleError, { code: "InvalidJsonValue" });
  });

  test("decode rejects malformed envelopes and invalid metadata", () => {
    const cases: [string, unknown][] = [
      ["missing json", { notJson: 1 }],
      ["null", null],
      ["array", []],
      ["bad meta", { json: 1, meta: [] }],
      ["empty meta", { json: 1, meta: {} }],
      ["bad version", { json: 1, meta: { v: 2, values: "number" } }],
      ["missing version with values", { json: 1, meta: { values: "number" } }],
      ["meta without values", { json: 1, meta: { v: 1 } }],
      ["extra envelope field", { json: 1, extra: true }],
      ["extra meta field", { json: 1, meta: { v: 1, values: "number", extra: true } }],
      ["array root tag", { json: 1, meta: { v: 1, values: ["number"] } }],
      ["array nested tag", { json: 1, meta: { v: 1, values: { a: ["number"] } } }],
      ["legacy children tag", { json: 1, meta: { v: 1, values: ["date", []] } }],
      ["non-string root tag", { json: 1, meta: { v: 1, values: 42 } }],
      ["non-string nested tag", { json: 1, meta: { v: 1, values: { a: 42 } } }],
    ];
    for (const [label, input] of cases) {
      const error = expectCodecError(() => webCodecDecode(input), label);
      assertCodecError(error, { code: "InvalidResult", hasCause: true });
    }
    const badPath = expectCodecError(
      () => webCodecDecode({ json: 1, meta: { v: 1, values: { "a\\x": "undefined" } } }),
      "invalid meta path",
    );
    assertCodecError(badPath, {
      code: "InvalidMetaPath",
      path: "a\\x",
      hasCause: true,
    });
  });

  test("decode rejects unknown tags via CustomTypeNotFound", () => {
    for (const tag of ["map", "set", "error", "bogus"]) {
      const error = expectCodecError(
        () => webCodecDecode({ json: null, meta: { v: 1, values: tag } }),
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
      () => webCodecDecode({ json: { x: 1 }, meta: { v: 1, values: { x: "bogus" } } }),
      "nested unknown tag",
    );
    assertCodecError(nested, { code: "CustomTypeNotFound", tag: "bogus" });
  });

  test("decode rejects bad payloads for every TGP custom type", () => {
    withoutGlobalTemporal(() => {
      const options: TWebCodecOptions = { temporal: Temporal as any };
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
        ["number legacy -0 token", "number", "-0"],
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
          () => webCodecDecode({ json: payload, meta: { v: 1, values: tag } }, options),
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
          webCodecDecode(
            {
              json: { kind: "PlainDate", value: "2024-01-15" },
              meta: { v: 1, values: "temporal" },
            },
            options,
          ) as any
        ).toString(),
        "2024-01-15",
      );
    });
  });

  test("decode rejects unknown metadata tags even when their path is unreachable", () => {
    const error = expectCodecError(
      () => webCodecDecode({ json: 1, meta: { v: 1, values: { unreachable: "bogus" } } }),
      "unreachable unknown tag",
    );
    assertCodecError(error, { code: "CustomTypeNotFound", tag: "bogus", hasCause: true });
  });
});

describe("limits and options", () => {
  test("maxDepth is enforced iteratively on encode and decode", () => {
    const options: TWebCodecOptions = { maxDepth: 2 };
    const nested = { a: { b: { c: 1 } } };
    const encodeError = expectCodecError(() => webCodecEncode(nested, options), "maxDepth encode");
    assertCodecError(encodeError, {
      code: "MaxDepthExceeded",
      path: "$.a.b.c",
    });
    assertEquals(webCodecEncode({ a: { b: 1 } }, options), { json: { a: { b: 1 } } });

    const decodeError = expectCodecError(
      () => webCodecDecode({ json: { a: { b: { c: 1 } } } }, options),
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
    const deepError = expectCodecError(() => webCodecEncode(deep), "default maxDepth deep input");
    assertCodecError(deepError, { code: "MaxDepthExceeded" });
  });

  test("maxNodes is enforced on encode and decode", () => {
    const options: TWebCodecOptions = { maxNodes: 3 };
    const encodeError = expectCodecError(
      () => webCodecEncode([1, 2, 3], options),
      "maxNodes encode",
    );
    assertCodecError(encodeError, { code: "MaxNodesExceeded" });
    assertEquals(webCodecEncode([1, 2], options), { json: [1, 2] });

    const decodeError = expectCodecError(
      () => webCodecDecode({ json: [1, 2, 3, 4] }, options),
      "maxNodes decode",
    );
    assertCodecError(decodeError, { code: "MaxNodesExceeded" });
  });

  test("invalid limit options fail fast", () => {
    assertCodecError(
      expectCodecError(() => webCodecEncode(1, { maxDepth: -1 }), "negative maxDepth"),
      { code: "InvalidCodecOptions" },
    );
    assertCodecError(
      expectCodecError(() => webCodecDecode(1, { maxNodes: 1.5 }), "fractional maxNodes"),
      { code: "InvalidCodecOptions" },
    );
    assertCodecError(
      expectCodecError(() => webCodecEncode(1, { maxDepth: Number.NaN }), "NaN maxDepth"),
      { code: "InvalidCodecOptions" },
    );
    assertCodecError(
      expectCodecError(() => webCodecEncode(1, null as any), "null options"),
      { code: "InvalidCodecOptions" },
    );
  });

  test("codec options apply independently per call", () => {
    const shallowOptions: TWebCodecOptions = { maxDepth: 1 };
    assertCodecError(
      expectCodecError(() => webCodecEncode({ a: { b: 1 } }, shallowOptions), "A depth"),
      {
        code: "MaxDepthExceeded",
      },
    );
    assertEquals(webCodecEncode({ a: { b: 1 } }), {
      json: { a: { b: 1 } },
    });
  });
});
