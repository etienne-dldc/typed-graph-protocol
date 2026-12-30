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
- **Codec extension:** optional discovery `codec: "web"` and the strict `web`
  codec for values plain JSON cannot preserve. Plain JSON is core base behavior,
  not a named codec.
- **URL encoding extension:** optional discovery `get` (`"never"`,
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
- **Optional codecs instead of ad-hoc types:** `web` preserves dates, bigints,
  URLs, regexps, special numbers, `undefined` and Temporal values; no named
  `"json"` codec exists.
- **Optional inspectable GET:** short reads (`query` or `stream` GET) may use
  AQF query text with a round-trip check and POST fallback.
- **Non-goals:** schema authoring/parsing/validation, authentication/TLS,
  rate limiting, custom codecs/tags, routing/CORS/caching/versioning beyond
  `protocolVersion`, and non-SSE streaming.

## High-level model

| Piece | Role |
| --- | --- |
| **API tree** (`ApiTree`) | JSON description of root namespaces, nested namespaces, endpoints, arguments, result types and named declarations. Node paths are derived by walking the tree and concatenating `name` values; clients traverse `children` by `name` to accumulate path segments. Namespace and endpoint names are non-empty and match `^[A-Za-z0-9_-~]+$` (ASCII letters, digits, `_`, `-`, `~`). |
| **Discovery** | Plain JSON `GET <apiBaseUrl>` returning `{ protocolVersion: 1, api }`. Core-only servers emit only those fields; companions optionally add `codec: "web"` and/or `get` (combined `{ protocolVersion, get, codec, api }`). |
| **Endpoint** | `ApiEndpoint` with `type: "query" | "mutation" | "stream"`; `query` and `stream` are reads, `mutation` is a write; `returns` is the result type or streamed item type. |
| **Transport** | `<apiBaseUrl>/<segment>.<segment>...`; query/mutation JSON, stream SSE; arguments are a positional JSON array sent in the `POST` body, or in the URL query for read `GET` requests; the endpoint path travels in the URL. |
| **Extensions** | Codec transforms endpoint arguments/results/stream items/errors; `get` modes widen read endpoints (`query` and `stream`) to `GET` as specified. Mutations stay `POST`. |

Discovery is optional for calls: a client can use known path/call form plus
configured codec (`"web"` or omitted plain JSON) and GET mode (default
`"never"`). The package client exposes discovery and direct calls separately:
`getDiscovery` fetches fresh discovery each call, while `execQuery`,
`execMutation` and `execStream` use only passed options and never fetch
discovery.

## Quick discovery example

`GET https://api.example.com/api` returns `application/json`:

```json
{
  "protocolVersion": 1,
  "get": "urlEncoded",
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

Core discovery is `{ protocolVersion, api }`; `get` and `codec` are optional
companions. Absent `codec` means plain-JSON base; absent `get` means `"never"`,
and explicit `"get": "never"` is valid. Calling `Graph.todos` with no arguments
sends `POST /api/Graph.todos` with body `[]` in base mode, or `{"json":[]}` with
`web`; with `get: "emptyOnly"` or `"urlEncoded"` a zero-argument read endpoint
(`query` or `stream`) may use `GET /api/Graph.todos` with no query string. For
`[10]`: base POST body `[10]`; web POST body `{"json":[10]}`; `urlEncoded` GET
`GET /api/Graph.todos?(json:(10))`. With `get: "emptyOnly"`, non-empty args use
POST. The same GET rules apply to `stream` read endpoints; stream GET and POST
requests both require `Accept: text/event-stream` and return SSE. See
[URL encoding §2](docs/url-encoding.md#2-discovery-field-get) and
[§3](docs/url-encoding.md#3-get-query-value-and-aqf).

## Documentation

- [Core specification](docs/specification.md): discovery/API tree rules with
  types in [`src/discovery.ts`](src/discovery.ts), transport, SSE,
  errors/limits, builtins and conformance.
- [Codec specification](docs/codecs.md): `web` codec rules with contract and
  types linked to source files, plain-JSON base, seven tags, errors and
  conformance.
- [URL encoding specification](docs/url-encoding.md): `get` modes for read
  endpoints (`query` and `stream`), AQF rules, client self-check/fallback and
  server limits.

## NPM package

`typed-graph-protocol` is an ESM-only, zero-runtime-dependency, MIT TypeScript
package built with vite-plus (`vp`). Public subpaths:

| Subpath | Exports |
| --- | --- |
| `.` | Complete public API re-exported from all subpaths, including `parseDiscovery` and `fetchDiscovery`. |
| `./discovery` | Discovery/API tree types (`TGPDiscovery`, `TGPCodecName`, `TGPGetMode`, etc.) and `TGP_PROTOCOL_VERSION` only. |
| `./client` | Direct functions `getDiscovery(baseUrl, options?)` (`TGPDiscoveryOptions`: `init?`), `execQuery(baseUrl, path, args?, options?)`, `execMutation(...)`, `execStream(...)` (`TGPExecOptions`: `codec?`, `getMode?`, `temporal?`, `maxDepth?`, `maxNodes?`, `init?`), plus `parseDiscovery(value)` and `fetchDiscovery(baseUrl, init?)`. Defaults: plain-JSON codec, `getMode: "never"`. Also exports `TGPDiscoveryOptions`, `TGPExecOptions`, `TransportError` and related types. |
| `./codec/web` | Standalone `webCodecEncode`, `webCodecDecode`, `TWebCodecOptions`, `CodecErreur` and related types. Plain JSON is base behavior, not a named codec. |
| `./url` | AQF/path helpers: `stringifyJsonURL`, `parseJsonURL`, endpoint path/URL helpers and limits. |

`getDiscovery` fetches fresh discovery each call using `options.init`; direct
`execQuery`/`execMutation`/`execStream` calls never fetch discovery, never use
discovery metadata to change codec or GET mode and never refetch after errors.
The discovery field is named `get`; the client option is named `getMode`.
`execQuery` and `execStream` use configured `getMode` for read endpoints
(default `"never"`, POST-only); `execMutation` always uses `POST`. Clients may
always choose `POST` instead of `GET`, and stream calls always require
`Accept: text/event-stream` and SSE.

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
  // Plain-JSON base mode.
}
if (document.get === undefined) {
  // Advertised discovery get defaults to "never".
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
These specs describe TGP v1 (modular core plus companions); `get` and its modes
are TGP v1 additions not advertised by the ts-api standard preset. Schema
parsing, resolver/context APIs, validation library integration and package
exports are outside these specs. Reference details are noted in the
[core appendix](docs/specification.md#appendix-a-reference-implementation-note),
[codec appendix](docs/codecs.md#appendix-a-codec-reference-implementation-note)
and [URL encoding appendix](docs/url-encoding.md#appendix-a-url-encoding-reference-implementation-note).
Non-standard ts-api custom codec/type APIs are not TGP v1 protocol extensions
or advertised through standard discovery.
