// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, openDb } from '../../server/db.js';
import { candidateHash, ejecutarQuiebres } from './ejecutar-quiebres.js';
import { recomendacionTemplate } from '../nodes/narrar-recomendaciones.js';
import { persistirRecomendaciones } from '../nodes/persistir.js';

await openDb({ searchPath: 't_run' });
afterAll(() => closeDb(true));

const cand = (id, sev = 'rojo') => ({
  tipo: 'riesgo_quiebre',
  entidad_tipo: 'producto',
  entidad_id: id,
  entidad_nombre: `Prod ${id}`,
  severidad: sev,
  evidencia: [
    { metrica: 'cobertura_dias', valor: 4 },
    { metrica: 'tasa_oos', valor: 0.1 + id / 100 },
  ],
});

const estadoFake = { productos: [{ id: 1 }], hoy: '2026-11-15' };

const stubs = (candidatos) => ({
  leer: async () => estadoFake,
  detectar: () => ({ candidatos }),
  retrieve: async () => ({ contextos: candidatos.length, saltados: 0 }),
  narrar: async ({ candidatos: cs }) => ({
    recomendaciones: cs.map((c) => recomendacionTemplate(c)),
    metricas: {
      llm_llamadas: cs.length,
      tokens_in: 10,
      tokens_out: 20,
      llm: true,
      llm_evitadas: 1,
      json_ok: 2,
      json_fallidos: 1,
    },
  }),
  persistir: persistirRecomendaciones,
});

const corrida = async (db, id) =>
  db.get('SELECT * FROM corridas WHERE id = ?', [id]);

describe('ejecutarQuiebres (SPEC-05/06)', () => {
  it('runs the graph and records metrics + hash in corridas', async () => {
    const db = await openDb();
    const r = await ejecutarQuiebres({
      db,
      raiz: null,
      ...stubs([cand(1), cand(2, 'verde')]),
      mode: 'it1',
    });
    expect(r.skipped).toBe(false);
    const row = await corrida(db, r.corridaId);
    expect(row.estado).toBe('ok');
    expect(row.agente).toBe('analista-quiebres');
    expect(row.items_analizados).toBe(1);
    expect(row.recomendaciones_generadas).toBe(2);
    expect(row.llm_llamadas).toBe(2);
    expect(row.tokens_in).toBe(10);
    expect(row.ms_total).toBeGreaterThanOrEqual(0);
    expect(row.metadata.candidate_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.metadata.ms_por_nodo.leer_quiebres).toBeGreaterThanOrEqual(0);
    // SPEC-10 observability fields propagate to corridas.metadata
    expect(row.metadata).toMatchObject({
      llm_evitadas: 1,
      json_ok: 2,
      json_fallidos: 1,
      valid_json_rate: 2 / 3,
    });
    const recs = await db.all(
      'SELECT * FROM recomendaciones WHERE corrida_id = ?',
      [r.corridaId],
    );
    expect(recs).toHaveLength(2);
  });

  it('same input → skipped corrida with 0 recommendations', async () => {
    const db = await openDb();
    const args = { db, raiz: null, ...stubs([cand(9)]), mode: 'it2' };
    const r1 = await ejecutarQuiebres(args);
    const r2 = await ejecutarQuiebres(args);
    expect(r1.skipped).toBe(false);
    expect(r2.skipped).toBe(true);
    const row2 = await corrida(db, r2.corridaId);
    expect(row2.estado).toBe('ok');
    expect(row2.recomendaciones_generadas).toBe(0);
    expect(row2.metadata.skip).toBe('unchanged_input');
    const { c } = await db.get(
      'SELECT COUNT(*) AS c FROM recomendaciones WHERE corrida_id = ?',
      [r2.corridaId],
    );
    expect(c).toBe(0);
  });

  it('changed candidates → new hash → narrates and persists again', async () => {
    const db = await openDb();
    const r1 = await ejecutarQuiebres({
      db, raiz: null, ...stubs([cand(20)]), mode: 'it3',
    });
    const r2 = await ejecutarQuiebres({
      db, raiz: null, ...stubs([cand(21)]), mode: 'it3',
    });
    expect(r1.skipped).toBe(false);
    expect(r2.skipped).toBe(false);
  });

  it('mode is part of the hash — a full run is not skipped by a demo run', async () => {
    const db = await openDb();
    const cands = [cand(30)];
    const demo = await ejecutarQuiebres({
      db, raiz: null, ...stubs(cands), mode: 'demo-it4',
    });
    const full = await ejecutarQuiebres({
      db, raiz: null, ...stubs(cands), mode: 'full-it4',
    });
    expect(demo.skipped).toBe(false);
    expect(full.skipped).toBe(false);
  });

  it('limit narrates only the N highest-severity candidates', async () => {
    const db = await openDb();
    const recibidos = [];
    const narrar = async ({ candidatos: cs }) => {
      recibidos.push(...cs.map((c) => c.severidad));
      return {
        recomendaciones: cs.map((c) => recomendacionTemplate(c)),
        metricas: { llm_llamadas: cs.length, tokens_in: 0, tokens_out: 0, llm: true },
      };
    };
    const r = await ejecutarQuiebres({
      db, raiz: null, leer: async () => estadoFake,
      detectar: () => ({
        candidatos: [cand(40, 'verde'), cand(41, 'critico'), cand(42, 'amarillo'), cand(43, 'rojo')],
      }),
      retrieve: async () => ({}),
      narrar,
      persistir: persistirRecomendaciones,
      limit: 2,
      mode: 'it5',
    });
    expect(recibidos).toEqual(['critico', 'rojo']);
    expect(r.generadas).toBe(2);
  });

  it('a node failure → corrida error with the cause in metadata', async () => {
    const db = await openDb();
    await expect(
      ejecutarQuiebres({
        db, raiz: null,
        leer: async () => {
          throw new Error('mercadoraiz-db unreachable');
        },
        detectar: stubs([]).detectar,
        retrieve: async () => ({}),
        narrar: stubs([]).narrar,
        persistir: persistirRecomendaciones,
        mode: 'it6',
      }),
    ).rejects.toThrow('unreachable');
    const rows = await db.all(
      "SELECT * FROM corridas WHERE estado = 'error' ORDER BY id DESC LIMIT 1",
    );
    expect(rows[0].metadata.error).toContain('unreachable');
    expect(rows[0].fin).toBeTruthy();
  });
});

describe('candidateHash', () => {
  it('is order-independent and mode-sensitive', () => {
    const a = [cand(1), cand(2)];
    const b = [cand(2), cand(1)];
    expect(candidateHash(a, 'full')).toBe(candidateHash(b, 'full'));
    expect(candidateHash(a, 'full')).not.toBe(candidateHash(a, 'demo'));
    expect(candidateHash(a, 'full')).not.toBe(
      candidateHash([{ ...cand(1), severidad: 'critico' }], 'full'),
    );
  });
});
