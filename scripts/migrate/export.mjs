#!/usr/bin/env node
/**
 * Step 1 of the Sanity to EmDash migration: copy everything out of Sanity.
 *
 * Reads every published document and every image file from the `staging`
 * dataset into migration/data/sanity/. It changes nothing in Sanity. Run it
 * again at any time: files already here and correct are skipped.
 *
 * Sanity only hands out an untouched original to a signed-in request. Signed
 * out, it serves a recompressed copy with the camera data removed. So:
 *
 *   npx sanity login                    (once)
 *   npm run migrate:export              the real thing: untouched originals,
 *                                       each checked against Sanity's checksum
 *   npm run migrate:export -- --stand-in   signed out: recompressed copies, good
 *                                       enough to rehearse the import, never
 *                                       for the real one
 *
 * files.json records which kind each file is; the load step refuses stand-ins
 * unless told to accept them.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { setDefaultAutoSelectFamily } from 'node:net';
import { join } from 'node:path';

// Node's IPv6/IPv4 race stalls or resets connections to Sanity on this network
// (the same workaround astro.config.mjs carries).
setDefaultAutoSelectFamily(false);

const PROJECT = 'kx8fng11';
const DATASET = 'staging';
const API = `https://${PROJECT}.apicdn.sanity.io/v2024-01-01/data/query/${DATASET}`;
const OUT = new URL('../../migration/data/sanity/', import.meta.url).pathname;
const FILES = join(OUT, 'files');
const CONCURRENCY = 6;

async function query(groq) {
  // The connection to Sanity drops now and then on this network, so try a few times.
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${API}?query=${encodeURIComponent(groq)}`);
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      return (await res.json()).result;
    } catch (error) {
      if (attempt === 5)
        throw new Error(`Sanity query failed: ${error.message}`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

const sha1 = (bytes) => createHash('sha1').update(bytes).digest('hex');

async function download(asset) {
  const path = join(FILES, `${asset._id}.${asset.extension}`);
  const existing = await readFile(path).catch(() => null);
  if (existing) {
    const original = sha1(existing) === asset.sha1hash;
    // An original is always kept. A stand-in is kept only in stand-in mode.
    if (original || !token) {
      manifest[asset._id] = { original, size: existing.length };
      return 'kept';
    }
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const res = token
        ? await fetch(`${asset.url}?dlRaw=true`, {
            headers: { Authorization: `Bearer ${token}` },
          })
        : await fetch(asset.url);
      if (!res.ok) throw new Error(`${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      // Sanity names a file by the SHA-1 of its contents, so this proves the copy.
      const original = sha1(bytes) === asset.sha1hash;
      if (token && !original) throw new Error('checksum mismatch');
      await writeFile(path, bytes);
      manifest[asset._id] = { original, size: bytes.length };
      return 'downloaded';
    } catch (error) {
      if (attempt === 8) throw new Error(`${asset._id}: ${error.message}`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

// `sanity exec --with-user-token` (which `npm run migrate:export` uses) passes
// the signed-in user's token to this script; nothing is read from disk here.
const standIn = process.argv.includes('--stand-in');
let token = process.env.SANITY_AUTH_TOKEN;
if (!token && !standIn) {
  try {
    const { getCliClient } = await import('sanity/cli');
    token = getCliClient().config().token;
  } catch {}
}
if (!token && !standIn) {
  console.error(
    'Not signed in to Sanity. Run `npx sanity login`, or pass --stand-in to rehearse with recompressed copies.',
  );
  process.exit(1);
}
if (standIn) token = undefined;
const manifest = {};

await mkdir(FILES, { recursive: true });

// Everything a signed-out reader can see: published documents and image files.
const documents = await query(
  '*[!(_id in path("drafts.**"))] | order(_type asc, _id asc)',
);
await writeFile(
  join(OUT, 'documents.json'),
  JSON.stringify(documents, null, 2),
);

const counts = {};
for (const doc of documents) counts[doc._type] = (counts[doc._type] ?? 0) + 1;
console.log('Documents by type:', counts);

const assets = documents.filter((d) => d._type === 'sanity.imageAsset');
const totalMB = (assets.reduce((sum, a) => sum + a.size, 0) / 1e6).toFixed(0);
console.log(`Image files: ${assets.length} (${totalMB} MB)`);

const queue = [...assets];
const tally = { kept: 0, downloaded: 0 };
let done = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (let asset; (asset = queue.shift()); ) {
      tally[await download(asset)]++;
      if (++done % 25 === 0) console.log(`  ${done} / ${assets.length}`);
    }
  }),
);
console.log(
  `Files: ${tally.downloaded} downloaded, ${tally.kept} already here.`,
);

await writeFile(join(OUT, 'files.json'), JSON.stringify(manifest, null, 2));
const originals = Object.values(manifest).filter((f) => f.original).length;
console.log(
  `On disk: ${Object.keys(manifest).length} of ${assets.length} files, ${originals} untouched originals.`,
);
if (originals < assets.length)
  console.log(
    'The rest are stand-ins: fine for a rehearsal, not for the real import.',
  );
if (Object.keys(manifest).length !== assets.length) process.exit(1);
