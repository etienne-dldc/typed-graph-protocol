import { CodecErreur, createCodecError } from "../../internal/codec-errors.ts";
import {
  getGlobalTemporal,
  getTemporalKind,
  type TTemporalConstructor,
  type TTemporalNamespace,
  type TTemporalTypeName,
} from "../../internal/temporal.ts";
import { invalidCustomTypeValue } from "./errors.ts";
import { safeJson } from "./helpers.ts";
import type { TRestoreContext, TTemporalTagName, TWebTag } from "./types.ts";

const BIGINT_WIRE = /^(?:0|-?[1-9][0-9]*)n$/;

const TEMPORAL_TAG_BY_KIND: Record<TTemporalTypeName, TTemporalTagName> = {
  Instant: "temporal.instant",
  ZonedDateTime: "temporal.zonedDateTime",
  PlainDateTime: "temporal.plainDateTime",
  PlainDate: "temporal.plainDate",
  PlainTime: "temporal.plainTime",
  PlainYearMonth: "temporal.plainYearMonth",
  PlainMonthDay: "temporal.plainMonthDay",
  Duration: "temporal.duration",
};

const YEAR = "(?:[+-][0-9]{6}|[0-9]{4})";
const DATE = `${YEAR}-[0-9]{2}-[0-9]{2}`;
const TIME = "[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\\.[0-9]{1,9})?";
const OFFSET = "(?:Z|[+-][0-9]{2}:[0-9]{2}(?::[0-9]{2})?)";
const ZONE = "\\[[^\\]]+\\](?:\\[[^\\]]+\\])*";

interface TTemporalWirePattern {
  readonly kind: TTemporalTypeName;
  readonly pattern: RegExp;
}

const TEMPORAL_WIRE_PATTERNS: readonly TTemporalWirePattern[] = [
  {
    kind: "ZonedDateTime",
    pattern: new RegExp(`^${DATE}T${TIME}${OFFSET}${ZONE}$`),
  },
  {
    kind: "Instant",
    pattern: new RegExp(`^${DATE}T${TIME}Z$`),
  },
  {
    kind: "PlainDateTime",
    pattern: new RegExp(`^${DATE}T${TIME}$`),
  },
  {
    kind: "PlainDate",
    pattern: new RegExp(`^${DATE}$`),
  },
  {
    kind: "PlainTime",
    pattern: new RegExp(`^${TIME}$`),
  },
  {
    kind: "PlainYearMonth",
    pattern: new RegExp(`^${YEAR}-[0-9]{2}$`),
  },
  {
    kind: "PlainMonthDay",
    pattern: /^[0-9]{2}-[0-9]{2}$/,
  },
  {
    kind: "Duration",
    pattern:
      /^-?P(?=[0-9]|T[0-9])(?:[0-9]+(?:\.[0-9]+)?Y)?(?:[0-9]+(?:\.[0-9]+)?M)?(?:[0-9]+(?:\.[0-9]+)?W)?(?:[0-9]+(?:\.[0-9]+)?D)?(?:T(?=[0-9])(?:[0-9]+(?:\.[0-9]+)?H)?(?:[0-9]+(?:\.[0-9]+)?M)?(?:[0-9]+(?:\.[0-9]+)?S)?)?$/,
  },
];

function resolveTemporalNamespace(
  injectedTemporal?: TTemporalNamespace,
  ctx?: TRestoreContext,
): TTemporalNamespace | undefined {
  if (injectedTemporal !== undefined) return injectedTemporal;
  if (ctx?.temporal !== undefined) return ctx.temporal;
  return getGlobalTemporal();
}

function getTemporalConstructor(
  namespace: TTemporalNamespace | undefined,
  kind: TTemporalTypeName,
): TTemporalConstructor | undefined {
  const ctor = namespace?.[kind];
  if (!ctor || typeof ctor.from !== "function") return undefined;
  return ctor;
}

function getTemporalWirePattern(kind: TTemporalTypeName): RegExp | undefined {
  return TEMPORAL_WIRE_PATTERNS.find((entry) => entry.kind === kind)?.pattern;
}

