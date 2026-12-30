# Typed Graph Protocol (TGP) Specification

Typed Graph Protocol (TGP) is a specification for RPC-like HTTP communication with a focus on typed graph structures.

## Overview

An API is exposed at a base URL with discovery (`GET` on that URL) describing its namespace tree
and endpoints. Requests call endpoints by derived identifiers; responses follow types and
relationships in discovery. TGP is independent of TypeScript, but TypeScript types naturally
represent its graph here.

This example assumes a `Graph` namespace with a `list` query endpoint:

```ts
interface Todo {
  id: string;
  title: string;
  completed: boolean;
}

interface Graph {
  /** @endpoint query */
  list: (page: number) => Promise<Todo[]>;
}
```

`Promise<T>` denotes the result of a `query` or `mutation`; `AsyncIterable<T>` a `stream` of `T`
items. Discovery `returns` stores the unwrapped payload type: `T` for a result, or the item type
for a stream. With base URL `/api`:

```http
GET /api HTTP/1.1
Host: example.com
Accept: application/json

HTTP/1.1 200 OK
Content-Type: application/json

{
  "protocolVersion": 1,
  "api": {
    "entries": [{
      "kind": "namespace", "name": "Graph",
      "children": [{
        "kind": "endpoint", "type": "query", "name": "list",
        "arguments": [{ "name": "page", "type": { "kind": "primitive", "type": "number" }, "optional": false }],
        "returns": { "kind": "array", "items": { "kind": "ref", "name": "Todo" } }
      }]
    }],
    "types": [{
      "name": "Todo", "kind": "interface",
      "properties": [
        { "name": "id", "type": { "kind": "primitive", "type": "string" }, "optional": false },
        { "name": "title", "type": { "kind": "primitive", "type": "string" }, "optional": false },
        { "name": "completed", "type": { "kind": "primitive", "type": "boolean" }, "optional": false }
      ]
    }]
  }
}
```

A client calls `Graph.list` with `page` as a positional JSON array:

```http
POST /api/Graph.list HTTP/1.1
Host: example.com
Content-Type: application/json
Accept: application/json

[1]

HTTP/1.1 200 OK
Content-Type: application/json

[{ "id": "1", "title": "Buy milk", "completed": false }]
```

### Normative Language

**MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**, **SHOULD**, **SHOULD NOT**,
**RECOMMENDED**, **MAY** and **OPTIONAL** follow RFC 2119/8174 when capitalized. Rules apply to both
sides unless one is named. **Reference implementation:** notes describe current reference behavior
and are informative unless normative text makes them a requirement.

### Data Model Conventions

- JSON follows RFC 8259; objects are unordered maps. Normative TypeScript definitions in linked
  source files are structural JSON shapes; implementations need not use TypeScript.
- Optional properties (`?`) **SHOULD** be omitted from JSON; readers **MUST** treat missing optional
  members as absent. `comment` is optional human-readable, implementation-defined documentation
  (`comment?: string`).
- Body limits use UTF-8 bytes. URL limits/GET encoding are in the [URL encoding specification](url-encoding.md).
  A "non-empty string" has at least one non-whitespace character.

## Core and extensions

The core defines fixed endpoint types `query`, `mutation` and `stream`, all using `POST` in core
transport. The URL extension may allow `GET` for read endpoints (`query`/`stream`) per `getSupport`;
`mutation` is always `POST`-only. Data is JSON by default.

Two optional extensions build on the core:

- [Codec specification](./codecs.md): `"json"` (default plain JSON) and `"web"` (optional strict
  envelope), including web types such as `Date`, `URL`, `Temporal` and `undefined`.
- [GET URL Encoding](./url-encoding.md): optional `getSupport` and AQF encoding for `GET`, letting
  read-endpoint arguments travel in the URL query string; clients may always fall back to `POST`.

Discovery stays plain JSON, and a core client **MUST NOT** require either companion field.
Implementing an extension requires its conformance rules.

## Discovery

Discovery is `GET` at the API base URL with no endpoint path. A `basePath` such as `/api` is
recognized at its normalized prefix with/without trailing slash (`GET /api`, `GET /api/`); at root it
is `GET /` (or the origin URL). Discovery is always plain JSON, even with Web Codec active, and
bypasses endpoint execution, request-scoped context hooks and endpoint codec. Clients **MUST**
be able to inspect top-level fields and validate/select `codec`/`getSupport` without decoding endpoint values.

Success is `200` with `Content-Type: application/json` and the plain JSON document as the entire
body. Only exact `GET` is allowed; other methods **MUST** return `405` with `Allow: GET` and plain
JSON. Reference message: `{ "message": "TGP discovery endpoint only accepts GET requests" }`.

