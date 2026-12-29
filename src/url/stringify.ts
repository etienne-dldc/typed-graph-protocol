/*
  Internal AQF-only JsonURL codec derived from @jsonurl/jsonurl 1.1.8.

  MIT License

  Copyright (c) 2020 David MacCormack

  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.

  Modifications for ts-api:
  - AQF-only (options AQF: true, noEmptyComposite: true built in), with no
    prototype patching and no generic options/callback machinery.
  - Fixes upstream `!-` decoding: it now unescapes to a literal "-", so strings
    such as "-0", "-1", "-1.5", "-123" and "-1e3" round-trip as strings.
  - Fixes `+` space/plus disambiguation after an escaped bang (`!!+`), by
    checking the parity of the preceding bang tokens instead of only looking at
    the immediately preceding character.
  - Adds parse depth/char/value limits and stringify cycle/depth guards.
*/

import { EMPTY_STRING_AQF, MAX_STRINGIFY_DEPTH } from "./limits.ts";

const AQF_ENCODE_REGEX = /[!(),:]|%2[01489BC]|%3[AB]/gi;
const AQF_ENCODE_MAP: Record<string, string> = {
  "%20": "+",
  "%21": "!!",
  "!": "!!",
  "%24": "$",
  "%28": "!(",
  "(": "!(",
  "%29": "!)",
  ")": "!)",
  "+": "!+",
  "%2B": "!+",
  "%2C": "!,",
  ",": "!,",
  "%3A": "!:",
  ":": "!:",
  "%3B": ";",
};

const RX_ENCODE_NUMBER = /^-?\d+(?:\.\d+)?(?:[eE][-]?\d+)?$/;
const RX_ENCODE_NUMBER_PLUS = /^-?\d+(?:\.\d+)?[eE]\+\d+$/;
const RX_ENCODE_NUMBER_SPACE = /^-?\d+(?:\.\d+)?[eE] \d+$/;

function encodeStringLiteral(text: string): string {
  return encodeURIComponent(text).replace(AQF_ENCODE_REGEX, (match) => {
    const mapped = AQF_ENCODE_MAP[match];
    return mapped === undefined ? match : mapped;
  });
}

function isBoolNullNoPlusNumber(text: string): boolean {
  return text === "true" || text === "false" || text === "null" || RX_ENCODE_NUMBER.test(text);
}

function stringifyString(text: string, isKey: boolean): string {
  if (text.length === 0) {
    return EMPTY_STRING_AQF;
  }
  if (isBoolNullNoPlusNumber(text)) {
    return isKey ? text : "!" + text;
  }
  if (RX_ENCODE_NUMBER_PLUS.test(text)) {
    return text.replace("+", "!+");
  }
  if (RX_ENCODE_NUMBER_SPACE.test(text)) {
    return "!" + text.replace(" ", "+");
  }
  return encodeStringLiteral(text);
}

function stringifyValue(value: unknown, depth: number, ancestors: WeakSet<object>): string {
  if (value === null) {
    return "null";
  }
  switch (typeof value) {
    case "string":
      return stringifyString(value, false);
    case "boolean":
      return value ? "true" : "false";
    case "number":
      return String(value);
    case "undefined":
      return "null";
    case "function":
      return "undefined";
    case "bigint":
    case "symbol":
      throw new TypeError(`Cannot stringify ${typeof value} with JsonURL`);
  }
  if (depth > MAX_STRINGIFY_DEPTH) {
    throw new RangeError("JSON->URL: MaxStringifyDepth exceeded");
  }
  if (ancestors.has(value)) {
    throw new TypeError("JSON->URL: cannot stringify cyclic structure");
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      let ret = "";
      let first = true;
      for (let index = 0; index < value.length; index++) {
        if (!(index in value)) {
          continue;
        }
        const element = value[index];
        if (typeof element === "function") {
          continue;
        }
        const encoded =
          element === undefined || element === null
            ? "null"
            : stringifyValue(element, depth + 1, ancestors);
        ret += (first ? "" : ",") + encoded;
        first = false;
      }
      return first ? "()" : `(${ret})`;
    }
    const record = value as Record<string, unknown>;
    let ret = "";
    let first = true;
    for (const key of Object.keys(record)) {
      const member = record[key];
      if (typeof member === "function") {
        continue;
      }
      const encodedValue =
        member === undefined || member === null
          ? "null"
          : stringifyValue(member, depth + 1, ancestors);
      const encodedKey = stringifyString(key, true);
      ret += `${first ? "" : ","}${encodedKey}:${encodedValue}`;
      first = false;
    }
    return first ? "(:)" : `(${ret})`;
  } finally {
    ancestors.delete(value);
  }
}

export function stringifyJsonURL(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === "function") {
    return "(:)";
  }
  return stringifyValue(value, 0, new WeakSet<object>());
}
