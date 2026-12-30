// Key images, 144 x 144 px SVG: a small rose like Nortif Control's antenna view, with the antenna's live azimuth,
// the key's own target and its label. Colours: dark palette of the Node-RED widgets (brand tokens), as Stream Deck
// is dark.

/** Brand tokens, dark theme (Nortif Integrations/Node-RED/dashboard/ui/geometry.mjs palette(true)). */
export const COLORS = {
  surface: '#042143', // --nt-navy-900
  subtle: '#033861', // --nt-primary-subtle (dark)
  antenna: '#01a0e9', // --nt-blue-500
  target: '#059679', // --nt-chart-3 (dark)
  ring: '#3e5471', // --nt-navy-600
  grid: '#243e5f', // --nt-navy-700
  text: '#f5f7fa', // --nt-gray-50
  muted: '#a7abb1', // --nt-gray-400
  danger: '#f47b74', // --nt-danger (dark)
} as const;

const FONT = "Inter, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const SIZE = 144;
const CX = 72;
const CY = 60;
const R = 44;

export type KeyKind = 'preset' | 'bearing' | 'stop';

export interface KeyView {
  kind: KeyKind;
  /** Bottom line: the preset's name, the bearing, the Drive's name. */
  label: string;
  /**
   * - `ready`: live, not at the key's target
   * - `at`: the antenna is at the key's target (Preset, Bearing); for Stop: nothing moves
   * - `moving`: a rotator of the Drive is turning
   * - `message`: no live value to show; `message` says why (set up, offline, token refused...)
   */
  state: 'ready' | 'at' | 'moving' | 'message';
  /** Live azimuth of the antenna, degrees. */
  azimuth?: number | null;
  /** Live elevation, degrees, for an az/el rotator. */
  elevation?: number | null;
  /** The key's own azimuth target, degrees. */
  target?: number | null;
  message?: string;
  /** The north mark on the rose, in the user's language ("N", "北"). */
  north?: string;
}

/** Escapes text for SVG. */
export function escapeXml(s: string): string {
  return s.replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] ?? c,
  );
}

/** Approximate width of a text in px: wide (CJK) characters about one em, others about 0.58 em. */
export function textWidth(s: string, fontSize: number): number {
  let w = 0;
  for (const ch of s)
    w += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 1 : 0.58;
  return w * fontSize;
}

/** The text and font size that fit `maxWidth`: smaller font first (down to `minSize`), then cut with an ellipsis. */
export function fitText(s: string, maxWidth: number, size: number, minSize: number): { text: string; size: number } {
  const text = s.trim();
  for (let f = size; f >= minSize; f -= 1) if (textWidth(text, f) <= maxWidth) return { text, size: f };
  const chars = [...text];
  while (chars.length > 1 && textWidth(`${chars.join('')}…`, minSize) > maxWidth) chars.pop();
  return { text: `${chars.join('').trimEnd()}…`, size: minSize };
}

