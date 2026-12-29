# Typed Graph Protocol — Version 1 Specification

**Status:** early draft (protocol version 1).  
**Scope:** wire protocol for typed, discoverable HTTP APIs.  
**Reference implementation:** `@dldc/ts-api` standard preset (web transport,
`web`/`json` codecs and builtins). See [Appendix A](#appendix-a-reference-implementation-note).

This document is implementation-independent. It defines the API tree shape, the
discovery document, endpoint addressing, HTTP transport behaviour, SSE
streaming, AQF GET query encoding and the two standard codecs. Implementation
details (schema authoring language, parser, validation engine, resolver system,
HTTP framework, routing layer) are outside the protocol.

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
- Length limits for URLs are measured on the serialized absolute URL string
  (the reference implementation uses JavaScript `url.toString().length`, i.e.
  UTF-16 code units). Body limits are measured in bytes.
- A "non-empty string" means a string with at least one non-whitespace
  character where noted; exact checks are specified per field.

### 1.3 Terminology

| Term | Meaning |
| --- | --- |
| **TGP** | Typed Graph Protocol, as defined by this specification. |
| **API base URL** | The URL under which an API is mounted (for example `https://api.example.com/api`), with no endpoint path. Discovery is served here. |
| **API tree / `ApiTree`** | The serialized typed graph: `{ entries: ApiNamespace[], types: ApiTypeDeclaration[] }`. |
| **Entry** | A root namespace in `ApiTree.entries`, e.g. `Graph`. Endpoint paths start with an entry name. |
| **Namespace** | An `ApiNode` of kind `"namespace"` containing child namespaces and endpoints. |
| **Endpoint** | An `ApiNode` of kind `"endpoint"` representing a callable operation with positional arguments and a return type. |
| **Endpoint path** | The `path` string array identifying an endpoint, and the dot-separated URL path used to address it. |
| **Marker** | One of the fixed builtin return types `QueryResult`, `MutationResult`, `StreamResult` that declares an endpoint's kind. |
| **Endpoint kind** | `query`, `mutation` or `stream`, determined by the endpoint's direct return-type marker. |
| **Discovery document** | The plain JSON document `{ protocolVersion: 1, codec, api }` returned by `GET <apiBaseUrl>`. |
| **Codec** | A named pair of transformations `encode(value) -> JSON-compatible value` and `decode(jsonValue) -> value`. TGP v1 defines only `"web"` and `"json"`. |
| **Web codec** | The strict standard codec named `"web"` with the versioned envelope and seven fixed custom tags defined in §8.2. |
| **JSON codec** | The permissive identity standard codec named `"json"` defined in §8.1. |
| **AQF** | JSONURL's AQF mode, the text format used for GET query strings, profiled in §7. |
| **Builtin** | A schema-level leaf type appearing in an `ApiTree` as `{ kind: "builtin", name, params }`. Builtins are validation/schema vocabulary, not wire encoding metadata. |
| **Standard builtins** | The v1 builtin names for markers, `Date`, `BigInt`, `URL`, `RegExp` and the eight `Temporal.*` names (§9). |
| **SSE** | Server-Sent Events (`text/event-stream`), used for stream endpoints. |
| **Reference implementation** | The current `@dldc/ts-api` standard preset behavior against which this draft was checked. |

### 1.4 Requirement vs reference default

Statements labelled **Reference implementation:** are informative descriptions
of current behavior. They are included where the behavior is observable,
configurable, or currently lenient/strict in a way an interoperable
implementation needs to know. They are not protocol requirements unless the
surrounding normative text says so. All other requirements use normative
language.

## 2. Protocol overview

A TGP v1 interaction has five stages:

1. **Publish graph.** The server has an API tree describing entries,
   namespaces, endpoints, arguments, return types and named type declarations.
2. **Discover.** A client sends `GET` to the API base URL with no endpoint path.
   The server responds with plain JSON discovery `{ protocolVersion: 1, codec,
   api }`. Discovery is never codec-wrapped.
3. **Select endpoint and codec.** The client validates the document, selects the
   advertised standard codec (it must support both `"web"` and `"json"`), locates
   the endpoint by `path`, and determines its kind from the direct return-type
   marker (`QueryResult` → query, `MutationResult` → mutation, `StreamResult` →
   stream).
4. **Call over HTTP.** The client encodes the positional argument array once
   with the selected codec. A query tries an AQF-encoded GET URL after
   self-checking round-trip equality and URL length, falling back to POST with
   the same encoded arguments; mutations and streams use POST with a JSON body
   containing the encoded argument array. Streams require
   `Accept: text/event-stream`.
5. **Decode result or error.** The server decodes arguments with the selected
   codec, validates and executes the endpoint, and encodes the result (JSON for
   queries/mutations) or each yielded value (SSE `message` events for streams).
   Errors use a JSON `{ message, code? }` payload encoded with the codec when
   possible and safe JSON fallback otherwise; stream errors are delivered as an
   SSE `error` event.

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
| `builtin` | `name`: `string`, `params`: `ApiType[]` | Schema-level builtin leaf type (for example `Date`, `QueryResult<Todo>`). `params` holds positional generic arguments; `[]` when none. |
| `function` | `arguments`: `ApiArgument[]`, `returns`: `ApiType` | Function signature. Endpoints in the `entries` tree are `ApiEndpoint` nodes, not `function` nodes; function types can still appear inside declared type properties (for example the properties of the `Graph` interface in `types`). |

#### Nodes and declarations

| Type | Fields | Notes |
| --- | --- | --- |
| `ApiNamespace` | `kind: "namespace"`, `name`, `path`, `comment?`, `children` | `name` is the last element of `path`; `children` contains namespaces and endpoints in declaration/reference order. |
| `ApiEndpoint` | `kind: "endpoint"`, `name`, `path`, `comment?`, `arguments`, `returns` | Arguments are positional and ordered. `returns` is the full declared return type including its marker builtin wrapper. |
| `ApiTypeDeclaration` | `name`, `kind`, `parameters`, `comment?`, `properties?`, `type?` | `kind: "interface"` carries `properties`; `kind: "alias"` carries `type`. `parameters` lists generic parameter names in positional order (for example `["T"]`); `[]` if non-generic. |

Rules and notes:

- `ApiTree.entries` and every `children` array preserve the order produced by
  the implementation; clients **MUST NOT** rely on a particular ordering for
  lookup (locate nodes by `name`/`path`).
- Every node's `path` is the full path from its entry root, including the entry
  name: root namespace `["Graph"]`, child namespace `["Graph", "todos"]`,
  endpoint `["Graph", "todos", "list"]`.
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
                "kind": "builtin",
                "name": "QueryResult",
                "params": [
                  {
                    "kind": "array",
                    "items": { "kind": "ref", "name": "Todo", "params": [] }
                  }
                ]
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
endpoint with path `["Graph", "todos", "list"]`.

## 4. Endpoint markers and kinds

### 4.1 Fixed markers

TGP v1 fixes exactly three endpoint kind markers:

| Marker builtin | Endpoint kind | Schema return form |
| --- | --- | --- |
| `QueryResult` | `query` | `QueryResult<T>` |
| `MutationResult` | `mutation` | `MutationResult<T>` |
| `StreamResult` | `stream` | `StreamResult<T>` |

- Markers are **builtin nodes** in the schema/API tree. An endpoint returning
  `QueryResult<Todo>` has:

  ```json
  {
    "kind": "builtin",
    "name": "QueryResult",
    "params": [{ "kind": "ref", "name": "Todo", "params": [] }]
  }
  ```

- The marker is a schema-level, validation-only generic builtin: it carries the
  result type `T` in `params` for discovery and typing; no `{ data: ... }`
  wrapper is placed on the wire. Endpoint results are `T` (one JSON value for
  query/mutation, or each streamed item is `T`).
- The marker name-to-kind mapping is **fixed by protocol version 1**. It is not
  configurable, not carried as metadata on builtin definitions, and not repeated
  in discovery. The server **MUST** derive endpoint kind from the schema marker
  and enforce it; clients derive kind from the marker node in discovery (or from
  the schema type when known).
- In a conforming v1 API the endpoint's **direct return type** **MUST** be one
  of these three marker builtins. The reference implementation recognizes a
  marker only when the return structure directly names the marker (for example
  `QueryResult<T>`); an alias that merely expands to a marker is not recognized
  as a marker by the reference server/client and is treated as unmarked (§4.3).
- Marker builtins are part of the standard builtin set (§9); the server and
  client resolvers unwrap their phantom type, but the wire protocol sees only
  `T`.

### 4.2 Transport rules by kind

For a recognized marker kind, the server **MUST** apply the following rules
before reading arguments or executing the endpoint:

| Kind | Allowed method | Streaming `Accept` | Response | Violations |
| --- | --- | --- | --- | --- |
| `query` | `GET` or `POST` | Must **not** request streaming (`Accept` containing `text/event-stream`) | `200` JSON encoded result | Bad method → `405`; streaming requested → `406` |
| `mutation` | `POST` only | Must **not** request streaming | `200` JSON encoded result | Bad method → `405`; streaming requested → `406` |
| `stream` | `POST` only | **Must** request streaming (`Accept` includes `text/event-stream`) | `200` `text/event-stream` SSE | Bad method → `405`; missing streaming `Accept` → `406` |

Exact reference error messages and check order (JSON-encoded with the endpoint
codec, status as shown):

| Kind | Condition | Status | `message` |
| --- | --- | --- | --- |
| `query` | `Accept` includes `text/event-stream` | `406` | `Only StreamResult endpoints can be streamed` |
| `query` | method is not `GET` and not `POST` | `405` | `QueryResult endpoints only accept GET or POST requests` |
| `mutation` | method is not `POST` | `405` | `MutationResult endpoints only accept POST requests` |
| `mutation` | `Accept` includes `text/event-stream` | `406` | `Only StreamResult endpoints can be streamed` |
| `stream` | method is not `POST` | `405` | `StreamResult endpoints only accept POST requests` |
| `stream` | `Accept` does not include `text/event-stream` | `406` | `StreamResult endpoints must be called with Accept: text/event-stream` |

The reference check order is as listed: for query endpoints streaming is checked
before method; for mutation and stream endpoints method is checked before
streaming. Kind validation runs before argument parsing, body-size/URL-size
checks and endpoint execution. For endpoint `405` responses the reference
implementation does not set an `Allow` header (unlike discovery `405`, which
does; §5.1).

### 4.3 Unknown / unmarked endpoints

TGP v1 assigns no semantics to endpoints whose return type is not one of the
three recognized markers (including an unknown builtin name or a non-builtin
return type). Such endpoints are not conforming v1 endpoints.

Reference implementation behavior for an unmarked endpoint, recorded for
compatibility:

- The server treats the kind as unknown and applies no kind-specific method or
  `Accept` check. A `GET` is decoded as query-style URL arguments; any other
  HTTP method is decoded as a body-carrying request (assuming the server/router
  routes that method); streaming SSE is selected solely by whether `Accept`
  contains `text/event-stream`; otherwise a JSON response is produced.
- The standard client's endpoint-kind map records `undefined` for that path.
  Its normal `exec` operation falls through to query behavior (GET with POST
  fallback); its explicit stream operation always sends a stream POST with SSE.
- An unknown marker builtin name in `returns` is just an ordinary builtin node
  to clients; only the three fixed names have transport semantics.

For an **unknown endpoint path** (a path not corresponding to a callable
endpoint), TGP v1 does not define a dedicated `404` response. The reference
implementation looks up the path, fails inside its engine, and maps
client-caused engine errors (such as invalid entry or argument validation) to
`400` and other errors to `500`, subject to the general error mapping in §6.8.
Routers that return their own `404` outside the handler are deployment
behavior.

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

  This `405` is plain JSON independent of the endpoint codec and is not
  codec-wrapped.
- **Success:** `200` with `Content-Type: application/json` and the discovery
  document as the entire body. No codec envelope, no AQF, no endpoint path.
- **Plain JSON:** the discovery document **MUST** always be plain JSON,
  independent of the endpoint codec (`"web"` or `"json"`). A client **MUST** be
  able to parse and validate discovery before knowing or using the endpoint
  codec.
- **Context:** discovery bypasses endpoint execution, request-scoped context
  hooks and the endpoint codec. The reference implementation serves discovery
  before delegating any other request to the web transport.

### 5.2 Document shape

Protocol version 1 defines the discovery document as exactly:

```ts
interface DiscoveryV1 {
  protocolVersion: 1;
  codec: "web" | "json";
  api: ApiTree;
}
```

```json
{
  "protocolVersion": 1,
  "codec": "web",
  "api": {
    "entries": [],
    "types": []
  }
}
```

| Field | Type | Rules |
| --- | --- | --- |
| `protocolVersion` | JSON number | **MUST** be exactly `1`. It is a number, not a string; `1` and `1.0` parse to the same JSON number. Clients **MUST** reject a missing, non-number or non-1 value. |
| `codec` | JSON string | Closed enum: exactly `"web"` or `"json"`. It names the codec used for endpoint requests, responses, streams and codec-aware error payloads. It does **not** apply to discovery itself. Missing, non-string, empty/whitespace-only and any other string **MUST** be rejected by clients. Servers **MUST NOT** advertise any other name in v1. |
| `api` | `ApiTree` | The API tree described in §3; **MUST** be an object with array members `entries` and `types`. |

The document is **minimal**: v1 does not include a codec implementation, custom
type/tag list, builtins registry, marker map, package version, endpoint kind
mapping or additional metadata. Marker kinds, the seven web codec tags and the
closed codec set are fixed by the protocol version. Standard servers **MUST**
emit only `protocolVersion`, `codec` and `api` in a v1 document.

**Forward compatibility for clients:** a client **MUST** accept additional
unknown top-level fields in a valid v1 discovery document and ignore them for
behavior (the reference client preserves them on the returned object). A v1
server **MUST NOT** require clients to understand extra fields.

### 5.3 Client discovery validation

A client **MUST** fetch discovery with `GET` at the API base URL and validate
it before issuing endpoint calls. Reference client behavior:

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
- Validation order and reference messages:
  1. non-object document → `Invalid standard discovery document`
  2. missing `protocolVersion` → `Invalid standard discovery document: missing protocolVersion`
  3. `protocolVersion` not a number → `Invalid standard discovery document: protocolVersion must be a number`
  4. `protocolVersion !== 1` → `Unsupported standard protocol version <n> (expected 1)`
  5. `codec` not a string or whitespace-only → `Invalid standard discovery document: codec must be a non-empty string`
  6. `codec` not `"web"`/`"json"` → `Unsupported codec "<name>" (expected "web" or "json")`
  7. `api` missing or not an object with array `entries` and `types` → `Invalid standard discovery document: missing api tree`
- The reference client validates only those top-level fields and the array
  members of `api`; it does not deeply validate every node/type inside
  `api` before use. A client consuming untrusted discovery **SHOULD** perform
  deeper structural validation (§10.5).

### 5.4 Server codec configuration and closed enum

The server's endpoint codec is configured as a standard name (`"web"` by
default, or `"json"` in the reference server) and the same name is advertised
in discovery. Supplying any other codec name or a custom codec implementation
**MUST** be rejected; the reference implementation throws/rejects with
`Unsupported codec "<name>" (expected "web" or "json")` before serving. The
server **MUST** use the advertised codec for all endpoint calls and
codec-aware error encoding.

