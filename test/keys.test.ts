// Tests of the keys against the fake Nortif Control: the account, the inspector lists, and each key's look and press.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { KeyView } from '../src/draw.ts';
import { Hub } from '../src/hub.ts';
import { type InspectorMessage, items, refresh } from '../src/inspector.ts';
import { HOLD_LEAD_DEG, HOLD_MS, KeyController, type KeyText } from '../src/key.ts';
import type { ActionKind, KeySettings } from '../src/settings.ts';
import { DRIVE, DRIVE_CONFIG, type Fake, STATION, sleep, startFake, TOKEN, waitFor } from './fake-control.ts';

type Settings = KeySettings;

/** The texts a key image names in its description. */
const descOf = (svg: string) => svg.match(/<desc>([^<]*)<\/desc>/)?.[1] ?? '';
/** A field of the view, whatever its kind. */
const field = (view: KeyView, name: string): unknown => (view as unknown as Record<string, unknown>)[name];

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
  function key(kind: ActionKind, settings: Settings, device = 'deck-1') {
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
      translate: (k: KeyText) => (k === 'decimal' ? ',' : `[${k}]`),
      device,
    });
    keys.push(controller);
    const svg = () => Buffer.from(host.images.at(-1)?.split(',')[1] ?? '', 'base64').toString();
    return { controller, host, svg, desc: () => descOf(svg()) };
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
    assert.deepEqual(
      [field(view, 'name'), field(view, 'icon'), field(view, 'axes'), field(view, 'targets'), view.state],
      ['Europe', 'dx', ['AZ'], '45°', 'ready'],
    );
    await waitFor(() => k.desc() === 'AZ | Europe | 45°');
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
    assert.equal(field(k.controller.view(), 'value'), '120°');
    assert.equal(field(k.controller.view(), 'point'), '[pointSE] · 20,5°');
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
    assert.equal(field(stop.controller.view(), 'label'), '[STOP]');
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

  it('Bearing offers the eight bearings: 90 is East', async () => {
    await hub.setToken(TOKEN);
    const k = key('bearing', { ...drive, bearing: '90' });
    await live(k.controller);
    assert.equal(field(k.controller.view(), 'point'), '[pointE]');
    await k.controller.press();
    await waitFor(() => commands().length === 1);
    assert.deepEqual(commands()[0]?.args, { ch: 1, deg: 90 });
  });

  it('a named Bearing shows its name in place of the compass point and sends the exact bearing', async () => {
    await hub.setToken(TOKEN);
    const k = key('bearing', { ...drive, bearing: 'other', azimuth: '330.25', elevation: '10', name: '  Tokyo ' });
    await live(k.controller);
    assert.equal(field(k.controller.view(), 'value'), '330,3°');
    assert.equal(field(k.controller.view(), 'point'), 'Tokyo');
    await waitFor(() => k.desc().endsWith('330,3° | Tokyo'), 1000);
    await k.controller.press();
    await waitFor(() => commands().length === 1);
    assert.deepEqual(commands()[0]?.args, {
      targets: [
        { ch: 1, deg: 330.25 },
        { ch: 2, deg: 10 },
      ],
    });
  });

  it("a key without its own Drive uses the account's only Drive", async () => {
    await hub.setToken(TOKEN);
    assert.deepEqual(hub.allKeysDrive(), drive);
    const k = key('bearing', { bearing: '90' });
    await live(k.controller);
    await k.controller.press();
    await waitFor(() => commands().length === 1);
    assert.deepEqual(commands()[0]?.args, { ch: 1, deg: 90 });
  });

  it('the Drive for all keys is used by keys without their own; a key with its own keeps it', async () => {
    await hub.setToken(TOKEN);
    const all = key('stop', { station: 'all' });
    const own = key('stop', drive);
    await live(all.controller);
    hub.setAllKeysDrive(`${STATION}:99999999-9999-4999-8999-999999999999`);
    await waitFor(() => all.controller.view().message === '[notFound]');
    await live(own.controller);
    hub.setAllKeysDrive(undefined); // none chosen: the account's only Drive again
    await live(all.controller);
    assert.equal(hub.allKeysChosen, false);
    // A chosen Drive this token cannot see is reported, so the plugin drops it; one it sees is kept.
    hub.setAllKeysDrive(`${STATION}:99999999-9999-4999-8999-999999999999`);
    assert.equal(await hub.chosenVisible(), false);
    hub.setAllKeysDrive(`${STATION}:${DRIVE}`);
    assert.equal(await hub.chosenVisible(), true);
  });

  it('Preset by position: the n-th preset as the Drive lists it, Parking at its place; a missing one says so', async () => {
    await hub.setToken(TOKEN);
    const second = key('preset', { preset: 'slot2' });
    const third = key('preset', { preset: 'slot3' });
    const fourth = key('preset', { preset: 'slot4' });
    await live(second.controller);
    assert.equal(field(second.controller.view(), 'name'), 'USA');
    await live(third.controller);
    assert.equal(field(third.controller.view(), 'name'), 'Park');
    assert.equal(field(third.controller.view(), 'icon'), 'parking');
    await waitFor(() => fourth.controller.view().message === '[noPreset]');
    await second.controller.press();
    await third.controller.press();
    assert.deepEqual(commands(), [
      { name: 'goto_preset', args: { preset: 'p2' } },
      { name: 'goto_preset', args: { preset: 'p3' } },
    ]);
    await fourth.controller.press();
    assert.equal(fourth.host.alerts, 1);
    assert.equal(commands().length, 2);
  });

  it('a preset that follows a satellite or the Moon keeps its place and starts tracking with the token', async () => {
    const config = structuredClone(DRIVE_CONFIG) as unknown as { presets: Record<string, unknown>[] };
    config.presets.unshift({ id: 'p9', name: 'ISS', follow: { id: 's25544', az_ch: 1, el_ch: 2 } });
    config.presets.push({ id: 'p8', name: 'Moon', follow: { id: 'c_moon', az_ch: 1, el_ch: 2 } });
    fake.state.config = config;
    await hub.setToken(TOKEN);
    const first = key('preset', { preset: 'slot1' });
    const moon = key('preset', { preset: 'p8' });
    await live(first.controller);
    assert.equal(field(first.controller.view(), 'name'), 'ISS');
    assert.equal(field(first.controller.view(), 'icon'), 'satellite');
    await live(moon.controller);
    assert.equal(field(moon.controller.view(), 'icon'), 'moon');
    await first.controller.press();
    await moon.controller.press();
    assert.deepEqual(fake.state.trackings, [
      { norad_id: 25544, az_ch: 1, el_ch: 2 },
      { body: 'moon', az_ch: 1, el_ch: 2 },
    ]);
    assert.equal(fake.state.commands.length, 0, 'no goto_preset for a follow preset');
    assert.equal(first.host.alerts + moon.host.alerts, 0);
    // Not above the horizon in the next 24 hours: refused, the key shows the alert.
    fake.state.trackingFail = { status: 422, code: 'validation_failed' };
    await moon.controller.press();
    assert.equal(moon.host.alerts, 1);
  });

  it('a Next page key draws the page it goes to and shows that page', async () => {
    const pages: number[] = [];
    let alerts = 0;
    const images: string[] = [];
    const page = new KeyController({
      kind: 'page',
      hub,
      host: {
        setImage: async (image) => {
          images.push(image);
        },
        showAlert: async () => {
          alerts += 1;
        },
        switchToPage: async (n) => {
          pages.push(n);
        },
      },
      settings: { to: 'presets', page: '1' },
      translate: (k: KeyText) => `[${k}]`,
    });
    keys.push(page);
    // It needs no token.
    assert.deepEqual(page.view(), { kind: 'next', to: 'presets', label: '[pagePresets]', state: 'ready' });
    await waitFor(
      () => descOf(Buffer.from(images.at(-1)?.split(',')[1] ?? '', 'base64').toString()) === '[pagePresets]',
    );
    await page.press();
    assert.deepEqual(pages, [1]);
    page.setSettings({});
    await page.press();
    assert.equal(alerts, 1);
    assert.deepEqual(pages, [1]);
  });

  it('Parking sends the Drive to its Parking preset and shows it reached', async () => {
    await hub.setToken(TOKEN);
    const k = key('parking', drive);
    await live(k.controller);
    assert.deepEqual(field(k.controller.view(), 'axes'), ['AZ', 'EL']);
    await k.controller.press();
    assert.deepEqual(commands(), [{ name: 'goto_preset', args: { preset: 'p3' } }]);
    await waitFor(() => k.controller.view().state === 'at', 3000);
  });

  it('Parking without a Parking preset says so', async () => {
    fake.state.config = { ...structuredClone(DRIVE_CONFIG), presets: [] };
    await hub.setToken(TOKEN);
    const k = key('parking', drive);
    await waitFor(() => k.controller.view().message === '[noParking]');
    await k.controller.press();
    assert.equal(k.host.alerts, 1);
  });

  it('Turn makes one step per press, from the live position', async () => {
    await hub.setToken(TOKEN);
    const k = key('turn', { ...drive, direction: 'left', step: '15' });
    await live(k.controller);
    assert.equal(field(k.controller.view(), 'value'), '100°');
    await k.controller.press();
    await k.controller.release();
    await waitFor(() => commands().length === 1);
    assert.deepEqual(commands()[0]?.args, { ch: 1, deg: 85 });
    await sleep(HOLD_MS + 300);
    assert.equal(commands().length, 1, 'a short press sends no Stop');
  });

  it('Turn held keeps turning and stops when released', async () => {
    fake.state.speedDegS = 20;
    await hub.setToken(TOKEN);
    const k = key('turn', { ...drive, direction: 'up', step: '5' });
    await live(k.controller);
    await k.controller.press();
    await sleep(HOLD_MS + 1600);
    await k.controller.release();
    await waitFor(() => commands().some((c) => c.name === 'stop'));
    const moves = commands().filter((c) => c.name === 'rotate');
    assert.ok(moves.length >= 2, `${moves.length} moves while held`);
    assert.deepEqual(moves[0]?.args, { ch: 2, deg: 15 }, 'the elevation starts at 10°');
    const lead = moves.slice(1).map((m) => (m.args as { deg: number }).deg);
    assert.ok(
      lead.some((deg) => deg >= 10 + HOLD_LEAD_DEG),
      `a held key leads the antenna by ${HOLD_LEAD_DEG}°: ${lead.join(', ')}`,
    );
    assert.equal(commands().at(-1)?.name, 'stop');
    assert.equal(k.host.alerts, 0);
  });

  it('Turn stops the rotator if it turns the other way', async () => {
    fake.state.simulate = false;
    await hub.setToken(TOKEN);
    const k = key('turn', { ...drive, direction: 'left' });
    await live(k.controller);
    await k.controller.press();
    await k.controller.release();
    fake.push('state', {
      type: 'state',
      device_id: DRIVE,
      state: {
        ts: new Date().toISOString(),
        rotators: [{ ch: 1, state: 'moving_cw', position_deg: 101, target_deg: 90, current_a: 0.5 }],
      },
    });
    await waitFor(() => commands().some((c) => c.name === 'stop'));
    await waitFor(() => k.host.alerts === 1);
  });

  it('Turn up without an elevation rotator says so', async () => {
    fake.state.config = { ...structuredClone(DRIVE_CONFIG), rotators: [DRIVE_CONFIG.rotators[0]] };
    await hub.setToken(TOKEN);
    const k = key('turn', { ...drive, direction: 'up' });
    await waitFor(() => k.controller.view().message === '[noElevation]');
  });

  it('the Keypad keys of one Stream Deck type a bearing and Go sends it', async () => {
    await hub.setToken(TOKEN);
    const go = key('keypad', { ...drive, key: 'go' });
    const other = key('keypad', { key: '9' }, 'deck-2');
    const keys = Object.fromEntries(
      ['1', '2', '3', 'decimal', '5'].map((k) => [k, key('keypad', { key: k })]),
    ) as Record<string, ReturnType<typeof key>>;
    await live(go.controller);
    assert.equal(field(go.controller.view(), 'value'), '');
    for (const k of ['1', '2', '3', 'decimal', '5']) await keys[k]?.controller.press();
    await other.controller.press();
    assert.equal(field(go.controller.view(), 'value'), '123,5°', 'another Stream Deck types its own value');
    await waitFor(() => go.desc() === 'AZ | 123,5° | [go]');
    assert.equal(descOf(keys.decimal?.svg() ?? ''), ',');
    await go.controller.press();
    await waitFor(() => commands().length === 1);
    assert.deepEqual(commands()[0]?.args, { ch: 1, deg: 123.5 });
    assert.equal(go.controller.view().state, 'moving', 'while its move runs, Go is a Stop key');
    await waitFor(() => go.desc() === 'AZ | [STOP] | → 123,5°');
    assert.equal(field(go.controller.view(), 'value'), '123,5°');
  });

  it('a Go key stops the Drive while its move runs, and is a Go key again once stopped', async () => {
    fake.state.speedDegS = 5;
    await hub.setToken(TOKEN);
    const go = key('keypad', { ...drive, key: 'go' });
    const keys = Object.fromEntries(['2', '7', '0'].map((k) => [k, key('keypad', { key: k })])) as Record<
      string,
      ReturnType<typeof key>
    >;
    await live(go.controller);
    for (const k of ['2', '7', '0']) await keys[k]?.controller.press();
    await go.controller.press();
    await waitFor(() => commands().some((c) => c.name === 'rotate'));
    await waitFor(() => go.desc() === 'AZ | [STOP] | → 270°');
    await go.controller.press();
    await waitFor(() => commands().some((c) => c.name === 'stop'));
    assert.equal(commands().filter((c) => c.name === 'rotate').length, 1, 'a press while it runs sends no move');
    await waitFor(() => go.desc() === 'AZ | — | [go]');
    assert.equal(go.host.alerts, 0);
  });

  it('a Go key whose move runs is a Go key again when a new value is typed, and sends it', async () => {
    fake.state.speedDegS = 5;
    await hub.setToken(TOKEN);
    const go = key('keypad', { ...drive, key: 'go' });
    const two = key('keypad', { key: '2' });
    const nine = key('keypad', { key: '9' });
    await live(go.controller);
    await two.controller.press();
    await nine.controller.press();
    await go.controller.press();
    await waitFor(() => go.controller.view().state === 'moving');
    await nine.controller.press();
    await waitFor(() => go.desc() === 'AZ | 9° | [go]');
    await go.controller.press();
    await waitFor(() => commands().filter((c) => c.name === 'rotate').length === 2);
    assert.equal(
      commands().some((c) => c.name === 'stop'),
      false,
    );
    assert.deepEqual(commands().filter((c) => c.name === 'rotate')[1]?.args, { ch: 1, deg: 9 });
  });

  it('a Go key is a Go key again when the antenna arrives', async () => {
    fake.state.speedDegS = 200;
    await hub.setToken(TOKEN);
    const go = key('keypad', { ...drive, key: 'go' });
    const one = key('keypad', { key: '1' });
    await live(go.controller);
    await one.controller.press();
    await go.controller.press();
    await waitFor(() => go.controller.view().state === 'moving');
    await waitFor(() => go.desc() === 'AZ | — | [go]', 8000);
    assert.equal(
      commands().some((c) => c.name === 'stop'),
      false,
    );
  });

  it('a Go key refuses a value out of range', async () => {
    await hub.setToken(TOKEN);
    const go = key('keypad', { ...drive, key: 'go' });
    const four = key('keypad', { key: '4' });
    await live(go.controller);
    for (let i = 0; i < 3; i++) await four.controller.press();
    assert.equal(field(go.controller.view(), 'invalid'), '0–360°');
    await go.controller.press();
    assert.equal(go.host.alerts, 1);
    assert.equal(commands().length, 0);
  });

  it('Position shows the live azimuth and elevation', async () => {
    await hub.setToken(TOKEN);
    const k = key('position', drive);
    await live(k.controller);
    const view = k.controller.view();
    assert.deepEqual([field(view, 'az'), field(view, 'el')], ['100°', '10°']);
    await k.controller.press();
    assert.equal(commands().length, 0);
    assert.equal(k.host.alerts, 0);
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

  async function messages(kind: ActionKind, settings: Settings): Promise<InspectorMessage[]> {
    const sent: InspectorMessage[] = [];
    await refresh(hub, kind, settings, (m) => {
      sent.push(m);
    });
    return sent;
  }

  it('without a token: only the account', async () => {
    const sent = await messages('preset', {});
    assert.deepEqual(
      sent.map((m) => m.event),
      ['account', 'show'],
    );
    assert.equal(sent[0].event, 'account');
    assert.equal((sent[0] as { state: string }).state, 'none');
  });

  it('lists the stations, Drives and presets', async () => {
    await hub.setToken(TOKEN);
    const sent = await messages('preset', { station: STATION, drive: DRIVE });
    assert.deepEqual(
      sent.map((m) => m.event),
      ['account', 'show', 'getAllDrives', 'getStations', 'getDrives', 'getPresets'],
    );
    assert.deepEqual(sent[0], {
      event: 'account',
      state: 'ok',
      name: 'Alex Smith',
      callsign: 'N0CALL',
      tokensPage: 'https://staging-control.nortif.com/account/tokens',
    });
    assert.deepEqual(sent.slice(1), [
      // A key with its own station shows its Drive select.
      { event: 'show', rows: { 'drive-item': true } },
      { event: 'getAllDrives', items: [{ label: 'Home (N0CALL) · Tower', value: `${STATION}:${DRIVE}` }] },
      {
        event: 'getStations',
        items: [
          // The account has one Drive: it is the Drive for all keys.
          { label: 'All keys (Tower)', value: 'all' },
          { label: 'Home (N0CALL)', value: STATION },
        ],
      },
      { event: 'getDrives', items: [{ label: 'Tower', value: DRIVE }] },
      {
        event: 'getPresets',
        items: [
          { label: 'Preset 1 of the Drive', value: 'slot1' },
          { label: 'Preset 2 of the Drive', value: 'slot2' },
          { label: 'Preset 3 of the Drive', value: 'slot3' },
          { label: 'Preset 4 of the Drive', value: 'slot4' },
          { label: 'Preset 5 of the Drive', value: 'slot5' },
          { label: 'Europe', value: 'p1' },
          { label: 'USA', value: 'p2' },
          { label: 'Park', value: 'p3' },
        ],
      },
    ]);
  });

  it('tells the Bearing inspector what the Drive has and which rows to show', async () => {
    await hub.setToken(TOKEN);
    const sent = await messages('bearing', { station: STATION, drive: DRIVE, bearing: 'other' });
    assert.equal(sent[1]?.event, 'getBearings');
    assert.deepEqual(sent.at(-2), { event: 'getRotators', items: [{ label: 'Azimuth', value: '1' }] });
    assert.deepEqual(sent.at(-1), {
      event: 'show',
      rows: {
        'drive-item': true,
        'azimuth-item': true,
        'elevation-item': true,
        'bearing-help': true,
        'rotator-item': false,
      },
    });
  });

  it('offers the fixed lists without a token', async () => {
    const bearings = await items(hub, 'getBearings', {});
    assert.equal(bearings.length, 9);
    assert.deepEqual(bearings[1], { label: '45°  NE', value: '45' });
    assert.deepEqual(bearings.at(-1), { label: 'Other…', value: 'other' });
    assert.deepEqual(
      (await items(hub, 'getKeys', {})).map((i) => i.value),
      ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'decimal', 'delete', 'go'],
    );
    assert.equal((await items(hub, 'getSteps', {})).length, 6);
  });

  it('a digit key needs no Drive: its inspector shows only the key', async () => {
    await hub.setToken(TOKEN);
    const sent = await messages('keypad', { key: '7' });
    assert.deepEqual(
      sent.map((m) => m.event),
      ['account', 'getKeys', 'getAxes', 'show', 'getAllDrives'],
    );
    assert.deepEqual(sent.at(-2), {
      event: 'show',
      rows: { 'drive-item': false, 'go-items': false, 'axis-item': false, 'rotator-item': false },
    });
  });

  it('lists the rotators a Parking key can park', async () => {
    await hub.setToken(TOKEN);
    const list = await items(hub, 'getParkingRotators', { station: STATION, drive: DRIVE });
    assert.deepEqual(list, [
      { label: 'All rotators', value: 'all' },
      { label: 'Azimuth', value: '1' },
      { label: 'Elevation', value: '2' },
    ]);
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
      ['account', 'show'],
    );
  });
});
