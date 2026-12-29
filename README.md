# Typed Graph Protocol (TGP)

Typed Graph Protocol (TGP) is a protocol for typed, discoverable HTTP APIs. An
API is described as a **typed graph**: a tree of namespaces whose leaves are
endpoints with declared endpoint type, arguments and result types. A server
publishes that tree through a small discovery document, and clients may use it
to address endpoints, choose the right HTTP behaviour and encode values on the
wire. Discovery is optional for endpoint calls: a client that knows an
endpoint's path, type and encoding can call it directly.

TGP v1 is split into a **core base protocol** and two optional companion
specifications:

- **Core TGP v1** defines the shape of the API tree, core discovery, endpoint
  addressing, endpoint types, plain-JSON HTTP POST transport, Server-Sent Events
  (SSE) streaming, error payloads and builtins as schema vocabulary. It works
  with plain JSON values and POST-only requests, without any codec or
  URL-encoding extension.
- **Codec specification** optionally adds a discovery `codec` field (only
  `"web"` in v1) and the `web` codec for values that ordinary JSON cannot
  preserve. Plain JSON is the core base behavior, not a named codec.
- **URL encoding specification** optionally adds a discovery `get` mode field
  (`"never"`, `"emptyOnly"` or `"urlEncoded"`, absent meaning `"never"`) and
  permits GET calls for query endpoints accordingly, with POST fallback in
  `urlEncoded` mode.

Everything else — how an API is authored, validated, routed or deployed — is
left to implementations.

## Status

- **Protocol version:** 1 (early draft).
- **Documentation status:** initial protocol documentation set; wording may
  still change before a stable 1.0 publication.
- **Normative specifications:**
  - [Core protocol specification (v1)](docs/specification.md)
  - [Codec specification (v1)](docs/codecs.md)
  - [URL encoding specification (v1)](docs/url-encoding.md)

The specifications mark requirements with RFC-style normative language (`MUST`,
`SHOULD`, `MAY`) and explicitly label behaviour that is a reference-implementation
default rather than a protocol requirement.

## Design goals

- **Typed and self-describing:** the API's namespace/endpoint tree, arguments,
  result types and named type declarations are available to clients at runtime
  through a single discovery URL.
- **Typed, discoverable HTTP:** one API base URL serves discovery and all
  endpoints; endpoint paths are stable, readable dot-separated paths rather
  than generated operation IDs.
- **Small, explicit base transport:** the core uses plain HTTP with plain JSON
  values and POST requests for query, mutation and stream endpoints; streams use
  SSE. Endpoint type is declared on the endpoint, not guessed from the request.
- **Optional codec instead of ad-hoc wire types:** plain JSON is the core base
  behavior whenever no codec is active; v1 defines no named `"json"` codec.
  When plain JSON is not enough, the codec extension lets values be encoded by
  the `"web"` codec, which preserves dates, bigints, URLs, regular expressions,
  special numbers, `undefined` and Temporal values.
- **Discoverable before encoding:** discovery is always plain JSON independent
  of the endpoint codec, so a client can read it before it knows how to decode
  endpoint values. The core document is `{ protocolVersion, api }`; the codec
  extension optionally adds `codec: "web"` and the URL encoding extension
  optionally adds `get`.
- **Agent-friendly API surface:** Provide an API surface that is discoverable,
  human readable and easy to use by an agent.
- **Optional inspectable GET requests:** the URL encoding extension advertises a
  `get` mode. `emptyOnly` allows zero-argument GET calls with no query string;
  `urlEncoded` allows short query calls to be sent as a single AQF (JSONURL AQF
  mode) query string, with a client-side round-trip check and a POST fallback
  that reuses the already-encoded arguments. `never` (or absent `get`) keeps
  query endpoints POST-only.
- **Implementation independence:** the wire format is documented without
  depending on a particular schema parser, validation library, HTTP framework
  or programming language.

## Non-goals

- Defining how schemas are authored, parsed, validated or compiled.
- Replacing general-purpose schema or IDL tooling; TGP does not define a full
  validation language for arbitrary runtime values.
- Authentication, authorization, rate limiting, API key distribution or
  transport security (TLS). These are deployment concerns.
- Standardizing custom codecs, custom wire tags or extending the discovery
  document beyond the core and companion specifications within protocol
  version 1. Those are non-standard usage.
- Prescribing HTTP framework routing, CORS policy, caching infrastructure or
  API versioning policy beyond `protocolVersion`.
- Streaming protocols other than SSE over HTTP for v1.

## High-level model

TGP v1 has a core protocol and two optional companion extensions:

