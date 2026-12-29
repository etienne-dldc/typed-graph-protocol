import { describe, test } from "vite-plus/test";
import { Temporal } from "temporal-polyfill";
import fixture from "./fixtures/discovery-v1.json";
import baseFixture from "./fixtures/discovery-v1-base.json";
import { createTGPClient, TransportError } from "typed-graph-protocol/client";
import { CodecErreur, webCodecDecode, webCodecEncode } from "typed-graph-protocol/codec/web";
import type { TGPGetMode } from "typed-graph-protocol/discovery";
import { parseJsonURL, stringifyJsonURL } from "typed-graph-protocol/url";
import { assertEquals, assertRejects, assertStringIncludes } from "./utils/assert.ts";

const BASE = "https://api.example.com/api";

interface RecordedRequest {
  url: string;
  method: string;
  headers: Headers;
  body: string | undefined;
  init: RequestInit | undefined;
}

function makeDocument(
  codec: "web" | "plain" = "web",
  helloType: string | null | undefined = "query",
  get: TGPGetMode | "omit" = "urlEncoded",
): any {
  const doc = JSON.parse(JSON.stringify(fixture)) as any;
  if (codec === "plain") {
    delete doc.codec;
  } else {
    doc.codec = codec;
  }
  if (get === "omit") {
    delete doc.get;
  } else {
    doc.get = get;
  }
  const hello = doc.api.entries[0].children[0];
  if (helloType === null) {
    delete hello.type;
  } else if (helloType !== undefined) {
    hello.type = helloType;
  }
  return doc;
}

function record(input: string | URL | Request, init?: RequestInit): RecordedRequest {
  const headers = new Headers(init?.headers);
  let body: string | undefined;
  if (typeof init?.body === "string") {
    body = init.body;
  } else if (input instanceof Request) {
    body = undefined;
  }
  return {
    url: String(input instanceof Request ? input.url : input),
    method: init?.method ?? (input instanceof Request ? input.method : "GET"),
    headers,
    body,
    init,
  };
}

function envelopeResponse(value: unknown, status = 200, statusText?: string): Response {
  return new Response(JSON.stringify(webCodecEncode(value)), {
    status,
    statusText,
    headers: { "Content-Type": "application/json" },
  });
}

function jsonResponse(value: unknown, status = 200, statusText?: string): Response {
  return new Response(JSON.stringify(value), {
    status,
    statusText,
    headers: { "Content-Type": "application/json" },
  });
}

async function withMockFetch<T>(
  handler: (input: string | URL | Request, init?: RequestInit) => Promise<Response> | Response,
  fn: (calls: RecordedRequest[]) => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  const calls: RecordedRequest[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push(record(input, init));
    return await handler(input, init);
  }) as typeof fetch;
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = original;
  }
}

async function collectStream<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const values: T[] = [];
  for await (const value of iterable) {
    values.push(value);
  }
  return values;
}

function sseResponse(raw: string | Uint8Array, chunkSizes?: number[]): Response {
  const bytes = typeof raw === "string" ? new TextEncoder().encode(raw) : raw;
  const chunks: Uint8Array[] = [];
  if (chunkSizes) {
    let offset = 0;
    let index = 0;
    while (offset < bytes.length) {
      const size = Math.max(1, chunkSizes[index % chunkSizes.length]);
      chunks.push(bytes.slice(offset, offset + size));
      offset += size;
      index += 1;
    }
  } else {
    chunks.push(bytes);
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function withoutGlobalTemporal<T>(fn: () => Promise<T>): Promise<T> {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Temporal");
  delete (globalThis as { Temporal?: unknown }).Temporal;
  return fn().finally(() => {
    if (descriptor) {
      Object.defineProperty(globalThis, "Temporal", descriptor);
    } else {
      delete (globalThis as { Temporal?: unknown }).Temporal;
    }
  });
}

function isDiscoveryUrl(url: string): boolean {
  const parsed = new URL(url);
  return parsed.pathname === "/api" || parsed.pathname === "/api/";
}

describe("TGP client discovery lifecycle", () => {
  test("is synchronous, fetches discovery lazily once through one shared in-flight request", async () => {
    let discoveryRequests = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) {
          discoveryRequests += 1;
          return Response.json(fixture);
        }
        const encoded = parseJsonURL(new URL(req.url).search);
        const args = webCodecDecode(encoded) as string[];
        return envelopeResponse(`Hello ${args[0]}`);
      },
      async (calls) => {
        const client = createTGPClient(BASE);
        assertEquals((client as unknown as { then?: unknown }).then, undefined);
        assertEquals(calls.length, 0);
        assertEquals(client.baseUrl, BASE);

        const [first, second, discoveryA, discoveryB] = await Promise.all([
          client.exec<string>(["Graph", "hello"], ["Ada"]),
          client.exec<string>(["Graph", "hello"], ["Grace"]),
          client.getDiscovery(),
          client.getDiscovery(),
        ]);
        assertEquals(first, "Hello Ada");
        assertEquals(second, "Hello Grace");
        assertEquals(discoveryA, discoveryB);
        assertEquals(discoveryA.protocolVersion, 1);
        assertEquals(discoveryRequests, 1);

        await client.getDiscovery();
        assertEquals(discoveryRequests, 1);
        assertEquals(calls.length, 3);
      },
    );
  });

  test("failed lazy discovery clears the shared promise so a later call retries", async () => {
    let discoveryAttempts = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) {
          discoveryAttempts += 1;
          if (discoveryAttempts === 1) {
            return Response.json({ message: "temporary" }, { status: 503 });
          }
          return Response.json(fixture);
        }
        return envelopeResponse("ok");
      },
      async () => {
        const client = createTGPClient(BASE);
        const error = await assertRejects<TransportError>(
          () => client.getDiscovery(),
          TransportError,
        );
        assertEquals(error.status, 503);
        assertEquals(error.message, "temporary");
        const discovery = await client.getDiscovery();
        assertEquals(discovery.protocolVersion, 1);
        assertEquals(discoveryAttempts, 2);
      },
    );
  });

  test("getDiscovery caches and refreshDiscovery replaces codec and endpoint types", async () => {
    let discoveryRequests = 0;
    let phase: "initial" | "refreshed" = "initial";
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) {
          discoveryRequests += 1;
          return Response.json(
            phase === "initial"
              ? makeDocument("plain", "query", "urlEncoded")
              : makeDocument("web", "mutation", "never"),
          );
        }
        return phase === "initial" ? jsonResponse("plain-ok") : envelopeResponse("web-ok");
      },
      async (calls) => {
        const client = createTGPClient(BASE);
        const initial = await client.getDiscovery();
        assertEquals(initial.codec, undefined);
        assertEquals(Object.hasOwn(initial, "codec"), false);
        assertEquals(discoveryRequests, 1);

        assertEquals(await client.exec<string>(["Graph", "hello"], ["x"]), "plain-ok");
        let last = calls[calls.length - 1];
        assertEquals(last.method, "GET");

        phase = "refreshed";
        const [refreshed, duringRefresh] = await Promise.all([
          client.refreshDiscovery(),
          client.getDiscovery(),
        ]);
        assertEquals(discoveryRequests, 2);
        assertEquals(refreshed, duringRefresh);
        assertEquals(refreshed.codec, "web");

        assertEquals(await client.exec<string>(["Graph", "hello"], ["x"]), "web-ok");
        last = calls[calls.length - 1];
        assertEquals(last.method, "POST");
        assertEquals(last.body, JSON.stringify(webCodecEncode(["x"])));

        assertEquals(await client.getDiscovery(), refreshed);
        assertEquals(discoveryRequests, 2);
      },
    );
  });

  test("refresh failure clears pending state and can be retried", async () => {
    let discoveryRequests = 0;
    let failNext = false;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) {
          discoveryRequests += 1;
          if (failNext) {
            failNext = false;
            return Response.json({ message: "refresh failed" }, { status: 500 });
          }
          return Response.json(fixture);
        }
        return envelopeResponse("ok");
      },
      async () => {
        const client = createTGPClient(BASE);
        await client.getDiscovery();
        assertEquals(discoveryRequests, 1);
        failNext = true;
        const error = await assertRejects<TransportError>(
          () => client.refreshDiscovery(),
          TransportError,
        );
        assertEquals(error.message, "refresh failed");
        const retried = await client.refreshDiscovery();
        assertEquals(retried.protocolVersion, 1);
        assertEquals(discoveryRequests, 3);
      },
    );
  });
});

