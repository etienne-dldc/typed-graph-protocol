import { throwInvalidMetaPath } from "./errors.ts";
import { setOwn } from "./helpers.ts";
import type { TSanitizeNode } from "./types.ts";

export type TMetaAnnotation = readonly [string] | readonly [string, Record<string, unknown>];

export interface TTrieNode {
  annotation?: unknown;
  children?: Map<string, TTrieNode>;
}

export function escapeMetaKey(key: string): string {
  return key.replace(/\\/g, "\\\\").replace(/\./g, "\\.");
}

export function parseMetaPath(path: string): string[] {
  const segments: string[] = [];
  let segment = "";
  for (let i = 0; i < path.length; i++) {
    const char = path.charAt(i);
    if (char === "\\") {
      const escaped = path.charAt(i + 1);
      if (escaped === "\\" || escaped === ".") {
        segment += escaped;
        i++;
        continue;
      }
      return throwInvalidMetaPath(path);
    }
    if (char === ".") {
      segments.push(segment);
      segment = "";
      continue;
    }
    segment += char;
  }
  segments.push(segment);
  return segments;
}

export function createMetaNode(
  typeName: string,
  children?: Record<string, unknown>,
): TMetaAnnotation {
  if (children) return [typeName, children];
  return [typeName];
}

export function addAnnotations(
  children: Record<string, unknown>,
  key: string,
  result: TSanitizeNode,
): boolean {
  if (result.type !== undefined) {
    setOwn(children, escapeMetaKey(key), createMetaNode(result.type, result.children));
    return true;
  }
  if (!result.children) return false;
  const prefix = `${escapeMetaKey(key)}.`;
  let added = false;
  for (const [path, node] of Object.entries(result.children)) {
    setOwn(children, prefix + path, node);
    added = true;
  }
  return added;
}

export function buildTrie(annotations: Record<string, unknown>): TTrieNode {
  const root: TTrieNode = {};
  for (const [path, node] of Object.entries(annotations)) {
    let current = root;
    for (const segment of parseMetaPath(path)) {
      if (!current.children) current.children = new Map();
      let next = current.children.get(segment);
      if (!next) {
        next = {};
        current.children.set(segment, next);
      }
      current = next;
    }
    current.annotation = node;
  }
  return root;
}
