// Tests of the Mover, ported from the nortif-rotate tests of @nortif/node-red (test/nodes.test.js).

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Account } from '../src/control/account.ts';
import { MoveError, Mover, type MoverEvent, type MoverOptions } from '../src/control/mover.ts';
import { DRIVE, type Fake, STATION, sleep, startFake, TOKEN, waitFor } from './fake-control.ts';

describe('Mover', () => {
  let fake: Fake;
  let account: Account;
  let mover: Mover | undefined;
  let events: MoverEvent[];

  beforeEach(async () => {
    fake = await startFake();
    account = new Account({ token: TOKEN, baseUrl: fake.url });
    events = [];
  });

  afterEach(async () => {
    mover?.close();
    mover = undefined;
    await account.close();
    await fake.close();
  });

  function start(options: Partial<MoverOptions> = {}): Mover {
    mover = new Mover({
      client: account.client,
      stream: account.stream(STATION),
      deviceId: DRIVE,
      azimuthChannel: 1,
      elevationChannel: null,
      shaper: { minIntervalMs: 1000 },
      onEvent: (e) => events.push(e),
      ...options,
    });
    return mover;
  }

  const args = () => fake.state.commands.map((c) => c.body.args);

  it('sends a move at once, then only the latest one after the interval', async () => {
    const m = start();
    await waitFor(() => fake.state.liveRequests === 1);
    m.move({ az: 10 });
    await waitFor(() => fake.state.commands.length === 1);
    for (const az of [20, 30, 40, -10]) m.move({ az });
    await waitFor(() => fake.state.commands.length === 2, 3000);
    assert.deepEqual(fake.state.commands[0].body, { name: 'rotate', args: { ch: 1, deg: 10 }, expires_in_s: 10 });
    assert.equal(fake.state.commands[1].body.args?.deg, 350);
    assert.ok(fake.state.commands[1].at - fake.state.commands[0].at >= 950);
    await sleep(300);
    assert.equal(fake.state.commands.length, 2);
    assert.equal(events.filter((e) => e.type === 'sent').length, 2);
    await waitFor(() => events.filter((e) => e.type === 'final' && e.command.status === 'done').length === 2);
  });

  it('reports a superseded move as such, not as an error', async () => {
    fake.state.finish = { status: 'failed', code: 'superseded' };
    const m = start();
    await waitFor(() => fake.state.liveRequests === 1);
    m.move({ az: 10 });
    await waitFor(() => events.some((e) => e.type === 'final'));
    const final = events.find((e) => e.type === 'final');
    assert.ok(final?.type === 'final' && final.superseded);
    assert.ok(!events.some((e) => e.type === 'error'));
  });

  it('moves azimuth and elevation as one command', async () => {
    start({ elevationChannel: 2 }).move({ az: 120, el: 30 });
    await waitFor(() => fake.state.commands.length === 1);
    assert.deepEqual(args()[0], {
      targets: [
        { ch: 1, deg: 120 },
        { ch: 2, deg: 30 },
      ],
    });
  });

  it('moves the elevation alone', async () => {
    start({ elevationChannel: 2 }).move({ el: 30 });
    await waitFor(() => fake.state.commands.length === 1);
    assert.deepEqual(args()[0], { ch: 2, deg: 30 });
  });

  it('sends one rotate per rotator to a Drive that refuses both in one command (409)', async () => {
    fake.state.targetsSupported = false;
    const m = start({ elevationChannel: 2 });
    m.move({ az: 200, el: 45 });
    await waitFor(() => fake.state.commands.length === 2);
    m.move({ az: 210, el: 40 });
    await waitFor(() => fake.state.commands.length === 4, 4000);
    assert.deepEqual(args(), [
      { ch: 1, deg: 200 },
      { ch: 2, deg: 45 },
      { ch: 1, deg: 210 },
      { ch: 2, deg: 40 },
    ]);
    assert.ok(!events.some((e) => e.type === 'error'), JSON.stringify(events));
  });

  it('keeps one command for both rotators after a device_offline 409', async () => {
    fake.state.commandFail = { status: 409, code: 'device_offline' };
    const m = start({ elevationChannel: 2 });
    m.move({ az: 200, el: 45 });
    await waitFor(() => events.some((e) => e.type === 'error'));
    const error = events.find((e) => e.type === 'error');
    assert.ok(error?.type === 'error');
    assert.equal((error.error as { code?: string }).code, 'device_offline');
    fake.state.commandFail = null;
    m.move({ az: 210, el: 40 });
    await waitFor(() => fake.state.commands.length === 1, 4000);
    assert.deepEqual(args()[0], {
      targets: [
        { ch: 1, deg: 210 },
        { ch: 2, deg: 40 },
      ],
    });
  });

  it('joins an azimuth and an elevation picked within the interval into one move', async () => {
    const m = start({ elevationChannel: 2, shaper: { minIntervalMs: 2000 } });
    m.move({ az: 10 });
    await waitFor(() => fake.state.commands.length === 1);
    m.move({ az: 120 });
    m.move({ el: 30 });
    await sleep(300);
    assert.equal(fake.state.commands.length, 1, 'the interval holds the second move');
    await waitFor(() => fake.state.commands.length === 2, 4000);
    assert.deepEqual(args()[1], {
      targets: [
        { ch: 1, deg: 120 },
        { ch: 2, deg: 30 },
      ],
    });
  });

  it('sends stop first and drops the waiting move', async () => {
    const m = start({ shaper: { minIntervalMs: 5000 } });
    m.move({ az: 10 });
    await waitFor(() => fake.state.commands.length === 1);
    m.move({ az: 90 });
    await m.stop();
    await waitFor(() => fake.state.commands.length === 2);
    assert.deepEqual(fake.state.commands[1].body, { name: 'stop', args: { ch: 1 } });
    await sleep(500);
    assert.equal(fake.state.commands.length, 2);
  });

  it('stops both rotators of an az/el pair', async () => {
    await start({ elevationChannel: 2 }).stop();
    await waitFor(() => fake.state.commands.length === 1);
    assert.deepEqual(fake.state.commands[0].body, { name: 'stop', args: {} });
  });

  it('waits for Retry-After after a 429 and sends the move again', async () => {
    fake.state.next429 = 1;
    const started = Date.now();
    start().move({ az: 45 });
    await waitFor(() => fake.state.commands.length === 1, 3000);
    assert.equal(fake.state.commands[0].body.args?.deg, 45);
    assert.ok(Date.now() - started >= 950);
    assert.ok(events.some((e) => e.type === 'rate_limited' && e.retryAfterMs === 1000));
  });

  it('sends a preset at once and drops a waiting move', async () => {
    const m = start({ shaper: { minIntervalMs: 5000 } });
    m.move({ az: 10 });
    await waitFor(() => fake.state.commands.length === 1);
    m.move({ az: 90 });
    const sent = await m.preset('Europe');
    assert.equal(sent.status, 'sent');
    assert.deepEqual(fake.state.commands[1].body, { name: 'goto_preset', args: { preset: 'Europe' } });
    await sleep(500);
    assert.equal(fake.state.commands.length, 2);
  });

  it('reports a refused preset as an error and throws it', async () => {
    fake.state.commandFail = { status: 409, code: 'device_offline' };
    await assert.rejects(start().preset('Europe'), (e: { code?: string }) => e.code === 'device_offline');
    assert.ok(events.some((e) => e.type === 'error'));
  });

  it('refuses a target it cannot send before sending anything', () => {
    const az = start();
    assert.throws(
      () => az.move({}),
      (e) => e instanceof MoveError && e.code === 'bad_target',
    );
    assert.throws(
      () => az.move({ az: Number.NaN }),
      (e) => e instanceof MoveError && e.code === 'bad_target',
    );
    assert.throws(
      () => az.move({ el: 30 }),
      (e) => e instanceof MoveError && e.code === 'no_elevation',
    );
    az.close();
    const azel = start({ elevationChannel: 2 });
    assert.throws(
      () => azel.move({ el: 181 }),
      (e) => e instanceof MoveError && e.code === 'bad_elevation',
    );
    assert.throws(
      () => azel.move({ el: -1 }),
      (e) => e instanceof MoveError && e.code === 'bad_elevation',
    );
    assert.equal(fake.state.commands.length, 0);
  });

  it('reads the live position for the deadband', async () => {
    const m = start();
    await waitFor(() => m.position() !== undefined);
    assert.deepEqual(m.position(), { az: 100 });
  });
});
