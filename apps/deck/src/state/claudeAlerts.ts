import type { ClaudeSession, ClaudeUsageValue, ClaudeValue } from '@controllerdeck/protocol';
import * as announce from '../device/announce';
import * as haptics from '../device/haptics';
import type { Settings } from '../device/settings';
import * as sound from '../device/sound';
import { LimitWatch } from './claudeLimits';

// Vibration, sound and voice for every Claude Code session and the plan limits (09/04). Only
// changes count: the first value after opening the app or a reconnect is just remembered.

export type AlertSettings = Pick<
  Settings,
  'alertDone' | 'alertNeedsInput' | 'alertLimit' | 'alertSubagent' | 'alertError' | 'sayTitles'
>;

/** The states that alert. Of several sessions in one group, the highest rank is felt and heard. */
const ALERTS = {
  'needs-input': {
    rank: 3,
    setting: 'alertNeedsInput',
    play: () => (haptics.needsInput(), sound.claudeNeedsInput()),
  },
  error: {
    rank: 2,
    setting: 'alertError',
    play: () => (haptics.claudeError(), sound.error()),
  },
  done: {
    rank: 1,
    setting: 'alertDone',
    play: () => (haptics.done(), sound.claudeDone()),
  },
} as const;
const alertOf = (s: ClaudeSession) =>
  s.state in ALERTS ? ALERTS[s.state as keyof typeof ALERTS] : undefined;

/** Subagents that finish within this give one tick; none if their turn ends meanwhile. */
const SUBAGENTS_MS = 2000;

const turnIsOver = (s: ClaudeSession) =>
  s.state === 'done' || s.state === 'idle' || s.state === 'error';

/** A subagent that was running before is done. One that is only gone doesn't count. */
const subagentFinished = (before: ClaudeSession, now: ClaudeSession) =>
  !!now.subagents?.some(
    (a) =>
      a.state === 'done' && before.subagents?.some((b) => b.id === a.id && b.state === 'running'),
  );

export class ClaudeAlertsEngine {
  /** Every session as last seen; undefined = nothing seen on this connection. */
  private last?: Map<string, ClaudeSession>;
  /** Sessions with a subagent that finished, until the tick. */
  private readonly finished = new Set<string>();
  private tick?: number;
  /** What the running group has played. */
  private group = { startedAt: -Infinity, rank: 0 };
  private readonly limits = new LimitWatch();
  /** The switches; nothing alerts before they are known. */
  private on?: AlertSettings;

  use(settings: AlertSettings): void {
    this.on = settings;
  }

  /** `undefined`: no connection, the app is hidden, or the layout is being edited. */
  sessions(value: ClaudeValue | undefined): void {
    const last = this.last;
    this.last = value && new Map(value.sessions.map((s) => [s.sessionId, s]));
    if (!value) return this.stop();
    if (!last) return;

    let rank = 0;
    for (const s of value.sessions) {
      const before = last.get(s.sessionId);
      last.delete(s.sessionId);
      if (before && !turnIsOver(s) && subagentFinished(before, s)) this.subagent(s.sessionId);
      if (before?.state === s.state) continue;
      if (before) announce.forgetClaude(before);
      if (turnIsOver(s)) this.finished.delete(s.sessionId);
      const alert = alertOf(s);
      if (!alert || !this.on?.[alert.setting]) continue;
      rank = Math.max(rank, alert.rank);
      // With one session there is nothing to tell apart: its project is enough.
      announce.claude(s, this.on.sayTitles && value.sessions.length > 1);
    }
    // Ended sessions: "done" stays true, a question doesn't.
    for (const s of last.values()) {
      this.finished.delete(s.sessionId);
      if (s.state === 'needs-input') announce.forgetClaude(s);
    }
    if (rank) this.play(rank);
  }

  /**
   * One vibration and one sound per group. They come at once, so a stronger alert that follows
   * a weaker one still plays: its vibration replaces the other.
   */
  private play(rank: number): void {
    const now = performance.now();
    if (now - this.group.startedAt >= announce.GROUP_MS) this.group = { startedAt: now, rank: 0 };
    if (rank <= this.group.rank) return;
    this.group.rank = rank;
    Object.values(ALERTS)
      .find((a) => a.rank === rank)!
      .play();
  }

  private subagent(sessionId: string): void {
    if (!this.on?.alertSubagent) return;
    this.finished.add(sessionId);
    this.tick ??= window.setTimeout(() => {
      this.tick = undefined;
      // Right after a stronger alert it would only cut that one's vibration off.
      const busy = performance.now() - this.group.startedAt < announce.GROUP_MS;
      if (this.finished.size && !busy && this.on?.alertSubagent) {
        haptics.subagentDone();
        sound.tick();
      }
      this.finished.clear();
    }, SUBAGENTS_MS);
  }

  /** `now` is the PC's time. */
  usage(value: ClaudeUsageValue | undefined, now: number): void {
    if (!value) return this.limits.reset();
    const alerts = this.limits.next(value, now);
    const strongest = alerts[0]?.event;
    if (!strongest) return;
    if (strongest === 'reset') {
      haptics.limitReset();
      sound.tick();
    } else if (strongest === 95) {
      haptics.limitFull();
      sound.limitFull();
    } else {
      haptics.limitHigh();
      sound.limitHigh();
    }
    announce.claudeLimits(alerts);
  }

  stop(): void {
    window.clearTimeout(this.tick);
    this.tick = undefined;
    this.finished.clear();
  }
}
