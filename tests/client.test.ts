import { describe, test } from "vite-plus/test";
import { Temporal } from "temporal-polyfill";
import fixture from "./fixtures/discovery-v1.json";
import baseFixture from "./fixtures/discovery-v1-base.json";
import {
  execMutation,
  execMutationEncoded,
  execQuery,
  execQueryEncoded,
  execStream,
  execStreamEncoded,
  getDiscovery,
  TransportError,
} from "typed-graph-protocol/client";
import { CodecErreur, webCodecEncode, webCodecEncodeArgs } from "typed-graph-protocol/codec/web";
import { parseGetQuery, stringifyGetQuery } from "typed-graph-protocol/url";
import { assertEquals, assertRejects } from "./utils/assert.ts";

const BASE = "https://api.example.com/api";

interface RecordedRequest {
  url: string;
  method: string;
  headers: Headers;
  body: string | undefined;
  init: RequestInit | undefined;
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

function dataResponse(value: unknown, status = 200, statusText?: string): Response {
  return jsonResponse({ data: value }, status, statusText);
}

function jsonArgsBody(args: unknown): string {
  return JSON.stringify({ args });
}

function getQuery(args: unknown[], meta?: unknown): string {
  return stringifyGetQuery(args, meta)!;
}

function webArgsQuery(args: unknown[]): string {
  const envelope = webCodecEncodeArgs(args);
  return getQuery(envelope.args, envelope.meta);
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

function assertNoDiscoveryCalls(calls: RecordedRequest[]): void {
  assertEquals(
    calls.some((call) => isDiscoveryUrl(call.url)),
    false,
    "exec* must not fetch discovery",
  );
}

describe("client discovery function", () => {
  test("getDiscovery fetches fresh discovery on every call with per-call init", async () => {
    let discoveryRequests = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (!isDiscoveryUrl(req.url)) throw new Error(`unexpected request ${req.url}`);
        discoveryRequests += 1;
        return Response.json(discoveryRequests === 1 ? fixture : baseFixture);
      },
      async (calls) => {
        const first = await getDiscovery(BASE, {
          init: { headers: { Authorization: "Bearer first" } },
        });
        assertEquals(first.codec, "web");
        assertEquals(first.getSupport, "urlEncoded");
        assertEquals(discoveryRequests, 1);
        assertEquals(calls.length, 1);
        assertEquals(calls[0].url, BASE);
        assertEquals(calls[0].method, "GET");
        assertEquals(calls[0].headers.get("accept"), "application/json");
        assertEquals(calls[0].headers.get("authorization"), "Bearer first");

        const second = await getDiscovery(BASE, {
          init: { headers: { Authorization: "Bearer second" } },
        });
        assertEquals(second.codec, undefined);
        assertEquals(Object.hasOwn(second, "codec"), false);
        assertEquals(discoveryRequests, 2);
        assertEquals(calls.length, 2);
        assertEquals(calls[1].url, BASE);
        assertEquals(calls[1].method, "GET");
        assertEquals(calls[1].headers.get("accept"), "application/json");
        assertEquals(calls[1].headers.get("authorization"), "Bearer second");
      },
    );
  });

  test("getDiscovery does not coalesce concurrent calls and retries fresh after failure", async () => {
    let discoveryRequests = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (!isDiscoveryUrl(req.url)) throw new Error(`unexpected request ${req.url}`);
        discoveryRequests += 1;
        if (discoveryRequests === 1) {
          return jsonResponse({ message: "temporary" }, 503, "Service Unavailable");
        }
        return Response.json(baseFixture);
      },
      async () => {
        const error = await assertRejects<TransportError>(() => getDiscovery(BASE), TransportError);
        assertEquals(error.status, 503);
        assertEquals(error.message, "temporary");

        const [first, second] = await Promise.all([getDiscovery(BASE), getDiscovery(BASE)]);
        assertEquals(first.protocolVersion, 1);
        assertEquals(second.protocolVersion, 1);
        assertEquals(discoveryRequests, 3);
      },
    );
  });
});

