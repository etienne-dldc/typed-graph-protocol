// Adapted from reference HTTP client behavior (MIT).

import type { TCodec } from "../codec/web/index.ts";
import { checkResponse } from "./transport-errors.ts";

/** Build request headers from caller headers and transport defaults. */
export function buildTransportHeaders(
  init: RequestInit | undefined,
  defaults: Record<string, string>,
): Headers {
  const headers = new Headers(defaults);
  if (init?.headers) {
    const userHeaders = new Headers(init.headers);
    userHeaders.forEach((value, key) => {
      headers.set(key, value);
    });
  }
  return headers;
}

/** Check a response and decode its JSON body with a codec. */
export async function decodeJsonResponse<T>(response: Response, codec: TCodec): Promise<T> {
  await checkResponse(response);
  const text = await response.text();
  return codec.decodeEnvelope(JSON.parse(text)) as T;
}
