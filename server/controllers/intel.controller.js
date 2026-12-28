import { openDb, openRadarDb, openRaizDb } from '../db.js';
import * as gateway from '../lib/gateway.js';
import * as intel from '../models/intel.model.js';
import * as precios from '../models/precios.model.js';
import * as tendencias from '../models/tendencias.model.js';

const bad = (res, msg) => res.status(400).json({ error: msg });

// Bounded int param: undefined → default; invalid → error string.
const intParam = (v, def, min, max) => {
  if (v == null) return def;
  // decimal digits only — Number() silently accepts '0x10', '1e3', ' '
  if (!/^\d+$/.test(v)) return { error: `expects an integer in [${min}, ${max}]` };
  const n = Number(v);
  if (n < min || n > max) {
    return { error: `expects an integer in [${min}, ${max}]` };
  }
  return n;
};

export async function resumen(req, res) {
  const dias = intParam(req.query.dias, 30, 7, 90);
  if (dias.error) return bad(res, `dias ${dias.error}`);
  res.json(await intel.resumenQuiebres(await openRaizDb(), await openDb(), { dias }));
}

export async function heatmap(req, res) {
  res.json(await intel.heatmapQuiebres(await openRaizDb()));
}

export async function top(req, res) {
  const dias = intParam(req.query.dias, 30, 7, 90);
  const limit = intParam(req.query.limit, 20, 1, 200);
  if (dias.error) return bad(res, `dias ${dias.error}`);
  if (limit.error) return bad(res, `limit ${limit.error}`);
  res.json(await intel.topQuiebres(await openRaizDb(), { dias, limit }));
}

export async function proveedores(req, res) {
  const dias = intParam(req.query.dias, 30, 7, 90);
  if (dias.error) return bad(res, `dias ${dias.error}`);
  res.json(await intel.proveedoresQuiebres(await openRaizDb(), { dias }));
}

export async function correlacionPrecio(req, res) {
  const dias = intParam(req.query.dias, 90, 7, 90);
  if (dias.error) return bad(res, `dias ${dias.error}`);
  res.json(await intel.correlacionPrecioQuiebres(await openRaizDb(), { dias }));
}

export async function resumenPrecios(req, res) {
  const dias = intParam(req.query.dias, 90, 7, 90);
  if (dias.error) return bad(res, `dias ${dias.error}`);
  res.json(
    await precios.resumenPrecios(await openRaizDb(), await openRadarDb(), {
      dias,
    }),
  );
}

const ZONAS = new Set(['BAJO_MIN', 'EN_RANGO', 'SOBRE_MAX', 'SIN_DATOS']);

export async function tablaPrecios(req, res) {
  const dias = intParam(req.query.dias, 90, 7, 90);
  const limit = intParam(req.query.limit, 50, 1, 200);
  const offset = intParam(req.query.offset, 0, 0, 2 ** 31 - 1);
  for (const v of [dias, limit, offset]) {
    if (v.error) return bad(res, `param ${v.error}`);
  }
  const zona = req.query.zona ?? null;
  if (zona != null && !ZONAS.has(zona)) {
    return bad(res, `zona expects one of ${[...ZONAS].join(', ')}`);
  }
  res.json(
    await precios.tablaPrecios(await openRaizDb(), await openRadarDb(), {
      dias,
      zona,
      limit,
      offset,
    }),
  );
}

export async function cadenasPrecios(req, res) {
  const dias = intParam(req.query.dias, 90, 7, 90);
  if (dias.error) return bad(res, `dias ${dias.error}`);
  res.json(
    await precios.cadenasPrecios(await openRaizDb(), await openRadarDb(), {
      dias,
    }),
  );
}

const TIPOS_ALERTA = new Set([
  'QUIEBRE',
  'RIESGO_LEAD',
  'PRECIO_FUERA_MERCADO',
  'PRESION_COMPETITIVA',
  'DEAD_STOCK',
  'VENCIMIENTO',
]);
const SEV_ALERTA = new Set(['BAJA', 'MEDIA', 'ALTA']);

export async function tendenciasPrecios(req, res) {
  const dias = intParam(req.query.dias, 30, 7, 90);
  if (dias.error) return bad(res, `dias ${dias.error}`);
  res.json(
    await tendencias.tendenciasPrecios(
      await openRaizDb(),
      await openRadarDb(),
      { dias },
    ),
  );
}

export async function alertas(req, res) {
  const limit = intParam(req.query.limit, 100, 1, 500);
  if (limit.error) return bad(res, `limit ${limit.error}`);
  const tipo = req.query.tipo ?? null;
  const severidad = req.query.severidad ?? null;
  if (tipo != null && !TIPOS_ALERTA.has(tipo)) {
    return bad(res, `tipo expects one of ${[...TIPOS_ALERTA].join(', ')}`);
  }
  if (severidad != null && !SEV_ALERTA.has(severidad)) {
    return bad(res, `severidad expects one of ${[...SEV_ALERTA].join(', ')}`);
  }
  const raiz = await openRaizDb();
  const [items, tipos] = await Promise.all([
    tendencias.listAlertas(raiz, { tipo, severidad, limit }),
    tendencias.tiposAlertas(raiz),
  ]);
  res.json({ items, tipos });
}

export async function ejecutivo(req, res) {
  res.json(
    await tendencias.resumenEjecutivo(
      await openDb(),
      await openRaizDb(),
      await openRadarDb(),
    ),
  );
}

const CONSULTA_MAX = 4000;

// Free-text external query → bridge-guard semáforo pipeline (task 24).
export async function consulta(req, res) {
  const prompt = req.body?.prompt;
  if (typeof prompt !== 'string' || !prompt.trim()) {
    return bad(res, 'prompt must be a non-empty string');
  }
  if (prompt.length > CONSULTA_MAX) {
    return bad(res, `prompt exceeds ${CONSULTA_MAX} chars`);
  }
  if (!gateway.gatewayConfigured()) {
    return res
      .status(503)
      .json({ error: 'external gateway not configured (BRIDGE_GUARD_URL)' });
  }
  const lang = req.body?.lang === 'en' ? 'en' : 'es';
  try {
    const r = await gateway.analizar(prompt.trim(), { lang });
    res.json({
      response: r.response,
      ruta: r.ruta ?? null,
      classification: r.classification ?? null,
      motivo: r.motivoClasificacion ?? '',
      offline: !!r.offlineMode,
    });
  } catch (e) {
    res.status(e.status ?? 502).json({ error: `gateway: ${e.message}` });
  }
}
