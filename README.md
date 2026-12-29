# Typed Graph Protocol (TGP)

Typed Graph Protocol (TGP) is a protocol for typed, discoverable HTTP APIs. An
API is described as a **typed graph**: a tree of namespaces whose leaves are
endpoints with declared endpoint type, arguments and result types. A server
publishes that tree through a small discovery document, and clients use it to
address endpoints, choose the right HTTP behaviour and encode values on the
wire.

TGP v1 is split into a **core base protocol** and two optional companion
specifications:

- **Core TGP v1** defines the shape of the API tree, core discovery, endpoint
  addressing, endpoint types, plain-JSON HTTP POST transport, Server-Sent Events
  (SSE) streaming, error payloads and builtins as schema vocabulary. It works
  with plain JSON values and POST-only requests, without any codec or
  URL-encoding extension.
- **Codec specification** optionally adds a discovery `codec` field and the
  `web` and `json` codecs for values that ordinary JSON cannot preserve.
- **URL encoding specification** optionally permits AQF-encoded `GET` calls for
  query endpoints, with POST fallback.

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
- **Optional codecs instead of ad-hoc wire types:** when plain JSON is not
  enough, the codec extension lets values be encoded by a named codec. The `web`
  codec preserves dates, bigints, URLs, regular expressions, special numbers,
  `undefined` and Temporal values; the `json` codec is identity JSON.
- **Discoverable before encoding:** discovery is always plain JSON independent
  of the endpoint codec, so a client can read it before it knows how to decode
  endpoint values. The core document is `{ protocolVersion, api }`; the codec
  extension optionally adds `codec`.
- **Optional inspectable GET requests:** the URL encoding extension allows short
  query calls to be sent as a single AQF (JSONURL AQF mode) query string, with a
  client-side round-trip check and a POST fallback that reuses the
  already-encoded arguments.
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
| **Discovery document** | Plain JSON returned by `GET <apiBaseUrl>`. Core discovery is `{ protocolVersion, api }`; the codec extension optionally adds `codec`, giving `{ protocolVersion, codec, api }`. Core discovery never requires `codec`. |
| **Endpoint type** | An `ApiEndpoint` field `type` (`"query"`, `"mutation"` or `"stream"`) declaring how the endpoint is called. `returns` is the plain declared result type, or the type of each streamed item for a stream endpoint. |
| **Core HTTP transport** | Addresses endpoints as `<apiBaseUrl>/<segment>.<segment>...`, enforces endpoint types, carries arguments and results as plain JSON over POST, and streams with SSE. |
| **Optional codec extension** | Adds the discovery `codec` field and transforms application values to/from JSON-compatible data. Protocol v1 standardizes exactly two names: `web` and `json`. |
| **Optional URL encoding extension** | Permits AQF-encoded `GET` calls for query endpoints, with encode-once self-check and POST fallback. Mutations and streams remain POST. |

### Request flow

```
API schema / graph
       │
       ▼
  ApiTree  ──served by──▶  GET <apiBaseUrl>  ──▶  discovery document (plain JSON:
                                                   protocolVersion, api [+ optional codec])
                                                     │
                                                     ▼
                                         client reads protocolVersion, api
                                         (+ codec when advertised)
                                                     │
                                                     ▼
                                     client locates endpoint + endpoint type
                                                     │
                           ┌──────────────────────────┼──────────────────────────┐
                           ▼                          ▼                          ▼
                  query (POST base;          mutation (POST)            stream (POST + SSE)
                  optional GET via
                  URL encoding)
                           │                          │                          │
                           └──────────────┬───────────┴──────────────────────────┘
                                          ▼
                          encode args (plain JSON in base;
                          codec.encode(args) if advertised) ──▶ HTTP request
                                          │
                                          ▼
                         server decode(args) → validate → run endpoint
                                          │
                                          ▼
                         serialize/encode result (plain JSON in base;
                         codec.encode(...) if advertised) ──▶ JSON response / SSE events
```

More precisely:

