import type { TWebMeta } from "../codec/web/types.ts";
import type { TGPGetMode } from "../discovery.ts";
import { resolveClientCodec } from "./codec.ts";
import {
  sendEncodedMutation,
  sendEncodedQuery,
  sendEncodedStream,
  sendMutation,
  sendQuery,
  sendStream,
} from "./transport.ts";
import type { TGPExecOptions } from "./types.ts";

function resolveGetSupport(options: TGPExecOptions): TGPGetMode {
  return options.getSupport ?? "emptyOnly";
}

function validateEncodedInput(
  args: unknown,
  meta: TWebMeta | undefined,
  options: TGPExecOptions,
): void {
  if (!Array.isArray(args)) {
    throw new TypeError("Encoded args must be an array");
  }
  if (meta !== undefined && options.codec !== "web") {
    throw new TypeError('Encoded meta requires the "web" codec; the "json" codec never emits meta');
  }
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

/** Execute a `query` endpoint with already Web-Codec-encoded arguments and metadata. */
export async function execQueryEncoded<T = unknown>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  meta?: TWebMeta,
  options: TGPExecOptions = {},
): Promise<T> {
  validateEncodedInput(args, meta, options);
  const codec = resolveClientCodec(options);
  return await sendEncodedQuery<T>(
    baseUrl,
    path,
    args,
    meta,
    options.init,
    codec,
    resolveGetSupport(options),
  );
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

/** Execute a `mutation` endpoint with already Web-Codec-encoded arguments and metadata. */
export async function execMutationEncoded<T = unknown>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  meta?: TWebMeta,
  options: TGPExecOptions = {},
): Promise<T> {
  validateEncodedInput(args, meta, options);
  const codec = resolveClientCodec(options);
  return await sendEncodedMutation<T>(baseUrl, path, args, meta, options.init, codec);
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

/** Execute a `stream` endpoint with already Web-Codec-encoded arguments and metadata. */
export function execStreamEncoded<T = unknown>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  meta?: TWebMeta,
  options: TGPExecOptions = {},
): AsyncIterable<T> {
  validateEncodedInput(args, meta, options);
  const codec = resolveClientCodec(options);
  return sendEncodedStream<T>(
    baseUrl,
    path,
    args,
    meta,
    options.init,
    codec,
    resolveGetSupport(options),
  );
}
