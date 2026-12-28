// `analista-quiebres` run orchestrator (SPEC-05/06): sequences the
// five graph nodes, records the run in `corridas` (running → ok |
// error) and enforces per-snapshot idempotency — a `candidate_hash`
// over the normalized candidate set; when it matches the last `ok`
// corrida of the same mode the input didn't change and the run
// persists zero recommendations.
//
// Deliberately a plain async sequence: the pipeline is linear, so a
// state-machine dep adds checkpoint machinery with no payoff yet;
// `corridas` already records run state. If the graph gains branches
// (SPEC-05 pricing variant), revisit @langchain/langgraph then.
import { createHash } from 'node:crypto';
import { reindexDocs } from '../../server/rag.js';
import { leerQuiebres } from '../nodes/leer-quiebres.js';
import { detectarPatrones, SEV_RANK } from '../nodes/detectar-patrones.js';
import { retrieveContexto } from '../nodes/retrieve-contexto.js';
import { narrarRecomendaciones } from '../nodes/narrar-recomendaciones.js';
import { persistirRecomendaciones } from '../nodes/persistir.js';

export const AGENTE = 'analista-quiebres';

export function candidateHash(candidatos, mode = 'full') {
  const sig = candidatos
    .map(
      (c) =>
        `${c.tipo}|${c.entidad_tipo}|${c.entidad_id}|${c.severidad}|` +
        c.evidencia.map((e) => `${e.metrica}=${e.valor}`).join(','),
    )
    .sort()
    .join('\n');
  return createHash('sha256').update(`${mode}\n${sig}`).digest('hex');
}

export async function ejecutarQuiebres({
  db,
  raiz,
  radar,
  leer = leerQuiebres,
  detectar = detectarPatrones,
  retrieve = retrieveContexto,
  narrar = narrarRecomendaciones,
  persistir = persistirRecomendaciones,
  limit = null,
  mode = 'full',
  agente = AGENTE,
}) {
  const t0 = Date.now();
  const ms = {};
  const { rows } = await db.run(
    "INSERT INTO corridas (agente, estado) VALUES (?, 'running') RETURNING id",
    [agente],
  );
  const corridaId = rows[0].id;
  const metadata = { mode };

  const finalizar = async (status, extra = {}) =>
    db.run(
      `UPDATE corridas SET fin = now(), estado = ?, items_analizados = ?,
         recomendaciones_generadas = ?, llm_llamadas = ?, tokens_in = ?,
         tokens_out = ?, ms_total = ?, metadata = ?::jsonb
       WHERE id = ?`,
      [
        status,
        extra.items ?? 0,
        extra.generadas ?? 0,
        extra.llm_llamadas ?? 0,
        extra.tokens_in ?? 0,
        extra.tokens_out ?? 0,
        Date.now() - t0,
        JSON.stringify({ ...metadata, ...extra.metadata }),
        corridaId,
      ],
    );

  try {
    let mark = t0;
    const lap = (k) => {
      ms[k] = Date.now() - mark;
      mark = Date.now();
    };

    // Fresh chunks when Ollama is up; a failure here is non-fatal —
    // retrieval degrades to empty context and narrar still completes.
    try {
      const rep = await reindexDocs(db);
      metadata.reindex = {
        indexados: rep.indexed.length,
        sin_cambios: rep.skipped.length,
      };
    } catch (err) {
      metadata.reindex_error = String(err);
    }
    lap('reindex');

    const estado = await leer({ raiz, radar });
    lap('leer_quiebres');
    const { candidatos } = detectar(estado);
    lap('detectar_patrones');
    metadata.items_analizados = estado.productos.length;
    metadata.candidatos = candidatos.length;

    const hash = candidateHash(candidatos, mode);
    metadata.candidate_hash = hash;
    const prev = await db.get(
      `SELECT metadata->>'candidate_hash' AS hash FROM corridas
        WHERE agente = ? AND estado = 'ok' AND id <> ?
        ORDER BY id DESC LIMIT 1`,
      [agente, corridaId],
    );
    if (prev?.hash === hash) {
      metadata.ms_por_nodo = ms;
      await finalizar('ok', {
        items: estado.productos.length,
        metadata: { skip: 'unchanged_input' },
      });
      return { corridaId, skipped: true, candidatos: candidatos.length };
    }

    // Highest severity first — a --demo/--limit run narrates the
    // worst cases, not a random slice.
    const procesar = limit
      ? [...candidatos]
          .sort((a, b) => SEV_RANK[b.severidad] - SEV_RANK[a.severidad])
          .slice(0, limit)
      : candidatos;
    metadata.procesados = procesar.length;

    const rRetrieve = await retrieve(db, { candidatos: procesar });
    lap('retrieve_contexto');
    if (rRetrieve?.embed_error) metadata.embed_error = rRetrieve.embed_error;

    const { recomendaciones, metricas } = await narrar({
      candidatos: procesar,
    });
    lap('narrar_recomendaciones');
    metadata.llm = metricas.llm;
    metadata.llm_fallbacks = recomendaciones.filter((r) => !r.llm).length;
    metadata.llm_evitadas = metricas.llm_evitadas;
    metadata.json_ok = metricas.json_ok;
    metadata.json_fallidos = metricas.json_fallidos;
    metadata.valid_json_rate =
      metricas.json_ok + metricas.json_fallidos > 0
        ? metricas.json_ok / (metricas.json_ok + metricas.json_fallidos)
        : null;

    const ids = await persistir(db, corridaId, recomendaciones);
    lap('persistir');
    metadata.ms_por_nodo = ms;

    await finalizar('ok', {
      items: estado.productos.length,
      generadas: ids.length,
      llm_llamadas: metricas.llm_llamadas,
      tokens_in: metricas.tokens_in,
      tokens_out: metricas.tokens_out,
    });
    return {
      corridaId,
      skipped: false,
      candidatos: candidatos.length,
      generadas: ids.length,
      llm: metricas.llm,
      ms: Date.now() - t0,
    };
  } catch (err) {
    try {
      await finalizar('error', {
        items: metadata.items_analizados ?? 0,
        metadata: { error: String(err) },
      });
    } catch {
      // the DB itself may be the failure — don't mask the original
    }
    throw err;
  }
}
