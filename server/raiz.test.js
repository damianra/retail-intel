// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { closeRaizDb, openRaizDb } from './db.js';
import { checkRaizAccess } from './integrations/mercadoraiz.js';
import { RO_TABLES } from './initdb.js';

afterAll(() => closeRaizDb());

describe('RO pool → mercadoraiz-db (SPEC-03)', () => {
  it('connects as the dedicated RO role', async () => {
    const raiz = await openRaizDb();
    const { user } = await raiz.get('SELECT current_user AS "user"');
    expect(user).toBe('retail_intel_ro');
  });

  it('reads every business table the agent needs', async () => {
    const counts = await checkRaizAccess();
    for (const t of RO_TABLES) {
      expect(counts, `missing table ${t}`).toHaveProperty(t);
      expect(counts[t]).toBeGreaterThanOrEqual(0);
    }
    // mercadoraiz-db is seeded — the catalog really has data.
    expect(counts.productos).toBeGreaterThan(0);
  });

  it('cannot write — the role is SELECT-only', async () => {
    const raiz = await openRaizDb();
    await expect(
      raiz.run('INSERT INTO proveedores (nombre) VALUES (?)', ['x']),
    ).rejects.toThrow();
    await expect(raiz.run('CREATE TABLE hack_ro (x int)')).rejects.toThrow();
  });
});
