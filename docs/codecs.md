# Typed Graph Protocol — Version 1 Codec Specification

**Status:** early draft (protocol version 1).

**Scope:** codec extension to TGP v1 core: discovery `codec` field (`"json"`
default or `"web"`), `"json"` default plain-JSON behavior, optional `"web"`
strict envelope codec, codec-aware errors and builtin wire representation.

**Core:** [docs/specification.md](specification.md). **Companion:**
[docs/url-encoding.md](url-encoding.md) (optional `getSupport`/AQF GET encoding).

Implementation details (schema parser, validation engine, resolver, HTTP
framework) are outside the protocol. Normative language and JSON/data-model
conventions follow [core §1](specification.md#12-data-model-conventions).

## 1. Scope and conventions

The core defines discovery `{ protocolVersion: 1, api }` and plain JSON over
POST. This extension defines the closed v1 codec names `"json"` and `"web"`
(`TGPCodecName`) and optional top-level discovery `codec` (absent defaults to
`"json"`; explicit `"json"` is valid and equivalent to omission). `"json"` is
the default plain-JSON base behavior: ordinary JSON for arguments, results,
stream items and error payloads with no envelope transform. `"web"` is the
optional strict envelope codec; when active it applies to endpoint argument
arrays, results, stream items and codec-aware error payloads. Discovery is
always plain JSON. The [URL encoding specification](url-encoding.md) may also
add `getSupport`; combined discovery may be `{ protocolVersion, getSupport, codec, api }`.
Discovery is optional for calls: direct calls may configure `"json"`, `"web"` or
omit codec (default `"json"`) without fetching discovery, with the same
wire/error rules. Endpoint types, API tree, addressing, HTTP/SSE framing, status
codes, base limits, error shape and security remain core-defined.

## 2. Discovery and codec selection

### 2.1 Optional `codec` discovery field

This extension defines one optional top-level field: `codec: TGPCodecName`
(`"json" | "web"` in [`src/discovery.ts`](../src/discovery.ts)). It names the
endpoint codec for requests, responses, streams and codec-aware errors; it does
not apply to discovery. Missing `codec` defaults to `"json"` plain-JSON base;
explicit `"json"` is valid and equivalent to omitted; `"web"` selects the
optional strict envelope codec. If present, non-string or whitespace-only/empty
values are rejected with
`Invalid TGP discovery document: codec must be a non-empty string`, and any
string other than `"json"` or `"web"` is rejected with
`Unsupported codec "<name>" (expected "json" or "web")`. Servers **MUST NOT**
advertise another name in v1. Discovery carries the API graph plus optional
`codec`/`getSupport`; the closed two-name codec enum, `"web"` tags, endpoint types and
builtins vocabulary are fixed by the protocol version.

### 2.2 Discovery validation and codec selection

When fetching discovery, a client implementing this extension validates
`codec` in addition to core envelope/top-level checks
([core §5.3](specification.md#53-client-discovery-validation)). Direct calls
without discovery select the codec by `TGPExecOptions.codec` (`"json"` default
plain JSON or `"web"` strict envelope); omitted defaults to `"json"`. Rules:

1. Absent `codec` selects the default `"json"` plain-JSON base (valid core
   discovery; `parseDiscovery` preserves the absent field and treats it as
   `"json"`).
2. Present non-string, empty or whitespace-only `codec` → reject with
   `Invalid TGP discovery document: codec must be a non-empty string`.
3. Present string other than `"json"` or `"web"` → reject with
   `Unsupported codec "<name>" (expected "json" or "web")`.
4. Validation order is `protocolVersion`, `codec` when present, `getSupport` when
   present ([URL encoding §2](url-encoding.md#2-discovery-field-getsupport)), then
   `api`. Present `getSupport` must be `"never"`, `"emptyOnly"` or `"urlEncoded"`, else
   `Invalid TGP discovery document: getSupport must be "never", "emptyOnly" or "urlEncoded"`.

The package client supports both `"json"` (default) and optional `"web"`:
`execQuery`, `execMutation`, `execStream` use only passed
`TGPExecOptions.codec` (default `"json"`); `getDiscovery(baseUrl, options)`
validates discovery `codec` but does not configure direct calls. Never treat
empty/whitespace as absent, and **MUST NOT** silently fall back to `"json"`
when a fetched `codec` is present but invalid/unsupported.

### 2.3 Server codec configuration and closed enum

The server's endpoint codec is configured as `"json"` (default plain JSON) or
`"web"` (optional strict envelope) and advertised under the same name. For
`"json"`, discovery may omit `codec` or advertise explicit `"json"` (equivalent
to omitted). For `"web"`, the server **MUST** advertise `"web"` and use it for
all endpoint calls and codec-aware errors. Any other codec name or custom codec
implementation **MUST** be rejected before serving (reference message
`Unsupported codec "<name>" (expected "json" or "web")`). A core-only server
uses default `"json"` plain JSON and emits discovery without `codec`.

## 3. Codec model and application

### 3.1 Codec interface and closed codec names

The codec contract and web codec public API are defined normatively in source
files (the single source of truth):

- [`src/codec/web/index.ts`](../src/codec/web/index.ts): public functions and
  exports (`webCodecEncode`, `webCodecDecode`, `CodecErreur`,
  `createCodecError`, and re-exported types).
- [`src/codec/web/types.ts`](../src/codec/web/types.ts): `TCodec`,
  `TWebTagName`, `TWebCodecOptions`, payload types and wire envelope types.
- [`src/internal/codec-errors.ts`](../src/internal/codec-errors.ts): codec
  error types/store and `createCodecError`.
- [`src/internal/temporal.ts`](../src/internal/temporal.ts): Temporal types
  (`TEMPORAL_TYPE_NAMES`, `TTemporalTypeName`, `TTemporalConstructor`,
  `TTemporalNamespace`).

`webCodecEncode` and `webCodecDecode` default `options` to `{}` (reference
defaults `maxDepth = 128`, `maxNodes = 100_000`) and return/accept the JSON-safe
envelope value described in §5. TGP v1 standardizes exactly two codec names:

| Name | Codec | Requirement |
| --- | --- | --- |
| `"json"` | Default plain-JSON identity codec: ordinary JSON serialization with no envelope transform (§4) | Selected when discovery/direct `codec` is absent or omitted; explicit `"json"` is equivalent. Every conforming client/server **MUST** support it. |
| `"web"` | Optional strict envelope codec with seven fixed tags (§5) | A server advertising or configured with `"web"` **MUST** implement these rules; conforming codec clients **MUST** support it when handling web-codec endpoints/errors. |

Only `"json"` and `"web"` are valid TGP v1 codec names. Custom codecs, extra
tags, `"web"` with extra tags, or renamed/other codec names are not TGP v1. The
reference lower-level transport may expose custom-type APIs, but the standard
preset does not accept them or advertise them; v1 APIs **MUST NOT** rely on
custom tags/codecs for interoperability.

### 3.2 Application of the selected codec

With `"web"` active (advertised in discovery or configured for a direct call),
the same codec applies symmetrically to:

- query/mutation/stream argument arrays (`codec.encode(args)` on send,
  `codec.decode` on receive);
- result values (query/mutation JSON body; each SSE `message` item);
- SSE error data and non-streaming HTTP error payloads (codec-aware encoding
  with safe JSON fallback, §6);
- discovery itself, which is always plain JSON.

With `"json"` active (default when codec is absent; explicit `"json"`), none of
these envelope transformations apply; ordinary JSON plain-JSON base behavior
(§4) is used for all endpoint payloads.

## 4. Plain-JSON base behavior

`"json"` is the default codec name and plain-JSON base behavior. It is selected
when discovery omits `codec`, discovery has `"codec": "json"`, a direct call
omits `TGPExecOptions.codec`, or a direct call passes `codec: "json"`; explicit
`"json"` is equivalent to omission. Arguments, results, stream items and error
payloads use ordinary JSON serialization with standard
`JSON.stringify`/`JSON.parse`; encoding and decoding apply no envelope or
custom-value transform, only those JSON operations.

Consequences to account for:

| Value | `"json"` result / risk |
| --- | --- |
| strings, finite numbers, booleans, `null`, arrays, plain objects | Preserved/interoperable |
| `undefined` property | Dropped in objects; becomes `null` in arrays; not root JSON; not round-trip safe |
| `NaN`, `Infinity`, `-Infinity`, `-0` | Become `null` / `0`; lossy |
| `Date` | ISO string via `toJSON`; arrives as string |
| `BigInt` | `JSON.stringify` throws `TypeError` |
| `Map`, `Set`, `Error`, class instances | Enumerable own properties (often `{}`); prototype/runtime type lost |
| functions, symbols | Omitted in objects / `null` in arrays / `undefined` root |
| cycles | `JSON.stringify` throws |
| `toJSON` methods | Invoked, changing wire value |

`"json"` passes values through ordinary JSON "as-is" without rejecting non-JSON
runtime types, so runtime types may be lost and mismatch the discovered schema.
Servers **SHOULD** expose values representable as JSON in default `"json"` mode
and remain authoritative for schema validation.

## 5. Web strict codec

The `web` codec preserves plain JSON plus seven fixed tagged runtime types and
strictly rejects unsupported values.

### 5.1 Envelope

The wire value (and `webCodecDecode` input) is a JSON object whose shape is
defined by `TWebEnvelope` (with `TWebMetaNode` and `TWebMetaValues`) in
[`src/codec/web/types.ts`](../src/codec/web/types.ts).

- `json` **MUST** be strictly JSON-safe: `null`, string, boolean, finite number
  other than `-0`, dense arrays, plain objects whose enumerable values are
  JSON-safe; no `undefined`, `NaN`, `Infinity`, `-0`, bigint, symbol, function,
  Date/Map/Set/Error/class instance, sparse holes or cycles.
- `meta` **MUST** be omitted when no tagged values occur anywhere; ordinary
  values looking like tag names are never misinterpreted because metadata lives
  outside `json`. When present, `meta.v` **MUST** be number `1` and
  `meta.values` carries annotations; canonical writers include both `values`
  and `v: 1` (member order is not significant). The reference reader accepts
  `meta: {}` or `meta` containing only `v: 1` as an empty annotation set.
- `meta.values` shapes: a root metadata node `[tag]` or `[tag, children]`, or a
  plain object mapping relative paths from the root to metadata nodes, e.g.
  `{"at":["date"],"items.0":["undefined"]}`. Paths join object keys and numeric
  array indices with `.`; literal `.` and `\` in keys are escaped as `\.` and
  `\\`. A metadata node is `[typeName]` or `[typeName, children]` where
  `children` maps paths relative to that tagged value's payload. Standard v1
  tags emit `[tag]`; child maps are reserved for non-standard custom codec
  types.
- Plain values encode as `{ "json": ... }`; `meta` appears only when tagged
  values occur. Example:
  `new Date("2024-01-15T00:00:00.000Z")` →
  `{"json":"2024-01-15T00:00:00.000Z","meta":{"v":1,"values":["date"]}}`;
  `{ a: undefined, b: 1 }` →
  `{"json":{"a":null,"b":1},"meta":{"v":1,"values":{"a":["undefined"]}}}`;
  `[1, undefined, 2]` →
  `{"json":[1,null,2],"meta":{"v":1,"values":{"1":["undefined"]}}}`.

### 5.2 Envelope and metadata validation

On decode (and wire consumption), the reference `web` codec enforces:

1. Top level **MUST** be a plain object (`[object Object]` with prototype
   `Object.prototype` or `null`) with own `json` property; missing `json`,
   `null`, arrays and non-plain objects reject with `InvalidResult`.
2. Present `meta` **MUST** be plain object. If `meta.v` is present and not `1`,
   or `meta.values` is present without `meta.v: 1`, reject with `InvalidResult`.
3. Present `meta.values` **MUST** be a metadata node array of length 1 or 2
   (`[string]` or `[string, plainObject]`) or a plain object mapping metadata
   paths to validated nodes; other shapes reject with `InvalidResult`. Paths
   parse backslash escapes only for `\\` and `\.`; invalid escapes/paths reject
   with `InvalidMetaPath`.
4. Metadata nodes validate recursively. Tag lookup uses the fixed tag set;
   unknown tags reject with `CustomTypeNotFound` (error metadata `tag`) when
   reached during restoration.
5. The `json` payload **MUST** be JSON-safe (strict assertion scans before
   restoration): non-JSON values (`Map`, `Set`, `Error`, `Date`, class
   instances, `undefined`, `NaN`, `-0`, `Infinity`, bigint, symbol, function,
   sparse array, cycles) reject with `InvalidJsonValue` at a JSON path such as
   `$.x.y`. Special values are valid only through their tags.
6. Tag payloads follow §5.3; bad payloads reject with `InvalidCustomTypeValue`
   (`tag`). Unknown/malformed envelopes/tags never fall back to plain data.

**Reference caveat:** tag lookup is lazy during restoration. Metadata paths
that do not align with traversed array/object values (e.g. pointing inside a
primitive or under a non-composite root) may be ignored, so an unknown tag on
an unreachable path may not reject. Writers **MUST** emit only paths
identifying actual tagged values; deeper unreachable metadata validation is an
open question (§9).

**Writer/reader canonicality:** writers **MUST** emit only `json` and optional
`meta` with `v: 1` and `values` in the shapes above, omitting `meta` when no
tags occur, emitting a root node for a root custom value and path map for nested
tags, and escaping `.`/`\` in keys. The reference reader ignores unrecognized
extra members on envelope/`meta` if required fields are valid and accepts a
root node or path map. Writers **SHOULD NOT** rely on extra members for v1
interoperability.

**Copy semantics:** encode/decode produce JSON-compatible copies; shared input
references are encoded per occurrence and restored as distinct objects and
instances (reference identity is not preserved). Cycles reject. Own properties
named `constructor` or `__proto__` are handled as own data keys; the reference
decoder creates ordinary plain objects (`Object.prototype`).

### 5.3 The seven fixed tags

Tags are fixed by v1; their string names appear in metadata nodes. Object
payloads (`bigint`, `regexp`, `temporal`) **MUST** be plain objects with exactly
the listed keys. Non-tagged finite numbers other than `-0` appear as ordinary
JSON numbers; tags and metadata apply only to the seven tagged values in the
table.

| Tag | Runtime value | `json` payload | Encode | Decode validation |
| --- | --- | --- | --- | --- |
| `date` | `Date` | string | `value.toISOString()`; invalid Date throws `InvalidCustomTypeValue` (`tag: "date"`) | string; `new Date(v)` valid and canonical `new Date(v).toISOString() === v` (e.g. `2024-01-15T00:00:00.000Z`; date-only/no-milliseconds rejected); returns `Date` |
| `bigint` | `bigint` | `TBigIntPayload`: `{negative:boolean,digits:string}` | `negative = value < 0n`, `digits = abs(value).toString()` (`123n` → `{negative:false,digits:"123"}`, `-123n` negative true, `0n` digits `"0"`) | exact keys; `negative` boolean; `digits` matches `^(?:0\|[1-9][0-9]*)$`; negative zero rejected; returns `BigInt` |
| `url` | `URL` | string | `value.href` | string accepted by `new URL(v)`; invalid throws `InvalidCustomTypeValue` (`tag: "url"`); returns `URL` (reference does not require canonical `href` equality) |
| `regexp` | `RegExp` | `TRegExpPayload`: `{source:string,flags:string}` | `{source:value.source,flags:value.flags}` | exact keys, both strings, `new RegExp(source,flags)` must succeed; returns `RegExp` |
| `number` | `NaN`, `Infinity`, `-Infinity`, `-0` | `TSpecialNumberToken` string: `"NaN"`, `"Infinity"`, `"-Infinity"`, `"NegZero"` | map those four values (canonical `-0` → `"NegZero"`) | payload must be one of those tokens (reference also accepts `"-0"` for `-0`); other values throw `InvalidCustomTypeValue` (`tag: "number"`); returns number (`-0` via `Object.is`) |
| `temporal` | Temporal values of eight kinds | `TTemporalPayload`: `{kind:TemporalTypeName,value:string}` | detect kind from runtime tag `[object Temporal.<Kind>]`; `value = value.toString()` | exact keys; kind one of the eight names; value string; restore via available namespace constructor `namespace[kind].from(value)`; missing constructor/from → `TemporalUnavailable` (`tag: "temporal"`); invalid value/error → `InvalidCustomTypeValue` (`tag: "temporal"`) |
| `undefined` | `undefined` | `null` | `json: null` tagged `undefined` | payload **MUST** be exactly `null`; other values throw `InvalidCustomTypeValue` (`tag: "undefined"`); returns `undefined` |

Additional rules:

- `date` encode rejects invalid `Date`; decode rejects non-canonical forms
  (date-only, no milliseconds, normalized invalid dates like
  `2024-02-30T00:00:00.000Z`).
- `bigint` payload is AQF-safe unsigned canonical decimal; negative zero
  cannot occur.
- `number`: `-0` must use the tag; canonical encode emits `"NegZero"`, decoders
  **SHOULD** accept both `"NegZero"` and `"-0"`.
- `temporal`: encode detects Temporal values by `Object.prototype.toString`/
  `Symbol.toStringTag` tag, not `instanceof`; any matching runtime tag with
  valid `toString()` encodes. Decode needs a constructor: configured
  `TWebCodecOptions.temporal` namespace takes precedence, else codec lazily
  uses `globalThis.Temporal`. No Temporal polyfill is imported at runtime. If
  namespace/kind constructor with `.from` is unavailable, decode throws
  `TemporalUnavailable` (`tag: "temporal"` with `cause`); a throwing `from`
  throws `InvalidCustomTypeValue` (`tag: "temporal"`).
- `undefined` preserves explicit `undefined` presence in objects/arrays unlike
  plain JSON (metadata path map as in §5.1).

### 5.4 Rejected values and strictness

On encode, the web codec runs a guard and strict traversal:

- Plain JSON values are accepted/copied; the seven tagged runtime types are
  accepted with validation rules above.
- Unsupported values reject with `InvalidJsonValue` and path metadata formatted
  as `$`, `$.prop`, `$["non-identifier"]`, `$[index]`: `Map`, `Set`, `Error`,
  custom class instances, functions, symbols, plain objects that become
  non-JSON-safe, sparse array holes, and special values whose tags are disabled
  (standard web enables them). Non-JSON values at a root custom payload are
  `InvalidSanitizedValue` (custom codecs only). `Map`, `Set`, `Error`,
  functions, symbols and custom classes are rejected, never coerced.
- Cycles during encode reject with `CycleDetected`; its structured error data
  contains the code only.
- On decode, the input `json` tree is strictly asserted JSON-safe before
  restoration: non-JSON runtime objects in `json` (including `Map`, `Set`,
  `Error`, `Date`, class instances, `undefined`, `NaN`, `-0`, bigint, symbol,
  function, sparse array) and cycles reject with `InvalidJsonValue` (path
  metadata).

### 5.5 Limits and errors

- `web` inherits guard defaults `maxDepth = 128` and `maxNodes = 100_000`,
  configurable via `TWebCodecOptions`. The guard runs iteratively before
  encode/restore on the value passed in; on decode this includes the envelope
  (`meta` when present). Exceeding depth/nodes throws `MaxDepthExceeded`/
  `MaxNodesExceeded` with `path`. Non-negative integer validation of options
  fails construction with `InvalidCodecOptions`.
  - `maxDepth` counts edges from input root at depth 0; fail when
    `depth > maxDepth`.
  - `maxNodes` counts every visited node occurrence, root starting at 1; fail
    when `nodes > maxNodes`. Shared references count per occurrence/edge but
    their children are traversed once.
  - Paths use `$` root, `.key` for identifier-like keys, `["key"]` otherwise,
    `[index]` for arrays (e.g. `$.json.a.b` during decode validation).
- Codec errors carry structured data via reference `CodecErreur` store:
  `{ code, tag?, path? }` plus optional `cause`. Serialized error payloads
  contain `message` and optional `code`; codec `tag`/`path` detail appears inside
  `message` when present
  ([core §6.8](specification.md#68-error-payload-shape-and-base-encoding)).

| Code | Meaning with web codec |
| --- | --- |
| `InvalidJsonValue` | `json` payload/tree not strictly JSON-safe, unsupported encode value or sparse hole; optional `path` |
| `InvalidResult` | Malformed envelope or metadata (missing `json`, bad `meta`/`v`, invalid node/values shape) |
| `InvalidMetaPath` | Malformed metadata path escape/format; includes `path` |
| `CustomTypeNotFound` | Metadata references unknown/disabled tag; includes `tag` |
| `InvalidCustomTypeValue` | Known tag has invalid payload; includes `tag` and usually `cause` |
| `CycleDetected` | Cycle in encode input |
| `MaxDepthExceeded` / `MaxNodesExceeded` | Guard limit exceeded; includes `path` |
| `TemporalUnavailable` | Temporal constructor/`from` unavailable during decode; `tag: "temporal"` and `cause` |
| `InvalidCodecOptions` | Invalid options (e.g. negative/fractional limits; reference also empty codec name) |
| `InvalidSanitizedValue` | Custom tag root payload not JSON-safe (non-standard custom types only) |
| `DuplicateCustomType` / `InvalidCustomType` / `UnsupportedCustomType` | Custom codec descriptor/allow-list errors (non-standard custom codecs only) |
| `EncodeFailed` / `DecodeFailed` | Wrapper code for otherwise unclassified callback/operation failures |

The reference implementation wraps unexpected errors in `CodecErreur`
(preserving existing codec errors) and reclassifies underlying JSON/zenjson
errors into the codes above. Unknown tags reached during restoration fail with
`CustomTypeNotFound` (see §5.2 caveat).

## 6. Codec-aware errors

### 6.1 Server error encoding with safe fallback

Error payloads have core shape `{ message: string; code?: string }`
([core §6.8](specification.md#68-error-payload-shape-and-base-encoding));
serialized payloads contain `message` and optional `code`, with codec
`tag`/`path` text appearing inside `message`. Responses use
`Content-Type: application/json`, or the same payload as SSE `error` event data
once streaming.

With `"json"` active (default), error responses serialize
`JSON.stringify(payload)` with fallback to `{"message":"Internal server error"}`
preserving HTTP status. With `"web"` active, reference `encodeErrorPayload`
tries:

1. `JSON.stringify(codec.encode(payload))` if a string;
2. otherwise `JSON.stringify(payload)` (plain JSON fallback) if a string;
3. otherwise literal `{"message":"Internal server error"}`.

Serialization exceptions are caught and fall through; HTTP status is
preserved. Discovery errors (non-2xx/invalid discovery JSON) are plain JSON and
do not use this path.

### 6.2 Client error response parsing

Reference client handling of non-2xx endpoint responses:

1. Read response text; try `JSON.parse`. If it fails, body is raw text, message
   falls back to `HTTP error! status: <status>`, no `code`.
2. If parsed JSON and `web` is active and its `decode` succeeds with a
   non-`undefined` value, use decoded value as error body; otherwise use raw
   parsed value (`"json"` default applies no transform). Extract non-empty string
   `message`/`code` from decoded value, falling back to raw parsed value; decode
   errors are caught and leave raw value.
3. Construct transport error with `message` (extracted or fallback), `status`,
   `statusText`, optional `code`, `body` (decoded value or raw text/JSON) and
   `Response`.
4. SSE `error` events use the same parse/decode/fallback extraction, but have
   no HTTP `status` on the stream error and empty payload yields `Stream error`.

This allows a web-codec client to read a plain JSON fallback error even when
web decoding fails, and a server with failed result encoding still returns a
readable `500`.

## 7. Builtin wire representation

Builtins are schema vocabulary ([core §7](specification.md#7-builtins-and-schema-values));
the active encoding determines their wire representation from runtime values.
The twelve standard schema builtins (plus runtime `undefined`, which the
reference parser treats as a runtime-only tag):

| Builtin | `web` wire representation | `"json"` default representation |
| --- | --- | --- |
| `Date` | tag `date` (§5.3) | ISO string via `toJSON`; runtime `Date` lost |
| `BigInt` | tag `bigint` | `JSON.stringify` throws / not representable |
| `URL` | tag `url` | usually href string; runtime `URL` lost |
| `RegExp` | tag `regexp` | often `{}`; runtime `RegExp` lost |
| `Temporal.*` (eight kinds) | tag `temporal` with matching `kind` | not preserved; may fail or lose runtime type |
| runtime `undefined` | tag `undefined` | dropped as object property / `null` in array; not root JSON |

Standard builtins are validation-only in the reference preset: `Date`,
`BigInt`, `URL`, `RegExp` and Temporal validate runtime instances; wire encoding
is performed solely by ordinary JSON (`"json"` default) or active `"web"` codec
based on runtime values ([core §7.2](specification.md#72-standard-builtins)).

## 8. Codec conformance checklist

Implementations using this extension satisfy the shared codec-name rules;
`"json"` is the default plain-JSON behavior, while the strict `"web"` codec is
optional and implementations not supporting it do not advertise/configure
`"web"` and need not satisfy web-specific rules. Codec implementations must
also satisfy core server/client conformance
([core §8.3–§8.4](specification.md#83-server-conformance-checklist)).

- **Server MUST** use only closed v1 codec names `"json"` and `"web"` (codec
  discovery: `protocolVersion`, `api`; optional `codec` and `getSupport`). Default
  `"json"` plain-JSON behavior may be advertised explicitly or by omitting
  `codec` (equivalent); `"web"` is optional, **MUST** be advertised when
  configured/used, and applies consistently to arguments, results, stream items
  and codec-aware errors. Reject other configured or advertised names with
  `Unsupported codec "<name>" (expected "json" or "web")` (non-string/empty
  discovery values use §2.1). For `"web"`, implement strict
  envelope/metadata/tag/limits rules (§5); error payloads **MUST** use
  codec-aware encoding with safe JSON fallback (§6.1), and discovery errors
  remain plain JSON. For `"json"`, use ordinary JSON without envelope transform.
  Keep discovery plain JSON unwrapped. **MUST NOT** emit custom tags/names or
  promise custom builtin serialization. When URL encoding is also implemented,
  apply the selected codec (`"json"` identity/plain args or `"web"` active
  encoding) to AQF GET arguments for read endpoints (`query` and `stream`).
- **Client MUST NOT** require discovery/`ApiTree` validation before direct
  calls. On discovery fetch, **MUST** parse plain JSON, validate
  `protocolVersion`, then optional `codec` (absent preserved and treated as
  `"json"`; valid values `"json"`/`"web"`; invalid non-string/empty message;
  other string `Unsupported codec "<name>" (expected "json" or "web")`), then
  optional `getSupport`, then `api`; need not validate `api` nodes/schema. **MUST**
  support `"json"` default plain-JSON behavior and optional `"web"` via passed
  `TGPExecOptions.codec` (omitted defaults to `"json"`; explicit `"json"` is
  plain JSON; `"web"` uses strict envelope) for direct calls and error parsing;
  `getDiscovery` validates metadata only while direct functions never
  fetch/select codec from discovery. **MUST** encode arguments once with the
  selected codec (`"json"` identity/plain args or `"web"` encoding), send JSON
  POST body or permitted GET form for read endpoints (`query` and `stream`),
  parse JSON responses or SSE items/errors with selected codec; **MUST** handle
  errors with `"web"` decode and safe raw/plain fallback (and plain JSON for
  `"json"`), distinguishing pre-stream statuses from SSE `error` events.
  **SHOULD** use bounded `maxDepth`/`maxNodes` (reference defaults 128/100_000)
  and support Temporal restoration via injected namespace or
  `globalThis.Temporal` with clear `TemporalUnavailable` failures. **MUST NOT**
  rely on custom tags/codecs.
- The package client does not cache discovery: `getDiscovery` fetches fresh
  discovery each call using `options.init`; direct `execQuery`, `execMutation`
  and `execStream` never fetch/refetch discovery.

## 9. Open questions / next steps

Open for future versions, not v1 behavior:

- **Metadata coverage:** require validating metadata paths/tags even when
  unreachable or pointing inside non-composites (reference lookup is lazy,
  §5.2).
- **Limits/extensibility:** whether codec depth/node defaults are mandated or
  recommended, negotiation/validation of limits, and versioned codecs/custom
  tags/capability advertisement without breaking the closed v1 enum.
- **Canonicality:** whether `url` decode needs canonical `href` equality,
  `regexp` flags canonical ordering, and stricter Temporal string validation.
- **Codec evolution:** multiple custom codecs in one API, capability
  negotiation, discovery of limits/features beyond the closed two-name `codec`
  enum.

## Appendix A. Codec reference implementation note

Checked against the `@dldc/ts-api` standard preset:

- Default `"json"` codec behavior uses ordinary JSON serialization;
  lower-level `src/codecs/json/mod.ts` provides reference JSON plumbing alongside
  the protocol name `"json"`.
- Web codec/tags: `src/codecs/web/mod.ts`, `src/codecs/web/customTypes.ts`,
  zenjson envelope/guard/errors in `src/codecs/zenjson/` (from `@dldc/zenjson`);
  builtins: `src/transports/web/builtins.ts` (`webBuiltins`/`standardBuiltins`).
- Limits/defaults: `src/codecs/zenjson/guard.ts`, `src/transports/web/constants.ts`;
  codec-aware errors: `src/transports/core/errors.ts`,
  `src/transports/web/{server,client}.ts`.

Reference defaults/leniencies (`ts-api` standard preset default codec `"web"`,
whereas TGP v1 default codec is `"json"`; depth/nodes `128`/`100000`; missing
request `Content-Type` leniency; quoted messages; alternate `"-0"` acceptance;
`url` normalization) are current `ts-api` behavior subject to change. TGP v1
standardizes closed names `"json"` (default plain JSON) and `"web"` (optional
strict envelope). Non-standard ts-api features outside TGP v1: custom codec/type
extension APIs
(`defineCustomType`, `customTypes`, `allowTags`, custom names), codec overrides
and direct lower-level codec/zenjson APIs. Core/AQF reference notes are in
[core Appendix A](specification.md#appendix-a-reference-implementation-note) and
[URL encoding Appendix A](url-encoding.md#appendix-a-url-encoding-reference-implementation-note).
