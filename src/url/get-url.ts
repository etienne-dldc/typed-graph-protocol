import { DEFAULT_MAX_URL_LENGTH } from "./limits.ts";
import { buildEndpointUrl } from "./path.ts";
import { stringifyJsonURL } from "./stringify.ts";
import type { TTryBuildGetUrlOptions } from "./types.ts";

export function tryBuildGetUrl(
  baseUrl: string,
  path: string[],
  encodedArgs: unknown,
  options: TTryBuildGetUrlOptions = {},
): URL | undefined {
  const queryString = stringifyJsonURL(encodedArgs);
  if (queryString === undefined) {
    return undefined;
  }

  const maxUrlLength = options.maxUrlLength ?? DEFAULT_MAX_URL_LENGTH;
  const getUrl = buildEndpointUrl(baseUrl, path);
  getUrl.search = "?" + queryString;
  return getUrl.toString().length > maxUrlLength ? undefined : getUrl;
}
