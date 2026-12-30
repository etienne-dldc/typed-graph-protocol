import { CodecErreur, createCodecError } from "../../internal/codec-errors.ts";
import {
  getGlobalTemporal,
  getTemporalKind,
  isTemporalTypeName,
  type TTemporalNamespace,
} from "../../internal/temporal.ts";
import { invalidCustomTypeValue } from "./errors.ts";
import { hasExactKeys, isPlainObject, safeJson } from "./helpers.ts";
import type { TWebTag } from "./types.ts";

const BIGINT_DIGITS = /^(?:0|[1-9][0-9]*)$/;

function createTemporalTag(injectedTemporal?: TTemporalNamespace): TWebTag {
  return {
    name: "temporal",
    check: (value) => getTemporalKind(value) !== undefined,
    sanitize: (value) => {
      const kind = getTemporalKind(value);
      if (!kind) {
        throw invalidCustomTypeValue("temporal", "Invalid Temporal value");
      }
      const textual = (value as { toString(): string }).toString();
      if (typeof textual !== "string") {
        throw invalidCustomTypeValue(
          "temporal",
          "Invalid Temporal value: toString() did not return a string",
        );
      }
      return { kind, value: textual };
    },
    restore: (value, ctx) => {
      if (
        !isPlainObject(value) ||
        !hasExactKeys(value, ["kind", "value"]) ||
        !isTemporalTypeName(value.kind) ||
        typeof value.value !== "string"
      ) {
        throw invalidCustomTypeValue(
          "temporal",
          `Invalid serialized Temporal value: ${safeJson(value)}`,
        );
      }
      const kind = value.kind;
      const namespace =
        injectedTemporal !== undefined
          ? injectedTemporal
          : ctx.temporal !== undefined
            ? ctx.temporal
            : getGlobalTemporal();
      const ctor = namespace?.[kind];
      if (!ctor || typeof ctor.from !== "function") {
        throw createCodecError(
          `Cannot restore Temporal.${kind}: Temporal constructor is not available`,
          {
            code: "TemporalUnavailable",
            tag: "temporal",
            cause: new Error(`Temporal.${kind} is not available`),
          },
        );
      }
      try {
        return ctor.from(value.value);
      } catch (error) {
        throw invalidCustomTypeValue(
          "temporal",
          `Invalid serialized Temporal.${kind} value: ${JSON.stringify(value.value)}`,
          error,
        );
      }
    },
  };
}

/** Find a Web Codec tag by name. */
export function findWebTag(tags: readonly TWebTag[], name: string): TWebTag | undefined {
  return tags.find((tag) => tag.name === name);
}

