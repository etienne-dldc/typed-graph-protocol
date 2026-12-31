import { stripTypeScriptTypes } from "node:module";
import { describe, test } from "vite-plus/test";
import fixture from "./fixtures/discovery-v1.json";
import { parseDiscovery } from "typed-graph-protocol/client";
import type {
  ApiArgument,
  ApiEndpoint,
  ApiNamespace,
  ApiTree,
  ApiType,
} from "typed-graph-protocol";
import { serializeApiTree } from "typed-graph-protocol/schema";
import { assertEquals, assertStringIncludes, assertThrows } from "./utils/assert.ts";

const primitive = (type: "string" | "number" | "boolean"): ApiType => ({
  kind: "primitive",
  type,
});

function endpoint(
  overrides: Partial<ApiEndpoint> & Pick<ApiEndpoint, "name" | "type" | "returns">,
): ApiEndpoint {
  return {
    kind: "endpoint",
    arguments: [],
    ...overrides,
  };
}

function namespace(
  name: string,
  children: ApiNamespace["children"],
  comment?: string,
): ApiNamespace {
  return comment === undefined
    ? { kind: "namespace", name, children }
    : { kind: "namespace", name, comment, children };
}

function assertValidTypeScript(source: string): void {
  if (source.length > 0) {
    stripTypeScriptTypes(source);
  }
}

