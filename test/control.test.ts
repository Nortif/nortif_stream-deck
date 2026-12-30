// Tests of the Control API client, ported from test/lib.test.js of @nortif/node-red.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Account } from '../src/control/account.ts';
import {
  apiBaseUrl,
  ControlClient,
  DEFAULT_BASE_URL,
  NortifApiError,
  parseBaseUrl,
  parseRetryAfter,
  TOKENS_PAGE,
} from '../src/control/api.ts';
import { type LiveMessage, StationStream } from '../src/control/live.ts';
import { azimuthDiff, Shaper } from '../src/control/shaper.ts';
import { type SseEvent, SseParser } from '../src/control/sse.ts';
import { DRIVE, type Fake, STATION, sleep, startFake, TOKEN, waitFor } from './fake-control.ts';

describe('SseParser', () => {
  it('parses events split across chunks, with CRLF, comments and several data lines', () => {
    const events: SseEvent[] = [];
    const p = new SseParser((e) => events.push(e));
    p.push(': keep-alive\r\n\r\nid: 7\r\nevent: sta');
    p.push('te\r\ndata: {"a":\r');
    p.push('\ndata: 1}\r\n\r\ndata: plain\n\n');
    assert.deepEqual(events, [
      { event: 'state', data: '{"a":\n1}', id: '7' },
      { event: 'message', data: 'plain', id: '7' },
    ]);
    assert.equal(p.lastEventId, '7');
  });

  it('reports retry and ignores events without data', () => {
    let retry = 0;
    const events: SseEvent[] = [];
    const p = new SseParser(
      (e) => events.push(e),
      (ms) => {
        retry = ms;
      },
    );
    p.push('retry: 5000\nevent: x\n\n');
    assert.equal(retry, 5000);
    assert.equal(events.length, 0);
  });
});

describe('Shaper', () => {
  const S = 1000;

  it('sends the first move at once with the time left', () => {
    const s = new Shaper();
    assert.equal(s.requestMove({ az: 90 }, 0), 'queued');
    assert.deepEqual(s.poll(3 * S), {
      kind: 'send',
      action: { kind: 'rotate', target: { az: 90 }, expiresInS: 7, requestedAt: 0 },
    });
  });

  it('merges a target within the deadband while the move is under way', () => {
    const s = new Shaper();
    s.requestMove({ az: 90 }, 0);
    s.poll(0);
    assert.equal(s.requestMove({ az: 90.5 }, 3 * S), 'merged');
    assert.equal(s.requestMove({ az: 95 }, 3 * S), 'queued');
  });

  it('measures the deadband across north', () => {
    assert.ok(Math.abs(azimuthDiff(359.6, 0.2) - 0.6) < 1e-9);
    const s = new Shaper();
    s.requestMove({ az: 359.6 }, 0);
    s.poll(0);
    assert.equal(s.requestMove({ az: 0.2 }, S), 'merged');
  });

  it('sends an elevation alone', () => {
    const s = new Shaper();
    assert.equal(s.requestMove({ el: 30 }, 0), 'queued');
    const r = s.poll(0);
    assert.deepEqual(r.kind === 'send' && r.action.kind === 'rotate' && r.action.target, { el: 30 });
  });

  it('merges a waiting move axis by axis: an azimuth then an elevation go out together', () => {
    const s = new Shaper({ minIntervalMs: 2 * S });
    s.requestMove({ az: 10 }, 0);
    s.poll(0);
    s.requestMove({ az: 120 }, 100);
    s.requestMove({ el: 30 }, 200);
    assert.equal(s.poll(1000).kind, 'idle');
    const r = s.poll(2 * S);
    assert.deepEqual(r.kind === 'send' && r.action.kind === 'rotate' && r.action.target, { az: 120, el: 30 });
    s.requestMove({ az: 200, el: 40 }, 2100);
    s.requestMove({ az: 210 }, 2200);
    const r2 = s.poll(4 * S);
    assert.deepEqual(r2.kind === 'send' && r2.action.kind === 'rotate' && r2.action.target, { az: 210, el: 40 });
  });

  it('applies the deadband to the axes a target names', () => {
    const s = new Shaper();
    s.requestMove({ az: 120, el: 30 }, 0);
    s.poll(0);
    assert.equal(s.requestMove({ el: 30.4 }, S), 'merged');
    assert.equal(s.requestMove({ az: 120.5 }, S), 'merged');
    assert.equal(s.requestMove({ el: 35 }, S), 'queued');
  });

  it('keeps one move per interval and sends the latest', () => {
    const s = new Shaper({ minIntervalMs: 2 * S });
    s.requestMove({ az: 10 }, 0);
    assert.equal(s.poll(0).kind, 'send');
    s.requestMove({ az: 20 }, 100);
    s.requestMove({ az: 30 }, 200);
    assert.equal(s.poll(S).kind, 'idle');
    assert.equal(s.nextWake(S), 2 * S);
    const r = s.poll(2 * S);
    assert.equal(r.kind === 'send' && r.action.kind === 'rotate' && r.action.target.az, 30);
  });

  it('sends stop first and clears the pending move', () => {
    const s = new Shaper();
    s.requestMove({ az: 10 }, 0);
    s.poll(0);
    s.requestMove({ az: 50 }, 100);
    s.requestStop();
    assert.deepEqual(s.poll(200), { kind: 'send', action: { kind: 'stop' } });
    assert.equal(s.poll(5 * S).kind, 'idle');
  });

  it('drops moves past their deadline, never sends them late', () => {
    const s = new Shaper({ deadlineMs: 10 * S });
    s.requestMove({ az: 10 }, 0);
    s.poll(0);
    s.requestMove({ az: 50 }, S);
    s.rateLimited({ kind: 'rotate', target: { az: 60 }, expiresInS: 10, requestedAt: S }, 30 * S, S);
    assert.deepEqual(s.poll(11 * S), { kind: 'expired', target: { az: 50 } });
  });

  it('retries a rate-limited move after Retry-After unless replaced', () => {
    const s = new Shaper();
    s.requestMove({ az: 10 }, 0);
    const r = s.poll(0);
    assert.equal(r.kind, 'send');
    if (r.kind !== 'send') return;
    s.rateLimited(r.action, 3 * S, 0);
    assert.equal(s.poll(2 * S).kind, 'idle');
    const again = s.poll(3 * S);
    assert.equal(again.kind === 'send' && again.action.kind === 'rotate' && again.action.target.az, 10);
  });

  it('sends stop at once even during a 429 back-off', () => {
    const s = new Shaper();
    s.requestMove({ az: 10 }, 0);
    const r = s.poll(0);
    if (r.kind === 'send') s.rateLimited(r.action, 30 * S, 0);
    s.requestStop();
    assert.deepEqual(s.poll(S), { kind: 'send', action: { kind: 'stop' } });
  });

  it('sends a repeated target again once the deadline passed and the rotator is not there', () => {
    const s = new Shaper();
    s.requestMove({ az: 10 }, 0);
    s.poll(0);
    assert.equal(s.requestMove({ az: 10 }, 20 * S, { az: 200 }), 'queued');
    assert.equal(s.requestMove({ az: 10 }, 20 * S, { az: 10 }), 'queued');
    const s2 = new Shaper();
    s2.requestMove({ az: 10 }, 0);
    s2.poll(0);
    assert.equal(s2.requestMove({ az: 10 }, 20 * S, { az: 10.2 }), 'merged');
  });

  it('compares the elevation too', () => {
    const s = new Shaper();
    s.requestMove({ az: 10, el: 20 }, 0);
    s.poll(0);
    assert.equal(s.requestMove({ az: 10, el: 20.5 }, S), 'merged');
    assert.equal(s.requestMove({ az: 10, el: 30 }, S), 'queued');
  });
});

