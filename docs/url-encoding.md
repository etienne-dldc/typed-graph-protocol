# Typed Graph Protocol — Version 1 URL Encoding Specification

**Status:** early draft (protocol version 1).

**Scope:** optional discovery `getSupport` modes and AQF GET URL encoding for TGP v1
read endpoints (`query` and `stream`).

**Core:** [docs/specification.md](specification.md). **Companion:**
[docs/codecs.md](codecs.md).

This optional extension to the [core protocol](specification.md) defines
top-level discovery `getSupport` advertising GET support for read endpoints (`query`
and `stream`) (`"never"`, `"emptyOnly"` or `"urlEncoded"`; absent means
`"never"`), and the AQF GET request form in `urlEncoded` mode with client
round-trip self-check and POST fallback. Read endpoints still accept POST;
`mutation` remains POST-only. With the `"web"` codec active, GET query arguments
encode `codec.encode(args)`; in default/explicit `"json"` plain-JSON base mode
(discovery `codec` omitted or `"json"`, direct `codec` omitted or `"json"`) they
encode the plain arguments array with AQF. Query and mutation requests default
to `Accept: application/json` (compatible overrides allowed); stream GET requests
keep `Accept: text/event-stream` and return SSE. Normative language and
data-model conventions follow
[core §1](specification.md#12-data-model-conventions).

## 1. Scope and relationship to core

- **Core base:** all endpoint types use `POST`; default codec is `"json"`
  plain JSON; query/mutation requests accept JSON (`Accept: application/json`
  default) with JSON argument bodies, streams use SSE with
  `Accept: text/event-stream`; core discovery is `{ protocolVersion: 1, api }`
  without requiring `codec` or `getSupport`
  ([core §6.2](specification.md#62-base-request-summary)).
- **This extension:** adds optional `getSupport` (§2). `emptyOnly` accepts GET on read
  endpoints (`query` and `stream`) only with zero arguments and no query string;
  `urlEncoded` accepts GET with query string `AQF(codec.encode(args))` when
  `"web"` codec is active (advertised or configured for a direct call), or
  `AQF(args)` in default/explicit `"json"` plain-JSON mode. Read endpoints still
  accept POST; `mutation` remains POST-only. Query GET requests default to
  `Accept: application/json` (compatible overrides allowed); stream GET requests
  require `Accept: text/event-stream` and return SSE. Discovery is optional for
  calls; direct callers supply `TGPExecOptions.codec` (default `"json"`) and
  `TGPExecOptions.getMode` (default `"never"`) plus encoding without fetching
  discovery.
- **Codec companion:** does not change codec rules (`"json"` default plain JSON
  or optional `"web"`), endpoint types, API tree shape, results, stream encoding
  or codec-aware error encoding; it adds `getSupport`, GET URL modes and GET URL-size
  limits/errors.
- **Endpoint type/discovery:** endpoint types are `ApiEndpoint.type` (`query`
  and `stream` are read endpoints eligible for `getSupport`; `mutation` is write-only
  and `POST`-only); combined discovery may be
  `{ protocolVersion, getSupport, codec, api }`
  ([core §3](specification.md#3-typed-graph-model),
  [§4](specification.md#4-endpoint-types-and-transport-rules),
  [§5](specification.md#5-discovery)). Core-only servers emit only
  `protocolVersion` and `api`; this extension's servers advertise a valid `getSupport`
  or omit it to mean `"never"`.

## 2. Discovery field: getSupport

This specification defines optional top-level `getSupport?: TGPGetMode` from
[`src/discovery.ts`](../src/discovery.ts) (`TGPGetMode` is
`"never" | "emptyOnly" | "urlEncoded"`), advertising GET capability for read
endpoints (`query` and `stream`):

```json
{
  "protocolVersion": 1,
  "getSupport": "urlEncoded",
  "codec": "web",
  "api": { "entries": [], "types": [] }
}
```

| `getSupport` | Semantics |
| --- | --- |
| `"never"` / absent | GET unsupported; read endpoints POST-only with core `405` (query: `Query endpoints only accept POST requests`; stream: `Stream endpoints only accept POST requests`). |
| `"emptyOnly"` | GET only for zero-argument read endpoints (empty args array): client sends `GET <endpointUrl>` with no query string; non-empty args use POST. Server accepts GET only with absent/empty query string and **MUST** reject non-empty GET query string with message `GET requests in emptyOnly mode must not include a query string` (`query`: `400` JSON error `{ message, code? }`; `stream`: SSE `200` `error` event carrying the error payload). |
| `"urlEncoded"` | GET for read endpoints (`query` and `stream`) using AQF-encoded `"web"` or plain `"json"` args, with encode-once self-check, URL limits and POST fallback (§4). Missing/empty server query means `[]`. |

Rules:

- `getSupport` **MUST** be exactly one of the three strings when present; otherwise
  clients **MUST** reject discovery with
  `Invalid TGP discovery document: getSupport must be "never", "emptyOnly" or "urlEncoded"`.
  Absent is valid (`"never"`). Servers **MUST NOT** advertise other values.
- Core-only servers **MUST** emit only `protocolVersion` and `api`; servers
  implementing this extension **MAY** emit explicit `"never"` or a valid mode.
  Both companions may emit the combined shape above.
- Validation order is `protocolVersion`, then `codec` when present, then `getSupport`
  when present, then `api` ([core §5.3](specification.md#53-client-discovery-validation)).
  `getSupport` does not apply to discovery requests themselves.
- Direct callers configure GET mode out of band via the npm package's
  `TGPExecOptions.getMode?: TGPGetMode` (default `"never"`). The discovery field
  is `getSupport`; the client option is `getMode`. `execQuery(baseUrl, path, args?,
  options?)` and `execStream(...)` use only passed `getMode` and never fetch
  discovery or derive mode from metadata; `execMutation(...)` always uses
  `POST`. Direct `TGPExecOptions.codec` defaults to `"json"` plain JSON;
  explicit `"json"` is equivalent to omitted and `"web"` selects strict envelope
  encoding. Query and mutation calls default to `Accept: application/json`
  (compatible overrides allowed); stream calls keep
  `Accept: text/event-stream` and return SSE for both `GET` and `POST`. Clients
  **MAY** always choose POST instead of GET even when advertised mode allows GET.
  Direct callers choose `"emptyOnly"` or `"urlEncoded"` explicitly to use GET.

The `getSupport` discovery field is a TGP v1 addition; the `@dldc/ts-api` standard
preset provides AQF/URL behavior without advertising `getSupport` (Appendix A).

## 3. GET query value and AQF

### 3.1 Overview and wire value

Short read calls (`query` or `stream` using GET) may encode the **arguments
value** into the URL query string using **AQF** (JSONURL AQF mode), a compact
URL-oriented text syntax for JSON-compatible values (not JSON; uses `(...)`
composites, `:` keys, `,` separators and `!` escapes). The GET wire value is:

```
AQF( codec.encode(args) )   when "web" codec is active (advertised or configured)
AQF( args )                 in default/explicit "json" plain-JSON mode (no envelope)
```

The query value is the arguments value itself (the plain arguments array for
`"json"` or its `"web"` codec encoding); the endpoint path travels in the URL.
For args `["foo", 123]`:

1. **`"json"` default:** AQF `(foo,123)` → `GET /api/Graph.aQuery?(foo,123)`.
2. **`"web"` codec:** `codec.encode(["foo",123])` =
   `{"json":["foo",123]}`; `meta` appears only when tagged values occur. AQF
   `(json:(foo,123))` → `GET /api/Graph.aQuery?(json:(foo,123))`.

The server parses the query with AQF: in default/explicit `"json"` mode the
parsed value **MUST** be the args array with no transform; with `"web"` active
it applies `codec.decode` and requires the result to be an array. For `stream`
GET requests, the response after argument decoding is still SSE; argument
failures follow core stream error rules (§4.2). In the web example AQF yields
`{"json":["foo",123]}` and decode yields `["foo",123]`.
A `Date` argument with `web` encodes to
`{"json":["2024-01-15T00:00:00.000Z"],"meta":{"values":{"0":["date"]},"v":1}}`
and AQF `(json:(2024-01-15T00!:00!:00.000Z),meta:(values:(0:(date)),v:1))`
(ISO colons and metadata `:` escaped as `!:`, key `0` is a string key).

### 3.2 Encoding rules (canonical AQF output)

`stringifyJsonURL` operates on the JSON-compatible value it is given (`"web"`
codec output when active, else plain `"json"` args array):

| Input | AQF output / notes |
| --- | --- |
| `null` / `true` / `false` | `null` / `true` / `false` |
| finite normal number `n` | `String(n)` (JS number stringification, e.g. `123`, `-1.5`, `1e+21`); `-0` has no JSON-safe representation here and is handled by web `number` tag before AQF |
| `undefined` | root: `undefined` (no string); in array/object: `null` (web encodes via tag first; otherwise GET self-check rejects lossy encoding and falls back to POST) |
| `function` | root: `(:)`; skipped as array element/object member (non-JSON; self-check catches lossy cases) |
| `bigint` / `symbol` | throws `TypeError` (client self-check falls back to POST) |
| array | `()` empty; `(v1,v2,...)`; reference skips sparse holes/functions, `undefined`/`null` elements → `null`, cycles throw |
| object | `(:)` empty; `(k1:v1,k2:v2,...)`; own enumerable string keys in JS order, functions skipped, `undefined`/`null` values → `null`, cycles throw |

String rules (`stringifyString(text, isKey)`):

1. Empty string → `!e` (value and key).
2. `"true"`, `"false"`, `"null"` or `^-?\d+(?:\.\d+)?(?:[eE][-]?\d+)?$`: as
   object key emit unchanged (object keys always parse as strings); as value
   prefix `!` (`!true`, `!0`, `!-1.5`).
3. Plus-exponent strings matching `^-?\d+(?:\.\d+)?[eE]\+\d+$` (`1e+3`,
   `-1.0e+3`): replace first `+` with `!+` (`1e!+3`, `-1.0e!+3`).
4. Space-exponent strings matching `^-?\d+(?:\.\d+)?[eE] \d+$` (`1e 3`,
   `-1e 3`): prefix `!` and replace space with `+` (`!1e+3`, `!-1e+3`).
5. Otherwise percent-encode like `encodeURIComponent`, then apply literal
   escapes: `%20` → `+`; `!`/`%21` → `!!`; `%24` → `$`; `(`/`%28` → `!(`;
   `)`/`%29` → `!)`; `+`/`%2B` → `!+`; `,`/`%2C` → `!,`; `:`/`%3A` → `!:`;
   `%3B` → `;`. Other characters remain UTF-8 percent-encoded (e.g. `é` →
   `%C3%A9`, `"` → `%22`, `/` → `%2F`, `%` → `%25`). Characters
   `encodeURIComponent` leaves (letters, digits, `-`, `_`, `.`, `~`, `*`, `'`
   and mapped `$`, `;`) stay literal.

Examples: `null`→`null`; `[]`→`()`; `{}`→`(:)`; `[[],{}]`→`((),(:))`;
`{a:{},b:[]}`→`(a:(:),b:())`; `""`→`!e`; `"!"`→`!!`; `"!e"`→`!!e`;
`" "`→`+`; `"+"`→`!+`; `"a b"`→`a+b`; `"a+b"`→`a!+b`; `"a(b)"`→`a!(b!)`;
`"a,b"`→`a!,b`; `"a:b"`→`a!:b`; `"a!b"`→`a!!b`; `"a%b"`→`a%25b`;
`"a\"b"`→`a%22b`; `"a;b"`→`a;b`; `"a/b"`→`a%2Fb`; `"é"`→`%C3%A9`;
`"true"`→`!true`; `"0"`→`!0`; `"-1"`→`!-1`; `"1e3"`→`!1e3`;
`"1e+3"`→`1e!+3`; `"-1e+3"`→`-1e!+3`; `"1e 3"`→`!1e+3`;
`"-1e 3"`→`!-1e+3`; `{a:1,b:"x"}`→`(a:1,b:x)`; `{"":1}`→`(!e:1)`;
`{true:"false"}`→`(true:!false)`; `{"-1":"x"}`→`(-1:x)`;
`{"1e+3":"x"}`→`(1e!+3:x)`; `{"1e 3":"x"}`→`(!1e+3:x)`;
`{"!":","}`→`(!!:!,)`; `{"(":")"}`→`(!(:!))`; `{"a b":"x y"}`→`(a+b:x+y)`.

Stringifier guards: cycles throw `TypeError`; nesting depth greater than `512`
throws `RangeError`.

### 3.3 Decoding rules (AQF parser)

`parseJsonURL` rules:

- Accepts optional leading `?` and strips it; empty input (or just `?`) is
  invalid. Entire remainder **MUST** be exactly one value; trailing text throws
  `SyntaxError`.
- Composites: `()` empty array; `(:)` empty object; `(v1,v2,...)` array;
  `(k1:v1,k2:v2,...)` object. Object is detected when first literal is
  followed by `:`; keys parse in forced-string mode. A nested `(` directly is
  an array element. Values separate by commas; missing/extra separators,
  unclosed composites, empty object value and malformed structures throw
  `SyntaxError`.
- Literals classify in order: exact `true`/`false`/`null` → boolean/null unless
  forced string (object key or `!`-escaped); number grammar optional `-`,
  integer (`0` or non-zero-leading digits), optional `.digits`, optional
  `[eE]` with optional raw `+`/`-` and digits (e.g. `-0` → number `-0`, `-1e3`
  → `-1000`, `01` fails number parsing and becomes string `"01"`); otherwise
  string literal.
- String decoding: raw `+` → space unless preceded by an odd number of bang
  escape tokens (`!` or percent-encoded `%21`) (so `!+` is literal `+`, `!!+` is
  `! `); percent `%HH` decoded, malformed `%` throws `SyntaxError`; decoded
  exactly `!e` → `""` while `!!e` unescapes to literal `"!e"`; then `!X`
  unescapes for `X` in `! ( ) + , - : 0 1 2 3 4 5 6 7 8 9 t f n`, any other
  escape or trailing `!` throws `SyntaxError`. Percent-decoding happens before
  escape unescaping (`%21%21` → `"!!"` → `"!"`).
- Reference parser limits (defaults): max input characters `32768` (`1 << 15`),
  max values `4096` (`1 << 12`), max composite depth `128`; exceeding throws
  `MaxParseChars`/`MaxParseValues`/`MaxParseDepth`.

Examples: `parse("-0")` → `-0` (number); `parse("(-1,-1.5,-123,-1e3)")`
→ `[-1,-1.5,-123,-1000]`; `parse("(!-0,!-1,!-1.5,!-123,!-1e3)")` →
`["-0","-1","-1.5","-123","-1e3"]`; `parse("!-1")` → `"-1"`;
`parse("(!!-1)")` → `["!-1"]`; `parse("a%2Bb")` → `"a+b"`; `parse("a+b")` →
`"a b"`; `parse("a!+b")` → `"a+b"`.

## 4. GET call rules and limits

### 4.1 Client GET selection, encode-once self-check and POST fallback

Clients implementing this extension **MUST** honor active GET mode for read
endpoints (`query` and `stream`) and **MAY** always choose POST instead of GET;
`mutation` is always POST per core. Active client mode comes only from
`TGPExecOptions.getMode?: TGPGetMode` (default `"never"`); `execQuery` and
`execStream` use passed `getMode` and never fetch discovery or use discovery
metadata; `execMutation` always uses POST. Selected codec comes only from
`TGPExecOptions.codec` (`"json"` default plain JSON or `"web"` strict envelope;
never derived from discovery).

Read endpoint GET selection algorithm (applies to `query` and `stream`; query
requests use the core JSON `Accept` default `application/json` with compatible
overrides, while `stream` requests always keep `Accept: text/event-stream` and
expect an SSE response):

1. If mode is `"never"`/absent or client chooses POST, use core POST with
   selected codec applied once to args (query keeps `Accept: application/json`
   default; stream keeps `Accept: text/event-stream` and returns SSE).
2. `"emptyOnly"`: if args is empty and client chooses GET, send
   `GET <endpointUrl>` with no query string (server treats as `[]` without AQF
   or codec decode; query GET keeps `Accept: application/json` default; stream
   GET keeps `Accept: text/event-stream` and returns SSE); if args non-empty,
   **MUST** use POST with args encoded once.
3. `"urlEncoded"` when choosing GET:
   1. Encode positional args exactly once: `encodedArgs = codec.encode(args)`
      with `"web"` active, else `encodedArgs = args` for default/explicit
      `"json"` plain JSON (no envelope transform). The same encoded value is
      used for GET query and any fallback POST body; **do not encode again**.
   2. Attempt AQF stringify `encodedArgs`; if it throws or returns `undefined`,
      choose POST fallback.
   3. Build endpoint URL from base URL + encoded path and set query to `?` + AQF
      string. If full URL string length exceeds client `maxUrlLength` (default
      `2000`), choose POST fallback.
   4. **Round-trip self-check:** parse built URL `search` with AQF parser and
      compare to `encodedArgs` using deep JSON equality: `Object.is` for
      primitives (`NaN` equal, `-0` distinct from `0`); arrays same length with
      recursively equal items; objects same own enumerable key count, all keys
      present in both, recursively equal values (key order irrelevant). Parse
      failure or inequality → POST fallback.
   5. On pass, send `GET <url>` (reference default headers
      `Content-Type: application/json` and, for `query`,
      `Accept: application/json`, caller headers merged with JSON-compatible
      override; for `stream`, require `Accept: text/event-stream` and expect
      SSE). On fallback, send `POST <endpointUrl>` per core with body
      `JSON.stringify(encodedArgs)` (already encoded once),
      `Content-Type: application/json`, same args (query keeps
      `Accept: application/json` default; for `stream`, keep
      `Accept: text/event-stream` and expect SSE). The server sees identical
      input on either path after selected codec handling.

This prevents sending GET when AQF cannot round-trip (e.g. values JSON/AQF
would merge to `null`, `-0`/`NaN` in plain `"json"` mode, unsupported runtime
values or URL serialization changes). The same selection and fallback rules
apply to `query` and `stream`; reference tests verify encoding runs once and
fallback body uses the already-encoded value.

### 4.2 Server GET decoding, limits and errors

Servers honor configured/advertised `getSupport` for read endpoints (`query` and
`stream`); `mutation` remains `POST`-only and core endpoint-type transport rules
apply. In `"never"`/absent mode:

- `query` is `POST`-only with `405` `Query endpoints only accept POST requests`.
- `stream` is `POST`-only with `405` `Stream endpoints only accept POST requests`.

In `"emptyOnly"`/`"urlEncoded"` mode, `query` and `stream` method validation
accepts `GET`/`POST`; disallowed method returns `405`:

- `query`: `Query endpoints only accept GET or POST requests`
- `stream`: `Stream endpoints only accept GET or POST requests`

Query and mutation requests (query `GET`/`POST` and mutation `POST`) use the
core JSON `Accept` rule: they must accept `application/json` (client default
`Accept: application/json`, compatible caller override allowed). Query or
mutation `Accept` containing `text/event-stream` returns `406`
`Only stream endpoints can be streamed` (streaming checked before method for
query). Stream requests (`GET` or `POST`) always require
`Accept: text/event-stream`; missing streaming `Accept` returns `406`
`Stream endpoints must be called with Accept: text/event-stream`. Check order
follows [core §4.2](specification.md#42-base-transport-rules-by-type): for
`stream`, method is checked before streaming, so in `"never"`/absent mode a
`GET` stream returns `405`; in GET-capable modes a method-allowed stream missing
the streaming `Accept` returns `406`. Endpoint-type checks run before argument
decode and URL-limit checks.

GET decoding by mode:

- **`never`/absent:** GET rejected with core `405` (`query` and `stream` use
  their POST-only method messages above).
- **`emptyOnly`:** absent/empty query string yields args `[]` without AQF or
  codec decoding. Non-empty query string **MUST** be rejected with message
  `GET requests in emptyOnly mode must not include a query string`; `query`
  returns `400` JSON error `{ message, code? }`, while `stream` follows core
  stream argument-failure rules and emits an SSE `200` `error` event (after
  pre-stream 405/406/413/414 checks).
- **`urlEncoded`:** absent/`?` query yields `[]` without AQF decoding; otherwise
  parse `url.search` as AQF and apply selected codec decoding: in
  default/explicit `"json"` mode the parsed value **MUST** be the args array with
  no transform; with `"web"` active `codec.decode(parsed)` is applied and the
  result **MUST** be an array. AQF parse failure, decode failure or non-array
  result is an argument failure: `query` returns `400` JSON error
  `{ message, code? }` (reference non-array message
  `Query args in the URL must be an array`); `stream` follows core stream
  argument-failure rules and emits an SSE `200` `error` event (after pre-stream
  405/406/413/414 checks).

**URL length limit:** reference server checks full serialized request URL
(`url.toString().length`, including scheme/host/base path/query) on GET for both
`query` and `stream` read endpoints before parsing query; non-GET is not subject
to this check. Exceeding server `maxUrlLength` (default `8192`) returns `414`
JSON error with `message: "Request URL exceeds the maximum length of <N>"`,
`code: "UriTooLong"`. The `414` is JSON even if streaming `Accept` is present,
though endpoint-type check runs earlier so `405`/`406` wins if it fails. Server
does not rescue an overlong GET by POST fallback; clients should respect their
own URL limit and fall back to POST before sending.

Reference defaults (not fixed v1 wire constants; implementations **MAY**
configure and **SHOULD** document; matching maximizes interoperability):

| Limit | Default | Measured on / behavior |
| --- | --- | --- |
| Client GET URL length | `2000` chars | Full serialized endpoint URL including query; exceed → POST fallback with already-encoded args (reference `maxUrlLength`) |
| Server GET URL length | `8192` chars | Full serialized request URL; exceed → `414` `UriTooLong` JSON (reference option `maxUrlLength`); GET only |
| AQF parser limits | `32,768` chars, `4,096` values, depth `128` | GET query text; exceed → parser error treated as invalid GET args → `400` for `query` JSON, SSE `200` `error` for `stream` |
| AQF stringify depth | `512` | Nested composites; exceed → stringify error → client self-check fallback to POST |

Reference comparisons are strict greater-than (`>`). Server processing order
follows [core §6.5](specification.md#65-server-request-processing-order): the
GET branch for `query` and `stream` checks URL limit, then mode-specific
handling (`emptyOnly` empty query or `urlEncoded` AQF parse/decode/array check)
before execution. GET argument failures for `query` return `400` JSON; for
`stream` they become SSE `200` `error` events, while pre-stream
`405`/`406`/`413`/`414` errors remain JSON with their status. `POST` requests
ignore the URL query string for arguments
([core §6.9](specification.md#69-request-size-and-read-details)).

## 5. URL encoding conformance

Server implementing this extension (in addition to core):

- **MUST** advertise configured `getSupport` for `emptyOnly`/`urlEncoded`;
  `never` may be omitted or explicit; **MUST NOT** emit other values. `getSupport`
  applies to read endpoints (`query` and `stream`); `mutation` stays `POST`-only.
  Core-only servers emit only `protocolVersion`/`api`; both companions may emit
  `{ protocolVersion, getSupport, codec, api }`.
- **MUST** implement advertised/defaulted mode for read endpoints: in
  never/absent mode use POST-only core `405` wording (`Query endpoints only
  accept POST requests` for query; `Stream endpoints only accept POST requests`
  for stream); `emptyOnly` accept GET only with absent/empty query (`[]`) and
  reject non-empty query with message
  `GET requests in emptyOnly mode must not include a query string` (`query`:
  `400` JSON error `{ message, code? }`; `stream`: SSE `200` `error` event);
  `urlEncoded` interpret GET query as AQF of active `"web"`-encoded args or plain
  `"json"` args array (default/explicit), missing/empty means `[]`; with `"web"`
  the decoded result **MUST** be array (in `"json"` mode the parsed value
  **MUST** be array), else `query`: `400` JSON error `{ message, code? }`
  (reference non-array message `Query args in the URL must be an array`),
  `stream`: SSE `200` `error` event).
- **MUST** keep POST accepted for read endpoints in every mode; `mutation`
  remains POST-only; disallowed method `405` (GET-capable modes: `Query
  endpoints only accept GET or POST requests` for query, `Stream endpoints only
  accept GET or POST requests` for stream; core POST-only wording in
  never/absent mode). Query and mutation requests (query GET/POST and mutation
  POST) **MUST** accept `application/json` (clients send `Accept: application/json`
  by default, compatible caller override allowed); query/mutation streaming `Accept` `406`
  `Only stream endpoints can be streamed`. Stream GET and POST requests **MUST**
  require `Accept: text/event-stream` and return SSE; missing stream `Accept`
  `406` `Stream endpoints must be called with Accept: text/event-stream` follows
  core check order.
- **MUST** enforce server GET URL length limit for read endpoints returning
  `414` (`UriTooLong`, reference message
  `Request URL exceeds the maximum length of <N>`) as JSON before parsing query
  (reference default `8192`, configurable).
- **MUST** keep POST behavior/results/errors per core (selected codec behavior:
  `"json"` plain JSON or optional `"web"` codec-aware errors); stream GET
  argument failures follow core stream rules (pre-stream
  `405`/`406`/`413`/`414` JSON; other argument failures SSE `200` `error`).

Client implementing this extension (in addition to core):

- **MUST** validate discovery `getSupport` when present as exactly `"never"`,
  `"emptyOnly"` or `"urlEncoded"`, else reject with
  `Invalid TGP discovery document: getSupport must be "never", "emptyOnly" or "urlEncoded"`;
  absent defaults `"never"`; validation order `protocolVersion`, `codec` when
  present, `getSupport` when present, `api`.
- **MUST** support direct-call `TGPExecOptions.getMode?: TGPGetMode` (default
  `"never"`) and `TGPExecOptions.codec` (`"json"` default plain JSON or `"web"`);
  package `execQuery` and `execStream` use only passed `getMode`, never fetch
  discovery or change mode from metadata; `execMutation` always uses POST.
  Clients **MAY** always choose POST.
- **MUST** use GET only for read endpoints (`query` and `stream`); `mutation`
  remains POST-only. Query and mutation requests (query GET/POST and mutation
  POST) **MUST** accept JSON, sending `Accept: application/json` by default with
  compatible caller overrides allowed; stream GET and POST requests **MUST**
  send `Accept: text/event-stream` and return/parse SSE. Query/mutation streaming
  `Accept` remains rejected with `406` `Only stream endpoints can be streamed`.
- **MUST** in never/absent mode use POST only; `emptyOnly` use GET only for
  zero-argument read endpoints with no query string and POST for non-empty args;
  `urlEncoded` encode args once with selected codec (`"json"` plain identity or
  `"web"` active), use AQF GET only if stringify succeeds, URL length within
  configured client limit (reference default `2000`), and deep equality
  round-trip self-check passes; otherwise **MUST** fall back to POST with same
  already-encoded args and `Content-Type: application/json` (no re-encoding).
  The same selection and fallback rules apply to `query` and `stream`; query
  keeps the JSON `Accept` default and stream requests keep
  `Accept: text/event-stream` and SSE after fallback.
- **MUST** handle `400`/`414` and stream errors per core error handling with
  selected codec decoding (`"json"` plain JSON or `"web"` codec-aware parsing);
  stream GET argument failures after pre-stream checks use SSE `200` `error`;
  **MUST NOT** attempt GET for `mutation` endpoints.

## 6. Open questions / next steps

Open for future versions, not v1 behavior:

- **AQF formalization:** publish normative AQF grammar/stable reference,
  specify limits as constants/ranges, decide permanence of aliases like number
  `"-0"`, document URL query serialization normalization.
- **Limits/fallback:** whether AQF/URL limits should be negotiated or
  standardized beyond reference defaults and how servers advertise/discover
  limits.

## Appendix A. URL encoding reference implementation note

Checked against `@dldc/ts-api` standard preset:

- AQF helpers: `src/transports/web/helpers/jsonurl.ts` (`stringifyJsonURL`,
  `parseJsonURL`); client GET URL building/self-check/fallback:
  `src/transports/web/client.ts`, `helpers/getUrl.ts`; server GET decoding/URL:
  `src/transports/web/server.ts`, `helpers/path.ts`; limits:
  `src/transports/web/constants.ts`, `helpers/jsonurl.ts`.

Optional `getSupport` and its modes are TGP v1 additions; the `@dldc/ts-api` standard
preset provides AQF/URL behavior but does not advertise `getSupport`. Reference
defaults/knobs (client URL 2000; server URL 8192; AQF parser limits 32768 chars /
4096 values / depth 128; stringify depth 512; quoted messages) are current
`ts-api` behavior subject to change. Non-standard ts-api features outside v1:
custom codec/type extension APIs, custom AQF/URL helper use outside standard web
transport, and direct lower-level `http`/`sse`/`web` APIs without standard
preset. Core reference notes: [core Appendix A](specification.md#appendix-a-reference-implementation-note);
codec notes: [codec Appendix A](codecs.md#appendix-a-codec-reference-implementation-note).
