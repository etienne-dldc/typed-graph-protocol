# Typed Graph Protocol — Version 1 Core Specification

**Status:** early draft (protocol version 1).

**Scope:** core wire protocol for typed, discoverable HTTP APIs using plain JSON
values and POST requests.

**Companions:** [Codec specification](codecs.md) defines the closed codec
names `"json"` (default plain-JSON behavior) and `"web"` (optional strict
envelope) plus optional `codec` discovery; [URL encoding specification](url-encoding.md)
adds optional `getSupport` modes and AQF GET encoding for read endpoints (`query` and
`stream`).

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
  order. Normative TypeScript definitions live in the linked source files as
  structural JSON shapes; implementations need not be written in TypeScript.
- Optional properties (`?`) **SHOULD** be omitted in JSON; readers **MUST**
  treat a missing optional member as absent. `comment` is human-readable
  implementation-defined documentation; only `comment?: string` is wire-level.
- Namespace and endpoint `name` values **MUST** be non-empty and match
  `^[A-Za-z0-9_-~]+$`: ASCII letters, digits, underscore (`_`), hyphen (`-`) and
  tilde (`~`) (RFC 3986 unreserved characters minus `.`, with `/` also
  forbidden). Dot (`.`), slash (`/`), spaces, percent signs (`%`), non-ASCII
  characters and all other characters are forbidden. A graph containing any
  invalid namespace or endpoint name is invalid.
- A **path** is derived by walking the tree and concatenating `name` values
  from an entry namespace through descendants, e.g.
  `["Graph", "todos", "list"]`. Each path segment is a namespace/endpoint
  `name` and obeys the name charset above.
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
| **Endpoint type** | `query` (read), `mutation` (write) or `stream` (read), declared by `ApiEndpoint.type`. |
| **Plain-JSON base** | Default `"json"` codec behavior: ordinary JSON values over POST with no envelope transform. |
| **Discovery document** | Plain JSON `{ protocolVersion: 1, api }` returned at the API base URL, plus optional companion fields `codec` and/or `getSupport`. |
| **Codec** | Closed v1 names `"json"` (default plain-JSON identity) and `"web"` (optional strict envelope); see [codec specification](codecs.md). |
| **AQF** | JSONURL AQF mode used by the optional [URL encoding specification](url-encoding.md). |
| **Builtin** | Schema-level leaf `{ kind: "builtin", name, params? }` for validation/schema vocabulary; `params` is optional; wire encoding comes from the active encoding. |
| **Standard builtins** | `Date`, `BigInt`, `URL`, `RegExp` and eight `Temporal.*` names (§7). |
| **SSE** | WHATWG Server-Sent Events (`text/event-stream`). |

## 2. Protocol overview

1. **Publish graph.** The server exposes an `ApiTree` of entries, namespaces,
   endpoints, arguments, result types and named declarations.
2. **Discover (optional).** `GET <apiBaseUrl>` returns plain JSON discovery
   `{ protocolVersion: 1, api }`; companion specifications may add `codec`
   and/or `getSupport`. Discovery is never codec-wrapped or AQF-encoded.
3. **Select endpoint, codec and GET mode.** A client may call directly when it
   knows the derived path, call form (`query`, `mutation` or `stream`),
   configured codec (`"json"` default or `"web"`) and configured GET mode
   (default `"never"`), without fetching or validating discovery or `ApiTree`.
   Clients that fetch discovery need only inspect top-level fields and traverse
   `children` by `name` to locate endpoints; schema details need not be
   validated. The package client exports direct functions `getDiscovery`,
   `execQuery`, `execMutation`, `execStream`, `parseDiscovery` and
   `fetchDiscovery` (see §5.3); direct functions use only passed options.
4. **Call over HTTP.** Core sends the positional arguments array as plain JSON
   with `POST`. Query and mutation responses are JSON, so their requests **MUST**
   accept `application/json` (`Accept: application/json` default; callers may
   override with a compatible value); stream requests require
   `Accept: text/event-stream` and return SSE. The selected codec (`"json"`
   identity/plain JSON or optional `"web"`) encodes/decodes the endpoint
   payload. The optional URL encoding extension permits `GET` for
   read endpoints (`query` and `stream`) per configured `getMode` or advertised
   discovery `getSupport` with client self-check, URL limit and POST fallback; clients may always
   choose `POST`. Stream `GET` requests still require
   `Accept: text/event-stream` and return SSE; query `GET` requests use the
   JSON `Accept` rule.
