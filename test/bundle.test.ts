// The built plugin (bin/plugin.js) end to end: an emulated Stream Deck app (stream-deck-host.ts) starts it, gives it
// the token and a key of every action, presses them, and the fake Control receives the commands. The other tests import the
// TypeScript sources: only these catch a bundle that fails to load or an action that is not wired to its key.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { DRIVE, DRIVE_CONFIG, STATION, startFake, TOKEN } from './fake-control.ts';
import { DEVICE, type Message, PLUGIN_UUID, StreamDeckHost, svgOf } from './stream-deck-host.ts';

const dir = 'com.nortif.rotator.sdPlugin';

before(() => {
  execFileSync(process.execPath, ['build.mjs'], { stdio: 'ignore' });
});

test('the bundle loads under Node.js and registers with Stream Deck', async (t) => {
  const host = await StreamDeckHost.start(dir);
  t.after(() => host.close());
  assert.deepEqual(host.received[0], { event: 'registerPlugin', uuid: PLUGIN_UUID });
});

test('keys show the Drive and send Preset, Bearing, Turn, Parking, Keypad and Stop to Nortif Control', async (t) => {
  const fake = await startFake();
  fake.state.config = structuredClone(DRIVE_CONFIG);
  fake.state.simulate = true;
  fake.state.speedDegS = 900;
  const host = await StreamDeckHost.start(dir, { NORTIF_API_URL: fake.url });
  t.after(async () => {
    host.close();
    await fake.close();
  });

  // Stream Deck answers the plugin's request for the global settings, which hold the token.
  const request = await host.waitFor((m) => m.event === 'getGlobalSettings');
  host.send({ event: 'didReceiveGlobalSettings', id: request.id, payload: { settings: { token: TOKEN } } });

  const keys = {
    preset: { station: STATION, drive: DRIVE, preset: 'p1' },
    bearing: { station: STATION, drive: DRIVE, azimuth: '200', elevation: '30' },
    stop: { station: STATION, drive: DRIVE },
    turn: { station: STATION, drive: DRIVE, direction: 'right', step: '10' },
    parking: { station: STATION, drive: DRIVE },
    position: { station: STATION, drive: DRIVE },
    digit: { key: '7' },
    go: { station: STATION, drive: DRIVE, key: 'go' },
  };
  const ACTION: Record<string, string> = { digit: 'keypad', go: 'keypad' };
  const event = (name: string, kind: keyof typeof keys, column: number) => ({
    event: name,
    action: `com.nortif.rotator.${ACTION[kind] ?? kind}`,
    context: `key-${kind}`,
    device: DEVICE,
    payload: { controller: 'Keypad', coordinates: { column, row: 0 }, isInMultiAction: false, settings: keys[kind] },
  });
  const kinds = Object.keys(keys) as (keyof typeof keys)[];
  kinds.forEach((kind, i) => {
    host.send(event('willAppear', kind, i));
  });

  // Each key draws the Drive once the plugin has read it from Nortif Control.
  const image = (context: string, text: string) => (m: Message) =>
    m.event === 'setImage' && m.context === context && (svgOf(m).match(/<desc>([^<]*)</)?.[1] ?? '') === text;
  await host.waitFor(image('key-preset', 'AZ | Europe | 45°'));
  await host.waitFor(image('key-bearing', 'AZ | 200° | S · 30°'));
  await host.waitFor(image('key-stop', 'STOP'));
  await host.waitFor(image('key-turn', '100°'));
  await host.waitFor(image('key-parking', 'AZ | EL | Parking | 0° · 0°'));
  await host.waitFor(image('key-position', 'AZ | 100° | EL | 10°'));
  await host.waitFor(image('key-digit', '7'));
  await host.waitFor(image('key-go', 'AZ | — | GO'));

  const sent = (name: string) => () => fake.state.commands.find((c) => c.body.name === name)?.body;
  const until = async <T>(get: () => T | undefined, what: string): Promise<T> => {
    for (let i = 0; i < 100; i++) {
      const v = get();
      if (v !== undefined) return v;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`${what} never arrived; plugin stderr: ${host.stderr}`);
  };

  host.send(event('keyDown', 'preset', 0));
  host.send(event('keyUp', 'preset', 0));
  assert.deepEqual((await until(sent('goto_preset'), 'goto_preset')).args, { preset: 'p1' });

  host.send(event('keyDown', 'bearing', 1));
  host.send(event('keyUp', 'bearing', 1));
  const rotate = await until(sent('rotate'), 'rotate');
  assert.deepEqual(rotate.args, {
    targets: [
      { ch: 1, deg: 200 },
      { ch: 2, deg: 30 },
    ],
  });

  host.send(event('keyDown', 'stop', 2));
  host.send(event('keyUp', 'stop', 2));
  await until(sent('stop'), 'stop');

  const all = (name: string) => fake.state.commands.filter((c) => c.body.name === name).map((c) => c.body.args);
  const count = async (name: string, n: number) => {
    await until(() => (all(name).length >= n ? true : undefined), `${n} ${name}`);
  };

  host.send(event('keyDown', 'parking', 4));
  host.send(event('keyUp', 'parking', 4));
  await count('goto_preset', 2);
  assert.deepEqual(all('goto_preset').at(-1), { preset: 'p3' });

  // One short press of Turn: one step clockwise from the live azimuth.
  await new Promise((r) => setTimeout(r, 1200));
  const turned = all('rotate').length;
  host.send(event('keyDown', 'turn', 3));
  host.send(event('keyUp', 'turn', 3));
  await count('rotate', turned + 1);

  // Two Keypad keys of the same Stream Deck: 7 then Go.
  await new Promise((r) => setTimeout(r, 1200));
  const before = all('rotate').length;
  host.send(event('keyDown', 'digit', 6));
  host.send(event('keyUp', 'digit', 6));
  await host.waitFor(image('key-go', 'AZ | 7° | GO'));
  host.send(event('keyDown', 'go', 7));
  host.send(event('keyUp', 'go', 7));
  await count('rotate', before + 1);
  assert.deepEqual(all('rotate').at(-1), { ch: 1, deg: 7 });
  // While its move runs, Go is a Stop key: a press stops the Drive.
  await host.waitFor(image('key-go', 'AZ | STOP | → 7°'));
  const stops = all('stop').length;
  host.send(event('keyDown', 'go', 7));
  host.send(event('keyUp', 'go', 7));
  await count('stop', stops + 1);
  assert.equal(all('rotate').length, before + 1, 'no second move');

  // No key ever showed an alert, and the token is nowhere the plugin writes: messages to Stream Deck and its logs. Only
  // the global settings hold it (Stream Deck keeps them securely), written back with the Drive for all keys.
  assert.equal(host.received.filter((m) => m.event === 'showAlert').length, 0);
  const others = host.received.filter((m) => m.event !== 'setGlobalSettings');
  assert.ok(!JSON.stringify(others).includes(TOKEN));
  const logs = join(dir, 'logs');
  const logText = existsSync(logs)
    ? readdirSync(logs)
        .map((f) => readFileSync(join(logs, f), 'utf8'))
        .join('\n')
    : '';
  assert.ok(!logText.includes(TOKEN));
});

