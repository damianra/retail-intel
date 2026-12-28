// Single-run lock (SPEC-06): a PG session advisory lock held for the
// whole run. Unlike a corridas estado='running' guard, it releases
// automatically if the process dies — no stale lock to reap.

export const AGENT_LOCK_KEY = 727411; // 'ri' namespace — analista runs

// Returns { acquired:false } when another process holds the lock —
// callers treat that as "a run is already in flight, skip".
export async function withAdvisoryLock(db, fn, key = AGENT_LOCK_KEY) {
  const client = await db.pool.connect();
  try {
    const { rows } = await client.query(
      'SELECT pg_try_advisory_lock($1) AS ok',
      [key],
    );
    if (!rows[0].ok) return { acquired: false };
    try {
      return { acquired: true, result: await fn() };
    } finally {
      await client
        .query('SELECT pg_advisory_unlock($1)', [key])
        .catch(() => {});
    }
  } finally {
    client.release();
  }
}
