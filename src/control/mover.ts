// The command loop of one rotator: what the nortif-rotate node of @nortif/node-red does around lib/, without
// Node-RED. Moves go through the shaper (latest move wins, one per interval, deadline, Stop first, 429 Retry-After);
// presets go out at once. Results come back as events, never with the token.

import {
  type Channel,
  type Command,
  type CommandRequest,
  type ControlClient,
  NortifApiError,
  type Telemetry,
} from './api.ts';
import { type LiveMessage, rotatorOf, type StationStream } from './live.ts';
import { type Action, Shaper, type ShaperConfig, type Target } from './shaper.ts';

/** Final statuses of a command: nothing follows them. */
export const FINAL_STATUSES = new Set(['done', 'failed', 'rejected', 'expired', 'device_offline']);

export type MoverEvent =
  /** A move or a stop is being sent. */
  | { type: 'sending'; action: Action }
  /** Nortif Control took a command (status `sent`). */
  | { type: 'sent'; command: Command }
  /** The final status of a command this mover sent. `superseded`: a newer move replaced it, which is normal. */
  | { type: 'final'; command: Command; superseded: boolean }
  /** A move waited past its deadline and was dropped, never sent late. */
  | { type: 'expired'; target: Target }
  /** Nortif Control answered 429: the move goes out again after Retry-After. */
  | { type: 'rate_limited'; retryAfterMs: number }
  /** A command failed (Nortif Control refused it or could not be reached). */
  | { type: 'error'; error: unknown; command?: CommandRequest };

/** Why a move was refused before anything was sent. */
export class MoveError extends Error {
  readonly code: 'bad_target' | 'no_elevation' | 'bad_elevation';

  constructor(code: MoveError['code'], message: string) {
    super(message);
    this.name = 'MoveError';
    this.code = code;
  }
}

export interface MoverOptions {
  client: ControlClient;
  stream: StationStream;
  deviceId: string;
  azimuthChannel: Channel;
  /** The elevation rotator's channel, or null for an azimuth-only rotator. */
  elevationChannel: Channel | null;
  shaper?: Partial<ShaperConfig>;
  onEvent?: (e: MoverEvent) => void;
}

export class Mover {
  readonly deviceId: string;
  readonly azimuthChannel: Channel;
  readonly elevationChannel: Channel | null;
  readonly #client: ControlClient;
  readonly #stream: StationStream;
  readonly #shaper: Shaper;
  readonly #onEvent: (e: MoverEvent) => void;
  /** Commands this mover sent, by ID, waiting for their final status from the live stream. */
  readonly #sent = new Set<string>();
  readonly #unsubscribe: () => void;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #closed = false;
  #sending = false;
  /** Set when the Drive refused a move of both rotators in one command (firmware before 0.1.54). */
  #onePerRotator = false;

  constructor(options: MoverOptions) {
    this.deviceId = options.deviceId;
    this.azimuthChannel = options.azimuthChannel;
    this.elevationChannel = options.elevationChannel;
    this.#client = options.client;
    this.#stream = options.stream;
    this.#shaper = new Shaper(options.shaper);
    this.#onEvent = options.onEvent ?? (() => {});
    this.#unsubscribe = this.#stream.subscribe((m) => this.#onLive(m));
  }

  #onLive(m: LiveMessage): void {
    if (m.type !== 'command' || m.deviceId !== this.deviceId) return;
    const command = m.command;
    if (!command?.id || !this.#sent.has(command.id) || !FINAL_STATUSES.has(command.status)) return;
    this.#sent.delete(command.id);
    this.#emit({ type: 'final', command, superseded: command.status === 'failed' && command.code === 'superseded' });
  }

