// The built plugin (bin/plugin.js) end to end: an emulated Stream Deck app (stream-deck-host.ts) starts it, gives it
// the token and three keys, presses them, and the fake Control receives the commands. The other tests import the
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

test('keys show the Drive and send Preset, Bearing and Stop to Nortif Control', async (t) => {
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
  };
  const event = (name: string, kind: keyof typeof keys, column: number) => ({
    event: name,
    action: `com.nortif.rotator.${kind}`,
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
    m.event === 'setImage' && m.context === context && svgOf(m).includes(text);
  await host.waitFor(image('key-preset', '>Europe<'));
  await host.waitFor(image('key-bearing', '200° · 30°'));
  await host.waitFor(image('key-stop', '>Tower<'));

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

  // No key ever showed an alert, and the token is nowhere the plugin writes: messages to Stream Deck and its logs.
  assert.equal(host.received.filter((m) => m.event === 'showAlert').length, 0);
  assert.ok(!JSON.stringify(host.received).includes(TOKEN));
  const logs = join(dir, 'logs');
  const logText = existsSync(logs)
    ? readdirSync(logs)
        .map((f) => readFileSync(join(logs, f), 'utf8'))
        .join('\n')
    : '';
  assert.ok(!logText.includes(TOKEN));
});
