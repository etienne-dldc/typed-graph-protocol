import { TGP_PROTOCOL_VERSION, type ApiTree, type TGPDiscovery } from "../discovery.ts";
import { checkResponse } from "../internal/transport-errors.ts";
import type { TGPDiscoveryOptions } from "./types.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validate a raw discovery document and return it typed as `TGPDiscovery`. */
export function parseDiscovery(value: unknown): TGPDiscovery {
  if (!isRecord(value)) {
    throw new Error("Invalid TGP discovery document");
  }
  if (!("protocolVersion" in value)) {
    throw new Error("Invalid TGP discovery document: missing protocolVersion");
  }
  if (typeof value.protocolVersion !== "number") {
    throw new Error("Invalid TGP discovery document: protocolVersion must be a number");
  }
  if (value.protocolVersion !== TGP_PROTOCOL_VERSION) {
    throw new Error(
      `Unsupported TGP protocol version ${value.protocolVersion} (expected ${TGP_PROTOCOL_VERSION})`,
    );
  }
  if ("codec" in value) {
    if (typeof value.codec !== "string" || value.codec.trim().length === 0) {
      throw new Error("Invalid TGP discovery document: codec must be a non-empty string");
    }
    if (value.codec !== "json" && value.codec !== "web") {
      throw new Error(`Unsupported codec "${value.codec}" (expected "json" or "web")`);
    }
  }
  if ("getSupport" in value) {
    if (
      value.getSupport !== "never" &&
      value.getSupport !== "emptyOnly" &&
      value.getSupport !== "urlEncoded"
    ) {
      throw new Error(
        'Invalid TGP discovery document: getSupport must be "never", "emptyOnly" or "urlEncoded"',
      );
    }
  }
  if (
    !isRecord(value.api) ||
    !Array.isArray(value.api.entries) ||
    !Array.isArray(value.api.types)
  ) {
    throw new Error("Invalid TGP discovery document: missing api tree");
  }
  return {
    ...value,
    protocolVersion: TGP_PROTOCOL_VERSION,
    api: value.api as unknown as ApiTree,
  } as TGPDiscovery;
}

/** Fetch and parse discovery from `baseUrl` using optional `RequestInit`. */
export async function fetchDiscovery(baseUrl: string, init?: RequestInit): Promise<TGPDiscovery> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  const response = await fetch(baseUrl, {
    ...init,
    method: "GET",
    headers,
  });
  await checkResponse(response);
  let value: unknown;
  try {
    value = await response.json();
  } catch (cause) {
    throw new Error("Invalid TGP discovery document: malformed JSON", { cause });
  }
  return parseDiscovery(value);
}

/** Fetch fresh discovery from `baseUrl` using `options.init`. */
export async function getDiscovery(
  baseUrl: string,
  options: TGPDiscoveryOptions = {},
): Promise<TGPDiscovery> {
  return await fetchDiscovery(baseUrl, options.init);
}
