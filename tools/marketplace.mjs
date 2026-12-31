// Elgato Marketplace images (Maker Console): the app icon (288 x 288 PNG), the thumbnail and the gallery images
// (1920 x 960 PNG), English text only. Written to dist/marketplace/ (git-ignored).
//
//   node tools/marketplace.mjs "<path to 0. Style Guide>" "<folder with Montserrat-Medium/SemiBold/Bold.ttf>"
//
// The keys are drawn by the plugin's own src/draw.ts; the screenshots are the English raw pictures of
// tools/screenshots (capture.sh en) from the real Stream Deck app on the fake Nortif Control (made-up data).
// Colours are brand tokens (dark), the typeface is Montserrat (the brand's display face).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { keySvg } from '../src/draw.ts';

const [guide, fonts] = process.argv.slice(2);
if (!guide || !fonts) {
  console.error('usage: node tools/marketplace.mjs "<path to 0. Style Guide>" "<Montserrat font folder>"');
  process.exit(1);
}
const OUT = 'dist/marketplace';
const RAW = 'tools/screenshots/pictures/raw';
const W = 1920;
const H = 960;
const C = {
  navy900: '#042143', // --nt-navy-900
  navy800: '#132e50', // --nt-navy-800
  navy700: '#243e5f', // --nt-navy-700
  blue: '#01a0e9', // --nt-blue-500
  text: '#f5f7fa', // --nt-gray-50
  muted: '#a7abb1', // --nt-gray-400
};
const FONT = 'Montserrat';
const fontFiles = ['Montserrat-Medium.ttf', 'Montserrat-SemiBold.ttf', 'Montserrat-Bold.ttf'].map((f) =>
  join(fonts, f),
);

mkdirSync(OUT, { recursive: true });

function png(svg, name, width) {
  const out = new Resvg(svg, {
    fitTo: { mode: 'width', value: width },
    font: { fontFiles, loadSystemFonts: true, defaultFontFamily: FONT },
  })
    .render()
    .asPng();
  writeFileSync(join(OUT, name), out);
  console.log(join(OUT, name));
}

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function text(x, y, s, size, weight, color, anchor = 'start') {
  return `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${esc(s)}</text>`;
}

/** A Stream Deck key: the plugin's 144 px image in a dark bezel, `size` px wide. */
function key(x, y, size, view) {
  const inner = keySvg(view)
    .replace(/^<svg[^>]*>/, '')
    .replace(/<\/svg>$/, '');
  const pad = size * 0.06;
  const r = size * 0.16;
  return `<g>
    <rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${r}" fill="#111317" stroke="${C.navy700}" stroke-width="${size * 0.012}"/>
    <svg x="${x + pad}" y="${y + pad}" width="${size - 2 * pad}" height="${size - 2 * pad}" viewBox="0 0 144 144">
      <defs><clipPath id="k${x}-${y}"><rect width="144" height="144" rx="18"/></clipPath></defs>
      <g clip-path="url(#k${x}-${y})">${inner}</g>
    </svg>
  </g>`;
}

/** Part of a raw screenshot (screen pixels), drawn at x, y, `width` px wide, with a thin frame. */
function shot(file, [sx, sy, sw, sh], x, y, width) {
  const data = readFileSync(join(RAW, file)).toString('base64');
  const height = (width * sh) / sw;
  return `<rect x="${x - 2}" y="${y - 2}" width="${width + 4}" height="${height + 4}" rx="10" fill="${C.navy700}"/>
    <svg x="${x}" y="${y}" width="${width}" height="${height}" viewBox="${sx} ${sy} ${sw} ${sh}">
      <image width="2560" height="1600" href="data:image/png;base64,${data}"/>
    </svg>`;
}