describe("client query and mutation transport", () => {
  test("base discovery without codec or get uses plain JSON and POST for queries, mutations and streams", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(baseFixture);
        const parsed = new URL(req.url);
        if (parsed.pathname === "/api/Graph.hello") {
          const args = JSON.parse(req.body!) as unknown[];
          return jsonResponse({ greeting: `Hi ${String(args[0])}` });
        }
        if (parsed.pathname === "/api/Graph.setName") {
          const args = JSON.parse(req.body!) as unknown[];
          return jsonResponse(args[0] === "keep");
        }
        if (parsed.pathname === "/api/Graph.ticks") {
          return sseResponse("event: message\ndata: 1\n\nevent: message\ndata: 2\n\n");
        }
        return new Response("not found", { status: 404 });
      },
      async (calls) => {
        const client = createTGPClient(BASE);
        const discovery = await client.getDiscovery();
        assertEquals(discovery.codec, undefined);
        assertEquals(Object.hasOwn(discovery, "codec"), false);
        assertEquals(discovery.get, undefined);
        assertEquals(Object.hasOwn(discovery, "get"), false);

        assertEquals(await client.exec(["Graph", "hello"], ["Ada"]), { greeting: "Hi Ada" });
        let last = calls[calls.length - 1];
        assertEquals(last.method, "POST");
        assertEquals(last.url, `${BASE}/Graph.hello`);
        assertEquals(new URL(last.url).search, "");
        assertEquals(last.body, JSON.stringify(["Ada"]));
        assertEquals(last.headers.get("content-type"), "application/json");

        assertEquals(await client.exec(["Graph", "setName"], ["keep"]), true);
        last = calls[calls.length - 1];
        assertEquals(last.method, "POST");
        assertEquals(last.url, `${BASE}/Graph.setName`);
        assertEquals(last.body, JSON.stringify(["keep"]));

        const values = await collectStream<number>(client.stream(["Graph", "ticks"], ["x"]));
        assertEquals(values, [1, 2]);
        last = calls[calls.length - 1];
        assertEquals(last.method, "POST");
        assertEquals(last.body, JSON.stringify(["x"]));
      },
    );
  });

  test("explicit get never forces query endpoints to POST with encoded args and ignores the direct get option", async () => {
    const args = ["Ada", 10];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) {
          return Response.json(makeDocument("web", "query", "never"));
        }
        return envelopeResponse({ greeting: "Hi Ada" });
      },
      async (calls) => {
        const client = createTGPClient(BASE, { get: "urlEncoded" });
        assertEquals(await client.exec(["Graph", "hello"], args), { greeting: "Hi Ada" });
        assertEquals(await client.query(["Graph", "hello"], args), { greeting: "Hi Ada" });

        assertEquals(calls.length, 3);
        assertEquals(calls[0].method, "GET");
        const endpointCalls = calls.filter((call) => !isDiscoveryUrl(call.url));
        assertEquals(endpointCalls.length, 2);
        for (const endpointCall of endpointCalls) {
          assertEquals(endpointCall.method, "POST");
          assertEquals(endpointCall.url, `${BASE}/Graph.hello`);
          assertEquals(new URL(endpointCall.url).search, "");
          assertEquals(endpointCall.body, JSON.stringify(webCodecEncode(args)));
          assertEquals(endpointCall.headers.get("content-type"), "application/json");
        }
      },
    );
  });

  test("emptyOnly GETs bare endpoint only for zero args and POSTs encoded args otherwise while keeping headers", async () => {
    const nonEmptyArgs = ["Ada", 10];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) {
          return Response.json(makeDocument("web", "query", "emptyOnly"));
        }
        const parsed = new URL(req.url);
        if (req.method === "GET") {
          assertEquals(parsed.search, "");
          return envelopeResponse("empty-get");
        }
        const args = webCodecDecode(JSON.parse(req.body!)) as unknown[];
        return envelopeResponse(args.length === 0 ? ["empty-post"] : ["post"]);
      },
      async (calls) => {
        const controller = new AbortController();
        const client = createTGPClient(BASE, { get: "never" });
        assertEquals(
          await client.exec(["Graph", "hello"], [], {
            headers: { Authorization: "Bearer secret" },
            signal: controller.signal,
          }),
          "empty-get",
        );
        let last = calls[calls.length - 1];
        assertEquals(last.method, "GET");
        assertEquals(last.url, `${BASE}/Graph.hello`);
        assertEquals(new URL(last.url).search, "");
        assertEquals(last.body, undefined);
        assertEquals(last.headers.get("content-type"), "application/json");
        assertEquals(last.headers.get("authorization"), "Bearer secret");
        assertEquals(last.init?.signal, controller.signal);

        assertEquals(await client.exec(["Graph", "hello"], nonEmptyArgs), ["post"]);
        last = calls[calls.length - 1];
        assertEquals(last.method, "POST");
        assertEquals(last.url, `${BASE}/Graph.hello`);
        assertEquals(last.body, JSON.stringify(webCodecEncode(nonEmptyArgs)));
        assertEquals(last.headers.get("content-type"), "application/json");

        const explicitEmptyArgs = await client.exec(["Graph", "hello"], []);
        assertEquals(explicitEmptyArgs, "empty-get");
        last = calls[calls.length - 1];
        assertEquals(last.method, "GET");
        assertEquals(last.url, `${BASE}/Graph.hello`);
      },
    );
  });

  test("discovery get mode takes precedence over the direct get option for exec and cached direct queries", async () => {
    const args = ["Ada"];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) {
          return Response.json(makeDocument("web", "query", "urlEncoded"));
        }
        return envelopeResponse("ok");
      },
      async (calls) => {
        const client = createTGPClient(BASE, { get: "never" });
        assertEquals(await client.exec(["Graph", "hello"], args), "ok");
        assertEquals(calls[calls.length - 1].method, "GET");
        assertEquals(
          calls[calls.length - 1].url,
          `${BASE}/Graph.hello?${stringifyJsonURL(webCodecEncode(args))}`,
        );

        assertEquals(await client.query(["Graph", "hello"], args), "ok");
        assertEquals(calls[calls.length - 1].method, "GET");
        assertEquals(calls.length, 3);
      },
    );
  });

  test("query GET encodes arguments with web codec, forwards caller headers/signal and decodes results", async () => {
    const args = ["foo", 123];
    const resultValue = {
      date: new Date("2024-01-15T00:00:00.000Z"),
      count: 12345678901234567890n,
      nested: [undefined, -0],
    };
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return envelopeResponse(resultValue);
      },
      async (calls) => {
        const controller = new AbortController();
        const client = createTGPClient(BASE);
        const result = await client.exec<any>(["Graph", "hello"], args, {
          headers: { Authorization: "Bearer secret" },
          signal: controller.signal,
        });
        assertEquals(result.date instanceof Date, true);
        assertEquals(result.date.toISOString(), resultValue.date.toISOString());
        assertEquals(result.count, resultValue.count);
        assertEquals(result.nested, [undefined, -0]);
        assertEquals(Object.is(result.nested[1], -0), true);

        const endpointCall = calls[calls.length - 1];
        assertEquals(endpointCall.method, "GET");
        assertEquals(
          endpointCall.url,
          `${BASE}/Graph.hello?${stringifyJsonURL(webCodecEncode(args))}`,
        );
        assertEquals(endpointCall.body, undefined);
        assertEquals(endpointCall.headers.get("content-type"), "application/json");
        assertEquals(endpointCall.headers.get("authorization"), "Bearer secret");
        assertEquals(endpointCall.init?.signal, controller.signal);
      },
    );
  });

  test("mutation POST sends codec-encoded args body and decodes result", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(makeDocument("web", "mutation"));
        return envelopeResponse(true);
      },
      async (calls) => {
        const client = createTGPClient(BASE);
        const result = await client.exec<boolean>(["Graph", "hello"], ["keep"]);
        assertEquals(result, true);
        const endpointCall = calls[calls.length - 1];
        assertEquals(endpointCall.method, "POST");
        assertEquals(endpointCall.url, `${BASE}/Graph.hello`);
        assertEquals(endpointCall.body, JSON.stringify(webCodecEncode(["keep"])));
        assertEquals(endpointCall.headers.get("content-type"), "application/json");
      },
    );
  });

  test("query falls back to POST when the GET URL exceeds 2000 characters using the same encoded args", async () => {
    const big = "a".repeat(3000);
    const args = [big, "b", "c"];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return envelopeResponse("ok");
      },
      async (calls) => {
        const client = createTGPClient(BASE);
        assertEquals(await client.exec<string>(["Graph", "hello"], args), "ok");
        const endpointCall = calls[calls.length - 1];
        assertEquals(endpointCall.method, "POST");
        assertEquals(endpointCall.url, `${BASE}/Graph.hello`);
        assertEquals(endpointCall.body, JSON.stringify(webCodecEncode(args)));
        assertEquals(endpointCall.headers.get("content-type"), "application/json");
      },
    );
  });

  test("query self-check falls back to POST for lossy plain JSON values", async () => {
    for (const [args, expectedBody] of [
      [[-0], "[0]"],
      [[Number.NaN], "[null]"],
    ] as [unknown[], string][]) {
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) {
            return Response.json(makeDocument("plain", "query", "urlEncoded"));
          }
          return jsonResponse("ok");
        },
        async (calls) => {
          const client = createTGPClient(BASE);
          assertEquals(await client.exec<string>(["Graph", "hello"], args), "ok");
          const endpointCall = calls[calls.length - 1];
          assertEquals(endpointCall.method, "POST");
          assertEquals(endpointCall.url, `${BASE}/Graph.hello`);
          assertEquals(endpointCall.body, expectedBody);
          assertEquals(JSON.stringify(JSON.parse(endpointCall.body!)), expectedBody);
        },
      );
    }
  });

  test("exec rejects streams, unknown and invalid endpoint types from discovery clearly", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return envelopeResponse("never");
      },
      async () => {
        const client = createTGPClient(BASE);
        await assertRejects(() => client.exec(["Graph", "ticks"]), Error, "is a stream");
        await assertRejects(() => client.exec(["Graph", "missing"]), Error, "Unknown endpoint");
      },
    );

    for (const badType of [null, "bogus"]) {
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) return Response.json(makeDocument("web", badType));
          return envelopeResponse("never");
        },
        async () => {
          const client = createTGPClient(BASE);
          const error = await assertRejects(
            () => client.exec(["Graph", "hello"], ["x"]),
            Error,
            "Invalid endpoint type",
          );
          assertStringIncludes(error.message, "Graph.hello");
        },
      );
    }
  });

  test("client resolves web codec maxDepth/maxNodes/temporal options and plain JSON ignores them", async () => {
    const deepResult = { a: { b: { c: "ok" } } };
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return envelopeResponse(deepResult);
      },
      async () => {
        const shallow = createTGPClient(BASE, { maxDepth: 2 });
        const depthError = await assertRejects(() => shallow.exec(["Graph", "hello"], ["x"]));
        assertEquals(CodecErreur.get(depthError)?.code, "MaxDepthExceeded");

        const fewNodes = createTGPClient(BASE, { maxNodes: 1 });
        const nodesError = await assertRejects(() => fewNodes.exec(["Graph", "hello"], ["x"]));
        assertEquals(CodecErreur.get(nodesError)?.code, "MaxNodesExceeded");

        const normal = createTGPClient(BASE);
        assertEquals(await normal.exec(["Graph", "hello"], ["x"]), deepResult);
      },
    );

    const dateValue = Temporal.PlainDate.from("2024-01-15");
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return envelopeResponse(dateValue);
      },
      async () => {
        await withoutGlobalTemporal(async () => {
          const injected = createTGPClient(BASE, { temporal: Temporal as any });
          const decoded = await injected.exec<Temporal.PlainDate>(["Graph", "hello"], ["x"]);
          assertEquals(decoded instanceof Temporal.PlainDate, true);
          assertEquals(decoded.toString(), "2024-01-15");

          const missing = createTGPClient(BASE);
          const error = await assertRejects(() => missing.exec(["Graph", "hello"], ["x"]));
          assertEquals(CodecErreur.get(error)?.code, "TemporalUnavailable");
        });
      },
    );

    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) {
          return Response.json(makeDocument("plain", "query", "urlEncoded"));
        }
        return jsonResponse(deepResult);
      },
      async () => {
        const permissive = createTGPClient(BASE, { maxDepth: 1, maxNodes: 1 });
        assertEquals(await permissive.exec(["Graph", "hello"], ["x"]), deepResult);
      },
    );
  });

  test("non-2xx responses use codec-aware decode with safe raw/plain fallbacks", async () => {
    const cases: {
      label: string;
      response: () => Response;
      status: number;
      message: string;
      code?: string;
      body: unknown;
    }[] = [
      {
        label: "web-wrapped error",
        response: () =>
          envelopeResponse({ message: "wrapped error", code: "E_WRAPPED" }, 400, "Bad Request"),
        status: 400,
        message: "wrapped error",
        code: "E_WRAPPED",
        body: { message: "wrapped error", code: "E_WRAPPED" },
      },
      {
        label: "plain JSON fallback",
        response: () =>
          jsonResponse({ message: "plain fallback", code: "E_PLAIN" }, 500, "Server Error"),
        status: 500,
        message: "plain fallback",
        code: "E_PLAIN",
        body: { message: "plain fallback", code: "E_PLAIN" },
      },
      {
        label: "raw text",
        response: () => new Response("broken", { status: 502, statusText: "Bad Gateway" }),
        status: 502,
        message: "HTTP error! status: 502",
        body: "broken",
      },
      {
        label: "empty body",
        response: () => new Response("", { status: 503, statusText: "Unavailable" }),
        status: 503,
        message: "HTTP error! status: 503",
        body: "",
      },
    ];

    for (const testCase of cases) {
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) return Response.json(fixture);
          return testCase.response();
        },
        async () => {
          const client = createTGPClient(BASE);
          const error = await assertRejects<TransportError>(
            () => client.exec(["Graph", "hello"], ["x"]),
            TransportError,
          );
          assertEquals(error.status, testCase.status, testCase.label);
          assertEquals(error.message, testCase.message, testCase.label);
          assertEquals(error.code, testCase.code, testCase.label);
          assertEquals(error.body, testCase.body, testCase.label);
          assertEquals(error.response instanceof Response, true, testCase.label);
        },
      );
    }
  });
});

