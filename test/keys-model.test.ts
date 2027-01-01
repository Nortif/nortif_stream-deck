// Tests of what the keys are built from: the Drive's configuration, the settings, the key images.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Telemetry } from '../src/control/api.ts';
import { degrees, escapeXml, fitText, keyImage, keySvg, textWidth } from '../src/draw.ts';
import { axisChannels, DriveInfo, trackingOf } from '../src/drive.ts';
import { englishText, unnamedLabel } from '../src/inspector.ts';
import { turnTarget } from '../src/key.ts';
import { KeypadEntry, typedText } from '../src/keypad.ts';
import {
  bearingNameOf,
  bearingOf,
  directionOf,
  goAxisOf,
  keypadKeyOf,
  parkingRotatorOf,
  parseDegrees,
  rotatorOf,
  stepOf,
} from '../src/settings.ts';
import { DRIVE_CONFIG } from './fake-control.ts';

const detail = (config: unknown, name = 'Tower') => ({
  id: 'd',
  uid: 'drv-a0b1c2d3e4f5',
  name,
  config: config as Record<string, unknown> | null,
});

function tele(...rotators: [ch: 1 | 2, state: string, position: number][]): Telemetry {
  return {
    ts: '2026-12-30T12:00:00Z',
    rotators: rotators.map(([ch, state, position_deg]) => ({
      ch,
      state,
      position_deg,
      target_deg: null,
      current_a: 0,
    })),
  } as Telemetry;
}