function page(body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <rect width="${W}" height="${H}" fill="${C.navy900}"/>${body}</svg>`;
}

function heading(title, line) {
  return text(120, 150, title, 64, 700, C.text) + text(120, 210, line, 30, 500, C.muted);
}

const logo = readFileSync(join(guide, 'Logo_horizontal light.svg'), 'utf8')
  .replace(/<\?xml[^>]*>/, '')
  .replace(/<svg /, '<svg x="120" y="96" width="260" height="101" ');

const europe = { kind: 'preset', icon: 'dx', name: 'Europe', axes: ['AZ'], targets: '45°' };
const bearing = { kind: 'bearing', value: '200°', point: 'S · 30°', deg: 200, axis: 'AZ' };
const turn = { kind: 'turn', dir: 'right', value: '95°' };
const stop = { kind: 'stop', label: 'STOP' };
const position = { kind: 'position', az: '95°', el: '10°' };
const digit = (label) => ({ kind: 'keypad', key: 'digit', label });
const go = { kind: 'go', axis: 'AZ', value: '275°', go: 'GO' };

// App icon: the brand icon for dark backgrounds on a navy square.
{
  const svg = readFileSync(join(guide, 'Icon dark.svg'), 'utf8');
  const bbox = new Resvg(svg).getBBox();
  const side = Math.max(bbox.width, bbox.height) / 0.62;
  const x = bbox.x + bbox.width / 2 - side / 2;
  const y = bbox.y + bbox.height / 2 - side / 2;
  const icon = svg
    .replace(/<\?xml[^>]*>/, '')
    .replace(/viewBox="[^"]*"/, `viewBox="${x} ${y} ${side} ${side}"`)
    .replace(/<svg /, '<svg width="288" height="288" ');
  png(
    `<svg xmlns="http://www.w3.org/2000/svg" width="288" height="288"><rect width="288" height="288" fill="${C.navy900}"/>${icon}</svg>`,
    'app-icon.png',
    288,
  );
}

// Thumbnail: name, line, three keys.
png(
  page(`${logo}
    ${text(120, 470, 'Turn your antenna', 84, 700, C.text)}
    ${text(124, 550, 'Ready pages: bearings, presets, keypad', 40, 500, C.muted)}
    ${text(124, 610, 'Big numbers you can read from across the room', 40, 500, C.muted)}
    ${text(124, 840, 'For Nortif Drive, through Nortif Control', 28, 600, C.blue)}
    ${key(1060, 330, 230, { ...europe, state: 'at' })}
    ${key(1320, 330, 230, { ...position, state: 'ready' })}
    ${key(1580, 330, 230, { ...stop, state: 'ready' })}`),
  'thumbnail.png',
  W,
);

// Gallery 1: the three pages of the Nortif profile, as the real Stream Deck app shows them.
{
  const KEYS = [655, 240, 709, 424];
  const pages = [
    ['Overview', 'keys-target.en.png'],
    ['Presets', 'keys-presets.en.png'],
    ['Keypad', 'keys-keypad.en.png'],
  ];
  png(
    page(`${heading('Ready to use, three pages', 'Installing adds the Nortif profile. The top right key shows the next page and switches to it.')}
      ${pages
        .map(
          ([label, file], i) =>
            text(120 + i * 580, 360, label, 36, 600, C.text) + shot(file, KEYS, 120 + i * 580, 390, 540),
        )
        .join('')}`),
    'gallery-1-pages.png',
    W,
  );
}

// Gallery 2: the keys, moving and ready, and a keypad (Go, then the same key as Stop while its move runs).
{
  const s = 220;
  const row = (y, label, views) =>
    text(120, y + s / 2 + 14, label, 36, 600, C.text) + views.map((v, i) => key(560 + i * (s + 40), y, s, v)).join('');
  png(
    page(`${heading('Readable from across the room', 'Big numbers and words, no gauges: what the key does and where the antenna is.')}
      ${row(320, 'Turning', [
        { ...bearing, state: 'moving' },
        { ...turn, state: 'moving' },
        { kind: 'position', az: '95°', to: '200°', state: 'moving' },
        { ...stop, state: 'moving' },
      ])}
      ${row(620, 'Keypad', [
        { ...digit('2'), state: 'ready' },
        { ...digit('7'), state: 'ready' },
        { ...digit('5'), state: 'ready' },
        { ...go, state: 'ready' },
        { ...go, go: 'STOP', state: 'moving' },
      ])}`),
    'gallery-2-keys.png',
    W,
  );
}

// Gallery 3: set-up.
png(
  page(`${heading('Set up in a minute', 'Paste your Nortif Control token once: every key uses it, and it stays on this computer.')}
    ${text(120, 400, '1  Install the plugin and its profile', 38, 600, C.text)}
    ${text(120, 480, '2  Paste your API token', 38, 600, C.text)}
    ${text(120, 560, '3  Every key moves your Drive', 38, 600, C.text)}
    ${shot('page.en.png', [620, 860, 775, 378], 1000, 290, 800)}`),
  'gallery-3-setup.png',
  W,
);

// Gallery 4: keys that say what is wrong.
{
  const s = 280;
  const cases = [
    ['No token yet', { ...europe, state: 'message', message: 'No token' }],
    ['Drive not connected', { ...europe, state: 'message', message: 'Drive offline' }],
    ['A rotator reports a fault', { ...bearing, state: 'message', message: 'Fault' }],
  ];
  png(
    page(`${heading('Keys that say what is wrong', 'When a key cannot show the antenna, it says why, so you know what to fix.')}
      ${cases
        .map(
          ([label, view], i) =>
            key(220 + i * 560, 330, s, view) +
            text(220 + i * 560 + s / 2, 330 + s + 80, label, 32, 600, C.text, 'middle'),
        )
        .join('')}`),
    'gallery-4-messages.png',
    W,
  );
}
