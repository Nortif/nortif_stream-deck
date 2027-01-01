// One key on a Stream Deck: follows its Drive on the live stream, draws itself and acts when pressed.
// No Stream Deck import here, so it can be tested: the action classes pass the key's setImage and showAlert.

import type { Channel, Telemetry } from './control/api.ts';
import { type LinkState, type LiveMessage, rotatorOf } from './control/live.ts';
import { MoveError, type Mover, type MoverEvent } from './control/mover.ts';
import { azimuthDiff } from './control/shaper.ts';
import { degrees, hasIcon, type KeyView, keyImage } from './draw.ts';
import type { DriveInfo, Preset, PresetTarget } from './drive.ts';
import { errorKey, type Hub } from './hub.ts';
import { type KeypadEntry, type Typed, typedText } from './keypad.ts';
import {
  type ActionKind,
  bearingNameOf,
  bearingOf,
  directionOf,
  goAxisOf,
  type KeySettings,
  keypadKeyOf,
  type PageName,
  pageOf,
  parkingRotatorOf,
  rotatorOf as pickedRotator,
  presetSlotOf,
  stepOf,
  type TurnDirection,
} from './settings.ts';

/** The parts of a Stream Deck key the controller uses. */
export interface KeyHost {
  setImage(image: string): Promise<void>;
  showAlert(): Promise<void>;
  /** A Next page key: shows this page (from 0) of the plugin's profile for this Stream Deck. */
  switchToPage?(page: number): Promise<void>;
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
  | 'noPreset'
  | 'stop'
  | 'parking'
  | 'noParking'
  | 'noElevation'
  | 'go'
  | 'decimal'
  | 'pointN'
  | 'pointNE'
  | 'pointE'
  | 'pointSE'
  | 'pointS'
  | 'pointSW'
  | 'pointW'
  | 'pointNW'
  | 'pageOverview'
  | 'pageTurn'
  | 'pagePresets'
  | 'pageKeypad';

const PAGE_TEXT: Record<PageName, KeyText> = {
  overview: 'pageOverview',
  turn: 'pageTurn',
  presets: 'pagePresets',
  keypad: 'pageKeypad',
};

const POINTS: KeyText[] = ['pointN', 'pointNE', 'pointE', 'pointSE', 'pointS', 'pointSW', 'pointW', 'pointNW'];

/** At most this many image updates per second per key (Elgato allows 10). */
const MAX_UPDATES_PER_S = 4;
/** A Turn key held this long keeps turning; released earlier, it made one step. */
export const HOLD_MS = 500;
/** While a Turn key is held, the target is moved on this often... */
export const REPEAT_MS = 500;
/**
 * ...and kept at least this far ahead of the antenna, so it never stops between two updates. A move leaves at most
 * every 2 s per Drive (the mover's pacing): at a common rotator's 10°/s the lead must cover 20° plus the latency, or
 * the Drive slows down before each new target (a 10° lead gave 3°/s on a 9.5°/s rotator). Release sends Stop at once.
 */
export const HOLD_LEAD_DEG = 30;
/** A Turn key watches its rotator this long after a press: it must not turn the other way. */
const GUARD_MS = 5_000;
/**
 * A Go key is a Stop key while its move runs. Until the rotator is seen heading for the target, it stays one this long
 * after Go: the move may wait for its send slot (2 s per Drive) and the telemetry follows about a second later.
 */
export const GO_GRACE_MS = 4_000;

const LINK_TEXT: Partial<Record<LinkState, KeyText>> = {
  unreachable: 'unreachable',
  unauthorized: 'tokenRefused',
  forbidden: 'noAccess',
  not_found: 'notFound',
};

const MOVING_STATES = new Set(['moving_cw', 'moving_ccw', 'stopping']);

function wrap360(n: number): number {
  return ((n % 360) + 360) % 360;
}

/**
 * The next target of a Turn key: `step` degrees from `position` in direction `sign` (+1 clockwise or up, -1).
 * With the rotator's range known and one place per azimuth (a travel of 360° or less), the target stays in the range
 * and null means the antenna is at its end. Without it, the Drive picks the side, and the key's guard watches.
 */
export function turnTarget(
  axis: 'az' | 'el',
  position: number,
  sign: 1 | -1,
  step: number,
  range: { lo: number; hi: number } | undefined,
): number | null {
  const t = rawTurnTarget(axis, position, sign, step, range);
  // Hundredths, as the Drive reports positions: 59.09 - 30 is 29.090000000000003 in floating point.
  if (t === null) return null;
  const r = Math.round(t * 100) / 100;
  return axis === 'az' ? r % 360 : r;
}

function rawTurnTarget(
  axis: 'az' | 'el',
  position: number,
  sign: 1 | -1,
  step: number,
  range: { lo: number; hi: number } | undefined,
): number | null {
  if (axis === 'el') {
    const lo = Math.max(range?.lo ?? 0, 0);
    const hi = Math.min(range?.hi ?? 180, 180);
    const t = Math.min(hi, Math.max(lo, position + sign * step));
    return Math.abs(t - position) < 0.5 ? null : t;
  }
  if (!range || range.hi - range.lo > 360 + 1e-6) return wrap360(position + sign * step);
  // Travel of 360° or less: the unwrapped place of this azimuth is unique.
  const u = range.lo + wrap360(position - range.lo);
  const t = Math.min(range.hi, Math.max(range.lo, u + sign * step));
  return Math.abs(t - u) < 0.5 ? null : wrap360(t);
}

/** The move a Go key sent: the key is a Stop key while it runs. */
interface GoRun {
  axis: 'az' | 'el';
  ch: Channel;
  target: number;
  /** The rotator was seen heading for the target: the run ends when it no longer is. */
  seen: boolean;
  graceUntil: number;
  timer: ReturnType<typeof setTimeout>;
}

interface TurnRun {
  dir: TurnDirection;
  axis: 'az' | 'el';
  ch: Channel;
  timer: ReturnType<typeof setTimeout> | undefined;
  held: boolean;
  /** Until when the guard watches the direction. */
  guardUntil: number;
}

export class KeyController {
  readonly kind: ActionKind;
  readonly #hub: Hub;
  readonly #host: KeyHost;
  readonly #t: Translate;
  readonly #log: ((m: string) => void) | undefined;
  readonly #device: string;
  #settings: KeySettings;
  #info: DriveInfo | null = null;
  #infoError: string | null = null;
  #link: LinkState = 'connecting';
  #online: boolean | undefined;
  #telemetry: Telemetry | null | undefined;
  #unsubscribe: (() => void) | null = null;
  #mover: { mover: Mover; release: () => void } | null = null;
  #entry: KeypadEntry | null = null;
  #offEntry: (() => void) | null = null;
  #turn: TurnRun | null = null;
  #goRun: GoRun | null = null;
  #offHub: () => void;
  #generation = 0;
  #lastImage = '';
  #lastDrawAt = 0;
  #drawTimer: ReturnType<typeof setTimeout> | undefined;
  #disposed = false;

