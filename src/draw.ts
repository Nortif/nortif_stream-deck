// Key images, 144 x 144 px SVG, as designed in the wireframes (page Stream Deck): no gauges, big numbers and words
// that read from a distance. Numbers in JetBrains Mono, words in Montserrat, chips and messages in Inter; the text is
// drawn as outlines (src/glyphs.json, tools/keyart.py) because Stream Deck draws SVG text with the computer's fonts.
// Colours: the brand dark tokens (Stream Deck is dark).

import GLYPHS from './glyphs.json' with { type: 'json' };
import ICONS from './icons.json' with { type: 'json' };

/** Brand tokens, dark theme. */
export const COLORS = {
  surface: '#042143', // navy 900: key background
  raised: '#132e50', // navy 800: keypad keys
  chip: '#243e5f', // navy 700: axis chips
  ring: '#3e5471', // navy 600: dimmed content
  subtle: '#033861', // primary subtle (dark): at target
  primary: '#01a0e9', // blue 500
  onPrimary: '#00122c', // navy 950
  text: '#f5f7fa', // gray 50
  muted: '#a7abb1', // gray 400
  danger: '#f47b74', // danger (dark)
  emptyValue: '#0b5f8f', // the dash of an empty Go key, on blue
} as const;

const SIZE = 144;
const PAD = 12;

export type KeyState = 'ready' | 'at' | 'moving' | 'message';
export type Direction = 'left' | 'right' | 'up' | 'down';

interface Base {
  /**
   * - `ready`: live, not at the key's target
   * - `at`: the antenna is at the key's target
   * - `moving`: this key's move runs (Stop: some rotator turns; Turn: it turns this way; Go: it is a Stop key)
   * - `message`: no live value; `message` says why (set up, offline, token refused...)
   */
  state: KeyState;
  message?: string;
}

export type KeyView = Base &
  (
    | {
        kind: 'preset';
        name: string;
        /** A category icon of the icon set (src/icons.json), or none. */
        icon?: string;
        /** A number icon (1 to 5) in place of the icon. */
        number?: number;
        /** The axes it moves: AZ, EL, AZ 2... */
        axes: string[];
        /** Its targets: "45°", "120° · 10°". */
        targets: string;
      }
    | { kind: 'parking'; name: string; axes: string[]; targets: string }
    | {
        kind: 'bearing';
        /** The big number: "45°". */
        value: string;
        /** Under it: the compass point, and the elevation when one is set; or the name the user gave the key. */
        point: string;
        /** `point` is the user's name: drawn brighter, and it may shrink further before it is cut. */
        named?: boolean;
        /** The azimuth, for the direction hint; none for an elevation-only bearing. */
        deg?: number;
        axis: string;
      }
    | { kind: 'turn'; dir: Direction; value: string }
    | { kind: 'stop'; label: string }
    | { kind: 'position'; az: string; el?: string; to?: string; caption?: string }
    | { kind: 'keypad'; key: 'digit' | 'decimal' | 'delete'; label: string }
    | {
        kind: 'go';
        axis: string;
        /** What is typed; while the key's move runs (`moving`), its target. */
        value: string;
        invalid?: string;
        /** GO, or STOP while the key's move runs. */
        go: string;
      }
    | {
        kind: 'next';
        /** The page it goes to: its icon is drawn. */
        to: 'overview' | 'turn' | 'presets' | 'keypad';
        /** The page's name, in the image's description only. */
        label: string;
      }
  );

export type KeyKind = KeyView['kind'];

// ------------------------------------------------------------------ text as outlines

type Face = keyof typeof GLYPHS;
type Glyphs = Record<string, [number, string]>;

/** Font stacks for characters the outlines lack (Japanese, other scripts): the computer's fonts draw them. */
const FALLBACK: Record<Face, { family: string; weight: number }> = {
  mono: { family: "'JetBrains Mono', Consolas, Menlo, monospace", weight: 500 },
  bold: { family: "Montserrat, 'Segoe UI', 'Hiragino Sans', 'Yu Gothic UI', Meiryo, sans-serif", weight: 700 },
  semi: { family: "Montserrat, 'Segoe UI', 'Hiragino Sans', 'Yu Gothic UI', Meiryo, sans-serif", weight: 600 },
  ui: { family: "Inter, 'Segoe UI', 'Hiragino Sans', 'Yu Gothic UI', Meiryo, sans-serif", weight: 600 },
};

