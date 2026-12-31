import type { TCodec, TCodecEncodedPayload, TWebMeta } from "../codec/web/index.ts";
import type { TGPGetMode } from "../discovery.ts";
import { buildTransportHeaders, decodeJsonResponse } from "../internal/http.ts";
import { readSse } from "../internal/sse.ts";
import { checkResponse } from "../internal/transport-errors.ts";
import { buildEndpointUrl, DEFAULT_MAX_URL_LENGTH, tryBuildGetUrl } from "../url/index.ts";

type TEndpointField = "args" | "data";

type TReadRequest =
  | { readonly method: "GET"; readonly url: URL }
  | { readonly method: "POST"; readonly url: URL; readonly encodedArgs: unknown };

function buildEndpointEnvelope(field: TEndpointField, payload: TCodecEncodedPayload): unknown {
  const envelope: Record<string, unknown> = { [field]: payload.value };
  if (payload.meta !== undefined) {
    envelope.meta = payload.meta;
  }
  return envelope;
}

function buildEncodedPayload(args: unknown[], meta: TWebMeta | undefined): TCodecEncodedPayload {
  return meta === undefined ? { value: args } : { value: args, meta };
}

function selectReadRequestFromPayload(
  baseUrl: string,
  path: string[],
  payload: TCodecEncodedPayload,
  getSupport: TGPGetMode,
): TReadRequest {
  if (
    Array.isArray(payload.value) &&
    payload.value.length === 0 &&
    payload.meta === undefined &&
    getSupport !== "never"
  ) {
    return { method: "GET", url: buildEndpointUrl(baseUrl, path) };
  }
  if (getSupport === "never" || getSupport === "emptyOnly") {
    return {
      method: "POST",
      url: buildEndpointUrl(baseUrl, path),
      encodedArgs: buildEndpointEnvelope("args", payload),
    };
  }
  const getUrl = tryBuildGetUrl(baseUrl, path, payload.value, {
    maxUrlLength: DEFAULT_MAX_URL_LENGTH,
    meta: payload.meta,
  });
  if (getUrl) {
    return { method: "GET", url: getUrl };
  }
  return {
    method: "POST",
    url: buildEndpointUrl(baseUrl, path),
    encodedArgs: buildEndpointEnvelope("args", payload),
  };
}

function selectReadRequest(
  baseUrl: string,
  path: string[],
  args: unknown[],
  codec: TCodec,
  getSupport: TGPGetMode,
): TReadRequest {
  if (args.length === 0 && getSupport !== "never") {
    return { method: "GET", url: buildEndpointUrl(baseUrl, path) };
  }
  return selectReadRequestFromPayload(baseUrl, path, codec.encode(args), getSupport);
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
    headers: buildTransportHeaders(init, {
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
  });
  return decodeJsonResponse<T>(response, codec);
}

async function getJson<T>(url: URL, init: RequestInit | undefined, codec: TCodec): Promise<T> {
  const response = await fetch(url, {
    ...init,
    method: "GET",
    body: undefined,
    headers: buildTransportHeaders(init, {
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
  });
  return decodeJsonResponse<T>(response, codec);
}

async function sendReadRequest<T>(
  request: TReadRequest,
  init: RequestInit | undefined,
  codec: TCodec,
): Promise<T> {
  if (request.method === "GET") {
    return await getJson<T>(request.url, init, codec);
  }
  return await postEncodedJson<T>(request.url, request.encodedArgs, init, codec);
}

/** Send a query endpoint request and decode its result. */
export async function sendQuery<T>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  init: RequestInit | undefined,
  codec: TCodec,
  getSupport: TGPGetMode,
): Promise<T> {
  return await sendReadRequest<T>(
    selectReadRequest(baseUrl, path, args, codec, getSupport),
    init,
    codec,
  );
}

/** Send a query endpoint request using already-encoded arguments and metadata. */
export async function sendEncodedQuery<T>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  meta: TWebMeta | undefined,
  init: RequestInit | undefined,
  codec: TCodec,
  getSupport: TGPGetMode,
): Promise<T> {
  const request = selectReadRequestFromPayload(
    baseUrl,
    path,
    buildEncodedPayload(args, meta),
    getSupport,
  );
  return await sendReadRequest<T>(request, init, codec);
}

/** Send a mutation endpoint request and decode its result. */
export async function sendMutation<T>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  init: RequestInit | undefined,
  codec: TCodec,
): Promise<T> {
  const encodedArgs = buildEndpointEnvelope("args", codec.encode(args));
  return postEncodedJson<T>(buildEndpointUrl(baseUrl, path), encodedArgs, init, codec);
}

/** Send a mutation endpoint request using already-encoded arguments and metadata. */
export async function sendEncodedMutation<T>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  meta: TWebMeta | undefined,
  init: RequestInit | undefined,
  codec: TCodec,
): Promise<T> {
  const encodedArgs = buildEndpointEnvelope("args", buildEncodedPayload(args, meta));
  return postEncodedJson<T>(buildEndpointUrl(baseUrl, path), encodedArgs, init, codec);
}

async function fetchStreamResponse(
  request: TReadRequest,
  init: RequestInit | undefined,
): Promise<Response> {
  const response = await fetch(request.url, {
    ...init,
    method: request.method,
    body: request.method === "POST" ? JSON.stringify(request.encodedArgs) : undefined,
    headers: buildTransportHeaders(init, {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    }),
  });
  await checkResponse(response);
  return response;
}

async function* streamRead<T>(
  request: TReadRequest,
  init: RequestInit | undefined,
  codec: TCodec,
): AsyncIterable<T> {
  const response = await fetchStreamResponse(request, init);
  yield* readSse<T>(response, (value) => codec.decodeEnvelope(value));
}

/** Send a stream endpoint request and yield decoded SSE items. */
export async function* sendStream<T>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  init: RequestInit | undefined,
  codec: TCodec,
  getSupport: TGPGetMode,
): AsyncIterable<T> {
  const request = selectReadRequest(baseUrl, path, args, codec, getSupport);
  yield* streamRead<T>(request, init, codec);
}

/** Send a stream endpoint request using already-encoded arguments and metadata. */
export async function* sendEncodedStream<T>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  meta: TWebMeta | undefined,
  init: RequestInit | undefined,
  codec: TCodec,
  getSupport: TGPGetMode,
): AsyncIterable<T> {
  const request = selectReadRequestFromPayload(
    baseUrl,
    path,
    buildEncodedPayload(args, meta),
    getSupport,
  );
  yield* streamRead<T>(request, init, codec);
}
