# Typed Graph Protocol — Web Codec Specification

## Overview

The Web Codec extension defines an optional codec named `"web"` that allows endpoint payloads to carry additional values beyond ordinary JSON, such as `Date`, `URL`, `RegExp`, `BigInt`, special numbers, `undefined`, and `Temporal` values.

The core `"json"` codec remains the default and uses plain JSON with no envelope. When `"web"` is active, endpoint arguments, results, and stream items use a tagged JSON envelope that preserves supported values. Discovery and error payloads always remain plain JSON.

Web Codec only adds wire encodings for the tagged runtime values listed below; it does not define schema builtins. A builtin value must be encodable by the active codec to be transmitted.

The repository exposes [`webCodecEncode`](../src/codec/web/index.ts) and [`webCodecDecode`](../src/codec/web/index.ts) (from the `typed-graph-protocol/codec/web` subpath) to encode and decode Web Codec envelopes.

## Codec selection

TGP v1 defines only two codec names: `"json"` and `"web"`. The discovery `codec` field selects the codec for endpoint payloads; when omitted, `"json"` is used. Direct callers can also select a codec without fetching discovery.

When `"web"` is selected, servers do not accept plain JSON endpoint payloads; every payload must use the Web Codec envelope.

## The `"json"` codec

The `"json"` codec is the default. Payloads are ordinary JSON with no envelope, and no tagged values are added. Only JSON-compatible values are preserved; richer runtime values such as `Date`, `BigInt`, `URL`, `RegExp`, special numbers, `undefined`, and Temporal values are not represented faithfully.

## Supported values

Web Codec supports all plain JSON values plus seven tagged runtime types:

- `Date`
- `BigInt`
- `URL`
- `RegExp`
- special numbers: `NaN`, `Infinity`, `-Infinity`, and `-0`
- `undefined`
- Temporal values: `Temporal.Instant`, `Temporal.ZonedDateTime`,
  `Temporal.PlainDateTime`, `Temporal.PlainDate`, `Temporal.PlainTime`,
  `Temporal.PlainYearMonth`, `Temporal.PlainMonthDay`, and `Temporal.Duration`

Values outside this set are rejected rather than serialized lossily.

## Strict values

With `"web"` active, values outside the supported set are rejected instead of being coerced or dropped. This includes functions, symbols, `Map`, `Set`, `Error`, class instances, sparse array holes, and cyclic values. On decode, the `json` tree must be strictly JSON-safe.

## Where the codec applies

The selected codec applies to endpoint payloads:

- request arguments
- `query` and `mutation` responses
- each stream item, sent in the `data` of SSE `message` events

Discovery and error payloads are always plain JSON and are not encoded by the codec.

## Wire envelope

Web Codec payloads are encoded as JSON objects with a required `json` field and an optional `meta` field:

- `json` holds the JSON representation of the payload.
- `meta` is omitted when no tagged values occur. When present, it contains only `v: 1` and `values`, describing where tagged runtime values appear in `json`.

Envelopes contain no fields other than `json` and optional `meta`; `meta` contains no fields other than `v: 1` and `values`.

Tagged values are determined solely by `meta.values`; plain JSON values are never interpreted as tags based on their content or shape.

For example, a `Date` is encoded as:

```json
{
  "json": "2024-01-15T00:00:00.000Z",
  "meta": { "v": 1, "values": "date" }
}
```

## Tagged values

Each supported runtime type uses a fixed tag in `meta.values`:

| Runtime value | Tag | `json` payload |
| --- | --- | --- |
| `Date` | `date` | Canonical ISO string |
| `BigInt` | `bigint` | `{ negative: boolean, digits: string }` |
| `URL` | `url` | `href` string |
| `RegExp` | `regexp` | `{ source: string, flags: string }` |
| `NaN`, `Infinity`, `-Infinity`, `-0` | `number` | `"NaN"`, `"Infinity"`, `"-Infinity"`, or `"NegZero"` |
| Temporal values | `temporal` | `{ kind, value }` |
| `undefined` | `undefined` | `null` |

## Metadata paths

`meta.values` is either a root tag string or a map from JSON paths to tag strings. Paths join object keys and array indices with `.`; literal `.` and `\` in keys are escaped as `\.` and `\\`.

For example, `{ a: undefined, b: 1 }` encodes as:

```json
{
  "json": { "a": null, "b": 1 },
  "meta": { "v": 1, "values": { "a": "undefined" } }
}
```

## Decoding

Decoding validates the envelope and its metadata, then restores each tagged value using its fixed tag. Plain JSON values remain unchanged.

Invalid envelopes, metadata, or tag payloads reject the value rather than falling back to plain JSON.

## Errors

Encoding or decoding failures reject with `CodecErreur`, which exposes a `code` and optional `tag` and `path` details. The codec error types and codes are defined in [`src/internal/codec-errors.ts`](../src/internal/codec-errors.ts).
