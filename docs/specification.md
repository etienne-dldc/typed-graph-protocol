# Typed Graph Protocol (TGP) Specification

Typed Graph Protocol (TGP) is a specification for RPC-like over HTTP communication with a focus on typed graph structures.

## Overview

A TGP endpoint is defined by a base URL. It exposes a discovery mechanism (GET on base URL) that allows clients to understand the different endpoints available within the graph (organized as namespaces).
Then requests can be made to specific endpoints in the graph using their identifiers, with the server responding according to the types and relationships defined in the discovery mechanism.

Although the protocol is independent of TypeScript, it is designed around typed structures, making TypeScript types and interfaces a natural way to represent its graph and endpoints throughout this document.

Here is a small example of TGP, assuming the schema defines a `todos` namespace with a `list` endpoint.

```ts
interface Todo {
  id: string;
  title: string;
  completed: boolean;
}

interface Graph {
  list: (page: number) => Todo[]
}
```

This schema will return the following discovery response (here we assume the base url is `/api`):

```http
GET /api HTTP/1.1
Host: example.com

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
            "name": "list",
            "arguments": [
              {
                "name": "page",
                "type": { "kind": "primitive", "type": "number" },
                "optional": false
              }
            ],
            "returns": {
              "kind": "array",
              "items": { "kind": "ref", "name": "Todo" }
            }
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
          },
          {
            "name": "title",
            "type": { "kind": "primitive", "type": "string" },
            "optional": false
          },
          {
            "name": "completed",
            "type": { "kind": "primitive", "type": "boolean" },
            "optional": false
          }
        ]
      }
    ]
  }
}
```

Then a client can make a request to the `list` endpoint within the `Graph` namespace, providing the required `page` argument.

```http
POST /api/Graph.list HTTP/1.1
Content-Type: application/json

{"args":[1]}

HTTP/1.1 200 OK
Content-Type: application/json

{
  "data": [
    {
      "id": "1",
      "title": "Buy milk",
      "completed": false
    }
  ]
}
```

## Core and extensions

In the core specification (this document) the following are defined:
- Endpoints have a `type` that can be either `query`, `mutation` or `stream`
- Endpoint requests use the following HTTP verb:
  - `query` and `stream`: GET or POST when no arguments are sent, POST when arguments are provided
  - `mutation`: POST only
- Data is exchanged in JSON format so the schema must only contain JSON-compatible types
- Endpoint arguments are sent in the `POST` body with `Content-Type: application/json` as an arguments envelope whose required `args` field is the positional JSON array: `{ args: [...] }`. The Web Codec may add an optional `meta` field; the `"json"` codec never emits `meta` and ignores it if present without validating its contents.
- Successful query and mutation responses return `200` with `Content-Type: application/json` and a data envelope body `{ data: <value> }`. The Web Codec may add an optional `meta` field; the `"json"` codec never emits `meta` and ignores it if present without validating its contents.
- Stream responses are Server-Sent Events (SSE). Each streamed item is carried in a `message` event whose `data` field is a data envelope `{ data: <item> }` (with optional `meta` for the Web Codec; the `"json"` codec ignores `meta` if present).
- Query and mutation requests must send an `Accept` header that accepts `application/json`; stream requests must send `Accept: text/event-stream`.
- Envelope structural fields are strict: request/response/data envelopes contain only their required `args` or `data` field plus optional `meta`. For the Web Codec, `meta` (when present) is the direct metadata value: a root tag string or a path-to-tag map with known tags and valid paths. The `"json"` codec ignores `meta` content without validation.
- Error responses and SSE `error` events use `Content-Type: application/json` or SSE data with a plain JSON body `{ message, code? }`, regardless of the selected codec; `message` is a required string and `code` is an optional non-empty string. Discovery is also always plain JSON and is never wrapped in an envelope.

On top of the core specification, two extensions are available:
- [Web Codec](./web-codecs.md): Extends data that can be used by providing additional encoding and decoding capabilities for standard web data types such as `Date`, `URL`, and `Temporal`, `undefined`...
- [GET URL Encoding](./get-url-encoding.md): Provides a way to encode query parameters for GET requests in the URL, allowing arguments to be sent via the URL instead of the request body (for `query` and `stream` endpoints).

## Discovery

The discovery endpoint is provided as a GET request on the base URL of the API.
This request returns the discovery information for the API, always in JSON (even when using the Web Codec extension), with the following shape:

```ts
interface Discovery {
  protocolVersion: 1;
  api: ApiTree; // The API tree describing namespaces and endpoints
  codec?: "json" | "web";
  getSupport?: "never" | "emptyOnly" | "urlEncoded";
}
```

Discovery and API tree shapes are defined normatively in
[`src/discovery.ts`](../src/discovery.ts). That file is the single source of truth for `TGP_PROTOCOL_VERSION`, `TGPCodecName`, `TGPGetMode`, all `Api*`
types, `DiscoveryV1` and `TGPDiscovery`.

