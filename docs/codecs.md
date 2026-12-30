# Typed Graph Protocol — Version 1 Codec Specification

**Status:** early draft (protocol version 1).

**What this covers.** The optional codec extension to the TGP v1 core. It names
the two codecs available in v1, explains how a server advertises one in
discovery, how clients choose one for direct calls, how errors travel with a
codec, and how standard schema builtins are represented on the wire.

**How to think about it.** Endpoint payloads are JSON text, but JSON alone
cannot represent every useful runtime value. The default codec, `"json"`, is
ordinary JSON with no envelope: simple, interoperable, and lossy for rich
types. The optional `"web"` codec wraps payloads in a small envelope so it can
preserve seven tagged runtime types and reject values it cannot represent
faithfully. Discovery stays plain JSON in both cases, so a client can always
read the API description before choosing a codec.

**A quick example.** Sending a `Date` as an argument produces different wire
values:

- Under `"json"`: `["2024-01-15T00:00:00.000Z"]` — an ordinary JSON string arrives
  at the other side, so the runtime `Date` is lost.
- Under `"web"`:
  `{"json":["2024-01-15T00:00:00.000Z"],"meta":{"values":{"0":["date"]},"v":1}}`
  — the metadata says index `0` is a `Date`, so the decoder restores it.

**Core:** [docs/specification.md](specification.md). **Companion:**
[docs/url-encoding.md](url-encoding.md) covers the optional `getSupport` field
and AQF GET encoding.