5. **Decode result or error.** The server parses the JSON body (and applies the
   active codec), validates and executes, then returns JSON for query/mutation
   results or each streamed item as SSE `message` JSON data. Errors use
   `{ message, code? }` payloads, plain JSON or codec-aware, or SSE `error`.

## 3. Typed graph model

Discovery and API tree types and constants are defined normatively in
[`src/discovery.ts`](../src/discovery.ts), the single source of truth for
`TGP_PROTOCOL_VERSION`, `TGPCodecName`, `TGPGetMode`, all `Api*` types,
`DiscoveryV1` and `TGPDiscovery`.

Rules TypeScript cannot express:

- `ApiTree.entries` and every `children` array preserve implementation order;
  clients **MUST NOT** rely on that order for lookup. A node's
  endpoint/namespace path is derived by walking the tree from the root namespace
  through descendants and concatenating `name` values. For example
  `Graph -> todos -> list` yields `["Graph", "todos", "list"]` (intermediate
  paths `["Graph"]` and `["Graph", "todos"]`). Clients locate nodes by
  traversing `children` by `name` and accumulating path segments.
- Namespace and endpoint names, and therefore derived path segments, **MUST**
  be non-empty and match `^[A-Za-z0-9_-~]+$` (ASCII letters, digits, `_`, `-`,
  `~`; RFC 3986 unreserved characters minus `.`, with `/` forbidden). Dot (`.`),
  slash (`/`), spaces, percent signs (`%`), non-ASCII characters and all other
  characters are forbidden. A graph with an invalid namespace or endpoint name
  is invalid and implementations **MUST** reject it when parsing or building the
  graph. Dot is reserved as the endpoint URL separator (§6.1).
- `ApiEndpoint.type` is fixed to `ApiEndpointType` in v1; missing or other
  values make the endpoint non-conforming (§4.3). `returns` is the plain
  declared `ApiType`: result type for query/mutation, or each streamed item's
  type for stream. The result or streamed item value is the declared `ApiType`
  directly; client async iteration is implementation specific.
- `ApiLiteralType` represents `null` as `{ kind: "literal", value: null }`.
  `ApiNullableType` means `type` or `null`; the reference extractor wraps a
  sole non-null union member directly or wraps the remaining `union`.
  `union.types` order is preserved. `ref.params` and `builtin.params` are
  optional positional generic argument arrays; an absent value means no generic
  arguments and is equivalent to `[]`. Optional properties **SHOULD** be
  omitted in JSON (§1.2). References resolve against `ApiTree.types`.
  Registered builtin references are emitted as `builtin`; `ref` identifies
  declared type references. Function types may appear in declared type
  properties; endpoints in `entries` use `ApiEndpoint` nodes.
- `ApiTypeDeclaration.parameters` is an optional positional array of generic
  parameter names; an absent value means no generic parameters and is equivalent
  to `[]`. Optional properties **SHOULD** be omitted in JSON (§1.2).
  `kind: "interface"` carries `properties`; `kind: "alias"` carries `type`.
  `ApiTree.types` contains all top-level declarations in the source model,
  including unreachable ones. Builtins are embedded in `ApiType` nodes wherever
  referenced.
- Builtins are schema vocabulary (§7); their wire representation is determined
  by the active encoding.
- **Reference implementation extraction:** walking `entries` resolves aliases
  and generic arguments to concrete interfaces/objects; function properties
  become endpoints, object/interface properties become child namespaces, and
  other data properties are omitted from the namespace tree while remaining in
  `types`. An interface already on the current namespace ancestry becomes an
  empty namespace to stop recursion. Entries not resolving to an
  interface/object are rejected by the extractor. These are implementation
  details; the normative `ApiTree` shape is defined by `src/discovery.ts`.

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

## 4. Endpoint types and transport rules

### 4.1 Endpoint type field

`ApiEndpoint.kind` is `"endpoint"` and `ApiEndpoint.type` declares one of the
three fixed v1 values: `"query"` (read operation; core POST JSON, optional GET
by URL encoding extension), `"mutation"` (write operation; POST only) or
`"stream"` (read operation; core POST + SSE, optional GET by URL encoding
extension + SSE; `returns` describes each streamed item). The server **MUST**
enforce transport from this field. Clients use discovery metadata, known schema
metadata or the direct call form chosen by the caller; discovery is not
required. The value set is fixed by protocol version 1 and cannot be extended
or configured.

### 4.2 Base transport rules by type

