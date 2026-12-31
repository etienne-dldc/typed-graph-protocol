# Typed Graph Protocol — Web Codec Specification

## Overview

The Web Codec extension defines an optional codec named `"web"` that allows endpoint payloads to carry additional values beyond ordinary JSON, such as `Date`, `URL`, `RegExp`, `BigInt`, special numbers, `undefined`, and `Temporal` values.

Both codecs use the unified TGP v1 endpoint envelopes: `POST` request bodies are `{ "args": [...] }` with optional `meta`, and query/mutation responses and each SSE `message` event's `data` are `{ "data": ... }` with optional `meta`. The `"json"` codec is the default, never emits `meta`, and ignores a `meta` field if present; the `"web"` codec adds strict tagged metadata in `meta` only when needed. Discovery and error payloads always remain plain JSON and are not wrapped in these envelopes.

Web Codec only adds wire encodings for the tagged runtime values listed below; it does not define schema builtins. A builtin value must be encodable by the active codec to be transmitted.

The repository exposes the following helpers from the `typed-graph-protocol/codec/web` subpath:

- [`webCodecEncode`](../src/codec/web/index.ts): encode a value into a data envelope `{ data, meta? }`.
- [`webCodecDecode`](../src/codec/web/index.ts): decode a data envelope `{ data, meta? }`.
- [`webCodecEncodeArgs`](../src/codec/web/index.ts): encode an arguments array into an arguments envelope `{ args, meta? }`.
- [`webCodecDecodeArgs`](../src/codec/web/index.ts): decode an arguments envelope `{ args, meta? }`.

On the client side, `execQueryEncoded`, `execMutationEncoded`, and
`execStreamEncoded` from `typed-graph-protocol/client` accept already-encoded
`args` and optional direct `meta` values for callers that build wire values
themselves. They forward those values without re-encoding and decode responses
or stream items using the selected codec. Providing `meta` requires
`codec: "web"`; when `meta` is omitted, encoded functions also work with the
default `"json"` codec.

## Codec selection

TGP v1 defines only two codec names: `"json"` and `"web"`. The discovery `codec` field selects the codec for endpoint payloads; when omitted, `"json"` is used. Direct callers can also select a codec without fetching discovery.

The selected codec applies to the values inside the unified envelopes:

- request arguments in the required `args` field
- `query` and `mutation` response values in the required `data` field
- each stream item in the required `data` field of an SSE `message` event's data envelope

Discovery and error payloads are always plain JSON and are not encoded by either codec.

## The `"json"` codec

The `"json"` codec is the default. Payload values are ordinary JSON and no `meta` field is emitted. If a `meta` field is present, the JSON codec ignores it without validating its contents or shape. Only JSON-compatible values are preserved; richer runtime values such as `Date`, `BigInt`, `URL`, `RegExp`, special numbers, `undefined`, and Temporal values are not represented faithfully.

A JSON-codec request body is `{ "args": [...] }` (optional `meta` is ignored); a response or SSE message item is `{ "data": ... }` (optional `meta` is ignored). The required `args` or `data` field must be present, and any other envelope field is invalid for the `"json"` codec.

## Supported values

Web Codec supports all plain JSON values plus seven categories of tagged runtime
values (fourteen fixed tags in total):

- `Date`
- `BigInt`
- `URL`
- `RegExp`
- special numbers: `NaN`, `Infinity`, `-Infinity`, and `-0`
- `undefined`
- Temporal values: each of `Temporal.Instant`, `Temporal.ZonedDateTime`,
  `Temporal.PlainDateTime`, `Temporal.PlainDate`, `Temporal.PlainTime`,
  `Temporal.PlainYearMonth`, `Temporal.PlainMonthDay`, and `Temporal.Duration`
  has its own tag

Values outside this set are rejected rather than serialized lossily.

## Strict values

With `"web"` active, values outside the supported set are rejected instead of being coerced or dropped. This includes functions, symbols, `Map`, `Set`, `Error`, class instances, objects with symbol-keyed or non-enumerable properties, sparse array holes, and cyclic values. On decode, the `args` or `data` value must be strictly JSON-safe and follow the same object-property rules.

## Wire envelope

Both envelope forms are JSON objects with one required field and an optional `meta` field:

- Arguments envelope: `{ "args": [...], "meta"?: ... }`. `args` must be an array.
- Data envelope: `{ "data": ..., "meta"?: ... }`.