describe('DriveInfo', () => {
  it('reads an az/el configuration', () => {
    const info = new DriveInfo(detail(DRIVE_CONFIG));
    assert.equal(info.name, 'Tower');
    assert.deepEqual(info.channels, { az: 1, el: 2 });
    assert.deepEqual(
      info.azimuthRotators().map((r) => r.ch),
      [1],
    );
    assert.deepEqual(
      info.presets.map((p) => [p.id, p.label]),
      [
        ['p1', 'Europe'],
        ['p2', 'USA'],
        ['p3', 'Park'],
      ],
    );
    const usa = info.preset('p2');
    assert.ok(usa);
    assert.equal(info.presetAzimuth(usa), 300);
  });

  it('without a configuration: one azimuth rotator on channel 1, no presets, the device ID as name', () => {
    const info = new DriveInfo(detail(null, ''));
    assert.equal(info.name, 'drv-a0b1c2d3e4f5');
    assert.deepEqual(info.channels, { az: 1 });
    assert.equal(info.presets.length, 0);
  });

  it('skips disabled rotators, numbers presets that share a name, and treats an unknown role as azimuth', () => {
    const info = new DriveInfo(
      detail({
        rotators: [
          { ch: 1, name: 'A', role: 'azimuth', enabled: false },
          { ch: 2, name: 'B', role: 'polarisation', enabled: true },
        ],
        presets: [
          { id: 'a', name: 'Europe', targets: [{ ch: 2, deg: 10 }] },
          { id: 'b', name: 'Europe', targets: [{ ch: 2, deg: 20 }] },
        ],
      }),
    );
    assert.deepEqual(
      info.rotators.map((r) => r.ch),
      [2],
    );
    assert.deepEqual(info.channels, { az: 2 });
    assert.deepEqual(
      info.presets.map((p) => p.label),
      ['Europe', 'Europe (2)'],
    );
  });

  it('leaves a preset without a name unnamed, and lists it as Nortif Control names it', () => {
    const info = new DriveInfo(
      detail({
        ...DRIVE_CONFIG,
        presets: [
          { id: 'pe03883', name: '', parking: true, category: 'n2', targets: [{ ch: 1, deg: 0 }] },
          { id: 'pk', parking: true, targets: [{ ch: 1, deg: 0 }] },
          { id: 'px', name: ' ', targets: [{ ch: 1, deg: 10 }] },
        ],
      }),
    );
    assert.deepEqual(
      info.presets.map((p) => p.label),
      ['', '', ''],
    );
    assert.deepEqual(
      info.presets.map((p) => unnamedLabel(p, englishText)),
      ['Number 2', 'Parking', 'Preset'],
    );
  });

  it('is at its targets only when idle within the dead band, azimuth across north', () => {
    const info = new DriveInfo(detail(DRIVE_CONFIG));
    const targets = [
      { ch: 1 as const, deg: 359.5 },
      { ch: 2 as const, deg: 10 },
    ];
    assert.equal(info.atTargets(tele([1, 'idle', 0.3], [2, 'idle', 10.8]), targets), true);
    assert.equal(info.atTargets(tele([1, 'idle', 2], [2, 'idle', 10]), targets), false);
    assert.equal(info.atTargets(tele([1, 'moving_cw', 359.5], [2, 'idle', 10]), targets), false);
    assert.equal(info.atTargets(tele([1, 'idle', 359.5]), targets), false, 'a rotator without telemetry');
    assert.equal(info.atTargets(tele([1, 'idle', 0]), []), false, 'no targets');
  });

  it('reads preset icons, Parking and the axes they move', () => {
    const info = new DriveInfo(detail(DRIVE_CONFIG));
    assert.equal(info.preset('p1')?.category, 'dx');
    assert.equal(info.preset('p1')?.parking, false);
    assert.deepEqual(
      info.parkingPresets().map((p) => p.id),
      ['p3'],
    );
    assert.deepEqual(
      info.parkingPresets(2).map((p) => p.id),
      ['p3'],
    );
    const usa = info.preset('p2');
    assert.ok(usa);
    assert.deepEqual(info.presetAxes(usa), ['AZ', 'EL']);
    // Before config v10 the Parking preset has the category `parking`.
    const old = new DriveInfo(
      detail({ presets: [{ id: 'x', name: 'P', category: 'parking', targets: [{ ch: 1, deg: 5 }] }] }),
    );
    assert.equal(old.parkingPresets().length, 1);
  });

  it('takes presets by place as the Drive lists them: its group on config v10, Parking and follow presets kept', () => {
    const park = { enabled: false, after_min: 30 };
    const pair = [
      { ch: 1, name: 'Azimuth', role: 'azimuth', auto_park: park },
      { ch: 2, name: 'Elevation', role: 'elevation', auto_park: park },
    ];
    const presets = [
      { id: 'a', name: 'Europe', targets: [{ ch: 1, deg: 45 }] },
      { id: 'b', name: 'Moon', follow: { id: 'c_moon', az_ch: 1, el_ch: 2 } },
      {
        id: 'c',
        name: 'Park',
        parking: true,
        targets: [
          { ch: 1, deg: 0 },
          { ch: 2, deg: 0 },
        ],
      },
      { id: 'd', name: 'Up', targets: [{ ch: 2, deg: 30 }] },
    ];
    const v10 = new DriveInfo(detail({ rotators: pair, presets }));
    assert.deepEqual(
      [1, 2, 3, 4, 5].map((n) => v10.presetAt(n)?.id),
      ['a', 'b', 'c', 'd', undefined],
      'an elevation-only preset belongs to the pair',
    );
    // Two azimuth rotators: five presets each; the keys take the first rotator's.
    const two = new DriveInfo(
      detail({
        rotators: [
          { ch: 1, name: 'Tower', role: 'azimuth', auto_park: park },
          { ch: 2, name: 'Mast', role: 'azimuth', auto_park: park },
        ],
        presets: [
          { id: 'x', name: 'Mast DX', targets: [{ ch: 2, deg: 10 }] },
          { id: 'y', name: 'Tower DX', targets: [{ ch: 1, deg: 20 }] },
          { id: 'z', name: 'ISS', follow: { id: 's25544', az_ch: 1 } },
        ],
      }),
    );
    assert.deepEqual(
      [1, 2, 3].map((n) => two.presetAt(n)?.id),
      ['y', 'z', undefined],
    );
    // Before config v10 the Drive keeps one list of five.
    const old = new DriveInfo(detail({ rotators: pair.map(({ auto_park, ...r }) => r), presets }));
    assert.deepEqual(
      [1, 4].map((n) => old.presetAt(n)?.id),
      ['a', 'd'],
    );
    const moon = v10.preset('b');
    assert.ok(moon);
    assert.deepEqual(moon.tracking, { body: 'moon', az_ch: 1, el_ch: 2 });
    assert.deepEqual(v10.presetAxes(moon), ['AZ', 'EL']);
  });

  it('maps a follow entry to its tracking request, as the web app does', () => {
    assert.deepEqual(trackingOf({ id: 's25544', az_ch: 1, el_ch: 2 }), { norad_id: 25544, az_ch: 1, el_ch: 2 });
    assert.deepEqual(trackingOf({ id: 'c_moon', az_ch: 2 }), { body: 'moon', az_ch: 2 });
    assert.deepEqual(trackingOf({ id: 'c_cas_a', az_ch: 1, el_ch: 1 }), { body: 'cas_a', az_ch: 1 });
    assert.equal(trackingOf({ id: 'x1', az_ch: 1 }), undefined);
    assert.equal(trackingOf({ id: 's25544', az_ch: 3 }), undefined);
    assert.equal(trackingOf(undefined), undefined);
  });

  it('names two azimuth rotators AZ 1 and AZ 2', () => {
    const info = new DriveInfo(
      detail({
        rotators: [
          { ch: 1, name: 'Tower', role: 'azimuth' },
          { ch: 2, name: 'Mast', role: 'azimuth' },
        ],
        presets: [{ id: 'a', name: 'Club', targets: [{ ch: 2, deg: 270 }] }],
      }),
    );
    const club = info.preset('a');
    assert.ok(club);
    assert.deepEqual(info.presetAxes(club), ['AZ 2']);
  });

  it('takes the operational range of signed limits only', () => {
    const info = new DriveInfo(
      detail({
        rotators: [
          {
            ch: 1,
            role: 'azimuth',
            limits: { ccw_deg: -90, cw_deg: 450, signed: true },
            op_limits: { ccw_deg: -80, cw_deg: 350 },
          },
          { ch: 2, role: 'elevation', limits: { ccw_deg: 0, cw_deg: 90, signed: true } },
        ],
      }),
    );
    assert.deepEqual(info.rotator(1)?.range, { lo: -80, hi: 350 });
    assert.deepEqual(info.rotator(2)?.range, { lo: 0, hi: 90 });
    const v10 = new DriveInfo(detail({ rotators: [{ ch: 1, role: 'azimuth', limits: { ccw_deg: 0, cw_deg: 360 } }] }));
    assert.equal(v10.rotator(1)?.range, undefined);
  });

  it('knows when a rotator moves or is in fault', () => {
    const info = new DriveInfo(detail(DRIVE_CONFIG));
    assert.equal(info.moving(tele([1, 'idle', 0], [2, 'stopping', 0])), true);
    assert.equal(info.moving(tele([1, 'idle', 0], [2, 'idle', 0])), false);
    assert.equal(info.moving(null), false);
    assert.equal(info.fault(tele([1, 'fault', 0])), true);
    assert.equal(info.fault(undefined), false);
  });

  it('finds the axes of two azimuth rotators', () => {
    const r = (ch: 1 | 2, role?: string) => ({ ch, name: '', role, deadBandDeg: 1 });
    assert.deepEqual(axisChannels([r(1, 'elevation'), r(2)]), { az: 2, el: 1 });
    assert.deepEqual(axisChannels([r(1), r(2, 'azimuth')]), { az: 2 });
    assert.deepEqual(axisChannels([]), {});
  });
});