/** Text styles of the design: face, size and line height in px of the 144 px key. */
const STYLE = {
  digit: ['mono', 88, 96],
  big: ['mono', 52, 60],
  num: ['mono', 44, 52],
  numS: ['mono', 36, 44],
  target: ['mono', 20, 24],
  stop: ['bold', 38, 44],
  name: ['bold', 28, 32],
  nameS: ['bold', 22, 26],
  word: ['semi', 24, 28],
  go: ['bold', 26, 30],
  chip: ['ui', 15, 18],
  msg: ['ui', 16, 19],
} as const satisfies Record<string, readonly [Face, number, number]>;
type Style = keyof typeof STYLE;

/** Numbers are set 6 % tighter: the monospaced degree sign leaves a gap otherwise. */
const TRACKING: Record<Face, number> = { mono: -0.06, bold: 0, semi: 0, ui: 0 };

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;

function glyph(face: Face, ch: string): [number, string] | undefined {
  return (GLYPHS[face].glyphs as unknown as Glyphs)[ch];
}

function advance(face: Face, ch: string, size: number): number {
  const g = glyph(face, ch);
  return (g ? g[0] / 1000 : WIDE.test(ch) ? 1 : 0.6) * size;
}

/** Width of a text in px, in a face of the key images. */
export function textWidth(s: string, face: Face, size: number): number {
  const chars = [...s];
  let w = 0;
  for (const ch of chars) w += advance(face, ch, size);
  return w + TRACKING[face] * size * Math.max(0, chars.length - 1);
}

/** Escapes text for SVG. */
export function escapeXml(s: string): string {
  return s.replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] ?? c,
  );
}

function r1(n: number): number {
  return Math.round(n * 10) / 10;
}

type Align = 'left' | 'center' | 'right';

/** The texts drawn by the key being drawn: its image's description (for screen readers and tests). */
let drawn: string[] = [];

/**
 * A line of text in a box: `top` is the top of its line box, as in the design; `x` and `w` its left side and width.
 * Glyphs the outlines have are paths; any other character is SVG text in the computer's fonts.
 */
function line(
  s: string,
  style: Style,
  x: number,
  top: number,
  w: number,
  color: string,
  align: Align = 'center',
  size?: number,
): string {
  const [face, designSize, lh] = STYLE[style];
  const px = size ?? designSize;
  drawn.push(s);
  const font = GLYPHS[face];
  const k = px / 1000;
  // The font's ascender and descender centred in the line height, as the design tool places them.
  const baseline = r1(top + (lh * (px / designSize) - (font.asc + font.desc) * k) / 2 + font.asc * k);
  const width = textWidth(s, face, px);
  let pen = align === 'left' ? x : align === 'right' ? x + w - width : x + (w - width) / 2;
  const track = TRACKING[face] * px;
  const out: string[] = [];
  // Characters without outlines are drawn together, one SVG text per run, so the font keeps its own spacing.
  let run = '';
  let runAt = 0;
  const flush = () => {
    if (!run) return;
    const f = FALLBACK[face];
    out.push(
      `<text x="${r1(runAt)}" y="${baseline}" font-family="${f.family}" font-size="${px}" font-weight="${f.weight}">${escapeXml(run)}</text>`,
    );
    run = '';
  };
  for (const ch of s) {
    const g = glyph(face, ch);
    if (g) {
      flush();
      if (g[1]) out.push(`<path transform="translate(${r1(pen)} ${baseline}) scale(${k})" d="${g[1]}"/>`);
    } else {
      if (!run) runAt = pen;
      run += ch;
    }
    pen += advance(face, ch, px) + track;
  }
  flush();
  return `<g fill="${color}">${out.join('')}</g>`;
}

/** The text and size that fit `maxWidth`: the style's size first, then smaller (down to `minSize`), then cut. */
export function fitText(s: string, style: Style, maxWidth: number, minSize: number): { text: string; size: number } {
  const [face, size] = STYLE[style];
  const text = s.trim();
  for (let f = size; f >= minSize; f -= 1) if (textWidth(text, face, f) <= maxWidth) return { text, size: f };
  const chars = [...text];
  while (chars.length > 1 && textWidth(`${chars.join('')}…`, face, minSize) > maxWidth) chars.pop();
  return { text: `${chars.join('').trimEnd()}…`, size: minSize };
}

/** A line that fits its box: smaller first, then cut with an ellipsis. */
function fitted(
  s: string,
  style: Style,
  x: number,
  top: number,
  w: number,
  color: string,
  minSize: number,
  align: Align = 'center',
): string {
  const fit = fitText(s, style, w, minSize);
  return line(fit.text, style, x, top, w, color, align, fit.size);
}

