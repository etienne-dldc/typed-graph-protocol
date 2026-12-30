# Typed Graph Protocol — GET URL Encoding Specification

## Overview

The GET URL Encoding extension lets read endpoints (`query` and `stream`) accept arguments in the URL query string using AQF, a compact URL-oriented text format.

Discovery advertises GET support through the optional `getSupport` field:

- `"never"`: read endpoints are `POST`-only.
- `"emptyOnly"` (default when omitted): GET is allowed only with no arguments and no query string.
- `"urlEncoded"`: GET is allowed with AQF-encoded arguments.

Mutation endpoints are always `POST`-only. Clients may always choose `POST` instead of GET.

AQF query encoding accepts only strict JSON values: `null`, booleans, strings, finite numbers other than `-0`, dense arrays, and plain objects. With the `"web"` codec, the query encodes `codec.encode(args)`; with the `"json"` codec, it encodes `args` directly. If the value cannot be encoded as strict JSON or the URL is too long, the client uses `POST` instead.

The repository exposes `stringifyJsonURL`, `parseJsonURL`, and `tryBuildGetUrl` from the `typed-graph-protocol/url` subpath to encode and decode AQF values and build GET URLs.
