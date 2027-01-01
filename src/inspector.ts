// What the property inspectors show: the account, and the lists of their selects (sdpi-components data sources:
// `{ event, items: [{ label, value }] }`). No Stream Deck import here, so it can be tested.

import { TOKENS_PAGE } from './control/api.ts';
import type { Preset } from './drive.ts';
import { errorKey, type Hub } from './hub.ts';
import {
  type ActionKind,
  ALL_KEYS,
  BEARINGS,
  directionOf,
  driveRefText,
  type KeySettings,
  keypadKeyOf,
  PRESET_SLOTS,
  STEPS,
} from './settings.ts';

export type Item = {
  label: string;
  value: string;
  disabled?: boolean;
};

/** Messages to a property inspector. */
export type InspectorMessage =
  /** The account of the token, and the Nortif Control page where tokens are created. */
  | { event: 'account'; state: string; name?: string; callsign?: string | null; tokensPage: string }
  | { event: DataSource; items: Item[] }
  /** Which rows the inspector shows, by element ID: what the Drive offers and what the key's settings need. */
  | { event: 'show'; rows: Record<string, boolean> }
  /** Why a list could not be read: unauthorized, unreachable... */
  | { event: 'error'; reason: string };

/** Lists of the Drive, read from Nortif Control. */
type DriveSource = 'getAllDrives' | 'getStations' | 'getDrives' | 'getPresets' | 'getRotators' | 'getParkingRotators';
/** Fixed lists, in Stream Deck's language. */
type FixedSource = 'getBearings' | 'getDirections' | 'getSteps' | 'getKeys' | 'getAxes';
export type DataSource = DriveSource | FixedSource;

const FIXED = new Set<string>(['getBearings', 'getDirections', 'getSteps', 'getKeys', 'getAxes']);
const DATA_SOURCES = new Set<string>([
  'getAllDrives',
  'getStations',
  'getDrives',
  'getPresets',
  'getRotators',
  'getParkingRotators',
  ...FIXED,
]);

/** A text of the plugin's `Localization` in Stream Deck's language: `pi.left`, `key.pointNE`. */
export type PiText = (path: `pi.${string}` | `key.${string}`) => string;

const ENGLISH: Record<string, string> = {
  'pi.allRotators': 'All rotators',
  'pi.other': 'Other…',
  'pi.left': 'Left',
  'pi.right': 'Right',
  'pi.up': 'Up',
  'pi.down': 'Down',
  'pi.decimalKey': 'Decimal separator',
  'pi.deleteKey': 'Delete',
  'pi.goKey': 'Go',
  'pi.azimuth': 'Azimuth',
  'pi.elevation': 'Elevation',
  'pi.allKeysDrive': 'All keys ({drive})',
  'pi.allKeysNone': 'All keys',
  'pi.presetSlot': 'Preset {n} of the Drive',
  'pi.presetNumbered': 'Number {n}',
  'key.parking': 'Parking',
  'key.preset': 'Preset',
};
const POINT_KEYS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/** English texts, for tests and when no translation is given. */
export const englishText: PiText = (path) =>
  ENGLISH[path] ?? (path.startsWith('key.point') ? path.slice('key.point'.length) : path);

/**
 * The list name of a preset without a name, as Nortif Control names it: "Number 2" for a number icon, else "Parking"
 * for a Parking preset, else "Preset".
 */
export function unnamedLabel(preset: Preset, text: PiText): string {
  const n = preset.category && /^n[1-5]$/.test(preset.category) ? preset.category.slice(1) : undefined;
  if (n) return text('pi.presetNumbered').replace('{n}', n);
  return text(preset.parking ? 'key.parking' : 'key.preset');
}