/** A message on one or two lines, from `top`; two lines move up by half a line. */
function message(s: string, top: number, color: string): string {
  const x = PAD - 4;
  const w = SIZE - 2 * PAD + 8;
  const [face, size, lh] = STYLE.msg;
  const text = s.trim();
  if (textWidth(text, face, size) <= w) return line(text, 'msg', x, top, w, color);
  const words = text.split(/\s+/);
  if (words.length > 1) {
    // Two lines, split where both halves are closest in width.
    let best = 1;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (let i = 1; i < words.length; i++) {
      const d = Math.abs(
        textWidth(words.slice(0, i).join(' '), face, size) - textWidth(words.slice(i).join(' '), face, size),
      );
      if (d < bestDiff) {
        bestDiff = d;
        best = i;
      }
    }
    const t = top - lh / 2;
    return (
      fitted(words.slice(0, best).join(' '), 'msg', x, t, w, color, 13) +
      fitted(words.slice(best).join(' '), 'msg', x, t + lh, w, color, 13)
    );
  }
  return fitted(text, 'msg', x, top, w, color, 12);
}

// ------------------------------------------------------------------ shapes

/** The axis chips (AZ, EL), at the top right; `left` puts them at the top left. */
function chips(list: string[], o: { left?: boolean; fill?: string; color?: string } = {}): string {
  const [face, size] = STYLE.chip;
  const out: string[] = [];
  const widths = list.map((c) => textWidth(c, face, size) + 14);
  let x = o.left ? PAD : SIZE - PAD - widths.reduce((a, b) => a + b, 0) - 4 * Math.max(0, list.length - 1);
  list.forEach((c, i) => {
    const w = widths[i] ?? 0;
    out.push(`<rect x="${r1(x)}" y="${PAD}" width="${r1(w)}" height="24" rx="6" fill="${o.fill ?? COLORS.chip}"/>`);
    out.push(line(c, 'chip', x, PAD + 3, w, o.color ?? COLORS.text));
    x += w + 4;
  });
  return out.join('');
}

/** Whether the icon set has this icon. */
export function hasIcon(name: string): boolean {
  return Object.hasOwn(ICONS, name);
}

/** An icon of the icon set (24 px grid, stroked), at `size` px. */
function icon(name: string, x: number, y: number, size: number, color: string): string {
  const inner = (ICONS as Record<string, string>)[name];
  if (!inner) return '';
  const k = Math.round((size / 24) * 1000) / 1000;
  return `<g transform="translate(${x} ${y}) scale(${k})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</g>`;
}

const TRIANGLES: Record<Direction, [number, number][]> = {
  up: [
    [0, -1],
    [1, 0.75],
    [-1, 0.75],
  ],
  down: [
    [0, 1],
    [1, -0.75],
    [-1, -0.75],
  ],
  left: [
    [-1, 0],
    [0.75, -1],
    [0.75, 1],
  ],
  right: [
    [1, 0],
    [-0.75, -1],
    [-0.75, 1],
  ],
};

/** A filled triangle pointing left, right, up or down, centred on (cx, cy). */
function triangle(dir: Direction, cx: number, cy: number, s: number, color: string): string {
  const d = TRIANGLES[dir].map(([x, y]) => `${r1(cx + x * s)},${r1(cy + y * s)}`).join(' ');
  return `<polygon points="${d}" fill="${color}" stroke="${color}" stroke-width="6" stroke-linejoin="round"/>`;
}

/** A small arrow at the top right pointing at the bearing: a hint, not a gauge. */
function hint(deg: number, color: string): string {
  const a = (deg * Math.PI) / 180;
  const cx = SIZE - PAD - 14;
  const cy = PAD + 14;
  const tip = [cx + 13 * Math.sin(a), cy - 13 * Math.cos(a)];
  const tail = [cx - 11 * Math.sin(a), cy + 11 * Math.cos(a)];
  const wing = (d: number) => [(tip[0] ?? 0) - 9 * Math.sin(a + d), (tip[1] ?? 0) + 9 * Math.cos(a + d)];
  const p = (q: number[]) => q.map(r1).join(' ');
  return `<path d="M${p(tail)}L${p(tip)}M${p(wing(-0.5))}L${p(tip)}L${p(wing(0.5))}" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function outline(color: string, width: number): string {
  const h = width / 2;
  return `<rect x="${h}" y="${h}" width="${SIZE - width}" height="${SIZE - width}" rx="${18 - h}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
}

