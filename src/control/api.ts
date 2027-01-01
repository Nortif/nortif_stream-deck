// Nortif Control REST client for the routes that accept personal API tokens.
// A TypeScript port of @nortif/node-red lib/api.js: requests and answers follow the public OpenAPI document,
// nothing here is invented on the Stream Deck side.

import { randomUUID } from 'node:crypto';
import pkg from '../../package.json' with { type: 'json' };

// Until Nortif Control's production launch only the staging hosts exist (api.nortif.com and control.nortif.com do
// not resolve yet). At launch, switch DEFAULT_BASE_URL and TOKENS_PAGE to api.nortif.com and control.nortif.com.

/** The Nortif Control API. Users never choose the address (see apiBaseUrl). */
export const DEFAULT_BASE_URL = 'https://staging-api.nortif.com';

/** Where users create API tokens. */
export const TOKENS_PAGE = 'https://staging-control.nortif.com/account/tokens';

/** Time limit of one REST request. */
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * The API address the plugin uses: DEFAULT_BASE_URL. Only the environment variable NORTIF_API_URL on the computer
 * changes it, for Nortif development and tests; no setting can. Read on every call, so a test can point it at a fake.
 */
export function apiBaseUrl(): string {
  return process.env.NORTIF_API_URL || DEFAULT_BASE_URL;
}

/** An error answer of Nortif Control (RFC 9457 problem details), or no answer at all (`status` 0, code `network`). */
export class NortifApiError extends Error {
  /** HTTP status, 0 when there was no answer. */
  readonly status: number;
  /** Stable code of the API (`unauthorized`, `too_many_requests`, `device_offline`...) or `network`. */
  readonly code: string;
  readonly retryAfterMs: number | undefined;
  readonly requestId: string | undefined;

  constructor(
    status: number,
    code: string,
    message: string,
    extra: { retryAfterMs?: number; requestId?: string } = {},
  ) {
    super(message);
    this.name = 'NortifApiError';
    this.status = status;
    this.code = code;
    this.retryAfterMs = extra.retryAfterMs;
    this.requestId = extra.requestId;
  }
}

/** Checks an API address: HTTPS, or HTTP only to this computer (tests, a local development Control). */
export function parseBaseUrl(raw: string): URL {
  const url = new URL(raw || DEFAULT_BASE_URL);
  const host = url.hostname;
  const local = host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host.endsWith('.localhost');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new NortifApiError(0, 'insecure_url', 'The API address must start with https://');
  }
  if (url.username || url.password) {
    throw new NortifApiError(0, 'insecure_url', 'The API address must not hold a password');
  }
  url.search = '';
  url.hash = '';
  return url;
}

/** Seconds or an HTTP date from `Retry-After`, as milliseconds. */
export function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value.trim())) return Number(value.trim()) * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

/** Turns an error answer into a NortifApiError. */
async function toError(res: Response): Promise<NortifApiError> {
  let code = `http_${res.status}`;
  let message = `Nortif Control answered ${res.status}`;
  let requestId = res.headers.get('x-request-id') ?? undefined;
  try {
    const body = (await res.json()) as { code?: unknown; title?: unknown; detail?: unknown; request_id?: unknown };
    if (body && typeof body.code === 'string') code = body.code;
    if (body && typeof body.title === 'string') message = body.detail ? `${body.title}: ${body.detail}` : body.title;
    if (body && typeof body.request_id === 'string') requestId = body.request_id;
  } catch {
    // Not problem details: keep the status.
  }
  return new NortifApiError(res.status, code, message, {
    retryAfterMs: parseRetryAfter(res.headers.get('retry-after')),
    requestId,
  });
}

/** A short reason for a failed request, without the URL (never the token: it is only in a header). */
export function describe(e: unknown): string {
  if (e instanceof Error) {
    const cause = (e as { cause?: { code?: unknown } }).cause;
    if (e.name === 'TimeoutError') return 'timed out';
    if (cause && typeof cause.code === 'string') return cause.code;
    return e.message;
  }
  return String(e);
}

// ----------------------------------------------------------------------------------------- types of the API

export type Channel = 1 | 2;

/** `GET /v1/me`. */
export interface Me {
  name: string;
  callsign: string | null;
}

/** `GET /v1/stations` items (the fields the plugin uses). */
export interface Station {
  id: string;
  name: string;
  callsign: string | null;
  role: string;
}

/** `GET /v1/stations/{id}/devices` items (the fields the plugin uses). */
export interface StationDevice {
  id: string;
  uid: string;
  type: 'drive' | 'sense';
  online: boolean;
}

/** `GET /v1/devices/{id}` (the fields the plugin uses; `config` is the Drive's configuration document). */
export interface DeviceDetail {
  id: string;
  uid: string;
  name: string | null;
  online: boolean;
  config: Record<string, unknown> | null;
}

/** `GET /v1/devices/{id}/state`. */
export interface DeviceState {
  device_id: string;
  online: boolean;
  telemetry: Telemetry | null;
}

/** One rotator in the Drive's telemetry. */
export interface RotatorTelemetry {
  ch: number;
  state: string;
  position_deg: number | null;
  target_deg: number | null;
}

/** The Drive's telemetry (`state` events of the live stream, `telemetry` of the state route). */
export interface Telemetry {
  rotators?: RotatorTelemetry[];
  [key: string]: unknown;
}

