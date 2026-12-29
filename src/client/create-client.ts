import { fetchDiscovery } from "../discovery.ts";
import { resolveClientCodec, resolveDirectCall } from "./codec.ts";
import {
  apiEndpointTypes,
  endpointLabel,
  endpointPathKey,
  invalidEndpointTypeError,
  unknownEndpointError,
} from "./discovery-state.ts";
import { runStreamWithDiscoveryRefetch, runWithDiscoveryRefetch } from "./refetch.ts";
import { execMutation, execQuery, execStream } from "./transport.ts";
import type { TGPClient, TGPClientOptions, TGPClientState } from "./types.ts";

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
