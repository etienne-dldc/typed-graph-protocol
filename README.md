# Typed Graph Protocol (TGP)

Typed Graph Protocol (TGP) is a small, explicit protocol for typed HTTP APIs.
An API is described as a **typed graph**: a tree of namespaces whose leaves are
endpoints with a declared kind, positional arguments and a result type. A server
can publish that graph as a discovery document, and clients can either use it or
call known endpoints directly.

TGP v1 has a compact core and two optional companions:

- **Core v1** defines the API tree, plain-JSON discovery, endpoint addressing,
  `query`/`mutation`/`stream` endpoints, unified JSON envelopes for `POST`
  requests and responses, SSE streaming, error payloads and schema builtins.
- The **codec extension** defines two codec names: `"json"` (the default plain
  JSON codec using only the unified envelope) and `"web"` (an optional strict
  tagged metadata envelope for values ordinary JSON cannot preserve).
- The **URL encoding extension** adds optional `getSupport` modes and URL query
  encoding for read endpoints (`query` and `stream`), with a `POST` fallback.
  Mutations remain `POST`-only.

**Status:** protocol version 1, early draft. The normative specifications are
[core](docs/specification.md), [codec](docs/web-codecs.md) and
[URL encoding](docs/get-url-encoding.md).

## Why TGP looks this way

- **Typed and self-describing.** One discovery URL exposes namespaces, endpoints,
  arguments, result types and named declarations.
- **A small, readable base.** Endpoint URLs are dot-separated paths, the
  endpoint type is declared explicitly, ordinary JSON travels over `POST`
  inside `{ "args": [...] }` / `{ "data": ... }` envelopes, and streams use
  SSE. Discovery is always plain JSON so a client can read it before it knows
  which endpoint codec is in use.
- **Optional preservation of rich values.** `"json"` is the default codec and
  uses ordinary JSON. Optional `"web"` preserves dates, bigints, URLs, regexps,
  special numbers, `undefined` and Temporal values through optional `meta`.
  No other codec names exist in v1.
- **Optional inspectable GET requests.** Short reads can put strict JSON
  arguments in AQF `args` and optional Web Codec `meta` query parameters,
  falling back to `POST` for other values or long URLs.

**Non-goals:** schema authoring or parsing, authentication/TLS, rate limiting,
custom codecs or tags, routing/CORS/caching policy, versioning beyond
`protocolVersion`, and streaming formats other than SSE.

## The core mental model

TGP consists of a few simple pieces:

- **API tree (`ApiTree`).** A JSON description of root namespaces, nested
  namespaces, endpoints, arguments, result types and named declarations. A
  node's path is built by walking `children` by `name` and collecting `name`
  values. Namespace and endpoint names must be non-empty and match
  `^[A-Za-z0-9_-~]+$` (ASCII letters, digits, `_`, `-`, `~`).
- **Discovery.** A plain JSON document served at `GET <apiBaseUrl>`. Its base
  shape is `{ protocolVersion: 1, api }`. A server may also advertise the
  optional companion fields `codec` and `getSupport`.
- **Endpoint.** An `ApiEndpoint` has `type` set to `"query"`, `"mutation"` or
  `"stream"`. `query` and `stream` are read endpoints; `mutation` is a write.
  `returns` describes the result value or each streamed item.
- **Transport.** Endpoint URLs are
  `<apiBaseUrl>/<segment>.<segment>...`. `POST` request bodies are always
  `{ "args": [...] }` (with optional `meta` used by the Web Codec; `"json"`
  never emits `meta` and ignores it if present); query/mutation responses are
  always `{ "data": ... }` (with optional `meta`), and each SSE `message`
  event's `data` is always `{ "data": ..., "meta"?: ... }`. Optional
  read `GET` calls encode arguments (and optional `meta`) in the URL query.
  Query and mutation requests must accept JSON. Stream requests require
  `Accept: text/event-stream` and return SSE.
- **Companions.** The selected codec handles endpoint arguments, results and
  stream items inside those envelopes; discovery and error payloads always
  remain plain JSON. `getSupport` can widen read endpoints to also accept
  `GET`; mutations never leave `POST`.

Discovery is optional for calls. If a client already knows the endpoint path,
call form, codec (`"json"` default or `"web"`) and `getSupport` mode (default
`"emptyOnly"`), it can call directly without fetching discovery.

## Quick discovery example

`GET https://api.example.com/api` returns `application/json`:

