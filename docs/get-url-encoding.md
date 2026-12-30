# Typed Graph Protocol — GET URL Encoding Specification

## Overview

The GET URL Encoding extension lets read endpoints (`query` and `stream`) accept arguments in the URL query string using AQF, a compact URL-oriented text format.

Read endpoints still accept `POST`, and clients may always choose `POST` instead of `GET`; mutation endpoints are always `POST`-only. When the arguments cannot be encoded in the URL or the URL is too long, the client uses `POST` instead.

The repository exposes `stringifyJsonURL`, `parseJsonURL`, and `tryBuildGetUrl` from the `typed-graph-protocol/url` subpath to encode and decode AQF values and build GET URLs.

## Discovery field

The optional `getSupport` field advertises GET support for read endpoints (`query` and `stream`):

- `"never"`: GET is not supported; read endpoints are `POST`-only.
- `"emptyOnly"` (default when omitted): GET is allowed only when the arguments array is empty, with no query string.
- `"urlEncoded"`: GET is allowed with AQF-encoded arguments.

When present, `getSupport` must be one of the three values above; any other value makes discovery invalid.

In `"emptyOnly"` and `"urlEncoded"` modes, a zero-argument read endpoint uses `GET <endpointUrl>` with no query string. In `"urlEncoded"` mode, an absent or empty query string represents `[]`.

## Query encoding

The query string holds one AQF value representing the positional arguments array:

- With `"json"`, the query is `AQF(args)`.
- With `"web"`, the query is `AQF(codec.encode(args))`.

AQF encoding accepts only strict JSON values: `null`, booleans, strings, finite numbers other than `-0`, dense arrays, and plain objects with enumerable string keys only. If the query value is not strict JSON, it is not encoded and the client uses `POST`.

For arguments `[10]`:

- `"json"`: `GET /api/Graph.todos?(10)`
- `"web"`: `GET /api/Graph.todos?(json:(10))`

Servers parse the query as AQF. With `"json"`, the parsed value must be the arguments array. With `"web"`, it must be a valid Web Codec envelope whose decoded value is the arguments array.

## AQF encoding

Strict JSON values encode as follows:

- `null`, `true`, and `false` are written unchanged.
- Finite numbers are written in decimal form, such as `123`, `-1.5`, or `1e+21`.
- Strings are percent-encoded, with AQF escapes for reserved characters. The empty string is `!e`. A string that would otherwise read as `true`, `false`, `null`, or a number is escaped (`"true"` → `!true`, `"0"` → `!0`, `"1e+3"` → `1e!+3`). A literal space becomes `+`.
- Arrays are `()` when empty and `(v1,v2,...)` otherwise.
- Objects are `(:)` when empty and `(k1:v1,k2:v2,...)` otherwise. Object keys are encoded as strings.

AQF reserves `! ( ) , : +`. Within strings, each reserved character is escaped with `!` (`"a,b"` → `a!,b`, `"a:b"` → `a!:b`, `"a!b"` → `a!!b`, `"a+b"` → `a!+b`). Other characters that are not URL-safe are percent-encoded (`"é"` → `%C3%A9`).

Decoding accepts one AQF value, optionally preceded by `?`. Invalid escapes or trailing text make the query invalid.

## Errors

GET requests are rejected when GET is not allowed or the query is invalid:

- In `"never"` mode, GET is not allowed.
- In `"emptyOnly"` mode, a non-empty query string is invalid.
- In `"urlEncoded"` mode, invalid AQF, invalid codec data, or a decoded value that is not an arguments array is invalid.

For `query` endpoints, invalid GET arguments return a `400` JSON error. For `stream` endpoints, GET argument failures are sent as an SSE `error` event.
