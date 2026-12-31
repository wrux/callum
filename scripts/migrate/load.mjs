#!/usr/bin/env node
/**
 * Step 3 of the Sanity to EmDash migration: load everything into EmDash.
 *
 * Reads migration/data/load.json (made by the transform step) and creates, in
 * the local EmDash site: the photos in the media library, then countries, the
 * `photos` entries, the stories and the leftovers.
 *
 * It only ever talks to a site on this machine, signed in through EmDash's
 * development bypass. Production gets its content from a site package made
 * from the checked local site, never from this script.
 *
 * It notes what it has made in migration/data/state.json, so running it again
 * adds nothing twice. To start over: stop the dev server, delete
 * .wrangler/state and migration/data/state.json, and start it again.
 *
 *   npm run dev                                 (in another terminal)
 *   npm run migrate:load
 *   npm run migrate:load -- --accept-stand-ins  rehearsal with recompressed photos
 */
import { readFile, writeFile } from 'node:fs/promises';
import { EmDashClient } from 'emdash/client';
import sharp from 'sharp';

const DATA = new URL('../../migration/data/', import.meta.url).pathname;
const BASE = (
  process.argv.find((a) => a.startsWith('--url='))?.slice(6) ??
  'http://localhost:4322'
).replace(/\/$/, '');
const acceptStandIns = process.argv.includes('--accept-stand-ins');

if (
  !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9.-]+\.localhost)(:\d+)?$/.test(
    BASE,
  )
) {
  console.error(
    `${BASE} is not on this machine. This script only loads a local site.`,
  );
  process.exit(1);
}

const readJson = async (name, fallback) => {
  try {
    return JSON.parse(await readFile(`${DATA}${name}`, 'utf8'));
  } catch (error) {
    if (fallback !== undefined) return fallback;
    throw new Error(
      `Could not read migration/data/${name}. Run the earlier steps first. (${error.message})`,
    );
  }
};

const load = await readJson('load.json');
const files = await readJson('sanity/files.json');
const state = await readJson('state.json', {
  media: {},
  countries: {},
  photos: {},
  posts: {},
  leftovers: {},
});
const saveState = () =>
  writeFile(`${DATA}state.json`, JSON.stringify(state, null, 2));

const standIns = load.media.filter((m) => !files[m.assetId]?.original).length;
if (standIns && !acceptStandIns) {
  console.error(
    `${standIns} of ${load.media.length} photo files are not untouched originals.\n` +
      'Sign in (`npx sanity login`) and run `npm run migrate:export` to fetch them,\n' +
      'or pass --accept-stand-ins to rehearse with what is here.',
  );
  process.exit(1);
}

const client = new EmDashClient({ baseUrl: BASE, devBypass: true });

/** A request the client has no method for, sent through its signed-in transport. */
async function api(method, path, body) {
  const isForm = body instanceof FormData;
  const res = await client.transport.fetch(
    new Request(`${BASE}/_emdash/api${path}`, {
      method,
      headers:
        isForm || body === undefined
          ? { 'X-EmDash-Request': '1' }
          : { 'Content-Type': 'application/json', 'X-EmDash-Request': '1' },
      body:
        body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    }),
  );
  const text = await res.text();
  if (!res.ok)
    throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text).data : undefined;
}

// -------------------------------------------------------------------- media

async function uploadPhoto(item) {
  const bytes = await readFile(`${DATA}sanity/files/${item.file}`);
  // EmDash skips the loading placeholder for large photos unless a small copy
  // comes with the upload, as its own admin sends.
  const thumbnail = await sharp(bytes)
    .rotate()
    .resize(128, 128, { fit: 'inside' })
    .jpeg({ quality: 70 })
    .toBuffer();

  const form = new FormData();
  form.append(
    'file',
    new Blob([bytes], { type: item.mimeType }),
    item.filename,
  );
  form.append(
    'thumbnail',
    new Blob([thumbnail], { type: 'image/jpeg' }),
    'thumbnail.jpg',
  );
  if (item.width && item.height) {
    form.append('width', String(item.width));
    form.append('height', String(item.height));
  }
  if (item.alt) form.append('alt', item.alt);
  // The same photo under two names stays two library items, as in Sanity.
  form.append('deduplicate', 'false');

  let { item: stored } = await api('POST', '/media', form);
  if (item.focal) {
    ({ item: stored } = await api('PUT', `/media/${stored.id}`, {
      focalX: item.focal.x,
      focalY: item.focal.y,
    }));
  }
  return stored;
}

