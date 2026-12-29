import { checkResponse } from "./internal/transport-errors.ts";

export const TGP_PROTOCOL_VERSION = 1;

export type TGPCodecName = "web";

export type TGPGetMode = "never" | "emptyOnly" | "urlEncoded";

export type ApiPrimitiveTypeName = "string" | "number" | "boolean";

export interface ApiPrimitiveType {
  kind: "primitive";
  type: ApiPrimitiveTypeName;
}

export interface ApiLiteralType {
  kind: "literal";
  value: string | number | boolean | null;
}

export interface ApiArrayType {
  kind: "array";
  items: ApiType;
}

export interface ApiNullableType {
  kind: "nullable";
  type: ApiType;
}

export interface ApiUnionType {
  kind: "union";
  types: ApiType[];
}

export interface ApiObjectType {
  kind: "object";
  properties: ApiObjectProperty[];
}

export interface ApiRefType {
  kind: "ref";
  name: string;
  params: ApiType[];
}

export interface ApiBuiltinType {
  kind: "builtin";
  name: string;
  params: ApiType[];
}

export interface ApiFunctionType {
  kind: "function";
  arguments: ApiArgument[];
  returns: ApiType;
}

export type ApiType =
  | ApiPrimitiveType
  | ApiLiteralType
  | ApiArrayType
  | ApiNullableType
  | ApiUnionType
  | ApiObjectType
  | ApiRefType
  | ApiBuiltinType
  | ApiFunctionType;

export interface ApiObjectProperty {
  name: string;
  type: ApiType;
  optional: boolean;
  comment?: string;
}

export interface ApiArgument {
  name: string;
  type: ApiType;
  optional: boolean;
  comment?: string;
}

export type ApiEndpointType = "query" | "mutation" | "stream";

export interface ApiNamespace {
  kind: "namespace";
  name: string;
  path: string[];
  comment?: string;
  children: ApiNode[];
}

export interface ApiEndpoint {
  kind: "endpoint";
  type: ApiEndpointType;
  name: string;
  path: string[];
  comment?: string;
  arguments: ApiArgument[];
  returns: ApiType;
}

export type ApiNode = ApiNamespace | ApiEndpoint;

export interface ApiTypeDeclaration {
  name: string;
  kind: "interface" | "alias";
  parameters: string[];
  comment?: string;
  properties?: ApiObjectProperty[];
  type?: ApiType;
}

export interface ApiTree {
  entries: ApiNamespace[];
  types: ApiTypeDeclaration[];
}

export interface DiscoveryV1 {
  protocolVersion: 1;
  api: ApiTree;
  /**
   * Optional codec advertisement from the codec extension. When absent, the
   * base protocol uses plain JSON values without a named codec.
   */
  codec?: TGPCodecName;
  /**
   * Optional GET support advertisement for query endpoints. When absent,
   * clients treat it as `"never"`.
   */
  get?: TGPGetMode;
}

export type TGPDiscovery = DiscoveryV1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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
    if (value.codec !== "web") {
      throw new Error(`Unsupported codec "${value.codec}" (expected "web")`);
    }
  }
  if ("get" in value) {
    if (value.get !== "never" && value.get !== "emptyOnly" && value.get !== "urlEncoded") {
      throw new Error(
        'Invalid TGP discovery document: get must be "never", "emptyOnly" or "urlEncoded"',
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
