// The profiles the plugin brings: one per model, in the manifest, up to date with the layout table, and each page's
// Next page key in the top right corner going to the next page.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PROFILES, profileFor } from '../src/profiles.ts';
import { keypadKeyOf, pageOf } from '../src/settings.ts';

const manifest = JSON.parse(readFileSync('com.nortif.rotator.sdPlugin/manifest.json', 'utf8'));

test('the manifest names every profile of the table, for its device types, installed on request', () => {
  const listed = manifest.Profiles.map((p: { Name: string; DeviceType: number }) => [p.Name, p.DeviceType]);
  const table = PROFILES.flatMap((p) => p.deviceTypes.map((t) => [p.name, t]));
  assert.deepEqual(listed.sort(), table.sort());
  for (const p of manifest.Profiles) {
    assert.equal(p.AutoInstall, true, p.Name);
    assert.equal(p.Readonly, false, p.Name);
  }
});

test('the profile files are what the table gives (node tools/profiles.mjs)', () => {
  execFileSync(process.execPath, ['tools/profiles.mjs', '--check'], { stdio: 'pipe' });
});

test('every page fills its keys, has its Next page key top right, and the keys go round the pages', () => {
  const actions = new Set(manifest.Actions.map((a: { UUID: string }) => a.UUID));
  for (const layout of PROFILES) {
    const n = layout.pages.length;
    layout.pages.forEach((page, i) => {
      assert.equal(page.keys.length, layout.columns * layout.rows, `${layout.name} ${page.name}`);
      const next = page.keys[layout.columns - 1];
      assert.equal(next?.action, 'page', `${layout.name} ${page.name}`);
      assert.deepEqual(pageOf(next?.settings ?? {}), { to: layout.pages[(i + 1) % n]?.name, page: (i + 1) % n });
      assert.equal(page.keys.filter((k) => k?.action === 'page').length, 1);
      for (const k of page.keys) if (k) assert.ok(actions.has(`com.nortif.rotator.${k.action}`), k.action);
      // Every key uses the Drive for all keys.
      for (const k of page.keys) assert.equal(k?.settings.station, undefined);
      if (page.name === 'keypad') {
        const typed = page.keys.filter((k) => k?.action === 'keypad').map((k) => keypadKeyOf(k?.settings ?? {}));
        // Ten digits, the decimal separator, Delete and two Go keys (azimuth, elevation).
        assert.equal(typed.length, 14, layout.name);
        assert.equal(new Set(typed).size, 13, layout.name);
      }
    });
  }
});

test("the 15-key pages are the owner's layout", () => {
  const p = profileFor(0);
  assert.ok(p);
  assert.deepEqual(
    p.pages.map((page) => page.name),
    ['overview', 'presets', 'keypad'],
  );
  const overview = p.pages[0]?.keys ?? [];
  // The 3 x 3 on the left: the eight bearings round Stop.
  const left = [0, 1, 2, 5, 6, 7, 10, 11, 12].map((i) => overview[i]);
  assert.deepEqual(
    left.map((k) => (k?.action === 'bearing' ? k.settings.bearing : k?.action)),
    ['315', '0', '45', '270', 'stop', '90', '225', '180', '135'],
  );
  const presets = p.pages[1]?.keys ?? [];
  assert.equal(presets[0]?.action, 'stop');
  assert.deepEqual(
    presets.slice(10).map((k) => k?.settings.preset),
    ['slot1', 'slot2', 'slot3', 'slot4', 'slot5'],
  );
});

test('a model without a profile gets none', () => {
  assert.equal(profileFor(5), undefined); // Stream Deck Pedal
  assert.equal(profileFor(1)?.name, 'profiles/Nortif Mini');
});