### 5.5 Caching

- Discovery for a given API tree, protocol version and codec is static within a
  server configuration and **MAY** be cached.
- Servers **SHOULD** return the same valid v1 document for repeated discovery
  requests until the API or configured codec changes. The reference
  implementation generates the API tree once per engine and caches discovery
  in memory per engine and per codec identity. It emits no `Cache-Control`,
  `ETag` or `Last-Modified` header, so HTTP-layer caching is left to deployment
  configuration.
- Clients **MAY** cache the discovery document and **SHOULD** provide a way to
  refresh it when the server's API or codec may have changed. The reference
  client fetches discovery lazily once per client through a shared in-flight
  promise (so concurrent first calls do not duplicate the request), caches the
  result, and offers an explicit force-refresh that replaces the cached
  document, selected codec and endpoint-kind metadata; a failed lazy discovery
  clears the pending request so a later attempt can retry.
- Caching discovery is an optimization. A client **MUST NOT** assume discovery
  can never change across sessions or after a refresh (the advertised codec may
  differ).

### 5.6 Exposure warning

Discovery exposes the **full API structure**: entry names, namespaces, endpoint
names/paths, argument names and types, return types, named type declarations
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
  is resolved (§11). Empty segments and trailing slashes are likewise not
  special endpoint aliases.

Examples:

| Path | Relative URL |
| --- | --- |
| `["Graph", "todos", "list"]` | `/api/Graph.todos.list` |
| `["Graph", "aQuery"]` | `/api/Graph.aQuery` |
| `["Graph", "hello world"]` | `/api/Graph.hello%20world` |

### 6.2 Request summary

| Endpoint kind | Method | `Accept` | `Content-Type` | Body / query | Success response |
| --- | --- | --- | --- | --- | --- |
| `query` | `GET` (preferred by client when self-check passes) | Client sets no default `Accept` | Client default header `Content-Type: application/json` even on GET (reference); no body | URL query string = AQF(codec.encode(args)); absent/empty query means `[]` | `200` JSON body = JSON text of `codec.encode(result)` |
| `query` | `POST` (fallback) | Client sets no default `Accept` | `application/json` | Body = JSON text of `codec.encode(args)` (JSON array after decode) | `200` JSON body = JSON text of `codec.encode(result)` |
| `mutation` | `POST` | Client sets no default `Accept` | `application/json` | Body = JSON text of `codec.encode(args)` (JSON array after decode) | `200` JSON body = JSON text of `codec.encode(result)` |
| `stream` | `POST` | `text/event-stream` | `application/json` | Body = JSON text of `codec.encode(args)` (JSON array after decode) | `200` `text/event-stream` SSE events |

Details and exact rules:

- **Arguments are positional.** `args` is always a JSON array in endpoint
  argument order, before codec encoding. `codec.encode(args)` encodes the whole
  array as one value. The body is **not** `{ path, args }`; the path is in the
  URL.
- **POST body:** the client **MUST** send JSON text of the codec-encoded
  arguments array (`JSON.stringify(codec.encode(args))`) with method `POST`.
  The client **MUST** set `Content-Type: application/json` unless the caller
  deliberately overrides it. The server reads the body as UTF-8 text, parses it
  as JSON (malformed JSON → `400`/`InvalidJson` or stream error event), applies
  `codec.decode` to the parsed value, and **MUST** require the decoded value to
  be an array; otherwise it rejects the request (reference: `400`,
  `Request body must be a JSON array of args`, or SSE `error` event for
  streams). A missing/empty body is invalid JSON.
- **GET query:** the URL query string is AQF applied to `codec.encode(args)`
  (§7). The server treats a missing query string (`url.search === ""` or `"?"`)
  as the empty argument array `[]` without decoding it. Otherwise it parses AQF
  and applies `codec.decode`, and **MUST** require the decoded value to be an
  array; otherwise it rejects the request (reference: `400`,
  `Query args in the URL must be an array`, or SSE `error` event for streams).
- **Streaming detection:** the server considers a request streaming when its
  `Accept` header value contains the substring `text/event-stream` (the
  reference check is a case-sensitive substring check on the header value).
  The stream client **MUST** send `Accept: text/event-stream`.
- **Content-Type strictness:** the reference server does not check or require
  `Content-Type` on requests, and does not require `Accept` for query/mutation
  endpoints. Clients **MUST NOT** rely on that leniency; conforming clients send
  the headers in the table. Strict rejection of wrong `Content-Type` is not
  specified in v1 (§11).
- **Request header override:** the reference client merges caller-supplied
  `init.headers` over its default headers; caller-supplied `init` options such
  as `signal` are forwarded, while the method and request body (where
  applicable) are set by the transport.

### 6.3 JSON success responses

For query and mutation endpoints (and unmarked non-streaming endpoints):

- Status is `200`.
- Header `Content-Type: application/json`.
- Body is `JSON.stringify(codec.encode(result))` as text. If the serializer
  yields `undefined` (JavaScript), the reference server sends the JSON literal
  `null`. A serialization or encoding failure is handled as a `500` error
  (§6.8).
- There is no extra envelope beyond the selected codec's own encoding. With the
  `web` codec, a plain value `42` is `{"json":42}`; with the `json` codec it is
  `42`. A `web`-encoded `undefined` result is
  `{"json":null,"meta":{"v":1,"values":["undefined"]}}`.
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

Each item yielded by the endpoint is encoded with the selected codec and sent
as an SSE event:

```
event: message
data: <JSON text of codec.encode(item)>

```

- The canonical event name is `message`, serialized as `event: message`.
- `data` is the JSON serialization of the codec-encoded value (the same
  `JSON.stringify` semantics as §6.3, with `null` if `undefined`). Line breaks
  in the data string are split into multiple `data: ` lines; ordinary JSON
  encoding does not contain literal line breaks.
- Events are separated by a blank line. The reference server emits no `id`,
  `retry`, comment or keep-alive events.
