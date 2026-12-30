// A TypeScript port of @nortif/node-red lib/sse.js.

/** One Server-Sent Event. */
export interface SseEvent {
  event: string;
  data: string;
  id: string | undefined;
}

/**
 * Incremental parser for a `text/event-stream` body (WHATWG HTML, "Server-sent events").
 *
 * Feed it text chunks as they arrive; it calls `onEvent` for every complete event. Comment lines (the keep-alive
 * that Nortif Control sends every 20 s) are ignored. `lastEventId` keeps the last `id` seen, for a reconnect.
 */
export class SseParser {
  lastEventId: string | undefined;
  readonly #onEvent: (event: SseEvent) => void;
  readonly #onRetry: ((ms: number) => void) | undefined;
  #buffer = '';
  #eventType = '';
  #dataLines: string[] = [];
  #eventId: string | undefined;
  #firstChunk = true;

  /** @param onRetry called when the server sets a reconnection time */
  constructor(onEvent: (event: SseEvent) => void, onRetry?: (ms: number) => void) {
    this.#onEvent = onEvent;
    this.#onRetry = onRetry;
  }

  push(chunk: string): void {
    if (this.#firstChunk) {
      this.#firstChunk = false;
      if (chunk.charCodeAt(0) === 0xfeff) chunk = chunk.slice(1);
    }
    this.#buffer += chunk;
    for (;;) {
      const lf = this.#buffer.indexOf('\n');
      const cr = this.#buffer.indexOf('\r');
      let end: number;
      let next: number;
      if (cr !== -1 && (lf === -1 || cr < lf)) {
        // A CR at the very end may be the first half of CRLF: wait for the next chunk.
        if (cr === this.#buffer.length - 1) return;
        end = cr;
        next = this.#buffer[cr + 1] === '\n' ? cr + 2 : cr + 1;
      } else if (lf !== -1) {
        end = lf;
        next = lf + 1;
      } else {
        return;
      }
      const line = this.#buffer.slice(0, end);
      this.#buffer = this.#buffer.slice(next);
      this.#line(line);
    }
  }

  #line(line: string): void {
    if (line === '') {
      this.#dispatch();
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    switch (field) {
      case 'event':
        this.#eventType = value;
        break;
      case 'data':
        this.#dataLines.push(value);
        break;
      case 'id':
        if (!value.includes('\0')) this.#eventId = value;
        break;
      case 'retry':
        if (/^\d+$/.test(value) && this.#onRetry) this.#onRetry(Number(value));
        break;
      default:
        break;
    }
  }

  #dispatch(): void {
    if (this.#eventId !== undefined) this.lastEventId = this.#eventId;
    if (this.#dataLines.length > 0) {
      this.#onEvent({ event: this.#eventType || 'message', data: this.#dataLines.join('\n'), id: this.lastEventId });
    }
    this.#eventType = '';
    this.#dataLines = [];
    this.#eventId = undefined;
  }
}
