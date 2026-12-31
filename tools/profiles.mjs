// Writes the profiles the plugin brings (com.nortif.rotator.sdPlugin/profiles/<name>.streamDeckProfile) from the
// layout table in src/profiles.ts. A .streamDeckProfile is a zip of one <UUID>.sdProfile folder, as Stream Deck's own
// default profiles: manifest.json (model, name, page order) and Profiles/<page ID>/manifest.json (the keys of a page).
// IDs are derived from the names, so the files only change when the layout or the plugin version does.
// Usage: node tools/profiles.mjs            writes the files
//        node tools/profiles.mjs --check    fails when a file is not what the table gives (test/profiles.test.ts)
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { PROFILES } from '../src/profiles.ts';

const PLUGIN = 'com.nortif.rotator.sdPlugin';
const manifest = JSON.parse(readFileSync(`${PLUGIN}/manifest.json`, 'utf8'));
const NAMES = Object.fromEntries(manifest.Actions.map((a) => [a.UUID, a.Name]));

/** A UUID (version 5 layout) from a name: the same name gives the same UUID. */
export function nameUuid(name) {
  const h = createHash('sha1').update(`com.nortif.rotator/${name}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** The folder name Stream Deck gives a page: its UUID's 128 bits in base 32 (0-9, A-T, V, W) and a Z. */
export function pageFolder(uuid) {
  const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTVW';
  let bits = BigInt(`0x${uuid.replaceAll('-', '')}`) << 2n; // 128 bits padded to 130, 26 digits of 5 bits
  let out = '';
  for (let i = 0; i < 26; i++) {
    out = ALPHABET[Number(bits & 31n)] + out;
    bits >>= 5n;
  }
  return `${out}Z`;
}

function action(layout, page, col, row, k) {
  const uuid = `com.nortif.rotator.${k.action}`;
  return {
    ActionID: nameUuid(`${layout.name}/${page}/${col},${row}`),
    LinkedTitle: true,
    Name: NAMES[uuid] ?? k.action,
    Plugin: { Name: manifest.Name, UUID: manifest.UUID, Version: manifest.Version },
    Resources: null,
    Settings: k.settings,
    State: 0,
    States: [{}],
    UUID: uuid,
  };
}

/** The files of one profile: [path in the zip, content]. */
export function profileFiles(layout) {
  const root = `${nameUuid(layout.name).toUpperCase()}.sdProfile`;
  const ids = layout.pages.map((p) => nameUuid(`${layout.name}/page/${p.name}`));
  const empty = nameUuid(`${layout.name}/page/default`);
  const files = [];
  const top = {
    Device: { Model: layout.model, UUID: '' },
    Name: layout.name.replace(/^profiles\//, ''),
    Pages: { Current: ids[0], Default: empty, Pages: ids },
    Version: '2.0',
  };
  files.push([`${root}/manifest.json`, JSON.stringify(top)]);
  const controllers = (actions) => [
    { Actions: actions, Type: 'Keypad' },
    ...layout.extraControllers.map((Type) => ({ Actions: {}, Type })),
  ];
  layout.pages.forEach((page, i) => {
    const actions = {};
    page.keys.forEach((k, n) => {
      if (!k) return;
      const col = n % layout.columns;
      const row = Math.floor(n / layout.columns);
      actions[`${col},${row}`] = action(layout, page.name, col, row, k);
    });
    const body = { Controllers: controllers(actions), Icon: '', Name: '' };
    files.push([`${root}/Profiles/${pageFolder(ids[i])}/manifest.json`, JSON.stringify(body)]);
  });
  const blank = { Controllers: controllers({}), Icon: '', Name: '' };
  files.push([`${root}/Profiles/${pageFolder(empty)}/manifest.json`, JSON.stringify(blank)]);
  return files;
}

/** A zip of these files, stored (not compressed), with a fixed date: the same files give the same bytes. */
export function zip(files) {
  const TIME = 0; // 00:00:00
  const DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // 2026-01-01
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of files) {
    const data = Buffer.from(text, 'utf8');
    const path = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(TIME, 10);
    local.writeUInt16LE(DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(path.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, path, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(TIME, 12);
    central.writeUInt16LE(DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(path.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, path);
    offset += 30 + path.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

export function profilePath(layout) {
  return `${PLUGIN}/${layout.name}.streamDeckProfile`;
}

if (import.meta.main) {
  const check = process.argv.includes('--check');
  let stale = 0;
  mkdirSync(`${PLUGIN}/profiles`, { recursive: true });
  for (const layout of PROFILES) {
    const bytes = zip(profileFiles(layout));
    const out = profilePath(layout);
    if (check) {
      let old;
      try {
        old = readFileSync(out);
      } catch {
        old = Buffer.alloc(0);
      }
      if (!old.equals(bytes)) {
        stale++;
        console.error(`${out} is out of date: run node tools/profiles.mjs`);
      }
    } else {
      writeFileSync(out, bytes);
      console.log(out);
    }
  }
  if (stale) process.exit(1);
}
