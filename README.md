# Typed Graph Protocol (TGP)

Typed Graph Protocol (TGP) is a small, explicit protocol for typed HTTP APIs.
An API is described as a **typed graph**: a tree of namespaces whose leaves are
endpoints with a declared kind, positional arguments and a result type. A server
can publish that graph as a discovery document, and clients can either use it or
call known endpoints directly.

TGP v1 has a compact core and two optional companions:

- **Core v1** defines the API tree, plain-JSON discovery, endpoint addressing,
  `query`/`mutation`/`stream` endpoints, plain-JSON `POST` transport, SSE
  streaming, error payloads and schema builtins.
- The **codec extension** defines two codec names: `"json"` (the default plain
  JSON behavior with no envelope) and `"web"` (an optional strict envelope for
  values ordinary JSON cannot preserve).
- The **URL encoding extension** adds optional `getSupport` modes and URL query
  encoding for read endpoints (`query` and `stream`), with a `POST` fallback.
  Mutations remain `POST`-only.

**Status:** protocol version 1, early draft. The normative specifications are
[core](docs/specification.md), [codec](docs/web-codecs.md) and
[URL encoding](docs/get-url-encoding.md). Requirements use RFC-style `MUST`,
`SHOULD` and `MAY`; anywhere the docs label something as reference behavior, it
describes the current reference implementation rather than a protocol
guarantee.

## Why TGP looks this way

- **Typed and self-describing.** One discovery URL exposes namespaces, endpoints,
  arguments, result types and named declarations.
- **A small, readable base.** Endpoint URLs are dot-separated paths, the
  endpoint type is declared explicitly, ordinary JSON travels over `POST`, and
  streams use SSE. Discovery is always plain JSON so a client can read it before
  it knows which endpoint codec is in use.
- **Optional preservation of rich values.** `"json"` is the default codec and
  uses ordinary JSON. Optional `"web"` preserves dates, bigints, URLs, regexps,
  special numbers, `undefined` and Temporal values. No other codec names exist
  in v1.
- **Optional inspectable GET requests.** Short reads can put strict JSON
  arguments in an AQF query string, falling back to `POST` for other values or
  long URLs.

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
  `<apiBaseUrl>/<segment>.<segment>...`. Arguments are a positional JSON array:
  in the `POST` body for base calls, or in the URL query for optional read `GET`
  calls. Query and mutation responses are JSON, so query and mutation requests
  must accept JSON; the package client sends `Accept: application/json` by
  default. Stream requests require `Accept: text/event-stream` and return SSE.
- **Companions.** A codec transforms endpoint arguments, results, and stream
  items; error payloads always remain plain JSON. `getSupport` can widen read
  endpoints to also accept `GET`; mutations never leave `POST`.

Discovery is optional for calls. If a client already knows the endpoint path,
call form, codec (`"json"` default or `"web"`) and GET mode (default `"emptyOnly"`),
it can call directly. The package client keeps these responsibilities separate:
`getDiscovery` fetches fresh discovery on every call, while `execQuery`,
`execMutation` and `execStream` use only the options passed to them and never
fetch discovery.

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

- Missing `codec` means the default `"json"` plain-JSON behavior. Explicit
  `"codec": "json"` is valid and equivalent to omitting it.
- Missing `getSupport` means `"emptyOnly"`. Explicit `"getSupport": "never"` is
  also valid and makes reads `POST`-only.

With `getSupport` omitted (default `"emptyOnly"`) or set to `"urlEncoded"`, a
zero-argument read endpoint (`query` or `stream`) uses `GET <endpointUrl>` with
no query string. With explicit `"getSupport": "never"`, or with non-empty
arguments under `"emptyOnly"`, calls use `POST`: body `[]` or the positional
argument array under `"json"`, or the corresponding `"web"` envelope (for
example `{"json":[]}` or `{"json":[10]}`). For `[10]`:

- `"json"` POST body: `[10]`
- `"web"` POST body: `{"json":[10]}`
- `urlEncoded` GET: `GET /api/Graph.todos?(json:(10))`