  #emit(e: MoverEvent): void {
    try {
      this.#onEvent(e);
    } catch {
      // The caller reports its own errors.
    }
  }

  /** Position of the rotator from the live stream, for the shaper's deadband: the axes that are known. */
  position(): Target | undefined {
    const telemetry: Telemetry | null | undefined = this.#stream.drive(this.deviceId)?.telemetry;
    const az = rotatorOf(telemetry, this.azimuthChannel)?.position_deg;
    const el = this.elevationChannel === null ? undefined : rotatorOf(telemetry, this.elevationChannel)?.position_deg;
    const p: Target = {};
    if (typeof az === 'number') p.az = az;
    if (typeof el === 'number') p.el = el;
    return p.az === undefined && p.el === undefined ? undefined : p;
  }

  /**
   * Asks for a move: an azimuth (any value: -10 is 350), an elevation from 0 to 180 degrees, or both.
   * Throws MoveError for a target it cannot send. Answers `merged` when the move adds nothing to the last one.
   */
  move(target: Target): 'queued' | 'merged' {
    const { az, el } = target;
    if ((az === undefined && el === undefined) || (az !== undefined && !Number.isFinite(az))) {
      throw new MoveError('bad_target', 'Give an azimuth, an elevation or both, in degrees');
    }
    if (el !== undefined && !Number.isFinite(el)) throw new MoveError('bad_target', 'The elevation must be a number');
    if (el !== undefined && this.elevationChannel === null) {
      throw new MoveError('no_elevation', 'This rotator has no elevation');
    }
    if (el !== undefined && (el < 0 || el > 180)) {
      throw new MoveError('bad_elevation', 'The elevation must be from 0 to 180 degrees');
    }
    const t: Target = {};
    if (az !== undefined) t.az = Math.round((((az % 360) + 360) % 360) * 100) / 100;
    if (el !== undefined) t.el = el;
    const r = this.#shaper.requestMove(t, Date.now(), this.position());
    this.#schedule();
    return r;
  }

  /** Stops the rotator (both rotators of an az/el pair) before anything else waiting. */
  async stop(): Promise<void> {
    this.#shaper.requestStop();
    // Stop goes first, even while another command is being sent: it follows right after.
    if (this.#sending) return;
    clearTimeout(this.#timer);
    await this.#tick();
  }

  /** Sends the Drive to one of its presets, at once; drops a waiting move. Throws NortifApiError. */
  async preset(name: string): Promise<Command> {
    this.#shaper.cancelMove();
    const command: CommandRequest = { name: 'goto_preset', args: { preset: name } };
    try {
      return await this.#post(command);
    } catch (e) {
      this.#emit({ type: 'error', error: e, command });
      throw e;
    }
  }

  /** Another command (a preset or a Stop of the whole Drive) moves the rotator: drop the waiting move, send nothing. */
  cancelMoves(): void {
    this.#shaper.cancelMove();
    // A Stop already waiting still goes out.
    this.#schedule();
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#timer);
    this.#unsubscribe();
  }

  async #post(command: CommandRequest): Promise<Command> {
    const accepted = await this.#client.sendCommand(this.deviceId, command);
    this.#sent.add(accepted.id);
    // Keep the list short if the stream misses a final status.
    if (this.#sent.size > 50) this.#sent.delete(this.#sent.values().next().value as string);
    this.#emit({ type: 'sent', command: accepted });
    return accepted;
  }

  #schedule(): void {
    clearTimeout(this.#timer);
    if (this.#closed || this.#sending) return;
    const now = Date.now();
    const wake = this.#shaper.nextWake(now);
    if (wake === null) return;
    this.#timer = setTimeout(() => void this.#tick(), Math.max(0, wake - now));
  }

  /** The commands of an action: one, or one per rotator once the Drive refused a move of both in one command. */
  #commandsOf(action: Action): CommandRequest[] {
    if (action.kind === 'stop') {
      return [{ name: 'stop', args: this.elevationChannel === null ? { ch: this.azimuthChannel } : {} }];
    }
    const targets: { ch: Channel; deg: number }[] = [];
    if (action.target.az !== undefined) targets.push({ ch: this.azimuthChannel, deg: action.target.az });
    if (action.target.el !== undefined && this.elevationChannel !== null) {
      targets.push({ ch: this.elevationChannel, deg: action.target.el });
    }
    if (targets.length > 1 && !this.#onePerRotator) {
      return [{ name: 'rotate', args: { targets }, expires_in_s: action.expiresInS }];
    }
    return targets.map((one) => ({ name: 'rotate', args: one, expires_in_s: action.expiresInS }));
  }

  async #tick(): Promise<void> {
    if (this.#closed || this.#sending) return;
    const r = this.#shaper.poll(Date.now());
    if (r.kind === 'expired') {
      this.#emit({ type: 'expired', target: r.target });
      this.#schedule();
      return;
    }
    if (r.kind !== 'send') {
      this.#schedule();
      return;
    }
    const action = r.action;
    let commands = this.#commandsOf(action);
    let current: CommandRequest | undefined;
    this.#sending = true;
    this.#emit({ type: 'sending', action });
    try {
      try {
        for (current of commands) await this.#post(current);
      } catch (e) {
        // Drive firmware before 0.1.54 answers 409 to `targets`: send one rotate per rotator from now on.
        const refused =
          e instanceof NortifApiError &&
          e.status === 409 &&
          e.code !== 'device_offline' &&
          commands.some((c) => c.args !== undefined && 'targets' in c.args);
        if (!refused) throw e;
        this.#onePerRotator = true;
        commands = this.#commandsOf(action);
        for (current of commands) await this.#post(current);
      }
    } catch (e) {
      if (e instanceof NortifApiError && e.status === 429) {
        const retryAfterMs = e.retryAfterMs ?? 5000;
        this.#shaper.rateLimited(action, retryAfterMs, Date.now());
        this.#emit({ type: 'rate_limited', retryAfterMs });
      } else {
        this.#emit({ type: 'error', error: e, command: current });
      }
    } finally {
      this.#sending = false;
    }
    this.#schedule();
  }
}