let uploaded = 0;
const queue = load.media.filter((m) => !state.media[m.assetId]);
console.log(
  `Photos: ${load.media.length - queue.length} already in the library, ${queue.length} to upload.`,
);
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let item; (item = queue.shift()); ) {
      state.media[item.assetId] = await uploadPhoto(item);
      if (++uploaded % 20 === 0) {
        await saveState();
        console.log(`  ${uploaded} uploaded`);
      }
    }
  }),
);
await saveState();

/** What a post or block stores for a photo: the library item and what a page needs to draw it. */
function imageValue(ref) {
  const m = state.media[ref.$asset];
  if (!m) throw new Error(`No library item for ${ref.$asset}`);
  const value = {
    id: m.id,
    provider: 'local',
    alt: m.alt ?? undefined,
    width: m.width ?? undefined,
    height: m.height ?? undefined,
    filename: m.filename,
    mimeType: m.mimeType,
    blurhash: m.blurhash ?? undefined,
    dominantColor: m.dominantColor ?? undefined,
    focalX: m.focalX ?? undefined,
    focalY: m.focalY ?? undefined,
    meta: { storageKey: m.storageKey },
  };
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined),
  );
}

const clean = (data) =>
  Object.fromEntries(
    Object.entries(data).filter(
      ([, v]) => v !== undefined && v !== null && v !== '',
    ),
  );

/** Create one entry, once, and publish it unless it is to stay a draft. */
async function createOnce(
  bucket,
  key,
  collection,
  { status = 'published', ...input },
) {
  // An entry is noted as soon as it exists and again once it is published, so
  // a run that stops between the two picks up where it left off.
  let entry = state[bucket][key];
  if (typeof entry === 'string') entry = { id: entry, published: true };
  if (!entry) {
    const { item } = await api('POST', `/content/${collection}`, {
      ...input,
      data: clean(input.data),
    });
    entry = state[bucket][key] = { id: item.id, published: false };
    await saveState();
  }
  if (status === 'published' && !entry.published) {
    await api(
      'POST',
      `/content/${collection}/${entry.id}/publish`,
      input.publishedAt ? { publishedAt: input.publishedAt } : undefined,
    );
    entry.published = true;
    await saveState();
  }
  return entry.id;
}

// ---------------------------------------------------------------- countries

for (const country of load.countries) {
  await createOnce('countries', country.sanityId, 'countries', {
    slug: country.slug,
    createdAt: country.createdAt,
    publishedAt: country.createdAt,
    data: {
      name: country.name,
      country_code: country.country_code,
      description: country.description,
    },
  });
}
console.log(`Countries: ${Object.keys(state.countries).length}`);

// ------------------------------------------------------------------- photos

for (const photo of load.photos) {
  await createOnce('photos', photo.assetId, 'photos', {
    slug: photo.slug,
    publishedAt: photo.publishedAt,
    createdAt: photo.publishedAt,
    data: {
      title: photo.title,
      image: imageValue({ $asset: photo.assetId }),
      alt: photo.alt,
      place: photo.place,
      taken_on: photo.taken_on,
      camera: photo.camera,
      settings: photo.settings,
      latitude: photo.latitude,
      longitude: photo.longitude,
      placeholder_colour: photo.placeholder_colour,
      legacy_id: photo.legacy_id,
      sanity_asset_id: photo.sanity_asset_id,
    },
  });
}
console.log(`Photo entries: ${Object.keys(state.photos).length}`);

// -------------------------------------------------------------------- posts

const withImages = (block) => ({
  ...block,
  ...(block.image && { image: imageValue(block.image) }),
  ...(block.images && {
    images: block.images.map((item) => ({
      ...item,
      image: imageValue(item.image),
    })),
  }),
});

// Oldest first, so the admin's own ordering matches the order they were written.
for (const post of [...load.posts].reverse()) {
  await createOnce('posts', post.sanityId, 'posts', {
    slug: post.slug,
    publishedAt: post.publishedAt,
    createdAt: post.createdAt,
    references: {
      countries: post.countries.map((id) => state.countries[id].id),
    },
    data: {
      title: post.title,
      excerpt: post.excerpt,
      main_image: imageValue(post.main_image),
      body: post.body.map(withImages),
    },
  });
}
console.log(`Stories: ${Object.keys(state.posts).length}`);

// ---------------------------------------------------------------- leftovers

for (const leftover of load.leftovers) {
  await createOnce('leftovers', leftover.slug, 'leftovers', {
    slug: leftover.slug,
    status: 'draft',
    createdAt: leftover.createdAt,
    data: {
      title: leftover.title,
      kind: leftover.kind,
      image: leftover.image && imageValue(leftover.image),
      data: leftover.data,
    },
  });
}
console.log(`Leftovers: ${Object.keys(state.leftovers).length}`);
console.log(
  standIns
    ? `\nDone, as a rehearsal: ${standIns} photos are stand-ins.`
    : '\nDone.',
);
