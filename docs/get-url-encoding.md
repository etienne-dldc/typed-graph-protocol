# Typed Graph Protocol — GET URL Encoding Specification

## Overview

The GET URL Encoding extension lets read endpoints (`query` and `stream`) accept arguments in the URL query string using AQF, a compact URL-oriented text format.

Read endpoints still accept `POST`, and clients may always choose `POST` instead of `GET`; mutation endpoints are always `POST`-only. When the arguments or metadata cannot be encoded in the URL or the URL is too long, the client uses `POST` instead. The client's `execQueryEncoded` and `execStreamEncoded` helpers follow the same GET selection and fallback rules using caller-supplied encoded args and optional direct Web Codec metadata.

The repository exposes `stringifyJsonURL`, `parseJsonURL`, `stringifyGetQuery`, `parseGetQuery`, and `tryBuildGetUrl` from the `typed-graph-protocol/url` subpath to encode and decode AQF values, build GET query strings/URLs, and parse GET queries strictly.

## Discovery field

The optional `getSupport` field advertises GET support for read endpoints (`query` and `stream`):

- `"never"`: GET is not supported; read endpoints are `POST`-only.
- `"emptyOnly"` (default when omitted): GET is allowed only when the arguments array is empty, with no query string.
- `"urlEncoded"`: GET is allowed with AQF-encoded arguments and optional Web Codec metadata in the query string.

When present, `getSupport` must be one of the three values above; any other value makes discovery invalid.

In `"emptyOnly"` and `"urlEncoded"` modes, a zero-argument read endpoint uses `GET <endpointUrl>` with no query string. In `"urlEncoded"` mode, an absent or empty query string represents `args: []`, and an explicit empty `args=` parameter also represents `args: []`.

## Query encoding

The query string contains up to two parameters in this order:

1. `args=AQF(args elements)` when arguments are non-empty.
2. `meta=AQF(meta)` when the `"web"` codec needs metadata (the `"json"` codec never emits `meta` and ignores it if present).

The positional arguments are always an array, but the top-level AQF array wrapper `()` is omitted from the `args` parameter value:

- `[]` → no `args` parameter (bare `GET <endpointUrl>`)
- `[1]` → `args=1`
- `[1,2]` → `args=1,2`
- `[[1,2]]` → `args=(1,2)`
- `[{"a":1}]` → `args=(a:1)`

The `meta` parameter encodes the same direct Web Codec metadata value used in the body/SSE envelope as a single AQF value: a root tag string (for example `meta=date`) or a path-to-tag map (for example `meta=(0:date,1:bigint)`). Metadata paths remain relative to `args`. For example, a Web Codec GET with one `Date` and one `BigInt` argument uses:

```http
GET /api/Graph.todos?args=2024-01-15T00:00:00.000Z,123n&meta=(0:date,1:bigint)
```

The JSON codec never emits a `meta` query parameter. If a `meta` parameter is present with the `"json"` codec, it is accepted and ignored without validating its AQF or content and is not returned in the parsed result.

AQF encoding accepts only strict JSON values: `null`, booleans, strings, finite numbers other than `-0`, dense arrays, and plain objects with enumerable string keys only. If an argument or metadata value is not strict JSON, the query is not encoded and the client uses `POST`. GET URL construction also falls back to `POST` when the complete URL (including both `args` and `meta` parameters) exceeds the maximum URL length.

For arguments `[10]`:

- `"json"`: `GET /api/Graph.todos?args=10`
- `"web"` without metadata: `GET /api/Graph.todos?args=10`
- `"web"` with metadata: `args=...&meta=AQF(meta)`

## Parsing

Servers parse GET queries strictly:

- Only the `args` and optional `meta` parameters are allowed, at most once each, with `args` before `meta`; duplicate or unknown parameters are invalid. These structural rules apply to both codecs.
- `args` is parsed as the elements of an AQF array; empty or absent `args` means `[]`. Invalid AQF or a decoded value that is not an array is invalid.
- An empty/absent query represents `args: []`.
- `meta` is used only by the `"web"` codec. With `"web"`, when present it must be non-empty, valid AQF, and a valid direct Web Codec metadata value (a known root tag string or a path-to-tag map with known tags and valid paths); when the Web Codec needs metadata it must be supplied in `meta`. With `"json"`, any `meta` value (including empty or malformed AQF) is accepted and ignored, not validated, and omitted from the parsed result.

## AQF encoding

Strict JSON values encode as follows:

- `null`, `true`, and `false` are written unchanged.
- Finite numbers are written in decimal form, such as `123`, `-1.5`, or `1e+21`.
- Strings are percent-encoded, with AQF escapes for reserved characters. The empty string is `!e`. A string that would otherwise read as `true`, `false`, `null`, or a number is escaped (`"true"` → `!true`, `"0"` → `!0`, `"1e+3"` → `1e!+3`). A literal space becomes `+`. Characters significant to query separators are escaped or percent-encoded, so strings containing `,`, `&`, `=`, or `+` round-trip safely.
- Arrays are `()` when empty and `(v1,v2,...)` otherwise.
- Objects are `(:)` when empty and `(k1:v1,k2:v2,...)` otherwise. Object keys are encoded as strings.

AQF reserves `! ( ) , : +`. Within strings, each reserved character is escaped with `!` (`"a,b"` → `a!,b`, `"a:b"` → `a!:b`, `"a!b"` → `a!!b`, `"a+b"` → `a!+b`). Other characters that are not URL-safe are percent-encoded (`"é"` → `%C3%A9`).

Decoding accepts one AQF value, optionally preceded by `?`. Invalid escapes or trailing text make the value invalid.

## Errors

GET requests are rejected when GET is not allowed or the query is invalid:

- In `"never"` mode, GET is not allowed.
- In `"emptyOnly"` mode, a non-empty query string is invalid.
- In `"urlEncoded"` mode, invalid `args` AQF, duplicate/unknown/misordered parameters, or a decoded `args` value that is not an array is invalid for both codecs.
- In `"urlEncoded"` mode with `"web"`, an empty or malformed `meta`, missing required metadata, or invalid Web Codec metadata is invalid.
- In `"urlEncoded"` mode with `"json"`, a `meta` parameter is accepted and ignored even if its AQF or content is malformed.

For `query` endpoints, invalid GET arguments return a `400` JSON error. For `stream` endpoints, GET argument failures are sent as an SSE `error` event. Error payloads remain plain JSON.
