import { openDb, openRadarDb, openRaizDb } from '../db.js';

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
  // retail-radar DWH (task 22): 'up' live / 'down' unreachable /
  // 'unset' → pricing falls back to raiz's precios_competencia.
  let radar = 'unset';
  const radarDb = await openRadarDb();
  if (radarDb) {
    try {
      await radarDb.get('SELECT 1 AS ok');
      radar = 'up';
    } catch {
      radar = 'down';
    }
  }
  return { service: 'retail-intel', api: 'up', db: 'up', raiz, radar, time: now };
}
