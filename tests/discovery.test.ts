import { describe, test } from "vite-plus/test";
import fixture from "./fixtures/discovery-v1.json";
import baseFixture from "./fixtures/discovery-v1-base.json";
import {
  TGP_PROTOCOL_VERSION,
  type ApiTree,
  type DiscoveryV1,
  type TGPGetMode,
} from "typed-graph-protocol/discovery";
import { fetchDiscovery, parseDiscovery, TransportError } from "typed-graph-protocol/client";
import { assertEquals, assertRejects, assertStringIncludes, assertThrows } from "./utils/assert.ts";

const emptyApi = (): ApiTree => ({ entries: [], types: [] });

function baseDiscovery(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: TGP_PROTOCOL_VERSION,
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
  test("TGP_PROTOCOL_VERSION is 1 and the web and base JSON fixtures parse", () => {
    assertEquals(TGP_PROTOCOL_VERSION, 1);
    const parsed = parseDiscovery(fixture);
    assertEquals(parsed.protocolVersion, 1);
    assertEquals(parsed.codec, "web");
    assertEquals(parsed.getSupport, "urlEncoded");
    assertEquals(parsed.api.entries[0].name, "Graph");
    assertEquals(Object.hasOwn(parsed.api.entries[0], "path"), false);
    const endpoint = parsed.api.entries[0].children[0];
    assertEquals(endpoint.kind, "endpoint");
    if (endpoint.kind !== "endpoint") throw new Error("expected endpoint");
    assertEquals(endpoint.type, "query");
    assertEquals(endpoint.returns, { kind: "primitive", type: "string" });
    assertEquals(Object.hasOwn(endpoint, "path"), false);

    const base = parseDiscovery(baseFixture);
    assertEquals(base.protocolVersion, 1);
    assertEquals(base.codec, undefined);
    assertEquals(Object.hasOwn(base, "codec"), false);
    assertEquals(base.getSupport, undefined);
    assertEquals(Object.hasOwn(base, "getSupport"), false);
    assertEquals(Object.keys(base).sort(), ["api", "protocolVersion"]);
    assertEquals(base.api.entries[0].name, "Graph");
    assertEquals(Object.hasOwn(base.api.entries[0], "path"), false);
    const baseEndpoint = base.api.entries[0].children[0];
    assertEquals(Object.hasOwn(baseEndpoint, "path"), false);
  });

  test("preserves unknown top-level fields for forward compatibility", () => {
    const input = {
      ...baseDiscovery({ getSupport: "emptyOnly" }),
      futureField: { nested: true },
    };
    const parsed = parseDiscovery(input) as DiscoveryV1 & { futureField?: unknown };
    assertEquals(parsed.futureField, { nested: true });
    assertEquals(parsed.getSupport, "emptyOnly");
    assertEquals(Object.keys(parsed).sort(), [
      "api",
      "codec",
      "futureField",
      "getSupport",
      "protocolVersion",
    ]);
  });

  test("accepts getSupport modes never, emptyOnly and urlEncoded and preserves absent getSupport", () => {
    const modes: TGPGetMode[] = ["never", "emptyOnly", "urlEncoded"];
    for (const mode of modes) {
      const parsed = parseDiscovery(baseDiscovery({ getSupport: mode }));
      assertEquals(parsed.getSupport, mode);
      assertEquals(Object.hasOwn(parsed, "getSupport"), true);
    }
    const absent = parseDiscovery(baseDiscovery());
    assertEquals(absent.getSupport, undefined);
    assertEquals(Object.hasOwn(absent, "getSupport"), false);
  });

  test("rejects invalid getSupport values with exact message in codec-to-api validation order", () => {
    const expectedGetSupportMessage =
      'Invalid TGP discovery document: getSupport must be "never", "emptyOnly" or "urlEncoded"';
    const invalidGetSupports = [
      null,
      undefined,
      "",
      "   ",
      "always",
      "web",
      "URLENCODED",
      0,
      false,
      {},
      [],
    ];
    for (const invalidGetSupport of invalidGetSupports) {
      const error = assertThrows(
        () => parseDiscovery(baseDiscovery({ getSupport: invalidGetSupport })),
        Error,
        expectedGetSupportMessage,
        `invalid getSupport case`,
      );
      assertEquals(error.message, expectedGetSupportMessage);
    }

    assertThrows(
      () => parseDiscovery({ protocolVersion: "1", codec: "bad", getSupport: "bad", api: [] }),
      Error,
      "Invalid TGP discovery document: protocolVersion must be a number",
    );
    assertThrows(
      () => parseDiscovery({ protocolVersion: 2, codec: "bad", getSupport: "bad", api: [] }),
      Error,
      "Unsupported TGP protocol version 2 (expected 1)",
    );
    assertThrows(
      () => parseDiscovery(baseDiscovery({ codec: "bad", getSupport: "bad", api: [] })),
      Error,
      'Unsupported codec "bad" (expected "json" or "web")',
    );
    assertThrows(
      () => parseDiscovery(baseDiscovery({ codec: "json", getSupport: "bad", api: [] })),
      Error,
      expectedGetSupportMessage,
    );
    assertThrows(
      () => parseDiscovery(baseDiscovery({ getSupport: "bad", api: [] })),
      Error,
      expectedGetSupportMessage,
    );
    assertThrows(
      () => parseDiscovery(baseDiscovery({ getSupport: "never", api: [] })),
      Error,
      "Invalid TGP discovery document: missing api tree",
    );
  });

  test("accepts optional codec (json/web/absent) and rejects every invalid document shape", () => {
    assertEquals(parseDiscovery(baseDiscovery()).codec, "web");
    const explicitJson = parseDiscovery(baseDiscovery({ codec: "json" }));
    assertEquals(explicitJson.codec, "json");
    assertEquals(Object.hasOwn(explicitJson, "codec"), true);
    const withoutCodec = baseDiscovery();
    delete withoutCodec.codec;
    const parsedWithoutCodec = parseDiscovery(withoutCodec);
    assertEquals(parsedWithoutCodec.codec, undefined);
    assertEquals(Object.hasOwn(parsedWithoutCodec, "codec"), false);
    assertEquals(Object.keys(parsedWithoutCodec).sort(), ["api", "protocolVersion"]);

    const invalid: [string, unknown, string][] = [
      ["null", null, "Invalid TGP discovery document"],
      ["array", [], "Invalid TGP discovery document"],
      ["string", "web", "Invalid TGP discovery document"],
      ["missing version", { codec: "web", api: emptyApi() }, "missing protocolVersion"],
      [
        "string version",
        baseDiscovery({ protocolVersion: "1" }),
        "protocolVersion must be a number",
      ],
      [
        "NaN version",
        baseDiscovery({ protocolVersion: Number.NaN }),
        "Unsupported TGP protocol version NaN (expected 1)",
      ],
      [
        "version 2",
        baseDiscovery({ protocolVersion: 2 }),
        "Unsupported TGP protocol version 2 (expected 1)",
      ],
      ["null codec", baseDiscovery({ codec: null }), "codec must be a non-empty string"],
      ["undefined codec", baseDiscovery({ codec: undefined }), "codec must be a non-empty string"],
      ["empty codec", baseDiscovery({ codec: "" }), "codec must be a non-empty string"],
      ["whitespace codec", baseDiscovery({ codec: "   " }), "codec must be a non-empty string"],
      ["non-string codec", baseDiscovery({ codec: 42 }), "codec must be a non-empty string"],
      [
        "unknown codec",
        baseDiscovery({ codec: "custom-unknown" }),
        'Unsupported codec "custom-unknown" (expected "json" or "web")',
      ],
      [
        "padded codec",
        baseDiscovery({ codec: " web " }),
        'Unsupported codec " web " (expected "json" or "web")',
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
        "Invalid TGP discovery document: malformed JSON",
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
        'Unsupported codec "custom-unknown" (expected "json" or "web")',
      );
    });
  });
});
