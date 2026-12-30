import { resolve } from "node:path";
import { defineConfig } from "vite-plus";

const root = import.meta.dirname;

export default defineConfig({
  resolve: {
    alias: [
      {
        find: "typed-graph-protocol/discovery",
        replacement: resolve(root, "src/discovery.ts"),
      },
      {
        find: "typed-graph-protocol/client",
        replacement: resolve(root, "src/client/index.ts"),
      },
      {
        find: "typed-graph-protocol/codec/web",
        replacement: resolve(root, "src/codec/web/index.ts"),
      },
      {
        find: "typed-graph-protocol/url",
        replacement: resolve(root, "src/url/index.ts"),
      },
      {
        find: "typed-graph-protocol/schema",
        replacement: resolve(root, "src/schema.ts"),
      },
      {
        find: /^typed-graph-protocol$/,
        replacement: resolve(root, "src/index.ts"),
      },
    ],
  },

  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: ["src/**/*.ts"],
    },
  },

  fmt: {
    ignorePatterns: [
      "**/__snapshots__/**",
      "**/*.md",
      ".github/**",
      "coverage/**",
      "dist/**",
      "node_modules/**",
    ],
  },

  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      "no-explicit-any": "off",
      "only-used-in-recursion": "off",
      "no-useless-fallback-in-spread": "off",
    },
  },

  pack: {
    entry: {
      index: "src/index.ts",
      discovery: "src/discovery.ts",
      client: "src/client/index.ts",
      "codec/web": "src/codec/web/index.ts",
      url: "src/url/index.ts",
      schema: "src/schema.ts",
    },
    format: ["esm"],
    dts: true,
    sourcemap: true,
    clean: true,
  },
});
