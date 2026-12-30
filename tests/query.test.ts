import { describe, test } from "vite-plus/test";
import {
  ARGS,
  PATH,
  RESULT,
  query,
  queryToObject,
  type TQuery,
  type TQueryDef,
  type TQueryOf,
  type TQueryRequest,
  type TVariables,
} from "typed-graph-protocol/client";
import { assertEquals, assertThrows } from "./utils/assert.ts";

interface Schema {
  Graph: {
    todos: (limit?: number) => string[];
    nested: {
      detail: (id: string, verbose?: boolean) => string;
    };
  };
}

describe("client query builder", () => {
  test("symbols have stable descriptions and distinct identities", () => {
    assertEquals(PATH.description, "PATH");
    assertEquals(ARGS.description, "ARGS");
    assertEquals(RESULT.description, "RESULT");
    assertEquals(new Set([PATH, ARGS, RESULT]).size, 3);
  });

  test("builds nested paths and records positional arguments", () => {
    const client: TQueryOf<Schema> = query<Schema>();
    const todos = client.Graph.todos(10);
    const detail = client.Graph.nested.detail("abc", true);

    const todosRequest: TQueryRequest = queryToObject(todos);
    assertEquals(todosRequest, { path: ["Graph", "todos"], args: [10] });
    assertEquals(queryToObject(detail), {
      path: ["Graph", "nested", "detail"],
      args: ["abc", true],
    });
  });

  test("returns symbol-keyed query objects with path and args", () => {
    const client = query<Schema>();
    const queryObject = client.Graph.todos(5);
    const symbols = Object.getOwnPropertySymbols(queryObject);
    assertEquals(symbols, [PATH, ARGS]);
    assertEquals(queryObject[PATH], ["Graph", "todos"]);
    assertEquals(queryObject[ARGS], [5]);
    assertEquals(Object.hasOwn(queryObject, RESULT), false);
    const queryDef: TQueryDef = queryObject[PATH];
    const variables: TVariables = queryObject[ARGS];
    const typed: TQuery<string[]> = queryObject;
    assertEquals(queryDef, ["Graph", "todos"]);
    assertEquals(variables, [5]);
    assertEquals(typed[PATH], queryDef);
  });

  test("repeated calls and property traversals are independent", () => {
    const client = query<Schema>();
    const graph = client.Graph;
    const first = graph.todos(1);
    const second = graph.nested.detail("two");
    const third = graph.todos();
    const fourth = graph.todos(4);

    assertEquals(queryToObject(first), { path: ["Graph", "todos"], args: [1] });
    assertEquals(queryToObject(second), {
      path: ["Graph", "nested", "detail"],
      args: ["two"],
    });
    assertEquals(queryToObject(third), { path: ["Graph", "todos"], args: [] });
    assertEquals(queryToObject(fourth), { path: ["Graph", "todos"], args: [4] });
    assertEquals(first[PATH], ["Graph", "todos"]);
    assertEquals(fourth[ARGS], [4]);
  });

  test("throws on symbol property access", () => {
    const client = query<Schema>() as any;
    assertThrows(() => client[PATH], Error, "Invalid property access: Symbol(PATH)");
    assertThrows(() => client[Symbol("custom")], Error, "Invalid property access: Symbol(custom)");
  });
});