describe('ControlClient', () => {
  let fake: Fake;
  before(async () => {
    fake = await startFake();
  });
  after(() => fake.close());

  it('uses the default address unless NORTIF_API_URL is set on the computer', () => {
    const saved = process.env.NORTIF_API_URL;
    try {
      delete process.env.NORTIF_API_URL;
      assert.equal(apiBaseUrl(), DEFAULT_BASE_URL);
      process.env.NORTIF_API_URL = 'https://staging.example';
      assert.equal(apiBaseUrl(), 'https://staging.example');
    } finally {
      if (saved === undefined) delete process.env.NORTIF_API_URL;
      else process.env.NORTIF_API_URL = saved;
    }
  });

  it('uses the API host that exists before launch, and the tokens page of the same Nortif Control', () => {
    assert.equal(DEFAULT_BASE_URL, 'https://staging-api.nortif.com');
    assert.equal(new URL(TOKENS_PAGE).hostname, new URL(DEFAULT_BASE_URL).hostname.replace(/api/, 'control'));
  });

  it('refuses plain http except to this computer', () => {
    assert.throws(() => parseBaseUrl('http://api.nortif.com'), NortifApiError);
    assert.throws(() => parseBaseUrl('https://user:pw@api.nortif.com'), NortifApiError);
    assert.equal(parseBaseUrl('http://127.0.0.1:1234/').origin, 'http://127.0.0.1:1234');
    assert.equal(parseBaseUrl('http://control.localhost').hostname, 'control.localhost');
    assert.equal(parseBaseUrl('https://api.nortif.com/').href, 'https://api.nortif.com/');
  });

  it('reads Retry-After in seconds', () => {
    assert.equal(parseRetryAfter('3'), 3000);
    assert.equal(parseRetryAfter(null), undefined);
  });

  it('names itself in the user agent', () => {
    const c = new ControlClient({ baseUrl: fake.url, token: TOKEN });
    assert.match(c.headers()['user-agent'], /^nortif-stream-deck\/\d+\.\d+\.\d+$/);
  });

  it('reads the account, stations, devices and a Drive', async () => {
    const c = new ControlClient({ baseUrl: fake.url, token: TOKEN });
    assert.deepEqual(await c.me(), { name: 'Alex Smith', callsign: 'N0CALL' });
    assert.equal((await c.stations())[0].name, 'Home');
    assert.deepEqual(
      (await c.stationDevices(STATION)).map((d) => d.type),
      ['drive', 'sense'],
    );
    assert.equal((await c.device(DRIVE)).name, 'Tower');
    assert.equal((await c.deviceState(DRIVE)).telemetry?.rotators?.[0].position_deg, 100);
  });

  it('sends commands with an Idempotency-Key and the token only in the header', async () => {
    const c = new ControlClient({ baseUrl: fake.url, token: TOKEN });
    const cmd = await c.sendCommand(DRIVE, { name: 'rotate', args: { ch: 1, deg: 45 } });
    assert.equal(cmd.status, 'sent');
    const last = fake.state.commands.at(-1);
    assert.match(last?.idempotencyKey ?? '', /^[0-9a-f-]{36}$/);
    assert.deepEqual(last?.body, { name: 'rotate', args: { ch: 1, deg: 45 } });
  });

  it('turns problem details into NortifApiError', async () => {
    const c = new ControlClient({ baseUrl: fake.url, token: 'nt_wrong' });
    await assert.rejects(c.me(), (e) => e instanceof NortifApiError && e.status === 401 && e.code === 'unauthorized');
    fake.state.next429 = 1;
    const ok = new ControlClient({ baseUrl: fake.url, token: TOKEN });
    await assert.rejects(
      ok.sendCommand(DRIVE, { name: 'stop' }),
      (e) => e instanceof NortifApiError && e.status === 429 && e.retryAfterMs === 1000,
    );
  });

  it('never puts the token in an error, whatever went wrong', async () => {
    const refused = new ControlClient({ baseUrl: fake.url, token: 'nt_test_refused_0042' }); // gitleaks:allow (made-up test token)
    const unreachable = new ControlClient({ baseUrl: 'http://127.0.0.1:9', token: 'nt_test_unreachable_0042' }); // gitleaks:allow (made-up test token)
    for (const [client, token] of [
      [refused, 'nt_test_refused_0042'],
      [unreachable, 'nt_test_unreachable_0042'],
    ] as const) {
      const e = await client.me().then(
        () => assert.fail('should fail'),
        (err: unknown) => err,
      );
      assert.ok(e instanceof NortifApiError);
      assert.ok(!JSON.stringify({ ...e, message: e.message, stack: e.stack }).includes(token), e.message);
    }
  });
});

