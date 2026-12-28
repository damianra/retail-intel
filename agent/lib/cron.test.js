import { describe, expect, it } from 'vitest';
import { cronMatches, nextCron, parseCron } from './cron.js';
import { createScheduler } from '../scheduler.js';

// Cron runs on local time (like a system crontab) — fixtures are
// local-time dates, never 'Z'.
const d = (y, mo, day, h, mi) => new Date(y, mo - 1, day, h, mi, 0);

describe('parseCron / cronMatches', () => {
  it('matches exact fields and wildcards', () => {
    expect(cronMatches('0 6 * * *', d(2026, 12, 28, 6, 0))).toBe(true);
    expect(cronMatches('0 6 * * *', d(2026, 12, 28, 6, 1))).toBe(false);
    expect(cronMatches('* * * * *', d(2026, 12, 28, 23, 59))).toBe(true);
  });

  it('supports steps, ranges, lists and a/n syntax', () => {
    expect(cronMatches('*/15 * * * *', d(2026, 12, 28, 0, 30))).toBe(true);
    expect(cronMatches('*/15 * * * *', d(2026, 12, 28, 0, 31))).toBe(false);
    expect(cronMatches('0 6-8 * * *', d(2026, 12, 28, 7, 0))).toBe(true);
    expect(cronMatches('0 6-8 * * *', d(2026, 12, 28, 9, 0))).toBe(false);
    expect(cronMatches('0 6,18 * * *', d(2026, 12, 28, 18, 0))).toBe(true);
    expect(cronMatches('5/20 * * * *', d(2026, 12, 28, 0, 25))).toBe(true);
    expect(cronMatches('5/20 * * * *', d(2026, 12, 28, 0, 15))).toBe(false);
  });

  it('treats dow 7 as Sunday and applies dom/dow OR semantics', () => {
    const monday = d(2026, 12, 28, 6, 0); // 2026-12-28 is a Monday
    const sunday = d(2026, 12, 27, 6, 0);
    expect(cronMatches('0 6 * * 7', sunday)).toBe(true);
    expect(cronMatches('0 6 * * 7', monday)).toBe(false);
    // both restricted → OR: matches on dow OR dom
    expect(cronMatches('0 6 28 * 0', monday)).toBe(true); // dom=28
    expect(cronMatches('0 6 28 * 0', sunday)).toBe(true); // dow=0
    expect(cronMatches('0 6 29 * 0', monday)).toBe(false);
    // dom restricted, dow wild → dom must match
    expect(cronMatches('0 6 28 * *', monday)).toBe(true);
    expect(cronMatches('0 6 29 * *', monday)).toBe(false);
  });

  it('rejects malformed expressions', () => {
    expect(() => parseCron('0 6 * *')).toThrow('5 fields');
    expect(() => parseCron('99 * * * *')).toThrow('invalid range');
    expect(() => parseCron('*/0 * * * *')).toThrow('invalid step');
    expect(() => parseCron('0 6,,18 * * *')).toThrow('invalid element');
    expect(() => parseCron('-5 * * * *')).toThrow('invalid range');
    expect(() => parseCron('1-2-3 * * * *')).toThrow('invalid range');
    expect(() => parseCron('5/2/3 * * * *')).toThrow('invalid element');
  });

  it('nextCron spans the Feb-29 gap', () => {
    const next = nextCron('0 6 29 2 *', d(2027, 3, 1, 0, 0));
    expect(next).toEqual(d(2028, 2, 29, 6, 0));
  });

  it('nextCron finds the next matching minute', () => {
    const next = nextCron('0 6 * * *', d(2026, 12, 28, 5, 59));
    expect(next).toEqual(d(2026, 12, 28, 6, 0));
    // strictly after `from` — same-minute is skipped
    const next2 = nextCron('0 6 * * *', d(2026, 12, 28, 6, 0));
    expect(next2).toEqual(d(2026, 12, 29, 6, 0));
  });
});

describe('createScheduler', () => {
  it('runs once per matching minute and skips non-matching ticks', async () => {
    const calls = [];
    const s = createScheduler({
      expr: '* * * * *', // always matches
      run: async () => calls.push(Date.now()),
    });
    await s.tick();
    await s.tick(); // same minute → deduped
    expect(calls.length).toBe(1);
  });

  it('does not run when the expr does not match', async () => {
    const calls = [];
    const s = createScheduler({
      expr: '0 0 1 1 *', // Jan 1st only
      run: async () => calls.push(1),
    });
    await s.tick(); // today is not Jan 1
    expect(calls.length).toBe(0);
  });
});
