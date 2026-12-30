/** TGP protocol version supported by this package. */
export const TGP_PROTOCOL_VERSION = 1;

/** Codec names defined by TGP v1. */
export type TGPCodecName = "json" | "web";

/** GET support modes for read endpoints. */
export type TGPGetMode = "never" | "emptyOnly" | "urlEncoded";

/** Primitive type names supported by TGP schemas. */
export type ApiPrimitiveTypeName = "string" | "number" | "boolean";

/** A reference to a primitive JSON type. */
export interface ApiPrimitiveType {
  kind: "primitive";
  type: ApiPrimitiveTypeName;
}

/** A literal JSON value. */
export interface ApiLiteralType {
  kind: "literal";
  value: string | number | boolean | null;
}

/** An array of values of the same type. */
export interface ApiArrayType {
  kind: "array";
  items: ApiType;
}

/** A value of a type or null. */
export interface ApiNullableType {
  kind: "nullable";
  type: ApiType;
}

/** A union of possible types. */
export interface ApiUnionType {
  kind: "union";
  types: ApiType[];
}

/** An object with named properties. */
export interface ApiObjectType {
  kind: "object";
  properties: ApiObjectProperty[];
}

/** A reference to a named type declaration. */
export interface ApiRefType {
  kind: "ref";
  name: string;
  params?: ApiType[];
}

/** A reference to a builtin type, optionally parameterized. */
export interface ApiBuiltinType {
  kind: "builtin";
  name: string;
  params?: ApiType[];
}

/** A function value type. */
export interface ApiFunctionType {
  kind: "function";
  arguments: ApiArgument[];
  returns: ApiType;
}

/** Any type that can appear in a TGP API tree. */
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

/** A named property on an object type. */
export interface ApiObjectProperty {
  name: string;
  type: ApiType;
  optional: boolean;
  comment?: string;
}

/** A positional endpoint argument. */
export interface ApiArgument {
  name: string;
  type: ApiType;
  optional: boolean;
  comment?: string;
}

/** Endpoint kind: read query, write mutation or stream. */
export type ApiEndpointType = "query" | "mutation" | "stream";

/** A namespace containing child namespaces and endpoints. */
export interface ApiNamespace {
  kind: "namespace";
  name: string;
  comment?: string;
  children: ApiNode[];
}

/** A callable endpoint with positional arguments and a result type. */
export interface ApiEndpoint {
  kind: "endpoint";
  type: ApiEndpointType;
  name: string;
  comment?: string;
  arguments: ApiArgument[];
  returns: ApiType;
}

/** A namespace or endpoint node in an API tree. */
export type ApiNode = ApiNamespace | ApiEndpoint;

/** A named interface or alias declaration. */
export interface ApiTypeDeclaration {
  name: string;
  kind: "interface" | "alias";
  parameters?: string[];
  comment?: string;
  properties?: ApiObjectProperty[];
  type?: ApiType;
}

/** The root of a TGP API tree. */
export interface ApiTree {
  entries: ApiNamespace[];
  types: ApiTypeDeclaration[];
}

/** TGP v1 discovery document. */
export interface DiscoveryV1 {
  protocolVersion: 1;
  api: ApiTree;
  /**
   * Optional codec name. When absent, the default is `"json"` (plain JSON).
   * `"web"` enables the strict web codec.
   */
  codec?: TGPCodecName;
  /**
   * Optional getSupport advertisement for read endpoints (query and stream).
   * When absent, clients treat it as `"emptyOnly"`.
   */
  getSupport?: TGPGetMode;
}

/** Alias for the current TGP discovery document type. */
export type TGPDiscovery = DiscoveryV1;
