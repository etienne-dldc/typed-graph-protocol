import {
  fetchDiscovery,
  type ApiEndpointType,
  type ApiTree,
  type TStandardCodecName,
  type TStandardDiscovery,
} from "./discovery.ts";
import { jsonCodec } from "./codec/json.ts";
import { createWebCodec, webCodec, type TCodec } from "./codec/web.ts";
import { buildTransportHeaders, decodeJsonResponse } from "./internal/http.ts";
import { checkResponse, TransportError } from "./internal/transport-errors.ts";
import { readSse } from "./internal/sse.ts";
import type { TTemporalNamespace } from "./internal/temporal.ts";
import { buildEndpointUrl, DEFAULT_MAX_URL_LENGTH, tryBuildGetUrl } from "./url.ts";

export { TransportError };
export type { TTransportErrorInit } from "./internal/transport-errors.ts";

export interface TStandardClientOptions {
  temporal?: TTemporalNamespace;
  init?: RequestInit;
  maxDepth?: number;
  maxNodes?: number;
  /**
   * Codec used by direct calls when discovery is not loaded. Defaults to the
   * cached discovery codec when available, otherwise `jsonCodec`.
   */
  codec?: TStandardCodecName;
  /**
   * Use AQF GET calls for query endpoints when the round-trip self-check passes.
   * Defaults to `true`; set to `false` to force POST-only query calls.
   */
  urlEncoding?: boolean;
}

export type StandardClientOptions = TStandardClientOptions;

export interface TStandardClient {
  readonly baseUrl: string;
  getDiscovery(): Promise<TStandardDiscovery>;
  refreshDiscovery(): Promise<TStandardDiscovery>;
  exec<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): Promise<T>;
  query<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): Promise<T>;
  mutation<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): Promise<T>;
  stream<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): AsyncIterable<T>;
}

export type StandardClient = TStandardClient;

type TEndpointKindEntry = ApiEndpointType | "invalid";

interface TStandardClientState {
  discovery: TStandardDiscovery;
  codec: TCodec;
  endpointTypes: Map<string, TEndpointKindEntry>;
}

interface TDirectCodecResolution {
  readonly codec: TCodec;
  readonly discoveryState?: TStandardClientState;
}

function endpointPathKey(path: readonly string[]): string {
  return JSON.stringify(path);
}

function isEndpointType(value: unknown): value is ApiEndpointType {
  return value === "query" || value === "mutation" || value === "stream";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function apiEndpointTypes(api: ApiTree): Map<string, TEndpointKindEntry> {
  const types = new Map<string, TEndpointKindEntry>();
  const visit = (node: unknown): void => {
    if (!isRecord(node)) return;
    if (node.kind === "endpoint") {
      if (
        Array.isArray(node.path) &&
        node.path.every((segment): segment is string => typeof segment === "string")
      ) {
        types.set(endpointPathKey(node.path), isEndpointType(node.type) ? node.type : "invalid");
      }
      return;
    }
    if (node.kind === "namespace" && Array.isArray(node.children)) {
      for (const child of node.children) visit(child);
    }
  };
  for (const entry of api.entries) visit(entry);
  return types;
}

function resolveWebCodec(options: TStandardClientOptions): TCodec {
  if (
    options.temporal === undefined &&
    options.maxDepth === undefined &&
    options.maxNodes === undefined
  ) {
    return webCodec;
  }
  return createWebCodec({
    temporal: options.temporal,
    maxDepth: options.maxDepth,
    maxNodes: options.maxNodes,
  });
}

function resolveClientCodec(
  discovery: TStandardDiscovery,
  options: TStandardClientOptions,
): TCodec {
  if (discovery.codec === "web") {
    return resolveWebCodec(options);
  }
  return jsonCodec;
}

function resolveDirectCodec(
  options: TStandardClientOptions,
  cachedState: TStandardClientState | undefined,
): TDirectCodecResolution {
  if (options.codec === "web") {
    return { codec: resolveWebCodec(options) };
  }
  if (options.codec === "json") {
    return { codec: jsonCodec };
  }
  if (cachedState !== undefined) {
    return { codec: cachedState.codec, discoveryState: cachedState };
  }
  return { codec: jsonCodec };
}

function endpointLabel(path: readonly string[]): string {
  return path.length > 0 ? path.join(".") : "(root)";
}

function unknownEndpointError(path: readonly string[]): Error {
  return new Error(`Unknown endpoint "${endpointLabel(path)}" not found in discovery`);
}

function invalidEndpointTypeError(path: readonly string[]): Error {
  return new Error(
    `Invalid endpoint type for "${endpointLabel(path)}": expected "query", "mutation" or "stream"`,
  );
}

async function postEncodedJson<T>(
  url: URL,
  encodedArgs: unknown,
  init: RequestInit | undefined,
  codec: TCodec,
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    method: "POST",
    body: JSON.stringify(encodedArgs),
    headers: buildTransportHeaders(init, { "Content-Type": "application/json" }),
  });
  return decodeJsonResponse<T>(response, codec);
}

async function execQuery<T>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  init: RequestInit | undefined,
  codec: TCodec,
  urlEncoding: boolean,
): Promise<T> {
  const encodedArgs = codec.encode(args);
  if (!urlEncoding) {
    return postEncodedJson<T>(buildEndpointUrl(baseUrl, path), encodedArgs, init, codec);
  }
  const getUrl = tryBuildGetUrl(baseUrl, path, encodedArgs, {
    maxUrlLength: DEFAULT_MAX_URL_LENGTH,
  });
  if (getUrl) {
    const response = await fetch(getUrl, {
      ...init,
      method: "GET",
      headers: buildTransportHeaders(init, { "Content-Type": "application/json" }),
    });
    return decodeJsonResponse<T>(response, codec);
  }
  return postEncodedJson<T>(buildEndpointUrl(baseUrl, path), encodedArgs, init, codec);
}