describe('settings', () => {
  it('reads degrees as typed', () => {
    assert.equal(parseDegrees('45'), 45);
    assert.equal(parseDegrees(' 45,5° '), 45.5);
    assert.equal(parseDegrees(''), undefined);
    assert.equal(parseDegrees(undefined), undefined);
    assert.ok(Number.isNaN(parseDegrees('north')));
    assert.ok(Number.isNaN(parseDegrees('4 5')));
  });

  it('takes a bearing in range, 360 as 0', () => {
    assert.deepEqual(bearingOf({ azimuth: '360' }), { az: 0 });
    assert.deepEqual(bearingOf({ azimuth: '120', elevation: '20' }), { az: 120, el: 20 });
    assert.deepEqual(bearingOf({ elevation: '90' }), { el: 90 });
    assert.equal(bearingOf({}), null);
    assert.equal(bearingOf({ azimuth: '361' }), null);
    assert.equal(bearingOf({ azimuth: '-1' }), null);
    assert.equal(bearingOf({ azimuth: '10', elevation: '181' }), null);
    assert.equal(bearingOf({ azimuth: 'x' }), null);
  });

  it('takes a name for the key: trimmed, at most 20 characters, none when empty', () => {
    assert.equal(bearingNameOf({ name: ' Tokyo ' }), 'Tokyo');
    assert.equal(bearingNameOf({ name: '   ' }), undefined);
    assert.equal(bearingNameOf({}), undefined);
    assert.equal(bearingNameOf({ name: 'Rio de Janeiro, Brazil!' }), 'Rio de Janeiro, Braz');
    assert.equal(
      bearingNameOf({ name: '東京都千代田区丸の内一丁目九番一号東京駅前広場' }),
      '東京都千代田区丸の内一丁目九番一号東京駅',
    );
  });

  it('takes one of the eight bearings, or Other with a typed azimuth', () => {
    assert.deepEqual(bearingOf({ bearing: '135' }), { az: 135 });
    assert.deepEqual(bearingOf({ bearing: '45', elevation: '10' }), { az: 45, el: 10 });
    assert.deepEqual(bearingOf({ bearing: 'other', azimuth: '123' }), { az: 123 });
    assert.deepEqual(bearingOf({ bearing: '45', azimuth: '123' }), { az: 45 }, 'the list wins');
    assert.equal(bearingOf({ bearing: 'other' }), null);
    assert.equal(bearingOf({ bearing: '50' }), null, 'not one of the eight');
  });

  it('reads Turn, Parking and Keypad settings', () => {
    assert.equal(directionOf({ direction: 'left' }), 'left');
    assert.equal(directionOf({ direction: 'back' }), undefined);
    assert.equal(stepOf({ step: '45' }), 45);
    assert.equal(stepOf({ step: '7' }), 10);
    assert.equal(stepOf({}), 10);
    assert.equal(parkingRotatorOf({ rotators: '2' }), 2);
    assert.equal(parkingRotatorOf({ rotators: 'all' }), undefined);
    assert.equal(keypadKeyOf({ key: '7' }), '7');
    assert.equal(keypadKeyOf({ key: 'go' }), 'go');
    assert.equal(keypadKeyOf({ key: '10' }), undefined);
    assert.equal(goAxisOf({ axis: 'elevation' }), 'el');
    assert.equal(goAxisOf({}), 'az');
  });

  it('reads the picked rotator', () => {
    assert.equal(rotatorOf({ rotator: '2' }), 2);
    assert.equal(rotatorOf({ rotator: '3' }), undefined);
    assert.equal(rotatorOf({}), undefined);
  });
});

