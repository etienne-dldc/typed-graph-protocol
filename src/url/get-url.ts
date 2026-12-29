import { jsonDeepEqual } from "./compare.ts";
import { DEFAULT_MAX_URL_LENGTH } from "./limits.ts";
import { buildEndpointUrl } from "./path.ts";
import { parseJsonURL } from "./parse.ts";
import { stringifyJsonURL } from "./stringify.ts";
import type { TTryBuildGetUrlOptions } from "./types.ts";

export function tryBuildGetUrl(
  baseUrl: string,
  path: string[],
  encodedArgs: unknown,
  options: TTryBuildGetUrlOptions = {},
): URL | undefined {
  const maxUrlLength = options.maxUrlLength ?? DEFAULT_MAX_URL_LENGTH;
  const stringify = options.stringify ?? stringifyJsonURL;
  const parse = options.parse ?? parseJsonURL;

  let queryString: string | undefined;
  try {
    queryString = stringify(encodedArgs);
  } catch {
    return undefined;
  }
  if (queryString === undefined) {
    return undefined;
  }

  const getUrl = buildEndpointUrl(baseUrl, path);
  getUrl.search = "?" + queryString;
  if (getUrl.toString().length > maxUrlLength) {
    return undefined;
  }

  try {
    const parsed = parse(getUrl.search);
    if (!jsonDeepEqual(parsed, encodedArgs)) {
      return undefined;
    }
  } catch {
    return undefined;
  }
  return getUrl;
}
