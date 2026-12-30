// Client query builder proxy and types adapted from an MIT-licensed reference
// implementation (Copyright (c) 2026 Etienne Dldc). See THIRD_PARTY_NOTICES.md.

/** Symbol key holding the endpoint path on a query descriptor. */
export const PATH = Symbol("PATH");
/** Symbol key holding positional arguments on a query descriptor. */
export const ARGS = Symbol("ARGS");
/** Symbol key carrying the phantom result type on a query descriptor. */
export const RESULT = Symbol("RESULT");

/** Shape constraint for schemas passed to `query`. */
export type TTypesBase = Record<string, any>;

/** Endpoint path segments. */
export type TQueryDef = string[];

/** Positional endpoint arguments. */
export type TVariables = unknown[];

/** Typed query descriptor carrying path, arguments and phantom result type. */
export interface TQuery<Result> {
  [PATH]: TQueryDef;
  [ARGS]: TVariables;
  [RESULT]: Result;
}

/** Plain path and positional arguments extracted from a query descriptor. */
export interface TQueryRequest {
  path: TQueryDef;
  args: TVariables;
}

/** Converts a schema interface into its query builder shape. */
export type TQueryOf<T> = T extends (...args: infer A) => infer R
  ? (...args: A) => TQuery<R>
  : T extends Record<string, any>
    ? { [K in keyof T]: TQueryOf<T[K]> }
    : never;

/** Create a typed query builder from a schema interface. */
export function query<Types extends TTypesBase>(): TQueryOf<Types> {
  return proxy([], []) as any;
}

function proxy(path: string[], args: TVariables): any {
  return new Proxy(() => {}, {
    get(_, prop) {
      if (typeof prop !== "string") {
        throw new Error(`Invalid property access: ${String(prop)}`);
      }
      return proxy([...path, prop], args);
    },
    apply(_target, _thisArg, parameters) {
      return { [PATH]: path, [ARGS]: parameters };
    },
  });
}

/** Extract the path and arguments from a query descriptor. */
export function queryToObject<R>(q: TQuery<R>): TQueryRequest {
  return { path: q[PATH], args: q[ARGS] };
}
