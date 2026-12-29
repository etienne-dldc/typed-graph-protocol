import { TransportError } from "../internal/transport-errors.ts";
import type { TGPClientState } from "./types.ts";

function isClientHttpError(error: unknown): error is TransportError {
  return (
    error instanceof TransportError &&
    error.status !== undefined &&
    error.status >= 400 &&
    error.status < 500
  );
}

export async function runWithDiscoveryRefetch<T>(
  stateUsed: TGPClientState | undefined,
  run: () => Promise<T>,
  onClientError: (stateUsed: TGPClientState) => Promise<void>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (stateUsed !== undefined && isClientHttpError(error)) {
      await onClientError(stateUsed);
    }
    throw error;
  }
}

export async function* runStreamWithDiscoveryRefetch<T>(
  stateUsed: TGPClientState | undefined,
  run: () => AsyncIterable<T>,
  onClientError: (stateUsed: TGPClientState) => Promise<void>,
): AsyncIterable<T> {
  try {
    yield* run();
  } catch (error) {
    if (stateUsed !== undefined && isClientHttpError(error)) {
      await onClientError(stateUsed);
    }
    throw error;
  }
}
