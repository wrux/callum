#!/usr/bin/env node
/**
 * Adds new photos to the live media library without asking the Worker to
 * process them, which the Workers Free plan's time limit does not allow for
 * large originals.
 *
 * For each photo in a manifest it: uploads it to the local EmDash site (which
 * measures it and makes its loading blur), copies the original straight into
 * the production bucket under the same name, and writes the library row as SQL
 * for the production database. Run it with the local dev server up.
 *
 *   node scripts/content/add-photos.mjs <folder> <manifest.json> <production admin user id>
 *   npx wrangler d1 execute callum --remote --file <folder of manifest>/media.sql
 *
 * The manifest is a list of { file, alt }. The result, with each photo's new
 * library value, is written next to it as media.json.
 */
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { EmDashClient } from 'emdash/client';
import sharp from 'sharp';

const run = promisify(execFile);
const [folder, manifestPath, adminId] = process.argv.slice(2);
if (!folder || !manifestPath || !adminId) {
  console.error(
    'Usage: add-photos.mjs <folder> <manifest.json> <production admin user id>',
  );
  process.exit(1);
}
const LOCAL = 'http://localhost:4322';
const BUCKET = 'callum-media';
const out = dirname(manifestPath);
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const done = (() => {
  try {
    return JSON.parse(readFileSync(join(out, 'media.json'), 'utf8'));
  } catch {
    return {};
  }
})();
const client = new EmDashClient({ baseUrl: LOCAL, devBypass: true });
const quote = (v) =>
  v === null || v === undefined
    ? 'NULL'
    : typeof v === 'number'
      ? String(v)
      : `'${String(v).replaceAll("'", "''")}'`;

for (const { file, alt } of manifest) {
  if (done[file]) continue;
  const bytes = readFileSync(join(folder, file));
  // Width and height as the photo is seen, after the camera's rotation flag.
  const { info } = await sharp(bytes)
    .rotate()
    .toBuffer({ resolveWithObject: true });
  const thumbnail = await sharp(bytes)
    .rotate()
    .resize(128, 128, { fit: 'inside' })
    .jpeg({ quality: 70 })
    .toBuffer();

  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'image/jpeg' }), file);
  form.append(
    'thumbnail',
    new Blob([thumbnail], { type: 'image/jpeg' }),
    'thumbnail.jpg',
  );
  form.append('width', String(info.width));
  form.append('height', String(info.height));
  form.append('deduplicate', 'false');
  if (alt) form.append('alt', alt);
  const res = await client.transport.fetch(
    new Request(`${LOCAL}/_emdash/api/media`, { method: 'POST', body: form }),
  );
  if (!res.ok)
    throw new Error(
      `${file}: ${res.status} ${(await res.text()).slice(0, 300)}`,
    );
  const item = (await res.json()).data.item;

  await run(
    'npx',
    [
      'wrangler',
      'r2',
      'object',
      'put',
      `${BUCKET}/${item.storageKey}`,
      '--remote',
      '--file',
      join(folder, file),
      '--content-type',
      'image/jpeg',
    ],
    {
      env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
      maxBuffer: 1e7,
    },
  );

  done[file] = item;
  writeFileSync(join(out, 'media.json'), JSON.stringify(done, null, 2));
  console.log(`${file} -> ${item.storageKey} (${info.width}x${info.height})`);
}

// The library rows, read back from the local database's own record of them.
const rows = [];
for (const item of Object.values(done)) {
  const row = {
    id: item.id,
    filename: item.filename,
    mime_type: item.mimeType,
    size: item.size,
    width: item.width,
    height: item.height,
    alt: item.alt,
    caption: item.caption,
    storage_key: item.storageKey,
    content_hash: item.contentHash,
    blurhash: item.blurhash,
    dominant_color: item.dominantColor,
    status: item.status,
    created_at: item.createdAt,
    author_id: adminId,
  };
  const columns = Object.keys(row).filter(
    (c) => row[c] !== null && row[c] !== undefined,
  );
  rows.push(
    `INSERT OR IGNORE INTO "media" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map((c) => quote(row[c])).join(', ')});`,
  );
}
writeFileSync(join(out, 'media.sql'), `${rows.join('\n')}\n`);
console.log(`${rows.length} library rows written to ${join(out, 'media.sql')}`);
