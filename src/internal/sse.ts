// Server-Sent Events client reader adapted from @dldc/ts-api
// transports/core/sse.ts (MIT), with streaming line splitting that handles
// CRLF/CR/LF across chunk boundaries, a leading UTF-8 BOM, comments and
// multiline data fields.

import { TransportError } from "./transport-errors.ts";

export interface TSseEvent {
  event: string;
  data: string;
  id?: string;
}

const EVENT_NAME = "message";
const ERROR_EVENT_NAME = "error";

export async function* readSse<T>(
  response: Response,
  decode: (value: unknown) => unknown = (value) => value,
): AsyncIterable<T> {
  if (!response.body) {
    throw new Error("SSE response has no body");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let blockLines: string[] = [];
  let atStreamStart = true;

  const appendDecoded = (text: string): void => {
    if (atStreamStart && text.length > 0) {
      atStreamStart = false;
      buffer += text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
      return;
    }
    buffer += text;
  };

  const pushLine = (line: string, events: TSseEvent[]): void => {
    if (line === "") {
      if (blockLines.length > 0) {
        const block = blockLines.join("\n");
        blockLines = [];
        const event = parseSseBlock(block);
        if (event) events.push(event);
      }
      return;
    }
    blockLines.push(line);
  };

  const consume = (final: boolean, events: TSseEvent[]): void => {
    let start = 0;
    for (;;) {
      let index = start;
      while (index < buffer.length) {
        const code = buffer.charCodeAt(index);
        if (code === 10 || code === 13) break;
        index += 1;
      }
      if (index >= buffer.length) {
        if (final && start < buffer.length) {
          // Handle a final line terminated by a lone CR (or EOF without a
          // trailing blank line, which never dispatches an event anyway).
          if (buffer.charCodeAt(buffer.length - 1) === 13) {
            pushLine(buffer.slice(start, buffer.length - 1), events);
          }
        }
        break;
      }
      const code = buffer.charCodeAt(index);
      let next = index + 1;
      if (code === 13) {
        if (index + 1 >= buffer.length && !final) {
          break;
        }
        if (buffer.charCodeAt(index + 1) === 10) {
          next = index + 2;
        }
      }
      const line = buffer.slice(start, index);
      pushLine(line, events);
      start = next;
    }
    if (start > 0) {
      buffer = buffer.slice(start);
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      appendDecoded(decoder.decode(value, { stream: true }));
      const events: TSseEvent[] = [];
      consume(false, events);
      for (const event of events) {
        yield* applySseEvent<T>(event, decode);
      }
    }
    appendDecoded(decoder.decode());
    const events: TSseEvent[] = [];
    consume(true, events);
    for (const event of events) {
      yield* applySseEvent<T>(event, decode);
    }
  } catch (error) {
    reader.cancel().catch(() => {});
    throw error;
  }
}

function* applySseEvent<T>(event: TSseEvent, decode: (value: unknown) => unknown): Generator<T> {
  const type = event.event || EVENT_NAME;
  if (type === ERROR_EVENT_NAME) {
    throw parseSseError(event.data, decode);
  }
  if (event.data !== "") {
    yield decode(JSON.parse(event.data)) as T;
  }
}

function parseSseError(data: string, decode: (value: unknown) => unknown): TransportError {
  if (data === "") {
    return new TransportError("Stream error", { body: { message: "Stream error" } });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return new TransportError(data, { body: data });
  }

  let decoded = parsed;
  try {
    decoded = decode(parsed);
  } catch {
    decoded = parsed;
  }

  const fields = extractFields(decoded) ?? extractFields(parsed);
  const message =
    fields?.message !== undefined
      ? fields.message
      : typeof parsed === "string"
        ? parsed
        : String(parsed);
  return new TransportError(message, {
    code: fields?.code,
    body: decoded,
  });
}

function extractFields(value: unknown): { message?: string; code?: string } | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const message =
    typeof record.message === "string" && record.message.length > 0 ? record.message : undefined;
  const code = typeof record.code === "string" && record.code.length > 0 ? record.code : undefined;
  if (message === undefined && code === undefined) {
    return undefined;
  }
  return { message, code };
}

function parseSseBlock(block: string): TSseEvent | null {
  if (block.trim() === "") {
    return null;
  }
  let event = EVENT_NAME;
  let id: string | undefined;
  const dataParts: string[] = [];
  for (const line of block.split("\n")) {
    if (line === "" || line.startsWith(":")) {
      continue;
    }
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) {
      value = value.slice(1);
    }
    switch (field) {
      case "event":
        event = value;
        break;
      case "data":
        dataParts.push(value);
        break;
      case "id":
        id = value;
        break;
      case "retry":
        break;
      default:
        break;
    }
  }
  return { event, data: dataParts.join("\n"), id };
}