/** The fixed lists of the inspectors. */
function fixedItems(source: FixedSource, text: PiText): Item[] {
  switch (source) {
    case 'getBearings':
      return [
        ...BEARINGS.map((b, i) => ({ label: `${b}°  ${text(`key.point${POINT_KEYS[i] ?? 'N'}`)}`, value: String(b) })),
        { label: text('pi.other'), value: 'other' },
      ];
    case 'getDirections':
      return (['left', 'right', 'up', 'down'] as const).map((d) => ({ label: text(`pi.${d}`), value: d }));
    case 'getSteps':
      return STEPS.map((n) => ({ label: `${n}°`, value: String(n) }));
    case 'getKeys':
      return [
        ...['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => ({ label: d, value: d })),
        { label: text('pi.decimalKey'), value: 'decimal' },
        { label: text('pi.deleteKey'), value: 'delete' },
        { label: text('pi.goKey'), value: 'go' },
      ];
    case 'getAxes':
      return [
        { label: text('pi.azimuth'), value: 'azimuth' },
        { label: text('pi.elevation'), value: 'elevation' },
      ];
  }
}

export function isDataSource(event: unknown): event is DataSource {
  return typeof event === 'string' && DATA_SOURCES.has(event);
}

export function accountMessage(hub: Hub): InspectorMessage {
  const s = hub.status;
  return s.state === 'ok'
    ? { event: 'account', state: s.state, name: s.name, callsign: s.callsign, tokensPage: TOKENS_PAGE }
    : { event: 'account', state: s.state, tokensPage: TOKENS_PAGE };
}

/** The items of one data source for these settings. */
export async function items(
  hub: Hub,
  source: DataSource,
  settings: KeySettings,
  force = false,
  text: PiText = englishText,
): Promise<Item[]> {
  if (FIXED.has(source)) return fixedItems(source as FixedSource, text);
  if (!hub.account) return [];
  // The Drive the key uses: its own, or the Drive for all keys.
  const drive = hub.where(settings)?.drive;
  switch (source as DriveSource) {
    case 'getAllDrives': {
      // Every Drive of every station, for the Drive for all keys (global settings): "Home (N0CALL) · Tower".
      const list: Item[] = [];
      for (const s of await hub.stations(force)) {
        const station = s.callsign ? `${s.name} (${s.callsign})` : s.name;
        for (const d of await hub.drives(s.id, force)) {
          list.push({ label: `${station} · ${d.name}`, value: driveRefText({ station: s.id, drive: d.id }) });
        }
      }
      return list;
    }
    case 'getStations': {
      const all = hub.allKeysDrive();
      let name: string | undefined;
      if (all) name = (await hub.drives(all.station, force)).find((d) => d.id === all.drive)?.name;
      return [
        {
          label: name ? text('pi.allKeysDrive').replace('{drive}', name) : text('pi.allKeysNone'),
          value: ALL_KEYS,
        },
        ...(await hub.stations(force)).map((s) => ({
          label: s.callsign ? `${s.name} (${s.callsign})` : s.name,
          value: s.id,
        })),
      ];
    }
    case 'getDrives':
      if (!settings.station || settings.station === ALL_KEYS) return [];
      return (await hub.drives(settings.station, force)).map((d) => ({ label: d.name, value: d.id }));
    case 'getPresets': {
      const slots = Array.from({ length: PRESET_SLOTS }, (_, i) => ({
        label: text('pi.presetSlot').replace('{n}', String(i + 1)),
        value: `slot${i + 1}`,
      }));
      if (!drive) return slots;
      const info = await hub.drive(drive, force);
      return [...slots, ...info.presets.map((p) => ({ label: p.label || unnamedLabel(p, text), value: p.id }))];
    }
    case 'getRotators': {
      if (!drive) return [];
      const info = await hub.drive(drive, force);
      return info.azimuthRotators().map((r) => ({ label: r.name, value: String(r.ch) }));
    }
    case 'getParkingRotators': {
      if (!drive) return [];
      const info = await hub.drive(drive, force);
      return [
        { label: text('pi.allRotators'), value: 'all' },
        ...info.rotators.map((r) => ({ label: r.name, value: String(r.ch) })),
      ];
    }
  }
}

/** The fixed lists each kind of inspector shows. */
function fixedOf(kind: ActionKind): FixedSource[] {
  if (kind === 'bearing') return ['getBearings'];
  if (kind === 'turn') return ['getDirections', 'getSteps'];
  if (kind === 'keypad') return ['getKeys', 'getAxes'];
  return [];
}

/** The Drive lists each kind of inspector shows. */
function sourcesOf(kind: ActionKind, settings: KeySettings): DriveSource[] {
  if (kind === 'page' || (kind === 'keypad' && keypadKeyOf(settings) !== 'go')) return ['getAllDrives'];
  const sources: DriveSource[] = ['getAllDrives', 'getStations', 'getDrives'];
  if (kind === 'preset') sources.push('getPresets');
  if (kind === 'parking') sources.push('getParkingRotators');
  if (kind === 'bearing' || kind === 'turn' || kind === 'keypad' || kind === 'position') sources.push('getRotators');
  return sources;
}

/** The rows an inspector shows before and after the Drive is known (see the ui/<action>.html IDs). */
function rowsOf(
  kind: ActionKind,
  settings: KeySettings,
  drive: { elevation: boolean; rotators: number } | null,
): Record<string, boolean> {
  const several = (drive?.rotators ?? 1) > 1;
  // The Drive select only for a key with its own station.
  const own = { 'drive-item': !!settings.station && settings.station !== ALL_KEYS };
  return { ...own, ...kindRows(kind, settings, drive, several) };
}

function kindRows(
  kind: ActionKind,
  settings: KeySettings,
  drive: { elevation: boolean; rotators: number } | null,
  several: boolean,
): Record<string, boolean> {
  switch (kind) {
    case 'bearing': {
      const other = settings.bearing === 'other' || (settings.bearing === undefined && !!settings.azimuth);
      return {
        'azimuth-item': other,
        'elevation-item': !!drive?.elevation,
        'bearing-help': !!drive?.elevation,
        'rotator-item': several,
      };
    }
    case 'turn': {
      const dir = directionOf(settings);
      return { 'rotator-item': several && dir !== 'up' && dir !== 'down' };
    }
    case 'keypad': {
      const go = keypadKeyOf(settings) === 'go';
      return {
        'go-items': go,
        'axis-item': go && !!drive?.elevation,
        'rotator-item': go && several && settings.axis !== 'elevation',
      };
    }
    case 'position':
      return { 'rotator-item': several };
    default:
      return {};
  }
}

/**
 * Everything an inspector of this kind needs for these settings, in order: the account, then each list.
 * `send` is called once per message. Errors become an `error` message, never with the token.
 */
export async function refresh(
  hub: Hub,
  kind: ActionKind,
  settings: KeySettings,
  send: (m: InspectorMessage) => Promise<void> | void,
  force = false,
  text?: PiText,
): Promise<void> {
  await send(accountMessage(hub));
  for (const source of fixedOf(kind)) await send({ event: source, items: fixedItems(source, text ?? englishText) });
  const rows = rowsOf(kind, settings, null);
  if (Object.keys(rows).length > 0) await send({ event: 'show', rows });
  if (!hub.account || hub.status.state === 'refused') return;
  try {
    for (const source of sourcesOf(kind, settings)) {
      await send({ event: source, items: await items(hub, source, settings, force, text) });
    }
    const where = hub.where(settings);
    if (where && sourcesOf(kind, settings).includes('getRotators')) {
      const info = await hub.drive(where.drive);
      const drive = { elevation: info.channels.el !== undefined, rotators: info.azimuthRotators().length };
      await send({ event: 'show', rows: rowsOf(kind, settings, drive) });
    }
  } catch (e) {
    await send({ event: 'error', reason: errorKey(e) });
  }
}
