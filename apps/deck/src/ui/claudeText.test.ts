import { describe, expect, it } from 'vitest';
import type { ClaudeSession } from '@controllerdeck/protocol';
import {
  contextView,
  count,
  creditsText,
  duration,
  limitName,
  moment,
  sessionCounts,
  sessionTabs,
  setupLine,
  spokenDuration,
} from './claudeText';

describe('Claude numbers', () => {
  it('count, without a rounding step to "1000k"', () => {
    expect([950, 124_000, 999_499, 999_500, 1_200_000, 10_250_000].map(count)).toEqual([
      '950',
      '124k',
      '999k',
      '1M',
      '1.2M',
      '10.3M',
    ]);
  });

  it('duration, never negative', () => {
    const s = 1000;
    expect([-5 * s, 59 * s, 60 * s, 3600 * s, 3900 * s, 50 * 3600 * s].map(duration)).toEqual([
      '0 s',
      '59 s',
      '1 min',
      '1 h',
      '1 h 5 min',
      '2 d',
    ]);
  });

  it('moment: today, this week, later', () => {
    const now = new Date(2026, 11, 22, 14).getTime();
    expect(moment(new Date(2026, 11, 22, 9, 5).getTime(), now)).toBe('09:05');
    expect(moment(new Date(2026, 11, 25, 15).getTime(), now)).toBe('Fri 15:00');
    expect(moment(new Date(2027, 0, 2, 15).getTime(), now)).toBe('2 Jan 15:00');
  });

  it('context: a window of 0 is no window', () => {
    expect(contextView({ tokens: 10, window: 0 })).toEqual({ tokens: '10' });
    expect(contextView({})).toBeUndefined();
    expect(contextView(undefined)).toBeUndefined();
  });

  it('names of limits, known or not', () => {
    const l = { group: 'weekly', percent: 1, severity: 'normal', active: false };
    expect(limitName({ ...l, kind: 'weekly_all' })).toBe('Week');
    expect(limitName({ ...l, kind: 'weekly_scoped', label: 'Opus' })).toBe('Week · Opus');
    expect(limitName({ ...l, group: 'x', kind: 'monthly_new', label: 'Extra' })).toBe('Extra');
    expect(limitName({ ...l, kind: 'monthly_new' })).toBe('monthly new');
  });

  it('credits come in the smallest unit of their currency', () => {
    expect(creditsText({ used: 320, limit: 5000, currency: 'USD' })).toBe('$3.20 of $50.00 used');
    expect(creditsText({ used: 320, currency: 'JPY' })).toBe('¥320 used');
    expect(creditsText({ used: 320, percent: 6.4, currency: 'credits' })).toBe('6% used');
    expect(creditsText({ used: 320 })).toBeUndefined();
  });
});

describe('lists of sessions', () => {
  const s = (sessionId: string, extra: Partial<ClaudeSession> = {}): ClaudeSession => ({
    sessionId,
    state: 'working',
    project: 'Deck',
    message: '',
    at: 1,
    ...extra,
  });
  const names = (...sessions: ClaudeSession[]) => sessionTabs(sessions).map((x) => x.name);

  it('waiting first, longest on top; the others as they started', () => {
    const wait = (id: string, since: number) =>
      s(id, { title: id, state: 'needs-input', since, startedAt: 1 });
    const other = (id: string, startedAt: number) => s(id, { title: id, startedAt, since: 99 });
    expect(names(other('n', 9), wait('w2', 20), other('o', 3), wait('w1', 10))).toEqual([
      'w1',
      'w2',
      'o',
      'n',
    ]);
  });

  it('an older PC sends no titles or times', () => {
    expect(names(s('b'), s('a'), s('c', { project: '' }))).toEqual(['Claude', 'Deck', 'Deck 2']);
  });

  it('counts only what there is', () => {
    expect(
      sessionCounts([
        s('a'),
        s('b', { state: 'background' }),
        s('c', { quiet: true }),
        s('d', { state: 'needs-input' }),
        s('e', { state: 'error' }),
        s('f', { state: 'idle' }),
      ]),
    ).toEqual(['1 waiting', '2 working', '1 no news', '2 stopped']);
  });

  it('the project next to a title that does not name it', () => {
    expect(setupLine(s('a', { title: 'Fix login', model: 'Opus 5.6' }))).toBe('Deck · Opus 5.6');
    expect(setupLine(s('a', { title: 'Deck 2', model: 'Opus 5.6' }))).toBe('Opus 5.6');
  });

  it('times for a screen reader', () => {
    expect(['0 s', '1 min', '1 h 5 min', '2 d'].map(spokenDuration)).toEqual([
      '0 seconds',
      '1 minute',
      '1 hour 5 minutes',
      '2 days',
    ]);
  });
});