/** The icon of a page of the plugin's profiles, `size` px square at (x, y): compass, four arrows, star, keypad. */
function pageIcon(
  to: 'overview' | 'turn' | 'presets' | 'keypad',
  x: number,
  y: number,
  size: number,
  color: string,
): string {
  if (to === 'overview') return icon('bearing', x, y, size, color);
  if (to === 'presets') return icon('star', x, y, size, color);
  if (to === 'keypad') {
    const d = size / 3;
    const dots: string[] = [];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        dots.push(
          `<rect x="${r1(x + c * d + d * 0.2)}" y="${r1(y + r * d + d * 0.2)}" width="${r1(d * 0.6)}" height="${r1(d * 0.6)}" rx="4" fill="${color}"/>`,
        );
      }
    }
    return dots.join('');
  }
  // Turn: four small triangles round the centre.
  const m = size / 2;
  const e = size * 0.14;
  const a = size * 0.12;
  const at: [Direction, number, number][] = [
    ['up', m, e],
    ['down', m, size - e],
    ['left', e, m],
    ['right', size - e, m],
  ];
  return at
    .map(([dir, cx, cy]) => {
      const pts = TRIANGLES[dir].map(([px, py]) => `${r1(x + cx + px * a)},${r1(y + cy + py * a)}`).join(' ');
      return `<polygon points="${pts}" fill="${color}" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>`;
    })
    .join('');
}

// ------------------------------------------------------------------ keys

function background(view: KeyView): string {
  if (view.state === 'at') return COLORS.subtle;
  switch (view.kind) {
    case 'stop':
      return view.state === 'message' ? COLORS.chip : COLORS.danger;
    case 'keypad':
      return COLORS.raised;
    case 'go':
      return view.invalid || view.state === 'moving' ? COLORS.danger : COLORS.primary;
    case 'turn':
      return view.state === 'moving' ? COLORS.primary : COLORS.surface;
    default:
      return COLORS.surface;
  }
}

