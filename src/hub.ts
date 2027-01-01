// What all keys share: the account of the token in the global settings, what it may see (stations, Drives, their
// configuration), the Drive for all keys, one Mover per rotator, the commands that move a whole Drive (preset, Parking, Stop) and what the
// Keypad keys of each Stream Deck typed.

import { Account } from './control/account.ts';
import {
  type Channel,
  type Command,
  type CommandRequest,
  NortifApiError,
  type Station,
  type Tracking,
  type TrackingRequest,
} from './control/api.ts';
import type { StreamLog } from './control/live.ts';
import { Mover, type MoverEvent } from './control/mover.ts';
import { DriveInfo, type Preset } from './drive.ts';
import { KeypadEntry } from './keypad.ts';
import { type DriveRef, type DriveSettings, ownDriveOf, parseDriveRef } from './settings.ts';

/** Where the token stands. */
export type AccountStatus =
  | { state: 'none' }
  | { state: 'checking' }
  | { state: 'ok'; name: string; callsign: string | null }
  | { state: 'refused' }
  | { state: 'unreachable' };

/** A Drive of a station, for the property inspector. */
export interface DriveEntry {
  id: string;
  name: string;
}

/** How long lists and configurations are reused before they are read again. */
const CACHE_MS = 5 * 60_000;

interface Cached<T> {
  at: number;
  value: Promise<T>;
}

interface SharedMover {
  mover: Mover;
  stationId: string;
  listeners: Set<(e: MoverEvent) => void>;
}

/** A short, stable reason for an error: what the key and the log say. Never the token. */
export function errorKey(e: unknown): string {
  if (e instanceof NortifApiError) {
    if (e.status === 401) return 'unauthorized';
    if (e.status === 403) return 'forbidden';
    if (e.status === 404) return 'not_found';
    if (e.status === 429) return 'rate_limited';
    if (e.code === 'device_offline') return 'device_offline';
    if (e.code === 'network') return 'unreachable';
    return e.code;
  }
  return e instanceof Error ? e.name : 'error';
}

export class Hub {
  account: Account | null = null;
  status: AccountStatus = { state: 'none' };
  readonly #log: StreamLog | undefined;
  readonly #baseUrl: string | undefined;
  readonly #listeners = new Set<() => void>();
  readonly #movers = new Map<string, SharedMover>();
  #token: string | undefined;
  #stations: Cached<Station[]> | null = null;
  readonly #drives = new Map<string, Cached<DriveEntry[]>>();
  readonly #details = new Map<string, Cached<DriveInfo>>();
  readonly #keypads = new Map<string, KeypadEntry>();
  /** The Drive for all keys chosen in the global settings. */
  #chosen: DriveRef | undefined;
  /** The account's only Drive, when it has one and none is chosen. */
  #only: DriveRef | undefined;

  /** @param options.baseUrl for tests only */
  constructor(options: { log?: StreamLog; baseUrl?: string } = {}) {
    this.#log = options.log;
    this.#baseUrl = options.baseUrl;
  }

  /** Called when the account or its status changes: keys redraw and resubscribe. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed(): void {
    for (const l of [...this.#listeners]) {
      try {
        l();
      } catch {
        // A key reports its own errors.
      }
    }
  }

  /** The Drive for all keys: the one chosen, or the account's only Drive. */
  allKeysDrive(): DriveRef | undefined {
    return this.#chosen ?? this.#only;
  }

  /** Whether the Drive for all keys was chosen (not just the account's only Drive). */
  get allKeysChosen(): boolean {
    return this.#chosen !== undefined;
  }

  /** The station and Drive a key uses: its own, or the Drive for all keys. */
  where(settings: DriveSettings): DriveRef | undefined {
    return ownDriveOf(settings) ?? this.allKeysDrive();
  }