describe("client direct calls without discovery", () => {
  test("direct query and mutation use plain JSON POST by default with zero discovery requests", async () => {
    const args = ["Ada", 10];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        if (req.url === `${BASE}/Graph.hello`) {
          assertEquals(req.method, "POST");
          assertEquals(JSON.parse(req.body!), args);
          return jsonResponse({ greeting: "Hi Ada" });
        }
        if (req.url === `${BASE}/Graph.setName`) {
          assertEquals(JSON.parse(req.body!), args);
          return jsonResponse(true);
        }
        throw new Error(`unexpected request ${req.url}`);
      },
      async (calls) => {
        const client = createTGPClient(BASE);
        assertEquals(await client.query(["Graph", "hello"], args), { greeting: "Hi Ada" });
        assertEquals(await client.mutation(["Graph", "setName"], args), true);
        assertEquals(calls.length, 2);
        assertEquals(
          calls.some((call) => isDiscoveryUrl(call.url)),
          false,
        );
        assertEquals(calls[0].method, "POST");
        assertEquals(calls[0].url, `${BASE}/Graph.hello`);
        assertEquals(new URL(calls[0].url).search, "");
        assertEquals(calls[0].body, JSON.stringify(args));
        assertEquals(calls[0].headers.get("content-type"), "application/json");
        assertEquals(calls[1].method, "POST");
        assertEquals(calls[1].url, `${BASE}/Graph.setName`);
        assertEquals(calls[1].body, JSON.stringify(args));
        assertEquals(calls[1].headers.get("content-type"), "application/json");
      },
    );
  });

  test("direct query honors explicit get never, emptyOnly and urlEncoded without discovery", async () => {
    const args = ["Ada", 10];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return jsonResponse({ ok: true });
      },
      async (calls) => {
        const neverClient = createTGPClient(BASE, { get: "never" });
        assertEquals(await neverClient.query(["Graph", "hello"], args), { ok: true });
        assertEquals(calls.length, 1);
        assertEquals(calls[0].method, "POST");
        assertEquals(calls[0].url, `${BASE}/Graph.hello`);
        assertEquals(calls[0].body, JSON.stringify(args));

        const urlEncodedClient = createTGPClient(BASE, { get: "urlEncoded" });
        assertEquals(await urlEncodedClient.query(["Graph", "hello"], args), { ok: true });
        assertEquals(calls.length, 2);
        assertEquals(calls[1].method, "GET");
        assertEquals(calls[1].url, `${BASE}/Graph.hello?${stringifyJsonURL(args)}`);
        assertEquals(calls[1].body, undefined);
        assertEquals(calls[1].headers.get("content-type"), "application/json");

        const emptyOnlyClient = createTGPClient(BASE, { get: "emptyOnly" });
        assertEquals(await emptyOnlyClient.query(["Graph", "hello"], []), { ok: true });
        assertEquals(calls.length, 3);
        assertEquals(calls[2].method, "GET");
        assertEquals(calls[2].url, `${BASE}/Graph.hello`);
        assertEquals(new URL(calls[2].url).search, "");
        assertEquals(calls[2].body, undefined);

        assertEquals(await emptyOnlyClient.query(["Graph", "hello"], args), { ok: true });
        assertEquals(calls.length, 4);
        assertEquals(calls[3].method, "POST");
        assertEquals(calls[3].url, `${BASE}/Graph.hello`);
        assertEquals(calls[3].body, JSON.stringify(args));
        assertEquals(
          calls.some((call) => isDiscoveryUrl(call.url)),
          false,
        );
      },
    );
  });

  test("direct query, mutation and stream support an explicit web codec without discovery", async () => {
    const date = new Date("2024-01-15T00:00:00.000Z");
    const args = ["Ada", date];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        const pathname = new URL(req.url).pathname;
        if (pathname === "/api/Graph.hello") return envelopeResponse(date);
        if (pathname === "/api/Graph.setName") return envelopeResponse(true);
        if (pathname === "/api/Graph.ticks") {
          return sseResponse(
            `data: ${JSON.stringify(webCodecEncode(date))}\n\n` +
              `event: message\ndata: ${JSON.stringify(webCodecEncode("second"))}\n\n`,
          );
        }
        throw new Error(`unexpected request ${req.url}`);
      },
      async (calls) => {
        const client = createTGPClient(BASE, { codec: "web", get: "urlEncoded" });
        const queryResult = await client.query<Date>(["Graph", "hello"], args);
        assertEquals(queryResult instanceof Date, true);
        assertEquals(queryResult.toISOString(), date.toISOString());
        assertEquals(await client.mutation<boolean>(["Graph", "setName"], args), true);
        const streamValues = await collectStream<unknown>(client.stream(["Graph", "ticks"], args));
        assertEquals(streamValues.length, 2);
        assertEquals(streamValues[0] instanceof Date, true);
        assertEquals((streamValues[0] as Date).toISOString(), date.toISOString());
        assertEquals(streamValues[1], "second");

        assertEquals(calls.length, 3);
        assertEquals(
          calls.some((call) => isDiscoveryUrl(call.url)),
          false,
        );
        assertEquals(calls[0].method, "GET");
        assertEquals(calls[0].url, `${BASE}/Graph.hello?${stringifyJsonURL(webCodecEncode(args))}`);
        assertEquals(calls[1].method, "POST");
        assertEquals(calls[1].url, `${BASE}/Graph.setName`);
        assertEquals(calls[1].body, JSON.stringify(webCodecEncode(args)));
        assertEquals(calls[2].method, "POST");
        assertEquals(calls[2].url, `${BASE}/Graph.ticks`);
        assertEquals(calls[2].body, JSON.stringify(webCodecEncode(args)));
        assertEquals(calls[2].headers.get("accept"), "text/event-stream");
      },
    );
  });

  test("direct explicit web codec honors temporal, maxDepth and maxNodes options", async () => {
    const deepResult = { a: { b: { c: "ok" } } };
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return envelopeResponse(deepResult);
      },
      async (calls) => {
        const shallow = createTGPClient(BASE, { codec: "web", maxDepth: 2 });
        const depthError = await assertRejects(() => shallow.query(["Graph", "hello"], ["x"]));
        assertEquals(CodecErreur.get(depthError)?.code, "MaxDepthExceeded");

        const fewNodes = createTGPClient(BASE, { codec: "web", maxNodes: 1 });
        const nodesError = await assertRejects(() => fewNodes.query(["Graph", "hello"], ["x"]));
        assertEquals(CodecErreur.get(nodesError)?.code, "MaxNodesExceeded");

        assertEquals(
          calls.some((call) => isDiscoveryUrl(call.url)),
          false,
        );
      },
    );

    const dateValue = Temporal.PlainDate.from("2024-01-15");
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return envelopeResponse(dateValue);
      },
      async () => {
        await withoutGlobalTemporal(async () => {
          const injected = createTGPClient(BASE, {
            codec: "web",
            temporal: Temporal as any,
          });
          const decoded = await injected.query<Temporal.PlainDate>(["Graph", "hello"], ["x"]);
          assertEquals(decoded instanceof Temporal.PlainDate, true);
          assertEquals(decoded.toString(), "2024-01-15");
        });
      },
    );
  });

  test("direct calls ignore cached endpoint types and use the cached discovery codec", async () => {
    const streamedDate = new Date("2024-01-15T00:00:00.000Z");
    let discoveryRequests = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) {
          discoveryRequests += 1;
          return Response.json(fixture);
        }
        const parsed = new URL(req.url);
        if (parsed.pathname === "/api/Graph.hello") {
          return sseResponse(`data: ${JSON.stringify(webCodecEncode(streamedDate))}\n\n`);
        }
        if (parsed.pathname === "/api/Graph.ticks") return envelopeResponse("query-result");
        if (parsed.pathname === "/api/Graph.missing") return envelopeResponse(true);
        throw new Error(`unexpected request ${req.url}`);
      },
      async (calls) => {
        const client = createTGPClient(BASE);
        await client.getDiscovery();
        assertEquals(discoveryRequests, 1);

        const values = await collectStream<Date>(client.stream(["Graph", "hello"], ["x"]));
        assertEquals(values.length, 1);
        assertEquals(values[0] instanceof Date, true);
        assertEquals(values[0].toISOString(), streamedDate.toISOString());

        assertEquals(await client.query(["Graph", "ticks"], ["x"]), "query-result");
        assertEquals(await client.mutation(["Graph", "missing"], ["x"]), true);

        assertEquals(discoveryRequests, 1);
        assertEquals(calls.length, 4);
        assertEquals(calls[1].method, "POST");
        assertEquals(calls[1].body, JSON.stringify(webCodecEncode(["x"])));
        assertEquals(calls[2].method, "GET");
        assertEquals(calls[3].method, "POST");
        assertEquals(calls[3].body, JSON.stringify(webCodecEncode(["x"])));
      },
    );
  });

  test("an explicit codec option overrides the cached discovery codec while using its cached get mode", async () => {
    let discoveryRequests = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) {
          discoveryRequests += 1;
          return Response.json(makeDocument("plain", "query", "emptyOnly"));
        }
        return envelopeResponse("web-ok");
      },
      async (calls) => {
        const client = createTGPClient(BASE, { codec: "web", get: "never" });
        await client.getDiscovery();
        assertEquals(discoveryRequests, 1);

        assertEquals(await client.query(["Graph", "hello"], []), "web-ok");
        assertEquals(discoveryRequests, 1);
        assertEquals(calls.length, 2);
        assertEquals(calls[1].method, "GET");
        assertEquals(calls[1].url, `${BASE}/Graph.hello`);
        assertEquals(new URL(calls[1].url).search, "");
        assertEquals(calls[1].body, undefined);
      },
    );
  });
});

