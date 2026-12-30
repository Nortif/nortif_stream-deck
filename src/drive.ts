// What the keys need from a Drive's configuration (`config` of GET /v1/devices/{id}): its rotators, which one turns
// the azimuth and which the elevation, and its presets. Same rules as the Home Assistant integration.

import type { Channel, DeviceDetail, Telemetry } from './control/api.ts';
import { rotatorOf } from './control/live.ts';
import { azimuthDiff } from './control/shaper.ts';

const MOVING_STATES = new Set(['moving_cw', 'moving_ccw', 'stopping']);

export interface RotatorConfig {
  ch: Channel;
  name: string;
  role: string | undefined;
  deadBandDeg: number;
}

export interface PresetTarget {
  ch: Channel;
  deg: number;
}

export interface Preset {
  id: string;
  /** Its name, numbered when two presets share it: "Europe", "Europe (2)". */
  label: string;
  targets: PresetTarget[];
  /** A preset that follows something (a heading or an object) instead of fixed targets. */
  follow: boolean;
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

  constructor(detail: Pick<DeviceDetail, 'id' | 'uid' | 'name' | 'config'>) {
    const config = record(detail.config) ?? {};
    this.id = detail.id;
    this.name = detail.name || (typeof config.name === 'string' && config.name) || detail.uid;
    this.rotators = DriveInfo.#rotators(config.rotators);
    this.presets = DriveInfo.#presets(config.presets);
    this.channels = axisChannels(this.rotators);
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
      });
    }
    return list;
  }

  static #presets(items: unknown): Preset[] {
    if (!Array.isArray(items)) return [];
    const seen = new Map<string, number>();
    const list: Preset[] = [];
    for (const item of items) {
      const p = record(item);
      if (!p || (typeof p.id !== 'string' && typeof p.id !== 'number') || p.id === '') continue;
      const id = String(p.id);
      const name = typeof p.name === 'string' && p.name ? p.name : id;
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      const targets: PresetTarget[] = [];
      for (const t of Array.isArray(p.targets) ? p.targets : []) {
        const target = record(t);
        if (target && isChannel(target.ch) && typeof target.deg === 'number' && Number.isFinite(target.deg)) {
          targets.push({ ch: target.ch, deg: target.deg });
        }
      }
      list.push({
        id,
        label: n === 1 ? name : `${name} (${n})`,
        targets,
        follow: p.follow !== undefined && !!p.follow,
      });
    }
    return list;
  }

  preset(id: string): Preset | undefined {
    return this.presets.find((p) => p.id === id);
  }

  rotator(ch: number): RotatorConfig | undefined {
    return this.rotators.find((r) => r.ch === ch);
  }

  /** Rotators that can turn an azimuth: every enabled rotator that is not the elevation rotator. */
  azimuthRotators(): RotatorConfig[] {
    return this.rotators.filter((r) => r.ch !== this.channels.el);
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
