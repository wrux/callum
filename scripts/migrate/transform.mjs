#!/usr/bin/env node
/**
 * Step 2 of the Sanity to EmDash migration: reshape the export for EmDash.
 *
 * Reads migration/data/sanity/documents.json and the approved rows of
 * photo-details-draft.csv, and writes migration/data/load.json (everything the
 * load step will create) and migration/data/report.json (the counts to check
 * afterwards). It touches no network and can be run again and again.
 *
 *   npm run migrate:transform
 */
import { readFile, writeFile } from 'node:fs/promises';

const DATA = new URL('../../migration/data/', import.meta.url).pathname;
const SHEET = new URL('../../photo-details-draft.csv', import.meta.url)
  .pathname;

const documents = JSON.parse(
  await readFile(`${DATA}sanity/documents.json`, 'utf8'),
);
const byType = (type) => documents.filter((d) => d._type === type);
const assets = new Map(byType('sanity.imageAsset').map((a) => [a._id, a]));
const unmapped = [];

// ---------------------------------------------------------------- the sheet

/** A small CSV reader: quoted cells, doubled quotes, commas and line breaks inside quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') ((cell += '"'), i++);
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') (row.push(cell), (cell = ''));
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) (row.push(cell), rows.push(row));
  const [header, ...body] = rows.filter((r) => r.some((v) => v.trim()));
  return body.map((r) =>
    Object.fromEntries(
      header.map((name, i) => [name.trim(), (r[i] ?? '').trim()]),
    ),
  );
}

const sheetText = (await readFile(SHEET, 'utf8').catch(() => '')).replace(
  /^\uFEFF/,
  '',
);
const sheet = new Map(
  parseCsv(sheetText).map((row) => [row['Sanity asset'], row]),
);
const approved = (assetId) =>
  /^y(es)?$/i.test(sheet.get(assetId)?.['Approve (y/n)'] ?? '');

// ------------------------------------------------------------------ helpers

const assetIdOf = (image) => image?.asset?._ref;
const shortId = (assetId) => assetId?.split('-')[1]?.slice(0, 12) ?? '';

const slugify = (text) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** A slug of whole words, no longer than `max` characters. */
const shortSlug = (text, max = 60) => {
  const slug = slugify(text);
  if (slug.length <= max) return slug;
  const cut = slug.slice(0, max);
  return cut.slice(0, cut.lastIndexOf('-') > 20 ? cut.lastIndexOf('-') : max);
};

// "Metro-station-in-Pyongyang.jpg" -> "Metro station in Pyongyang".
// Camera-style names (IMG_1234, DSC01234, a bare number) say nothing.
const titleFromFilename = (filename) => {
  const name = (filename ?? '')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /^(img|dsc|dscf|pxl|photo|image)?\s*\d+$/i.test(name) ? '' : name;
};

// The same two lines the photo page shows today (src/sanity/queries/photos.ts).
const describeCamera = (exif) =>
  exif?.LensModel?.replace(/\s+back.*$/i, '') || undefined;
