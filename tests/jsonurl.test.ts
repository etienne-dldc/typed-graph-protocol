import { test } from "vite-plus/test";
import { assertEquals, assertThrows } from "./utils/assert.ts";
import {
  decodePath,
  encodePath,
  buildEndpointUrl,
  JSONURL_LIMITS,
  parseJsonURL,
  stringifyJsonURL,
  tryBuildGetUrl,
  DEFAULT_MAX_URL_LENGTH,
} from "typed-graph-protocol/url";

function roundTrip(value: unknown): unknown {
  const encoded = stringifyJsonURL(value);
  assertEquals(typeof encoded, "string");
  return parseJsonURL(encoded!);
}

test("jsonurl: primitives and empty composites", () => {
  assertEquals(stringifyJsonURL(null), "null");
  assertEquals(stringifyJsonURL(true), "true");
  assertEquals(stringifyJsonURL(false), "false");
  assertEquals(stringifyJsonURL(0), "0");
  assertEquals(stringifyJsonURL(123), "123");
  assertEquals(stringifyJsonURL(-123), "-123");
  assertEquals(stringifyJsonURL(undefined), undefined);

  assertEquals(stringifyJsonURL([]), "()");
  assertEquals(stringifyJsonURL({}), "(:)");
  assertEquals(stringifyJsonURL([[], {}]), "((),(:))");
  assertEquals(stringifyJsonURL({ a: {}, b: [] }), "(a:(:),b:())");

  for (const value of [null, true, false, 0, 1, -1, 1.5, -1.5, 123, -123, 1e21, 1.5e-7]) {
    assertEquals(roundTrip(value), value);
  }
});

test("jsonurl: ordinary negative numbers parse as numbers, negative-looking strings stay strings", () => {
  assertEquals(stringifyJsonURL([-1, -1.5, -123, -1e3]), "(-1,-1.5,-123,-1000)");
  const numbers = parseJsonURL("(-1,-1.5,-123,-1e3)");
  assertEquals(numbers, [-1, -1.5, -123, -1000]);
  for (const value of numbers) {
    assertEquals(typeof value, "number");
  }
  assertEquals(Object.is(parseJsonURL("-0"), -0), true);

  const negativeStrings = ["-0", "-1", "-1.5", "-123", "-1e3"];
  assertEquals(stringifyJsonURL(negativeStrings), "(!-0,!-1,!-1.5,!-123,!-1e3)");
  const parsed = parseJsonURL("(!-0,!-1,!-1.5,!-123,!-1e3)");
  assertEquals(parsed, negativeStrings);
  for (const value of parsed) {
    assertEquals(typeof value, "string");
  }
  assertEquals(parseJsonURL("!-1"), "-1");
  assertEquals(parseJsonURL("(!-0)"), ["-0"]);
  assertEquals(parseJsonURL("(!-1.5)"), ["-1.5"]);
  assertEquals(parseJsonURL("(!!-1)"), ["!-1"]);

  assertEquals(stringifyJsonURL("0"), "!0");
  assertEquals(parseJsonURL("!0"), "0");
  assertEquals(parseJsonURL("0"), 0);
  assertEquals(parseJsonURL("!1"), "1");
  assertEquals(parseJsonURL("1"), 1);
});

test("jsonurl: boolean/null-like and plus/exponent strings", () => {
  const encodedCases: Array<[string, string]> = [
    ["true", "!true"],
    ["false", "!false"],
    ["null", "!null"],
    ["1e+3", "1e!+3"],
    ["-1e+3", "-1e!+3"],
    ["1e 3", "!1e+3"],
    ["-1e 3", "!-1e+3"],
    ["1.0e+3", "1.0e!+3"],
    ["-1.0e+3", "-1.0e!+3"],
  ];
  for (const [value, encoded] of encodedCases) {
    assertEquals(stringifyJsonURL(value), encoded);
    assertEquals(parseJsonURL(encoded), value);
  }
  for (const value of ["true", "false", "null", "0", "1", "01", "1e3", "-1e3"]) {
    assertEquals(roundTrip(value), value);
  }
});