function body(view: KeyView): string {
  const dim = view.state === 'message';
  const ink = dim ? COLORS.ring : COLORS.text;
  const accent = dim ? COLORS.ring : COLORS.primary;
  const inner = SIZE - 2 * PAD;
  switch (view.kind) {
    case 'preset': {
      const parts: string[] = [];
      if (!view.name) {
        // No name (Nortif Control and the Drive show such a preset by its icon alone): a bigger icon or number.
        if (view.number !== undefined) parts.push(fitted(String(view.number), 'big', 0, 36, SIZE, accent, 36));
        else if (view.icon) parts.push(icon(view.icon, (SIZE - 60) / 2, 34, 60, accent));
        parts.push(chips(view.axes));
      } else if (view.number !== undefined) {
        parts.push(line(String(view.number), 'big', PAD, 18, 60, accent, 'left'));
        parts.push(chips(view.axes));
        parts.push(fitted(view.name, 'nameS', PAD, 82, inner, ink, 16));
      } else {
        if (view.icon) parts.push(icon(view.icon, PAD, PAD, 40, accent));
        parts.push(chips(view.axes));
        parts.push(fitted(view.name, [...view.name].length > 7 ? 'nameS' : 'name', PAD, 62, inner, ink, 16));
      }
      if (!dim && view.targets) parts.push(fitted(view.targets, 'target', PAD, 108, inner, COLORS.muted, 14));
      return parts.join('');
    }
    case 'parking':
      return (
        icon('parking', PAD, PAD, 40, accent) +
        chips(view.axes) +
        fitted(view.name, 'nameS', PAD, 66, inner, ink, 16) +
        (!dim && view.targets ? fitted(view.targets, 'target', PAD, 108, inner, COLORS.muted, 14) : '')
      );
    case 'bearing':
      return (
        chips([view.axis], { left: true }) +
        (view.deg !== undefined ? hint(view.deg, accent) : '') +
        fitted(view.value, 'big', 0, 42, SIZE, ink, 36) +
        (!dim && view.point
          ? fitted(view.point, 'word', PAD, 104, inner, view.named ? ink : COLORS.muted, view.named ? 14 : 16)
          : '')
      );
    case 'turn': {
      const color = view.state === 'moving' ? COLORS.onPrimary : ink;
      return (
        triangle(view.dir, SIZE / 2, 42, 22, color) +
        (dim ? '' : fitted(view.value || '—', 'num', 0, 80, SIZE, color, 30))
      );
    }
    case 'stop':
      return fitted(view.label, 'stop', 4, dim ? 34 : 50, SIZE - 8, dim ? COLORS.muted : COLORS.onPrimary, 22);
    case 'position': {
      const color = view.state === 'moving' ? COLORS.primary : ink;
      if (view.el !== undefined) {
        return (
          line('AZ', 'chip', PAD, 32, 30, COLORS.muted, 'left') +
          fitted(view.az, 'numS', 36, 20, SIZE - 36 - PAD, color, 26, 'right') +
          line('EL', 'chip', PAD, 92, 30, COLORS.muted, 'left') +
          fitted(view.el, 'numS', 36, 80, SIZE - 36 - PAD, color, 26, 'right')
        );
      }
      const under =
        view.state === 'moving' && view.to
          ? fitted(`→ ${view.to}`, 'target', PAD, 108, inner, COLORS.muted, 14)
          : view.caption && !dim
            ? fitted(view.caption, 'msg', PAD, 110, inner, COLORS.muted, 12)
            : '';
      return (
        line('AZ', 'chip', PAD, PAD, 40, COLORS.muted, 'left') + fitted(view.az, 'big', 0, 40, SIZE, color, 36) + under
      );
    }
    case 'keypad':
      if (view.key === 'delete') {
        return (
          `<path d="M48 44L112 44L112 100L48 100L24 72Z" fill="none" stroke="${COLORS.text}" stroke-width="6" stroke-linejoin="round"/>` +
          `<path d="M66 58L94 86M94 58L66 86" fill="none" stroke="${COLORS.text}" stroke-width="6" stroke-linecap="round"/>`
        );
      }
      return line(view.label, 'digit', 0, view.key === 'decimal' ? 4 : 22, SIZE, COLORS.text);
    case 'next':
      // The page it goes to, and a chevron under it. The name is for the description only.
      drawn.push(view.label);
      return (
        pageIcon(view.to, 36, 24, 72, dim ? COLORS.ring : COLORS.primary) +
        (dim
          ? ''
          : `<path d="M68 104L76 112L68 120" fill="none" stroke="${COLORS.muted}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`)
      );
    case 'go': {
      const color = COLORS.onPrimary;
      const red = view.invalid || view.state === 'moving';
      const chip = chips([view.axis], {
        left: true,
        fill: COLORS.onPrimary,
        color: red ? COLORS.danger : COLORS.primary,
      });
      if (view.state === 'moving') {
        // A Stop key while its move runs: STOP as on the Stop key, and where the antenna is going.
        return (
          chip +
          fitted(view.go, 'stop', 4, 50, SIZE - 8, color, 22) +
          fitted(`→ ${view.value}`, 'target', PAD, 108, inner, color, 14)
        );
      }
      const value = view.value
        ? fitted(view.value, [...view.value].length > 5 ? 'numS' : 'num', 0, 46, SIZE, color, 26)
        : line('—', 'num', 0, 46, SIZE, COLORS.emptyValue);
      // A message (set up, offline...) takes the place of GO.
      if (dim) return chip + value;
      const bottom = view.invalid
        ? fitted(view.invalid, 'chip', PAD, 110, inner, color, 12)
        : fitted(view.go, 'go', PAD, 102, inner, color, 18);
      return chip + value + bottom;
    }
  }
}

/** The key image as an SVG document. */
export function keySvg(view: KeyView): string {
  drawn = [];
  const parts = [`<rect width="${SIZE}" height="${SIZE}" fill="${background(view)}"/>`, body(view)];
  if (view.state === 'moving' && view.kind !== 'turn') {
    parts.push(outline(view.kind === 'stop' || view.kind === 'go' ? COLORS.text : COLORS.primary, 6));
  }
  if (view.state === 'at') parts.push(outline(COLORS.primary, 4));
  if (view.state === 'message' && view.message) {
    parts.push(
      message(view.message, view.kind === 'stop' ? 86 : 104, view.kind === 'stop' ? COLORS.text : COLORS.muted),
    );
  }
  const desc = `<desc>${escapeXml(drawn.join(' | '))}</desc>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">${desc}${parts.join('')}</svg>`;
}

/** The key image as Stream Deck takes it: a data URL. */
export function keyImage(view: KeyView): string {
  return `data:image/svg+xml;base64,${Buffer.from(keySvg(view), 'utf8').toString('base64')}`;
}

/** Degrees as the keys show them: whole, or with one decimal ("123,5°" with a comma separator). */
export function degrees(n: number, decimal = '.'): string {
  const v = Math.round(n * 10) / 10;
  const s = Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', decimal);
  return `${s}°`;
}