export type CommandStatus = 'sent' | 'accepted' | 'rejected' | 'done' | 'failed' | 'expired' | 'device_offline';

/** A command as Nortif Control reports it. */
export interface Command {
  id: string;
  device_id: string;
  name: string;
  args: Record<string, unknown>;
  status: CommandStatus;
  code: string | null;
}

/** A command for `POST /v1/devices/{id}/commands` (`CommandRequest` in the OpenAPI document). */
export type CommandRequest =
  | {
      name: 'rotate';
      args: { ch: Channel; deg: number } | { targets: { ch: Channel; deg: number }[] };
      expires_in_s?: number;
    }
  | { name: 'stop'; args?: { ch?: Channel }; expires_in_s?: number }
  | { name: 'goto_preset'; args: { preset: string }; expires_in_s?: number }
  | { name: 'clear_fault'; args?: { ch?: Channel }; expires_in_s?: number };

/** What a Drive follows (`TrackingRequest` of `POST /v1/devices/{id}/tracking`): a satellite or a celestial body. */
export interface TrackingRequest {
  norad_id?: number;
  body?: string;
  az_ch: Channel;
  el_ch?: Channel;
}

/** A tracking as Nortif Control reports it (`Tracking` in the OpenAPI document). */
export interface Tracking {
  device_id: string;
  norad_id: number | null;
  body: string | null;
  name: string;
  az_ch: Channel;
  el_ch: Channel | null;
  rise: string;
  set: string;
}

// ----------------------------------------------------------------------------------------------- the client

export interface ClientOptions {
  baseUrl?: string;
  token: string;
  userAgent?: string;
  fetch?: typeof fetch;
}

/** Nortif Control REST client. The token goes only into the Authorization header. */
export class ControlClient {
  readonly baseUrl: URL;
  readonly token: string;
  readonly userAgent: string;
  readonly #fetch: typeof fetch;

  constructor(options: ClientOptions) {
    this.baseUrl = parseBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL);
    this.token = options.token;
    this.userAgent = options.userAgent ?? `nortif-stream-deck/${pkg.version}`;
    this.#fetch = options.fetch ?? fetch;
  }

  /** @param path below the API address, starting with /v1/ */
  url(path: string): string {
    return `${this.baseUrl.origin}${this.baseUrl.pathname.replace(/\/+$/, '')}${path}`;
  }

  headers(): Record<string, string> {
    if (!this.token) throw new NortifApiError(401, 'unauthorized', 'No API token set');
    return { authorization: `Bearer ${this.token}`, accept: 'application/json', 'user-agent': this.userAgent };
  }

  async request<T>(
    method: 'GET' | 'POST',
    path: string,
    options: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<T> {
    const headers: Record<string, string> = { ...this.headers(), ...options.headers };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    let res: Response;
    try {
      res = await this.#fetch(this.url(path), {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: 'error',
      });
    } catch (e) {
      throw new NortifApiError(0, 'network', `Cannot reach Nortif Control (${describe(e)})`);
    }
    if (!res.ok) throw await toError(res);
    if (res.status === 204) return null as T;
    return (await res.json()) as T;
  }

  /** The token's owner: name and callsign. */
  me(): Promise<Me> {
    return this.request('GET', '/v1/me');
  }

  /** The stations the token may use. */
  stations(): Promise<Station[]> {
    return this.request('GET', '/v1/stations');
  }

  stationDevices(stationId: string): Promise<StationDevice[]> {
    return this.request('GET', `/v1/stations/${encodeURIComponent(stationId)}/devices`);
  }

  device(deviceId: string): Promise<DeviceDetail> {
    return this.request('GET', `/v1/devices/${encodeURIComponent(deviceId)}`);
  }

  deviceState(deviceId: string): Promise<DeviceState> {
    return this.request('GET', `/v1/devices/${encodeURIComponent(deviceId)}/state`);
  }

  /** Sends a command; answers the command with status `sent`. Reuse the key to retry the same command. */
  sendCommand(deviceId: string, command: CommandRequest, idempotencyKey: string = randomUUID()): Promise<Command> {
    return this.request('POST', `/v1/devices/${encodeURIComponent(deviceId)}/commands`, {
      body: command,
      headers: { 'idempotency-key': idempotencyKey },
    });
  }

  /**
   * Starts tracking a satellite or a celestial body (control scope, operator and above): Nortif Control turns the
   * antenna pass after pass until a Stop or another move. Replaces the tracking the Drive follows.
   */
  startTracking(deviceId: string, request: TrackingRequest): Promise<Tracking> {
    return this.request('POST', `/v1/devices/${encodeURIComponent(deviceId)}/tracking`, { body: request });
  }

  /** Opens `GET /v1/stations/{id}/live` (Server-Sent Events) and answers the response once its headers arrive. */
  async openLive(stationId: string, options: { lastEventId?: string; signal: AbortSignal }): Promise<Response> {
    const headers: Record<string, string> = { ...this.headers(), accept: 'text/event-stream' };
    if (options.lastEventId) headers['last-event-id'] = options.lastEventId;
    let res: Response;
    try {
      res = await this.#fetch(this.url(`/v1/stations/${encodeURIComponent(stationId)}/live`), {
        headers,
        signal: options.signal,
        redirect: 'error',
      });
    } catch (e) {
      throw new NortifApiError(0, 'network', `Cannot reach Nortif Control (${describe(e)})`);
    }
    if (!res.ok) throw await toError(res);
    return res;
  }
}