test("jsonurl: all string edge cases round-trip", () => {
  const strings = [
    "",
    "!e",
    "!",
    "!!",
    "true",
    "false",
    "null",
    "0",
    "1",
    "-0",
    "-1",
    "-1.5",
    "-123",
    "-1e3",
    "1e3",
    "1e+3",
    "-1e+3",
    "1e 3",
    "-1e 3",
    "1.0e+3",
    "01",
    "a",
    "a b",
    "a+b",
    " ",
    "+",
    "+ ",
    " +",
    "! ",
    " !",
    "! !",
    "!! ",
    "!+",
    "!+ ",
    "!!+",
    "a+b c",
    "a b+c",
    "a!b",
    "!e ",
    "e!",
    "(",
    ")",
    "()",
    "(a,b:c)",
    "!(",
    "!)",
    "!, ",
    "!",
    "!-",
    "!-0",
    "a(b),c:d!e",
    ",",
    ":",
    "!:",
    "!,",
    "%",
    "%20",
    "%2B",
    "%21",
    "%ZZ",
    'has "quotes" + spaces',
    "single 'quote'",
    "both \" and ' quotes",
    '{"a":1}',
    "é",
    "你好",
    "emoji 🚀",
    "tab\tnewline\ncarriage\r",
    "line~dash.dot_under",
    "slash/back\\slash",
    "amp&equals=question?at@dollar$star*semicolon;",
  ];
  const encoded = stringifyJsonURL(strings);
  assertEquals(typeof encoded, "string");
  assertEquals(parseJsonURL(encoded!), strings);
  for (const value of strings) {
    assertEquals(roundTrip(value), value, `round-trip failed for ${JSON.stringify(value)}`);
  }
});

test("jsonurl: exact AQF output for special strings and keys", () => {
  const encodedCases: Array<[unknown, string]> = [
    ["", "!e"],
    ["!", "!!"],
    ["!e", "!!e"],
    ["! ", "!!+"],
    ["! !", "!!+!!"],
    ["!! ", "!!!!+"],
    ["!+", "!!!+"],
    [" ", "+"],
    ["+", "!+"],
    ["a b", "a+b"],
    ["a+b", "a!+b"],
    ["a(b)", "a!(b!)"],
    ["a,b", "a!,b"],
    ["a:b", "a!:b"],
    ["a!b", "a!!b"],
    ["a%b", "a%25b"],
    ["a'b", "a'b"],
    ['a"b', "a%22b"],
    ["a;b", "a;b"],
    ["a/b", "a%2Fb"],
    ["é", "%C3%A9"],
    ["你好", "%E4%BD%A0%E5%A5%BD"],
    [{ a: 1, b: "x" }, "(a:1,b:x)"],
    [{ "": 1 }, "(!e:1)"],
    [{ true: "false" }, "(true:!false)"],
    [{ "-1": "x" }, "(-1:x)"],
    [{ "1e+3": "x" }, "(1e!+3:x)"],
    [{ "1e 3": "x" }, "(!1e+3:x)"],
    [{ "!": "," }, "(!!:!,)"],
    [{ "(": ")" }, "(!(:!))"],
    [{ "a b": "x y" }, "(a+b:x+y)"],
    [["foo", 123], "(foo,123)"],
  ];
  for (const [value, encoded] of encodedCases) {
    assertEquals(stringifyJsonURL(value), encoded);
    assertEquals(parseJsonURL(encoded), value);
  }
});

test("jsonurl: object keys round-trip including special and edge-case keys", () => {
  const keys = [
    "",
    "true",
    "false",
    "null",
    "0",
    "1",
    "-0",
    "-1",
    "-1.5",
    "-1e3",
    "1e+3",
    "1e 3",
    "!",
    "! ",
    "!(",
    ")",
    ",",
    ":",
    "+",
    "a b",
    "a+b",
    "a'b",
    'a"b',
    "a%b",
    "?",
    "é",
    "你好",
  ];
  const object: Record<string, string> = {};
  let index = 0;
  for (const key of keys) {
    object[key] = `value-${index++}`;
  }
  assertEquals(roundTrip(object), object);
  for (const key of keys) {
    assertEquals(roundTrip({ [key]: key }), { [key]: key });
  }
});

test("jsonurl: nested arrays and objects round-trip", () => {
  const value = {
    list: [1, 2.5, -3, "foo", "bar baz", "qux+quux", true, false, null, "", "!e"],
    nested: [[], {}, [[1], [2, [3]]], { a: [], b: {}, c: { d: [null, "x y", "! "] } }],
    "-1": "negative-looking key",
    "1e+3": "plus key",
    "1e 3": "space exponent key",
    "": "empty key",
    "!": "bang key",
  };
  const encoded = stringifyJsonURL(value);
  assertEquals(typeof encoded, "string");
  assertEquals(parseJsonURL(encoded!), value);
});

test("jsonurl: leading '?' is accepted by parseJsonURL", () => {
  const values: unknown[] = [["-1", "-1.5"], { a: "a b", b: "x+y" }, "! ", "?mark", 123, null];
  for (const value of values) {
    const encoded = stringifyJsonURL(value);
    assertEquals(typeof encoded, "string");
    assertEquals(parseJsonURL(encoded!), value);
    assertEquals(parseJsonURL("?" + encoded!), value);
  }
  assertEquals(parseJsonURL("?a+b"), "a b");
  assertEquals(parseJsonURL("?(!-1)"), ["-1"]);
  assertEquals(parseJsonURL("?(:)"), {});
});

