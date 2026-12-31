import { defineField, type ImageOptions } from 'sanity';

/**
 * Shared by every image field on the site, so each photo can appear in the
 * photo catalogue with the same details.
 *
 * `metadata` tells Sanity what to read from a file when it is uploaded. Camera
 * details (exif) and GPS position (location) are only read at upload, so
 * photos uploaded before this was set keep whatever they already had.
 */
export const photoOptions: ImageOptions = {
  hotspot: true,
  metadata: ['exif', 'location', 'lqip', 'palette'],
};

/**
 * Optional details to fill in by hand. They win over anything read from the
 * file, and are the only source for older photos that carry no camera data.
 */
export const photoFields = [
  defineField({
    name: 'place',
    type: 'string',
    title: 'Place',
    description:
      'Where the photo was taken, as you would say it: "Old Town, Damascus".',
  }),
  defineField({
    name: 'takenOn',
    type: 'date',
    title: 'Taken on',
    description:
      'Leave empty to use the date stored in the photo, when it has one.',
  }),
];
