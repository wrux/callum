#!/usr/bin/env node
/**
 * After captions change in a story, gives each photo's own page the new
 * wording. A photo's title started life as its caption; where the title still
 * matches no caption but the photo now has one, the title follows the caption.
 * Titles that were never a caption are left alone.
 *
 *   node scripts/content/sync-photo-titles.mjs            show what would change
 *   node scripts/content/sync-photo-titles.mjs --write
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const URL_ =
  process.argv.find((a) => a.startsWith('--url='))?.slice(6) ??
  'https://preview.callum.co.uk';
const write = process.argv.includes('--write');
const root = new URL('../../', import.meta.url).pathname;
const emdash = (...args) =>
  JSON.parse(
    execFileSync('npx', ['emdash', ...args, '--json', '--url', URL_], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 5e7,
    }),
  );

// What each photo's title was when it was imported, and whether that came from a caption.
const load = JSON.parse(
  readFileSync(`${root}migration/data/load.json`, 'utf8'),
);
const state = JSON.parse(
  readFileSync(`${root}migration/data/state.json`, 'utf8'),
);
const original = new Map(
  load.photos.map((p) => [state.media[p.assetId].id, p]),
);
const oldCaptions = new Set(
  load.posts
    .flatMap((post) =>
      post.body.flatMap((b) => [
        b.caption,
        ...(b.images ?? []).map((i) => i.caption),
      ]),
    )
    .filter(Boolean),
);

// The caption each photo has now, first use wins.
const captions = new Map();
for (const { slug } of emdash('content', 'list', 'posts', '--limit', '100')
  .items) {
  const post = emdash('content', 'get', 'posts', slug, '--raw');
  for (const block of post.data.body ?? []) {
    for (const use of block.image ? [block] : (block.images ?? [])) {
      if (use.caption && !captions.has(use.image.id))
        captions.set(use.image.id, use.caption);
    }
  }
}

let changed = 0;
for (const [mediaId, photo] of original) {
  const caption = captions.get(mediaId);
  if (!caption || caption === photo.title || !oldCaptions.has(photo.title))
    continue;
  changed++;
  console.log(`${photo.slug}: "${photo.title}" -> "${caption}"`);
  if (write) {
    const entry = emdash('content', 'get', 'photos', photo.slug, '--raw');
    if (entry.data.title === caption) continue;
    execFileSync(
      'npx',
      [
        'emdash',
        'content',
        'update',
        'photos',
        photo.slug,
        '--data',
        JSON.stringify({ title: caption }),
        '--rev',
        entry._rev,
        '--url',
        URL_,
      ],
      { stdio: 'ignore' },
    );
  }
}
console.log(
  `${changed} photo title(s) ${write ? 'updated' : 'would change (run with --write)'}.`,
);
