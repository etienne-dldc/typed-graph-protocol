// Adapted from @dldc/ts-api transports/core/client.ts (MIT).

import type { TCodec } from "../codec/web/index.ts";
import { checkResponse } from "./transport-errors.ts";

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

export async function decodeJsonResponse<T>(response: Response, codec: TCodec): Promise<T> {
  await checkResponse(response, (value) => codec.decode(value));
  const text = await response.text();
  return codec.decode(JSON.parse(text)) as T;
}
