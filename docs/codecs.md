# Typed Graph Protocol — Version 1 Codec Specification

**Status:** early draft (protocol version 1).

**Scope:** optional codec extension to the TGP v1 core protocol.

**Core specification:** [docs/specification.md](specification.md).

**Companion:** [docs/url-encoding.md](url-encoding.md) (optional GET mode
advertisement and AQF query encoding).

This specification defines the codec model, the optional discovery `codec` field,
the `"web"` codec, codec-aware error encoding, builtin wire representation under
codecs, and codec conformance requirements. Plain JSON is the core base protocol
default, not a named codec. This is an optional extension to the
[core protocol](specification.md): a server that does not advertise `codec`
uses the core plain-JSON base behaviour, and a core client does not require a
codec.

Implementation details (schema authoring language, parser, validation engine,
resolver system, HTTP framework, routing layer) are outside the protocol.

## 1. Scope and conventions

### 1.1 Relationship to core

- The [core specification](specification.md) defines discovery as
  `{ protocolVersion: 1, api }` and base transport as plain JSON over POST.
- This specification adds the optional top-level discovery field `codec`:
  when used, discovery is `{ protocolVersion: 1, codec, api }` with the only
  v1 codec name `"web"`.
- When discovery omits `codec`, the core plain-JSON base behaviour applies:
  arguments, results, stream items and error payloads use ordinary JSON
  serialization ([core §6.2](specification.md#62-base-request-summary)). Plain
  JSON is base protocol behavior, not a named codec.
- When discovery advertises `codec: "web"`, the `web` codec applies to endpoint
  argument arrays, results, stream items and codec-aware error payloads as
  defined here, while discovery itself remains plain JSON.
- The [URL encoding specification](url-encoding.md) may add the optional
  top-level `get` field; combined discovery may be
  `{ protocolVersion, get, codec, api }`. This specification defines only
  `codec`.
- Discovery is optional for endpoint calls. A direct call may select the `web`
  codec by client configuration without fetching discovery, or omit it to use
  the plain-JSON base; the same wire and error rules apply.
- Endpoint types, API tree structure, endpoint addressing, HTTP/SSE framing,
  status codes, base limits, error payload shape, and security/conformance
  basics remain defined by the core specification. Codec-specific additions are
  defined here.

### 1.2 Normative language and conventions

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**,
**SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **MAY** and **OPTIONAL** are to be
interpreted as described in RFC 2119 / RFC 8174 when, and only when, they appear
in all capitals. Requirements apply to servers and clients unless stated
otherwise. JSON and data-model conventions from
[core §1.2](specification.md#12-data-model-conventions) apply. Statements
labelled **Reference implementation:** are informative descriptions of current
`@dldc/ts-api` standard preset behaviour, not protocol requirements unless the
surrounding normative text says so.

## 2. Discovery and codec selection

### 2.1 Optional `codec` discovery field

When a server implements this codec specification, it advertises the selected
endpoint codec in the discovery document:

```ts
interface DiscoveryV1WithCodec {
  protocolVersion: 1;
  codec: "web";
  api: ApiTree;
}
```

```json
{
  "protocolVersion": 1,
  "codec": "web",
  "api": {
    "entries": [],
    "types": []
  }
}
```

| Field | Type | Rules |
| --- | --- | --- |
| `codec` | JSON string | Closed enum containing only `"web"`. It names the codec used for endpoint requests, responses, streams and codec-aware error payloads. It does **not** apply to discovery itself. Missing `codec` means the core plain-JSON base applies. If `codec` is present, non-string/empty/whitespace-only values are rejected with `Invalid TGP discovery document: codec must be a non-empty string`, and any string other than `"web"` (including `"json"`) is rejected with `Unsupported codec "<name>" (expected "web")`; servers **MUST NOT** advertise any other name in v1. |

The `codec` field is the only discovery field added by this specification.
Other companion specifications may add fields such as the URL encoding
specification's optional `get` (`"never" | "emptyOnly" | "urlEncoded"`); combined
discovery may be `{ protocolVersion, get, codec, api }`. Discovery remains
minimal: no codec implementation, custom type/tag list, builtins registry,
separate endpoint-type map or package version is included. The only v1 codec
name is `"web"`, its seven tags and behaviour are fixed by the protocol version
rather than repeated in discovery.

### 2.2 Discovery validation and codec selection

When a client implementing this specification fetches discovery, it validates
the optional `codec` field as part of discovery validation, in addition to the
core envelope/top-level checks in
[core §5.3](specification.md#53-client-discovery-validation). A client making a
direct call without discovery may select `"web"` by configuration or omit it for
the plain-JSON base instead; discovery is not required for endpoint calls.
Validation rules when discovery is fetched:

1. If `codec` is **absent** from discovery, the client uses plain-JSON base
   behaviour (no codec); this is valid core discovery.
2. If `codec` is present but not a string or is whitespace-only, reject with
   `Invalid TGP discovery document: codec must be a non-empty string`
   (reference message wording).
3. If `codec` is present and any string other than `"web"` (including `"json"`),
   reject with `Unsupported codec "<name>" (expected "web")` (reference message
   wording).
4. The validation order is `protocolVersion`, then `codec` when present, then
   `get` when present, then `api`. If `get` is present it **MUST** be exactly
   `"never"`, `"emptyOnly"` or `"urlEncoded"`; otherwise reject with
   `Invalid TGP discovery document: get must be "never", "emptyOnly" or "urlEncoded"`
   (see [URL encoding specification](url-encoding.md#2-discovery-field-get)).

The package client supports the `"web"` codec name. Its direct functions
`execQuery(baseUrl, path, args?, options?)`,
`execMutation(baseUrl, path, args?, options?)` and
`execStream(baseUrl, path, args?, options?)` use only the passed
`TGPExecOptions.codec` option (`"web"` or omitted for the plain-JSON base);
`getDiscovery(baseUrl, options)` validates the discovery document including
`codec` but does not configure direct-call behavior. An empty string or
whitespace-only value is never treated as the absent field. A client **MUST
NOT** silently fall back to plain-JSON behaviour when a fetched `codec` value is
present but invalid or unsupported.

### 2.3 Server codec configuration and closed enum

The server's endpoint codec is configured as the only v1 codec name, `"web"`,
when the extension is used (the reference standard preset uses `"web"` by
default), and the same name is advertised in discovery. Supplying any other
codec name (including `"json"`) or a custom codec implementation **MUST** be
rejected; the reference implementation rejects unsupported codec names/objects
with `Unsupported codec "<name>" (expected "web")` before serving. The server
**MUST** use the advertised `web` codec for all endpoint calls and codec-aware
error encoding. A core-only server does not accept a codec configuration and
emits discovery without `codec`, using the plain-JSON base.

## 3. Codec model and application

### 3.1 Codec interface and the web codec name

A codec is conceptually:

```ts
interface Codec {
  encode(value: unknown): unknown; // application value -> JSON-compatible value
  decode(value: unknown): unknown; // JSON-parsed value -> application value
}
```

TGP v1 standardizes exactly one codec name:

| Name | Codec | Support requirement |
| --- | --- | --- |
| `"web"` | Strict envelope codec with seven fixed value tags (§5) | Every conforming client implementing the codec extension **MUST** support it; a server advertising it **MUST** implement these exact rules. |

The plain-JSON base is not a named codec; its behavior is defined in §4.

### 3.2 Application of the selected codec

When the `web` codec is active (advertised in discovery or configured for a
direct call), the same selected codec applies
symmetrically to:

- query/mutation/stream argument arrays (`codec.encode(args)` on send /
  `codec.decode` on receive);
- successful result values (query/mutation JSON body; each stream SSE `message`
  data);
- SSE error event payloads and non-streaming HTTP error payloads (codec-aware
  encoding with safe JSON fallback, §6);
- not to discovery itself, which is always plain JSON.

When no codec is active, none of these codec transformations apply; the core
plain-JSON base behavior in §4 is used instead.

Custom codecs, custom wire types/tags and codec implementation overrides are
**not protocol extensions** in v1 and belong to non-standard usage. The
discovery `codec` field is a closed enum containing only `"web"`; `"web"` with
extra tags, `"json"`, or a renamed codec is not TGP v1. The reference
implementation exposes custom codec/custom type APIs through its lower-level
web transport/package exports, but the standard preset does not accept codec
implementations or custom type lists and never advertises them. A TGP v1 API
**MUST NOT** rely on custom tags or custom codecs for interoperability.

## 4. Plain-JSON base behavior

Plain JSON is the core base protocol behavior when no codec is active
(discovery omits `codec`, or a direct call omits a configured codec). TGP v1
does **not** define a named `"json"` codec; `"plain JSON"` is not a value of the
discovery `codec` field.

In base mode, endpoint argument arrays, results, stream items and error payloads
are ordinary JSON values with no codec envelope or metadata:

- Send serializes with standard `JSON.stringify` and receive parses with
  `JSON.parse`; there is no separate encode/decode traversal, validation,
  cycle/depth/node checking or copying layer.
- The JSON layer does the actual transformation, with standard JavaScript JSON
  semantics. Consequences clients/servers must account for:

| Application value | What plain JSON does | Result in base mode / risk |
| --- | --- | --- |
| Plain string, finite number, boolean, `null`, arrays, plain objects | Preserved | Interoperable |
| `undefined` as object property | Dropped by `JSON.stringify` | Property missing after decode; not round-trip safe. In an array, becomes `null`. |
| `NaN`, `Infinity`, `-Infinity` | Serialized as `null` by `JSON.stringify` | Lost; not round-trip safe. |
| `-0` | Serialized as `0` | Sign lost; not round-trip safe. |
| `Date` | Serialized via `toJSON` to ISO string | Arrives as string, not `Date`; can mismatch a schema expecting `Date`. |
| `BigInt` | `JSON.stringify` throws `TypeError` | Encode/serialization fails (server maps to `500`; error fallback). |
| `Map`, `Set`, `Error`, custom class instances | Serialize their enumerable own properties (often `{}`), losing prototype/runtime type | Arrives as plain object; TypeScript client type mismatch. |
| Functions, symbols | Omitted from objects, become `null` in arrays (or `undefined` at root) | Lost. |
| Cyclic objects | `JSON.stringify` throws | Fails. |
| `toJSON` methods | Invoked by JSON serialization | Changes wire value. |

Plain JSON therefore passes values through JSON "as-is": it does not throw for
non-JSON runtime types like `Map`, but those values lose their runtime type over
the wire, potentially creating a client type mismatch with the discovered
`ApiTree` type. TGP v1 servers **SHOULD** only expose values representable as
JSON in base mode. The server remains authoritative for schema validation.

## 5. Web strict codec

The `web` codec is a strict envelope codec. It preserves plain JSON plus seven
fixed custom-tag value types and rejects unsupported runtime values.

### 5.1 Envelope

The wire value (and the input to `decode`) is a JSON object:

```ts
interface WebEnvelope {
  json: JsonSafeValue;
  meta?: {
    v: 1;
    values?: MetaValues;
  };
}
```

- `json` is the encoded JSON-compatible representation of the value. It
  **MUST** itself be JSON-safe: `null`, string, boolean, finite number other
  than `-0`, dense arrays, and plain objects whose enumerable values are
  JSON-safe (no `undefined`, `NaN`, `Infinity`, `-0`, bigint, symbol, function,
  Date/Map/Set/Error/class instance, sparse holes or cycles).
- `meta` **MUST** be omitted when the value contains no custom-tagged values
  anywhere in the tree. Ordinary arrays/objects/strings that look like tag
  names are never misinterpreted because metadata lives outside `json`.
- When metadata is present, `meta.v` **MUST** be the number `1` and
  `meta.values` carries the annotations. Canonical encoding includes both
  `values` and `v: 1`; JSON member order is not semantically significant.
- `meta.values` has one of two shapes mirroring the composite structure:
  1. **Root custom value:** a metadata node `[tag]` or `[tag, children]` (for
     example `["date"]`).
  2. **Custom values inside a root composite:** a plain object mapping
     relative paths from the root to metadata nodes, for example
     `{"at": ["date"], "items.0": ["undefined"]}`. Paths use `.` between
     object keys and numeric array indices. Literal `.` and ``\`` characters
     in object keys are escaped in metadata paths with a backslash: `.` →
     `\.`, `\` → `\\`.
- A metadata node is an array `[typeName]` or `[typeName, children]` where
  `typeName` is a string tag and `children` (when present) is an object mapping
  paths relative to that custom value's payload to further metadata nodes.
  Standard v1 tags always have simple JSON payloads, so their nodes are
  `[tag]` with no children. (Children are relevant to non-standard/custom codec
  types, where a custom payload itself contains tagged values; TGP v1 standard
  tags do not use them.)
- Plain values encode as just `{ "json": ... }` with no `meta`.

Encode/decode examples:

| Value | Encoded envelope |
| --- | --- |
| `"hello"` | `{"json":"hello"}` |
| `42` | `{"json":42}` |
| `[1, "a", true, null]` | `{"json":[1,"a",true,null]}` |
| `{ a: 1 }` | `{"json":{"a":1}}` |
| `new Date("2024-01-15T00:00:00.000Z")` | `{"json":"2024-01-15T00:00:00.000Z","meta":{"v":1,"values":["date"]}}` |
| `{ a: undefined, b: 1 }` | `{"json":{"a":null,"b":1},"meta":{"v":1,"values":{"a":["undefined"]}}}` |
| `[1, undefined, 2]` | `{"json":[1,null,2],"meta":{"v":1,"values":{"1":["undefined"]}}}` |
| `{ at: Date(...), items: [undefined, 2n] }` | `{"json":{"at":"2024-01-15T00:00:00.000Z","items":[null,{"negative":false,"digits":"2"}]},"meta":{"v":1,"values":{"at":["date"],"items.0":["undefined"],"items.1":["bigint"]}}}` |

Decode examples: `web.decode(JSON.parse('{"json":"hello"}'))` → `"hello"`;
`web.decode(JSON.parse('{"json":"2024-01-15T00:00:00.000Z","meta":{"v":1,"values":["date"]}}'))`
→ `Date` instance; `web.decode(JSON.parse('{"json":[1,null,2],"meta":{"v":1,"values":{"1":["undefined"]}}}'))`
→ `[1, undefined, 2]`.

### 5.2 Envelope and metadata validation

On `decode` (and generally when consuming wire values), the reference `web`
codec enforces:

1. Top-level value **MUST** be a plain object (`[object Object]` with prototype
   `Object.prototype` or `null`) with an own `json` property. Missing `json`,
   `null`, arrays and non-plain objects are rejected with `CodecErreur` code
   `InvalidResult`.
2. If `meta` is present, it **MUST** be a plain object. If `meta.v` is present
   and not `1`, reject with `InvalidResult` (unsupported metadata version). If
   `meta.values` is present, `meta.v` **MUST** be `1`; otherwise reject with
   `InvalidResult`.
3. `meta.values` if present **MUST** be either:
   - a metadata node array of length 1 or 2 (`[typeName]` or
     `[typeName, children]`), where `typeName` is a string and `children` is a
     plain object; or
   - a plain object whose entries map metadata paths to validated metadata
     nodes.
   Any other shape (e.g. string, array length 3, non-string tag, non-object
   children) is rejected with `InvalidResult`. Every path is parsed with
   backslash escaping only for `\\` and `\.`; invalid escapes/paths reject with
   `InvalidMetaPath`.
4. Metadata nodes are validated recursively. Tags are looked up in the codec's
   fixed tag set; an unknown tag is rejected with `CustomTypeNotFound` (with
   `tag` in error metadata) when its node is reached during restoration.
5. The `json` payload **MUST** be JSON-safe (the strict assertion scans it
   before restoration copies it). Non-JSON trees (`Map`, `Set`, `Error`,
   `Date`, class instances, `undefined`, `NaN`, `-0`, `Infinity`, bigint,
   symbol, function, sparse array, cycles) are rejected with `InvalidJsonValue`
   at a JSON path (for example `$.x.y`). Note that `-0`, `NaN`, `Infinity`,
   `undefined`, etc. are valid only when represented by the corresponding
   fixed tag, not as raw `json` payload.
6. A tag node's payload is validated by the tag rules in §5.3; bad payloads
   reject with `InvalidCustomTypeValue` (with `tag`). Unknown/malformed
   envelopes/tags do not fall back to interpreting `json` as plain data.

**Reference path detail:** tag lookup in the reference engine is lazy: it
happens when restoration reaches the annotated value. Metadata paths that do not
align with a traversed array/object value (for example a path pointing inside a
primitive, or any path under a root that is not a composite) may therefore be
ignored, so an unknown tag on such an unreachable path is not rejected. Writers
**MUST** only emit metadata paths that identify actual tagged values; deeper
validation of unreachable metadata is an open question (§9).

**Canonical writer rules:** writers **MUST** emit only `json` and optional
`meta` with `v: 1` and `values` exactly as described; omit `meta` when no tags
occur; emit `meta.values` as a metadata node for a root custom value and as a
path map for tags nested in a composite; escape `.` and `\` in metadata keys.
The reference reader ignores unrecognized extra members on the envelope/meta
object if the required fields are valid, and accepts a `meta` object with no
`values` (or `meta: {}`) as no metadata; writers **SHOULD NOT** rely on extra
members for v1 interoperability. Reference decode also accepts `meta.values` as
a root node or path map and reconstructs any tree shape described by them.

**Copy semantics:** encode/decode produce JSON-compatible copies; shared
references in an input are encoded per occurrence and restored as distinct
objects/instances (reference identity is not preserved). Cycles are rejected.

### 5.3 The seven fixed tags

TGP v1 `"web"` defines exactly these seven tags. Each tag appears as the string
in metadata nodes; payloads are as follows. For tags with fixed object payloads
(`bigint`, `regexp`, `temporal`), the payload **MUST** be a plain object with
exactly the listed keys and no extras.

| Tag | JavaScript/runtime value | Wire payload in `json` | Encode rule | Decode validation |
| --- | --- | --- | --- | --- |
| `date` | `Date` | string | `value.toISOString()`; invalid Date throws `InvalidCustomTypeValue` (`tag: "date"`) | Must be string; `new Date(value)` must be valid; canonical check requires `new Date(value).toISOString() === value` (e.g. `2024-01-15T00:00:00.000Z`; date-only and no-milliseconds forms rejected). Returns `Date`. |
| `bigint` | `bigint` | object `{ "negative": boolean, "digits": string }` | `negative = value < 0n`; `digits = abs(value).toString()`; e.g `123n` → `{"negative":false,"digits":"123"}`, `-123n` → `{"negative":true,"digits":"123"}`, `0n` → `{"negative":false,"digits":"0"}` | Plain object with exact keys; `negative` boolean; `digits` string matching `^(?:0|[1-9][0-9]*)$` (no leading zeros, no sign, not empty); `negative:true,digits:"0"` rejected as non-canonical negative zero. Returns `BigInt`. |
| `url` | `URL` | string | `value.href` | Must be string accepted by `new URL(value)`; invalid URL throws `InvalidCustomTypeValue` (`tag: "url"`). Returns `URL` (reference does not require the string equal re-serialized `href`; it normalizes via `new URL`). |
| `regexp` | `RegExp` | object `{ "source": string, "flags": string }` | `{"source": value.source, "flags": value.flags}`; e.g `/ab+c/gi` → `{"source":"ab+c","flags":"gi"}` | Plain object with exact keys; both strings; `new RegExp(source, flags)` must succeed (valid pattern and flags; duplicate/invalid flags or bad pattern reject). Returns `RegExp`. |
| `number` | special `number`: `NaN`, `Infinity`, `-Infinity`, `-0` | string token | `NaN` → `"NaN"`, `Infinity` → `"Infinity"`, `-Infinity` → `"-Infinity"`, `-0` → `"NegZero"`. Ordinary finite numbers other than `-0` are plain JSON numbers with no tag/meta. | Payload must be one of `"NaN"`, `"Infinity"`, `"-Infinity"`, `"NegZero"`; the reference decoder also accepts the alternate token `"-0"` for `-0`. Any other string/number/null rejects with `InvalidCustomTypeValue` (`tag: "number"`). Returns corresponding number (`-0` checked with `Object.is`). |
| `temporal` | Temporal values of 8 kinds | object `{ "kind": TemporalKind, "value": string }` | `kind` detected from runtime tag `[object Temporal.<Kind>]`; `value = value.toString()`. `TemporalKind` is one of `Instant`, `ZonedDateTime`, `PlainDateTime`, `PlainDate`, `PlainTime`, `PlainYearMonth`, `PlainMonthDay`, `Duration`. | Plain object with exact keys; `kind` must be one of the eight names; `value` string; restores via available Temporal namespace constructor `namespace[kind].from(value)`. Missing constructor/from → `TemporalUnavailable` (`tag: "temporal"`); invalid value or constructor error → `InvalidCustomTypeValue` (`tag: "temporal"`). |
| `undefined` | `undefined` | `null` | `json: null` with tag `undefined` | Payload **MUST** be exactly `null`; booleans/numbers/strings/objects reject with `InvalidCustomTypeValue` (`tag: "undefined"`). Returns `undefined`. |

Additional tag notes:

- **`date`:** encode checks `Number.isNaN(value.getTime())` / `toISOString` and
  throws `InvalidCustomTypeValue` for invalid Date. `toISOString()` always uses
  UTC with milliseconds (`YYYY-MM-DDTHH:mm:ss.sssZ`); decode's canonical check
  rejects non-canonical strings such as `"2024-01-15"`,
  `"2024-01-15T00:00:00Z"` and normalized invalid dates like `"2024-02-30T00:00:00.000Z"`.
- **`bigint`:** payload is GET/AQF-safe (no huge decimal string ambiguity in
  metadata); `digits` is always unsigned canonical decimal; negative zero
  cannot occur.
- **`number`:** finite numbers outside the four special cases use ordinary JSON
  numbers. `-0` must use the tag because JSON serialization loses its sign;
  canonical encode emits `"NegZero"`; decoders **SHOULD** accept both
  `"NegZero"` and the reference-compatible alternate token `"-0"`.
- **`temporal`:** encode detects Temporal values by their `Symbol.toStringTag`/
  `Object.prototype.toString` tag, not by `instanceof`; any value with a valid
  `toString()` and matching tag is encoded. Decode needs an actual constructor:
  the configured Temporal namespace (server/client option) takes precedence;
  if none is configured, the codec lazily uses `globalThis.Temporal`. TGP/the
  reference implementation never imports a Temporal polyfill at runtime. If the
  namespace or requested kind's constructor with `.from` is unavailable, decode
  throws `CodecErreur` code `TemporalUnavailable` with `tag: "temporal"` and a
  cause; if `from` throws for a malformed value, it throws
  `InvalidCustomTypeValue` with `tag: "temporal"`.
- **`undefined`:** preserves presence of explicit `undefined` values in
  objects and arrays, unlike plain JSON. Example: `{a: undefined, b: 1}` encodes
  to `json: {a: null, b: 1}` plus metadata `{a: ["undefined"]}`; decode
  restores own property `a` with value `undefined`. `[1, undefined, 2]` uses
  metadata path `"1": ["undefined"]`.
- **Examples (encode → decode):**
  - date: `new Date("2024-01-15T00:00:00.000Z")` →
    `{"json":"2024-01-15T00:00:00.000Z","meta":{"v":1,"values":["date"]}}` →
    `Date`.
  - bigint: `123n` →
    `{"json":{"negative":false,"digits":"123"},"meta":{"v":1,"values":["bigint"]}}`
    → `123n`; `-123n` uses `{"negative":true,"digits":"123"}`.
  - url: `new URL("https://example.com/a?x=1")` →
    `{"json":"https://example.com/a?x=1","meta":{"v":1,"values":["url"]}}` →
    `URL`.
  - regexp: `/ab+c/gi` →
    `{"json":{"source":"ab+c","flags":"gi"},"meta":{"v":1,"values":["regexp"]}}`
    → `RegExp`.
  - number: `NaN` →
    `{"json":"NaN","meta":{"v":1,"values":["number"]}}` → `NaN`; `-0` →
    `{"json":"NegZero","meta":{"v":1,"values":["number"]}}` → `-0`;
    `Infinity`/`-Infinity` use `"Infinity"`/`"-Infinity"`.
  - temporal: `Temporal.PlainDate.from("2024-01-15")` →
    `{"json":{"kind":"PlainDate","value":"2024-01-15"},"meta":{"v":1,"values":["temporal"]}}`
    → `Temporal.PlainDate`.
  - undefined: `undefined` →
    `{"json":null,"meta":{"v":1,"values":["undefined"]}}` → `undefined`.

### 5.4 Rejected values and strictness

On `encode`, the `web` codec runs a guard and strict traversal:

- Plain JSON values are accepted and copied.
- The seven tagged runtime types are accepted (invalid `Date`/regexp/URL/
  Temporal payload checks apply as above).
- Unsupported values are rejected with `CodecErreur` code `InvalidJsonValue`
  (and `path` metadata pointing into the input tree, formatted as `$`,
  `$.prop`, `$["non-identifier"]`, `$[index]`). Examples:
  - `Map`, `Set`, `Error`, custom class instances, `Date`-unrelated class
    objects, functions, symbols → `InvalidJsonValue`;
  - plain object values that are not JSON-safe after custom-type matching,
    symbols, etc.;
  - sparse arrays (holes) → `InvalidJsonValue` at the hole's array index path;
  - `NaN`/`Infinity`/`-Infinity`/`-0`/`undefined` when their custom tags are
    disabled (standard `web` codec enables them);
  - non-JSON values at the root of a custom tag's sanitized payload (custom
    codecs only) → `InvalidSanitizedValue`.
- Cycles are detected during encode and rejected with `CodecErreur` code
  `CycleDetected` (no tag/path).
- `Map`, `Set`, `Error`, functions, symbols and custom classes are not
  serializable by standard `web`; they are rejected rather than coerced.
- On `decode`, the input `json` tree is strictly asserted to be JSON-safe before
  restoration; non-JSON runtime objects in `json` (including `Map`, `Set`,
  `Error`, `Date`, class instances, `undefined`, `NaN`, `-0`, bigint, symbol,
  function, sparse array) reject with `InvalidJsonValue`, and cycles in the
  input JSON tree also reject with `InvalidJsonValue` (at path metadata).
- Object own properties named `constructor` or `__proto__` are handled as own
  data keys during encode/decode; the reference decoder creates ordinary plain
  objects (with `Object.prototype`); shared references are duplicated.

### 5.5 Limits and errors

- The `web` codec inherits the guard defaults `maxDepth = 128` and
  `maxNodes = 100_000`, both configurable at codec construction. The guard runs
  iteratively before encode/restore on the value passed in; on decode that
  includes the envelope object itself (and `meta`, when present). Exceeding
  depth/nodes throws `CodecErreur` codes `MaxDepthExceeded` /
  `MaxNodesExceeded` with `path` metadata. Non-negative integer validation of
  these options fails construction with `InvalidCodecOptions`.
  - `maxDepth` counts edges from the outermost input value (depth 0 at root);
    exceeding `depth > maxDepth` fails.
  - `maxNodes` counts every visited node occurrence, starting at 1 for the
    root; exceeding `nodes > maxNodes` fails. Shared object references still
    count per occurrence/edge, while their children are traversed once.
  - Paths use `$` root, `.key` for identifier-like keys, `["key"]` otherwise,
    and `[index]` for arrays (e.g. `$.json.a.b` during decode validation).
- Codec errors carry structured data accessible via the reference error store
  `CodecErreur`: `{ code, tag?, path? }` plus an optional `cause` error. The
  standard wire error payload includes only `message` and `code`, not `tag` or
  `path` ([core §6.8](specification.md#68-error-payload-shape-and-base-encoding)
  and §6).

**`CodecErreur` code catalog** (reference codec error vocabulary; rows marked
non-standard arise only from custom codec configuration outside TGP v1):

| Code | Meaning / when seen with the `web` codec |
| --- | --- |
| `InvalidJsonValue` | A `json` payload/tree is not strictly JSON-safe, or encode input contains an unsupported runtime value or sparse-array hole. Includes optional `path`. |
| `InvalidResult` | Malformed web envelope or metadata structure; missing `json`, bad `meta`, unsupported metadata `v`, invalid metadata node/values shape. |
| `InvalidMetaPath` | Malformed metadata path escape/format; includes `path`. |
| `CustomTypeNotFound` | Metadata references a tag not enabled in the codec (unknown tag or disabled tag); includes `tag`. |
| `InvalidCustomTypeValue` | Payload for a known tag is invalid (bad date canonical form, bad bigint object, bad URL, bad regexp, bad number token, bad temporal object/value, non-null undefined payload); includes `tag` and usually `cause`. |
| `CycleDetected` | Cycle in value passed to encode. |
| `MaxDepthExceeded` | Value exceeds `maxDepth`; includes `path`. |
| `MaxNodesExceeded` | Value exceeds `maxNodes`; includes `path`. |
| `TemporalUnavailable` | Temporal constructor/`from` unavailable for requested kind during decode; includes `tag: "temporal"` and `cause`. |
| `InvalidCodecOptions` | Invalid codec construction options (e.g. negative/fractional `maxDepth`/`maxNodes`, empty codec name). Not a wire-data error; reference configuration error. |
| `InvalidSanitizedValue` | Custom tag's sanitized payload is not JSON-safe at root (non-standard custom types only). |
| `DuplicateCustomType` | Duplicate custom tag descriptors configured (non-standard custom codec only). |
| `InvalidCustomType` | Invalid custom type descriptor configured (non-standard custom codec only). |
| `UnsupportedCustomType` | `allowTags` requested an unregistered tag (non-standard custom codec only). |
| `EncodeFailed` / `DecodeFailed` | Wrapper code for unexpected failures during codec callbacks/operations when not otherwise classified. |

The reference implementation wraps unexpected callback/operation errors in
`CodecErreur` (preserving existing `CodecErreur` and reclassifying underlying
JSON/zenjson errors into the codes above). Unknown tags encountered during
restoration fail decode with `CustomTypeNotFound`; see §5.2 for the reference
caveat about unreachable metadata paths.

## 6. Codec-aware errors

### 6.1 Server error encoding with safe fallback

Endpoint error payloads have the core shape `{ message: string; code?: string }`
defined in
[core §6.8](specification.md#68-error-payload-shape-and-base-encoding). Only
`message` and `code` are serialized; structured fields such as codec `tag` or
`path` are not sent as separate members (their text may still appear inside
`message`). Error responses use `Content-Type: application/json`, unless the
response has already switched to SSE, where an `error` event carries the same
payload encoded as event data.

- **Codec-aware encoding with safe fallback:** the reference
  `encodeErrorPayload` tries in order:
  1. `JSON.stringify(codec.encode(payload))`; if the result is a string, use it.
  2. Otherwise `JSON.stringify(payload)` (plain JSON fallback); if that is a
     string, use it.
  3. Otherwise the literal JSON text `{"message":"Internal server error"}`.
  Exceptions thrown during either serialization attempt are caught and fall
  through to the next step. The HTTP status is preserved as originally selected.
- Discovery errors (non-2xx discovery, invalid discovery JSON) are plain JSON
  and do **not** use this codec-aware endpoint error path.
- When no codec is active, core base error serialization applies
  ([core §6.8](specification.md#68-error-payload-shape-and-base-encoding)).

### 6.2 Client error response parsing

**Client handling of non-2xx endpoint responses (reference semantics):**

1. Read response text; attempt `JSON.parse`. If parsing fails, body is the raw
   text; message falls back to `HTTP error! status: <status>`, no `code`.
2. If parsed JSON and the `web` codec is active and its `decode` succeeds with
   a non-`undefined` value, use that decoded value as the error body; otherwise
   use the raw parsed value (in plain-JSON base mode no decode is applied).
   Field extraction is attempted from the decoded value, falling back to the raw
   parsed value, taking non-empty string `message` / `code` fields. Decode
   errors are caught and leave the raw parsed value.
3. Construct a transport error with `message` (extracted `message` or
   `HTTP error! status: <status>`), `status`, `statusText`, optional `code`,
   `body` (decoded value or raw text/JSON) and the `Response` object.
4. For SSE `error` events, the same JSON-parse/codec-decode/fallback extraction
   applies, but there is no HTTP status on the resulting stream error (`status`
   is absent) and an empty payload yields `Stream error`.

This fallback means a client using the `web` codec can still read a plain JSON
fallback error object even when `web` decoding of it fails (the raw parsed
object is inspected), and a server whose result encoding fails still returns a
readable `500` payload.

## 7. Builtin wire representation

Builtins are schema vocabulary defined in
[core §7](specification.md#7-builtins-and-schema-values); builtin nodes carry no
wire representation. The active codec determines the wire representation from
runtime values. The standard preset defines twelve schema builtin names (plus
the runtime `undefined` tag, which is not a schema builtin):

| Builtin name | Role / schema meaning | `web` wire representation | Plain-JSON base representation |
| --- | --- | --- | --- |
| `Date` | JavaScript `Date` | Tag `date` (§5.3) | Ordinary JSON serialization (ISO string via `toJSON`; runtime `Date` lost) |
| `BigInt` | JavaScript `bigint` | Tag `bigint` (§5.3) | `JSON.stringify` throws / not representable |
| `URL` | `URL` object | Tag `url` (§5.3) | Ordinary JSON serialization (typically the href string; runtime `URL` lost) |
| `RegExp` | `RegExp` object | Tag `regexp` (§5.3) | Ordinary JSON serialization (often `{}`; runtime `RegExp` lost) |
| `Temporal.Instant`, `Temporal.ZonedDateTime`, `Temporal.PlainDateTime`, `Temporal.PlainDate`, `Temporal.PlainTime`, `Temporal.PlainYearMonth`, `Temporal.PlainMonthDay`, `Temporal.Duration` | Temporal values of the eight kinds | Tag `temporal` with `kind` matching the suffix (§5.3) | Not preserved (relies on ordinary JSON serialization; may fail or lose type) |
| (runtime `undefined`) | Not a schema builtin in the reference parser | Tag `undefined` (§5.3) | Dropped as an object property / becomes `null` in an array; not a JSON root value |

Standard builtins are validation-only: `Date`, `BigInt`, `URL`, `RegExp` and
Temporal builtins validate runtime instances. Wire encoding is still performed
solely by the active `web` codec based on runtime values. When no codec is
active, plain-JSON base serialization applies
([core §7.2](specification.md#72-standard-builtins)).

## 8. Codec conformance checklist

Implementations of the core protocol that do not support this extension do not
advertise `codec` and are not required to satisfy this checklist. Implementations
that do support codecs must also satisfy the corresponding core server/client
checklists in
[core §8.3–§8.4](specification.md#83-server-conformance-checklist).

### 8.1 Server conformance checklist

A conforming TGP v1 server implementing the codec extension:

- **MUST** advertise `codec` as exactly `"web"` in the plain-JSON discovery
  document. A codec-only server emits `protocolVersion`, `codec` and `api`; a
  server also implementing the URL encoding extension may additionally emit its
  optional `get` field per that specification. It **MUST NOT** advertise any
  other codec name, including `"json"`.
- **MUST** reject attempts to configure/serve a codec outside this closed enum
  (including `"json"`) before serving, and **MUST** use the advertised `web`
  codec consistently for argument arrays, results, stream items and codec-aware
  error payloads.
- **MUST** keep discovery itself plain JSON and independent of the endpoint
  codec; discovery **MUST NOT** be codec-wrapped.
- **MUST** implement the exact `"web"` strict codec rules, including envelope/
  metadata validation, the seven fixed tags, strict rejection of unsupported
  runtime values, and configurable `maxDepth`/`maxNodes` limits. The plain-JSON
  base behavior remains defined by §4 and is not advertised as a codec.
- **MUST** encode error payloads with the `web` codec and safe JSON fallback
  as in §6.1 (never fail to produce an error body), while discovery errors
  remain plain JSON.
- **MUST NOT** emit custom codec tags/custom codec names or promise
  serialization for custom builtins in v1; `"web"` with extra tags, `"json"`,
  or a renamed codec is not TGP v1.
- If the [URL encoding specification](url-encoding.md) is also implemented,
  **MUST** apply the advertised `web` codec when encoding/decoding AQF GET query
  arguments in `urlEncoded` mode and satisfy its conformance checklist.

### 8.2 Client conformance checklist

A conforming TGP v1 client implementing the codec extension:

- **MUST NOT** be required to fetch discovery or validate the `ApiTree` schema
  before a direct endpoint call. When fetching discovery, it **MUST** parse it
  as plain JSON, validate `protocolVersion` and top-level fields per core, and
  validate optional `codec`: absence selects plain-JSON base behaviour; if
  present non-string/empty values **MUST** be rejected with
  `Invalid TGP discovery document: codec must be a non-empty string`, and any
  string other than `"web"` (including `"json"`) **MUST** be rejected with
  `Unsupported codec "<name>" (expected "web")`. It **MUST** also validate
  optional `get` per the [URL encoding specification](url-encoding.md#2-discovery-field-get)
  between `codec` and `api`; validation order is `protocolVersion`, then
  `codec` when present, then `get` when present, then `api`. It is not required
  to validate `api` nodes or schema details.
- **MUST** support the `"web"` codec and use the passed `TGPExecOptions.codec`
  option (`"web"`, or omitted for the plain-JSON base) for direct endpoint calls
  and codec-aware error payloads; discovery is always parsed as plain JSON. The
  package client's `getDiscovery(baseUrl, options)` validates optional `codec`
  metadata, while its direct functions `execQuery`, `execMutation` and
  `execStream` never fetch discovery or select a codec from it.
- **MUST** encode the arguments array once with the configured `web` codec (or
  use plain JSON in base mode), send it as JSON text in POST bodies (or the GET
  form allowed by the URL encoding specification and the configured `getMode`
  option), parse JSON endpoint responses with the active encoding, and decode
  SSE item/error data with the active encoding.
- **MUST** handle HTTP error responses by decoding with the `web` codec when
  active and safely falling back to raw parsed/plain JSON `{ message, code? }`
  extraction; **SHOULD** surface transport status, message, optional code and
  body. For streams, distinguish pre-stream HTTP status errors from SSE `error`
  events as specified in core and §6.2.
- The package client does not cache discovery or retain client state:
  `getDiscovery(baseUrl, options)` fetches fresh discovery on every call using
  `options.init`, and direct `execQuery(baseUrl, path, args?, options?)`,
  `execMutation(baseUrl, path, args?, options?)` and
  `execStream(baseUrl, path, args?, options?)` calls never fetch discovery or
  refetch discovery after endpoint errors. It **SHOULD** use bounded web codec
  limits (reference defaults `maxDepth = 128`, `maxNodes = 100000`) and support
  Temporal restoration via an injected namespace or `globalThis.Temporal` with
  clear `TemporalUnavailable` failures.
- **MUST NOT** rely on non-standard custom tags, custom codecs or codec
  implementation overrides for v1 interoperability.

## 9. Open questions / next steps

The following are deliberately left open for future protocol versions; they
are **not** v1 behavior or requirements:

- **Web codec metadata coverage:** require validation of metadata paths and tags
  even when a path is unreachable or points inside a non-composite; the
  reference engine currently looks up tags lazily during restoration (§5.2).
- **Codec limits and extensibility:** whether codec depth/node defaults are
  protocol-mandated or recommended; how clients negotiate/validate limits;
  whether future versions allow versioned codecs/custom tags/capability
  advertisement without breaking the closed v1 enum.
- **URL/regexp/Temporal canonicality:** whether `url` decoded values should
  require canonical `URL.href` equality, whether `regexp` flags canonical order
  should be enforced, and whether Temporal serialization strings should have
  stricter canonical validation beyond constructor `from`.
- **Codec selection evolution:** whether future versions need codec capability
  negotiation, multiple codecs in one API, or a discovery mechanism for codec
  limits and feature support beyond the closed `codec` field.

## Appendix A. Codec reference implementation note

The protocol rules in this draft were checked against the `@dldc/ts-api`
standard preset:

| Codec concept | Reference implementation location/behavior |
| --- | --- |
| Plain-JSON base behavior | Ordinary JSON serialization is core base behavior, not a TGP v1 named codec; the reference implementation's lower-level `src/codecs/json/mod.ts` helper is not advertised as a TGP v1 codec name |
| Web codec and tags | `src/codecs/web/mod.ts`, `src/codecs/web/customTypes.ts`, `src/codecs/zenjson/{mod,guard,errors}.ts` (zenjson envelope/metadata engine), `node_modules @dldc/zenjson` |
| Standard preset codec/builtins wiring | `src/standard/codecs.ts` (`standardBuiltins` alias from `webBuiltins`), `src/transports/web/builtins.ts` |
| Codec limits/defaults | `src/codecs/zenjson/guard.ts`, `src/transports/web/constants.ts` (shared transport defaults; AQF details are in the [URL encoding specification](url-encoding.md#appendix-a-url-encoding-reference-implementation-note)) |
| Codec-aware errors | `src/transports/core/errors.ts`, `src/transports/web/server.ts`, `src/transports/web/client.ts` (error encoding/decoding with codec/fallback) |

Reference-implementation defaults and configurable knobs noted in this
specification (reference default codec `"web"`; web codec depth/nodes
`128`/`100000`; leniency toward missing request `Content-Type`; reference error
message wording where quoted; alternate `"-0"` number token acceptance; `url`
decode normalization) are current `ts-api` behavior. The TGP v1 codec extension
standardizes only the `"web"` codec name; plain JSON is core base behavior, and
the optional `get` discovery field belongs to the URL encoding companion. These
reference details are subject to change as the protocol standard matures;
implementations should rely on the normative requirements and watch for
protocol-version changes.

Non-standard ts-api features deliberately **outside** TGP v1: custom codec/
custom type extension APIs (`defineCustomType`, `customTypes`, `allowTags`,
custom codec names), codec implementation overrides, and direct use of
lower-level codec/zenjson APIs. They are useful for building implementations and
non-standard servers, but are not advertised through TGP v1 discovery and are
not portable protocol extensions. Core discovery/transport details and shared
non-standard schema/resolver notes appear in the
[core specification Appendix A](specification.md#appendix-a-reference-implementation-note);
AQF implementation notes appear in the
[URL encoding specification](url-encoding.md#appendix-a-url-encoding-reference-implementation-note).