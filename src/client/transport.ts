import type { TCodec } from "../codec/web/index.ts";
import type { TGPGetMode } from "../discovery.ts";
import { buildTransportHeaders, decodeJsonResponse } from "../internal/http.ts";
import { readSse } from "../internal/sse.ts";
import { checkResponse } from "../internal/transport-errors.ts";
import { buildEndpointUrl, DEFAULT_MAX_URL_LENGTH, tryBuildGetUrl } from "../url/index.ts";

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

export async function sendQuery<T>(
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

export async function* sendStream<T>(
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
