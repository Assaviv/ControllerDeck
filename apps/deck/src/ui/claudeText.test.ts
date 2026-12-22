import { describe, expect, it } from 'vitest';
import { contextView, count, creditsText, duration, limitName, moment } from './claudeText';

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
