// What the property inspectors show: the account, and the lists of their selects (sdpi-components data sources:
// `{ event, items: [{ label, value }] }`). No Stream Deck import here, so it can be tested.

import { TOKENS_PAGE } from './control/api.ts';
import type { KeyKind } from './draw.ts';
import { errorKey, type Hub } from './hub.ts';
import type { BearingSettings, PresetSettings } from './settings.ts';

export type Item = {
  label: string;
  value: string;
  disabled?: boolean;
};

/** Messages to a property inspector. */
export type InspectorMessage =
  /** The account of the token, and the Nortif Control page where tokens are created. */
  | { event: 'account'; state: string; name?: string; callsign?: string | null; tokensPage: string }
  | { event: 'getStations' | 'getDrives' | 'getPresets' | 'getRotators'; items: Item[] }
  /** What the Drive offers: an elevation rotator, more than one azimuth rotator. */
  | { event: 'drive'; elevation: boolean; rotators: number }
  /** Why a list could not be read: unauthorized, unreachable... */
  | { event: 'error'; reason: string };

export type DataSource = 'getStations' | 'getDrives' | 'getPresets' | 'getRotators';

const DATA_SOURCES = new Set<string>(['getStations', 'getDrives', 'getPresets', 'getRotators']);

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
  settings: PresetSettings & BearingSettings,
  force = false,
): Promise<Item[]> {
  if (!hub.account) return [];
  switch (source) {
    case 'getStations':
      return (await hub.stations(force)).map((s) => ({
        label: s.callsign ? `${s.name} (${s.callsign})` : s.name,
        value: s.id,
      }));
    case 'getDrives':
      if (!settings.station) return [];
      return (await hub.drives(settings.station, force)).map((d) => ({ label: d.name, value: d.id }));
    case 'getPresets': {
      if (!settings.drive) return [];
      const info = await hub.drive(settings.drive, force);
      return info.presets.map((p) => ({ label: p.label, value: p.id }));
    }
    case 'getRotators': {
      if (!settings.drive) return [];
      const info = await hub.drive(settings.drive, force);
      return info.azimuthRotators().map((r) => ({ label: r.name, value: String(r.ch) }));
    }
  }
}

/**
 * Everything an inspector of this kind needs for these settings, in order: the account, then each list.
 * `send` is called once per message. Errors become an `error` message, never with the token.
 */
export async function refresh(
  hub: Hub,
  kind: KeyKind,
  settings: PresetSettings & BearingSettings,
  send: (m: InspectorMessage) => Promise<void> | void,
  force = false,
): Promise<void> {
  await send(accountMessage(hub));
  if (!hub.account || hub.status.state === 'refused') return;
  const sources: DataSource[] = ['getStations', 'getDrives'];
  if (kind === 'preset') sources.push('getPresets');
  if (kind === 'bearing') sources.push('getRotators');
  try {
    for (const source of sources) await send({ event: source, items: await items(hub, source, settings, force) });
    if (kind === 'bearing' && settings.drive) {
      const info = await hub.drive(settings.drive);
      await send({
        event: 'drive',
        elevation: info.channels.el !== undefined,
        rotators: info.azimuthRotators().length,
      });
    }
  } catch (e) {
    await send({ event: 'error', reason: errorKey(e) });
  }
}
