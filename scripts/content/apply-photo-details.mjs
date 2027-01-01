#!/usr/bin/env node
/**
 * Gives each photo's page the place and alt text drafted in
 * photo-details-draft.csv. Rows are matched to photos by the old Sanity asset
 * id. A place the sheet's note marks as a guess is left out; the alt text is
 * still applied.
 *
 *   node scripts/content/apply-photo-details.mjs            show what would change
 *   node scripts/content/apply-photo-details.mjs --write
 *   node scripts/content/apply-photo-details.mjs --url=<site>
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const URL_ =
  process.argv.find((a) => a.startsWith('--url='))?.slice(6) ??
  'https://callum.co.uk';
const write = process.argv.includes('--write');
const root = new URL('../../', import.meta.url).pathname;
// The live site now and then drops a request, so each call gets three tries.
const emdash = (...args) => {
  for (let attempt = 1; ; attempt++) {
    try {
      return JSON.parse(
        execFileSync('npx', ['emdash', ...args, '--json', '--url', URL_], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 5e7,
        }),
      );
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
};

// A small CSV reader: quoted fields, doubled quotes, commas and line breaks inside quotes.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (field += '"'), i++;
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') row.push(field), (field = '');
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field), rows.push(row), (row = []), (field = '');
    } else field += c;
  }
  if (field || row.length) row.push(field), rows.push(row);
  const [head, ...body] = rows;
  return body
    .filter((r) => r.length > 1)
    .map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

// Notes that mean the place was a guess and should wait for a yes.
const GUESS = /please confirm|^Assumed|^Possibly|^Could be|an earlier caption says/i;

const sheet = parseCsv(
  readFileSync(`${root}photo-details-draft.csv`, 'utf8').replace(/^\uFEFF/, ''),
);
const byAsset = new Map(sheet.map((row) => [row['Sanity asset'], row]));

const photos = [];
for (let cursor; ; ) {
  const page = emdash(
    'content', 'list', 'photos', '--limit', '100',
    ...(cursor ? ['--cursor', cursor] : []),
  );
  photos.push(...page.items);
  cursor = page.nextCursor;
  if (!cursor) break;
}

let changed = 0;
let heldPlaces = 0;
let unmatched = 0;
for (const photo of photos) {
  const entry = emdash('content', 'get', 'photos', photo.slug ?? photo.id, '--raw');
  const row = byAsset.get(entry.data.sanity_asset_id);
  if (!row) {
    unmatched++;
    continue;
  }
  const data = {};
  const alt = row['Draft alt text'];
  const place = row['Draft place'];
  if (alt && entry.data.alt !== alt) data.alt = alt;
  if (place && GUESS.test(row.Note)) heldPlaces++;
  else if (place && entry.data.place !== place) data.place = place;
  if (!Object.keys(data).length) continue;

  changed++;
  console.log(`${entry.slug}: ${Object.keys(data).join(' + ')}`);
  if (write)
    emdash(
      'content', 'update', 'photos', entry.id,
      '--data', JSON.stringify(data),
      '--rev', entry._rev,
    );
}

console.log(
  `\n${photos.length} photos, ${changed} ${write ? 'changed' : 'would change'}, ` +
    `${heldPlaces} guessed places held back, ${unmatched} not in the sheet.`,
);
