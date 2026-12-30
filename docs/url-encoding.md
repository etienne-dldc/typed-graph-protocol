# Typed Graph Protocol — Version 1 URL Encoding Specification

**Status:** early draft (protocol version 1).

**Scope:** optional discovery `get` modes and AQF GET query encoding for TGP v1
query endpoints.

**Core:** [docs/specification.md](specification.md). **Companion:**
[docs/codecs.md](codecs.md).

This optional extension to the [core protocol](specification.md) defines
top-level discovery `get` advertising GET support for query endpoints
(`"never"`, `"emptyOnly"` or `"urlEncoded"`; absent means `"never"`), and the
AQF GET request form in `urlEncoded` mode with client round-trip self-check and
POST fallback. Query endpoints still accept POST; mutations and streams remain
POST-only. With a codec active, GET query arguments encode `codec.encode(args)`;
in plain-JSON base mode they encode the plain arguments array with AQF.
Normative language and data-model conventions follow
[core §1](specification.md#12-data-model-conventions).

## 1. Scope and relationship to core

- **Core base:** all endpoint types use POST; query/mutation bodies are JSON
  text of the arguments array; core discovery is `{ protocolVersion: 1, api }`
  without requiring `codec` or `get`
  ([core §6.2](specification.md#62-base-request-summary)).
- **This extension:** adds optional `get` (§2). `emptyOnly` accepts GET on query
  endpoints only with zero arguments and no query string; `urlEncoded` accepts
  GET with query string `AQF(codec.encode(args))` when a codec is active
  (advertised or configured for a direct call), or `AQF(args)` in base mode.
  Query endpoints still accept POST; mutations/streams remain POST-only.
  Discovery is optional for calls; direct callers supply GET mode and encoding
  without fetching discovery.
- **Codec companion:** does not change codec rules, endpoint types, API tree
  shape, results, stream encoding or codec-aware error encoding; it adds `get`,
  GET query modes and GET URL-size limits/errors.
- **Endpoint type/discovery:** endpoint types are `ApiEndpoint.type`; combined
  discovery may be `{ protocolVersion, get, codec, api }`
  ([core §3](specification.md#3-typed-graph-model),
  [§4](specification.md#4-endpoint-types-and-transport-rules),
  [§5](specification.md#5-discovery)). Core-only servers emit only
  `protocolVersion` and `api`; this extension's servers advertise a valid `get`
  or omit it to mean `"never"`.

## 2. Discovery field: get

This specification defines optional top-level `get?: TGPGetMode` from
[`src/discovery.ts`](../src/discovery.ts) (`TGPGetMode` is
`"never" | "emptyOnly" | "urlEncoded"`), advertising query GET capability:

```json
{
  "protocolVersion": 1,
  "get": "urlEncoded",
  "codec": "web",
  "api": { "entries": [], "types": [] }
}
```

| `get` | Semantics |
| --- | --- |
| `"never"` / absent | GET unsupported; query endpoints POST-only with core `405` (`Query endpoints only accept POST requests`). |
| `"emptyOnly"` | GET only for zero-argument queries (empty args array): client sends `GET <endpointUrl>` with no query string; non-empty args use POST. Server accepts GET only with absent/empty query string and **MUST** reject non-empty GET query string with `400` JSON error `{ message, code? }`, message `GET requests in emptyOnly mode must not include a query string`. |
| `"urlEncoded"` | GET for query endpoints using AQF-encoded active-codec or plain args, with encode-once self-check, URL limits and POST fallback (§4). Missing/empty server query means `[]`. |

Rules:

- `get` **MUST** be exactly one of the three strings when present; otherwise
  clients **MUST** reject discovery with
  `Invalid TGP discovery document: get must be "never", "emptyOnly" or "urlEncoded"`.
  Absent is valid (`"never"`). Servers **MUST NOT** advertise other values.
- Core-only servers **MUST** emit only `protocolVersion` and `api`; servers
  implementing this extension **MAY** emit explicit `"never"` or a valid mode.
  Both companions may emit the combined shape above.
- Validation order is `protocolVersion`, then `codec` when present, then `get`
  when present, then `api` ([core §5.3](specification.md#53-client-discovery-validation)).
  `get` does not apply to discovery requests themselves.
- Direct callers configure GET mode out of band via the npm package's
  `TGPExecOptions.getMode?: TGPGetMode` (default `"never"`). The discovery field
  is `get`; the client option is `getMode`. `execQuery(baseUrl, path, args?,
  options?)` uses only passed `getMode` and never fetches discovery or derives
  mode from metadata. Clients **MAY** always choose POST instead of GET even
  when advertised mode allows GET. Direct callers choose `"emptyOnly"` or
  `"urlEncoded"` explicitly to use GET.

The `get` discovery field is a TGP v1 addition; the `@dldc/ts-api` standard
preset provides AQF/URL behavior without advertising `get` (Appendix A).

## 3. GET query value and AQF

### 3.1 Overview and wire value

Short query calls may encode the **arguments value** into the URL query string
using **AQF** (JSONURL AQF mode), a compact URL-oriented text syntax for
JSON-compatible values (not JSON; uses `(...)` composites, `:` keys, `,`
separators and `!` escapes). The GET wire value is:

```
AQF( codec.encode(args) )   when a codec is active (advertised or configured)
AQF( args )                 in plain-JSON base mode (no codec)
```

The query value is the arguments value itself (the plain arguments array or its
active-codec encoding); the endpoint path travels in the URL. For args
`["foo", 123]`:

1. **Plain-JSON base:** AQF `(foo,123)` → `GET /api/Graph.aQuery?(foo,123)`.
2. **`web` codec:** `codec.encode(["foo",123])` =
   `{"json":["foo",123]}`; `meta` appears only when tagged values occur. AQF
   `(json:(foo,123))` → `GET /api/Graph.aQuery?(json:(foo,123))`.

The server parses the query with AQF: base mode requires the parsed value to be
an array; with active codec it applies `codec.decode` and requires the result
to be an array. In the web example AQF yields `{"json":["foo",123]}` and decode
yields `["foo",123]`. A `Date` argument with `web` encodes to
`{"json":["2024-01-15T00:00:00.000Z"],"meta":{"values":{"0":["date"]},"v":1}}`
and AQF `(json:(2024-01-15T00!:00!:00.000Z),meta:(values:(0:(date)),v:1))`
(ISO colons and metadata `:` escaped as `!:`, key `0` is a string key).

### 3.2 Encoding rules (canonical AQF output)

`stringifyJsonURL` operates on the JSON-compatible value it is given (codec
output when active, else plain args array):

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

Clients implementing this extension **MUST** honor active GET mode and **MAY**
always choose POST instead of GET. Mutations/streams always POST per core.
Active client mode comes only from `TGPExecOptions.getMode?: TGPGetMode`
(default `"never"`); `execQuery` uses passed `getMode` and never fetches
discovery or uses discovery metadata.

Query selection algorithm:

1. If mode is `"never"`/absent or client chooses POST, use core POST with active
   encoding applied once to args.
2. `"emptyOnly"`: if args is empty and client chooses GET, send
   `GET <endpointUrl>` with no query string (server treats as `[]` without AQF
   or codec decode); if args non-empty, **MUST** use POST with args encoded once.
3. `"urlEncoded"` when choosing GET:
   1. Encode positional args exactly once: `encodedArgs = codec.encode(args)`
      with active `web`, else `encodedArgs = args` (plain JSON). The same
      encoded value is used for GET query and any fallback POST body; **do not
      encode again**.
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
   5. On pass, send `GET <url>` (reference default header
      `Content-Type: application/json`, caller headers merged). On fallback,
      send `POST <endpointUrl>` per core with body `JSON.stringify(encodedArgs)`
      (already encoded once), `Content-Type: application/json`, same args. The
      server sees identical input on either path after active codec handling.

This prevents sending GET when AQF cannot round-trip (e.g. values JSON/AQF
would merge to `null`, `-0`/`NaN` in plain base, unsupported runtime values or
URL serialization changes). Reference tests verify encoding runs once and
fallback body uses the already-encoded value.

### 4.2 Server GET decoding, limits and errors

Servers honor configured/advertised `get`; mutations/streams stay POST-only and
core endpoint-type transport rules apply. In `"never"`/absent, query is
POST-only with core `405` (`Query endpoints only accept POST requests`). In
`"emptyOnly"`/`"urlEncoded"`, query method validation accepts GET/POST;
disallowed method returns `405` message
`Query endpoints only accept GET or POST requests`; streaming `Accept` on query
still returns `406` `Only stream endpoints can be streamed`. Endpoint-type
checks run earlier.

GET decoding by mode:

- **`never`/absent:** GET rejected with core `405`.
- **`emptyOnly`:** absent/empty query string yields args `[]` without AQF or
  codec decoding; non-empty query string **MUST** return `400` JSON error
  `{ message, code? }` with message
  `GET requests in emptyOnly mode must not include a query string`.
- **`urlEncoded`:** absent/`?` query yields `[]` without AQF decoding; otherwise
  parse `url.search` as AQF and apply active decoding: base parsed value
  **MUST** be the args array; active `web` applies `codec.decode(parsed)` and
  result **MUST** be an array. AQF parse failure, decode failure or non-array
  result rejects with `400` JSON error `{ message, code? }` (reference
  non-array message `Query args in the URL must be an array`).

**URL length limit:** reference server checks full serialized request URL
(`url.toString().length`, including scheme/host/base path/query) on GET before
parsing query; non-GET is not subject to this check. Exceeding server
`maxUrlLength` (default `8192`) returns `414` JSON error with
`message: "Request URL exceeds the maximum length of <N>"`, `code: "UriTooLong"`.
The `414` is JSON even if streaming `Accept` is present, though endpoint-type
check runs earlier so `405`/`406` wins if it fails. Server does not rescue an
overlong GET by POST fallback; clients should respect their own URL limit and
fall back to POST before sending.

Reference defaults (not fixed v1 wire constants; implementations **MAY**
configure and **SHOULD** document; matching maximizes interoperability):

| Limit | Default | Measured on / behavior |
| --- | --- | --- |
| Client GET URL length | `2000` chars | Full serialized endpoint URL including query; exceed → POST fallback with already-encoded args (reference `maxUrlLength`) |
| Server GET URL length | `8192` chars | Full serialized request URL; exceed → `414` `UriTooLong` JSON (reference option `maxUrlLength`); GET only |
| AQF parser limits | `32,768` chars, `4,096` values, depth `128` | GET query text; exceed → parser error treated as invalid GET args → `400` |
| AQF stringify depth | `512` | Nested composites; exceed → stringify error → client self-check fallback to POST |

Reference comparisons are strict greater-than (`>`). Server processing order
follows [core §6.5](specification.md#65-server-request-processing-order): GET
branch checks URL limit, then mode-specific handling (`emptyOnly` empty query or
`urlEncoded` AQF parse/decode/array check) before execution; GET argument
failures return `400` JSON and `414` returns JSON with status even for streams.
On POST endpoints URL query string is ignored for arguments
([core §6.9](specification.md#69-request-size-and-read-details)).

## 5. URL encoding conformance

Server implementing this extension (in addition to core):

- **MUST** advertise configured GET mode via `get` for `emptyOnly`/`urlEncoded`;
  `never` may be omitted or explicit; **MUST NOT** emit other values. Core-only
  servers emit only `protocolVersion`/`api`; both companions may emit
  `{ protocolVersion, get, codec, api }`.
- **MUST** implement advertised/defaulted mode: never/absent POST-only core
  `405`; `emptyOnly` accept GET only absent/empty query (`[]`), reject non-empty
  query with `400` message
  `GET requests in emptyOnly mode must not include a query string`; `urlEncoded`
  interpret GET query as AQF of active `web`-encoded args or plain args array,
  missing/empty means `[]`, decoded result **MUST** be array else `400`
  (reference message `Query args in the URL must be an array`).
- **MUST** keep POST accepted for queries in every mode; mutations/streams
  remain POST-only; disallowed method `405` (`Query endpoints only accept GET or
  POST requests` in GET-capable modes, core POST-only wording for never/absent),
  core streaming `Accept` `406` rules apply.
- **MUST** enforce server GET URL length limit returning `414` (`UriTooLong`,
  reference message `Request URL exceeds the maximum length of <N>`) as JSON
  before parsing query (reference default `8192`, configurable).
- **MUST** keep POST behavior/results/errors per core (codec-aware errors when
  codec extension implemented).

Client implementing this extension (in addition to core):

- **MUST** validate discovery `get` when present as exactly `"never"`,
  `"emptyOnly"` or `"urlEncoded"`, else reject with
  `Invalid TGP discovery document: get must be "never", "emptyOnly" or "urlEncoded"`;
  absent defaults `"never"`; validation order `protocolVersion`, `codec` when
  present, `get` when present, `api`.
- **MUST** support direct-call `TGPExecOptions.getMode?: TGPGetMode` (default
  `"never"`); package `execQuery` uses only passed `getMode`, never fetches
  discovery or changes mode from metadata; clients **MAY** always choose POST.
- **MUST** use GET only for `query` endpoints; mutations/streams remain POST;
  streams still send `Accept: text/event-stream`.
- **MUST** in never/absent use POST only; `emptyOnly` use GET only for
  zero-argument queries with no query string and POST for non-empty args;
  `urlEncoded` encode args once, use AQF GET only if stringify succeeds, URL
  length within configured client limit (reference default `2000`), and deep
  equality round-trip self-check passes; otherwise **MUST** fall back to POST
  with same already-encoded args and `Content-Type: application/json` (no
  re-encoding).
- **MUST** handle `400`/`414` per core error handling with codec-aware parsing
  when `web` active; **MUST NOT** attempt GET for mutation/stream endpoints.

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

Optional `get` and its modes are TGP v1 additions; the `@dldc/ts-api` standard
preset provides AQF/URL behavior but does not advertise `get`. Reference
defaults/knobs (client URL 2000; server URL 8192; AQF parser limits 32768 chars /
4096 values / depth 128; stringify depth 512; quoted messages) are current
`ts-api` behavior subject to change. Non-standard ts-api features outside v1:
custom codec/type extension APIs, custom AQF/URL helper use outside standard web
transport, and direct lower-level `http`/`sse`/`web` APIs without standard
preset. Core reference notes: [core Appendix A](specification.md#appendix-a-reference-implementation-note);
codec notes: [codec Appendix A](codecs.md#appendix-a-codec-reference-implementation-note).
