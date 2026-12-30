# Typed Graph Protocol — Version 1 Core Specification

**Status:** early draft (protocol version 1).

**Scope:** core wire protocol for typed, discoverable HTTP APIs using plain JSON
values and POST requests.

**Companions:** [Codec specification](codecs.md) adds optional `codec`
(`"web"`) and the web codec; [URL encoding specification](url-encoding.md) adds
optional `get` modes and AQF GET encoding for query endpoints. Plain JSON is
the core base, not a named codec.

**Reference implementation:** `@dldc/ts-api` standard preset
([Appendix A](#appendix-a-reference-implementation-note)).

Implementation details (schema authoring language, parser, validation engine,
resolver system, HTTP framework, routing layer) are outside the protocol.

## 1. Conventions and terminology

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**,
**SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **MAY** and **OPTIONAL** follow
RFC 2119 / RFC 8174 when in all capitals. Requirements apply to servers and
clients unless stated otherwise. Statements labelled **Reference implementation:**
are informative descriptions of current `@dldc/ts-api` behavior, not
requirements unless normative text says so.

### 1.2 Data model conventions

- JSON follows RFC 8259. Objects are unordered maps; examples may choose an
  order. TypeScript in this document describes JSON shapes structurally;
  implementations need not be written in TypeScript.
- Optional properties (`?`) **SHOULD** be omitted in JSON; readers **MUST**
  treat a missing optional member as absent. `comment` is human-readable
  implementation-defined documentation; only `comment?: string` is wire-level.
- A **path** is a derived array of node names starting with an entry name,
  e.g. `["Graph", "todos", "list"]`. Nodes do not store a path field.
- Body limits are UTF-8 bytes. URL limits and GET encoding are defined in the
  [URL encoding specification](url-encoding.md). Unless stated otherwise, a
  "non-empty string" contains at least one non-whitespace character.

### 1.3 Terminology

| Term | Meaning |
| --- | --- |
| **API base URL** | URL under which an API is mounted (e.g. `https://api.example.com/api`), with no endpoint path; discovery is served here. |
| **API tree / `ApiTree`** | Serialized typed graph exchanged in discovery. |
| **Entry** | Root namespace in `ApiTree.entries`; derived paths start with its `name`. |
| **Namespace / Endpoint** | `ApiNode` of kind `"namespace"` (children) or `"endpoint"` (callable operation with type, positional arguments and declared `returns`). |
| **Endpoint path** | Derived names identifying an endpoint and the dot-separated URL path addressing it. |
| **Endpoint type** | `query`, `mutation` or `stream`, declared by `ApiEndpoint.type`. |
| **Plain-JSON base** | Core behavior with no codec active: ordinary JSON values over POST. Not a named codec. |
| **Discovery document** | Plain JSON `{ protocolVersion: 1, api }` returned at the API base URL, plus optional companion fields `codec` and/or `get`. |
| **Codec / Web codec** | Optional [codec](codecs.md) transform pair; v1 defines only the optional `"web"` codec. |
| **AQF** | JSONURL AQF mode used by the optional [URL encoding specification](url-encoding.md). |
| **Builtin** | Schema-level leaf `{ kind: "builtin", name, params }`, not wire metadata. |
| **Standard builtins** | `Date`, `BigInt`, `URL`, `RegExp` and eight `Temporal.*` names (§7). |
| **SSE** | WHATWG Server-Sent Events (`text/event-stream`). |

## 2. Protocol overview

1. **Publish graph.** The server exposes an `ApiTree` of entries, namespaces,
   endpoints, arguments, result types and named declarations.
2. **Discover (optional).** `GET <apiBaseUrl>` returns plain JSON discovery
   `{ protocolVersion: 1, api }`; companion specifications may add `codec`
   and/or `get`. Discovery is never codec-wrapped or AQF-encoded.
3. **Select endpoint, codec and GET mode.** A client may call directly when it
   knows the derived path, call form (`query`, `mutation` or `stream`),
   configured codec (`"web"` or omitted plain JSON) and configured GET mode
   (default `"never"`), without fetching or validating discovery or `ApiTree`.
   Clients that fetch discovery need only inspect top-level fields and traverse
   `children` by `name` to locate endpoints; schema details need not be
   validated. The package client exports direct functions `getDiscovery`,
   `execQuery`, `execMutation`, `execStream`, `parseDiscovery` and
   `fetchDiscovery` (see §5.3); direct functions use only passed options.
4. **Call over HTTP.** Core sends the positional arguments array as plain JSON
   with `POST`; streams require `Accept: text/event-stream`. An active codec
   encodes/decodes the endpoint payload. The optional URL encoding extension
   permits query `GET` per configured/advertised `get` mode with client
   self-check, URL limit and POST fallback; clients may always choose `POST`.
5. **Decode result or error.** The server parses the JSON body (and applies the
   active codec), validates and executes, then returns JSON for query/mutation
   results or each streamed item as SSE `message` JSON data. Errors use
   `{ message, code? }` payloads, plain JSON or codec-aware, or SSE `error`.

## 3. Typed graph model

The following TypeScript mirrors `src/discovery.ts` and is the normative shape
for discovery and API tree values:

```ts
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
  comment?: string;
  children: ApiNode[];
}

export interface ApiEndpoint {
  kind: "endpoint";
  type: ApiEndpointType;
  name: string;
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
```

Rules TypeScript cannot express:

- `ApiTree.entries` and every `children` array preserve implementation order;
  clients **MUST NOT** rely on that order for lookup. Nodes have **no stored
  full path**: a node's endpoint/namespace path is derived by walking the tree
  from the root namespace through descendants and concatenating `name`. For
  example `Graph -> todos -> list` yields `["Graph", "todos", "list"]`
  (intermediate paths `["Graph"]` and `["Graph", "todos"]`). Clients locate
  nodes by traversing `children` by `name` and accumulating the path.
- Namespace and endpoint names, and therefore derived path segments, **MUST
  NOT** contain `.` (U+002E), reserved as the endpoint URL separator (§6.1). A
  graph with a dot in any namespace or endpoint name is invalid and
  implementations **MUST** reject it when parsing or building the graph.
- `ApiEndpoint.type` is fixed to `ApiEndpointType` in v1; missing or other
  values make the endpoint non-conforming (§4.3). `returns` is the plain
  declared `ApiType`: result type for query/mutation, or each streamed item's
  type for stream (not `AsyncIterable`; client iteration is implementation
  specific). No `{ data }` wrapper is added.
- `ApiLiteralType` represents `null` as `{ kind: "literal", value: null }`.
  `ApiNullableType` means `type` or `null`; the reference extractor wraps a
  sole non-null union member directly or wraps the remaining `union`.
  `union.types` order is preserved. `ref.params` and `builtin.params` hold
  positional generic arguments (`[]` when none); references resolve against
  `ApiTree.types`. A registered builtin reference is emitted as `builtin`, not
  `ref`. Function types may appear in declared type properties; endpoints in
  `entries` are always `ApiEndpoint` nodes, never `function` nodes.
- `ApiTypeDeclaration.parameters` lists generic names in positional order
  (`[]` when non-generic). `kind: "interface"` carries `properties`;
  `kind: "alias"` carries `type`. `ApiTree.types` contains all top-level
  declarations in the source model, including unreachable ones. Builtins are
  embedded in `ApiType` nodes and have no separate registry.
- Builtins are schema vocabulary (§7); their wire representation depends on the
  active encoding, not on the builtin node.
- **Reference implementation extraction:** walking `entries` resolves aliases
  and generic arguments to concrete interfaces/objects; function properties
  become endpoints, object/interface properties become child namespaces, and
  other data properties are omitted from the namespace tree while remaining in
  `types`. An interface already on the current namespace ancestry becomes an
  empty namespace to stop recursion. Entries not resolving to an
  interface/object are rejected by the extractor. These are implementation
  details, not extra `ApiTree` fields.

Minimal API tree example (derived path `["Graph", "todos", "list"]`):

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
        }
      ]
    }
  ]
}
```

## 4. Endpoint types and transport rules

### 4.1 Endpoint type field

`ApiEndpoint.kind` is `"endpoint"` and `ApiEndpoint.type` declares one of the
three fixed v1 values: `"query"` (read operation; core POST, optional GET by URL
encoding extension), `"mutation"` (write; POST) or `"stream"` (POST + SSE;
`returns` describes each streamed item). The server **MUST** enforce transport
from this field. Clients use discovery metadata, known schema metadata or the
direct call form chosen by the caller; discovery is not required. The value
set is fixed by protocol version 1 and cannot be extended or configured.

### 4.2 Base transport rules by type

For a valid `type`, a core server **MUST** apply these rules before reading
arguments or executing: all endpoint types use `POST`; the URL encoding
extension may widen `query` to `GET` according to `get: "emptyOnly"` or
`"urlEncoded"`. A streaming request is one whose `Accept` header contains the
substring `text/event-stream` (reference check is case-sensitive).

| Endpoint type | Allowed method | `Accept` | Success response | Violations |
| --- | --- | --- | --- | --- |
| `query` | `POST`; optional `GET`/`POST` under URL extension | Must not contain `text/event-stream` | `200` JSON result | method `405`, streaming `406` |
| `mutation` | `POST` only | Must not contain `text/event-stream` | `200` JSON result | method `405`, streaming `406` |
| `stream` | `POST` only | **MUST** include `text/event-stream` | `200` `text/event-stream` SSE | method `405`, missing streaming `406` |

Protocol error wording (JSON error payload unless noted):

| Type | Condition | Status | `message` |
| --- | --- | --- | --- |
| `query` | streaming `Accept` | `406` | `Only stream endpoints can be streamed` |
| `query` | not `POST` in `never`/absent mode | `405` | `Query endpoints only accept POST requests` |
| `query` | not `GET`/`POST` in GET-capable mode | `405` | `Query endpoints only accept GET or POST requests` |
| `mutation` | not `POST` | `405` | `Mutation endpoints only accept POST requests` |
| `mutation` | streaming `Accept` | `406` | `Only stream endpoints can be streamed` |
| `stream` | not `POST` | `405` | `Stream endpoints only accept POST requests` |
| `stream` | missing streaming `Accept` | `406` | `Stream endpoints must be called with Accept: text/event-stream` |

Check order: for `query`, streaming is checked before method; for `mutation`
and `stream`, method before streaming. Endpoint-type validation runs before
argument parsing, body/URL limits and execution. Endpoint `405` responses have
no `Allow` header in the reference implementation (discovery `405` does;
§5.1).

### 4.3 Invalid or missing endpoint type

A missing, non-string or unknown `type` has no v1 semantics and is
non-conforming. Servers **MUST NOT** expose such endpoints. Clients **MUST NOT**
infer endpoint type from `returns`, builtin names or request shape; they may
still call directly with a caller-selected call form. Any `ApiType` may appear
in `returns` for any endpoint type. TGP v1 defines no dedicated `404` for
unknown endpoint paths: the reference implementation looks up the path, fails
inside its engine, maps client-caused errors to `400` and other errors to `500`
(§6.6); deployment routers may return their own `404`.

## 5. Discovery

Discovery is optional for endpoint calls; clients need not fetch or validate
it before direct calls.

### 5.1 Endpoint and request

Discovery is served on `GET` at the API base URL with no endpoint path. With a
`basePath` (e.g. `/api`), it is recognized at the normalized prefix with or
without trailing slash (`GET /api`, `GET /api/`); at root, `GET /` (or origin
URL).

- Only exact `GET` is allowed. Other methods on discovery **MUST** return `405`
  with `Allow: GET` and plain JSON body (reference:
  `{ "message": "TGP discovery endpoint only accepts GET requests" }`); it is
  never codec-wrapped.
- Success is `200`, `Content-Type: application/json`, with the discovery
  document as the entire body: no codec envelope, AQF or endpoint path.
- Discovery is always plain JSON independent of any endpoint codec, and a
  client **MUST** be able to inspect top-level fields and validate/select a
  `codec` or `get` without decoding endpoint values. Discovery bypasses
  endpoint execution, request-scoped context hooks and the endpoint codec.

### 5.2 Document shape

The normative discovery type is `DiscoveryV1`/`TGPDiscovery` in §3. Minimal
core discovery:

```json
{
  "protocolVersion": 1,
  "api": { "entries": [], "types": [] }
}
```

- `protocolVersion` **MUST** be the JSON number `1` (`1` and `1.0` are the same
  number); missing, non-number or non-1 values **MUST** be rejected by clients.
- `api` **MUST** be an `ApiTree` object with array members `entries` and
  `types`.
- Core discovery is minimal: a core-only server **MUST** emit only
  `protocolVersion` and `api`. No codec implementation, tag list, builtins
  registry, endpoint-type map, package version or other metadata is included.
- Companion fields: [Codec specification](codecs.md) adds optional
  `codec: "web"`; [URL encoding specification](url-encoding.md#2-discovery-field-get)
  adds optional `get: "never" | "emptyOnly" | "urlEncoded"` (absent means
  `"never"`, explicit `"never"` allowed). Combined shape may be
  `{ protocolVersion, get, codec, api }`. A core client **MUST NOT** require
  either field.
- Forward compatibility: clients **MUST** accept unknown top-level fields in a
  valid v1 document and ignore them for core behavior (reference preserves
  them). Servers **MUST NOT** require clients to understand fields outside
  implemented companion specifications.

### 5.3 Client discovery validation

Direct calls require no discovery fetch or `ApiTree` validation; they use only
configured options (`TGPExecOptions.codec`, default plain JSON; `getMode`,
default `"never"`) and never query/refetch discovery. The package
`typed-graph-protocol/client` exports `getDiscovery(baseUrl, options?)`
(`TGPDiscoveryOptions`: `init?`), direct functions `execQuery(baseUrl, path,
args?, options?)`, `execMutation(...)`, `execStream(...)` (`TGPExecOptions`:
`codec?`, `getMode?`, `temporal?`, `maxDepth?`, `maxNodes?`, `init?`), plus
`parseDiscovery(value)` and `fetchDiscovery(baseUrl, init?)`; the package root
re-exports all of these, and `./discovery` exports only discovery/API tree
types and `TGP_PROTOCOL_VERSION`.

When a client fetches discovery, it uses `GET` at the base URL and validates
plain JSON. Reference transport: sends `Accept: application/json` unless the
caller supplied it; forces `GET`; non-2xx responses become transport errors
with `status`, `statusText`, `body`, optional `code`/`message` extracted as in
§6.8 (e.g. `{message:"nope",code:"NOT_FOUND"}` yields `nope`/`NOT_FOUND`;
non-JSON/non-message falls back to `HTTP error! status: <status>`). Malformed
JSON is rejected with `Invalid TGP discovery document: malformed JSON`.

Validation order and messages (companion fields validated when present before
`api`; codec then get):

1. non-object → `Invalid TGP discovery document`
2. missing `protocolVersion` → `Invalid TGP discovery document: missing protocolVersion`
3. non-number `protocolVersion` → `Invalid TGP discovery document: protocolVersion must be a number`
4. value other than `1` → `Unsupported TGP protocol version <n> (expected 1)`
5. invalid `codec` (codec extension) → `Invalid TGP discovery document: codec must be a non-empty string` or `Unsupported codec "<name>" (expected "web")` (see [Codec specification](codecs.md#22-discovery-validation-and-codec-selection))
6. invalid `get` → `Invalid TGP discovery document: get must be "never", "emptyOnly" or "urlEncoded"`
7. `api` missing or not an object with array `entries`/`types` → `Invalid TGP discovery document: missing api tree`

Absent `codec` selects plain-JSON base; present `codec` is validated and only
`"web"` accepted. Absent `get` defaults to `"never"`; present `get` **MUST** be
exactly one of the three values above. Clients need not validate `api` nodes,
types, paths, builtins or other schema details; discovery `api` is
server-authoritative metadata.

### 5.4 Discovery stability and caching

Discovery for a given API tree, protocol version and companion configuration
is static within a server configuration and **MAY** be cached by servers.
Servers **SHOULD** return the same valid v1 document until API or companion
configuration changes; versioning is independent of discovery cache headers.
Reference server behavior: generates the API tree once per engine and caches
discovery in memory per engine/codec identity, emitting no `Cache-Control`,
`ETag` or `Last-Modified`. The package client does not cache discovery or
retain state: `getDiscovery` fetches fresh `GET` discovery on every call using
`options.init`, without coalescing; direct functions use only passed options and
never fetch or refetch discovery after endpoint responses/errors. Core defines
no client cache, refresh API or endpoint-triggered refetch.

### 5.5 Exposure and filtering

Authentication, authorization, security, access control and discovery
filtering are implementation-defined and outside TGP v1. Discovery can expose
API structure (names, paths, arguments/types, result types, declarations and
comments). A server **MAY** return a permission-filtered or reduced partial
graph provided it remains a valid `ApiTree` (§3, §5.2). Deployments decide how
discovery/endpoints are protected and whether comments are exposed.

## 6. Endpoint addressing and HTTP transport

### 6.1 Endpoint URL and path decoding

An endpoint URL is `<apiBaseUrl without trailing slash>/<encodedSeg1>.<encodedSeg2>...`
where segments are the derived path segments in order (e.g.
`["Graph", "users", "byId"]` → `/api/Graph.users.byId`).

- Each segment **MUST** be URL-path-component encoded (reference uses
  `encodeURIComponent`) and joined with literal `.`. The client strips a
  trailing `/` from the API base URL pathname before appending `/` and the
  encoded path. Arguments are not in the path.
- The server strips configured `basePath` when pathname equals it or starts
  with it + `/` (normalizing leading/trailing slashes), strips leading `/`,
  splits on `.` and percent-decodes each segment. Empty remainder yields path
  `[]` (the base URL itself is discovery in core). Empty segments, trailing
  slashes and duplicate separators are not special endpoint aliases.
- Namespace/endpoint names and derived path segments **MUST NOT** contain `.`;
  such graphs are invalid and fail at graph parse/build time (§3.2). No dot
  escaping is defined.

Examples: `["Graph","todos","list"]` → `/api/Graph.todos.list`;
`["Graph","hello world"]` → `/api/Graph.hello%20world`.

### 6.2 Base request summary

| Type | Method | `Accept` | `Content-Type` | Body | Success |
| --- | --- | --- | --- | --- | --- |
| `query` | `POST` (optional GET by URL extension) | no default | `application/json` | JSON text of arguments array, encoded by active codec | `200` JSON result |
| `mutation` | `POST` | no default | `application/json` | same | `200` JSON result |
| `stream` | `POST` | `text/event-stream` | `application/json` | same | `200` SSE events |

- **Active codec:** server uses configured `"web"` or plain-JSON base when
  none; direct calls use passed `TGPExecOptions.codec` and never derive codec
  from discovery. **Active GET mode:** server uses configured/advertised `get`
  (absent `"never"`); direct calls use passed `TGPExecOptions.getMode` and
  never fetch discovery. GET behavior and limits are in the
  [URL encoding specification](url-encoding.md).
- **Arguments are positional:** `args` is a JSON array in endpoint argument
  order. Body is the array serialized as JSON in base mode or
  `JSON.stringify(codec.encode(args))` with an active codec; never
  `{ path, args }` (the path is in the URL). Clients **MUST** send `POST` JSON
  text with `Content-Type: application/json` unless deliberately overridden.
- **POST body parsing:** server reads UTF-8 text, parses JSON (malformed →
  `400`/`InvalidJson` or SSE error event), applies `codec.decode` when active
  and **MUST** require an array; otherwise rejects (reference `400`,
  `Request body must be a JSON array of args`, or SSE error event). Missing or
  empty body is invalid JSON. Reference server does not require `Content-Type`
  or `Accept` on query/mutation; clients **MUST NOT** rely on that leniency.
- **Headers/init:** reference client sends the table headers, merges caller
  `init.headers` over defaults and forwards other `init` options such as
  `signal`, while transport sets method and body.
- **POST query strings:** ignored for arguments (arguments come from body).

### 6.3 JSON success responses

Query/mutation success is `200` with `Content-Type: application/json` and body
JSON text of the result: base `JSON.stringify(result)` or
`JSON.stringify(codec.encode(result))` when active. If JavaScript serialization
yields `undefined`, the reference server sends `null`. Encoding/serialization
failure maps to `500` (§6.8). There is no extra envelope beyond active encoding
(base value `42` is `42`). Reference server sets no explicit caching headers on
endpoint responses.

### 6.4 SSE streaming responses

Stream endpoints return `200`, `Content-Type: text/event-stream`, UTF-8 text
following [WHATWG Server-Sent Events](https://html.spec.whatwg.org/multipage/server-sent-events.html).
Reference server sends `Cache-Control: no-cache`, `Connection: keep-alive` and
`X-Accel-Buffering: no` to discourage buffering. Standard SSE parsing applies:
optional BOM, CRLF/LF/CR; comment/unknown fields ignored; `event`, `data`,
`id`, `retry`; multiple `data:` lines joined with LF; dispatch only non-empty
data on blank line; default event type `message`; last event ID and reconnection
delay/`Last-Event-ID` behavior.

- **Items:** each yielded value is encoded with active encoding as JSON text in
  SSE `data` of event type `message` (omit `event` or emit `event: message`).
  Base uses `JSON.stringify(item)`; active codec uses
  `JSON.stringify(codec.encode(item))` (or `null` if `undefined`, §6.3). JSON
  text must survive standard SSE `data` line assembly. v1 assigns semantics
  only to `message` (default) and `error` events.
- **Errors:** an error before/during iteration is an SSE `event: error` with
  `data: <encoded { message, code? } payload>` (plain JSON or codec-aware
  fallback) and HTTP `200` once streaming started. A `error` event is a
  terminal application error, not a reconnect trigger; clients **MUST** surface
  it as failed stream with message, optional `code` and `body`. Empty data
  yields reference message `Stream error`; non-JSON text uses raw text; decode
  failure extracts fields from raw parsed JSON.
- **Pre-stream errors:** `405`/`406` type violations, `413` body limit and
  `414` URL limit return JSON with their status even when streaming was
  requested. Other argument parse/decode errors for streams become HTTP `200`
  SSE `error` events. Per-item encoding errors are caught and emitted as an
  `error` event after previously emitted values.
- **Reconnection:** standard SSE `id`/`retry`/`Last-Event-ID` semantics apply.
  Because TGP streams POST an argument body, a reconnecting client reissues the
  stream request to the same endpoint with the same arguments (encoded once per
  request) and includes `Last-Event-ID` if received. Servers **MAY** resume,
  replay or ignore it; v1 mandates no server replay. Stopping consumption
  cancels the underlying HTTP stream/iterator; no application-level
  backpressure beyond HTTP/SSE is prescribed.

### 6.5 Server request processing order

1. Decode URL path and determine endpoint type from schema/discovery
   `ApiEndpoint.type`.
2. Check type vs method and streaming `Accept` → `405`/`406` JSON error (encoded
   if active codec).
3. Read arguments:
   - `POST`: enforce server `maxBodyBytes` (reference default 1 MiB) using
     declared `Content-Length` and streamed bytes → `413`; parse JSON, apply
     active codec decode, require array.
   - Optional GET query modes: check full URL length → `414`; then `emptyOnly`
     empty-query handling or `urlEncoded` AQF parse/decode/array check
     ([URL encoding specification](url-encoding.md)).
4. Argument-read failure: `413`/`414` always return JSON with status even for
   streams; other failures return SSE `200` `error` event if streaming was
   requested, else JSON `400`.
5. Execute: streaming returns `200` SSE and errors during execution,
   validation or item encoding become `error` events; non-streaming executes,
   serializes/encodes result and returns `200` JSON. Client-caused engine errors
   (invalid entry/argument validation) map to `400`; other execution/output
   validation/encoding errors map to `500`.

### 6.6 Status codes

| Status | Where | Cause / notes |
| --- | --- | --- |
| `200` | discovery, result, SSE | Success; discovery plain JSON; result JSON; SSE `text/event-stream` |
| `400` | endpoint/SSE | Malformed JSON body; `message: "Invalid JSON body"`, `code: "InvalidJson"` |
| `400` | endpoint/SSE | Decoded args not an array; reference `Request body must be a JSON array of args`; codec decode errors per codec spec |
| `400` | endpoint | Invalid entry/argument validation (client-caused engine error); payload `{ message, code? }` |
| `400` | GET query | Non-empty query string in `emptyOnly`; message `GET requests in emptyOnly mode must not include a query string` |
| `405` | endpoint | Disallowed method; JSON error; reference adds no `Allow` |
| `405` | discovery | Non-GET; plain JSON `{ "message": "TGP discovery endpoint only accepts GET requests" }` + `Allow: GET` |
| `406` | endpoint | Streaming `Accept` mismatch; JSON error (wording §4.2) |
| `413` | endpoint | POST body exceeds `maxBodyBytes`; `message: "Request body exceeds the maximum size of <N> bytes"`, `code: "PayloadTooLarge"`; JSON even for streams |
| `500` | endpoint/SSE | Resolver exception, invalid output or encoding/serialization failure; code included if error has one |

The [URL encoding specification](url-encoding.md) adds `414` (`UriTooLong`) for
GET URL length violations (not applicable to core POST-only transport).
Reference server maps client-tagged engine errors (`GraphClientErreur`:
validation/invalid entry) to `400`, other execution/output/encoding errors to
`500`. `parseJsonText` malformed JSON is `400`/`InvalidJson`. Discovery non-2xx
responses surface via `fetchDiscovery` as transport errors (§5.3).

### 6.7 Default limits and options

Reference defaults, not fixed v1 wire constants; implementations **MAY**
configure different limits and **SHOULD** document them. Matching defaults
maximizes interoperability. Server body limit: `maxBodyBytes = 1 MiB`
(`1,048,576` UTF-8 bytes, measured from declared `Content-Length` if present and
actual streamed bytes). Exceeding returns `413` `PayloadTooLarge` JSON.
Comparison is strict greater-than (`>`). GET/AQF limits are in the
[URL encoding specification](url-encoding.md); codec depth/node limits in the
[Codec specification](codecs.md).

### 6.8 Error payload shape and base encoding

```ts
interface ErrorPayload {
  message: string;
  code?: string;
}
```

`message` is required human-readable text. `code` is included only when a
non-empty string code is available (`CodecErreur.code`, or an error object's
non-empty string `code`). Only these members are serialized; codec `tag`/`path`
are not separate wire fields (text may appear in `message`). Error responses
use `Content-Type: application/json` unless already streaming, where an SSE
`error` event carries the same payload. Base encoding serializes
`JSON.stringify(payload)`; on failure server falls back to
`{"message":"Internal server error"}` preserving HTTP status. With an active
codec, use safe codec-aware encoding ([Codec specification](codecs.md#6-codec-aware-errors)).
Discovery errors are plain JSON and never use endpoint error encoding.

Client handling of non-2xx endpoint responses (base semantics): read response
text and attempt `JSON.parse` (on failure body is raw text, message
`HTTP error! status: <status>`, no `code`); if parsed JSON is an object extract
non-empty string `message`/`code` and use parsed value as body; construct
transport error with `message`, `status`, `statusText`, optional `code`, `body`
and the `Response`. SSE `error` events use the same parse/extraction but have
no `status` and empty payload yields `Stream error`. With an active codec, use
codec-aware parsing with safe raw-JSON fallback ([Codec specification](codecs.md#6-codec-aware-errors)).

### 6.9 Request size and read details

The reference server first checks declared numeric `Content-Length` against
`maxBodyBytes`, then streams the body and rejects as soon as accumulated bytes
exceed the limit; body is UTF-8 text, and a smaller declared length does not
bypass the streaming check. Malformed path percent-encoding in a request URL is
a server error in the reference implementation; clients must send encoded path
segments. POST endpoints ignore the URL query string for arguments; GET query
handling is defined by the [URL encoding specification](url-encoding.md)
according to `get` mode.

## 7. Builtins and schema values

### 7.1 Builtins are schema vocabulary, not wire metadata

A builtin appears in `ApiTree` only as an `ApiBuiltinType` node
`{ kind: "builtin", name, params }`, with generic arguments in `params` (e.g.
one positional `ref` type). Builtins are validation/schema-only: they carry no
serialization rule, endpoint-type metadata, codec tag or wire representation.
Endpoint type is on `ApiEndpoint.type`, not `returns` or builtin name. There is
no separate `builtins` registry; builtins appear embedded in `ApiType` nodes
where referenced, while `types` contains only declared interfaces/aliases.

### 7.2 Standard builtins

TGP v1 defines twelve standard schema builtin names:

| Builtin names | Base plain-JSON representation |
| --- | --- |
| `Date` | Ordinary JSON serialization (usually ISO string via `toJSON`; runtime `Date` lost) |
| `BigInt` | Not representable: `JSON.stringify` throws `TypeError` |
| `URL` | Ordinary JSON serialization (usually href string; runtime `URL` lost) |
| `RegExp` | Ordinary JSON serialization (often `{}`; runtime `RegExp` lost) |
| `Temporal.Instant`, `Temporal.ZonedDateTime`, `Temporal.PlainDateTime`, `Temporal.PlainDate`, `Temporal.PlainTime`, `Temporal.PlainYearMonth`, `Temporal.PlainMonthDay`, `Temporal.Duration` | Ordinary JSON serialization (not preserved; may fail or lose runtime type) |

Standard builtins are validation-only in the reference preset: they validate
runtime instances; wire encoding is done by active encoding based on runtime
values. Runtime `undefined` is not a schema builtin; plain JSON drops it as an
object property, turns it into `null` in arrays and cannot represent it at root.
The [Codec specification](codecs.md#7-builtin-wire-representation) defines
`web` codec representations.

### 7.3 Custom builtins and value representability

Schemas may add/override/remove builtins for validation in the reference
implementation, but a builtin never extends the wire protocol or defines
serialization. A custom builtin is a schema leaf; clients may treat unknown
names as valid transport leaves based on their own knowledge. Values **MUST**
be representable by the active encoding:

- Plain-JSON base follows ordinary JSON serialization: non-JSON values can lose
  runtime type (e.g. class instance becomes plain object) causing schema/type
  mismatch; BigInt/cycles can fail serialization ([codec spec §4](codecs.md#4-plain-json-base-behavior)).
- `"web"` codec supports only plain JSON values and the seven fixed tagged
  runtime types; unsupported values throw `CodecErreur`, surfaced as `500` or a
  stream error event ([codec spec §5](codecs.md#5-web-strict-codec)).

The wire vocabulary is plain JSON or codecs, not builtins; a builtin name such
as `Point` does not define a wire tag. Non-standard custom wire types/tags are
outside v1. Servers remain authoritative for schema validation (the reference
validates arguments and, by default, resolved outputs).

## 8. Versioning and conformance

### 8.1 Protocol version and token validation

- `protocolVersion` **MUST** be JSON number `1`; clients **MUST** reject missing,
  non-number (including `"1"`) or any other numeric value. There is no
  minor-version or content negotiation in v1; incompatible changes require a
  new protocol version.
- Every `ApiEndpoint.type` **MUST** be `"query"`, `"mutation"` or `"stream"`,
  fixed by version 1 and not extensible/overridable; missing or other values
  make the endpoint non-conforming (§4.3).
- V1 core fixes the minimal discovery document (`protocolVersion`, `api`),
  endpoint types, HTTP/SSE framing and builtin vocabulary. Companions fix their
  optional additions/tokens: `codec` only `"web"`, tags/errors; `get`, AQF
  tokens and GET encoding. Discovery advertises only the graph plus optional
  `codec`/`get`, not package versions. Clients **MUST** accept unknown
  top-level fields (§5.2); servers **MUST NOT** rely on extras outside
  implemented companions.

### 8.2 Minimal discovery and optional caching

Core servers emit exactly `protocolVersion` and `api`; endpoint types live on
endpoint nodes and the endpoint-type/tag/HTTP-SSE vocabularies are fixed by
version rather than repeated. Codec extension adds only `codec: "web"` when
used; URL extension adds optional `get` (absent `"never"`). Versioning is
independent of cache headers; server caching is optional and reference
in-memory per engine/codec identity with no explicit HTTP cache headers
(§5.4). The package client does not cache discovery or retain state:
`getDiscovery(baseUrl, options)` fetches fresh discovery every call using
`options.init`; direct `execQuery`/`execMutation`/`execStream` functions use
only passed options and never fetch or refetch discovery after endpoint errors.
Core defines no client cache, refresh API or endpoint-triggered refetch.

### 8.3 Server conformance checklist

A conforming core server:

- **MUST** serve `GET` discovery at the base URL with no endpoint path,
  accepting a trailing slash; body **MUST** be plain JSON with
  `protocolVersion: 1` and valid `api`. Core-only servers emit only those two
  fields; companion fields follow their specs.
- **MUST** reject non-`GET` discovery with `405`, `Allow: GET` and plain JSON;
  discovery **MUST NOT** be codec-wrapped.
- **MUST** address/decode endpoints via base path + dot-joined percent-encoded
  segments and **MUST** reject graphs with `.` in namespace/endpoint names
  (derived path segments) at parse/build time.
- **MUST** expose only valid `ApiEndpoint` nodes with `type` `"query"`,
  `"mutation"` or `"stream"` and enforce base transport: query/mutation JSON
  POST, stream POST SSE with `Accept: text/event-stream`; violations `405`/`406`
  before execution. Companion GET widening follows url-encoding conformance.
- **MUST** parse POST args from JSON body (plain or active codec) and require
  decoded value array, else reject.
- **MUST** return `200` JSON result for query/mutation, or `200`
  `text/event-stream` WHATWG SSE with items as JSON `data` of `message` events
  (omitting `event` or `event: message` equivalent).
- **MUST** deliver stream errors as SSE `event: error` with encoded
  `{ message, code? }` (HTTP `200` once streaming), and non-streaming errors as
  JSON `{ message, code? }` with §6.6 statuses; `413` (and `414` when GET is
  used) pre-stream limit errors are JSON with their status even for streams.
- **SHOULD** encode error payloads safely (§6.8) and enforce bounded body
  limits; reference `maxBodyBytes = 1 MiB` configurable. Companion limits apply
  when implemented.
- **MUST NOT** emit custom codec tags/names or promise serialization for custom
  builtins; missing/invalid endpoint types are non-conforming. Implemented
  codec/URL extensions also require their conformance rules.

### 8.4 Client conformance checklist

A conforming core client:

- **MUST NOT** be required to fetch discovery or validate `ApiTree` before a
  direct call. Direct calls use known derived path/call form plus passed
  `TGPExecOptions` (`codec` `"web"` or omitted plain JSON; `getMode` default
  `"never"`). Package direct functions `execQuery`/`execMutation`/`execStream`
  use only passed options and never fetch/refetch discovery after errors.
- When fetching discovery, **MUST** parse plain JSON and reject malformed
  documents/non-1 `protocolVersion`; validate order is `protocolVersion`, then
  `codec` when present (only `"web"`, per codec spec), then `get` when present
  (`"never"`/`"emptyOnly"`/`"urlEncoded"`, absent `"never"`, else exact error
  message in §5.3), then `api`. It need not validate `api` nodes/types/paths/
  builtins/schema details.
- **MUST** follow endpoint transport rules (§4.2): query POST or GET per
  configured `getMode` (clients may always choose POST), mutation POST, stream
  POST with `Accept: text/event-stream`. `execQuery`/`execMutation`/`execStream`
  select call form explicitly; clients **MUST NOT** infer type from `returns`,
  builtin names or request shape.
- **MUST** send JSON request bodies containing arguments array (plain or active
  codec, never `{path,args}`) with `Content-Type: application/json`, parse JSON
  responses and parse SSE per WHATWG (default/`event: message` items; `error`
  events as errors).
- **MUST** handle HTTP errors extracting `{ message, code? }` from JSON with
  raw-text fallback, and **SHOULD** surface status, message, optional code and
  body. For streams distinguish pre-stream HTTP errors (`405`/`406`/`413`/
  non-2xx) from SSE `error` events (`200`). Active codec uses codec-aware
  parsing. Discovery metadata is informational and **MUST NOT** be treated as
  authorization or a substitute for server validation.
- The package client does not cache discovery or retain state: `getDiscovery`
  fetches fresh discovery each call using `options.init`; direct functions never
  fetch/refetch discovery. Core defines no client discovery cache, refresh API
  or endpoint-triggered refetch.
- Implemented codec or URL encoding extensions **MUST** also satisfy
  [codec conformance](codecs.md#8-codec-conformance-checklist) and
  [URL encoding conformance](url-encoding.md#5-url-encoding-conformance).

### 8.5 Security and operational notes

Non-normative guidance: authentication, authorization, exposure, filtering,
rate/resource limits and TLS are deployment concerns. A server may expose a
filtered valid `ApiTree`; reference client forwards caller `init.headers`
(e.g. bearer/cookies) at the fetch layer. Configure body/URL limits
consistently across proxies and handlers; clients should bound requests and
handle `413`/`414`. Discovery metadata is not a security control: do not
execute code or construct arbitrary targets from unverified discovery; use
trusted origin/TLS and validate security-sensitive data. Servers validate
decoded arguments and resolved outputs; unknown builtin handling is an
implementation risk. Reference error payloads surface exception messages and
codes verbatim and may include data-dependent details; avoid leaking stack
traces/secrets while preserving `{ message, code? }`, and treat messages as
untrusted text. Do not buffer SSE in proxies; reference sends no-cache/
keep-alive/X-Accel-Buffering headers. Handle SSE cancellation/timeouts and
malformed event data as stream failures; errors after `200` are `error` events
and cannot change HTTP status.

## 9. Open questions / next steps

Open for future versions, not v1 behavior:

- **Errors:** standard machine-readable code catalog, validation issue
  exposure, production message sanitization.
- **HTTP strictness:** require `Content-Type: application/json`, token-based
  case-insensitive `Accept` matching instead of reference substring check,
  `Allow` on endpoint `405`, and `HEAD`/`OPTIONS`/CORS behavior.
- **Invalid type and `404`:** clarify non-conforming endpoint types/unknown
  nodes and define canonical `404` or structured unknown-path errors.
- **Negotiation:** how to advertise/negotiate extra companion capabilities or
  non-standard extensions and discover server limits.

## Appendix A. Reference implementation note

Checked against the `@dldc/ts-api` standard preset:

- API tree extraction: `src/core/shared/api.ts`, `src/core/server/extract.ts`
  (`extractApi`); standard discovery: `src/standard/server.ts`
  (`handleStandard`, `createStandardDiscovery`), `src/standard/types.ts`,
  `src/standard/client.ts` (`fetchDiscovery`, `createStandardClient`).
- Web transport server/client HTTP/SSE/path helpers:
  `src/transports/web/server.ts`, `client.ts`, `helpers/path.ts`; shared
  errors/HTTP/SSE: `src/transports/core/{errors,http,sse,client}.ts`; default
  body constant: `src/transports/web/constants.ts`. GET/AQF helpers are in the
  [URL encoding appendix](url-encoding.md#appendix-a-url-encoding-reference-implementation-note).
- Builtins schema: `src/transports/web/builtins.ts` (`webBuiltins`, aliased
  `standardBuiltins` in `src/standard/codecs.ts`), `src/core/server/builtins.ts`;
  codec wire behavior is in the [codec appendix](codecs.md#appendix-a-codec-reference-implementation-note).

Reference defaults/leniencies noted here (1 MiB body limit; in-memory server
discovery/API cache; leniency on missing request `Content-Type`; quoted
reference messages) are current `ts-api` behavior subject to change. Plain JSON
is core base behavior, not a named codec; the optional `get` discovery field is
a TGP v1 addition not advertised by the `ts-api` standard preset.

Non-standard ts-api features outside TGP v1 include TypeScript schema
parsing/validation APIs, resolver/context/middleware APIs, custom codec/type
extension APIs (`defineCustomType`, `customTypes`, `allowTags`, custom codec
names) and direct lower-level `http`/`sse`/`web` transport use. They are useful
for implementations but not advertised through TGP v1 discovery or portable
protocol extensions.
