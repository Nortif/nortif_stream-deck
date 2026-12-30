// A TypeScript port of @nortif/node-red lib/live.js.

import { type Command, type ControlClient, NortifApiError, type RotatorTelemetry, type Telemetry } from './api.ts';
import { SseParser } from './sse.ts';

/** Reconnect pauses: 1 s doubling to 30 s, as the Station Bridge. */
export const BACKOFF_MIN_MS = 1000;
export const BACKOFF_MAX_MS = 30_000;
/** Nortif Control sends a comment every 20 s; a stream silent for this long is considered dead. */
export const IDLE_TIMEOUT_MS = 65_000;

/**
 * State of the link to the live stream.
 * - `connecting`: opening or reopening the stream
 * - `live`: receiving
 * - `unreachable`: no answer from Nortif Control, retrying
 * - `rate_limited`: 429, waiting for Retry-After
 * - `unauthorized`: the token is missing, expired or revoked; not retried
 * - `forbidden`: the token may not read this station; not retried
 * - `not_found`: no such station for this token; not retried
 */
export type LinkState =
  | 'connecting'
  | 'live'
  | 'unreachable'
  | 'rate_limited'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found';

export type LinkMessage = { type: 'link'; link: LinkState; error?: string; retryInMs?: number };

/** What subscribers receive. */
export type LiveMessage =
  | LinkMessage
  | { type: 'status'; deviceId: string; online: boolean; fwVersion: string | null | undefined; data: unknown }
  | { type: 'state'; deviceId: string; telemetry: Telemetry | null; data: unknown }
  | { type: 'command'; deviceId: string; command: Command; data: unknown }
  | { type: 'removed'; deviceId: string; data: unknown }
  | { type: 'other'; event: string; deviceId: string | undefined; data: unknown };

/** The last known facts about one Drive, from the stream. */
export interface DriveCache {
  online?: boolean;
  fwVersion?: string | null;
  telemetry?: Telemetry | null;
}

export type Listener = (m: LiveMessage) => void;

export interface StreamLog {
  warn: (m: string) => void;
  debug?: (m: string) => void;
}

/**
 * One live stream of a station, shared by every key of one account.
 *
 * Opened when the first subscriber arrives and closed after the last one leaves, so a token never holds more
 * streams than the stations in use (Nortif Control allows 2 per token). It reconnects with back-off and
 * Last-Event-ID; Nortif Control answers a reconnect with a fresh snapshot of every Drive.
 */
export class StationStream {
  readonly client: ControlClient;
  readonly stationId: string;
  readonly listeners = new Set<Listener>();
  readonly drives = new Map<string, DriveCache>();
  link: LinkMessage = { type: 'link', link: 'connecting' };
  running = false;
  readonly #log: StreamLog | undefined;
  #abort: AbortController | null = null;
  #wake: (() => void) | null = null;
  #lastEventId: string | undefined;
  #loop: Promise<void> | null = null;
  /** Incremented on every start and stop: a read loop of an older generation ends. */
  #generation = 0;

  constructor(options: { client: ControlClient; stationId: string; log?: StreamLog }) {
    this.client = options.client;
    this.stationId = options.stationId;
    this.#log = options.log;
  }

  /** Adds a listener. It first receives the link state and the cached status and state of every Drive. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    safeCall(listener, this.link);
    for (const [deviceId, d] of this.drives) {
      if (d.online !== undefined) {
        safeCall(listener, { type: 'status', deviceId, online: d.online, fwVersion: d.fwVersion, data: null });
      }
      if (d.telemetry !== undefined) {
        safeCall(listener, { type: 'state', deviceId, telemetry: d.telemetry, data: null });
      }
    }
    if (!this.running) this.#start();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) void this.stop();
    };
  }

  /** The cached facts about a Drive. */
  drive(deviceId: string): DriveCache | undefined {
    return this.drives.get(deviceId);
  }