describe('keypad', () => {
  it('types up to three digits, one separator and one decimal', () => {
    const e = new KeypadEntry();
    for (const k of ['1', '2', '3'] as const) assert.equal(e.type(k), true);
    assert.equal(e.type('4'), false, 'a fourth digit');
    assert.equal(e.type('decimal'), true);
    assert.equal(e.type('decimal'), false, 'a second separator');
    assert.equal(e.type('5'), true);
    assert.equal(e.type('6'), false, 'a second decimal');
    assert.equal(e.text, '123.5');
    assert.equal(e.value(), 123.5);
    assert.equal(typedText(e.text, ','), '123,5°');
    assert.equal(e.type('delete'), true);
    assert.equal(e.text, '123.');
    assert.equal(e.value(), 123);
    e.dispose();
  });

  it('starts a separator with 0, drops a leading 0, and starts again after Go', () => {
    const e = new KeypadEntry();
    e.type('decimal');
    assert.equal(e.text, '0.');
    assert.equal(e.value(), 0);
    e.clear();
    e.type('0');
    e.type('4');
    assert.equal(e.text, '4');
    assert.equal(e.type('delete'), true);
    assert.equal(e.type('delete'), false, 'nothing left');
    e.type('9');
    e.clear();
    assert.equal(e.text, '');
    assert.equal(e.value(), undefined);
    e.dispose();
  });
});