const describeSettings = (exif) => {
  if (!exif) return undefined;
  const parts = [
    exif.FocalLengthIn35mmFormat && `${exif.FocalLengthIn35mmFormat}mm`,
    exif.FNumber && `f/${exif.FNumber}`,
    exif.ExposureTime &&
      (exif.ExposureTime >= 1
        ? `${exif.ExposureTime}s`
        : `1/${Math.round(1 / exif.ExposureTime)}s`),
    exif.ISO && `ISO ${exif.ISO}`,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : undefined;
};

// -------------------------------------------------------------------- posts

const sanityPosts = byType('post').sort(
  (a, b) =>
    new Date(b.publishedAt ?? b._createdAt) -
      new Date(a.publishedAt ?? a._createdAt) ||
    new Date(b._updatedAt) - new Date(a._updatedAt),
);

/** Every place a photo is used, in reading order, newest story first. */
const uses = [];
const focalPoints = new Map();
const captionOverrides = { applied: 0 };

function use(post, image, caption) {
  const assetId = assetIdOf(image);
  if (!assetId || !assets.has(assetId)) {
    unmapped.push(
      `${post.slug?.current}: a photo with no file (${assetId ?? 'no reference'})`,
    );
    return null;
  }
  // An approved row may carry a corrected caption.
  const row = sheet.get(assetId);
  if (
    caption &&
    approved(assetId) &&
    row['Your caption'] &&
    row['Your caption'] !== caption
  ) {
    caption = row['Your caption'];
    captionOverrides.applied++;
  }
  if (image.hotspot) {
    const point = { x: image.hotspot.x, y: image.hotspot.y };
    const earlier = focalPoints.get(assetId);
    if (earlier && (earlier.x !== point.x || earlier.y !== point.y)) {
      unmapped.push(
        `${assetId}: two different focal points; the first is kept`,
      );
    } else focalPoints.set(assetId, point);
  }
  const crop = image.crop;
  if (crop && (crop.top || crop.bottom || crop.left || crop.right)) {
    unmapped.push(
      `${post.slug?.current}: ${assetId} is cropped in Sanity; EmDash has no crop`,
    );
  }
  uses.push({ post, assetId, caption: caption || undefined });
  return { $asset: assetId };
}

const blockCounts = { text: 0, image: 0, image_row: 0, gallery: 0 };
let captions = 0;

function toBlock(post, block) {
  const items = (list) =>
    (list ?? [])
      .map((item) => {
        const image = use(post, item.image, item.caption);
        if (item.caption) captions++;
        return (
          image && {
            _key: item._key,
            image,
            ...(item.caption && { caption: item.caption }),
          }
        );
      })
      .filter(Boolean);

  switch (block._type) {
    case 'textBlock':
      blockCounts.text++;
      return { _type: 'text', _key: block._key, content: block.content ?? [] };
    case 'imageBlock': {
      blockCounts.image++;
      if (block.caption) captions++;
      const image = use(post, block.image, block.caption);
      return (
        image && {
          _type: 'image',
          _key: block._key,
          image,
          ...(block.caption && { caption: block.caption }),
        }
      );
    }
    case 'inlineImagesBlock':
      blockCounts.image_row++;
      return {
        _type: 'image_row',
        _key: block._key,
        images: items(block.images),
      };
    case 'imageGalleryBlock':
      blockCounts.gallery++;
      return {
        _type: 'gallery',
        _key: block._key,
        images: items(block.images),
      };
    default:
      unmapped.push(`${post.slug?.current}: unknown block type ${block._type}`);
      return null;
  }
}

const posts = sanityPosts.map((post) => ({
  sanityId: post._id,
  slug: post.slug?.current,
  title: post.title,
  excerpt: post.excerpt,
  // The lead photo is used first, as the catalogue lists it first.
  main_image: use(post, post.mainImage),
  countries: (post.countries ?? []).map((c) => c._ref),
  publishedAt: post.publishedAt ?? post._createdAt,
  createdAt: post._createdAt,
  body: (post.content ?? [])
    .map((block) => toBlock(post, block))
    .filter(Boolean),
}));

// ---------------------------------------------------------------- countries

const countries = byType('country').map((country) => ({
  sanityId: country._id,
  slug: country.slug?.current ?? slugify(country.name),
  name: country.name,
  country_code: country.countryCode,
  description: country.description,
  createdAt: country._createdAt,
}));

// ------------------------------------------------------------------- photos

const photos = new Map();
const takenSlugs = new Set();

for (const { post, assetId, caption } of uses) {
  const existing = photos.get(assetId);
  if (existing) {
    // Keep the first appearance, but borrow a caption if it had none.
    if (!existing.caption && caption) {
      existing.caption = caption;
      existing.title = caption;
    }
    continue;
  }
  const asset = assets.get(assetId);
  const row = approved(assetId) ? sheet.get(assetId) : undefined;
  const exif = asset.metadata?.exif;
  const location = asset.metadata?.location;
  const named =
    caption ||
    asset.title ||
    asset.altText ||
    titleFromFilename(asset.originalFilename);
  const title = named || `Photo from ${post.title}`;

  photos.set(assetId, {
    assetId,
    legacy_id: shortId(assetId),
    title,
    untitled: !named,
    caption,
    alt: row?.['Draft alt text'] || asset.altText || undefined,
    place: row?.['Draft place'] || undefined,
    taken_on: exif?.DateTimeOriginal,
    camera: describeCamera(exif),
    settings: describeSettings(exif),
    latitude: location?.lat,
    longitude: location?.lng,
    placeholder_colour: asset.metadata?.palette?.dominant?.background,
    sanity_asset_id: assetId,
    story: post.slug?.current,
    publishedAt: post.publishedAt ?? post._createdAt,
  });
}

// Slugs are made once titles are final (a caption borrowed from a later use
// changes the title), in catalogue order, so the first photo gets the plain slug.
// A photo with nothing to name it is numbered within its story: `chernobyl-3`.
for (const photo of photos.values()) {
  const untitled = photo.untitled && !photo.caption;
  const base =
    (untitled ? photo.story : shortSlug(photo.title)) || photo.legacy_id;
  let slug = untitled ? `${base}-1` : base;
  for (let n = 2; takenSlugs.has(slug); n++) slug = `${base}-${n}`;
  takenSlugs.add(slug);
  photo.slug = slug;
  delete photo.caption;
  delete photo.untitled;
}

// -------------------------------------------------------------------- media

const media = [...assets.values()].map((asset) => {
  const row = approved(asset._id) ? sheet.get(asset._id) : undefined;
  return {
    assetId: asset._id,
    file: `${asset._id}.${asset.extension}`,
    filename: asset.originalFilename || `${asset.assetId}.${asset.extension}`,
    mimeType: asset.mimeType,
    width: asset.metadata?.dimensions?.width,
    height: asset.metadata?.dimensions?.height,
    size: asset.size,
    sha1: asset.sha1hash,
    alt: row?.['Draft alt text'] || asset.altText || undefined,
    focal: focalPoints.get(asset._id),
    used: photos.has(asset._id),
  };
});

// ---------------------------------------------------------------- leftovers

// Moved so nothing is lost; the site shows none of it. Tidied up afterwards.
const referenced = (value, found = new Set()) => {
  if (Array.isArray(value)) value.forEach((v) => referenced(v, found));
  else if (value && typeof value === 'object') {
    if (typeof value._ref === 'string' && value._ref.startsWith('image-'))
      found.add(value._ref);
    Object.values(value).forEach((v) => referenced(v, found));
  }
  return found;
};

const leftovers = [
  ...['author', 'photograph'].flatMap((type) =>
    byType(type).map((doc) => ({
      slug: `${type}-${doc._id.slice(0, 8)}`,
      title: doc.name || doc.title || `${type} ${doc._id.slice(0, 8)}`,
      kind: type,
      image: [...referenced(doc)]
        .filter((id) => assets.has(id))
        .map((id) => ({ $asset: id }))[0],
      data: doc,
      createdAt: doc._createdAt,
    })),
  ),
  ...media
    .filter((m) => !m.used)
    .map((m) => ({
      slug: `unused-image-${shortId(m.assetId)}`,
      title: `Unused image: ${m.filename}`,
      kind: 'unused image',
      image: { $asset: m.assetId },
      data: {
        sanity_asset_id: m.assetId,
        title: assets.get(m.assetId).title,
        description: assets.get(m.assetId).description,
      },
      createdAt: assets.get(m.assetId)._createdAt,
    })),
];

// ------------------------------------------------------------------- report

const photoList = [...photos.values()];
const report = {
  posts: posts.length,
  countries: countries.length,
  countriesUsed: new Set(posts.flatMap((p) => p.countries)).size,
  postCountryLinks: posts.reduce((sum, p) => sum + p.countries.length, 0),
  imageFiles: media.length,
  photos: photoList.length,
  photoUses: uses.length,
  unusedImageFiles: media.filter((m) => !m.used).length,
  blocks: {
    total: Object.values(blockCounts).reduce((a, b) => a + b, 0),
    ...blockCounts,
  },
  captions,
  photosWithAlt: photoList.filter((p) => p.alt).length,
  photosWithPlace: photoList.filter((p) => p.place).length,
  photosWithCamera: photoList.filter((p) => p.camera || p.settings).length,
  photosWithDate: photoList.filter((p) => p.taken_on).length,
  photosWithGps: photoList.filter((p) => p.latitude != null).length,
  focalPoints: focalPoints.size,
  sheet: {
    rows: sheet.size,
    approved: [...sheet.keys()].filter(approved).length,
    captionsReplaced: captionOverrides.applied,
    rowsWithNoMatchingPhoto: [...sheet.keys()].filter((id) => !photos.has(id))
      .length,
  },
  leftovers: leftovers.length,
  unmapped,
};

await writeFile(
  `${DATA}load.json`,
  JSON.stringify(
    { media, countries, photos: photoList, posts, leftovers },
    null,
    2,
  ),
);
await writeFile(`${DATA}report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (unmapped.length) {
  console.error(
    `\n${unmapped.length} thing(s) could not be mapped. Read the list above before loading.`,
  );
  process.exitCode = 1;
}
