import { describe, test } from "vite-plus/test";
import { Temporal } from "temporal-polyfill";
import fixture from "./fixtures/discovery-v1.json";
import baseFixture from "./fixtures/discovery-v1-base.json";
import { createStandardClient, TransportError } from "typed-graph-protocol/client";
import { CodecErreur, webCodec } from "typed-graph-protocol/codec/web";
import { jsonCodec } from "typed-graph-protocol/codec/json";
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
  codec: "web" | "json" = "web",
  helloType: string | null | undefined = "query",
): any {
  const doc = JSON.parse(JSON.stringify(fixture)) as any;
  doc.codec = codec;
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
  return new Response(JSON.stringify(webCodec.encode(value)), {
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

describe("standard client discovery lifecycle", () => {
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
        const args = webCodec.decode(encoded) as string[];
        return envelopeResponse(`Hello ${args[0]}`);
      },
      async (calls) => {
        const client = createStandardClient(BASE);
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
        const client = createStandardClient(BASE);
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
            phase === "initial" ? makeDocument("json", "query") : makeDocument("web", "mutation"),
          );
        }
        return phase === "initial" ? jsonResponse("json-ok") : envelopeResponse("web-ok");
      },
      async (calls) => {
        const client = createStandardClient(BASE);
        const initial = await client.getDiscovery();
        assertEquals(initial.codec, "json");
        assertEquals(discoveryRequests, 1);

        assertEquals(await client.exec<string>(["Graph", "hello"], ["x"]), "json-ok");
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
        assertEquals(last.body, JSON.stringify(webCodec.encode(["x"])));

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
        const client = createStandardClient(BASE);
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
  test("base discovery without codec defaults to jsonCodec identity for queries, mutations and streams", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(baseFixture);
        const parsed = new URL(req.url);
        if (parsed.pathname === "/api/Graph.hello") {
          const args = parseJsonURL(parsed.search) as unknown[];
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
        const client = createStandardClient(BASE);
        const discovery = await client.getDiscovery();
        assertEquals(discovery.codec, undefined);
        assertEquals(Object.hasOwn(discovery, "codec"), false);

        assertEquals(await client.exec(["Graph", "hello"], ["Ada"]), { greeting: "Hi Ada" });
        let last = calls[calls.length - 1];
        assertEquals(last.method, "GET");
        assertEquals(last.url, `${BASE}/Graph.hello?${stringifyJsonURL(["Ada"])}`);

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

  test("urlEncoding false forces query endpoints to POST directly for base discovery without GET", async () => {
    const args = ["Ada", 10];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(baseFixture);
        return jsonResponse({ greeting: "Hi Ada" });
      },
      async (calls) => {
        const client = createStandardClient(BASE, { urlEncoding: false });
        assertEquals(await client.exec(["Graph", "hello"], args), { greeting: "Hi Ada" });

        assertEquals(calls.length, 2);
        assertEquals(calls[0].method, "GET");
        const endpointCalls = calls.filter((call) => !isDiscoveryUrl(call.url));
        assertEquals(endpointCalls.length, 1);
        const endpointCall = endpointCalls[0];
        assertEquals(endpointCall.method, "POST");
        assertEquals(endpointCall.url, `${BASE}/Graph.hello`);
        assertEquals(new URL(endpointCall.url).search, "");
        assertEquals(endpointCall.body, JSON.stringify(args));
        assertEquals(endpointCall.headers.get("content-type"), "application/json");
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
        const client = createStandardClient(BASE);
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
          `${BASE}/Graph.hello?${stringifyJsonURL(webCodec.encode(args))}`,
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
        const client = createStandardClient(BASE);
        const result = await client.exec<boolean>(["Graph", "hello"], ["keep"]);
        assertEquals(result, true);
        const endpointCall = calls[calls.length - 1];
        assertEquals(endpointCall.method, "POST");
        assertEquals(endpointCall.url, `${BASE}/Graph.hello`);
        assertEquals(endpointCall.body, JSON.stringify(webCodec.encode(["keep"])));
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
        const client = createStandardClient(BASE);
        assertEquals(await client.exec<string>(["Graph", "hello"], args), "ok");
        const endpointCall = calls[calls.length - 1];
        assertEquals(endpointCall.method, "POST");
        assertEquals(endpointCall.url, `${BASE}/Graph.hello`);
        assertEquals(endpointCall.body, JSON.stringify(webCodec.encode(args)));
        assertEquals(endpointCall.headers.get("content-type"), "application/json");
      },
    );
  });

  test("query self-check falls back to POST for lossy json-codec values", async () => {
    for (const [args, expectedBody] of [
      [[-0], "[0]"],
      [[Number.NaN], "[null]"],
    ] as [unknown[], string][]) {
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) return Response.json(makeDocument("json", "query"));
          return jsonResponse("ok");
        },
        async (calls) => {
          const client = createStandardClient(BASE);
          assertEquals(await client.exec<string>(["Graph", "hello"], args), "ok");
          const endpointCall = calls[calls.length - 1];
          assertEquals(endpointCall.method, "POST");
          assertEquals(endpointCall.url, `${BASE}/Graph.hello`);
          assertEquals(endpointCall.body, expectedBody);
          assertEquals(jsonCodec.decode(JSON.parse(endpointCall.body!)), JSON.parse(expectedBody));
        },
      );
    }
  });

  test("exec rejects streams and stream rejects non-stream/unknown/invalid endpoint types clearly", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return envelopeResponse("never");
      },
      async () => {
        const client = createStandardClient(BASE);
        await assertRejects(() => client.exec(["Graph", "ticks"]), Error, "is a stream");
        await assertRejects(
          () => collectStream(client.stream(["Graph", "hello"], ["x"])),
          Error,
          "not a stream",
        );
        await assertRejects(() => client.exec(["Graph", "missing"]), Error, "Unknown endpoint");
        await assertRejects(
          () => collectStream(client.stream(["Graph", "ticks", "missing"])),
          Error,
          "Unknown endpoint",
        );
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
          const client = createStandardClient(BASE);
          const error = await assertRejects(
            () => client.exec(["Graph", "hello"], ["x"]),
            Error,
            "Invalid endpoint type",
          );
          assertStringIncludes(error.message, "Graph.hello");
          await assertRejects(
            () => collectStream(client.stream(["Graph", "hello"], ["x"])),
            Error,
            "Invalid endpoint type",
          );
        },
      );
    }
  });

  test("client resolves web codec maxDepth/maxNodes/temporal options and json ignores them", async () => {
    const deepResult = { a: { b: { c: "ok" } } };
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return envelopeResponse(deepResult);
      },
      async () => {
        const shallow = createStandardClient(BASE, { maxDepth: 2 });
        const depthError = await assertRejects(() => shallow.exec(["Graph", "hello"], ["x"]));
        assertEquals(CodecErreur.get(depthError)?.code, "MaxDepthExceeded");

        const fewNodes = createStandardClient(BASE, { maxNodes: 1 });
        const nodesError = await assertRejects(() => fewNodes.exec(["Graph", "hello"], ["x"]));
        assertEquals(CodecErreur.get(nodesError)?.code, "MaxNodesExceeded");

        const normal = createStandardClient(BASE);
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
          const injected = createStandardClient(BASE, { temporal: Temporal as any });
          const decoded = await injected.exec<Temporal.PlainDate>(["Graph", "hello"], ["x"]);
          assertEquals(decoded instanceof Temporal.PlainDate, true);
          assertEquals(decoded.toString(), "2024-01-15");

          const missing = createStandardClient(BASE);
          const error = await assertRejects(() => missing.exec(["Graph", "hello"], ["x"]));
          assertEquals(CodecErreur.get(error)?.code, "TemporalUnavailable");
        });
      },
    );

    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(makeDocument("json", "query"));
        return jsonResponse(deepResult);
      },
      async () => {
        const permissive = createStandardClient(BASE, { maxDepth: 1, maxNodes: 1 });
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
          const client = createStandardClient(BASE);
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

describe("client streaming transport", () => {
  test("stream POSTs encoded args and parses chunked SSE with CRLF, comments, multiline data and unnamed events", async () => {
    const first = new Date("2024-01-15T00:00:00.000Z");
    const second = "héllo 🚀";
    const third = { multiline: true };
    const raw =
      ": keep-alive comment\r\n\r\n" +
      `event: message\r\ndata: ${JSON.stringify(webCodec.encode(first))}\r\n\r\n` +
      `data: ${JSON.stringify(webCodec.encode(second))}\r\n\r\n` +
      `event: custom\r\nid: 7\r\nretry: 100\r\ndata: {"json":\r\ndata: {"multiline":true}}\r\n\r\n` +
      `event: message\r\ndata: ${JSON.stringify(webCodec.encode(third))}\r\n\r\n`;
    const bytes = new TextEncoder().encode(raw);

    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return sseResponse(bytes, [1, 2, 3, 5, 7, 11, 1]);
      },
      async (calls) => {
        const client = createStandardClient(BASE);
        const values = await collectStream<any>(client.stream(["Graph", "ticks"], ["ab"]));
        assertEquals(values.length, 4);
        assertEquals(values[0] instanceof Date, true);
        assertEquals(values[0].toISOString(), first.toISOString());
        assertEquals(values[1], second);
        assertEquals(values[2], { multiline: true });
        assertEquals(values[3], third);

        const endpointCall = calls[calls.length - 1];
        assertEquals(endpointCall.method, "POST");
        assertEquals(endpointCall.url, `${BASE}/Graph.ticks`);
        assertEquals(endpointCall.body, JSON.stringify(webCodec.encode(["ab"])));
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
        async () => {
          const client = createStandardClient(BASE);
          caught = await assertRejects<TransportError>(
            () => collectStream(client.stream(["Graph", "ticks"])),
            TransportError,
          );
          assertEquals(caught.message, expectedMessage);
          assertEquals(caught.code, expectedCode);
          assertEquals(caught.status, undefined);
        },
      );
      return caught;
    };

    await sseCase(
      `event: error\ndata: ${JSON.stringify(webCodec.encode({ message: "boom", code: "E_STREAM" }))}\n\n`,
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
      `event: message\ndata: ${JSON.stringify(webCodec.encode(1))}\n\n` +
      `event: error\ndata: ${JSON.stringify(webCodec.encode({ message: "later boom" }))}\n\n`;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return sseResponse(raw);
      },
      async () => {
        const client = createStandardClient(BASE);
        const values: number[] = [];
        const error = await assertRejects<TransportError>(async () => {
          for await (const value of client.stream<number>(["Graph", "ticks"])) {
            values.push(value);
          }
        }, TransportError);
        assertEquals(values, [1]);
        assertEquals(error.message, "later boom");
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
        async () => {
          const client = createStandardClient(BASE);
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
      async () => {
        const client = createStandardClient(BASE);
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
      },
    );

    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return new Response(null, { status: 200 });
      },
      async () => {
        const client = createStandardClient(BASE);
        await assertRejects(
          () => collectStream(client.stream(["Graph", "ticks"])),
          Error,
          "SSE response has no body",
        );
      },
    );
  });

  test("stream accepts CR-only and LF event delimiters split across chunks", async () => {
    const raw =
      `event: message\rdata: ${JSON.stringify(webCodec.encode("cr"))}\r\r` +
      `event: message\ndata: ${JSON.stringify(webCodec.encode("lf"))}\n\n`;
    const bytes = new TextEncoder().encode(raw);
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(fixture);
        return sseResponse(bytes, [1, 1, 2, 1]);
      },
      async () => {
        const client = createStandardClient(BASE);
        const values = await collectStream<string>(client.stream(["Graph", "ticks"]));
        assertEquals(values, ["cr", "lf"]);
      },
    );
  });

  test("stream works with the json codec identity and plain JSON SSE data", async () => {
    const raw =
      `event: message\ndata: 1\n\n` +
      `event: message\ndata: {"ok":\ndata: true}\n\n` +
      `data: [1,2]\n\n`;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) return Response.json(makeDocument("json", "stream"));
        return sseResponse(raw);
      },
      async () => {
        const client = createStandardClient(BASE);
        const values = await collectStream<unknown>(client.stream(["Graph", "hello"], [1]));
        assertEquals(values, [1, { ok: true }, [1, 2]]);
      },
    );
  });
});
