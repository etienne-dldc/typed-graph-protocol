import { describe, test } from "vite-plus/test";
import { Temporal } from "temporal-polyfill";
import {
  CodecErreur,
  TEMPORAL_TYPE_NAMES,
  webCodecDecode,
  webCodecDecodeArgs,
  webCodecEncode,
  webCodecEncodeArgs,
  type TCodecErrorCode,
  type TWebCodecOptions,
  type TTemporalTypeName,
} from "typed-graph-protocol/codec/web";
import { assertEquals, assertJsonSafe, assertStringIncludes } from "./utils/assert.ts";

const TEMPORAL_TAGS: Record<TTemporalTypeName, string> = {
  Instant: "temporal.instant",
  ZonedDateTime: "temporal.zonedDateTime",
  PlainDateTime: "temporal.plainDateTime",
  PlainDate: "temporal.plainDate",
  PlainTime: "temporal.plainTime",
  PlainYearMonth: "temporal.plainYearMonth",
  PlainMonthDay: "temporal.plainMonthDay",
  Duration: "temporal.duration",
};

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

    const regexps = [/ab+c/gi, /a\/b/m, /[/]/, /(?:)/, new RegExp(""), new RegExp("a/b\nc", "mig")];
    for (const regexp of regexps) {
      const restoredRegExp = codecRoundTrip(regexp);
      assertEquals(restoredRegExp instanceof RegExp, true);
      assertEquals(restoredRegExp.source, regexp.source);
      assertEquals(restoredRegExp.flags, regexp.flags);
      assertEquals(restoredRegExp.toString(), regexp.toString());
    }

    const decodedEscaped = webCodecDecode({
      data: "/a\\/b/gim",
      meta: "regexp",
    }) as RegExp;
    assertEquals(decodedEscaped.toString(), "/a\\/b/gim");
    const decodedEmpty = webCodecDecode({ data: "/(?:)/", meta: "regexp" }) as RegExp;
    assertEquals(decodedEmpty.source, "(?:)");
    assertEquals(decodedEmpty.flags, "");
    const decodedClassSlash = webCodecDecode({ data: "/[/]/", meta: "regexp" }) as RegExp;
    assertEquals(decodedClassSlash.source, "[/]");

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
    assertEquals(webCodecEncode("hello"), { data: "hello" });
    assertEquals(webCodecEncode(42), { data: 42 });
    assertEquals(webCodecEncode([1, "a", true, null]), { data: [1, "a", true, null] });
    assertEquals(webCodecEncode({ a: 1 }), { data: { a: 1 } });
    assertEquals(webCodecEncode(new Date("2024-01-15T00:00:00.000Z")), {
      data: "2024-01-15T00:00:00.000Z",
      meta: "date",
    });
    assertEquals(webCodecEncode(123n), {
      data: "123n",
      meta: "bigint",
    });
    assertEquals(webCodecEncode(-123n), {
      data: "-123n",
      meta: "bigint",
    });
    assertEquals(webCodecEncode(0n), {
      data: "0n",
      meta: "bigint",
    });
    assertEquals(webCodecEncode(new URL("https://example.com/a?x=1")), {
      data: "https://example.com/a?x=1",
      meta: "url",
    });
    assertEquals(webCodecEncode(/ab/gi), {
      data: "/ab/gi",
      meta: "regexp",
    });
    assertEquals(webCodecEncode(new RegExp("a/b", "mig")), {
      data: "/a\\/b/gim",
      meta: "regexp",
    });
    assertEquals(webCodecEncode(new RegExp("")), {
      data: "/(?:)/",
      meta: "regexp",
    });
    assertEquals(webCodecEncode(NaN), {
      data: "NaN",
      meta: "number",
    });
    assertEquals(webCodecEncode(-0), {
      data: "NegZero",
      meta: "number",
    });
    assertEquals(webCodecEncode(undefined), {
      data: null,
      meta: "undefined",
    });
    assertEquals(webCodecEncode({ a: undefined, b: 1 }), {
      data: { a: null, b: 1 },
      meta: { a: "undefined" },
    });
    assertEquals(webCodecEncode([1, undefined, 2]), {
      data: [1, null, 2],
      meta: { 1: "undefined" },
    });
    assertEquals(
      webCodecEncode({ at: new Date("2024-01-15T00:00:00.000Z"), items: [undefined, 2n] }),
      {
        data: {
          at: "2024-01-15T00:00:00.000Z",
          items: [null, "2n"],
        },
        meta: {
          at: "date",
          "items.0": "undefined",
          "items.1": "bigint",
        },
      },
    );
  });

  test("arguments envelopes use args and keep metadata paths relative to args", () => {
    withoutGlobalTemporal(() => {
      const options: TWebCodecOptions = { temporal: Temporal as any };
      assertEquals(webCodecEncodeArgs([]), { args: [] });
      assertEquals(webCodecEncodeArgs(["Ada", 10]), { args: ["Ada", 10] });
      assertEquals(webCodecEncodeArgs(["x", 123n]), {
        args: ["x", "123n"],
        meta: { 1: "bigint" },
      });
      assertEquals(webCodecEncodeArgs([new Date("2024-01-15T00:00:00.000Z"), undefined], options), {
        args: ["2024-01-15T00:00:00.000Z", null],
        meta: { 0: "date", 1: "undefined" },
      });
      assertEquals(webCodecDecodeArgs({ args: [] }), []);
      assertEquals(webCodecDecodeArgs({ args: ["x", "123n"], meta: { 1: "bigint" } }, options), [
        "x",
        123n,
      ]);
      const decoded = webCodecDecodeArgs(
        {
          args: ["2024-01-15", null, "5n"],
          meta: { 0: "temporal.plainDate", 1: "undefined", 2: "bigint" },
        },
        options,
      ) as any[];
      assertEquals(decoded[0] instanceof Temporal.PlainDate, true);
      assertEquals(decoded[0].toString(), "2024-01-15");
      assertEquals(decoded[1], undefined);
      assertEquals(decoded[2], 5n);

      const legacyDataEnvelope = expectCodecError(
        () => webCodecDecodeArgs({ data: ["x"] } as any, options),
        "args decoder rejects data envelope",
      );
      assertCodecError(legacyDataEnvelope, { code: "InvalidResult" });
      const nonArray = expectCodecError(
        () => webCodecDecodeArgs({ args: "not-array" } as any, options),
        "args must be array",
      );
      assertCodecError(nonArray, { code: "InvalidResult" });
      const legacyJsonEnvelope = expectCodecError(
        () => webCodecDecode({ json: "legacy" } as any, options),
        "legacy json key",
      );
      assertCodecError(legacyJsonEnvelope, { code: "InvalidResult" });
      const encodeNonArray = expectCodecError(
        () => webCodecEncodeArgs("not-array", options),
        "encode args must be array",
      );
      assertCodecError(encodeNonArray, { code: "EncodeFailed" });
    });
  });

  test("restore accepts documented envelopes", () => {
    assertEquals(webCodecDecode({ data: "hello" }), "hello");
    const date = webCodecDecode({
      data: "2024-01-15T00:00:00.000Z",
      meta: "date",
    }) as Date;
    assertEquals(date instanceof Date, true);
    assertEquals(date.toISOString(), "2024-01-15T00:00:00.000Z");
    assertEquals(webCodecDecode({ data: [1, null, 2], meta: { 1: "undefined" } }), [
      1,
      undefined,
      2,
    ]);
    assertEquals(Object.is(webCodecDecode({ data: "NegZero", meta: "number" }), -0), true);
    assertEquals(webCodecDecode({ data: 1, meta: {} }), 1);
    const withValuesKey = webCodecDecode({
      data: { values: "NaN" },
      meta: { values: "number" },
    }) as any;
    assertEquals(Number.isNaN(withValuesKey.values), true);
  });

  test("tagged BigInt and Temporal payloads restore strictly", () => {
    withoutGlobalTemporal(() => {
      const options: TWebCodecOptions = { temporal: Temporal as any };
      const bigints: [bigint, string][] = [
        [0n, "0n"],
        [1n, "1n"],
        [-1n, "-1n"],
        [-4n, "-4n"],
        [12345n, "12345n"],
        [123456789012345678901234567890n, "123456789012345678901234567890n"],
        [-98765432109876543210n, "-98765432109876543210n"],
      ];
      for (const [bigint, wire] of bigints) {
        assertEquals(webCodecDecode({ data: wire, meta: "bigint" }), bigint);
        assertEquals(
          webCodecDecode({
            data: { nested: [wire] },
            meta: { "nested.0": "bigint" },
          }),
          { nested: [bigint] },
        );
      }

      const temporalValues: [TTemporalTypeName, any][] = [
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
      for (const [kind, value] of temporalValues) {
        const wire = value.toString();
        const tag = TEMPORAL_TAGS[kind];
        const candidates = [
          webCodecDecode({ data: wire, meta: tag }, options),
          (
            webCodecDecode(
              {
                data: { nested: [wire] },
                meta: { "nested.0": tag },
              },
              options,
            ) as any
          ).nested[0],
        ];
        for (const candidate of candidates) {
          assertEquals(candidate instanceof (Temporal as any)[kind], true, `${kind} instance`);
          assertEquals(candidate.toString(), wire, `${kind} value`);
        }
      }
    });
  });

  test("untagged strings are never auto-parsed, even when they look like BigInt or Temporal", () => {
    withoutGlobalTemporal(() => {
      const options: TWebCodecOptions = { temporal: Temporal as any };
      const wireLikeStrings = [
        "0n",
        "1n",
        "-4n",
        "12345n",
        "123456789012345678901234567890n",
        "-98765432109876543210n",
        "2024-01-15T12:34:56.789Z",
        "2024-01-15T12:34:56.789+01:00[Europe/Paris]",
        "2024-01-15T12:34:56.789",
        "2024-01-15",
        "12:34:56.789",
        "2024-01",
        "01-15",
        "P2DT3H4M",
        "PT0S",
        "-PT5S",
        "123nn",
        "01n",
        "-0n",
        "P",
        "not-a-date",
        "hello",
      ];
      for (const value of wireLikeStrings) {
        assertEquals(webCodecDecode({ data: value }), value);
        assertEquals(webCodecDecode({ data: value }, options), value);
        assertEquals(webCodecDecode({ data: [value, { nested: value }] }), [
          value,
          { nested: value },
        ]);
      }

      const mixed = webCodecDecode(
        {
          data: { count: "7n", at: "2024-01-15", duration: "P1D", label: "hello", missing: null },
          meta: { missing: "undefined" },
        },
        options,
      ) as any;
      assertEquals(mixed.count, "7n");
      assertEquals(mixed.at, "2024-01-15");
      assertEquals(mixed.duration, "P1D");
      assertEquals(mixed.label, "hello");
      assertEquals(Object.hasOwn(mixed, "missing"), true);
      assertEquals(mixed.missing, undefined);

      const mixedTagged = webCodecDecode(
        {
          data: { count: "7n", at: "2024-01-15", label: "hello" },
          meta: { at: "temporal.plainDate" },
        },
        options,
      ) as any;
      assertEquals(mixedTagged.count, "7n");
      assertEquals(mixedTagged.at instanceof Temporal.PlainDate, true);
      assertEquals(mixedTagged.at.toString(), "2024-01-15");
      assertEquals(mixedTagged.label, "hello");
    });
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
        assertEquals(encoded.data, value.toString());
        assertEquals(encoded.meta, TEMPORAL_TAGS[kind]);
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
          data: "2024-01-15",
          meta: "temporal.plainDate",
        },
        options,
      );
      assertEquals(decoded, { fakePlainDate: "2024-01-15" });

      const missing = expectCodecError(
        () =>
          webCodecDecode({
            data: "2024-01-15",
            meta: "temporal.plainDate",
          }),
        "missing temporal namespace",
      );
      assertCodecError(missing, {
        code: "TemporalUnavailable",
        tag: "temporal.plainDate",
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
              data: "2024-01-15",
              meta: "temporal.plainDate",
            },
            partialOptions,
          ),
        "missing temporal kind",
      );
      assertCodecError(missingKind, {
        code: "TemporalUnavailable",
        tag: "temporal.plainDate",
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
    assertEquals(encoded.data, "2024-01-15");
    assertEquals(encoded.meta, "temporal.plainDate");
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
      ["Map", { data: new Map([["a", 1]]) }],
      ["nested Map", { data: { x: new Set([1]) } }],
      ["Error", { data: new Error("x") }],
      ["Date", { data: new Date() }],
      ["undefined", { data: { a: undefined } }],
      ["NaN", { data: NaN }],
      ["-0", { data: -0 }],
      ["Infinity", { data: Infinity }],
      ["bigint", { data: 1n }],
      ["sparse array", { data: makeSparseArray() }],
      ["function", { data: { f: () => 1 } }],
      ["class", { data: { p: new Point(1, 2) } }],
      ["symbol", { data: Symbol("s") }],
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
      () => webCodecDecode({ data: { a: { b: undefined } } }),
      "nested invalid json",
    );
    assertCodecError(nested, { code: "InvalidJsonValue", path: "$.a.b" });

    const symbolJson: Record<PropertyKey, unknown> = { a: 1 };
    symbolJson[Symbol("hidden")] = 2;
    const nonEnumerableJson: Record<string, unknown> = { a: 1 };
    Object.defineProperty(nonEnumerableJson, "hidden", { value: 2, enumerable: false });
    for (const [label, jsonValue, path] of [
      ["symbol key", symbolJson, "$"],
      ["non-enumerable property", nonEnumerableJson, "$"],
      ["nested symbol key", { nested: symbolJson }, "$.nested"],
      ["nested non-enumerable property", { nested: nonEnumerableJson }, "$.nested"],
    ] as [string, unknown, string][]) {
      const error = expectCodecError(() => webCodecDecode({ data: jsonValue }), label);
      assertCodecError(error, {
        code: "InvalidJsonValue",
        path,
        messageIncludes: "only enumerable string keys are allowed",
        hasCause: true,
      });
    }

    const cyclic: any = { data: {} };
    cyclic.data.self = cyclic.data;
    const cycleError = expectCodecError(() => webCodecDecode(cyclic), "cyclic json");
    assertCodecError(cycleError, { code: "InvalidJsonValue" });
  });

  test("decode rejects malformed envelopes and invalid metadata", () => {
    const cases: [string, unknown][] = [
      ["missing data", { notData: 1 }],
      ["null", null],
      ["array", []],
      ["bad meta array", { data: 1, meta: [] }],
      ["bad meta null", { data: 1, meta: null }],
      ["bad meta number", { data: 1, meta: 42 }],
      ["bad meta boolean", { data: 1, meta: true }],
      ["array root tag", { data: 1, meta: ["number"] }],
      ["array nested tag", { data: 1, meta: { a: ["number"] } }],
      ["legacy children tag", { data: 1, meta: ["date", []] }],
      ["non-string root tag", { data: 1, meta: 42 }],
      ["non-string nested tag", { data: 1, meta: { a: 42 } }],
      ["missing nested tag", { data: 1, meta: { a: null } }],
      ["nested object instead of tag", { data: 1, meta: { a: {} } }],
      ["malformed v/values object", { data: 1, meta: { v: 1, values: "number" } }],
      ["malformed v-only object", { data: 1, meta: { v: 1 } }],
      [
        "malformed v/values object with extra field",
        { data: 1, meta: { v: 1, values: "number", extra: true } },
      ],
      ["extra envelope field", { data: 1, extra: true }],
    ];
    for (const [label, input] of cases) {
      const error = expectCodecError(() => webCodecDecode(input), label);
      assertCodecError(error, { code: "InvalidResult", hasCause: true });
    }
    const badPath = expectCodecError(
      () => webCodecDecode({ data: 1, meta: { "a\\x": "undefined" } }),
      "invalid meta path",
    );
    assertCodecError(badPath, {
      code: "InvalidMetaPath",
      path: "a\\x",
      hasCause: true,
    });
  });

  test("decode rejects unknown tags via CustomTypeNotFound", () => {
    for (const tag of ["map", "set", "error", "bogus", "temporal"]) {
      const error = expectCodecError(() => webCodecDecode({ data: null, meta: tag }), tag);
      assertCodecError(error, {
        code: "CustomTypeNotFound",
        tag,
        messageIncludes: `custom type "${tag}" not found`,
        hasCause: true,
      });
    }
    const nested = expectCodecError(
      () => webCodecDecode({ data: { x: 1 }, meta: { x: "bogus" } }),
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
        ["bigint non-string", "bigint", 123],
        ["bigint object payload", "bigint", { negative: false, digits: "1" }],
        ["bigint missing suffix", "bigint", "123"],
        ["bigint leading zero", "bigint", "01n"],
        ["bigint signed positive", "bigint", "+1n"],
        ["bigint negative zero", "bigint", "-0n"],
        ["bigint empty", "bigint", ""],
        ["bigint uppercase suffix", "bigint", "1N"],
        ["bigint whitespace", "bigint", "1n "],
        ["url non-string", "url", 42],
        ["url invalid", "url", "not a url"],
        ["url missing trailing slash", "url", "https://example.com"],
        ["url uppercase scheme and host", "url", "HTTPS://EXAMPLE.COM/"],
        ["url unencoded space", "url", "https://example.com/a b"],
        ["url dot segments", "url", "https://example.com/a/../b"],
        ["regexp non-string", "regexp", 42],
        ["regexp object payload", "regexp", { source: "a", flags: "" }],
        ["regexp missing closing slash", "regexp", "/a"],
        ["regexp missing opening slash", "regexp", "a/"],
        ["regexp empty string", "regexp", ""],
        ["regexp bad pattern", "regexp", "/(/"],
        ["regexp bad flags", "regexp", "/a/gg"],
        ["regexp unknown flag", "regexp", "/a/z"],
        ["regexp non-canonical flag order", "regexp", "/a/ig"],
        ["regexp non-canonical empty source", "regexp", "//"],
        ["regexp non-canonical unescaped slash", "regexp", "/a/b/"],
        ["number unknown token", "number", "42"],
        ["number legacy -0 token", "number", "-0"],
        ["number numeric", "number", 42],
        ["number null", "number", null],
        [
          "temporal.plainDate object payload",
          "temporal.plainDate",
          { kind: "PlainDate", value: "2024-01-15" },
        ],
        ["temporal.plainDate non-string", "temporal.plainDate", 42],
        ["temporal.plainDate invalid value", "temporal.plainDate", "not-a-date"],
        ["temporal.plainDate invalid calendar", "temporal.plainDate", "2024-02-30"],
        ["temporal.instant invalid value", "temporal.instant", "2024-01-15"],
        ["temporal.zonedDateTime invalid value", "temporal.zonedDateTime", "2024-01-15T12:00:00Z"],
        ["temporal.plainDateTime invalid value", "temporal.plainDateTime", "2024-01-15"],
        ["temporal.plainTime invalid value", "temporal.plainTime", "2024-01-15"],
        ["temporal.plainYearMonth invalid value", "temporal.plainYearMonth", "2024-01-15"],
        ["temporal.plainMonthDay invalid value", "temporal.plainMonthDay", "2024-01-15"],
        ["temporal.duration invalid value", "temporal.duration", "P"],
        ["undefined non-null", "undefined", false],
        ["undefined number", "undefined", 0],
      ];
      for (const [label, tag, payload] of badPayloads) {
        const error = expectCodecError(
          () => webCodecDecode({ data: payload, meta: tag }, options),
          label,
        );
        assertCodecError(error, {
          code: "InvalidCustomTypeValue",
          tag,
          hasCause:
            label === "temporal.plainDate invalid value" ||
            label === "temporal.plainDate invalid calendar",
        });
      }
      assertEquals(
        (
          webCodecDecode(
            {
              data: "2024-01-15",
              meta: "temporal.plainDate",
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
      () => webCodecDecode({ data: 1, meta: { unreachable: "bogus" } }),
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
    assertEquals(webCodecEncode({ a: { b: 1 } }, options), { data: { a: { b: 1 } } });

    const decodeError = expectCodecError(
      () => webCodecDecode({ data: { a: { b: { c: 1 } } } }, options),
      "maxDepth decode",
    );
    assertCodecError(decodeError, { code: "MaxDepthExceeded" });
    assertStringIncludes(CodecErreur.get(decodeError)?.path ?? "", "$.data.a.b");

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
    assertEquals(webCodecEncode([1, 2], options), { data: [1, 2] });

    const decodeError = expectCodecError(
      () => webCodecDecode({ data: [1, 2, 3, 4] }, options),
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
      data: { a: { b: 1 } },
    });
  });
});