describe('turn targets', () => {
  it('turns an azimuth across north without a known range', () => {
    assert.equal(turnTarget('az', 5, -1, 10, undefined), 355);
    assert.equal(turnTarget('az', 355, 1, 10, undefined), 5);
  });

  it('stays inside a travel of 360° or less, and stops at its end', () => {
    const r = { lo: -180, hi: 180 };
    assert.equal(turnTarget('az', 175, 1, 10, r), 180);
    assert.equal(turnTarget('az', 179.7, 1, 10, r), null, 'at the CW end');
    assert.equal(turnTarget('az', 185, -1, 10, r), 180, '185° is -175°: left stops at -180°, which is 180°');
    assert.equal(turnTarget('az', 2, -1, 10, { lo: 0, hi: 360 }), 0);
    assert.equal(turnTarget('az', 0, -1, 10, { lo: 0, hi: 360 }), null);
  });

  it('lets the Drive pick the side of a travel over 360°', () => {
    assert.equal(turnTarget('az', 5, -1, 10, { lo: 0, hi: 450 }), 355);
  });

  it('keeps an elevation within 0 to 180° and its range', () => {
    assert.equal(turnTarget('el', 85, 1, 10, { lo: 0, hi: 90 }), 90);
    assert.equal(turnTarget('el', 90, 1, 10, { lo: 0, hi: 90 }), null);
    assert.equal(turnTarget('el', 3, -1, 10, undefined), 0);
    assert.equal(turnTarget('el', 175, 1, 10, undefined), 180);
  });

  it('sends hundredths of a degree, as the Drive reports them', () => {
    assert.equal(turnTarget('el', 59.09, -1, 30, undefined), 29.09);
    assert.equal(turnTarget('az', 1.34, -1, 30, undefined), 331.34);
    assert.equal(turnTarget('az', 359.99, 1, 0.009, undefined), 0, '359.999° rounds to 0°, never 360°');
  });
});

