import type { TGPGetMode } from "../discovery.ts";
import { resolveClientCodec } from "./codec.ts";
import { sendMutation, sendQuery, sendStream } from "./transport.ts";
import type { TGPExecOptions } from "./types.ts";

function resolveGetMode(options: TGPExecOptions): TGPGetMode {
  return options.getMode ?? "emptyOnly";
}

export async function execQuery<T = unknown>(
  baseUrl: string,
  path: string[],
  args: unknown[] = [],
  options: TGPExecOptions = {},
): Promise<T> {
  const codec = resolveClientCodec(options);
  return await sendQuery<T>(baseUrl, path, args, options.init, codec, resolveGetMode(options));
}

export async function execMutation<T = unknown>(
  baseUrl: string,
  path: string[],
  args: unknown[] = [],
  options: TGPExecOptions = {},
): Promise<T> {
  const codec = resolveClientCodec(options);
  return await sendMutation<T>(baseUrl, path, args, options.init, codec);
}

export async function* execStream<T = unknown>(
  baseUrl: string,
  path: string[],
  args: unknown[] = [],
  options: TGPExecOptions = {},
): AsyncIterable<T> {
  const codec = resolveClientCodec(options);
  yield* sendStream<T>(baseUrl, path, args, options.init, codec, resolveGetMode(options));
}
