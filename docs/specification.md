# Typed Graph Protocol — Version 1 Core Specification

**Status:** early draft (protocol version 1).

**Scope:** core wire protocol for typed, discoverable HTTP APIs using plain JSON
values and POST requests.

**Companion specifications:**
- [TGP v1 Codec specification](codecs.md) adds the optional `codec` discovery
  field (`"web"` | `"json"`) and codec wire encoding.
- [TGP v1 URL encoding specification](url-encoding.md) adds optional AQF GET
  query encoding for query endpoints.

**Reference implementation:** `@dldc/ts-api` standard preset. See
[Appendix A](#appendix-a-reference-implementation-note).

This document is implementation-independent and independent of the companion
specifications. A conforming core implementation can operate with plain JSON
values and POST requests only. It defines the API tree shape, the core
discovery document, endpoint addressing, endpoint types, base HTTP transport
behaviour, SSE streaming, error payloads, builtins as schema vocabulary,
versioning and conformance. The codec extension and the URL-encoding extension
are defined separately in [codecs.md](codecs.md) and
[url-encoding.md](url-encoding.md); they do not change the core model.

Implementation details (schema authoring language, parser, validation engine,
resolver system, HTTP framework, routing layer) are outside the protocol.

## 1. Conventions and terminology

### 1.1 Normative language

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**,
**SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **MAY** and **OPTIONAL** in this
document are to be interpreted as described in RFC 2119 / RFC 8174 when, and
only when, they appear in all capitals.

Requirements apply to **servers** and **clients** unless stated otherwise.

### 1.2 Data model conventions

- JSON values follow RFC 8259. JSON objects are unordered maps of string keys to
  values; examples may show a convenient member order.
- TypeScript type notations in this document are structural descriptions of
  JSON shapes, not a requirement that implementations be written in TypeScript.
- A property marked `?` is optional. In JSON, optional members with no value
  **SHOULD** be omitted; readers **MUST** treat a missing optional member the
  same as an absent value. (The reference implementation holds
  `comment: undefined` in memory; `JSON.stringify` omits it from the wire.)
- `comment` strings are human-readable documentation. Their source syntax and
  normalization rules are implementation-specific; only the wire field
  (`comment?: string`) is protocol-level.
- Unless stated otherwise, **path** means an array of string segments starting
  with the entry name, e.g. `["Graph", "todos", "list"]`.
- Body limits are measured in bytes. URL length limits and GET query encoding
  are defined by the companion
  [URL encoding specification](url-encoding.md).
- A "non-empty string" means a string with at least one non-whitespace
  character where noted; exact checks are specified per field.

### 1.3 Terminology

| Term | Meaning |
| --- | --- |
| **TGP** | Typed Graph Protocol, as defined by this specification and its companion specifications. |
| **API base URL** | The URL under which an API is mounted (for example `https://api.example.com/api`), with no endpoint path. Discovery is served here. |
| **API tree / `ApiTree`** | The serialized typed graph: `{ entries: ApiNamespace[], types: ApiTypeDeclaration[] }`. |
| **Entry** | A root namespace in `ApiTree.entries`, e.g. `Graph`. Endpoint paths start with an entry name. |
| **Namespace** | An `ApiNode` of kind `"namespace"` containing child namespaces and endpoints. |
| **Endpoint** | An `ApiNode` of kind `"endpoint"` representing a callable operation with an endpoint type, positional arguments and a declared `returns` type. |
| **Endpoint path** | The `path` string array identifying an endpoint, and the dot-separated URL path used to address it. |
| **Endpoint type** | `query`, `mutation` or `stream`, declared by the endpoint's `type` field. |
| **Plain-JSON base** | Core behaviour when no codec is advertised in discovery: arguments, results, stream items and error payloads are ordinary JSON values using normal JSON serialization. |
| **Discovery document** | The plain JSON core document `{ protocolVersion: 1, api }` returned by `GET <apiBaseUrl>`. Companion specifications may add top-level fields (for example `codec`). |
| **Codec** | Optional extension defined in the [Codec specification](codecs.md): a named pair of transformations `encode(value) -> JSON-compatible value` and `decode(jsonValue) -> value`. |
| **Web codec** | Optional standard codec named `"web"` defined in the [Codec specification](codecs.md). |
| **JSON codec** | Optional standard codec named `"json"` defined in the [Codec specification](codecs.md). |
| **AQF** | JSONURL's AQF mode, the optional GET query encoding profiled in the [URL encoding specification](url-encoding.md). |
| **Builtin** | A schema-level leaf type appearing in an `ApiTree` as `{ kind: "builtin", name, params }`. Builtins are validation/schema vocabulary, not wire encoding metadata. |
| **Standard builtins** | The twelve v1 schema builtin names: `Date`, `BigInt`, `URL`, `RegExp` and the eight `Temporal.*` names (§7). |
| **SSE** | Server-Sent Events (`text/event-stream`), used for stream endpoints. |
| **Reference implementation** | The current `@dldc/ts-api` standard preset behavior against which this draft was checked. |

### 1.4 Requirement vs reference default

Statements labelled **Reference implementation:** are informative descriptions
of current behavior. They are included where the behavior is observable,
configurable, or currently lenient/strict in a way an interoperable
implementation needs to know. They are not protocol requirements unless the
surrounding normative text says so. All other requirements use normative
language. Reference defaults specific to codecs and URL encoding are documented
in their companion specifications.

**Draft layering vs current reference implementation:** some draft core rules
are target protocol behavior layered beyond current `@dldc/ts-api`: optional
discovery `codec` with a plain-JSON POST-only base, the wire
`ApiEndpoint.type` field, and type-based transport error messages. The current
reference implementation always advertises and requires `codec`, derives
endpoint operation behavior from its implementation-specific schema model, and
uses legacy schema-model error wording; see [Appendix A](#appendix-a-reference-implementation-note)
and the companion reference notes.

## 2. Protocol overview

A TGP v1 interaction has five stages:

1. **Publish graph.** The server has an API tree describing entries,
   namespaces, endpoints, arguments, result types and named type declarations.
2. **Discover.** A client sends `GET` to the API base URL with no endpoint path.
   The server responds with plain JSON discovery `{ protocolVersion: 1, api }`.
   Discovery is never codec-wrapped. A server implementing the codec extension
   also advertises `codec` in the same document ([Codec specification](codecs.md)).
3. **Select endpoint and codec.** The client validates the document, locates the
   endpoint by `path`, and reads its endpoint type from the endpoint node's
   `type` field (`"query"`, `"mutation"` or `"stream"`). If discovery advertises
   `codec`, the client selects that standard codec; if `codec` is absent, the
   plain-JSON base applies.
4. **Call over HTTP.** In the core base, the client serializes the positional
   argument array as plain JSON and sends it with `POST` to the endpoint URL; a
   stream endpoint requires `Accept: text/event-stream`. When the codec
   extension is in use, the codec-encoded argument array is sent instead. The
   optional [URL encoding specification](url-encoding.md) permits an AQF-encoded
   `GET` URL for query endpoints after a client self-check and URL-length check,
   with POST fallback.
5. **Decode result or error.** The server parses the JSON body (and applies the
   advertised codec when present), validates and executes the endpoint, and
   serializes the result (JSON for queries/mutations) or each yielded value
   (SSE `message` events for streams). Errors use a `{ message, code? }` payload
   serialized as JSON in base mode, or with the codec-aware encoding defined in
   the [Codec specification](codecs.md) when a codec is advertised; stream
   errors are delivered as an SSE `error` event.

## 3. Typed graph model

### 3.1 `ApiTree`

The API tree is the normative, JSON-serializable description of the API
structure exchanged in discovery.

```ts
interface ApiTree {
  entries: ApiNamespace[];
  types: ApiTypeDeclaration[];
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `entries` | `ApiNamespace[]` | Root namespaces exposed by this API. An endpoint path starts with the `name` of one of these entries. |
| `types` | `ApiTypeDeclaration[]` | Named top-level type declarations (interfaces and aliases), including generic declarations. Builtins are not listed here separately; they appear as `builtin` nodes wherever referenced. |

### 3.2 Types

The exact structural model is equivalent to the following TypeScript types:

```ts
type ApiType =
  | { kind: "primitive"; type: "string" | "number" | "boolean" }
  | { kind: "literal"; value: string | number | boolean | null }
  | { kind: "array"; items: ApiType }
  | { kind: "nullable"; type: ApiType }
  | { kind: "union"; types: ApiType[] }
  | { kind: "object"; properties: ApiObjectProperty[] }
  | { kind: "ref"; name: string; params: ApiType[] }
  | { kind: "builtin"; name: string; params: ApiType[] }
  | {
      kind: "function";
      arguments: ApiArgument[];
      returns: ApiType;
    };

interface ApiObjectProperty {
  name: string;
  type: ApiType;
  optional: boolean;
  comment?: string;
}

interface ApiArgument {
  name: string;
  type: ApiType;
  optional: boolean;
  comment?: string;
}

type ApiNode = ApiNamespace | ApiEndpoint;

interface ApiNamespace {
  kind: "namespace";
  name: string;
  path: string[];
  comment?: string;
  children: ApiNode[];
}

interface ApiEndpoint {
  kind: "endpoint";
  type: "query" | "mutation" | "stream";
  name: string;
  path: string[];
  comment?: string;
  arguments: ApiArgument[];
  returns: ApiType;
}

interface ApiTypeDeclaration {
  name: string;
  kind: "interface" | "alias";
  parameters: string[];
  comment?: string;
  properties?: ApiObjectProperty[]; // present for kind: "interface"
  type?: ApiType;                  // present for kind: "alias"
}
```

#### `ApiType` variants

| `kind` | Fields | Meaning |
| --- | --- | --- |
| `primitive` | `type`: `"string" \| "number" \| "boolean"` | Primitive scalar. |
| `literal` | `value`: `string \| number \| boolean \| null` | Singleton literal value. `null` is represented as `{ kind: "literal", value: null }`. |
| `array` | `items`: `ApiType` | Homogeneous array with element type `items`. |
| `nullable` | `type`: `ApiType` | Value of `type` or `null`. (The reference extractor represents a union containing `null` as an outer `nullable` node: it wraps the sole non-null member when there is one, or wraps a `union` when there are several.) |
| `union` | `types`: `ApiType[]` | Union of alternatives; order is preserved. |
| `object` | `properties`: `ApiObjectProperty[]` | Inline structural object type. |
| `ref` | `name`: `string`, `params`: `ApiType[]` | Reference to a named declared type (`interface` or `alias`) in `ApiTree.types`. `params` holds positional generic type arguments and is `[]` for non-generic references. |
| `builtin` | `name`: `string`, `params`: `ApiType[]` | Schema-level builtin leaf type (for example `Date`, `URL`). `params` holds positional generic arguments; `[]` when none. |
| `function` | `arguments`: `ApiArgument[]`, `returns`: `ApiType` | Function signature. Endpoints in the `entries` tree are `ApiEndpoint` nodes, not `function` nodes; function types can still appear inside declared type properties (for example the properties of the `Graph` interface in `types`). |

#### Nodes and declarations

| Type | Fields | Notes |
| --- | --- | --- |
| `ApiNamespace` | `kind: "namespace"`, `name`, `path`, `comment?`, `children` | `name` is the last element of `path`; `children` contains namespaces and endpoints in declaration/reference order. |
| `ApiEndpoint` | `kind: "endpoint"`, `type`, `name`, `path`, `comment?`, `arguments`, `returns` | Arguments are positional and ordered. `type` is `"query"`, `"mutation"` or `"stream"`. `returns` is the plain declared `ApiType`: the result type for a query or mutation endpoint, or the type of each streamed item for a stream endpoint (not `AsyncIterable`; client async iteration is implementation-specific). |
| `ApiTypeDeclaration` | `name`, `kind`, `parameters`, `comment?`, `properties?`, `type?` | `kind: "interface"` carries `properties`; `kind: "alias"` carries `type`. `parameters` lists generic parameter names in positional order (for example `["T"]`); `[]` if non-generic. |

Rules and notes:

- `ApiTree.entries` and every `children` array preserve the order produced by
  the implementation; clients **MUST NOT** rely on a particular ordering for
  lookup (locate nodes by `name`/`path`).
- Every node's `path` is the full path from its entry root, including the entry
  name: root namespace `["Graph"]`, child namespace `["Graph", "todos"]`,
  endpoint `["Graph", "todos", "list"]`.
- An `ApiEndpoint` node discriminates on `kind: "endpoint"` and declares its
  operation type separately in `type: "query" | "mutation" | "stream"`. A
  conforming v1 endpoint **MUST** use one of those three values; missing or
  other `type` values are invalid/non-conforming (§4.3). The `returns` type is
  always a plain declared `ApiType` with no wrapper.
- **Draft target vs current reference schema model:** the wire `type` field and
  its validation rules above are target TGP v1 protocol shape. The current
  `@dldc/ts-api` API tree predates this field and has no `ApiEndpoint.type`
  member; it derives endpoint operation behavior from its implementation-specific
  schema response model (see §4.1 and [Appendix A](#appendix-a-reference-implementation-note)).
- `ApiTypeDeclaration.parameters` names are local to the declaration. When a
  declaration is referenced, the concrete arguments appear positionally in
  `ApiType` `ref.params` (or `builtin.params`). The reference implementation
  preserves the generic reference in extracted type positions rather than
  expanding it into a concrete object, and keeps the generic parameter names
  (`ref` nodes) inside the declaration's own properties.
- A reference to a registered builtin name is emitted as `{ kind: "builtin",
  name, params }`, not as `{ kind: "ref" }`. The reference implementation also
  converts a direct builtin structure to `builtin` with empty `params`; generic
  builtins keep their positional `params`.
- Builtins are schema vocabulary (§7); their wire representation depends on the
  active encoding mode (plain-JSON base or advertised codec from the
  [Codec specification](codecs.md)), not on the builtin node itself.
- The `types` array contains all top-level type declarations in the source
  model, including entries and declarations not reachable from endpoints.
- **Reference implementation extraction detail:** walking `entries` resolves
  aliases and generic type arguments to concrete interfaces/objects; function
  properties become endpoints; object/interface-valued properties become child
  namespaces; other value-typed properties (for example a plain data field) are
  omitted from the namespace tree even though they remain in `types`. An
  interface reference already present on the current namespace ancestry becomes
  an empty namespace node to stop recursion. An entry that does not resolve to
  an interface/object is rejected by the reference extractor. These extraction
  rules are implementation behavior, not additional `ApiTree` fields.

### 3.3 Example

```json
{
  "entries": [
    {
      "kind": "namespace",
      "name": "Graph",
      "path": ["Graph"],
      "children": [
        {
          "kind": "namespace",
          "name": "todos",
          "path": ["Graph", "todos"],
          "children": [
            {
              "kind": "endpoint",
              "type": "query",
              "name": "list",
              "path": ["Graph", "todos", "list"],
              "arguments": [
                {
                  "name": "limit",
                  "type": { "kind": "primitive", "type": "number" },
                  "optional": true
                }
              ],
              "returns": {
                "kind": "array",
                "items": { "kind": "ref", "name": "Todo", "params": [] }
              }
            }
          ]
        }
      ]
    }
  ],
  "types": [
    {
      "name": "Todo",
      "kind": "interface",
      "parameters": [],
      "properties": [
        {
          "name": "id",
          "type": { "kind": "primitive", "type": "string" },
          "optional": false
        },
        {
          "name": "due",
          "type": {
            "kind": "nullable",
            "type": { "kind": "builtin", "name": "Date", "params": [] }
          },
          "optional": true
        }
      ]
    }
  ]
}
```

Here the `Graph` entry contains a `todos` namespace, which contains the `list`
query endpoint with path `["Graph", "todos", "list"]`.

## 4. Endpoint types and transport rules

### 4.1 Endpoint type field

Every `ApiEndpoint` node keeps its node discriminant `kind: "endpoint"` and
declares its operation type in a separate `type` field. TGP v1 defines exactly
three endpoint types: `"query"`, `"mutation"` and `"stream"`.

```json
{
  "kind": "endpoint",
  "type": "query",
  "name": "list",
  "path": ["Graph", "todos", "list"],
  "arguments": [],
  "returns": {
    "kind": "array",
    "items": { "kind": "ref", "name": "Todo", "params": [] }
  }
}
```

| Endpoint `type` | Meaning | `returns` |
| --- | --- | --- |
| `"query"` | Read operation; callable with `POST` in core (GET is defined by the optional URL encoding specification). | The result type returned by the endpoint. |
| `"mutation"` | Write operation; callable with `POST`. | The result type returned by the endpoint. |
| `"stream"` | Streaming operation; callable with `POST` and SSE. | The type of each streamed item, not an `AsyncIterable`; client async iteration is implementation-specific. |

Rules:

- The endpoint `type` value set is **fixed by protocol version 1**; it is not
  configurable and no other values have v1 semantics.
- A conforming v1 endpoint **MUST** have `type` equal to `"query"`, `"mutation"`
  or `"stream"`. Missing, `null`, non-string or unknown values make the endpoint
  non-conforming (§4.3).
- The server **MUST** read endpoint behaviour from the endpoint's `type` field
  and enforce the transport rules in §4.2. Clients read the endpoint type from
  the endpoint node in discovery (or from the schema type when known).
- `returns` is always a plain declared `ApiType` with no wrapper. For query and
  mutation endpoints it is the result type carried on the wire as one encoded
  value; for stream endpoints it is the type of each streamed item, each encoded
  independently as an SSE `message` event. No `{ data: ... }` wrapper is added
  by the protocol.
- How an endpoint's `type` is expressed in a particular schema authoring
  language or parser is outside the scope of this protocol; only the wire
  `ApiEndpoint.type` field and its allowed values are specified.

**Draft target vs current reference implementation:** the wire
`ApiEndpoint.type` field and type-based validation are target TGP v1 behavior.
Current `@dldc/ts-api` predates them: its `ApiEndpoint` has no `type` field, and
its server and client derive endpoint operation behavior from the
implementation-specific schema response model rather than from this wire field
(see [Appendix A](#appendix-a-reference-implementation-note)).

### 4.2 Base transport rules by type

For an endpoint with a valid `type` value, a core server **MUST** apply the
following base rules before reading arguments or executing the endpoint:
all endpoint types use `POST`; the optional URL encoding specification widens
`query` to allow `GET` when implemented.

| Endpoint type | Allowed method | Streaming `Accept` | Response | Violations |
| --- | --- | --- | --- | --- |
| `query` | `POST` in core (`GET` or `POST` with URL encoding extension) | Must **not** request streaming (`Accept` containing `text/event-stream`) | `200` JSON encoded result | Bad method → `405`; streaming requested → `406` |
| `mutation` | `POST` only | Must **not** request streaming | `200` JSON encoded result | Bad method → `405`; streaming requested → `406` |
| `stream` | `POST` only | **Must** request streaming (`Accept` includes `text/event-stream`) | `200` `text/event-stream` SSE | Bad method → `405`; missing streaming `Accept` → `406` |

Protocol error conditions, type-based message wording and check order
(JSON-encoded error payload, status as shown):

| Endpoint type | Condition | Status | `message` |
| --- | --- | --- | --- |
| `query` | `Accept` includes `text/event-stream` | `406` | `Only stream endpoints can be streamed` |
| `query` | method is not `POST` in core | `405` | `Query endpoints only accept POST requests` |
| `mutation` | method is not `POST` | `405` | `Mutation endpoints only accept POST requests` |
| `mutation` | `Accept` includes `text/event-stream` | `406` | `Only stream endpoints can be streamed` |
| `stream` | method is not `POST` | `405` | `Stream endpoints only accept POST requests` |
| `stream` | `Accept` does not include `text/event-stream` | `406` | `Stream endpoints must be called with Accept: text/event-stream` |

The message column specifies protocol wording. The current reference
implementation follows the same status codes and check order for recognized
endpoints and the same mutation/stream conditions, but it already accepts both
`GET` and `POST` for query endpoints, emits legacy schema-model wording for
these errors, and derives endpoint operation behavior from its
implementation-specific schema model rather than from `ApiEndpoint.type`.

When the URL encoding extension is implemented for query endpoints, query
method validation accepts `GET` or `POST` and uses the corresponding
GET/POST wording defined in the
[URL encoding specification](url-encoding.md#4-url-encoding-conformance).

The protocol check order is as listed: for query endpoints streaming is checked
before method; for mutation and stream endpoints method is checked before
streaming. Endpoint-type validation runs before argument parsing, body-size/
URL-size checks and endpoint execution. The current reference implementation
follows this check order for endpoints whose schema-derived response model it
recognizes; it does not validate `ApiEndpoint.type`. For endpoint `405` responses the
reference implementation does not set an `Allow` header (unlike discovery `405`,
which does; §5.1).

### 4.3 Invalid or missing endpoint type

TGP v1 assigns no semantics to endpoints whose `type` is missing, is not a
string, or is not one of `"query"`, `"mutation"` or `"stream"`. Such endpoints
are non-conforming v1 endpoints.

- A conforming v1 server **MUST NOT** expose an endpoint node with a missing or
  invalid `type` value.
- A conforming v1 client **MUST NOT** guess an endpoint type from `returns`,
  builtin names or request shape; when discovery contains such an endpoint it
  **MUST** reject the discovery document as non-conforming or refuse to invoke
  that endpoint.
- The `returns` type of an endpoint does not determine its endpoint type. Any
  `ApiType` variant may appear in `returns` regardless of whether the endpoint
  is a query, mutation or stream.

For an **unknown endpoint path** (a path not corresponding to a callable
endpoint), TGP v1 does not define a dedicated `404` response. The reference
implementation looks up the path, fails inside its engine, and maps
client-caused engine errors (such as invalid entry or argument validation) to
`400` and other errors to `500`, subject to the general error mapping in §6.8.
Routers that return their own `404` outside the handler are deployment
behavior; a canonical `404` remains an open question (§9).

## 5. Discovery

### 5.1 Endpoint and request

Discovery is served on `GET` at the API base URL with **no endpoint path**.
If the API is mounted at `basePath` (for example `/api`), discovery is
recognized at the normalized prefix itself, with or without a trailing slash:
`GET /api` and `GET /api/`. When mounted at the root (`basePath` omitted or
`/`), `GET /` (or the origin URL) is discovery.

- **Method:** only exact `GET` is allowed. Any other method (`POST`, `PUT`,
  `PATCH`, `DELETE`, `HEAD`, `OPTIONS`, etc.) on the discovery URL **MUST**
  return `405` with header `Allow: GET` and a plain JSON body. The reference
  body is:

  ```json
  { "message": "Standard discovery endpoint only accepts GET requests" }
  ```

  This `405` is plain JSON independent of any endpoint codec and is not
  codec-wrapped.
- **Success:** `200` with `Content-Type: application/json` and the discovery
  document as the entire body. No codec envelope, no AQF, no endpoint path.
- **Plain JSON:** the discovery document **MUST** always be plain JSON,
  independent of any endpoint codec (`"web"` or `"json"`). A client **MUST** be
  able to parse and validate discovery before knowing or using the endpoint
  codec. Base discovery does not require a `codec` field; absence of `codec`
  selects plain-JSON base behaviour.
- **Context:** discovery bypasses endpoint execution, request-scoped context
  hooks and the endpoint codec. The reference implementation serves discovery
  before delegating any other request to the web transport.

### 5.2 Document shape

The core protocol version 1 defines the discovery document as:

```ts
interface DiscoveryV1 {
  protocolVersion: 1;
  api: ApiTree;
}
```

```json
{
  "protocolVersion": 1,
  "api": {
    "entries": [],
    "types": []
  }
}
```

| Field | Type | Rules |
| --- | --- | --- |
| `protocolVersion` | JSON number | **MUST** be exactly `1`. It is a number, not a string; `1` and `1.0` parse to the same JSON number. Clients **MUST** reject a missing, non-number or non-1 value. |
| `api` | `ApiTree` | The API tree described in §3; **MUST** be an object with array members `entries` and `types`. |

The core document is **minimal**: v1 core does not include a codec
implementation, custom type/tag list, builtins registry, separate endpoint-type
map, package version or additional metadata. Endpoint types are declared on each
endpoint node's `type` field; the endpoint-type value set, HTTP/SSE framing and
builtin vocabulary are fixed by the protocol version. A core-only server
**MUST** emit only `protocolVersion` and `api` in a v1 document.

**Companion extension fields:** companion specifications define optional
additional top-level fields. The [Codec specification](codecs.md) defines the
optional `codec` field (`"web"` or `"json"`); when present, discovery is
`{ protocolVersion, codec, api }`. A server that does not advertise a codec
uses the plain-JSON base. A core client **MUST NOT** require `codec` in
discovery.

**Draft layering vs reference implementation:** optional `codec` and the
two-field core discovery are draft protocol-layering capabilities, not current
`@dldc/ts-api` behavior. The current reference implementation always advertises
`codec` (default `"web"`) and its client requires a valid `codec` field; see
§5.3 and [Appendix A](#appendix-a-reference-implementation-note).

**Forward compatibility for clients:** a client **MUST** accept additional
unknown top-level fields in a valid v1 discovery document and ignore fields it
does not understand for core behaviour (the reference client preserves them on
the returned object). A v1 server **MUST NOT** require clients to understand
extra fields outside the companion specifications it implements.

### 5.3 Client discovery validation

A client **MUST** fetch discovery with `GET` at the API base URL and validate
it before issuing endpoint calls. Reference client transport behaviour:

- Sends `Accept: application/json` when the caller did not supply an `Accept`
  header; forces method `GET`.
- Non-2xx responses become transport errors carrying `status`, `statusText`,
  `body`, optional `code` and `message` (extracted as in §6.8; discovery errors
  are parsed as plain JSON, without a codec). A body like
  `{ "message": "nope", "code": "NOT_FOUND" }` yields message `nope` and code
  `NOT_FOUND`; non-JSON/non-message bodies fall back to
  `HTTP error! status: <status>`.
- Malformed JSON is rejected as an invalid discovery document (reference
  message: `Invalid standard discovery document: malformed JSON`).
- Core field validation order and reference messages (a codec-aware client
  inserts `codec` validation before `api`):
  1. non-object document → `Invalid standard discovery document`
  2. missing `protocolVersion` → `Invalid standard discovery document: missing protocolVersion`
  3. `protocolVersion` not a number → `Invalid standard discovery document: protocolVersion must be a number`
  4. `protocolVersion !== 1` → `Unsupported standard protocol version <n> (expected 1)`
  5. `api` missing or not an object with array `entries` and `types` → `Invalid standard discovery document: missing api tree`
- **Draft protocol behavior:** a core protocol client treats an absent `codec`
  as valid and uses plain-JSON base behaviour; a client implementing the
  [Codec specification](codecs.md#22-discovery-validation-and-codec-selection)
  validates `codec` when present and rejects invalid values. Accepting an absent
  `codec` is draft protocol-layering behavior, **not** current reference
  behavior: the current `@dldc/ts-api` client always requires a valid `codec`
  field (non-empty string in the closed enum), validates it after
  `protocolVersion` and before `api`, and rejects an absent `codec` with
  `Invalid standard discovery document: codec must be a non-empty string`
  (messages in [codecs.md](codecs.md#22-discovery-validation-and-codec-selection)).
- The reference client validates only top-level fields and the array members of
  `api`; it does not deeply validate every node/type inside `api` before use. A
  client consuming untrusted discovery **SHOULD** perform deeper structural
  validation (§8.5).

### 5.4 Caching

- Discovery for a given API tree, protocol version and active companion-spec
  configuration (such as an advertised codec) is static within a server
  configuration and **MAY** be cached.
- Servers **SHOULD** return the same valid v1 document for repeated discovery
  requests until the API or companion-spec configuration changes. The reference
  implementation generates the API tree once per engine and caches discovery
  in memory per engine and per codec identity (its discovery always advertises
  a codec). It emits no `Cache-Control`, `ETag` or `Last-Modified` header, so
  HTTP-layer caching is left to deployment configuration.
- Clients **MAY** cache the discovery document and **SHOULD** provide a way to
  refresh it when the server's API or companion-spec configuration may have
  changed. The reference client fetches discovery lazily once per client through
  a shared in-flight promise (so concurrent first calls do not duplicate the
  request), caches the result, and offers an explicit force-refresh that
  replaces the cached document, selected codec and cached endpoint metadata
  derived from discovery; a failed lazy discovery clears the pending request so
  a later attempt can retry.
- Caching discovery is an optimization. A client **MUST NOT** assume discovery
  can never change across sessions or after a refresh (the advertised codec may
  differ or be added/removed).

### 5.5 Exposure warning

Discovery exposes the **full API structure**: entry names, namespaces, endpoint
names/paths, argument names and types, result types, named type declarations
and comments. Deployments that must not expose internal operations, type
details or comments **MUST** protect the discovery URL (for example with the
same authentication/network policy as the API, or by serving a reduced graph)
and **MUST NOT** place secrets in schema names or comments. TGP v1 does not
define an authentication or discovery-reduction mechanism.

## 6. Endpoint addressing and HTTP transport

### 6.1 Endpoint URL and path decoding

An endpoint is addressed by:

```
<apiBaseUrl without trailing slash>/<encodedSegment1>.<encodedSegment2>...
```

where the segments are the endpoint's `path` array in order (for example
`["Graph", "users", "byId"]` → `/api/Graph.users.byId`).

- Each path segment **MUST** be encoded as a URL path component (the reference
  client uses JavaScript `encodeURIComponent`), and segments are joined with
  the literal `.` separator.
- The client strips a trailing `/` from the API base URL pathname before
  appending `/` and the encoded path. Arguments are not part of the path.
- The server strips the configured `basePath` prefix when the pathname equals
  it or starts with it followed by `/` (normalizing a missing leading slash and
  trailing slashes), strips leading `/` characters from the remaining pathname,
  splits the remainder on `.`, and applies percent-decoding to each segment. An
  empty remainder yields the empty path `[]` (in standard discovery, the base
  URL itself is discovery, not an endpoint).
- **Reference implementation detail / limitation:** because `.` is unreserved
  in `encodeURIComponent`, a path segment that itself contains `.` is not
  escaped by the reference client and would be split by the server. Implementers
  **SHOULD** avoid dots inside individual endpoint/namespace names until this
  is resolved (§9). Empty segments and trailing slashes are likewise not
  special endpoint aliases.

Examples:

| Path | Relative URL |
| --- | --- |
| `["Graph", "todos", "list"]` | `/api/Graph.todos.list` |
| `["Graph", "aQuery"]` | `/api/Graph.aQuery` |
| `["Graph", "hello world"]` | `/api/Graph.hello%20world` |

### 6.2 Base request summary

| Endpoint type | Method | `Accept` | `Content-Type` | Body | Success response |
| --- | --- | --- | --- | --- | --- |
| `query` | `POST` (core; optional URL encoding spec also permits `GET`) | Client sets no default `Accept` | `application/json` | Body = JSON text of the arguments array (plain JSON in base mode, or `codec.encode(args)` when a codec is advertised) | `200` JSON body = JSON text of the result (`codec.encode(result)` when a codec is advertised) |
| `mutation` | `POST` | Client sets no default `Accept` | `application/json` | Body = JSON text of the arguments array (plain JSON in base mode, or `codec.encode(args)` when a codec is advertised) | `200` JSON body = JSON text of the result (`codec.encode(result)` when a codec is advertised) |
| `stream` | `POST` | `text/event-stream` | `application/json` | Body = JSON text of the arguments array (plain JSON in base mode, or `codec.encode(args)` when a codec is advertised) | `200` `text/event-stream` SSE events |

Details and exact rules:

- **Arguments are positional.** `args` is always a JSON array in endpoint
  argument order. In the plain-JSON base, the body is that array serialized as
  JSON. When a codec is advertised, `codec.encode(args)` encodes the whole
  array as one value ([Codec specification](codecs.md)). The body is **not**
  `{ path, args }`; the path is in the URL.
- **POST body:** the client **MUST** send JSON text of the arguments array
  (plain JSON in base mode, or `JSON.stringify(codec.encode(args))` when a codec
  is advertised) with method `POST`. The client **MUST** set
  `Content-Type: application/json` unless the caller deliberately overrides it.
  The server reads the body as UTF-8 text, parses it as JSON (malformed JSON →
  `400`/`InvalidJson` or stream error event), applies `codec.decode` to the
  parsed value when a codec is advertised, and **MUST** require the resulting
  value to be an array; otherwise it rejects the request (reference: `400`,
  `Request body must be a JSON array of args`, or SSE `error` event for
  streams). A missing/empty body is invalid JSON.
- **GET query:** base core does not define GET calls; query endpoints use POST.
  The optional [URL encoding specification](url-encoding.md) permits AQF-encoded
  `GET` URLs for query endpoints with POST fallback.
- **Streaming detection:** the server considers a request streaming when its
  `Accept` header value contains the substring `text/event-stream` (the
  reference check is a case-sensitive substring check on the header value).
  The stream client **MUST** send `Accept: text/event-stream`.
- **Content-Type strictness:** the reference server does not check or require
  `Content-Type` on requests, and does not require `Accept` for query/mutation
  endpoints. Clients **MUST NOT** rely on that leniency; conforming clients send
  the headers in the table. Strict rejection of wrong `Content-Type` is not
  specified in v1 (§9).
- **Request header override:** the reference client merges caller-supplied
  `init.headers` over its default headers; caller-supplied `init` options such
  as `signal` are forwarded, while the method and request body (where
  applicable) are set by the transport.

### 6.3 JSON success responses

For query and mutation endpoints:

- Status is `200`.
- Header `Content-Type: application/json`.
- Body is JSON text of the result: in plain-JSON base mode, the result
  serialized with ordinary JSON serialization; when a codec is advertised,
  `JSON.stringify(codec.encode(result))` as text. If the serializer yields
  `undefined` (JavaScript), the reference server sends the JSON literal `null`.
  A serialization or encoding failure is handled as a `500` error (§6.8).
- There is no extra envelope beyond the active encoding. In base mode a plain
  value `42` is `42`; codec envelopes are defined in the
  [Codec specification](codecs.md).
- The reference server does not set explicit caching headers on endpoint
  responses.

### 6.4 SSE streaming responses

A stream endpoint returns `200` with `Content-Type: text/event-stream` and these
reference headers:

```http
Content-Type: text/event-stream
Cache-Control: no-cache
Connection: keep-alive
X-Accel-Buffering: no
```

Each item yielded by the endpoint is serialized/encoded with the active
encoding and sent as an SSE event:

```
event: message
data: <JSON text of the item's encoded value>

```

- **Encoding:** in plain-JSON base mode, `data` is the JSON serialization of
  the item; when a codec is advertised, `data` is `JSON.stringify(codec.encode(item))`
  ([Codec specification](codecs.md)).
- The canonical event name is `message`, serialized as `event: message`.
- `data` is the JSON serialization of the encoded value (the same
  `JSON.stringify` semantics as §6.3, with `null` if `undefined`). Line breaks
  in the data string are split into multiple `data: ` lines; ordinary JSON
  encoding does not contain literal line breaks.
- Events are separated by a blank line. The reference server emits no `id`,
  `retry`, comment or keep-alive events.
- **Client acceptance:** a client **MUST** accept the canonical `event:
  message` events and **MUST** also treat events with no `event` field (the
  SSE default event type `message`) as messages. The reference client treats any
  event whose name is not `error` as a message event, parses its `data` as JSON
  and applies `codec.decode` when a codec is advertised; an empty `data` value
  on a non-error event is ignored. Clients adjust to CRLF/CR/LF line endings,
  ignore lines beginning `:`, join multiple `data:` fields with `\n`, parse
  `event`, `data` and ignore `id`/`retry` fields for delivery.
- **Stream errors:** an error before or during iteration is delivered as an
  SSE event with name `error`:

  ```
  event: error
  data: <encoded error payload>

  ```

  The data is the encoded `{ message, code? }` payload (plain JSON in base
  mode, or codec-aware encoded with the safe JSON fallback in the
  [Codec specification](codecs.md)). The HTTP status remains `200` once an SSE
  response has started; a client **MUST** treat an `error` event as a failed
  stream and throw/surface an error carrying the message and optional `code` and
  `body`. If the `error` event data is empty, the reference client uses
  `Stream error`; if it is non-JSON text, it uses the raw text as the message
  and body; if decoding fails, it extracts fields from the raw parsed JSON.
- **Pre-stream errors:** `405`/`406` endpoint-type violations are returned as
  JSON before streaming starts. `413` body-size violations (and `414` URL-size
  violations when the URL encoding extension is used) are also returned as JSON
  with their status even when the request asks for `text/event-stream` (§6.6).
  Other argument parsing/decoding errors for a streaming request become an SSE
  `error` event with HTTP `200`. Errors thrown while encoding an individual
  stream item are caught by the SSE producer and emitted as an `error` event
  after any already-emitted values.
- **Cancellation/backpressure:** the reference server's stream is a
  `ReadableStream` driven by an async iterator; stopping consumption closes/
  cancels through the underlying stream/iterator mechanics. TGP v1 does not
  define resumable streams (`Last-Event-ID`), heartbeats or event IDs (§9).

### 6.5 Server request processing order

The protocol server processes a core endpoint request in this order (useful for
predicting which status wins when multiple problems exist):

1. Decode the URL path and determine endpoint type from the endpoint's `type`
   field in the schema/discovery.
2. Check endpoint type vs method and streaming `Accept` → `405`/`406` JSON error
   response (base plain JSON, or codec-encoded when a codec is advertised).
3. Read arguments:
   - `POST` (body-carrying): enforce server `maxBodyBytes` (default
     `1,048,576` bytes = 1 MiB) using declared `Content-Length` and actual
     streamed byte count → `413`; parse JSON, apply `codec.decode` when a codec
     is advertised, require a JSON array.
   - With the URL encoding extension, `GET` is also possible for query
     endpoints: check full URL string length → `414`; parse AQF query (or `[]`
     if empty), decode args (with the advertised codec when present), require
     array ([URL encoding specification](url-encoding.md)).
4. If argument reading failed:
   - `413` (and `414` when GET is used) **always** return a JSON error response
     with that status, even if streaming was requested;
   - otherwise if streaming was requested, return an SSE `200` response with an
     `error` event;
   - otherwise return JSON `400` error response.
5. Execute:
   - streaming request: `200` SSE stream; errors during execution/validation/
     encoding become `error` events;
   - non-streaming: run endpoint, serialize/encode result, return `200` JSON;
     engine errors classified as client errors (invalid entry/argument
     validation) map to `400`, all other execution/output-validation/encode
     errors map to `500`.

The current reference web/standard handler follows this ordering, but it always
selects a codec (there is no plain-JSON codec-less base mode), already supports
GET query decoding for query endpoints, and derives endpoint operation behavior
from its implementation-specific schema model rather than the draft
`ApiEndpoint.type` field.

### 6.6 Status codes

| Status | Where | Cause | Code / body notes |
| --- | --- | --- | --- |
| `200` | discovery, query/mutation result, SSE stream | Success | Discovery plain JSON; endpoint result JSON; SSE `text/event-stream` |
| `400` | endpoint (non-streaming) or SSE error event | Malformed JSON body | `message: "Invalid JSON body"`, `code: "InvalidJson"` |
| `400` | endpoint (non-streaming) or SSE error event | Decoded arguments are not an array | Payload `{ message, code? }`; reference message `Request body must be a JSON array of args`; codec-specific decode errors are defined in the [Codec specification](codecs.md) and surface with `400` or SSE error event |
| `400` | endpoint | Invalid entry or argument validation failure (client-caused engine error) | Payload `{ message, code? }`; reference validation message like `Invalid arguments passed to root.Graph.aQuery` |
| `405` | endpoint | Disallowed HTTP method for endpoint type | JSON error payload; reference does not add `Allow` |
| `405` | discovery | Non-`GET` on discovery URL | Plain JSON `{ "message": "Standard discovery endpoint only accepts GET requests" }` + `Allow: GET`; not codec-encoded |
| `406` | endpoint | Query or mutation endpoint called with streaming `Accept`, or stream endpoint called without it | JSON error payload (protocol messages in §4.2; current reference uses older schema-model wording) |
| `413` | endpoint | POST body exceeds server `maxBodyBytes` | `message: "Request body exceeds the maximum size of <N> bytes"`, `code: "PayloadTooLarge"`; returned as JSON even for streams |
| `500` | endpoint (non-streaming) or SSE error event | Resolver exception, invalid resolved output, or serialization/encode failure | JSON error payload / SSE `error` event; code is included if the error carries a `code` |

The URL encoding specification defines `414` (`UriTooLong`) for GET request URL
length violations; it does not apply to the core POST-only base transport.

Reference status rules on the server come from the web transport: engine errors
tagged as client errors (`GraphClientErreur`: validation and invalid entry) map
to `400`; everything else thrown by execution, output validation or result
encoding maps to `500`. `parseJsonText` invalid JSON has status `400`/code
`InvalidJson`. For discovery, non-2xx responses from arbitrary servers are
surfaced by `fetchDiscovery` as transport errors (§5.3).

### 6.7 Default limits and options

The following limits are **reference-implementation defaults**, not fixed wire
constants for v1. Implementations **MAY** configure different limits and
**SHOULD** document them; matching these defaults when no limit is configured
maximizes interoperability:

| Limit | Default | Measured on | Reference behavior / option |
| --- | --- | --- | --- |
| Server request body size | `1 MiB` = `1,048,576` bytes | UTF-8 body bytes (declared `Content-Length` if present, and actual streamed bytes) | Exceeded → `413` `PayloadTooLarge` JSON error. Server option `maxBodyBytes`. |

Exact comparison in the reference implementation is strict greater-than:
bodies larger than the limit (`>`). Limits for GET URLs and AQF parsing are
defined in the [URL encoding specification](url-encoding.md); web codec
depth/node limits are defined in the [Codec specification](codecs.md).

### 6.8 Error payload shape and base encoding

Error payloads have this shape:

```ts
interface ErrorPayload {
  message: string;
  code?: string;
}
```

- `message` is required and is a human-readable string. `code` is optional and
  included only when a non-empty string code is available from the underlying
  error: for `CodecErreur`, its `code` field; otherwise an error object's
  non-empty string `code` property. Only `message` and `code` are serialized:
  structured error fields such as codec `tag` or `path` are not sent as
  separate members (their text may still appear inside `message`).
- Error responses use `Content-Type: application/json` (unless the response has
  already switched to SSE, where an `error` event carries the same payload
  encoded as event data).
- **Base encoding:** in plain-JSON base mode, error payloads are serialized as
  `JSON.stringify(payload)`; if that fails, the server falls back to the literal
  JSON text `{"message":"Internal server error"}` while preserving the HTTP
  status. When a codec is advertised, codec-aware encoding with safe JSON
  fallback is defined in the [Codec specification](codecs.md#6-codec-aware-errors).
- Discovery errors (non-2xx discovery, invalid discovery JSON) are plain JSON
  and do **not** use the endpoint error path.

**Client handling of non-2xx endpoint responses (base semantics):**

1. Read response text; attempt `JSON.parse`. If parsing fails, body is the raw
   text; message falls back to `HTTP error! status: <status>`, no `code`.
2. If parsed JSON is an object, extract non-empty string `message` / `code`
   fields; use the parsed value as the error body.
3. Construct a transport error with `message` (extracted `message` or
   `HTTP error! status: <status>`), `status`, `statusText`, optional `code`,
   `body` and the `Response` object.
4. For SSE `error` events, the same JSON parse/extraction applies, but there is
   no HTTP status on the resulting stream error (`status` is absent) and an
   empty payload yields `Stream error`.

When a codec is advertised, client error response parsing uses the selected
codec with safe raw-JSON fallback as specified in the
[Codec specification](codecs.md#6-codec-aware-errors).

### 6.9 Request size and read details

- **Body limit:** the reference server first checks a declared numeric
  `Content-Length` header (`> maxBodyBytes` rejects immediately), then streams
  the body and rejects as soon as accumulated bytes exceed the limit. The body
  is decoded as UTF-8 text. Content-Length smaller than actual size does not
  bypass the streaming check.
- **Malformed path percent-encoding** in the request URL is a server error in
  the reference implementation (the path decoder is outside the argument error
  handling); clients must send percent-encoded path segments.
- **Query strings on POST endpoints:** the server reads arguments from the body
  for POST methods and ignores the URL query string. GET query handling for
  query endpoints is defined by the [URL encoding specification](url-encoding.md).

## 7. Builtins and schema values

### 7.1 Builtins are schema vocabulary, not wire metadata

A builtin is a schema-level leaf type. In `ApiTree` it appears only as:

```json
{ "kind": "builtin", "name": "<builtinName>", "params": [] }
```

with generic arguments, when any, in `params` (for example a single positional
type argument has `params: [{ "kind": "ref", "name": "Todo", "params": [] }]`).

- Builtins are **validation/schema-only**. They carry no serialization rule,
  endpoint-type metadata, codec tag name or wire representation in the API tree
  or discovery.
- Endpoint type is declared on the `ApiEndpoint` node's `type` field (§4), not
  by the `returns` type or a builtin name. Builtin names have no transport
  semantics in v1.
- `ApiTree` has no separate `builtins` registry: builtins appear embedded in
  `ApiType` nodes wherever the schema references them. `types` contains only
  declared interfaces/aliases.

### 7.2 Standard builtins

TGP v1 defines these twelve standard schema builtin names. (The current
reference standard preset also contains its own implementation-specific schema
entries outside this v1 standard builtin set.)

| Builtin name | Role / schema meaning | Base plain-JSON representation |
| --- | --- | --- |
| `Date` | JavaScript `Date` | Ordinary JSON serialization (typically ISO string via `toJSON`; runtime `Date` is lost) |
| `BigInt` | JavaScript `bigint` | Not representable in ordinary JSON: `JSON.stringify` throws `TypeError` |
| `URL` | `URL` object | Ordinary JSON serialization (typically the href string; runtime `URL` is lost) |
| `RegExp` | `RegExp` object | Ordinary JSON serialization (often `{}`; runtime `RegExp` is lost) |
| `Temporal.Instant`, `Temporal.ZonedDateTime`, `Temporal.PlainDateTime`, `Temporal.PlainDate`, `Temporal.PlainTime`, `Temporal.PlainYearMonth`, `Temporal.PlainMonthDay`, `Temporal.Duration` | Temporal values of the eight kinds | Ordinary JSON serialization (not preserved; may fail or lose the runtime type) |

The eight `Temporal.*` entries and the four other builtins make twelve schema
builtins. Runtime `undefined` is not a schema builtin; under plain-JSON base
serialization it follows ordinary JSON semantics (dropped as an object property,
becomes `null` in an array, and is not a JSON root value). The
[Codec specification](codecs.md#7-builtin-wire-representation) defines the wire
representation of these builtins under each standard codec.

Standard builtins are validation-only in the standard preset: `Date`, `BigInt`,
`URL`, `RegExp` and Temporal builtins validate runtime instances. Wire encoding
is performed solely by ordinary JSON serialization in base mode, or by the
selected codec when one is advertised, based on runtime values.

### 7.3 Custom builtins and value representability

The protocol does not define a builtin registry in discovery, and schemas in
the reference implementation may add custom builtins (or override/remove
standard entries) for validation/schema purposes. Adding a builtin does **not**
extend the wire protocol or define a serialization:

- A custom builtin is just a schema leaf with a name and optional generic
  `params`; clients see the name in discovery and treat it based on their own
  typing/validation knowledge (an unknown builtin name is still a valid leaf
  for transport; it does not change wire framing).
- **Values MUST be representable by the active encoding.**
  - In plain-JSON base mode, values follow ordinary JSON serialization:
    non-JSON values can lose their runtime type (for example a class instance
    arrives as a plain object) and create a client type mismatch with the
    schema; BigInt and cycles can fail JSON serialization.
  - With the `"json"` codec, values pass through JSON as-is; see the
    [Codec specification](codecs.md#4-json-identity-codec) for the same
    consequences.
  - With the `"web"` codec, only plain JSON values and the seven fixed tagged
    runtime types are supported; unsupported runtime values throw `CodecErreur`,
    which the server surfaces as `500` or a stream error event
    ([Codec specification](codecs.md#5-web-strict-codec)).
- The protocol's wire vocabulary is **plain JSON in the core base, or codecs
  when the codec extension is used, not builtins**. A builtin name such as
  `Point` does not tell a codec how to encode a `Point`; there is no standard
  wire tag for custom builtins in v1. Non-standard custom wire types require a
  non-standard codec/custom tag mechanism and are outside TGP v1.
- Correctness of schema/values remains server-authoritative: clients can use
  discovery for typing and wire decisions, but servers validate arguments and
  (by default in the reference implementation) resolved outputs against the
  schema.

## 8. Versioning and conformance

### 8.1 Protocol version and token validation

- **`protocolVersion` token:** v1 discovery **MUST** contain the JSON number
  `1`. Clients **MUST** reject a missing field, non-number value (including
  string `"1"`), or any numeric value other than `1`. There is no minor-version
  field or content negotiation in v1; incompatible changes require a new
  protocol version.
- **Endpoint type token:** every `ApiEndpoint`'s `type` field **MUST** be the
  string `"query"`, `"mutation"` or `"stream"`; the allowed values are fixed by
  version 1 and cannot be extended or overridden. A missing or other value makes
  the endpoint non-conforming (§4.3).
- **Discovery stability:** v1 core fixes the minimal two-field discovery
  document (`protocolVersion`, `api`), endpoint types, HTTP/SSE framing and
  builtin vocabulary. Companion specifications fix their own optional additions
  and tokens: the [Codec specification](codecs.md) defines the closed `codec`
  token, codec tags and codec error vocabulary; the
  [URL encoding specification](url-encoding.md) defines AQF tokens and GET query
  encoding. The document advertises only the codec name (when the codec
  extension is used) and API graph, not an implementation package version.
  Clients **MUST** accept additional unknown top-level discovery fields for
  forward compatibility (§5.2), but v1 servers **MUST NOT** rely on extra fields
  outside the companion specifications they implement to alter v1 behaviour.

### 8.2 Minimal discovery and optional caching

- Discovery is minimal: a core v1 server emits exactly `protocolVersion` and
  `api`. Endpoint types are carried on endpoint nodes in `api`; the
  endpoint-type value set, tag list and HTTP/SSE behaviour are fixed by the
  version rather than repeated. The codec extension adds only the `codec` field
  when used ([Codec specification](codecs.md#2-discovery-and-codec-selection)).
- Server caching is optional; reference behavior is in-memory per engine and
  codec identity (the reference always advertises codec) with no explicit HTTP
  cache headers (§5.4). Client caching is optional; clients **SHOULD** support
  refresh and **MUST NOT** assume the codec or API cannot change after a
  refresh.

### 8.3 Server conformance checklist

A conforming TGP v1 core server:

- **MUST** serve `GET` discovery at the API base URL with no endpoint path and
  accept a trailing slash on the base path; response **MUST** be plain JSON
  containing `protocolVersion: 1` and a valid `api` tree. A core-only server
  **MUST** emit only those two fields; a server implementing the codec extension
  also emits `codec` as specified in the [Codec specification](codecs.md)
  (§5.2).
- **MUST** reject non-`GET` discovery requests with `405`, `Allow: GET` and
  plain JSON body; discovery **MUST NOT** be codec-wrapped.
- **MUST** address endpoints by base path + dot-joined percent-encoded segments
  and decode them accordingly.
- **MUST** emit a valid `kind: "endpoint"` node with `type` equal to `"query"`,
  `"mutation"` or `"stream"` for every exposed endpoint, and enforce the base
  transport rules from that `type` field: query POST JSON; mutation POST-only
  JSON; stream POST-only SSE with `text/event-stream`; violations `405`/`406`
  before execution (the URL encoding extension optionally widens query to
  GET/POST and defines its own conformance in [url-encoding.md](url-encoding.md)).
- **MUST** parse POST args from a JSON body containing the arguments array (plain
  JSON in base mode; codec-encoded when the codec extension is advertised) and
  **MUST** require the decoded value to be an array, otherwise reject.
- **MUST** return success results as `200` JSON text of the result
  (query/mutation), or `200` `text/event-stream` SSE with canonical
  `event: message` events whose `data` is JSON of the item; unnamed message
  events are client-accepted but canonical server output names `message`.
- **MUST** deliver stream errors as SSE `event: error` with encoded
  `{ message, code? }` (HTTP 200 once streaming), and non-streaming errors as
  JSON `{ message, code? }` with the statuses in §6.6. `413` pre-stream limit
  errors are JSON with their status even for stream requests.
- **SHOULD** encode error payloads safely as in §6.8 (plain JSON in base mode,
  or codec-aware with safe fallback when the codec extension is implemented;
  never fail to produce an error body).
- **SHOULD** enforce bounded body limits; the reference default is
  `maxBodyBytes = 1 MiB` (configurable). Limits for GET URLs/AQF and codec
  depth/nodes are defined in the companion specifications.
- **MUST NOT** emit custom codec tags/custom codec names or promise
  serialization for custom builtins in v1; endpoints with a missing or invalid
  `type` are non-conforming and outside v1 semantics (§4.3). If the codec or URL
  encoding extensions are implemented, the corresponding companion
  specification's conformance rules also apply.

### 8.4 Client conformance checklist

A conforming TGP v1 core client:

- **MUST** fetch discovery with `GET` at the base URL (no endpoint path),
  validate the document structure, and reject non-1 `protocolVersion`. Under
  this draft protocol, absence of `codec` is valid and selects plain-JSON base
  behaviour; if the client implements the codec extension, it validates and
  uses `codec` as specified in the [Codec specification](codecs.md). (The
  current reference client always requires `codec`; see §5.3.)
- **MUST** read each endpoint's type from its `type` field
  (`"query"`/`"mutation"`/`"stream"`) in discovery/schema, **MUST NOT** infer it
  from `returns` or builtin names, and **MUST** use base transport: query POST;
  mutation POST; stream POST with `Accept: text/event-stream`. If `type` is
  missing or not one of those three values, the client **MUST** reject the
  discovery document as non-conforming or refuse to invoke that endpoint.
- **MUST** send JSON request bodies containing the arguments array (plain JSON
  in base mode, or the codec-encoded args array when a codec is advertised; not
  `{path,args}`) with `Content-Type: application/json`, parse JSON endpoint
  responses as text containing the result, and parse SSE values/error events as
  specified (accept canonical `event: message` and unnamed default events;
  surface `error` events as errors).
- **MUST** handle HTTP error responses by extracting `{ message, code? }` from
  JSON, safely falling back to raw text when parsing fails, and **SHOULD**
  surface transport status, message, optional code and body. For streams,
  distinguish pre-stream HTTP status errors (`405`/`406`/`413`/non-2xx) from SSE
  `error` events (HTTP 200). When a codec is advertised, use codec-aware parsing
  from the [Codec specification](codecs.md#6-codec-aware-errors).
- **SHOULD** provide optional discovery caching with refresh and validate
  untrusted discovery `api` structure more deeply before using it for
  UI/typing/security-sensitive behavior; **MUST NOT** trust discovery as
  authorization or as a substitute for server validation.
- If the client implements the codec extension or optional GET query encoding,
  it **MUST** also satisfy the corresponding conformance checklist in
  [codecs.md](codecs.md#8-codec-conformance-checklist) and
  [url-encoding.md](url-encoding.md#4-url-encoding-conformance).

### 8.5 Security and operational notes

- **Discovery exposure:** the discovery URL reveals the complete API graph
  (paths, arguments, types, comments). Protect it with authentication,
  network restrictions or a reduced API tree if that structure is sensitive
  (§5.5). Do not put secrets in schema names or comments.
- **Authentication and authorization:** TGP v1 has no auth scheme. Deployments
  **MUST** authenticate/authorize requests at the HTTP layer as needed,
  including discovery if required. Caller-supplied headers are forwarded by the
  reference client (`init.headers`), so bearer tokens/cookies can be applied at
  the fetch/HTTP layer.
- **Rate limiting and resource limits:** servers **SHOULD** apply rate limits,
  request timeouts, concurrency limits and proxy limits in addition to
  `maxBodyBytes`; configure body/URL limits at both proxy and handler layers
  consistently. Clients **SHOULD** keep bounded request limits and handle
  `413` errors (and `414` errors when using GET query encoding).
- **Untrusted discovery:** a client consuming discovery from an untrusted
  origin **MUST** validate version/document shape and **SHOULD** validate every
  node/type/`path` and reject malformed trees before use. The reference client
  validates only top-level fields and `api.entries`/`api.types` arrays; deeper
  validation is recommended for untrusted input. Never execute code or construct
  arbitrary filesystem/network targets from unvalidated discovery fields;
  enforce endpoint paths are relative path segments and use trusted origin/TLS
  policy.
- **Server-authoritative validation:** schemas discovered by clients are not a
  security control. Servers **MUST** validate decoded arguments and should
  validate resolved outputs; unknown/missing builtin handling (e.g. accepting
  `unknown` validation) can admit unchecked input and is an implementation
  configuration risk.
- **Error messages:** reference error payloads surface exception messages
  (`message`) and codes verbatim, and codec errors can include data-dependent
  details in `message`. Production services **SHOULD** avoid leaking stack
  traces or secrets in messages while preserving the `{ message, code? }`
  shape; clients must treat messages as untrusted text (no HTML injection).
- **SSE infrastructure:** proxies must not buffer SSE responses; the reference
  sets `Cache-Control: no-cache`, `Connection: keep-alive` and
  `X-Accel-Buffering: no`. Stream consumers should handle cancellation/timeouts
  and treat malformed event JSON/decoding errors as stream failures. Stream
  errors after `200` cannot change HTTP status; they arrive as `error` events.

## 9. Open questions / next steps

The following are deliberately left open for future protocol versions; they
are **not** v1 behavior or requirements:

- **Error model and codes:** standardize a machine-readable error code catalog
  (including validation failures and stream errors), whether validation issues
  should be exposed, and whether production servers should sanitize messages.
- **Content negotiation strictness:** should servers require
  `Content-Type: application/json` on JSON bodies and reject wrong types?
  Should `Accept` matching be case-insensitive/token-based per HTTP instead of
  the reference substring check? Should endpoint `405` include `Allow`? How
  should `HEAD`/`OPTIONS`/CORS preflight behave?
- **Unknown/invalid endpoint type and unknown-route `404`:** clarify client and
  server behavior for endpoint nodes whose `type` is missing or outside
  `query`/`mutation`/`stream` (v1 assigns them no semantics and treats them as
  non-conforming), and define a canonical `404` (or structured error) for
  unknown endpoint paths and non-callable nodes instead of relying on
  implementation error mapping (`400`/`500`).
- **Path encoding edge cases:** resolve dot-containing or empty path segments
  (the reference joins segments with `.` and does not escape dots inside a
  segment), define behavior for trailing slashes/duplicate separators, and
  formalize percent-encoding/Unicode normalization.
- **Schema validation from discovery:** define a complete validation/normalization
  algorithm for untrusted `ApiTree` documents (currently only minimal checks)
  and semantics for unknown builtins, cyclic generic refs, comments and
  optionality.
- **Streaming semantics:** resumable streams/event IDs, heartbeats/keep-alives,
  retry hints, backpressure/cancellation semantics, multi-line/data framing
  edge cases, and named event extensions.
- **Discovery caching and evolution:** standardize cache directives/ETags or
  change detection, and clarify forward-compatible minor additions versus a new
  `protocolVersion`.
- **Extension advertisement and negotiation:** define how optional companion
  capabilities (such as GET query encoding support or non-standard extensions)
  are advertised or negotiated beyond the codec field, and how clients discover
  server limits.
- **Security/privacy:** discovery redaction/reduced APIs, auth discovery
  metadata, rate-limit/error signaling headers, and recommended CSS/HTML
  escaping rules for error messages in browser clients.

## Appendix A. Reference implementation note

The protocol rules in this draft were checked against the `@dldc/ts-api`
standard preset:

| Protocol concept | Reference implementation location/behavior |
| --- | --- |
| API tree types/extraction | `src/core/shared/api.ts`, `src/core/server/extract.ts` (`extractApi`) |
| Endpoint type and node kind enforcement | Draft target is the wire `ApiEndpoint.type` field. Current reference: `src/core/shared/api.ts` (`ApiEndpoint` has `kind: "endpoint"` and no `type` field); endpoint operation behavior is derived from the implementation-specific schema response structure (`src/core/server/graph.ts` `getEndpointResponseStructure`, `src/transports/web/types.ts` `webKindFromStructure`, `src/standard/client.ts` `apiEndpointKinds`) and enforced in `src/transports/web/server.ts` and `src/transports/web/client.ts` |
| Standard discovery | `src/standard/server.ts` (`handleStandard`, `createStandardDiscovery`), `src/standard/types.ts`, `src/standard/client.ts` (`fetchDiscovery`, `createStandardClient`) |
| Web transport server/client base HTTP/SSE | `src/transports/web/server.ts`, `src/transports/web/client.ts`, `src/transports/web/helpers/path.ts` (GET/URL helpers are covered in the [URL encoding specification](url-encoding.md#appendix-a-url-encoding-reference-implementation-note)) |
| Shared transport errors/HTTP/SSE | `src/transports/core/errors.ts`, `src/transports/core/http.ts`, `src/transports/core/sse.ts`, `src/transports/core/client.ts` |
| Standard builtins schema definitions | `src/transports/web/builtins.ts` (`webBuiltins`, aliased as `standardBuiltins` in `src/standard/codecs.ts`), `src/core/server/builtins.ts`; codec wire representations are covered in the [Codec specification](codecs.md#appendix-a-codec-reference-implementation-note) |
| Limits/defaults | `src/transports/web/constants.ts` (base server body limit; GET URL and codec limits are covered in the companion reference notes) |

**Draft layering vs current reference implementation:** the current
`@dldc/ts-api` standard preset always advertises a `codec` (default `"web"`) in
`handleStandard`/`createStandardDiscovery`, and its client
`fetchDiscovery`/`parseDiscovery` requires a valid `codec` and rejects an absent
one. Accepting an absent `codec` for a plain-JSON base is draft protocol-layering
behavior, not current reference behavior (§5.3). Likewise, the wire
`ApiEndpoint.type` field, the plain-JSON POST-only base mode, and the type-based
§4.2 error messages are target draft behavior; current `ts-api` has no
`ApiEndpoint.type` field, always uses a codec, already supports GET query calls,
derives endpoint operation behavior from its implementation-specific schema
response model, and uses older schema-model transport error wording.

Reference-implementation defaults and configurable knobs noted in this core
document (server body limit 1 MiB; in-memory discovery/API caches; leniency
toward missing request `Content-Type`; reference discovery/validation messages
and legacy transport message wording marked as reference) are current `ts-api`
behavior. Defaults for codecs and URL encoding are documented in `codecs.md`
and `url-encoding.md`. They are subject to change as the protocol standard
matures; implementations should rely on the normative requirements and watch
for protocol-version changes.

Non-standard ts-api features deliberately **outside** TGP v1: TypeScript schema
parsing/validation APIs, resolver/context/middleware APIs, custom codec/
custom type extension APIs (`defineCustomType`, `customTypes`, `allowTags`,
custom codec names), and direct use of the lower-level `http`/`sse`/`web`
transport APIs without the standard preset. They are useful for building
implementations and non-standard servers, but are not advertised through TGP
v1 discovery and are not portable protocol extensions. Codec-specific
implementation notes appear in the [Codec specification](codecs.md) and
URL-encoding notes in the [URL encoding specification](url-encoding.md).
