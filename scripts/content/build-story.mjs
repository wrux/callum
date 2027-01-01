#!/usr/bin/env node
/**
 * Turns a story draft written in docs/drafts/ into the data EmDash stores, for
 * a story whose photos were added with add-photos.mjs.
 *
 * The words come from the part of the draft between the two `---` lines. Photo
 * lines name the files, with an optional caption after each:
 *   [[photo a.jpg: caption]]
 *   [[row a.jpg: caption | b.jpg]]
 *   [[gallery a.jpg | b.jpg: caption | c.jpg]]
 *
 *   node scripts/content/build-story.mjs <draft.md> <media.json> <lead file> <out.json>
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [draftPath, mediaPath, leadFile, outPath] = process.argv.slice(2);
const draft = readFileSync(draftPath, 'utf8');
const media = JSON.parse(readFileSync(mediaPath, 'utf8'));
const [, story] = draft.split(/\n---\n/);
const title = draft.match(/^# (.+)$/m)[1];
const excerpt = draft.match(/\*\*Excerpt:\*\* (.+)$/m)[1];

const key = () => randomBytes(6).toString('hex');
const used = new Set();
const imageValue = (file) => {
  const m = media[file];
  if (!m) throw new Error(`No uploaded photo called ${file}`);
  used.add(file);
  const value = {
    id: m.id,
    provider: 'local',
    alt: m.alt ?? undefined,
    width: m.width,
    height: m.height,
    filename: m.filename,
    mimeType: m.mimeType,
    blurhash: m.blurhash ?? undefined,
    dominantColor: m.dominantColor ?? undefined,
    meta: { storageKey: m.storageKey },
  };
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined),
  );
};
const paragraph = (text, style) => ({
  _type: 'block',
  _key: key(),
  style,
  markDefs: [],
  children: [{ _type: 'span', _key: key(), marks: [], text }],
});

const body = [];
let text = null;
const flush = () => {
  if (text?.content.length) body.push(text);
  text = null;
};

for (const chunk of story
  .split(/\n{2,}/)
  .map((c) => c.trim())
  .filter(Boolean)) {
  const marker = chunk.match(/^\[\[(photo|row|gallery) (.+)\]\]$/);
  if (marker) {
    flush();
    const items = marker[2].split(' | ').map((entry) => {
      const [file, ...rest] = entry.split(': ');
      const caption = rest.join(': ').trim();
      return {
        _key: key(),
        image: imageValue(file.trim()),
        ...(caption && { caption }),
      };
    });
    if (marker[1] === 'photo') {
      const [{ image, caption }] = items;
      body.push({
        _type: 'image',
        _key: key(),
        image,
        ...(caption && { caption }),
      });
    } else
      body.push({
        _type: marker[1] === 'row' ? 'image_row' : 'gallery',
        _key: key(),
        images: items,
      });
    continue;
  }
  text ??= { _type: 'text', _key: key(), content: [] };
  const heading = chunk.match(/^(#{2,3}) (.+)$/);
  text.content.push(
    heading
      ? paragraph(heading[2], `h${heading[1].length}`)
      : paragraph(chunk.replace(/\n/g, ' '), 'normal'),
  );
}
flush();

const lead = imageValue(leadFile);
const unused = Object.keys(media).filter((file) => !used.has(file));
writeFileSync(
  outPath,
  JSON.stringify({ title, excerpt, main_image: lead, body }),
);
console.log(
  `"${title}": ${body.length} blocks, ${used.size} photos used${unused.length ? `, NOT used: ${unused.join(', ')}` : ''}.`,
);