test('the keys of a bundled profile work without setup: the Drive for all keys, presets by position, Next page', async (t) => {
  const fake = await startFake();
  const config = structuredClone(DRIVE_CONFIG) as unknown as { presets: Record<string, unknown>[] };
  // the Drive's second preset follows the Moon: its key starts the tracking
  config.presets.splice(1, 0, { id: 'p7', name: 'Moon', follow: { id: 'c_moon', az_ch: 1, el_ch: 2 } });
  fake.state.config = config;
  const host = await StreamDeckHost.start(dir, { NORTIF_API_URL: fake.url });
  t.after(async () => {
    host.close();
    await fake.close();
  });
  const request = await host.waitFor((m) => m.event === 'getGlobalSettings');
  host.send({ event: 'didReceiveGlobalSettings', id: request.id, payload: { settings: { token: TOKEN } } });

  // The account has one Drive: the plugin keeps it as the Drive for all keys, next to the token.
  const saved = await host.waitFor((m) => m.event === 'setGlobalSettings');
  assert.deepEqual(saved.payload, { token: TOKEN, allKeys: `${STATION}:${DRIVE}` });

  const keys = { preset: { preset: 'slot1' }, page: { to: 'presets', page: '1' } };
  const event = (name: string, kind: keyof typeof keys, column: number) => ({
    event: name,
    action: `com.nortif.rotator.${kind}`,
    context: `key-${kind}`,
    device: DEVICE,
    payload: { controller: 'Keypad', coordinates: { column, row: 0 }, isInMultiAction: false, settings: keys[kind] },
  });
  host.send(event('willAppear', 'preset', 0));
  host.send(event('willAppear', 'page', 4));
  const image = (context: string, text: string) => (m: Message) =>
    m.event === 'setImage' && m.context === context && (svgOf(m).match(/<desc>([^<]*)</)?.[1] ?? '') === text;
  await host.waitFor(image('key-preset', 'AZ | Europe | 45°'));
  await host.waitFor(image('key-page', 'Presets'));

  host.send(event('keyDown', 'page', 4));
  host.send(event('keyUp', 'page', 4));
  const switched = await host.waitFor((m) => m.event === 'switchToProfile');
  assert.deepEqual(
    { device: switched.device, payload: switched.payload },
    { device: DEVICE, payload: { profile: 'profiles/Nortif', page: 1 } },
  );

  host.send(event('keyDown', 'preset', 0));
  host.send(event('keyUp', 'preset', 0));
  for (let i = 0; i < 100 && fake.state.commands.length === 0; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(fake.state.commands[0]?.body, { name: 'goto_preset', args: { preset: 'p1' } });

  const moon = (name: string) => ({
    ...event(name, 'preset', 1),
    context: 'key-moon',
    payload: { ...event(name, 'preset', 1).payload, settings: { preset: 'slot2' } },
  });
  host.send(moon('willAppear'));
  await host.waitFor(image('key-moon', 'AZ | EL | Moon'));
  host.send(moon('keyDown'));
  host.send(moon('keyUp'));
  for (let i = 0; i < 100 && fake.state.trackings.length === 0; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(fake.state.trackings, [{ body: 'moon', az_ch: 1, el_ch: 2 }]);
  assert.equal(fake.state.commands.length, 1);
});