describe('key images', () => {
  const svg = (view: Parameters<typeof keySvg>[0]) => keySvg(view);
  const desc = (doc: string) => doc.match(/<desc>([^<]*)<\/desc>/)?.[1] ?? '';
  const ready = { state: 'ready' as const };

  it('is a 144 px SVG data URL that names its texts', () => {
    const url = keyImage({ ...ready, kind: 'preset', name: 'Europe', icon: 'dx', axes: ['AZ'], targets: '45°' });
    assert.match(url, /^data:image\/svg\+xml;base64,/);
    const doc = Buffer.from(url.split(',')[1] ?? '', 'base64').toString('utf8');
    assert.match(doc, /width="144" height="144"/);
    assert.equal(desc(doc), 'AZ | Europe | 45°');
  });

  it('draws text as outlines from the brand fonts, other scripts as text', () => {
    const doc = svg({ ...ready, kind: 'stop', label: 'STOP' });
    assert.doesNotMatch(doc, /<text/);
    assert.match(doc, /<path transform="translate/);
    const ja = svg({ ...ready, kind: 'stop', label: '停止' });
    assert.match(ja, /<text[^>]*>停止<\/text>/, 'one text for the run');
  });

  it('draws a Go key: GO, STOP while its move runs, and a message without GO', () => {
    const go = { kind: 'go' as const, axis: 'AZ', value: '275°', go: 'GO' };
    assert.equal(desc(svg({ ...go, state: 'ready' })), 'AZ | 275° | GO');
    assert.equal(desc(svg({ ...go, go: 'STOP', state: 'moving' })), 'AZ | STOP | → 275°');
    assert.equal(desc(svg({ ...go, value: '', state: 'message', message: 'Token refused' })), 'AZ | — | Token refused');
  });

  it('escapes texts', () => {
    assert.equal(escapeXml(`<a & "b">'`), '&lt;a &amp; &quot;b&quot;&gt;&apos;');
    assert.match(svg({ ...ready, kind: 'preset', name: 'A&B <x>', axes: [], targets: '' }), /A&amp;B &lt;x&gt;/);
  });

  it('draws a preset with its number icon in place of the icon', () => {
    const doc = svg({ ...ready, kind: 'preset', name: 'Contest', number: 2, axes: ['AZ'], targets: '' });
    assert.equal(desc(doc), '2 | AZ | Contest');
  });

  it('draws a preset without a name by its icon alone, bigger', () => {
    const numbered = svg({ ...ready, kind: 'preset', name: '', number: 2, axes: ['AZ', 'EL'], targets: '0° · 0°' });
    assert.equal(desc(numbered), '2 | AZ | EL | 0° · 0°');
    const parking = svg({ ...ready, kind: 'preset', name: '', icon: 'parking', axes: ['AZ'], targets: '0°' });
    assert.equal(desc(parking), 'AZ | 0°');
    assert.match(parking, /scale\(2\.5\)/);
  });

  it('draws the bearing big, its compass point and the axis', () => {
    const doc = svg({ ...ready, kind: 'bearing', value: '45°', point: 'NE', deg: 45, axis: 'AZ' });
    assert.equal(desc(doc), 'AZ | 45° | NE');
    assert.match(doc, /stroke="#01a0e9"/, 'the direction hint');
  });

  it('shows a message in place of live values, on two lines when long', () => {
    const doc = svg({
      ...ready,
      state: 'message',
      message: 'No Parking preset',
      kind: 'parking',
      name: 'Parking',
      axes: ['AZ'],
      targets: '0°',
    });
    assert.equal(desc(doc), 'AZ | Parking | No Parking | preset');
    assert.doesNotMatch(doc, /stroke="#01a0e9"/);
  });

  it('marks the target reached and a move under way', () => {
    const at = svg({ state: 'at', kind: 'bearing', value: '45°', point: 'NE', deg: 45, axis: 'AZ' });
    assert.match(at, /fill="#033861"/);
    const moving = svg({ state: 'moving', kind: 'turn', dir: 'right', value: '131°' });
    assert.match(moving, /<rect width="144" height="144" fill="#01a0e9"/);
  });

  it('draws Stop red, outlined white while moving, grey with a message', () => {
    assert.match(svg({ ...ready, kind: 'stop', label: 'STOP' }), /fill="#f47b74"/);
    assert.match(svg({ state: 'moving', kind: 'stop', label: 'STOP' }), /stroke="#f5f7fa" stroke-width="6"/);
    const off = svg({ state: 'message', message: 'No token', kind: 'stop', label: 'STOP' });
    assert.doesNotMatch(off, /#f47b74/);
    assert.equal(desc(off), 'STOP | No token');
  });

  it('draws the Go key red with the range when the value is too big', () => {
    const doc = svg({ ...ready, kind: 'go', axis: 'AZ', value: '400°', invalid: '0–360°', go: 'GO' });
    assert.match(doc, /<rect width="144" height="144" fill="#f47b74"/);
    assert.equal(desc(doc), 'AZ | 400° | 0–360°');
  });

  it('fits long names with a smaller font, then an ellipsis', () => {
    assert.ok(textWidth('方位', 'bold', 10) > textWidth('ab', 'bold', 10));
    assert.deepEqual(fitText('Europe', 'name', 120, 16), { text: 'Europe', size: 28 });
    const long = fitText('A very long preset name for a key', 'name', 120, 16);
    assert.equal(long.size, 16);
    assert.ok(long.text.endsWith('…'));
    assert.ok(textWidth(long.text, 'bold', 16) <= 120);
  });

  it('writes degrees whole or with one decimal in the language', () => {
    assert.equal(degrees(45), '45°');
    assert.equal(degrees(45.25, ','), '45,3°');
    assert.equal(degrees(359.96), '360°');
  });
});
