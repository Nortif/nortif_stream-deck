import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = 'com.nortif.rotator.sdPlugin';
const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

/** Width and height of a PNG, from its IHDR chunk. */
function pngSize(file: string): [number, number] {
  const b = readFileSync(file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

/** A manifest image path has no extension: an SVG, or a PNG with its @2x twin. */
function imageExists(path: string): boolean {
  const base = join(dir, path);
  return existsSync(`${base}.svg`) || (existsSync(`${base}.png`) && existsSync(`${base}@2x.png`));
}

test('the plugin UUID never changes once published, and every action UUID starts with it', () => {
  assert.equal(manifest.UUID, 'com.nortif.rotator');
  assert.deepEqual(
    manifest.Actions.map((a: { UUID: string }) => a.UUID),
    [
      'com.nortif.rotator.preset',
      'com.nortif.rotator.bearing',
      'com.nortif.rotator.turn',
      'com.nortif.rotator.stop',
      'com.nortif.rotator.parking',
      'com.nortif.rotator.keypad',
      'com.nortif.rotator.position',
      'com.nortif.rotator.page',
    ],
  );
});

test('manifest version is the package version (Stream Deck adds a fourth number)', () => {
  assert.equal(manifest.Version, `${pkg.version}.0`);
});

test('runtime: SDK 3, Node.js 24, Stream Deck 7.1, debugging off', () => {
  assert.equal(manifest.SDKVersion, 3);
  assert.equal(manifest.Nodejs.Version, '24');
  assert.equal(manifest.Nodejs.Debug, 'disabled');
  assert.equal(manifest.Software.MinimumVersion, '7.1');
});

test('every image the manifest names exists', () => {
  const paths = [manifest.Icon, manifest.CategoryIcon];
  for (const a of manifest.Actions) paths.push(a.Icon, ...a.States.map((s: { Image: string }) => s.Image));
  for (const p of paths) assert.ok(imageExists(p), p);
});

test('plugin icon is a PNG of 256 and 512 px', () => {
  assert.deepEqual(pngSize(join(dir, `${manifest.Icon}.png`)), [256, 256]);
  assert.deepEqual(pngSize(join(dir, `${manifest.Icon}@2x.png`)), [512, 512]);
});

test('each action class registers a UUID of the manifest', () => {
  // base.ts holds what the actions share; every other file is one action.
  const files = readdirSync('src/actions').filter((f) => f !== 'base.ts');
  const uuids = files.map((f) => {
    const m = readFileSync(join('src/actions', f), 'utf8').match(/@action\(\{ UUID: '([^']+)' \}\)/);
    assert.ok(m, f);
    return m[1];
  });
  assert.deepEqual(uuids.sort(), manifest.Actions.map((a: { UUID: string }) => a.UUID).sort());
});

test('the plugin never logs below info (debug and trace would log the settings, token included)', () => {
  const src = readFileSync('src/plugin.ts', 'utf8');
  assert.match(src, /logger\.setLevel\('info'\)/);
  assert.doesNotMatch(src, /setLevel\('(debug|trace)'\)/);
});

const LANGUAGES = ['en', 'de', 'es', 'fr', 'ja'];
const lang = (l: string) => JSON.parse(readFileSync(join(dir, `${l}.json`), 'utf8'));

test('each action has its property inspector and no user title (the key draws its label)', () => {
  for (const a of manifest.Actions) {
    assert.ok(existsSync(join(dir, a.PropertyInspectorPath)), a.UUID);
    assert.equal(a.UserTitleEnabled, false, a.UUID);
  }
});

test('every language has the same texts as English, none empty', () => {
  // Leaves as [path, value]; action UUIDs hold dots, so paths are arrays.
  const leaves = (o: Record<string, unknown>, p: string[] = []): [string, unknown][] =>
    Object.entries(o).flatMap(([k, v]) =>
      v && typeof v === 'object' ? leaves(v as Record<string, unknown>, [...p, k]) : [[[...p, k].join(' / '), v]],
    );
  const en = leaves(lang('en'))
    .map(([k]) => k)
    .sort();
  for (const a of manifest.Actions) assert.ok(en.includes(`${a.UUID} / Name`), a.UUID);
  for (const l of LANGUAGES) {
    const d = leaves(lang(l));
    assert.deepEqual(d.map(([k]) => k).sort(), en, l);
    for (const [k, v] of d) assert.ok(typeof v === 'string' && v.trim() !== '', `${l} ${k}`);
  }
});

test('every text the keys and the inspectors use exists', () => {
  // As the SDK's streamDeck.i18n.translate looks a key up: each dot goes one level down in Localization.
  const localization = lang('en').Localization as Record<string, unknown>;
  const text = (key: string): unknown =>
    key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], localization);
  const keySrc = readFileSync('src/key.ts', 'utf8');
  const kinds = keySrc.match(/export type KeyText =([^;]+);/)?.[1].match(/'([a-zA-Z]+)'/g) ?? [];
  assert.ok(kinds.length > 10);
  for (const k of kinds) assert.equal(typeof text(`key.${k.slice(1, -1)}`), 'string', k);
  const ui = readdirSync(join(dir, 'ui'))
    .filter((f) => f.endsWith('.html'))
    .map((f) => readFileSync(join(dir, 'ui', f), 'utf8'))
    .join('\n');
  const used = [
    ...[...ui.matchAll(/__MSG_([a-zA-Z]+)__/g)].map((m) => m[1]),
    ...[...ui.matchAll(/data-i18n="([a-zA-Z]+)"/g)].map((m) => m[1]),
    // Account states and list errors (nortif.js picks them by name).
    'ok',
    'none',
    'checking',
    'refused',
    'unreachable',
    'forbidden',
    'notFound',
    'rateLimited',
  ];
  for (const k of used) assert.equal(typeof text(`pi.${k}`), 'string', k);
});
