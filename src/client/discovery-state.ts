import type { ApiEndpointType, ApiTree } from "../discovery.ts";
import type { TEndpointKindEntry } from "./types.ts";

export function endpointPathKey(path: readonly string[]): string {
  return JSON.stringify(path);
}

function isEndpointType(value: unknown): value is ApiEndpointType {
  return value === "query" || value === "mutation" || value === "stream";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function apiEndpointTypes(api: ApiTree): Map<string, TEndpointKindEntry> {
  const types = new Map<string, TEndpointKindEntry>();
  const visit = (node: unknown): void => {
    if (!isRecord(node)) return;
    if (node.kind === "endpoint") {
      if (
        Array.isArray(node.path) &&
        node.path.every((segment): segment is string => typeof segment === "string")
      ) {
        types.set(endpointPathKey(node.path), isEndpointType(node.type) ? node.type : "invalid");
      }
      return;
    }
    if (node.kind === "namespace" && Array.isArray(node.children)) {
      for (const child of node.children) visit(child);
    }
  };
  for (const entry of api.entries) visit(entry);
  return types;
}

export function endpointLabel(path: readonly string[]): string {
  return path.length > 0 ? path.join(".") : "(root)";
}

export function unknownEndpointError(path: readonly string[]): Error {
  return new Error(`Unknown endpoint "${endpointLabel(path)}" not found in discovery`);
}

export function invalidEndpointTypeError(path: readonly string[]): Error {
  return new Error(
    `Invalid endpoint type for "${endpointLabel(path)}": expected "query", "mutation" or "stream"`,
  );
}