describe("client discovery refetch after 4xx", () => {
  test("4xx endpoint response refetches cached discovery once and next call uses updated codec and endpoint map", async () => {
    let discoveryRequests = 0;
    let endpointRequests = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) {
          discoveryRequests += 1;
          return Response.json(
            discoveryRequests === 1
              ? makeDocument("plain", "query", "urlEncoded")
              : makeDocument("web", "mutation", "never"),
          );
        }
        endpointRequests += 1;
        if (endpointRequests === 1) {
          return jsonResponse({ message: "stale endpoint", code: "E_STALE" }, 404, "Not Found");
        }
        return envelopeResponse("updated-result");
      },
      async (calls) => {
        const client = createTGPClient(BASE);
        const error = await assertRejects<TransportError>(
          () => client.exec(["Graph", "hello"], ["x"]),
          TransportError,
        );
        assertEquals(error.status, 404);
        assertEquals(error.statusText, "Not Found");
        assertEquals(error.message, "stale endpoint");
        assertEquals(error.code, "E_STALE");
        assertEquals(error.body, { message: "stale endpoint", code: "E_STALE" });
        assertEquals(discoveryRequests, 2);
        assertEquals(endpointRequests, 1);
        assertEquals(calls.length, 3);
        assertEquals(calls[1].method, "GET");
        assertEquals(calls[2].url, BASE);

        assertEquals(await client.exec<string>(["Graph", "hello"], ["y"]), "updated-result");
        assertEquals(discoveryRequests, 2);
        assertEquals(endpointRequests, 2);
        assertEquals(calls.length, 4);
        const endpointCall = calls[3];
        assertEquals(endpointCall.method, "POST");
        assertEquals(endpointCall.url, `${BASE}/Graph.hello`);
        assertEquals(endpointCall.body, JSON.stringify(webCodecEncode(["y"])));
      },
    );
  });

  test("4xx refresh updates the cached get mode for subsequent direct and exec queries", async () => {
    let discoveryRequests = 0;
    let endpointRequests = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) {
          discoveryRequests += 1;
          return Response.json(
            makeDocument("web", "query", discoveryRequests === 1 ? "never" : "urlEncoded"),
          );
        }
        endpointRequests += 1;
        if (endpointRequests === 1) {
          return jsonResponse({ message: "stale endpoint" }, 404, "Not Found");
        }
        return envelopeResponse("updated");
      },
      async (calls) => {
        const client = createTGPClient(BASE);
        await assertRejects<TransportError>(
          () => client.exec(["Graph", "hello"], ["x"]),
          TransportError,
        );
        assertEquals(discoveryRequests, 2);
        assertEquals(endpointRequests, 1);
        assertEquals(calls.length, 3);
        assertEquals(calls[1].method, "POST");
        assertEquals(calls[1].url, `${BASE}/Graph.hello`);
        assertEquals(calls[1].body, JSON.stringify(webCodecEncode(["x"])));

        assertEquals(await client.query(["Graph", "hello"], ["y"]), "updated");
        assertEquals(calls[3].method, "GET");
        assertEquals(
          calls[3].url,
          `${BASE}/Graph.hello?${stringifyJsonURL(webCodecEncode(["y"]))}`,
        );

        assertEquals(await client.exec(["Graph", "hello"], ["z"]), "updated");
        assertEquals(calls[4].method, "GET");
        assertEquals(
          calls[4].url,
          `${BASE}/Graph.hello?${stringifyJsonURL(webCodecEncode(["z"]))}`,
        );
        assertEquals(discoveryRequests, 2);
        assertEquals(endpointRequests, 3);
      },
    );
  });

  test("query, mutation and stream pre-stream 4xx trigger one refetch consistently without retrying endpoint", async () => {
    const scenarios: {
      label: string;
      doc: any;
      firstStatus: number;
      firstMessage: string;
      loadFirst: boolean;
      invoke: (client: ReturnType<typeof createTGPClient>) => Promise<unknown>;
    }[] = [
      {
        label: "query",
        doc: makeDocument("plain", "query", "urlEncoded"),
        firstStatus: 400,
        firstMessage: "query stale",
        loadFirst: false,
        invoke: (client) => client.exec(["Graph", "hello"], ["x"]),
      },
      {
        label: "mutation",
        doc: makeDocument("plain", "mutation", "never"),
        firstStatus: 403,
        firstMessage: "mutation stale",
        loadFirst: false,
        invoke: (client) => client.exec(["Graph", "hello"], ["x"]),
      },
      {
        label: "stream pre-stream",
        doc: makeDocument("plain", "stream", "urlEncoded"),
        firstStatus: 405,
        firstMessage: "stream stale",
        loadFirst: true,
        invoke: (client) => collectStream(client.stream(["Graph", "hello"], ["x"])),
      },
    ];

    for (const scenario of scenarios) {
      let discoveryRequests = 0;
      let endpointRequests = 0;
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) {
            discoveryRequests += 1;
            return Response.json(scenario.doc);
          }
          endpointRequests += 1;
          return jsonResponse({ message: scenario.firstMessage }, scenario.firstStatus);
        },
        async (calls) => {
          const client = createTGPClient(BASE);
          if (scenario.loadFirst) {
            await client.getDiscovery();
            assertEquals(discoveryRequests, 1, scenario.label);
          }
          const error = await assertRejects<TransportError>(
            () => scenario.invoke(client),
            TransportError,
          );
          assertEquals(error.status, scenario.firstStatus, scenario.label);
          assertEquals(error.message, scenario.firstMessage, scenario.label);
          assertEquals(discoveryRequests, 2, scenario.label);
          assertEquals(endpointRequests, 1, scenario.label);
          assertEquals(calls.length, 3, scenario.label);
          assertEquals(calls.filter((call) => !isDiscoveryUrl(call.url)).length, 1, scenario.label);
        },
      );
    }
  });

  test("refresh failure after 4xx preserves the original endpoint error and leaves discovery cache cleared and retryable", async () => {
    let discoveryRequests = 0;
    let endpointRequests = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) {
          discoveryRequests += 1;
          if (discoveryRequests === 2) {
            return jsonResponse({ message: "refresh unavailable" }, 503, "Service Unavailable");
          }
          return Response.json(
            discoveryRequests === 1
              ? makeDocument("plain", "query", "urlEncoded")
              : makeDocument("web", "mutation", "never"),
          );
        }
        endpointRequests += 1;
        if (endpointRequests === 1) {
          return jsonResponse({ message: "original failure", code: "E_ORIGINAL" }, 409, "Conflict");
        }
        return envelopeResponse("recovered");
      },
      async (calls) => {
        const client = createTGPClient(BASE);
        const error = await assertRejects<TransportError>(
          () => client.exec(["Graph", "hello"], ["x"]),
          TransportError,
        );
        assertEquals(error.status, 409);
        assertEquals(error.statusText, "Conflict");
        assertEquals(error.message, "original failure");
        assertEquals(error.code, "E_ORIGINAL");
        assertEquals(error.body, { message: "original failure", code: "E_ORIGINAL" });
        assertEquals(discoveryRequests, 2);
        assertEquals(endpointRequests, 1);
        assertEquals(calls.length, 3);
        assertEquals(calls[2].url, BASE);

        assertEquals(await client.exec<string>(["Graph", "hello"], ["y"]), "recovered");
        assertEquals(discoveryRequests, 3);
        assertEquals(endpointRequests, 2);
        assertEquals(calls.length, 5);
        assertEquals(calls[3].url, BASE);
        assertEquals(calls[4].method, "POST");
        assertEquals(calls[4].body, JSON.stringify(webCodecEncode(["y"])));
      },
    );
  });

  test("direct calls without cached discovery do not fetch discovery on 4xx", async () => {
    const scenarios: {
      label: string;
      invoke: (client: ReturnType<typeof createTGPClient>) => Promise<unknown>;
    }[] = [
      {
        label: "query",
        invoke: (client) => client.query(["Graph", "hello"], ["x"]),
      },
      {
        label: "mutation",
        invoke: (client) => client.mutation(["Graph", "hello"], ["x"]),
      },
      {
        label: "stream",
        invoke: (client) => collectStream(client.stream(["Graph", "hello"], ["x"])),
      },
    ];

    for (const scenario of scenarios) {
      let discoveryRequests = 0;
      let endpointRequests = 0;
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) {
            discoveryRequests += 1;
            return Response.json(baseFixture);
          }
          endpointRequests += 1;
          return jsonResponse({ message: "direct failure" }, 404, "Not Found");
        },
        async () => {
          const client = createTGPClient(BASE);
          const error = await assertRejects<TransportError>(
            () => scenario.invoke(client),
            TransportError,
          );
          assertEquals(error.status, 404, scenario.label);
          assertEquals(error.message, "direct failure", scenario.label);
          assertEquals(discoveryRequests, 0, scenario.label);
          assertEquals(endpointRequests, 1, scenario.label);
        },
      );
    }
  });
});

