// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import {
  closeDb,
  closeRadarDb,
  closeRaizDb,
  openDb,
  openRaizDb,
} from './db.js';
import {
  correlacionPrecioQuiebres,
  heatmapQuiebres,
  proveedoresQuiebres,
  resumenQuiebres,
  topQuiebres,
} from './models/intel.model.js';

// The singleton in openDb({searchPath:'t_api'}) is what createApp's
// internal openDb returns — endpoint reads land in this schema.
await openDb({ searchPath: 't_api' });
afterAll(async () => {
  await closeRadarDb();
  await closeRaizDb();
  await closeDb(true);
});

const withServer = async (fn) => {
  const app = await createApp();
  const server = app.listen(0);
  try {
    await fn(server.address().port);
  } finally {
    server.close();
  }
};

// Endpoints require a Bearer token (SPEC-11) — one login serves the
// whole file since the JWT is self-contained.
let TOKEN;
const TEST_ADMIN = {
  email: 'admin@mercadorai.com',
  password: 'demo-admin-2026', // mercado-raiz seed password
};

const get = async (port, path, token = TOKEN) => {
  const res = await fetch(`http://localhost:${port}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return { status: res.status, body: await res.json() };
};

const post = async (port, path, body, token = TOKEN) => {
  const res = await fetch(`http://localhost:${port}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

const login = async (port) => {
  const res = await fetch(`http://localhost:${port}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(TEST_ADMIN),
  });
  const body = await res.json();
  return body.access_token;
};

const seedCorrida = async (db, estado = 'ok') => {
  const { rows } = await db.run(
    "INSERT INTO corridas (agente, estado, items_analizados, recomendaciones_generadas, llm_llamadas, tokens_in, tokens_out, ms_total, fin, metadata) VALUES ('analista-quiebres', ?, 1471, 2, 3, 100, 200, 9000, now(), ?::jsonb) RETURNING id",
    [estado, JSON.stringify({ llm: true })],
  );
  return rows[0].id;
};

const seedRec = async (db, corridaId, over = {}) => {
  const { rows } = await db.run(
    `INSERT INTO recomendaciones
       (corrida_id, tipo, entidad_tipo, entidad_id, severidad, titulo,
        evidencia, accion, impacto_estimado, confianza, reglas_aplicadas, narrativa_md)
     VALUES (?, 'riesgo_quiebre', 'producto', ?, ?, ?, '[{"metrica":"tasa_oos","valor":0.2}]'::jsonb,
             'acc', 'imp', 0.8, '[]'::jsonb, '### md') RETURNING id`,
    [
      corridaId,
      over.entidad_id ?? 1,
      over.severidad ?? 'rojo',
      over.titulo ?? 'rec',
    ],
  );
  return rows[0].id;
};

describe('GET /api/intel/quiebres/* (live over mercadoraiz-db)', () => {
  it('401 without a token; 200+KPIs with one', async () => {
    const db = await openDb();
    const corridaId = await seedCorrida(db);
    await seedRec(db, corridaId, { entidad_id: 1, severidad: 'rojo' });
    await seedRec(db, corridaId, { entidad_id: 2, severidad: 'critico' });
    await withServer(async (port) => {
      expect((await get(port, '/api/intel/quiebres/resumen', null)).status).toBe(401);
      TOKEN ??= await login(port);
      // dias=90 so the window reaches the fixture's Aug–Nov 2026 data
      const { status, body } = await get(port, '/api/intel/quiebres/resumen?dias=90');
      expect(status).toBe(200);
      expect(body.dias).toBe(90);
      expect(body.productos).toBeGreaterThan(1000);
      expect(body.tasa_oos_media).toBeGreaterThanOrEqual(0);
      expect(body.corrida.id).toBe(corridaId);
      expect(body.por_severidad).toMatchObject({ rojo: 1, critico: 1 });
      expect(body.cobertura_media_dias).toBeGreaterThan(0);
      expect(body.productos_sin_stock).toBeGreaterThanOrEqual(0);
      expect(body.ventas_riesgo_diarias).toBeGreaterThanOrEqual(0);
    });
  });

  it('heatmap → categoria × ISO-week rows of OOS rate', async () => {
    await withServer(async (port) => {
      const { status, body } = await get(port, '/api/intel/quiebres/heatmap');
      expect(status).toBe(200);
      expect(body.semanas.length).toBeGreaterThanOrEqual(10);
      expect(body.celdas.length).toBeGreaterThan(0);
      const c = body.celdas[0];
      expect(c).toMatchObject({ categoria: expect.any(String), semana: expect.any(String) });
      expect(c.tasa_oos).toBeGreaterThanOrEqual(0);
      expect(c.tasa_oos).toBeLessThanOrEqual(1);
      expect(c.productos).toBeGreaterThan(0);
    });
  });

  it('top → ordered by tasa_oos desc, respects limit, has evidence', async () => {
    await withServer(async (port) => {
      const { status, body } = await get(port, '/api/intel/quiebres/top?dias=30&limit=5');
      expect(status).toBe(200);
      expect(body.length).toBeLessThanOrEqual(5);
      expect(body.length).toBeGreaterThan(0);
      for (let i = 1; i < body.length; i++) {
        expect(body[i - 1].tasa_oos).toBeGreaterThanOrEqual(body[i].tasa_oos);
      }
      expect(body[0]).toMatchObject({
        producto_id: expect.any(Number),
        nombre: expect.any(String),
        tasa_oos: expect.any(Number),
        dias_oos: expect.any(Number),
        episodios: expect.any(Number),
      });
      // sparkline series + canonical severity for the dashboard —
      // real data has quiebre candidates, so at least one row must
      // carry a classified severity (regression: dead entidad lookup)
      expect(Array.isArray(body[0].serie)).toBe(true);
      const sevs = body.map((r) => r.severidad);
      for (const s of sevs) {
        expect([null, 'verde', 'amarillo', 'rojo', 'critico']).toContain(s);
      }
      expect(sevs.some((s) => s != null)).toBe(true);
    });
  });

  it('proveedores → OOS + lead/confiabilidad per supplier', async () => {
    await withServer(async (port) => {
      const { status, body } = await get(port, '/api/intel/quiebres/proveedores');
      expect(status).toBe(200);
      expect(body.length).toBeGreaterThan(0);
      const p = body.find((x) => x.productos > 0);
      expect(p).toMatchObject({ proveedor_id: expect.any(Number), nombre: expect.any(String) });
      expect(p.tasa_oos_media).toBeGreaterThanOrEqual(0);
    });
  });

  it('correlacion-precio → {producto, Δprecio%, Δoos} points', async () => {
    await withServer(async (port) => {
      const { status, body } = await get(port, '/api/intel/quiebres/correlacion-precio');
      expect(status).toBe(200);
      expect(body.puntos.length).toBeGreaterThan(0);
      expect(body.puntos[0]).toMatchObject({
        producto_id: expect.any(Number),
        delta_precio_pct: expect.any(Number),
        delta_oos: expect.any(Number),
      });
    });
  });

  it('invalid params → 400', async () => {
    await withServer(async (port) => {
      expect((await get(port, '/api/intel/quiebres/top?dias=abc')).status).toBe(400);
      expect((await get(port, '/api/intel/quiebres/top?limit=0')).status).toBe(400);
      expect((await get(port, '/api/intel/quiebres/resumen?dias=400')).status).toBe(400);
    });
  });
});

describe('GET /api/intel/precios/* (pricing profile, live over mercadoraiz-db)', () => {
  it('401 without a token; resumen aggregates the zone distribution', async () => {
    await withServer(async (port) => {
      expect((await get(port, '/api/intel/precios/resumen', null)).status).toBe(401);
      TOKEN ??= await login(port);
      const { status, body } = await get(port, '/api/intel/precios/resumen?dias=90');
      expect(status).toBe(200);
      expect(body.productos).toBeGreaterThan(1000);
      const zonas = body.zonas;
      expect(zonas.BAJO_MIN + zonas.EN_RANGO + zonas.SOBRE_MAX + zonas.SIN_DATOS).toBe(
        body.productos,
      );
      expect(body.indice_medio).toBeGreaterThan(0);
      expect(body.productos_con_promo_competencia).toBeGreaterThanOrEqual(0);
      expect(body.oportunidad_margen_dia).toBeGreaterThanOrEqual(0);
    });
  });

  it('tabla → rows sorted by index desc with per-chain detail', async () => {
    await withServer(async (port) => {
      const { status, body } = await get(
        port,
        '/api/intel/precios/tabla?dias=90&limit=10',
      );
      expect(status).toBe(200);
      expect(body.total).toBeGreaterThan(1000);
      expect(body.rows.length).toBeLessThanOrEqual(10);
      for (let i = 1; i < body.rows.length; i++) {
        expect(body.rows[i - 1].indice).toBeGreaterThanOrEqual(body.rows[i].indice);
      }
      const r = body.rows[0];
      expect(r).toMatchObject({
        id: expect.any(Number),
        sku: expect.any(String),
        indice: expect.any(Number),
      });
      expect(['BAJO_MIN', 'EN_RANGO', 'SOBRE_MAX', 'SIN_DATOS']).toContain(r.zona);
      expect(r.cadenas.length).toBeGreaterThan(0);
      expect(r.cadenas[0]).toMatchObject({
        cadena: expect.any(String),
        en_promo: expect.any(Boolean),
      });
    });
  });

  it('tabla zona filter + invalid params → 400', async () => {
    await withServer(async (port) => {
      const { status, body } = await get(
        port,
        '/api/intel/precios/tabla?zona=BAJO_MIN&limit=200',
      );
      expect(status).toBe(200);
      for (const r of body.rows) expect(r.zona).toBe('BAJO_MIN');
      // precio <= min → BAJO_MIN, so index tops out at exactly 100
      expect(body.rows.every((r) => r.indice <= 100)).toBe(true);

      expect((await get(port, '/api/intel/precios/tabla?zona=NOPE')).status).toBe(400);
      expect((await get(port, '/api/intel/precios/tabla?dias=x')).status).toBe(400);
      expect((await get(port, '/api/intel/precios/tabla?offset=-1')).status).toBe(400);
    });
  });

  it('cadenas → per-chain coverage, cheapest-wins and promo pressure', async () => {
    await withServer(async (port) => {
      const { status, body } = await get(port, '/api/intel/precios/cadenas');
      expect(status).toBe(200);
      expect(body.cadenas.length).toBeGreaterThanOrEqual(3);
      for (const c of body.cadenas) {
        expect(c).toMatchObject({
          cadena: expect.any(String),
          productos: expect.any(Number),
          mas_barata: expect.any(Number),
          en_promo: expect.any(Number),
          promos_agresivas: expect.any(Number),
        });
        expect(c.mas_barata).toBeLessThanOrEqual(c.productos);
      }
    });
  });
});

describe('GET /api/intel/trends|alertas|ejecutivo (task 23)', () => {
  it('trends/precios → daily promo series per chain (radar) or unset', async () => {
    await withServer(async (port) => {
      expect(
        (await get(port, '/api/intel/trends/precios', null)).status,
      ).toBe(401);
      const { status, body } = await get(
        port,
        '/api/intel/trends/precios?dias=30',
      );
      expect(status).toBe(200);
      expect(body.dias).toBe(30);
      expect(['radar-pg', 'unset']).toContain(body.fuente);
      if (body.fuente === 'radar-pg') {
        expect(body.series.length).toBeGreaterThanOrEqual(4);
        for (const s of body.series) {
          expect(s.cadena).toBeTruthy();
          const p = s.puntos[0];
          expect(p).toMatchObject({
            day: expect.any(String),
            items: expect.any(Number),
            en_promo: expect.any(Number),
            pct_en_promo: expect.any(Number),
            descuento_medio: expect.any(Number),
          });
          expect(p.pct_en_promo).toBeGreaterThanOrEqual(0);
          expect(p.pct_en_promo).toBeLessThanOrEqual(1);
        }
      }
      expect(
        (await get(port, '/api/intel/trends/precios?dias=x')).status,
      ).toBe(400);
    });
  });

  it('alertas → typed feed with product join, filters validated', async () => {
    await withServer(async (port) => {
      const { status, body } = await get(port, '/api/intel/alertas?limit=20');
      expect(status).toBe(200);
      expect(body.items.length).toBeLessThanOrEqual(20);
      expect(body.tipos.length).toBeGreaterThan(0);
      const a = body.items[0];
      expect(a).toMatchObject({
        id: expect.any(Number),
        tipo: expect.any(String),
        severidad: expect.any(String),
        fecha: expect.any(String),
      });
      // items sorted newest first
      expect(body.items[0].fecha >= body.items.at(-1).fecha).toBe(true);

      const q = await get(port, '/api/intel/alertas?tipo=QUIEBRE');
      expect(q.status).toBe(200);
      for (const x of q.body.items) expect(x.tipo).toBe('QUIEBRE');

      expect((await get(port, '/api/intel/alertas?tipo=NOPE')).status).toBe(400);
      expect(
        (await get(port, '/api/intel/alertas?severidad=NOPE')).status,
      ).toBe(400);
      expect((await get(port, '/api/intel/alertas?limit=0')).status).toBe(400);
    });
  });

  it('consulta → validates prompt, 503 when gateway not configured', async () => {
    await withServer(async (port) => {
      // gateway env unset in test → prompt validation first, then 503
      expect(
        (
          await post(port, '/api/intel/consulta', { prompt: '  ' })
        ).status,
      ).toBe(400);
      expect((await post(port, '/api/intel/consulta', {})).status).toBe(400);
      expect(
        (
          await post(port, '/api/intel/consulta', {
            prompt: 'x'.repeat(4001),
          })
        ).status,
      ).toBe(400);
      if (!process.env.BRIDGE_GUARD_URL) {
        const { status, body } = await post(port, '/api/intel/consulta', {
          prompt: 'what is the market trend?',
        });
        expect(status).toBe(503);
        expect(body.error).toMatch(/gateway not configured/);
      }
    });
  });

  it('ejecutivo → latest ok corrida per agent + acceptance + alerts', async () => {
    await withServer(async (port) => {
      const { status, body } = await get(port, '/api/intel/ejecutivo');
      expect(status).toBe(200);
      expect(body.corridas.length).toBeGreaterThanOrEqual(1);
      const agentes = body.corridas.map((c) => c.agente);
      expect(new Set(agentes).size).toBe(agentes.length); // DISTINCT ON
      for (const c of body.corridas) {
        expect(c).toMatchObject({
          id: expect.any(Number),
          items_analizados: expect.any(Number),
          recomendaciones_generadas: expect.any(Number),
        });
      }
      expect(body.alertas).toMatchObject({
        total: expect.any(Number),
        sin_leer: expect.any(Number),
      });
      expect(['up', 'unset']).toContain(body.radar);
      if (body.aceptacion.tasa != null) {
        expect(body.aceptacion.tasa).toBeGreaterThanOrEqual(0);
        expect(body.aceptacion.tasa).toBeLessThanOrEqual(1);
      }
    });
  });
});

describe('GET /api/recomendaciones + /api/corridas (persisted)', () => {
  it('defaults to the latest ok corrida, filters, validates', async () => {
    const db = await openDb();
    const c1 = await seedCorrida(db);
    await seedRec(db, c1, { entidad_id: 10, severidad: 'amarillo' });
    const c2 = await seedCorrida(db);
    await seedRec(db, c2, { entidad_id: 11, severidad: 'rojo' });
    await seedRec(db, c2, { entidad_id: 12, severidad: 'critico' });
    await withServer(async (port) => {
      expect((await get(port, '/api/recomendaciones', null)).status).toBe(401);
      TOKEN ??= await login(port);
      const { status, body } = await get(port, '/api/recomendaciones');
      expect(status).toBe(200);
      expect(body.corrida_id).toBe(c2);
      expect(body.total).toBe(2);
      expect(body.items[0].severidad).toBe('critico'); // severity-sorted
      expect('llm' in body).toBe(true); // corrida llm flag for the no-LLM badge

      const sev = await get(port, '/api/recomendaciones?severidad=rojo');
      expect(sev.body.total).toBe(1);

      const hist = await get(port, `/api/recomendaciones?corrida_id=${c1}`);
      expect(hist.body.items).toHaveLength(1);

      expect((await get(port, '/api/recomendaciones?tipo=nope')).status).toBe(400);
      expect((await get(port, '/api/recomendaciones?severidad=x')).status).toBe(400);

      const desde = await get(port, '/api/recomendaciones?desde=2020-01-01');
      expect(desde.body.corrida_id).toBeNull();
      expect(desde.body.total).toBeGreaterThanOrEqual(4);

      // JS-parseable but PG-hostile dates must normalize, not 500
      const weird = await get(port, '/api/recomendaciones?desde=Dec%2025');
      expect(weird.status).toBe(200);
      expect((await get(port, '/api/recomendaciones?desde=not-a-date')).status).toBe(400);

      // NUMERIC confidence serializes as a number, not "0.80"
      expect(typeof body.items[0].confianza).toBe('number');

      // hex/scientific strings are not integers
      expect((await get(port, '/api/recomendaciones?limit=0x10')).status).toBe(400);
      expect((await get(port, '/api/corridas?limit=1e2')).status).toBe(400);
    });
  });

  it('POST feedback → upsert per (rec, user): 401/422/404, flip vote', async () => {
    const db = await openDb();
    const cid = await seedCorrida(db);
    const recId = await seedRec(db, cid, { entidad_id: 77 });
    await withServer(async (port) => {
      // unauthenticated → 401
      expect(
        (await post(port, `/api/recomendaciones/${recId}/feedback`, { util: true }, null))
          .status,
      ).toBe(401);
      TOKEN ??= await login(port);

      // zod validation → 422
      const bad = await post(port, `/api/recomendaciones/${recId}/feedback`, {
        util: 'yes',
      });
      expect(bad.status).toBe(422);
      expect(bad.body.issues.length).toBeGreaterThan(0);
      const missing = await post(port, `/api/recomendaciones/${recId}/feedback`, {});
      expect(missing.status).toBe(422);

      // unknown rec → 404; bad id → 400
      expect(
        (await post(port, '/api/recomendaciones/999999/feedback', { util: true }))
          .status,
      ).toBe(404);
      expect(
        (await post(port, '/api/recomendaciones/abc/feedback', { util: true }))
          .status,
      ).toBe(400);

      // first vote → upsert inserts
      const v1 = await post(port, `/api/recomendaciones/${recId}/feedback`, {
        util: true,
      });
      expect(v1.status).toBe(200);
      expect(v1.body.mi_voto).toBe(true);
      expect(v1.body.votos_utiles).toBe(1);
      expect(v1.body.votos_no_utiles).toBe(0);

      // flip + comment → upsert UPDATES the same row, never duplicates
      const v2 = await post(port, `/api/recomendaciones/${recId}/feedback`, {
        util: false,
        comentario: 'not applicable — seasonal item',
      });
      expect(v2.status).toBe(200);
      expect(v2.body.feedback.id).toBe(v1.body.feedback.id);
      expect(v2.body.mi_voto).toBe(false);
      expect(v2.body.feedback.comentario).toBe('not applicable — seasonal item');
      expect(v2.body.votos_utiles).toBe(0);
      expect(v2.body.votos_no_utiles).toBe(1);

      // re-vote without a comment keeps the stored one (COALESCE)
      const v3 = await post(port, `/api/recomendaciones/${recId}/feedback`, {
        util: true,
      });
      expect(v3.body.mi_voto).toBe(true);
      expect(v3.body.feedback.comentario).toBe('not applicable — seasonal item');

      // list reflects the vote + counts for this user
      const list = await get(port, '/api/recomendaciones');
      const item = list.body.items.find((i) => i.id === recId);
      expect(item.mi_voto).toBe(true);
      expect(item.votos_utiles).toBe(1);
    });
  });

  it('/api/corridas → newest first with metrics', async () => {
    const db = await openDb();
    const cid = await seedCorrida(db);
    await withServer(async (port) => {
      TOKEN ??= await login(port);
      const { status, body } = await get(port, '/api/corridas');
      expect(status).toBe(200);
      expect(body.items[0].id).toBe(cid);
      expect(body.items[0]).toMatchObject({
        agente: 'analista-quiebres',
        estado: 'ok',
        llm_llamadas: 3,
        tokens_in: 100,
      });
      expect(body.total).toBeGreaterThanOrEqual(1);
      expect((await get(port, '/api/corridas?limit=0')).status).toBe(400);
    });
  });

  it('/api/metrics → run aggregates + acceptance rate (SPEC-10)', async () => {
    const db = await openDb();
    const cid = await seedCorrida(db);
    const recId = await seedRec(db, cid, { entidad_id: 42 });
    await withServer(async (port) => {
      TOKEN ??= await login(port);
      expect((await get(port, '/api/metrics', null)).status).toBe(401);

      await post(port, `/api/recomendaciones/${recId}/feedback`, { util: true });

      const { status, body } = await get(port, '/api/metrics');
      expect(status).toBe(200);
      expect(body.corridas.total).toBeGreaterThanOrEqual(1);
      expect(body.ultima_corrida.id).toBe(cid);
      expect(body.aceptacion).toMatchObject({
        tasa: 1, // the only voted rec was marked util
        votos_utiles: expect.any(Number),
        votos: expect.any(Number),
      });
      // seeded corridas carry no json_* metadata → null rate
      expect(body.valid_json_rate).toBeNull();
    });
  });
});

describe('intel.model — direct checks', () => {
  it('resumen/topo/heatmap/proveedores/correlacion return coherent data', async () => {
    const db = await openDb();
    const raiz = await openRaizDb();
    const res = await resumenQuiebres(raiz, db, { dias: 90 });
    expect(res.productos_con_serie).toBeGreaterThan(0);
    expect(res.productos_con_quiebre).toBeGreaterThan(0);
    const top = await topQuiebres(raiz, { dias: 30, limit: 10 });
    expect(top[0].tasa_oos).toBeGreaterThan(0);
    const hm = await heatmapQuiebres(raiz);
    expect(hm.celdas.every((c) => c.tasa_oos >= 0 && c.tasa_oos <= 1)).toBe(true);
    const prov = await proveedoresQuiebres(raiz, { dias: 30 });
    expect(prov.length).toBeGreaterThan(0);
    const corr = await correlacionPrecioQuiebres(raiz, { dias: 90 });
    expect(corr.puntos.length).toBeGreaterThan(0);
  });
});