Schema parsers, validation engines, resolvers and HTTP frameworks are outside
this protocol. Normative language and JSON/data-model conventions follow
[core §1](specification.md#12-data-model-conventions).

## 1. How codecs fit into TGP

The core defines discovery `{ protocolVersion: 1, api }` and plain JSON over
`POST`. This extension adds:

- the closed v1 codec names `"json"` and `"web"` (`TGPCodecName`);
- an optional top-level discovery field `codec` (absent means `"json"`;
  explicit `"json"` is valid and equivalent to omitting it);
- the wire rules for the default `"json"` codec and the optional `"web"` codec;
- codec-aware error encoding and the builtin wire representations.

`"json"` is the default plain-JSON behavior: arguments, results, stream items
and error payloads use ordinary JSON with no envelope transform. `"web"` is the
optional strict envelope codec; when active, it applies to endpoint argument
arrays, results, stream items and codec-aware error payloads. Discovery is always
plain JSON. The [URL encoding specification](url-encoding.md) may also add
`getSupport`, so a combined discovery document may look like
`{ protocolVersion, getSupport, codec, api }`.

Discovery is optional for calls. A direct caller may pass `"json"`, pass
`"web"`, or omit the codec (meaning `"json"`) without fetching discovery, using
the same wire and error rules. Endpoint types, the API tree, addressing, HTTP/SSE
framing, status codes, base limits, error shape and security remain defined by
the core.

### 1.1 Source files that define the codec contract

The codec contract and the public web codec API are defined normatively in
source files, which are the single source of truth:

- [`src/codec/web/index.ts`](../src/codec/web/index.ts): public functions and
  exports (`webCodecEncode`, `webCodecDecode`, `CodecErreur`,
  `createCodecError`, and re-exported types).
- [`src/codec/web/types.ts`](../src/codec/web/types.ts): `TCodec`,
  `TWebTagName`, `TWebCodecOptions`, payload types and wire envelope types.
- [`src/internal/codec-errors.ts`](../src/internal/codec-errors.ts): codec error
  types/store and `createCodecError`.
- [`src/internal/temporal.ts`](../src/internal/temporal.ts): Temporal types
  (`TEMPORAL_TYPE_NAMES`, `TTemporalTypeName`, `TTemporalConstructor`,
  `TTemporalNamespace`).

`webCodecEncode` and `webCodecDecode` default `options` to `{}` (reference
defaults `maxDepth = 128`, `maxNodes = 100_000`) and return or accept the
JSON-safe envelope value described in §5.

## 2. Codec names and selection

### 2.1 The closed codec names

`TGPCodecName` in [`src/discovery.ts`](../src/discovery.ts) is a fixed set of
names with exactly two values in v1:

- **`"json"`** is the default plain-JSON identity codec. It uses ordinary JSON
  serialization with no envelope transform (§4). It is selected when discovery
  or a direct call omits `codec`; explicit `"json"` is equivalent. Every
  conforming client and server **MUST** support it.
- **`"web"`** is the optional strict envelope codec with seven fixed tags (§5).
  A server advertising or configured with `"web"` **MUST** implement these rules.
  Conforming clients **MUST** support it when handling web-codec endpoints or
  errors.

Only `"json"` and `"web"` are valid TGP v1 codec names. Custom codecs, extra
tags, `"web"` with extra tags, renamed codecs or other names are not TGP v1. The
reference lower-level transport may expose custom-type APIs, but the standard
preset does not accept or advertise them, and v1 APIs **MUST NOT** rely on
custom tags or codecs for interoperability.

### 2.2 Advertising a codec in discovery

This extension defines one optional top-level discovery field:
`codec: TGPCodecName` (`"json" | "web"` in
[`src/discovery.ts`](../src/discovery.ts)). It names the endpoint codec for
requests, responses, streams and codec-aware errors. It does not apply to
discovery itself.

- If `codec` is missing, the server uses the default `"json"` plain-JSON
  behavior.
- Explicit `"json"` is valid and equivalent to omitting the field.
- `"web"` selects the optional strict envelope codec.

If `codec` is present, non-string or whitespace-only/empty values are rejected
with `Invalid TGP discovery document: codec must be a non-empty string`. Any
string other than `"json"` or `"web"` is rejected with
`Unsupported codec "<name>" (expected "json" or "web")`. Servers **MUST NOT**
advertise another name in v1.

Discovery carries the API graph plus optional `codec` and/or `getSupport`. The
closed two-name codec set, the `"web"` tags, endpoint types and the builtins
vocabulary are fixed by the protocol version.

### 2.3 Validating discovery and choosing direct-call codecs

When a client fetches discovery, it validates `codec` in addition to the core
envelope and top-level checks
([core §5.3](specification.md#53-validating-discovery-on-the-client)). Direct
calls without discovery choose the codec through `TGPExecOptions.codec`
(`"json"` default plain JSON or `"web"` strict envelope); omitting it defaults
to `"json"`.

The rules are:

1. Absent `codec` selects the default `"json"` plain-JSON behavior. This is a
   valid core discovery document. `parseDiscovery` preserves the absent field
   while treating it as `"json"`.
2. Present non-string, empty or whitespace-only `codec` is rejected with
   `Invalid TGP discovery document: codec must be a non-empty string`.
3. Present string other than `"json"` or `"web"` is rejected with
   `Unsupported codec "<name>" (expected "json" or "web")`.
4. Validation order is `protocolVersion`, then `codec` when present, then
   `getSupport` when present
   ([URL encoding §2](url-encoding.md#2-discovery-field-getsupport)), then
   `api`. A present `getSupport` must be `"never"`, `"emptyOnly"` or
   `"urlEncoded"`, otherwise it is rejected with
   `Invalid TGP discovery document: getSupport must be "never", "emptyOnly" or "urlEncoded"`.

The package client supports both `"json"` (the default) and optional `"web"`.
`execQuery`, `execMutation` and `execStream` use only the passed
`TGPExecOptions.codec` (default `"json"`). `getDiscovery(baseUrl, options)`
validates discovery `codec` but does not configure direct calls. Never treat
empty or whitespace text as absent, and **MUST NOT** silently fall back to
`"json"` when a fetched `codec` is present but invalid or unsupported.

### 2.4 Configuring a server

The server's endpoint codec is configured as `"json"` (the default plain JSON)
or `"web"` (the optional strict envelope) and advertised under the same name.

- For `"json"`, discovery may omit `codec` or advertise explicit `"json"`;
  those are equivalent.
- For `"web"`, the server **MUST** advertise `"web"` and use it for all endpoint
  calls and codec-aware errors.
- Any other codec name or custom codec implementation **MUST** be rejected
  before serving. The reference message is
  `Unsupported codec "<name>" (expected "json" or "web")`.
- A core-only server uses the default `"json"` plain JSON and emits discovery
  without `codec`.

## 3. How codecs apply to endpoint payloads

When `"web"` is active — advertised in discovery or configured for a direct call
— the same codec applies symmetrically to:

- query, mutation and stream argument arrays (`codec.encode(args)` on send,
  `codec.decode` on receive);
- result values (the JSON body of query/mutation responses and each SSE
  `message` item);
- SSE `error` data and non-streaming HTTP error payloads (codec-aware encoding
  with safe JSON fallback, §6).

Discovery is always plain JSON and is not encoded by the endpoint codec.

When `"json"` is active — the default when codec is absent, or when explicit
`"json"` is passed — none of those envelope transformations apply. Ordinary
JSON behavior (§4) is used for every endpoint payload.

## 4. Default codec: `"json"`

`"json"` is both the default codec name and the plain-JSON base behavior. It is
selected when discovery omits `codec`, when discovery has `"codec": "json"`,
when a direct call omits `TGPExecOptions.codec`, or when a direct call passes
`codec: "json"`. Explicit `"json"` is equivalent to omission.

Arguments, results, stream items and error payloads use ordinary JSON
serialization with standard `JSON.stringify`/`JSON.parse`. Encoding and decoding
apply no envelope or custom-value transform beyond those JSON operations.

Because `"json"` does not reject non-JSON runtime values before serializing
them, values can change shape or be lost:

- **Strings, finite numbers, booleans, `null`, arrays and plain objects** are
  preserved and interoperable.
- **`undefined` properties** are dropped in objects, become `null` in arrays,
  cannot be represented as a root JSON value, and are not round-trip safe.
- **`NaN`, `Infinity`, `-Infinity` and `-0`** become `null` or `0`, losing
  their distinct values.
- **`Date`** becomes an ISO string via `toJSON`, so it arrives as a string.
- **`BigInt`** makes `JSON.stringify` throw `TypeError`.
- **`Map`, `Set`, `Error` and class instances** serialize only their enumerable
  own properties (often `{}`), losing their prototype and runtime type.
- **Functions and symbols** are omitted in objects, become `null` in arrays, or
  produce `undefined` at the root.
- **Cycles** make `JSON.stringify` throw.
- **`toJSON` methods** are invoked and can change the wire value.

In other words, `"json"` passes values through ordinary JSON "as-is" without
rejecting non-JSON runtime types. Runtime types may be lost and then mismatch
the discovered schema. Servers **SHOULD** expose values representable as JSON
in default `"json"` mode and remain authoritative for schema validation.

## 5. Optional codec: `"web"`

The `"web"` codec preserves plain JSON plus seven fixed tagged runtime types, and
strictly rejects values it cannot represent. It is useful when clients and
servers want to exchange rich JavaScript/runtime values without making up
application-specific transport wrappers.

### 5.1 The wire envelope

The wire value, and the input to `webCodecDecode`, is a JSON object whose shape
is defined by `TWebEnvelope` (with `TWebMetaNode` and `TWebMetaValues`) in
[`src/codec/web/types.ts`](../src/codec/web/types.ts).

- **`json`** **MUST** be strictly JSON-safe: `null`, string, boolean, finite
  number other than `-0`, dense arrays, or plain objects whose enumerable values
  are JSON-safe. It must not contain `undefined`, `NaN`, `Infinity`, `-0`,
  bigint, symbol, function, Date/Map/Set/Error/class instance, sparse array
  holes or cycles.
- **`meta`** **MUST** be omitted when no tagged values occur anywhere. Ordinary
  values that happen to look like tag names are never misinterpreted because
  metadata lives outside `json`. When `meta` is present, `meta.v` **MUST** be the
  number `1` and `meta.values` carries the annotations. Canonical writers include
  both `values` and `v: 1`; member order is not significant. The reference
  reader also accepts `meta: {}` or a `meta` containing only `v: 1` as an empty
  annotation set.
- **`meta.values`** is either a root metadata node `[tag]` or
  `[tag, children]`, or a plain object mapping relative paths from the root to
  metadata nodes. For example:
  `{"at":["date"],"items.0":["undefined"]}`. Paths join object keys and numeric
  array indices with `.`; literal `.` and `\` in keys are escaped as `\.` and
  `\\`. A metadata node is `[typeName]` or `[typeName, children]`, where
  `children` maps paths relative to that tagged value's payload. Standard v1
  tags emit `[tag]`; child maps are reserved for non-standard custom codec
  types.
- **Plain values** encode as `{ "json": ... }`. `meta` appears only when tagged
  values occur.

Examples:

- `new Date("2024-01-15T00:00:00.000Z")` →
  `{"json":"2024-01-15T00:00:00.000Z","meta":{"v":1,"values":["date"]}}`
- `{ a: undefined, b: 1 }` →
  `{"json":{"a":null,"b":1},"meta":{"v":1,"values":{"a":["undefined"]}}}`
- `[1, undefined, 2]` →
  `{"json":[1,null,2],"meta":{"v":1,"values":{"1":["undefined"]}}}`

### 5.2 Decoding and validation rules

On decode, and whenever the wire value is consumed, the reference `"web"` codec
enforces these rules:

1. The top level **MUST** be a plain object (`[object Object]` with prototype
   `Object.prototype` or `null`) that has its own `json` property. Missing `json`,
   `null`, arrays and non-plain objects reject with `InvalidResult`.
2. If `meta` is present it **MUST** be a plain object. If `meta.v` is present and
   is not `1`, or `meta.values` is present without `meta.v: 1`, reject with
   `InvalidResult`.
3. If `meta.values` is present it **MUST** be a metadata node array of length 1
   or 2 (`[string]` or `[string, plainObject]`), or a plain object mapping
   metadata paths to validated nodes. Other shapes reject with `InvalidResult`.
   Paths parse backslash escapes only for `\\` and `\.`; invalid escapes or paths
   reject with `InvalidMetaPath`.
4. Metadata nodes validate recursively. Tag lookup uses the fixed tag set.
   Unknown tags reject with `CustomTypeNotFound` (error metadata `tag`) when
   reached during restoration.
5. The `json` payload **MUST** be JSON-safe. A strict assertion scans it before
   restoration: non-JSON values (`Map`, `Set`, `Error`, `Date`, class instances,
   `undefined`, `NaN`, `-0`, `Infinity`, bigint, symbol, function, sparse array,
   cycles) reject with `InvalidJsonValue` at a JSON path such as `$.x.y`. Special
   values are valid only through their tags.
6. Tag payloads follow §5.3. Bad payloads reject with
   `InvalidCustomTypeValue` (`tag`). Unknown or malformed envelopes and tags
   never fall back to plain data.

**Reference caveat:** tag lookup is lazy during restoration. Metadata paths that
do not align with traversed array/object values (for example, pointing inside a
primitive or under a non-composite root) may be ignored, so an unknown tag on an
unreachable path may not reject. Writers **MUST** emit only paths identifying
actual tagged values. Deeper validation of unreachable metadata is an open
question (§9).

**Writing canonical envelopes:** writers **MUST** emit only `json` and optional
`meta` with `v: 1` and `values` in the shapes above. They **MUST** omit `meta`
when no tags occur, emit a root node for a root custom value, emit a path map for
nested tags, and escape `.` and `\` in keys. The reference reader ignores
unrecognized extra members on the envelope or `meta` when the required fields
are valid, and accepts either a root node or a path map. Writers **SHOULD NOT**
rely on extra members for v1 interoperability.

**Copy semantics:** encode and decode produce JSON-compatible copies. Shared
input references are encoded per occurrence and restored as distinct objects or
instances; reference identity is not preserved. Cycles reject. Own properties
named `constructor` or `__proto__` are handled as ordinary own data keys; the
reference decoder creates ordinary plain objects with `Object.prototype`.

### 5.3 The seven fixed tags

Tag names are fixed by v1 and appear in metadata nodes. For the object payloads
(`bigint`, `regexp`, `temporal`), the payload **MUST** be a plain object with
exactly the listed keys. Non-tagged finite numbers other than `-0` appear as
ordinary JSON numbers; tags and metadata apply only to these seven tagged values.

#### `date`

- **Runtime value:** `Date`.
- **`json` payload:** string.
- **Encode:** `value.toISOString()`. An invalid `Date` throws
  `InvalidCustomTypeValue` with `tag: "date"`.
- **Decode validation:** must be a string for which `new Date(v)` is valid and
  canonical (`new Date(v).toISOString() === v`, for example
  `2024-01-15T00:00:00.000Z`). Date-only strings and values without milliseconds
  are rejected, as are normalized invalid dates such as
  `2024-02-30T00:00:00.000Z`. Returns a `Date`.

#### `bigint`

- **Runtime value:** `bigint`.
- **`json` payload:** `TBigIntPayload`: `{negative:boolean,digits:string}`.
- **Encode:** `negative = value < 0n`, `digits = abs(value).toString()`. For
  example, `123n` becomes `{negative:false,digits:"123"}`, `-123n` has
  `negative` true, and `0n` has digits `"0"`.
- **Decode validation:** exact keys; `negative` must be boolean; `digits` must
  match `^(?:0|[1-9][0-9]*)$`; negative zero is rejected; returns `BigInt`. The
  payload is AQF-safe unsigned canonical decimal, and negative zero cannot occur.

#### `url`

- **Runtime value:** `URL`.
- **`json` payload:** string.
- **Encode:** `value.href`.
- **Decode validation:** a string accepted by `new URL(v)`. Invalid values throw
  `InvalidCustomTypeValue` with `tag: "url"`; returns a `URL`. The reference
  implementation does not require canonical `href` equality.

#### `regexp`

- **Runtime value:** `RegExp`.
- **`json` payload:** `TRegExpPayload`: `{source:string,flags:string}`.
- **Encode:** `{source:value.source,flags:value.flags}`.
- **Decode validation:** exact keys; both values must be strings;
  `new RegExp(source,flags)` must succeed; returns `RegExp`.

#### `number`

- **Runtime value:** `NaN`, `Infinity`, `-Infinity` or `-0`.
- **`json` payload:** `TSpecialNumberToken` string: `"NaN"`, `"Infinity"`,
  `"-Infinity"` or `"NegZero"`.
- **Encode:** map those four values, canonically encoding `-0` as `"NegZero"`.
- **Decode validation:** the payload must be one of those tokens (the reference
  also accepts `"-0"` for `-0`); other values throw `InvalidCustomTypeValue`
  with `tag: "number"`; returns the matching number, with `-0` checked via
  `Object.is`. `-0` must use the tag. Canonical encode emits `"NegZero"`, and
  decoders **SHOULD** accept both `"NegZero"` and `"-0"`.

#### `temporal`

- **Runtime value:** Temporal values of the eight `Temporal.*` kinds.
- **`json` payload:** `TTemporalPayload`: `{kind:TemporalTypeName,value:string}`.
- **Encode:** detect the kind from the runtime tag `[object Temporal.<Kind>]`
  and set `value = value.toString()`.
- **Decode validation:** exact keys; `kind` must be one of the eight names;
  `value` must be a string; restore via the available namespace constructor's
  `.from(value)`. A missing constructor or `from` throws `TemporalUnavailable`
  with `tag: "temporal"`; an invalid value or throwing `from` throws
  `InvalidCustomTypeValue` with `tag: "temporal"`.
- **Runtime detection:** encode detects Temporal values through
  `Object.prototype.toString`/`Symbol.toStringTag`, not `instanceof`. Any matching
  runtime tag with a valid `toString()` encodes. Decode needs a constructor: a
  configured `TWebCodecOptions.temporal` namespace takes precedence; otherwise
  the codec lazily uses `globalThis.Temporal`. No Temporal polyfill is imported
  at runtime. If the namespace or kind constructor with `.from` is unavailable,
  decode throws `TemporalUnavailable` (`tag: "temporal"` with `cause`). A throwing
  `from` throws `InvalidCustomTypeValue` (`tag: "temporal"`).

#### `undefined`

- **Runtime value:** `undefined`.
- **`json` payload:** `null`, tagged as `undefined`.
- **Encode:** `json: null` with the `undefined` tag.
- **Decode validation:** the payload **MUST** be exactly `null`. Other values
  throw `InvalidCustomTypeValue` with `tag: "undefined"`; returns `undefined`.
  This preserves explicit `undefined` presence in objects and arrays, unlike
  plain JSON, using a metadata path map as in §5.1.

### 5.4 Rejected values and strictness

On encode, the `"web"` codec runs a guard and a strict traversal:

- Plain JSON values are accepted and copied. The seven tagged runtime types are
  accepted subject to the rules in §5.3.
- Unsupported values reject with `InvalidJsonValue` and path metadata formatted
  as `$`, `$.prop`, `$["non-identifier"]` or `$[index]`. This includes `Map`,
  `Set`, `Error`, custom class instances, functions, symbols, plain objects that
  become non-JSON-safe, sparse array holes, and special values whose tags are
  disabled (the standard web codec enables them). Non-JSON values at a root
  custom payload are `InvalidSanitizedValue` (custom codecs only). `Map`, `Set`,
  `Error`, functions, symbols and custom classes are rejected, never coerced.
- Cycles during encode reject with `CycleDetected`; its structured error data
  contains the code only.
- On decode, the input `json` tree is strictly asserted JSON-safe before
  restoration. Non-JSON runtime objects in `json` — including `Map`, `Set`,
  `Error`, `Date`, class instances, `undefined`, `NaN`, `-0`, bigint, symbol,
  function, sparse array — and cycles reject with `InvalidJsonValue` (path
  metadata).

### 5.5 Limits and error codes

The `"web"` codec inherits guard defaults `maxDepth = 128` and
`maxNodes = 100_000`, configurable through `TWebCodecOptions`. The guard runs
iteratively before encode/restore on the value passed in; on decode this includes
the envelope, including `meta` when present. Exceeding a limit throws
`MaxDepthExceeded` or `MaxNodesExceeded` with `path`. Non-negative integer
validation of options fails construction with `InvalidCodecOptions`.

- `maxDepth` counts edges from the input root at depth `0`; it fails when
  `depth > maxDepth`.
- `maxNodes` counts every visited node occurrence, with the root starting at 1;
  it fails when `nodes > maxNodes`. Shared references count per occurrence/edge,
  but their children are traversed once.
- Paths use `$` for the root, `.key` for identifier-like keys, `["key"]`
  otherwise, and `[index]` for arrays (for example `$.json.a.b` during decode
  validation).

Codec errors carry structured data through the reference `CodecErreur` store:
`{ code, tag?, path? }` plus optional `cause`. Serialized error payloads contain
`message` and optional `code`; codec `tag`/`path` details appear inside `message`
when present
([core §6.7](specification.md#67-error-payloads-and-client-error-handling)).

| Code | Meaning with the web codec |
| --- | --- |
| `InvalidJsonValue` | `json` payload/tree is not strictly JSON-safe, an encode value is unsupported, or a sparse hole was found; optional `path`. |
| `InvalidResult` | Malformed envelope or metadata: missing `json`, bad `meta`/`v`, or invalid node/values shape. |
| `InvalidMetaPath` | Malformed metadata path escape or format; includes `path`. |
| `CustomTypeNotFound` | Metadata references an unknown or disabled tag; includes `tag`. |
| `InvalidCustomTypeValue` | A known tag has an invalid payload; includes `tag` and usually `cause`. |
| `CycleDetected` | Cycle in encode input. |
| `MaxDepthExceeded` / `MaxNodesExceeded` | Guard limit exceeded; includes `path`. |
| `TemporalUnavailable` | Temporal constructor/`from` unavailable during decode; `tag: "temporal"` and `cause`. |
| `InvalidCodecOptions` | Invalid options, such as negative or fractional limits (the reference also rejects an empty codec name). |
| `InvalidSanitizedValue` | Custom tag root payload is not JSON-safe (non-standard custom types only). |
| `DuplicateCustomType` / `InvalidCustomType` / `UnsupportedCustomType` | Custom codec descriptor/allow-list errors (non-standard custom codecs only). |
| `EncodeFailed` / `DecodeFailed` | Wrapper code for otherwise unclassified callback/operation failures. |

The reference implementation wraps unexpected errors in `CodecErreur`, preserving
existing codec errors, and reclassifies underlying JSON/zenjson errors into the
codes above. Unknown tags reached during restoration fail with
`CustomTypeNotFound` (see the §5.2 caveat).

## 6. Errors with codecs

### 6.1 Server error encoding with safe fallback

Error payloads have the core shape `{ message: string; code?: string }`
([core §6.7](specification.md#67-error-payloads-and-client-error-handling)).
Serialized payloads contain `message` and optional `code`; codec `tag`/`path`
text appears inside `message`. Responses use
`Content-Type: application/json`, or the same payload as SSE `error` event data
once streaming.

With `"json"` active (the default), error responses serialize
`JSON.stringify(payload)`, with fallback to
`{"message":"Internal server error"}` while preserving HTTP status.

With `"web"` active, the reference `encodeErrorPayload` tries, in order:

1. `JSON.stringify(codec.encode(payload))` if it is a string;
2. otherwise `JSON.stringify(payload)` (plain JSON fallback) if it is a string;
3. otherwise the literal `{"message":"Internal server error"}`.

Serialization exceptions are caught and fall through; the HTTP status is
preserved. Discovery errors (non-2xx or invalid discovery JSON) are plain JSON
and do not use this path.

### 6.2 Client error parsing

The reference client handles non-2xx endpoint responses like this:

1. Read the response text and try `JSON.parse`. If parsing fails, `body` is the
   raw text, the message falls back to `HTTP error! status: <status>`, and there
   is no `code`.
2. If JSON parsed successfully and `"web"` is active, try its `decode`. If that
   succeeds with a non-`undefined` value, use the decoded value as the error
   body; otherwise use the raw parsed value (`"json"` applies no transform).
   Extract non-empty string `message` and `code` from the decoded value, falling
   back to the raw parsed value. Decode errors are caught and leave the raw
   value.
3. Construct a transport error with `message` (extracted or fallback), `status`,
   `statusText`, optional `code`, `body` (decoded value or raw text/JSON) and the
   `Response`.
4. SSE `error` events use the same parse/decode/fallback extraction, but a stream
   error has no HTTP `status`, and an empty payload yields `Stream error`.

This design lets a web-codec client still read a plain JSON fallback error when
web decoding fails, and lets a server whose result encoding failed still return
a readable `500`.

## 7. Builtin wire representation

Builtins are schema vocabulary
([core §7](specification.md#7-builtins-and-schema-values)). Their wire
representation comes from the selected codec, based on runtime values. The twelve
standard schema builtins, plus runtime `undefined` (which the reference parser
treats as a runtime-only tag), map as follows:

| Builtin / value | `"web"` representation | Default `"json"` representation |
| --- | --- | --- |
| `Date` | tag `date` (§5.3) | ISO string via `toJSON`; runtime `Date` lost |
| `BigInt` | tag `bigint` | `JSON.stringify` throws; not representable |
| `URL` | tag `url` | Usually an href string; runtime `URL` lost |
| `RegExp` | tag `regexp` | Often `{}`; runtime `RegExp` lost |
| `Temporal.*` (eight kinds) | tag `temporal` with matching `kind` | Not preserved; may fail or lose runtime type |
| runtime `undefined` | tag `undefined` | Dropped as object property / `null` in array; not root JSON |

In the reference preset, standard builtins are validation-only: `Date`,
`BigInt`, `URL`, `RegExp` and Temporal values validate runtime instances, while
wire encoding is performed solely by ordinary JSON (`"json"` default) or active
`"web"` codec based on runtime values
([core §7.2](specification.md#72-standard-builtins)).

## 8. Codec conformance

Implementations using this extension follow the shared codec-name rules:
`"json"` is the default plain-JSON behavior, and the strict `"web"` codec is
optional. Implementations that do not support `"web"` do not advertise or
configure it and need not satisfy web-specific rules. Codec implementations must
also satisfy core server/client conformance
([core §8.3–§8.4](specification.md#83-server-conformance)).

### Server requirements

- **MUST** use only the closed v1 codec names `"json"` and `"web"`. Codec
  discovery contains `protocolVersion`, `api`, and optional `codec` and
  `getSupport`. Default `"json"` plain JSON may be advertised explicitly or by
  omitting `codec` (equivalent). `"web"` is optional but **MUST** be advertised
  when configured or used, and must apply consistently to arguments, results,
  stream items and codec-aware errors.
- **MUST** reject other configured or advertised names with
  `Unsupported codec "<name>" (expected "json" or "web")` (non-string or empty
  discovery values use §2.2).
- **MUST** implement strict envelope, metadata, tag and limit rules (§5) when
  using `"web"`. Error payloads **MUST** use codec-aware encoding with safe JSON
  fallback (§6.1); discovery errors remain plain JSON.
- **MUST** use ordinary JSON without an envelope transform when using `"json"`.
- **MUST** keep discovery plain JSON and unwrapped. **MUST NOT** emit custom tags
  or names, or promise serialization for custom builtins.
- **MUST** apply the selected codec (`"json"` identity/plain arguments or `"web"`
  active encoding) to AQF GET arguments for read endpoints (`query` and `stream`)
  when URL encoding is also implemented.

### Client requirements

- **MUST NOT** require discovery or `ApiTree` validation before direct calls.
- On discovery fetch, **MUST** parse plain JSON and validate in order:
  `protocolVersion`, then optional `codec` (absent preserved and treated as
  `"json"`; valid values `"json"`/`"web"`; non-string or empty uses the §2.2
  message; another string uses `Unsupported codec "<name>" (expected "json" or
  "web")`), then optional `getSupport`, then `api`. It need not validate `api`
  nodes or schema details.
- **MUST** support `"json"` default plain-JSON behavior and optional `"web"`
  through passed `TGPExecOptions.codec`: omitted means `"json"`, explicit
  `"json"` is plain JSON, and `"web"` uses the strict envelope. This applies to
  direct calls and error parsing. `getDiscovery` validates metadata only; direct
  functions never fetch or select a codec from discovery.
- **MUST** encode arguments once with the selected codec (`"json"` identity/plain
  arguments or `"web"` encoding), send a JSON `POST` body or permitted GET form
  for read endpoints (`query` and `stream`), and parse JSON responses or SSE
  items/errors with the selected codec.
- **MUST** handle errors with `"web"` decode and safe raw/plain fallback, and
  with plain JSON for `"json"`, distinguishing pre-stream statuses from SSE
  `error` events.
- **SHOULD** use bounded `maxDepth`/`maxNodes` (reference defaults 128 and
  100,000) and support Temporal restoration through an injected namespace or
  `globalThis.Temporal`, with clear `TemporalUnavailable` failures.
- **MUST NOT** rely on custom tags or codecs.
- **MUST NOT** cache discovery in the package client: `getDiscovery` fetches
  fresh discovery each call using `options.init`; direct `execQuery`,
  `execMutation` and `execStream` never fetch or refetch discovery.

## 9. Open questions

Ideas for future versions, not v1 behavior:

- **Metadata coverage:** should metadata paths and tags be validated even when
  unreachable or pointing inside non-composites? Reference lookup is lazy (§5.2).
- **Limits and extensibility:** should codec depth/node defaults be mandated or
  only recommended? How should limits be negotiated or validated, and how should
  versioned codecs or custom tags be advertised without breaking the closed v1
  set of codec names?
- **Canonicality:** should `url` decode require canonical `href` equality,
  should `regexp` flags have a canonical ordering, and should Temporal string
  validation be stricter?
- **Codec evolution:** how should multiple custom codecs in one API, capability
  negotiation and discovery of limits/features work beyond the closed two-name
  `codec` set?

## Appendix A. Codec reference implementation note

Checked against the `@dldc/ts-api` standard preset:

- **Default `"json"` behavior:** ordinary JSON serialization. Lower-level
  `src/codecs/json/mod.ts` provides reference JSON plumbing alongside the
  protocol name `"json"`.
- **Web codec and tags:** `src/codecs/web/mod.ts`,
  `src/codecs/web/customTypes.ts`; zenjson envelope/guard/errors in
  `src/codecs/zenjson/` (from `@dldc/zenjson`); builtins:
  `src/transports/web/builtins.ts` (`webBuiltins`/`standardBuiltins`).
- **Limits and defaults:** `src/codecs/zenjson/guard.ts`,
  `src/transports/web/constants.ts`; codec-aware errors:
  `src/transports/core/errors.ts`, `src/transports/web/{server,client}.ts`.

Reference defaults and leniencies (`ts-api` standard preset defaults to the
`"web"` codec, whereas TGP v1 defaults to `"json"`; depth/nodes `128`/`100000`;
leniency on missing request `Content-Type`; quoted messages; alternate `"-0"`
acceptance; `url` normalization) describe current `ts-api` behavior and may
change. TGP v1 standardizes the closed names `"json"` (default plain JSON) and
`"web"` (optional strict envelope).

Non-standard `ts-api` features outside TGP v1 include custom codec/type extension
APIs (`defineCustomType`, `customTypes`, `allowTags`, custom names), codec
overrides and direct lower-level codec/zenjson APIs. Core/AQF reference notes are
in [core Appendix A](specification.md#appendix-a-reference-implementation-note)
and [URL encoding Appendix A](url-encoding.md#appendix-a-url-encoding-reference-implementation-note).