  /** Uses this Drive for all keys ("station:drive" from the global settings; empty: none chosen). */
  setAllKeysDrive(value: string | undefined): void {
    const ref = parseDriveRef(value);
    if (ref?.station === this.#chosen?.station && ref?.drive === this.#chosen?.drive) return;
    this.#chosen = ref;
    this.#changed();
  }

  /**
   * Whether the Drive chosen for all keys is one this token can see; true when none is chosen or Nortif Control
   * cannot be reached (a chosen Drive is only dropped when the account answers that it is not there).
   */
  async chosenVisible(): Promise<boolean> {
    const chosen = this.#chosen;
    if (!chosen || !this.account) return true;
    try {
      return (await this.drives(chosen.station)).some((d) => d.id === chosen.drive);
    } catch (e) {
      return !(e instanceof NortifApiError && (e.status === 403 || e.status === 404));
    }
  }

  /**
   * Finds the account's only Drive: with one Drive, keys need no setup. Called once the token is accepted.
   * Returns it, or undefined when the account has none or several (or they cannot be read).
   */
  async findOnlyDrive(): Promise<DriveRef | undefined> {
    const account = this.account;
    let only: DriveRef | undefined;
    try {
      const found: DriveRef[] = [];
      for (const s of await this.stations()) {
        for (const d of await this.drives(s.id)) found.push({ station: s.id, drive: d.id });
        if (found.length > 1) break;
      }
      only = found.length === 1 ? found[0] : undefined;
    } catch (e) {
      this.#log?.warn(`Listing the Drives failed: ${errorKey(e)}`);
    }
    if (account !== this.account) return undefined;
    const changed = only?.drive !== this.#only?.drive || only?.station !== this.#only?.station;
    this.#only = only;
    if (changed && !this.#chosen) this.#changed();
    return only;
  }

  /** Uses this token from now on (the global settings changed). Checks it with Nortif Control. */
  async setToken(token: string | undefined): Promise<void> {
    const t = token?.trim() || undefined;
    const unchanged = t === this.#token && (t === undefined) === (this.account === null);
    if (unchanged) return;
    this.#token = t;
    for (const m of this.#movers.values()) m.mover.close();
    this.#movers.clear();
    this.#stations = null;
    this.#drives.clear();
    this.#details.clear();
    this.#only = undefined;
    const old = this.account;
    this.account = t ? new Account({ token: t, baseUrl: this.#baseUrl, log: this.#log }) : null;
    this.status = t ? { state: 'checking' } : { state: 'none' };
    this.#changed();
    await old?.close();
    if ((await this.check()).state === 'ok') await this.findOnlyDrive();
  }

  /** Asks Nortif Control whose token this is. */
  async check(): Promise<AccountStatus> {
    const account = this.account;
    if (!account) return this.status;
    let status: AccountStatus;
    try {
      const me = await account.client.me();
      status = { state: 'ok', name: me.name, callsign: me.callsign };
    } catch (e) {
      status = e instanceof NortifApiError && e.status === 401 ? { state: 'refused' } : { state: 'unreachable' };
      this.#log?.warn(`Checking the Nortif token failed: ${errorKey(e)}`);
    }
    if (account !== this.account) return this.status;
    const changed = JSON.stringify(status) !== JSON.stringify(this.status);
    this.status = status;
    if (changed) this.#changed();
    return status;
  }

  #cached<T>(entry: Cached<T> | null | undefined, force: boolean, load: () => Promise<T>): Cached<T> {
    if (entry && !force && Date.now() - entry.at < CACHE_MS) return entry;
    const value = load();
    const fresh = { at: Date.now(), value };
    // A failed read is not kept.
    value.catch(() => {
      fresh.at = 0;
    });
    return fresh;
  }

  #need(): Account {
    if (!this.account) throw new NortifApiError(401, 'unauthorized', 'No API token set');
    return this.account;
  }

  /** The stations the token may use. */
  stations(force = false): Promise<Station[]> {
    const account = this.#need();
    this.#stations = this.#cached(this.#stations, force, () => account.client.stations());
    return this.#stations.value;
  }

  /** The Drives of a station, with their names. */
  drives(stationId: string, force = false): Promise<DriveEntry[]> {
    const account = this.#need();
    const entry = this.#cached(this.#drives.get(stationId), force, async () => {
      const devices = (await account.client.stationDevices(stationId)).filter((d) => d.type === 'drive');
      return Promise.all(
        devices.map(async (d) => {
          try {
            const info = await this.drive(d.id, force);
            return { id: d.id, name: info.name };
          } catch {
            return { id: d.id, name: d.uid };
          }
        }),
      );
    });
    this.#drives.set(stationId, entry);
    return entry.value;
  }

  /** A Drive's configuration: rotators and presets. */
  drive(deviceId: string, force = false): Promise<DriveInfo> {
    const account = this.#need();
    const entry = this.#cached(this.#details.get(deviceId), force, async () => {
      return new DriveInfo(await account.client.device(deviceId));
    });
    this.#details.set(deviceId, entry);
    return entry.value;
  }

  /**
   * The Mover of one rotator (an azimuth rotator and the elevation rotator, if any), shared by every key that moves
   * it so the latest move wins across keys. Release it when the key goes away.
   */
  mover(
    stationId: string,
    deviceId: string,
    azimuthChannel: Channel,
    elevationChannel: Channel | null,
    listener: (e: MoverEvent) => void,
  ): { mover: Mover; release: () => void } {
    const account = this.#need();
    const key = `${stationId}|${deviceId}|${azimuthChannel}|${elevationChannel ?? '-'}`;
    let shared = this.#movers.get(key);
    if (!shared) {
      const listeners = new Set<(e: MoverEvent) => void>();
      const mover = new Mover({
        client: account.client,
        stream: account.stream(stationId),
        deviceId,
        azimuthChannel,
        elevationChannel,
        onEvent: (e) => {
          for (const l of [...listeners]) l(e);
        },
      });
      shared = { mover, stationId, listeners };
      this.#movers.set(key, shared);
    }
    const s = shared;
    s.listeners.add(listener);
    return {
      mover: s.mover,
      release: () => {
        s.listeners.delete(listener);
        if (s.listeners.size === 0 && this.#movers.get(key) === s) {
          s.mover.close();
          this.#movers.delete(key);
        }
      },
    };
  }

  /** Drops the moves waiting for a Drive: a preset or a Stop moves it now. */
  #cancelMoves(deviceId: string): void {
    for (const [key, m] of this.#movers) if (key.split('|')[1] === deviceId) m.mover.cancelMoves();
  }

  /** Sends a Drive to one of its presets. Throws NortifApiError. */
  preset(deviceId: string, presetId: string): Promise<Command> {
    const account = this.#need();
    this.#cancelMoves(deviceId);
    return account.client.sendCommand(deviceId, { name: 'goto_preset', args: { preset: presetId } });
  }

  /** Starts a preset that follows a satellite or a celestial body: Nortif Control tracks it. Throws NortifApiError. */
  track(deviceId: string, request: TrackingRequest): Promise<Tracking> {
    const account = this.#need();
    this.#cancelMoves(deviceId);
    return account.client.startTracking(deviceId, request);
  }

  /** Sends a Drive to its Parking presets, one after the other (one per rotator, or one for an az/el pair). */
  async park(deviceId: string, presets: Preset[]): Promise<Command[]> {
    const done: Command[] = [];
    for (const p of presets) done.push(await this.preset(deviceId, p.id));
    return done;
  }

  /** What the Keypad keys of one Stream Deck (its device ID) typed. */
  keypad(device: string): KeypadEntry {
    let entry = this.#keypads.get(device);
    if (!entry) {
      entry = new KeypadEntry();
      this.#keypads.set(device, entry);
    }
    return entry;
  }

  /** Stops every rotator of a Drive; after a 429, tries once more after Retry-After. Throws NortifApiError. */
  async stopDrive(deviceId: string): Promise<Command> {
    const account = this.#need();
    this.#cancelMoves(deviceId);
    const command: CommandRequest = { name: 'stop', args: {} };
    try {
      return await account.client.sendCommand(deviceId, command);
    } catch (e) {
      if (!(e instanceof NortifApiError) || e.status !== 429) throw e;
      await new Promise((r) => setTimeout(r, Math.min(e.retryAfterMs ?? 1000, 10_000)));
      return account.client.sendCommand(deviceId, command);
    }
  }

  /** Closes the account (the plugin stops). */
  async close(): Promise<void> {
    for (const m of this.#movers.values()) m.mover.close();
    this.#movers.clear();
    for (const k of this.#keypads.values()) k.dispose();
    this.#keypads.clear();
    const a = this.account;
    this.account = null;
    await a?.close();
  }
}
