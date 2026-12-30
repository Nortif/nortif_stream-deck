// Tests of the keys against the fake Nortif Control: the account, the inspector lists, and each key's look and press.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { KeyView } from '../src/draw.ts';
import { Hub } from '../src/hub.ts';
import { type InspectorMessage, refresh } from '../src/inspector.ts';
import { KeyController, type KeyText } from '../src/key.ts';
import type { BearingSettings, PresetSettings } from '../src/settings.ts';
import { DRIVE, DRIVE_CONFIG, type Fake, STATION, sleep, startFake, TOKEN, waitFor } from './fake-control.ts';

type Settings = PresetSettings & BearingSettings;

describe('keys', () => {
  let fake: Fake;
  let hub: Hub;
  const keys: KeyController[] = [];

  beforeEach(async () => {
    fake = await startFake();
    fake.state.config = structuredClone(DRIVE_CONFIG);
    fake.state.simulate = true;
    fake.state.speedDegS = 900;
    hub = new Hub({ baseUrl: fake.url });
  });

  afterEach(async () => {
    for (const k of keys.splice(0)) k.dispose();
    await hub.close();
    await fake.close();
  });

  /** A key with a host that records its images and alerts; texts are their keys. */
  function key(kind: KeyView['kind'], settings: Settings) {
    const host = { images: [] as string[], alerts: 0 };
    const controller = new KeyController({
      kind,
      hub,
      host: {
        setImage: async (image) => {
          host.images.push(image);
        },
        showAlert: async () => {
          host.alerts += 1;
        },
      },
      settings,
      translate: (k: KeyText) => `[${k}]`,
    });
    keys.push(controller);
    return { controller, host, svg: () => Buffer.from(host.images.at(-1)?.split(',')[1] ?? '', 'base64').toString() };
  }

  const drive = { station: STATION, drive: DRIVE };
  const live = (c: KeyController) => waitFor(() => c.view().state !== 'message');
  const commands = () => fake.state.commands.map((c) => c.body);

  it('checks the token: signed in, refused, unreachable', async () => {
    await hub.setToken(TOKEN);
    assert.deepEqual(hub.status, { state: 'ok', name: 'Alex Smith', callsign: 'N0CALL' });
    await hub.setToken('nt_test_refused_0042'); // gitleaks:allow
    assert.equal(hub.status.state, 'refused');
    await hub.setToken(undefined);
    assert.equal(hub.status.state, 'none');
    const nowhere = new Hub({ baseUrl: 'http://127.0.0.1:9' });
    await nowhere.setToken(TOKEN);
    assert.equal(nowhere.status.state, 'unreachable');
    await nowhere.close();
  });

  it('asks for a token, then to be set up, then shows the preset live', async () => {
    const k = key('preset', {});
    assert.equal(k.controller.view().message, '[noToken]');
    await hub.setToken(TOKEN);
    assert.equal(k.controller.view().message, '[setUp]');
    k.controller.setSettings({ ...drive, preset: 'p1' });
    await live(k.controller);
    const view = k.controller.view();
    assert.equal(view.label, 'Europe');
    assert.equal(view.target, 45);
    assert.equal(view.azimuth, 100);
    assert.equal(view.state, 'ready');
    await waitFor(() => k.svg().includes('>Europe<'));
  });

  it('a preset that no longer exists asks to be set up', async () => {
    await hub.setToken(TOKEN);
    const k = key('preset', { ...drive, preset: 'gone' });
    await sleep(300);
    assert.equal(k.controller.view().message, '[setUp]');
    await k.controller.press();
    assert.equal(k.host.alerts, 1);
    assert.equal(fake.state.commands.length, 0);
  });

  it('Preset sends goto_preset and shows the target reached', async () => {
    await hub.setToken(TOKEN);
    const k = key('preset', { ...drive, preset: 'p2' });
    await live(k.controller);
    await k.controller.press();
    assert.deepEqual(commands(), [{ name: 'goto_preset', args: { preset: 'p2' } }]);
    await waitFor(() => k.controller.view().state === 'at', 3000);
    assert.equal(fake.state.position, 300);
    assert.equal(fake.state.elevation, 10);
    await waitFor(() => k.svg().includes('fill="#033861"'), 1000);
    assert.equal(k.host.alerts, 0);
  });

  it('Bearing moves the azimuth and elevation rotators together', async () => {
    await hub.setToken(TOKEN);
    const k = key('bearing', { ...drive, azimuth: '120', elevation: '20,5' });
    await live(k.controller);
    assert.equal(k.controller.view().label, '120° · 20.5°');
    await k.controller.press();
    await waitFor(() => commands().length === 1);
    assert.deepEqual(commands()[0], {
      name: 'rotate',
      args: {
        targets: [
          { ch: 1, deg: 120 },
          { ch: 2, deg: 20.5 },
        ],
      },
      expires_in_s: 10,
    });
    await waitFor(() => k.controller.view().state === 'at', 3000);
    assert.equal(k.host.alerts, 0);
  });

  it('Bearing with only an elevation leaves the azimuth alone', async () => {
    await hub.setToken(TOKEN);
    const k = key('bearing', { ...drive, elevation: '45' });
    await live(k.controller);
    await k.controller.press();
    await waitFor(() => commands().length === 1);
    // One target: the single-rotator form every Drive firmware takes.
    assert.deepEqual(commands()[0].args, { ch: 2, deg: 45 });
  });

  it('Stop stops the whole Drive and drops a Bearing move still waiting', async () => {
    fake.state.speedDegS = 30;
    await hub.setToken(TOKEN);
    const bearing = key('bearing', { ...drive, azimuth: '200' });
    const stop = key('stop', drive);
    await live(bearing.controller);
    await live(stop.controller);
    assert.equal(stop.controller.view().label, 'Tower');
    await bearing.controller.press();
    await waitFor(() => commands().length === 1);
    await waitFor(() => stop.controller.view().state === 'moving');
    // A second bearing waits for the Mover's interval; Stop must win over it.
    bearing.controller.setSettings({ ...drive, azimuth: '250' });
    await live(bearing.controller);
    await bearing.controller.press();
    await stop.controller.press();
    await waitFor(() => commands().some((c) => c.name === 'stop'));
    assert.deepEqual(commands().at(-1), { name: 'stop', args: {} });
    await sleep(1300);
    assert.deepEqual(
      commands().map((c) => c.name),
      ['rotate', 'stop'],
      'the waiting move is not sent after Stop',
    );
    await waitFor(() => stop.controller.view().state === 'ready');
    assert.equal(bearing.host.alerts, 0, 'a move superseded by Stop is no error');
  });

  it('shows an offline Drive and a fault', async () => {
    await hub.setToken(TOKEN);
    const k = key('stop', drive);
    await live(k.controller);
    fake.push('status', { type: 'status', device_id: DRIVE, online: false, fw_version: '0.1.60' });
    await waitFor(() => k.controller.view().message === '[offline]');
    fake.push('status', { type: 'status', device_id: DRIVE, online: true, fw_version: '0.1.60' });
    fake.push('state', {
      type: 'state',
      device_id: DRIVE,
      state: {
        ts: new Date().toISOString(),
        rotators: [{ ch: 1, state: 'fault', position_deg: 10, target_deg: null, current_a: 0 }],
      },
    });
    await waitFor(() => k.controller.view().message === '[fault]');
  });

  it('a refused token shows on every key and sends nothing', async () => {
    await hub.setToken('nt_test_refused_0042'); // gitleaks:allow
    const k = key('stop', drive);
    assert.equal(k.controller.view().message, '[tokenRefused]');
    await k.controller.press();
    assert.equal(k.host.alerts, 1);
    assert.equal(fake.state.commands.length, 0);
    const doc = k.svg();
    assert.doesNotMatch(doc, /nt_test/);
  });

  it('a command the Drive refuses shows an alert', async () => {
    await hub.setToken(TOKEN);
    fake.state.commandFail = { status: 409, code: 'device_offline' };
    const k = key('preset', { ...drive, preset: 'p1' });
    await live(k.controller);
    await k.controller.press();
    assert.equal(k.host.alerts, 1);
  });

  it('draws at most four images a second', async () => {
    await hub.setToken(TOKEN);
    const k = key('bearing', { ...drive, azimuth: '10' });
    await live(k.controller);
    const before = k.host.images.length;
    for (let i = 0; i < 20; i++) {
      fake.push('state', {
        type: 'state',
        device_id: DRIVE,
        state: {
          ts: new Date().toISOString(),
          rotators: [{ ch: 1, state: 'moving_cw', position_deg: i * 5, target_deg: 10, current_a: 0 }],
        },
      });
      await sleep(25);
    }
    await sleep(300);
    const drawn = k.host.images.length - before;
    assert.ok(drawn >= 1 && drawn <= 4, `${drawn} images in about 0.8 s`);
  });
});

