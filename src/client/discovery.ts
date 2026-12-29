import { fetchDiscovery, type TGPDiscovery } from "../discovery.ts";
import type { TGPDiscoveryOptions } from "./types.ts";

export async function getDiscovery(
  baseUrl: string,
  options: TGPDiscoveryOptions = {},
): Promise<TGPDiscovery> {
  return await fetchDiscovery(baseUrl, options.init);
}
