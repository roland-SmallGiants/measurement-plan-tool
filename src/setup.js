// One-time setup: creates the dataset, tables and views, then seeds taxonomy v1
// for every profile that has no version yet. Safe to run again.
//   GCP_PROJECT=my-project npm run setup-bq
import { readFile } from 'node:fs/promises';
import { bigquery, query, insert, T } from './bq.js';
import { config } from './config.js';
import { PROFILES, VERBS } from './taxonomy-seed.js';

if (!config.project) {
  console.error('Set GCP_PROJECT first.');
  process.exit(1);
}

const raw = await readFile(new URL('../sql/schema.sql', import.meta.url), 'utf8');
const sql = raw
  .replaceAll('${PROJECT}', config.project)
  .replaceAll('${DATASET}', config.dataset)
  .replaceAll('${LOCATION}', config.location);

console.log(`Creating ${config.project}.${config.dataset} in ${config.location}…`);
await bigquery.query({ query: sql, location: config.location });

const existing = await query(`SELECT DISTINCT profile_id FROM ${T('taxonomy')}`);
const have = new Set(existing.map(r => r.profile_id));
for (const p of PROFILES) {
  if (have.has(p.profile_id)) { console.log(`taxonomy ${p.profile_id}: already present, skipped`); continue; }
  await insert('taxonomy', {
    profile_id: p.profile_id, version: 1, name: p.name, extends: p.extends,
    objects_json: JSON.stringify(p.objects), params_json: JSON.stringify(p.params),
    verbs: VERBS.join(','), status: 'published', notes: 'Initial version',
    created_by: 'setup', created_at: new Date()
  });
  console.log(`taxonomy ${p.profile_id}: v1 seeded`);
}
console.log('Done.');
