// One key on a Stream Deck: follows its Drive on the live stream, draws itself and acts when pressed.
// No Stream Deck import here, so it can be tested: the action classes pass the key's setImage and showAlert.

import type { Channel, Telemetry } from './control/api.ts';
import { type LinkState, type LiveMessage, rotatorOf } from './control/live.ts';
import { MoveError, type Mover, type MoverEvent } from './control/mover.ts';
import { bearingText, type KeyKind, type KeyView, keyImage } from './draw.ts';
import type { DriveInfo, PresetTarget } from './drive.ts';
import { errorKey, type Hub } from './hub.ts';
import { type BearingSettings, bearingOf, type PresetSettings, rotatorOf as pickedRotator } from './settings.ts';

/** The parts of a Stream Deck key the controller uses. */
export interface KeyHost {
  setImage(image: string): Promise<void>;
  showAlert(): Promise<void>;
}

/** Texts the keys draw, translated by the caller (Stream Deck's language). */
export type Translate = (key: KeyText) => string;
export type KeyText =
  | 'setUp'
  | 'noToken'
  | 'checking'
  | 'tokenRefused'
  | 'unreachable'
  | 'noAccess'
  | 'notFound'
  | 'offline'
  | 'fault'
  | 'preset'
  | 'bearing'
  | 'stop'
  | 'north';

/** At most this many image updates per second per key (Elgato allows 10). */
const MAX_UPDATES_PER_S = 4;

const LINK_TEXT: Partial<Record<LinkState, KeyText>> = {
  unreachable: 'unreachable',
  unauthorized: 'tokenRefused',
  forbidden: 'noAccess',
  not_found: 'notFound',
};

export class KeyController {
  readonly kind: KeyKind;
  readonly #hub: Hub;
  readonly #host: KeyHost;
  readonly #t: Translate;
  readonly #log: ((m: string) => void) | undefined;
  #settings: PresetSettings & BearingSettings;
  #info: DriveInfo | null = null;
  #infoError: string | null = null;
  #link: LinkState = 'connecting';
  #online: boolean | undefined;
  #telemetry: Telemetry | null | undefined;
  #unsubscribe: (() => void) | null = null;
  #mover: { mover: Mover; release: () => void } | null = null;
  #offHub: () => void;
  #generation = 0;
  #lastImage = '';
  #lastDrawAt = 0;
  #drawTimer: ReturnType<typeof setTimeout> | undefined;
  #disposed = false;

  constructor(options: {
    kind: KeyKind;
    hub: Hub;
    host: KeyHost;
    settings: PresetSettings & BearingSettings;
    translate: Translate;
    log?: (m: string) => void;
  }) {
    this.kind = options.kind;
    this.#hub = options.hub;
    this.#host = options.host;
    this.#t = options.translate;
    this.#log = options.log;
    this.#settings = { ...options.settings };
    this.#offHub = this.#hub.onChange(() => this.#wire());
    this.#wire();
  }

  /** The key's settings changed in its property inspector. */
  setSettings(settings: PresetSettings & BearingSettings): void {
    this.#settings = { ...settings };
    this.#wire();
  }

  dispose(): void {
    this.#disposed = true;
    this.#generation += 1;
    clearTimeout(this.#drawTimer);
    this.#offHub();
    this.#unwire();
  }

  #unwire(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#mover?.release();
    this.#mover = null;
  }

  /** Subscribes to the Drive's station and reads its configuration, after any change of settings or account. */
  #wire(): void {
    if (this.#disposed) return;
    this.#generation += 1;
    const generation = this.#generation;
    this.#unwire();
    this.#info = null;
    this.#infoError = null;
    this.#link = 'connecting';
    this.#online = undefined;
    this.#telemetry = undefined;
    const { station, drive } = this.#settings;
    const account = this.#hub.account;
    if (!account || !station || !drive || this.#hub.status.state === 'refused') {
      this.#draw();
      return;
    }
    const stream = account.stream(station);
    this.#unsubscribe = stream.subscribe((m) => this.#onLive(m, drive));
    this.#hub.drive(drive).then(
      (info) => {
        if (generation !== this.#generation) return;
        this.#info = info;
        this.#takeMover(info);
        this.#draw();
      },
      (e: unknown) => {
        if (generation !== this.#generation) return;
        this.#infoError = errorKey(e);
        this.#log?.(`Reading the Drive failed: ${this.#infoError}`);
        this.#draw();
      },
    );
    this.#draw();
  }

  #onLive(m: LiveMessage, drive: string): void {
    if (m.type === 'link') this.#link = m.link;
    else if (m.type === 'status' && m.deviceId === drive) this.#online = m.online;
    else if (m.type === 'state' && m.deviceId === drive) this.#telemetry = m.telemetry;
    else if (m.type === 'removed' && m.deviceId === drive) this.#online = false;
    else return;
    this.#draw();
  }

  /** The channels a Bearing key moves: the picked azimuth rotator (or the Drive's) and the elevation rotator. */
  #channels(info: DriveInfo): { az: Channel | undefined; el: Channel | null } {
    const picked = pickedRotator(this.#settings);
    const az = picked !== undefined && info.azimuthRotators().some((r) => r.ch === picked) ? picked : info.channels.az;
    return { az, el: info.channels.el ?? null };
  }

