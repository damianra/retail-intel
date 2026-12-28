// SPEC-10.1: `npm run eval` — runs detectar-patrones + narrar over the
// golden dataset (synthetic per-case `estado`) and reports per-field
// accuracy. bridge-guard eval pattern: accuracy gate via EVAL_GATE,
// non-deterministic when the real LLM narrates → NOT a CI gate.
//
// Golden case schema (one JSON object per line):
//   { id, nota, hoy, dias, productos: [compact spec…],
//     esperado: { tipo|null, severidad?, entidad_tipo, entidad_id,
//                 accion_contiene?: string[], confianza?: [min,max] } }
// Compact product spec: serie_stock/ventas are per-day arrays
// (window order, oldest→newest) expanded here into the movs /
// ventasDiarias record shape detectar-patrones consumes.
//
// Flags: --template forces template narratives (deterministic,
// no Ollama needed). EVAL_GATE (default 0.75) gates exit code.
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { detectarPatrones } from '../nodes/detectar-patrones.js';
import {
  narrarRecomendaciones,
  recomendacionTemplate,
} from '../nodes/narrar-recomendaciones.js';
import { fechasVentana } from '../lib/stock-serie.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEMPLATE_ONLY = process.argv.includes('--template');
const GATE = Number(process.env.EVAL_GATE ?? 0.75);
if (!Number.isFinite(GATE)) {
  console.error(`invalid EVAL_GATE: ${process.env.EVAL_GATE}`);
  process.exit(2);
}

// Expand a compact spec into the leer-quiebres record shape.
function toRecord(p, fechas) {
  const movs = [];
  let prev = null;
  p.serie_stock.forEach((pos, i) => {
    if (prev === null || pos !== prev) {
      movs.push({
        f: fechas[i],
        cantidad_anterior: prev ?? pos,
        cantidad_nueva: pos,
      });
    }
    prev = pos;
  });
  return {
    ...p,
    ventasDiarias: p.ventas.map((unidades, i) => ({
      fecha: fechas[i],
      unidades,
    })),
    movs,
    alertas: [],
    preciosHistorial: [],
  };
}

const lines = readFileSync(join(__dirname, 'golden.jsonl'), 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

const fields = { tipo: [0, 0], severidad: [0, 0], accion: [0, 0], confianza: [0, 0] };
let llmFallbacks = 0;
let jsonOk = 0;

console.log(
  `eval: ${lines.length} golden cases — narrative: ${TEMPLATE_ONLY ? 'template' : 'real Ollama'} — gate ${(GATE * 100).toFixed(0)}%\n`,
);

for (const c of lines) {
  const fechas = fechasVentana(c.hoy, c.dias);
  const estado = {
    hoy: c.hoy,
    dias: c.dias,
    productos: c.productos.map((p) => toRecord(p, fechas)),
  };
  const { candidatos } = detectarPatrones(estado);
  const e = c.esperado;
  const cand = candidatos.find(
    (k) =>
      k.entidad_tipo === e.entidad_tipo &&
      k.entidad_id === e.entidad_id &&
      (e.tipo == null || k.tipo === e.tipo),
  );

  const row = { id: c.id, found: cand?.tipo ?? '—', sev: cand?.severidad ?? '—' };
  let rec = null;

  if (e.tipo == null) {
    // negative case: no candidate expected for this entity
    fields.tipo[1]++;
    if (!cand) fields.tipo[0]++;
  } else {
    fields.tipo[1]++;
    if (cand) fields.tipo[0]++;
    fields.severidad[1]++;
    if (cand?.severidad === e.severidad) fields.severidad[0]++;

    if (cand) {
      if (TEMPLATE_ONLY) {
        rec = { ...recomendacionTemplate(cand), llm: false };
      } else {
        const r = await narrarRecomendaciones({ candidatos: [cand] });
        rec = r.recomendaciones[0];
        jsonOk += r.metricas.json_ok;
        if (!rec.llm) llmFallbacks++;
      }
      if (e.accion_contiene) {
        fields.accion[1]++;
        const accion = (rec.accion ?? '').toLowerCase();
        if (e.accion_contiene.some((k) => accion.includes(k))) fields.accion[0]++;
      }
      if (e.confianza && rec.confianza != null) {
        fields.confianza[1]++;
        if (rec.confianza >= e.confianza[0] && rec.confianza <= e.confianza[1])
          fields.confianza[0]++;
      }
      row.accion = (rec.accion ?? '').slice(0, 46);
      row.conf = rec.confianza;
    }
  }
  console.log(
    `${c.id}  exp=${e.tipo ?? 'ninguno'}/${e.severidad ?? '—'}  got=${row.found}/${row.sev}` +
      (rec ? `  conf=${row.conf}  accion="${row.accion}"${rec.llm ? '' : '  [template]'}` : ''),
  );
}

const acc = (f) => (f[1] ? (f[0] / f[1]) : null);
console.log('\nPer-field accuracy:');
let sum = 0,
  n = 0;
for (const [k, f] of Object.entries(fields)) {
  const a = acc(f);
  if (a != null) {
    sum += a;
    n++;
  }
  console.log(
    `  ${k.padEnd(10)} ${a == null ? 'n/a' : (a * 100).toFixed(0) + '%'}  (${f[0]}/${f[1]})`,
  );
}
const overall = n ? sum / n : 0;
console.log(
  `\nOverall: ${(overall * 100).toFixed(1)}%  —  llm_fallbacks=${llmFallbacks}  json_ok=${jsonOk}`,
);
if (overall < GATE) {
  console.log(`FAIL — below gate ${(GATE * 100).toFixed(0)}%`);
  process.exit(1);
}
console.log('PASS');
