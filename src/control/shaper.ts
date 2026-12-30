// A TypeScript port of @nortif/node-red lib/shaper.js.

/**
 * Command shaper: turns a stream of moves into few, timely API commands.
 *
 * One shaper per rotator (an azimuth axis and, for an az/el rotator, an elevation axis moved together as one
 * command). Same rules as the Station Bridge and the Node-RED nodes:
 * - Merge: a new target replaces a pending one, axis by axis: a move of one axis keeps the other axis of a pending
 *   move, so an azimuth and an elevation picked within the interval go out together. A target within the deadband of
 *   the last one sent is dropped while that move can still be under way (within its deadline) or when the live
 *   position shows the rotator is there; otherwise it is sent again, so a move the Drive did not make is not lost.
 * - Rate: at most one move per `minIntervalMs`, so a token stays within 60 commands a minute.
 * - Stop first: a stop clears any pending move and goes out at once, ignoring the interval and a 429 back-off.
 * - Deadline: a move older than `deadlineMs` is dropped, never sent late; the command carries the time left as
 *   `expires_in_s`, so the Drive refuses it too if it arrives late.
 * - 429: after Retry-After the shaper sends again; a refused move is retried unless a newer one replaced it.
 *
 * Pure state machine: the caller passes the time and calls `poll` at `nextWake()`.
 */

/** A target: azimuth, elevation (az/el rotator), or both. At least one is set. */
export interface Target {
  az?: number;
  el?: number;
}

export type Action = { kind: 'stop' } | { kind: 'rotate'; target: Target; expiresInS: number; requestedAt: number };
export type PollResult = { kind: 'send'; action: Action } | { kind: 'expired'; target: Target } | { kind: 'idle' };
export interface ShaperConfig {
  deadbandDeg: number;
  minIntervalMs: number;
  deadlineMs: number;
}

export const DEFAULTS: ShaperConfig = { deadbandDeg: 1, minIntervalMs: 2000, deadlineMs: 10_000 };

/** Smallest angle between two azimuths. */
export function azimuthDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export class Shaper {
  readonly cfg: ShaperConfig;
  #pending: { target: Target; at: number } | null = null;
  #stopPending = false;
  #stopNotBefore: number | null = null;
  #lastTarget: { target: Target; at: number } | null = null;
  #lastSentAt: number | null = null;
  #blockedUntil: number | null = null;

  constructor(config: Partial<ShaperConfig> = {}) {
    this.cfg = { ...DEFAULTS, ...config };
  }

  /** Every axis of `a` is set in `b` and within the deadband of it. */
  #near(a: Target, b: Target): boolean {
    if (a.az !== undefined && (b.az === undefined || azimuthDiff(a.az, b.az) >= this.cfg.deadbandDeg)) return false;
    if (a.el !== undefined && (b.el === undefined || Math.abs(a.el - b.el) >= this.cfg.deadbandDeg)) return false;
    return true;
  }

  /** A target is asked for. `position` is the rotator's live position, if known. */
  requestMove(target: Target, now: number, position?: Target): 'queued' | 'merged' {
    const last = this.#lastTarget;
    const repeat =
      last !== null &&
      this.#near(target, last.target) &&
      (now - last.at < this.cfg.deadlineMs || (position !== undefined && this.#near(target, position)));
    if (this.#pending === null && !this.#stopPending && repeat) return 'merged';
    // Axis by axis: the new target's axes replace the pending ones, the others stay.
    const merged: Target = this.#pending === null ? { ...target } : { ...this.#pending.target };
    if (target.az !== undefined) merged.az = target.az;
    if (target.el !== undefined) merged.el = target.el;
    this.#pending = { target: merged, at: now };
    return 'queued';
  }

  /** Stop is asked for: drops any pending move. */
  requestStop(): void {
    this.#pending = null;
    this.#lastTarget = null;
    this.#stopPending = true;
  }

  /** Another command (a preset) moves the rotator: drop the pending move and forget the last target. */
  cancelMove(): void {
    this.#pending = null;
    this.#lastTarget = null;
  }

  /** What to send at `now`, if anything. */
  poll(now: number): PollResult {
    if (this.#stopPending && (this.#stopNotBefore === null || now >= this.#stopNotBefore)) {
      this.#stopPending = false;
      this.#stopNotBefore = null;
      this.#lastSentAt = now;
      return { kind: 'send', action: { kind: 'stop' } };
    }
    const pending = this.#pending;
    if (pending === null) return { kind: 'idle' };
    const age = now - pending.at;
    if (age >= this.cfg.deadlineMs) {
      this.#pending = null;
      return { kind: 'expired', target: pending.target };
    }
    const notBefore = this.#notBefore();
    if (this.#stopPending || (notBefore !== null && now < notBefore)) return { kind: 'idle' };
    this.#pending = null;
    this.#lastTarget = { target: pending.target, at: now };
    this.#lastSentAt = now;
    const left = Math.ceil((this.cfg.deadlineMs - age) / 1000);
    return {
      kind: 'send',
      action: {
        kind: 'rotate',
        target: pending.target,
        expiresInS: Math.min(60, Math.max(1, left)),
        requestedAt: pending.at,
      },
    };
  }

  /** Nortif Control answered 429 to `action`: wait `retryAfterMs`, then send it again unless replaced. */
  rateLimited(action: Action, retryAfterMs: number, now: number): void {
    const until = now + retryAfterMs;
    if (action.kind === 'stop') {
      if (this.#pending === null) {
        this.#stopPending = true;
        this.#stopNotBefore = until;
      }
      return;
    }
    this.#blockedUntil = until;
    this.#lastTarget = null;
    if (this.#pending === null && !this.#stopPending) {
      this.#pending = { target: action.target, at: action.requestedAt };
    }
  }

  /** When `poll` should be called next, or null when there is nothing to do. */
  nextWake(now: number): number | null {
    if (this.#stopPending) return this.#stopNotBefore ?? now;
    if (this.#pending === null) return null;
    const at = this.#pending.at;
    const notBefore = this.#notBefore();
    return notBefore === null ? at : Math.min(notBefore, at + this.cfg.deadlineMs);
  }

  /** Earliest time the next move may go out, null when it may go out at once. */
  #notBefore(): number | null {
    const interval = this.#lastSentAt === null ? null : this.#lastSentAt + this.cfg.minIntervalMs;
    if (interval !== null && this.#blockedUntil !== null) return Math.max(interval, this.#blockedUntil);
    return interval ?? this.#blockedUntil;
  }
}