- **Client acceptance:** a client **MUST** accept the canonical `event:
  message` events and **MUST** also treat events with no `event` field (the
  SSE default event type `message`) as messages. The reference client treats any
  event whose name is not `error` as a message event, parses its `data` as JSON
  and applies `codec.decode`; an empty `data` value on a non-error event is
  ignored. Clients adjust to CRLF/CR/LF line endings, ignore lines beginning
  `:`, join multiple `data:` fields with `\n`, parse `event`, `data` and ignore
  `id`/`retry` fields for delivery.
- **Stream errors:** an error before or during iteration is delivered as an
  SSE event with name `error`:

  ```
  event: error
  data: <encoded error payload>

  ```

  The data is the codec-aware encoded `{ message, code? }` payload (with the
  same safe JSON fallback as §6.8). The HTTP status remains `200` once an SSE
  response has started; a client **MUST** treat an `error` event as a failed
  stream and throw/surface an error carrying the decoded `message` and optional
  `code` and `body`. If the `error` event data is empty, the reference client
  uses `Stream error`; if it is non-JSON text, it uses the raw text as the
  message and body; if codec decoding fails, it extracts fields from the raw
  parsed JSON.
- **Pre-stream errors:** `405`/`406` kind violations are returned as JSON before
  streaming starts. `413`/`414` size violations are also returned as JSON with
  their status even when the request asks for `text/event-stream` (§6.8). Other
  argument parsing/decoding errors for a streaming request become an SSE
  `error` event with HTTP `200`. Errors thrown while encoding an individual
  stream item are caught by the SSE producer and emitted as an `error` event
  after any already-emitted values.
- **Cancellation/backpressure:** the reference server's stream is a
  `ReadableStream` driven by an async iterator; stopping consumption closes/
  cancels through the underlying stream/iterator mechanics. TGP v1 does not
  define resumable streams (`Last-Event-ID`), heartbeats or event IDs (§11).

### 6.5 Server request processing order

The reference web/standard handler processes an endpoint request in this order
(useful for predicting which status wins when multiple problems exist):

1. Decode the URL path and determine endpoint kind from the schema/discovery
   return marker.
2. Check kind vs method and streaming `Accept` → `405`/`406` JSON error response
   (codec-encoded).
3. Read arguments:
   - `GET`: check full URL string length against server `maxUrlLength` (default
     `8192`) → `414`; parse AQF query (or `[]` if empty), codec-decode, require
     array.
   - non-`GET` (POST / body-carrying): enforce server `maxBodyBytes` (default
     `1,048,576` bytes = 1 MiB) using declared `Content-Length` and actual
     streamed byte count → `413`; parse JSON, codec-decode, require array.
4. If argument reading failed:
   - `413`/`414` **always** return a JSON error response with that status,
     even if streaming was requested;
   - otherwise if streaming was requested, return an SSE `200` response with an
     `error` event;
   - otherwise return JSON `400` error response.
5. Execute:
   - streaming request: `200` SSE stream; errors during execution/validation/
     encoding become `error` events;
   - non-streaming: run endpoint, codec-encode result, return `200` JSON; engine
     errors classified as client errors (invalid entry/argument validation) map
     to `400`, all other execution/output-validation/encode errors map to `500`.

### 6.6 Status codes

| Status | Where | Cause | Reference code / body notes |
| --- | --- | --- | --- |
| `200` | discovery, query/mutation result, SSE stream | Success | Discovery plain JSON; endpoint result codec-encoded JSON; SSE `text/event-stream` |
| `400` | endpoint (non-streaming) or SSE error event | Malformed JSON body | `message: "Invalid JSON body"`, `code: "InvalidJson"` |
| `400` | endpoint (non-streaming) or SSE error event | AQF parse failure, codec decode failure, or decoded args not an array | Payload `{ message, code? }`; non-array GET message `Query args in the URL must be an array`; non-array POST message `Request body must be a JSON array of args`; codec errors include `CodecErreur` `code` (e.g. `CustomTypeNotFound`, `InvalidCustomTypeValue`, `InvalidResult`) |
| `400` | endpoint | Invalid entry or argument validation failure (client-caused engine error) | Payload `{ message, code? }`; reference validation message like `Invalid arguments passed to root.Graph.aQuery` |
| `405` | endpoint | Disallowed HTTP method for endpoint kind | JSON error payload; reference does not add `Allow` |
| `405` | discovery | Non-`GET` on discovery URL | Plain JSON `{ "message": "Standard discovery endpoint only accepts GET requests" }` + `Allow: GET`; not codec-encoded |
| `406` | endpoint | Query/mutation called with streaming `Accept`, or stream called without it | JSON error payload (§4.2 messages) |
| `413` | endpoint | POST body exceeds server `maxBodyBytes` | `message: "Request body exceeds the maximum size of <N> bytes"`, `code: "PayloadTooLarge"`; returned as JSON even for streams |
| `414` | endpoint | GET full URL exceeds server `maxUrlLength` | `message: "Request URL exceeds the maximum length of <N>"`, `code: "UriTooLong"`; returned as JSON even for streams |
| `500` | endpoint (non-streaming) or SSE error event | Resolver exception, invalid resolved output, or codec encode/serialization failure | JSON error payload / SSE `error` event; code is included if the error carries a `code` (e.g. `CodecErreur` code such as `InvalidJsonValue`) |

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
| Client GET URL length | `2000` characters | Full serialized endpoint URL including query | If exceeded, query falls back to POST with already-encoded args. Reference default (`maxUrlLength` in the web transport). |
| Server GET URL length | `8192` characters | Full serialized request URL (`url.toString().length`) | Exceeded → `414` `UriTooLong` JSON error. Server option `maxUrlLength`. Check applies to GET URLs only. |
| Server request body size | `1 MiB` = `1,048,576` bytes | UTF-8 body bytes (declared `Content-Length` if present, and actual streamed bytes) | Exceeded → `413` `PayloadTooLarge` JSON error. Server option `maxBodyBytes`. |
| Web codec max depth | `128` | Value passed to `encode`/`decode` (including the envelope on decode) | Exceeded → `CodecErreur` code `MaxDepthExceeded` with `path`. Codec construction option `maxDepth`. |
| Web codec max nodes | `100,000` | Nodes visited in value passed to `encode`/`decode` (root counts as 1; envelope/meta count on decode) | Exceeded → `CodecErreur` code `MaxNodesExceeded` with `path`. Codec construction option `maxNodes`. |
| AQF parser limits | `32,768` chars, `4,096` values, depth `128` | GET query text parsed by reference AQF codec | Exceeded → parser error (treated as invalid GET args → `400`/SSE error). Internal reference defaults. |
| AQF stringify depth | `512` | Nested composites encoded by reference AQF stringifier | Exceeded → stringify error; client GET self-check fails and falls back to POST. |

Exact comparison in the reference implementation is strict greater-than: URLs
longer than the limit (`>`), bodies larger than the limit (`>`), node count
`> maxNodes`, depth `> maxDepth`. Invalid negative/fractional codec limits fail
codec construction with `CodecErreur` code `InvalidCodecOptions`.

### 6.8 Error payload shape and codec-aware encoding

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
- **Codec-aware encoding with safe fallback:** the reference
  `encodeErrorPayload` tries in order:
  1. `JSON.stringify(codec.encode(payload))`; if the result is a string, use it.
  2. Otherwise `JSON.stringify(payload)` (plain JSON fallback); if that is a
     string, use it.
  3. Otherwise the literal JSON text `{"message":"Internal server error"}`.
  Exceptions thrown during either serialization attempt are caught and fall
  through to the next step. The HTTP status is preserved as originally selected.
- Discovery errors (non-2xx discovery, invalid discovery JSON) are plain JSON
  and do **not** use this codec-aware endpoint error path.

**Client handling of non-2xx endpoint responses (reference semantics):**

1. Read response text; attempt `JSON.parse`. If parsing fails, body is the raw
   text; message falls back to `HTTP error! status: <status>`, no `code`.
2. If parsed JSON and the selected codec's `decode` succeeds with a non-
   `undefined` value, use that decoded value as the error body; otherwise use
   the raw parsed value. Field extraction is attempted from the decoded value,
   falling back to the raw parsed value, taking non-empty string `message` /
   `code` fields. Decode errors are caught and leave the raw parsed value.
3. Construct a transport error with `message` (extracted `message` or
   `HTTP error! status: <status>`), `status`, `statusText`, optional `code`,
   `body` (decoded value or raw text/JSON) and the `Response` object.
4. For SSE `error` events, the same JSON-parse/codec-decode/fallback extraction
   applies, but there is no HTTP status on the resulting stream error (`status`
   is absent) and an empty payload yields `Stream error`.

This fallback means a client using the `web` codec can still read a plain JSON
fallback error object even when `web` decoding of it fails (the raw parsed
object is inspected), and a server whose result encoding fails still returns a
readable `500` payload.

### 6.9 Request size and read details

- **URL limit:** checked on `GET` requests before parsing the query; a request
  with a non-`GET` method is not subject to the URL length check. The check
  includes scheme, host, base path and query string. A too-long GET URL returns
  `414` with code `UriTooLong` even if the request also has
  `Accept: text/event-stream` (kind check happens earlier; if kind check fails,
  `405`/`406` wins).
- **Body limit:** the reference server first checks a declared numeric
  `Content-Length` header (`> maxBodyBytes` rejects immediately), then streams
  the body and rejects as soon as accumulated bytes exceed the limit. The body
  is decoded as UTF-8 text. Content-Length smaller than actual size does not
  bypass the streaming check.
- **Malformed path percent-encoding** in the request URL is a server error in
  the reference implementation (the path decoder is outside the argument error
  handling); clients must send percent-encoded path segments.
- **Query strings on non-GET endpoints:** the server reads arguments from the
  body for non-GET methods and ignores the URL query string.

## 7. GET query encoding (AQF)

### 7.1 Overview

Short query calls encode the **codec-encoded arguments value** (not the raw
argument array, and not an object with `path`) into the URL query string using
**AQF**, the AQF mode of JSONURL. AQF is a compact, URL-oriented text syntax for
JSON-compatible values. It is not JSON: where JSON uses quote characters and
brackets, AQF uses `(...)` composites, `:` for object keys, `,` for separation
and `!` escapes.

The GET wire value is:

```
AQF( codec.encode(args) )
```

For example, with the `web` codec and arguments `["foo", 123]`:

1. `codec.encode(["foo", 123])` → `{"json":["foo", 123]}` (plain JSON inside
   the web envelope; no `meta` because there are no custom values).
