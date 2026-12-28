// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, openDb } from '../../server/db.js';
import { persistirRecomendaciones } from './persistir.js';
import { recomendacionTemplate } from './narrar-recomendaciones.js';

await openDb({ searchPath: 't_persist' });
afterAll(() => closeDb(true));

const rec = (over = {}) => ({
  ...recomendacionTemplate({
    tipo: 'riesgo_quiebre',
    entidad_tipo: 'producto',
    entidad_id: 5,
    entidad_nombre: 'Leche (MR00042)',
    severidad: 'amarillo',
    evidencia: [{ metrica: 'cobertura_dias', valor: 4 }],
    citas: [],
  }),
  ...over,
});

const nuevaCorrida = async (db) => {
  const { rows } = await db.run(
    "INSERT INTO corridas (agente) VALUES ('analista-quiebres') RETURNING id",
  );
  return rows[0].id;
};

describe('persistir (SPEC-05)', () => {
  it('inserta recomendaciones válidas bajo la corrida', async () => {
    const db = await openDb();
    const corridaId = await nuevaCorrida(db);
    const ids = await persistirRecomendaciones(db, corridaId, [
      rec(),
      rec({ entidad_id: 6, severidad: 'rojo' }),
    ]);
    expect(ids).toHaveLength(2);
    const rows = await db.all(
      'SELECT * FROM recomendaciones WHERE corrida_id = ? ORDER BY id',
      [corridaId],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].tipo).toBe('riesgo_quiebre');
    expect(rows[0].evidencia).toEqual([{ metrica: 'cobertura_dias', valor: 4 }]);
    expect(rows[0].narrativa_md).toContain('###');
  });

  it('rechaza filas fuera de contrato — tx atómica, nada parcial', async () => {
    const db = await openDb();
    const corridaId = await nuevaCorrida(db);
    await expect(
      persistirRecomendaciones(db, corridaId, [
        rec(),
        rec({ severidad: 'naranja' }),
      ]),
    ).rejects.toThrow(/contrato/);
    const { c } = await db.get(
      'SELECT COUNT(*) AS c FROM recomendaciones WHERE corrida_id = ?',
      [corridaId],
    );
    expect(c).toBe(0);
  });
});