| Piece | Role |
| --- | --- |
| **API tree** (`ApiTree`) | A serializable description of the API: root namespaces, nested namespaces, endpoints, arguments, result types and named type declarations. |
| **Discovery document** | Plain JSON returned by `GET <apiBaseUrl>`. Core discovery is the minimal `{ protocolVersion, api }` and a core-only server emits only those two fields. The codec extension optionally adds `codec: "web"`; the URL encoding extension optionally adds `get` (`"never"`, `"emptyOnly"` or `"urlEncoded"`; absent means `"never"`, explicit `"never"` is allowed). Combined discovery may be `{ protocolVersion, get, codec, api }`. |
| **Endpoint type** | An `ApiEndpoint` field `type` (`"query"`, `"mutation"` or `"stream"`) declaring how the endpoint is called. `returns` is the plain declared result type, or the type of each streamed item for a stream endpoint. |
| **Core HTTP transport** | Addresses endpoints as `<apiBaseUrl>/<segment>.<segment>...`, enforces endpoint types, carries arguments and results as plain JSON over POST, and streams with SSE. |
| **Optional codec extension** | Adds the optional discovery `codec` field and transforms application values to/from JSON-compatible data. Protocol v1 standardizes only the `web` codec; plain JSON is the base protocol behavior when `codec` is absent. |
| **Optional URL encoding extension** | Adds the optional discovery `get` field (`"never"`, `"emptyOnly"` or `"urlEncoded"`) and defines GET semantics for query endpoints: `emptyOnly` allows zero-argument GET with no query string; `urlEncoded` allows AQF-encoded GET with encode-once self-check and POST fallback. Mutations and streams remain POST. |

Discovery is optional for endpoint calls. A client can call an endpoint directly
when it knows the endpoint's path, call type (`query`, `mutation` or `stream`),
encoding (a configured `"web"` codec or the plain-JSON base) and GET mode
(configured out of band, defaulting to `"never"`), without fetching or
validating discovery or the `ApiTree` schema. Clients may fetch discovery
separately to inspect endpoint metadata and the advertised `codec` and `get`
fields. The package client separates the two: `getDiscovery(baseUrl, options?)`
fetches fresh discovery, while `execQuery(baseUrl, path, args?, options?)`,
`execMutation(baseUrl, path, args?, options?)` and
`execStream(baseUrl, path, args?, options?)` are direct calls that use only the
passed `TGPExecOptions` and never fetch discovery.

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
        "path": ["Graph"],
        "children": [
          {
            "kind": "endpoint",
            "type": "query",
            "name": "todos",
            "path": ["Graph", "todos"],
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
            "name": "title",
            "type": { "kind": "primitive", "type": "string" },
            "optional": false
          }
        ]
      }
    ]
  }
}
```

This shows a combined v1 document exercising both optional companions: core
discovery is `{ protocolVersion, api }`, the URL encoding specification adds
`"get": "urlEncoded"`, and the codec specification adds `"codec": "web"`. A
core-only server emits only `protocolVersion` and `api`. When `codec` is absent,
clients use plain-JSON base behavior (plain JSON is not a named codec); when
`get` is absent, clients use `"never"` (POST-only query endpoints), and an
explicit `"get": "never"` is also valid. The endpoint has `"type": "query"`, so
the client calls `Graph.todos` as a query.

In the core plain-JSON base (discovery without `codec`), a call with no
arguments sends the plain JSON arguments array `[]`:

```http
POST /api/Graph.todos
Content-Type: application/json

[]
```

When the codec extension advertises `"codec": "web"` as shown above, the same
no-argument POST body is `webCodecEncode([])` = `{"json":[]}`. With the URL
encoding extension advertising `get: "emptyOnly"` or `get: "urlEncoded"`, a
zero-argument query can also use a GET request with no query string:

```http
GET /api/Graph.todos
```

With arguments `[10]`, core plain-JSON POST sends:

```http
POST /api/Graph.todos
Content-Type: application/json

