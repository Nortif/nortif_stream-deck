// The default key image of each action (com.nortif.rotator.sdPlugin/imgs/keys/<action>.svg): what Stream Deck shows in
// the action list and on a key before the plugin draws it. Drawn by src/draw.ts, so they match the live keys.
// Usage: node tools/key-images.mjs
import { writeFileSync } from 'node:fs';
import { keySvg } from '../src/draw.ts';

const ready = { state: 'ready' };
const KEYS = {
  preset: { ...ready, kind: 'preset', icon: 'location', name: 'Preset', axes: ['AZ'], targets: '' },
  bearing: { ...ready, kind: 'bearing', value: '45°', point: 'NE', deg: 45, axis: 'AZ' },
  turn: { ...ready, kind: 'turn', dir: 'right', value: '—' },
  stop: { ...ready, kind: 'stop', label: 'STOP' },
  parking: { ...ready, kind: 'parking', name: 'Parking', axes: ['AZ'], targets: '' },
  keypad: { ...ready, kind: 'keypad', key: 'digit', label: '1' },
  position: { ...ready, kind: 'position', az: '—' },
  page: { ...ready, kind: 'next', to: 'presets', label: 'Next page' },
};
for (const [name, view] of Object.entries(KEYS)) {
  const out = `com.nortif.rotator.sdPlugin/imgs/keys/${name}.svg`;
  writeFileSync(out, `${keySvg(view)}\n`);
  console.log(out);
}
