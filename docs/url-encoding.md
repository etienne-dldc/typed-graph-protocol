# Typed Graph Protocol — Version 1 URL Encoding Specification

**Status:** early draft (protocol version 1).

**Scope:** optional GET mode advertisement (`get`) and AQF GET query encoding
for TGP v1 query endpoints.

**Core specification:** [docs/specification.md](specification.md).

**Companion:** [docs/codecs.md](codecs.md) (optional codec extension).

This specification defines an optional extension to the
[core TGP v1 protocol](specification.md). It defines an optional top-level
discovery field `get` advertising GET support for **query** endpoints
(`"never"`, `"emptyOnly"` or `"urlEncoded"`; absent defaults to `"never"`), and
the AQF-encoded `GET` request form used in `urlEncoded` mode with a client-side
round-trip check and a `POST` fallback. Query endpoints still accept `POST`;
mutations and stream endpoints remain `POST`-only. When the codec extension is
in use, AQF GET query arguments encode `codec.encode(args)`; in plain-JSON base
mode they encode the plain arguments array with AQF.

## 1. Scope and relationship to core

- **Core base:** query, mutation and stream endpoints all use `POST`; query and
  mutation bodies are JSON text of the arguments array; core discovery is
  `{ protocolVersion: 1, api }` and does not require `codec` or `get`
  ([core §6.2](specification.md#62-base-request-summary)).
- **This extension:** adds the optional top-level discovery field `get`
  (§2). In `emptyOnly` mode a server accepts `GET` on **query** endpoints only
  when called with zero arguments and no query string; in `urlEncoded` mode it
  accepts `GET` with the URL query string carrying
  `AQF(codec.encode(args))` when a codec is active (advertised in discovery or
  configured for a direct call), or `AQF(args)` in plain-JSON base mode. Query
  endpoints still accept `POST`; mutations and streams remain `POST`-only.
  Discovery is optional for calls; direct callers supply the query call form,
  active GET mode and active encoding without fetching discovery.
- **Codec companion:** the optional [Codec specification](codecs.md) defines
  the `codec` discovery field and `codec.encode`/`codec.decode`. This
  specification does not change codec rules, endpoint types, API tree shape,
  results, stream item encoding or codec-aware error encoding. It adds the
  `get` discovery field, GET query modes and the AQF GET request form with its
  URL-size limit/error.
- **Endpoint type and discovery:** endpoint types are declared by
  `ApiEndpoint.type` and discovery is `{ protocolVersion: 1, api }` (plus
  optional `codec` and/or `get` when the companion extensions are used;
  combined shape `{ protocolVersion, get, codec, api }`); see
  [core §3](specification.md#3-typed-graph-model),
  [core §4](specification.md#4-endpoint-types-and-transport-rules) and
  [core §5](specification.md#5-discovery).
- **Extension advertisement:** the `get` field advertises GET support for
  query endpoints as defined in §2. Core-only servers emit only
  `protocolVersion` and `api`; servers supporting this extension advertise a
  valid `get` mode or omit it to mean `"never"`.

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**,
**SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **MAY** and **OPTIONAL** are to be
interpreted as described in RFC 2119 / RFC 8174 when, and only when, they appear
in all capitals. JSON and data-model conventions from
[core §1.2](specification.md#12-data-model-conventions) apply. Statements
labelled **Reference implementation:** are informative descriptions of current
`@dldc/ts-api` standard preset behaviour, not protocol requirements unless the
surrounding normative text says so.

## 2. Discovery field: get

This specification defines one optional top-level discovery companion field,
`get`, advertising how query endpoints may be called with `GET`:

```ts
type TGPGetMode = "never" | "emptyOnly" | "urlEncoded";

interface DiscoveryV1WithGet {
  protocolVersion: 1;
  get?: TGPGetMode;
  api: ApiTree;
}
```

When combined with the codec companion, discovery may be:

```ts
interface DiscoveryV1WithGetAndCodec {
  protocolVersion: 1;
  get?: TGPGetMode;
  codec?: "web";
  api: ApiTree;
}
```

```json
{
  "protocolVersion": 1,
  "get": "urlEncoded",
  "codec": "web",
  "api": {
    "entries": [],
    "types": []
  }
}
```

| Field | Type | Rules |
| --- | --- | --- |
| `get` | JSON string, optional | Closed enum: exactly `"never"`, `"emptyOnly"` or `"urlEncoded"`. Absent means `"never"`. If present, clients **MUST** reject any non-string or other value with `Invalid TGP discovery document: get must be "never", "emptyOnly" or "urlEncoded"`. Servers **MUST NOT** advertise any other value in v1. Does not apply to discovery requests themselves. |

| `get` value | Client/server semantics |
| --- | --- |
| `"never"` (or absent) | GET is not supported for query endpoints; query endpoints are `POST`-only and core `405` semantics and message wording apply (`Query endpoints only accept POST requests`). |
| `"emptyOnly"` | GET is supported only for query endpoints called with zero arguments (empty args array). A client using GET sends `GET <endpointUrl>` with no query string; non-empty arguments use `POST`. A server accepts GET only with an absent or empty query string and **MUST** reject GET with a non-empty query string as a `400` JSON error payload `{ message, code? }` using message `GET requests in emptyOnly mode must not include a query string` (protocol wording). |
| `"urlEncoded"` | GET is supported for query endpoints using AQF-encoded active-codec or plain arguments, with encode-once self-check, URL limits and POST fallback (§4). Missing or empty query on the server means `[]`. |

- **Minimal discovery:** core discovery remains `{ protocolVersion: 1, api }`. A
  core-only server **MUST** emit only `protocolVersion` and `api`;
  `get: "never"` **MAY** be emitted explicitly by a server implementing this
  extension. Companion fields are optional; a server implementing both
  companions may emit the combined shape `{ protocolVersion, get, codec, api }`.
- **Discovery metadata:** a client fetching discovery can inspect the optional
  `get` field; absent `get` means `"never"`. The package client's direct
  functions do not derive their GET mode from discovery metadata. Clients
  **MAY** always choose `POST` instead of GET even when the advertised mode
  allows GET.
- **Direct-call mode:** direct callers configure the GET mode out of band via
  the npm package's `TGPExecOptions.getMode?: TGPGetMode` option (default
  `"never"`). The discovery document field is named `get`; the client execution
  option is named `getMode`. `execQuery(baseUrl, path, args?, options?)` uses
  only the passed `getMode` option and never fetches discovery. Direct callers
  choose `"emptyOnly"` or `"urlEncoded"` explicitly to use GET.
- **Validation:** when `get` is fetched in discovery and is present, it **MUST**
  be exactly one of the three strings; otherwise the client **MUST** reject
  discovery with
  `Invalid TGP discovery document: get must be "never", "emptyOnly" or "urlEncoded"`.
  Absent `get` is valid and defaults to `"never"`. Validation order is
  `protocolVersion`, then `codec` when present, then `get` when present, then
  `api`.

The `get` discovery field is a TGP v1 protocol addition. The `@dldc/ts-api`
standard preset reference provides AQF/URL-encoding behavior but does not
advertise a `get` discovery field (Appendix A).

## 3. GET query value and AQF

### 3.1 Overview and wire value

Short query calls may encode the **arguments value** (the plain arguments array
in base mode, or the codec-encoded arguments value when a codec is active — that
is, advertised in discovery or configured for a direct call; never an object
with `path`) into the URL query string using **AQF**, the AQF mode of JSONURL.
AQF is a compact, URL-oriented text syntax for JSON-compatible values. It is
not JSON: where JSON uses quote characters and brackets, AQF uses `(...)`
composites, `:` for object keys, `,` for separation and `!` escapes.

The GET wire value is:

```
AQF( codec.encode(args) )   when a codec is active (advertised or configured)
AQF( args )                 in plain-JSON base mode (no codec)
```

Examples with arguments `["foo", 123]`:

1. **Plain-JSON base:** `args` is `["foo", 123]`; AQF → `(foo,123)`; request
   `GET /api/Graph.aQuery?(foo,123)`.
2. **`web` codec:** `codec.encode(["foo", 123])` →
   `{"json":["foo", 123]}` (plain JSON inside the web envelope; no `meta`
   because there are no custom values); AQF → `(json:(foo,123))`; request
   `GET /api/Graph.aQuery?(json:(foo,123))`.

The server parses the query with AQF and obtains the arguments array: in base
mode the parsed value must itself be an array; with an active codec it
applies `codec.decode` to the parsed value. In the `web` example, AQF yields
`{"json":["foo",123]}` and `web` decode yields `["foo", 123]`.

For a `Date` argument with the `web` codec:

```json
{ "json": ["2024-01-15T00:00:00.000Z"], "meta": { "values": { "0": ["date"] }, "v": 1 } }
```

AQF is `(json:(2024-01-15T00!:00!:00.000Z),meta:(values:(0:(date)),v:1))` (the
colon characters in the ISO timestamp and metadata node are escaped as `!:`;
object key `0` is a string key; see examples below).

In plain-JSON base mode (no codec active), `args` is used as-is: arguments
`["foo", 123]` encode to `["foo", 123]`, AQF `(foo,123)`, and server AQF parse
yields `["foo", 123]`.

### 3.2 Encoding rules (canonical AQF output)

The AQF stringifier (`stringifyJsonURL`) works on the JSON-compatible value it
is given: the result of codec encoding when a codec is active, or the plain
arguments array in base mode. It has these rules:

| Input value | AQF output | Notes |
| --- | --- | --- |
| `null` | `null` | |
| `true` / `false` | `true` / `false` | |
| number `n` (finite, normal) | `String(n)` | e.g. `123`, `-1.5`; actual numbers use JavaScript number stringification (`String(1e21)` → `"1e+21"`, etc.). `-0` has no JSON-safe representation here and is handled by the `web` codec's `number` tag before reaching AQF. |
| `undefined` | root: `undefined` (no string); inside array/object: `null` | Not JSON; with the `web` codec active the codec handles `undefined` first (web tag); otherwise the GET self-check will reject lossy encoding and fall back to POST. |
| `function` | root: `(:)`; skipped as array element/object member | Non-JSON; GET self-check catches lossy cases. |
| `bigint` / `symbol` | throws `TypeError` | Client self-check treats stringify failure as GET fallback. |
| array | `()` when empty; `(v1,v2,...)` | Sparse holes and functions are skipped by reference stringifier; `undefined`/`null` elements become `null`; cyclic arrays throw. |
| object | `(:)` when empty; `(k1:v1,k2:v2,...)` | Own enumerable string keys in JS enumeration order; functions skipped; `undefined`/`null` member values become `null`; cyclic objects throw. Keys use the string/key rules below. |

Strings use these exact rules (`stringifyString(text, isKey)`):

1. **Empty string** → `!e` (for both values and keys).
2. **Literal/number-looking strings:** if `text` is `"true"`, `"false"`,
   `"null"`, or matches `^-?\d+(?:\.\d+)?(?:[eE][-]?\d+)?$`:
   - as an **object key**: emit `text` unchanged (object keys are always parsed
     as strings by the grammar);
   - as a **value**: prefix with `!` (`!true`, `!false`, `!null`, `!0`, `!-1`,
     `!-1.5`).
3. **Plus-exponent strings:** if `text` matches
   `^-?\d+(?:\.\d+)?[eE]\+\d+$` (e.g. `1e+3`, `-1.0e+3`), replace the first `+`
   with `!+` (e.g. `1e!+3`, `-1.0e!+3`).
4. **Space-exponent strings:** if `text` matches
   `^-?\d+(?:\.\d+)?[eE] \d+$` (e.g. `1e 3`, `-1e 3`), prefix `!` and replace
   the space with `+` (e.g. `!1e+3`, `!-1e+3`).
5. **Everything else:** percent-encode like `encodeURIComponent`, then apply
   AQF literal escapes:

   | Encoded form / character | Replacement |
   | --- | --- |
   | `%20` (space) | `+` |
   | `!` or `%21` | `!!` |
   | `%24` | `$` |
   | `(` or `%28` | `!(` |
   | `)` or `%29` | `!)` |
   | `+` or `%2B` | `!+` |
   | `,` or `%2C` | `!,` |
   | `:` or `%3A` | `!:` |
   | `%3B` | `;` |

   Other characters remain percent-encoded as UTF-8 bytes (for example `é` →
   `%C3%A9`, `"` → `%22`, `/` → `%2F`, `%` → `%25`). Characters that
   `encodeURIComponent` leaves unescaped (letters, digits, `-`, `_`, `.`, `~`,
   `*`, `'`, and after the table mapping `$`, `;`) remain literal.

Exact examples (verified against the reference tests):

| Value | AQF |
| --- | --- |
| `null` | `null` |
| `true` / `false` | `true` / `false` |
| `0`, `123`, `-123`, `-1.5` | `0`, `123`, `-123`, `-1.5` |
| `[]` / `{}` | `()` / `(:)` |
| `[[], {}]` | `((),(:))` |
| `{ a: {}, b: [] }` | `(a:(:),b:())` |
| `""` | `!e` |
| `"!"` | `!!` |
| `"!e"` | `!!e` |
| `" "` (single space) | `+` |
| `"+"` | `!+` |
| `"a b"` | `a+b` |
| `"a+b"` | `a!+b` |
| `"a(b)"` | `a!(b!)` |
| `"a,b"` | `a!,b` |
| `"a:b"` | `a!:b` |
| `"a!b"` | `a!!b` |
| `"a%b"` | `a%25b` |
| `"a\"b"` | `a%22b` |
| `"a;b"` | `a;b` |
| `"a/b"` | `a%2Fb` |
| `"é"` | `%C3%A9` |
| `"true"`, `"false"`, `"null"` | `!true`, `!false`, `!null` |
| `"0"`, `"01"`, `"-1"`, `"-1.5"`, `"-1e3"` | `!0`, `!01`, `!-1`, `!-1.5`, `!-1e3` |
| `"1e3"` | `!1e3` |
| `"1e+3"` | `1e!+3` |
| `"-1e+3"` | `-1e!+3` |
| `"1e 3"` | `!1e+3` |
| `"-1e 3"` | `!-1e+3` |
| `{ a: 1, b: "x" }` | `(a:1,b:x)` |
| `{ "": 1 }` | `(!e:1)` |
| `{ true: "false" }` | `(true:!false)` |
| `{ "-1": "x" }` | `(-1:x)` |
| `{ "1e+3": "x" }` | `(1e!+3:x)` |
| `{ "1e 3": "x" }` | `(!1e+3:x)` |
| `{ "!": "," }` | `(!!:!,)` |
| `{ "(": ")" }` | `(!(:!))` |
| `{ "a b": "x y" }` | `(a+b:x+y)` |
| `["foo", 123]` | `(foo,123)` |

Reference stringifier guards: cycle detection throws `TypeError`; nesting depth
greater than `512` throws `RangeError`.

### 3.3 Decoding rules (AQF parser)

The reference parser (`parseJsonURL`):

- Accepts an optional leading `?` and strips it. An empty input (or just `?`)
  is invalid. The entire remaining input **MUST** be exactly one value; trailing
  text is a `SyntaxError`.
- Composites:
  - `()` → empty array; `(:)` → empty object.
  - `(v1,v2,...)` → array; `(k1:v1,k2:v2,...)` → object. The parser
    distinguishes an object when the first literal is followed by `:`; object
    keys are parsed in forced-string mode. `(` nested directly is an array
    element.
  - Values are separated by commas; missing/extra separators, unclosed
    composites, empty object value and malformed structures throw `SyntaxError`.
- Literals are classified in this order:
  1. exact `true`, `false`, `null` → boolean/null (unless forced to string,
     e.g. object key or `!`-escaped);
  2. number grammar: optional `-`, integer (`0` or a non-zero-leading digit
     sequence), optional `.digits`, optional exponent `[eE]` with optional raw
     `+` or `-` and digits. Examples: `-0` parses as number `-0`; `-1e3` as
     `-1000`; `01` fails number parsing and becomes string `"01"`;
  3. otherwise string literal.
- String literal decoding:
  - A raw `+` decodes to a space unless it is preceded by an odd number of
    bang escape tokens (`!` or percent-encoded `%21`) — this is how `+` after
    `!`/`!!` is disambiguated (`!+` is literal `+`, `!!+` is `! `).
  - Percent-encoded sequences (`%HH`) are decoded; malformed `%` sequences throw
    `SyntaxError`.
  - If the decoded string is exactly `!e`, it becomes the empty string `""`
    (while `!!e` unescapes to the literal string `"!e"`).
  - Then `!X` escapes are unescaped for `X` in
    `! ( ) + , - : 0 1 2 3 4 5 6 7 8 9 t f n`; any other escape (or trailing
    `!`) throws `SyntaxError`. Thus `!true` → `"true"`, `!false` → `"false"`,
    `!null` → `"null"`, `!0` → `"0"`, `!-1` → `"-1"`, `!!-1` → `"!-1"`,
    `!-` → `"-"`, and the special empty-string token `!e` → `""` (while
    `!!e` → `"!e"`).
  - Note that percent-decoding happens before escape unescaping; `%21%21`
    decodes to `"!!"` and yields `"!"`.
- Reference parser limits (defaults): max input characters `32768` (`1 << 15`),
  max values `4096` (`1 << 12`), max composite depth `128`; exceeding them
  throws an error (`MaxParseChars`/`MaxParseValues`/`MaxParseDepth`).
- Exact examples: `parse("(!-0,!-1,!-1.5,!-123,!-1e3)")` →
  `["-0","-1","-1.5","-123","-1e3"]` (strings); `parse("(-1,-1.5,-123,-1e3)")`
  → `[-1,-1.5,-123,-1000]` (numbers); `parse("-0")` → `-0` (number);
  `parse("!-1")` → `"-1"`; `parse("(!!-1)")` → `["!-1"]`;
  `parse("a%2Bb")` → `"a+b"`; `parse("a+b")` → `"a b"`;
  `parse("a!+b")` → `"a+b"`.

## 4. GET call rules and limits

### 4.1 Client GET selection, encode-once self-check and POST fallback

Clients implementing this extension **MUST** honor the active GET mode and
**MAY** always choose `POST` instead of `GET`. Mutations and stream endpoints
always use `POST` per core.

Active GET mode selection:

- Direct calls use the configured mode out of band via
  `TGPExecOptions.getMode?: TGPGetMode` (default `"never"`). The package
  client's `execQuery(baseUrl, path, args?, options?)` uses only the passed
  `getMode` option and never fetches discovery or uses discovery metadata.

GET/POST selection algorithm for **query** endpoints:

1. Resolve the active mode. If the mode is `"never"` (or absent), or if the
   client chooses POST instead of GET, use `POST` as in
   [core §6.2](specification.md#62-base-request-summary) with the active
   encoding applied once to the arguments array.
2. In `"emptyOnly"` mode:
   - if `args` is empty (zero arguments) and the client chooses GET, send
     `GET <endpointUrl>` with **no query string** (no AQF query); the server
     treats this as `[]` without AQF or codec decoding;
   - if `args` is non-empty, **MUST** use `POST` (never GET), encoding the
     positional argument array once with the active encoding.
3. In `"urlEncoded"` mode, when the client chooses GET, apply the AQF procedure:
   1. Encode the positional argument array exactly once with the active
      encoding: `encodedArgs = codec.encode(args)` when the `web` codec is
      active (advertised or configured), or `encodedArgs = args` in plain-JSON
      base mode. The encoded value is used for both the GET query and, if
      needed, the POST body. **Do not encode again** on fallback.
   2. Attempt to AQF-stringify `encodedArgs`. If stringifying throws or returns
      `undefined`, choose POST fallback.
   3. Build the endpoint URL from the base URL and encoded path; set its query
      component to `?` + the AQF string. If the resulting full URL string length
      exceeds the client `maxUrlLength` (default `2000`), choose POST fallback.
   4. **Round-trip self-check:** parse the built URL's `search` component with
      the AQF parser and compare the parsed value to `encodedArgs` using deep
      JSON equality:
      - `Object.is` equality for primitives (so `NaN` compares equal to `NaN`
        and `-0` is distinct from `0`);
      - arrays must both be arrays of equal length with recursively equal items;
      - objects must have the same number of own enumerable keys, every key in
        both, and recursively equal values (key order does not matter).
      If parsing throws or the comparison is not equal, choose POST fallback.
   5. If self-check passes, send `GET <url>` (reference default header
      `Content-Type: application/json`; caller headers merged). If POST fallback
      is chosen, send `POST <endpointUrl>` as in
      [core §6.2](specification.md#62-base-request-summary) with body
      `JSON.stringify(encodedArgs)` (plain JSON in base mode, or the
      codec-encoded value when the `web` codec is active), default header
      `Content-Type: application/json`, and the same already-encoded arguments.
      The server sees identical input on either path (after applying the active
      codec on POST when present).

This self-check prevents a GET request from being sent when AQF cannot
round-trip the encoded value (for example values that plain JSON/AQF would merge
to `null`, `-0`/`NaN` in plain-JSON base mode, unsupported runtime values, or
URL serialization changes) and guarantees a malformed GET encoding does not
reach the server as different arguments. The reference tests explicitly verify
encoding is called once and fallback POST body is the already-encoded value.

### 4.2 Server GET decoding, limits and errors

A server implementing this extension follows its configured and advertised
`get` mode. Mutations and stream endpoints remain `POST`-only, and the
endpoint-type transport rules in
[core §4.2](specification.md#42-base-transport-rules-by-type) apply.

- In `"never"` (or absent) mode, query endpoints are `POST`-only and core `405`
  semantics and wording apply (`Query endpoints only accept POST requests`).
- In `"emptyOnly"` and `"urlEncoded"` modes, query method validation accepts
  `GET` or `POST`; a disallowed method returns `405` with type-based message
  `Query endpoints only accept GET or POST requests` (streaming `Accept` on a
  query endpoint still returns `406` with
  `Only stream endpoints can be streamed`). These are protocol message wordings.

Server side GET decoding by advertised mode:

- **`"never"` (or absent):** GET is not accepted for query endpoints; return
  core `405` (`Query endpoints only accept POST requests`).
- **`"emptyOnly"`:**
  1. An absent or empty query string yields args = `[]` without AQF or codec
     decoding.
  2. A non-empty query string **MUST** be rejected with `400` and JSON error
     payload `{ message, code? }` using message
     `GET requests in emptyOnly mode must not include a query string`.
- **`"urlEncoded"`:**
  1. Query-string absence: if `url.search` is `""` or `"?"`, args = `[]`
     without AQF decoding.
  2. Otherwise parse the URL search text as AQF and apply the active decoding:
     in plain-JSON base mode the parsed value **MUST** be the arguments array;
     when the `web` codec is active apply `codec.decode(parsed)` and the
     decoded value **MUST** be an array.
  3. If AQF parsing fails, codec decode fails, or the resulting value is not an
     array, reject with `400` and error payload `{ message, code? }` (reference
     message for non-array GET args:
     `Query args in the URL must be an array`).

The endpoint-type check runs earlier, so a streaming `Accept` on a query
endpoint returns `406` before GET decoding.

**URL length limit:** the reference server checks the full serialized request
URL (`url.toString().length`, including scheme, host, base path and query
string) on `GET` requests before parsing the query; a non-`GET` method is not
subject to this URL length check. Exceeding server `maxUrlLength` (default
`8192`) returns `414` with `message: "Request URL exceeds the maximum length of
<N>"` and `code: "UriTooLong"`, as a JSON error response. The check applies to
`GET` URLs only; the `414` response is JSON even if the request also has
`Accept: text/event-stream`, though the endpoint-type check happens earlier and
a `405`/`406` wins if it fails. A too-long GET query is not rescued by POST
fallback on the server; clients should respect their own URL limit and fall
back to POST before sending.

The following limits are **reference-implementation defaults**, not fixed wire
constants for v1. Implementations **MAY** configure different limits and
**SHOULD** document them; matching these defaults when no limit is configured
maximizes interoperability:

| Limit | Default | Measured on | Reference behavior / option |
| --- | --- | --- | --- |
| Client GET URL length | `2000` characters | Full serialized endpoint URL including query | If exceeded, query falls back to POST with already-encoded args. Reference default (`maxUrlLength` in the web transport). |
| Server GET URL length | `8192` characters | Full serialized request URL (`url.toString().length`) | Exceeded → `414` `UriTooLong` JSON error. Server option `maxUrlLength`. Check applies to GET URLs only. |
| AQF parser limits | `32,768` chars, `4,096` values, depth `128` | GET query text parsed by reference AQF codec | Exceeded → parser error (treated as invalid GET args → `400`). Internal reference defaults. |
| AQF stringify depth | `512` | Nested composites encoded by reference AQF stringifier | Exceeded → stringify error; client GET self-check fails and falls back to POST. |

Exact comparison in the reference implementation is strict greater-than: URLs
longer than the limit (`>`). Server processing order is the core order in
[core §6.5](specification.md#65-server-request-processing-order), with the GET
branch performing the URL check, then the mode-specific query handling
(`emptyOnly` empty-query check or `urlEncoded` AQF parse and active
decode/array check) before execution; GET argument failures return `400` JSON,
and `414` is returned as JSON with its status even when streaming is requested.
On POST endpoints the URL query string is ignored and arguments come from the
body ([core §6.9](specification.md#69-request-size-and-read-details)).

## 5. URL encoding conformance

A server implementing this extension (in addition to core conformance):

- **MUST** advertise the configured GET mode through `get` when implementing
  `emptyOnly` or `urlEncoded`; `never` MAY be omitted or emitted explicitly.
  It **MUST NOT** emit any other `get` value. Core-only servers emit only
  `protocolVersion` and `api`; servers implementing both companions may emit
  `{ protocolVersion, get, codec, api }`.
- **MUST** implement the semantics of its advertised/defaulted mode:
  - never/absent: query endpoints accept `POST` only with core `405` wording;
  - emptyOnly: accept `GET` for query endpoints only with an absent/empty query
    string (yielding `[]`), rejecting non-empty query strings with `400` JSON
    error message `GET requests in emptyOnly mode must not include a query string`;
  - urlEncoded: interpret the GET query as AQF of `codec.encode(args)` when the
    `web` codec is active, or AQF of the plain arguments array in base mode;
    missing or empty query means `[]`; the decoded result **MUST** be an array
    or the server rejects with `400` (reference message for non-array GET args:
    `Query args in the URL must be an array`).
- **MUST** continue to accept `POST` for query endpoints in every mode;
  mutations and streams **MUST** remain `POST`-only. A disallowed method returns
  `405` (`Query endpoints only accept GET or POST requests` for GET-capable
  modes, core POST-only wording for never/absent), and streaming `Accept` rules
  from core remain (`406` messages in
  [core §4.2](specification.md#42-base-transport-rules-by-type)).
- **MUST** enforce the server GET URL length limit and return `414`
  (`UriTooLong`, reference message `Request URL exceeds the maximum length of
  <N>`) as JSON before parsing the query; reference default `8192`, configurable.
- **MUST** keep POST behavior and results/errors per core (and codec-aware error
  encoding when the codec extension is used).

A client implementing this extension (in addition to core conformance):

- **MUST** validate discovery `get` when present: it **MUST** be exactly
  `"never"`, `"emptyOnly"` or `"urlEncoded"`; otherwise reject with
  `Invalid TGP discovery document: get must be "never", "emptyOnly" or "urlEncoded"`.
  Absent `get` is valid and defaults to `"never"`. Validation order is
  `protocolVersion`, then `codec` when present, then `get` when present, then
  `api`.
- **MUST** support direct-call configuration via `TGPExecOptions.getMode?:
  TGPGetMode` (default `"never"`). The package client's `execQuery` uses only
  the passed `getMode` option, never fetches discovery, and never changes its
  GET mode from discovery metadata. Clients **MAY** always choose `POST`
  instead of `GET`.
- **MUST** use GET only for `query` endpoints; mutations and streams remain
  `POST`; stream requests still send `Accept: text/event-stream`.
- **MUST** in `never`/absent mode use POST only; in `emptyOnly` mode use GET only
  for zero-argument queries and send no query string, using POST for non-empty
  arguments; in `urlEncoded` mode encode arguments **once** (with the active
  `web` codec when present, or as the plain arguments array in base mode), use
  AQF(encodedArgs) for GET only if stringify succeeds, URL length is within the
  configured client limit (reference default `2000`), and an AQF round-trip
  deep-equality self-check passes; otherwise **MUST** fall back to POST with the
  same already-encoded args and `Content-Type: application/json` (no
  re-encoding).
- **MUST** handle `400`/`414` error responses per core error handling, with
  codec-aware parsing when the `web` codec is active.
- **MUST NOT** attempt GET for mutation or stream endpoints.

## 6. Open questions / next steps

The following are deliberately left open for future protocol versions; they
are **not** v1 behavior or requirements:

- **AQF formalization:** publish a normative AQF grammar or stable reference,
  specify parser/stringifier limits as protocol constants or configurable
  ranges, decide whether compatibility aliases like `number` `"-0"` are
  permanent, and document URL query serialization normalization expectations.
- **AQF limits and GET fallback:** whether AQF parser/stringifier limits and
  client/server URL length limits should be negotiated or standardized beyond
  reference defaults, and how server limits are advertised or discovered.

## Appendix A. URL encoding reference implementation note

The protocol rules in this draft were checked against the `@dldc/ts-api`
standard preset:

| URL encoding concept | Reference implementation location/behavior |
| --- | --- |
| AQF stringify/parse helpers | `src/transports/web/helpers/jsonurl.ts` (`stringifyJsonURL`, `parseJsonURL`) |
| Client GET URL building, self-check, POST fallback | `src/transports/web/client.ts`, `src/transports/web/helpers/getUrl.ts` |
| Server GET query decoding and URL handling | `src/transports/web/server.ts`, `src/transports/web/helpers/path.ts` |
| URL/AQF limits/defaults | `src/transports/web/constants.ts`, `src/transports/web/helpers/jsonurl.ts` |

The optional `get` discovery field and its modes are TGP v1 protocol additions;
the `@dldc/ts-api` standard preset reference provides AQF/URL-encoding behavior
but does not advertise a `get` discovery field.

Reference-implementation defaults and configurable knobs noted in this
specification (client URL limit 2000; server URL limit 8192; AQF parser limits
32768 chars / 4096 values / depth 128; AQF stringify depth 512; reference error
message wording where quoted) are current `ts-api` behavior. They are subject to
change as the protocol standard matures; implementations should rely on the
normative requirements and watch for protocol-version changes.

Non-standard ts-api features deliberately **outside** TGP v1: custom codec/
custom type extension APIs, custom AQF/URL helper use outside the standard web
transport, and direct use of lower-level `http`/`sse`/`web` transport APIs
without the standard preset. They are useful for building implementations and
non-standard servers, but are not advertised through TGP v1 discovery and are
not portable protocol extensions. Core reference notes appear in the
[core specification Appendix A](specification.md#appendix-a-reference-implementation-note)
and codec reference notes in the
[Codec specification](codecs.md#appendix-a-codec-reference-implementation-note).