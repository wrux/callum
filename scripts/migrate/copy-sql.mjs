#!/usr/bin/env node
/**
 * The way round the Workers Free plan: write the checked local site's content
 * as one SQL file, to run against the production database with wrangler.
 *
 * EmDash's own site import checks every photo inside the Worker, which needs
 * more processing time than the Free plan allows. This copies the same rows
 * without going through the Worker. It leaves the production site's users,
 * passkeys and settings alone, and re-points authorship at the production admin.
 *
 *   node scripts/migrate/copy-sql.mjs <local .sqlite> <production admin user id>
 *   npx wrangler d1 execute callum --remote --file migration/data/content.sql
 *
 * Only for a production database that has been set up but holds no content.
 */
import { writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const [file, adminId] = process.argv.slice(2);
if (!file || !adminId) {
  console.error(
    'Usage: copy-sql.mjs <local .sqlite> <production admin user id>',
  );
  process.exit(1);
}
const db = new DatabaseSync(file, { readOnly: true });
const all = (sql) => db.prepare(sql).all();

const localAdmin = all('select id from users')[0].id;

// Rows are copied in this order: the content model, the library, the entries
// and their history, the links between entries, then the record of where each
// photo is used (last, because inserting entries marks that record out of date).
const contentTables = all(
  "select name from sqlite_master where type='table' and name like 'ec\\_%' escape '\\' order by name",
).map((r) => r.name);
const tables = [
  '_emdash_block_types',
  '_emdash_block_type_versions',
  '_emdash_collections',
  '_emdash_fields',
  '_emdash_relations',
  // EmDash refuses new entries unless its photo-usage tracking is switched on,
  // so that record goes in before the entries and is put right again after.
  '_emdash_media_usage_activation',
  '_emdash_media_usage_index_status',
  'media',
  // Each entry points at its saved versions, so those go in first.
  'revisions',
  ...contentTables,
  '_emdash_content_references',
  '_emdash_media_usage_sources',
  '_emdash_media_usage',
  '_emdash_media_usage_index_status',
];

const quote = (value) => {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' || typeof value === 'bigint')
    return String(value);
  if (value instanceof Uint8Array)
    return `X'${Buffer.from(value).toString('hex')}'`;
  return `'${String(value).replaceAll(localAdmin, adminId).replaceAll("'", "''")}'`;
};

const out = ['PRAGMA defer_foreign_keys = true;'];

// The tables, search tables, indexes and triggers EmDash made for each collection.
const schema = all(
  `select type, name, sql from sqlite_master
   where sql is not null and name not like 'sqlite\\_%' escape '\\'
     and (tbl_name like 'ec\\_%' escape '\\' or sql like 'CREATE VIRTUAL TABLE%')
   order by case type when 'table' then 0 when 'index' then 1 else 2 end, name`,
);
for (const { sql } of schema) out.push(`${sql.replace(/\s+/g, ' ').trim()};`);

const counts = {};
for (const table of tables) {
  const rows = all(`select * from "${table}"`);
  counts[table] = rows.length;
  if (!contentTables.includes(table)) out.push(`DELETE FROM "${table}";`);
  for (const row of rows) {
    const columns = Object.keys(row);
    out.push(
      `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map((c) => quote(row[c])).join(', ')});`,
    );
  }
}

const target = new URL('../../migration/data/content.sql', import.meta.url)
  .pathname;
writeFileSync(target, `${out.join('\n')}\n`);
console.log(counts);
console.log(
  `${out.length} statements, longest ${Math.max(...out.map((s) => s.length))} characters, written to ${target}`,
);
