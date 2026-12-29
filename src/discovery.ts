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
