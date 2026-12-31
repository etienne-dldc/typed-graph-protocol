# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.3] - 2026-12-31

Protocol version remains `1`.

### Added

- `serializeApiTree` now emits an `@entry` JSDoc tag on every exported top-level
  entry interface, preserving existing comments in the same JSDoc block.

## [0.2.2] - 2026-12-31

Protocol version remains `1`.

### Added

- Client encoded execution helpers `execQueryEncoded`, `execMutationEncoded`,
  and `execStreamEncoded`, which accept already-encoded `args` and optional
  direct `meta` values, forward them without codec re-encoding, and decode
  responses or stream items with the selected codec. Supplying `meta` requires
  `codec: "web"`; the `"json"` codec never emits `meta`.

## [0.2.1] - 2026-12-30

Protocol version remains `1`.

### Changed

- Web Codec `RegExp` values are encoded as canonical regex strings from
  `RegExp.prototype.toString()` (for example `"/abc/gi"`) with the `"regexp"`
  tag. Decoding strictly validates the canonical string form, including source
  escaping and flag order.
- Web Codec `URL` tagged payloads must be exact canonical `URL.href` strings.
  Decoding parses the value with `new URL()` and rejects non-canonical strings,
  such as missing trailing slashes, uppercase scheme or host, or unencoded
  spaces.

### Breaking Changes

- The `"web"` codec wire payload for the `"regexp"` tag is now a canonical
  string instead of `{ source, flags }`.

## [0.2.0] - 2026-12-30

Protocol version remains `1`.

### Added

- New GET URL query helpers: `stringifyGetQuery` and `parseGetQuery`, along with
  the `TGetQuery` and `TParseGetQueryOptions` types.
- New Web Codec arguments-envelope helpers: `webCodecEncodeArgs` and
  `webCodecDecodeArgs`.
- New Web Codec exported types: `TWebMeta`, `TWebArgsEnvelope`,
  `TCodecEncodedPayload`, and `TTemporalTagName`.

### Changed

- Web Codec `meta` is a root tag string (for example `"date"`) or a
  path-to-tag map (for example `{ "1": "bigint" }`), with paths relative to the
  envelope's `args` or `data` value. Metadata is validated strictly for known
  tags, valid paths, and plain-object or root-string shape, and is omitted when
  no tagged values occur.
- `BigInt` values are encoded as their decimal `toString()` followed by `n`
  (for example `"12345n"` and `"-4n"`) with the `"bigint"` tag. Temporal values
  use per-type tags (`temporal.instant`, `temporal.zonedDateTime`,
  `temporal.plainDateTime`, `temporal.plainDate`, `temporal.plainTime`,
  `temporal.plainYearMonth`, `temporal.plainMonthDay`, `temporal.duration`) and
  canonical string payloads.
- Tagged Web Codec payloads are validated strictly. The generic codec leaves
  untagged strings unchanged and does not auto-parse them; parsing stringified
  `BigInt` or Temporal input without metadata is the server handler's
  responsibility.
- The `"json"` codec never emits `meta` and ignores `meta` when present in
  response, stream and GET query envelopes without validating its contents or
  shape. `parseGetQuery` never returns `meta` for the `"json"` codec.
- GET URL encoding uses `args=AQF(args)`, omitting the top-level AQF array
  wrapper (`[1]` encodes as `args=1`), followed by optional `meta=AQF(meta)`.
  Query parsing is strict for parameter order, argument structure and Web Codec
  metadata, and clients fall back to `POST` when arguments or metadata are not
  AQF-encodable or the complete URL exceeds the configured length limit.

### Breaking Changes

- Both `"json"` and `"web"` codecs use unified endpoint envelopes: `POST`
  request bodies are `{ "args": [...], "meta"?: ... }`, while query/mutation
  responses and SSE `message` event `data` are `{ "data": ..., "meta"?: ... }`.
  Discovery and error payloads remain plain JSON.
- `webCodecEncode`/`webCodecDecode` use data envelopes `{ data, meta? }`.
  Argument encoding and decoding use `webCodecEncodeArgs`/`webCodecDecodeArgs`
  with `{ args, meta? }` envelopes.
