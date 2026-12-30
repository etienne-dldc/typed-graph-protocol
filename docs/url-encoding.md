# Typed Graph Protocol — Version 1 URL Encoding Specification

**Status:** early draft (protocol version 1).

**What this covers.** An optional extension for read endpoints (`query` and
`stream`) that lets callers put arguments in the URL query string using AQF.
It defines how a server advertises GET support with `getSupport`, how clients
choose between `GET` and `POST`, the AQF query format, and the server-side limits
and errors.

**How to think about it.** A `POST` request puts the positional arguments array
in JSON in the body, which is flexible and easy to round-trip. A `GET` request
can be nicer for short, cacheable or inspectable reads, but it has to put the
same arguments into a URL query string. This extension uses a compact text
format called AQF for those arguments and lets the client check that the URL
decodes back to exactly the same value. If the value cannot round-trip safely, or
the URL is too long, the client simply uses `POST` instead. A client always has
that freedom, and mutations always use `POST`.

**A small example.** For the read endpoint `Graph.todos` called with `[10]`, a
server with `"getSupport": "urlEncoded"` can accept:

- Under default `"json"`: `GET /api/Graph.todos?(10)` — the query value is the
  arguments array `[10]` encoded as AQF.
- Under `"web"`: `GET /api/Graph.todos?(json:(10))` — the query value is
  `AQF(codec.encode([10]))`, which decodes back to the envelope
  `{"json":[10]}` and then to `[10]`.

