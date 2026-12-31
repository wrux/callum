import { getPostsByDate } from './posts';

export type Photo = {
  /** Short, stable id used in the photo's URL. */
  id: string;
  image: ImageWithMeta;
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
  story: {
    countries: string[];
    slug: string;
    title: string;
    year: string;
  };
};

type RawImage = {
  asset?: {
    _id?: string;
    alt?: string;
    metadata?: {
      background?: string;
      dimensions?: { height?: number; width?: number };
      exif?: Record<string, any>;
      location?: { lat?: number; lng?: number };
    };
    originalFilename?: string;
    title?: string;
  };
  place?: string;
  takenOn?: string;
};

/** Sanity asset ids look like `image-<hash>-<width>x<height>-<format>`. */
export const photoIdFromAsset = (assetId?: string) =>
  assetId?.split('-')[1]?.slice(0, 12) ?? '';

// "Metro-station-in-Pyongyang.jpg" -> "Metro station in Pyongyang"
const titleFromFilename = (filename?: string) => {
  const name = (filename ?? '')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Camera-style names (IMG_1234, DSC01234, a bare number) say nothing.
  return /^(img|dsc|dscf|pxl|photo|image)?\s*\d+$/i.test(name) ? '' : name;
};

const describeCamera = (exif?: Record<string, any>) =>
  exif?.LensModel?.replace(/\s+back.*$/i, '') || undefined;

const describeSettings = (exif?: Record<string, any>) => {
  if (!exif) {
    return undefined;
  }

  const parts = [
    exif.FocalLengthIn35mmFormat && `${exif.FocalLengthIn35mmFormat}mm`,
    exif.FNumber && `f/${exif.FNumber}`,
    exif.ExposureTime &&
      (exif.ExposureTime >= 1
        ? `${exif.ExposureTime}s`
        : `1/${Math.round(1 / exif.ExposureTime)}s`),
    exif.ISO && `ISO ${exif.ISO}`,
  ].filter(Boolean);

  return parts.length > 0 ? parts.join(', ') : undefined;
};

let photosPromise: Promise<Photo[]> | undefined;

/**
 * Every photo used in a story, newest story first and in the order it
 * appears. A photo used twice is listed once, where it first appears.
 */
export const getPhotos = () => {
  photosPromise ??= (async () => {
    const posts = await getPostsByDate();
    const photos = new Map<string, Photo>();

    posts.forEach((post) => {
      const story = {
        countries: (post.countries ?? [])
          .map((country) => country.name)
          .filter(Boolean),
        slug: post.slug,
        title: post.title,
        year: post.publishedAt
          ? String(new Date(post.publishedAt).getFullYear())
          : '',
      };

      const add = (image?: RawImage, caption?: string) => {
        const asset = image?.asset;
        const id = photoIdFromAsset(asset?._id);
        const width = asset?.metadata?.dimensions?.width;
        const height = asset?.metadata?.dimensions?.height;

        if (!id || !width || !height) {
          return;
        }

        const existing = photos.get(id);

        if (existing) {
          // Keep the first appearance, but borrow a caption if it had none.
          if (!existing.caption && caption) {
            existing.caption = caption;
            existing.title = caption;
          }
          return;
        }

        const exif = asset.metadata?.exif;
        const location = asset.metadata?.location;
        const title =
          caption ||
          asset.title ||
          asset.alt ||
          titleFromFilename(asset.originalFilename) ||
          `Photo from ${post.title}`;

        photos.set(id, {
          id,
          image: image as ImageWithMeta,
          title,
          alt: asset.alt || caption || title,
          caption,
          width,
          height,
          ratio: width / height,
          background: asset.metadata?.background,
          place: image?.place,
          takenOn: image?.takenOn || exif?.DateTimeOriginal,
          camera: describeCamera(exif),
          settings: describeSettings(exif),
          location:
            location?.lat != null && location?.lng != null
              ? { lat: location.lat, lng: location.lng }
              : undefined,
          story,
        });
      };

      add(post.mainImage as RawImage);

      ((post.content ?? []) as any[]).forEach((block) => {
        if (block?._type === 'imageBlock') {
          add(block.image, block.caption);
        } else if (Array.isArray(block?.images)) {
          block.images.forEach((item: any) => add(item?.image, item?.caption));
        }
      });
    });

    return [...photos.values()];
  })();

  return photosPromise;
};

export type PhotoTrip = {
  photos: Photo[];
  story: Photo['story'];
};

/** The catalogue grouped by story, newest story first. */
export const getPhotoTrips = async () => {
  const trips: PhotoTrip[] = [];

  (await getPhotos()).forEach((photo) => {
    const last = trips[trips.length - 1];

    if (last && last.story.slug === photo.story.slug) {
      last.photos.push(photo);
    } else {
      trips.push({ story: photo.story, photos: [photo] });
    }
  });

  return trips;
};
