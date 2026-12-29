import {
  fetchDiscovery,
  type ApiEndpointType,
  type ApiTree,
  type TGPCodecName,
  type TGPDiscovery,
  type TGPGetMode,
} from "./discovery.ts";
import { webCodecDecode, webCodecEncode, type TCodec } from "./codec/web.ts";
import { buildTransportHeaders, decodeJsonResponse } from "./internal/http.ts";
import { checkResponse, TransportError } from "./internal/transport-errors.ts";
import { readSse } from "./internal/sse.ts";
import type { TTemporalNamespace } from "./internal/temporal.ts";
import { buildEndpointUrl, DEFAULT_MAX_URL_LENGTH, tryBuildGetUrl } from "./url.ts";

export { TransportError };
export type { TTransportErrorInit } from "./internal/transport-errors.ts";

export interface TGPClientOptions {
  temporal?: TTemporalNamespace;
  init?: RequestInit;
  maxDepth?: number;
  maxNodes?: number;
  /**
   * Codec used by direct calls when discovery is not loaded. Defaults to the
   * cached discovery codec when available, otherwise plain JSON.
   */
  codec?: TGPCodecName;
  /**
   * GET mode used by direct query calls when discovery is not loaded. Defaults
   * to `"never"`. When discovery is cached, its `get` field takes precedence.
   */
  get?: TGPGetMode;
}

export interface TGPClient {
  readonly baseUrl: string;
  getDiscovery(): Promise<TGPDiscovery>;
  refreshDiscovery(): Promise<TGPDiscovery>;
  exec<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): Promise<T>;
  query<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): Promise<T>;
  mutation<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): Promise<T>;
  stream<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): AsyncIterable<T>;
}

const baseJsonCodec: TCodec = {
  encode: (value: unknown) => value,
  decode: (value: unknown) => value,
};

type TEndpointKindEntry = ApiEndpointType | "invalid";

interface TGPClientState {
  discovery: TGPDiscovery;
  codec: TCodec;
  getMode: TGPGetMode;
  endpointTypes: Map<string, TEndpointKindEntry>;
}

interface TDirectCallResolution {
  readonly codec: TCodec;
  readonly getMode: TGPGetMode;
  readonly discoveryState?: TGPClientState;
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

function resolveWebCodec(options: TGPClientOptions): TCodec {
  if (
    options.temporal === undefined &&
    options.maxDepth === undefined &&
    options.maxNodes === undefined
  ) {
    return {
      encode: (value: unknown) => webCodecEncode(value),
      decode: (value: unknown) => webCodecDecode(value),
    };
  }
  const webOptions = {
    temporal: options.temporal,
    maxDepth: options.maxDepth,
    maxNodes: options.maxNodes,
  };
  return {
    encode: (value: unknown) => webCodecEncode(value, webOptions),
    decode: (value: unknown) => webCodecDecode(value, webOptions),
  };
}

function resolveClientCodec(discovery: TGPDiscovery, options: TGPClientOptions): TCodec {
  if (discovery.codec === "web") {
    return resolveWebCodec(options);
  }
  return baseJsonCodec;
}

function resolveDirectCall(
  options: TGPClientOptions,
  cachedState: TGPClientState | undefined,
): TDirectCallResolution {
  let codec: TCodec;
  if (options.codec === "web") {
    codec = resolveWebCodec(options);
  } else if (cachedState !== undefined) {
    codec = cachedState.codec;
  } else {
    codec = baseJsonCodec;
  }

  if (cachedState !== undefined) {
    return {
      codec,
      getMode: cachedState.getMode,
      discoveryState: cachedState,
    };
  }
  return {
    codec,
    getMode: options.get ?? "never",
  };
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

async function getJson<T>(url: URL, init: RequestInit | undefined, codec: TCodec): Promise<T> {
  const response = await fetch(url, {
    ...init,
    method: "GET",
    body: undefined,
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
  getMode: TGPGetMode,
): Promise<T> {
  if (getMode === "emptyOnly" && args.length === 0) {
    return await getJson<T>(buildEndpointUrl(baseUrl, path), init, codec);
  }
  const encodedArgs = codec.encode(args);
  if (getMode === "never" || getMode === "emptyOnly") {
    return await postEncodedJson<T>(buildEndpointUrl(baseUrl, path), encodedArgs, init, codec);
  }
  const getUrl = tryBuildGetUrl(baseUrl, path, encodedArgs, {
    maxUrlLength: DEFAULT_MAX_URL_LENGTH,
  });
  if (getUrl) {
    return await getJson<T>(getUrl, init, codec);
  }
  return await postEncodedJson<T>(buildEndpointUrl(baseUrl, path), encodedArgs, init, codec);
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
  stateUsed: TGPClientState | undefined,
  run: () => Promise<T>,
  onClientError: (stateUsed: TGPClientState) => Promise<void>,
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
  stateUsed: TGPClientState | undefined,
  run: () => AsyncIterable<T>,
  onClientError: (stateUsed: TGPClientState) => Promise<void>,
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

export function createTGPClient(baseUrl: string, options: TGPClientOptions = {}): TGPClient {
  let state: TGPClientState | undefined;
  let pending: Promise<TGPClientState> | undefined;

  function loadDiscovery(force: boolean): Promise<TGPClientState> {
    if (pending) {
      return pending;
    }
    if (!force && state) {
      return Promise.resolve(state);
    }
    const request = fetchDiscovery(baseUrl, options.init).then((discovery) => {
      const next: TGPClientState = {
        discovery,
        codec: resolveClientCodec(discovery, options),
        getMode: discovery.get ?? "never",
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

  async function ensureState(): Promise<TGPClientState> {
    return await loadDiscovery(false);
  }

  async function refetchDiscoveryAfterClientError(stateUsed: TGPClientState): Promise<void> {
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
        () => execQuery<T>(baseUrl, path, args, init, current.codec, current.getMode),
        refetchDiscoveryAfterClientError,
      );
    },
    async query<T = unknown>(path: string[], args: unknown[] = [], init?: RequestInit): Promise<T> {
      const direct = resolveDirectCall(options, state);
      return await runWithDiscoveryRefetch(
        direct.discoveryState,
        () => execQuery<T>(baseUrl, path, args, init, direct.codec, direct.getMode),
        refetchDiscoveryAfterClientError,
      );
    },
    async mutation<T = unknown>(
      path: string[],
      args: unknown[] = [],
      init?: RequestInit,
    ): Promise<T> {
      const direct = resolveDirectCall(options, state);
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
      const direct = resolveDirectCall(options, state);
      yield* runStreamWithDiscoveryRefetch(
        direct.discoveryState,
        () => execStream<T>(baseUrl, path, args, init, direct.codec),
        refetchDiscoveryAfterClientError,
      );
    },
  };
}
