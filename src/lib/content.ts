/**
 * Everything the pages read from EmDash.
 *
 * EmDash answers one collection at a time, so the joins live here: a story
 * with its countries, a photo with the story it appears in, and the photo
 * catalogue grouped by trip.
 */
import {
  getContentSeo,
  getEmDashCollection,
  getEmDashEntry,
  type ContentEntry,
} from 'emdash';
import type { Photo as PhotoData, Post, PostBodyBlock } from '../../emdash-env';

/** A photo as a post or block stores it: the media library item and its size. */
export type Picture = Post['main_image'];

export type StoryCountry = { code?: string; name: string; slug: string };

export type Story = {
  /** EmDash's own id for the entry. */
  id: string;
  slug: string;
  title: string;
  excerpt?: string;
  /** The title and description written for search results, when the story has them. */
  searchTitle?: string;
  searchDescription?: string;
  image: Picture;
  countries: StoryCountry[];
  publishedAt: Date;
  year: string;
  /** Minutes, from the length of the text. */
  readingTime: number;
  body: PostBodyBlock[];
};

export type Photo = {
  /** The readable part of the photo's address: /photos/<slug>. */
  slug: string;
  /** The 12-character id the address used before; it redirects to the slug. */
  legacyId?: string;
  image: Picture;
  title: string;
  alt: string;
  caption?: string;
  width: number;
  height: number;
  ratio: number;
  /** Dominant colour, shown while the photo loads. */
  background?: string;
  place?: string;
  takenOn?: string;
  camera?: string;
  settings?: string;
  location?: { lat: number; lng: number };
  story: Pick<Story, 'slug' | 'title' | 'year'> & { countries: string[] };
};

export type PhotoTrip = { photos: Photo[]; story: Photo['story'] };

export type Site = {
  /** Every published story, newest first. */
  stories: Story[];
  /** Every photo used in a story: newest story first, in reading order, each listed once. */
  photos: Photo[];
  /** The catalogue grouped by story. */
  trips: PhotoTrip[];
  /** A photo by its media library id, to link a photo in a story to its page. */
  photoByMedia: Map<string, Photo>;
};

const PAGE_SIZE = 100;

async function all<T extends 'posts' | 'photos'>(
  type: T,
  orderBy?: Record<string, 'asc' | 'desc'>,
) {
  const found: ContentEntry<T extends 'posts' ? Post : PhotoData>[] = [];
  let cursor: string | undefined;
  do {
    const { entries, nextCursor, error } = await getEmDashCollection(type, {
      status: 'published',
      limit: PAGE_SIZE,
      cursor,
      ...(orderBy && { orderBy }),
    });
    if (error) throw error;
    found.push(...(entries as typeof found));
    cursor = nextCursor;
  } while (cursor);
  return found;
}

// Assumes 5 characters a word and 180 words a minute, as the site always has.
function readingTime(body: PostBodyBlock[]) {
  let characters = 0;
  for (const block of body) {
    if (block._type !== 'text') continue;
    for (const paragraph of (block.content ?? []) as any[]) {
      characters += 2;
      for (const span of paragraph.children ?? [])
        characters += span.text?.length ?? 0;
    }
  }
  return Math.round(characters / 5 / 180);
}

/** Every photo in a story, in reading order, with the caption beside it. */
export function picturesIn(story: Pick<Story, 'body' | 'image'>) {
  const found: { caption?: string; image: Picture }[] = [
    { image: story.image },
  ];
  for (const block of story.body) {
    if (block._type === 'image')
      found.push({ image: block.image, caption: block.caption });
    else if (block._type === 'image_row' || block._type === 'gallery') {
      for (const item of block.images ?? [])
        found.push({ image: item.image, caption: item.caption });
    }
  }
  return found.filter((entry) => entry.image?.id);
}

async function loadSite(): Promise<Site> {
  const [posts, photoEntries] = await Promise.all([
    all('posts', { published_at: 'desc', created_at: 'desc' }),
    all('photos'),
  ]);

  const stories: Story[] = await Promise.all(
    posts.map(async (post) => {
      const { entry, error } = await getEmDashEntry('posts', post.id, {
        references: { countries: true },
      });
      if (error) throw error;
      const publishedAt = post.data.publishedAt ?? post.data.createdAt;
      const body = (post.data.body ?? []) as PostBodyBlock[];
      const seo = entry ? getContentSeo(entry) : undefined;
      return {
        id: post.data.id,
        slug: post.id,
        title: post.data.title,
        excerpt: post.data.excerpt,
        searchTitle: seo?.title || undefined,
        searchDescription: seo?.description || undefined,
        image: post.data.main_image,
        countries: (entry?.references?.countries.entries ?? []).map(
          (country) => ({
            code: country.data.country_code,
            name: country.data.name,
            slug: country.id,
          }),
        ),
        publishedAt,
        year: String(publishedAt.getFullYear()),
        readingTime: readingTime(body),
        body,
      };
    }),
  );

  const entryByMedia = new Map(
    photoEntries.map((entry) => [entry.data.image?.id, entry]),
  );
  const photoByMedia = new Map<string, Photo>();

  for (const story of stories) {
    for (const { image, caption } of picturesIn(story)) {
      const existing = photoByMedia.get(image.id);
      if (existing) {
        // Keep the first appearance, but borrow a caption if it had none.
        existing.caption ||= caption;
        continue;
      }
      const data = entryByMedia.get(image.id)?.data;
      const width = image.width ?? 0;
      const height = image.height ?? 0;
      if (!width || !height) continue;
      // A photo added to a story with no entry of its own still gets a page.
      const title =
        data?.title || caption || image.alt || `Photo from ${story.title}`;
      photoByMedia.set(image.id, {
        slug: entryByMedia.get(image.id)?.id ?? image.id.toLowerCase(),
        legacyId: data?.legacy_id,
        image,
        title,
        alt: data?.alt || image.alt || caption || title,
        caption,
        width,
        height,
        ratio: width / height,
        background: data?.placeholder_colour || image.dominantColor,
        place: data?.place,
        takenOn: data?.taken_on,
        camera: data?.camera,
        settings: data?.settings,
        location:
          data?.latitude != null && data?.longitude != null
            ? { lat: data.latitude, lng: data.longitude }
            : undefined,
        story: {
          countries: story.countries.map((country) => country.name),
          slug: story.slug,
          title: story.title,
          year: story.year,
        },
      });
    }
  }

  const photos = [...photoByMedia.values()];
  const trips: PhotoTrip[] = [];
  for (const photo of photos) {
    const last = trips[trips.length - 1];
    if (last && last.story.slug === photo.story.slug) last.photos.push(photo);
    else trips.push({ story: photo.story, photos: [photo] });
  }

  return { stories, photos, trips, photoByMedia };
}

// One load per request: the layout and the page both read it. Nothing is kept
// between requests, which the Workers runtime does not allow for promises.
const cache = new WeakMap<object, Promise<Site>>();

/** The whole site's content. Pass `Astro.locals` so one request loads it once. */
export function getSite(locals: object): Promise<Site> {
  let site = cache.get(locals);
  if (!site) {
    site = loadSite();
    cache.set(locals, site);
    // Don't keep a failed load for the rest of the request.
    site.catch(() => cache.delete(locals));
  }
  return site;
}

/** Cache key for `getStaticPaths`, which runs without request locals. */
export const buildLocals = {};

/** The text alternative for a photo wherever it is drawn. */
export const altFor = (site: Site, image: Picture, caption?: string) =>
  site.photoByMedia.get(image.id)?.alt || image.alt || caption || '';