```json
{
  "protocolVersion": 1,
  "getSupport": "urlEncoded",
  "codec": "web",
  "api": {
    "entries": [
      {
        "kind": "namespace",
        "name": "Graph",
        "children": [
          {
            "kind": "endpoint",
            "type": "query",
            "name": "todos",
            "arguments": [
              {
                "name": "limit",
                "type": { "kind": "primitive", "type": "number" },
                "optional": true
              }
            ],
            "returns": { "kind": "primitive", "type": "string" }
          }
        ]
      }
    ],
    "types": []
  }
}
```

The only required core fields are `protocolVersion` and `api`. Both companion
fields are optional:

- Missing `codec` means the default `"json"` plain-JSON envelope behavior. Explicit
  `"codec": "json"` is valid and equivalent to omitting it.
- Missing `getSupport` means `"emptyOnly"`. Explicit `"getSupport": "never"` is
  also valid and makes reads `POST`-only.

With `getSupport` omitted (default `"emptyOnly"`) or set to `"urlEncoded"`, a
zero-argument read endpoint (`query` or `stream`) uses `GET <endpointUrl>` with
no query string. With explicit `"getSupport": "never"`, or with non-empty
arguments under `"emptyOnly"`, calls use `POST` with a unified request envelope:
body `{"args":[...]}` for both `"json"` and `"web"`, with optional `"meta"`
used only by `"web"` (`"json"` never emits `"meta"` and ignores it if present).
For `[10]`:

- `"json"` POST body: `{"args":[10]}`
- `"web"` POST body: `{"args":[10]}` (or e.g. `{"args":["x","123n"],"meta":{"1":"bigint"}}` for tagged values; `meta` is a direct root tag string or path-to-tag map)
- `urlEncoded` GET: `GET /api/Graph.todos?args=10`
- Web `urlEncoded` GET with tagged values:
  `GET /api/Graph.todos?args=...&meta=AQF(meta)`

Query and mutation responses use `{"data": ...}` (plus optional direct `meta`
tag string or path map for `"web"`; `"json"` ignores `meta` if present), and
each SSE `message` event uses the same data envelope. With
`getSupport: "emptyOnly"`, non-empty arguments still use `POST`. The same
GET rules apply to `stream` read endpoints. Query and mutation requests must
accept JSON; stream `GET` and `POST` requests require `Accept: text/event-stream`
and return SSE. See [URL encoding](docs/get-url-encoding.md) for the `getSupport`
field and query encoding.

## Plain HTTP example (base `"json"`, default getSupport `"emptyOnly"`)

A core-only server omits `codec` (default `"json"`) and `getSupport` (default
`"emptyOnly"`). `POST` remains accepted for every endpoint, and the raw
exchanges below use `POST` for all endpoints, including the zero-argument
`stream` read (which can also use `GET` under the default).

The API below is shown as self-contained TypeScript. JSDoc `@endpoint` tags
declare each endpoint kind, and each function maps its arguments directly to its
declared return or streamed item type. TGP itself does not require TypeScript or
prescribe a schema authoring language. This schema produces the discovery
`ApiTree` shown in the raw HTTP exchanges below:
`todos(limit?: number)` is a `query` returning `string[]`,
`rename(id: string, title: string)` is a `mutation` returning `boolean`, and
`events()` is a `stream` of `string` items.

```ts
export interface Graph {
  /** @endpoint query */
  todos: (limit?: number) => string[];
  /** @endpoint mutation */
  rename: (id: string, title: string) => boolean;
  /** @endpoint stream */
  events: () => string;
}
```

Here are raw exchanges:

```http
GET /api HTTP/1.1
Host: api.example.com
Accept: application/json

HTTP/1.1 200 OK
Content-Type: application/json

{
  "protocolVersion": 1,
  "api": {
    "entries": [
      {
        "kind": "namespace",
        "name": "Graph",
        "children": [
          {
            "kind": "endpoint",
            "type": "query",
            "name": "todos",
            "arguments": [
              {
                "name": "limit",
                "type": { "kind": "primitive", "type": "number" },
                "optional": true
              }
            ],
            "returns": {
              "kind": "array",
              "items": { "kind": "primitive", "type": "string" }
            }
          },
          {
            "kind": "endpoint",
            "type": "mutation",
            "name": "rename",
            "arguments": [
              { "name": "id", "type": { "kind": "primitive", "type": "string" } },
              { "name": "title", "type": { "kind": "primitive", "type": "string" } }
            ],
            "returns": { "kind": "primitive", "type": "boolean" }
          },
          {
            "kind": "endpoint",
            "type": "stream",
            "name": "events",
            "arguments": [],
            "returns": { "kind": "primitive", "type": "string" }
          }
        ]
      }
    ],
    "types": []
  }
}
```