  #start(): void {
    this.#generation += 1;
    this.running = true;
    this.#loop = this.#run(this.#generation);
  }

  /** Closes the stream; resolves once the read loop has ended. */
  async stop(): Promise<void> {
    this.#generation += 1;
    this.running = false;
    this.#abort?.abort();
    this.#wake?.();
    const loop = this.#loop;
    this.#loop = null;
    if (loop) await loop;
  }

  #emit(m: LiveMessage): void {
    for (const l of [...this.listeners]) safeCall(l, m);
  }

  #setLink(link: LinkState, extra: { error?: string; retryInMs?: number } = {}): void {
    if (this.link.link === link && this.link.error === extra.error) return;
    this.link = { type: 'link', link, ...extra };
    this.#emit(this.link);
  }

  #sleep(ms: number): Promise<void> {
    let done: () => void = () => {};
    return new Promise<void>((resolve) => {
      const t = setTimeout(() => done(), ms);
      done = () => {
        clearTimeout(t);
        resolve();
      };
      this.#wake = done;
    }).finally(() => {
      if (this.#wake === done) this.#wake = null;
    });
  }

  async #run(generation: number): Promise<void> {
    const alive = () => this.#generation === generation;
    let backoff = BACKOFF_MIN_MS;
    while (alive()) {
      this.#setLink('connecting');
      const abort = new AbortController();
      this.#abort = abort;
      let idle: ReturnType<typeof setTimeout> | undefined;
      const resetIdle = () => {
        clearTimeout(idle);
        idle = setTimeout(() => abort.abort(), IDLE_TIMEOUT_MS);
      };
      let wait = backoff;
      try {
        const res = await this.client.openLive(this.stationId, {
          lastEventId: this.#lastEventId,
          signal: abort.signal,
        });
        if (!alive()) {
          abort.abort();
          break;
        }
        resetIdle();
        this.#setLink('live');
        backoff = BACKOFF_MIN_MS;
        const parser = new SseParser(
          (e) => {
            if (!alive()) return;
            if (e.id !== undefined) this.#lastEventId = e.id;
            this.#handle(e.event, e.data);
          },
          (ms) => {
            backoff = Math.min(Math.max(ms, BACKOFF_MIN_MS), BACKOFF_MAX_MS);
          },
        );
        const decoder = new TextDecoder();
        if (res.body) {
          for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
            resetIdle();
            parser.push(decoder.decode(chunk, { stream: true }));
          }
        }
        wait = backoff;
        if (alive()) this.#setLink('unreachable', { error: 'The live stream ended', retryInMs: wait });
      } catch (e) {
        if (!alive()) break;
        const err = e instanceof NortifApiError ? e : new NortifApiError(0, 'network', describeAbort(e));
        if (err.status === 401) {
          this.#setLink('unauthorized', { error: err.message });
          break;
        }
        if (err.status === 403) {
          this.#setLink('forbidden', { error: err.message });
          break;
        }
        if (err.status === 404) {
          this.#setLink('not_found', { error: err.message });
          break;
        }
        if (err.status === 429) {
          wait = Math.max(err.retryAfterMs ?? BACKOFF_MAX_MS, BACKOFF_MIN_MS);
          this.#setLink('rate_limited', { error: err.message, retryInMs: wait });
        } else {
          wait = backoff;
          this.#setLink('unreachable', { error: err.message, retryInMs: wait });
        }
      } finally {
        clearTimeout(idle);
        if (this.#abort === abort) this.#abort = null;
      }
      if (!alive()) break;
      this.#log?.debug?.(`Nortif live stream of station ${this.stationId}: reconnecting in ${wait} ms`);
      await this.#sleep(wait);
      backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
    }
    if (alive()) this.running = false;
  }

  #handle(event: string, raw: string): void {
    // biome-ignore lint/suspicious/noExplicitAny: an event of the stream, checked field by field below
    let data: any;
    try {
      data = JSON.parse(raw);
    } catch {
      this.#log?.warn(`Nortif live stream: an event "${event}" with invalid JSON was ignored`);
      return;
    }
    const deviceId = typeof data?.device_id === 'string' ? (data.device_id as string) : undefined;
    switch (event) {
      case 'status': {
        if (!deviceId) return;
        const d = this.#cacheOf(deviceId);
        d.online = data.online === true;
        if ('fw_version' in data) d.fwVersion = data.fw_version;
        this.#emit({ type: 'status', deviceId, online: d.online, fwVersion: d.fwVersion, data });
        return;
      }
      case 'state': {
        if (!deviceId) return;
        const d = this.#cacheOf(deviceId);
        d.telemetry = data.state ?? null;
        this.#emit({ type: 'state', deviceId, telemetry: d.telemetry ?? null, data });
        return;
      }
      case 'command':
        if (!deviceId || !data.command) return;
        this.#emit({ type: 'command', deviceId, command: data.command, data });
        return;
      case 'removed':
        if (!deviceId) return;
        this.drives.delete(deviceId);
        this.#emit({ type: 'removed', deviceId, data });
        return;
      default:
        this.#emit({ type: 'other', event, deviceId, data });
    }
  }

  #cacheOf(deviceId: string): DriveCache {
    let d = this.drives.get(deviceId);
    if (!d) {
      d = {};
      this.drives.set(deviceId, d);
    }
    return d;
  }
}

function describeAbort(e: unknown): string {
  if (e instanceof Error && e.name === 'AbortError') return 'The live stream stopped answering';
  return e instanceof Error ? e.message : String(e);
}

/** A listener that throws must not stop the others or the stream. */
function safeCall(listener: Listener, m: LiveMessage): void {
  try {
    listener(m);
  } catch {
    // The key reports its own errors.
  }
}

/** A rotator of a Drive's telemetry (`telemetry.rotators[]`: ch, state, position_deg, target_deg). */
export function rotatorOf(telemetry: Telemetry | null | undefined, ch: number): RotatorTelemetry | undefined {
  const list = Array.isArray(telemetry?.rotators) ? telemetry.rotators : [];
  return list.find((r) => r && r.ch === ch);
}