For a valid `type`, a core server **MUST** apply these rules before reading
arguments or executing: all endpoint types use `POST` by default; the URL
encoding extension may widen read operations (`query` and `stream`) to `GET`
according to `getSupport` (`"emptyOnly"` or `"urlEncoded"`); `mutation` stays
`POST`-only. A streaming request is one whose `Accept` header contains the
substring `text/event-stream` (reference check is case-sensitive). Query and
mutation responses are JSON, so requests to them **MUST** accept
`application/json`; reference and package clients send
`Accept: application/json` by default, and callers may override it with a
compatible value. An `Accept` header containing `text/event-stream` on `query`
or `mutation` still yields `406` `Only stream endpoints can be streamed`.
Stream requests **MUST** include `text/event-stream` in `Accept` and return SSE.

| Endpoint type | Allowed method | `Accept` | Success response | Violations |
| --- | --- | --- | --- | --- |
| `query` | `POST`; optional `GET`/`POST` under URL extension | `application/json` (must accept JSON; streaming `Accept` rejected `406`) | `200` JSON result | method `405`, streaming `406` |
| `mutation` | `POST` only | `application/json` (must accept JSON; streaming `Accept` rejected `406`) | `200` JSON result | method `405`, streaming `406` |
| `stream` | `POST`; optional `GET`/`POST` under URL extension | **MUST** include `text/event-stream` | `200` `text/event-stream` SSE | method `405`, missing streaming `406` |

Protocol error wording (JSON error payload unless noted):

| Type | Condition | Status | `message` |
| --- | --- | --- | --- |
| `query` | streaming `Accept` | `406` | `Only stream endpoints can be streamed` |
| `query` | not `POST` in `never`/absent mode | `405` | `Query endpoints only accept POST requests` |
| `query` | not `GET`/`POST` in GET-capable mode | `405` | `Query endpoints only accept GET or POST requests` |
| `mutation` | not `POST` | `405` | `Mutation endpoints only accept POST requests` |
| `mutation` | streaming `Accept` | `406` | `Only stream endpoints can be streamed` |
| `stream` | not `POST` in `never`/absent mode | `405` | `Stream endpoints only accept POST requests` |
| `stream` | not `GET`/`POST` in GET-capable mode | `405` | `Stream endpoints only accept GET or POST requests` |
| `stream` | missing streaming `Accept` (GET or POST) | `406` | `Stream endpoints must be called with Accept: text/event-stream` |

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
  `{ "message": "TGP discovery endpoint only accepts GET requests" }`).
  Discovery responses use plain JSON independent of the endpoint codec.
- Success is `200`, `Content-Type: application/json`, with the plain JSON
  discovery document as the entire body. Endpoint codecs, AQF and endpoint
  paths apply to endpoint requests and responses.
- Discovery is always plain JSON independent of any endpoint codec, and a
  client **MUST** be able to inspect top-level fields and validate/select a
  `codec` or `getSupport` without decoding endpoint values. Discovery bypasses
  endpoint execution, request-scoped context hooks and the endpoint codec.

### 5.2 Document shape

The normative discovery type is `DiscoveryV1`/`TGPDiscovery` in
[`src/discovery.ts`](../src/discovery.ts). Minimal core discovery:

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
  `protocolVersion` and `api`. Discovery carries the API graph plus optional
  companion fields; codec details, tags, endpoint-type vocabulary, builtins
  vocabulary and protocol framing are fixed by the protocol version.
- Companion fields: [Codec specification](codecs.md) adds optional
  `codec: "json" | "web"` (absent means `"json"`; explicit `"json"` is valid
  and equivalent to omitted); [URL encoding specification](url-encoding.md#2-discovery-field-getsupport)
  adds optional `getSupport: "never" | "emptyOnly" | "urlEncoded"` advertising
  GET support for read endpoints (`query` and `stream`; absent means `"never"`,
  explicit `"never"` allowed). Combined shape may be
  `{ protocolVersion, getSupport, codec, api }`. A core client **MUST NOT** require
  either field.
- Forward compatibility: clients **MUST** accept unknown top-level fields in a
  valid v1 document and ignore them for core behavior (reference preserves
  them). Servers **MUST NOT** require clients to understand fields outside
  implemented companion specifications.

### 5.3 Client discovery validation

Direct calls require no discovery fetch or `ApiTree` validation; they use only
configured options (`TGPExecOptions.codec`, default `"json"` plain JSON;
`getMode`, default `"never"`) and never query/refetch discovery. The package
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
`api`; codec then getSupport):