[10]
```

Under the codec extension, the `web` codec encodes the args array as
`{"json":[10]}` for the POST body. Under the optional URL encoding extension
with `get: "urlEncoded"`, the GET URL encodes that value with AQF as
`(json:(10))`:

```http
GET /api/Graph.todos?(json:(10))
```

With `get: "emptyOnly"`, non-empty arguments always use POST; with `get:
"never"` or absent `get`, query endpoints are POST-only. See
[Discovery field: get](docs/url-encoding.md#2-discovery-field-get) and
[GET query value and AQF](docs/url-encoding.md#3-get-query-value-and-aqf) for
details.

## Documentation map

- [Core protocol specification (v1)](docs/specification.md)
  - [Conventions and terminology](docs/specification.md#1-conventions-and-terminology)
  - [Protocol overview](docs/specification.md#2-protocol-overview)
  - [Typed graph model](docs/specification.md#3-typed-graph-model)
  - [Endpoint types and transport rules](docs/specification.md#4-endpoint-types-and-transport-rules)
  - [Discovery](docs/specification.md#5-discovery)
  - [Endpoint addressing and HTTP transport](docs/specification.md#6-endpoint-addressing-and-http-transport)
  - [Builtins and schema values](docs/specification.md#7-builtins-and-schema-values)
  - [Versioning and conformance](docs/specification.md#8-versioning-and-conformance)
  - [Open questions / next steps](docs/specification.md#9-open-questions--next-steps)
  - [Reference implementation note](docs/specification.md#appendix-a-reference-implementation-note)
- [Codec specification (v1)](docs/codecs.md)
  - [Scope and conventions](docs/codecs.md#1-scope-and-conventions)
  - [Discovery and codec selection](docs/codecs.md#2-discovery-and-codec-selection)
  - [Codec model and application](docs/codecs.md#3-codec-model-and-application)
  - [Plain-JSON base behavior](docs/codecs.md#4-plain-json-base-behavior)
  - [Web strict codec](docs/codecs.md#5-web-strict-codec)
  - [Codec-aware errors](docs/codecs.md#6-codec-aware-errors)
  - [Builtin wire representation](docs/codecs.md#7-builtin-wire-representation)
  - [Codec conformance checklist](docs/codecs.md#8-codec-conformance-checklist)
  - [Open questions / next steps](docs/codecs.md#9-open-questions--next-steps)
  - [Reference implementation note](docs/codecs.md#appendix-a-codec-reference-implementation-note)
- [URL encoding specification (v1)](docs/url-encoding.md)
  - [Scope and relationship to core](docs/url-encoding.md#1-scope-and-relationship-to-core)
  - [Discovery field: get](docs/url-encoding.md#2-discovery-field-get)
  - [GET query value and AQF](docs/url-encoding.md#3-get-query-value-and-aqf)
  - [GET call rules and limits](docs/url-encoding.md#4-get-call-rules-and-limits)
  - [URL encoding conformance](docs/url-encoding.md#5-url-encoding-conformance)
  - [Open questions / next steps](docs/url-encoding.md#6-open-questions--next-steps)
  - [Reference implementation note](docs/url-encoding.md#appendix-a-url-encoding-reference-implementation-note)

## NPM package

The specification is accompanied by the `typed-graph-protocol` npm package: an
ESM-only, zero-runtime-dependency, MIT-licensed TypeScript package built from
this repository with vite-plus (`vp`). Its public subpath exports are:

| Subpath | Purpose |
| --- | --- |
| `.` | Re-exports the complete public API from all subpaths, including `parseDiscovery` and `fetchDiscovery`. |
| `./discovery` | Discovery document and API tree types (`TGPDiscovery`, `TGPCodecName`, `TGPGetMode`, `TGP_PROTOCOL_VERSION`). |
| `./client` | Direct client and discovery functions: `getDiscovery(baseUrl, options?)` with `TGPDiscoveryOptions` (`init?`), `execQuery(baseUrl, path, args?, options?)`, `execMutation(baseUrl, path, args?, options?)`, `execStream(baseUrl, path, args?, options?)` with `TGPExecOptions` (`codec?`, `getMode?`, `temporal?`, `maxDepth?`, `maxNodes?`, `init?`), plus `parseDiscovery(value)` and `fetchDiscovery(baseUrl, init?)`. Defaults: `codec` plain JSON, `getMode` `"never"`. Exports `TGPDiscoveryOptions`, `TGPExecOptions`, `TransportError` and related types. `getDiscovery` fetches fresh discovery on every call; `execQuery`, `execMutation` and `execStream` are direct endpoint functions that never fetch discovery. |
| `./codec/web` | The strict `web` codec standalone functions (`webCodecEncode`, `webCodecDecode`), `TWebCodecOptions`, `CodecErreur` and related types. Plain JSON is base behavior with no named codec. |
| `./url` | AQF helpers: `stringifyJsonURL`, `parseJsonURL`, endpoint path/URL helpers and limits. |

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
const init: RequestInit = {
  headers: { Authorization: "Bearer token" },
};

// getDiscovery(baseUrl, { init }) fetches fresh discovery every call; no cache.
const discovery: TGPDiscovery = await getDiscovery(baseUrl, { init });
const baseDocument = parseDiscovery({ protocolVersion: 1, api: discovery.api });
if (baseDocument.codec === undefined) {
  // Plain-JSON base mode; no codec extension is advertised.
}
if (baseDocument.get === undefined) {
  // Advertised discovery get field defaults to "never".
}

// execQuery(baseUrl, path, args, options), execMutation(...) and execStream(...)
// are direct endpoint calls. They use only the options passed to each call
// (codec, getMode, temporal, maxDepth, maxNodes, init) and never fetch discovery.
// execQuery and execMutation resolve to decoded results; execStream returns an
// AsyncIterable<T>. Omitting
// codec uses the plain-JSON base; getMode defaults to "never" (POST-only query
// endpoints). The discovery document field is named get; the client option is
// named getMode.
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
  { codec: "web", init },
);
// for await (const event of events) { ... }

// The web codec uses a JSON envelope with optional metadata. webCodecEncode
// and webCodecDecode accept optional TWebCodecOptions; omitting them uses
// the default limits.
const wire = webCodecEncode(new Date("2024-01-01T00:00:00.000Z"));
const restored = webCodecDecode(wire) as Date;
const configuredWire = webCodecEncode(new Date("2024-01-01T00:00:00.000Z"), {
  maxDepth: 64,
});
const configuredRestored = webCodecDecode(configuredWire, {
  maxDepth: 64,
}) as Date;

// AQF URL encoding for query arguments, with a round-trip through the codec.
const encodedArgs = webCodecEncode([10]);
const query = stringifyJsonURL(encodedArgs);
if (query !== undefined) {
  const decodedArgs = webCodecDecode(parseJsonURL(query));
}
```

