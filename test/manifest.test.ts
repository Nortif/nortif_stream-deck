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
    ['com.nortif.rotator.preset', 'com.nortif.rotator.bearing', 'com.nortif.rotator.stop'],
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
  const uuids = readdirSync('src/actions').map((f) => {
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
