// Client query builder proxy and types adapted from an MIT-licensed reference
// implementation (Copyright (c) 2026 Etienne Dldc). See THIRD_PARTY_NOTICES.md.

export const PATH = Symbol("PATH");
export const ARGS = Symbol("ARGS");
export const RESULT = Symbol("RESULT");

export type TTypesBase = Record<string, any>;

export type TQueryDef = string[];

export type TVariables = unknown[];

export interface TQuery<Result> {
  [PATH]: TQueryDef;
  [ARGS]: TVariables;
  [RESULT]: Result;
}

export interface TQueryRequest {
  path: TQueryDef;
  args: TVariables;
}

export type TQueryOf<T> = T extends (...args: infer A) => infer R
  ? (...args: A) => TQuery<R>
  : T extends Record<string, any>
    ? { [K in keyof T]: TQueryOf<T[K]> }
    : never;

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

export function queryToObject<R>(q: TQuery<R>): TQueryRequest {
  return { path: q[PATH], args: q[ARGS] };
}
