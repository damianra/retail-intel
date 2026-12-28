// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, openDb } from './db.js';
import { contenidoHash, seedKnowledgeDocs } from './knowledge.js';
import {
  chunkMarkdown,
  MAX_CHUNK_CHARS,
  reindexDocs,
  retrieveContext,
} from './rag.js';

// t_rag: openDb seeds the 5 real knowledge docs into the schema.
await openDb({ searchPath: 't_rag' });
afterAll(() => closeDb(true));

const DIMS = 768;
const KEYWORDS = ['promo', 'stockout', 'supplier', 'price', 'rubric'];

// Deterministic embed for tests: keyword → dimension. Semantic-ish
// ranking without Ollama — the live nomic-embed-text check runs in
// validation, not in the hermetic suite.
const stubEmbed = async (model, textos) =>
  textos.map((t) => {
    const v = new Array(DIMS).fill(0);
    for (const [i, kw] of KEYWORDS.entries()) {
      if (t.toLowerCase().includes(kw)) v[i] = 1;
    }
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  });

describe('chunkMarkdown (SPEC-04.1)', () => {
  it('splits by ## sections keeping the preamble as its own chunk', () => {
    const md = '# T\n\nintro line\n\n## A\n\na body\n\n## B\n\nb body\n';
    const chunks = chunkMarkdown(md);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toContain('# T');
    expect(chunks[1]).toMatch(/^## A/);
    expect(chunks[2]).toMatch(/^## B/);
  });

  it('splits oversized sections with 1 context-line overlap', () => {
    const body = Array.from(
      { length: 120 },
      (_, i) => `line ${i} ${'x'.repeat(30)}`,
    ).join('\n');
    const chunks = chunkMarkdown(`## Big\n\n${body}`);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
      expect(c).toMatch(/^## Big/);
    }
    // overlap: last line of chunk N-1 is the first body line of
    // chunk N (after its `## Big` header).
    const lastOfPrev = chunks[0].trim().split('\n').pop();
    expect(chunks[1].split('\n')[1]).toBe(lastOfPrev);
  });
});

describe('reindexDocs (SPEC-04.2)', () => {
  it('indexes every aprobado doc once, then skips unchanged', async () => {
    const db = await openDb();
    const r1 = await reindexDocs(db, { embed: stubEmbed });
    expect(r1.indexed).toHaveLength(5);
    expect(r1.skipped).toHaveLength(0);
    const { c } = await db.get('SELECT COUNT(*) AS c FROM knowledge_chunks');
    expect(c).toBeGreaterThan(5);
    const { n } = await db.get(
      'SELECT COUNT(*) AS n FROM knowledge_chunks WHERE embedding IS NULL',
    );
    expect(n).toBe(0);

    let calls = 0;
    const counting = async (m, t) => {
      calls++;
      return stubEmbed(m, t);
    };
    const r2 = await reindexDocs(db, { embed: counting });
    expect(r2.indexed).toHaveLength(0);
    expect(r2.skipped).toHaveLength(5);
    expect(calls).toBe(0); // idempotent — no re-embed on unchanged docs
  });

  it('re-embeds only the doc whose content changed', async () => {
    const db = await openDb();
    const amended = 'changed body\n\n## Extra\n\nmore\n';
    await db.run(
      `UPDATE knowledge_docs SET contenido_md = ?, contenido_hash = ?
        WHERE slug = 'playbooks-quiebres'`,
      [amended, contenidoHash(amended)],
    );
    const seen = [];
    const spy = async (m, t) => {
      seen.push(t.length);
      return stubEmbed(m, t);
    };
    const r = await reindexDocs(db, { embed: spy });
    expect(r.indexed).toEqual([
      { slug: 'playbooks-quiebres', chunks: chunkMarkdown(amended).length },
    ]);
    expect(r.skipped).toHaveLength(4);
    expect(seen).toHaveLength(1); // a single embed call for that doc
    const { indexed_hash, contenido_hash } = await db.get(
      "SELECT indexed_hash, contenido_hash FROM knowledge_docs WHERE slug = 'playbooks-quiebres'",
    );
    expect(indexed_hash).toBe(contenido_hash);
    // restore the real file content for the retrieval tests
    await seedKnowledgeDocs(db);
    await reindexDocs(db, { embed: stubEmbed });
  });

  it('removes chunks of docs that left aprobado', async () => {
    const db = await openDb();
    await db.run(
      "UPDATE knowledge_docs SET estado = 'rechazado' WHERE slug = 'playbooks-quiebres'",
    );
    const r = await reindexDocs(db, { embed: stubEmbed });
    expect(r.removed).toBeGreaterThan(0);
    const { c } = await db.get(
      `SELECT COUNT(*) AS c FROM knowledge_chunks c
       JOIN knowledge_docs d ON d.id = c.doc_id
      WHERE d.slug = 'playbooks-quiebres'`,
    );
    expect(c).toBe(0);
  });
});

describe('retrieveContext (SPEC-04.3/4.4)', () => {
  it('ranks by vector distance, filters tipo, cites [slug §seq]', async () => {
    const db = await openDb();
    // 'playbooks-quiebres' is rechazado from the previous test —
    // its chunks were dropped, it must not appear in results.
    const { chunks, contexto } = await retrieveContext(db, {
      query: 'product with recurring post-promo stockouts',
      embed: stubEmbed,
      k: 3,
    });
    expect(chunks.length).toBeLessThanOrEqual(3);
    expect(chunks.every((c) => c.cita === `[${c.slug} §${c.seq}]`)).toBe(true);
    expect(chunks.every((c) => c.slug !== 'playbooks-quiebres')).toBe(true);
    const dists = chunks.map((c) => c.distancia);
    expect([...dists].sort((a, b) => a - b)).toEqual(dists);
    expect(contexto).toContain('[' + chunks[0].slug + ' §');

    // the playbook analog: the promo+stockout chunk wins when the doc
    // is aprobado — restore it and reindex to check the top-3 claim
    await db.run(
      "UPDATE knowledge_docs SET estado = 'aprobado' WHERE slug = 'playbooks-quiebres'",
    );
    await reindexDocs(db, { embed: stubEmbed });
    const promo = await retrieveContext(db, {
      query: 'unplanned promo stockout',
      tipo: 'playbook',
      embed: stubEmbed,
      k: 3,
    });
    expect(promo.chunks[0].slug).toBe('playbooks-quiebres');
    expect(promo.chunks[0].texto).toContain('promo');
    // tipo filter: only playbook chunks eligible
    expect(promo.chunks.every((c) => c.slug === 'playbooks-quiebres')).toBe(true);
  });
});
