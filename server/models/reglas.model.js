// Versioned business rules (SPEC-09): propose → approve → doc
// materialized as knowledge_docs tipo='regla' → rag reindex → the
// rule enters LLM context on the next run. Rows are immutable —
// editing a rule inserts version+1 in 'propuesta'; approving a new
// version deprecates the previously approved one.
import { createHash } from 'node:crypto';
import { reindexDocs } from '../rag.js';

// Thrown inside the approval tx when a concurrent transition already
// resolved the propuesta — rolls the tx back and maps to 409.
class EstadoConcurrente extends Error {}

const contenidoHash = (md) =>
  createHash('sha256').update(md).digest('hex');

const docSlug = (slug) => `regla-${slug}`;

const docMarkdown = ({ descripcion, formula, evidencia }) =>
  [
    `# Regla: ${descripcion}`,
    formula ? `## Fórmula\n\n${formula}` : null,
    evidencia && Object.keys(evidencia).length
      ? `## Evidencia\n\n\`\`\`json\n${JSON.stringify(evidencia, null, 2)}\n\`\`\``
      : null,
  ]
    .filter(Boolean)
    .join('\n\n');

// Latest version per slug; `estado` filters BEFORE the distinct so
// 'propuesta' shows the newest pending review per slug.
export async function listReglas(db, { estado } = {}) {
  const params = [];
  let cond = '';
  if (estado) {
    params.push(estado);
    cond = 'WHERE estado = ?';
  }
  return db.all(
    `SELECT DISTINCT ON (slug)
            id, slug, descripcion, formula, origen, estado, version,
            propuesta_por, aprobada_por, evidencia,
            created_at::text AS created_at, updated_at::text AS updated_at
       FROM reglas_negocio ${cond}
       ORDER BY slug, version DESC`,
    params,
  );
}

// Insert a NEW propuesta — for an existing slug this is version+1
// (editing a rule never mutates the row in place).
export async function proponerRegla(
  db,
  { slug, descripcion, formula = null, evidencia = {}, origen = 'manual', usuarioId },
) {
  const { rows } = await db.run(
    `INSERT INTO reglas_negocio
       (slug, descripcion, formula, origen, estado, version,
        propuesta_por, evidencia)
     VALUES (?, ?, ?, ?, 'propuesta',
             COALESCE((SELECT MAX(version) FROM reglas_negocio WHERE slug = ?), 0) + 1,
             ?, ?::jsonb)
     RETURNING id, slug, version, estado`,
    [
      slug,
      descripcion,
      formula,
      origen,
      slug,
      usuarioId,
      JSON.stringify(evidencia),
    ],
  );
  return rows[0];
}

const getRegla = (db, id) =>
  db.get('SELECT * FROM reglas_negocio WHERE id = ?', [id]);

// Materialize (or refresh) the rule's knowledge doc as tipo='regla'
// aprobado — same upsert semantics as seedKnowledgeDocs: content
// diff → version+1 + hash refresh so the reindex re-embeds it.
async function materializarDoc(db, regla, usuarioId) {
  const slug = docSlug(regla.slug);
  const md = docMarkdown(regla);
  const hash = contenidoHash(md);
  const existing = await db.get(
    'SELECT id, contenido_hash FROM knowledge_docs WHERE slug = ?',
    [slug],
  );
  if (!existing) {
    await db.run(
      `INSERT INTO knowledge_docs
         (slug, titulo, tipo, contenido_md, contenido_hash, estado, aprobado_por)
       VALUES (?, ?, 'regla', ?, ?, 'aprobado', ?)`,
      [slug, `Regla: ${regla.slug}`, md, hash, usuarioId],
    );
    return 'created';
  }
  if (existing.contenido_hash !== hash) {
    await db.run(
      `UPDATE knowledge_docs
          SET contenido_md = ?, contenido_hash = ?,
              version = version + 1, estado = 'aprobado',
              aprobado_por = ?, updated_at = now()
        WHERE slug = ?`,
      [md, hash, usuarioId, slug],
    );
    return 'updated';
  }
  return 'unchanged';
}

// propuesta → aprobada: the row transitions, older approved versions
// of the same slug go 'deprecada', the doc materializes and the RAG
// reindex runs (non-fatal — `npm run rag:reindex` retries later).
export async function aprobarRegla(
  db,
  { id, usuarioId, reindex = reindexDocs },
) {
  const regla = await getRegla(db, id);
  if (!regla) return { error: 'not found', status: 404 };
  if (regla.estado !== 'propuesta') {
    return { error: `cannot approve a rule in estado=${regla.estado}`, status: 409 };
  }
  let doc;
  try {
    await db.tx(async (t) => {
      const { changes } = await t.run(
        `UPDATE reglas_negocio
            SET estado = 'aprobada', aprobada_por = ?, updated_at = now()
          WHERE id = ? AND estado = 'propuesta'`,
        [usuarioId, id],
      );
      if (changes === 0) throw new EstadoConcurrente();
      await t.run(
        `UPDATE reglas_negocio
            SET estado = 'deprecada', updated_at = now()
          WHERE slug = ? AND id <> ? AND estado = 'aprobada'`,
        [regla.slug, id],
      );
      doc = await materializarDoc(t, regla, usuarioId);
    });
  } catch (e) {
    if (e instanceof EstadoConcurrente) {
      return { error: 'rule is no longer propuesta (concurrent transition)', status: 409 };
    }
    throw e;
  }
  let indexed = false;
  let reindexError = null;
  try {
    const r = await reindex(db);
    const slug = docSlug(regla.slug);
    indexed =
      (r?.indexed ?? []).some((i) => i.slug === slug) ||
      (r?.skipped ?? []).includes(slug);
  } catch (e) {
    reindexError = String(e);
  }
  return { status: 200, id, doc, indexed, reindexError };
}

export async function rechazarRegla(db, { id, usuarioId }) {
  const regla = await getRegla(db, id);
  if (!regla) return { error: 'not found', status: 404 };
  if (regla.estado !== 'propuesta') {
    return { error: `cannot reject a rule in estado=${regla.estado}`, status: 409 };
  }
  const { changes } = await db.run(
    `UPDATE reglas_negocio
        SET estado = 'rechazada', aprobada_por = ?, updated_at = now()
      WHERE id = ? AND estado = 'propuesta'`,
    [usuarioId, id],
  );
  if (changes === 0) {
    return { error: 'rule is no longer propuesta (concurrent transition)', status: 409 };
  }
  return { status: 200, id };
}
