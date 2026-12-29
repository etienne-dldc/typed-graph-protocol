# Typed Graph Protocol (TGP)

Typed Graph Protocol (TGP) is a protocol for typed, discoverable HTTP APIs. An
API is described as a **typed graph**: a tree of namespaces whose leaves are
endpoints with declared argument and return types. A server publishes that tree
through a small discovery document, and clients use it to address endpoints,
choose the right HTTP behaviour and encode values on the wire.

TGP defines the shape of the API tree, the discovery document, endpoint
addressing, HTTP request/response rules, Server-Sent Events (SSE) streaming and
two standard codecs (`web` and `json`). Everything else — how an API is
authored, validated, routed or deployed — is left to implementations.

## Status

- **Protocol version:** 1 (early draft).
- **Documentation status:** initial protocol documentation set; wording may
  still change before a stable 1.0 publication.
- **Normative specification:** [docs/specification.md](docs/specification.md).

The specification marks requirements with RFC-style normative language
(`MUST`, `SHOULD`, `MAY`) and explicitly labels behaviour that is a
reference-implementation default rather than a protocol requirement.

## Design goals

- **Typed and self-describing:** the API's namespace/endpoint tree, arguments,
  return types and named type declarations are available to clients at runtime
  through a single discovery URL.
- **Typed, discoverable HTTP:** one API base URL serves discovery and all
  endpoints; endpoint paths are stable, readable dot-separated paths rather
  than generated operation IDs.
- **Small, explicit transport:** plain HTTP with JSON responses, GET or POST
  for queries, POST for mutations and SSE for streams. Endpoint kind is declared
  in the schema, not guessed from the request.
- **Codecs instead of ad-hoc wire types:** values are encoded by a named codec.
  The `web` codec preserves dates, bigints, URLs, regular expressions, special
  numbers, `undefined` and Temporal values; the `json` codec is identity JSON.
- **Discoverable before encoding:** discovery is always plain JSON and is
  independent of the endpoint codec, so a client can read it before it knows
  how to decode endpoint values.
- **Inspectable GET requests:** short query calls can be sent as a single AQF
  (JSONURL AQF mode) query string, with a client-side round-trip check and a
  POST fallback that reuses the already-encoded arguments.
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
  document within protocol version 1. Those are non-standard usage.
- Prescribing HTTP framework routing, CORS policy, caching infrastructure or
  API versioning policy beyond `protocolVersion`.
- Streaming protocols other than SSE over HTTP for v1.

## High-level model

TGP has five core pieces:

| Piece | Role |
| --- | --- |
| **API tree** (`ApiTree`) | A serializable description of the API: root namespaces, nested namespaces, endpoints, arguments, return types and named type declarations. |
| **Discovery document** | Plain JSON returned by `GET <apiBaseUrl>`: `{ protocolVersion, codec, api }`. It tells a client the protocol version, the endpoint codec and the API tree. |
| **Endpoint marker** | A schema-level builtin type on an endpoint's return type that declares its kind: `QueryResult<T>` → query, `MutationResult<T>` → mutation, `StreamResult<T>` → stream. |
| **HTTP transport** | Addresses endpoints as `<apiBaseUrl>/<segment>.<segment>...`, enforces endpoint kinds, carries arguments and results, and streams with SSE. |
| **Codec** | Transforms application values to/from JSON-compatible data. Protocol v1 standardizes exactly two names: `web` and `json`. |

### Request flow

```
API schema / graph
       │
       ▼
  ApiTree  ──served by──▶  GET <apiBaseUrl>  ──▶  discovery document (plain JSON)
                                                     │
                                                     ▼
                                         client reads protocolVersion, codec, api
                                                     │
                                                     ▼
                                     client locates endpoint + marker kind
                                                     │
                          ┌──────────────────────────┼──────────────────────────┐
                          ▼                          ▼                          ▼
                    query (GET/POST)          mutation (POST)            stream (POST + SSE)
                          │                          │                          │
                          └──────────────┬───────────┴──────────────────────────┘
                                         ▼
                             codec.encode(args) ──▶ HTTP request
                                         │
                                         ▼
                         server decode(args) → validate → run endpoint
                                         │
                                         ▼
                         codec.encode(result) ──▶ JSON response / SSE events
```

More precisely:

1. A server exposes an API tree at an API base URL.
2. A client sends `GET` to the base URL with no endpoint path. The server
   returns a plain JSON discovery document containing `protocolVersion: 1`, the
   endpoint codec (`"web"` or `"json"`) and the `api` tree.
3. The client validates the discovery document, selects the advertised codec
   and locates an endpoint node. The endpoint's direct return type marker fixes
   its kind (query, mutation or stream).
4. The client encodes the positional argument array once with the selected
   codec and sends it to the endpoint URL: a query first tries an AQF-encoded
   GET URL after a client-side round-trip check, otherwise falls back to POST;
   mutations and streams always use POST.
5. The server decodes the argument array with the same codec, executes the
   endpoint and encodes the result (or each streamed value) with that codec.
   Errors are returned as `{ message, code? }`, using the codec where possible
   and safe JSON fallback otherwise. Stream errors are delivered as an SSE
   `error` event.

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
              "kind": "builtin",
              "name": "QueryResult",
              "params": [
                {
                  "kind": "array",
                  "items": { "kind": "ref", "name": "Todo", "params": [] }
                }
              ]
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

The `QueryResult<Todo[]>` marker means `Graph.todos` is a query. With the `web`
codec and no arguments, the client calls:

```http
GET /api/Graph.todos
```

With arguments `[10]`, the `web` codec encodes the args array as
`{"json":[10]}`, and the GET URL encodes that value with AQF as
`(json:(10))`:

```http
GET /api/Graph.todos?(json:(10))
```

See [GET query encoding](docs/specification.md#7-get-query-encoding-aqf) for
details.

## Documentation map

- [Protocol specification (v1)](docs/specification.md)
  - [Conventions and terminology](docs/specification.md#1-conventions-and-terminology)
  - [Protocol overview](docs/specification.md#2-protocol-overview)
  - [Typed graph model](docs/specification.md#3-typed-graph-model)
  - [Endpoint markers and kinds](docs/specification.md#4-endpoint-markers-and-kinds)
  - [Discovery](docs/specification.md#5-discovery)
  - [Endpoint addressing and HTTP transport](docs/specification.md#6-endpoint-addressing-and-http-transport)
  - [GET query encoding (AQF)](docs/specification.md#7-get-query-encoding-aqf)
  - [Standard codecs](docs/specification.md#8-standard-codecs)
  - [Builtins and schema values](docs/specification.md#9-builtins-and-schema-values)
  - [Versioning and conformance](docs/specification.md#10-versioning-and-conformance)
  - [Open questions / next steps](docs/specification.md#11-open-questions--next-steps)
  - [Reference implementation note](docs/specification.md#appendix-a-reference-implementation-note)

## Relationship to ts-api

The current reference implementation is the **standard preset** of the
[`@dldc/ts-api`](https://github.com/dldc-packages/ts-api) package (`ts-api`),
which combines its web transport, strict `web` codec, `json` codec and
validation-only builtins. This documentation describes the protocol that
implementation currently speaks; it does not define ts-api's TypeScript schema
parser, resolver/context APIs, validation library integration or package
exports.

Where the reference implementation has a default or a lenient behaviour that is
not intended as a protocol guarantee, the specification calls it out as a
**reference-implementation default or detail**. In particular, ts-api exposes
non-standard custom codec/custom type extension APIs for direct transport use;
those are not TGP v1 protocol extensions and are not advertised through standard
discovery.