/** Create the fixed set of Web Codec tags. */
export function createWebTags(temporal?: TTemporalNamespace): readonly TWebTag[] {
  const dateTag: TWebTag = {
    name: "date",
    check: (value) => value instanceof Date,
    sanitize: (value) => {
      try {
        if (Number.isNaN((value as Date).getTime())) {
          throw invalidCustomTypeValue("date", "Cannot serialize an invalid Date");
        }
        return (value as Date).toISOString();
      } catch (error) {
        if (CodecErreur.has(error)) throw error;
        throw invalidCustomTypeValue("date", "Cannot serialize an invalid Date", error);
      }
    },
    restore: (value) => {
      if (typeof value !== "string") {
        throw invalidCustomTypeValue(
          "date",
          `Invalid serialized date: expected a string, received ${safeJson(value)}`,
        );
      }
      const parsed = new Date(value);
      if (Number.isNaN(parsed.getTime())) {
        throw invalidCustomTypeValue("date", `Invalid serialized date: ${JSON.stringify(value)}`);
      }
      let canonical: string;
      try {
        canonical = parsed.toISOString();
      } catch (error) {
        throw invalidCustomTypeValue(
          "date",
          `Invalid serialized date: ${JSON.stringify(value)}`,
          error,
        );
      }
      if (canonical !== value) {
        throw invalidCustomTypeValue(
          "date",
          `Invalid serialized date: expected canonical ISO string, received ${JSON.stringify(value)}`,
        );
      }
      return parsed;
    },
  };

  const bigintTag: TWebTag = {
    name: "bigint",
    check: (value) => typeof value === "bigint",
    sanitize: (value) => {
      const bigint = value as bigint;
      const negative = bigint < 0n;
      const digits = (negative ? -bigint : bigint).toString();
      return { negative, digits };
    },
    restore: (value) => {
      if (!isPlainObject(value) || !hasExactKeys(value, ["negative", "digits"])) {
        throw invalidCustomTypeValue("bigint", `Invalid serialized bigint: ${safeJson(value)}`);
      }
      const { negative, digits } = value;
      if (typeof negative !== "boolean" || typeof digits !== "string") {
        throw invalidCustomTypeValue("bigint", `Invalid serialized bigint: ${safeJson(value)}`);
      }
      if (!BIGINT_DIGITS.test(digits)) {
        throw invalidCustomTypeValue(
          "bigint",
          `Invalid serialized bigint digits: ${JSON.stringify(digits)}`,
        );
      }
      if (negative && digits === "0") {
        throw invalidCustomTypeValue(
          "bigint",
          "Invalid serialized bigint: negative zero is not canonical",
        );
      }
      return BigInt(negative ? `-${digits}` : digits);
    },
  };

  const urlTag: TWebTag = {
    name: "url",
    check: (value) => typeof URL !== "undefined" && value instanceof URL,
    sanitize: (value) => (value as URL).href,
    restore: (value) => {
      if (typeof value !== "string") {
        throw invalidCustomTypeValue(
          "url",
          `Invalid serialized URL: expected a string, received ${safeJson(value)}`,
        );
      }
      try {
        return new URL(value);
      } catch (error) {
        throw invalidCustomTypeValue(
          "url",
          `Invalid serialized URL: ${JSON.stringify(value)}`,
          error,
        );
      }
    },
  };

  const regexpTag: TWebTag = {
    name: "regexp",
    check: (value) => value instanceof RegExp,
    sanitize: (value) => ({
      source: (value as RegExp).source,
      flags: (value as RegExp).flags,
    }),
    restore: (value) => {
      if (
        !isPlainObject(value) ||
        !hasExactKeys(value, ["source", "flags"]) ||
        typeof value.source !== "string" ||
        typeof value.flags !== "string"
      ) {
        throw invalidCustomTypeValue("regexp", `Invalid serialized RegExp: ${safeJson(value)}`);
      }
      try {
        return new RegExp(value.source, value.flags);
      } catch (error) {
        throw invalidCustomTypeValue(
          "regexp",
          `Invalid serialized RegExp: ${safeJson(value)}`,
          error,
        );
      }
    },
  };

  const numberTag: TWebTag = {
    name: "number",
    check: (value) =>
      typeof value === "number" &&
      (Number.isNaN(value) || !Number.isFinite(value) || Object.is(value, -0)),
    sanitize: (value) => {
      const number = value as number;
      if (Number.isNaN(number)) return "NaN";
      if (number === Infinity) return "Infinity";
      if (number === -Infinity) return "-Infinity";
      if (Object.is(number, -0)) return "NegZero";
      throw invalidCustomTypeValue("number", `Unexpected special number value ${String(number)}`);
    },
    restore: (value) => {
      if (value === "NaN") return NaN;
      if (value === "Infinity") return Infinity;
      if (value === "-Infinity") return -Infinity;
      if (value === "NegZero") return -0;
      throw invalidCustomTypeValue(
        "number",
        `Invalid serialized special number: ${safeJson(value)}`,
      );
    },
  };

  const undefinedTag: TWebTag = {
    name: "undefined",
    check: (value) => value === undefined,
    sanitize: () => null,
    restore: (value) => {
      if (value !== null) {
        throw invalidCustomTypeValue(
          "undefined",
          `Invalid serialized undefined value: expected null, received ${safeJson(value)}`,
        );
      }
      return undefined;
    },
  };

  return [
    dateTag,
    bigintTag,
    urlTag,
    regexpTag,
    numberTag,
    createTemporalTag(temporal),
    undefinedTag,
  ];
}