1. non-object → `Invalid TGP discovery document`
2. missing `protocolVersion` → `Invalid TGP discovery document: missing protocolVersion`
3. non-number `protocolVersion` → `Invalid TGP discovery document: protocolVersion must be a number`
4. value other than `1` → `Unsupported TGP protocol version <n> (expected 1)`
5. invalid `codec` (codec extension) → `Invalid TGP discovery document: codec must be a non-empty string` or `Unsupported codec "<name>" (expected "json" or "web")` (see [Codec specification](codecs.md#22-discovery-validation-and-codec-selection))
6. invalid `getSupport` → `Invalid TGP discovery document: getSupport must be "never", "emptyOnly" or "urlEncoded"`
7. `api` missing or not an object with array `entries`/`types` → `Invalid TGP discovery document: missing api tree`

Absent `codec` selects the default `"json"` plain-JSON base and
`parseDiscovery` preserves the absent field while treating it as `"json"`;
present `codec` is validated and may be `"json"` or `"web"` (with `"json"`
equivalent to omitted). Absent `getSupport` defaults to `"never"`; present `getSupport`
**MUST** be exactly one of the three values above. Clients need not validate
`api` nodes, types, paths, builtins or other schema details; discovery `api` is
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
  `encodeURIComponent`) and joined with literal `.`. Valid names use only the
  permitted unreserved characters (letters, digits, `_`, `-`, `~`), so
  `encodeURIComponent` leaves them unchanged and they need no escaping;
  transport still applies path-component encoding/decoding. The client strips a
  trailing `/` from the API base URL
  pathname before appending `/` and the encoded path. Arguments travel in the
  request body or in the optional GET query per the URL encoding extension.
- The server strips configured `basePath` when pathname equals it or starts
  with it + `/` (normalizing leading/trailing slashes), strips leading `/`,
  splits on `.` and percent-decodes each segment. Empty remainder yields path
  `[]` (the base URL itself is discovery in core). Empty segments, trailing
  slashes and duplicate separators are not special endpoint aliases.
- Namespace and endpoint names, and therefore derived path segments, **MUST**
  be non-empty and match `^[A-Za-z0-9_-~]+$` (ASCII letters, digits, `_`, `-`,
  `~`; RFC 3986 unreserved characters minus `.`, with `/` forbidden). Dot (`.`),
  slash (`/`), spaces, percent signs (`%`), non-ASCII characters and all other
  characters are forbidden; graphs with invalid names fail at graph parse/build
  time (§1.2, §3). The endpoint URL separator is a literal `.`.

Examples: `["Graph","todos","list"]` → `/api/Graph.todos.list`;
`["Graph","todos","by_id~2"]` → `/api/Graph.todos.by_id~2`.

### 6.2 Base request summary

| Type | Method | `Accept` | `Content-Type` | Body | Success |
| --- | --- | --- | --- | --- | --- |
| `query` | `POST` (optional `GET` by URL extension) | `application/json` | `POST`: `application/json`; `GET`: none | `POST`: JSON text of arguments array, encoded by selected codec (`"json"` or `"web"`); `GET`: no body, args in URL query per URL extension | `200` JSON result |
| `mutation` | `POST` | `application/json` | `application/json` | JSON text of arguments array, encoded by selected codec (`"json"` or `"web"`) | `200` JSON result |
| `stream` | `POST` (optional `GET` by URL extension) | `text/event-stream` | `POST`: `application/json`; `GET`: none | `POST`: JSON text of arguments array, encoded by selected codec (`"json"` or `"web"`); `GET`: no body, args in URL query per URL extension | `200` SSE events |

- **Active codec:** server uses configured `"json"` (default/plain JSON) or
  `"web"` (strict envelope); direct calls use passed `TGPExecOptions.codec`
  (default `"json"`) and never derive codec from discovery. **Active GET mode:**
  server uses configured/advertised `getSupport` (absent `"never"`); direct calls use
  passed `TGPExecOptions.getMode` and never fetch discovery. GET behavior
  applies to read endpoints (`query` and `stream`); its rules and limits are in
  the [URL encoding specification](url-encoding.md).
- **Arguments are positional:** `args` is a JSON array in endpoint argument
  order. For `POST`, the request body contains the positional arguments array
  serialized as JSON for `"json"` or `JSON.stringify(codec.encode(args))` when
  `"web"` is active; the endpoint path travels in the URL. For `GET`, there is
  no request body and read endpoints (`query` and `stream`) carry args in the
  URL query per the URL encoding extension. Clients **MUST** send `POST` JSON
  text with `Content-Type: application/json` unless deliberately overridden.
- **GET read requests:** optional `GET` applies to both read endpoints (`query`
  and `stream`); `query` GET requests accept JSON (`Accept: application/json`
  default) and `mutation` is `POST`-only. Stream `GET` requests still require
  `Accept: text/event-stream` and return SSE.
- **Accept headers:** Query and mutation requests (including query `GET`) **MUST**
  send an `Accept` accepting JSON, defaulting to `Accept: application/json`;
  caller headers **MAY** override with a compatible value. Stream requests
  (`POST` or `GET`) **MUST** send `Accept: text/event-stream`. An `Accept`
  containing `text/event-stream` on query/mutation yields `406`
  `Only stream endpoints can be streamed`.
- **POST body parsing:** server reads UTF-8 text, parses JSON (malformed →
  `400`/`InvalidJson` or SSE error event), applies `codec.decode` when active
  and **MUST** require an array; otherwise rejects (reference `400`,
  `Request body must be a JSON array of args`, or SSE error event). Missing or
  empty body is invalid JSON. Reference server does not require `Content-Type`
  or a JSON `Accept` on query/mutation (it only checks streaming `Accept`);
  clients **MUST NOT** rely on that leniency.
- **Headers/init:** reference client sends `Accept: application/json` by default
  for query/mutation and `Accept: text/event-stream` for stream, sends table
  `Content-Type` headers where applicable, merges caller `init.headers` over
  defaults (query/mutation `Accept` overrides must remain JSON-compatible) and
  forwards other `init` options such as `signal`, while transport sets method
  and body.
- **POST query strings:** ignored for arguments (arguments come from body).

### 6.3 JSON success responses

Query/mutation success is `200` with `Content-Type: application/json` and body
JSON text of the result: `JSON.stringify(result)` for default `"json"` or
`JSON.stringify(codec.encode(result))` when `"web"` is active. If JavaScript serialization
yields `undefined`, the reference server sends `null`. Encoding/serialization
failure maps to `500` (§6.8). The response body is the result value under the
active encoding (base value `42` is `42`). Reference server sets no explicit
caching headers on endpoint responses.

### 6.4 SSE streaming responses

Stream endpoints work over `POST`, or optional `GET` under the URL encoding
extension; both forms require `Accept: text/event-stream` and return `200`,
`Content-Type: text/event-stream`, UTF-8 text following
[WHATWG Server-Sent Events](https://html.spec.whatwg.org/multipage/server-sent-events.html).
Reference server sends `Cache-Control: no-cache`, `Connection: keep-alive` and
`X-Accel-Buffering: no` to discourage buffering. Standard SSE parsing applies:
optional BOM, CRLF/LF/CR; comment/unknown fields ignored; `event`, `data`,
`id`, `retry`; multiple `data:` lines joined with LF; dispatch only non-empty
data on blank line; default event type `message`; last event ID and reconnection
delay/`Last-Event-ID` behavior.

- **Items:** each yielded value is encoded with active encoding as JSON text in
  SSE `data` of event type `message` (omit `event` or emit `event: message`).
  Default `"json"` uses `JSON.stringify(item)`; active `"web"` uses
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
  requested. Other argument parse/decode errors for streams, including GET query
  argument failures after URL limit and mode checks, become HTTP `200` SSE
  `error` events; the same failures on non-streaming `query` return JSON `400`.
  Per-item encoding errors are caught and emitted as an `error` event after
  previously emitted values.
- **Reconnection:** standard SSE `id`/`retry`/`Last-Event-ID` semantics apply.
  A reconnecting client reissues the stream request to the same endpoint with
  the same method and arguments (`GET` URL query or `POST` body, encoded once
  per request), keeps `Accept: text/event-stream`, and includes `Last-Event-ID`
  if received. Servers **MAY** resume, replay or ignore it; v1 mandates no
  server replay. Stopping consumption cancels the underlying HTTP
  stream/iterator; no application-level backpressure beyond HTTP/SSE is
  prescribed.

### 6.5 Server request processing order

1. Decode URL path and determine endpoint type from schema/discovery
   `ApiEndpoint.type`.
2. Check type vs method and streaming `Accept` → `405`/`406` JSON error (encoded
   if `"web"` active).
3. Read arguments:
   - `POST`: enforce server `maxBodyBytes` (reference default 1 MiB) using
     declared `Content-Length` and streamed bytes → `413`; parse JSON, apply
     selected codec decode (`"json"` identity or `"web"`), require array.
   - Optional GET query modes for read endpoints (`query` and `stream`): check
     full URL length → `414`; then `emptyOnly` empty-query handling or
     `urlEncoded` AQF parse/decode/array check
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
| `400` | endpoint/SSE | Decoded args (POST body or GET URL query) not an array; reference POST message `Request body must be a JSON array of args`, GET query message in URL spec; codec decode errors per codec spec |
| `400` | endpoint | Invalid entry/argument validation (client-caused engine error); payload `{ message, code? }` |
| `400` | GET read endpoint (non-streaming) | Non-empty query string in `emptyOnly`; message `GET requests in emptyOnly mode must not include a query string`; stream read endpoints report the failure as SSE `200` `error` |
| `405` | endpoint | Disallowed method; JSON error; reference adds no `Allow` |
| `405` | discovery | Non-GET; plain JSON `{ "message": "TGP discovery endpoint only accepts GET requests" }` + `Allow: GET` |
| `406` | endpoint | Streaming `Accept` mismatch; JSON error (wording §4.2) |
| `413` | endpoint | POST body exceeds `maxBodyBytes`; `message: "Request body exceeds the maximum size of <N> bytes"`, `code: "PayloadTooLarge"`; JSON even for streams |
| `500` | endpoint/SSE | Resolver exception, invalid output or encoding/serialization failure; code included if error has one |

The [URL encoding specification](url-encoding.md) adds `414` (`UriTooLong`) for
GET URL length violations on read endpoints (not applicable to core POST-only
transport).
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

Error payloads follow `TErrorPayload` in
[`src/internal/transport-errors.ts`](../src/internal/transport-errors.ts): a
required human-readable `message` string and an optional string `code`.

`message` is required human-readable text. `code` is included only when a
non-empty string code is available (`CodecErreur.code`, or an error object's
non-empty string `code`). Serialized error payloads contain `message` and
optional `code`; codec `tag`/`path` details appear inside `message` when
present. Error responses use `Content-Type: application/json` unless already
streaming, where an SSE `error` event carries the same payload. Default `"json"` encoding
serializes `JSON.stringify(payload)`; on failure server falls back to
`{"message":"Internal server error"}` preserving HTTP status. With `"web"`
active, use safe codec-aware encoding ([Codec specification](codecs.md#6-codec-aware-errors)).
Discovery errors use plain JSON; endpoint error encoding applies to endpoint
errors.

Client handling of non-2xx endpoint responses (base semantics): read response
text and attempt `JSON.parse` (on failure body is raw text, message
`HTTP error! status: <status>`, no `code`); if parsed JSON is an object extract
non-empty string `message`/`code` and use parsed value as body; construct
transport error with `message`, `status`, `statusText`, optional `code`, `body`
and the `Response`. SSE `error` events use the same parse/extraction but have
no `status` and empty payload yields `Stream error`. With `"web"` active, use
codec-aware parsing with safe raw-JSON fallback ([Codec specification](codecs.md#6-codec-aware-errors)).

### 6.9 Request size and read details

For `POST` requests, the reference server first checks declared numeric
`Content-Length` against `maxBodyBytes`, then streams the body and rejects as
soon as accumulated bytes exceed the limit; body is UTF-8 text, and a smaller
declared length does not bypass the streaming check. Malformed path
percent-encoding in a request URL is a server error in the reference
implementation; clients must send encoded path segments. `POST` requests ignore
the URL query string for arguments; `GET` query handling applies to read
endpoints (`query` and `stream`) and is defined by the
[URL encoding specification](url-encoding.md) according to `getSupport` mode.

## 7. Builtins and schema values

### 7.1 Builtins as schema vocabulary

A builtin appears in `ApiTree` as an `ApiBuiltinType` node
`{ kind: "builtin", name, params? }`, with optional positional generic arguments
in `params` (e.g. one positional `ref` type when present); absent `params` means
no generic arguments. Builtins serve validation and schema description; wire
encoding is determined by the active encoding, and endpoint type is declared on
`ApiEndpoint.type`. Builtins appear embedded in `ApiType` nodes where
referenced, while `types` contains declared interfaces and aliases.

### 7.2 Standard builtins

TGP v1 defines twelve standard schema builtin names:

| Builtin names | Default `"json"` plain-JSON representation |
| --- | --- |
| `Date` | Ordinary JSON serialization (usually ISO string via `toJSON`; runtime `Date` lost) |
| `BigInt` | Not representable: `JSON.stringify` throws `TypeError` |
| `URL` | Ordinary JSON serialization (usually href string; runtime `URL` lost) |
| `RegExp` | Ordinary JSON serialization (often `{}`; runtime `RegExp` lost) |
| `Temporal.Instant`, `Temporal.ZonedDateTime`, `Temporal.PlainDateTime`, `Temporal.PlainDate`, `Temporal.PlainTime`, `Temporal.PlainYearMonth`, `Temporal.PlainMonthDay`, `Temporal.Duration` | Ordinary JSON serialization (not preserved; may fail or lose runtime type) |

Standard builtins are validation-only in the reference preset: they validate
runtime instances; wire encoding is done by the selected codec (`"json"` or
`"web"`) based on runtime values. Runtime `undefined` is not a schema builtin;
plain JSON drops it as an object property, turns it into `null` in arrays and
cannot represent it at root. The [Codec specification](codecs.md#7-builtin-wire-representation)
defines `"json"` and `"web"` representations.

### 7.3 Custom builtins and value representability

Schemas may add/override/remove builtins for validation in the reference
implementation; builtins define schema vocabulary only, while wire behavior is
determined by the active encoding. A custom builtin is a schema leaf; clients
may treat unknown names as valid transport leaves based on their own knowledge.
Values **MUST**
be representable by the active encoding:

- Default `"json"` plain-JSON behavior follows ordinary JSON serialization:
  non-JSON values can lose runtime type (e.g. class instance becomes plain
  object) causing schema/type mismatch; BigInt/cycles can fail serialization
  ([codec spec §4](codecs.md#4-plain-json-base-behavior)).
- `"web"` codec supports only plain JSON values and the seven fixed tagged
  runtime types; unsupported values throw `CodecErreur`, surfaced as `500` or a
  stream error event ([codec spec §5](codecs.md#5-web-strict-codec)).

The wire vocabulary is `"json"` plain JSON or `"web"` codec envelopes, while builtin names such as
`Point` identify schema vocabulary only. Non-standard custom wire types/tags are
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
  optional additions/tokens: `codec` names `"json"` (default) and `"web"`,
  web tags/errors; `getSupport`, AQF tokens and GET encoding. Discovery advertises the graph plus optional
  `codec`/`getSupport`; package versions and other metadata remain outside discovery.
  Clients **MUST** accept unknown top-level fields (§5.2); servers **MUST NOT**
  rely on extras outside implemented companions.

### 8.2 Minimal discovery and optional caching

Core servers emit exactly `protocolVersion` and `api`; endpoint types live on
endpoint nodes and the endpoint-type/tag/HTTP-SSE vocabularies are fixed by
version rather than repeated. Codec extension allows optional `codec` with
closed values `"json"` (default, equivalent to omission) or `"web"`; URL
extension adds optional `getSupport` (absent `"never"`). Versioning is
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
- **MUST** support the closed v1 codec names `"json"` (default plain-JSON
  identity) and `"web"` (optional strict envelope): omitted codec means
  `"json"`, explicit `"json"` is equivalent to omitted, and invalid configured
  or advertised names are rejected with
  `Unsupported codec "<name>" (expected "json" or "web")` (non-string/empty
  discovery values use §5.3). A server using `"web"` **MUST** advertise it and
  apply its rules consistently; `"json"` applies ordinary JSON without envelope
  transform.
- **MUST** address/decode endpoints via base path + dot-joined path-component
  encoded segments and **MUST** reject graphs whose namespace or endpoint names
  (derived path segments) are not non-empty or do not match
  `^[A-Za-z0-9_-~]+$`. Dot (`.`), slash (`/`), spaces, percent signs (`%`),
  non-ASCII characters and all other characters are forbidden; valid names need
  no escaping.
- **MUST** expose only valid `ApiEndpoint` nodes with `type` `"query"`,
  `"mutation"` or `"stream"` and enforce base transport: query/mutation JSON
  `POST` requests **MUST** accept `application/json` (streaming `Accept` yields
  `406` `Only stream endpoints can be streamed`), stream `POST` requests
  **MUST** include `Accept: text/event-stream` and return SSE; violations
  `405`/`406` before execution. Under the URL encoding extension, `GET` is
  allowed for read endpoints (`query` and `stream`) according to `getSupport`; query
  `GET` also uses the JSON `Accept` rule, stream `GET` requests still require
  `Accept: text/event-stream` and return SSE, while `mutation` remains
  `POST`-only. Companion GET widening and AQF rules follow url-encoding
  conformance; stream `GET` argument failures follow core stream error rules
  except pre-stream `405`/`406`/`413`/`414` JSON.
- **MUST** parse POST args from JSON body (plain or active codec) and require
  decoded value array, else reject; GET read args follow the URL encoding
  extension.
- **MUST** return `200` JSON result for query/mutation, or `200`
  `text/event-stream` WHATWG SSE for stream requests (`GET` or `POST`) with
  items as JSON `data` of `message` events (omitting `event` or
  `event: message` equivalent).
- **MUST** deliver stream errors as SSE `event: error` with encoded
  `{ message, code? }` (HTTP `200` once streaming), and non-streaming errors as
  JSON `{ message, code? }` with §6.6 statuses; `405`/`406` type violations and
  `413`/`414` pre-stream errors are JSON with their status even for streams.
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
  `TGPExecOptions` (`codec` `"json"` default plain JSON or `"web"`; `getMode`
  default `"never"`). Package direct functions
  `execQuery`/`execMutation`/`execStream` use only passed options and never
  fetch/refetch discovery after errors.
- **MUST** support the closed v1 codec names `"json"` (default plain-JSON
  identity; omitted and explicit `"json"` are equivalent) and `"web"` (optional
  strict envelope, supported when handling web-codec endpoints/errors) via
  passed `TGPExecOptions.codec`; never derive direct-call codec from discovery.
- When fetching discovery, **MUST** parse plain JSON and reject malformed
  documents/non-1 `protocolVersion`; validate order is `protocolVersion`, then
  `codec` when present (`"json"` or `"web"` per codec spec; invalid/unsupported
  exact messages in §5.3), then `getSupport` when present
  (`"never"`/`"emptyOnly"`/`"urlEncoded"`, absent `"never"`, else exact error
  message in §5.3), then `api`. `parseDiscovery` preserves an absent `codec`
  field and treats it as `"json"`. It need not validate `api` nodes/types/
  paths/builtins/schema details.
- **MUST** follow endpoint transport rules (§4.2): `query` and `stream` are
  read endpoints using `POST` or `GET` per configured `getMode` (clients may
  always choose `POST`), while `mutation` is `POST`-only. Query and mutation
  requests (`POST` or query `GET`) **MUST** accept JSON, sending
  `Accept: application/json` by default; callers **MAY** override with a
  compatible value. Stream requests (`GET` or `POST`) always send
  `Accept: text/event-stream` and expect SSE; stream `GET` carries args in URL
  query per configured `getMode` and still returns SSE. `execQuery` and `execMutation`
  default to `Accept: application/json`; `execStream` sends
  `Accept: text/event-stream`. `execQuery` and `execStream` use configured
  `getMode` (with encode-once self-check and POST fallback under `urlEncoded`);
  `execMutation` always uses `POST`. `execQuery`/`execMutation`/`execStream`
  select call form explicitly; clients **MUST NOT** infer type from `returns`,
  builtin names or request shape, and **MUST NOT** attempt `GET` for `mutation`
  endpoints.
- **MUST** send JSON `POST` request bodies containing the positional arguments
  array (plain `"json"` or `"web"` encoded) with `Content-Type: application/json`; read
  `GET` requests send no body and encode args in URL query per
  [URL encoding specification](url-encoding.md). Parse JSON responses for
  query/mutation and SSE per WHATWG for streams (default/`event: message`
  items; `error` events as errors).
- **MUST** handle HTTP errors extracting `{ message, code? }` from JSON with
  raw-text fallback, and **SHOULD** surface status, message, optional code and
  body. For streams distinguish pre-stream HTTP errors (`405`/`406`/`413`/
  `414`/non-2xx) from SSE `error` events (`200`). Active `"web"` uses
  codec-aware parsing; `"json"` parses plain JSON. Discovery metadata is
  informational and **MUST NOT** be treated as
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
reference messages) are current `ts-api` behavior subject to change. `"json"`
is the default plain-JSON codec (identity behavior) and `"web"` the optional
strict envelope codec; the optional `getSupport` discovery field is a TGP v1 addition
not advertised by the `ts-api` standard preset.

Non-standard ts-api features outside TGP v1 include TypeScript schema
parsing/validation APIs, resolver/context/middleware APIs, custom codec/type
extension APIs (`defineCustomType`, `customTypes`, `allowTags`, custom codec
names) and direct lower-level `http`/`sse`/`web` transport use. They are useful
for implementations but not advertised through TGP v1 discovery or portable
protocol extensions.
