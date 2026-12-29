# Typed Graph Protocol — Version 1 Core Specification

**Status:** early draft (protocol version 1).

**Scope:** core wire protocol for typed, discoverable HTTP APIs using plain JSON
values and POST requests.

**Companion specifications:**
- [TGP v1 Codec specification](codecs.md) adds the optional `codec` discovery
  field (only `"web"`) and web codec wire encoding; plain JSON is the core base.
- [TGP v1 URL encoding specification](url-encoding.md) adds the optional `get`
  discovery field (`"never"` | `"emptyOnly"` | `"urlEncoded"`) and optional AQF
  GET query encoding for query endpoints.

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
- Unless stated otherwise, **path** means a derived array of string segments
  starting with the entry name, e.g. `["Graph", "todos", "list"]`; nodes do
  not store a full path field.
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
| **Endpoint path** | The derived string array of node names identifying an endpoint, and the dot-separated URL path used to address it. Nodes have no stored full path field. |
| **Endpoint type** | `query`, `mutation` or `stream`, declared by the endpoint's `type` field. |
| **Plain-JSON base** | Core behaviour when no codec is active (no `codec` advertised in discovery or configured for a direct call): arguments, results, stream items and error payloads are ordinary JSON values using normal JSON serialization. Plain JSON is base protocol behavior, not a named codec. |
| **Discovery document** | The plain JSON core document `{ protocolVersion: 1, api }` returned by `GET <apiBaseUrl>`. Companion specifications may add top-level fields: codec's optional `codec` and URL encoding's optional `get`. |
| **Codec** | Optional extension defined in the [Codec specification](codecs.md): a named pair of transformations `encode(value) -> JSON-compatible value` and `decode(jsonValue) -> value`. |
| **Web codec** | Optional standard codec named `"web"` defined in the [Codec specification](codecs.md). |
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

## 2. Protocol overview

A TGP v1 interaction has these stages (discovery is optional for endpoint calls):

1. **Publish graph.** The server has an API tree describing entries,
   namespaces, endpoints, arguments, result types and named type declarations.
2. **Discover (optional).** A client may send `GET` to the API base URL with no
   endpoint path. The server responds with plain JSON discovery
   `{ protocolVersion: 1, api }`. Discovery is never codec-wrapped. A server
   implementing the codec extension also advertises `codec: "web"` in the same
   document ([Codec specification](codecs.md)); a server implementing the URL
   encoding extension may advertise the optional `get` mode
   ([URL encoding specification](url-encoding.md)).
3. **Select endpoint, codec and GET mode.** A client may call an endpoint
   directly when it knows the path, endpoint call form and configured companion
   options, without fetching or validating discovery or the `ApiTree`. Clients
   may fetch discovery separately to inspect the document's top-level fields,
   locate endpoints by traversing `children` by `name` and accumulating the
   derived `path`, read `ApiEndpoint.type` (`"query"`, `"mutation"` or
   `"stream"`), and inspect advertised `codec`/`get` metadata; they do not need
   to validate the `ApiTree` schema. Direct calls use only configured
   options: `codec: "web"` or omitted for the plain-JSON base, and `getMode`
   (default `"never"`). The package client exports `getDiscovery(baseUrl,
   options?)` (`TGPDiscoveryOptions`: `init?`) for fresh discovery fetches and
   `execQuery(baseUrl, path, args?, options?)`,
   `execMutation(baseUrl, path, args?, options?)` and
   `execStream(baseUrl, path, args?, options?)` (`TGPExecOptions`: `codec?`,
   `getMode?`, `temporal?`, `maxDepth?`, `maxNodes?`, `init?`) for direct calls;
   these direct functions use only passed options and never fetch discovery or
   derive options from discovery metadata.
4. **Call over HTTP.** In the core base, the client serializes the positional
   argument array as plain JSON and sends it with `POST` to the endpoint URL; a
   stream endpoint requires `Accept: text/event-stream`. When the `web` codec is
   active, the codec-encoded argument array is sent instead. The optional
   [URL encoding specification](url-encoding.md) defines advertised query GET
   modes: `emptyOnly` permits a zero-argument `GET` with no query string, and
   `urlEncoded` permits an AQF-encoded `GET` after a client self-check and
   URL-length check, with POST fallback. Clients may always choose `POST`
   instead of GET.
5. **Decode result or error.** The server parses the JSON body (and applies the
   active codec when present), validates and executes the endpoint, and
   serializes the result (JSON for queries/mutations) or each yielded value as
   JSON data on an SSE `message` event for streams. Errors use a
   `{ message, code? }` payload serialized as JSON in base mode, or with the
   codec-aware encoding defined in the [Codec specification](codecs.md) when a
   codec is active; stream errors are delivered as an SSE `error` event.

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
| `entries` | `ApiNamespace[]` | Root namespaces exposed by this API. A derived endpoint path starts with the `name` of one of these entries. |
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
  comment?: string;
  children: ApiNode[];
}

