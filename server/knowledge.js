// SPEC-04 — knowledge docs v1. Content lives in `knowledge/*.md`
// (one file per doc, sectioned by `##` for the chunking in SPEC-04.1);
// this module loads them and keeps `knowledge_docs` in sync.
//
// Upsert semantics (unlike seedIfEmpty): the files are the source of
// truth — on boot the DB doc is updated when the file's sha256
// differs, bumping `version` and refreshing `contenido_hash`. The
// hash is what rag:reindex uses to re-embed only changed docs.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DOCS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'knowledge');

export const KNOWLEDGE_DOCS = [
  { slug: 'framework-quiebres', titulo: 'Stockout analysis framework', tipo: 'framework' },
  { slug: 'playbooks-quiebres', titulo: 'Stockout playbooks', tipo: 'playbook' },
  { slug: 'pricing-competencia', titulo: 'Competitor pricing framework', tipo: 'framework' },
  { slug: 'criterios-evaluacion', titulo: 'Recommendation quality rubric', tipo: 'criterio' },
  { slug: 'reglas-negocio-base', titulo: 'Base business rules', tipo: 'regla' },
];

export const contenidoHash = (md) =>
  createHash('sha256').update(md, 'utf8').digest('hex');

export function loadKnowledgeDocs() {
  return KNOWLEDGE_DOCS.map((d) => ({
    ...d,
    contenido_md: readFileSync(join(DOCS_DIR, `${d.slug}.md`), 'utf8'),
  }));
}

// Seeds/updates the docs. New docs enter `aprobado` — curated base
// content, RAG-eligible from day one (SPEC-04.4). On content change:
// version bump + hash refresh; `estado` is left untouched (an admin
// rejection survives a re-seed).
export async function seedKnowledgeDocs(db, docs = loadKnowledgeDocs()) {
  const result = { inserted: [], updated: [], unchanged: [] };
  for (const doc of docs) {
    const hash = contenidoHash(doc.contenido_md);
    const existing = await db.get(
      'SELECT id, contenido_hash FROM knowledge_docs WHERE slug = ?',
      [doc.slug],
    );
    if (!existing) {
      await db.run(
        `INSERT INTO knowledge_docs (slug, titulo, tipo, contenido_md, contenido_hash, estado)
         VALUES (?, ?, ?, ?, ?, 'aprobado')`,
        [doc.slug, doc.titulo, doc.tipo, doc.contenido_md, hash],
      );
      result.inserted.push(doc.slug);
    } else if (existing.contenido_hash !== hash) {
      await db.run(
        `UPDATE knowledge_docs
            SET contenido_md = ?, contenido_hash = ?, titulo = ?, tipo = ?,
                version = version + 1, updated_at = now()
          WHERE id = ?`,
        [doc.contenido_md, hash, doc.titulo, doc.tipo, existing.id],
      );
      result.updated.push(doc.slug);
    } else {
      result.unchanged.push(doc.slug);
    }
  }
  return result;
}
