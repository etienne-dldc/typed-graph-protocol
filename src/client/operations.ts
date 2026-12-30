import type { TGPGetMode } from "../discovery.ts";
import { resolveClientCodec } from "./codec.ts";
import { sendMutation, sendQuery, sendStream } from "./transport.ts";
import type { TGPExecOptions } from "./types.ts";

function resolveGetSupport(options: TGPExecOptions): TGPGetMode {
  return options.getSupport ?? "emptyOnly";
}

/** Execute a `query` endpoint directly without fetching discovery. */
export async function execQuery<T = unknown>(
  baseUrl: string,
  path: string[],
  args: unknown[] = [],
  options: TGPExecOptions = {},
): Promise<T> {
  const codec = resolveClientCodec(options);
  return await sendQuery<T>(baseUrl, path, args, options.init, codec, resolveGetSupport(options));
}

/** Execute a `mutation` endpoint directly using POST. */
export async function execMutation<T = unknown>(
  baseUrl: string,
  path: string[],
  args: unknown[] = [],
  options: TGPExecOptions = {},
): Promise<T> {
  const codec = resolveClientCodec(options);
  return await sendMutation<T>(baseUrl, path, args, options.init, codec);
}

/** Execute a `stream` endpoint directly and yield decoded items. */
export async function* execStream<T = unknown>(
  baseUrl: string,
  path: string[],
  args: unknown[] = [],
  options: TGPExecOptions = {},
): AsyncIterable<T> {
  const codec = resolveClientCodec(options);
  yield* sendStream<T>(baseUrl, path, args, options.init, codec, resolveGetSupport(options));
}
