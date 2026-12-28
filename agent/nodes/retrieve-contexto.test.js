// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, openDb } from '../../server/db.js';
import { reindexDocs } from '../../server/rag.js';
import { retrieveContexto } from './retrieve-contexto.js';

await openDb({ searchPath: 't_ctx' });
afterAll(() => closeDb(true));

const DIMS = 768;
const KEYWORDS = ['stockout', 'promo', 'price', 'safety'];
const stubEmbed = async (model, textos) =>
  textos.map((t) => {
    const v = new Array(DIMS).fill(0);
    for (const [i, kw] of KEYWORDS.entries()) {
      if (t.toLowerCase().includes(kw)) v[i] = 1;
    }
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  });

const cand = (over = {}) => ({
  tipo: 'quiebre_recurrente',
  entidad_tipo: 'producto',
  entidad_id: 5,
  entidad_nombre: 'Leche Entera 1L (MR00042)',
  severidad: 'rojo',
  evidencia: [{ metrica: 'tasa_oos', valor: 0.2 }],
  ...over,
});

describe('retrieve-contexto (SPEC-05)', () => {
  it('attaches cited context to >=amarillo candidates, skips verde', async () => {
    const db = await openDb();
    await reindexDocs(db, { embed: stubEmbed });

    let embedCalls = 0;
    const counting = async (m, t) => {
      embedCalls++;
      return stubEmbed(m, t);
    };
    const candidatos = [
      cand(),
      cand({ entidad_id: 6, severidad: 'amarillo', tipo: 'precio_riesgo' }),
      cand({ entidad_id: 7, severidad: 'verde' }),
    ];
    const r = await retrieveContexto(db, {
      candidatos,
      k: 3,
      embed: counting,
    });
    expect(r).toMatchObject({ contextos: 2, saltados: 1 });
    expect(embedCalls).toBe(1); // all queries embedded in one batch
    const [a, b, verde] = candidatos;
    expect(a.contexto).toContain('[');
    expect(a.citas.length).toBeGreaterThan(0);
    expect(a.citas[0]).toMatch(/^\[.+ §\d+\]$/);
    expect(b.contexto).toBeTruthy();
    expect(verde.contexto).toBeUndefined();
  });

  it('Ollama down → no context attached, run degrades instead of dying', async () => {
    const db = await openDb();
    const deadEmbed = async () => {
      throw new Error('Ollama unreachable: connect ECONNREFUSED');
    };
    const candidatos = [cand(), cand({ entidad_id: 6, severidad: 'verde' })];
    const r = await retrieveContexto(db, { candidatos, embed: deadEmbed });
    expect(r.contextos).toBe(0);
    expect(r.saltados).toBe(2);
    expect(r.embed_error).toContain('Ollama unreachable');
    expect(candidatos.every((c) => c.contexto === undefined)).toBe(true);
  });
});
