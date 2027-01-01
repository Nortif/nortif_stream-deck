// What the keys need from a Drive's configuration (`config` of GET /v1/devices/{id}): its rotators, which one turns
// the azimuth and which the elevation, its presets (icon, Parking) and the rotators' ranges. Same rules as the Home
// Assistant integration.

import type { Channel, DeviceDetail, Telemetry, TrackingRequest } from './control/api.ts';
import { rotatorOf } from './control/live.ts';
import { azimuthDiff } from './control/shaper.ts';

const MOVING_STATES = new Set(['moving_cw', 'moving_ccw', 'stopping']);

export interface RotatorConfig {
  ch: Channel;
  name: string;
  role: string | undefined;
  deadBandDeg: number;
  /**
   * Where the rotator may go, from its configuration: the operational limits (`op_limits`, else `limits`) of a
   * configuration with signed limits (config v11 and later, `limits.signed`); unwrapped azimuths on an azimuth
   * rotator (-165 to 251, 0 to 450), the lower and upper end on an elevation rotator. Undefined when unknown.
   */
  range?: { lo: number; hi: number };
}

export interface PresetTarget {
  ch: Channel;
  deg: number;
}

export interface Preset {
  id: string;
  /**
   * Its name, numbered when two presets share it: "Europe", "Europe (2)". Empty for a preset without a name, which
   * Nortif Control and the Drive show by its icon alone (the Parking preset often has none).
   */
  label: string;
  targets: PresetTarget[];
  /** A preset that follows something (a satellite or a celestial body) instead of fixed targets. */
  follow: boolean;
  /**
   * What Nortif Control tracks for a preset that follows a satellite (`follow.id` "s" and its NORAD number) or a
   * celestial body ("c_moon"): the body of `POST /v1/devices/{id}/tracking`. Undefined for a fixed preset, and for a
   * follow entry it cannot read.
   */
  tracking?: TrackingRequest;
  /** The rotators the preset moves: its targets' channels, or its follow entry's azimuth and elevation rotators. */
  channels: Channel[];
  /** Its icon: a category of the icon set (`dx`, `home`...) or a number icon (`n1` to `n5`). */
  category: string | undefined;
  /** The Parking preset of its rotators (config v10 `parking`; before it, the category `parking`). */
  parking: boolean;
}

export interface AxisChannels {
  az?: Channel;
  el?: Channel;
}

function isChannel(v: unknown): v is Channel {
  return v === 1 || v === 2;
}