`typed-graph-protocol/client` exports the direct client functions
`getDiscovery(baseUrl, options?)` with `TGPDiscoveryOptions` (`init?`),
`execQuery(baseUrl, path, args?, options?)`,
`execMutation(baseUrl, path, args?, options?)` and
`execStream(baseUrl, path, args?, options?)` with `TGPExecOptions` (`codec?`,
`getMode?`, `temporal?`, `maxDepth?`, `maxNodes?`, `init?`), plus the discovery
helpers `parseDiscovery(value)` and `fetchDiscovery(baseUrl, init?)` (also
re-exported from the package root). `getDiscovery` performs a fresh `GET`
discovery request on every call using `options.init` and does not cache or
coalesce requests. The `execQuery`, `execMutation` and `execStream` functions are
direct endpoint calls using only the passed options; `codec` defaults to plain
JSON and `getMode` defaults to `"never"`. They never fetch discovery, never use
discovery metadata to change codec or GET mode, and never refetch discovery
after endpoint errors. The discovery document field is `get`; the client
execution option is named `getMode`. Pass `{ getMode: "never" }` (the default) to keep query
endpoints on POST; `{ getMode: "urlEncoded" }` uses AQF GET with encode-once
round-trip self-check and POST fallback; in `"emptyOnly"` mode, zero-argument
queries use GET with no query string and non-empty arguments use POST. Clients
may always choose POST instead of GET.

For local development from a checkout, run `pnpm install` once, then
`pnpm check` (formatting, lint and type checks), `pnpm test` and `pnpm pack`.
Publishing is configured in `.github/workflows/publish.yml` for `v*` tags using
npm OIDC trusted publishing; it requires a trusted publisher to be configured
for this package on npm before the workflow can publish. Publishing has not been
run from this repository yet.

## Relationship to ts-api

The current reference implementation is the **standard preset** of the
[`@dldc/ts-api`](https://github.com/dldc-packages/ts-api) package (`ts-api`),
which provides the reference implementation for web transport, the strict
`web` codec, validation-only builtins and AQF/URL-encoding behavior. These
specifications describe TGP v1, including the modular core base (plain-JSON/
POST transport, optional discovery `codec` with only `"web"` and optional
discovery `get`, and protocol-level `ApiEndpoint.type`) plus the optional codec
and URL encoding extensions; plain JSON is the core base behavior, not a named
codec. The `get` discovery field and its modes are TGP v1 additions; the
`ts-api` standard preset reference does not advertise a `get` discovery field.
These specifications do not define ts-api's TypeScript schema parser,
resolver/context APIs, validation library integration or package exports. See
the reference notes in the
[core specification](docs/specification.md#appendix-a-reference-implementation-note),
[codec specification](docs/codecs.md#appendix-a-codec-reference-implementation-note)
and [URL encoding specification](docs/url-encoding.md#appendix-a-url-encoding-reference-implementation-note).

Where the reference implementation has a default or a lenient behaviour that is
not intended as a protocol guarantee, the specifications call it out as a
**reference-implementation default or detail**. In particular, ts-api exposes
non-standard custom codec/custom type extension APIs for direct transport use;
those are not TGP v1 protocol extensions and are not advertised through standard
discovery.