```http
POST /api/Graph.todos HTTP/1.1
Host: api.example.com
Content-Type: application/json
Accept: application/json

{"args":[10]}

HTTP/1.1 200 OK
Content-Type: application/json

{"data":["Buy milk","Ship v1"]}
```

```http
POST /api/Graph.rename HTTP/1.1
Host: api.example.com
Content-Type: application/json
Accept: application/json

{"args":["todo-1","New title"]}

HTTP/1.1 200 OK
Content-Type: application/json

{"data":true}
```

```http
POST /api/Graph.events HTTP/1.1
Host: api.example.com
Content-Type: application/json
Accept: text/event-stream

{"args":[]}

HTTP/1.1 200 OK
Content-Type: text/event-stream

event: message
data: {"data":"created"}

event: message
data: {"data":"updated"}
```

## Documentation

- [Core specification](docs/specification.md): how discovery and the API tree
  work, endpoint types and transport, SSE, error payloads, builtins and naming.
  The normative TypeScript shapes live in
  [`src/discovery.ts`](src/discovery.ts).
- [Codec specification](docs/web-codecs.md): the closed `"json"` and `"web"`
  codec names, unified `args`/`data` envelopes, optional `meta` with fixed
  per-type tags (including separate tags for each Temporal type), and the
  public encode/decode helpers. The generic codec does not infer types from
  untagged strings; parsing stringified BigInt/Temporal values without metadata
  is a server-handler responsibility. Discovery and endpoint error payloads
  remain plain JSON.
- [URL encoding specification](docs/get-url-encoding.md): `getSupport` discovery
  modes for read endpoints, `args`/`meta` AQF query syntax, strict parameter
  parsing, strict JSON eligibility and `POST` fallback, and GET error behavior.
- [Changelog](CHANGELOG.md): notable changes to this package.

## NPM package

`typed-graph-protocol` is an ESM-only, zero-runtime-dependency, MIT TypeScript
package.

Public exports:

- `.` — complete public API.
- `./discovery` — discovery and API-tree types plus `TGP_PROTOCOL_VERSION`.
- `./client` — discovery, endpoint execution and the typed query builder.
- `./codec/web` — Web Codec helpers and types.
- `./url` — AQF and endpoint URL helpers.
- `./schema` — `serializeApiTree(api)`.

Client execution options include `codec` (`"json"` default or `"web"`),
`getSupport` (default `"emptyOnly"`), `temporal`, depth/node limits and `init`.
`getDiscovery` fetches fresh discovery; `execQuery`, `execMutation` and
`execStream` encode runtime arguments through the selected codec and decode
responses directly. `execQueryEncoded`, `execMutationEncoded` and
`execStreamEncoded` are parallel helpers for callers that already have encoded
`{ args, meta? }` wire values: they forward the supplied `args` and optional
direct `meta` without re-encoding and still decode responses/stream items with
the selected codec. Supplying `meta` requires `codec: "web"` because the
`"json"` codec never emits `meta`; callers must supply strict-JSON encoded
arguments and valid Web Codec metadata, as the server validates wire values.

```ts
import { execQuery, execQueryEncoded, getDiscovery } from "typed-graph-protocol/client";
import { webCodecEncodeArgs } from "typed-graph-protocol/codec/web";
import { stringifyGetQuery } from "typed-graph-protocol/url";

const baseUrl = "https://api.example.com/api";
const discovery = await getDiscovery(baseUrl);
const todos = await execQuery<Array<{ id: string; title: string }>>(
  baseUrl,
  ["Graph", "todos"],
  [10],
  { codec: "web", getSupport: "urlEncoded" },
);

const encodedTodos = await execQueryEncoded<Array<{ id: string; title: string }>>(
  baseUrl,
  ["Graph", "todos"],
  ["x", "123n"],
  { "1": "bigint" },
  { codec: "web", getSupport: "urlEncoded" },
);

const argsEnvelope = webCodecEncodeArgs([10]);
const query = stringifyGetQuery(argsEnvelope.args, argsEnvelope.meta);
```

### Serializing an API tree

`serializeApiTree(api)` converts an `ApiTree` into deterministic, self-contained
TypeScript source. Each exported entry interface carries an `@entry` JSDoc tag,
and each endpoint keeps its kind through an `@endpoint` JSDoc tag and maps
directly to its declared return or streamed item type.

```ts
import { serializeApiTree } from "typed-graph-protocol/schema";

const source = serializeApiTree(api);
// /** @entry */
// export interface Graph {
//   /** @endpoint query */
//   todos: (limit?: number) => string[];
// }
```

For local development, run `pnpm install` once, then `pnpm check`, `pnpm test`
and `pnpm run pack`.
