#!/usr/bin/env node
/**
 * Gives every photo in a new story its own page in the photo catalogue. Reads
 * the story made by build-story.mjs, and the original files for their camera
 * details (macOS only: uses mdls and sips). Photos that already have a page
 * are skipped, so it is safe to run twice.
 *
 *   node scripts/content/add-photo-pages.mjs <post.json> <folder of originals> "<place>"
 *   ... --write            make the pages (otherwise it only lists them)
 *   ... --url=<site>       default: https://callum.co.uk
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [postFile, folder, place] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const URL_ =
  process.argv.find((a) => a.startsWith('--url='))?.slice(6) ??
  'https://callum.co.uk';
const write = process.argv.includes('--write');
if (!postFile || !folder) {
  console.error('Usage: add-photo-pages.mjs <post.json> <folder of originals> "<place>" [--write]');
  process.exit(1);
}

const emdash = (...args) =>
  JSON.parse(
    execFileSync('npx', ['emdash', ...args, '--json', '--url', URL_], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 5e7,
    }),
  );

const slugify = (text) => {
  const words = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .split('-');
  let slug = '';
  for (const word of words) {
    if (slug && (slug + word).length > 60) break;
    slug += (slug ? '-' : '') + word;
  }
  return slug;
};

const hex = (rgb) => {
  const parts = rgb?.match(/\d+/g);
  return parts
    ? '#' + parts.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')
    : undefined;
};

// Camera details straight from the original file.
function details(file) {
  const path = join(folder, file);
  const names = ['AcquisitionModel', 'FocalLength35mm', 'FNumber', 'ExposureTimeSeconds', 'ISOSpeed', 'Latitude', 'Longitude'];
  const out = execFileSync('mdls', [...names.flatMap((n) => ['-name', `kMDItem${n}`]), path], { encoding: 'utf8' });
  const v = Object.fromEntries(
    [...out.matchAll(/kMDItem(\w+)\s+=\s+(.+)/g)].map(([, k, val]) => [k, val === '(null)' ? undefined : val.replace(/^"|"$/g, '')]),
  );
  // The time on the camera's own clock, kept as written.
  const taken = execFileSync('sips', ['-g', 'creation', path], { encoding: 'utf8' })
    .match(/creation: (\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/);
  const exposure = Number(v.ExposureTimeSeconds);
  const settings = [
    v.FocalLength35mm && `${Math.round(v.FocalLength35mm)}mm`,
    v.FNumber && `f/${Number(v.FNumber)}`,
    exposure && (exposure >= 1 ? `${exposure}s` : `1/${Math.round(1 / exposure)}s`),
    v.ISOSpeed && `ISO ${Math.round(v.ISOSpeed)}`,
  ].filter(Boolean);
  return {
    taken_on: taken ? `${taken[1]}-${taken[2]}-${taken[3]}T${taken[4]}.000Z` : undefined,
    camera: v.AcquisitionModel,
    settings: settings.length ? settings.join(', ') : undefined,
    latitude: v.Latitude ? Number(v.Latitude) : undefined,
    longitude: v.Longitude ? Number(v.Longitude) : undefined,
  };
}

// Every photo the story uses, in reading order, with its first caption.
const post = JSON.parse(readFileSync(postFile, 'utf8'));
const uses = new Map();
const note = (image, caption) => {
  if (!image?.id) return;
  const seen = uses.get(image.id);
  if (!seen) uses.set(image.id, { image, caption });
  else if (!seen.caption && caption) seen.caption = caption;
};
note(post.main_image);
for (const block of post.body ?? [])
  for (const use of block.image ? [block] : (block.images ?? [])) note(use.image, use.caption);

// Pages that exist already, by the photo they show and by address.
const existing = [];
for (let cursor; ; ) {
  const page = emdash('content', 'list', 'photos', '--limit', '100', ...(cursor ? ['--cursor', cursor] : []));
  existing.push(...page.items);
  cursor = page.nextCursor;
  if (!cursor) break;
}
const slugs = new Set(existing.map((p) => p.slug));
const shown = new Set(existing.map((p) => p.data?.image?.id).filter(Boolean));

let made = 0;
for (const { image, caption } of uses.values()) {
  if (shown.has(image.id)) continue;
  const title = caption || image.alt || image.filename;
  const base = slugify(title);
  let slug = base;
  for (let n = 2; slugs.has(slug); n++) slug = `${base}-${n}`;
  slugs.add(slug);

  const data = {
    title,
    image,
    alt: image.alt,
    place: place || undefined,
    placeholder_colour: hex(image.dominantColor),
    ...details(image.filename),
  };
  made++;
  console.log(`/photos/${slug}  ${data.camera ?? ''}  ${data.settings ?? ''}  ${data.taken_on ?? ''}`);
  if (write) emdash('content', 'create', 'photos', '--slug', slug, '--data', JSON.stringify(data));
}
console.log(`\n${uses.size} photos in the story, ${made} ${write ? 'pages made' : 'pages to make'}.`);