  constructor(options: {
    kind: ActionKind;
    hub: Hub;
    host: KeyHost;
    settings: KeySettings;
    translate: Translate;
    log?: (m: string) => void;
    /** The Stream Deck the key is on: its Keypad keys share what is typed. */
    device?: string;
  }) {
    this.kind = options.kind;
    this.#hub = options.hub;
    this.#host = options.host;
    this.#t = options.translate;
    this.#log = options.log;
    this.#device = options.device ?? 'default';
    this.#settings = { ...options.settings };
    this.#offHub = this.#hub.onChange(() => this.#wire());
    this.#wire();
  }

  /** The key's settings changed in its property inspector. */
  setSettings(settings: KeySettings): void {
    this.#settings = { ...settings };
    this.#wire();
  }

  dispose(): void {
    this.#disposed = true;
    this.#generation += 1;
    clearTimeout(this.#drawTimer);
    this.#endTurn(false);
    this.#endGo();
    this.#offHub();
    this.#unwire();
  }

  #unwire(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#mover?.release();
    this.#mover = null;
    this.#offEntry?.();
    this.#offEntry = null;
    this.#entry = null;
  }

  /** A Keypad key other than Go: it needs no Drive. */
  #typingKey(): boolean {
    if (this.kind !== 'keypad') return false;
    const k = keypadKeyOf(this.#settings);
    return k !== undefined && k !== 'go';
  }

