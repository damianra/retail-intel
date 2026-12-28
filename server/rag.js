// SPEC-04 — chunking, reindex and retrieval for the knowledge base.
//
// chunkMarkdown: split by `##` sections, ~500-token max
// (MAX_CHUNK_CHARS), one context line of overlap between windows of
// a split section. (doc_id, seq) is UNIQUE in knowledge_chunks.
//
// reindexDocs: re-embeds ONLY docs whose contenido_md changed —
// `indexed_hash` (hash of the content the chunks were built from)
// vs `contenido_hash` (hash of the current content). NULL indexed_hash
// = never indexed → index. Chunks+embeddings+indexed_hash commit in
// one tx per doc: an embed failure leaves the doc unindexed and
// retriable, never half-written.
//
// retrieveContext: `embedding <=> $q` top-k (default 5) filtered by
// `tipo`, only over `estado='aprobado'` docs (SPEC-04.4), assembling
// the context string with `[doc.slug §chunk]` citations.
import { embed as ollamaEmbed } from './integrations/ollama.js';
import { contenidoHash } from './knowledge.js';

export const MAX_CHUNK_CHARS = 2000; // ~500 tokens at ~4 chars/token

const vecToSql = (v) => `[${v.map((n) => Number(n)).join(',')}]`;

export function chunkMarkdown(md) {
  const lines = md.split('\n');
  const sections = [];
  let current = [];
  for (const line of lines) {
    if (line.startsWith('## ') && current.length) {
      sections.push(current);
      current = [];
    }
    current.push(line);
  }
  if (current.length) sections.push(current);

  const chunks = [];
  for (const sec of sections) {
    const text = sec.join('\n').trim();
    if (!text) continue;
    if (text.length <= MAX_CHUNK_CHARS) {
      chunks.push(text);
      continue;
    }
    // Section over the limit: split into windows that keep the `##`
    // header and carry the last line of each window into the next
    // (the 1 context-line overlap).
    let window = [sec[0]];
    for (const line of sec.slice(1)) {
      const projected = window.join('\n').length + line.length + 1;
      if (projected > MAX_CHUNK_CHARS && window.length > 1) {
        chunks.push(window.join('\n').trim());
        window = [sec[0], window[window.length - 1]];
      }
      window.push(line);
    }
    const tail = window.join('\n').trim();
    if (tail) chunks.push(tail);
  }
  return chunks;
}

// Re-embeds changed docs; drops chunks of non-indexable docs so a
// doc that left `aprobado` exits the RAG (SPEC-04.4).
export async function reindexDocs(db, { embed = ollamaEmbed } = {}) {
  const { changes: removed } = await db.run(
    `DELETE FROM knowledge_chunks WHERE doc_id IN
       (SELECT id FROM knowledge_docs WHERE estado <> 'aprobado')`,
  );
  // Chunks dropped → mark unindexed, so a doc that returns to
  // 'aprobado' gets re-embedded instead of skipped.
  await db.run(
    `UPDATE knowledge_docs SET indexed_hash = NULL
      WHERE estado <> 'aprobado' AND indexed_hash IS NOT NULL`,
  );
  const docs = await db.all(
    `SELECT id, slug, contenido_md, contenido_hash, indexed_hash
       FROM knowledge_docs WHERE estado = 'aprobado' ORDER BY slug`,
  );
  const report = { indexed: [], skipped: [], removed };
  for (const doc of docs) {
    const hash = doc.contenido_hash ?? contenidoHash(doc.contenido_md);
    if (doc.indexed_hash === hash) {
      report.skipped.push(doc.slug);
      continue;
    }
    const textos = chunkMarkdown(doc.contenido_md);
    const vectors = await embed(null, textos);
    if (vectors.length !== textos.length) {
      throw new Error(
        `embed returned ${vectors.length} vectors for ${textos.length} chunks (${doc.slug})`,
      );
    }
    await db.tx(async (tx) => {
      await tx.run('DELETE FROM knowledge_chunks WHERE doc_id = ?', [doc.id]);
      const stmt = tx.prepare(
        `INSERT INTO knowledge_chunks (doc_id, seq, texto, embedding)
         VALUES (?, ?, ?, ?::vector)`,
      );
      for (const [seq, texto] of textos.entries()) {
        await stmt.run(doc.id, seq, texto, vecToSql(vectors[seq]));
      }
      await tx.run(
        'UPDATE knowledge_docs SET indexed_hash = ?, contenido_hash = ? WHERE id = ?',
        [hash, hash, doc.id],
      );
    });
    report.indexed.push({ slug: doc.slug, chunks: textos.length });
  }
  return report;
}

// Retrieval over aprobado docs only. `tipo` (string or string[])
// narrows to the doc classes the analysis needs; `queryVector` skips
// re-embedding when the caller already batched the embed call.
export async function retrieveContext(
  db,
  { query, queryVector, tipo, k = 5, embed = ollamaEmbed } = {},
) {
  const qv = queryVector ?? (await embed(null, [query]))[0];
  const qvSql = vecToSql(qv);
  const tipos = Array.isArray(tipo) ? tipo : tipo ? [tipo] : null;
  const params = tipos ? [qvSql, tipos, qvSql, k] : [qvSql, qvSql, k];
  const rows = await db.all(
    `SELECT d.slug, c.seq, c.texto, (c.embedding <=> ?::vector) AS distancia
       FROM knowledge_chunks c
       JOIN knowledge_docs d ON d.id = c.doc_id
      WHERE d.estado = 'aprobado' AND c.embedding IS NOT NULL
        ${tipos ? 'AND d.tipo = ANY(?::text[])' : ''}
      ORDER BY c.embedding <=> ?::vector
      LIMIT ?`,
    params,
  );
  const chunks = rows.map((r) => ({ ...r, cita: `[${r.slug} §${r.seq}]` }));
  const contexto = chunks.map((c) => `${c.cita}\n${c.texto}`).join('\n\n');
  return { chunks, contexto };
}