`meta` is omitted when no tagged values occur. When present, it is the direct metadata value: either a root tag string when the entire `args` or `data` value is tagged (for example `"date"`), or a plain object mapping JSON paths relative to `args` or `data` to tag strings (for example `{ "1": "bigint" }`). Envelopes contain no fields other than the required field and optional `meta`; numbers, arrays, `null`, unknown tags, and invalid metadata paths are rejected.

Tagged values are determined solely by `meta`; plain JSON strings are never interpreted as tags based on their content or shape. Encoders emit the per-type tag directly in `meta` for every tagged value, including stringified `BigInt`, `RegExp` and Temporal values. The generic decoder does not infer types from untagged strings.

For example, a `Date` result is encoded in a data envelope as:

```json
{
  "data": "2024-01-15T00:00:00.000Z",
  "meta": "date"
}
```

An arguments array containing a `BigInt` is encoded in an arguments envelope as:

```json
{
  "args": ["x", "12345n"],
  "meta": { "1": "bigint" }
}
```

A `RegExp` result is encoded in a data envelope as:

```json
{
  "data": "/abc/gi",
  "meta": "regexp"
}
```

## Tagged values

Each supported runtime type uses a fixed tag value in `meta`:

| Runtime value | Tag | Payload in `args`/`data` |
| --- | --- | --- |
| `Date` | `date` | Canonical ISO string |
| `BigInt` | `bigint` | Decimal `toString()` plus trailing `n`, e.g. `"12345n"`, `"-4n"`, `"0n"` |
| `URL` | `url` | Canonical `href` string |
| `RegExp` | `regexp` | Canonical `RegExp.prototype.toString()` string, e.g. `"/abc/gi"` |
| `NaN`, `Infinity`, `-Infinity`, `-0` | `number` | `"NaN"`, `"Infinity"`, `"-Infinity"`, or `"NegZero"` |
| `Temporal.Instant` | `temporal.instant` | Canonical `Temporal.Instant` string |
| `Temporal.ZonedDateTime` | `temporal.zonedDateTime` | Canonical `Temporal.ZonedDateTime` string |
| `Temporal.PlainDateTime` | `temporal.plainDateTime` | Canonical `Temporal.PlainDateTime` string |
| `Temporal.PlainDate` | `temporal.plainDate` | Canonical `Temporal.PlainDate` string |
| `Temporal.PlainTime` | `temporal.plainTime` | Canonical `Temporal.PlainTime` string |
| `Temporal.PlainYearMonth` | `temporal.plainYearMonth` | Canonical `Temporal.PlainYearMonth` string |
| `Temporal.PlainMonthDay` | `temporal.plainMonthDay` | Canonical `Temporal.PlainMonthDay` string |
| `Temporal.Duration` | `temporal.duration` | Canonical `Temporal.Duration` string |
| `undefined` | `undefined` | `null` |

For every Temporal type, the payload is the single string returned by the
value's `toString()`. BigInt uses its decimal `toString()` with a trailing `n`.
URL uses its canonical `href` string. RegExp uses its canonical
`RegExp.prototype.toString()` string, with flags in `RegExp.flags` order.

## Metadata paths

`meta` is either a root tag string or a map from JSON paths to tag strings. Paths are relative to the envelope's `args` or `data` value (they are never prefixed with `args` or `data`) and join object keys and array indices with `.`; literal `.` and `\` in keys are escaped as `\.` and `\\`.

For example, `{ a: undefined, b: 1 }` as a data value encodes as:

```json
{
  "data": { "a": null, "b": 1 },
  "meta": { "a": "undefined" }
}
```

## Decoding

Decoding validates the envelope and its direct metadata value (root tag string or path-to-tag map), then restores each tagged value using its fixed tag. Tagged payloads must use the exact string shape for their tag: a canonical URL `href` string for `url`, a canonical Temporal string for the matching `temporal.*` tag, a canonical regex string for `regexp`, or the `toString()`-plus-`n` form for `bigint`. Non-canonical URL strings such as missing trailing slashes, uppercase scheme or host, or unencoded spaces are rejected. Untagged strings remain unchanged, even when they look like canonical BigInt, URL, RegExp or Temporal wire forms, and invalid envelopes, metadata, or tagged payloads reject the value rather than falling back to plain JSON.

The `webCodecDecode` and `webCodecDecodeArgs` helpers expect data and arguments envelopes respectively; decoding an arguments envelope with the data decoder or vice versa rejects it. The `"json"` codec never emits `meta` and ignores a `meta` field if present without validating it.

Server handlers that know the expected type of a field may parse stringified BigInt or Temporal input themselves, including values supplied without `meta`, before returning or processing the value. That responsibility belongs to the server handler, not the generic Web Codec. This repository does not include a server handler implementation.