  #takeMover(info: DriveInfo): void {
    if (this.kind !== 'bearing') return;
    const { station, drive } = this.#settings;
    const { az, el } = this.#channels(info);
    if (!station || !drive || az === undefined) return;
    this.#mover = this.#hub.mover(station, drive, az, el, (e) => this.#onMover(e));
  }

  #onMover(e: MoverEvent): void {
    if (e.type === 'error') {
      this.#log?.(`A move failed: ${errorKey(e.error)}`);
      void this.#host.showAlert();
    } else if (e.type === 'expired') {
      void this.#host.showAlert();
    } else if (e.type === 'final' && !e.superseded && e.command.status !== 'done') {
      void this.#host.showAlert();
    }
  }

  /** The key was pressed. */
  async press(): Promise<void> {
    const info = this.#info;
    const { drive } = this.#settings;
    if (!info || !drive || !this.#hub.account) {
      await this.#host.showAlert();
      return;
    }
    try {
      if (this.kind === 'stop') {
        await this.#hub.stopDrive(drive);
      } else if (this.kind === 'preset') {
        const preset = this.#settings.preset ? info.preset(this.#settings.preset) : undefined;
        if (!preset) throw new MoveError('bad_target', 'No preset set');
        await this.#hub.preset(drive, preset.id);
      } else {
        const target = bearingOf(this.#settings);
        if (!target || !this.#mover) throw new MoveError('bad_target', 'No bearing set');
        this.#mover.mover.move(target);
      }
    } catch (e) {
      this.#log?.(`The key's command failed: ${e instanceof MoveError ? e.code : errorKey(e)}`);
      await this.#host.showAlert();
    }
  }

  /** What the key shows now. */
  view(): KeyView {
    const label = this.#label();
    const north = this.#t('north');
    const message = (key: KeyText): KeyView => ({
      kind: this.kind,
      label,
      state: 'message',
      message: this.#t(key),
      target: this.#target()?.az,
      north,
    });
    const status = this.#hub.status.state;
    if (status === 'none') return message('noToken');
    if (status === 'refused') return message('tokenRefused');
    if (!this.#settings.station || !this.#settings.drive || !this.#configured()) return message('setUp');
    const link = LINK_TEXT[this.#link];
    if (link) return message(link);
    if (this.#infoError === 'forbidden' || this.#infoError === 'not_found') {
      return message(this.#infoError === 'forbidden' ? 'noAccess' : 'notFound');
    }
    if (this.#infoError) return message('unreachable');
    if (this.#online === false) return message('offline');
    const info = this.#info;
    if (!info || this.#online === undefined) return message('checking');
    if (info.fault(this.#telemetry)) return message('fault');
    const moving = info.moving(this.#telemetry);
    if (this.kind === 'stop') return { kind: 'stop', label, state: moving ? 'moving' : 'ready' };
    const { az, el } = this.kind === 'bearing' ? this.#channels(info) : { az: info.channels.az, el: info.channels.el };
    const azimuth = az === undefined ? undefined : rotatorOf(this.#telemetry, az)?.position_deg;
    const elevation = el ? rotatorOf(this.#telemetry, el)?.position_deg : undefined;
    const targets = this.#targets(info);
    const at = targets.length > 0 && info.atTargets(this.#telemetry, targets, az);
    return {
      kind: this.kind,
      label,
      state: at ? 'at' : moving ? 'moving' : 'ready',
      azimuth,
      elevation,
      target: this.#target()?.az,
      north,
    };
  }

  /** The key has what it needs: a preset that exists, a valid bearing. Stop needs only the Drive. */
  #configured(): boolean {
    if (this.kind === 'stop') return true;
    if (this.kind === 'bearing') return bearingOf(this.#settings) !== null;
    if (!this.#settings.preset) return false;
    return !this.#info || this.#info.preset(this.#settings.preset) !== undefined;
  }

  /** The key's own target: the preset's or the bearing's azimuth and elevation. */
  #target(): { az?: number; el?: number } | undefined {
    if (this.kind === 'bearing') return bearingOf(this.#settings) ?? undefined;
    if (this.kind === 'preset' && this.#info && this.#settings.preset) {
      const preset = this.#info.preset(this.#settings.preset);
      if (!preset) return undefined;
      const el = this.#info.channels.el;
      return {
        az: this.#info.presetAzimuth(preset),
        el: el === undefined ? undefined : preset.targets.find((t) => t.ch === el)?.deg,
      };
    }
    return undefined;
  }

  #targets(info: DriveInfo): PresetTarget[] {
    if (this.kind === 'preset') return (this.#settings.preset && info.preset(this.#settings.preset)?.targets) || [];
    const target = bearingOf(this.#settings);
    if (!target) return [];
    const { az, el } = this.#channels(info);
    const list: PresetTarget[] = [];
    if (target.az !== undefined && az !== undefined) list.push({ ch: az, deg: target.az });
    if (target.el !== undefined && el !== null) list.push({ ch: el, deg: target.el });
    return list;
  }

  #label(): string {
    if (this.kind === 'stop') return this.#info?.name ?? this.#t('stop');
    if (this.kind === 'preset') {
      const preset = this.#info && this.#settings.preset ? this.#info.preset(this.#settings.preset) : undefined;
      return preset?.label ?? this.#t('preset');
    }
    const target = bearingOf(this.#settings);
    return target ? bearingText(target.az, target.el) : this.#t('bearing');
  }

  /** Redraws, at most MAX_UPDATES_PER_S times a second; an unchanged image is not sent again. */
  #draw(): void {
    if (this.#disposed || this.#drawTimer !== undefined) return;
    const wait = this.#lastDrawAt + 1000 / MAX_UPDATES_PER_S - Date.now();
    if (wait > 0) {
      this.#drawTimer = setTimeout(() => {
        this.#drawTimer = undefined;
        this.#draw();
      }, wait);
      return;
    }
    const image = keyImage(this.view());
    if (image === this.#lastImage) return;
    this.#lastImage = image;
    this.#lastDrawAt = Date.now();
    void this.#host.setImage(image).catch(() => {});
  }
}
