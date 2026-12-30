// Action settings, as the property inspectors save them (plain text, exported with profiles: never the token).

import type { Channel } from './control/api.ts';

/** Every action: the station and the Drive. */
export interface DriveSettings {
  station?: string;
  drive?: string;
  [key: string]: string | undefined;
}

/** Preset: one of the Drive's presets, by ID. */
export interface PresetSettings extends DriveSettings {
  preset?: string;
}

/** Bearing: an azimuth and/or an elevation, typed as text; the azimuth rotator when the Drive has two. */
export interface BearingSettings extends DriveSettings {
  azimuth?: string;
  elevation?: string;
  rotator?: string;
}

/** Global settings: the personal API token, stored by Stream Deck on this computer. */
export interface GlobalSettings {
  token?: string;
  [key: string]: string | undefined;
}

/** A number typed in a field: "45", "45.5" or "45,5". Undefined when empty. NaN when not a number. */
export function parseDegrees(text: string | undefined): number | undefined {
  const t = (text ?? '').trim().replace(',', '.').replace(/°$/, '').trim();
  if (t === '') return undefined;
  return /^[-+]?\d+(\.\d+)?$/.test(t) ? Number(t) : Number.NaN;
}

export type BearingTarget = { az?: number; el?: number };

/**
 * The bearing of a Bearing key: an azimuth from 0 to 360 degrees and/or an elevation from 0 to 180 degrees.
 * Null when nothing valid is set (the key then asks to be set up).
 */
export function bearingOf(settings: BearingSettings): BearingTarget | null {
  const az = parseDegrees(settings.azimuth);
  const el = parseDegrees(settings.elevation);
  if (az === undefined && el === undefined) return null;
  if (az !== undefined && (!Number.isFinite(az) || az < 0 || az > 360)) return null;
  if (el !== undefined && (!Number.isFinite(el) || el < 0 || el > 180)) return null;
  const t: BearingTarget = {};
  if (az !== undefined) t.az = az === 360 ? 0 : az;
  if (el !== undefined) t.el = el;
  return t;
}

/** The azimuth rotator a Bearing key picked: "1" or "2", or undefined for the Drive's azimuth rotator. */
export function rotatorOf(settings: BearingSettings): Channel | undefined {
  return settings.rotator === '1' ? 1 : settings.rotator === '2' ? 2 : undefined;
}