interface ApiEndpoint {
  kind: "endpoint";
  type: "query" | "mutation" | "stream";
  name: string;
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
| `ApiNamespace` | `kind: "namespace"`, `name`, `comment?`, `children` | `name` is the node's local name; `children` contains namespaces and endpoints in declaration/reference order. Nodes have no stored full path. |
| `ApiEndpoint` | `kind: "endpoint"`, `type`, `name`, `comment?`, `arguments`, `returns` | Arguments are positional and ordered. `type` is `"query"`, `"mutation"` or `"stream"`. `returns` is the plain declared `ApiType`: the result type for a query or mutation endpoint, or the type of each streamed item for a stream endpoint (not `AsyncIterable`; client async iteration is implementation-specific). Nodes have no stored full path. |
| `ApiTypeDeclaration` | `name`, `kind`, `parameters`, `comment?`, `properties?`, `type?` | `kind: "interface"` carries `properties`; `kind: "alias"` carries `type`. `parameters` lists generic parameter names in positional order (for example `["T"]`); `[]` if non-generic. |

Rules and notes:

- `ApiTree.entries` and every `children` array preserve the order produced by
  the implementation; clients **MUST NOT** rely on a particular ordering for
  lookup. Clients locate nodes by traversing `children` by `name` and
  accumulating the path.
- Nodes have no stored full path. A node's endpoint/namespace path is derived
  by walking the tree and concatenating the `name` values from the root
  namespace through descendants. For example `Graph -> todos -> list` yields
  the path array `["Graph", "todos", "list"]`; intermediate nodes therefore
  have derived paths `["Graph"]` and `["Graph", "todos"]`.
- Namespace and endpoint names (and therefore derived path segments) **MUST
  NOT** contain `.` (U+002E), which is reserved as the endpoint URL path
  separator (§6.1). A graph containing a dot in any namespace or endpoint name
  is invalid and implementations **MUST** reject it when parsing or building
  the graph.
- An `ApiEndpoint` node discriminates on `kind: "endpoint"` and declares its
  operation type separately in `type: "query" | "mutation" | "stream"`. A
  conforming v1 endpoint **MUST** use one of those three values; missing or
  other `type` values are invalid/non-conforming (§4.3). The `returns` type is
  always a plain declared `ApiType` with no wrapper.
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
  active encoding mode (plain-JSON base, or the optional `web` codec as defined
  in the [Codec specification](codecs.md)), not on the builtin node itself.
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
      "children": [
        {
          "kind": "namespace",
          "name": "todos",
          "children": [
            {
              "kind": "endpoint",
              "type": "query",
              "name": "list",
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
query endpoint with derived path `["Graph", "todos", "list"]`.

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
  "arguments": [],
  "returns": {
    "kind": "array",
    "items": { "kind": "ref", "name": "Todo", "params": [] }
  }
}
```

| Endpoint `type` | Meaning | `returns` |
| --- | --- | --- |
| `"query"` | Read operation; callable with `POST` in core (GET support is defined by the optional URL encoding specification according to the advertised `get` mode). | The result type returned by the endpoint. |
| `"mutation"` | Write operation; callable with `POST`. | The result type returned by the endpoint. |
| `"stream"` | Streaming operation; callable with `POST` and SSE. | The type of each streamed item, not an `AsyncIterable`; client async iteration is implementation-specific. |

Rules:

- The endpoint `type` value set is **fixed by protocol version 1**; it is not
  configurable and no other values have v1 semantics.
- A conforming v1 endpoint **MUST** have `type` equal to `"query"`, `"mutation"`
  or `"stream"`. Missing, `null`, non-string or unknown values make the endpoint
  non-conforming (§4.3).
- The server **MUST** read endpoint behaviour from the endpoint's `type` field
  and enforce the transport rules in §4.2. Clients use the endpoint type from
  discovery when available, from schema/typed API metadata when known, or from
  the direct call form chosen by the caller; discovery is not required (§5.3).
- `returns` is always a plain declared `ApiType` with no wrapper. For query and
  mutation endpoints it is the result type carried on the wire as one encoded
  value; for stream endpoints it is the type of each streamed item, each encoded
  independently as an SSE `message` event. No `{ data: ... }` wrapper is added
  by the protocol.
- How an endpoint's `type` is expressed in a particular schema authoring
  language or parser is outside the scope of this protocol; only the wire
  `ApiEndpoint.type` field and its allowed values are specified.

### 4.2 Base transport rules by type

For an endpoint with a valid `type` value, a core server **MUST** apply the
following base rules before reading arguments or executing the endpoint:
all endpoint types use `POST`; the optional URL encoding specification widens
`query` to allow `GET` only when discovery advertises `get: "emptyOnly"` or
`get: "urlEncoded"` (absent/`"never"` remains `POST`-only).

| Endpoint type | Allowed method | Streaming `Accept` | Response | Violations |
| --- | --- | --- | --- | --- |
| `query` | `POST` in core; `GET` or `POST` when URL encoding extension advertises `emptyOnly` or `urlEncoded` (`never`/absent: `POST` only) | Must **not** request streaming (`Accept` containing `text/event-stream`) | `200` JSON encoded result | Bad method → `405`; streaming requested → `406` |
| `mutation` | `POST` only | Must **not** request streaming | `200` JSON encoded result | Bad method → `405`; streaming requested → `406` |
| `stream` | `POST` only | **Must** request streaming (`Accept` includes `text/event-stream`) | `200` `text/event-stream` SSE | Bad method → `405`; missing streaming `Accept` → `406` |

Protocol error conditions, type-based message wording and check order
(JSON-encoded error payload, status as shown):

| Endpoint type | Condition | Status | `message` |
| --- | --- | --- | --- |
| `query` | `Accept` includes `text/event-stream` | `406` | `Only stream endpoints can be streamed` |
| `query` | method is not `POST` when GET mode is `never`/absent | `405` | `Query endpoints only accept POST requests` |
| `mutation` | method is not `POST` | `405` | `Mutation endpoints only accept POST requests` |
| `mutation` | `Accept` includes `text/event-stream` | `406` | `Only stream endpoints can be streamed` |
| `stream` | method is not `POST` | `405` | `Stream endpoints only accept POST requests` |
| `stream` | `Accept` does not include `text/event-stream` | `406` | `Stream endpoints must be called with Accept: text/event-stream` |

The message column specifies protocol wording for these error conditions.

When the URL encoding extension is implemented and discovery advertises `get`
as `"emptyOnly"` or `"urlEncoded"` for query endpoints, query method validation
accepts `GET` or `POST` and uses the corresponding GET/POST wording defined in
the [URL encoding specification](url-encoding.md#5-url-encoding-conformance).
For `"never"` or absent `get`, core `POST`-only `405` wording applies.

The protocol check order is as listed: for query endpoints streaming is checked
before method; for mutation and stream endpoints method is checked before
streaming. Endpoint-type validation runs before argument parsing, body-size/
URL-size checks and endpoint execution. For endpoint `405` responses the
reference implementation does not set an `Allow` header (unlike discovery `405`,
which does; §5.1).

### 4.3 Invalid or missing endpoint type

TGP v1 assigns no semantics to endpoints whose `type` is missing, is not a
string, or is not one of `"query"`, `"mutation"` or `"stream"`. Such endpoints
are non-conforming v1 endpoints.

- A conforming v1 server **MUST NOT** expose an endpoint node with a missing or
  invalid `type` value.
- A conforming v1 client **MUST NOT** infer an endpoint type from `returns`,
  builtin names or request shape. Discovery is optional for calls; when a client
  does not have valid endpoint metadata, it may still invoke an endpoint directly
  through a caller-selected call form (query, mutation or stream) with a known
  path, but it **MUST NOT** guess an endpoint type from discovery contents.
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

Discovery is optional for endpoint calls: a client may invoke an endpoint
directly when it knows the endpoint path and call form. Clients are not required
to fetch or validate discovery or the `ApiTree` schema before calling endpoints.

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
  { "message": "TGP discovery endpoint only accepts GET requests" }
  ```

  This `405` is plain JSON independent of any endpoint codec and is not
  codec-wrapped.
- **Success:** `200` with `Content-Type: application/json` and the discovery
  document as the entire body. No codec envelope, no AQF, no endpoint path.
- **Plain JSON:** the discovery document **MUST** always be plain JSON,
  independent of any endpoint codec (the optional `web` codec). A client that
  uses discovery **MUST** be able to parse its top-level fields and
  validate/select an advertised `codec` or `get` field without depending on the
  endpoint codec. Base discovery does not require `codec` or `get`; absence of
  `codec` selects plain-JSON base behaviour and absence of `get` defaults to
  `"never"`.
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
additional top-level fields:

- The [Codec specification](codecs.md) defines the optional `codec` field with
  the only v1 value `"web"`; when present, discovery is
  `{ protocolVersion, codec, api }`. A server that does not advertise `codec`
  uses the plain-JSON base (plain JSON is not a named codec).
- The [URL encoding specification](url-encoding.md) defines the optional `get`
  field (`"never" | "emptyOnly" | "urlEncoded"`), absent defaulting to
  `"never"`. A server implementing the URL encoding extension may emit
  `get: "never"` explicitly. Combined discovery may be
  `{ protocolVersion, get, codec, api }`.

A core client **MUST NOT** require `codec` or `get` in discovery. A core-only
server **MUST** emit only `protocolVersion` and `api`; `get: "never"` may be
emitted explicitly by a server implementing the URL encoding extension.

**Forward compatibility for clients:** a client **MUST** accept additional
unknown top-level fields in a valid v1 discovery document and ignore fields it
does not understand for core behaviour (the reference client preserves them on
the returned object). A v1 server **MUST NOT** require clients to understand
extra fields outside the companion specifications it implements.

### 5.3 Client discovery validation

Discovery is optional for endpoint calls. A client **MUST NOT** be required to
fetch discovery or validate the `ApiTree`/schema before invoking an endpoint
directly; direct calls supply the endpoint path, call form, active codec and
active GET mode from caller configuration (`TGPExecOptions.codec` and
`TGPExecOptions.getMode`). A direct call uses only configured options:
`"web"` codec or omitted for the plain-JSON base, and `getMode` defaulting to
`"never"`. Direct functions never fetch discovery, never use discovery metadata
to select codec or GET mode, and never refetch discovery after endpoint errors.

When a client fetches discovery (for example via the package client's
`getDiscovery(baseUrl, options)` or to inspect endpoint metadata), it fetches
with `GET` at the API base URL and validates the document envelope and top-level
fields. Reference client transport behaviour:

- Sends `Accept: application/json` when the caller did not supply an `Accept`
  header; forces method `GET`.
- Non-2xx responses become transport errors carrying `status`, `statusText`,
  `body`, optional `code` and `message` (extracted as in §6.8; discovery errors
  are parsed as plain JSON, without a codec). A body like
  `{ "message": "nope", "code": "NOT_FOUND" }` yields message `nope` and code
  `NOT_FOUND`; non-JSON/non-message bodies fall back to
  `HTTP error! status: <status>`.
- Malformed JSON is rejected as an invalid discovery document (reference
  message: `Invalid TGP discovery document: malformed JSON`).
- Field validation order and reference messages (companion fields are validated
  when present before `api`: `codec`, then `get`):
  1. non-object document → `Invalid TGP discovery document`
  2. missing `protocolVersion` → `Invalid TGP discovery document: missing protocolVersion`
  3. `protocolVersion` not a number → `Invalid TGP discovery document: protocolVersion must be a number`
  4. `protocolVersion !== 1` → `Unsupported TGP protocol version <n> (expected 1)`
  5. `codec` present and invalid (clients implementing the codec extension) → messages in the [Codec specification](codecs.md#22-discovery-validation-and-codec-selection): `Invalid TGP discovery document: codec must be a non-empty string` or `Unsupported codec "<name>" (expected "web")`
  6. `get` present and invalid → `Invalid TGP discovery document: get must be "never", "emptyOnly" or "urlEncoded"`
  7. `api` missing or not an object with array `entries` and `types` → `Invalid TGP discovery document: missing api tree`
- A core protocol client treats an absent `codec` as valid and uses plain-JSON
  base behaviour; a client implementing the
  [Codec specification](codecs.md#22-discovery-validation-and-codec-selection)
  validates `codec` when present and rejects invalid values, including any
  string other than `"web"` such as `"json"`.
- An absent `get` is valid and defaults to `"never"`. When `get` is present, it
  **MUST** be exactly `"never"`, `"emptyOnly"` or `"urlEncoded"`; otherwise the
  client **MUST** reject discovery with the exact message
  `Invalid TGP discovery document: get must be "never", "emptyOnly" or "urlEncoded"`.
  The package client validates `get` when fetching discovery; its direct
  functions configure the mode out of band via `TGPExecOptions.getMode?:
  TGPGetMode` (default `"never"`) and never use discovery metadata to select
  it.
- Clients are not required to validate `api` nodes, types, paths, builtins or
  other schema details from discovery. Discovery `api` is server-authoritative
  metadata; clients that use it for typing, UI or other metadata purposes may
  read the fields they need without validating the whole `ApiTree`.

### 5.4 Discovery stability and caching

- Discovery for a given API tree, protocol version and active companion-spec
  configuration (such as an advertised codec and `get` mode) is static within a
  server configuration and **MAY** be cached by servers. Versioning is handled
  independently (§8.1); API and protocol evolution are not tied to discovery
  cache headers.
- Servers **SHOULD** return the same valid v1 document for repeated discovery
  requests until the API or companion-spec configuration changes. The reference
  server implementation generates the API tree once per engine and caches
  discovery in memory per engine and per codec identity. It emits no
  `Cache-Control`, `ETag` or `Last-Modified` header, so HTTP-layer caching is
  left to deployment configuration.
- The package client does not cache discovery or retain client state:
  `getDiscovery(baseUrl, options)` fetches fresh discovery via `GET` on every
  call using `options.init`, without client-side discovery caching or request
  coalescing. Its direct functions `execQuery(baseUrl, path, args, options)`,
  `execMutation(baseUrl, path, args, options)` and
  `execStream(baseUrl, path, args, options)` use only passed `TGPExecOptions`
  and never fetch discovery or refetch discovery after an endpoint response or
  error. The core protocol defines no client discovery cache, refresh API, or
  endpoint-triggered discovery refetch behaviour.

### 5.5 Exposure and filtering

Authentication, authorization, security and access control are outside TGP v1
and implementation-defined. Discovery can expose API structure: entry names,
namespaces, endpoint names/paths, argument names and types, result types, named
type declarations and comments. A server **MAY** return a permission-filtered
or reduced partial graph; the only protocol constraint is that the returned
graph remains a valid `ApiTree` (§3, §5.2). TGP v1 defines no authentication,
authorization or discovery-filtering mechanism; deployments decide how
discovery and endpoints are protected and whether schema comments are exposed.

## 6. Endpoint addressing and HTTP transport

### 6.1 Endpoint URL and path decoding

An endpoint is addressed by:

```
<apiBaseUrl without trailing slash>/<encodedSegment1>.<encodedSegment2>...
```

where the segments are the endpoint's derived path segments in order (for
example `["Graph", "users", "byId"]` → `/api/Graph.users.byId`).

- Each path segment **MUST** be encoded as a URL path component (the reference
  client uses JavaScript `encodeURIComponent`), and segments are joined with
  the literal `.` separator.
- The client strips a trailing `/` from the API base URL pathname before
  appending `/` and the encoded path. Arguments are not part of the path.
- The server strips the configured `basePath` prefix when the pathname equals
  it or starts with it followed by `/` (normalizing a missing leading slash and
  trailing slashes), strips leading `/` characters from the remaining pathname,
  splits the remainder on `.`, and applies percent-decoding to each segment. An
  empty remainder yields the empty path `[]` (in core discovery, the base
  URL itself is discovery, not an endpoint).
- Namespace and endpoint names (and therefore derived path segments) **MUST
  NOT** contain `.`; a graph with a dot in any namespace or endpoint name is
  invalid and fails at graph parse/build time (§3.2). The dot is the reserved
  endpoint URL path separator;
  no dot escaping is defined. Standard URL path component encoding/decoding
  applies to each segment. Empty segments, trailing slashes and duplicate
  separators are not special endpoint aliases.

Examples:

| Path | Relative URL |
| --- | --- |
| `["Graph", "todos", "list"]` | `/api/Graph.todos.list` |
| `["Graph", "aQuery"]` | `/api/Graph.aQuery` |
| `["Graph", "hello world"]` | `/api/Graph.hello%20world` |

### 6.2 Base request summary

| Endpoint type | Method | `Accept` | `Content-Type` | Body | Success response |
| --- | --- | --- | --- | --- | --- |
| `query` | `POST` (core; URL encoding extension also permits `GET` when `get` is `emptyOnly` or `urlEncoded`) | Client sets no default `Accept` | `application/json` | Body = JSON text of the arguments array (plain JSON in base mode, or `codec.encode(args)` with the `web` codec active) | `200` JSON body = JSON text of the result (`codec.encode(result)` with the `web` codec active) |
| `mutation` | `POST` | Client sets no default `Accept` | `application/json` | Body = JSON text of the arguments array (plain JSON in base mode, or `codec.encode(args)` with the `web` codec active) | `200` JSON body = JSON text of the result (`codec.encode(result)` with the `web` codec active) |
| `stream` | `POST` | `text/event-stream` | `application/json` | Body = JSON text of the arguments array (plain JSON in base mode, or `codec.encode(args)` with the `web` codec active) | `200` `text/event-stream` SSE events |

Details and exact rules:

- **Active codec:** discovery `codec: "web"` advertises the codec (absence means
  plain-JSON base; only `"web"` is defined). Direct calls use the configured
  `codec` option (`TGPExecOptions.codec`: `"web"` or omitted for plain-JSON
  base; §5.3); the package client's `execQuery`, `execMutation` and `execStream`
  functions use only passed options and never derive codec from discovery. A
  server uses its configured active `web` codec or the plain-JSON base when no
  codec is active.
- **Active GET mode:** discovery `get` advertises server GET capability (absent
  means `"never"`). Direct calls configure the client option `getMode` out of
  band (`TGPExecOptions.getMode`, default `"never"`); the package client's
  `execQuery` uses only the passed `getMode` option and never fetches discovery.
  In `"never"`/absent mode query endpoints are POST-only with core `405`
  wording. In `"emptyOnly"` mode GET is allowed only for zero-argument query
  calls with no query string; non-empty arguments use POST and a server rejects
  a non-empty GET query string with `400`. In `"urlEncoded"` mode GET uses the
  AQF rules and limits in the [URL encoding specification](url-encoding.md).
  Clients **MAY** always choose `POST` instead of GET.
- **Arguments are positional.** `args` is always a JSON array in endpoint
  argument order. In the plain-JSON base, the body is that array serialized as
  JSON. With an active codec, `codec.encode(args)` encodes the whole array as
  one value ([Codec specification](codecs.md)). The body is **not**
  `{ path, args }`; the path is in the URL.
- **POST body:** the client **MUST** send JSON text of the arguments array
  (plain JSON in base mode, or `JSON.stringify(codec.encode(args))` with an
  active codec) with method `POST`. The client **MUST** set
  `Content-Type: application/json` unless the caller deliberately overrides it.
  The server reads the body as UTF-8 text, parses it as JSON (malformed JSON →
  `400`/`InvalidJson` or stream error event), applies `codec.decode` to the
  parsed value when a codec is active, and **MUST** require the resulting value
  to be an array; otherwise it rejects the request (reference: `400`,
  `Request body must be a JSON array of args`, or SSE `error` event for
  streams). A missing/empty body is invalid JSON.
- **GET query:** base core does not define GET calls; query endpoints use POST.
  The optional [URL encoding specification](url-encoding.md) defines the
  advertised `get` modes: `emptyOnly` allows zero-argument GET with no query
  string; `urlEncoded` permits AQF-encoded GET URLs for query endpoints with
  encode-once self-check, POST fallback and URL limits; `never`/absent is POST
  only.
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
  serialized with ordinary JSON serialization; with an active codec,
  `JSON.stringify(codec.encode(result))` as text. If the serializer yields
  `undefined` (JavaScript), the reference server sends the JSON literal `null`.
  A serialization or encoding failure is handled as a `500` error (§6.8).
- There is no extra envelope beyond the active encoding. In base mode a plain
  value `42` is `42`; codec envelopes are defined in the
  [Codec specification](codecs.md).
- The reference server does not set explicit caching headers on endpoint
  responses.

### 6.4 SSE streaming responses

A stream endpoint returns `200` with `Content-Type: text/event-stream` and
follows [WHATWG Server-Sent Events](https://html.spec.whatwg.org/multipage/server-sent-events.html).
The response body is UTF-8 SSE text. Servers commonly send `Cache-Control:
no-cache`, `Connection: keep-alive` and `X-Accel-Buffering: no` to discourage
buffering; the reference implementation sends these headers.

SSE wire format, field parsing, event dispatch, encoding and reconnection
semantics follow WHATWG Server-Sent Events, including:

- UTF-8 decoding with optional BOM handling and CRLF, LF or CR line endings;
- comment lines starting `:` and unknown fields ignored;
- standard processing of `event`, `data`, `id` and `retry` fields: multiple
  `data:` lines are concatenated with LF, and an event is dispatched on a blank
  line only when the data buffer is non-empty;
- default event type `message` when no `event` field is present;
- `id` updating the last event ID and `retry` setting the reconnection delay;
  reconnecting clients use the standard reconnection behavior, honoring
  `retry` and sending `Last-Event-ID` when a last event ID is available.

TGP mapping:

- **Stream items:** each yielded item is encoded with the active encoding and
  carried as JSON text in the `data` field of an SSE event whose event type is
  `message` (the SSE default event type). Servers may omit the `event` field or
  emit `event: message`; both dispatch as `message` events. The JSON text must
  be valid after standard SSE `data` line assembly; ordinary JSON serialization
  does not contain literal line breaks. In plain-JSON base mode, `data` is the
  JSON serialization of the item; when a codec is active, `data` is
  `JSON.stringify(codec.encode(item))` ([Codec specification](codecs.md)), with
  `null` if serialization yields `undefined` (§6.3). TGP v1 assigns semantics
  only to `message` (default) and `error` events; clients may ignore other event
  types.
- **Stream errors:** an error before or during iteration is delivered as an
  SSE event with event type `error`:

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
  and body; if decoding fails, it extracts fields from the raw parsed JSON. A
  TGP `error` event is a terminal application error, not a transport
  reconnection trigger.
- **Pre-stream errors:** `405`/`406` endpoint-type violations are returned as
  JSON before streaming starts. `413` body-size violations (and `414` URL-size
  violations when the URL encoding extension is used) are also returned as JSON
  with their status even when the request asks for `text/event-stream` (§6.6).
  Other argument parsing/decoding errors for a streaming request become an SSE
  `error` event with HTTP `200`. Errors thrown while encoding an individual
  stream item are caught by the SSE producer and emitted as an `error` event
  after any already-emitted values.
- **Reconnection:** standard SSE reconnection semantics apply (`id`, `retry`
  and `Last-Event-ID`). Because TGP stream calls use `POST` with an arguments
  body rather than a GET EventSource URL, a reconnecting TGP client reissues the
  stream request to the same endpoint with the same arguments (encoded once per
  request) and includes `Last-Event-ID` when a last event ID was received.
  Servers **MAY** use `Last-Event-ID` to resume or replay a stream, or ignore it
  and start a new stream; TGP does not mandate server-side replay semantics.
- **Cancellation/backpressure:** stopping consumption cancels the underlying
  HTTP stream/iterator per the client implementation; TGP does not prescribe
  application-level backpressure beyond HTTP/SSE flow control.

### 6.5 Server request processing order

The protocol server processes a core endpoint request in this order (useful for
predicting which status wins when multiple problems exist):

1. Decode the URL path and determine endpoint type from the endpoint's `type`
   field in the schema/discovery.
2. Check endpoint type vs method and streaming `Accept` → `405`/`406` JSON error
   response (base plain JSON, or codec-encoded when an active codec is used).
3. Read arguments:
   - `POST` (body-carrying): enforce server `maxBodyBytes` (default
     `1,048,576` bytes = 1 MiB) using declared `Content-Length` and actual
     streamed byte count → `413`; parse JSON, apply `codec.decode` when an
     active codec is used, require a JSON array.
   - With the URL encoding extension and advertised `get` mode, `GET` is also
     possible for query endpoints in `emptyOnly` or `urlEncoded` modes: check
     full URL string length → `414`; in `emptyOnly` accept only an absent/empty
     query string as `[]` and reject a non-empty query string with `400` JSON
     error; in `urlEncoded` parse AQF query (or `[]` if empty), decode args
     (with the active `web` codec when present), require array
     ([URL encoding specification](url-encoding.md)).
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

The reference web/standard handler follows this ordering.

### 6.6 Status codes

| Status | Where | Cause | Code / body notes |
| --- | --- | --- | --- |
| `200` | discovery, query/mutation result, SSE stream | Success | Discovery plain JSON; endpoint result JSON; SSE `text/event-stream` |
| `400` | endpoint (non-streaming) or SSE error event | Malformed JSON body | `message: "Invalid JSON body"`, `code: "InvalidJson"` |
| `400` | endpoint (non-streaming) or SSE error event | Decoded arguments are not an array | Payload `{ message, code? }`; reference message `Request body must be a JSON array of args`; codec-specific decode errors are defined in the [Codec specification](codecs.md) and surface with `400` or SSE error event |
| `400` | endpoint | Invalid entry or argument validation failure (client-caused engine error) | Payload `{ message, code? }`; reference validation message like `Invalid arguments passed to root.Graph.aQuery` |
| `400` | endpoint (GET query) | Non-empty query string while `get` is `emptyOnly` | JSON `{ message, code? }`; protocol message `GET requests in emptyOnly mode must not include a query string` |
| `405` | endpoint | Disallowed HTTP method for endpoint type | JSON error payload; reference does not add `Allow` |
| `405` | discovery | Non-`GET` on discovery URL | Plain JSON `{ "message": "TGP discovery endpoint only accepts GET requests" }` + `Allow: GET`; not codec-encoded |
| `406` | endpoint | Query or mutation endpoint called with streaming `Accept`, or stream endpoint called without it | JSON error payload (protocol messages in §4.2) |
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
  status. When an active codec is used, codec-aware encoding with safe JSON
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

When an active codec is used, client error response parsing uses the selected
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
  query endpoints is defined by the [URL encoding specification](url-encoding.md)
  according to the advertised `get` mode.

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

TGP v1 defines these twelve standard schema builtin names:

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
representation of these builtins under the `web` codec and plain-JSON base.

Standard builtins are validation-only in the standard preset: `Date`, `BigInt`,
`URL`, `RegExp` and Temporal builtins validate runtime instances. Wire encoding
is performed solely by ordinary JSON serialization in base mode, or by the
active `web` codec when selected, based on runtime values.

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
  - In plain-JSON base mode (no codec active), values follow ordinary JSON
    serialization: non-JSON values can lose their runtime type (for example a
    class instance arrives as a plain object) and create a client type mismatch
    with the schema; BigInt and cycles can fail JSON serialization. Plain JSON
    is not a named codec; see the
    [Codec specification](codecs.md#4-plain-json-base-behavior).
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
  token (only `"web"`), codec tags and codec error vocabulary; the
  [URL encoding specification](url-encoding.md) defines the `get` token,
  AQF tokens and GET query encoding. The document advertises only the API graph
  plus the codec name `"web"` (when the codec extension is used) and/or the
  optional `get` mode (when the URL encoding extension is used), not an
  implementation package version. Clients **MUST** accept additional unknown
  top-level discovery fields for forward compatibility (§5.2), but v1 servers
  **MUST NOT** rely on extra fields outside the companion specifications they
  implement to alter v1 behaviour.

### 8.2 Minimal discovery and optional caching

- Discovery is minimal: a core v1 server emits exactly `protocolVersion` and
  `api`. Endpoint types are carried on endpoint nodes in `api`; the
  endpoint-type value set, tag list and HTTP/SSE behaviour are fixed by the
  version rather than repeated. The codec extension adds only the `codec` field
  (value `"web"`) when used
  ([Codec specification](codecs.md#2-discovery-and-codec-selection)); plain JSON
  is the base when `codec` is absent. The URL encoding extension optionally adds
  the `get` field when used (absent defaults to `"never"`).
- Versioning is handled independently (§8.1); API and protocol evolution are
  not tied to discovery cache headers. Server caching is optional; reference
  server behavior is in-memory per engine and codec identity with no explicit
  HTTP cache headers (§5.4). The package client does not cache discovery or
  retain client state: `getDiscovery(baseUrl, options)` fetches fresh discovery
  on every call using `options.init`, and direct
  `execQuery(baseUrl, path, args, options)`,
  `execMutation(baseUrl, path, args, options)` and
  `execStream(baseUrl, path, args, options)` calls never fetch discovery or
  refetch it after endpoint errors. The core protocol defines no client
  discovery cache, refresh API, or endpoint-triggered discovery refetch
  behaviour.

### 8.3 Server conformance checklist

A conforming TGP v1 core server:

- **MUST** serve `GET` discovery at the API base URL with no endpoint path and
  accept a trailing slash on the base path; response **MUST** be plain JSON
  containing `protocolVersion: 1` and a valid `api` tree. A core-only server
  **MUST** emit only those two fields; a server implementing the codec extension
  also emits `codec: "web"` as specified in the
  [Codec specification](codecs.md) (§2). A server implementing the URL
  encoding extension may additionally emit its optional `get` field (including
  explicit `"never"`) as specified in the
  [URL encoding specification](url-encoding.md#2-discovery-field-get).
- **MUST** reject non-`GET` discovery requests with `405`, `Allow: GET` and
  plain JSON body; discovery **MUST NOT** be codec-wrapped.
- **MUST** address endpoints by base path + dot-joined percent-encoded segments
  and decode them accordingly.
- **MUST** reject graphs containing `.` in any namespace/endpoint name (and
  therefore derived path segments) at graph parse/build time (§3.2, §6.1).
- **MUST** emit a valid `kind: "endpoint"` node with `type` equal to `"query"`,
  `"mutation"` or `"stream"` for every exposed endpoint, and enforce the base
  transport rules from that `type` field: query POST JSON; mutation POST-only
  JSON; stream POST-only SSE with `text/event-stream`; violations `405`/`406`
  before execution (the URL encoding extension optionally widens query to
  GET/POST only for advertised `emptyOnly`/`urlEncoded` `get` modes and defines
  its own conformance in [url-encoding.md](url-encoding.md#5-url-encoding-conformance)).
- **MUST** parse POST args from a JSON body containing the arguments array (plain
  JSON in base mode; encoded with the `web` codec when active) and **MUST**
  require the decoded value to be an array, otherwise reject.
- **MUST** return success results as `200` JSON text of the result
  (query/mutation), or `200` `text/event-stream` SSE following WHATWG
  Server-Sent Events with stream items as JSON `data` of `message` events (the
  default event type; omitting `event` and emitting `event: message` are
  equivalent).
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

- **MUST NOT** be required to fetch or validate discovery or the `ApiTree`
  schema before calling an endpoint. Direct calls may be made with a known
  endpoint path and call form (query, mutation or stream), using a configured
  `codec` option (`"web"` or omitted for the plain-JSON base), and a configured
  `getMode` option out of band (default `"never"`). The package client exports
  `execQuery(baseUrl, path, args?, options?)`,
  `execMutation(baseUrl, path, args?, options?)` and
  `execStream(baseUrl, path, args?, options?)` with `TGPExecOptions`; they use
  only passed options, never fetch discovery, and never refetch discovery after
  endpoint errors.
- When a client fetches discovery, it **MUST** parse it as plain JSON and
  validate the top-level fields: reject non-1 `protocolVersion` and malformed
  discovery documents; absence of `codec` selects plain-JSON base behaviour and
  present `codec` is validated per the
  [Codec specification](codecs.md#22-discovery-validation-and-codec-selection)
  (only `"web"` is accepted). Validation order is `protocolVersion`, then
  `codec` when present, then `get` when present, then `api`; `get` absent
  defaults to `"never"`, and present `get` **MUST** be exactly
  `"never"`, `"emptyOnly"` or `"urlEncoded"`, otherwise reject with
  `Invalid TGP discovery document: get must be "never", "emptyOnly" or "urlEncoded"`.
  It is **NOT REQUIRED** to validate `api` nodes, types, paths, builtins or
  other schema details from discovery.
- **MUST** follow the endpoint transport rules (§4.2): query POST (or GET under
  the optional URL encoding extension according to the configured `getMode`
  option; clients **MAY** always choose POST instead of GET), mutation POST,
  and stream POST with `Accept: text/event-stream`. The package client's
  `execQuery`, `execMutation` and `execStream` functions select the call form
  explicitly; clients **MUST NOT** infer an endpoint type from `returns`,
  builtin names or request shape.
- **MUST** send JSON request bodies containing the arguments array (plain JSON
  in base mode; configured active codec when used; not `{path,args}`) with
  `Content-Type: application/json`, parse JSON endpoint
  responses as text containing the result, and parse SSE streams according to
  WHATWG Server-Sent Events (accepting default/`event: message` message events
  and surfacing `error` events as errors).
- **MUST** handle HTTP error responses by extracting `{ message, code? }` from
  JSON, safely falling back to raw text when parsing fails, and **SHOULD**
  surface transport status, message, optional code and body. For streams,
  distinguish pre-stream HTTP status errors (`405`/`406`/`413`/non-2xx) from SSE
  `error` events (HTTP 200). When a codec is active, use codec-aware parsing
  from the [Codec specification](codecs.md#6-codec-aware-errors).
- The package client does not cache discovery or retain client state:
  `getDiscovery(baseUrl, options)` fetches fresh discovery on every call using
  `options.init`, and direct `execQuery(baseUrl, path, args?, options?)`,
  `execMutation(baseUrl, path, args?, options?)` and
  `execStream(baseUrl, path, args?, options?)` calls never fetch discovery or
  refetch it after endpoint errors. The core protocol defines no client
  discovery cache, refresh API, or endpoint-triggered discovery refetch
  behaviour. Discovery metadata is informational and **MUST NOT** be treated as
  authorization or as a substitute for server validation.
- If the client implements the codec extension or optional URL encoding
  extension, it **MUST** also satisfy the corresponding conformance checklist in
  [codecs.md](codecs.md#8-codec-conformance-checklist) and
  [url-encoding.md](url-encoding.md#5-url-encoding-conformance).

### 8.5 Security and operational notes

TGP v1 deliberately leaves authentication, authorization, security and access
control to implementations. The following are non-normative operational notes:

- **Authentication, authorization and exposure:** implementations define how
  endpoints and discovery are authenticated/authorized and what discovery data
  is visible. A server may return a permission-filtered partial graph, provided
  it remains a valid `ApiTree` (§5.5). Caller-supplied headers are forwarded by
  the reference client (`init.headers`), so bearer tokens/cookies can be applied
  at the fetch/HTTP layer.
- **Rate limiting and resource limits:** deployments can apply rate limits,
  request timeouts, concurrency limits and proxy limits in addition to
  `maxBodyBytes`; body/URL limits should be configured consistently at proxy and
  handler layers. Clients should keep bounded request limits and handle `413`
  and `414` errors.
- **Discovery metadata:** discovery is optional metadata and not a security
  control or a substitute for server validation. Clients do not need to fetch or
  validate it to call endpoints directly. Never execute code or construct
  arbitrary filesystem/network targets from unverified discovery metadata; use
  trusted origin/TLS policy and validate data used for security-sensitive
  decisions as appropriate.
- **Server-side validation:** servers are responsible for validating decoded
  arguments and resolved outputs; schema metadata discovered by clients is not
  a security control. Unknown/missing builtin handling (for example accepting
  `unknown` validation) is an implementation configuration risk.
- **Error messages:** reference error payloads surface exception messages
  (`message`) and codes verbatim, and codec errors can include data-dependent
  details in `message`. Production services should avoid leaking stack traces
  or secrets while preserving the `{ message, code? }` shape; clients should
  treat messages as untrusted text (no HTML injection).
- **SSE infrastructure:** proxies and load balancers should not buffer
  `text/event-stream` responses; deployments may use headers such as
  `Cache-Control: no-cache`, `Connection: keep-alive` and
  `X-Accel-Buffering: no` (sent by the reference implementation). Stream
  consumers should follow WHATWG Server-Sent Events reconnection semantics,
  handle cancellation/timeouts and treat malformed event JSON/decoding errors as
  stream failures. Stream errors after `200` arrive as `error` events and cannot
  change the HTTP status.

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
- **Extension advertisement and negotiation:** define how additional optional
  companion capabilities or non-standard extensions are advertised or negotiated
  beyond the codec and get fields, and how clients discover server limits.

## Appendix A. Reference implementation note

The protocol rules in this draft were checked against the `@dldc/ts-api`
standard preset:

| Protocol concept | Reference implementation location/behavior |
| --- | --- |
| API tree types/extraction | `src/core/shared/api.ts`, `src/core/server/extract.ts` (`extractApi`) |
| Endpoint type and transport enforcement | Endpoint types and transport rules are defined in §4; reference transport behavior is in `src/transports/web/server.ts`, `src/transports/web/client.ts` and `src/transports/web/types.ts` |
| Standard discovery | `src/standard/server.ts` (`handleStandard`, `createStandardDiscovery`), `src/standard/types.ts`, `src/standard/client.ts` (`fetchDiscovery`, `createStandardClient`) |
| Web transport server/client base HTTP/SSE | `src/transports/web/server.ts`, `src/transports/web/client.ts`, `src/transports/web/helpers/path.ts` (GET/URL helpers are covered in the [URL encoding specification](url-encoding.md#appendix-a-url-encoding-reference-implementation-note)) |
| Shared transport errors/HTTP/SSE | `src/transports/core/errors.ts`, `src/transports/core/http.ts`, `src/transports/core/sse.ts`, `src/transports/core/client.ts` |
| Standard builtins schema definitions | `src/transports/web/builtins.ts` (`webBuiltins`, aliased as `standardBuiltins` in `src/standard/codecs.ts`), `src/core/server/builtins.ts`; codec wire representations are covered in the [Codec specification](codecs.md#appendix-a-codec-reference-implementation-note) |
| Limits/defaults | `src/transports/web/constants.ts` (base server body limit; GET URL and codec limits are covered in the companion reference notes) |

Reference-implementation defaults and configurable knobs noted in this core
document (server body limit 1 MiB; reference server in-memory discovery/API
caches; leniency toward missing request `Content-Type`; reference message
wording explicitly marked as reference) are current `ts-api` behavior. Defaults for codecs and URL
encoding are documented in `codecs.md` and `url-encoding.md`. Plain JSON is TGP
v1 core base behavior, not a named codec, and the optional `get` discovery field
is a TGP v1 addition; the `@dldc/ts-api` standard preset reference does not
advertise a `get` discovery field. These reference details are subject to change
as the protocol standard matures; implementations should rely on the normative
requirements and watch for protocol-version changes.

Non-standard ts-api features deliberately **outside** TGP v1: TypeScript schema
parsing/validation APIs, resolver/context/middleware APIs, custom codec/
custom type extension APIs (`defineCustomType`, `customTypes`, `allowTags`,
custom codec names), and direct use of the lower-level `http`/`sse`/`web`
transport APIs without the standard preset. They are useful for building
implementations and non-standard servers, but are not advertised through TGP
v1 discovery and are not portable protocol extensions. Codec-specific
implementation notes appear in the [Codec specification](codecs.md) and
URL-encoding notes in the [URL encoding specification](url-encoding.md).
