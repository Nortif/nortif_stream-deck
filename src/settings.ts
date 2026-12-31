// Action settings, as the property inspectors save them (plain text, exported with profiles: never the token).

import type { Channel } from './control/api.ts';

/** The actions of the plugin. */
export type ActionKind = 'preset' | 'bearing' | 'stop' | 'turn' | 'parking' | 'keypad' | 'position' | 'page';

/**
 * Every action: the station and the Drive. A key without them, or with the station `all` (ALL_KEYS), uses the Drive
 * for all keys, chosen once in the global settings.
 */
export interface DriveSettings {
  station?: string;
  drive?: string;
  [key: string]: string | undefined;
}

/** Preset: one of the Drive's presets, by ID, or by position (`slot1` to `slot5`, PRESET_SLOTS). */
export interface PresetSettings extends DriveSettings {
  preset?: string;
}

/** The station value of a key that uses the Drive for all keys. */
export const ALL_KEYS = 'all';
/** How many presets a key can take by position. */
export const PRESET_SLOTS = 5;

/** The position (1 to PRESET_SLOTS) a Preset key takes, or undefined for a preset picked by ID. */
export function presetSlotOf(settings: PresetSettings): number | undefined {
  const m = /^slot([1-9])$/.exec(settings.preset ?? '');
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= PRESET_SLOTS ? n : undefined;
}

/** A Drive of a station. */
export interface DriveRef {
  station: string;
  drive: string;
}

/** The global settings' Drive for all keys ("station:drive"), or undefined. */
export function parseDriveRef(value: string | undefined): DriveRef | undefined {
  const m = /^([^:\s]+):([^:\s]+)$/.exec(value ?? '');
  return m?.[1] && m[2] ? { station: m[1], drive: m[2] } : undefined;
}

export function driveRefText(ref: DriveRef): string {
  return `${ref.station}:${ref.drive}`;
}

/** The key's own station and Drive, or undefined when it uses the Drive for all keys. */
export function ownDriveOf(settings: DriveSettings): DriveRef | undefined {
  const { station, drive } = settings;
  if (!station || station === ALL_KEYS || !drive) return undefined;
  return { station, drive };
}

/** The pages of the profiles the plugin brings; a Next page key goes to one of them. */
export const PAGES = ['overview', 'turn', 'presets', 'keypad'] as const;
export type PageName = (typeof PAGES)[number];

/** Next page: the page it goes to (`to`, drawn on the key) and its index in the profile (`page`, from 0). */
export interface PageSettings extends DriveSettings {
  to?: string;
  page?: string;
}

export function pageOf(settings: PageSettings): { to: PageName; page: number } | undefined {
  const to = PAGES.find((p) => p === settings.to);
  const page = Number(settings.page);
  return to && Number.isInteger(page) && page >= 0 ? { to, page } : undefined;
}

/**
 * Bearing: one of the eight bearings (`bearing`: "0" to "315"), or `other` with an azimuth typed as text (keys of
 * version 0.1 have only `azimuth`); an elevation typed as text; the azimuth rotator when the Drive has two; a name
 * shown on the key (a city, a station).
 */
export interface BearingSettings extends DriveSettings {
  bearing?: string;
  azimuth?: string;
  elevation?: string;
  rotator?: string;
  name?: string;
}

/** The longest name a Bearing key keeps, in characters. */
export const NAME_MAX = 20;

/** The name a Bearing key shows: trimmed, at most NAME_MAX characters; undefined when empty. */
export function bearingNameOf(settings: BearingSettings): string | undefined {
  const name = [...(typeof settings.name === 'string' ? settings.name.trim() : '')].slice(0, NAME_MAX).join('').trim();
  return name === '' ? undefined : name;
}

/** Turn: the direction, the step in degrees, the azimuth rotator when the Drive has two. */
export interface TurnSettings extends DriveSettings {
  direction?: string;
  step?: string;
  rotator?: string;
}

/** Parking: every rotator (`all`, the default) or one ("1", "2"). */
export interface ParkingSettings extends DriveSettings {
  rotators?: string;
}

/** Keypad: which key ("0" to "9", `decimal`, `delete`, `go`); Go: the axis and the azimuth rotator. */
export interface KeypadSettings extends DriveSettings {
  key?: string;
  axis?: string;
  rotator?: string;
}

/** Every action's settings: each action reads its own fields. */
export type KeySettings = PresetSettings &
  BearingSettings &
  TurnSettings &
  ParkingSettings &
  KeypadSettings &
  PageSettings;

/** The eight bearings a Bearing key offers. */
export const BEARINGS = [0, 45, 90, 135, 180, 225, 270, 315] as const;
/** The steps a Turn key offers, degrees; 10 by default. */
export const STEPS = [1, 5, 10, 15, 30, 45] as const;
export const DEFAULT_STEP = 10;

/**
 * Global settings, stored by Stream Deck on this computer: the personal API token, and the Drive for all keys
 * ("station:drive").
 */
export interface GlobalSettings {
  token?: string;
  allKeys?: string;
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
  const fixed = BEARINGS.find((b) => String(b) === settings.bearing);
  const az =
    fixed ??
    (settings.bearing === undefined || settings.bearing === 'other' ? parseDegrees(settings.azimuth) : undefined);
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

export type TurnDirection = 'left' | 'right' | 'up' | 'down';

/** The direction of a Turn key, or undefined when none is set. */
export function directionOf(settings: TurnSettings): TurnDirection | undefined {
  const d = settings.direction;
  return d === 'left' || d === 'right' || d === 'up' || d === 'down' ? d : undefined;
}

/** The step of a Turn key in degrees: one of STEPS, 10 by default. */
export function stepOf(settings: TurnSettings): number {
  const n = Number(settings.step);
  return (STEPS as readonly number[]).includes(n) ? n : DEFAULT_STEP;
}

/** The rotator a Parking key parks: undefined for every rotator. */
export function parkingRotatorOf(settings: ParkingSettings): Channel | undefined {
  return settings.rotators === '1' ? 1 : settings.rotators === '2' ? 2 : undefined;
}

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'decimal' | 'delete' | 'go';

/** The key a Keypad key is, or undefined when none is set. */
export function keypadKeyOf(settings: KeypadSettings): KeypadKey | undefined {
  const k = settings.key ?? '';
  return /^[0-9]$/.test(k) || k === 'decimal' || k === 'delete' || k === 'go' ? (k as KeypadKey) : undefined;
}

/** The axis a Go key sends to: the azimuth unless the elevation is chosen. */
export function goAxisOf(settings: KeypadSettings): 'az' | 'el' {
  return settings.axis === 'elevation' ? 'el' : 'az';
}
