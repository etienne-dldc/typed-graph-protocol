import { throwInvalidMetaPath } from "./errors.ts";
import { setOwn } from "./helpers.ts";
import type { TSanitizeNode, TWebMetaNode } from "./types.ts";

export type TMetaAnnotation = TWebMetaNode;

export interface TTrieNode {
  annotation?: TMetaAnnotation;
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

export function addAnnotations(
  children: Record<string, TWebMetaNode>,
  key: string,
  result: TSanitizeNode,
): boolean {
  if (result.type !== undefined) {
    setOwn(children, escapeMetaKey(key), result.type);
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

export function buildTrie(annotations: Record<string, TWebMetaNode>): TTrieNode {
  const root: TTrieNode = {};
  for (const [path, node] of Object.entries(annotations)) {
    let current = root;
    for (const segment of parseMetaPath(path)) {
      if (!current.children) current.children = new Map<string, TTrieNode>();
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