With `getSupport: "emptyOnly"`, non-empty arguments still use `POST`. The same
GET rules apply to `stream` read endpoints. Query and mutation requests must
accept JSON, and the package client sends `Accept: application/json` by default;
stream `GET` and `POST` requests require `Accept: text/event-stream` and return
SSE. See [URL encoding §2](docs/get-url-encoding.md#2-discovery-field-getsupport)
and [§3](docs/get-url-encoding.md#3-how-get-requests-work).

## Plain HTTP example (base `"json"`, default getSupport `"emptyOnly"`)

A core-only server omits `codec` (default `"json"`) and `getSupport` (default
`"emptyOnly"`). `POST` remains accepted for every endpoint, and the raw
exchanges below use `POST` for all endpoints, including the zero-argument
`stream` read (which can also use `GET` under the default).

The API below is shown as self-contained TypeScript. JSDoc `@endpoint` tags
declare each endpoint kind; the return type is `Promise<T>` for `query` and
`mutation`, and `AsyncIterable<T>` for `stream`. TGP itself does not require
TypeScript or prescribe a schema authoring language. This schema produces the
discovery `ApiTree` shown in the raw HTTP exchanges below:
`todos(limit?: number)` is a `query` returning `string[]`,
`rename(id: string, title: string)` is a `mutation` returning `boolean`, and
`events()` is a `stream` of `string` items.

```ts
export interface Graph {
  /** @endpoint query */
  todos: (limit?: number) => Promise<string[]>;
  /** @endpoint mutation */
  rename: (id: string, title: string) => Promise<boolean>;
  /** @endpoint stream */
  events: () => AsyncIterable<string>;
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

- [Core specification](docs/specification.md): how discovery and the API tree
  work, endpoint types and transport, SSE, errors and limits, builtins and
  conformance. The normative TypeScript shapes live in
  [`src/discovery.ts`](src/discovery.ts).
- [Codec specification](docs/web-codecs.md): the closed `"json"` (default plain
  JSON) and `"web"` codec names, the web envelope and its seven tags, and codec
  errors. Discovery and endpoint error payloads remain plain JSON. The public
  codec types live in the linked source files.
- [URL encoding specification](docs/get-url-encoding.md): `getSupport` discovery
  modes for read endpoints, AQF query syntax, strict JSON eligibility and
  `POST` fallback, and GET error behavior.

## NPM package

`typed-graph-protocol` is an ESM-only, zero-runtime-dependency, MIT TypeScript
package built with vite-plus (`vp`). Public subpaths:

- `.` re-exports the complete public API, including `parseDiscovery`,
  `fetchDiscovery`, `query`, `queryToObject` and the root-only
  `serializeApiTree(api)`.
- `./discovery` exports only discovery/API tree types such as `TGPDiscovery`,
  `TGPCodecName` and `TGPGetMode`, plus `TGP_PROTOCOL_VERSION`.
- `./client` exports `getDiscovery(baseUrl, options?)` (`TGPDiscoveryOptions`:
  `init?`), `execQuery(baseUrl, path, args?, options?)`, `execMutation(...)`,
  `execStream(...)`, `parseDiscovery(value)` and `fetchDiscovery(baseUrl, init?)`.
  Execution options are `TGPExecOptions`: `codec?`, `getMode?`, `temporal?`,
  `maxDepth?`, `maxNodes?` and `init?`. Defaults are `codec: "json"`,
  `getMode: "emptyOnly"`, `Accept: application/json` for query/mutation and
  `Accept: text/event-stream` for stream. It also exports the `query()` /
  `queryToObject()` builder helpers, types `TQuery`, `TQueryOf`,
  `TQueryRequest`, `TQueryDef`, `TVariables`, `TTypesBase`, the symbol
  constants `PATH`, `ARGS`, `RESULT`, plus `TGPDiscoveryOptions`,
  `TGPExecOptions`, `TransportError` and related types.
- `./codec/web` exports `webCodecEncode`, `webCodecDecode`,
  `TWebCodecOptions`, `CodecErreur` and related types. `"json"` is the default
  plain-JSON codec; `"web"` is optional.
- `./url` exports AQF/path helpers: `stringifyJsonURL`, `parseJsonURL`, endpoint
  path/URL helpers and limits.

`getDiscovery` fetches fresh discovery on each call using `options.init`. The
direct functions `execQuery`, `execMutation` and `execStream` never fetch
discovery, never use discovery metadata to change codec or GET mode, and never
refetch after an error.

The discovery field is named `getSupport`; the client option is named `getMode`.
`execQuery` and `execStream` use the configured `getMode` for read endpoints
(default `"emptyOnly"`: zero-argument reads use `GET` with no query string, and
non-empty arguments use `POST`; explicit `"never"` forces `POST`); `execMutation`
always uses `POST`. Direct calls
select the codec through `TGPExecOptions.codec` (`"json"` default or `"web"`;
explicit `"json"` is equivalent to omitting it) and never derive it from
discovery. The package client sends `Accept: application/json` by default for
query and mutation calls; stream calls always send `Accept: text/event-stream`
and expect SSE. Clients may always choose `POST` instead of `GET`.

`query<Types>()` builds path/argument request descriptors without network or
state. Property access appends path segments, calling records positional
arguments, and `queryToObject(q)` returns `{ path, args }`. The builder maps
each function's declared result type directly onto `TQuery` (for example
`TQuery<string[]>`, not `TQuery<Promise<string[]>>`). Reading a symbol property
from the builder proxy throws.

```ts
import { query, queryToObject } from "typed-graph-protocol/client";

interface Graph {
  todos: (limit?: number) => string[];
}

const api = query<{ Graph: Graph }>();
const request = queryToObject(api.Graph.todos(10));
// request.path === ["Graph", "todos"]; request.args === [10]
// api.Graph.todos(10) has phantom result type TQuery<string[]>
```

### Serializing an API tree

`serializeApiTree(api)` (exported only from the package root) converts an
`ApiTree` into deterministic, self-contained TypeScript source with no imports.
Query and mutation endpoints return `Promise<T>`, stream endpoints return
`AsyncIterable<T>`, and every endpoint carries a JSDoc `@endpoint query`,
`@endpoint mutation` or `@endpoint stream` tag so its kind is preserved.
Nested namespaces become object-typed properties, entry namespaces become
exported interfaces, and non-identifier property names are quoted. Entries are
authoritative: type declarations in `api.types` whose name matches an entry are
skipped. Comments are emitted as JSDoc with `*/` escaped; invalid identifiers
for entries, type declarations, type parameters or function parameters throw a
clear `Error` because quoting cannot help there. Empty trees serialize to an
empty string.

```ts
import { serializeApiTree, type ApiTree } from "typed-graph-protocol";

const api: ApiTree = {
  entries: [
    {
      kind: "namespace",
      name: "Graph",
      children: [
        {
          kind: "endpoint",
          type: "query",
          name: "todos",
          arguments: [
            {
              name: "limit",
              type: { kind: "primitive", type: "number" },
              optional: true,
            },
          ],
          returns: {
            kind: "array",
            items: { kind: "primitive", type: "string" },
          },
        },
      ],
    },
  ],
  types: [],
};

const source = serializeApiTree(api);
// export interface Graph {
//   /** @endpoint query */
//   todos: (limit?: number) => Promise<string[]>;
// }
```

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
  // Advertised discovery getSupport defaults to "emptyOnly".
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
with npm OIDC trusted publishing (requires a configured trusted publisher; it
has not yet been run from this repository).

## Relationship to the reference implementation

The protocol is shaped by a reference implementation of a typed HTTP API stack.
It covers web transport, the strict `"web"` codec, validation-only builtins and
AQF/URL behavior. `getSupport` and its modes are TGP v1 additions that the base
reference transport does not advertise. Schema parsing, resolver/context APIs,
validation-library integration and package exports remain outside these specs.

Reference details live in the [core appendix](docs/specification.md#appendix-a-reference-implementation-note),
[codec appendix](docs/web-codecs.md#appendix-a-codec-reference-implementation-note)
and [URL encoding appendix](docs/get-url-encoding.md#appendix-a-url-encoding-reference-implementation-note).
Non-standard reference codec/type APIs are not TGP v1 protocol extensions and
are not advertised through standard discovery.