test("jsonurl: percent-decoding and AQF escapes are parsed", () => {
  assertEquals(parseJsonURL("%61%20%62"), "a b");
  assertEquals(parseJsonURL("%C3%A9"), "é");
  assertEquals(parseJsonURL("a%2Bb"), "a+b");
  assertEquals(parseJsonURL("a%25b"), "a%b");
  assertEquals(parseJsonURL("%22quoted%22"), '"quoted"');
  assertEquals(parseJsonURL("%27single%27"), "'single'");
  assertEquals(parseJsonURL("a%3Fb"), "a?b");
  assertEquals(parseJsonURL("a%26b"), "a&b");
  assertEquals(parseJsonURL("a%3Db"), "a=b");
  assertEquals(parseJsonURL("a%20b"), "a b");
  assertEquals(parseJsonURL("%21%21"), "!");

  assertEquals(parseJsonURL("(a%3A1)"), { a: 1 });
  assertEquals(parseJsonURL("(1%2C2)"), [1, 2]);
  assertEquals(parseJsonURL("a+b"), "a b");
  assertEquals(parseJsonURL("a!+b"), "a+b");
  assertEquals(parseJsonURL("!!+"), "! ");
  assertEquals(parseJsonURL("!!!!+"), "!! ");
  assertEquals(parseJsonURL("!!!+"), "!+");
  assertEquals(parseJsonURL("!e"), "");
  assertEquals(parseJsonURL("!!"), "!");
  assertEquals(parseJsonURL("!("), "(");
  assertEquals(parseJsonURL("!)"), ")");
  assertEquals(parseJsonURL("!,"), ",");
  assertEquals(parseJsonURL("!:"), ":");
  assertEquals(parseJsonURL("!-"), "-");
  assertEquals(parseJsonURL("(!e)"), [""]);
  assertEquals(parseJsonURL("(a:!e)"), { a: "" });
});

test("jsonurl: stringify matches AQF output expectations for objects and literals", () => {
  assertEquals(stringifyJsonURL(["foo", 123]), "(foo,123)");
  assertEquals(stringifyJsonURL({ wrapped: ["foo", 123] }), "(wrapped:(foo,123))");
  assertEquals(stringifyJsonURL('has "quotes" + spaces'), "has+%22quotes%22+!++spaces");
});

test("jsonurl: malformed input throws SyntaxError", () => {
  const malformed = [
    "",
    "?",
    "(",
    "(:",
    "(1",
    "(1,",
    "(a:)",
    "(a:1",
    "(a:1,)",
    "(1,)",
    "(,)",
    "(::)",
    "a b",
    "!x",
    "!",
    "%",
    "%ZZ",
    "1,2",
    "(1))",
    ")b",
  ];
  for (const input of malformed) {
    assertThrows(
      () => parseJsonURL(input),
      SyntaxError,
      undefined,
      `expected SyntaxError for ${JSON.stringify(input)}`,
    );
  }
});

test("jsonurl: depth, length and value guards", () => {
  const tooDeep = "(".repeat(200) + ")".repeat(200);
  assertThrows(() => parseJsonURL(tooDeep), Error, "MaxParseDepth");

  assertThrows(() => parseJsonURL("a".repeat((1 << 15) + 1)), Error, "MaxParseChars");

  const tooManyValues = "(" + Array.from({ length: 5000 }, () => "0").join(",") + ")";
  assertThrows(() => parseJsonURL(tooManyValues), Error, "MaxParseValues");

  const cyclicArray: unknown[] = [];
  cyclicArray.push(cyclicArray);
  assertEquals(stringifyJsonURL(cyclicArray), undefined);
  const cyclicObject: Record<string, unknown> = {};
  cyclicObject.self = cyclicObject;
  assertEquals(stringifyJsonURL(cyclicObject), undefined);

  let tooDeepToEncode: unknown = 0;
  for (let index = 0; index < 600; index++) {
    tooDeepToEncode = [tooDeepToEncode];
  }
  assertEquals(stringifyJsonURL(tooDeepToEncode), undefined);

  let nested: unknown = "leaf";
  for (let index = 0; index < 100; index++) {
    nested = [nested];
  }
  assertEquals(roundTrip(nested), nested);
});

