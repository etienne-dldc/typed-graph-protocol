import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, test } from "vite-plus/test";
import pkg from "../package.json";
import * as root from "typed-graph-protocol";
import type {
  ApiBuiltinType,
  ApiRefType,
  ApiType,
  ApiTypeDeclaration,
  TGPCodecName,
  TGPDiscoveryOptions as RootTGPDiscoveryOptions,
  TGPExecOptions as RootTGPExecOptions,
  TGPGetMode,
  TQuery as RootTQuery,
  TQueryDef as RootTQueryDef,
  TQueryOf as RootTQueryOf,
  TQueryRequest as RootTQueryRequest,
  TTypesBase as RootTTypesBase,
  TVariables as RootTVariables,
  TWebEnvelope as RootTWebEnvelope,
  TWebMeta as RootTWebMeta,
  TWebMetaNode as RootTWebMetaNode,
  TWebMetaValues as RootTWebMetaValues,
  TWebArgsEnvelope as RootTWebArgsEnvelope,
} from "typed-graph-protocol";
import * as webCodecSubpath from "typed-graph-protocol/codec/web";
import {
  webCodecDecode,
  webCodecEncode,
  CodecErreur,
  type TWebArgsEnvelope,
  type TWebEnvelope,
  type TWebMeta,
  type TWebMetaNode,
  type TWebMetaValues,
} from "typed-graph-protocol/codec/web";
import * as discoverySubpath from "typed-graph-protocol/discovery";
import type {
  TGPCodecName as DiscoveryCodecName,
  TGPGetMode as DiscoveryGetMode,
} from "typed-graph-protocol/discovery";
import * as clientSubpath from "typed-graph-protocol/client";
import * as schemaSubpath from "typed-graph-protocol/schema";
import { serializeApiTree } from "typed-graph-protocol/schema";
import {
  ARGS,
  PATH,
  RESULT,
  execMutation,
  execMutationEncoded,
  execQuery,
  execQueryEncoded,
  execStream,
  execStreamEncoded,
  fetchDiscovery,
  getDiscovery,
  parseDiscovery,
  query,
  queryToObject,
  TransportError,
  type TGPDiscoveryOptions,
  type TGPExecOptions,
  type TQuery,
  type TQueryDef,
  type TQueryOf,
  type TQueryRequest,
  type TTypesBase,
  type TVariables,
} from "typed-graph-protocol/client";
import {
  DEFAULT_MAX_URL_LENGTH,
  JSONURL_LIMITS,
  parseJsonURL,
  stringifyJsonURL,
  tryBuildGetUrl,
} from "typed-graph-protocol/url";
import fixture from "./fixtures/discovery-v1.json";
import baseFixture from "./fixtures/discovery-v1-base.json";
import { assertEquals, assertStringIncludes } from "./utils/assert.ts";

function collectTsFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(path));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(path);
    }
  }
  return files;
}