/** A point at `deg` (azimuth, clockwise from north) and `r` from the rose's centre. */
function at(deg: number, r: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [round(CX + r * Math.sin(a)), round(CY - r * Math.cos(a))];
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

function isNumber(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function text(x: number, y: number, s: string, size: number, color: string, weight = 600): string {
  return `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="middle">${escapeXml(s)}</text>`;
}

function label(s: string): string {
  const fit = fitText(s, 134, 20, 15);
  return text(CX, 134, fit.text, fit.size, COLORS.text);
}

/** A message in the middle of the rose or the Stop square: one or two lines. */
function message(s: string, y: number, color: string): string {
  const words = s.trim().split(/\s+/);
  const one = fitText(s, 82, 15, 13);
  if (one.size >= 14 || words.length === 1) return text(CX, y + 5, one.text, one.size, color);
  // Two lines, split where both halves are closest in length.
  let best = 1;
  for (let i = 1; i < words.length; i++) {
    const d = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
    if (d < Math.abs(words.slice(0, best).join(' ').length - words.slice(best).join(' ').length)) best = i;
  }
  const a = fitText(words.slice(0, best).join(' '), 82, 14, 12);
  const b = fitText(words.slice(best).join(' '), 82, 14, 12);
  return text(CX, y - 3, a.text, a.size, color) + text(CX, y + 14, b.text, b.size, color);
}

function rose(view: KeyView): string {
  const parts: string[] = [];
  const atTarget = view.state === 'at';
  const live = view.state !== 'message';
  parts.push(
    `<circle cx="${CX}" cy="${CY}" r="${R}" fill="${atTarget ? COLORS.subtle : 'none'}" stroke="${atTarget ? COLORS.antenna : live ? COLORS.ring : COLORS.grid}" stroke-width="${atTarget ? 4 : 3}"/>`,
  );
  for (const deg of [0, 90, 180, 270]) {
    const [x1, y1] = at(deg, R - 7);
    const [x2, y2] = at(deg, R);
    parts.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${live ? COLORS.ring : COLORS.grid}" stroke-width="3"/>`,
    );
  }
  parts.push(text(CX, CY - R + 21, view.north ?? 'N', 11, COLORS.muted, 700));
  if (isNumber(view.target)) {
    // A mark just outside the ring, pointing at the target.
    const [tx, ty] = at(view.target, R + 1);
    const [lx, ly] = at(view.target - 9, R + 12);
    const [rx, ry] = at(view.target + 9, R + 12);
    parts.push(`<polygon points="${tx},${ty} ${lx},${ly} ${rx},${ry}" fill="${live ? COLORS.target : COLORS.grid}"/>`);
  }
  if (!live) {
    parts.push(message(view.message ?? '', CY, COLORS.muted));
    return parts.join('');
  }
  if (isNumber(view.elevation)) {
    parts.push(text(CX, CY + 27, `${Math.round(view.elevation)}°`, 12, COLORS.muted, 600));
  }
  if (isNumber(view.azimuth)) {
    const [x, y] = at(view.azimuth, R - 9);
    parts.push(
      `<line x1="${CX}" y1="${CY}" x2="${x}" y2="${y}" stroke="${COLORS.antenna}" stroke-width="6" stroke-linecap="round"/>`,
      `<circle cx="${CX}" cy="${CY}" r="6" fill="${COLORS.antenna}"/>`,
    );
  }
  return parts.join('');
}

function stop(view: KeyView): string {
  const live = view.state !== 'message';
  // Always the danger colour while the Drive can be reached; a white outline while a rotator turns.
  const outline = view.state === 'moving' ? ` stroke="${COLORS.text}" stroke-width="4"` : '';
  const square = `<rect x="${CX - 30}" y="${CY - 30}" width="60" height="60" rx="10" fill="${live ? COLORS.danger : COLORS.grid}"${outline}/>`;
  return live ? square : square + message(view.message ?? '', CY, COLORS.muted);
}

/** The key image as an SVG document. */
export function keySvg(view: KeyView): string {
  const body = view.kind === 'stop' ? stop(view) : rose(view);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}"><rect width="${SIZE}" height="${SIZE}" fill="${COLORS.surface}"/>${body}${label(view.label)}</svg>`;
}

/** The key image as Stream Deck takes it: a data URL. */
export function keyImage(view: KeyView): string {
  return `data:image/svg+xml;base64,${Buffer.from(keySvg(view), 'utf8').toString('base64')}`;
}

/** A bearing as the key shows it: "45°", "45° · 30°" or the elevation alone "∠ 30°". */
export function bearingText(az: number | undefined, el: number | undefined): string {
  const f = (n: number) => `${Math.round(n * 10) / 10}°`;
  if (az !== undefined && el !== undefined) return `${f(az)} · ${f(el)}`;
  if (az !== undefined) return f(az);
  return el !== undefined ? `∠ ${f(el)}` : '';
}