1. A server exposes an API tree at an API base URL.
2. A client sends `GET` to the base URL with no endpoint path. The server
   returns a plain JSON discovery document containing `protocolVersion: 1` and
   the `api` tree. If the codec extension is used, the document also contains
   `codec` (`"web"` or `"json"`); without it, the plain-JSON base applies.
3. The client validates the discovery document, selects the advertised codec
   when present (otherwise uses plain-JSON base), and locates an endpoint node.
   The endpoint's `type` field declares its endpoint type (`query`, `mutation`
   or `stream`).
4. The client encodes the positional argument array once — as plain JSON in the
   base, or with the selected codec when advertised. In the core base, query,
   mutation and stream calls all use `POST` (stream requires
   `Accept: text/event-stream`). Under the optional URL encoding extension, a
   query first tries an AQF-encoded GET URL after a client-side round-trip
   check, otherwise falls back to POST; mutations and streams always use POST.
5. The server parses/decodes the argument array with the same active encoding
   (plain JSON or advertised codec), executes the endpoint and serializes/encodes
   the result (or each streamed value) accordingly. Errors are returned as
   `{ message, code? }`, using plain JSON in base mode or codec-aware encoding
   with safe JSON fallback when a codec is advertised. Stream errors are
   delivered as an SSE `error` event.

## Quick discovery example

`GET https://api.example.com/api` returns `application/json`:

```json
{
  "protocolVersion": 1,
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

This shows a full codec-enabled v1 document: core discovery is
`{ protocolVersion, api }`, and the optional codec specification adds
`"codec": "web"`. When `codec` is absent, clients use plain-JSON base
behaviour. The endpoint has `"type": "query"`, so the client calls `Graph.todos`
as a query.

In the core plain-JSON base (discovery without `codec`), a call with no
arguments sends the plain JSON arguments array `[]`:

```http
POST /api/Graph.todos
Content-Type: application/json

[]
```

When the codec extension advertises `"codec": "web"` as shown above, the same
no-argument POST body is `codec.encode([])` = `{"json":[]}`. Under the optional
URL encoding extension, the call can also use a GET request with no arguments
(an empty query string means `[]`):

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
`{"json":[10]}` for the POST body. Under the optional URL encoding extension,
the GET URL encodes that value with AQF as `(json:(10))`:

```http
GET /api/Graph.todos?(json:(10))
```

See [GET query value and AQF](docs/url-encoding.md#2-get-query-value-and-aqf)
for details.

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
  - [JSON identity codec](docs/codecs.md#4-json-identity-codec)
  - [Web strict codec](docs/codecs.md#5-web-strict-codec)
  - [Codec-aware errors](docs/codecs.md#6-codec-aware-errors)
  - [Builtin wire representation](docs/codecs.md#7-builtin-wire-representation)
  - [Codec conformance checklist](docs/codecs.md#8-codec-conformance-checklist)
  - [Open questions / next steps](docs/codecs.md#9-open-questions--next-steps)
  - [Reference implementation note](docs/codecs.md#appendix-a-codec-reference-implementation-note)
- [URL encoding specification (v1)](docs/url-encoding.md)
  - [Scope and relationship to core](docs/url-encoding.md#1-scope-and-relationship-to-core)
  - [GET query value and AQF](docs/url-encoding.md#2-get-query-value-and-aqf)
  - [GET call rules and limits](docs/url-encoding.md#3-get-call-rules-and-limits)
  - [URL encoding conformance](docs/url-encoding.md#4-url-encoding-conformance)
  - [Open questions / next steps](docs/url-encoding.md#5-open-questions--next-steps)
  - [Reference implementation note](docs/url-encoding.md#appendix-a-url-encoding-reference-implementation-note)

## NPM package

The specification is accompanied by the `typed-graph-protocol` npm package: an
ESM-only, zero-runtime-dependency, MIT-licensed TypeScript package built from
this repository with vite-plus (`vp`). Its public subpath exports are:

| Subpath | Purpose |
| --- | --- |
| `.` | Re-exports the complete public API from all subpaths. |
| `./discovery` | Discovery document and API tree types, `parseDiscovery` and `fetchDiscovery`. |
| `./client` | `createStandardClient` for generic query, mutation and stream calls, plus `TransportError` and client option types. |
| `./codec/web` | The strict `web` codec (`webCodec`, `createWebCodec`, `CodecErreur` and related types). |
| `./codec/json` | The identity `json` codec (`jsonCodec`). |
| `./url` | AQF helpers: `stringifyJsonURL`, `parseJsonURL`, endpoint path/URL helpers and limits. |

```ts
import type { TStandardDiscovery } from "typed-graph-protocol";
import { createStandardClient } from "typed-graph-protocol/client";
import { parseDiscovery } from "typed-graph-protocol/discovery";
import { webCodec } from "typed-graph-protocol/codec/web";
import { jsonCodec } from "typed-graph-protocol/codec/json";
import { parseJsonURL, stringifyJsonURL } from "typed-graph-protocol/url";

