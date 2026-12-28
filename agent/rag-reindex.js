// `npm run rag:reindex` — re-embeds knowledge docs whose content
// changed since the last index (hash compare in reindexDocs).
// Needs Ollama up: embeddings are the whole point of the command —
// a down server fails loudly so the operator notices.
import 'dotenv/config';
import { closeDb, openDb } from '../server/db.js';
import { reindexDocs } from '../server/rag.js';

const db = await openDb({ withSeed: false });
try {
  const report = await reindexDocs(db);
  for (const r of report.indexed) {
    console.log(`indexed ${r.slug}: ${r.chunks} chunks`);
  }
  console.log(
    `rag:reindex ok — ${report.indexed.length} re-embedded, ` +
      `${report.skipped.length} unchanged, ${report.removed} stale chunks removed`,
  );
} finally {
  await closeDb();
}
