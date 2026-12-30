// Tests of what the keys are built from: the Drive's configuration, the settings, the key images.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Telemetry } from '../src/control/api.ts';
import { bearingText, escapeXml, fitText, keyImage, keySvg, textWidth } from '../src/draw.ts';
import { axisChannels, DriveInfo } from '../src/drive.ts';
import { bearingOf, parseDegrees, rotatorOf } from '../src/settings.ts';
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

  it('reads the picked rotator', () => {
    assert.equal(rotatorOf({ rotator: '2' }), 2);
    assert.equal(rotatorOf({ rotator: '3' }), undefined);
    assert.equal(rotatorOf({}), undefined);
  });
});

describe('key images', () => {
  const svg = (view: Parameters<typeof keySvg>[0]) => keySvg(view);

  it('is a 144 px SVG data URL', () => {
    const url = keyImage({ kind: 'preset', label: 'Europe', state: 'ready', azimuth: 40, target: 45 });
    assert.match(url, /^data:image\/svg\+xml;base64,/);
    const doc = Buffer.from(url.split(',')[1], 'base64').toString('utf8');
    assert.match(doc, /width="144" height="144"/);
    assert.match(doc, />Europe</);
  });

  it('escapes the label', () => {
    assert.equal(escapeXml(`<a & "b">'`), '&lt;a &amp; &quot;b&quot;&gt;&apos;');
    assert.match(svg({ kind: 'preset', label: 'A&B <x>', state: 'ready' }), /A&amp;B &lt;x&gt;/);
  });

  it('draws the live azimuth, the target mark and the elevation', () => {
    const doc = svg({ kind: 'bearing', label: '120°', state: 'ready', azimuth: 90, elevation: 20, target: 120 });
    assert.match(doc, /<polygon/, 'target mark');
    assert.match(doc, /stroke="#01a0e9"/, 'needle');
    assert.match(doc, />20°</, 'elevation');
  });

  it('shows the message instead of live values, and the north mark in the given language', () => {
    const doc = svg({ kind: 'preset', label: 'Europe', state: 'message', message: 'Drive offline', north: '北' });
    assert.match(doc, />Drive<\/text>.*>offline</, 'two lines');
    assert.match(doc, />北</);
    assert.doesNotMatch(doc, /stroke="#01a0e9"/);
  });

  it('marks the target reached', () => {
    assert.match(svg({ kind: 'preset', label: 'Europe', state: 'at', azimuth: 45, target: 45 }), /fill="#033861"/);
  });

  it('draws Stop in the danger colour, outlined while moving, greyed with a message', () => {
    assert.match(svg({ kind: 'stop', label: 'Tower', state: 'ready' }), /fill="#f47b74"/);
    assert.match(svg({ kind: 'stop', label: 'Tower', state: 'moving' }), /fill="#f47b74" stroke="#f5f7fa"/);
    const off = svg({ kind: 'stop', label: 'Tower', state: 'message', message: 'No token' });
    assert.doesNotMatch(off, /#f47b74/);
    assert.match(off, />No token</);
  });

  it('fits long labels with a smaller font, then an ellipsis', () => {
    assert.ok(textWidth('方位', 10) > textWidth('ab', 10));
    assert.deepEqual(fitText('Europe', 130, 20, 15), { text: 'Europe', size: 20 });
    const long = fitText('A very long preset name for a key', 130, 20, 15);
    assert.equal(long.size, 15);
    assert.ok(long.text.endsWith('…'));
    assert.ok(textWidth(long.text, 15) <= 130);
  });

  it('writes bearings', () => {
    assert.equal(bearingText(45, undefined), '45°');
    assert.equal(bearingText(45.25, 30), '45.3° · 30°');
    assert.equal(bearingText(undefined, 30), '∠ 30°');
    assert.equal(bearingText(undefined, undefined), '');
  });
});
