// Graph node `retrieve-contexto` (SPEC-05) — per candidate with
// severity ≥ amarillo, one semantic query → top-k chunks of the doc
// classes the analysis needs (RAG filter by tipo, SPEC-04.3).
// `verde` candidates skip retrieval entirely — same triage rule the
// narrate node applies (no LLM for informational rows).
//
// Queries are embedded in ONE batch call, then each candidate gets
// its own top-k SQL window — 900 candidates cost 1 embed roundtrip.
import { retrieveContext } from '../../server/rag.js';
import { embed as ollamaEmbed } from '../../server/integrations/ollama.js';
import { SEV_RANK } from './detectar-patrones.js';

const QUERY_POR_TIPO = {
  quiebre_recurrente:
    'recurring stockout pattern top seller safety stock reorder point',
  riesgo_quiebre:
    'stockout risk coverage below lead time reorder safety stock',
  quiebre_sistemico:
    'systemic stockout by category or supplier lead time breach',
  precio_riesgo:
    'competitor pricing pressure promo market position price index',
};

const TIPOS_DOC_POR_TIPO = {
  quiebre_recurrente: ['framework', 'playbook', 'regla'],
  riesgo_quiebre: ['framework', 'playbook', 'regla'],
  quiebre_sistemico: ['framework', 'playbook', 'regla'],
  precio_riesgo: ['framework', 'regla'],
};

export async function retrieveContexto(
  db,
  { candidatos, k = 5, embed = ollamaEmbed } = {},
) {
  const elegibles = candidatos.filter(
    (c) => SEV_RANK[c.severidad] >= SEV_RANK.amarillo,
  );
  const queries = elegibles.map(
    (c) => `${QUERY_POR_TIPO[c.tipo] ?? c.tipo} — ${c.entidad_nombre}`,
  );
  let vectors = [];
  try {
    vectors = queries.length ? await embed(null, queries) : [];
  } catch (err) {
    // Ollama down → candidates carry no context; narrar falls back
    // to template narrative anyway (SPEC-05: the run must complete).
    return {
      contextos: 0,
      saltados: candidatos.length,
      embed_error: String(err),
    };
  }

  let done = 0;
  for (const [i, c] of elegibles.entries()) {
    const { chunks, contexto } = await retrieveContext(db, {
      queryVector: vectors[i],
      tipo: TIPOS_DOC_POR_TIPO[c.tipo] ?? ['framework', 'playbook', 'regla'],
      k,
      embed,
    });
    c.contexto = contexto;
    c.citas = chunks.map((ch) => ch.cita);
    done++;
  }
  return { contextos: done, saltados: candidatos.length - done };
}