describe('property inspector', () => {
  let fake: Fake;
  let hub: Hub;

  beforeEach(async () => {
    fake = await startFake();
    fake.state.config = structuredClone(DRIVE_CONFIG);
    hub = new Hub({ baseUrl: fake.url });
  });

  afterEach(async () => {
    await hub.close();
    await fake.close();
  });

  async function messages(kind: KeyView['kind'], settings: Settings): Promise<InspectorMessage[]> {
    const sent: InspectorMessage[] = [];
    await refresh(hub, kind, settings, (m) => {
      sent.push(m);
    });
    return sent;
  }

  it('without a token: only the account', async () => {
    const sent = await messages('preset', {});
    assert.equal(sent.length, 1);
    assert.equal(sent[0].event, 'account');
    assert.equal((sent[0] as { state: string }).state, 'none');
  });

  it('lists the stations, Drives and presets', async () => {
    await hub.setToken(TOKEN);
    const sent = await messages('preset', { station: STATION, drive: DRIVE });
    assert.deepEqual(
      sent.map((m) => m.event),
      ['account', 'getStations', 'getDrives', 'getPresets'],
    );
    assert.deepEqual(sent[0], {
      event: 'account',
      state: 'ok',
      name: 'Alex Smith',
      callsign: 'N0CALL',
      tokensPage: 'https://staging-control.nortif.com/account/tokens',
    });
    assert.deepEqual(sent.slice(1), [
      { event: 'getStations', items: [{ label: 'Home (N0CALL)', value: STATION }] },
      { event: 'getDrives', items: [{ label: 'Tower', value: DRIVE }] },
      {
        event: 'getPresets',
        items: [
          { label: 'Europe', value: 'p1' },
          { label: 'USA', value: 'p2' },
          { label: 'Park', value: 'p3' },
        ],
      },
    ]);
  });

  it('tells the Bearing inspector what the Drive has', async () => {
    await hub.setToken(TOKEN);
    const sent = await messages('bearing', { station: STATION, drive: DRIVE });
    assert.deepEqual(sent.at(-2), { event: 'getRotators', items: [{ label: 'Azimuth', value: '1' }] });
    assert.deepEqual(sent.at(-1), { event: 'drive', elevation: true, rotators: 1 });
  });

  it('before a station is chosen: empty Drive list', async () => {
    await hub.setToken(TOKEN);
    const sent = await messages('stop', {});
    assert.deepEqual(sent.at(-1), { event: 'getDrives', items: [] });
  });

  it('a list that cannot be read becomes an error, never the token', async () => {
    await hub.setToken(TOKEN);
    const sent = await messages('preset', { station: STATION, drive: '99999999-9999-4999-8999-999999999999' });
    assert.deepEqual(sent.at(-1), { event: 'error', reason: 'not_found' });
    assert.doesNotMatch(JSON.stringify(sent), new RegExp(TOKEN));
  });

  it('a refused token: the account only', async () => {
    await hub.setToken('nt_test_refused_0042'); // gitleaks:allow
    const sent = await messages('preset', { station: STATION, drive: DRIVE });
    assert.deepEqual(
      sent.map((m) => m.event),
      ['account'],
    );
  });
});
