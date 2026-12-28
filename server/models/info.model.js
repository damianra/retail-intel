import { openDb } from '../db.js';

export async function serviceInfo() {
  const db = await openDb();
  const { now } = await db.get('SELECT now() AS now');
  return { service: 'retail-intel', api: 'up', db: 'up', time: now };
}