2. AQF → `(json:(foo,123))`.
3. Request: `GET /api/Graph.aQuery?` + `(json:(foo,123))`.

The server parses the query with AQF and decodes the result with the selected
codec: AQF yields `{"json":["foo",123]}`, `web` decode yields
`["foo", 123]`.

For a `Date` argument with `web` codec:

```json
{ "json": ["2024-01-15T00:00:00.000Z"], "meta": { "values": { "0": ["date"] }, "v": 1 } }
```

AQF is `(json:(2024-01-15T00!:00!:00.000Z),meta:(values:(0:(date)),v:1))` (the
colon characters in the ISO timestamp and metadata node are escaped as `!:`;
object key `0` is a string key; see examples below).

With the `json` codec, `args` is passed through unchanged: arguments
`["foo", 123]` encode to `["foo", 123]`, AQF `(foo,123)`, and server AQF parse
yields `["foo", 123]` which `json` decode returns as-is.

### 7.2 Encoding rules (canonical AQF output)

The reference encoder (`stringifyJsonURL`) works on the result of codec
encoding and has these rules:

| Input value | AQF output | Notes |
| --- | --- | --- |
| `null` | `null` | |
| `true` / `false` | `true` / `false` | |
| number `n` (finite, normal) | `String(n)` | e.g. `123`, `-1.5`; actual numbers use JavaScript number stringification (`String(1e21)` → `"1e+21"`, etc.). `-0` has no JSON-safe representation here and is handled by the `web` codec's `number` tag before reaching AQF. |
| `undefined` | root: `undefined` (no string); inside array/object: `null` | Not JSON; for standard codecs the codec should handle `undefined` first (web tag) or the GET self-check will reject lossy encoding and fall back to POST. |
| `function` | root: `(:)`; skipped as array element/object member | Non-JSON; GET self-check catches lossy cases. |
| `bigint` / `symbol` | throws `TypeError` | Client self-check treats stringify failure as GET fallback. |
| array | `()` when empty; `(v1,v2,...)` | Sparse holes and functions are skipped by reference stringifier; `undefined`/`null` elements become `null`; cyclic arrays throw. |
| object | `(:)` when empty; `(k1:v1,k2:v2,...)` | Own enumerable string keys in JS enumeration order; functions skipped; `undefined`/`null` member values become `null`; cyclic objects throw. Keys use the string/key rules below. |

Strings use these exact rules (`stringifyString(text, isKey)`):

1. **Empty string** → `!e` (for both values and keys).
2. **Literal/number-looking strings:** if `text` is `"true"`, `"false"`,
   `"null"`, or matches `^-?\d+(?:\.\d+)?(?:[eE][-]?\d+)?$`:
   - as an **object key**: emit `text` unchanged (object keys are always parsed
     as strings by the grammar);
   - as a **value**: prefix with `!` (`!true`, `!false`, `!null`, `!0`, `!-1`,
     `!-1.5`).
3. **Plus-exponent strings:** if `text` matches
   `^-?\d+(?:\.\d+)?[eE]\+\d+$` (e.g. `1e+3`, `-1.0e+3`), replace the first `+`
   with `!+` (e.g. `1e!+3`, `-1.0e!+3`).
4. **Space-exponent strings:** if `text` matches
   `^-?\d+(?:\.\d+)?[eE] \d+$` (e.g. `1e 3`, `-1e 3`), prefix `!` and replace
   the space with `+` (e.g. `!1e+3`, `!-1e+3`).
5. **Everything else:** percent-encode like `encodeURIComponent`, then apply
   AQF literal escapes:

   | Encoded form / character | Replacement |
   | --- | --- |
   | `%20` (space) | `+` |
   | `!` or `%21` | `!!` |
   | `%24` | `$` |
   | `(` or `%28` | `!(` |
   | `)` or `%29` | `!)` |
   | `+` or `%2B` | `!+` |
   | `,` or `%2C` | `!,` |
   | `:` or `%3A` | `!:` |
   | `%3B` | `;` |

   Other characters remain percent-encoded as UTF-8 bytes (for example `é` →
   `%C3%A9`, `"` → `%22`, `/` → `%2F`, `%` → `%25`). Characters that
   `encodeURIComponent` leaves unescaped (letters, digits, `-`, `_`, `.`, `~`,
   `*`, `'`, and after the table mapping `$`, `;`) remain literal.

Exact examples (verified against the reference tests):

| Value | AQF |
| --- | --- |
| `null` | `null` |
| `true` / `false` | `true` / `false` |
| `0`, `123`, `-123`, `-1.5` | `0`, `123`, `-123`, `-1.5` |
| `[]` / `{}` | `()` / `(:)` |
| `[[], {}]` | `((),(:))` |
| `{ a: {}, b: [] }` | `(a:(:),b:())` |
| `""` | `!e` |
| `"!"` | `!!` |
| `"!e"` | `!!e` |
| `" "` (single space) | `+` |
| `"+"` | `!+` |
| `"a b"` | `a+b` |
| `"a+b"` | `a!+b` |
| `"a(b)"` | `a!(b!)` |
| `"a,b"` | `a!,b` |
| `"a:b"` | `a!:b` |
| `"a!b"` | `a!!b` |
| `"a%b"` | `a%25b` |
| `"a\"b"` | `a%22b` |
| `"a;b"` | `a;b` |
| `"a/b"` | `a%2Fb` |
| `"é"` | `%C3%A9` |
| `"true"`, `"false"`, `"null"` | `!true`, `!false`, `!null` |
| `"0"`, `"01"`, `"-1"`, `"-1.5"`, `"-1e3"` | `!0`, `!01`, `!-1`, `!-1.5`, `!-1e3` |
| `"1e3"` | `!1e3` |
| `"1e+3"` | `1e!+3` |
| `"-1e+3"` | `-1e!+3` |
| `"1e 3"` | `!1e+3` |
| `"-1e 3"` | `!-1e+3` |
| `{ a: 1, b: "x" }` | `(a:1,b:x)` |
| `{ "": 1 }` | `(!e:1)` |
| `{ true: "false" }` | `(true:!false)` |
| `{ "-1": "x" }` | `(-1:x)` |
| `{ "1e+3": "x" }` | `(1e!+3:x)` |
| `{ "1e 3": "x" }` | `(!1e+3:x)` |
| `{ "!": "," }` | `(!!:!,)` |
| `{ "(": ")" }` | `(!(:!))` |
| `{ "a b": "x y" }` | `(a+b:x+y)` |
| `["foo", 123]` | `(foo,123)` |

Reference stringifier guards: cycle detection throws `TypeError`; nesting depth
greater than `512` throws `RangeError`.

### 7.3 Decoding rules (AQF parser)

The reference parser (`parseJsonURL`):

- Accepts an optional leading `?` and strips it. An empty input (or just `?`)
  is invalid. The entire remaining input **MUST** be exactly one value; trailing
  text is a `SyntaxError`.
- Composites:
  - `()` → empty array; `(:)` → empty object.
  - `(v1,v2,...)` → array; `(k1:v1,k2:v2,...)` → object. The parser
    distinguishes an object when the first literal is followed by `:`; object
    keys are parsed in forced-string mode. `(` nested directly is an array
    element.
  - Values are separated by commas; missing/extra separators, unclosed
    composites, empty object value and malformed structures throw `SyntaxError`.
- Literals are classified in this order:
  1. exact `true`, `false`, `null` → boolean/null (unless forced to string,
     e.g. object key or `!`-escaped);
  2. number grammar: optional `-`, integer (`0` or a non-zero-leading digit
     sequence), optional `.digits`, optional exponent `[eE]` with optional raw
     `+` or `-` and digits. Examples: `-0` parses as number `-0`; `-1e3` as
     `-1000`; `01` fails number parsing and becomes string `"01"`;
  3. otherwise string literal.
- String literal decoding:
  - A raw `+` decodes to a space unless it is preceded by an odd number of
    bang escape tokens (`!` or percent-encoded `%21`) — this is how `+` after
    `!`/`!!` is disambiguated (`!+` is literal `+`, `!!+` is `! `).
  - Percent-encoded sequences (`%HH`) are decoded; malformed `%` sequences throw
    `SyntaxError`.
  - If the decoded string is exactly `!e`, it becomes the empty string `""`
    (while `!!e` unescapes to the literal string `"!e"`).
  - Then `!X` escapes are unescaped for `X` in
    `! ( ) + , - : 0 1 2 3 4 5 6 7 8 9 t f n`; any other escape (or trailing
    `!`) throws `SyntaxError`. Thus `!true` → `"true"`, `!false` → `"false"`,
    `!null` → `"null"`, `!0` → `"0"`, `!-1` → `"-1"`, `!!-1` → `"!-1"`,
    `!-` → `"-"`, and the special empty-string token `!e` → `""` (while
    `!!e` → `"!e"`).
  - Note that percent-decoding happens before escape unescaping; `%21%21`
    decodes to `"!!"` and yields `"!"`.
- Reference parser limits (defaults): max input characters `32768` (`1 << 15`),
  max values `4096` (`1 << 12`), max composite depth `128`; exceeding them
  throws an error (`MaxParseChars`/`MaxParseValues`/`MaxParseDepth`).
- Exact examples: `parse("(!-0,!-1,!-1.5,!-123,!-1e3)")` →
  `["-0","-1","-1.5","-123","-1e3"]` (strings); `parse("(-1,-1.5,-123,-1e3)")`
  → `[-1,-1.5,-123,-1000]` (numbers); `parse("-0")` → `-0` (number);
  `parse("!-1")` → `"-1"`; `parse("(!!-1)")` → `["!-1"]`;
  `parse("a%2Bb")` → `"a+b"`; `parse("a+b")` → `"a b"`;
  `parse("a!+b")` → `"a+b"`.

### 7.4 Required GET self-check and POST fallback

Clients **MUST** encode arguments once per call and use this GET/POST selection
algorithm (matching the reference client):

1. Encode the positional argument array exactly once with the selected codec:
   `encodedArgs = codec.encode(args)`. The encoded value is used for both the
   GET query and, if needed, the POST body. **Do not encode again** on fallback.
2. Attempt to AQF-stringify `encodedArgs`. If stringifying throws or returns
   `undefined`, choose POST fallback.
3. Build the endpoint URL from the base URL and encoded path; set its query
   component to `?` + the AQF string. If the resulting full URL string length
   exceeds the client `maxUrlLength` (default `2000`), choose POST fallback.
4. **Round-trip self-check:** parse the built URL's `search` component with the
   AQF parser and compare the parsed value to `encodedArgs` using deep JSON
   equality:
   - `Object.is` equality for primitives (so `NaN` compares equal to `NaN` and
     `-0` is distinct from `0`);
   - arrays must both be arrays of equal length with recursively equal items;
   - objects must have the same number of own enumerable keys, every key in
     both, and recursively equal values (key order does not matter).
   If parsing throws or the comparison is not equal, choose POST fallback.
