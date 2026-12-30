# Typed Graph Protocol — Version 1 Core Specification

**Status:** early draft (protocol version 1).

**What this covers.** The core wire protocol for a typed, discoverable HTTP API.
It explains how an API is described, how clients find endpoints, how requests
and responses travel over HTTP, how streams work, and what errors and limits
look like. The core uses ordinary JSON values and `POST` requests by default;
two optional companions add codec selection and URL-encoded `GET` requests.

**How to think about it.** Start with an API tree describing namespaces and
endpoints. A server can publish that tree as plain-JSON discovery. To call an
endpoint, a client builds a dot-separated path from the tree, sends the
positional argument array in a `POST` body, and receives a JSON result or an
SSE stream. Discovery and a rich client package are convenient, but neither is
required for a direct call.

**Companions:** the [codec specification](codecs.md) defines the closed codec
names `"json"` (the default plain-JSON behavior) and `"web"` (an optional strict
envelope) plus the optional discovery field `codec`. The
[URL encoding specification](url-encoding.md) adds the optional discovery field
`getSupport` and AQF-encoded `GET` requests for read endpoints (`query` and
`stream`).

**Reference implementation:** `@dldc/ts-api` standard preset
([Appendix A](#appendix-a-reference-implementation-note)).

Schema authoring languages, parsers, validation engines, resolver systems, HTTP
frameworks and routing layers are implementation details outside this protocol.

## 1. Reading this specification

### 1.1 Normative language

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**,
**SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **MAY** and **OPTIONAL** follow
RFC 2119 and RFC 8174 when written in capitals. Unless a rule names a side
explicitly, it applies to both servers and clients.

Paragraphs labelled **Reference implementation:** describe current
`@dldc/ts-api` behavior. They are informative unless normative text explicitly
makes them a requirement.

### 1.2 Data model conventions

- JSON follows RFC 8259. Objects are unordered maps; examples may show a
  convenient member order.
- Normative TypeScript definitions live in the linked source files as
  structural JSON shapes. Implementations do not have to be written in
  TypeScript.
- Optional properties (`?`) **SHOULD** be omitted from JSON. Readers **MUST**
  treat a missing optional member as absent.
- `comment` is human-readable, implementation-defined documentation. At the
  wire level it is only an optional string (`comment?: string`).
- Namespace and endpoint `name` values **MUST** be non-empty and match
  `^[A-Za-z0-9_-~]+$`. That means ASCII letters, digits, underscore (`_`),
  hyphen (`-`) and tilde (`~`): the RFC 3986 unreserved characters except `.`,
  with `/` also forbidden. Dots, slashes, spaces, percent signs, non-ASCII
  characters and everything else are not allowed. A graph containing an invalid
  namespace or endpoint name is invalid.
- A **path** is derived by walking the tree and collecting `name` values from a
  root namespace through its descendants. For example, `Graph -> todos -> list`
  gives `["Graph", "todos", "list"]`. Every path segment is a namespace or
  endpoint `name` and uses the same character rules.
- Body limits are measured in UTF-8 bytes. URL limits and GET encoding are
  defined in the [URL encoding specification](url-encoding.md). Unless stated
  otherwise, a "non-empty string" means a string containing at least one
  non-whitespace character.

### 1.3 Words we use

| Term | What it means here |
| --- | --- |
| **API base URL** | The URL where the API is mounted, without an endpoint path, for example `https://api.example.com/api`. Discovery is served here. |
| **API tree / `ApiTree`** | The serialized typed graph carried in discovery. |
| **Entry** | A root namespace in `ApiTree.entries`. Derived paths begin with its `name`. |
| **Namespace / Endpoint** | An `ApiNode` of kind `"namespace"` (which has `children`) or `"endpoint"` (a callable operation with a type, positional arguments and declared `returns`). |
| **Endpoint path** | The derived names that identify an endpoint and its dot-separated URL path. |
| **Endpoint type** | `query` (read), `mutation` (write) or `stream` (read), declared by `ApiEndpoint.type`. |
| **Plain-JSON base** | The default `"json"` codec behavior: ordinary JSON values over `POST`, with no envelope transform. |
| **Discovery document** | Plain JSON `{ protocolVersion: 1, api }` returned at the API base URL, optionally extended with `codec` and/or `getSupport`. |
| **Codec** | A closed v1 name: `"json"` (default plain-JSON identity) or `"web"` (optional strict envelope). See the [codec specification](codecs.md). |
| **AQF** | The JSONURL AQF mode used by the optional [URL encoding specification](url-encoding.md). |
| **Builtin** | A schema-level leaf `{ kind: "builtin", name, params? }` describing a standard or custom schema type. Its wire encoding comes from the selected codec. |
| **Standard builtins** | `Date`, `BigInt`, `URL`, `RegExp` and eight `Temporal.*` names (§7). |
| **SSE** | WHATWG Server-Sent Events over `text/event-stream`. |

## 2. The TGP mental model

A TGP interaction has five steps:

1. **Publish the graph.** The server exposes an `ApiTree` containing entries,
   namespaces, endpoints, arguments, result types and named declarations.
2. **Discover if needed.** `GET <apiBaseUrl>` returns plain JSON discovery,
   normally `{ protocolVersion: 1, api }`. Companions may add `codec` and/or
   `getSupport`. Discovery is never codec-wrapped or AQF-encoded.
3. **Choose endpoint, codec and GET mode.** A client can call directly when it
   knows the endpoint path, call form (`query`, `mutation` or `stream`), codec
   (`"json"` by default, or `"web"`) and GET mode (`"never"` by default). It does
   not have to fetch or validate discovery or the `ApiTree` first. A client that
   does fetch discovery only needs the top-level fields and the ability to walk
   `children` by `name`; it does not need to validate every schema detail.
4. **Call over HTTP.** In the base protocol, the positional arguments array is
   sent as plain JSON in a `POST` body. Query and mutation responses are JSON,
   so query and mutation requests **MUST** accept `application/json`; the
   package client sends `Accept: application/json` by default. Stream requests
   **MUST** send `Accept: text/event-stream` and receive SSE. The selected codec
   (`"json"` or optional `"web"`) encodes and decodes endpoint payloads. The URL encoding
   extension lets read endpoints (`query` and `stream`) use `GET` according to
   the server's `getSupport` or a direct caller's `getMode`, with a client
   self-check, URL limit and `POST` fallback; clients may always choose `POST`.
   Stream `GET` requests still require `Accept: text/event-stream` and return
   SSE, while query `GET` requests follow the JSON `Accept` rule.
5. **Read the result or error.** The server parses the body (applying the
   selected codec), validates and executes. Query and mutation results are JSON;
   stream items are JSON data inside SSE `message` events. Errors use JSON
   `{ message, code? }` payloads, possibly codec-aware, or an SSE `error` event.

The package client exports `getDiscovery`, `execQuery`, `execMutation`,
`execStream`, `parseDiscovery` and `fetchDiscovery` (see §5.3). The direct
execution helpers use only the options passed to them.

## 3. Describing an API with the typed graph

### 3.1 The source of truth

Discovery and API tree shapes are defined normatively in
[`src/discovery.ts`](../src/discovery.ts). That file is the single source of
truth for `TGP_PROTOCOL_VERSION`, `TGPCodecName`, `TGPGetMode`, all `Api*`
types, `DiscoveryV1` and `TGPDiscovery`.

The TypeScript types express the JSON structure. The rules below cover behavior
that types alone cannot express.

### 3.2 Rules TypeScript cannot express

**Order and lookup.** `ApiTree.entries` and every `children` array preserve
implementation order, but clients **MUST NOT** rely on that order for lookup.
Derive paths by walking from a root namespace through descendants and joining
their `name` values. For example, `Graph -> todos -> list` gives
`["Graph", "todos", "list"]`, with intermediate paths `["Graph"]` and
`["Graph", "todos"]`. To find a node in discovery, traverse `children` by
`name` and accumulate the segments.

**Names.** Namespace and endpoint names, and therefore derived path segments,
**MUST** be non-empty and match `^[A-Za-z0-9_-~]+$`. Dots, slashes, spaces,
percent signs, non-ASCII characters and all other characters are forbidden. A
graph with an invalid namespace or endpoint name is invalid, and
implementations **MUST** reject it while parsing or building the graph. `.` is
reserved as the endpoint URL separator (§6.1).

**Endpoint types and returns.** `ApiEndpoint.type` is fixed to
`ApiEndpointType` in v1. A missing or different value makes the endpoint
non-conforming (§4.4). `returns` is the plain declared `ApiType`: the result
type for `query` and `mutation`, or the type of each streamed item for `stream`.
The value is the declared `ApiType` directly; how a client exposes async
iteration is an implementation detail.

**Type nodes.** A few details matter when reading or writing `ApiTree` JSON:

- `ApiLiteralType` represents `null` as `{ kind: "literal", value: null }`.
- `ApiNullableType` means the wrapped `type` or `null`. The reference extractor
  wraps a sole non-null union member directly, or wraps the remaining `union`.
  `union.types` order is preserved.
- `ref.params` and `builtin.params` are optional positional arrays of generic
  argument types. An absent value means no generic arguments and is equivalent
  to `[]`.
- References resolve against `ApiTree.types`. A registered builtin reference is
  emitted as a `builtin` node; `ref` identifies a declared type reference.
- Function types may appear in declared type properties. Endpoints in `entries`
  use `ApiEndpoint` nodes.
- `ApiTypeDeclaration.parameters` is an optional positional array of generic
  parameter names. Absent means no generic parameters, equivalent to `[]`.
  `kind: "interface"` carries `properties`; `kind: "alias"` carries `type`.
- `ApiTree.types` contains all top-level declarations from the source model,
  including declarations that are unreachable from `entries`. Builtins are
  embedded directly in `ApiType` nodes wherever they are referenced.
- Builtins are schema vocabulary (§7); their wire representation comes from the
  selected codec.

Optional properties **SHOULD** be omitted in JSON (§1.2).

**Reference implementation:** the extractor walks `entries` and resolves aliases
and generic arguments to concrete interfaces/objects. Function properties become
endpoints, object/interface properties become child namespaces, and other data
properties are omitted from the namespace tree while remaining in `types`. An
interface already on the current namespace ancestry becomes an empty namespace
to stop recursion. Entries that do not resolve to an interface/object are
rejected by the extractor. This is implementation behavior; the normative shape
is still `src/discovery.ts`.

### 3.3 Example API tree

Here is a minimal tree for the path `["Graph", "todos", "list"]`:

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
                "items": { "kind": "ref", "name": "Todo" }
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
      "properties": [
        {
          "name": "id",
          "type": { "kind": "primitive", "type": "string" },
          "optional": false
        }
      ]
    }
  ]
}
```

## 4. Endpoints and transport rules

### 4.1 The three endpoint types

`ApiEndpoint.kind` is `"endpoint"`. Its `type` is one of three fixed v1 values:

- **`"query"`** is a read operation. In the core it uses `POST` with JSON. The
  URL encoding extension may also allow `GET`.
- **`"mutation"`** is a write operation. It is always `POST`-only.
- **`"stream"`** is a read operation. It uses `POST` by default and answers with
  SSE; the URL encoding extension may also allow `GET`, still answering with
  SSE. `returns` describes each streamed item.

The server **MUST** enforce transport behavior from this field. A client can get
the type from discovery, from schema metadata it already knows, or from the
direct call form chosen by its caller; discovery is not required. The value set
is fixed by version 1 and cannot be extended or configured.

### 4.2 Core POST and SSE rules

For a valid `type`, a core server **MUST** check transport rules before reading
arguments or executing endpoint code.

- By default, all endpoint types use `POST`.
- The URL encoding extension may widen `query` and `stream` to accept `GET`
  according to `getSupport` (`"emptyOnly"` or `"urlEncoded"`). `mutation` stays
  `POST`-only.
- A request is treated as streaming when its `Accept` header contains the
  substring `text/event-stream`. The reference check is case-sensitive.
- Query and mutation responses are JSON, so requests to them **MUST** accept
  `application/json`. The package client sends `Accept: application/json` by
  default; the reference client sends no `Accept` header for query/mutation and
  sets only `Content-Type: application/json`. The reference server only checks
  for the streaming `Accept` substring and does not require a JSON `Accept`;
  clients **MUST NOT** rely on that leniency. If a query or mutation request
  sends an `Accept` header containing `text/event-stream`, the server still
  returns `406` with message `Only stream endpoints can be streamed`.
- Stream requests **MUST** include `text/event-stream` in `Accept` and return
  SSE.

In short:

| Endpoint type | Allowed method | Required `Accept` behavior | Success |
| --- | --- | --- | --- |
| `query` | `POST`; optionally `GET`/`POST` with the URL extension | Must accept `application/json`; streaming `Accept` gets `406` | `200` JSON result |
| `mutation` | `POST` only | Must accept `application/json`; streaming `Accept` gets `406` | `200` JSON result |
| `stream` | `POST`; optionally `GET`/`POST` with the URL extension | Must include `text/event-stream` | `200` `text/event-stream` SSE |

### 4.3 Error wording and check order

Protocol error messages are fixed strings in JSON error payloads unless noted:

| Endpoint | When | Status | `message` |
| --- | --- | --- | --- |
| `query` | `Accept` contains `text/event-stream` | `406` | `Only stream endpoints can be streamed` |
| `query` | Method is not `POST` in `"never"`/absent GET mode | `405` | `Query endpoints only accept POST requests` |
| `query` | Method is not `GET`/`POST` in a GET-capable mode | `405` | `Query endpoints only accept GET or POST requests` |
| `mutation` | Method is not `POST` | `405` | `Mutation endpoints only accept POST requests` |
| `mutation` | `Accept` contains `text/event-stream` | `406` | `Only stream endpoints can be streamed` |
| `stream` | Method is not `POST` in `"never"`/absent GET mode | `405` | `Stream endpoints only accept POST requests` |
| `stream` | Method is not `GET`/`POST` in a GET-capable mode | `405` | `Stream endpoints only accept GET or POST requests` |
| `stream` | Missing streaming `Accept` (`GET` or `POST`) | `406` | `Stream endpoints must be called with Accept: text/event-stream` |

Check order is deliberate: for `query`, the streaming `Accept` check happens
before the method check; for `mutation` and `stream`, the method check happens
before the streaming check. Endpoint-type validation runs before argument
parsing, body/URL limits and execution. In the reference implementation,
endpoint `405` responses have no `Allow` header (discovery `405` responses do;
§5.1).

### 4.4 Missing or invalid endpoint types

A missing, non-string or unknown `type` has no v1 semantics and is
non-conforming. Servers **MUST NOT** expose such endpoints. Clients **MUST NOT**
guess an endpoint type from `returns`, builtin names or request shape, although
they may still make a direct call using a call form chosen by the caller. Any
`ApiType` may appear in `returns` for any endpoint type.

TGP v1 defines no dedicated `404` for an unknown endpoint path. The reference
implementation looks up the path and fails inside its engine, mapping
client-caused errors to `400` and other errors to `500` (§6.6). A deployment
router may return its own `404`.

## 5. Discovery

Discovery is optional for endpoint calls. A client that already knows the path,
call form, codec and GET mode does not need to fetch or validate it.

### 5.1 The discovery endpoint

Discovery is served on `GET` at the API base URL, with no endpoint path. If a
server has a `basePath` such as `/api`, discovery is recognized at the
normalized prefix with or without a trailing slash (`GET /api`, `GET /api/`).
At the root, it is `GET /` (or the origin URL).

- Only exact `GET` is allowed. Other methods on discovery **MUST** return `405`
  with `Allow: GET` and a plain JSON body. The reference message is
  `{ "message": "TGP discovery endpoint only accepts GET requests" }`.
- A successful response is `200` with `Content-Type: application/json` and the
  plain JSON discovery document as the entire body. Endpoint codecs, AQF and
  endpoint paths apply to endpoint requests, not to discovery.
- Discovery is always plain JSON, regardless of the endpoint codec. A client
  **MUST** be able to inspect top-level fields and validate or select `codec` or
  `getSupport` without decoding endpoint values. Discovery bypasses endpoint
  execution, request-scoped context hooks and the endpoint codec.

### 5.2 Discovery document shape

The normative discovery type is `DiscoveryV1`/`TGPDiscovery` in
[`src/discovery.ts`](../src/discovery.ts). The minimal core document is:

```json
{
  "protocolVersion": 1,
  "api": { "entries": [], "types": [] }
}
```

The rules are:

- `protocolVersion` **MUST** be the JSON number `1`. The numbers `1` and `1.0`
  are the same value. Clients **MUST** reject missing, non-number or any non-1
  value.
- `api` **MUST** be an `ApiTree` object with array members `entries` and
  `types`.
- A core-only server **MUST** emit only `protocolVersion` and `api`. Discovery
  carries the API graph plus optional companion fields; codec details, tags,
  endpoint-type vocabulary, builtins vocabulary and protocol framing are fixed
  by the protocol version.
- Companion fields are optional. The [codec specification](codecs.md)
  contributes `codec: "json" | "web"`: absent means `"json"`, and explicit
  `"json"` is valid and equivalent to omitting it. The
  [URL encoding specification](url-encoding.md#2-discovery-field-getsupport)
  contributes `getSupport: "never" | "emptyOnly" | "urlEncoded"`: absent means
  `"never"`, and explicit `"never"` is allowed. Both may appear together as
  `{ protocolVersion, getSupport, codec, api }`. A core client **MUST NOT**
  require either field.
- For forward compatibility, clients **MUST** accept unknown top-level fields
  in a valid v1 document and ignore them for core behavior (the reference
  implementation preserves them). Servers **MUST NOT** require clients to
  understand fields outside the companion specifications the server implements.

### 5.3 Validating discovery on the client

Direct calls do not fetch or validate discovery. They use only the configured
options: `TGPExecOptions.codec` (default `"json"`, plain JSON) and `getMode`
(default `"never"`). They never query or refetch discovery.

The `typed-graph-protocol/client` subpath exports
`getDiscovery(baseUrl, options?)` (`TGPDiscoveryOptions`: `init?`), the direct
functions `execQuery(baseUrl, path, args?, options?)`, `execMutation(...)` and
`execStream(...)` (`TGPExecOptions`: `codec?`, `getMode?`, `temporal?`,
`maxDepth?`, `maxNodes?`, `init?`), plus `parseDiscovery(value)` and
`fetchDiscovery(baseUrl, init?)`. The package root re-exports all of these, and
`./discovery` exports only the discovery/API tree types and
`TGP_PROTOCOL_VERSION`.

When a client fetches discovery, it sends `GET` to the base URL and validates
plain JSON. In the reference transport it sends `Accept: application/json`
unless the caller supplied an `Accept` header, forces the method to `GET`, and
turns non-2xx responses into transport errors with `status`, `statusText`,
`body`, and optional `code`/`message` extracted as in §6.7. For example,
`{message:"nope",code:"NOT_FOUND"}` becomes message `nope` and code `NOT_FOUND`;
non-JSON or a body without a message falls back to
`HTTP error! status: <status>`. Malformed JSON is rejected with
`Invalid TGP discovery document: malformed JSON`.

Validate in this order. Companion fields are checked when present, before
`api`; `codec` comes before `getSupport`:

1. Not an object → `Invalid TGP discovery document`
2. Missing `protocolVersion` → `Invalid TGP discovery document: missing protocolVersion`
3. Non-number `protocolVersion` → `Invalid TGP discovery document: protocolVersion must be a number`
4. A number other than `1` → `Unsupported TGP protocol version <n> (expected 1)`
5. Invalid `codec` (when the codec extension is implemented) → `Invalid TGP discovery document: codec must be a non-empty string` or `Unsupported codec "<name>" (expected "json" or "web")` (see [codec validation](codecs.md#23-validating-discovery-and-choosing-direct-call-codecs))
6. Invalid `getSupport` → `Invalid TGP discovery document: getSupport must be "never", "emptyOnly" or "urlEncoded"`
7. `api` missing, or not an object with array `entries` and `types` → `Invalid TGP discovery document: missing api tree`

Absent `codec` selects the default `"json"` plain-JSON behavior.
`parseDiscovery` preserves an absent `codec` field while treating it as
`"json"`; a present `codec` is validated and may be `"json"` or `"web"`, with
`"json"` equivalent to omitted. Absent `getSupport` defaults to `"never"`; a
present `getSupport` **MUST** be exactly one of the three allowed values. Clients
need not validate `api` nodes, types, paths, builtins or other schema details;
discovery `api` is server-authoritative metadata.

### 5.4 Stability, caching and exposure

Discovery for a given API tree, protocol version and companion configuration is
static within a server configuration and **MAY** be cached by servers. Servers
**SHOULD** return the same valid v1 document until the API or companion
configuration changes. Versioning is independent of discovery cache headers.

**Reference implementation:** the server generates the API tree once per engine
and caches discovery in memory per engine/codec identity. It emits no
`Cache-Control`, `ETag` or `Last-Modified` headers. The package client does not
cache discovery or retain state: `getDiscovery` fetches fresh `GET` discovery on
every call using `options.init`, without coalescing requests. Direct functions
use only passed options and never fetch or refetch discovery after endpoint
responses or errors. The core defines no client cache, refresh API or
endpoint-triggered refetch.

Authentication, authorization, security, access control and discovery filtering
are implementation-defined and outside TGP v1. Discovery can reveal API
structure: names, paths, argument and result types, declarations and comments. A
server **MAY** return a permission-filtered or reduced partial graph as long as
it remains a valid `ApiTree` (§3, §5.2). Deployments decide how discovery and
endpoints are protected and whether comments are exposed.

## 6. Calling endpoints over HTTP

### 6.1 Endpoint URLs and path decoding

An endpoint URL is
`<apiBaseUrl without trailing slash>/<encodedSeg1>.<encodedSeg2>...`, where the
segments are the derived path segments in order. For example,
`["Graph", "users", "byId"]` becomes `/api/Graph.users.byId`.

Each segment **MUST** be URL-path-component encoded and joined with a literal
`.`; the reference uses `encodeURIComponent`. Valid names contain only letters,
digits, `_`, `-` and `~`, so `encodeURIComponent` leaves them unchanged and they
need no escaping, but transport still applies path-component encoding and
decoding. Before appending the endpoint path, the client strips a trailing `/`
from the API base URL pathname. Arguments travel in the request body, or in the
optional GET query per the URL encoding extension.

On the server side, strip the configured `basePath` when the pathname equals it
or starts with it followed by `/` (normalizing leading and trailing slashes).
Then strip the leading `/`, split on `.`, and percent-decode each segment. An
empty remainder yields path `[]` because the base URL itself is discovery in
the core. Empty segments, trailing slashes and duplicate separators are not
special endpoint aliases.

Namespace and endpoint names, and therefore path segments, **MUST** be
non-empty and match `^[A-Za-z0-9_-~]+$`; invalid graphs fail while parsing or
building the graph (§1.2, §3). The endpoint URL separator is always a literal
`.`.

Examples:

- `["Graph","todos","list"]` → `/api/Graph.todos.list`
- `["Graph","todos","by_id~2"]` → `/api/Graph.todos.by_id~2`

### 6.2 Requests, headers and arguments

The base request shapes are:

| Type | Method | `Accept` | `Content-Type` | Body / arguments | Success |
| --- | --- | --- | --- | --- | --- |
| `query` | `POST` (optional `GET` with URL extension) | Must accept JSON (package default `application/json`) | `POST`: `application/json` required; `GET`: no body, no `Content-Type` requirement (reference/package clients send `application/json`) | `POST`: JSON arguments array, encoded by the selected codec (`"json"` or `"web"`); `GET`: no body, arguments in URL query per the URL extension | `200` JSON result |
| `mutation` | `POST` | Must accept JSON (package default `application/json`) | `application/json` required | JSON arguments array, encoded by the selected codec (`"json"` or `"web"`) | `200` JSON result |
| `stream` | `POST` (optional `GET` with URL extension) | `text/event-stream` required | `POST`: `application/json` required; `GET`: no body, no `Content-Type` requirement (reference/package clients send `application/json`) | `POST`: JSON arguments array, encoded by the selected codec (`"json"` or `"web"`); `GET`: no body, arguments in URL query per the URL extension | `200` SSE events |

The details behind that summary:

- **Codec selection.** A server uses its configured `"json"` (default plain JSON)
  or `"web"` (strict envelope) codec. Direct calls use the passed
  `TGPExecOptions.codec` (default `"json"`), and never derive the codec from
  discovery.
- **GET mode.** A server uses configured/advertised `getSupport` (absent means
  `"never"`). Direct calls use the passed `TGPExecOptions.getMode` and never
  fetch discovery. GET behavior applies only to read endpoints (`query` and
  `stream`); its rules and limits live in the
  [URL encoding specification](url-encoding.md).
- **Positional arguments.** `args` is a JSON array in endpoint argument order.
  For `POST`, the body is that positional array serialized as JSON for `"json"`,
  or `JSON.stringify(codec.encode(args))` when `"web"` is active. The endpoint
  path is carried in the URL. For `GET`, there is no request body; read
  endpoints carry arguments in the URL query per the URL encoding extension.
  Clients **MUST** send `POST` JSON text with `Content-Type: application/json`.
  For `GET`, the spec does not require `Content-Type`.
- **GET reads.** Optional `GET` applies to both read endpoint types, `query` and
  `stream`. Query `GET` requests must accept JSON; the package client sends
  `Accept: application/json` by default. Mutations are never `GET`. Stream `GET`
  requests still require `Accept: text/event-stream` and return SSE.
- **Accept headers.** Query and mutation requests, including query `GET`, **MUST**
  send an `Accept` that accepts JSON; the package client sends
  `Accept: application/json` by default. Stream requests, whether `GET` or
  `POST`, **MUST** send `Accept: text/event-stream`. An `Accept` containing
  `text/event-stream` on a query or mutation returns `406`
  `Only stream endpoints can be streamed`.
- **POST body parsing.** The server reads UTF-8 text and parses JSON (malformed
  JSON becomes `400`/`InvalidJson` or an SSE error event), applies the selected
  codec's decode when active, and **MUST** require an array. Otherwise it
  rejects the request (`400` with reference message
  `Request body must be a JSON array of args`, or an SSE error event). Missing or
  empty bodies are invalid JSON. The reference server does not require
  `Content-Type` or a JSON `Accept` on query/mutation (it only checks streaming
  `Accept`); clients **MUST NOT** rely on that leniency.
- **Client headers and init.** The package client sends
  `Accept: application/json` by default for query/mutation (including query
  `GET`) and `Accept: text/event-stream` for stream (`POST` or `GET`). The
  reference client sends no `Accept` header for query/mutation and sends
  `Accept: text/event-stream` for streams; for query/mutation it sends only
  `Content-Type: application/json`. On `POST` the package client sends
  `Content-Type: application/json`. On `GET` there is no body and the spec does
  not require `Content-Type`, but the reference/package clients currently send
  `Content-Type: application/json` on `GET` too. Caller `init.headers` are
  merged over client defaults, and other `init` options such as `signal` are
  forwarded. Transport itself sets the method and body.
- **POST query strings.** Query strings on `POST` requests are ignored for
  arguments; arguments come from the body.

### 6.3 JSON success responses

A successful query or mutation returns `200` with
`Content-Type: application/json` and JSON text for the result:
`JSON.stringify(result)` for default `"json"`, or
`JSON.stringify(codec.encode(result))` when `"web"` is active. If JavaScript
serialization yields `undefined`, the reference server sends `null`.
Encoding or serialization failure maps to `500` (§6.7). The body is the result
value under the selected codec (for example, a base result of `42` is `42`).
The reference server sets no explicit caching headers on endpoint responses.

### 6.4 Streaming with Server-Sent Events

Stream endpoints work over `POST`, or over optional `GET` with the URL encoding
extension. Both forms require `Accept: text/event-stream` and return `200` with
`Content-Type: text/event-stream`, UTF-8 text, and
[WHATWG Server-Sent Events](https://html.spec.whatwg.org/multipage/server-sent-events.html)
framing. The reference server also sends `Cache-Control: no-cache`,
`Connection: keep-alive` and `X-Accel-Buffering: no` to discourage buffering.

Standard SSE parsing applies: optional BOM; CRLF/LF/CR line endings; ignored
comments and unknown fields; `event`, `data`, `id` and `retry` fields; multiple
`data:` lines joined with LF; dispatch only non-empty data on a blank line;
default event type `message`; and the usual last event ID and reconnection
delay/`Last-Event-ID` behavior.

- **Items.** Each yielded value is encoded with the selected codec as JSON text
  in the SSE `data` of an event whose type is `message` (either omit `event` or
  emit `event: message`). Default `"json"` uses `JSON.stringify(item)`; active
  `"web"` uses `JSON.stringify(codec.encode(item))` (or `null` if `undefined`,
  §6.3). JSON text must survive standard SSE `data` line assembly. Version 1
  assigns semantics only to `message` (the default) and `error` events.
- **Errors after streaming starts.** An error before or during iteration becomes
  an SSE `event: error` with
  `data: <encoded { message, code? } payload>` (plain JSON or codec-aware
  fallback) and HTTP `200` once streaming has started. An `error` event is a
  terminal application error, not a reconnect trigger. Clients **MUST** surface
  it as a failed stream with the message, optional `code` and `body`. Empty data
  yields the reference message `Stream error`; non-JSON text uses the raw text;
  a decode failure extracts fields from the raw parsed JSON.
- **Errors before streaming starts.** `405`/`406` type violations, `413` body
  limit and `414` URL limit return JSON with their HTTP status even when
  streaming was requested. Other argument parse/decode errors on streams,
  including GET query argument failures after URL limit and mode checks, become
  HTTP `200` SSE `error` events. The same failures on a non-streaming `query`
  return JSON `400`. Per-item encoding errors are caught and emitted as an
  `error` event after any values already emitted.
- **Reconnection.** Standard SSE `id`/`retry`/`Last-Event-ID` semantics apply. A
  reconnecting client reissues the stream request to the same endpoint with the
  same method and arguments (`GET` URL query or `POST` body, encoded once per
  request), keeps `Accept: text/event-stream`, and includes `Last-Event-ID` if it
  received one. Servers **MAY** resume, replay or ignore it; v1 mandates no
  server replay. Stopping consumption cancels the underlying HTTP stream or
  iterator. No application-level backpressure beyond HTTP/SSE is prescribed.

### 6.5 Server processing order

The reference server processes requests in this order:

1. Decode the URL path and determine the endpoint type from the
   schema/discovery `ApiEndpoint.type`.
2. Check type versus method and streaming `Accept`, returning a `405`/`406`
   JSON error (encoded with `"web"` if active).
3. Read arguments:
   - For `POST`, enforce `maxBodyBytes` (reference default 1 MiB) using the
     declared `Content-Length` and the streamed bytes, returning `413` if
     exceeded. Then parse JSON, apply the selected codec decode (`"json"`
     identity or `"web"`), and require an array.
   - For optional GET query modes on read endpoints (`query` and `stream`),
     check the full URL length (`414`), then handle `emptyOnly` empty-query
     behavior or `urlEncoded` AQF parse/decode/array validation
     ([URL encoding specification](url-encoding.md)).
4. Handle argument-read failures: `413` and `414` always return JSON with their
   status, even for streams. Other failures return an SSE `200` `error` event if
   streaming was requested, otherwise JSON `400`.
5. Execute. A stream returns `200` SSE; errors during execution, validation or
   item encoding become `error` events. A non-stream executes,
   serializes/encodes the result and returns `200` JSON. Client-caused engine
   errors (invalid entry/argument validation) map to `400`; other
   execution/output validation/encoding errors map to `500`.

### 6.6 Status codes

| Status | Where | Cause and details |
| --- | --- | --- |
| `200` | discovery, result, SSE | Success. Discovery is plain JSON; a result is JSON; a stream is `text/event-stream`. |
| `400` | endpoint/SSE | Malformed JSON body: `message: "Invalid JSON body"`, `code: "InvalidJson"`. |
| `400` | endpoint/SSE | Decoded arguments (POST body or GET URL query) are not an array. Reference POST message: `Request body must be a JSON array of args`; see the URL spec for the GET query message and codec spec for decode errors. |
| `400` | endpoint | Client-caused invalid entry/argument validation; payload `{ message, code? }`. |
| `400` | GET read endpoint (non-streaming) | Non-empty query string in `emptyOnly` mode: `GET requests in emptyOnly mode must not include a query string`. Stream read endpoints report the failure as an SSE `200` `error` event instead. |
| `405` | endpoint | Disallowed method; JSON error. The reference adds no `Allow` header. |
| `405` | discovery | Non-GET request: plain JSON `{ "message": "TGP discovery endpoint only accepts GET requests" }` plus `Allow: GET`. |
| `406` | endpoint | Streaming `Accept` mismatch; JSON error wording in §4.3. |
| `413` | endpoint | POST body exceeds `maxBodyBytes`: `message: "Request body exceeds the maximum size of <N> bytes"`, `code: "PayloadTooLarge"`. Always JSON, even for streams. |
| `500` | endpoint/SSE | Resolver exception, invalid output or encoding/serialization failure; `code` is included if the error has one. |

The [URL encoding specification](url-encoding.md) adds `414` (`UriTooLong`) for
GET URL length violations on read endpoints; it does not apply to the core
POST-only transport.

**Reference implementation:** client-tagged engine errors (`GraphClientErreur`,
covering validation and invalid entries) map to `400`; other
execution/output/encoding errors map to `500`. `parseJsonText` treats malformed
JSON as `400`/`InvalidJson`. Non-2xx discovery responses surface through
`fetchDiscovery` as transport errors (§5.3).

### 6.7 Error payloads and client error handling

Error payloads follow `TErrorPayload` in
[`src/internal/transport-errors.ts`](../src/internal/transport-errors.ts): a
required human-readable `message` string and an optional string `code`.

`message` is required human-readable text. Include `code` only when a non-empty
string code is available: `CodecErreur.code`, or a non-empty string `code` on an
error object. Serialized error payloads contain `message` and optional `code`.
Codec `tag` and `path` details appear inside `message` when present. Error
responses use `Content-Type: application/json`; once streaming has started, an
SSE `error` event carries the same payload.

Default `"json"` encoding serializes `JSON.stringify(payload)`. If that fails,
the server falls back to `{"message":"Internal server error"}` while preserving
the HTTP status. With `"web"` active, use codec-aware encoding with safe fallback
([codec error handling](codecs.md#6-errors-with-codecs)). Discovery errors use
plain JSON; endpoint error encoding applies to endpoint errors.

**Client handling of non-2xx responses:** the base client reads the response
text and tries `JSON.parse`. If parsing fails, `body` is the raw text, the
message falls back to `HTTP error! status: <status>`, and there is no `code`. If
the parsed JSON is an object, it extracts non-empty string `message` and `code`
values and uses the parsed value as `body`. The transport error carries
`message`, `status`, `statusText`, optional `code`, `body` and the `Response`.
SSE `error` events use the same parse and extraction but have no HTTP `status`;
an empty payload yields `Stream error`. With `"web"` active, use codec-aware
parsing with safe raw-JSON fallback
([codec error handling](codecs.md#6-errors-with-codecs)).

### 6.8 Limits and request sizes

The following default limits are reference defaults, not fixed v1 wire
constants. Implementations **MAY** configure different limits and **SHOULD**
document them; matching the defaults maximizes interoperability.

The server body limit is `maxBodyBytes = 1 MiB` (`1,048,576` UTF-8 bytes),
measured against the declared `Content-Length` when present and against the
actual streamed bytes. Exceeding it returns `413` `PayloadTooLarge` JSON. The
comparison is strict greater-than (`>`). GET/AQF limits are in the
[URL encoding specification](url-encoding.md); codec depth/node limits are in
the [codec specification](codecs.md).

For `POST` requests, the reference server first checks the declared numeric
`Content-Length` against `maxBodyBytes`, then streams the body and rejects as
soon as accumulated bytes exceed the limit. The body is UTF-8 text; a smaller
declared length does not bypass the streaming check.

Malformed path percent-encoding in a request URL is a server error in the
reference implementation; clients must send encoded path segments. `POST`
requests ignore the URL query string for arguments. GET query handling applies
to read endpoints (`query` and `stream`) and follows the
[URL encoding specification](url-encoding.md) according to the server's
`getSupport` mode.

## 7. Builtins and schema values

### 7.1 What builtins mean in a schema

A builtin appears in an `ApiTree` as an `ApiBuiltinType` node:
`{ kind: "builtin", name, params? }`. `params` is an optional positional array
of generic argument types, for example one positional `ref` type when present;
absent `params` means no generic arguments.

Builtins describe and validate schema values. Wire encoding comes from the
selected codec, and the endpoint type is declared separately on
`ApiEndpoint.type`. Builtins appear embedded in `ApiType` nodes wherever they
are referenced, while `ApiTree.types` holds declared interfaces and aliases.

### 7.2 Standard builtins

TGP v1 defines twelve standard schema builtin names:

- `Date`
- `BigInt`
- `URL`
- `RegExp`
- `Temporal.Instant`
- `Temporal.ZonedDateTime`
- `Temporal.PlainDateTime`
- `Temporal.PlainDate`
- `Temporal.PlainTime`
- `Temporal.PlainYearMonth`
- `Temporal.PlainMonthDay`
- `Temporal.Duration`

Under the default `"json"` codec, these use ordinary JSON serialization:
`Date` usually becomes an ISO string; `BigInt` is not representable because
`JSON.stringify` throws `TypeError`; `URL` usually becomes its href string;
`RegExp` often becomes `{}`; Temporal values are not preserved and may fail or
lose their runtime type. In all of these cases the runtime type is lost unless
the value happens to serialize to the same JSON shape.

In the reference preset, standard builtins are validation-only: they validate
runtime instances, while wire encoding is performed by the selected codec
(`"json"` or `"web"`) from the runtime values. Runtime `undefined` is not a
schema builtin. Ordinary JSON drops it as an object property, turns it into
`null` in arrays and cannot represent it at the root. The
[codec specification](codecs.md#7-builtin-wire-representation) defines both
`"json"` and `"web"` wire representations.

### 7.3 Custom builtins and representability

Schemas may add, override or remove builtins for validation in the reference
implementation. Builtins define schema vocabulary only; wire behavior still
comes from the selected codec. A custom builtin is a schema leaf, and clients
may treat unknown names as valid transport leaves based on their own knowledge.

Values **MUST** be representable by the selected codec:

- Default `"json"` follows ordinary JSON serialization. Non-JSON values can
  lose their runtime type (for example, a class instance becomes a plain object)
  and then fail schema/type expectations; `BigInt` and cycles can fail
  serialization ([codec default behavior](codecs.md#4-default-codec-json)).
- `"web"` supports only plain JSON values and the seven fixed tagged runtime
  types. Unsupported values throw `CodecErreur`, surfaced as `500` or a stream
  error event ([web codec](codecs.md#5-optional-codec-web)).

The wire vocabulary is `"json"` plain JSON or `"web"` codec envelopes. Builtin
names such as `Point` identify schema vocabulary only; non-standard custom wire
types and tags are outside v1. Servers remain authoritative for schema
validation; the reference validates arguments and, by default, resolved outputs.

## 8. Versioning, conformance and operations

### 8.1 Protocol version and fixed vocabulary

- `protocolVersion` **MUST** be the JSON number `1`. Clients **MUST** reject
  missing values, non-numbers (including `"1"`) and every other numeric value.
  There is no minor-version or content negotiation in v1; incompatible changes
  require a new protocol version.
- Every `ApiEndpoint.type` **MUST** be `"query"`, `"mutation"` or `"stream"`,
  fixed by version 1 and not extensible or overridable. Missing or other values
  make the endpoint non-conforming (§4.4).
- V1 core fixes the minimal discovery document (`protocolVersion`, `api`),
  endpoint types, HTTP/SSE framing and builtin vocabulary. Companions fix their
  optional additions: `codec` names `"json"` (default) and `"web"`, web tags and
  errors; `getSupport`, AQF tokens and GET encoding. Discovery advertises the
  graph plus optional `codec`/`getSupport`; package versions and other metadata
  remain outside discovery.
- Clients **MUST** accept unknown top-level fields (§5.2). Servers **MUST NOT**
  rely on extras outside implemented companions.

### 8.2 Minimal discovery and optional caching

Core servers emit exactly `protocolVersion` and `api`. Endpoint types live on
endpoint nodes, and the endpoint-type, tag, HTTP and SSE vocabularies are fixed
by the version rather than repeated in every document. The codec extension
allows optional `codec` with closed values `"json"` (default, equivalent to
omission) or `"web"`. The URL extension adds optional `getSupport` (absent means
`"never"`).

Versioning is independent of cache headers. Server caching is optional; the
reference caches discovery in memory per engine/codec identity and emits no
explicit HTTP cache headers (§5.4). The package client does not cache discovery
or retain state: `getDiscovery(baseUrl, options)` fetches fresh discovery on
every call using `options.init`, and `execQuery`/`execMutation`/`execStream` use
only passed options and never fetch or refetch discovery after endpoint errors.
The core defines no client cache, refresh API or endpoint-triggered refetch.

### 8.3 Server conformance

A conforming core server must satisfy all of the following:

- **Serve discovery.** **MUST** serve `GET` discovery at the base URL with no
  endpoint path, accepting a trailing slash. The body **MUST** be plain JSON
  with `protocolVersion: 1` and a valid `api`. Core-only servers emit only those
  two fields; companion fields follow their specifications.
- **Reject other discovery methods.** **MUST** reject non-`GET` discovery with
  `405`, `Allow: GET` and plain JSON. Discovery **MUST NOT** be codec-wrapped.
- **Use only valid codec names.** **MUST** support the closed v1 codec names
  `"json"` (default plain-JSON identity) and `"web"` (optional strict envelope).
  Omitted codec means `"json"`; explicit `"json"` is equivalent to omitted.
  Invalid configured or advertised names are rejected with
  `Unsupported codec "<name>" (expected "json" or "web")` (non-string or empty
  discovery values use §5.3). A server using `"web"` **MUST** advertise it and
  apply its rules consistently. `"json"` uses ordinary JSON with no envelope
  transform.
- **Decode paths and validate names.** **MUST** address and decode endpoints via
  the base path plus dot-joined path-component-encoded segments, and **MUST**
  reject graphs whose namespace or endpoint names (derived path segments) are
  empty or do not match `^[A-Za-z0-9_-~]+$`. Dots, slashes, spaces, percent
  signs, non-ASCII characters and all other characters are forbidden; valid
  names need no escaping.
- **Enforce endpoint transport.** **MUST** expose only valid `ApiEndpoint` nodes
  with type `"query"`, `"mutation"` or `"stream"`. Query and mutation requests
  (`POST` or query `GET`) **MUST** accept JSON (`application/json`); a streaming
  `Accept` returns `406` `Only stream endpoints can be streamed`. Stream
  requests (`POST` or `GET`) **MUST** send `Accept: text/event-stream` and return
  SSE. Violations produce `405`/`406` before execution. With the URL encoding
  extension, `GET` is allowed for read endpoints (`query` and `stream`) according
  to `getSupport`; `mutation` stays `POST`-only.
  Companion GET widening and AQF rules follow the URL encoding conformance
  rules; stream `GET` argument failures follow core stream error rules, with
  pre-stream `405`/`406`/`413`/`414` errors returning JSON.
- **Parse arguments.** **MUST** parse POST arguments from the JSON body (plain
  or selected-codec encoded) and require the decoded value to be an array;
  otherwise reject. GET read arguments follow the URL encoding extension.
- **Return results and streams.** **MUST** return `200` JSON results for
  query/mutation, or `200` `text/event-stream` WHATWG SSE for stream requests
  (`GET` or `POST`), with items as JSON `data` of `message` events (omitting
  `event` or writing `event: message` are equivalent).
- **Report errors correctly.** **MUST** deliver stream errors as SSE
  `event: error` with an encoded `{ message, code? }` payload (HTTP `200` once
  streaming), and non-streaming errors as JSON `{ message, code? }` with the
  statuses in §6.6. `405`/`406` type violations and `413`/`414` pre-stream errors
  are JSON with their status even for streams.
- **Use safe encoding and bounded limits.** **SHOULD** encode error payloads
  safely (§6.7) and enforce bounded body limits; the reference default is
  `maxBodyBytes = 1 MiB`, configurable. Companion limits apply when implemented.
- **Stay within the protocol.** **MUST NOT** emit custom codec tags or names, or
  promise serialization for custom builtins. Missing or invalid endpoint types
  are non-conforming. Implemented codec/URL extensions must also satisfy their
  conformance rules.

### 8.4 Client conformance

A conforming core client must satisfy all of the following:

- **Do not require discovery for direct calls.** **MUST NOT** require fetching
  discovery or validating `ApiTree` before a direct call. Direct calls use a
  known derived path and call form plus passed `TGPExecOptions` (`codec`
  `"json"` default plain JSON or `"web"`; `getMode` default `"never"`). Package
  direct functions `execQuery`/`execMutation`/`execStream` use only passed
  options and never fetch or refetch discovery after errors.
- **Support the codec names.** **MUST** support closed v1 codec names `"json"`
  (default plain-JSON identity; omitted and explicit `"json"` are equivalent)
  and `"web"` (optional strict envelope, supported when handling web-codec
  endpoints/errors) through passed `TGPExecOptions.codec`. Never derive a
  direct-call codec from discovery.
- **Validate fetched discovery in order.** When fetching discovery, **MUST**
  parse plain JSON and reject malformed documents or non-1 `protocolVersion`.
  Validate `protocolVersion`, then `codec` when present (`"json"` or `"web"` per
  the codec spec; exact messages in §5.3), then `getSupport` when present
  (`"never"`/`"emptyOnly"`/`"urlEncoded"`, absent `"never"`, exact error message
  in §5.3), then `api`. `parseDiscovery` preserves an absent `codec` field and
  treats it as `"json"`. It need not validate `api` nodes, types, paths,
  builtins or schema details.
- **Follow transport rules.** **MUST** follow §4.2: `query` and `stream` are
  read endpoints using `POST` or `GET` per configured `getMode` (clients may
  always choose `POST`); `mutation` is `POST`-only. Query and mutation requests
  (`POST` or query `GET`) **MUST** send an `Accept` that accepts JSON; the
  package client sends `Accept: application/json` by default. Stream requests
  (`GET` or `POST`) **MUST** send `Accept: text/event-stream` and expect SSE.
  Stream `GET` carries arguments in the URL query per configured `getMode` and
  still returns SSE. `execQuery` and `execMutation` send
  `Accept: application/json`; `execStream` sends `Accept: text/event-stream`.
  `execQuery` and `execStream` use configured `getMode` (with encode-once
  self-check and `POST` fallback under `urlEncoded`); `execMutation` always uses
  `POST`. `execQuery`/`execMutation`/`execStream` select call form explicitly.
  Clients **MUST NOT** infer type from `returns`, builtin names or request shape,
  and **MUST NOT** attempt `GET` for mutation endpoints.
- **Send request bodies and read responses.** **MUST** send JSON `POST` request
  bodies containing the positional arguments array (plain `"json"` or `"web"`
  encoded) with `Content-Type: application/json`. Read `GET` requests send no
  body and encode arguments in the URL query per the
  [URL encoding specification](url-encoding.md). Parse JSON responses for
  query/mutation, and SSE per WHATWG for streams (default/`event: message` items;
  `error` events as errors).
- **Handle errors and distrust metadata.** **MUST** handle HTTP errors by
  extracting `{ message, code? }` from JSON with raw-text fallback, and
  **SHOULD** surface status, message, optional code and body. For streams,
  distinguish pre-stream HTTP errors (`405`/`406`/`413`/`414`/non-2xx) from SSE
  `error` events (`200`). Active `"web"` uses codec-aware parsing; `"json"` uses
  plain JSON. Discovery metadata is informational and **MUST NOT** be treated as
  authorization or a substitute for server validation.
- **Do not cache discovery.** The package client does not cache discovery or
  retain state: `getDiscovery` fetches fresh discovery on every call using
  `options.init`; direct functions never fetch or refetch discovery. The core
  defines no client discovery cache, refresh API or endpoint-triggered refetch.
- **Implement extensions fully.** Codec or URL encoding extensions **MUST** also
  satisfy [codec conformance](codecs.md#8-codec-conformance) and
  [URL encoding conformance](url-encoding.md#7-url-encoding-conformance).

### 8.5 Security and operational notes

This section is non-normative guidance. Authentication, authorization,
exposure, filtering, rate/resource limits and TLS are deployment concerns. A
server may expose a filtered but valid `ApiTree`. The reference client forwards
caller `init.headers` (for example bearer tokens or cookies) at the fetch layer.

Configure body and URL limits consistently across proxies and handlers. Clients
should bound their requests and handle `413`/`414`. Discovery metadata is not a
security control: do not execute code or construct arbitrary targets from
unverified discovery. Use a trusted origin and TLS, and validate
security-sensitive data. Servers should validate decoded arguments and resolved
outputs; unknown builtin handling is an implementation risk.

Reference error payloads surface exception messages and codes verbatim and may
include data-dependent details. Avoid leaking stack traces or secrets while
preserving `{ message, code? }`, and treat received messages as untrusted text.
Do not buffer SSE in proxies; the reference sends no-cache, keep-alive and
`X-Accel-Buffering` headers. Handle SSE cancellation, timeouts and malformed
event data as stream failures. Errors after `200` are `error` events and cannot
change the HTTP status.

## 9. Open questions

These are ideas for future versions, not v1 behavior:

- **Errors:** a standard machine-readable code catalog, validation issue
  exposure, and production message sanitization.
- **HTTP strictness:** requiring `Content-Type: application/json`, token-based
  case-insensitive `Accept` matching instead of the reference substring check,
  adding `Allow` on endpoint `405`, and defining `HEAD`/`OPTIONS`/CORS behavior.
- **Invalid type and `404`:** clarifying non-conforming endpoint types and
  unknown nodes, and defining a canonical `404` or structured unknown-path
  error.
- **Negotiation:** how to advertise or negotiate extra companion capabilities or
  non-standard extensions, and how to discover server limits.

## Appendix A. Reference implementation note

Checked against the `@dldc/ts-api` standard preset:

- **API tree extraction:** `src/core/shared/api.ts`,
  `src/core/server/extract.ts` (`extractApi`); standard discovery:
  `src/standard/server.ts` (`handleStandard`, `createStandardDiscovery`),
  `src/standard/types.ts`, `src/standard/client.ts` (`fetchDiscovery`,
  `createStandardClient`).
- **Web transport and HTTP/SSE/path helpers:** `src/transports/web/server.ts`,
  `client.ts`, `helpers/path.ts`; shared errors/HTTP/SSE:
  `src/transports/core/{errors,http,sse,client}.ts`; default body constant:
  `src/transports/web/constants.ts`. GET/AQF helpers are listed in the
  [URL encoding appendix](url-encoding.md#appendix-a-url-encoding-reference-implementation-note).
- **Builtins schema:** `src/transports/web/builtins.ts` (`webBuiltins`, aliased
  as `standardBuiltins` in `src/standard/codecs.ts`), and
  `src/core/server/builtins.ts`. Codec wire behavior is in the
  [codec appendix](codecs.md#appendix-a-codec-reference-implementation-note).

Reference defaults and leniencies noted here (1 MiB body limit; in-memory
server discovery/API cache; leniency on missing request `Content-Type`; quoted
reference messages) describe current `ts-api` behavior and may change. `"json"`
is the default plain-JSON codec (identity behavior) and `"web"` the optional
strict envelope codec. The optional `getSupport` discovery field is a TGP v1
addition not advertised by the `ts-api` standard preset.

Non-standard `ts-api` features outside TGP v1 include TypeScript schema
parsing/validation APIs, resolver/context/middleware APIs, custom codec/type
extension APIs (`defineCustomType`, `customTypes`, `allowTags`, custom codec
names) and direct lower-level `http`/`sse`/`web` transport use. They are useful
for implementations but are not advertised through TGP v1 discovery or portable
protocol extensions.
