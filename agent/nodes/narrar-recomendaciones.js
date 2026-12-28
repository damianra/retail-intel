// Graph node `narrar-recomendaciones` (SPEC-05) — per candidate:
//   · verde → template narrative only, never an LLM call (triage);
//   · ≥amarillo → promptNarrativa (evidence + cited chunks) →
//     contract JSON via tryGenerate → zod-validated; invalid output
//     retries once; Ollama down or second failure → template
//     narrative, llm:false.
// Structural fields (tipo/entidad/severidad/evidencia) always come
// from detectar-patrones — the model only produces titulo, accion,
// impacto_estimado, confianza, narrativa_md.
import { narrativaSchema } from '../contrato.js';
import { parseJsonResponse } from '../lib/llm-json.js';
import { promptNarrativa } from '../prompts/narrar.js';
import { tryGenerate } from '../../server/integrations/ollama.js';
import { SEV_RANK } from './detectar-patrones.js';

const TITULO_POR_TIPO = {
  quiebre_recurrente: 'recurring stockout pattern',
  riesgo_quiebre: 'stockout risk',
  quiebre_sistemico: 'systemic stockout',
  precio_riesgo: 'pricing risk vs market',
};

const ACCION_POR_TIPO = {
  quiebre_recurrente:
    'Raise stock_minimo and safety stock per the reorder formula; review weekly.',
  riesgo_quiebre:
    'Bring replenishment forward — coverage is inside the supplier lead time.',
  quiebre_sistemico:
    'Escalate with the supplier/category: verify agreed lead times and open orders.',
  precio_riesgo:
    'Review the price position vs the market range before the next buy.',
};

const metrica = (c, name) =>
  c.evidencia.find((e) => e.metrica === name)?.valor;

// Deterministic narrative — verde rows and the Ollama-down fallback.
export function narrativaTemplate(c) {
  const ev = c.evidencia
    .slice(0, 6)
    .map((e) => `- **${e.metrica}**: ${e.valor}`)
    .join('\n');
  const margen = metrica(c, 'margen_perdido') ?? metrica(c, 'margen_perdido_total');
  return [
    `### ${c.entidad_nombre} — ${TITULO_POR_TIPO[c.tipo] ?? c.tipo}`,
    `**Severidad:** ${c.severidad}`,
    '',
    '**Evidencia:**',
    ev || '- (sin métricas)',
    '',
    `**Acción sugerida:** ${ACCION_POR_TIPO[c.tipo] ?? 'Revisar el caso.'}`,
    margen != null ? `**Impacto estimado:** ~$${margen} de margen en riesgo.` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function recomendacionTemplate(c) {
  const margen = metrica(c, 'margen_perdido') ?? metrica(c, 'margen_perdido_total');
  // Data-backed confidence: full evidence → 0.7, thin evidence → 0.5.
  const confianza = c.evidencia.length >= 6 ? 0.7 : 0.5;
  return {
    tipo: c.tipo,
    entidad_tipo: c.entidad_tipo,
    entidad_id: c.entidad_id,
    severidad: c.severidad,
    titulo: `${c.entidad_nombre} — ${TITULO_POR_TIPO[c.tipo] ?? c.tipo}`,
    evidencia: c.evidencia,
    accion: ACCION_POR_TIPO[c.tipo] ?? 'Revisar el caso.',
    impacto_estimado:
      margen != null ? `~$${margen} de margen en riesgo` : 'Sin cuantificar',
    confianza,
    reglas_aplicadas: [
      `framework-quiebres#traffic-light`,
      ...(c.citas ?? []),
    ],
    narrativa_md: narrativaTemplate(c),
  };
}

export async function narrarRecomendaciones({
  candidatos,
  generate = tryGenerate,
  model = null,
  reintentos = 1,
} = {}) {
  const recomendaciones = [];
  const metricas = {
    llm_llamadas: 0,
    tokens_in: 0,
    tokens_out: 0,
    // SPEC-10: llm_evitadas = calls the triage deliberately skipped
    // (verde rows + every ≥amarillo skipped once Ollama was down),
    // json_ok/json_fallidos for the valid-JSON rate metric.
    llm_evitadas: 0,
    json_ok: 0,
    json_fallidos: 0,
  };
  let anyLlm = false;
  let ollamaDown = false;

  for (const c of candidatos) {
    if (ollamaDown || SEV_RANK[c.severidad] < SEV_RANK.amarillo) {
      // triage: informational rows never burn an LLM call
      metricas.llm_evitadas++;
      recomendaciones.push({ ...recomendacionTemplate(c), llm: false });
      continue;
    }
    let rec = null;
    for (let intento = 0; intento <= reintentos && !rec; intento++) {
      const r = await generate(model, promptNarrativa(c, c.contexto ?? ''), {
        format: 'json',
        options: { temperature: 0.2, num_predict: 400, think: false },
      });
      if (!r.llm) {
        // Ollama down — template for this and every remaining
        // candidate; burning one failed call each wastes a run.
        ollamaDown = true;
        break;
      }
      metricas.llm_llamadas++;
      metricas.tokens_in += r.tokensIn ?? 0;
      metricas.tokens_out += r.tokensOut ?? 0;
      anyLlm = true;
      try {
        const narrativa = parseJsonResponse(r.text, narrativaSchema);
        metricas.json_ok++;
        rec = {
          tipo: c.tipo,
          entidad_tipo: c.entidad_tipo,
          entidad_id: c.entidad_id,
          severidad: c.severidad,
          evidencia: c.evidencia,
          reglas_aplicadas: [
            'framework-quiebres#traffic-light',
            ...(c.citas ?? []),
          ],
          ...narrativa,
          llm: true,
        };
      } catch {
        metricas.json_fallidos++;
        // invalid JSON → the loop's retry applies
      }
    }
    recomendaciones.push(rec ?? { ...recomendacionTemplate(c), llm: false });
  }

  return { recomendaciones, metricas: { ...metricas, llm: anyLlm } };
}