**Core:** [docs/specification.md](specification.md). **Companion:**
[docs/codecs.md](codecs.md) defines the codec names `"json"` (default) and
`"web"`. Normative language and data-model conventions follow
[core §1](specification.md#12-data-model-conventions).

## 1. Scope and relationship to core

The core protocol uses `POST` for every endpoint type. Query and mutation
responses are JSON, so query/mutation requests must accept JSON; the package
client sends `Accept: application/json` by default. Streams use SSE and require
`Accept: text/event-stream`. Core discovery is `{ protocolVersion: 1, api }` and
does not require `codec` or `getSupport`
([core §6.2](specification.md#62-requests-headers-and-arguments)).

This extension adds optional `getSupport` (§2):

- `"emptyOnly"` accepts `GET` on read endpoints (`query` and `stream`) only when
  there are zero arguments and no query string.
- `"urlEncoded"` accepts `GET` with a query string of
  `AQF(codec.encode(args))` when the `"web"` codec is active, or `AQF(args)` in
  default/explicit `"json"` plain-JSON mode.

Read endpoints still accept `POST` in every mode, and `mutation` remains
`POST`-only. Query GET requests must accept JSON, and the package client sends
`Accept: application/json` by default; stream GET requests require
`Accept: text/event-stream` and return SSE. Discovery is optional for calls:
direct callers supply `TGPExecOptions.codec` (default `"json"`) and
`TGPExecOptions.getMode` (default `"never"`) plus the encoding choice without
fetching discovery.

The codec companion is unchanged: it does not alter codec rules (`"json"` default
plain JSON or optional `"web"`), endpoint types, API tree shape, results, stream
encoding or codec-aware errors. This extension only adds `getSupport`, GET URL
modes, GET URL-size limits and their errors.

Endpoint types come from `ApiEndpoint.type` ([core §3](specification.md#3-describing-an-api-with-the-typed-graph),
[§4](specification.md#4-endpoints-and-transport-rules),
[§5](specification.md#5-discovery)). `query` and `stream` are read endpoints
eligible for `getSupport`; `mutation` is a write and is always `POST`-only. A
combined discovery document may look like
`{ protocolVersion, getSupport, codec, api }`. Core-only servers emit only
`protocolVersion` and `api`; servers implementing this extension advertise a
valid `getSupport` or omit it to mean `"never"`.

## 2. Discovery field: getSupport

The discovery field is optional `getSupport?: TGPGetMode` from
[`src/discovery.ts`](../src/discovery.ts). `TGPGetMode` is
`"never" | "emptyOnly" | "urlEncoded"`. It advertises GET capability for read
endpoints (`query` and `stream`):

```json
{
  "protocolVersion": 1,
  "getSupport": "urlEncoded",
  "codec": "web",
  "api": { "entries": [], "types": [] }
}
```

### 2.1 What the modes mean

- **`"never"` or absent:** GET is unsupported. Read endpoints are `POST`-only,
  with the core `405` messages: `Query endpoints only accept POST requests`
  for query and `Stream endpoints only accept POST requests` for stream.
- **`"emptyOnly"`:** GET is allowed only for zero-argument read endpoints, whose
  arguments array is empty. The client sends `GET <endpointUrl>` with no query
  string; non-empty arguments use `POST`. The server accepts GET only with an
  absent or empty query string and **MUST** reject a non-empty query string with
  message `GET requests in emptyOnly mode must not include a query string`
  (`query` returns a `400` JSON error `{ message, code? }`; `stream` reports an
  SSE `200` `error` event carrying the error payload).
- **`"urlEncoded"`:** GET is allowed for read endpoints (`query` and `stream`)
  using AQF-encoded `"web"` arguments or plain `"json"` arguments, with an
  encode-once self-check, URL limits and `POST` fallback (§5). A missing or empty
  server query means `[]`.

### 2.2 Validation and the client shortcut

- `getSupport`, when present, **MUST** be exactly one of the three strings.
  Otherwise clients **MUST** reject discovery with
  `Invalid TGP discovery document: getSupport must be "never", "emptyOnly" or "urlEncoded"`.
  Absent is valid and means `"never"`. Servers **MUST NOT** advertise any other
  value.
- Core-only servers **MUST** emit only `protocolVersion` and `api`. Servers
  implementing this extension **MAY** emit explicit `"never"` or a valid mode.
  A server implementing both companions may emit the combined shape above.
- Validation order is `protocolVersion`, then `codec` when present, then
  `getSupport` when present, then `api`
  ([core §5.3](specification.md#53-validating-discovery-on-the-client)).
  `getSupport` does not apply to discovery requests themselves.
- Direct callers configure GET mode out of band with the npm package's
  `TGPExecOptions.getMode?: TGPGetMode` (default `"never"`). The discovery field
  is `getSupport`; the client option is `getMode`. Do not confuse them.
- `execQuery(baseUrl, path, args?, options?)` and `execStream(...)` use only the
  passed `getMode` and never fetch discovery or derive mode from metadata.
  `execMutation(...)` always uses `POST`.
- Direct `TGPExecOptions.codec` defaults to `"json"` plain JSON; explicit
  `"json"` is equivalent to omitted, and `"web"` selects strict envelope
  encoding.
- Query and mutation requests must accept JSON; the package client sends
  `Accept: application/json` by default. Stream requests require
  `Accept: text/event-stream` and return SSE for both `GET` and `POST`.
- Clients **MAY** always choose `POST` instead of `GET`, even when the advertised
  mode allows GET. Direct callers choose `"emptyOnly"` or `"urlEncoded"`
  explicitly to use GET.

The `getSupport` discovery field is a TGP v1 addition; the `@dldc/ts-api`
standard preset provides AQF/URL behavior without advertising `getSupport`
(Appendix A).

## 3. How GET requests work

### 3.1 The query value

Short read calls (`query` or `stream` using GET) may encode the **arguments
value** into the URL query string using **AQF** (JSONURL AQF mode). AQF is a
compact URL-oriented text syntax for JSON-compatible values. It is not JSON: it
uses `(...)` composites, `:` keys, `,` separators and `!` escapes.

The GET wire value is:

```text
AQF( codec.encode(args) )   when "web" codec is active (advertised or configured)
AQF( args )                 in default/explicit "json" plain-JSON mode (no envelope)
```

The query value is the arguments value itself: the plain arguments array for
`"json"`, or its `"web"` codec encoding. The endpoint path travels in the URL.
For arguments `["foo", 123]`:

1. **Default `"json"`:** AQF `(foo,123)` →
   `GET /api/Graph.aQuery?(foo,123)`.
2. **`"web"` codec:** `codec.encode(["foo",123])` is
   `{"json":["foo",123]}` (`meta` appears only when tagged values occur). AQF
   `(json:(foo,123))` → `GET /api/Graph.aQuery?(json:(foo,123))`.

A `Date` argument with `"web"` encodes to
`{"json":["2024-01-15T00:00:00.000Z"],"meta":{"values":{"0":["date"]},"v":1}}`,
which becomes the AQF query
`(json:(2024-01-15T00!:00!:00.000Z),meta:(values:(0:(date)),v:1))`. ISO colons
and metadata colons are escaped as `!:`, and key `0` is a string key.

### 3.2 What the server does

The server parses the query with AQF. In default or explicit `"json"` mode, the
parsed value **MUST** be the arguments array with no transform. With `"web"`
active, the server applies `codec.decode` and requires the result to be an
array. For `stream` GET requests, the response after argument decoding is still
SSE; argument failures follow the core stream error rules
([core §4.3](specification.md#43-error-wording-and-check-order)). In the web
example above, AQF yields `{"json":["foo",123]}` and decode yields `["foo",123]`.

## 4. AQF query syntax

### 4.1 Encoding rules (canonical AQF output)

`stringifyJsonURL` operates on the JSON-compatible value it is given: the `"web"`
codec output when active, or the plain `"json"` arguments array otherwise.
Scalar and container values encode like this:

- `null`, `true` and `false` encode as `null`, `true` and `false`.
- A finite normal number `n` encodes as `String(n)` using JavaScript number
  stringification, for example `123`, `-1.5` or `1e+21`. `-0` has no JSON-safe
  representation here and is handled by the web `number` tag before AQF.
- `undefined` at the root returns `undefined` (no string). In arrays or objects
  it becomes `null`; `"web"` encodes it via a tag first, otherwise the GET
  self-check rejects the lossy encoding and falls back to `POST`.
- A `function` at the root encodes as `(:)`; as an array element or object
  member it is skipped. These inputs are non-JSON, and the self-check catches
  lossy cases.
- `bigint` and `symbol` throw `TypeError`, so the client self-check falls back
  to `POST`.
- Arrays encode as `()` when empty and `(v1,v2,...)` otherwise. The reference
  skips sparse holes and functions, converts `undefined`/`null` elements to
  `null`, and throws on cycles.
- Objects encode as `(:)` when empty and `(k1:v1,k2:v2,...)` otherwise. Own
  enumerable string keys appear in JavaScript order; functions are skipped,
  `undefined`/`null` values become `null`, and cycles throw.

String encoding (`stringifyString(text, isKey)`) follows these rules:

1. The empty string encodes as `!e`, both as a value and as a key.
2. `"true"`, `"false"`, `"null"`, or a string matching
   `^-?\d+(?:\.\d+)?(?:[eE][-]?\d+)?$` emits unchanged as an object key
   (object keys always parse as strings). As a value, prefix it with `!`
   (`!true`, `!0`, `!-1.5`).
3. Strings matching `^-?\d+(?:\.\d+)?[eE]\+\d+$` such as `1e+3` or `-1.0e+3`
   replace the first `+` with `!+` (`1e!+3`, `-1.0e!+3`).
4. Strings matching `^-?\d+(?:\.\d+)?[eE] \d+$` such as `1e 3` or `-1e 3` get a
   leading `!` and replace the space with `+` (`!1e+3`, `!-1e+3`).
5. Otherwise, percent-encode using the same behavior as `encodeURIComponent`,
   then apply these literal escapes: `%20` → `+`; `!`/`%21` → `!!`; `%24` → `$`;
   `(`/`%28` → `!(`; `)`/`%29` → `!)`; `+`/`%2B` → `!+`; `,`/`%2C` → `!,`;
   `:`/`%3A` → `!:`; `%3B` → `;`. Other characters remain UTF-8 percent-encoded
   (for example `é` → `%C3%A9`, `"` → `%22`, `/` → `%2F`, `%` → `%25`).
   Characters that `encodeURIComponent` leaves alone (letters, digits, `-`, `_`,
   `.`, `~`, `*`, `'`, and mapped `$` and `;`) stay literal.

Examples:

```text
null→null; []→(); {}→(:); [[],{}]→((),(:)); {a:{},b:[]}→(a:(:),b:())
""→!e; "!"→!!; "!e"→!!e; " "→+; "+"→!+; "a b"→a+b; "a+b"→a!+b
"a(b)"→a!(b!); "a,b"→a!,b; "a:b"→a!:b; "a!b"→a!!b; "a%b"→a%25b
"a\"b"→a%22b; "a;b"→a;b; "a/b"→a%2Fb; "é"→%C3%A9
"true"→!true; "0"→!0; "-1"→!-1; "1e3"→!1e3; "1e+3"→1e!+3
"-1e+3"→-1e!+3; "1e 3"→!1e+3; "-1e 3"→!-1e+3
{a:1,b:"x"}→(a:1,b:x); {"":1}→(!e:1); {true:"false"}→(true:!false)
{"-1":"x"}→(-1:x); {"1e+3":"x"}→(1e!+3:x); {"1e 3":"x"}→(!1e+3:x)
{"!":","}→(!!:!,); {"(":")"}→(!(:!)); {"a b":"x y"}→(a+b:x+y)
```

Stringifier guards: cycles throw `TypeError`; nesting depth greater than `512`
throws `RangeError`.

### 4.2 Decoding rules (AQF parser)

`parseJsonURL` follows these rules:

- Accepts an optional leading `?` and strips it. Empty input (or just `?`) is
  invalid. The entire remainder **MUST** be exactly one value; trailing text
  throws `SyntaxError`.
- Composites: `()` is an empty array; `(:)` is an empty object;
  `(v1,v2,...)` is an array; `(k1:v1,k2:v2,...)` is an object. An object is
  detected when the first literal is followed by `:`; keys parse in
  forced-string mode. A nested `(` directly after the opening delimiter is an
  array element. Values separate by commas; missing or extra separators,
  unclosed composites, empty object values and malformed structures throw
  `SyntaxError`.
- Literals classify in this order: exact `true`/`false`/`null` become
  boolean/null unless in forced-string mode (an object key or `!`-escaped);
  then number grammar with optional `-`, integer (`0` or non-zero-leading
  digits), optional `.digits`, and optional `[eE]` with optional raw `+`/`-`
  and digits. For example `-0` becomes number `-0`, `-1e3` becomes `-1000`,
  and `01` fails number parsing and becomes the string `"01"`. Otherwise the
  literal is a string.
- String decoding: a raw `+` becomes a space unless preceded by an odd number of
  bang escape tokens (`!` or percent-encoded `%21`). Thus `!+` is literal `+`,
  while `!!+` is `! ` (bang plus space). `%HH` is percent-decoded; a malformed
  `%` throws `SyntaxError`. A decoded string of exactly `!e` becomes `""`, while
  `!!e` unescapes to literal `"!e"`. Then `!X` unescapes for `X` in
  `! ( ) + , - : 0 1 2 3 4 5 6 7 8 9 t f n`; any other escape or a trailing `!`
  throws `SyntaxError`. Percent-decoding happens before escape unescaping, so
  `%21%21` becomes `"!!"` and then `"!"`.
- Reference parser defaults: at most `32768` (`1 << 15`) input characters, at
  most `4096` (`1 << 12`) values, and composite depth at most `128`. Exceeding
  these throws `MaxParseChars`, `MaxParseValues` or `MaxParseDepth`.

Examples: `parse("-0")` → `-0` (number);
`parse("(-1,-1.5,-123,-1e3)")` → `[-1,-1.5,-123,-1000]`;
`parse("(!-0,!-1,!-1.5,!-123,!-1e3)")` →
`["-0","-1","-1.5","-123","-1e3"]`; `parse("!-1")` → `"-1"`;
`parse("(!!-1)")` → `["!-1"]`; `parse("a%2Bb")` → `"a+b"`;
`parse("a+b")` → `"a b"`; `parse("a!+b")` → `"a+b"`.

## 5. Client GET selection and POST fallback

Clients implementing this extension **MUST** honor the active GET mode for read
endpoints (`query` and `stream`) and **MAY** always choose `POST` instead of
`GET`. `mutation` is always `POST` per core. The active client mode comes only
from `TGPExecOptions.getMode?: TGPGetMode` (default `"never"`). `execQuery` and
`execStream` use the passed `getMode` and never fetch discovery or use discovery
metadata; `execMutation` always uses `POST`. The selected codec comes only from
`TGPExecOptions.codec` (`"json"` default plain JSON or `"web"` strict envelope)
and is never derived from discovery.

For a read endpoint, selection works like this. Query requests must accept JSON,
and the package client sends `Accept: application/json` by default. Stream
requests require `Accept: text/event-stream` and expect an SSE response.

1. If the mode is `"never"`/absent, or the client chooses `POST`, use core `POST`
   with the selected codec applied once to the arguments. Query sends the
   package default `Accept: application/json`; stream sends
   `Accept: text/event-stream` and expects SSE.
2. In `"emptyOnly"` mode, if the arguments are empty and the client chooses
   `GET`, send `GET <endpointUrl>` with no query string. The server treats it as
   `[]` without AQF or codec decode. Query GET sends the package default
   `Accept: application/json`; stream GET sends `Accept: text/event-stream` and
   expects SSE. If the arguments are non-empty,
   the client **MUST** use `POST` with the arguments encoded once.
3. In `"urlEncoded"` mode, when choosing `GET`:
   1. Encode positional arguments exactly once:
      `encodedArgs = codec.encode(args)` when `"web"` is active, otherwise
      `encodedArgs = args` for default/explicit `"json"` plain JSON with no
      envelope transform. Use this same encoded value for the GET query and any
      fallback `POST` body; **do not encode again**.
   2. Try AQF stringify on `encodedArgs`. If it throws or returns `undefined`,
      choose `POST` fallback.
   3. Build the endpoint URL from the base URL plus the encoded path and set the
      query to `?` plus the AQF string. If the full URL string length exceeds
      the client `maxUrlLength` (default `2000`), choose `POST` fallback.
   4. Run the **round-trip self-check**: parse the built URL `search` with the
      AQF parser and compare it to `encodedArgs` using deep JSON equality.
      Primitives compare with `Object.is` (`NaN` is equal to `NaN`, while `-0`
      is distinct from `0`). Arrays must have the same length with recursively
      equal items. Objects must have the same own enumerable key count, with all
      keys present in both and recursively equal values (key order is
      irrelevant). Parse failure or inequality means `POST` fallback.
   5. If the self-check passes, send `GET <url>`. There is no body and the spec
      does not require `Content-Type`; the reference/package clients currently
      send `Content-Type: application/json` on `GET`. The package client sends
      `Accept: application/json` for query and `Accept: text/event-stream` for
      stream; the reference client sends no `Accept` for query and sends
      `Accept: text/event-stream` for stream. Caller `init.headers` are merged
      over client defaults. For stream, require `Accept: text/event-stream` and
      expect SSE. On fallback, send
      `POST <endpointUrl>` per core with body `JSON.stringify(encodedArgs)`
      (already encoded once), `Content-Type: application/json` and the same
      arguments. Query sends the package default `Accept: application/json`;
      stream sends `Accept: text/event-stream` and expects SSE. The server sees
      identical input on either path after selected-codec handling.

The self-check exists to prevent sending a GET when AQF cannot round-trip the
value. Examples include values that JSON and AQF would merge to `null`, `-0` or
`NaN` in plain `"json"` mode, unsupported runtime values, or URL serialization
changes. The same selection and fallback rules apply to `query` and `stream`.
Reference tests verify that encoding runs once and that the fallback body uses
the already-encoded value.

## 6. Server GET handling, limits and errors

Servers honor the configured or advertised `getSupport` for read endpoints
(`query` and `stream`). `mutation` remains `POST`-only, and core endpoint-type
transport rules still apply. In `"never"`/absent mode:

- `query` is `POST`-only and returns `405`
  `Query endpoints only accept POST requests`.
- `stream` is `POST`-only and returns `405`
  `Stream endpoints only accept POST requests`.

In `"emptyOnly"` or `"urlEncoded"` mode, method validation for `query` and
`stream` accepts `GET` or `POST`. Any other method returns `405` with
`Query endpoints only accept GET or POST requests` for query or
`Stream endpoints only accept GET or POST requests` for stream.

### 6.1 Accept headers and check order

Query and mutation requests (query `GET` or `POST`, and mutation `POST`) follow
the core JSON `Accept` rule: they must accept `application/json`. The package
client sends `Accept: application/json` by default; the reference client sends
no `Accept` header for query/mutation and sets only
`Content-Type: application/json`, and the reference server only checks the
streaming `Accept` substring rather than requiring a JSON `Accept`. Clients
**MUST NOT** rely on that leniency. A query or mutation `Accept` containing
`text/event-stream` returns `406` `Only stream endpoints can be streamed`; for
query, streaming is checked before the method.

Stream requests (`GET` or `POST`) always require
`Accept: text/event-stream`. A missing streaming `Accept` returns `406`
`Stream endpoints must be called with Accept: text/event-stream`.

Check order follows [core §4.3](specification.md#43-error-wording-and-check-order).
For `stream`, the method is checked before streaming, so in `"never"`/absent
mode a `GET` stream returns `405`; in GET-capable modes a method-allowed stream
with the wrong `Accept` returns `406`. Endpoint-type checks run before argument
decode and URL-limit checks.

### 6.2 Decoding GET by mode

- **`"never"`/absent:** GET is rejected with core `405`, using the POST-only
  method messages above.
- **`"emptyOnly"`:** an absent or empty query string yields arguments `[]`
  without AQF or codec decoding. A non-empty query string **MUST** be rejected
  with `GET requests in emptyOnly mode must not include a query string`. For
  `query`, this is a `400` JSON error `{ message, code? }`; for `stream`, it
  follows core stream argument-failure rules and emits an SSE `200` `error`
  event after the pre-stream 405/406/413/414 checks.
- **`"urlEncoded"`:** an absent query or just `?` yields `[]` without AQF
  decoding. Otherwise, parse `url.search` as AQF and apply the selected codec
  decoding. In default/explicit `"json"` mode, the parsed value **MUST** be the
  arguments array with no transform. With `"web"` active, apply
  `codec.decode(parsed)` and require the result to be an array. An AQF parse
  failure, decode failure or non-array result is an argument failure: `query`
  returns a `400` JSON error `{ message, code? }` (the reference non-array
  message is `Query args in the URL must be an array`), while `stream` follows
  core stream argument-failure rules and emits an SSE `200` `error` event after
  the pre-stream 405/406/413/414 checks.

### 6.3 URL length limit and reference defaults

The reference server checks the full serialized request URL
(`url.toString().length`, including scheme, host, base path and query) on GET
for both `query` and `stream` read endpoints, before parsing the query. Non-GET
requests are not subject to this check. Exceeding the server `maxUrlLength`
(default `8192`) returns a `414` JSON error with
`message: "Request URL exceeds the maximum length of <N>"` and
`code: "UriTooLong"`. The `414` is JSON even when a streaming `Accept` is
present, though endpoint-type checks run earlier, so `405` or `406` wins when
that check fails. The server does not rescue an overlong GET with a POST
fallback; clients should respect their own URL limit and fall back to `POST`
before sending.

The reference defaults below are not fixed v1 wire constants. Implementations
**MAY** configure different limits and **SHOULD** document them; matching the
defaults maximizes interoperability. Comparisons are strict greater-than (`>`).

- **Client GET URL length: `2000` characters.** Measured on the full serialized
  endpoint URL including the query (reference `maxUrlLength`). Exceeding it
  triggers `POST` fallback with the already-encoded arguments.
- **Server GET URL length: `8192` characters.** Measured on the full serialized
  request URL (reference option `maxUrlLength`), GET only. Exceeding it returns
  `414` `UriTooLong` JSON.
- **AQF parser limits: `32,768` characters, `4,096` values, depth `128`.**
  Measured on GET query text. Exceeding a limit is a parser error treated as
  invalid GET arguments: `400` JSON for `query`, SSE `200` `error` for `stream`.
- **AQF stringify depth: `512`.** Measured on nested composites. Exceeding it is
  a stringify error that makes the client self-check fall back to `POST`.

Server processing order follows
[core §6.5](specification.md#65-server-processing-order). The GET branch for
`query` and `stream` checks the URL limit, then mode-specific handling
(`emptyOnly` empty query or `urlEncoded` AQF parse/decode/array check), before
execution. GET argument failures return `400` JSON for `query` and become SSE
`200` `error` events for `stream`, while pre-stream `405`/`406`/`413`/`414`
errors remain JSON with their HTTP status. `POST` requests ignore the URL query
string for arguments
([core §6.8](specification.md#68-limits-and-request-sizes)).

## 7. URL encoding conformance

### 7.1 Server requirements

A server implementing this extension, in addition to core, must satisfy:

- **Advertise `getSupport` correctly.** **MUST** advertise configured `getSupport`
  for `"emptyOnly"`/`"urlEncoded"`. `"never"` may be omitted or explicit;
  **MUST NOT** emit other values. `getSupport` applies to read endpoints (`query`
  and `stream`); `mutation` stays `POST`-only. Core-only servers emit only
  `protocolVersion` and `api`; both companions may emit
  `{ protocolVersion, getSupport, codec, api }`.
- **Implement the advertised/defaulted mode.** In `"never"`/absent mode, use the
  POST-only core `405` messages: `Query endpoints only accept POST requests` for
  query and `Stream endpoints only accept POST requests` for stream. In
  `"emptyOnly"`, accept GET only with an absent/empty query (`[]`) and reject a
  non-empty query with `GET requests in emptyOnly mode must not include a query
  string` (`query`: `400` JSON error `{ message, code? }`; `stream`: SSE `200`
  `error` event). In `"urlEncoded"`, interpret the GET query as AQF of active
  `"web"`-encoded arguments or the plain `"json"` arguments array
  (default/explicit); missing/empty means `[]`. With `"web"`, the decoded result
  **MUST** be an array; in `"json"` mode, the parsed value **MUST** be an array.
  Failure returns `query`: `400` JSON error `{ message, code? }` (reference
  non-array message `Query args in the URL must be an array`), or `stream`: SSE
  `200` `error` event.
- **Keep POST and enforce methods.** **MUST** keep POST accepted for read
  endpoints in every mode; `mutation` remains `POST`-only. Disallowed methods
  return `405` (GET-capable modes: `Query endpoints only accept GET or POST
  requests` for query and `Stream endpoints only accept GET or POST requests`
  for stream; core POST-only wording in `"never"`/absent mode).
- **Accept headers.** Query and mutation requests (query GET/POST and mutation
  POST) **MUST** accept `application/json`; the package client sends
  `Accept: application/json` by default. Query/mutation streaming `Accept`
  returns `406` `Only stream endpoints can be streamed`. Servers **MUST** require
  `Accept: text/event-stream` on stream GET and POST requests and return SSE; a
  missing stream `Accept` returns `406`
  `Stream endpoints must be called with Accept: text/event-stream` following the
  core check order.
- **Enforce server URL length.** **MUST** enforce the server GET URL length
  limit for read endpoints, returning `414` (`UriTooLong`, reference message
  `Request URL exceeds the maximum length of <N>`) as JSON before parsing the
  query (reference default `8192`, configurable).
- **Preserve core behavior.** **MUST** keep POST behavior, results and errors per
  core (with selected codec behavior: `"json"` plain JSON or optional `"web"`
  codec-aware errors). Stream GET argument failures follow core stream rules:
  pre-stream `405`/`406`/`413`/`414` JSON, other argument failures SSE `200`
  `error`.

### 7.2 Client requirements

A client implementing this extension, in addition to core, must satisfy:

- **Validate discovery.** **MUST** validate discovery `getSupport`, when present,
  as exactly `"never"`, `"emptyOnly"` or `"urlEncoded"`; otherwise reject with
  `Invalid TGP discovery document: getSupport must be "never", "emptyOnly" or "urlEncoded"`.
  Absent defaults to `"never"`. Validation order is `protocolVersion`, `codec`
  when present, `getSupport` when present, then `api`.
- **Support direct-call options.** **MUST** support direct-call
  `TGPExecOptions.getMode?: TGPGetMode` (default `"never"`) and
  `TGPExecOptions.codec` (`"json"` default plain JSON or `"web"`). Package
  `execQuery` and `execStream` use only the passed `getMode`, never fetch
  discovery or change mode from metadata; `execMutation` always uses POST.
  Clients **MAY** always choose POST.
- **Use GET only for reads.** **MUST** use GET only for read endpoints (`query`
  and `stream`); `mutation` remains POST-only. Query and mutation requests (query
  GET/POST and mutation POST) **MUST** send an `Accept` that accepts JSON; the
  package client sends `Accept: application/json` by default. Stream GET and
  POST requests **MUST** send `Accept: text/event-stream` and return/parse SSE.
  Query/mutation streaming `Accept` remains rejected with `406`
  `Only stream endpoints can be streamed`.
- **Choose GET and fall back as specified.** **MUST** use POST only in
  `"never"`/absent mode. In `"emptyOnly"`, use GET only for zero-argument read
  endpoints with no query string, and POST for non-empty arguments. In
  `"urlEncoded"`, encode arguments once with the selected codec (`"json"` plain
  identity or `"web"` active), and use AQF GET only if stringify succeeds, the
  URL length is within the configured client limit (reference default `2000`),
  and the deep-equality round-trip self-check passes; otherwise **MUST** fall
  back to POST with the same already-encoded arguments and
  `Content-Type: application/json` (no re-encoding). The same selection and
  fallback rules apply to `query` and `stream`. Query sends the package default
  `Accept: application/json`; stream requests send `Accept: text/event-stream`
  and use SSE after fallback.
- **Handle errors and never GET mutations.** **MUST** handle `400`/`414` and
  stream errors per core error handling, using selected codec decoding (`"json"`
  plain JSON or `"web"` codec-aware parsing). Stream GET argument failures after
  pre-stream checks use SSE `200` `error`. **MUST NOT** attempt GET for mutation
  endpoints.

## 8. Open questions

Ideas for future versions, not v1 behavior:

- **AQF formalization:** publish a normative AQF grammar or stable reference,
  specify limits as constants or ranges, decide whether aliases such as number
  `"-0"` are permanent, and document URL query serialization normalization.
- **Limits and fallback:** should AQF/URL limits be negotiated or standardized
  beyond reference defaults, and how should servers advertise or expose limits?

## Appendix A. URL encoding reference implementation note

Checked against the `@dldc/ts-api` standard preset:

- **AQF helpers:** `src/transports/web/helpers/jsonurl.ts`
  (`stringifyJsonURL`, `parseJsonURL`).
- **Client GET URL building, self-check and fallback:**
  `src/transports/web/client.ts`, `helpers/getUrl.ts`.
- **Server GET decoding and URL handling:** `src/transports/web/server.ts`,
  `helpers/path.ts`.
- **Limits:** `src/transports/web/constants.ts`, `helpers/jsonurl.ts`.

Optional `getSupport` and its modes are TGP v1 additions. The `@dldc/ts-api`
standard preset provides AQF/URL behavior but does not advertise `getSupport`.
Reference defaults and knobs (client URL 2000; server URL 8192; AQF parser
limits 32768 chars / 4096 values / depth 128; stringify depth 512; quoted
messages) describe current `ts-api` behavior and may change.

Non-standard `ts-api` features outside v1 include custom codec/type extension
APIs, custom AQF/URL helper use outside the standard web transport, and direct
lower-level `http`/`sse`/`web` APIs without the standard preset. Core reference
notes are in [core Appendix A](specification.md#appendix-a-reference-implementation-note);
codec notes are in [codec Appendix A](codecs.md#appendix-a-codec-reference-implementation-note).
