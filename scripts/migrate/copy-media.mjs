#!/usr/bin/env node
/**
 * The way round the Workers Free plan, part two: put each original photo
 * straight into the production R2 bucket under the name the local EmDash site
 * gave it, using wrangler. Run before copy-sql's file is applied, so the
 * library never points at a photo that is not there.
 *
 * It notes each finished upload in migration/data/media-copied.json and skips
 * those on a second run.
 *
 *   node scripts/migrate/copy-media.mjs
 */
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);
const DATA = new URL('../../migration/data/', import.meta.url).pathname;
const BUCKET = 'callum-media';
const read = (name, fallback) => {
  try {
    return JSON.parse(readFileSync(`${DATA}${name}`, 'utf8'));
  } catch {
    if (fallback) return fallback;
    throw new Error(`Could not read migration/data/${name}`);
  }
};

const load = read('load.json');
const state = read('state.json');
const done = read('media-copied.json', {});

const queue = load.media.filter((item) => !done[item.assetId]);
console.log(
  `${load.media.length - queue.length} already copied, ${queue.length} to go.`,
);

let finished = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let item; (item = queue.shift()); ) {
      const key = state.media[item.assetId].storageKey;
      for (let attempt = 1; ; attempt++) {
        try {
          await run(
            'npx',
            [
              'wrangler',
              'r2',
              'object',
              'put',
              `${BUCKET}/${key}`,
              '--remote',
              '--file',
              `${DATA}sanity/files/${item.file}`,
              '--content-type',
              item.mimeType,
            ],
            {
              env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
              maxBuffer: 1e7,
            },
          );
          break;
        } catch (error) {
          if (attempt === 5)
            throw new Error(
              `${key}: ${String(error.stderr || error.message).slice(-300)}`,
            );
          await new Promise((r) => setTimeout(r, 3000 * attempt));
        }
      }
      done[item.assetId] = key;
      writeFileSync(`${DATA}media-copied.json`, JSON.stringify(done, null, 2));
      if (++finished % 10 === 0) console.log(`  ${finished} copied`);
    }
  }),
);
console.log(
  `Done: ${Object.keys(done).length} of ${load.media.length} photos are in ${BUCKET}.`,
);