describe('StationStream', () => {
  let fake: Fake;
  before(async () => {
    fake = await startFake();
  });
  after(() => fake.close());

  it('replays the cache to a late subscriber, reconnects with Last-Event-ID and closes after the last one', async () => {
    const client = new ControlClient({ baseUrl: fake.url, token: TOKEN });
    const stream = new StationStream({ client, stationId: STATION });
    const a: LiveMessage[] = [];
    const offA = stream.subscribe((m) => a.push(m));
    await waitFor(() => a.some((m) => m.type === 'state'));
    const b: LiveMessage[] = [];
    const offB = stream.subscribe((m) => b.push(m));
    assert.deepEqual(
      b.map((m) => m.type),
      ['link', 'status', 'state'],
    );
    assert.equal(fake.state.liveOpen, 1);
    fake.dropLive();
    await waitFor(() => fake.state.liveRequests === 2 && stream.link.link === 'live', 4000);
    assert.equal(fake.state.lastEventIds[0], undefined);
    assert.equal(fake.state.lastEventIds[1], '2');
    offA();
    offB();
    await waitFor(() => fake.state.liveOpen === 0);
    assert.equal(fake.state.maxLiveOpen, 1);
  });

  it('stops retrying when the token is refused', async () => {
    const client = new ControlClient({ baseUrl: fake.url, token: 'nt_wrong' });
    const stream = new StationStream({ client, stationId: STATION });
    const before = fake.state.liveRequests;
    const seen: LiveMessage[] = [];
    const off = stream.subscribe((m) => seen.push(m));
    await waitFor(() => seen.some((m) => m.type === 'link' && m.link === 'unauthorized'));
    await sleep(1500);
    assert.equal(fake.state.liveRequests - before, 1);
    off();
  });
});

describe('Account', () => {
  let fake: Fake;
  before(async () => {
    fake = await startFake();
  });
  after(() => fake.close());

  it('shares one live stream per station between all its keys, and closes it with the account', async () => {
    const account = new Account({ token: TOKEN, baseUrl: fake.url });
    const s1 = account.stream(STATION);
    assert.equal(account.stream(STATION), s1);
    const seen: LiveMessage[] = [];
    s1.subscribe((m) => seen.push(m));
    account.stream(STATION).subscribe(() => {});
    await waitFor(() => seen.some((m) => m.type === 'state'));
    assert.equal(fake.state.liveOpen, 1);
    await account.close();
    await waitFor(() => fake.state.liveOpen === 0);
    assert.equal(fake.state.maxLiveOpen, 1);
  });
});