Discovery is optional for endpoint calls: a client that already knows the endpoint path and how to call it can call the endpoint directly without fetching discovery. The client also exposes `execQueryEncoded`, `execMutationEncoded`, and `execStreamEncoded` for callers supplying already-encoded `args` and optional direct `meta` wire values; these forward the encoded inputs without re-encoding while still decoding results with the selected codec. Supplying `meta` requires the `"web"` codec.

### Protocol Version

The `protocolVersion` field indicates the version of the Typed Graph Protocol that the API adheres to. Clients should check this value to ensure compatibility with the API. Currently, the only supported version is `1`.

`protocolVersion` must be the JSON number `1`; a discovery document with a missing, non-number, or other `protocolVersion` is invalid.

### API Tree

The `api` field contains the API tree, which describes the namespaces and endpoints available in the API. This tree allows clients to discover the structure of the API, including the names of namespaces, the endpoints within each namespace, and the types of arguments and return values for each endpoint.

Namespaces contain child nodes in `children`. An endpoint path is derived by walking from the root namespace to the endpoint and collecting each `name`; for example, `Graph → users → byId` gives `["Graph", "users", "byId"]`. Clients must find nodes by traversing `children` by `name`, not by relying on array order.

See [`src/discovery.ts`](../src/discovery.ts) for the full definition of the API tree and related types.

### Codec

The `codec` field indicates the use of the [Web Codec](./web-codecs.md) extension for encoding and decoding data. If this field is omitted, it defaults to `"json"`. Both codecs use the unified `args`/`data` envelopes described above. With `"json"`, payload values are ordinary JSON, `meta` is never emitted, and any `meta` field present is ignored. With `"web"`, the API may add `meta` to preserve additional web-compatible data types such as `Date`, `URL`, `Temporal`, and `undefined`, using fixed per-type tags directly in `meta` (a root tag string or path-to-tag map) and a string payload for `BigInt` and each `Temporal` type. Metadata paths are relative to the envelope's `args` or `data` value. The generic Web Codec decoder leaves untagged strings unchanged; a server handler that knows the expected field type may parse stringified `BigInt`/`Temporal` input itself, including without `meta`. See [Web Codec](./web-codecs.md) for more details.

### GET Support

The `getSupport` field indicates the support for the [GET URL Encoding](./get-url-encoding.md) extension. It can have the following values:
- `"never"`: The API does not support GET requests (except for discovery). All endpoints must be accessed using POST.
- `"emptyOnly"`: The API supports GET requests only when no arguments are provided, this is the default value if the field is omitted.
- `"urlEncoded"`: The API supports GET requests with arguments encoded in the URL using the [GET URL Encoding](./get-url-encoding.md) extension.

See [GET URL Encoding](./get-url-encoding.md) for more details.

## Builtins

Builtins are types defined outside the schema and are not listed in `ApiTree.types`. They are considered opaque and act as an escape hatch; their definitions are not discoverable.

Builtins are independent of the codec. To be transmitted, a builtin value must be encodable by the active codec: it must be JSON-compatible with `"json"`, or plain JSON or a supported Web Codec value with `"web"`. Web Codec adds wire encodings for certain runtime values, such as `Date`, `URL`, and `Temporal`; it does not define builtin types.

## Endpoint types

TGP supports 3 types of endpoints:
- **Query endpoints**: Endpoints that retrieve data without causing side effects.
- **Mutation endpoints**: Endpoints that modify data and may cause side effects.
- **Stream endpoints**: Endpoints that stream real-time updates to clients.

> [!NOTE]
> There is no good way to express endpoint types in TypeScript notation. In this documentation we will use JSDoc-style annotations to indicate the types of endpoints.

```ts
interface Graph {
  /** @endpoint query */
  randomNumber: (max: number) => number
}
```

The main purpose of endpoint type is to instruct clients on how to interact with the API.

- **Query endpoints** can be called using GET or POST.
- **Mutation endpoints** must be called using POST.
- **Stream endpoints** must be called using the SSE (Server-Sent Events) protocol (GET or POST).

`returns` describes the result type for `query` and `mutation` endpoints, and the type of each streamed item for `stream` endpoints.

Successful stream responses return `200` with `Content-Type: text/event-stream` and Server-Sent Events framing. Each streamed item is sent as a `message` event whose `data` is a JSON-encoded data envelope `{ data: <item>, meta?: ... }`; `meta` is used only by `"web"` and is ignored by `"json"`.

Errors after streaming has started are sent as a terminal `error` event whose `data` is a plain JSON `{ message, code? }` payload. Error events are never wrapped in an envelope or decoded by the selected codec.

## Endpoint and Namespace Naming

Namespace and endpoint names, and therefore derived path segments, must be non-empty and match `^[A-Za-z0-9_-~]+$`. Dots, slashes, spaces, percent signs, non-ASCII characters and all other characters are forbidden. A graph with an invalid namespace or endpoint name is invalid, and servers must reject it while parsing or building the graph. `.` is reserved as the endpoint URL separator.

Endpoint URLs append the derived path segments to the API base URL, joined with `.`. For example, path `["Graph", "users", "byId"]` becomes `/api/Graph.users.byId`.