function restoreTemporalValue(
  kind: TTemporalTypeName,
  tag: TTemporalTagName,
  value: unknown,
  injectedTemporal: TTemporalNamespace | undefined,
  ctx?: TRestoreContext,
): unknown {
  if (typeof value !== "string") {
    throw invalidCustomTypeValue(
      tag,
      `Invalid serialized Temporal.${kind}: expected a string, received ${safeJson(value)}`,
    );
  }
  const namespace = resolveTemporalNamespace(injectedTemporal, ctx);
  const ctor = getTemporalConstructor(namespace, kind);
  if (!ctor) {
    throw createCodecError(
      `Cannot restore Temporal.${kind}: Temporal constructor is not available`,
      {
        code: "TemporalUnavailable",
        tag,
        cause: new Error(`Temporal.${kind} is not available`),
      },
    );
  }
  let parsed: unknown;
  try {
    parsed = ctor.from(value);
  } catch (error) {
    throw invalidCustomTypeValue(
      tag,
      `Invalid serialized Temporal.${kind} value: ${JSON.stringify(value)}`,
      error,
    );
  }
  if (getTemporalKind(parsed) === kind) {
    let textual: unknown;
    try {
      textual = (parsed as { toString(): string }).toString();
    } catch (error) {
      throw invalidCustomTypeValue(
        tag,
        `Invalid serialized Temporal.${kind} value: ${JSON.stringify(value)}`,
        error,
      );
    }
    if (textual !== value) {
      throw invalidCustomTypeValue(
        tag,
        `Invalid serialized Temporal.${kind} value: expected canonical string, received ${JSON.stringify(value)}`,
      );
    }
  } else {
    const pattern = getTemporalWirePattern(kind);
    if (!pattern || !pattern.test(value)) {
      throw invalidCustomTypeValue(
        tag,
        `Invalid serialized Temporal.${kind} value: ${JSON.stringify(value)}`,
      );
    }
  }
  return parsed;
}

function createTemporalTag(
  kind: TTemporalTypeName,
  injectedTemporal?: TTemporalNamespace,
): TWebTag {
  const tag = TEMPORAL_TAG_BY_KIND[kind];
  return {
    name: tag,
    check: (value) => getTemporalKind(value) === kind,
    sanitize: (value) => {
      if (getTemporalKind(value) !== kind) {
        throw invalidCustomTypeValue(tag, "Invalid Temporal value");
      }
      const textual = (value as { toString(): string }).toString();
      if (typeof textual !== "string") {
        throw invalidCustomTypeValue(
          tag,
          "Invalid Temporal value: toString() did not return a string",
        );
      }
      return textual;
    },
    restore: (value, ctx) => restoreTemporalValue(kind, tag, value, injectedTemporal, ctx),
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
    sanitize: (value) => `${(value as bigint).toString()}n`,
    restore: (value) => {
      if (typeof value !== "string") {
        throw invalidCustomTypeValue(
          "bigint",
          `Invalid serialized bigint: expected a string, received ${safeJson(value)}`,
        );
      }
      if (!BIGINT_WIRE.test(value)) {
        throw invalidCustomTypeValue(
          "bigint",
          `Invalid serialized bigint: ${JSON.stringify(value)}`,
        );
      }
      return BigInt(value.slice(0, -1));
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
      let parsed: URL;
      try {
        parsed = new URL(value);
      } catch (error) {
        throw invalidCustomTypeValue(
          "url",
          `Invalid serialized URL: ${JSON.stringify(value)}`,
          error,
        );
      }
      if (parsed.href !== value) {
        throw invalidCustomTypeValue(
          "url",
          `Invalid serialized URL: expected canonical href, received ${JSON.stringify(value)}`,
        );
      }
      return parsed;
    },
  };

  const regexpTag: TWebTag = {
    name: "regexp",
    check: (value) => value instanceof RegExp,
    sanitize: (value) => RegExp.prototype.toString.call(value),
    restore: (value) => {
      if (typeof value !== "string") {
        throw invalidCustomTypeValue(
          "regexp",
          `Invalid serialized RegExp: expected a string, received ${safeJson(value)}`,
        );
      }
      const closingSlash = value.lastIndexOf("/");
      if (!value.startsWith("/") || closingSlash <= 0) {
        throw invalidCustomTypeValue(
          "regexp",
          `Invalid serialized RegExp: ${JSON.stringify(value)}`,
        );
      }
      const source = value.slice(1, closingSlash);
      const flags = value.slice(closingSlash + 1);
      let parsed: RegExp;
      try {
        parsed = new RegExp(source, flags);
      } catch (error) {
        throw invalidCustomTypeValue(
          "regexp",
          `Invalid serialized RegExp: ${JSON.stringify(value)}`,
          error,
        );
      }
      if (RegExp.prototype.toString.call(parsed) !== value) {
        throw invalidCustomTypeValue(
          "regexp",
          `Invalid serialized RegExp: expected canonical string, received ${JSON.stringify(value)}`,
        );
      }
      return parsed;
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
    ...(Object.keys(TEMPORAL_TAG_BY_KIND) as TTemporalTypeName[]).map((kind) =>
      createTemporalTag(kind, temporal),
    ),
    undefinedTag,
  ];
}
