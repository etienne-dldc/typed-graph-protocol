import { describe, test } from "vite-plus/test";
import fixture from "./fixtures/discovery-v1.json";
import baseFixture from "./fixtures/discovery-v1-base.json";
import {
  STANDARD_PROTOCOL_VERSION,
  fetchDiscovery,
  parseDiscovery,
  type ApiTree,
  type DiscoveryV1,
} from "typed-graph-protocol/discovery";
import { TransportError } from "typed-graph-protocol/client";
import { assertEquals, assertRejects, assertStringIncludes, assertThrows } from "./utils/assert.ts";

const emptyApi = (): ApiTree => ({ entries: [], types: [] });

function baseDiscovery(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: STANDARD_PROTOCOL_VERSION,
    codec: "web",
    api: emptyApi(),
    ...overrides,
  };
}

async function withMockFetch<T>(impl: typeof fetch, fn: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

describe("discovery parsing", () => {
  test("STANDARD_PROTOCOL_VERSION is 1 and the web and base JSON fixtures parse", () => {
    assertEquals(STANDARD_PROTOCOL_VERSION, 1);
    const parsed = parseDiscovery(fixture);
    assertEquals(parsed.protocolVersion, 1);
    assertEquals(parsed.codec, "web");
    assertEquals(parsed.api.entries[0].name, "Graph");
    const endpoint = parsed.api.entries[0].children[0];
    assertEquals(endpoint.kind, "endpoint");
    if (endpoint.kind !== "endpoint") throw new Error("expected endpoint");
    assertEquals(endpoint.type, "query");
    assertEquals(endpoint.returns, { kind: "primitive", type: "string" });

    const base = parseDiscovery(baseFixture);
    assertEquals(base.protocolVersion, 1);
    assertEquals(base.codec, undefined);
    assertEquals(Object.hasOwn(base, "codec"), false);
    assertEquals(Object.keys(base).sort(), ["api", "protocolVersion"]);
    assertEquals(base.api.entries[0].name, "Graph");
  });

  test("preserves unknown top-level fields for forward compatibility", () => {
    const input = { ...baseDiscovery(), futureField: { nested: true } };
    const parsed = parseDiscovery(input) as DiscoveryV1 & { futureField?: unknown };
    assertEquals(parsed.futureField, { nested: true });
    assertEquals(Object.keys(parsed).sort(), ["api", "codec", "futureField", "protocolVersion"]);
  });

  test("accepts optional codec (web/json/absent) and rejects every invalid document shape", () => {
    assertEquals(parseDiscovery(baseDiscovery()).codec, "web");
    assertEquals(parseDiscovery(baseDiscovery({ codec: "json" })).codec, "json");
    const withoutCodec = baseDiscovery();
    delete withoutCodec.codec;
    const parsedWithoutCodec = parseDiscovery(withoutCodec);
    assertEquals(parsedWithoutCodec.codec, undefined);
    assertEquals(Object.hasOwn(parsedWithoutCodec, "codec"), false);
    assertEquals(Object.keys(parsedWithoutCodec).sort(), ["api", "protocolVersion"]);

    const invalid: [string, unknown, string][] = [
      ["null", null, "Invalid standard discovery document"],
      ["array", [], "Invalid standard discovery document"],
      ["string", "web", "Invalid standard discovery document"],
      ["missing version", { codec: "web", api: emptyApi() }, "missing protocolVersion"],
      [
        "string version",
        baseDiscovery({ protocolVersion: "1" }),
        "protocolVersion must be a number",
      ],
      [
        "NaN version",
        baseDiscovery({ protocolVersion: Number.NaN }),
        "Unsupported standard protocol version NaN (expected 1)",
      ],
      [
        "version 2",
        baseDiscovery({ protocolVersion: 2 }),
        "Unsupported standard protocol version 2 (expected 1)",
      ],
      ["null codec", baseDiscovery({ codec: null }), "codec must be a non-empty string"],
      ["undefined codec", baseDiscovery({ codec: undefined }), "codec must be a non-empty string"],
      ["empty codec", baseDiscovery({ codec: "" }), "codec must be a non-empty string"],
      ["whitespace codec", baseDiscovery({ codec: "   " }), "codec must be a non-empty string"],
      ["non-string codec", baseDiscovery({ codec: 42 }), "codec must be a non-empty string"],
      [
        "unknown codec",
        baseDiscovery({ codec: "custom-unknown" }),
        'Unsupported codec "custom-unknown" (expected "web" or "json")',
      ],
      [
        "padded codec",
        baseDiscovery({ codec: " web " }),
        'Unsupported codec " web " (expected "web" or "json")',
      ],
      [
        "missing api",
        (() => {
          const doc = baseDiscovery();
          delete doc.api;
          return doc;
        })(),
        "missing api tree",
      ],
      ["array api", baseDiscovery({ api: [] }), "missing api tree"],
      ["missing entries", baseDiscovery({ api: { types: [] } }), "missing api tree"],
      ["missing types", baseDiscovery({ api: { entries: [] } }), "missing api tree"],
      ["non-array entries", baseDiscovery({ api: { entries: {}, types: [] } }), "missing api tree"],
      ["non-array types", baseDiscovery({ api: { entries: [], types: {} } }), "missing api tree"],
    ];

    for (const [label, value, expected] of invalid) {
      const error = assertThrows(() => parseDiscovery(value), Error, expected, label);
      assertStringIncludes(error.message, expected, label);
    }
  });
});

describe("fetchDiscovery", () => {
  test("fetches GET with default Accept application/json and merges init headers", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: input instanceof Request ? input.url : input instanceof URL ? input.toString() : input,
        init,
      });
      return Response.json(baseDiscovery());
    }) as typeof fetch;

    await withMockFetch(mockFetch, async () => {
      const discovery = await fetchDiscovery("https://api.example.com/api", {
        method: "POST",
        headers: { Authorization: "Bearer secret" },
      });
      assertEquals(discovery.protocolVersion, 1);
      assertEquals(calls.length, 1);
      assertEquals(calls[0].url, "https://api.example.com/api");
      assertEquals(calls[0].init?.method, "GET");
      const headers = new Headers(calls[0].init?.headers);
      assertEquals(headers.get("accept"), "application/json");
      assertEquals(headers.get("authorization"), "Bearer secret");
    });
  });

  test("accepts a base discovery document without a codec field", async () => {
    const mockFetch = (async () => Response.json(baseFixture)) as typeof fetch;
    await withMockFetch(mockFetch, async () => {
      const discovery = await fetchDiscovery("https://api.example.com/api");
      assertEquals(discovery.protocolVersion, 1);
      assertEquals(discovery.codec, undefined);
      assertEquals(Object.hasOwn(discovery, "codec"), false);
    });
  });

  test("preserves caller-provided Accept header", async () => {
    let seenAccept: string | null = null;
    const mockFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      seenAccept = new Headers(init?.headers).get("accept");
      return Response.json(baseDiscovery());
    }) as typeof fetch;

    await withMockFetch(mockFetch, async () => {
      await fetchDiscovery("https://api.example.com/api", {
        headers: { accept: "application/vnd.custom+json" },
      });
      assertEquals(seenAccept, "application/vnd.custom+json");
    });
  });

  test("non-2xx discovery responses become TransportErrors with plain JSON fields", async () => {
    const response = new Response(JSON.stringify({ message: "nope", code: "NOT_FOUND" }), {
      status: 404,
      statusText: "Not Found",
      headers: { "Content-Type": "application/json" },
    });
    const mockFetch = (async () => response) as typeof fetch;

    await withMockFetch(mockFetch, async () => {
      const error = await assertRejects<TransportError>(
        () => fetchDiscovery("https://api.example.com/api"),
        TransportError,
      );
      assertEquals(error.status, 404);
      assertEquals(error.statusText, "Not Found");
      assertEquals(error.message, "nope");
      assertEquals(error.code, "NOT_FOUND");
      assertEquals(error.body, { message: "nope", code: "NOT_FOUND" });
      assertEquals(error.response, response);
    });
  });

  test("non-JSON discovery error bodies fall back to the status message", async () => {
    const mockFetch = (async () =>
      new Response("upstream failure", {
        status: 503,
        statusText: "Service Unavailable",
      })) as typeof fetch;

    await withMockFetch(mockFetch, async () => {
      const error = await assertRejects<TransportError>(
        () => fetchDiscovery("https://api.example.com/api"),
        TransportError,
      );
      assertEquals(error.message, "HTTP error! status: 503");
      assertEquals(error.body, "upstream failure");
      assertEquals(error.code, undefined);
    });
  });

  test("malformed JSON discovery is rejected with cause", async () => {
    const mockFetch = (async () =>
      new Response("not json", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    await withMockFetch(mockFetch, async () => {
      const error = await assertRejects(
        () => fetchDiscovery("https://api.example.com/api"),
        Error,
        "Invalid standard discovery document: malformed JSON",
      );
      assertEquals(error.cause instanceof Error, true);
    });
  });

  test("surfaces invalid discovery responses from valid JSON bodies", async () => {
    const mockFetch = (async () =>
      Response.json(baseDiscovery({ codec: "custom-unknown" }))) as typeof fetch;

    await withMockFetch(mockFetch, async () => {
      await assertRejects(
        () => fetchDiscovery("https://api.example.com/api"),
        Error,
        'Unsupported codec "custom-unknown" (expected "web" or "json")',
      );
    });
  });
});
