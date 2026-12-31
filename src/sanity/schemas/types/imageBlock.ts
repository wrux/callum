import { Image } from '@phosphor-icons/react';
import { defineField, defineType } from 'sanity';
import { photoFields, photoOptions } from '../objects/photoFields';

const schema = defineType({
  type: 'object',
  name: 'imageBlock',
  title: 'Image',
  icon: Image,
  fields: [
    defineField({
      title: 'Image',
      name: 'image',
      type: 'image',
      options: photoOptions,
      fields: photoFields,
      validation: (rule) => rule.required(),
    }),
    defineField({
      title: 'Caption',
      name: 'caption',
      type: 'string',
    }),
  ],
  preview: {
    select: {
      media: 'image',
      title: 'caption',
    },
    prepare({ media, title = 'No Caption' }) {
      return {
        title,
        subtitle: 'Image Block',
        media: media || Image,
      };
    },
  },
});

export default schema;