describe("direct query and mutation operations", () => {
  test("default options use plain JSON with getSupport emptyOnly, zero-arg GETs and zero discovery requests", async () => {
    const args = ["Ada", 10];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        if (req.url === `${BASE}/Graph.hello`) {
          if (req.method === "GET") return dataResponse({ greeting: "Hi empty" });
          assertEquals(req.method, "POST");
          assertEquals(JSON.parse(req.body!), { args });
          return dataResponse({ greeting: "Hi Ada" });
        }
        if (req.url === `${BASE}/Graph.setName`) {
          assertEquals(req.method, "POST");
          assertEquals(JSON.parse(req.body!), { args });
          return dataResponse(true);
        }
        throw new Error(`unexpected request ${req.url}`);
      },
      async (calls) => {
        const queryPromise = execQuery(BASE, ["Graph", "hello"], args);
        assertEquals(typeof queryPromise.then, "function");
        assertEquals(await queryPromise, { greeting: "Hi Ada" });
        assertEquals(await execQuery(BASE, ["Graph", "hello"], []), { greeting: "Hi empty" });
        assertEquals(await execMutation(BASE, ["Graph", "setName"], args), true);
        assertEquals(calls.length, 3);
        assertNoDiscoveryCalls(calls);
        assertEquals(calls[0].method, "POST");
        assertEquals(calls[0].url, `${BASE}/Graph.hello`);
        assertEquals(new URL(calls[0].url).search, "");
        assertEquals(calls[0].body, jsonArgsBody(args));
        assertEquals(calls[0].headers.get("content-type"), "application/json");
        assertEquals(calls[1].method, "GET");
        assertEquals(calls[1].url, `${BASE}/Graph.hello`);
        assertEquals(new URL(calls[1].url).search, "");
        assertEquals(calls[1].body, undefined);
        assertEquals(calls[1].headers.get("content-type"), "application/json");
        assertEquals(calls[2].method, "POST");
        assertEquals(calls[2].url, `${BASE}/Graph.setName`);
        assertEquals(calls[2].body, jsonArgsBody(args));
        assertEquals(calls[2].headers.get("content-type"), "application/json");
      },
    );
  });

  test("query and mutation send Accept application/json by default and caller Accept overrides", async () => {
    const args = ["Ada", 10];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return dataResponse("ok");
      },
      async (calls) => {
        assertEquals(await execQuery(BASE, ["Graph", "hello"], args), "ok");
        assertEquals(
          await execQuery(BASE, ["Graph", "hello"], [], { getSupport: "emptyOnly" }),
          "ok",
        );
        assertEquals(
          await execQuery(BASE, ["Graph", "hello"], args, { getSupport: "urlEncoded" }),
          "ok",
        );
        assertEquals(await execMutation(BASE, ["Graph", "hello"], args), "ok");
        assertEquals(
          await execQuery(BASE, ["Graph", "hello"], args, {
            init: { headers: { Accept: "application/vnd.query+json" } },
          }),
          "ok",
        );
        assertEquals(
          await execQuery(BASE, ["Graph", "hello"], [], {
            getSupport: "emptyOnly",
            init: { headers: { Accept: "application/vnd.query-get+json" } },
          }),
          "ok",
        );
        assertEquals(
          await execMutation(BASE, ["Graph", "hello"], args, {
            init: { headers: { Accept: "application/vnd.mutation+json" } },
          }),
          "ok",
        );

        assertEquals(calls.length, 7);
        assertNoDiscoveryCalls(calls);

        assertEquals(calls[0].method, "POST");
        assertEquals(calls[0].headers.get("accept"), "application/json");
        assertEquals(calls[0].headers.get("content-type"), "application/json");

        assertEquals(calls[1].method, "GET");
        assertEquals(new URL(calls[1].url).search, "");
        assertEquals(calls[1].headers.get("accept"), "application/json");
        assertEquals(calls[1].headers.get("content-type"), "application/json");

        assertEquals(calls[2].method, "GET");
        assertEquals(calls[2].headers.get("accept"), "application/json");
        assertEquals(calls[2].headers.get("content-type"), "application/json");

        assertEquals(calls[3].method, "POST");
        assertEquals(calls[3].headers.get("accept"), "application/json");
        assertEquals(calls[3].headers.get("content-type"), "application/json");

        assertEquals(calls[4].method, "POST");
        assertEquals(calls[4].headers.get("accept"), "application/vnd.query+json");
        assertEquals(calls[4].headers.get("content-type"), "application/json");

        assertEquals(calls[5].method, "GET");
        assertEquals(calls[5].headers.get("accept"), "application/vnd.query-get+json");
        assertEquals(calls[5].headers.get("content-type"), "application/json");

        assertEquals(calls[6].method, "POST");
        assertEquals(calls[6].headers.get("accept"), "application/vnd.mutation+json");
        assertEquals(calls[6].headers.get("content-type"), "application/json");
      },
    );
  });

  test("options are resolved per call without retained state", async () => {
    const args = ["Ada", 10];
    let endpointCalls = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        endpointCalls += 1;
        if (endpointCalls === 1) return envelopeResponse("web-get");
        if (endpointCalls === 2) return dataResponse("plain-post");
        if (endpointCalls === 3) return dataResponse("plain-get");
        return envelopeResponse("web-post");
      },
      async (calls) => {
        assertEquals(
          await execQuery(BASE, ["Graph", "hello"], args, {
            codec: "web",
            getSupport: "urlEncoded",
          }),
          "web-get",
        );
        assertEquals(calls[0].method, "GET");
        assertEquals(calls[0].url, `${BASE}/Graph.hello?${webArgsQuery(args)}`);

        assertEquals(await execQuery(BASE, ["Graph", "hello"], args), "plain-post");
        assertEquals(calls[1].method, "POST");
        assertEquals(calls[1].url, `${BASE}/Graph.hello`);
        assertEquals(calls[1].body, jsonArgsBody(args));

        assertEquals(
          await execQuery(BASE, ["Graph", "hello"], args, { getSupport: "urlEncoded" }),
          "plain-get",
        );
        assertEquals(calls[2].method, "GET");
        assertEquals(calls[2].url, `${BASE}/Graph.hello?${getQuery(args)}`);

        assertEquals(await execQuery(BASE, ["Graph", "hello"], args, { codec: "web" }), "web-post");
        assertEquals(calls[3].method, "POST");
        assertEquals(calls[3].body, JSON.stringify(webCodecEncodeArgs(args)));
        assertEquals(calls.length, 4);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("explicit codec json matches omitted plain JSON and overrides with web per call", async () => {
    const args = ["Ada", { nested: true }];
    const plainResult = { greeting: "plain", args };
    const webResult = {
      greeting: "web",
      date: new Date("2024-01-15T00:00:00.000Z"),
    };
    let endpointCalls = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        endpointCalls += 1;
        if (endpointCalls === 1) return dataResponse(plainResult);
        if (endpointCalls === 2) return dataResponse(plainResult);
        if (endpointCalls === 3) return dataResponse("plain-get");
        if (endpointCalls === 4) return dataResponse("plain-mutation");
        if (endpointCalls === 5) return envelopeResponse(webResult);
        return dataResponse("plain-again");
      },
      async (calls) => {
        assertEquals(
          await execQuery(BASE, ["Graph", "hello"], args, { codec: "json" }),
          plainResult,
        );
        assertEquals(calls[0].method, "POST");
        assertEquals(calls[0].url, `${BASE}/Graph.hello`);
        assertEquals(calls[0].body, jsonArgsBody(args));
        assertEquals(calls[0].headers.get("accept"), "application/json");
        assertEquals(calls[0].headers.get("content-type"), "application/json");

        assertEquals(await execQuery(BASE, ["Graph", "hello"], args), plainResult);
        assertEquals(calls[1].method, "POST");
        assertEquals(calls[1].url, `${BASE}/Graph.hello`);
        assertEquals(calls[1].body, calls[0].body);

        assertEquals(
          await execQuery(BASE, ["Graph", "hello"], args, {
            codec: "json",
            getSupport: "urlEncoded",
          }),
          "plain-get",
        );
        assertEquals(calls[2].method, "GET");
        assertEquals(calls[2].url, `${BASE}/Graph.hello?${getQuery(args)}`);
        assertEquals(calls[2].body, undefined);

        assertEquals(
          await execMutation(BASE, ["Graph", "hello"], args, { codec: "json" }),
          "plain-mutation",
        );
        assertEquals(calls[3].method, "POST");
        assertEquals(calls[3].url, `${BASE}/Graph.hello`);
        assertEquals(calls[3].body, jsonArgsBody(args));

        const webQueryResult = await execQuery<any>(BASE, ["Graph", "hello"], args, {
          codec: "web",
        });
        assertEquals(webQueryResult.greeting, "web");
        assertEquals(webQueryResult.date instanceof Date, true);
        assertEquals(webQueryResult.date.toISOString(), webResult.date.toISOString());
        assertEquals(calls[4].method, "POST");
        assertEquals(calls[4].body, JSON.stringify(webCodecEncodeArgs(args)));

        assertEquals(
          await execQuery(BASE, ["Graph", "hello"], args, { codec: "json" }),
          "plain-again",
        );
        assertEquals(calls[5].method, "POST");
        assertEquals(calls[5].url, `${BASE}/Graph.hello`);
        assertEquals(calls[5].body, jsonArgsBody(args));
        assertEquals(calls.length, 6);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("web codec query GET encodes arguments, forwards per-call init headers/signal and decodes results", async () => {
    const args = ["foo", new Date("2024-01-15T00:00:00.000Z"), 123n];
    const resultValue = {
      date: new Date("2024-01-15T00:00:00.000Z"),
      count: 12345678901234567890n,
      nested: [undefined, -0],
    };
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return envelopeResponse(resultValue);
      },
      async (calls) => {
        const controller = new AbortController();
        const result = await execQuery<any>(BASE, ["Graph", "hello"], args, {
          codec: "web",
          getSupport: "urlEncoded",
          init: {
            headers: { Authorization: "Bearer secret" },
            signal: controller.signal,
          },
        });
        assertEquals(result.date instanceof Date, true);
        assertEquals(result.date.toISOString(), resultValue.date.toISOString());
        assertEquals(result.count, resultValue.count);
        assertEquals(result.nested, [undefined, -0]);
        assertEquals(Object.is(result.nested[1], -0), true);

        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
        const endpointCall = calls[0];
        assertEquals(endpointCall.method, "GET");
        assertEquals(endpointCall.url, `${BASE}/Graph.hello?${webArgsQuery(args)}`);
        assertEquals(endpointCall.body, undefined);
        assertEquals(endpointCall.headers.get("content-type"), "application/json");
        assertEquals(endpointCall.headers.get("authorization"), "Bearer secret");
        assertEquals(endpointCall.init?.signal, controller.signal);
      },
    );
  });

  test("web codec mutation POST sends codec-encoded args body and decodes result", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return envelopeResponse(true);
      },
      async (calls) => {
        const result = await execMutation<boolean>(BASE, ["Graph", "hello"], ["keep"], {
          codec: "web",
          getSupport: "urlEncoded",
          init: { headers: { "X-Test": "one" } },
        });
        assertEquals(result, true);
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
        const endpointCall = calls[0];
        assertEquals(endpointCall.method, "POST");
        assertEquals(endpointCall.url, `${BASE}/Graph.hello`);
        assertEquals(endpointCall.body, JSON.stringify(webCodecEncodeArgs(["keep"])));
        assertEquals(endpointCall.headers.get("content-type"), "application/json");
        assertEquals(endpointCall.headers.get("x-test"), "one");
      },
    );
  });

  test("execQuery honors explicit getSupport never, emptyOnly and urlEncoded with plain JSON", async () => {
    const args = ["Ada", 10];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return dataResponse({ ok: true });
      },
      async (calls) => {
        assertEquals(await execQuery(BASE, ["Graph", "hello"], args, { getSupport: "never" }), {
          ok: true,
        });
        assertEquals(calls.length, 1);
        assertEquals(calls[0].method, "POST");
        assertEquals(calls[0].url, `${BASE}/Graph.hello`);
        assertEquals(calls[0].body, jsonArgsBody(args));

        assertEquals(
          await execQuery(BASE, ["Graph", "hello"], args, { getSupport: "urlEncoded" }),
          {
            ok: true,
          },
        );
        assertEquals(calls.length, 2);
        assertEquals(calls[1].method, "GET");
        assertEquals(calls[1].url, `${BASE}/Graph.hello?${getQuery(args)}`);
        assertEquals(calls[1].body, undefined);
        assertEquals(calls[1].headers.get("content-type"), "application/json");

        assertEquals(await execQuery(BASE, ["Graph", "hello"], [], { getSupport: "emptyOnly" }), {
          ok: true,
        });
        assertEquals(calls.length, 3);
        assertEquals(calls[2].method, "GET");
        assertEquals(calls[2].url, `${BASE}/Graph.hello`);
        assertEquals(new URL(calls[2].url).search, "");
        assertEquals(calls[2].body, undefined);

        assertEquals(await execQuery(BASE, ["Graph", "hello"], args, { getSupport: "emptyOnly" }), {
          ok: true,
        });
        assertEquals(calls.length, 4);
        assertEquals(calls[3].method, "POST");
        assertEquals(calls[3].url, `${BASE}/Graph.hello`);
        assertEquals(calls[3].body, jsonArgsBody(args));

        assertEquals(await execQuery(BASE, ["Graph", "hello"], [], { getSupport: "never" }), {
          ok: true,
        });
        assertEquals(calls.length, 5);
        assertEquals(calls[4].method, "POST");
        assertEquals(calls[4].url, `${BASE}/Graph.hello`);
        assertEquals(calls[4].body, jsonArgsBody([]));
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("urlEncoded zero-argument reads use bare GET without codec encoding", async () => {
    let requestIndex = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return requestIndex++ === 0 ? dataResponse("ok") : envelopeResponse("ok");
      },
      async (calls) => {
        assertEquals(
          await execQuery<string>(BASE, ["Graph", "hello"], [], { getSupport: "urlEncoded" }),
          "ok",
        );
        let call = calls[0];
        assertEquals(call.method, "GET");
        assertEquals(call.url, `${BASE}/Graph.hello`);
        assertEquals(new URL(call.url).search, "");
        assertEquals(call.body, undefined);

        assertEquals(
          await execQuery<string>(BASE, ["Graph", "hello"], [], {
            codec: "web",
            getSupport: "urlEncoded",
          }),
          "ok",
        );
        call = calls[1];
        assertEquals(call.method, "GET");
        assertEquals(call.url, `${BASE}/Graph.hello`);
        assertEquals(new URL(call.url).search, "");
        assertEquals(call.body, undefined);
        assertEquals(calls.length, 2);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("emptyOnly zero-arg GET keeps merged headers and signal while non-empty args POST encoded args", async () => {
    const args = ["Ada", 10];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        if (req.method === "GET") return envelopeResponse("empty-get");
        return envelopeResponse("post");
      },
      async (calls) => {
        const controller = new AbortController();
        const result = await execQuery(BASE, ["Graph", "hello"], [], {
          codec: "web",
          getSupport: "emptyOnly",
          init: {
            headers: { Authorization: "Bearer secret" },
            signal: controller.signal,
          },
        });
        assertEquals(result, "empty-get");
        let last = calls[calls.length - 1];
        assertEquals(last.method, "GET");
        assertEquals(last.url, `${BASE}/Graph.hello`);
        assertEquals(new URL(last.url).search, "");
        assertEquals(last.body, undefined);
        assertEquals(last.headers.get("content-type"), "application/json");
        assertEquals(last.headers.get("authorization"), "Bearer secret");
        assertEquals(last.init?.signal, controller.signal);

        assertEquals(
          await execQuery(BASE, ["Graph", "hello"], args, {
            codec: "web",
            getSupport: "emptyOnly",
          }),
          "post",
        );
        last = calls[calls.length - 1];
        assertEquals(last.method, "POST");
        assertEquals(last.url, `${BASE}/Graph.hello`);
        assertEquals(last.body, JSON.stringify(webCodecEncodeArgs(args)));
        assertEquals(last.headers.get("content-type"), "application/json");
        assertEquals(calls.length, 2);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("urlEncoded query falls back to POST when the GET URL exceeds 2000 characters", async () => {
    const big = "a".repeat(3000);
    const args = [big, "b", "c"];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return envelopeResponse("ok");
      },
      async (calls) => {
        assertEquals(
          await execQuery<string>(BASE, ["Graph", "hello"], args, {
            codec: "web",
            getSupport: "urlEncoded",
          }),
          "ok",
        );
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
        const endpointCall = calls[0];
        assertEquals(endpointCall.method, "POST");
        assertEquals(endpointCall.url, `${BASE}/Graph.hello`);
        assertEquals(endpointCall.body, JSON.stringify(webCodecEncodeArgs(args)));
        assertEquals(endpointCall.headers.get("content-type"), "application/json");
      },
    );
  });

  test("urlEncoded query falls back to POST for non-strict JSON values", async () => {
    for (const [args, expectedBody] of [
      [[-0], '{"args":[0]}'],
      [[Number.NaN], '{"args":[null]}'],
      [[undefined], '{"args":[null]}'],
      [[{ a: 1, b: undefined }], '{"args":[{"a":1}]}'],
    ] as [unknown[], string][]) {
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
          return dataResponse("ok");
        },
        async (calls) => {
          assertEquals(
            await execQuery<string>(BASE, ["Graph", "hello"], args, {
              getSupport: "urlEncoded",
            }),
            "ok",
          );
          assertEquals(calls.length, 1);
          assertNoDiscoveryCalls(calls);
          const endpointCall = calls[0];
          assertEquals(endpointCall.method, "POST");
          assertEquals(endpointCall.url, `${BASE}/Graph.hello`);
          assertEquals(endpointCall.body, expectedBody);
          assertEquals(JSON.stringify(JSON.parse(endpointCall.body!)), expectedBody);
        },
      );
    }
  });

  test("web codec honors per-call maxDepth and maxNodes options without discovery", async () => {
    const deepResult = { a: { b: { c: "ok" } } };
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return envelopeResponse(deepResult);
      },
      async (calls) => {
        const depthError = await assertRejects(() =>
          execQuery(BASE, ["Graph", "hello"], ["x"], { codec: "web", maxDepth: 2 }),
        );
        assertEquals(CodecErreur.get(depthError)?.code, "MaxDepthExceeded");

        const nodesError = await assertRejects(() =>
          execQuery(BASE, ["Graph", "hello"], ["x"], { codec: "web", maxNodes: 1 }),
        );
        assertEquals(CodecErreur.get(nodesError)?.code, "MaxNodesExceeded");

        assertEquals(
          await execQuery(BASE, ["Graph", "hello"], ["x"], { codec: "web" }),
          deepResult,
        );
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("web codec honors injected Temporal and rejects unavailable constructors per call", async () => {
    const dateValue = Temporal.PlainDate.from("2024-01-15");
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return envelopeResponse(dateValue);
      },
      async (calls) => {
        await withoutGlobalTemporal(async () => {
          const decoded = await execQuery<Temporal.PlainDate>(BASE, ["Graph", "hello"], ["x"], {
            codec: "web",
            temporal: Temporal as any,
          });
          assertEquals(decoded instanceof Temporal.PlainDate, true);
          assertEquals(decoded.toString(), "2024-01-15");

          const error = await assertRejects(() =>
            execQuery(BASE, ["Graph", "hello"], ["x"], { codec: "web" }),
          );
          assertEquals(CodecErreur.get(error)?.code, "TemporalUnavailable");
        });
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("plain JSON ignores web codec limits and temporal options", async () => {
    const deepResult = { a: { b: { c: "ok" } } };
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return dataResponse(deepResult);
      },
      async (calls) => {
        assertEquals(
          await execQuery(BASE, ["Graph", "hello"], ["x"], { maxDepth: 1, maxNodes: 1 }),
          deepResult,
        );
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("non-2xx responses stay plain JSON even with the web codec selected", async () => {
    const wrappedError = webCodecEncode({ message: "wrapped error", code: "E_WRAPPED" });
    const cases: {
      label: string;
      response: () => Response;
      status: number;
      message: string;
      code?: string;
      body: unknown;
    }[] = [
      {
        label: "plain JSON error",
        response: () =>
          jsonResponse({ message: "plain error", code: "E_PLAIN" }, 500, "Server Error"),
        status: 500,
        message: "plain error",
        code: "E_PLAIN",
        body: { message: "plain error", code: "E_PLAIN" },
      },
      {
        label: "web-wrapped error is not decoded",
        response: () => jsonResponse(wrappedError, 400, "Bad Request"),
        status: 400,
        message: "HTTP error! status: 400",
        body: wrappedError,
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
          if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
          return testCase.response();
        },
        async (calls) => {
          const error = await assertRejects<TransportError>(
            () => execQuery(BASE, ["Graph", "hello"], ["x"], { codec: "web" }),
            TransportError,
          );
          assertEquals(error.status, testCase.status, testCase.label);
          assertEquals(error.message, testCase.message, testCase.label);
          assertEquals(error.code, testCase.code, testCase.label);
          assertEquals(error.body, testCase.body, testCase.label);
          assertEquals(error.response instanceof Response, true, testCase.label);
          assertEquals(calls.length, 1, testCase.label);
          assertNoDiscoveryCalls(calls);
        },
      );
    }
  });

  test("JSON codec accepts data envelopes with meta and ignores its contents", async () => {
    const cases: {
      label: string;
      stream?: boolean;
      response: () => Response;
    }[] = [
      {
        label: "response valid meta",
        response: () => jsonResponse({ data: "ok", meta: "date" }),
      },
      {
        label: "response malformed meta",
        response: () => jsonResponse({ data: "ok", meta: "not-web-meta" }),
      },
      {
        label: "response null meta",
        response: () => jsonResponse({ data: "ok", meta: null }),
      },
      {
        label: "SSE message valid meta",
        stream: true,
        response: () =>
          sseResponse(`event: message\ndata: ${JSON.stringify({ data: "ok", meta: "date" })}\n\n`),
      },
      {
        label: "SSE message malformed meta",
        stream: true,
        response: () =>
          sseResponse(
            `event: message\ndata: ${JSON.stringify({ data: "ok", meta: { 0: 99 } })}\n\n`,
          ),
      },
    ];
    for (const testCase of cases) {
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
          return testCase.response();
        },
        async (calls) => {
          if (testCase.stream) {
            const values = await collectStream(
              execStream(BASE, ["Graph", "ticks"], ["x"], { codec: "json" }),
            );
            assertEquals(values, ["ok"], testCase.label);
          } else {
            assertEquals(
              await execQuery(BASE, ["Graph", "hello"], ["x"], { codec: "json" }),
              "ok",
              testCase.label,
            );
          }
          assertEquals(calls.length, 1, testCase.label);
          assertNoDiscoveryCalls(calls);
        },
      );
    }
  });

  test("JSON codec rejects data envelopes with extra or missing fields", async () => {
    const cases: { label: string; response: () => Response }[] = [
      {
        label: "extra envelope field",
        response: () => jsonResponse({ data: "ok", extra: true }),
      },
      {
        label: "extra field alongside meta",
        response: () => jsonResponse({ data: "ok", meta: "date", extra: true }),
      },
      {
        label: "missing data",
        response: () => jsonResponse({ meta: "date" }),
      },
    ];
    for (const testCase of cases) {
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
          return testCase.response();
        },
        async (calls) => {
          const error = await assertRejects<Error>(
            () => execQuery(BASE, ["Graph", "hello"], ["x"], { codec: "json" }),
            Error,
          );
          assertEquals(CodecErreur.get(error)?.code, "InvalidResult", testCase.label);
          assertEquals(calls.length, 1, testCase.label);
          assertNoDiscoveryCalls(calls);
        },
      );
    }
  });

  test("web codec GET data envelopes reject malformed or wrong-field envelopes", async () => {
    const cases: { label: string; response: () => Response }[] = [
      {
        label: "args envelope on response",
        response: () => jsonResponse({ args: ["ok"] }),
      },
      {
        label: "missing data",
        response: () => jsonResponse({ meta: "date" }),
      },
      {
        label: "extra envelope field",
        response: () => jsonResponse({ data: "ok", extra: true }),
      },
    ];
    for (const testCase of cases) {
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
          return testCase.response();
        },
        async (calls) => {
          const error = await assertRejects<Error>(
            () => execQuery(BASE, ["Graph", "hello"], ["x"], { codec: "web" }),
            Error,
          );
          assertEquals(CodecErreur.get(error)?.code, "InvalidResult", testCase.label);
          assertEquals(calls.length, 1, testCase.label);
          assertNoDiscoveryCalls(calls);
        },
      );
    }
  });

  test("4xx endpoint errors never trigger discovery requests for query, mutation or stream", async () => {
    const scenarios: {
      label: string;
      invoke: () => Promise<unknown>;
    }[] = [
      {
        label: "query",
        invoke: () => execQuery(BASE, ["Graph", "hello"], ["x"]),
      },
      {
        label: "mutation",
        invoke: () => execMutation(BASE, ["Graph", "hello"], ["x"]),
      },
      {
        label: "stream",
        invoke: () => collectStream(execStream(BASE, ["Graph", "hello"], ["x"])),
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
          const error = await assertRejects<TransportError>(
            () => scenario.invoke(),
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

describe("encoded endpoint operations", () => {
  test("encoded web query POST sends supplied args/meta raw and decodes tagged results", async () => {
    const args = ["x", "123n"];
    const meta = { 1: "bigint" } as const;
    const resultValue = {
      at: new Date("2024-01-15T00:00:00.000Z"),
      count: 12345678901234567890n,
    };
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return envelopeResponse(resultValue);
      },
      async (calls) => {
        const result = await execQueryEncoded<typeof resultValue>(
          BASE,
          ["Graph", "hello"],
          args,
          meta,
          { codec: "web" },
        );
        assertEquals(result.at instanceof Date, true);
        assertEquals(result.at.toISOString(), resultValue.at.toISOString());
        assertEquals(result.count, resultValue.count);
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
        const call = calls[0];
        assertEquals(call.method, "POST");
        assertEquals(call.url, `${BASE}/Graph.hello`);
        assertEquals(call.body, '{"args":["x","123n"],"meta":{"1":"bigint"}}');
        assertEquals(call.headers.get("content-type"), "application/json");
        assertEquals(call.headers.get("accept"), "application/json");
        assertEquals(args, ["x", "123n"]);
        assertEquals(meta, { 1: "bigint" });
      },
    );
  });

  test("encoded mutation POST sends raw envelope, ignores getSupport and decodes results", async () => {
    const resultValue = {
      at: new Date("2024-02-20T12:00:00.000Z"),
      count: 7n,
    };
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return envelopeResponse(resultValue);
      },
      async (calls) => {
        const result = await execMutationEncoded<typeof resultValue>(
          BASE,
          ["Graph", "setName"],
          ["2024-01-15"],
          "date",
          { codec: "web", getSupport: "urlEncoded" },
        );
        assertEquals(result.at instanceof Date, true);
        assertEquals(result.at.toISOString(), resultValue.at.toISOString());
        assertEquals(result.count, 7n);
        assertEquals(calls[0].method, "POST");
        assertEquals(calls[0].url, `${BASE}/Graph.setName`);
        assertEquals(calls[0].body, '{"args":["2024-01-15"],"meta":"date"}');

        await execMutationEncoded(BASE, ["Graph", "setName"], [], "date", {
          codec: "web",
          getSupport: "urlEncoded",
        });
        assertEquals(calls[1].method, "POST");
        assertEquals(calls[1].url, `${BASE}/Graph.setName`);
        assertEquals(calls[1].body, '{"args":[],"meta":"date"}');
        assertEquals(calls.length, 2);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("encoded meta is forwarded without client-side tag validation", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return envelopeResponse("ok");
      },
      async (calls) => {
        assertEquals(
          await execQueryEncoded<string>(
            BASE,
            ["Graph", "hello"],
            ["x"],
            { 0: "not-a-real-tag" } as any,
            { codec: "web" },
          ),
          "ok",
        );
        assertEquals(calls[0].body, '{"args":["x"],"meta":{"0":"not-a-real-tag"}}');
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("encoded urlEncoded query GET uses args/meta query and parser-compatible shape", async () => {
    const resultValue = new Date("2024-03-01T00:00:00.000Z");
    const args = ["x", "123n"];
    const meta = { 1: "bigint" } as const;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return envelopeResponse(resultValue);
      },
      async (calls) => {
        const result = await execQueryEncoded<Date>(BASE, ["Graph", "hello"], args, meta, {
          codec: "web",
          getSupport: "urlEncoded",
        });
        assertEquals(result instanceof Date, true);
        assertEquals(result.toISOString(), resultValue.toISOString());
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
        const call = calls[0];
        assertEquals(call.method, "GET");
        assertEquals(call.url, `${BASE}/Graph.hello?args=x,123n&meta=(1:bigint)`);
        assertEquals(call.body, undefined);
        assertEquals(parseGetQuery(new URL(call.url).search, { codec: "web" }), {
          args,
          meta,
        });
      },
    );
  });

  test("encoded urlEncoded query falls back to POST for long URLs and non-AQF values", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return envelopeResponse("ok");
      },
      async (calls) => {
        const longMeta = { ["p".repeat(3000)]: "date" as const };
        assertEquals(
          await execQueryEncoded<string>(BASE, ["Graph", "hello"], ["ok"], longMeta, {
            codec: "web",
            getSupport: "urlEncoded",
          }),
          "ok",
        );
        assertEquals(calls[0].method, "POST");
        assertEquals(calls[0].url, `${BASE}/Graph.hello`);
        assertEquals(calls[0].body, JSON.stringify({ args: ["ok"], meta: longMeta }));

        assertEquals(
          await execQueryEncoded<string>(BASE, ["Graph", "hello"], [Number.NaN], undefined, {
            codec: "web",
            getSupport: "urlEncoded",
          }),
          "ok",
        );
        assertEquals(calls[1].method, "POST");
        assertEquals(calls[1].url, `${BASE}/Graph.hello`);
        assertEquals(calls[1].body, '{"args":[null]}');
        assertEquals(calls.length, 2);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("encoded query empty args and meta follow urlEncoded, emptyOnly, never and bare GET rules", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return envelopeResponse("ok");
      },
      async (calls) => {
        assertEquals(
          await execQueryEncoded<string>(BASE, ["Graph", "hello"], [], "date", {
            codec: "web",
            getSupport: "urlEncoded",
          }),
          "ok",
        );
        assertEquals(calls[0].method, "GET");
        assertEquals(calls[0].url, `${BASE}/Graph.hello?args=&meta=date`);
        assertEquals(calls[0].body, undefined);
        assertEquals(parseGetQuery(new URL(calls[0].url).search, { codec: "web" }), {
          args: [],
          meta: "date",
        });

        assertEquals(
          await execQueryEncoded<string>(BASE, ["Graph", "hello"], [], "date", {
            codec: "web",
            getSupport: "emptyOnly",
          }),
          "ok",
        );
        assertEquals(calls[1].method, "POST");
        assertEquals(calls[1].url, `${BASE}/Graph.hello`);
        assertEquals(calls[1].body, '{"args":[],"meta":"date"}');

        assertEquals(
          await execQueryEncoded<string>(BASE, ["Graph", "hello"], [], "date", {
            codec: "web",
            getSupport: "never",
          }),
          "ok",
        );
        assertEquals(calls[2].method, "POST");
        assertEquals(calls[2].url, `${BASE}/Graph.hello`);
        assertEquals(calls[2].body, '{"args":[],"meta":"date"}');

        assertEquals(
          await execQueryEncoded<string>(BASE, ["Graph", "hello"], [], undefined, {
            codec: "web",
            getSupport: "urlEncoded",
          }),
          "ok",
        );
        assertEquals(calls[3].method, "GET");
        assertEquals(calls[3].url, `${BASE}/Graph.hello`);
        assertEquals(new URL(calls[3].url).search, "");
        assertEquals(calls[3].body, undefined);

        assertEquals(
          await execQueryEncoded<string>(BASE, ["Graph", "hello"], [], undefined, {
            codec: "web",
          }),
          "ok",
        );
        assertEquals(calls[4].method, "GET");
        assertEquals(calls[4].url, `${BASE}/Graph.hello`);
        assertEquals(new URL(calls[4].url).search, "");
        assertEquals(calls[4].body, undefined);
        assertEquals(calls.length, 5);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("encoded json operations work without meta", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return dataResponse("json-ok");
      },
      async (calls) => {
        assertEquals(
          await execQueryEncoded<string>(BASE, ["Graph", "hello"], ["Ada", 10]),
          "json-ok",
        );
        assertEquals(calls[0].method, "POST");
        assertEquals(calls[0].body, jsonArgsBody(["Ada", 10]));

        assertEquals(
          await execQueryEncoded<string>(BASE, ["Graph", "hello"], ["Ada", 10], undefined, {
            getSupport: "urlEncoded",
          }),
          "json-ok",
        );
        assertEquals(calls[1].method, "GET");
        assertEquals(calls[1].url, `${BASE}/Graph.hello?args=Ada,10`);

        assertEquals(await execMutationEncoded<string>(BASE, ["Graph", "hello"], ["x"]), "json-ok");
        assertEquals(calls[2].method, "POST");
        assertEquals(calls[2].body, jsonArgsBody(["x"]));
        assertEquals(calls.length, 3);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("encoded functions reject non-array args and meta without the web codec", async () => {
    await withMockFetch(
      () => {
        throw new Error("unexpected fetch");
      },
      async (calls) => {
        for (const invoke of [
          () => execQueryEncoded(BASE, ["Graph", "hello"], "not-array" as any),
          () => execMutationEncoded(BASE, ["Graph", "setName"], "not-array" as any),
          () => collectStream(execStreamEncoded(BASE, ["Graph", "ticks"], "not-array" as any)),
        ]) {
          const error = await assertRejects<TypeError>(
            invoke,
            TypeError,
            "Encoded args must be an array",
          );
          assertEquals(error instanceof TypeError, true);
        }

        for (const invoke of [
          () => execQueryEncoded(BASE, ["Graph", "hello"], [], "date"),
          () => execQueryEncoded(BASE, ["Graph", "hello"], [], "date", { codec: "json" }),
          () => execMutationEncoded(BASE, ["Graph", "setName"], [], "date", { codec: "json" }),
          () => collectStream(execStreamEncoded(BASE, ["Graph", "ticks"], [], "date")),
          () =>
            collectStream(
              execStreamEncoded(BASE, ["Graph", "ticks"], [], "date", { codec: "json" }),
            ),
        ]) {
          const error = await assertRejects<TypeError>(
            invoke,
            TypeError,
            'Encoded meta requires the "web" codec',
          );
          assertEquals(error.message.includes("never emits meta"), true);
        }
        assertEquals(calls.length, 0);
      },
    );
  });

  test("encoded web stream POST and GET send raw args/meta and decode SSE items", async () => {
    const first = new Date("2024-01-15T00:00:00.000Z");
    const second = 12345678901234567890n;
    const raw =
      `event: message\ndata: ${JSON.stringify(webCodecEncode(first))}\n\n` +
      `event: message\ndata: ${JSON.stringify(webCodecEncode(second))}\n\n`;
    const args = ["x", "123n"];
    const meta = { 1: "bigint" } as const;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(raw);
      },
      async (calls) => {
        const postValues = await collectStream<any>(
          execStreamEncoded(BASE, ["Graph", "ticks"], args, meta, { codec: "web" }),
        );
        assertEquals(postValues[0] instanceof Date, true);
        assertEquals(postValues[0].toISOString(), first.toISOString());
        assertEquals(postValues[1], second);
        assertEquals(calls[0].method, "POST");
        assertEquals(calls[0].url, `${BASE}/Graph.ticks`);
        assertEquals(calls[0].body, '{"args":["x","123n"],"meta":{"1":"bigint"}}');
        assertEquals(calls[0].headers.get("content-type"), "application/json");
        assertEquals(calls[0].headers.get("accept"), "text/event-stream");

        const getValues = await collectStream<any>(
          execStreamEncoded(BASE, ["Graph", "ticks"], args, meta, {
            codec: "web",
            getSupport: "urlEncoded",
          }),
        );
        assertEquals(getValues[0] instanceof Date, true);
        assertEquals(getValues[0].toISOString(), first.toISOString());
        assertEquals(getValues[1], second);
        assertEquals(calls[1].method, "GET");
        assertEquals(calls[1].url, `${BASE}/Graph.ticks?args=x,123n&meta=(1:bigint)`);
        assertEquals(calls[1].body, undefined);
        assertEquals(calls[1].headers.get("content-type"), "application/json");
        assertEquals(calls[1].headers.get("accept"), "text/event-stream");

        const emptyMetaValues = await collectStream<any>(
          execStreamEncoded(BASE, ["Graph", "ticks"], [], "date", {
            codec: "web",
            getSupport: "emptyOnly",
          }),
        );
        assertEquals(emptyMetaValues[0] instanceof Date, true);
        assertEquals(calls[2].method, "POST");
        assertEquals(calls[2].url, `${BASE}/Graph.ticks`);
        assertEquals(calls[2].body, '{"args":[],"meta":"date"}');
        assertEquals(calls.length, 3);
        assertNoDiscoveryCalls(calls);
      },
    );
  });
});

describe("direct streaming operations", () => {
  test("execStream POSTs encoded args, parses chunked SSE and ignores non-message events", async () => {
    const first = new Date("2024-01-15T00:00:00.000Z");
    const second = "héllo 🚀";
    const third = { multiline: true };
    const raw =
      ": keep-alive comment\r\n\r\n" +
      `event: message\r\ndata: ${JSON.stringify(webCodecEncode(first))}\r\n\r\n` +
      `data: ${JSON.stringify(webCodecEncode(second))}\r\n\r\n` +
      `event: custom\r\nid: 7\r\nretry: 100\r\ndata: {"data":\r\ndata: {"multiline":true}}\r\n\r\n` +
      `event: message\r\ndata: ${JSON.stringify(webCodecEncode(third))}\r\n\r\n`;
    const bytes = new TextEncoder().encode(raw);

    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(bytes, [1, 2, 3, 5, 7, 11, 1]);
      },
      async (calls) => {
        const values = await collectStream<any>(
          execStream(BASE, ["Graph", "ticks"], ["ab"], { codec: "web" }),
        );
        assertEquals(values.length, 3);
        assertEquals(values[0] instanceof Date, true);
        assertEquals(values[0].toISOString(), first.toISOString());
        assertEquals(values[1], second);
        assertEquals(values[2], third);

        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
        const endpointCall = calls[0];
        assertEquals(endpointCall.method, "POST");
        assertEquals(endpointCall.url, `${BASE}/Graph.ticks`);
        assertEquals(endpointCall.body, JSON.stringify(webCodecEncodeArgs(["ab"])));
        assertEquals(endpointCall.headers.get("content-type"), "application/json");
        assertEquals(endpointCall.headers.get("accept"), "text/event-stream");
      },
    );
  });

  test("execStream surfaces SSE error events as plain JSON without codec decoding", async () => {
    const sseCase = async (
      raw: string,
      expectedMessage: string,
      expectedCode?: string,
    ): Promise<TransportError> => {
      let caught!: TransportError;
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
          return sseResponse(raw);
        },
        async (calls) => {
          caught = await assertRejects<TransportError>(
            () => collectStream(execStream(BASE, ["Graph", "ticks"], [], { codec: "web" })),
            TransportError,
          );
          assertEquals(caught.message, expectedMessage);
          assertEquals(caught.code, expectedCode);
          assertEquals(caught.status, undefined);
          assertEquals(calls.length, 1);
          assertNoDiscoveryCalls(calls);
        },
      );
      return caught;
    };

    await sseCase(
      `event: error\ndata: {"message":"plain","code":"E_PLAIN"}\n\n`,
      "plain",
      "E_PLAIN",
    );
    const wrappedError = webCodecEncode({ message: "wrapped", code: "E_WRAPPED" });
    const wrappedCase = await sseCase(
      `event: error\ndata: ${JSON.stringify(wrappedError)}\n\n`,
      "[object Object]",
    );
    assertEquals(wrappedCase.body, wrappedError);
    const rawTextError = await sseCase(
      "event: error\ndata: raw failure text\n\n",
      "raw failure text",
    );
    assertEquals(rawTextError.body, "raw failure text");
    const emptyError = await sseCase("event: error\n\n", "Stream error");
    assertEquals(emptyError.body, { message: "Stream error" });
  });

  test("execStream yields values before a later SSE error event and rejects", async () => {
    const raw =
      `event: message\ndata: ${JSON.stringify(webCodecEncode(1))}\n\n` +
      `event: error\ndata: {"message":"later boom"}\n\n`;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(raw);
      },
      async (calls) => {
        const values: number[] = [];
        const error = await assertRejects<TransportError>(async () => {
          for await (const value of execStream<number>(BASE, ["Graph", "ticks"], [], {
            codec: "web",
          })) {
            values.push(value);
          }
        }, TransportError);
        assertEquals(values, [1]);
        assertEquals(error.message, "later boom");
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("execStream rejects malformed event JSON and codec decode errors", async () => {
    const cases = [
      "event: message\ndata: not-json\n\n",
      `event: message\ndata: ${JSON.stringify({ data: null, meta: "bogus" })}\n\n`,
    ];
    for (const raw of cases) {
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
          return sseResponse(raw);
        },
        async (calls) => {
          let caught: unknown;
          try {
            await collectStream(execStream(BASE, ["Graph", "ticks"], [], { codec: "web" }));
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
          assertNoDiscoveryCalls(calls);
        },
      );
    }
  });

  test("execStream distinguishes pre-stream HTTP errors from SSE error events", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return jsonResponse(
          { message: "method not allowed", code: "E_METHOD" },
          405,
          "Method Not Allowed",
        );
      },
      async (calls) => {
        const error = await assertRejects<TransportError>(
          () => collectStream(execStream(BASE, ["Graph", "ticks"], [], { codec: "web" })),
          TransportError,
        );
        assertEquals(error.status, 405);
        assertEquals(error.statusText, "Method Not Allowed");
        assertEquals(error.message, "method not allowed");
        assertEquals(error.code, "E_METHOD");
        assertEquals(error.body, { message: "method not allowed", code: "E_METHOD" });
        assertEquals(error.response instanceof Response, true);
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
      },
    );

    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return new Response(null, { status: 200 });
      },
      async (calls) => {
        await assertRejects(
          () => collectStream(execStream(BASE, ["Graph", "ticks"], [], { codec: "web" })),
          Error,
          "SSE response has no body",
        );
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("execStream accepts CR-only and LF event delimiters split across chunks", async () => {
    const raw =
      `event: message\rdata: ${JSON.stringify(webCodecEncode("cr"))}\r\r` +
      `event: message\ndata: ${JSON.stringify(webCodecEncode("lf"))}\n\n`;
    const bytes = new TextEncoder().encode(raw);
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(bytes, [1, 1, 2, 1]);
      },
      async (calls) => {
        const values = await collectStream<string>(
          execStream(BASE, ["Graph", "ticks"], [], { codec: "web" }),
        );
        assertEquals(values, ["cr", "lf"]);
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("execStream strips a split UTF-8 BOM before parsing SSE fields including error events", async () => {
    const raw = `\uFEFFevent: error\ndata: "bom failure"\n\n`;
    const bytes = new TextEncoder().encode(raw);
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(bytes, [1, 2, 1, 3]);
      },
      async (calls) => {
        const error = await assertRejects<TransportError>(
          () => collectStream(execStream(BASE, ["Graph", "hello"], [1])),
          TransportError,
        );
        assertEquals(error.message, "bom failure");
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("execStream parses no-space fields, ignores id/retry/comments and discards an incomplete trailing event", async () => {
    const raw =
      "retry: 100\r\nid: 9\r\n:comment\r\n" +
      'data:{"data":1}\r\n\r\n' +
      `data:${JSON.stringify({ data: "a:b" })}\r\n\r\n` +
      'event: message\nid: 10\ndata: {"data":[1,2]}\n\n' +
      'data: {"data":3}';
    const bytes = new TextEncoder().encode(raw);
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(bytes, [2, 1, 3, 4, 1]);
      },
      async (calls) => {
        const values = await collectStream<unknown>(execStream(BASE, ["Graph", "anything"], []));
        assertEquals(values, [1, "a:b", [1, 2]]);
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("execStream works with base plain JSON SSE data without discovery", async () => {
    const raw =
      `event: message\ndata: {"data":1}\n\n` +
      `event: message\ndata: {"data":{"ok":\ndata: true}}\n\n` +
      `data: {"data":[1,2]}\n\n`;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(raw);
      },
      async (calls) => {
        const stream = execStream(BASE, ["Graph", "hello"], [1]);
        assertEquals(
          typeof (stream as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator],
          "function",
        );
        const values = await collectStream<unknown>(stream);
        assertEquals(values, [1, { ok: true }, [1, 2]]);
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
        assertEquals(calls[0].method, "POST");
        assertEquals(calls[0].body, jsonArgsBody([1]));
      },
    );
  });

  test("execStream honors never and emptyOnly get modes with stream headers, signal and SSE decode", async () => {
    const args = ["Ada", 10];
    const encodedArgs = webCodecEncodeArgs(args);
    let requestIndex = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        requestIndex += 1;
        const result =
          requestIndex === 1 ? "never-post" : requestIndex === 2 ? "empty-get" : "empty-post";
        return sseResponse(`event: message\ndata: ${JSON.stringify(webCodecEncode(result))}\n\n`);
      },
      async (calls) => {
        const controller = new AbortController();

        const neverValues = await collectStream<string>(
          execStream(BASE, ["Graph", "ticks"], args, {
            codec: "web",
            getSupport: "never",
            init: {
              headers: { Authorization: "Bearer never", "X-Trace": "never" },
              signal: controller.signal,
            },
          }),
        );
        assertEquals(neverValues, ["never-post"]);
        let call = calls[0];
        assertEquals(call.method, "POST");
        assertEquals(call.url, `${BASE}/Graph.ticks`);
        assertEquals(call.body, JSON.stringify(encodedArgs));
        assertEquals(call.headers.get("content-type"), "application/json");
        assertEquals(call.headers.get("accept"), "text/event-stream");
        assertEquals(call.headers.get("authorization"), "Bearer never");
        assertEquals(call.headers.get("x-trace"), "never");
        assertEquals(call.init?.signal, controller.signal);

        const emptyValues = await collectStream<string>(
          execStream(BASE, ["Graph", "ticks"], [], {
            codec: "web",
            getSupport: "emptyOnly",
            init: {
              headers: { Authorization: "Bearer empty" },
              signal: controller.signal,
            },
          }),
        );
        assertEquals(emptyValues, ["empty-get"]);
        call = calls[1];
        assertEquals(call.method, "GET");
        assertEquals(call.url, `${BASE}/Graph.ticks`);
        assertEquals(new URL(call.url).search, "");
        assertEquals(call.body, undefined);
        assertEquals(call.headers.get("content-type"), "application/json");
        assertEquals(call.headers.get("accept"), "text/event-stream");
        assertEquals(call.headers.get("authorization"), "Bearer empty");
        assertEquals(call.init?.signal, controller.signal);

        const postValues = await collectStream<string>(
          execStream(BASE, ["Graph", "ticks"], args, {
            codec: "web",
            getSupport: "emptyOnly",
          }),
        );
        assertEquals(postValues, ["empty-post"]);
        call = calls[2];
        assertEquals(call.method, "POST");
        assertEquals(call.url, `${BASE}/Graph.ticks`);
        assertEquals(call.body, JSON.stringify(encodedArgs));
        assertEquals(call.headers.get("content-type"), "application/json");
        assertEquals(call.headers.get("accept"), "text/event-stream");
        assertEquals(calls.length, 3);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("execStream urlEncoded zero-argument read uses bare GET", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(`event: message\ndata: ${JSON.stringify(webCodecEncode("ok"))}\n\n`);
      },
      async (calls) => {
        const values = await collectStream<string>(
          execStream(BASE, ["Graph", "ticks"], [], {
            codec: "web",
            getSupport: "urlEncoded",
          }),
        );
        assertEquals(values, ["ok"]);
        assertEquals(calls.length, 1);
        const call = calls[0];
        assertEquals(call.method, "GET");
        assertEquals(call.url, `${BASE}/Graph.ticks`);
        assertEquals(new URL(call.url).search, "");
        assertEquals(call.body, undefined);
        assertEquals(call.headers.get("accept"), "text/event-stream");
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("execStream default getSupport emptyOnly GETs zero-arg reads, POSTs non-empty args and honors explicit never", async () => {
    const args = ["Ada", 10];
    const raw = `event: message\ndata: {"data":"ok"}\n\n`;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(raw);
      },
      async (calls) => {
        assertEquals(await collectStream<string>(execStream(BASE, ["Graph", "ticks"], [])), ["ok"]);
        let call = calls[0];
        assertEquals(call.method, "GET");
        assertEquals(call.url, `${BASE}/Graph.ticks`);
        assertEquals(new URL(call.url).search, "");
        assertEquals(call.body, undefined);
        assertEquals(call.headers.get("accept"), "text/event-stream");

        assertEquals(await collectStream<string>(execStream(BASE, ["Graph", "ticks"], args)), [
          "ok",
        ]);
        call = calls[1];
        assertEquals(call.method, "POST");
        assertEquals(call.url, `${BASE}/Graph.ticks`);
        assertEquals(call.body, jsonArgsBody(args));
        assertEquals(call.headers.get("content-type"), "application/json");
        assertEquals(call.headers.get("accept"), "text/event-stream");

        assertEquals(
          await collectStream<string>(
            execStream(BASE, ["Graph", "ticks"], [], { getSupport: "never" }),
          ),
          ["ok"],
        );
        call = calls[2];
        assertEquals(call.method, "POST");
        assertEquals(call.url, `${BASE}/Graph.ticks`);
        assertEquals(call.body, jsonArgsBody([]));
        assertEquals(call.headers.get("content-type"), "application/json");
        assertEquals(call.headers.get("accept"), "text/event-stream");
        assertEquals(calls.length, 3);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("execStream urlEncoded uses AQF GET for plain JSON and web codec with header overrides", async () => {
    const plainArgs = ["Ada", 10];
    const webArgs = [new Date("2024-01-15T00:00:00.000Z"), 12345678901234567890n];
    const webResult = {
      at: new Date("2024-02-20T12:00:00.000Z"),
      count: 7n,
    };
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        if (req.url.startsWith(`${BASE}/Graph.plain?`)) {
          return sseResponse(`event: message\ndata: {"data":1}\n\ndata: {"data":{"ok":true}}\n\n`);
        }
        if (req.url.startsWith(`${BASE}/Graph.web?`)) {
          return sseResponse(
            `event: message\ndata: ${JSON.stringify(webCodecEncode(webResult))}\n\n`,
          );
        }
        throw new Error(`unexpected request ${req.url}`);
      },
      async (calls) => {
        const plainValues = await collectStream<unknown>(
          execStream(BASE, ["Graph", "plain"], plainArgs, {
            getSupport: "urlEncoded",
            init: {
              headers: {
                Accept: "application/vnd.tgp.stream+json",
                "X-Trace": "plain",
              },
            },
          }),
        );
        assertEquals(plainValues, [1, { ok: true }]);
        let call = calls[0];
        assertEquals(call.method, "GET");
        assertEquals(call.url, `${BASE}/Graph.plain?${getQuery(plainArgs)}`);
        assertEquals(call.body, undefined);
        assertEquals(call.headers.get("content-type"), "application/json");
        assertEquals(call.headers.get("accept"), "application/vnd.tgp.stream+json");
        assertEquals(call.headers.get("x-trace"), "plain");

        const webValues = await collectStream<any>(
          execStream(BASE, ["Graph", "web"], webArgs, {
            codec: "web",
            getSupport: "urlEncoded",
            init: { headers: { Authorization: "Bearer web" } },
          }),
        );
        assertEquals(webValues[0].at instanceof Date, true);
        assertEquals(webValues[0].at.toISOString(), webResult.at.toISOString());
        assertEquals(webValues[0].count, webResult.count);
        call = calls[1];
        assertEquals(call.method, "GET");
        assertEquals(call.url, `${BASE}/Graph.web?${webArgsQuery(webArgs)}`);
        assertEquals(call.body, undefined);
        assertEquals(call.headers.get("content-type"), "application/json");
        assertEquals(call.headers.get("accept"), "text/event-stream");
        assertEquals(call.headers.get("authorization"), "Bearer web");
        assertEquals(calls.length, 2);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("execStream urlEncoded falls back to POST without re-encoding for long URLs and non-strict JSON", async () => {
    const longArgs = ["a".repeat(3000), "b", "c"];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(
          `event: message\ndata: ${JSON.stringify(webCodecEncode("fallback"))}\n\n`,
        );
      },
      async (calls) => {
        const values = await collectStream<string>(
          execStream(BASE, ["Graph", "ticks"], longArgs, {
            codec: "web",
            getSupport: "urlEncoded",
          }),
        );
        assertEquals(values, ["fallback"]);
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
        const call = calls[0];
        assertEquals(call.method, "POST");
        assertEquals(call.url, `${BASE}/Graph.ticks`);
        assertEquals(call.body, JSON.stringify(webCodecEncodeArgs(longArgs)));
        assertEquals(call.headers.get("content-type"), "application/json");
        assertEquals(call.headers.get("accept"), "text/event-stream");
      },
    );

    for (const [args, expectedBody] of [
      [[-0], '{"args":[0]}'],
      [[Number.NaN], '{"args":[null]}'],
      [[undefined], '{"args":[null]}'],
      [[{ a: 1, b: undefined }], '{"args":[{"a":1}]}'],
    ] as [unknown[], string][]) {
      await withMockFetch(
        (input, init) => {
          const req = record(input, init);
          if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
          return sseResponse(`event: message\ndata: {"data":"fallback-ok"}\n\n`);
        },
        async (calls) => {
          const values = await collectStream<string>(
            execStream(BASE, ["Graph", "ticks"], args, { getSupport: "urlEncoded" }),
          );
          assertEquals(values, ["fallback-ok"]);
          assertEquals(calls.length, 1);
          assertNoDiscoveryCalls(calls);
          const call = calls[0];
          assertEquals(call.method, "POST");
          assertEquals(call.url, `${BASE}/Graph.ticks`);
          assertEquals(call.body, expectedBody);
          assertEquals(call.headers.get("content-type"), "application/json");
          assertEquals(call.headers.get("accept"), "text/event-stream");
        },
      );
    }
  });

  test("execStream GET surfaces non-2xx transport errors and SSE error events", async () => {
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return jsonResponse({ message: "forbidden stream", code: "E_FORBIDDEN" }, 403, "Forbidden");
      },
      async (calls) => {
        const error = await assertRejects<TransportError>(
          () =>
            collectStream(
              execStream(BASE, ["Graph", "ticks"], [], {
                codec: "web",
                getSupport: "emptyOnly",
              }),
            ),
          TransportError,
        );
        assertEquals(error.status, 403);
        assertEquals(error.statusText, "Forbidden");
        assertEquals(error.message, "forbidden stream");
        assertEquals(error.code, "E_FORBIDDEN");
        assertEquals(error.body, { message: "forbidden stream", code: "E_FORBIDDEN" });
        assertEquals(error.response instanceof Response, true);
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
        assertEquals(calls[0].method, "GET");
        assertEquals(calls[0].url, `${BASE}/Graph.ticks`);
        assertEquals(calls[0].headers.get("accept"), "text/event-stream");
        assertEquals(calls[0].headers.get("content-type"), "application/json");
      },
    );

    const args = [1, "x"];
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        return sseResponse(`event: error\ndata: {"message":"get boom","code":"E_GET_STREAM"}\n\n`);
      },
      async (calls) => {
        const error = await assertRejects<TransportError>(
          () =>
            collectStream(execStream(BASE, ["Graph", "ticks"], args, { getSupport: "urlEncoded" })),
          TransportError,
        );
        assertEquals(error.status, undefined);
        assertEquals(error.message, "get boom");
        assertEquals(error.code, "E_GET_STREAM");
        assertEquals(error.body, { message: "get boom", code: "E_GET_STREAM" });
        assertEquals(calls.length, 1);
        assertNoDiscoveryCalls(calls);
        assertEquals(calls[0].method, "GET");
        assertEquals(calls[0].url, `${BASE}/Graph.ticks?${getQuery(args)}`);
        assertEquals(calls[0].body, undefined);
        assertEquals(calls[0].headers.get("accept"), "text/event-stream");
      },
    );
  });

  test("execStream accepts explicit codec json and overrides with web per call", async () => {
    const args = ["Ada", { nested: true }];
    const dateValue = new Date("2024-01-15T00:00:00.000Z");
    let requestIndex = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        requestIndex += 1;
        if (requestIndex === 1) return sseResponse(`event: message\ndata: {"data":"json-get"}\n\n`);
        if (requestIndex === 2)
          return sseResponse(`event: message\ndata: {"data":"json-post"}\n\n`);
        if (requestIndex === 3) {
          return sseResponse(
            `event: message\ndata: ${JSON.stringify(webCodecEncode(dateValue))}\n\n`,
          );
        }
        return sseResponse(`event: message\ndata: {"data":"json-get-again"}\n\n`);
      },
      async (calls) => {
        assertEquals(
          await collectStream<string>(
            execStream(BASE, ["Graph", "ticks"], args, {
              codec: "json",
              getSupport: "urlEncoded",
            }),
          ),
          ["json-get"],
        );
        assertEquals(calls[0].method, "GET");
        assertEquals(calls[0].url, `${BASE}/Graph.ticks?${getQuery(args)}`);
        assertEquals(calls[0].body, undefined);
        assertEquals(calls[0].headers.get("content-type"), "application/json");
        assertEquals(calls[0].headers.get("accept"), "text/event-stream");

        assertEquals(
          await collectStream<string>(
            execStream(BASE, ["Graph", "ticks"], args, { codec: "json" }),
          ),
          ["json-post"],
        );
        assertEquals(calls[1].method, "POST");
        assertEquals(calls[1].url, `${BASE}/Graph.ticks`);
        assertEquals(calls[1].body, jsonArgsBody(args));
        assertEquals(calls[1].headers.get("accept"), "text/event-stream");

        const webValues = await collectStream<Date>(
          execStream(BASE, ["Graph", "ticks"], args, {
            codec: "web",
            getSupport: "urlEncoded",
          }),
        );
        assertEquals(webValues.length, 1);
        assertEquals(webValues[0] instanceof Date, true);
        assertEquals(webValues[0].toISOString(), dateValue.toISOString());
        assertEquals(calls[2].method, "GET");
        assertEquals(calls[2].url, `${BASE}/Graph.ticks?${webArgsQuery(args)}`);
        assertEquals(calls[2].body, undefined);
        assertEquals(calls[2].headers.get("accept"), "text/event-stream");

        assertEquals(
          await collectStream<string>(
            execStream(BASE, ["Graph", "ticks"], args, {
              codec: "json",
              getSupport: "urlEncoded",
            }),
          ),
          ["json-get-again"],
        );
        assertEquals(calls[3].method, "GET");
        assertEquals(calls[3].url, `${BASE}/Graph.ticks?${getQuery(args)}`);
        assertEquals(calls[3].body, undefined);
        assertEquals(calls.length, 4);
        assertNoDiscoveryCalls(calls);
      },
    );
  });

  test("execStream applies per-call web codec limits and Temporal options", async () => {
    const dateValue = Temporal.PlainDate.from("2024-01-15");
    const deepResult = { a: { b: { c: "ok" } } };
    let requestIndex = 0;
    await withMockFetch(
      (input, init) => {
        const req = record(input, init);
        if (isDiscoveryUrl(req.url)) throw new Error("unexpected discovery request");
        requestIndex += 1;
        const value = requestIndex === 1 ? dateValue : deepResult;
        return sseResponse(`event: message\ndata: ${JSON.stringify(webCodecEncode(value))}\n\n`);
      },
      async (calls) => {
        await withoutGlobalTemporal(async () => {
          const decoded = await collectStream<Temporal.PlainDate>(
            execStream(BASE, ["Graph", "ticks"], ["x"], {
              codec: "web",
              temporal: Temporal as any,
            }),
          );
          assertEquals(decoded.length, 1);
          assertEquals(decoded[0] instanceof Temporal.PlainDate, true);
          assertEquals(decoded[0].toString(), "2024-01-15");

          const depthError = await assertRejects(() =>
            collectStream(
              execStream(BASE, ["Graph", "ticks"], ["x"], {
                codec: "web",
                maxDepth: 2,
              }),
            ),
          );
          assertEquals(CodecErreur.get(depthError)?.code, "MaxDepthExceeded");
        });
        assertNoDiscoveryCalls(calls);
      },
    );
  });
});