describe("client streaming transport", () => {
  test("stream POSTs encoded args and parses chunked SSE with CRLF, comments, multiline data and unnamed events", async () => {
    const first = new Date("2024-01-15T00:00:00.000Z");
    const second = "héllo 🚀";
    const third = { multiline: true };
    const raw =
      ": keep-alive comment\r\n\r\n" +
      `event: message\r\ndata: ${JSON.stringify(webCodecEncode(first))}\r\n\r\n` +
      `data: ${JSON.stringify(webCodecEncode(second))}\r\n\r\n` +
      `event: custom\r\nid: 7\r\nretry: 100\r\ndata: {"json":\r\ndata: {"multiline":true}}\r\n\r\n` +
      `event: message\r\ndata: ${JSON.stringify(webCodecEncode(third))}\r\n\r\n`;
    const bytes = new TextEncoder().encode(raw);

    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return sseResponse(bytes, [1, 2, 3, 5, 7, 11, 1]);
      },
      async (calls) => {
        const client = createTGPClient(BASE, { codec: "web" });
        const values = await collectStream<any>(client.stream(["Graph", "ticks"], ["ab"]));
        assertEquals(values.length, 4);
        assertEquals(values[0] instanceof Date, true);
        assertEquals(values[0].toISOString(), first.toISOString());
        assertEquals(values[1], second);
        assertEquals(values[2], { multiline: true });
        assertEquals(values[3], third);

        assertEquals(calls.length, 1);
        const endpointCall = calls[0];
        assertEquals(endpointCall.method, "POST");
        assertEquals(endpointCall.url, `${BASE}/Graph.ticks`);
        assertEquals(endpointCall.body, JSON.stringify(webCodecEncode(["ab"])));
        assertEquals(endpointCall.headers.get("content-type"), "application/json");
        assertEquals(endpointCall.headers.get("accept"), "text/event-stream");
      },
    );
  });

  test("stream surfaces SSE error events with codec decoding and safe fallbacks", async () => {
    const sseCase = async (
      raw: string,
      expectedMessage: string,
      expectedCode?: string,
    ): Promise<TransportError> => {
      let caught!: TransportError;
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) return Response.json(fixture);
          return sseResponse(raw);
        },
        async (calls) => {
          const client = createTGPClient(BASE, { codec: "web" });
          caught = await assertRejects<TransportError>(
            () => collectStream(client.stream(["Graph", "ticks"])),
            TransportError,
          );
          assertEquals(caught.message, expectedMessage);
          assertEquals(caught.code, expectedCode);
          assertEquals(caught.status, undefined);
          assertEquals(calls.length, 1);
        },
      );
      return caught;
    };

    await sseCase(
      `event: error\ndata: ${JSON.stringify(webCodecEncode({ message: "boom", code: "E_STREAM" }))}\n\n`,
      "boom",
      "E_STREAM",
    );
    await sseCase(
      `event: error\ndata: {"message":"plain","code":"E_PLAIN"}\n\n`,
      "plain",
      "E_PLAIN",
    );
    const rawTextError = await sseCase(
      "event: error\ndata: raw failure text\n\n",
      "raw failure text",
    );
    assertEquals(rawTextError.body, "raw failure text");
    const emptyError = await sseCase("event: error\n\n", "Stream error");
    assertEquals(emptyError.body, { message: "Stream error" });
  });

  test("stream yields values before a later SSE error event and rejects", async () => {
    const raw =
      `event: message\ndata: ${JSON.stringify(webCodecEncode(1))}\n\n` +
      `event: error\ndata: ${JSON.stringify(webCodecEncode({ message: "later boom" }))}\n\n`;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return sseResponse(raw);
      },
      async (calls) => {
        const client = createTGPClient(BASE, { codec: "web" });
        const values: number[] = [];
        const error = await assertRejects<TransportError>(async () => {
          for await (const value of client.stream<number>(["Graph", "ticks"])) {
            values.push(value);
          }
        }, TransportError);
        assertEquals(values, [1]);
        assertEquals(error.message, "later boom");
        assertEquals(calls.length, 1);
      },
    );
  });

  test("stream rejects malformed event JSON and codec decode errors", async () => {
    const cases = [
      "event: message\ndata: not-json\n\n",
      `event: message\ndata: ${JSON.stringify({ json: null, meta: { v: 1, values: ["bogus"] } })}\n\n`,
    ];
    for (const raw of cases) {
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) return Response.json(fixture);
          return sseResponse(raw);
        },
        async (calls) => {
          const client = createTGPClient(BASE, { codec: "web" });
          let caught: unknown;
          try {
            await collectStream(client.stream(["Graph", "ticks"]));
          } catch (error) {
            caught = error;
          }
          assertEquals(caught instanceof Error, true);
          if (raw.includes("bogus")) {
            assertEquals(CodecErreur.get(caught)?.code, "CustomTypeNotFound");
          } else {
            assertEquals(caught instanceof SyntaxError, true);
          }
          assertEquals(calls.length, 1);
        },
      );
    }
  });

  test("stream distinguishes pre-stream HTTP errors from SSE error events", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return envelopeResponse(
          { message: "method not allowed", code: "E_METHOD" },
          405,
          "Method Not Allowed",
        );
      },
      async (calls) => {
        const client = createTGPClient(BASE, { codec: "web" });
        const error = await assertRejects<TransportError>(
          () => collectStream(client.stream(["Graph", "ticks"])),
          TransportError,
        );
        assertEquals(error.status, 405);
        assertEquals(error.statusText, "Method Not Allowed");
        assertEquals(error.message, "method not allowed");
        assertEquals(error.code, "E_METHOD");
        assertEquals(error.body, { message: "method not allowed", code: "E_METHOD" });
        assertEquals(error.response instanceof Response, true);
        assertEquals(calls.length, 1);
      },
    );

    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return new Response(null, { status: 200 });
      },
      async (calls) => {
        const client = createTGPClient(BASE, { codec: "web" });
        await assertRejects(
          () => collectStream(client.stream(["Graph", "ticks"])),
          Error,
          "SSE response has no body",
        );
        assertEquals(calls.length, 1);
      },
    );
  });

  test("stream accepts CR-only and LF event delimiters split across chunks", async () => {
    const raw =
      `event: message\rdata: ${JSON.stringify(webCodecEncode("cr"))}\r\r` +
      `event: message\ndata: ${JSON.stringify(webCodecEncode("lf"))}\n\n`;
    const bytes = new TextEncoder().encode(raw);
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return sseResponse(bytes, [1, 1, 2, 1]);
      },
      async (calls) => {
        const client = createTGPClient(BASE, { codec: "web" });
        const values = await collectStream<string>(client.stream(["Graph", "ticks"]));
        assertEquals(values, ["cr", "lf"]);
        assertEquals(calls.length, 1);
      },
    );
  });

  test("stream strips a split UTF-8 BOM before parsing SSE fields including error events", async () => {
    const raw = `\uFEFFevent: error\ndata: "bom failure"\n\n`;
    const bytes = new TextEncoder().encode(raw);
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(bytes, [1, 2, 1, 3]);
      },
      async (calls) => {
        const client = createTGPClient(BASE);
        const error = await assertRejects<TransportError>(
          () => collectStream(client.stream(["Graph", "hello"], [1])),
          TransportError,
        );
        assertEquals(error.message, "bom failure");
        assertEquals(calls.length, 1);
      },
    );
  });

  test("stream parses no-space fields, ignores id/retry/comments and discards an incomplete trailing event", async () => {
    const raw =
      "retry: 100\r\nid: 9\r\n:comment\r\n" +
      "data:1\r\n\r\n" +
      `data:${JSON.stringify("a:b")}\r\n\r\n` +
      "event: message\nid: 10\ndata: [1,2]\n\n" +
      "data: 3";
    const bytes = new TextEncoder().encode(raw);
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(bytes, [2, 1, 3, 4, 1]);
      },
      async (calls) => {
        const client = createTGPClient(BASE);
        const values = await collectStream<unknown>(client.stream(["Graph", "anything"], []));
        assertEquals(values, [1, "a:b", [1, 2]]);
        assertEquals(calls.length, 1);
      },
    );
  });

  test("stream works with base plain JSON SSE data without discovery", async () => {
    const raw =
      `event: message\ndata: 1\n\n` +
      `event: message\ndata: {"ok":\ndata: true}\n\n` +
      `data: [1,2]\n\n`;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(raw);
      },
      async (calls) => {
        const client = createTGPClient(BASE);
        const values = await collectStream<unknown>(client.stream(["Graph", "hello"], [1]));
        assertEquals(values, [1, { ok: true }, [1, 2]]);
        assertEquals(calls.length, 1);
        assertEquals(calls[0].method, "POST");
        assertEquals(calls[0].body, JSON.stringify([1]));
      },
    );
  });
});
