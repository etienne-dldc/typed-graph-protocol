import { fetchDiscovery } from "../discovery.ts";
import { resolveClientCodec } from "./codec.ts";
import { execMutation, execQuery, execStream } from "./transport.ts";
import type { TGPClient, TGPClientOptions } from "./types.ts";

export function createTGPClient(baseUrl: string, options: TGPClientOptions = {}): TGPClient {
  const codec = resolveClientCodec(options);
  const getMode = options.get ?? "never";

  return {
    async getDiscovery() {
      return await fetchDiscovery(baseUrl, options.init);
    },
    async execMutation<T = unknown>(
      path: string[],
      args: unknown[] = [],
      init?: RequestInit,
    ): Promise<T> {
      return await execMutation<T>(baseUrl, path, args, init, codec);
    },
    async execQuery<T = unknown>(
      path: string[],
      args: unknown[] = [],
      init?: RequestInit,
    ): Promise<T> {
      return await execQuery<T>(baseUrl, path, args, init, codec, getMode);
    },
    async *execStream<T = unknown>(
      path: string[],
      args: unknown[] = [],
      init?: RequestInit,
    ): AsyncIterable<T> {
      yield* execStream<T>(baseUrl, path, args, init, codec);
    },
  };
}
