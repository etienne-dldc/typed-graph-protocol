import { throwInvalidMetaPath } from "./errors.ts";
import { setOwn } from "./helpers.ts";
import type { TSanitizeNode, TWebMetaNode } from "./types.ts";

/** Trie node used to resolve nested metadata paths. */
export interface TTrieNode {
  annotation?: TWebMetaNode;
  children?: Map<string, TTrieNode>;
}

/** Escape a key for use in a metadata path. */
export function escapeMetaKey(key: string): string {
  return key.replace(/\\/g, "\\\\").replace(/\./g, "\\.");
}

/** Parse a dotted metadata path into its decoded segments. */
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

/** Merge a sanitized child node into a metadata annotation map. */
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

/** Build a trie from flat path-keyed metadata annotations. */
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
