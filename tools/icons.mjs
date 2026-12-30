// Plugin icon (Stream Deck preferences and Marketplace: PNG, 256 and 512 px) from the style guide's "Icon dark.svg"
// (the icon for dark backgrounds; Stream Deck's interface is dark): trimmed to the artwork, centred on a transparent square.
// Usage: node tools/icons.mjs "<path to 0. Style Guide>"
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const guide = process.argv[2];
if (!guide) {
  console.error('usage: node tools/icons.mjs "<path to 0. Style Guide>"');
  process.exit(1);
}
const svg = readFileSync(join(guide, 'Icon dark.svg'), 'utf8');
const bbox = new Resvg(svg).getBBox();
if (!bbox) throw new Error('empty icon');
// A square around the artwork with 8 % margin on each side.
const side = Math.max(bbox.width, bbox.height) / 0.84;
const x = bbox.x + bbox.width / 2 - side / 2;
const y = bbox.y + bbox.height / 2 - side / 2;
const square = svg.replace(/viewBox="[^"]*"/, `viewBox="${x} ${y} ${side} ${side}"`);
for (const [suffix, size] of [
  ['', 256],
  ['@2x', 512],
]) {
  const png = new Resvg(square, { fitTo: { mode: 'width', value: size } }).render().asPng();
  const out = `com.nortif.rotator.sdPlugin/imgs/plugin/icon${suffix}.png`;
  writeFileSync(out, png);
  console.log(out, size);
}
