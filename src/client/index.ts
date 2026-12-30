export { TransportError } from "../internal/transport-errors.ts";
export type { TTransportErrorInit } from "../internal/transport-errors.ts";
export type { TGPDiscoveryOptions, TGPExecOptions } from "./types.ts";
export { fetchDiscovery, getDiscovery, parseDiscovery } from "./discovery.ts";
export { execMutation, execQuery, execStream } from "./operations.ts";
export { ARGS, PATH, RESULT, query, queryToObject } from "./query.ts";
export type {
  TQuery,
  TQueryDef,
  TQueryOf,
  TQueryRequest,
  TTypesBase,
  TVariables,
} from "./query.ts";
