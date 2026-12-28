import { openDb, openRaizDb } from '../db.js';

export async function serviceInfo() {
  const db = await openDb();
  const { now } = await db.get('SELECT now() AS now');
  // RO pool to mercadoraiz-db (SPEC-03) — reported, never fatal:
  // the API still serves cached intel data if the source is down.
  let raiz = 'down';
  try {
    const raizDb = await openRaizDb();
    await raizDb.get('SELECT 1 AS ok');
    raiz = 'up';
  } catch {
    /* unreachable RO pool → raiz: 'down' */
  }
  return { service: 'retail-intel', api: 'up', db: 'up', raiz, time: now };
}
