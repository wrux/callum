import { getImage } from 'astro:assets';
import type { Picture } from './content';

// Where EmDash's media lives for this build (set in astro.config.mjs); empty in dev.
declare const __MEDIA_ORIGIN__: string;

type AstroLike = {
  locals: App.Locals;
  site?: URL;
  url: URL;
};

/** The stored original's address for a photo, as EmDash serves it. */
export function mediaUrl(image: Picture, astro: AstroLike): string {
  const storageKey = image?.meta?.storageKey as string | undefined;

  return (
    image?.src ||
    (storageKey && astro.locals.emdash?.getPublicMediaUrl?.(storageKey)) ||
    `/_emdash/api/media/file/${storageKey ?? image?.id}`
  );
}

/**
 * A 1200 × 630 picture for link previews, cut around the photo's focal point.
 * Returns nothing if it cannot be made, and the layout falls back to the
 * site's own share picture.
 */
export async function shareImage(astro: AstroLike, image?: Picture) {
  if (!image?.id) return undefined;

  try {
    const source = new URL(
      mediaUrl(image, astro),
      __MEDIA_ORIGIN__ || astro.url,
    );
    const position =
      image.focalX != null && image.focalY != null
        ? `${image.focalX * 100}% ${image.focalY * 100}%`
        : undefined;
    const { src } = await getImage({
      src: source.href,
      width: 1200,
      height: 630,
      fit: 'cover',
      format: 'jpeg',
      quality: 75,
      ...(position && { position }),
    });

    return new URL(src, astro.site ?? astro.url).href;
  } catch {
    return undefined;
  }
}