  /** Subscribes to the Drive's station and reads its configuration, after any change of settings or account. */
  #wire(): void {
    if (this.#disposed) return;
    this.#generation += 1;
    const generation = this.#generation;
    this.#endTurn(false);
    this.#endGo();
    this.#unwire();
    this.#info = null;
    this.#infoError = null;
    this.#link = 'connecting';
    this.#online = undefined;
    this.#telemetry = undefined;
    if (this.kind === 'page') {
      this.#draw();
      return;
    }
    if (this.kind === 'keypad') {
      this.#entry = this.#hub.keypad(this.#device);
      if (keypadKeyOf(this.#settings) === 'go') this.#offEntry = this.#entry.onChange(() => this.#draw());
      if (this.#typingKey() || keypadKeyOf(this.#settings) === undefined) {
        this.#draw();
        return;
      }
    }
    const where = this.#hub.where(this.#settings);
    const account = this.#hub.account;
    if (!account || !where || this.#hub.status.state === 'refused') {
      this.#draw();
      return;
    }
    const { station, drive } = where;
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
    else if (m.type === 'state' && m.deviceId === drive) {
      this.#telemetry = m.telemetry;
      this.#guard();
    } else if (m.type === 'removed' && m.deviceId === drive) this.#online = false;
    else return;
    this.#draw();
  }

  /** The channels a key moves: the picked azimuth rotator (or the Drive's) and the elevation rotator. */
  #channels(info: DriveInfo): { az: Channel | undefined; el: Channel | null } {
    const picked = pickedRotator(this.#settings);
    const az = picked !== undefined && info.azimuthRotators().some((r) => r.ch === picked) ? picked : info.channels.az;
    return { az, el: info.channels.el ?? null };
  }

  #takeMover(info: DriveInfo): void {
    const moves =
      this.kind === 'bearing' ||
      this.kind === 'turn' ||
      (this.kind === 'keypad' && keypadKeyOf(this.#settings) === 'go');
    const where = this.#hub.where(this.#settings);
    if (!moves || !where) return;
    const { az, el } = this.#channels(info);
    if (az === undefined) return;
    this.#mover = this.#hub.mover(where.station, where.drive, az, el, (e) => this.#onMover(e));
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

  // ---------------------------------------------------------------- pressing

  /** The key was pressed. */
  async press(): Promise<void> {
    if (this.kind === 'position') return;
    if (this.kind === 'page') {
      const page = pageOf(this.#settings);
      if (!page || !this.#host.switchToPage) await this.#host.showAlert();
      else await this.#host.switchToPage(page.page).catch(() => this.#host.showAlert());
      return;
    }
    if (this.#typingKey()) {
      const key = keypadKeyOf(this.#settings) as Typed;
      if (!this.#entry?.type(key)) await this.#host.showAlert();
      return;
    }
    const info = this.#info;
    const drive = this.#hub.where(this.#settings)?.drive;
    if (!info || !drive || !this.#hub.account) {
      await this.#host.showAlert();
      return;
    }
    try {
      switch (this.kind) {
        case 'stop':
          await this.#hub.stopDrive(drive);
          break;
        case 'preset': {
          const preset = this.#preset(info);
          if (!preset) throw new MoveError('bad_target', 'No preset set');
          if (preset.follow) {
            if (!preset.tracking) throw new MoveError('bad_target', 'The preset follows something unknown');
            await this.#hub.track(drive, preset.tracking);
          } else await this.#hub.preset(drive, preset.id);
          break;
        }
        case 'parking': {
          const presets = info.parkingPresets(parkingRotatorOf(this.#settings));
          if (presets.length === 0) throw new MoveError('bad_target', 'No Parking preset');
          await this.#hub.park(drive, presets);
          break;
        }
        case 'bearing': {
          const target = bearingOf(this.#settings);
          if (!target || !this.#mover) throw new MoveError('bad_target', 'No bearing set');
          this.#mover.mover.move(target);
          break;
        }
        case 'turn':
          this.#startTurn(info);
          break;
        case 'keypad':
          if (this.#goRunning(info) && this.#entry?.value() === undefined) {
            // A Go key whose move runs is a Stop key: nothing new was typed.
            this.#endGo();
            this.#draw();
            await this.#hub.stopDrive(drive);
          } else {
            this.#go(info);
          }
          break;
      }
    } catch (e) {
      this.#log?.(`The key's command failed: ${e instanceof MoveError ? e.code : errorKey(e)}`);
      await this.#host.showAlert();
    }
  }

  /** The key was released: a Turn key that was held stops its rotator. */
  async release(): Promise<void> {
    this.#endTurn(true);
  }

  /** A Go key sends what the keypad keys typed, to its axis. */
  #go(info: DriveInfo): void {
    const entry = this.#entry;
    const value = entry?.value();
    if (!entry || value === undefined || !this.#mover) throw new MoveError('bad_target', 'Nothing typed');
    const axis = goAxisOf(this.#settings);
    if (value > this.#goMax(info, axis)) throw new MoveError('bad_target', 'Out of range');
    const ch = axis === 'el' ? this.#mover.mover.elevationChannel : this.#channels(info).az;
    if (ch === null || ch === undefined) throw new MoveError('no_elevation', 'No elevation rotator');
    this.#mover.mover.move(axis === 'el' ? { el: value } : { az: value });
    entry.clear();
    this.#endGo();
    const graceUntil = Date.now() + GO_GRACE_MS;
    // Redraws when the grace is over: a move that never started (already there) makes the key a Go key again.
    const timer = setTimeout(() => this.#draw(), GO_GRACE_MS + 10);
    timer.unref?.();
    this.#goRun = { axis, ch, target: value, seen: false, graceUntil, timer };
    this.#draw();
  }

  /** The move this Go key sent runs: the rotator heads for its target, or it was just sent. */
  #goRunning(info: DriveInfo): boolean {
    const run = this.#goRun;
    if (!run) return false;
    const r = rotatorOf(this.#telemetry, run.ch);
    if (r && MOVING_STATES.has(r.state) && typeof r.target_deg === 'number') {
      const band = Math.max(info.rotator(run.ch)?.deadBandDeg ?? 1, 1);
      const diff = run.axis === 'az' ? azimuthDiff(r.target_deg, run.target) : Math.abs(r.target_deg - run.target);
      if (diff <= band) {
        run.seen = true;
        return true;
      }
    }
    if (!run.seen && Date.now() < run.graceUntil) return true;
    this.#endGo();
    return false;
  }

  #endGo(): void {
    if (this.#goRun) clearTimeout(this.#goRun.timer);
    this.#goRun = null;
  }

  /** The largest value a Go key takes: 360° for an azimuth, the elevation rotator's upper end (180° at most). */
  #goMax(info: DriveInfo, axis: 'az' | 'el'): number {
    if (axis === 'az') return 360;
    const el = info.channels.el;
    const hi = el === undefined ? undefined : info.rotator(el)?.range?.hi;
    return Math.min(hi ?? 180, 180);
  }

  #turnChannel(info: DriveInfo, dir: TurnDirection): { axis: 'az' | 'el'; ch: Channel } | undefined {
    const { az, el } = this.#channels(info);
    if (dir === 'up' || dir === 'down') return el === null ? undefined : { axis: 'el', ch: el };
    return az === undefined ? undefined : { axis: 'az', ch: az };
  }

  /** One step now; held, the target keeps moving on ahead of the antenna until the key is released. */
  #startTurn(info: DriveInfo): void {
    const dir = directionOf(this.#settings);
    const target = dir && this.#turnChannel(info, dir);
    if (!dir || !target || !this.#mover) throw new MoveError('bad_target', 'No direction or no such rotator');
    this.#endTurn(false);
    if (!this.#stepTurn(info, dir, target.axis, target.ch, stepOf(this.#settings))) {
      throw new MoveError('bad_target', 'No position, or at the end of the travel');
    }
    const run: TurnRun = { dir, ...target, held: false, timer: undefined, guardUntil: Date.now() + GUARD_MS };
    const repeat = () => {
      if (this.#turn !== run) return;
      run.held = true;
      run.guardUntil = Date.now() + GUARD_MS;
      this.#stepTurn(info, dir, run.axis, run.ch, Math.max(stepOf(this.#settings), HOLD_LEAD_DEG));
      run.timer = setTimeout(repeat, REPEAT_MS);
    };
    run.timer = setTimeout(repeat, HOLD_MS);
    this.#turn = run;
    this.#draw();
  }

  /** Sends the next target, `step` from the live position. False when there is none (no position, or at the end). */
  #stepTurn(info: DriveInfo, dir: TurnDirection, axis: 'az' | 'el', ch: Channel, step: number): boolean {
    const position = this.#position(ch);
    if (position === undefined || !this.#mover) return false;
    const sign = dir === 'right' || dir === 'up' ? 1 : -1;
    const t = turnTarget(axis, position, sign, step, info.rotator(ch)?.range);
    if (t === null) return false;
    this.#mover.mover.move(axis === 'az' ? { az: t } : { el: t });
    return true;
  }

  /** Ends a Turn run; `release`: the key went up, so a held key stops its rotator. */
  #endTurn(release: boolean): void {
    const run = this.#turn;
    if (!run) return;
    clearTimeout(run.timer);
    run.timer = undefined;
    if (!release) {
      this.#turn = null;
      return;
    }
    if (run.held) {
      this.#turn = null;
      void this.#mover?.mover.stop();
      this.#draw();
    }
    // A short press: its step runs on; the run stays for the guard until guardUntil.
  }

  /**
   * A Turn key's rotator must turn the way of the key. Near an end of a travel over 360° the Drive may take the
   * other side for an azimuth; the key then stops the rotator at once and shows an alert.
   */
  #guard(): void {
    const run = this.#turn;
    if (run?.axis !== 'az') return;
    if (Date.now() > run.guardUntil) {
      if (!run.timer) this.#turn = null;
      return;
    }
    const state = rotatorOf(this.#telemetry, run.ch)?.state;
    if (state !== (run.dir === 'left' ? 'moving_cw' : 'moving_ccw')) return;
    clearTimeout(run.timer);
    this.#turn = null;
    this.#log?.('A Turn key stopped its rotator: it turned the other way');
    void this.#mover?.mover.stop();
    void this.#host.showAlert();
  }

  // ---------------------------------------------------------------- looking

  /** What the key shows now. */
  view(): KeyView {
    if (this.kind === 'page') {
      const page = pageOf(this.#settings);
      if (!page) return { kind: 'next', to: 'overview', label: '', state: 'message', message: this.#t('setUp') };
      return { kind: 'next', to: page.to, label: this.#t(PAGE_TEXT[page.to]), state: 'ready' };
    }
    if (this.kind === 'keypad' && keypadKeyOf(this.#settings) !== 'go') {
      const key = keypadKeyOf(this.#settings);
      if (!key) return { kind: 'keypad', key: 'digit', label: '', state: 'message', message: this.#t('setUp') };
      if (key === 'delete') return { kind: 'keypad', key: 'delete', label: '', state: 'ready' };
      if (key === 'decimal') return { kind: 'keypad', key: 'decimal', label: this.#t('decimal'), state: 'ready' };
      return { kind: 'keypad', key: 'digit', label: key, state: 'ready' };
    }
    const look = this.#look();
    const message = (key: KeyText): KeyView => ({ ...look, state: 'message', message: this.#t(key) });
    const status = this.#hub.status.state;
    if (status === 'none') return message('noToken');
    if (status === 'refused') return message('tokenRefused');
    if (!this.#hub.where(this.#settings) || !this.#configured()) return message('setUp');
    const link = LINK_TEXT[this.#link];
    if (link) return message(link);
    if (this.#infoError === 'forbidden' || this.#infoError === 'not_found') {
      return message(this.#infoError === 'forbidden' ? 'noAccess' : 'notFound');
    }
    if (this.#infoError) return message('unreachable');
    if (this.#online === false) return message('offline');
    const info = this.#info;
    if (!info || this.#online === undefined) return message('checking');
    if (this.kind === 'parking' && info.parkingPresets(parkingRotatorOf(this.#settings)).length === 0) {
      return message('noParking');
    }
    if (this.kind === 'preset') {
      const preset = this.#preset(info);
      if (!preset) return message('noPreset');
    }
    const dir = directionOf(this.#settings);
    const needsEl =
      (this.kind === 'turn' && (dir === 'up' || dir === 'down')) ||
      (this.kind === 'keypad' && goAxisOf(this.#settings) === 'el');
    if (needsEl && info.channels.el === undefined) return message('noElevation');
    if (info.fault(this.#telemetry)) return message('fault');
    return { ...look, state: this.#state(info) };
  }

  /** The key has what it needs: a preset that exists, a valid bearing, a direction, a key. */
  #configured(): boolean {
    switch (this.kind) {
      case 'bearing':
        return bearingOf(this.#settings) !== null;
      case 'turn':
        return directionOf(this.#settings) !== undefined;
      case 'keypad':
        return keypadKeyOf(this.#settings) !== undefined;
      case 'preset':
        if (!this.#settings.preset) return false;
        // A preset by position that the Drive lacks says so (noPreset); one by ID that is gone needs a new pick.
        if (presetSlotOf(this.#settings) !== undefined) return true;
        return !this.#info || this.#info.preset(this.#settings.preset) !== undefined;
      default:
        return true;
    }
  }

  /** The key's preset: by position (1st to 5th of the Drive) or by ID. */
  #preset(info: DriveInfo): Preset | undefined {
    const slot = presetSlotOf(this.#settings);
    if (slot !== undefined) return info.presetAt(slot);
    return this.#settings.preset ? info.preset(this.#settings.preset) : undefined;
  }

  #position(ch: Channel | undefined): number | undefined {
    if (ch === undefined) return undefined;
    const p = rotatorOf(this.#telemetry, ch)?.position_deg;
    return typeof p === 'number' ? p : undefined;
  }

  /** A live position as the keys show it: whole degrees (an azimuth from 0 to 359), "—" when unknown. */
  #live(ch: Channel | undefined): string {
    const p = this.#position(ch);
    if (p === undefined) return '—';
    return ch === this.#info?.channels.el ? `${Math.round(p)}°` : `${Math.round(wrap360(p)) % 360}°`;
  }

  #targetsText(targets: PresetTarget[], info: DriveInfo | null): string {
    const el = info?.channels.el;
    const sorted = [...targets].sort((a, b) => (a.ch === el ? 1 : b.ch === el ? -1 : a.ch - b.ch));
    return sorted.map((t) => degrees(t.deg, this.#t('decimal'))).join(' · ');
  }

  #compass(az: number): string {
    return this.#t(POINTS[Math.round(wrap360(az) / 45) % 8] ?? 'pointN');
  }

  /** What the key shows, before its state is known. */
  #look(): KeyView {
    const info = this.#info;
    const decimal = this.#t('decimal');
    const base = { state: 'ready' as const };
    switch (this.kind) {
      case 'preset': {
        const preset: Preset | undefined = info ? this.#preset(info) : undefined;
        const category = preset?.category;
        const number = category && /^n[1-5]$/.test(category) ? Number(category.slice(1)) : undefined;
        const icon = number === undefined ? (category && hasIcon(category) ? category : presetIcon(preset)) : undefined;
        return {
          ...base,
          kind: 'preset',
          name: preset?.label ?? this.#t('preset'),
          icon,
          number,
          axes: preset && info ? info.presetAxes(preset) : [],
          targets: preset && !preset.follow ? this.#targetsText(preset.targets, info) : '',
        };
      }
      case 'parking': {
        const presets = info?.parkingPresets(parkingRotatorOf(this.#settings)) ?? [];
        const axes = info ? [...new Set(presets.flatMap((p) => info.presetAxes(p)))] : [];
        return {
          ...base,
          kind: 'parking',
          name: this.#t('parking'),
          axes: axes.sort((a, b) => (a === 'EL' ? 1 : b === 'EL' ? -1 : a.localeCompare(b))),
          targets: this.#targetsText(
            presets.flatMap((p) => p.targets),
            info,
          ),
        };
      }
      case 'bearing': {
        const target = bearingOf(this.#settings);
        // A name (a city, a station) takes the place of the compass point and the elevation.
        const name = bearingNameOf(this.#settings);
        if (target?.az === undefined) {
          return {
            ...base,
            kind: 'bearing',
            value: target?.el === undefined ? '—' : degrees(target.el, decimal),
            point: target ? (name ?? '') : '',
            named: target !== null && name !== undefined,
            axis: 'EL',
          };
        }
        const azCh = info ? this.#channels(info).az : undefined;
        const point = this.#compass(target.az);
        return {
          ...base,
          kind: 'bearing',
          value: degrees(target.az, decimal),
          point: name ?? (target.el === undefined ? point : `${point} · ${degrees(target.el, decimal)}`),
          named: name !== undefined,
          deg: target.az,
          axis: info && azCh !== undefined ? info.axisLabel(azCh) : 'AZ',
        };
      }
      case 'turn': {
        const dir = directionOf(this.#settings) ?? 'right';
        const target = info ? this.#turnChannel(info, dir) : undefined;
        return { ...base, kind: 'turn', dir, value: target ? this.#live(target.ch) : '—' };
      }
      case 'stop':
        return { ...base, kind: 'stop', label: this.#t('stop').toLocaleUpperCase() };
      case 'page': {
        const to = pageOf(this.#settings)?.to ?? 'overview';
        return { ...base, kind: 'next', to, label: this.#t(PAGE_TEXT[to]) };
      }
      case 'position': {
        if (!info) return { ...base, kind: 'position', az: '—' };
        const { az, el } = this.#channels(info);
        const target = az === undefined ? undefined : rotatorOf(this.#telemetry, az)?.target_deg;
        return {
          ...base,
          kind: 'position',
          az: this.#live(az),
          el: el === null ? undefined : this.#live(el),
          to: typeof target === 'number' ? `${Math.round(wrap360(target)) % 360}°` : undefined,
          caption: info.name,
        };
      }
      case 'keypad': {
        const axis = goAxisOf(this.#settings);
        const entry = this.#entry;
        const typed = entry?.value();
        const max = info ? this.#goMax(info, axis) : axis === 'az' ? 360 : 180;
        const azCh = info ? this.#channels(info).az : undefined;
        const label = axis === 'el' ? 'EL' : info && azCh !== undefined ? info.axisLabel(azCh) : 'AZ';
        if (typed === undefined && this.#goRun && info && this.#goRunning(info)) {
          return {
            ...base,
            kind: 'go',
            axis: label,
            value: degrees(this.#goRun.target, decimal),
            go: this.#t('stop').toLocaleUpperCase(),
          };
        }
        return {
          ...base,
          kind: 'go',
          axis: label,
          value: typedText(entry?.text ?? '', decimal),
          invalid: typed !== undefined && typed > max ? `0–${max}°` : undefined,
          go: this.#t('go'),
        };
      }
    }
  }

  /** ready, at (the antenna is at the key's target) or moving (the key's move runs). */
  #state(info: DriveInfo): 'ready' | 'at' | 'moving' {
    const tel = this.#telemetry;
    switch (this.kind) {
      case 'stop':
      case 'position':
        return info.moving(tel) ? 'moving' : 'ready';
      case 'keypad':
        return this.#entry?.value() === undefined && this.#goRunning(info) ? 'moving' : 'ready';
      case 'turn': {
        const dir = directionOf(this.#settings);
        const target = dir && this.#turnChannel(info, dir);
        if (!dir || !target) return 'ready';
        const r = rotatorOf(tel, target.ch);
        if (!r || !MOVING_STATES.has(r.state) || typeof r.position_deg !== 'number') return 'ready';
        if (target.axis === 'az') {
          return r.state === (dir === 'right' ? 'moving_cw' : 'moving_ccw') ? 'moving' : 'ready';
        }
        if (typeof r.target_deg !== 'number') return 'ready';
        return r.target_deg > r.position_deg === (dir === 'up') ? 'moving' : 'ready';
      }
      default: {
        const { targets, azCh } = this.#targets(info);
        if (targets.length === 0) return 'ready';
        if (info.atTargets(tel, targets, azCh)) return 'at';
        return info.moving(tel) && this.#heading(info, targets, azCh) ? 'moving' : 'ready';
      }
    }
  }

  /** The Drive heads for these targets: a rotator turns towards one of them. */
  #heading(info: DriveInfo, targets: PresetTarget[], azCh: Channel | undefined): boolean {
    return targets.some((t) => {
      const r = rotatorOf(this.#telemetry, t.ch);
      if (!r || !MOVING_STATES.has(r.state) || typeof r.target_deg !== 'number') return false;
      const band = info.rotator(t.ch)?.deadBandDeg ?? 1;
      const diff =
        t.ch === (azCh ?? info.channels.az) ? azimuthDiff(r.target_deg, t.deg) : Math.abs(r.target_deg - t.deg);
      return diff <= band;
    });
  }

  #targets(info: DriveInfo): { targets: PresetTarget[]; azCh: Channel | undefined } {
    if (this.kind === 'preset') {
      const preset = this.#preset(info);
      return { targets: preset && !preset.follow ? preset.targets : [], azCh: info.channels.az };
    }
    if (this.kind === 'parking') {
      return {
        targets: info.parkingPresets(parkingRotatorOf(this.#settings)).flatMap((p) => p.targets),
        azCh: info.channels.az,
      };
    }
    const target = bearingOf(this.#settings);
    const { az, el } = this.#channels(info);
    const list: PresetTarget[] = [];
    if (target?.az !== undefined && az !== undefined) list.push({ ch: az, deg: target.az });
    if (target?.el !== undefined && el !== null) list.push({ ch: el, deg: target.el });
    return { targets: list, azCh: az };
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

/**
 * The icon of a preset without one of its own: Parking, or what it follows (a satellite, the Moon, the Sun, another
 * celestial body).
 */
function presetIcon(preset: Preset | undefined): string | undefined {
  if (!preset) return undefined;
  if (preset.parking) return 'parking';
  const t = preset.tracking;
  if (!t) return preset.follow ? 'celestial' : undefined;
  if (t.norad_id !== undefined) return 'satellite';
  return t.body === 'moon' || t.body === 'sun' ? t.body : 'celestial';
}
