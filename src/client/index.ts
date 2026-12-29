export { TransportError } from "../internal/transport-errors.ts";
export type { TTransportErrorInit } from "../internal/transport-errors.ts";
export type { TGPDiscoveryOptions, TGPExecOptions } from "./types.ts";
export { fetchDiscovery, getDiscovery, parseDiscovery } from "./discovery.ts";
export { execMutation, execQuery, execStream } from "./operations.ts";
