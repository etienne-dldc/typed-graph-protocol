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

AQF encoding accepts only strict JSON values: `null`, booleans, strings, finite numbers other than `-0`, dense arrays, and plain objects. If the query value is not strict JSON, it is not encoded and the client uses `POST`.

For arguments `[10]`:

- `"json"`: `GET /api/Graph.todos?(10)`
- `"web"`: `GET /api/Graph.todos?(json:(10))`

Servers parse the query as AQF. With `"json"`, the parsed value must be the arguments array. With `"web"`, it must be a valid Web Codec envelope whose decoded value is the arguments array. Otherwise the request is invalid.
