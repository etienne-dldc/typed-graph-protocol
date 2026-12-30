import { validateWebMeta } from "../codec/web/decode.ts";
import type { TWebMeta } from "../codec/web/types.ts";
import { DEFAULT_MAX_URL_LENGTH } from "./limits.ts";
import { parseJsonURL } from "./parse.ts";
import { buildEndpointUrl } from "./path.ts";
import { stringifyJsonURL } from "./stringify.ts";
import type { TGetQuery, TParseGetQueryOptions, TTryBuildGetUrlOptions } from "./types.ts";

function queryError(reason: string, cause?: unknown): SyntaxError {
  return new SyntaxError(
    `Invalid GET query: ${reason}`,
    cause === undefined ? undefined : { cause },
  );
}

/**
 * Encode endpoint arguments (and optional Web Codec metadata) into the GET query string.
 * The top-level arguments array wrapper is omitted; an empty arguments array yields no args param.
 */
export function stringifyGetQuery(args: unknown, meta?: unknown): string | undefined {
  if (!Array.isArray(args)) {
    return undefined;
  }
  const parts: string[] = [];
  if (args.length === 0) {
    if (meta === undefined) return "";
    parts.push("args=");
  } else {
    const encodedArgs: string[] = [];
    for (let index = 0; index < args.length; index += 1) {
      if (!(index in args)) return undefined;
      const encoded = stringifyJsonURL(args[index]);
      if (encoded === undefined) return undefined;
      encodedArgs.push(encoded);
    }
    parts.push(`args=${encodedArgs.join(",")}`);
  }
  if (meta !== undefined) {
    const encodedMeta = stringifyJsonURL(meta);
    if (encodedMeta === undefined) return undefined;
    parts.push(`meta=${encodedMeta}`);
  }
  return parts.join("&");
}

/** Build a GET endpoint URL when the encoded arguments fit the URL encoding and length limit. */
export function tryBuildGetUrl(
  baseUrl: string,
  path: string[],
  args: unknown,
  options: TTryBuildGetUrlOptions = {},
): URL | undefined {
  const queryString = stringifyGetQuery(args, options.meta);
  if (queryString === undefined) {
    return undefined;
  }

  const maxUrlLength = options.maxUrlLength ?? DEFAULT_MAX_URL_LENGTH;
  const getUrl = buildEndpointUrl(baseUrl, path);
  if (queryString.length > 0) {
    getUrl.search = "?" + queryString;
  }
  return getUrl.toString().length > maxUrlLength ? undefined : getUrl;
}

function parseArgsParam(value: string): unknown[] {
  if (value === "") {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = parseJsonURL(`(${value})`);
  } catch (error) {
    throw queryError(
      `invalid args AQF: ${error instanceof Error ? error.message : String(error)}`,
      error,
    );
  }
  if (!Array.isArray(parsed)) {
    throw queryError("decoded args must be an array");
  }
  return parsed;
}

/** Parse a GET endpoint query string strictly into arguments and optional Web Codec metadata. */
export function parseGetQuery(query: string, options: TParseGetQueryOptions = {}): TGetQuery {
  const codec = options.codec ?? "json";
  let input = query;
  if (input.startsWith("?")) {
    input = input.slice(1);
  }
  if (input === "") {
    return { args: [] };
  }

  let args: unknown[] | undefined;
  let meta: TWebMeta | undefined;
  let seenArgs = false;
  let seenMeta = false;

  for (const rawParam of input.split("&")) {
    if (rawParam === "") {
      throw queryError("empty query parameter");
    }
    const equals = rawParam.indexOf("=");
    if (equals <= 0) {
      throw queryError(`invalid query parameter ${JSON.stringify(rawParam)}`);
    }
    const name = rawParam.slice(0, equals);
    const value = rawParam.slice(equals + 1);
    if (name === "args") {
      if (seenArgs) {
        throw queryError("duplicate args parameter");
      }
      if (seenMeta) {
        throw queryError("args must appear before meta");
      }
      seenArgs = true;
      args = parseArgsParam(value);
      continue;
    }
    if (name === "meta") {
      if (seenMeta) {
        throw queryError("duplicate meta parameter");
      }
      if (!seenArgs) {
        throw queryError("args must appear before meta");
      }
      seenMeta = true;
      if (codec !== "web") {
        continue;
      }
      if (value === "") {
        throw queryError("meta parameter must not be empty");
      }
      let parsedMeta: unknown;
      try {
        parsedMeta = parseJsonURL(value);
      } catch (error) {
        throw queryError(
          `invalid meta AQF: ${error instanceof Error ? error.message : String(error)}`,
          error,
        );
      }
      meta = validateWebMeta(parsedMeta);
      continue;
    }
    throw queryError(`unknown query parameter ${JSON.stringify(name)}`);
  }

  if (args === undefined) {
    return { args: [] };
  }
  return meta === undefined ? { args } : { args, meta };
}