describe("package hygiene", () => {
  test("package.json is ESM-only, unscoped, MIT and has zero runtime dependencies", () => {
    assertEquals(pkg.name, "typed-graph-protocol");
    assertEquals(pkg.type, "module");
    assertEquals(pkg.license, "MIT");
    assertEquals("dependencies" in pkg, false);
    assertEquals(pkg.files.includes("dist"), true);
    assertEquals(pkg.files.includes("LICENSE"), true);
    assertEquals(pkg.files.includes("THIRD_PARTY_NOTICES.md"), true);
    assertEquals(pkg.scripts.test, "vp test run");
    assertEquals(pkg.scripts.check, "vp check");
    assertEquals(pkg.scripts.pack, "vp pack");
    assertStringIncludes(pkg.scripts["release:check"], "vp check");
    assertStringIncludes(pkg.scripts["release:check"], "vp test run");
    assertStringIncludes(pkg.scripts["release:check"], "vp pack");
    for (const dep of Object.keys(pkg.devDependencies)) {
      assertEquals(dep.startsWith("@dldc/"), false, `unexpected @dldc dev dependency ${dep}`);
    }
  });

  test("package exports expose root and all required subpaths", () => {
    const exportKeys = Object.keys(pkg.exports).sort();
    assertEquals(exportKeys, [".", "./client", "./codec/web", "./discovery", "./schema", "./url"]);
    const expected: Record<string, [string, string]> = {
      ".": ["./dist/index.d.mts", "./dist/index.mjs"],
      "./discovery": ["./dist/discovery.d.mts", "./dist/discovery.mjs"],
      "./client": ["./dist/client.d.mts", "./dist/client.mjs"],
      "./codec/web": ["./dist/codec/web.d.mts", "./dist/codec/web.mjs"],
      "./schema": ["./dist/schema.d.mts", "./dist/schema.mjs"],
      "./url": ["./dist/url.d.mts", "./dist/url.mjs"],
    };
    assertEquals("./codec/json" in pkg.exports, false);
    for (const [subpath, [types, defaultPath]] of Object.entries(expected)) {
      const entry = pkg.exports[subpath as keyof typeof pkg.exports];
      assertEquals(entry.types, types);
      assertEquals(entry.default, defaultPath);
    }
  });

  test("root re-export exposes the full public API without marker builtins", () => {
    assertEquals(root.TGP_PROTOCOL_VERSION, 1);
    assertEquals(typeof root.webCodecEncode, "function");
    assertEquals(typeof root.webCodecDecode, "function");
    assertEquals(root.webCodecEncode, webCodecEncode);
    assertEquals(root.webCodecDecode, webCodecDecode);
    assertEquals((root as Record<string, unknown>).webCodec, undefined);
    assertEquals((root as Record<string, unknown>).jsonCodec, undefined);
    assertEquals((root as Record<string, unknown>).createWebCodec, undefined);
    assertEquals((webCodecSubpath as Record<string, unknown>).webCodec, undefined);
    assertEquals((webCodecSubpath as Record<string, unknown>).createWebCodec, undefined);
    assertEquals((webCodecSubpath as Record<string, unknown>).jsonCodec, undefined);
    assertEquals(typeof webCodecSubpath.createCodecError, "function");
    assertEquals(webCodecSubpath.TEMPORAL_TYPE_NAMES.length, 8);
    assertEquals(root.CodecErreur, CodecErreur);
    assertEquals(root.TransportError, TransportError);
    assertEquals(root.parseDiscovery, parseDiscovery);
    assertEquals(root.fetchDiscovery, fetchDiscovery);
    assertEquals(root.getDiscovery, getDiscovery);
    assertEquals(root.execQuery, execQuery);
    assertEquals(root.execMutation, execMutation);
    assertEquals(root.execStream, execStream);
    assertEquals(root.execQueryEncoded, execQueryEncoded);
    assertEquals(root.execMutationEncoded, execMutationEncoded);
    assertEquals(root.execStreamEncoded, execStreamEncoded);
    assertEquals((root as Record<string, unknown>).serializeApiTree, undefined);
    assertEquals(typeof schemaSubpath.serializeApiTree, "function");
    assertEquals(schemaSubpath.serializeApiTree, serializeApiTree);
    assertEquals(root.query, query);
    assertEquals(root.queryToObject, queryToObject);
    assertEquals(root.PATH, PATH);
    assertEquals(root.ARGS, ARGS);
    assertEquals(root.RESULT, RESULT);
    assertEquals(clientSubpath.parseDiscovery, parseDiscovery);
    assertEquals(clientSubpath.fetchDiscovery, fetchDiscovery);
    assertEquals(clientSubpath.getDiscovery, getDiscovery);
    assertEquals(clientSubpath.execQuery, execQuery);
    assertEquals(clientSubpath.execMutation, execMutation);
    assertEquals(clientSubpath.execStream, execStream);
    assertEquals(clientSubpath.execQueryEncoded, execQueryEncoded);
    assertEquals(clientSubpath.execMutationEncoded, execMutationEncoded);
    assertEquals(clientSubpath.execStreamEncoded, execStreamEncoded);
    assertEquals(clientSubpath.query, query);
    assertEquals(clientSubpath.queryToObject, queryToObject);
    assertEquals(clientSubpath.PATH, PATH);
    assertEquals(clientSubpath.ARGS, ARGS);
    assertEquals(clientSubpath.RESULT, RESULT);
    assertEquals((discoverySubpath as Record<string, unknown>).parseDiscovery, undefined);
    assertEquals((discoverySubpath as Record<string, unknown>).fetchDiscovery, undefined);
    assertEquals((discoverySubpath as Record<string, unknown>).serializeApiTree, undefined);
    assertEquals((clientSubpath as Record<string, unknown>).serializeApiTree, undefined);
    for (const removed of ["createTGPClient", "TGPClient", "TGPClientOptions"]) {
      assertEquals(
        (root as Record<string, unknown>)[removed],
        undefined,
        `unexpected removed root client export ${removed}`,
      );
      assertEquals(
        (clientSubpath as Record<string, unknown>)[removed],
        undefined,
        `unexpected removed client subpath export ${removed}`,
      );
    }
    const discoveryOptions: TGPDiscoveryOptions = { init: { method: "GET" } };
    const rootDiscoveryOptions: RootTGPDiscoveryOptions = discoveryOptions;
    const clientDiscoveryOptions: TGPDiscoveryOptions = rootDiscoveryOptions;
    const execOptions: TGPExecOptions = {
      codec: "web",
      getSupport: "urlEncoded",
      maxDepth: 4,
      maxNodes: 10,
      init: { headers: { Authorization: "Bearer test" } },
    };
    const rootExecOptions: RootTGPExecOptions = execOptions;
    const clientExecOptions: TGPExecOptions = rootExecOptions;
    const jsonExecOptions: RootTGPExecOptions = { codec: "json", getSupport: "never" };
    const clientJsonExecOptions: TGPExecOptions = jsonExecOptions;
    assertEquals(clientDiscoveryOptions.init?.method, "GET");
    assertEquals(clientExecOptions.codec, "web");
    assertEquals(clientExecOptions.getSupport, "urlEncoded");
    assertEquals(clientJsonExecOptions.codec, "json");
    assertEquals(clientJsonExecOptions.getSupport, "never");
    const rootMetaNode: RootTWebMetaNode = "date";
    const metaNode: TWebMetaNode = rootMetaNode;
    const nestedNode: TWebMetaNode = "bigint";
    const rootMetaValues: RootTWebMetaValues = { a: metaNode, b: nestedNode };
    const metaValues: TWebMetaValues = rootMetaValues;
    const rootEnvelope: RootTWebEnvelope = { data: null, meta: metaValues };
    const envelope: TWebEnvelope = rootEnvelope;
    const roundTripEnvelope: RootTWebEnvelope = envelope;
    assertEquals(roundTripEnvelope.meta, metaValues);
    const rootTagMeta: RootTWebMeta = "date";
    const directMeta: TWebMeta = rootTagMeta;
    const rootTagEnvelope: RootTWebEnvelope = { data: "2024-01-15", meta: directMeta };
    const tagEnvelope: TWebEnvelope = rootTagEnvelope;
    assertEquals(tagEnvelope.meta, "date");
    const rootArgsEnvelope: RootTWebArgsEnvelope = {
      args: [1],
      meta: metaValues,
    };
    const argsEnvelope: TWebArgsEnvelope = rootArgsEnvelope;
    assertEquals(argsEnvelope.args, [1]);
    const taggedArgsEnvelope: TWebArgsEnvelope = { args: ["2024-01-15"], meta: "date" };
    assertEquals(taggedArgsEnvelope.meta, "date");
    assertEquals(typeof root.webCodecEncodeArgs, "function");
    assertEquals(typeof root.webCodecDecodeArgs, "function");
    assertEquals(root.webCodecEncodeArgs, webCodecSubpath.webCodecEncodeArgs);
    assertEquals(root.webCodecDecodeArgs, webCodecSubpath.webCodecDecodeArgs);
    const refWithoutParams: ApiRefType = { kind: "ref", name: "Node" };
    const refWithParams: ApiRefType = {
      kind: "ref",
      name: "Node",
      params: [{ kind: "primitive", type: "string" }],
    };
    const builtinWithoutParams: ApiBuiltinType = { kind: "builtin", name: "Array" };
    const builtinWithParams: ApiBuiltinType = {
      kind: "builtin",
      name: "Array",
      params: [{ kind: "primitive", type: "number" }],
    };
    const apiTypes: ApiType[] = [
      refWithoutParams,
      refWithParams,
      builtinWithoutParams,
      builtinWithParams,
    ];
    assertEquals(refWithoutParams.params, undefined);
    assertEquals(refWithParams.params?.length, 1);
    assertEquals(builtinWithoutParams.params, undefined);
    assertEquals(builtinWithParams.params?.length, 1);
    assertEquals(
      apiTypes.map((type) => type.kind),
      ["ref", "ref", "builtin", "builtin"],
    );
    const declarationWithoutParameters: ApiTypeDeclaration = {
      name: "Node",
      kind: "interface",
    };
    const declarationWithParameters: ApiTypeDeclaration = {
      name: "Box",
      kind: "alias",
      parameters: ["T"],
      type: { kind: "ref", name: "T" },
    };
    assertEquals(declarationWithoutParameters.parameters, undefined);
    assertEquals(declarationWithParameters.parameters, ["T"]);
    assertEquals(root.stringifyJsonURL, stringifyJsonURL);
    assertEquals(root.parseJsonURL, parseJsonURL);
    assertEquals(root.tryBuildGetUrl, tryBuildGetUrl);
    assertEquals(typeof root.stringifyGetQuery, "function");
    assertEquals(typeof root.parseGetQuery, "function");
    assertEquals(root.DEFAULT_MAX_URL_LENGTH, DEFAULT_MAX_URL_LENGTH);
    assertEquals(root.JSONURL_LIMITS, JSONURL_LIMITS);
    assertEquals(typeof root.buildEndpointUrl, "function");
    assertEquals((root as Record<string, unknown>).jsonDeepEqual, undefined);
    assertEquals(typeof root.encodePath, "function");
    assertEquals(typeof root.decodePath, "function");
    assertEquals((root as Record<string, unknown>).QueryResult, undefined);
    assertEquals((root as Record<string, unknown>).MutationResult, undefined);
    assertEquals((root as Record<string, unknown>).StreamResult, undefined);
    assertEquals((root as Record<string, unknown>).webBuiltins, undefined);
    const modeFromRoot: TGPGetMode = "emptyOnly";
    const modeFromDiscovery: DiscoveryGetMode = modeFromRoot;
    assertEquals(modeFromDiscovery, "emptyOnly");
    const jsonCodecFromRoot: TGPCodecName = "json";
    const webCodecFromRoot: TGPCodecName = "web";
    const jsonCodecFromDiscovery: DiscoveryCodecName = jsonCodecFromRoot;
    const webCodecFromDiscovery: DiscoveryCodecName = webCodecFromRoot;
    assertEquals(jsonCodecFromDiscovery, "json");
    assertEquals(webCodecFromDiscovery, "web");

    interface QuerySchema {
      Graph: {
        todos: (limit?: number) => string[];
      };
    }
    const typesBase: TTypesBase = {};
    const rootTypesBase: RootTTypesBase = typesBase;
    const queryBuilder: TQueryOf<QuerySchema> = query<QuerySchema>();
    const rootQueryBuilder: RootTQueryOf<QuerySchema> = query<QuerySchema>();
    const queryObject: TQuery<string[]> = queryBuilder.Graph.todos(10);
    const rootQueryObject: RootTQuery<string[]> = rootQueryBuilder.Graph.todos(10);
    const queryDef: TQueryDef = queryObject[PATH];
    const rootQueryDef: RootTQueryDef = queryDef;
    const variables: TVariables = queryObject[ARGS];
    const rootVariables: RootTVariables = variables;
    const request: TQueryRequest = queryToObject(queryObject);
    const rootRequest: RootTQueryRequest = queryToObject(rootQueryObject);
    assertEquals(rootTypesBase, {});
    assertEquals(rootQueryDef, ["Graph", "todos"]);
    assertEquals(rootVariables, [10]);
    assertEquals(queryDef, ["Graph", "todos"]);
    assertEquals(variables, [10]);
    assertEquals(request, { path: ["Graph", "todos"], args: [10] });
    assertEquals(rootRequest, request);

    const legacyStandardNames = [
      "createStandardClient",
      "StandardClient",
      "StandardClientOptions",
      "TStandardClient",
      "TStandardClientOptions",
      "TStandardDiscovery",
      "TStandardCodecName",
      "STANDARD_PROTOCOL_VERSION",
    ];
    for (const name of legacyStandardNames) {
      assertEquals(
        (root as Record<string, unknown>)[name],
        undefined,
        `unexpected legacy root export ${name}`,
      );
      assertEquals(
        (clientSubpath as Record<string, unknown>)[name],
        undefined,
        `unexpected legacy client export ${name}`,
      );
    }
  });

  test("runtime source uses TGP naming without Standard-prefixed identifiers", () => {
    const files = collectTsFiles(resolve("src"));
    const forbidden =
      /\b(?:StandardClient\w*|TStandard\w*|STANDARD_PROTOCOL_VERSION|createStandard\w*|createStandardTags)\b/;
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      if (forbidden.test(source)) {
        offenders.push(file);
      }
    }
    assertEquals(offenders, []);
  });

  test("runtime source has no external or node:* imports", () => {
    const files = collectTsFiles(resolve("src"));
    assertEquals(files.length > 0, true);
    const importPattern = /(?:from\s+|import\s*\(\s*)["']([^"']+)["']/g;
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(importPattern)) {
        const specifier = match[1];
        if (!specifier.startsWith(".")) {
          offenders.push(`${file}: ${specifier}`);
        }
      }
      if (/(?:from\s+|import\s*\(\s*)["']node:/.test(source) || /require\(["']node:/.test(source)) {
        offenders.push(`${file}: node:* import`);
      }
      for (const forbidden of ["@dldc/", "valibot", "typed-graph-protocol"]) {
        if (forbidden === "typed-graph-protocol") {
          if (/(?:from\s+|import\s*\(\s*)["']typed-graph-protocol/.test(source)) {
            offenders.push(`${file}: self package runtime import`);
          }
        } else if (source.includes(`"${forbidden}`) || source.includes(`'${forbidden}`)) {
          offenders.push(`${file}: ${forbidden}`);
        }
      }
    }
    assertEquals(offenders, []);
  });

  test("runtime source uses folder modules and removes json codec, urlEncoding and legacy paths", () => {
    const files = collectTsFiles(resolve("src"));
    const forbidden =
      /\b(?:webCodec|TWebCodec|jsonCodec|TJsonCodec|createWebCodec|urlEncoding|internal\/web-codec|codec\/json)\b/;
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      if (forbidden.test(source)) {
        offenders.push(file);
      }
    }
    assertEquals(offenders, []);
    assertEquals(existsSync(resolve("src/codec/json.ts")), false);
    assertEquals(existsSync(resolve("src/internal/web-codec.ts")), false);
    assertEquals(existsSync(resolve("src/codec/web.ts")), false);
    assertEquals(existsSync(resolve("src/codec/web/runtime.ts")), false);
    assertEquals(existsSync(resolve("src/client.ts")), false);
    assertEquals(existsSync(resolve("src/client/create-client.ts")), false);
    assertEquals(existsSync(resolve("src/client/discovery-state.ts")), false);
    assertEquals(existsSync(resolve("src/client/refetch.ts")), false);
    assertEquals(existsSync(resolve("src/url.ts")), false);
    for (const entry of [
      "src/codec/web/index.ts",
      "src/codec/web/types.ts",
      "src/codec/web/tags.ts",
      "src/codec/web/encode.ts",
      "src/codec/web/decode.ts",
      "src/codec/web/options.ts",
      "src/codec/web/errors.ts",
      "src/codec/web/helpers.ts",
      "src/codec/web/metadata.ts",
      "src/client/index.ts",
      "src/client/types.ts",
      "src/client/discovery.ts",
      "src/client/codec.ts",
      "src/client/operations.ts",
      "src/client/transport.ts",
      "src/client/query.ts",
      "src/schema.ts",
      "src/url/index.ts",
      "src/url/parse.ts",
      "src/url/stringify.ts",
      "src/url/get-url.ts",
      "src/url/path.ts",
      "src/url/limits.ts",
      "src/url/types.ts",
    ]) {
      assertEquals(existsSync(resolve(entry)), true, `missing refactored module ${entry}`);
    }
    const webSource = readFileSync(resolve("src/codec/web/index.ts"), "utf8");
    assertStringIncludes(webSource, "export function webCodecEncode");
    assertStringIncludes(webSource, "export function webCodecDecode");
    assertEquals(webSource.includes("export function createWebCodec"), false);
    assertEquals(
      /\bexport\s+(?:const|function|interface|type)\s+webCodec\b/.test(webSource),
      false,
    );
    assertEquals(/\bexport\s+(?:interface|type)\s+TWebCodec\b/.test(webSource), false);
    const clientSource = readFileSync(resolve("src/client/index.ts"), "utf8");
    for (const exported of [
      "getDiscovery",
      "execQuery",
      "execMutation",
      "execStream",
      "execQueryEncoded",
      "execMutationEncoded",
      "execStreamEncoded",
      "query",
      "queryToObject",
      "PATH",
      "ARGS",
      "RESULT",
      "TQuery",
      "TQueryOf",
      "TQueryRequest",
      "TQueryDef",
      "TVariables",
      "TTypesBase",
      "TGPDiscoveryOptions",
      "TGPExecOptions",
    ]) {
      assertStringIncludes(clientSource, exported);
    }
    const rootSource = readFileSync(resolve("src/index.ts"), "utf8");
    assertEquals(rootSource.includes("serializeApiTree"), false);
    const schemaSource = readFileSync(resolve("src/schema.ts"), "utf8");
    assertStringIncludes(schemaSource, "serializeApiTree");
    const discoverySource = readFileSync(resolve("src/discovery.ts"), "utf8");
    assertEquals(discoverySource.includes("serializeApiTree"), false);
    for (const file of collectTsFiles(resolve("src/client"))) {
      const source = readFileSync(file, "utf8");
      assertEquals(
        /\b(?:createTGPClient|TGPClient|TGPClientOptions)\b/.test(source),
        false,
        `unexpected removed client symbol in ${file}`,
      );
    }
    const urlSource = readFileSync(resolve("src/url/index.ts"), "utf8");
    assertStringIncludes(urlSource, "stringifyJsonURL");
    assertStringIncludes(urlSource, "parseJsonURL");
    assertStringIncludes(urlSource, "tryBuildGetUrl");
  });

  test("runtime source contains no marker types or marker builtins", () => {
    const files = collectTsFiles(resolve("src"));
    const forbidden = /\b(?:QueryResult|MutationResult|StreamResult)\b/;
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      if (forbidden.test(source)) {
        offenders.push(file);
      }
    }
    assertEquals(offenders, []);
  });

  test("JSON discovery fixture uses endpoint type query with plain ApiType returns", () => {
    const raw = readFileSync(resolve("tests/fixtures/discovery-v1.json"), "utf8");
    assertStringIncludes(raw, '"type": "query"');
    assertStringIncludes(raw, '"getSupport": "urlEncoded"');
    assertEquals(raw.includes('"get"'), false);
    assertEquals(raw.includes('"path"'), false);
    assertEquals(raw.includes("QueryResult"), false);
    assertEquals(raw.includes("MutationResult"), false);
    assertEquals(raw.includes("StreamResult"), false);
    const discovery = parseDiscovery(fixture);
    assertEquals(discovery.codec, "web");
    assertEquals(discovery.getSupport, "urlEncoded");
    const endpoint = discovery.api.entries[0].children[0];
    assertEquals(endpoint.kind, "endpoint");
    if (endpoint.kind === "endpoint") {
      assertEquals(endpoint.type, "query");
      assertEquals(endpoint.returns, { kind: "primitive", type: "string" });
    }

    const rawBase = readFileSync(resolve("tests/fixtures/discovery-v1-base.json"), "utf8");
    assertStringIncludes(rawBase, '"type": "query"');
    assertEquals(rawBase.includes('"codec"'), false);
    assertEquals(rawBase.includes('"get"'), false);
    assertEquals(rawBase.includes('"getSupport"'), false);
    assertEquals(rawBase.includes('"path"'), false);
    assertEquals(rawBase.includes("QueryResult"), false);
    const baseDiscovery = parseDiscovery(baseFixture);
    assertEquals(baseDiscovery.codec, undefined);
    assertEquals(Object.hasOwn(baseDiscovery, "codec"), false);
    assertEquals(baseDiscovery.getSupport, undefined);
    assertEquals(Object.hasOwn(baseDiscovery, "getSupport"), false);
    const baseEndpoint = baseDiscovery.api.entries[0].children[0];
    assertEquals(baseEndpoint.kind, "endpoint");
    if (baseEndpoint.kind === "endpoint") {
      assertEquals(baseEndpoint.type, "query");
      assertEquals(baseEndpoint.returns, { kind: "primitive", type: "string" });
    }
  });

  test("LICENSE and third-party MIT attribution are present", () => {
    assertEquals(existsSync(resolve("LICENSE")), true);
    const license = readFileSync(resolve("LICENSE"), "utf8");
    assertStringIncludes(license, "MIT License");
    assertStringIncludes(license, "Copyright (c) 2026 Etienne Dldc");

    const notices = readFileSync(resolve("THIRD_PARTY_NOTICES.md"), "utf8");
    assertStringIncludes(notices, "JSONURL");
    assertStringIncludes(notices, "src/url/parse.ts");
    assertStringIncludes(notices, "src/url/stringify.ts");
    assertStringIncludes(notices, "src/codec/web/");
    assertStringIncludes(notices, "src/internal/codec-errors.ts");
    assertEquals(notices.includes("src/url.ts"), false);
    assertEquals(notices.includes("src/internal/web-codec.ts"), false);
    assertStringIncludes(notices, "Copyright (c) 2020 David MacCormack");
    assertStringIncludes(notices, "ZenJSON");
    assertStringIncludes(notices, "Copyright (c) 2023 Etienne Dldc");
    assertStringIncludes(notices, "Copyright (c) 2026 Etienne Dldc");
    assertStringIncludes(notices, "src/client/query.ts");
    assertStringIncludes(notices, "MIT License");

    const urlParseSource = readFileSync(resolve("src/url/parse.ts"), "utf8");
    assertStringIncludes(urlParseSource, "Copyright (c) 2020 David MacCormack");
    assertStringIncludes(urlParseSource, "MIT License");
    const urlStringifySource = readFileSync(resolve("src/url/stringify.ts"), "utf8");
    assertStringIncludes(urlStringifySource, "Copyright (c) 2020 David MacCormack");
    assertStringIncludes(urlStringifySource, "MIT License");
  });

  test("CI and OIDC publish workflows are configured without token auth", () => {
    const ci = readFileSync(resolve(".github/workflows/ci.yml"), "utf8");
    assertStringIncludes(ci, "pnpm check");
    assertStringIncludes(ci, "vp test run");
    assertStringIncludes(ci, "vp pack");

    const publish = readFileSync(resolve(".github/workflows/publish.yml"), "utf8");
    assertStringIncludes(publish, '"v*"');
    assertStringIncludes(publish, "id-token: write");
    assertStringIncludes(publish, "npm publish --access public");
    assertEquals(publish.includes("registry-url"), false);
    assertEquals(publish.includes("NODE_AUTH_TOKEN"), false);

    const bump = readFileSync(resolve("bump.config.ts"), "utf8");
    assertStringIncludes(bump, "v{version}");
  });
});