describe("serializeApiTree", () => {
  test("serializes the discovery fixture exactly", () => {
    const api = parseDiscovery(fixture).api;
    const output = serializeApiTree(api);
    assertEquals(
      output,
      `/** @entry */
export interface Graph {
  /** @endpoint query */
  hello: (name: string) => string;
  /** @endpoint mutation */
  setName: () => boolean;
  /** @endpoint stream */
  ticks: () => number;
}
`,
    );
    assertEquals(output.includes("import "), false);
    assertValidTypeScript(output);
  });

  test("serializes all ApiType variants and declaration shapes", () => {
    const literalString = 'say "hi"\\';
    const api: ApiTree = {
      entries: [],
      types: [
        {
          name: "Literals",
          kind: "alias",
          type: {
            kind: "union",
            types: [
              { kind: "literal", value: literalString },
              { kind: "literal", value: 42 },
              { kind: "literal", value: -1.5 },
              { kind: "literal", value: true },
              { kind: "literal", value: false },
              { kind: "literal", value: null },
            ],
          },
        },
        {
          name: "Arrays",
          kind: "alias",
          type: {
            kind: "array",
            items: {
              kind: "union",
              types: [primitive("string"), primitive("number")],
            },
          },
        },
        {
          name: "NullableArray",
          kind: "alias",
          type: {
            kind: "array",
            items: { kind: "nullable", type: primitive("string") },
          },
        },
        {
          name: "NullableFunction",
          kind: "alias",
          type: {
            kind: "nullable",
            type: {
              kind: "function",
              arguments: [],
              returns: primitive("string"),
            },
          },
        },
        {
          name: "FunctionArray",
          kind: "alias",
          type: {
            kind: "array",
            items: {
              kind: "function",
              arguments: [{ name: "value", type: primitive("string"), optional: true }],
              returns: primitive("boolean"),
            },
          },
        },
        {
          name: "NestedArrays",
          kind: "alias",
          type: {
            kind: "array",
            items: { kind: "array", items: primitive("string") },
          },
        },
        {
          name: "NullableUnion",
          kind: "alias",
          type: {
            kind: "nullable",
            type: {
              kind: "union",
              types: [primitive("string"), primitive("number")],
            },
          },
        },
        {
          name: "Refs",
          kind: "alias",
          parameters: ["T"],
          type: {
            kind: "union",
            types: [
              { kind: "ref", name: "Node" },
              { kind: "ref", name: "Box", params: [{ kind: "ref", name: "T" }] },
              { kind: "builtin", name: "Date" },
              { kind: "builtin", name: "Temporal.Instant" },
              {
                kind: "builtin",
                name: "Map",
                params: [primitive("string"), primitive("number")],
              },
            ],
          },
        },
        {
          name: "Container",
          kind: "interface",
          parameters: ["T"],
          comment: "Container docs",
          properties: [
            {
              name: "id",
              type: primitive("string"),
              optional: false,
              comment: "Unique id",
            },
            { name: "payload", type: { kind: "ref", name: "T" }, optional: true },
            {
              name: "callback",
              type: {
                kind: "function",
                arguments: [
                  {
                    name: "value",
                    type: { kind: "ref", name: "T" },
                    optional: false,
                    comment: "Value",
                  },
                ],
                returns: primitive("boolean"),
              },
              optional: false,
            },
            {
              name: "meta-data",
              type: {
                kind: "object",
                properties: [
                  {
                    name: "tags",
                    type: { kind: "array", items: primitive("string") },
                    optional: false,
                  },
                  {
                    name: "empty",
                    type: { kind: "object", properties: [] },
                    optional: true,
                  },
                ],
              },
              optional: false,
            },
          ],
        },
      ],
    };

    const output = serializeApiTree(api);
    assertEquals(
      output,
      String.raw`export type Literals = "say \"hi\"\\" | 42 | -1.5 | true | false | null;

export type Arrays = (string | number)[];

export type NullableArray = (string | null)[];

export type NullableFunction = (() => string) | null;

export type FunctionArray = ((value?: string) => boolean)[];

export type NestedArrays = string[][];

export type NullableUnion = string | number | null;

export type Refs<T> = Node | Box<T> | Date | Temporal.Instant | Map<string, number>;

/** Container docs */
export interface Container<T> {
  /** Unique id */
  id: string;
  payload?: T;
  callback: (
    /** Value */
    value: T
  ) => boolean;
  "meta-data": {
    tags: string[];
    empty?: {};
  };
}
`,
    );
    assertEquals(output.includes("import "), false);
    assertValidTypeScript(output);
  });

  test("serializes nested namespaces, comments and quoted property keys", () => {
    const api: ApiTree = {
      entries: [
        namespace(
          "Admin",
          [
            namespace(
              "user-profiles",
              [
                endpoint({
                  name: "list-all",
                  type: "query",
                  comment: "List profiles.",
                  returns: {
                    kind: "array",
                    items: { kind: "ref", name: "Profile" },
                  },
                }),
              ],
              "Profiles",
            ),
            namespace("empty", []),
          ],
          "Admin API",
        ),
      ],
      types: [{ name: "Profile", kind: "interface", properties: [] }],
    };

    const output = serializeApiTree(api);
    assertEquals(
      output,
      `/**
 * Admin API
 * @entry
 */
export interface Admin {
  /** Profiles */
  "user-profiles": {
    /**
     * List profiles.
     * @endpoint query
     */
    "list-all": () => Profile[];
  };
  empty: {};
}

export interface Profile {}
`,
    );
    assertValidTypeScript(output);
  });

  test("emits endpoint JSDoc tags for query, mutation and stream kinds", () => {
    const api: ApiTree = {
      entries: [
        namespace("Ops", [
          endpoint({
            name: "queryOne",
            type: "query",
            comment: "Query one",
            returns: primitive("string"),
          }),
          endpoint({
            name: "mutateOne",
            type: "mutation",
            returns: primitive("boolean"),
          }),
          endpoint({
            name: "streamOne",
            type: "stream",
            returns: primitive("number"),
          }),
        ]),
      ],
      types: [],
    };

    const output = serializeApiTree(api);
    assertStringIncludes(output, "@endpoint query");
    assertStringIncludes(output, "@endpoint mutation");
    assertStringIncludes(output, "@endpoint stream");
    assertStringIncludes(output, "queryOne: () => string;");
    assertStringIncludes(output, "mutateOne: () => boolean;");
    assertStringIncludes(output, "streamOne: () => number;");
    assertEquals(
      output,
      `/** @entry */
export interface Ops {
  /**
   * Query one
   * @endpoint query
   */
  queryOne: () => string;
  /** @endpoint mutation */
  mutateOne: () => boolean;
  /** @endpoint stream */
  streamOne: () => number;
}
`,
    );
    assertEquals(output.includes("import "), false);
    assertValidTypeScript(output);
  });

  test("emits entry JSDoc for empty, commented, multiline and blank comments only on entries", () => {
    const api: ApiTree = {
      entries: [
        namespace("Empty", []),
        namespace("Commented", [], "Entry docs"),
        namespace("BlankComment", [], ""),
        namespace("Multiline", [], "First line\n\nSecond line"),
      ],
      types: [
        {
          name: "NamedInterface",
          kind: "interface",
          comment: "Named docs",
          properties: [],
        },
        {
          name: "NamedAlias",
          kind: "alias",
          type: primitive("string"),
        },
      ],
    };

    const output = serializeApiTree(api);
    assertEquals(
      output,
      `/** @entry */
export interface Empty {}

/**
 * Entry docs
 * @entry
 */
export interface Commented {}

/** @entry */
export interface BlankComment {}

/**
 * First line
 *
 * Second line
 * @entry
 */
export interface Multiline {}

/** Named docs */
export interface NamedInterface {}

export type NamedAlias = string;
`,
    );
    assertEquals((output.match(/@entry/g) ?? []).length, 4);
    assertValidTypeScript(output);
  });

  test("serializes empty trees to an empty string", () => {
    assertEquals(serializeApiTree({ entries: [], types: [] }), "");
  });

  test("skips duplicate type declarations matching entry names", () => {
    const api: ApiTree = {
      entries: [
        namespace("Graph", [
          endpoint({
            name: "hello",
            type: "query",
            returns: primitive("string"),
          }),
        ]),
      ],
      types: [
        {
          name: "Graph",
          kind: "interface",
          comment: "duplicate entry declaration",
          properties: [],
        },
        {
          name: "Other",
          kind: "alias",
          type: primitive("number"),
        },
      ],
    };

    const output = serializeApiTree(api);
    assertEquals(
      output,
      `/** @entry */
export interface Graph {
  /** @endpoint query */
  hello: () => string;
}

export type Other = number;
`,
    );
    assertEquals((output.match(/interface Graph/g) ?? []).length, 1);
    assertEquals(output.includes("duplicate entry declaration"), false);
    assertValidTypeScript(output);
  });

  test("escapes closing comment sequences and normalizes line comments", () => {
    const api: ApiTree = {
      entries: [
        namespace(
          "Escaped",
          [
            endpoint({
              name: "run",
              type: "query",
              comment: "Close */ early\nsecond */ line",
              returns: primitive("string"),
            }),
          ],
          "Entry */ comment",
        ),
      ],
      types: [
        {
          name: "Item",
          kind: "interface",
          comment: "Type */ comment",
          properties: [
            {
              name: "value",
              type: primitive("string"),
              optional: false,
              comment: "Property */ comment",
            },
          ],
        },
      ],
    };

    const output = serializeApiTree(api);
    assertStringIncludes(output, "*\\/ early");
    assertStringIncludes(output, "*\\/ line");
    assertStringIncludes(output, "Entry *\\/ comment");
    assertStringIncludes(output, "Type *\\/ comment");
    assertStringIncludes(output, "Property *\\/ comment");
    assertEquals(output.includes("Close */ early"), false);
    assertEquals(output.includes("second */ line"), false);
    assertValidTypeScript(output);
  });

  test("allows contextual keywords as declaration and parameter identifiers", () => {
    const api: ApiTree = {
      entries: [
        namespace("from", [
          endpoint({
            name: "run",
            type: "query",
            arguments: [
              { name: "string", type: primitive("string"), optional: false },
              { name: "number", type: primitive("number"), optional: true },
              { name: "type", type: primitive("boolean"), optional: false },
              { name: "of", type: primitive("string"), optional: false },
            ],
            returns: { kind: "ref", name: "of" },
          }),
        ]),
      ],
      types: [
        {
          name: "type",
          kind: "interface",
          parameters: ["from", "of"],
          properties: [
            { name: "string", type: { kind: "ref", name: "from" }, optional: false },
            { name: "number", type: { kind: "ref", name: "of" }, optional: true },
          ],
        },
        {
          name: "of",
          kind: "alias",
          parameters: ["type"],
          type: {
            kind: "function",
            arguments: [
              { name: "async", type: primitive("string"), optional: false },
              { name: "get", type: primitive("number"), optional: false },
              { name: "set", type: primitive("boolean"), optional: true },
            ],
            returns: { kind: "ref", name: "type" },
          },
        },
      ],
    };

    const output = serializeApiTree(api);
    assertStringIncludes(output, "export interface from {");
    assertStringIncludes(output, "export interface type<from, of> {");
    assertStringIncludes(output, "export type of<type> =");
    assertStringIncludes(
      output,
      "run: (string: string, number?: number, type: boolean, of: string) => of;",
    );
    assertValidTypeScript(output);
  });

  test("rejects invalid identifiers and malformed aliases with clear errors", () => {
    assertThrows(
      () => serializeApiTree({ entries: [namespace("Bad-Entry", [])], types: [] }),
      Error,
      'Invalid entry namespace name "Bad-Entry": expected a valid TypeScript identifier',
    );
    assertThrows(
      () => serializeApiTree({ entries: [namespace("class", [])], types: [] }),
      Error,
      'Invalid entry namespace name "class": expected a valid TypeScript identifier',
    );
    assertThrows(
      () =>
        serializeApiTree({
          entries: [],
          types: [
            {
              name: "Generic",
              kind: "alias",
              parameters: ["default"],
              type: primitive("string"),
            },
          ],
        }),
      Error,
      'Invalid type parameter name "default": expected a valid TypeScript identifier',
    );
    assertThrows(
      () =>
        serializeApiTree({
          entries: [namespace("Good", [])],
          types: [{ name: "Bad Type", kind: "interface", properties: [] }],
        }),
      Error,
      'Invalid type declaration name "Bad Type": expected a valid TypeScript identifier',
    );
    assertThrows(
      () =>
        serializeApiTree({
          entries: [],
          types: [
            {
              name: "Generic",
              kind: "alias",
              parameters: ["T-1"],
              type: primitive("string"),
            },
          ],
        }),
      Error,
      'Invalid type parameter name "T-1": expected a valid TypeScript identifier',
    );
    assertThrows(
      () =>
        serializeApiTree({
          entries: [
            namespace("Good", [
              endpoint({
                name: "run",
                type: "query",
                arguments: [
                  {
                    name: "bad-arg",
                    type: primitive("string"),
                    optional: false,
                  } satisfies ApiArgument,
                ],
                returns: primitive("string"),
              }),
            ]),
          ],
          types: [],
        }),
      Error,
      'Invalid parameter name "bad-arg": expected a valid TypeScript identifier',
    );
    assertThrows(
      () => serializeApiTree({ entries: [namespace("", [])], types: [] }),
      Error,
      'Invalid entry namespace name "": expected a valid TypeScript identifier',
    );
    assertThrows(
      () =>
        serializeApiTree({
          entries: [],
          types: [{ name: "MissingType", kind: "alias" }],
        }),
      Error,
      'Invalid type declaration "MissingType": alias requires a type',
    );
  });
});
