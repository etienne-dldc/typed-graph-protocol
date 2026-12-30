# Typed Graph Protocol (TGP)

Typed Graph Protocol (TGP) defines typed, discoverable HTTP APIs. An API is a
**typed graph**: a tree of namespaces whose leaves are endpoints with declared
type, arguments and result types. A server publishes the tree as a small
discovery document; clients can use it or call endpoints directly when they
know the path, endpoint type and encoding.

TGP v1 is a **core base protocol** plus two optional companions:

- **Core v1:** API tree and plain-JSON discovery, endpoint addressing/types,
  plain-JSON HTTP POST transport, SSE streaming, error payloads and builtins as
  schema vocabulary.
- **Codec extension:** closed codec names `"json"` (default plain-JSON behavior,
  no envelope transform) and `"web"` (optional strict envelope codec for values
  plain JSON cannot preserve); discovery `codec` is optional and absent means
  `"json"`.
- **URL encoding extension:** optional discovery `getSupport` (`"never"`,
  `"emptyOnly"` or `"urlEncoded"`, absent `"never"`) and optional AQF GET
  requests for read endpoints (`query` and `stream`) with POST fallback.

**Status:** protocol version 1 (early draft). Normative specifications:
[core](docs/specification.md), [codec](docs/codecs.md), [URL encoding](docs/url-encoding.md).
Requirements use RFC-style `MUST`/`SHOULD`/`MAY`; labelled reference details
describe current `@dldc/ts-api` behavior rather than guarantees.

## Design goals and non-goals

- **Typed and self-describing:** a single discovery URL exposes namespaces,
  endpoints, arguments, result types and named declarations.
- **Small explicit base:** readable dot-separated endpoint URLs; declared
  endpoint type; plain JSON over POST; SSE for streams; discovery always plain
  JSON before endpoint encoding is known.
- **Optional web codec instead of ad-hoc types:** `"json"` is the default
  plain-JSON codec; optional `"web"` preserves dates, bigints, URLs, regexps,
  special numbers, `undefined` and Temporal values. No other codec names exist
  in v1.
- **Optional inspectable GET:** short reads (`query` or `stream` GET) may use
  AQF query text with a round-trip check and POST fallback.
- **Non-goals:** schema authoring/parsing/validation, authentication/TLS,
  rate limiting, custom codecs/tags, routing/CORS/caching/versioning beyond
  `protocolVersion`, and non-SSE streaming.

## High-level model

| Piece | Role |
| --- | --- |
| **API tree** (`ApiTree`) | JSON description of root namespaces, nested namespaces, endpoints, arguments, result types and named declarations. Node paths are derived by walking the tree and concatenating `name` values; clients traverse `children` by `name` to accumulate path segments. Namespace and endpoint names are non-empty and match `^[A-Za-z0-9_-~]+$` (ASCII letters, digits, `_`, `-`, `~`). |
| **Discovery** | Plain JSON `GET <apiBaseUrl>` returning `{ protocolVersion: 1, api }`. Core-only servers emit only those fields; companions optionally add `codec` (`"json"` default/identity or `"web"`) and/or `getSupport` (combined `{ protocolVersion, getSupport, codec, api }`). |
| **Endpoint** | `ApiEndpoint` with `type: "query" | "mutation" | "stream"`; `query` and `stream` are reads, `mutation` is a write; `returns` is the result type or streamed item type. |
| **Transport** | `<apiBaseUrl>/<segment>.<segment>...`; query/mutation JSON (`Accept: application/json` default), stream SSE (`Accept: text/event-stream` required); arguments are a positional JSON array sent in the `POST` body, or in the URL query for read `GET` requests; the endpoint path travels in the URL. |
| **Extensions** | Codec transforms endpoint arguments/results/stream items/errors; `getSupport` modes widen read endpoints (`query` and `stream`) to `GET` as specified. Mutations stay `POST`. |

Discovery is optional for calls: a client can use known path/call form plus
configured codec (`"json"` default or `"web"`) and GET mode (default
`"never"`). The package client exposes discovery and direct calls separately:
`getDiscovery` fetches fresh discovery each call, while `execQuery`,
`execMutation` and `execStream` use only passed options and never fetch
discovery.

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

