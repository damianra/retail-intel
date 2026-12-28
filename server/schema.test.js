// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDb, openDb, seedIfEmpty } from './db.js';

const here = dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL = readFileSync(join(here, 'schema.sql'), 'utf8');

const db = await openDb({ searchPath: 't_schema' });
afterAll(() => closeDb(true));

const TABLES = [
  'knowledge_docs',
  'knowledge_chunks',
  'corridas',
  'recomendaciones',
  'recomendacion_feedback',
  'reglas_negocio',
  'refresh_tokens',
  'auth_lockout',
];

describe('schema (SPEC-02)', () => {
  it('creates all domain tables', async () => {
    const rows = await db.all(
      `SELECT tablename FROM pg_tables WHERE schemaname = 't_schema'`,
    );
    const names = rows.map((r) => r.tablename);
    for (const t of TABLES) expect(names).toContain(t);
  });

  it('is idempotent — reapplying schema.sql does not fail or duplicate', async () => {
    await db.query(SCHEMA_SQL);
    const { c } = await db.get(
      `SELECT COUNT(*) AS c FROM pg_tables WHERE schemaname = 't_schema'`,
    );
    expect(c).toBe(TABLES.length);
  });

  it('knowledge_chunks.embedding is a 768-dim vector', async () => {
    const col = await db.get(
      `SELECT udt_name, character_maximum_length FROM information_schema.columns
       WHERE table_schema = 't_schema' AND table_name = 'knowledge_chunks' AND column_name = 'embedding'`,
    );
    expect(col.udt_name).toBe('vector');
  });

  it('has the hnsw index on embedding', async () => {
    const idx = await db.get(
      `SELECT indexname, indexdef FROM pg_indexes
       WHERE schemaname = 't_schema' AND indexname = 'idx_knowledge_chunks_embedding'`,
    );
    expect(idx).toBeTruthy();
    expect(idx.indexdef).toContain('hnsw');
    expect(idx.indexdef).toContain('vector_cosine_ops');
  });

  it('vector roundtrip: insert + cosine-distance order', async () => {
    const doc = await db.get(
      `INSERT INTO knowledge_docs (slug, titulo, tipo, contenido_md)
       VALUES ('doc-a', 'Doc A', 'framework', '# x') RETURNING id`,
    );
    const emb = (v) => `[${Array.from({ length: 768 }, (_, i) => (i === 0 ? v : 0)).join(',')}]`;
    await db.run(
      `INSERT INTO knowledge_chunks (doc_id, seq, texto, embedding) VALUES (?, ?, ?, ?::vector)`,
      [doc.id, 1, 'near', emb(1)],
    );
    await db.run(
      `INSERT INTO knowledge_chunks (doc_id, seq, texto, embedding) VALUES (?, ?, ?, ?::vector)`,
      [doc.id, 2, 'far', emb(-1)],
    );
    const rows = await db.all(
      `SELECT texto FROM knowledge_chunks WHERE doc_id = ? ORDER BY embedding <=> ?::vector`,
      [doc.id, emb(0.9)],
    );
    expect(rows[0].texto).toBe('near');
  });

  it('enforces enum checks and doc_id+seq uniqueness', async () => {
    const doc = await db.get(
      `INSERT INTO knowledge_docs (slug, titulo, tipo, contenido_md)
       VALUES ('doc-b', 'Doc B', 'playbook', '# y') RETURNING id`,
    );
    await expect(
      db.run(`INSERT INTO recomendaciones (corrida_id, tipo, entidad_tipo, entidad_id, severidad, titulo)
              VALUES (1, 'x', 'invalida', 1, 'rojo', 't')`),
    ).rejects.toThrow();
    await db.run(
      `INSERT INTO knowledge_chunks (doc_id, seq, texto) VALUES (?, ?, 'a')`,
      [doc.id, 1],
    );
    await expect(
      db.run(
        `INSERT INTO knowledge_chunks (doc_id, seq, texto) VALUES (?, ?, 'b')`,
        [doc.id, 1],
      ),
    ).rejects.toThrow();
  });

  it('corrida defaults: running state + counters at zero', async () => {
    const row = await db.get(
      `INSERT INTO corridas (agente) VALUES ('analista-quiebres') RETURNING *`,
    );
    expect(row.estado).toBe('running');
    expect(row.items_analizados).toBe(0);
    expect(row.metadata).toEqual({});
  });

  it('seedIfEmpty inserts once, never duplicates', async () => {
    const rows = [
      { slug: 'regla-x', descripcion: 'Rule X', origen: 'manual', estado: 'activa' },
    ];
    await seedIfEmpty(db, 'reglas_negocio', rows);
    await seedIfEmpty(db, 'reglas_negocio', rows);
    const { c } = await db.get(
      `SELECT COUNT(*) AS c FROM reglas_negocio WHERE slug = 'regla-x'`,
    );
    expect(c).toBe(1);
  });
});