function record(v: unknown): Record<string, unknown> | undefined {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

export class DriveInfo {
  readonly id: string;
  /** The Drive's name, or its device ID when it has none. */
  readonly name: string;
  readonly rotators: RotatorConfig[];
  readonly presets: Preset[];
  readonly channels: AxisChannels;
  /** Presets per rotator (config v10 and later, `rotators[].auto_park`): five per rotator or per az/el pair. */
  readonly #grouped: boolean;

  constructor(detail: Pick<DeviceDetail, 'id' | 'uid' | 'name' | 'config'>) {
    const config = record(detail.config) ?? {};
    this.id = detail.id;
    this.name = detail.name || (typeof config.name === 'string' && config.name) || detail.uid;
    this.rotators = DriveInfo.#rotators(config.rotators);
    this.presets = DriveInfo.#presets(config.presets);
    this.channels = axisChannels(this.rotators);
    this.#grouped = Array.isArray(config.rotators) && config.rotators.some((r) => record(r)?.auto_park !== undefined);
  }

  /** Enabled rotators of the configuration. Without a configuration: one rotator on channel 1. */
  static #rotators(items: unknown): RotatorConfig[] {
    if (!Array.isArray(items)) return [{ ch: 1, name: 'Rotator 1', role: undefined, deadBandDeg: 1 }];
    const list: RotatorConfig[] = [];
    for (const item of items) {
      const r = record(item);
      if (!r || !isChannel(r.ch) || r.enabled === false) continue;
      list.push({
        ch: r.ch,
        name: typeof r.name === 'string' && r.name ? r.name : `Rotator ${r.ch}`,
        role: typeof r.role === 'string' ? r.role : undefined,
        deadBandDeg: Math.max(1, typeof r.dead_band_deg === 'number' ? r.dead_band_deg : 0),
        range: DriveInfo.#range(r),
      });
    }
    return list;
  }

  static #range(r: Record<string, unknown>): { lo: number; hi: number } | undefined {
    const limits = record(r.limits);
    if (limits?.signed !== true) return undefined;
    const pick = (l: Record<string, unknown> | undefined) =>
      l && typeof l.ccw_deg === 'number' && typeof l.cw_deg === 'number' && l.ccw_deg < l.cw_deg
        ? { lo: l.ccw_deg, hi: l.cw_deg }
        : undefined;
    return pick(record(r.op_limits)) ?? pick(limits);
  }

  static #presets(items: unknown): Preset[] {
    if (!Array.isArray(items)) return [];
    const seen = new Map<string, number>();
    const list: Preset[] = [];
    for (const item of items) {
      const p = record(item);
      if (!p || (typeof p.id !== 'string' && typeof p.id !== 'number') || p.id === '') continue;
      const id = String(p.id);
      const name = typeof p.name === 'string' ? p.name.trim() : '';
      const n = name ? (seen.get(name) ?? 0) + 1 : 1;
      if (name) seen.set(name, n);
      const targets: PresetTarget[] = [];
      for (const t of Array.isArray(p.targets) ? p.targets : []) {
        const target = record(t);
        if (target && isChannel(target.ch) && typeof target.deg === 'number' && Number.isFinite(target.deg)) {
          targets.push({ ch: target.ch, deg: target.deg });
        }
      }
      const category = typeof p.category === 'string' && p.category ? p.category : undefined;
      const follow = p.follow !== undefined && !!p.follow;
      const tracking = follow ? trackingOf(record(p.follow)) : undefined;
      list.push({
        id,
        label: n === 1 ? name : `${name} (${n})`,
        targets,
        follow,
        tracking,
        channels: tracking
          ? [tracking.az_ch, ...(tracking.el_ch ? [tracking.el_ch] : [])]
          : [...new Set(targets.map((t) => t.ch))],
        category,
        parking: p.parking === true || category === 'parking',
      });
    }
    return list;
  }

  preset(id: string): Preset | undefined {
    return this.presets.find((p) => p.id === id);
  }

  /**
   * The n-th preset (from 1) as the Drive lists it: on config v10 and later the n-th preset of the azimuth rotator's
   * group (the az/el pair's, keyed by its azimuth rotator; five per group), before v10 the n-th preset of the Drive.
   * Parking presets and presets that follow a satellite or a celestial body keep their places.
   */
  presetAt(n: number): Preset | undefined {
    if (!this.#grouped) return this.presets[n - 1];
    const az = this.channels.az;
    return az === undefined ? undefined : this.presets.filter((p) => this.#group(p) === az)[n - 1];
  }

  /**
   * The group of a preset (config v10): the rotator it moves, or the pair's azimuth rotator when it moves the az/el
   * pair; undefined for a preset without rotators or on two rotators that are not a pair. As `presetGroup` of the
   * device schemas.
   */
  #group(preset: Preset): Channel | undefined {
    const chans = preset.tracking ? [preset.tracking.az_ch] : preset.channels;
    if (chans.length === 0) return undefined;
    const { az, el } = this.channels;
    const pair = this.rotators.length === 2 && az !== undefined && el !== undefined;
    if (pair && chans.every((c) => c === az || c === el)) return az;
    return chans.length === 1 ? chans[0] : undefined;
  }

  rotator(ch: number): RotatorConfig | undefined {
    return this.rotators.find((r) => r.ch === ch);
  }

  /** Rotators that can turn an azimuth: every enabled rotator that is not the elevation rotator. */
  azimuthRotators(): RotatorConfig[] {
    return this.rotators.filter((r) => r.ch !== this.channels.el);
  }

  /** The short name of a rotator's axis on the keys: AZ, EL; AZ 1 and AZ 2 when the Drive has two azimuth rotators. */
  axisLabel(ch: Channel): string {
    if (ch === this.channels.el) return 'EL';
    return this.azimuthRotators().length > 1 ? `AZ ${ch}` : 'AZ';
  }

  /** The axes a preset moves, azimuth first: ["AZ", "EL"]. */
  presetAxes(preset: Preset): string[] {
    const chs = [...preset.channels].sort((a, b) => (a === this.channels.el ? 1 : b === this.channels.el ? -1 : a - b));
    return chs.map((ch) => this.axisLabel(ch));
  }

  /** The Parking presets with fixed targets: every one, or those that move rotator `ch`. */
  parkingPresets(ch?: Channel): Preset[] {
    return this.presets.filter(
      (p) => p.parking && !p.follow && p.targets.length > 0 && (ch === undefined || p.targets.some((t) => t.ch === ch)),
    );
  }

  /** The preset's azimuth: its target on the azimuth rotator, if it has one. */
  presetAzimuth(preset: Preset): number | undefined {
    return preset.targets.find((t) => t.ch === this.channels.az)?.deg;
  }

  /**
   * Every target is reached: each rotator idle within its dead band (at least 1°) of its target.
   * Azimuths compare across north.
   */
  atTargets(telemetry: Telemetry | null | undefined, targets: PresetTarget[], azimuthCh?: Channel): boolean {
    if (targets.length === 0) return false;
    return targets.every((t) => {
      const r = rotatorOf(telemetry, t.ch);
      if (!r || typeof r.position_deg !== 'number' || r.state !== 'idle') return false;
      const band = this.rotator(t.ch)?.deadBandDeg ?? 1;
      const diff =
        t.ch === (azimuthCh ?? this.channels.az)
          ? azimuthDiff(r.position_deg, t.deg)
          : Math.abs(r.position_deg - t.deg);
      return diff <= band;
    });
  }

  /** Some rotator of the Drive is turning or stopping (rotator states: idle, moving_cw, moving_ccw, stopping, fault). */
  moving(telemetry: Telemetry | null | undefined): boolean {
    return this.rotators.some((r) => MOVING_STATES.has(rotatorOf(telemetry, r.ch)?.state ?? ''));
  }

  /** Some rotator of the Drive is in fault. */
  fault(telemetry: Telemetry | null | undefined): boolean {
    return this.rotators.some((r) => rotatorOf(telemetry, r.ch)?.state === 'fault');
  }
}

