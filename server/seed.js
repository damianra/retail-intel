import 'dotenv/config';
import { closeDb, openDb, seedIfEmpty } from './db.js';
import { seedData } from './seed-data.js';
import { seedKnowledgeDocs } from './knowledge.js';

// Seeds every table that is still empty (schema.sql already ran in
// openDb). Domains that need a re-seed truncate first — see
// mercado-raiz's seed.js for that pattern.
const db = await openDb({ withSeed: false });
for (const [table, rows] of Object.entries(seedData)) {
  await seedIfEmpty(db, table, rows);
  const { c } = await db.get(`SELECT COUNT(*) AS c FROM ${table}`);
  console.log(`${table}: ${c} rows`);
}
const docs = await seedKnowledgeDocs(db);
console.log(
  `knowledge_docs: +${docs.inserted.length} inserted, ` +
    `${docs.updated.length} updated, ${docs.unchanged.length} unchanged`,
);
console.log('seed ok → retail_intel');
await closeDb();
