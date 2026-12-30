/** Encode path segments into a dot-separated endpoint path. */
export function encodePath(path: string[]): string {
  return path.map(encodeURIComponent).join(".");
}

/** Decode a dot-separated endpoint path into path segments. */
export function decodePath(encodedPath: string): string[] {
  return encodedPath.split(".").map(decodeURIComponent);
}

/** Build a full endpoint URL from a base URL and path segments. */
export function buildEndpointUrl(baseUrl: string, path: string[]): URL {
  const url = new URL(baseUrl);
  const encodedPath = encodePath(path);
  url.pathname = url.pathname.replace(/\/$/, "") + "/" + encodedPath;
  return url;
}