/** Channel of the azimuth (`az`) and elevation (`el`) rotators, by their role in the Drive's configuration. */
export function axisChannels(rotators: RotatorConfig[]): AxisChannels {
  const channels: AxisChannels = {};
  for (const r of rotators) {
    if (r.role === 'azimuth' && channels.az === undefined) channels.az = r.ch;
    if (r.role === 'elevation' && channels.el === undefined) channels.el = r.ch;
  }
  if (channels.az === undefined) {
    // A rotator without a known role turns like an azimuth rotator.
    const other = rotators.find((r) => r.ch !== channels.el);
    if (other) channels.az = other.ch;
  }
  return channels;
}

/**
 * The tracking request of a follow entry (`{ id, az_ch, el_ch }` of a config v8 preset): `s25544` is the satellite
 * with NORAD number 25544, `c_moon` the celestial body `moon`. As the Nortif Control web app maps it.
 */
export function trackingOf(follow: Record<string, unknown> | undefined): TrackingRequest | undefined {
  if (!follow || typeof follow.id !== 'string' || !isChannel(follow.az_ch)) return undefined;
  const el = isChannel(follow.el_ch) && follow.el_ch !== follow.az_ch ? { el_ch: follow.el_ch } : {};
  const sat = /^s([1-9][0-9]{0,8})$/.exec(follow.id);
  if (sat) return { norad_id: Number(sat[1]), az_ch: follow.az_ch, ...el };
  const body = /^c_([a-z_]+)$/.exec(follow.id);
  if (body?.[1]) return { body: body[1], az_ch: follow.az_ch, ...el };
  return undefined;
}