5. If self-check passes, send `GET <url>` (reference default header
   `Content-Type: application/json`; caller headers merged). If POST fallback
   is chosen, send `POST <endpointUrl>` with body
   `JSON.stringify(encodedArgs)`, default header `Content-Type: application/json`,
   and the same already-encoded arguments. The server sees identical codec input
   on either path.

This self-check prevents a GET request from being sent when AQF cannot
round-trip the encoded value (for example values that JSON/AQF would merge to
`null`, `-0`/`NaN` through the `json` codec, unsupported runtime values, or URL
serialization changes) and guarantees a malformed GET encoding does not reach
the server as different arguments. The reference tests explicitly verify
encoding is called once and fallback POST body is the already-encoded value.

Server side GET decoding:

1. If `url.search` is `""` or `"?"`, args = `[]`.
2. Otherwise parse the URL search text as AQF and call `codec.decode(parsed)`.
3. The decoded value **MUST** be an array; otherwise reject (`400` or SSE error
   event as applicable).

## 8. Standard codecs

### 8.1 Codec model and standard names

A codec is conceptually:

```ts
interface Codec {
  encode(value: unknown): unknown; // application value -> JSON-compatible value
  decode(value: unknown): unknown; // JSON-parsed value -> application value
}
```

TGP v1 standardizes exactly two codec names:

| Name | Codec | Support requirement |
| --- | --- | --- |
| `"web"` | Strict envelope codec with seven fixed value tags (§8.2) | Every conforming v1 client **MUST** support it; a server advertising it **MUST** implement these exact rules. |
| `"json"` | Permissive identity codec for plain JSON (§8.1) | Every conforming v1 client **MUST** support it; a server advertising it **MUST** implement identity behavior. |

The selected codec is advertised in discovery and applies symmetrically to:

- query/mutation/stream argument arrays (`codec.encode(args)` / `codec.decode`);
- successful result values (query/mutation JSON body; each stream SSE `message`
  data);
- SSE error event payloads and non-streaming HTTP error payloads (codec-aware
  encoding with safe JSON fallback, §6.8);
- not to discovery itself, which is always plain JSON.

Custom codecs, custom wire types/tags and codec implementation overrides are
**not protocol extensions** in v1 and belong to non-standard usage. The
discovery `codec` field is a closed enum; `"web"` with extra tags or a renamed
codec is not TGP v1. The reference implementation exposes custom codec/custom
type APIs through its lower-level web transport/package exports, but the
standard preset does not accept codec implementations or custom type lists and
never advertises them. A TGP v1 API **MUST NOT** rely on custom tags or custom
codecs for interoperability.

#### `"json"` — identity JSON codec

The `json` codec is exactly the identity:

- `encode(value)` returns `value` unchanged (same reference; no traversal,
  no validation, no cycle/depth/node checking, no copying).
- `decode(value)` returns `value` unchanged.
- Its custom tag list is empty; it has no envelope and no metadata.
- It is only safe for values representable as ordinary JSON.

The JSON layer (`JSON.stringify` on send, `JSON.parse` on receive) does the
actual transformation, with standard JavaScript JSON semantics. Consequences
clients/servers must account for:

| Application value | What plain JSON does | Result on `json` codec / risk |
| --- | --- | --- |
| Plain string, finite number, boolean, `null`, arrays, plain objects | Preserved | Interoperable |
| `undefined` as object property | Dropped by `JSON.stringify` | Property missing after decode; not round-trip safe. In an array, becomes `null`. |
| `NaN`, `Infinity`, `-Infinity` | Serialized as `null` by `JSON.stringify` | Lost; not round-trip safe. |
| `-0` | Serialized as `0` | Sign lost; not round-trip safe. |
| `Date` | Serialized via `toJSON` to ISO string | Arrives as string, not `Date`; can mismatch a schema expecting `Date`. |
| `BigInt` | `JSON.stringify` throws `TypeError` | Encode/serialization fails (server maps to `500`; error fallback). |
| `Map`, `Set`, `Error`, custom class instances | Serialize their enumerable own properties (often `{}`), losing prototype/runtime type | Arrives as plain object; TypeScript client type mismatch. |
| Functions, symbols | Omitted from objects, become `null` in arrays (or `undefined` at root) | Lost. |
| Cyclic objects | `JSON.stringify` throws | Fails. |
| `toJSON` methods | Invoked by JSON serialization | Changes wire value. |

The `json` codec therefore passes values through JSON "as-is": it does not
throw for non-JSON runtime types like `Map`, but those values lose their runtime
type over the wire, potentially creating a client type mismatch with the
discovered `ApiTree` type. TGP v1 servers **SHOULD** only expose values
representable as JSON when advertising `"json"`. The server remains
authoritative for schema validation.

### 8.2 `"web"` — strict web codec

The `web` codec is a strict envelope codec. It preserves plain JSON plus seven
fixed custom-tag value types and rejects unsupported runtime values.

#### 8.2.1 Envelope

The wire value (and the input to `decode`) is a JSON object:

```ts
interface WebEnvelope {
  json: JsonSafeValue;
  meta?: {
    v: 1;
    values?: MetaValues;
  };
}
```

- `json` is the encoded JSON-compatible representation of the value. It
  **MUST** itself be JSON-safe: `null`, string, boolean, finite number other
  than `-0`, dense arrays, and plain objects whose enumerable values are
  JSON-safe (no `undefined`, `NaN`, `Infinity`, `-0`, bigint, symbol, function,
  Date/Map/Set/Error/class instance, sparse holes or cycles).
- `meta` **MUST** be omitted when the value contains no custom-tagged values
  anywhere in the tree. Ordinary arrays/objects/strings that look like tag
  names are never misinterpreted because metadata lives outside `json`.
- When metadata is present, `meta.v` **MUST** be the number `1` and
  `meta.values` carries the annotations. Canonical encoding includes both
  `values` and `v: 1`; JSON member order is not semantically significant.