test("jsonurl: encoding accepts only strict JSON", () => {
  class Point {
    constructor(public x: number) {}
  }
  const sparse = [1];
  sparse[2] = 3;
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  const symbolKeyed: Record<PropertyKey, unknown> = { a: 1 };
  symbolKeyed[Symbol("hidden")] = 2;
  const nonEnumerable: Record<string, unknown> = { a: 1 };
  Object.defineProperty(nonEnumerable, "hidden", { value: 2, enumerable: false });
  const invalid: [string, unknown][] = [
    ["undefined", undefined],
    ["function", () => 1],
    ["symbol", Symbol("s")],
    ["bigint", 1n],
    ["NaN", NaN],
    ["Infinity", Infinity],
    ["-Infinity", -Infinity],
    ["-0", -0],
    ["Date", new Date("2024-01-15T00:00:00.000Z")],
    ["Map", new Map([["a", 1]])],
    ["Set", new Set([1])],
    ["class instance", new Point(1)],
    ["sparse array", sparse],
    ["array undefined", [undefined]],
    ["object undefined", { a: undefined }],
    ["nested undefined", { a: [undefined] }],
    ["cycle", cyclic],
    ["object symbol key", symbolKeyed],
    ["object non-enumerable property", nonEnumerable],
    ["nested object symbol key", { nested: symbolKeyed }],
    ["nested object non-enumerable property", { nested: nonEnumerable }],
  ];
  for (const [label, value] of invalid) {
    assertEquals(stringifyJsonURL(value), undefined, `expected fallback for ${label}`);
  }
});

test("jsonurl: does not patch built-in prototypes", () => {
  assertEquals("toJsonURLText" in Array.prototype, false);
  assertEquals("toJsonURLText" in Object.prototype, false);
  assertEquals("toJsonURLText" in String.prototype, false);
  assertEquals("toJsonURLText" in Number.prototype, false);
  assertEquals("toJsonURLText" in Boolean.prototype, false);
});

test("url: JSONURL limits and custom limits are enforced", () => {
  assertEquals(JSONURL_LIMITS, { maxChars: 1 << 15, maxValues: 1 << 12, maxDepth: 128 });
  assertThrows(
    () => parseJsonURL("(1)", { maxChars: 2, maxValues: 10, maxDepth: 10 }),
    Error,
    "MaxParseChars",
  );
  assertThrows(
    () => parseJsonURL("(1,2,3)", { maxChars: 100, maxValues: 1, maxDepth: 10 }),
    Error,
    "MaxParseValues",
  );
  assertThrows(
    () => parseJsonURL("((1))", { maxChars: 100, maxValues: 10, maxDepth: 1 }),
    Error,
    "MaxParseDepth",
  );
});

test("url: path encode/decode and buildEndpointUrl", () => {
  assertEquals(encodePath(["Graph", "todos", "hello world"]), "Graph.todos.hello%20world");
  assertEquals(decodePath("Graph.todos.hello%20world"), ["Graph", "todos", "hello world"]);
  assertEquals(decodePath("a%2Eb"), ["a.b"]);
  assertEquals(encodePath([]), "");

  assertEquals(
    buildEndpointUrl("https://api.example.com/api", ["Graph", "todos", "list"]).toString(),
    "https://api.example.com/api/Graph.todos.list",
  );
  assertEquals(
    buildEndpointUrl("https://api.example.com/api/", ["Graph", "aQuery"]).toString(),
    "https://api.example.com/api/Graph.aQuery",
  );
  assertEquals(
    buildEndpointUrl("https://api.example.com", ["Graph", "hello world"]).toString(),
    "https://api.example.com/Graph.hello%20world",
  );
});

test("url: tryBuildGetUrl strict JSON eligibility, length limit and fallback", () => {
  assertEquals(DEFAULT_MAX_URL_LENGTH, 2000);
  const base = "https://api.example.com/api";
  const success = tryBuildGetUrl(base, ["Graph", "aQuery"], { json: ["foo", 123] });
  assertEquals(success instanceof URL, true);
  assertEquals(
    success!.toString(),
    `${base}/Graph.aQuery?${stringifyJsonURL({ json: ["foo", 123] })}`,
  );

  const withProtoKey = JSON.parse('{"__proto__":1}');
  const protoSuccess = tryBuildGetUrl(base, ["Graph", "aQuery"], [withProtoKey]);
  assertEquals(protoSuccess instanceof URL, true);
  const parsedProto = parseJsonURL(protoSuccess!.search) as any[];
  assertEquals(Object.hasOwn(parsedProto[0], "__proto__"), true);
  assertEquals(parsedProto[0].__proto__, 1);

  for (const value of [
    undefined,
    -0,
    NaN,
    Infinity,
    1n,
    () => 1,
    new Date("2024-01-15T00:00:00.000Z"),
    [undefined],
    { a: undefined },
  ]) {
    assertEquals(tryBuildGetUrl(base, ["Graph", "aQuery"], value), undefined);
  }
  assertEquals(
    tryBuildGetUrl(base, ["Graph", "aQuery"], { a: 1 }, { maxUrlLength: 10 }),
    undefined,
  );
});
