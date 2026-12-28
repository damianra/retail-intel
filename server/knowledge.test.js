// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, openDb } from './db.js';
import {
  contenidoHash,
  KNOWLEDGE_DOCS,
  loadKnowledgeDocs,
  seedKnowledgeDocs,
} from './knowledge.js';

// t_knowledge: seeds knowledge_docs via openDb's withSeed (the
// production path) and re-seeds manually for the update tests.
await openDb({ searchPath: 't_knowledge' });
afterAll(() => closeDb(true));

describe('knowledge docs v1 (SPEC-04)', () => {
  it('every declared doc has a matching .md file with ## sections', () => {
    const docs = loadKnowledgeDocs();
    expect(docs).toHaveLength(5);
    for (const d of docs) {
      expect(d.contenido_md).toMatch(/^# /);
      expect(d.contenido_md).toMatch(/^## /m);
      expect(d.contenido_md.length).toBeGreaterThan(500);
    }
    expect(docs.map((d) => d.slug)).toEqual([
      'framework-quiebres',
      'playbooks-quiebres',
      'pricing-competencia',
      'criterios-evaluacion',
      'reglas-negocio-base',
    ]);
    expect(docs.map((d) => d.tipo)).toEqual([
      'framework',
      'playbook',
      'framework',
      'criterio',
      'regla',
    ]);
  });

  it('seeds all 5 docs aprobado with contenido_hash (via openDb)', async () => {
    const db = await openDb();
    const rows = await db.all(
      'SELECT slug, tipo, estado, version, contenido_hash, contenido_md FROM knowledge_docs ORDER BY slug',
    );
    expect(rows).toHaveLength(5);
    for (const r of rows) {
      expect(r.estado).toBe('aprobado');
      expect(r.version).toBe(1);
      expect(r.contenido_hash).toBe(contenidoHash(r.contenido_md));
    }
    expect(rows.map((r) => r.slug).sort()).toEqual(
      KNOWLEDGE_DOCS.map((d) => d.slug).sort(),
    );
  });

  it('re-seed is a no-op: nothing inserted, nothing bumped', async () => {
    const db = await openDb();
    const res = await seedKnowledgeDocs(db);
    expect(res.inserted).toHaveLength(0);
    expect(res.updated).toHaveLength(0);
    expect(res.unchanged).toHaveLength(5);
    const rows = await db.all('SELECT version FROM knowledge_docs');
    expect(rows.every((r) => r.version === 1)).toBe(true);
  });

  it('changed content bumps version + refreshes hash', async () => {
    const db = await openDb();
    const docs = loadKnowledgeDocs().map((d) =>
      d.slug === 'playbooks-quiebres'
        ? { ...d, contenido_md: `${d.contenido_md}\n\n## Amended\n\nNew section.\n` }
        : d,
    );
    const res = await seedKnowledgeDocs(db, docs);
    expect(res.updated).toEqual(['playbooks-quiebres']);
    expect(res.unchanged).toHaveLength(4);
    const row = await db.get(
      "SELECT version, contenido_hash, contenido_md FROM knowledge_docs WHERE slug = 'playbooks-quiebres'",
    );
    const amended = docs.find((d) => d.slug === 'playbooks-quiebres');
    expect(row.version).toBe(2);
    expect(row.contenido_md).toBe(amended.contenido_md);
    expect(row.contenido_hash).toBe(contenidoHash(amended.contenido_md));
    // restore the real file content for following tests/uses
    await seedKnowledgeDocs(db);
    const back = await db.get(
      "SELECT version FROM knowledge_docs WHERE slug = 'playbooks-quiebres'",
    );
    expect(back.version).toBe(3);
  });

  it('update preserves a rejected estado instead of re-approving', async () => {
    const db = await openDb();
    await db.run(
      "UPDATE knowledge_docs SET estado = 'rechazado' WHERE slug = 'criterios-evaluacion'",
    );
    const docs = loadKnowledgeDocs().map((d) =>
      d.slug === 'criterios-evaluacion'
        ? { ...d, contenido_md: `${d.contenido_md}\nextra\n` }
        : d,
    );
    await seedKnowledgeDocs(db, docs);
    const row = await db.get(
      "SELECT estado FROM knowledge_docs WHERE slug = 'criterios-evaluacion'",
    );
    expect(row.estado).toBe('rechazado');
    // restore
    await db.run(
      "UPDATE knowledge_docs SET estado = 'aprobado' WHERE slug = 'criterios-evaluacion'",
    );
    await seedKnowledgeDocs(db);
  });
});