async function execMutation<T>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  init: RequestInit | undefined,
  codec: TCodec,
): Promise<T> {
  const encodedArgs = codec.encode(args);
  return postEncodedJson<T>(buildEndpointUrl(baseUrl, path), encodedArgs, init, codec);
}

async function* execStream<T>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  init: RequestInit | undefined,
  codec: TCodec,
): AsyncIterable<T> {
  const encodedArgs = codec.encode(args);
  const response = await fetch(buildEndpointUrl(baseUrl, path), {
    ...init,
    method: "POST",
    body: JSON.stringify(encodedArgs),
    headers: buildTransportHeaders(init, {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    }),
  });
  await checkResponse(response, (value) => codec.decode(value));
  yield* readSse<T>(response, (value) => codec.decode(value));
}

function isClientHttpError(error: unknown): error is TransportError {
  return (
    error instanceof TransportError &&
    error.status !== undefined &&
    error.status >= 400 &&
    error.status < 500
  );
}

async function runWithDiscoveryRefetch<T>(
  stateUsed: TStandardClientState | undefined,
  run: () => Promise<T>,
  onClientError: (stateUsed: TStandardClientState) => Promise<void>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (stateUsed !== undefined && isClientHttpError(error)) {
      await onClientError(stateUsed);
    }
    throw error;
  }
}

async function* runStreamWithDiscoveryRefetch<T>(
  stateUsed: TStandardClientState | undefined,
  run: () => AsyncIterable<T>,
  onClientError: (stateUsed: TStandardClientState) => Promise<void>,
): AsyncIterable<T> {
  try {
    yield* run();
  } catch (error) {
    if (stateUsed !== undefined && isClientHttpError(error)) {
      await onClientError(stateUsed);
    }
    throw error;
  }
}

export function createStandardClient(
  baseUrl: string,
  options: TStandardClientOptions = {},
): TStandardClient {
  const urlEncoding = options.urlEncoding ?? true;
  let state: TStandardClientState | undefined;
  let pending: Promise<TStandardClientState> | undefined;

  function loadDiscovery(force: boolean): Promise<TStandardClientState> {
    if (pending) {
      return pending;
    }
    if (!force && state) {
      return Promise.resolve(state);
    }
    const request = fetchDiscovery(baseUrl, options.init).then((discovery) => {
      const next: TStandardClientState = {
        discovery,
        codec: resolveClientCodec(discovery, options),
        endpointTypes: apiEndpointTypes(discovery.api),
      };
      state = next;
      return next;
    });
    pending = request;
    const clear = () => {
      if (pending === request) {
        pending = undefined;
      }
    };
    void request.then(clear, clear);
    return request;
  }

  async function ensureState(): Promise<TStandardClientState> {
    return await loadDiscovery(false);
  }

  async function refetchDiscoveryAfterClientError(stateUsed: TStandardClientState): Promise<void> {
    if (state !== stateUsed) {
      return;
    }
    state = undefined;
    try {
      await loadDiscovery(true);
    } catch {
      // Keep the original endpoint error; the cache stays cleared for retry.
    }
  }

  function resolveDirectCall(): TDirectCodecResolution {
    return resolveDirectCodec(options, state);
  }

  return {
    baseUrl,
    async getDiscovery() {
      return (await loadDiscovery(false)).discovery;
    },
    async refreshDiscovery() {
      return (await loadDiscovery(true)).discovery;
    },
    async exec<T = unknown>(path: string[], args: unknown[] = [], init?: RequestInit): Promise<T> {
      const current = await ensureState();
      const key = endpointPathKey(path);
      if (!current.endpointTypes.has(key)) {
        throw unknownEndpointError(path);
      }
      const kind = current.endpointTypes.get(key);
      if (kind === "invalid" || kind === undefined) {
        throw invalidEndpointTypeError(path);
      }
      if (kind === "stream") {
        throw new Error(`Endpoint "${endpointLabel(path)}" is a stream; use stream() instead`);
      }
      if (kind === "mutation") {
        return await runWithDiscoveryRefetch(
          current,
          () => execMutation<T>(baseUrl, path, args, init, current.codec),
          refetchDiscoveryAfterClientError,
        );
      }
      return await runWithDiscoveryRefetch(
        current,
        () => execQuery<T>(baseUrl, path, args, init, current.codec, urlEncoding),
        refetchDiscoveryAfterClientError,
      );
    },
    async query<T = unknown>(path: string[], args: unknown[] = [], init?: RequestInit): Promise<T> {
      const direct = resolveDirectCall();
      return await runWithDiscoveryRefetch(
        direct.discoveryState,
        () => execQuery<T>(baseUrl, path, args, init, direct.codec, urlEncoding),
        refetchDiscoveryAfterClientError,
      );
    },
    async mutation<T = unknown>(
      path: string[],
      args: unknown[] = [],
      init?: RequestInit,
    ): Promise<T> {
      const direct = resolveDirectCall();
      return await runWithDiscoveryRefetch(
        direct.discoveryState,
        () => execMutation<T>(baseUrl, path, args, init, direct.codec),
        refetchDiscoveryAfterClientError,
      );
    },
    async *stream<T = unknown>(
      path: string[],
      args: unknown[] = [],
      init?: RequestInit,
    ): AsyncIterable<T> {
      const direct = resolveDirectCall();
      yield* runStreamWithDiscoveryRefetch(
        direct.discoveryState,
        () => execStream<T>(baseUrl, path, args, init, direct.codec),
        refetchDiscoveryAfterClientError,
      );
    },
  };
}