// Generic client: discovery is fetched lazily. When discovery has no codec
// field, the client uses the plain-JSON base (the json identity codec).
const client = createStandardClient("https://api.example.com/api");
const discovery: TStandardDiscovery = await client.getDiscovery();
const baseDocument = parseDiscovery({ protocolVersion: 1, api: discovery.api });
if (baseDocument.codec === undefined) {
  // Plain-JSON base mode; no codec extension is advertised.
}

// Query and mutation calls resolve to decoded results; client.stream returns
// an AsyncIterable<T> for stream endpoints.
const todos = await client.exec<Array<{ id: string; title: string }>>(
  ["Graph", "todos"],
  [10],
);

// The web codec uses a JSON envelope with optional metadata; json is identity.
const wire = webCodec.encode(new Date("2024-01-01T00:00:00.000Z"));
const restored = webCodec.decode(wire) as Date;
const identity = jsonCodec.decode(jsonCodec.encode({ ok: true }));

// AQF URL encoding for query arguments, with a round-trip through the codec.
const encodedArgs = webCodec.encode([10]);
const query = stringifyJsonURL(encodedArgs);
if (query !== undefined) {
  const decodedArgs = webCodec.decode(parseJsonURL(query));
}
```

Pass `{ urlEncoding: false }` — for example
`createStandardClient(baseUrl, { urlEncoding: false })` — to force query endpoints
to POST directly for the plain-JSON core base; the default keeps AQF GET with
round-trip self-check and POST fallback.

For local development from a checkout, run `pnpm install` once, then
`pnpm check` (formatting, lint and type checks), `pnpm test` and `pnpm pack`.
Publishing is configured in `.github/workflows/publish.yml` for `v*` tags using
npm OIDC trusted publishing; it requires a trusted publisher to be configured
for this package on npm before the workflow can publish. Publishing has not been
run from this repository yet.

## Relationship to ts-api

The current reference implementation is the **standard preset** of the
[`@dldc/ts-api`](https://github.com/dldc-packages/ts-api) package (`ts-api`),
which combines its web transport, strict `web` codec, `json` codec,
validation-only builtins and AQF/URL-encoding behavior. `ts-api` is the
reference implementation for those behaviors. The draft's modular core base —
plain JSON/POST transport, optional discovery `codec`, and protocol-level
`ApiEndpoint.type` — is the target TGP v1 protocol shape, not yet current
behavior: current `ts-api` still always advertises and requires `codec` and uses
its implementation-specific schema model for endpoint operation behavior. These
specifications do not define ts-api's TypeScript schema parser, resolver/context
APIs, validation library integration or package exports. See the reference
notes in the [core specification](docs/specification.md#appendix-a-reference-implementation-note),
[codec specification](docs/codecs.md#appendix-a-codec-reference-implementation-note)
and [URL encoding specification](docs/url-encoding.md#appendix-a-url-encoding-reference-implementation-note).

Where the reference implementation has a default or a lenient behaviour that is
not intended as a protocol guarantee, the specifications call it out as a
**reference-implementation default or detail**. In particular, ts-api exposes
non-standard custom codec/custom type extension APIs for direct transport use;
those are not TGP v1 protocol extensions and are not advertised through standard
discovery.
