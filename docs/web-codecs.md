# Typed Graph Protocol — Web Codec Specification

## Overview

The Web Codec extension defines an optional codec named `"web"` that allows endpoint payloads to carry additional values beyond ordinary JSON, such as `Date`, `URL`, `RegExp`, `BigInt`, special numbers, `undefined`, and `Temporal` values.

The core `"json"` codec remains the default and uses plain JSON with no envelope. When `"web"` is active, endpoint arguments, results, stream items, and error payloads use a tagged JSON envelope that preserves supported values. Discovery always remains plain JSON.

The codec is selected through the discovery `codec` field (omitted means `"json"`) or directly by callers. The additional value types supported by Web Codec, such as `URL`, `Date`, and `Temporal`, are declared as builtins in schemas.
