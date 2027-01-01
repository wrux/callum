#!/usr/bin/env node
/**
 * Builds the single North Korea story from docs/drafts/north-korea.md and the
 * four published parts, and writes it as migration/data/nk/combined.json, ready
 * for `emdash content create posts --slug north-korea --file …`.
 *
 * The draft supplies the words. Each `[[photo KEY: caption]]`, `[[row KEY]]` or
 * `[[gallery KEY]]` line is replaced by that block from the original parts,
 * found by its key, so every photo keeps its library item and focal point.
 *
 *   for n in 1 2 3 4; do npx emdash content get posts north-korea-$n --raw --json --url <site> > migration/data/nk/$n.json; done
 *   node scripts/content/combine-north-korea.mjs
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url).pathname;
const parts = [1, 2, 3, 4].map((n) =>
  JSON.parse(readFileSync(`${root}migration/data/nk/${n}.json`, 'utf8')),
);
const originals = new Map(
  parts.flatMap((part) => part.data.body.map((block) => [block._key, block])),
);

const draft = readFileSync(`${root}docs/drafts/north-korea.md`, 'utf8');
const [, story] = draft.split(/\n---\n/);
const title = draft.match(/^# (.+)$/m)[1];
const excerpt = draft.match(/\*\*Excerpt:\*\* (.+)$/m)[1];

const key = () => randomBytes(6).toString('hex');
const paragraph = (text, style) => ({
  _type: 'block',
  _key: key(),
  style,
  markDefs: [],
  children: [{ _type: 'span', _key: key(), marks: [], text }],
});

const body = [];
const used = new Set();
let text = null;
const flush = () => {
  if (text?.content.length) body.push(text);
  text = null;
};

for (const chunk of story
  .split(/\n{2,}/)
  .map((c) => c.trim())
  .filter(Boolean)) {
  const marker = chunk.match(
    /^\[\[(photo|row|gallery) ([0-9a-f]+)(?:: (.+))?\]\]$/,
  );
  if (marker) {
    flush();
    const [, , blockKey, caption] = marker;
    const original = originals.get(blockKey);
    if (!original) throw new Error(`No block ${blockKey} in the four parts`);
    if (used.has(blockKey)) throw new Error(`Block ${blockKey} is used twice`);
    used.add(blockKey);
    body.push(
      original._type === 'image' && caption
        ? { ...original, caption }
        : original,
    );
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

const unused = [...originals.values()].filter(
  (block) => block._type !== 'text' && !used.has(block._key),
);
if (unused.length)
  throw new Error(`Photos left out: ${unused.map((b) => b._key).join(', ')}`);

// The lead photo: Kim Il-sung Square, the lead of the second part.
const data = { title, excerpt, main_image: parts[1].data.main_image, body };
writeFileSync(`${root}migration/data/nk/combined.json`, JSON.stringify(data));

const words = body
  .flatMap((b) => b.content ?? [])
  .reduce((n, p) => n + p.children[0].text.split(/\s+/).length, 0);
console.log(
  `"${title}": ${body.length} blocks, ${used.size} photo blocks, about ${words} words.`,
);
