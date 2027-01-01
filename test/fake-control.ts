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

export function telemetry(
  position: number,
  state = 'idle',
  target: number | null = null,
  elevation = 10,
  elevationState = 'idle',
  elevationTarget: number | null = null,
) {
  return {
    ts: new Date().toISOString(),
    rotators: [
      { ch: 1, state, position_deg: position, target_deg: target, current_a: 0 },
      { ch: 2, state: elevationState, position_deg: elevation, target_deg: elevationTarget, current_a: 0 },
    ],
  };
}

/** An az/el Drive's configuration (`config` of GET /v1/devices/{id}), as a key's tests and the demo use it. */
export const DRIVE_CONFIG = {
  rotators: [
    { ch: 1, name: 'Azimuth', role: 'azimuth', enabled: true, dead_band_deg: 1 },
    { ch: 2, name: 'Elevation', role: 'elevation', enabled: true, dead_band_deg: 1 },
  ],
  presets: [
    { id: 'p1', name: 'Europe', targets: [{ ch: 1, deg: 45 }], follow: false, category: 'dx' },
    {
      id: 'p2',
      name: 'USA',
      targets: [
        { ch: 1, deg: 300 },
        { ch: 2, deg: 10 },
      ],
      follow: false,
    },
    {
      id: 'p3',
      name: 'Park',
      targets: [
        { ch: 1, deg: 0 },
        { ch: 2, deg: 0 },
      ],
      follow: false,
      parking: true,
    },
  ],
};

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
  /** Elevation rotator (channel 2) position. */
  elevation: number;
  /** `config` of the Drive (null: a Drive without a configuration). */
  config: unknown;
  /**
   * Turn the rotators: rotate, goto_preset and stop move `position` and `elevation` over time, push `state`
   * events, and the command ends `done` when the rotators arrive (or are stopped). Replaces `autoComplete`.
   */
  simulate: boolean;
  /** Simulated speed, degrees per second. */
  speedDegS: number;
  /** Every `POST /v1/devices/{id}/tracking` body, in order. */
  trackings: Record<string, unknown>[];
  /** What the Drive follows (`GET /v1/devices/{id}/tracking`), or null. */
  tracking: Record<string, unknown> | null;
  /** Answer the next tracking start with this problem (e.g. 422 validation_failed: no pass in 24 h). */
  trackingFail: { status: number; code: string } | null;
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
    elevation: 10,
    config: null,
    simulate: false,
    speedDegS: 60,
    trackings: [],
    tracking: null,
    trackingFail: null,
  };
  const live = new Set<http.ServerResponse>();
  let eventId = 0;
  // Simulation: where each channel is going, and the command that sent it there.
  let goal: { az: number | null; el: number | null; command: Record<string, unknown> } | null = null;
  let ticker: ReturnType<typeof setInterval> | undefined;

  function write(res: http.ServerResponse, event: string, data: unknown) {
    eventId += 1;
    res.write(`id: ${eventId}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  function push(event: string, data: unknown) {
    for (const res of live) write(res, event, data);
  }

  function now() {
    const az = goal?.az ?? null;
    const el = goal?.el ?? null;
    const dirAz = az === null ? 'idle' : ((az - state.position + 540) % 360) - 180 >= 0 ? 'moving_cw' : 'moving_ccw';
    const dirEl = el === null ? 'idle' : el >= state.elevation ? 'moving_cw' : 'moving_ccw';
    return telemetry(state.position, dirAz, az, state.elevation, dirEl, el);
  }

  function step() {
    if (!goal) return;
    const d = state.speedDegS / 10;
    if (goal.az !== null) {
      const diff = ((goal.az - state.position + 540) % 360) - 180;
      state.position = Math.abs(diff) <= d ? goal.az : (state.position + Math.sign(diff) * d + 360) % 360;
      if (state.position === goal.az) goal.az = null;
    }
    if (goal.el !== null) {
      const diff = goal.el - state.elevation;
      state.elevation = Math.abs(diff) <= d ? goal.el : state.elevation + Math.sign(diff) * d;
      if (state.elevation === goal.el) goal.el = null;
    }
    push('state', { type: 'state', device_id: DRIVE, state: now() });
    if (goal.az === null && goal.el === null) finishGoal('done');
  }

  function finishGoal(status: string) {
    if (!goal) return;
    const command = goal.command;
    goal = null;
    clearInterval(ticker);
    ticker = undefined;
    push('command', { type: 'command', device_id: DRIVE, command: { ...command, status, code: null } });
    push('state', { type: 'state', device_id: DRIVE, state: now() });
  }

  /** Where a command sends the rotators: [azimuth, elevation], null for a channel it leaves alone. */
  function targetsOf(body: { name: string; args?: Record<string, unknown> }): [number | null, number | null] {
    const args = body.args ?? {};
    let list: { ch: number; deg: number }[] = [];
    if (body.name === 'rotate')
      list = Array.isArray(args.targets) ? args.targets : [args as { ch: number; deg: number }];
    if (body.name === 'goto_preset') {
      const presets = (state.config as typeof DRIVE_CONFIG | null)?.presets ?? [];
      list = presets.find((p) => p.id === args.preset)?.targets ?? [];
    }
    return [list.find((t) => t.ch === 1)?.deg ?? null, list.find((t) => t.ch === 2)?.deg ?? null];
  }

  function simulate(command: Record<string, unknown>, body: { name: string; args?: Record<string, unknown> }) {
    setTimeout(
      () => push('command', { type: 'command', device_id: DRIVE, command: { ...command, status: 'accepted' } }),
      20,
    );
    if (body.name === 'stop') {
      // A stop ends the move under way; the stop itself is done.
      if (goal) finishGoal('superseded');
      setTimeout(
        () => push('command', { type: 'command', device_id: DRIVE, command: { ...command, status: 'done' } }),
        40,
      );
      return;
    }
    const [az, el] = targetsOf(body);
    if (goal) finishGoal('superseded');
    goal = { az, el, command };
    if (az === null && el === null) {
      setTimeout(() => finishGoal('done'), 40);
      return;
    }
    ticker = setInterval(step, 100);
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
      return json(res, 200, {
        id: DRIVE,
        uid: 'drv-a0b1c2d3e4f5',
        name: 'Tower',
        online: state.online,
        config: state.config,
      });
    }
    if (req.method === 'GET' && p === `/v1/devices/${DRIVE}/state`) {
      return json(res, 200, { device_id: DRIVE, online: state.online, telemetry: now() });
    }
    if (req.method === 'GET' && p === `/v1/stations/${STATION}/live`) {
      state.liveRequests += 1;
      state.lastEventIds.push(req.headers['last-event-id'] as string | undefined);
      state.liveOpen += 1;
      state.maxLiveOpen = Math.max(state.maxLiveOpen, state.liveOpen);
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write(': hello\n\n');
      write(res, 'status', { type: 'status', device_id: DRIVE, online: state.online, fw_version: '0.1.60' });
      write(res, 'state', { type: 'state', device_id: DRIVE, state: now() });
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
        if (state.simulate) simulate(command, body);
        else if (state.autoComplete) {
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
    if (p === `/v1/devices/${DRIVE}/tracking`) {
      if (req.method === 'GET') return json(res, 200, { tracking: state.tracking });
      if (req.method === 'DELETE') {
        state.tracking = null;
        res.writeHead(204).end();
        return;
      }
      if (req.method === 'POST') {
        let raw = '';
        req.on('data', (c) => {
          raw += c;
        });
        req.on('end', () => {
          const body = JSON.parse(raw) as { norad_id?: number; body?: string; az_ch?: number; el_ch?: number };
          state.trackings.push(body);
          if (state.trackingFail) return problem(res, state.trackingFail.status, state.trackingFail.code);
          if ((body.norad_id === undefined) === (body.body === undefined) || (body.az_ch !== 1 && body.az_ch !== 2))
            return problem(res, 422, 'validation_failed');
          const rise = new Date(Date.now() - 600_000).toISOString();
          state.tracking = {
            device_id: DRIVE,
            norad_id: body.norad_id ?? null,
            body: body.body ?? null,
            name: body.body === 'moon' ? 'Moon' : body.body ? body.body : `Satellite ${body.norad_id}`,
            az_ch: body.az_ch,
            el_ch: body.el_ch ?? null,
            antenna: null,
            started_at: new Date().toISOString(),
            rise,
            rise_az: 95,
            set: new Date(Date.now() + 8 * 3600_000).toISOString(),
            passes: 'every',
            last_set: null,
          };
          json(res, 201, state.tracking);
        });
        return;
      }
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
          clearInterval(ticker);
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
