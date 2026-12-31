#!/usr/bin/env node
/**
 * Step 4 of the Sanity to EmDash migration: check what was loaded.
 *
 * Counts what is in the local EmDash site and compares it with the report the
 * transform step wrote, then compares every stored photo with the file that was
 * uploaded (and, for an untouched original, with Sanity's own checksum).
 *
 *   npm run migrate:verify
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { EmDashClient } from 'emdash/client';

const DATA = new URL('../../migration/data/', import.meta.url).pathname;
const BASE = (
  process.argv.find((a) => a.startsWith('--url='))?.slice(6) ??
  'http://localhost:4322'
).replace(/\/$/, '');
const json = async (name) =>
  JSON.parse(await readFile(`${DATA}${name}`, 'utf8'));

const [report, load, state, files] = await Promise.all([
  json('report.json'),
  json('load.json'),
  json('state.json'),
  json('sanity/files.json'),
]);
const client = new EmDashClient({
  baseUrl: BASE,
  devBypass: /localhost|127\.0\.0\.1/.test(BASE),
});

async function everything(collection, status) {
  const items = [];
  let cursor;
  do {
    const page = await client.list(collection, { status, limit: 100, cursor });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  // A list may leave out long fields, so each entry is read in full.
  return Promise.all(
    items.map((item) => client.get(collection, item.id, { raw: true })),
  );
}

const [posts, photos, countries, leftovers] = await Promise.all([
  everything('posts', 'published'),
  everything('photos', 'published'),
  everything('countries', 'published'),
  everything('leftovers', 'draft'),
]);

const blocks = { text: 0, image: 0, image_row: 0, gallery: 0 };
let captions = 0;
let uses = 0;
for (const post of posts) {
  uses++; // the lead photo
  for (const block of post.data.body ?? []) {
    blocks[block._type]++;
    if (block._type === 'image') {
      uses++;
      if (block.caption) captions++;
    }
    for (const item of block.images ?? []) {
      uses++;
      if (item.caption) captions++;
    }
  }
}

const rows = [];
const check = (name, expected, actual) =>
  rows.push({ name, expected, actual, ok: expected === actual ? 'yes' : 'NO' });

check('Stories', report.posts, posts.length);
check('Countries', report.countries, countries.length);
check('Photo entries', report.photos, photos.length);
check('Places a photo is used', report.photoUses, uses);
check(
  'Blocks',
  report.blocks.total,
  Object.values(blocks).reduce((a, b) => a + b, 0),
);
for (const type of Object.keys(blocks))
  check(`  ${type} blocks`, report.blocks[type], blocks[type]);
check('Captions', report.captions, captions);
check(
  'Photos with alt text',
  report.photosWithAlt,
  photos.filter((p) => p.data.alt).length,
);
check(
  'Photos with a place',
  report.photosWithPlace,
  photos.filter((p) => p.data.place).length,
);
check(
  'Photos with camera details',
  report.photosWithCamera,
  photos.filter((p) => p.data.camera || p.data.settings).length,
);
check(
  'Photos with a date',
  report.photosWithDate,
  photos.filter((p) => p.data.taken_on).length,
);
check(
  'Photos with GPS',
  report.photosWithGps,
  photos.filter((p) => p.data.latitude != null).length,
);
check('Leftovers', report.leftovers, leftovers.length);
check(
  'Distinct photo addresses',
  report.photos,
  new Set(photos.map((p) => p.slug)).size,
);

// Slugs and dates, story by story.
const bySlug = new Map(posts.map((p) => [p.slug, p]));
let datesRight = 0;
for (const post of load.posts) {
  const stored = bySlug.get(post.slug);
  if (
    stored &&
    new Date(stored.publishedAt).getTime() ===
      new Date(post.publishedAt).getTime()
  )
    datesRight++;
}
check(
  'Stories with the same address and publish date',
  load.posts.length,
  datesRight,
);

// Media: every file in the library, byte for byte.
const library = [];
for (let cursor; ; ) {
  const page = await client.mediaList({ limit: 100, cursor });
  library.push(...page.items);
  cursor = page.nextCursor;
  if (!cursor) break;
}
const stored = new Map(library.map((m) => [m.id, m]));
let same = 0;
let originals = 0;
let focal = 0;
let placeholders = 0;
for (const item of load.media) {
  const record = stored.get(state.media[item.assetId]?.id);
  if (!record) continue;
  const bytes = await readFile(`${DATA}sanity/files/${item.file}`);
  const sha1 = createHash('sha1').update(bytes).digest('hex');
  if (record.contentHash === `sha1:${sha1}`) same++;
  if (files[item.assetId]?.original && sha1 === item.sha1) originals++;
  if (record.focalX != null) focal++;
  if (record.blurhash || record.dominantColor) placeholders++;
}
check('Photo files in the library', report.imageFiles, library.length);
check('Files stored byte for byte as uploaded', report.imageFiles, same);
check(
  'Files that are untouched Sanity originals',
  report.imageFiles,
  originals,
);
check('Photos with a focal point', report.focalPoints, focal);
check('Photos with a loading placeholder', report.imageFiles, placeholders);

console.table(rows);
const failed = rows.filter((row) => row.ok === 'NO');
if (failed.length) {
  console.error(`${failed.length} check(s) do not match.`);
  process.exitCode = 1;
} else console.log('Everything matches.');