Core discovery is `{ protocolVersion, api }`; `getSupport` and `codec` are optional
companions. Absent `codec` means default `"json"` plain-JSON behavior, and
explicit `"codec": "json"` is valid and equivalent to omitting it; absent `getSupport`
means `"never"`, and explicit `"getSupport": "never"` is valid. Calling `Graph.todos` with no arguments
sends `POST /api/Graph.todos` with body `[]` in default `"json"` mode, or `{"json":[]}` with
`web`; with `getSupport: "emptyOnly"` or `"urlEncoded"` a zero-argument read
endpoint (`query` or `stream`) may use `GET /api/Graph.todos` with no query
string. For `[10]`: `"json"` POST body `[10]`; `"web"` POST body
`{"json":[10]}`; `urlEncoded` GET `GET /api/Graph.todos?(json:(10))`. With
`getSupport: "emptyOnly"`, non-empty args use POST. The same GET rules apply to `stream` read endpoints; query and mutation
calls default to `Accept: application/json` (callers may override compatibly),
while stream GET and POST requests require `Accept: text/event-stream` and
return SSE. See [URL encoding §2](docs/url-encoding.md#2-discovery-field-getsupport) and
[§3](docs/url-encoding.md#3-get-query-value-and-aqf).

## Plain HTTP example (base `"json"`, POST-only)

A core-only server omits `codec` (default `"json"`) and `getSupport` (default
`"never"`, POST-only). Raw exchanges:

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

[10]

HTTP/1.1 200 OK
Content-Type: application/json

["Buy milk","Ship v1"]
```

```http
POST /api/Graph.rename HTTP/1.1
Host: api.example.com
Content-Type: application/json
Accept: application/json

["todo-1","New title"]

HTTP/1.1 200 OK
Content-Type: application/json

true
```

```http
POST /api/Graph.events HTTP/1.1
Host: api.example.com
Content-Type: application/json
Accept: text/event-stream

[]

HTTP/1.1 200 OK
Content-Type: text/event-stream

event: message
data: "created"

event: message
data: "updated"
```

## Documentation

- [Core specification](docs/specification.md): discovery/API tree rules with
  types in [`src/discovery.ts`](src/discovery.ts), transport, SSE,
  errors/limits, builtins and conformance.
- [Codec specification](docs/codecs.md): closed `"json"` (default plain JSON)
  and `"web"` codec names with contract and types linked to source files,
  seven web tags, errors and conformance.
- [URL encoding specification](docs/url-encoding.md): `getSupport` modes for read
  endpoints (`query` and `stream`), AQF rules, client self-check/fallback and
  server limits.

## NPM package

`typed-graph-protocol` is an ESM-only, zero-runtime-dependency, MIT TypeScript
package built with vite-plus (`vp`). Public subpaths:

| Subpath | Exports |
| --- | --- |
| `.` | Complete public API re-exported from all subpaths, including `parseDiscovery` and `fetchDiscovery`. |
| `./discovery` | Discovery/API tree types (`TGPDiscovery`, `TGPCodecName`, `TGPGetMode`, etc.) and `TGP_PROTOCOL_VERSION` only. |
| `./client` | Direct functions `getDiscovery(baseUrl, options?)` (`TGPDiscoveryOptions`: `init?`), `execQuery(baseUrl, path, args?, options?)`, `execMutation(...)`, `execStream(...)` (`TGPExecOptions`: `codec?`, `getMode?`, `temporal?`, `maxDepth?`, `maxNodes?`, `init?`), plus `parseDiscovery(value)` and `fetchDiscovery(baseUrl, init?)`. Defaults: `codec: "json"`, `getMode: "never"`, `Accept: application/json` for query/mutation and `Accept: text/event-stream` for stream. Also exports `TGPDiscoveryOptions`, `TGPExecOptions`, `TransportError` and related types. |
| `./codec/web` | Standalone `webCodecEncode`, `webCodecDecode`, `TWebCodecOptions`, `CodecErreur` and related types. `"json"` is the default plain-JSON codec; `"web"` is optional. |
| `./url` | AQF/path helpers: `stringifyJsonURL`, `parseJsonURL`, endpoint path/URL helpers and limits. |

`getDiscovery` fetches fresh discovery each call using `options.init`; direct
`execQuery`/`execMutation`/`execStream` calls never fetch discovery, never use
discovery metadata to change codec or GET mode and never refetch after errors.
The discovery field is named `getSupport`; the client option is named `getMode`.
`execQuery` and `execStream` use configured `getMode` for read endpoints
(default `"never"`, POST-only); `execMutation` always uses `POST`. Direct calls
use `TGPExecOptions.codec` (`"json"` default or `"web"`; explicit `"json"` is
equivalent to omission) and never derive codec from discovery. Query and
mutation calls default to `Accept: application/json` (caller headers may
override compatibly); stream calls always require `Accept: text/event-stream`
and SSE. Clients may always choose `POST` instead of `GET`.

```ts
import type { TGPDiscovery } from "typed-graph-protocol";
import {
  execMutation,
  execQuery,
  execStream,
  getDiscovery,
  parseDiscovery,
} from "typed-graph-protocol/client";
import {
  webCodecDecode,
  webCodecEncode,
} from "typed-graph-protocol/codec/web";
import { parseJsonURL, stringifyJsonURL } from "typed-graph-protocol/url";

const baseUrl = "https://api.example.com/api";
const init: RequestInit = { headers: { Authorization: "Bearer token" } };

const discovery: TGPDiscovery = await getDiscovery(baseUrl, { init });
const document = parseDiscovery({ protocolVersion: 1, api: discovery.api });
if (document.codec === undefined) {
  // Absent codec defaults to "json" plain-JSON mode.
}
if (document.getSupport === undefined) {
  // Advertised discovery getSupport defaults to "never".
}

const todos = await execQuery<Array<{ id: string; title: string }>>(
  baseUrl,
  ["Graph", "todos"],
  [10],
  { codec: "web", getMode: "urlEncoded", init },
);
const renamed = await execMutation<{ ok: boolean }>(
  baseUrl,
  ["Graph", "rename"],
  ["todo-1", "New title"],
  { codec: "web", init },
);
const events = execStream<{ id: string }>(
  baseUrl,
  ["Graph", "events"],
  [],
  { codec: "web", getMode: "urlEncoded", init },
);
// for await (const event of events) { ... }

const wire = webCodecEncode(new Date("2024-01-01T00:00:00.000Z"));
const restored = webCodecDecode(wire) as Date;
const boundedWire = webCodecEncode(new Date("2024-01-01T00:00:00.000Z"), {
  maxDepth: 64,
});
const boundedRestored = webCodecDecode(boundedWire, { maxDepth: 64 }) as Date;

const encodedArgs = webCodecEncode([10]);
const query = stringifyJsonURL(encodedArgs);
if (query !== undefined) {
  const decodedArgs = webCodecDecode(parseJsonURL(query));
}
```

For local development run `pnpm install` once, then `pnpm check`, `pnpm test`
and `pnpm pack`. Publishing uses `.github/workflows/publish.yml` for `v*` tags
with npm OIDC trusted publishing (requires configured trusted publisher; not yet
run from this repository).

## Relationship to ts-api

The reference implementation is the **standard preset** of
[`@dldc/ts-api`](https://github.com/dldc-packages/ts-api), covering web
transport, strict `web` codec, validation-only builtins and AQF/URL behavior.
These specs describe TGP v1 (modular core plus companions); `getSupport` and its modes
are TGP v1 additions not advertised by the ts-api standard preset. Schema
parsing, resolver/context APIs, validation library integration and package
exports are outside these specs. Reference details are noted in the
[core appendix](docs/specification.md#appendix-a-reference-implementation-note),
[codec appendix](docs/codecs.md#appendix-a-codec-reference-implementation-note)
and [URL encoding appendix](docs/url-encoding.md#appendix-a-url-encoding-reference-implementation-note).
Non-standard ts-api custom codec/type APIs are not TGP v1 protocol extensions
or advertised through standard discovery.
