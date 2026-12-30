import type { TCodec } from "../codec/web/index.ts";
import type { TGPGetMode } from "../discovery.ts";
import { buildTransportHeaders, decodeJsonResponse } from "../internal/http.ts";
import { readSse } from "../internal/sse.ts";
import { checkResponse } from "../internal/transport-errors.ts";
import { buildEndpointUrl, DEFAULT_MAX_URL_LENGTH, tryBuildGetUrl } from "../url/index.ts";

type TReadRequest =
  | { readonly method: "GET"; readonly url: URL }
  | { readonly method: "POST"; readonly url: URL; readonly encodedArgs: unknown };

function selectReadRequest(
  baseUrl: string,
  path: string[],
  args: unknown[],
  codec: TCodec,
  getMode: TGPGetMode,
): TReadRequest {
  if (getMode === "emptyOnly" && args.length === 0) {
    return { method: "GET", url: buildEndpointUrl(baseUrl, path) };
  }
  const encodedArgs = codec.encode(args);
  if (getMode === "never" || getMode === "emptyOnly") {
    return { method: "POST", url: buildEndpointUrl(baseUrl, path), encodedArgs };
  }
  const getUrl = tryBuildGetUrl(baseUrl, path, encodedArgs, {
    maxUrlLength: DEFAULT_MAX_URL_LENGTH,
  });
  if (getUrl) {
    return { method: "GET", url: getUrl };
  }
  return { method: "POST", url: buildEndpointUrl(baseUrl, path), encodedArgs };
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

export async function sendQuery<T>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  init: RequestInit | undefined,
  codec: TCodec,
  getMode: TGPGetMode,
): Promise<T> {
  const request = selectReadRequest(baseUrl, path, args, codec, getMode);
  if (request.method === "GET") {
    return await getJson<T>(request.url, init, codec);
  }
  return await postEncodedJson<T>(request.url, request.encodedArgs, init, codec);
}

export async function sendMutation<T>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  init: RequestInit | undefined,
  codec: TCodec,
): Promise<T> {
  const encodedArgs = codec.encode(args);
  return postEncodedJson<T>(buildEndpointUrl(baseUrl, path), encodedArgs, init, codec);
}

async function fetchStreamResponse(
  request: TReadRequest,
  init: RequestInit | undefined,
  codec: TCodec,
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
  await checkResponse(response, (value) => codec.decode(value));
  return response;
}

export async function* sendStream<T>(
  baseUrl: string,
  path: string[],
  args: unknown[],
  init: RequestInit | undefined,
  codec: TCodec,
  getMode: TGPGetMode,
): AsyncIterable<T> {
  const request = selectReadRequest(baseUrl, path, args, codec, getMode);
  const response = await fetchStreamResponse(request, init, codec);
  yield* readSse<T>(response, (value) => codec.decode(value));
}
