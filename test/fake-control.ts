// A fake Nortif Control API for the tests: the token routes the plugin uses, with the shapes of the public OpenAPI
// document. Only for 127.0.0.1; IDs and names are made up (station Home, N0CALL, Drive Tower).
// A port of test/fake-control.js of @nortif/node-red.

import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export const TOKEN = 'nt_test_token_0123456789';
export const STATION = '11111111-1111-4111-8111-111111111111';
export const DRIVE = '22222222-2222-4222-8222-222222222222';
export const SENSE = '33333333-3333-4333-8333-333333333333';

export function telemetry(position: number, state = 'idle', target: number | null = null) {
  return {
    ts: new Date().toISOString(),
    rotators: [
      { ch: 1, state, position_deg: position, target_deg: target, current_a: 0 },
      { ch: 2, state: 'idle', position_deg: 10, target_deg: null, current_a: 0 },
    ],
  };
}

export interface FakeState {
  commands: {
    body: { name: string; args?: Record<string, unknown> };
    idempotencyKey: string | undefined;
    at: number;
  }[];
  /** Every request, whatever its path or token. */
  requests: number;
  liveRequests: number;
  /** Last-Event-ID of each live request. */
  lastEventIds: (string | undefined)[];
  liveOpen: number;
  maxLiveOpen: number;
  /** Answer the next n commands with 429. */
  next429: number;
  /** Drive firmware 0.1.54 or later: rotate with `targets`; older answers 409 conflict. */
  targetsSupported: boolean;
  /** Answer every command with this problem. */
  commandFail: { status: number; code: string } | null;
  retryAfterS: number;
  /** Report accepted, then `finish`, for every command through the live stream. */
  autoComplete: boolean;
  /** Final status the Drive reports for every command. */
  finish: { status: string; code: string | null };
  online: boolean;
  position: number;
}

export interface Fake {
  url: string;
  state: FakeState;
  push: (event: string, data: unknown) => void;
  /** Ends every open live stream (the client must reconnect). */
  dropLive: () => void;
  close: () => Promise<void>;
}

export function startFake(port = 0): Promise<Fake> {
  const state: FakeState = {
    commands: [],
    requests: 0,
    liveRequests: 0,
    lastEventIds: [],
    liveOpen: 0,
    maxLiveOpen: 0,
    next429: 0,
    targetsSupported: true,
    commandFail: null,
    retryAfterS: 1,
    autoComplete: true,
    finish: { status: 'done', code: null },
    online: true,
    position: 100,
  };
  const live = new Set<http.ServerResponse>();
  let eventId = 0;

  function write(res: http.ServerResponse, event: string, data: unknown) {
    eventId += 1;
    res.write(`id: ${eventId}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  function push(event: string, data: unknown) {
    for (const res of live) write(res, event, data);
  }

  function problem(res: http.ServerResponse, status: number, code: string, headers: Record<string, string> = {}) {
    res.writeHead(status, { 'content-type': 'application/problem+json', ...headers });
    res.end(JSON.stringify({ type: `https://docs.nortif.com/api/errors/${code}`, title: code, status, code }));
  }

  function json(res: http.ServerResponse, status: number, body: unknown) {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  const server = http.createServer((req, res) => {
    state.requests += 1;
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const p = url.pathname;
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      if (p.endsWith('/live')) state.liveRequests += 1;
      problem(res, 401, 'unauthorized');
      return;
    }
    if (req.method === 'GET' && p === '/v1/me') return json(res, 200, { name: 'Alex Smith', callsign: 'N0CALL' });
    if (req.method === 'GET' && p === '/v1/stations') {
      return json(res, 200, [{ id: STATION, name: 'Home', callsign: 'N0CALL', role: 'owner' }]);
    }
    if (req.method === 'GET' && p === `/v1/stations/${STATION}/devices`) {
      return json(res, 200, [
        { id: DRIVE, uid: 'drv-a0b1c2d3e4f5', type: 'drive', online: state.online },
        { id: SENSE, uid: 'sns-000000000001', type: 'sense', online: true },
      ]);
    }
    if (req.method === 'GET' && p === `/v1/devices/${DRIVE}`) {
      return json(res, 200, { id: DRIVE, uid: 'drv-a0b1c2d3e4f5', name: 'Tower', online: state.online, config: null });
    }
    if (req.method === 'GET' && p === `/v1/devices/${DRIVE}/state`) {
      return json(res, 200, { device_id: DRIVE, online: state.online, telemetry: telemetry(state.position) });
    }
    if (req.method === 'GET' && p === `/v1/stations/${STATION}/live`) {
      state.liveRequests += 1;
      state.lastEventIds.push(req.headers['last-event-id'] as string | undefined);
      state.liveOpen += 1;
      state.maxLiveOpen = Math.max(state.maxLiveOpen, state.liveOpen);
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write(': hello\n\n');
      write(res, 'status', { type: 'status', device_id: DRIVE, online: state.online, fw_version: '0.1.60' });
      write(res, 'state', { type: 'state', device_id: DRIVE, state: telemetry(state.position) });
      live.add(res);
      req.on('close', () => {
        live.delete(res);
        state.liveOpen -= 1;
      });
      return;
    }
    if (req.method === 'POST' && p === `/v1/devices/${DRIVE}/commands`) {
      let raw = '';
      req.on('data', (c) => {
        raw += c;
      });
      req.on('end', () => {
        if (state.next429 > 0) {
          state.next429 -= 1;
          problem(res, 429, 'too_many_requests', { 'retry-after': String(state.retryAfterS) });
          return;
        }
        const body = JSON.parse(raw);
        if (state.commandFail) {
          problem(res, state.commandFail.status, state.commandFail.code);
          return;
        }
        if (!state.targetsSupported && body.args?.targets) {
          problem(res, 409, 'conflict');
          return;
        }
        const key = req.headers['idempotency-key'] as string | undefined;
        state.commands.push({ body, idempotencyKey: key, at: Date.now() });
        const command = {
          id: randomUUID(),
          device_id: DRIVE,
          name: body.name,
          args: body.args ?? {},
          status: 'sent',
          code: null,
        };
        json(res, 202, command);
        if (state.autoComplete) {
          setTimeout(
            () => push('command', { type: 'command', device_id: DRIVE, command: { ...command, status: 'accepted' } }),
            20,
          );
          setTimeout(
            () => push('command', { type: 'command', device_id: DRIVE, command: { ...command, ...state.finish } }),
            40,
          );
        }
      });
      return;
    }
    problem(res, 404, 'not_found');
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        state,
        push,
        dropLive() {
          for (const res of live) res.end();
        },
        close() {
          for (const res of live) res.destroy();
          return new Promise((r) => server.close(() => r()));
        },
      });
    });
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function waitFor(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await sleep(20);
  }
}
