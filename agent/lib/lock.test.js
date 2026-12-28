import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, openDb } from '../../server/db.js';
import { withAdvisoryLock } from './lock.js';

let db;
beforeAll(async () => {
  db = await openDb({ searchPath: 't_lock' });
});
afterAll(async () => {
  await closeDb(true);
});

describe('withAdvisoryLock', () => {
  it('mutually excludes concurrent holders on the same key', async () => {
    const key = 727499;
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    const held = withAdvisoryLock(db, async () => {
      await gate; // hold the lock until the second attempt resolves
      return 'held';
    }, key);
    await new Promise((r) => setTimeout(r, 50)); // let it acquire
    const second = await withAdvisoryLock(db, () => 'second', key);
    expect(second.acquired).toBe(false);
    release();
    expect(await held).toEqual({ acquired: true, result: 'held' });
  });

  it('returns the fn result under acquired:true', async () => {
    const r = await withAdvisoryLock(db, () => 42);
    expect(r).toEqual({ acquired: true, result: 42 });
  });
});
