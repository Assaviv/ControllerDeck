import { randomInt, timingSafeEqual } from 'node:crypto';
import type { CodePlace } from '@controllerdeck/protocol';

export type PairError =
  | 'pair_busy'
  | 'pair_none'
  | 'pair_expired'
  | 'pair_wrong_code'
  | 'pair_cancelled'
  | 'notify_failed';

export interface PairingOptions {
  /** Shows the code to the user on the PC, and says where. */
  notify: (code: string) => Promise<CodePlace | void>;
  now?: () => number;
  ttlMs?: number;
  maxAttempts?: number;
  /**
   * Owners whose wrong codes also count across connections: after `maxAttempts` of them no new
   * code is given for `ttlMs`. Used for Bluetooth, where reconnecting would start a new count.
   */
  limited?: (owner: object) => boolean;
}

interface Pending {
  code: string;
  owner: object;
  deviceName: string;
  expiresAt: number;
  attempts: number;
}

/**
 * One pending pairing at a time, bound to the socket that asked for it. The code lives
 * 120s and is cancelled after 5 wrong attempts.
 */
export class PairingManager {
  private pending: Pending | null = null;
  /** Wrong codes from `limited` owners since the last success or pause. */
  private limitedWrong = 0;
  private limitedUntil = -Infinity;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly maxAttempts: number;

  constructor(private readonly opts: PairingOptions) {
    this.now = opts.now ?? Date.now;
    this.ttlMs = opts.ttlMs ?? 120_000;
    this.maxAttempts = opts.maxAttempts ?? 5;
  }

  async request(
    deviceName: string,
    owner: object,
  ): Promise<{ ok: true; terminal?: true } | { ok: false; error: PairError }> {
    if (this.pending && this.now() >= this.pending.expiresAt) this.pending = null;
    if (this.pending && this.pending.owner !== owner) return { ok: false, error: 'pair_busy' };
    if (this.opts.limited?.(owner) && this.now() < this.limitedUntil)
      return { ok: false, error: 'pair_busy' }; // the deck says: try again in 2 minutes
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const pending = { code, owner, deviceName, expiresAt: this.now() + this.ttlMs, attempts: 0 };
    this.pending = pending;
    try {
      if ((await this.opts.notify(code)) === 'terminal') return { ok: true, terminal: true };
    } catch {
      if (this.pending === pending) this.pending = null;
      return { ok: false, error: 'notify_failed' };
    }
    return { ok: true };
  }

  confirm(
    code: string,
    owner: object,
  ): { ok: true; deviceName: string } | { ok: false; error: PairError; attemptsLeft?: number } {
    const p = this.pending;
    if (!p || p.owner !== owner) return { ok: false, error: 'pair_none' };
    if (this.now() >= p.expiresAt) {
      this.pending = null;
      return { ok: false, error: 'pair_expired' };
    }
    const a = Buffer.from(code);
    const b = Buffer.from(p.code);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      p.attempts += 1;
      const limited = this.opts.limited?.(owner) ?? false;
      if (limited) this.limitedWrong += 1;
      if (limited && this.limitedWrong >= this.maxAttempts) {
        this.limitedWrong = 0;
        this.limitedUntil = this.now() + this.ttlMs;
        p.attempts = this.maxAttempts;
      }
      if (p.attempts >= this.maxAttempts) {
        this.pending = null;
        return { ok: false, error: 'pair_cancelled' };
      }
      return { ok: false, error: 'pair_wrong_code', attemptsLeft: this.maxAttempts - p.attempts };
    }
    this.pending = null;
    this.limitedWrong = 0;
    return { ok: true, deviceName: p.deviceName };
  }

  /** Is this owner's code still open? */
  isPending(owner: object): boolean {
    return this.pending?.owner === owner && this.now() < this.pending.expiresAt;
  }

  /** Drops a pending pairing when its socket goes away. */
  release(owner: object): void {
    if (this.pending?.owner === owner) this.pending = null;
  }
}