[`src/discovery.ts`](../src/discovery.ts) defines shapes normatively and is the single source of
truth for `TGP_PROTOCOL_VERSION`, `TGPCodecName`, `TGPGetMode`, all `Api*` types, `DiscoveryV1` and
`TGPDiscovery`. Minimal core and combined documents:

```json
{ "protocolVersion": 1, "api": { "entries": [], "types": [] } }
```

```json
{
  "protocolVersion": 1,
  "getSupport": "urlEncoded",
  "codec": "web",
  "api": { "entries": [], "types": [] }
}
```

- `protocolVersion` **MUST** be JSON number `1` (`1` and `1.0` equal); see
  [Protocol Version](#protocol-version).
- `api` **MUST** be an `ApiTree` object with array members `entries` and `types`. A core-only server
  **MUST** emit only `protocolVersion` and `api`; codec details, tags, endpoint-type/builtins
  vocabulary and framing are fixed by v1, and discovery carries the graph plus optional companions.
- Companion fields are optional. [Codecs](codecs.md) contribute `codec: "json" | "web"` (absent
  `"json"`; explicit `"json"` equals omitted).
  [URL encoding](url-encoding.md#2-discovery-field-getsupport) contributes
  `getSupport: "never" | "emptyOnly" | "urlEncoded"` (absent `"never"`; explicit `"never"` allowed).
  Both may appear as `{ protocolVersion, getSupport, codec, api }`.
- Clients **MUST** accept unknown top-level fields in a valid v1 document and ignore them for core
  behavior (reference preserves them). Servers **MUST NOT** require clients to understand fields
  outside implemented companions.

### Protocol Version

`protocolVersion` **MUST** be JSON number `1`; `1` and `1.0` are the same value. Clients **MUST**
reject missing values, non-numbers (including `"1"`) and every other numeric value. V1 has no
minor-version/content negotiation; incompatible changes require a new protocol version.

### API Tree

`api` is `ApiTree`: namespaces and endpoints (names, types, arguments, return types) plus named
declarations; see [`src/discovery.ts`](../src/discovery.ts). Behavior beyond types:

- **Order/lookup.** `entries` and all `children` preserve implementation order, but clients **MUST
  NOT** rely on it for lookup. Derive paths by walking root namespace descendants collecting `name`:
  `Graph -> todos -> list` gives `["Graph", "todos", "list"]` with intermediate `["Graph"]` and
  `["Graph", "todos"]`. Find nodes by traversing `children` by `name` and accumulating segments.
- **Endpoints/returns.** `ApiEndpoint.type` is fixed to `ApiEndpointType`; missing/other values are
  non-conforming (see [Endpoint Types](#endpoint-types)). `returns` is the plain declared `ApiType`:
  result for `query`/`mutation`, or each streamed item for `stream`. Async iteration exposure is an
  implementation detail.
- **Type nodes.** Literal null is `{ "kind": "literal", "value": null }`. `ApiNullableType` means
  wrapped `type` or `null`; the reference extractor wraps a sole non-null union member directly, or
  the remaining `union`, preserving `union.types` order. `ref.params`/`builtin.params` are optional
  positional generic-argument arrays; absent means none (`[]`). References resolve against
  `ApiTree.types`: registered builtins become `builtin`, `ref` identifies a declared type. Function
  types may appear in declared properties; entries use `ApiEndpoint`.
  `ApiTypeDeclaration.parameters` is an optional positional array of generic names (absent `[]`);
  `interface` has `properties`, `alias` has `type`. `ApiTree.types` contains all top-level source
  declarations, including unreachable ones. Builtins are embedded directly wherever referenced;
  they are schema vocabulary ([Builtins and Schema Values](#builtins-and-schema-values)) whose wire
  representation comes from the selected codec. Optional properties **SHOULD** be omitted in JSON
  ([Data Model Conventions](#data-model-conventions)).

**Reference implementation:** the extractor walks `entries`, resolving aliases/generics to concrete
interfaces/objects. Function properties become endpoints; object/interface properties become child
namespaces; other data properties remain in `types` but not the namespace tree. An interface already
on the current namespace ancestry becomes an empty namespace to stop recursion. Entries not resolving
to interface/object are rejected; normative shape remains [`src/discovery.ts`](../src/discovery.ts).

### Codec

`codec` indicates endpoint codec per the [codec specification](./codecs.md), using `TGPCodecName`
from [`src/discovery.ts`](../src/discovery.ts). Absent means default `"json"` plain JSON; explicit
`"json"` is valid and equivalent to omitted. `"web"` selects optional Web Codec for endpoint
payloads, including `Date`, `URL`, `Temporal` and `undefined`. It applies to arguments, results,
stream items and codec-aware errors, never discovery.

A core client **MUST NOT** require `codec` or support for `"web"`; direct calls use
`TGPExecOptions.codec` (default `"json"`), never discovery. Codec-extension implementations **MUST**
use only `"json"` and `"web"`; present `codec` must be a non-empty string and either name, with exact
messages in [validating discovery](#validating-discovery-on-the-client). A server using `"web"`
**MUST** advertise it and apply its rules consistently; no other name is allowed in v1.

### GET Support

`getSupport` advertises the [GET URL Encoding](./url-encoding.md) extension using `TGPGetMode` from
[`src/discovery.ts`](../src/discovery.ts): `"never" | "emptyOnly" | "urlEncoded"`.

- **`"never"` or absent:** endpoint GET is unsupported; all endpoint types are `POST`-only (core
  `405` wording in [Error Wording and Check Order](#error-wording-and-check-order)).
- **`"emptyOnly"`:** GET is allowed only for zero-argument read endpoints (`query` and `stream`) with
  an empty args array. Clients send `GET <endpointUrl>` with no query string; non-empty args use
  `POST`. Servers accept GET only with absent/empty query and **MUST** reject non-empty query with
  `GET requests in emptyOnly mode must not include a query string` (`query` returns `400` JSON error
  `{ message, code? }`; `stream` reports SSE `200` `error` event carrying the payload).
- **`"urlEncoded"`:** GET is allowed for read endpoints using AQF-encoded `"web"` args or plain
  `"json"` args, with encode-once self-check, URL limits and `POST` fallback. Missing/empty server
  query means `[]`; see the [URL encoding specification](./url-encoding.md) for format/fallback/limits.

Absent `getSupport` means `"never"`, not `"emptyOnly"`. When present it **MUST** be one of those
three strings; otherwise clients **MUST** reject discovery with
`Invalid TGP discovery document: getSupport must be "never", "emptyOnly" or "urlEncoded"`. Servers
**MUST NOT** advertise another value. Servers implementing this extension **MAY** emit explicit
`"never"` or a valid mode; core-only servers **MUST** emit only `protocolVersion` and `api`.
`getSupport` does not apply to discovery itself.

Direct callers use `TGPExecOptions.getMode` (default `"never"`); discovery field is `getSupport`,
client option `getMode`. `execQuery`/`execStream` use only passed `getMode`, never fetching discovery
or deriving mode from metadata; `execMutation` always uses `POST`. Clients **MAY** always choose `POST`.

### Validating Discovery on the Client

The `typed-graph-protocol/client` subpath exports `getDiscovery(baseUrl, options?)`
(`TGPDiscoveryOptions`: `init?`), direct functions `execQuery(baseUrl, path, args?, options?)`,
`execMutation(...)`, `execStream(...)` (`TGPExecOptions`: `codec?`, `getMode?`, `temporal?`,
`maxDepth?`, `maxNodes?`, `init?`), plus `parseDiscovery(value)`, `fetchDiscovery(baseUrl, init?)`,
`query()`, `queryToObject(q)` and builder types/symbols. Package root re-exports all plus
`serializeApiTree(api)`; `./discovery` exports only discovery/API tree types and `TGP_PROTOCOL_VERSION`.
Direct calls do not fetch/validate discovery; they use only passed `codec` (default `"json"`) and
`getMode` (default `"never"`), never querying/refetching.

Discovery fetch is `GET` to base URL validating plain JSON. The reference transport sends
`Accept: application/json` unless caller supplied `Accept`, forces method `GET`, and turns non-2xx
into transport errors with `status`, `statusText`, `body`, optional `code`/`message` as in
[client error handling](#error-payloads-and-client-error-handling): e.g.
`{message:"nope",code:"NOT_FOUND"}` yields message `nope`, code `NOT_FOUND`; non-JSON or no message
falls back to `HTTP error! status: <status>`. Malformed JSON is rejected with
`Invalid TGP discovery document: malformed JSON`.

Validate in this order. Companion fields are checked when present, before `api`; `codec` before
`getSupport`:

1. Not an object → `Invalid TGP discovery document`
2. Missing `protocolVersion` → `Invalid TGP discovery document: missing protocolVersion`
3. Non-number `protocolVersion` → `Invalid TGP discovery document: protocolVersion must be a number`
4. Number other than `1` → `Unsupported TGP protocol version <n> (expected 1)`
5. Invalid `codec` (when codec extension implemented) → `Invalid TGP discovery document: codec must be a non-empty string` or `Unsupported codec "<name>" (expected "json" or "web")` (see [codec validation](codecs.md#23-validating-discovery-and-choosing-direct-call-codecs))
6. Invalid `getSupport` → `Invalid TGP discovery document: getSupport must be "never", "emptyOnly" or "urlEncoded"`
7. `api` missing, or not an object with array `entries`/`types` → `Invalid TGP discovery document: missing api tree`

`parseDiscovery` preserves absent `codec` while treating it as `"json"`; present `codec` validates as
`"json"`/`"web"` (`"json"` equals omitted). Absent `getSupport` defaults to `"never"`. Clients need not
validate `api` nodes, types, paths, builtins or other schema details; `api` is server-authoritative.

## Endpoint Types

TGP supports three fixed endpoint types, not extensible or configurable. `ApiEndpoint.type` is fixed
to `ApiEndpointType`; servers **MUST** enforce transport from it. Clients may know type from
discovery, schema metadata or the caller-chosen direct call form; discovery is not required.

- **`query`** is a read operation. Core transport is `POST` with JSON; URL extension may allow `GET`
  per `getSupport`.
- **`mutation`** is a write operation modifying data, possibly with side effects. Always `POST`-only.
- **`stream`** is a read operation. `POST` by default, answering with SSE; URL extension may allow
  `GET`, still answering with SSE. `returns` describes each streamed item.

Endpoint types are expressed here with JSDoc-style annotations:

```ts
interface Graph {
  /** @endpoint query */
  randomNumber: (max: number) => Promise<number>;
  /** @endpoint mutation */
  rename: (id: string, title: string) => Promise<boolean>;
  /** @endpoint stream */
  events: () => AsyncIterable<string>;
}
```

The tag declares type. As in Overview, `Promise<T>` denotes result type of `query`/`mutation`, and
`AsyncIterable<T>` a `stream` yielding `T` items; discovery `returns` stores unwrapped payload
`ApiType` (`T`), not the wrapper.

Missing, non-string or unknown `type` has no v1 semantics and is non-conforming; servers **MUST NOT**
expose such endpoints. Clients **MUST NOT** guess type from `returns`, builtins or request shape,
though they may make a direct call using a caller-chosen form. Any `ApiType` may appear in `returns`
for any endpoint type.

## Endpoint and Namespace Naming

Namespace/endpoint names and derived path segments **MUST** be non-empty and match
`^[A-Za-z0-9_-~]+$`: ASCII letters, digits, underscore (`_`), hyphen (`-`), tilde (`~`), RFC 3986
unreserved characters except `.`, with `/` forbidden. Dots, slashes, spaces, percent signs, non-ASCII
and all other characters are forbidden. Invalid-name graphs are invalid and implementations **MUST**
reject them while parsing/building. `.` is reserved as the endpoint URL separator.

## Endpoint URLs and Path Decoding

An endpoint URL is `<apiBaseUrl without trailing slash>/<encodedSeg1>.<encodedSeg2>...` with derived
segments in order: `["Graph", "users", "byId"]` becomes `/api/Graph.users.byId`. Each segment **MUST**
be URL-path-component encoded and joined with literal `.` (reference uses `encodeURIComponent`).
Valid names need no escaping, but transport still applies encoding/decoding. Before appending endpoint
path, clients strip trailing `/` from API base URL pathname. Arguments travel in body or optional GET
query.

On the server, strip configured `basePath` when pathname equals it or starts with it followed by `/`
(normalizing leading/trailing slashes), strip leading `/`, split on `.`, and percent-decode each
segment. Empty remainder yields path `[]` because base URL is discovery. Empty segments, trailing
slashes and duplicate separators are not special aliases. Examples: `["Graph","todos","list"]` →
`/api/Graph.todos.list`; `["Graph","todos","by_id~2"]` → `/api/Graph.todos.by_id~2`. Malformed
percent-encoding is a reference server error; clients must send encoded segments.

## HTTP Requests, Headers, and Arguments

Core transport uses `POST` for `query`, `mutation` and `stream`. A core-only server (`getSupport`
absent/`"never"`) rejects endpoint GET with `405` wording in
[Error Wording and Check Order](#error-wording-and-check-order). The URL extension may widen
`query`/`stream` to `GET`; `mutation` remains `POST`-only.

| Type | Method | `Accept` | `Content-Type` | Body / arguments | Success |
| --- | --- | --- | --- | --- | --- |
| `query` | `POST` (optional `GET`) | Must accept JSON | `POST`: `application/json`; `GET`: none required | `POST`: codec-encoded args array; `GET`: no body, URL query | `200` JSON result |
| `mutation` | `POST` | Must accept JSON | `application/json` | codec-encoded args array | `200` JSON result |
| `stream` | `POST` (optional `GET`) | `text/event-stream` | `POST`: `application/json`; `GET`: none required | `POST`: codec-encoded args array; `GET`: no body, URL query | `200` SSE events |

- **Codec/GET choice.** Servers use configured `"json"` (default) or `"web"` and configured/advertised
  `getSupport` (absent `"never"`). Direct calls use `TGPExecOptions.codec` (default `"json"`) and
  `getMode` (default `"never"`), never discovery. GET applies only to read endpoints; see the
  [URL encoding specification](url-encoding.md).
- **Arguments/bodies/POST parsing.** `args` is a positional JSON array in endpoint argument order.
  POST body is that array as JSON for `"json"`, or `JSON.stringify(codec.encode(args))` for `"web"`.
  Clients **MUST** send POST JSON text with `Content-Type: application/json`; missing/empty bodies are
  invalid JSON. Servers read UTF-8 text and parse JSON; malformed JSON becomes `400`/`InvalidJson` or
  an SSE error event. They apply codec decode when active and **MUST** require an array, else reject
  `400` with reference message `Request body must be a JSON array of args`, or an SSE error event. GET
  has no body; arguments are URL query per extension, `Content-Type` not required.
- **Headers.** Query/mutation requests, including query `GET`, **MUST** send an `Accept` accepting
  JSON; package client defaults to `Accept: application/json`. Stream requests (`GET`/`POST`) **MUST**
  send `Accept: text/event-stream`. An `Accept` containing `text/event-stream` on query/mutation
  returns `406` `Only stream endpoints can be streamed`. The reference client sends no `Accept` for
  query/mutation and only `Content-Type: application/json`; for streams it sends
  `Accept: text/event-stream`. The package client sends `Content-Type: application/json` on `POST`;
  on `GET`, `Content-Type` is not required, but reference/package clients currently send
  `application/json` too. Caller `init.headers` merge over defaults, other `init` options such as
  `signal` forward, and transport sets method/body.
- **Reference leniency/POST query.** The reference server checks only the streaming `Accept`
  substring (case-sensitive) and does not require `Content-Type` or JSON `Accept` on query/mutation;
  clients **MUST NOT** rely on this. POST URL query strings are ignored for arguments.

### Error Wording and Check Order

| Endpoint | When | Status | `message` |
| --- | --- | --- | --- |
| `query` | `Accept` contains `text/event-stream` | `406` | `Only stream endpoints can be streamed` |
| `query` | Method not `POST` in `"never"`/absent mode | `405` | `Query endpoints only accept POST requests` |
| `query` | Method not `GET`/`POST` in GET-capable mode | `405` | `Query endpoints only accept GET or POST requests` |
| `mutation` | Method not `POST` | `405` | `Mutation endpoints only accept POST requests` |
| `mutation` | `Accept` contains `text/event-stream` | `406` | `Only stream endpoints can be streamed` |
| `stream` | Method not `POST` in `"never"`/absent mode | `405` | `Stream endpoints only accept POST requests` |
| `stream` | Method not `GET`/`POST` in GET-capable mode | `405` | `Stream endpoints only accept GET or POST requests` |
| `stream` | Missing streaming `Accept` (`GET`/`POST`) | `406` | `Stream endpoints must be called with Accept: text/event-stream` |

These fixed strings appear in JSON error payloads unless noted. Check order is deliberate: for `query`,
streaming `Accept` precedes method; for `mutation`/`stream`, method precedes streaming. Endpoint-type
validation runs before argument parsing, body/URL limits and execution. Reference endpoint `405` has no
`Allow` header (discovery `405` does).

## JSON Responses

Successful query/mutation responses are `200` with `Content-Type: application/json` and JSON result
text: `JSON.stringify(result)` for `"json"`, or `JSON.stringify(codec.encode(result))` for `"web"`. If
JS serialization yields `undefined`, the reference server sends `null`. Encoding/serialization failure
maps to `500`. The body is the result under the selected codec (base result `42` is `42`). The
reference sets no explicit caching headers on endpoint responses.

## Streams and SSE

Streams work over `POST`, or optional `GET` with URL extension. Both require `Accept: text/event-stream`
and return `200` with `Content-Type: text/event-stream`, UTF-8 text and
[WHATWG SSE](https://html.spec.whatwg.org/multipage/server-sent-events.html) framing. The reference
also sends `Cache-Control: no-cache`, `Connection: keep-alive` and `X-Accel-Buffering: no`. Standard
SSE parsing applies: optional BOM; CRLF/LF/CR line endings; ignored comments/unknown fields; `event`,
`data`, `id`, `retry`; multiple `data:` lines joined by LF; dispatch only non-empty data on blank line;
default type `message`; usual last-event-ID/reconnection delay/`Last-Event-ID` behavior.

- **Items.** Each yielded value is codec-encoded JSON text in SSE `data` of a `message` event (omit
  `event` or emit `event: message`): `JSON.stringify(item)` for `"json"`,
  `JSON.stringify(codec.encode(item))` for `"web"` (`null` if `undefined`). JSON text must survive SSE
  `data` line assembly. V1 assigns semantics only to `message` (default) and `error`.
- **Errors after streaming starts.** An error before/during iteration becomes SSE `event: error` with
  `data: <encoded { message, code? } payload>` (plain JSON or codec-aware fallback) and HTTP `200` once
  streaming started. `error` is terminal, not a reconnect trigger. Clients **MUST** surface it as a
  failed stream with message, optional `code` and `body`. Empty data yields reference message
  `Stream error`; non-JSON text uses raw text; decode failure extracts fields from raw parsed JSON.
- **Errors before streaming starts.** `405`/`406` type violations, `413` body limit and `414` URL limit
  return JSON with HTTP status even for streams. Other argument parse/decode errors on streams,
  including GET query failures after URL limit/mode checks, become `200` SSE `error`. Same failures on
  non-streaming `query` return JSON `400`. Per-item encoding errors become `error` after already-emitted
  values.
- **Reconnection.** Standard SSE `id`/`retry`/`Last-Event-ID` semantics apply. A reconnecting client
  reissues to the same endpoint with same method/arguments (GET URL query or POST body, encoded once per
  request), keeps `Accept: text/event-stream`, and includes `Last-Event-ID` if received. Servers **MAY**
  resume, replay or ignore it; v1 mandates no server replay. Stopping consumption cancels the HTTP
  stream/iterator. No extra backpressure is prescribed.

## Server Processing Order

The reference server processes requests in order:

1. Decode URL path and determine endpoint type from schema/discovery `ApiEndpoint.type`.
2. Check type versus method/streaming `Accept`, returning `405`/`406` JSON error (encoded with `"web"`
   if active).
3. Read arguments. For POST, enforce `maxBodyBytes` (default in
   [Limits and Request Sizes](#limits-and-request-sizes)) against declared `Content-Length` and
   streamed bytes, returning `413` if exceeded; then parse JSON, apply codec decode and require array.
   For GET modes on read endpoints, check URL length (`414`), then `emptyOnly` empty-query or
   `urlEncoded` AQF parse/decode/array validation per the [URL encoding specification](url-encoding.md).
4. Argument failures: `413`/`414` always return JSON with status, even for streams. Others return SSE
   `200` `error` if streaming requested, else JSON `400`.
5. Execute. Stream returns `200` SSE; execution/validation/item-encoding errors become `error` events.
   Non-stream executes, serializes/encodes result and returns `200` JSON. Client-caused engine errors
   (invalid entry/argument validation) map to `400`; other execution/output validation/encoding errors
   map to `500`.

## Status Codes and Error Handling

| Status | Where | Cause and details |
| --- | --- | --- |
| `200` | discovery, result, SSE | Plain JSON discovery, JSON result, or `text/event-stream`. |
| `400` | endpoint/SSE | Malformed JSON body (`Invalid JSON body`, code `InvalidJson`); decoded args (POST/GET) not an array; client-caused validation. Reference POST array message: `Request body must be a JSON array of args`; GET query messages in URL spec, decode errors in codec spec. Payload `{ message, code? }`. |
| `400` | GET query only | Non-empty query in `emptyOnly` mode (wording in [GET Support](#get-support)); stream endpoints report SSE `200` `error` instead. |
| `405` | endpoint | Disallowed method; wording in [Error Wording and Check Order](#error-wording-and-check-order); reference adds no `Allow`. |
| `405` | discovery | Non-GET: plain JSON `{ "message": "TGP discovery endpoint only accepts GET requests" }` plus `Allow: GET`. |
| `406` | endpoint | Streaming `Accept` mismatch; wording in [Error Wording and Check Order](#error-wording-and-check-order). |
| `413` | endpoint | POST body exceeds `maxBodyBytes`: `Request body exceeds the maximum size of <N> bytes`, code `PayloadTooLarge`. Always JSON, even for streams. |
| `414` | GET read endpoint | URL exceeds limit: `Request URL exceeds the maximum length of <N>`, code `UriTooLong`. URL extension GET only, not core POST; always JSON even for streams. |
| `500` | endpoint/SSE | Resolver exception, invalid output or encoding/serialization failure; `code` included if present. |

V1 defines no dedicated `404` for unknown endpoint paths. The reference looks up the path and fails
inside its engine, mapping client-caused errors to `400` and others to `500`; deployment routers may
return their own `404`.

**Reference implementation:** client-tagged engine errors (`GraphClientErreur`, validation and invalid
entries) map to `400`; other execution/output/encoding errors map to `500`. `parseJsonText` treats
malformed JSON as `400`/`InvalidJson`. Non-2xx discovery responses surface via `fetchDiscovery` as
transport errors.

### Error Payloads and Client Error Handling

Error payloads follow `TErrorPayload` in
[`src/internal/transport-errors.ts`](../src/internal/transport-errors.ts): required human-readable
`message` string and optional string `code`. Include `code` only for a non-empty string code
(`CodecErreur.code`, or non-empty string `code` on an error object). Codec `tag`/`path` details appear
inside `message`. Error responses use `Content-Type: application/json`; after streaming starts, SSE
`error` carries the same payload.

Default `"json"` serializes `JSON.stringify(payload)`; if that fails, servers fall back to
`{"message":"Internal server error"}` preserving HTTP status. With `"web"`, use codec-aware encoding
with safe fallback ([codec error handling](codecs.md#6-errors-with-codecs)). Discovery errors use plain
JSON; endpoint error encoding applies to endpoint errors.

**Client handling of non-2xx responses:** base clients read response text and try `JSON.parse`. If
parsing fails, `body` is raw text, message falls back to `HTTP error! status: <status>`, and there is no
`code`. If parsed JSON is an object, extract non-empty string `message`/`code` and use parsed value as
`body`. Transport errors carry `message`, `status`, `statusText`, optional `code`, `body`, `Response`.
SSE `error` uses the same parse/extraction without HTTP `status`; empty payload yields `Stream error`.
With `"web"`, use codec-aware parsing with safe raw-JSON fallback
([codec error handling](codecs.md#6-errors-with-codecs)).

## Limits and Request Sizes

These are reference defaults, not fixed v1 wire constants. Implementations **MAY** configure different
limits and **SHOULD** document them; matching defaults maximizes interoperability. Server body limit is
`maxBodyBytes = 1 MiB` (`1,048,576` UTF-8 bytes), measured against declared `Content-Length` when present
and actual streamed bytes. Exceeding returns `413` `PayloadTooLarge` JSON; comparison is strict `>`.
For POST, the reference checks declared numeric `Content-Length` first, then streams and rejects as soon
as accumulated bytes exceed the limit; smaller declared length does not bypass the streaming check.
GET/AQF limits are in the [URL encoding specification](url-encoding.md); codec depth/node limits are in
the [codec specification](codecs.md).

## Builtins and Schema Values

A builtin appears in `ApiTree` as `ApiBuiltinType`: `{ kind: "builtin", name, params? }`. `params` is
optional positional generic-argument types (e.g. one positional `ref`); absent means none. Builtins
describe/validate schema values; wire encoding comes from selected codec, and endpoint type is declared
on `ApiEndpoint.type`. Builtins are embedded directly where referenced; `ApiTree.types` holds declared
interfaces/aliases.

### Standard Builtins

TGP v1 defines twelve standard builtin names: `Date`, `BigInt`, `URL`, `RegExp`, `Temporal.Instant`,
`Temporal.ZonedDateTime`, `Temporal.PlainDateTime`, `Temporal.PlainDate`, `Temporal.PlainTime`,
`Temporal.PlainYearMonth`, `Temporal.PlainMonthDay` and `Temporal.Duration`.

Under default `"json"`, these use ordinary JSON: `Date` usually becomes ISO string; `BigInt` is not
representable (`JSON.stringify` throws `TypeError`); `URL` usually becomes its href; `RegExp` often
`{}`; Temporal values are not preserved and may fail or lose runtime type. Runtime type is lost unless
serialization matches JSON.

In the reference implementation, standard builtins are validation-only: they validate runtime
instances; wire encoding uses selected codec (`"json"`/`"web"`) from runtime values. Runtime `undefined`
is not a schema builtin: ordinary JSON drops it from object properties, turns it into `null` in arrays
and cannot represent it at root. The [codec specification](codecs.md#7-builtin-wire-representation)
defines both wire representations.

### Custom Builtins and Representability

Schemas may add, override or remove builtins for validation in the reference implementation. Builtins
define schema vocabulary only; wire behavior still comes from selected codec. A custom builtin is a
schema leaf; clients may treat unknown names as valid transport leaves based on their own knowledge.

Values **MUST** be representable by the selected codec. Default `"json"` follows ordinary JSON:
non-JSON values can lose runtime type (class instance becomes plain object) and fail schema/type
expectations; `BigInt`/cycles can fail serialization
([codec default behavior](codecs.md#4-default-codec-json)). `"web"` supports only plain JSON and the
seven fixed tagged runtime types; unsupported values throw `CodecErreur`, surfaced as `500` or stream
error event ([web codec](codecs.md#5-optional-codec-web)). Wire vocabulary is `"json"` plain JSON or
`"web"` envelopes. Builtin names like `Point` identify schema vocabulary only; non-standard custom
wire types/tags are outside v1. Servers **MUST NOT** emit custom codec tags/names or promise
serialization for custom builtins. Servers remain authoritative for schema validation; the reference
validates arguments and, by default, resolved outputs.

## Versioning, Caching, and Exposure

V1 core fixes the minimal discovery document (`protocolVersion`, `api`), endpoint types, HTTP/SSE
framing and builtin vocabulary. Companions fix optional additions: codec names, web tags/errors,
`getSupport`, AQF tokens and GET encoding. Discovery advertises the graph plus optional
`codec`/`getSupport`; package versions and other metadata stay outside discovery. Clients **MUST**
accept unknown top-level fields; servers **MUST NOT** rely on extras outside implemented companions.

Discovery for a given API tree, protocol version and companion configuration is static within server
configuration and **MAY** be cached by servers. Servers **SHOULD** return the same valid v1 document
until API or companion configuration changes. Versioning is independent of discovery cache headers.

**Reference implementation:** the server generates the API tree once per engine and caches discovery
in memory per engine/codec identity. It emits no `Cache-Control`, `ETag` or `Last-Modified` headers.
The package client does not cache discovery or retain state: `getDiscovery` fetches fresh `GET`
discovery every call using `options.init`, without coalescing. Direct functions use only passed options
and never fetch/refetch discovery after responses/errors. The core defines no client cache, refresh API
or endpoint-triggered refetch.

Authentication, authorization, security, access control and discovery filtering are
implementation-defined and outside TGP v1. Discovery can reveal API structure (names, paths,
argument/result types, declarations, comments). A server **MAY** return a permission-filtered or
reduced partial graph if it remains a valid `ApiTree`; deployments decide how discovery/endpoints are
protected and whether comments are exposed.

## Security and Operational Notes

This section is non-normative. The reference client forwards caller `init.headers` (e.g. bearer
tokens/cookies) at the fetch layer. Configure body/URL limits consistently across proxies and handlers;
clients should bound requests and handle `413`/`414`. Discovery metadata is not a security control: do
not execute code or construct arbitrary targets from unverified discovery; use a trusted origin and
TLS. Servers should validate decoded arguments and resolved outputs; unknown builtins are an
implementation risk. Reference error payloads surface exception messages/codes verbatim and may include
data-dependent details: avoid stack traces or secrets while preserving `{ message, code? }`, and treat
received messages as untrusted text. Do not buffer SSE in proxies (reference sends no-cache, keep-alive
and `X-Accel-Buffering`). Handle SSE cancellation, timeouts and malformed event data as stream failures.
Errors after `200` are `error` events and cannot change status.

## Conformance

A conforming core implementation satisfies this document's normative requirements: fixed v1 endpoint
types, discovery shape/validation, transport, payload, error/streaming rules and closed codec names.
Companion implementations must also satisfy their conformance sections
([codec](codecs.md#8-codec-conformance), [URL encoding](url-encoding.md#7-url-encoding-conformance)).

## Appendix A. Reference implementation note

Reference details for GET/AQF and codecs are in the
[URL encoding appendix](url-encoding.md#appendix-a-url-encoding-reference-implementation-note)
and [codec appendix](codecs.md#appendix-a-codec-reference-implementation-note). Inline notes (API tree
extraction, 1 MiB body limit, in-memory discovery cache, header leniency, `GraphClientErreur` mapping)
describe current reference behavior and may change. TGP v1 defaults to `"json"`; optional `getSupport`
is a v1 feature.