- `meta.values` has one of two shapes mirroring the composite structure:
  1. **Root custom value:** a metadata node `[tag]` or `[tag, children]` (for
     example `["date"]`).
  2. **Custom values inside a root composite:** a plain object mapping
     relative paths from the root to metadata nodes, for example
     `{"at": ["date"], "items.0": ["undefined"]}`. Paths use `.` between
     object keys and numeric array indices. Literal `.` and ``\`` characters
     in object keys are escaped in metadata paths with a backslash: `.` →
     `\.`, `\` → `\\`.
- A metadata node is an array `[typeName]` or `[typeName, children]` where
  `typeName` is a string tag and `children` (when present) is an object mapping
  paths relative to that custom value's payload to further metadata nodes.
  Standard v1 tags always have simple JSON payloads, so their nodes are
  `[tag]` with no children. (Children are relevant to non-standard/custom codec
  types, where a custom payload itself contains tagged values; TGP v1 standard
  tags do not use them.)
- Plain values encode as just `{ "json": ... }` with no `meta`.

Encode/decode examples:

| Value | Encoded envelope |
| --- | --- |
| `"hello"` | `{"json":"hello"}` |
| `42` | `{"json":42}` |
| `[1, "a", true, null]` | `{"json":[1,"a",true,null]}` |
| `{ a: 1 }` | `{"json":{"a":1}}` |
| `new Date("2024-01-15T00:00:00.000Z")` | `{"json":"2024-01-15T00:00:00.000Z","meta":{"v":1,"values":["date"]}}` |
| `{ a: undefined, b: 1 }` | `{"json":{"a":null,"b":1},"meta":{"v":1,"values":{"a":["undefined"]}}}` |
| `[1, undefined, 2]` | `{"json":[1,null,2],"meta":{"v":1,"values":{"1":["undefined"]}}}` |
| `{ at: Date(...), items: [undefined, 2n] }` | `{"json":{"at":"2024-01-15T00:00:00.000Z","items":[null,{"negative":false,"digits":"2"}]},"meta":{"v":1,"values":{"at":["date"],"items.0":["undefined"],"items.1":["bigint"]}}}` |

Decode examples: `web.decode(JSON.parse('{"json":"hello"}'))` → `"hello"`;
`web.decode(JSON.parse('{"json":"2024-01-15T00:00:00.000Z","meta":{"v":1,"values":["date"]}}'))`
→ `Date` instance; `web.decode(JSON.parse('{"json":[1,null,2],"meta":{"v":1,"values":{"1":["undefined"]}}}'))`
→ `[1, undefined, 2]`.

#### 8.2.2 Envelope and metadata validation

On `decode` (and generally when consuming wire values), the reference `web`
codec enforces:

1. Top-level value **MUST** be a plain object (`[object Object]` with prototype
   `Object.prototype` or `null`) with an own `json` property. Missing `json`,
   `null`, arrays and non-plain objects are rejected with `CodecErreur` code
   `InvalidResult`.
2. If `meta` is present, it **MUST** be a plain object. If `meta.v` is present
   and not `1`, reject with `InvalidResult` (unsupported metadata version). If
   `meta.values` is present, `meta.v` **MUST** be `1`; otherwise reject with
   `InvalidResult`.
3. `meta.values` if present **MUST** be either:
   - a metadata node array of length 1 or 2 (`[typeName]` or
     `[typeName, children]`), where `typeName` is a string and `children` is a
     plain object; or
   - a plain object whose entries map metadata paths to validated metadata
     nodes.
   Any other shape (e.g. string, array length 3, non-string tag, non-object
   children) is rejected with `InvalidResult`. Every path is parsed with
   backslash escaping only for `\\` and `\.`; invalid escapes/paths reject with
   `InvalidMetaPath`.
4. Metadata nodes are validated recursively. Tags are looked up in the codec's
   fixed tag set; an unknown tag is rejected with `CustomTypeNotFound` (with
   `tag` in error metadata) when its node is reached during restoration.
5. The `json` payload **MUST** be JSON-safe (the strict assertion scans it
   before restoration copies it). Non-JSON trees (`Map`, `Set`, `Error`,
   `Date`, class instances, `undefined`, `NaN`, `-0`, `Infinity`, bigint,
   symbol, function, sparse array, cycles) are rejected with `InvalidJsonValue`
   at a JSON path (for example `$.x.y`). Note that `-0`, `NaN`, `Infinity`,
   `undefined`, etc. are valid only when represented by the corresponding
   fixed tag, not as raw `json` payload.
6. A tag node's payload is validated by the tag rules in §8.2.3; bad payloads
   reject with `InvalidCustomTypeValue` (with `tag`). Unknown/malformed
   envelopes/tags do not fall back to interpreting `json` as plain data.

**Reference path detail:** tag lookup in the reference engine is lazy: it
happens when restoration reaches the annotated value. Metadata paths that do not
align with a traversed array/object value (for example a path pointing inside a
primitive, or any path under a root that is not a composite) may therefore be
ignored, so an unknown tag on such an unreachable path is not rejected. Writers
**MUST** only emit metadata paths that identify actual tagged values; deeper
validation of unreachable metadata is an open question (§11).

**Canonical writer rules:** writers **MUST** emit only `json` and optional
`meta` with `v: 1` and `values` exactly as described; omit `meta` when no tags
occur; emit `meta.values` as a metadata node for a root custom value and as a
path map for tags nested in a composite; escape `.` and `\` in metadata keys.
The reference reader ignores unrecognized extra members on the envelope/meta
object if the required fields are valid, and accepts a `meta` object with no
`values` (or `meta: {}`) as no metadata; writers **SHOULD NOT** rely on extra
members for v1 interoperability. Reference decode also accepts `meta.values` as
a root node or path map and reconstructs any tree shape described by them.

**Copy semantics:** encode/decode produce JSON-compatible copies; shared
references in an input are encoded per occurrence and restored as distinct
objects/instances (reference identity is not preserved). Cycles are rejected.

#### 8.2.3 The seven fixed tags

TGP v1 `"web"` defines exactly these seven tags. Each tag appears as the string
in metadata nodes; payloads are as follows. For tags with fixed object payloads
(`bigint`, `regexp`, `temporal`), the payload **MUST** be a plain object with
exactly the listed keys and no extras.

| Tag | JavaScript/runtime value | Wire payload in `json` | Encode rule | Decode validation |
| --- | --- | --- | --- | --- |
| `date` | `Date` | string | `value.toISOString()`; invalid Date throws `InvalidCustomTypeValue` (`tag: "date"`) | Must be string; `new Date(value)` must be valid; canonical check requires `new Date(value).toISOString() === value` (e.g. `2024-01-15T00:00:00.000Z`; date-only and no-milliseconds forms rejected). Returns `Date`. |
| `bigint` | `bigint` | object `{ "negative": boolean, "digits": string }` | `negative = value < 0n`; `digits = abs(value).toString()`; e.g `123n` → `{"negative":false,"digits":"123"}`, `-123n` → `{"negative":true,"digits":"123"}`, `0n` → `{"negative":false,"digits":"0"}` | Plain object with exact keys; `negative` boolean; `digits` string matching `^(?:0|[1-9][0-9]*)$` (no leading zeros, no sign, not empty); `negative:true,digits:"0"` rejected as non-canonical negative zero. Returns `BigInt`. |
| `url` | `URL` | string | `value.href` | Must be string accepted by `new URL(value)`; invalid URL throws `InvalidCustomTypeValue` (`tag: "url"`). Returns `URL` (reference does not require the string equal re-serialized `href`; it normalizes via `new URL`). |
| `regexp` | `RegExp` | object `{ "source": string, "flags": string }` | `{"source": value.source, "flags": value.flags}`; e.g `/ab+c/gi` → `{"source":"ab+c","flags":"gi"}` | Plain object with exact keys; both strings; `new RegExp(source, flags)` must succeed (valid pattern and flags; duplicate/invalid flags or bad pattern reject). Returns `RegExp`. |
| `number` | special `number`: `NaN`, `Infinity`, `-Infinity`, `-0` | string token | `NaN` → `"NaN"`, `Infinity` → `"Infinity"`, `-Infinity` → `"-Infinity"`, `-0` → `"NegZero"`. Ordinary finite numbers other than `-0` are plain JSON numbers with no tag/meta. | Payload must be one of `"NaN"`, `"Infinity"`, `"-Infinity"`, `"NegZero"`; the reference decoder also accepts the alternate token `"-0"` for `-0`. Any other string/number/null rejects with `InvalidCustomTypeValue` (`tag: "number"`). Returns corresponding number (`-0` checked with `Object.is`). |
| `temporal` | Temporal values of 8 kinds | object `{ "kind": TemporalKind, "value": string }` | `kind` detected from runtime tag `[object Temporal.<Kind>]`; `value = value.toString()`. `TemporalKind` is one of `Instant`, `ZonedDateTime`, `PlainDateTime`, `PlainDate`, `PlainTime`, `PlainYearMonth`, `PlainMonthDay`, `Duration`. | Plain object with exact keys; `kind` must be one of the eight names; `value` string; restores via available Temporal namespace constructor `namespace[kind].from(value)`. Missing constructor/from → `TemporalUnavailable` (`tag: "temporal"`); invalid value or constructor error → `InvalidCustomTypeValue` (`tag: "temporal"`). |
| `undefined` | `undefined` | `null` | `json: null` with tag `undefined` | Payload **MUST** be exactly `null`; booleans/numbers/strings/objects reject with `InvalidCustomTypeValue` (`tag: "undefined"`). Returns `undefined`. |

Additional tag notes:

- **`date`:** encode checks `Number.isNaN(value.getTime())` / `toISOString` and
  throws `InvalidCustomTypeValue` for invalid Date. `toISOString()` always uses
  UTC with milliseconds (`YYYY-MM-DDTHH:mm:ss.sssZ`); decode's canonical check
  rejects non-canonical strings such as `"2024-01-15"`,
  `"2024-01-15T00:00:00Z"` and normalized invalid dates like `"2024-02-30T00:00:00.000Z"`.
- **`bigint`:** payload is GET/AQF-safe (no huge decimal string ambiguity in
  metadata); `digits` is always unsigned canonical decimal; negative zero
  cannot occur.
- **`number`:** finite numbers outside the four special cases use ordinary JSON
  numbers. `-0` must use the tag because JSON serialization loses its sign;
  canonical encode emits `"NegZero"`; decoders **SHOULD** accept both
  `"NegZero"` and the reference-compatible alternate token `"-0"`.
- **`temporal`:** encode detects Temporal values by their `Symbol.toStringTag`/
  `Object.prototype.toString` tag, not by `instanceof`; any value with a valid
  `toString()` and matching tag is encoded. Decode needs an actual constructor:
  the configured Temporal namespace (server/client option) takes precedence;
  if none is configured, the codec lazily uses `globalThis.Temporal`. TGP/the
  reference implementation never imports a Temporal polyfill at runtime. If the
  namespace or requested kind's constructor with `.from` is unavailable, decode
  throws `CodecErreur` code `TemporalUnavailable` with `tag: "temporal"` and a
  cause; if `from` throws for a malformed value, it throws
  `InvalidCustomTypeValue` with `tag: "temporal"`.
- **`undefined`:** preserves presence of explicit `undefined` values in
  objects and arrays, unlike plain JSON. Example: `{a: undefined, b: 1}` encodes
  to `json: {a: null, b: 1}` plus metadata `{a: ["undefined"]}`; decode
  restores own property `a` with value `undefined`. `[1, undefined, 2]` uses
  metadata path `"1": ["undefined"]`.
- **Examples (encode → decode):**
  - date: `new Date("2024-01-15T00:00:00.000Z")` →
    `{"json":"2024-01-15T00:00:00.000Z","meta":{"v":1,"values":["date"]}}` →
    `Date`.
  - bigint: `123n` →
    `{"json":{"negative":false,"digits":"123"},"meta":{"v":1,"values":["bigint"]}}`
    → `123n`; `-123n` uses `{"negative":true,"digits":"123"}`.
  - url: `new URL("https://example.com/a?x=1")` →
    `{"json":"https://example.com/a?x=1","meta":{"v":1,"values":["url"]}}` →
    `URL`.
  - regexp: `/ab+c/gi` →
    `{"json":{"source":"ab+c","flags":"gi"},"meta":{"v":1,"values":["regexp"]}}`
    → `RegExp`.
  - number: `NaN` →
    `{"json":"NaN","meta":{"v":1,"values":["number"]}}` → `NaN`; `-0` →
    `{"json":"NegZero","meta":{"v":1,"values":["number"]}}` → `-0`;
    `Infinity`/`-Infinity` use `"Infinity"`/`"-Infinity"`.
  - temporal: `Temporal.PlainDate.from("2024-01-15")` →
    `{"json":{"kind":"PlainDate","value":"2024-01-15"},"meta":{"v":1,"values":["temporal"]}}`
    → `Temporal.PlainDate`.
  - undefined: `undefined` →
    `{"json":null,"meta":{"v":1,"values":["undefined"]}}` → `undefined`.

#### 8.2.4 Rejected values and strictness

On `encode`, the `web` codec runs a guard and strict traversal:

- Plain JSON values are accepted and copied.
- The seven tagged runtime types are accepted (invalid `Date`/regexp/URL/
  Temporal payload checks apply as above).
- Unsupported values are rejected with `CodecErreur` code `InvalidJsonValue`
  (and `path` metadata pointing into the input tree, formatted as `$`,
  `$.prop`, `$["non-identifier"]`, `$[index]`). Examples:
  - `Map`, `Set`, `Error`, custom class instances, `Date`-unrelated class
    objects, functions, symbols → `InvalidJsonValue`;
  - plain object values that are not JSON-safe after custom-type matching,
    symbols, etc.;
  - sparse arrays (holes) → `InvalidJsonValue` at the hole's array index path;
  - `NaN`/`Infinity`/`-Infinity`/`-0`/`undefined` when their custom tags are
    disabled (standard `web` codec enables them);
  - non-JSON values at the root of a custom tag's sanitized payload (custom
    codecs only) → `InvalidSanitizedValue`.
- Cycles are detected during encode and rejected with `CodecErreur` code
  `CycleDetected` (no tag/path).
- `Map`, `Set`, `Error`, functions, symbols and custom classes are not
  serializable by standard `web`; they are rejected rather than coerced.
- On `decode`, the input `json` tree is strictly asserted to be JSON-safe before
  restoration; non-JSON runtime objects in `json` (including `Map`, `Set`,
  `Error`, `Date`, class instances, `undefined`, `NaN`, `-0`, bigint, symbol,
  function, sparse array) reject with `InvalidJsonValue`, and cycles in the
  input JSON tree also reject with `InvalidJsonValue` (at path metadata).
- Object own properties named `constructor` or `__proto__` are handled as own
  data keys during encode/decode; the reference decoder creates ordinary plain
  objects (with `Object.prototype`); shared references are duplicated.

#### 8.2.5 Limits and errors

- The `web` codec inherits the guard defaults `maxDepth = 128` and
  `maxNodes = 100_000`, both configurable at codec construction. The guard runs
  iteratively before encode/restore on the value passed in; on decode that
  includes the envelope object itself (and `meta`, when present). Exceeding
  depth/nodes throws `CodecErreur` codes `MaxDepthExceeded` /
  `MaxNodesExceeded` with `path` metadata. Non-negative integer validation of
  these options fails construction with `InvalidCodecOptions`.
  - `maxDepth` counts edges from the outermost input value (depth 0 at root);
    exceeding `depth > maxDepth` fails.
  - `maxNodes` counts every visited node occurrence, starting at 1 for the
    root; exceeding `nodes > maxNodes` fails. Shared object references still
    count per occurrence/edge, while their children are traversed once.
  - Paths use `$` root, `.key` for identifier-like keys, `["key"]` otherwise,
    and `[index]` for arrays (e.g. `$.json.a.b` during decode validation).
- Codec errors carry structured data accessible via the reference error store
  `CodecErreur`: `{ code, tag?, path? }` plus an optional `cause` error. The
  standard wire error payload includes only `message` and `code`, not `tag` or
  `path` (§6.8).

**`CodecErreur` code catalog** (reference codec error vocabulary; rows marked
non-standard arise only from custom codec configuration outside TGP v1):

| Code | Meaning / when seen with standard codecs |
| --- | --- |
| `InvalidJsonValue` | A `json` payload/tree is not strictly JSON-safe, or encode input contains an unsupported runtime value or sparse-array hole. Includes optional `path`. |
| `InvalidResult` | Malformed web envelope or metadata structure; missing `json`, bad `meta`, unsupported metadata `v`, invalid metadata node/values shape. |
| `InvalidMetaPath` | Malformed metadata path escape/format; includes `path`. |
| `CustomTypeNotFound` | Metadata references a tag not enabled in the codec (unknown tag or disabled tag); includes `tag`. |
| `InvalidCustomTypeValue` | Payload for a known tag is invalid (bad date canonical form, bad bigint object, bad URL, bad regexp, bad number token, bad temporal object/value, non-null undefined payload); includes `tag` and usually `cause`. |
| `CycleDetected` | Cycle in value passed to encode. |
| `MaxDepthExceeded` | Value exceeds `maxDepth`; includes `path`. |
| `MaxNodesExceeded` | Value exceeds `maxNodes`; includes `path`. |
| `TemporalUnavailable` | Temporal constructor/`from` unavailable for requested kind during decode; includes `tag: "temporal"` and `cause`. |
| `InvalidCodecOptions` | Invalid codec construction options (e.g. negative/fractional `maxDepth`/`maxNodes`, empty codec name). Not a wire-data error; reference configuration error. |
| `InvalidSanitizedValue` | Custom tag's sanitized payload is not JSON-safe at root (non-standard custom types only). |
| `DuplicateCustomType` | Duplicate custom tag descriptors configured (non-standard custom codec only). |
| `InvalidCustomType` | Invalid custom type descriptor configured (non-standard custom codec only). |
| `UnsupportedCustomType` | `allowTags` requested an unregistered tag (non-standard custom codec only). |
| `EncodeFailed` / `DecodeFailed` | Wrapper code for unexpected failures during codec callbacks/operations when not otherwise classified. |

The reference implementation wraps unexpected callback/operation errors in
`CodecErreur` (preserving existing `CodecErreur` and reclassifying underlying
JSON/zenjson errors into the codes above). Unknown tags encountered during
restoration fail decode with `CustomTypeNotFound`; see §8.2.2 for the reference
caveat about unreachable metadata paths.

## 9. Builtins and schema values

### 9.1 Builtins are schema vocabulary, not wire metadata

A builtin is a schema-level leaf type. In `ApiTree` it appears only as:

```json
{ "kind": "builtin", "name": "<builtinName>", "params": [] }
```

with generic arguments, when any, in `params` (for example
`QueryResult<Todo>` has `params: [{ "kind": "ref", "name": "Todo", "params": [] }]`).

- Builtins are **validation/schema-only**. They carry no serialization rule,
  transport kind metadata, codec tag name or wire representation in the API
  tree or discovery.
- Marker kinds are fixed by protocol from the builtin **name** on an endpoint's
  direct return type (§4); marker builtins are part of the standard builtin set
  but still only schema-level nodes.
- `ApiTree` has no separate `builtins` registry: builtins appear embedded in
  `ApiType` nodes wherever the schema references them. `types` contains only
  declared interfaces/aliases.

### 9.2 Standard builtins

The standard preset defines these builtin names (15 total in the reference
implementation):

| Builtin name | Role / schema meaning | Wire representation under v1 codecs |
| --- | --- | --- |
| `QueryResult`, `MutationResult`, `StreamResult` | Generic endpoint markers (exactly one type argument `T` in reference); phantom wrapper, resolver returns unwrapped `T` | No wrapper on wire; result is `T` (§4) |
| `Date` | JavaScript `Date` | `web`: tag `date`; `json`: JSON serialization (ISO string / lossy) |
| `BigInt` | JavaScript `bigint` | `web`: tag `bigint`; `json`: `JSON.stringify` throws / lossy |
| `URL` | `URL` object | `web`: tag `url`; `json`: JSON serialization (typically the href string; runtime `URL` is lost) |
| `RegExp` | `RegExp` object | `web`: tag `regexp`; `json`: often `{}` (runtime `RegExp` is lost) |
| `Temporal.Instant`, `Temporal.ZonedDateTime`, `Temporal.PlainDateTime`, `Temporal.PlainDate`, `Temporal.PlainTime`, `Temporal.PlainYearMonth`, `Temporal.PlainMonthDay`, `Temporal.Duration` | Temporal values of the eight kinds | `web`: tag `temporal` with `kind` matching suffix; `json`: not preserved (relies on JSON serialization, may fail or lose type) |
| (runtime `undefined`) | Not a TS schema type in the reference parser, but standard `web` codec has tag `undefined` for explicit runtime `undefined` values | `web`: tag `undefined`; `json`: dropped/null in JSON |

Standard builtins are validation-only in the standard preset; e.g. `QueryResult`
enforces a single type argument in the reference schema builder but otherwise
returns its phantom type; `Date`, `BigInt`, `URL`, `RegExp` and temporal
builtins validate runtime instances. Wire encoding is still performed solely by
the selected codec based on runtime values.

### 9.3 Custom builtins and codec representability

The protocol does not define a builtin registry in discovery, and schemas in
the reference implementation may add custom builtins (or override/remove
standard entries) for validation/schema purposes. Adding a builtin does **not**
extend the wire protocol or define a serialization:

- A custom builtin is just a schema leaf with a name and optional generic
  `params`; clients see the name in discovery and treat it based on their own
  typing/validation knowledge (an unknown builtin name is still a valid leaf
  for transport; it does not change wire framing).
- **Values MUST be representable by the selected codec.**
  - With `"json"`: values pass through JSON as-is; non-JSON values can lose
    their runtime type (for example a class instance arrives as a plain object)
    and create a TypeScript/client type mismatch with the schema. BigInt and
    cycles can fail JSON serialization.
  - With `"web"`: only plain JSON values and the seven fixed tagged runtime
    types are supported. Unsupported runtime values (for example `Map`, `Set`,
    `Error`, custom class instances, functions, symbols, cycles) throw
    `CodecErreur` (typically `InvalidJsonValue`), which the server surfaces as
    `500` / stream error event.
- The protocol's wire vocabulary is **codecs, not builtins**. A builtin name
  such as `Point` does not tell a codec how to encode a `Point`; there is no
  standard wire tag for custom builtins in v1. Non-standard custom wire types
  require a non-standard codec/custom tag mechanism and are outside TGP v1.
- Correctness of schema/values remains server-authoritative: clients can use
  discovery for typing and wire decisions, but servers validate arguments and
  (by default in the reference implementation) resolved outputs against the
  schema.

## 10. Versioning and conformance

### 10.1 Protocol version and token validation

- **`protocolVersion` token:** v1 discovery **MUST** contain the JSON number
  `1`. Clients **MUST** reject a missing field, non-number value (including
  string `"1"`), or any numeric value other than `1`. There is no minor-version
  field or content negotiation in v1; incompatible changes require a new
  protocol version.
- **`codec` token:** v1 discovery **MUST** contain a non-empty string equal to
  `"web"` or `"json"`. Clients **MUST** reject missing/non-string/empty and any
  other codec name; `" web "` is not `"web"`. Servers **MUST** reject attempts
  to configure/serve a codec outside this closed enum.
- **Endpoint kind marker token:** an endpoint's direct return type marker name
  **MUST** be one of `QueryResult`, `MutationResult`, `StreamResult`; the
  mapping to `query`/`mutation`/`stream` is fixed by version 1 and cannot be
  overridden.
- **AQF literal/token rules** (§7): exact keywords/numbers/string escapes;
  malformed percent escapes, invalid escapes, trailing input, non-array decoded
  args and limit violations are errors.
- **Web codec token rules** (§8.2): envelope requires `json`; metadata version
  token is exactly numeric `1` when metadata values are present; metadata node
  tag tokens are exactly the seven names `date`, `bigint`, `url`, `regexp`,
  `number`, `temporal`, `undefined`; payload tokens for `number`
  (`NaN`, `Infinity`, `-Infinity`, `NegZero`, alternate `-0`), `temporal` kinds,
  `bigint` digits, and canonical `date` strings are validated as specified.
  Unknown tags/versions/payloads are invalid and reject when their metadata is
  applied (reference path caveat in §8.2.2).
- **Discovery stability:** v1 fixes the three-field discovery document,
  endpoint marker kinds, AQF profile, HTTP/SSE framing and web codec tags. The
  document advertises only the codec name and API graph, not an implementation
  package version. Clients **MUST** accept unknown extra discovery fields for
  forward compatibility (§5.2), but v1 servers **MUST NOT** rely on extra
  fields to alter v1 behavior.

### 10.2 Minimal discovery and optional caching

- Discovery is minimal: exactly `protocolVersion`, `codec`, `api` emitted by a
  v1 server. Marker mapping, tag list and codec behavior are fixed by the
  version rather than repeated.
- Server caching is optional; reference behavior is in-memory per engine/codec
  identity with no explicit HTTP cache headers (§5.5). Client caching is
  optional; clients **SHOULD** support refresh and **MUST NOT** assume the codec
  or API cannot change after a refresh.

### 10.3 Server conformance checklist

A conforming TGP v1 server:

- **MUST** serve `GET` discovery at the API base URL with no endpoint path and
  accept a trailing slash on the base path; response **MUST** be plain JSON
  containing `protocolVersion: 1`, a closed `codec` name and a valid `api` tree
  (v1 servers defined by this draft emit only those three fields; §5.2).
- **MUST** reject non-`GET` discovery requests with `405`, `Allow: GET` and
  plain JSON body; discovery **MUST NOT** be codec-wrapped.
- **MUST** reject unsupported configured codec names/implementations and use
  the advertised codec consistently for arguments, results, streams and
  codec-aware errors.
- **MUST** address endpoints by base path + dot-joined percent-encoded segments
  and decode them accordingly.
- **MUST** derive each endpoint's kind from its direct return marker and enforce
  method/`Accept` rules: query GET/POST JSON; mutation POST-only JSON; stream
  POST-only SSE with `text/event-stream`; violations `405`/`406` before
  execution.
- **MUST** parse GET args from AQF(query) (empty query = `[]`) and POST args
  from a JSON body containing codec-encoded args; after codec decode the value
  **MUST** be an array, otherwise reject.
- **MUST** return success results as `200` JSON text of `codec.encode(result)`
  (query/mutation), or `200` `text/event-stream` SSE with canonical
  `event: message` events whose `data` is JSON of `codec.encode(item)`; unnamed
  message events are client-accepted but canonical server output names
  `message`.
- **MUST** deliver stream errors as SSE `event: error` with encoded
  `{ message, code? }` (HTTP 200 once streaming), and non-streaming errors as
  JSON `{ message, code? }` with the statuses in §6.6. `413`/`414` pre-stream
  limit errors are JSON with their status even for stream requests.
- **SHOULD** encode error payloads with the selected codec and **MUST** provide
  safe JSON fallback as in §6.8 (never fail to produce an error body).
- **SHOULD** enforce bounded URL/body/codec limits; the reference defaults are
  `maxUrlLength = 8192`, `maxBodyBytes = 1 MiB`, and web codec `maxDepth = 128`,
  `maxNodes = 100000` (configurable).
- **MUST NOT** emit custom codec tags/custom codec names or promise
  serialization for custom builtins in v1; unknown/non-standard endpoints are
  outside conformance (§4.3).

### 10.4 Client conformance checklist

A conforming TGP v1 client:

- **MUST** fetch discovery with `GET` at the base URL (no endpoint path),
  validate the document structure, reject non-1 `protocolVersion` and reject
  codec names outside `{ "web", "json" }`.
- **MUST** support both standard codecs and use the advertised codec for all
  endpoint values and codec-aware error payloads, while always parsing discovery
  as plain JSON.
- **MUST** derive endpoint kind from the endpoint's direct return marker
  (`QueryResult`/`MutationResult`/`StreamResult`) in discovery/schema and use:
  query GET/POST with GET self-check + POST fallback; mutation POST; stream POST
  with `Accept: text/event-stream`.
- **MUST** encode the arguments array **once**, use AQF(codec.encode(args)) for
  GET only if stringify succeeds, URL length is within the configured client
  limit (reference default `2000`), and an AQF round-trip deep-equality
  self-check passes; otherwise **MUST** fall back to POST with the same
  already-encoded args and `Content-Type: application/json` (no re-encoding).
- **MUST** send JSON request bodies containing the codec-encoded args array
  (not `{path,args}`), parse JSON endpoint responses as text containing the
  codec-encoded result, and parse SSE values/error events as specified (accept
  canonical `event: message` and unnamed default events; surface `error` events
  as errors).
- **MUST** handle HTTP error responses by decoding with the selected codec when
  possible and safely falling back to raw parsed/plain JSON `{ message, code? }`
  extraction; **SHOULD** surface transport status, message, optional code and
  body. For streams, distinguish pre-stream HTTP status errors (`405`/`406`/
  `413`/`414`/non-2xx) from SSE `error` events (HTTP 200).
- **SHOULD** use bounded web codec limits (reference defaults `maxDepth = 128`,
  `maxNodes = 100000`), provide optional discovery caching with refresh, and
  support Temporal restoration via an injected namespace or `globalThis.Temporal`
  with clear `TemporalUnavailable` failures.
- **SHOULD** validate untrusted discovery `api` structure more deeply before
  using it for UI/typing/security-sensitive behavior; **MUST NOT** trust
  discovery as authorization or as a substitute for server validation.

### 10.5 Security and operational notes

- **Discovery exposure:** the discovery URL reveals the complete API graph
  (paths, arguments, types, comments). Protect it with authentication,
  network restrictions or a reduced API tree if that structure is sensitive
  (§5.6). Do not put secrets in schema names or comments.
- **Authentication and authorization:** TGP v1 has no auth scheme. Deployments
  **MUST** authenticate/authorize requests at the HTTP layer as needed,
  including discovery if required. Caller-supplied headers are forwarded by the
  reference client (`init.headers`), so bearer tokens/cookies can be applied at
  the fetch/HTTP layer.
- **Rate limiting and resource limits:** servers **SHOULD** apply rate limits,
  request timeouts, concurrency limits and proxy limits in addition to
  `maxUrlLength`/`maxBodyBytes`; configure body/URL limits at both proxy and
  handler layers consistently. Clients **SHOULD** keep the default URL limit and
  handle `413`/`414` errors.
- **Untrusted discovery:** a client consuming discovery from an untrusted
  origin **MUST** validate version/codec/document shape and **SHOULD** validate
  every node/type/`path` and reject malformed trees before use. The reference
  client validates only top-level fields and `api.entries`/`api.types` arrays;
  deeper validation is recommended for untrusted input. Never execute code or
  construct arbitrary filesystem/network targets from unvalidated discovery
  fields; enforce endpoint paths are relative path segments and use trusted
  origin/TLS policy.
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
- **Temporal runtime:** Temporal is not built into all runtimes; restore
  requires `globalThis.Temporal` or an injected Temporal namespace on server
  and client. Plan polyfill injection outside the protocol.

## 11. Open questions / next steps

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
- **Unknown routes/endpoints:** define a canonical `404` (or structured error)
  for unknown endpoint paths and non-callable nodes instead of relying on
  implementation error mapping (`400`/`500`).
- **Path encoding edge cases:** resolve dot-containing or empty path segments
  (the reference joins segments with `.` and does not escape dots inside a
  segment), define behavior for trailing slashes/duplicate separators, and
  formalize percent-encoding/Unicode normalization.
- **AQF formalization:** publish a normative AQF grammar or stable reference,
  specify parser/stringifier limits as protocol constants or configurable
  ranges, decide whether compatibility aliases like `number` `"-0"` are
  permanent, and document URL query serialization normalization expectations.
- **Codec limits and extensibility:** whether codec depth/node defaults are
  protocol-mandated or recommended; how clients negotiate/validate limits;
  whether future versions allow versioned codecs/custom tags/capability
  advertisement without breaking the closed v1 enum.
- **Schema validation from discovery:** define a complete validation/normalization
  algorithm for untrusted `ApiTree` documents (currently only minimal checks)
  and semantics for unknown builtins, cyclic generic refs, comments and
  optionality.
- **Web codec metadata coverage:** require validation of metadata paths and tags
  even when a path is unreachable or points inside a non-composite; the
  reference engine currently looks up tags lazily during restoration.
- **Streaming semantics:** resumable streams/event IDs, heartbeats/keep-alives,
  retry hints, backpressure/cancellation semantics, multi-line/data framing
  edge cases, and named event extensions.
- **Discovery caching and evolution:** standardize cache directives/ETags or
  change detection, and clarify forward-compatible minor additions versus a new
  `protocolVersion`.
- **Security/privacy:** discovery redaction/reduced APIs, auth discovery
  metadata, rate-limit/error signaling headers, and recommended CSS/HTML
  escaping rules for error messages in browser clients.
- **URL canonicality and standard values:** whether `url` decoded values should
  require canonical `URL.href` equality, whether `regexp` flags canonical order
  should be enforced, and whether Temporal serialization strings should have
  stricter canonical validation beyond constructor `from`.

## Appendix A. Reference implementation note

The protocol rules in this draft were checked against the `@dldc/ts-api`
standard preset:

| Protocol concept | Reference implementation location/behavior |
| --- | --- |
| API tree types/extraction | `src/core/shared/api.ts`, `src/core/server/extract.ts` (`extractApi`) |
| Endpoint markers/kinds | `src/transports/web/types.ts` (`QueryResult`/`MutationResult`/`StreamResult`, `WEB_MARKER_KINDS`), `src/transports/web/resolvers.ts` (phantom result unwrapping) |
| Standard discovery | `src/standard/server.ts` (`handleStandard`, `createStandardDiscovery`), `src/standard/types.ts`, `src/standard/client.ts` (`fetchDiscovery`, `createStandardClient`) |
| Web transport server/client | `src/transports/web/server.ts`, `src/transports/web/client.ts`, `src/transports/web/helpers/{path,getUrl,jsonurl}.ts` |
| Shared transport errors/HTTP/SSE | `src/transports/core/errors.ts`, `src/transports/core/http.ts`, `src/transports/core/sse.ts`, `src/transports/core/client.ts` |
| JSON codec | `src/codecs/json/mod.ts` |
| Web codec and tags | `src/codecs/web/mod.ts`, `src/codecs/web/customTypes.ts`, `src/codecs/zenjson/{mod,guard,errors}.ts` (zenjson envelope/metadata engine), `node_modules @dldc/zenjson` |
| Builtins | `src/transports/web/builtins.ts` (`webBuiltins`, aliased as `standardBuiltins` in `src/standard/codecs.ts`), `src/core/server/builtins.ts` |
| Limits/defaults | `src/transports/web/constants.ts`, `src/codecs/zenjson/guard.ts`, `src/transports/web/helpers/jsonurl.ts` |

Reference-implementation defaults and configurable knobs noted in this
document (default codec `"web"`; client URL limit 2000; server URL limit 8192;
server body limit 1 MiB; codec depth/nodes 128/100000; AQF internal limits;
in-memory discovery/API caches; leniency toward missing request `Content-Type`;
unmarked endpoint fallthrough; exact error message wording; alternate `"-0"`
number token acceptance; `url` decode normalization) are current `ts-api`
behavior.
They are subject to change as the protocol standard matures; implementations
should rely on the normative requirements and watch for protocol-version
changes.

Non-standard ts-api features deliberately **outside** TGP v1: TypeScript schema
parsing/validation APIs, resolver/context/middleware APIs, custom codec/
custom type extension APIs (`defineCustomType`, `customTypes`, `allowTags`,
custom codec names), and direct use of the lower-level `http`/`sse`/`web`
transport APIs without the standard preset. They are useful for building
implementations and non-standard servers, but are not advertised through TGP
v1 discovery and are not portable protocol extensions.
