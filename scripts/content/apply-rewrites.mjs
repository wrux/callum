// Puts the story rewrites in docs/drafts/rewrites onto the site.
//
//   node scripts/content/apply-rewrites.mjs           shows what would change
//   node scripts/content/apply-rewrites.mjs --write   saves and publishes
//
// Each draft is: a heading block, `---`, the story, `---`, notes. In the story,
// `[[photo <key>]]` and `[[gallery <key>]]` lines stand for the story's existing
// photo blocks, which are kept as they are; the text between them replaces the
// text blocks. The excerpt comes from the `- **Excerpt:**` line.
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { EmDashClient } from 'emdash/client';

const URL_ = 'https://callum.co.uk';
const DIR = 'docs/drafts/rewrites';
const write = process.argv.includes('--write');
// Draft file name -> the story's address now, where it has moved.
const MOVED = {
  'photos-from-malta': 'malta-valletta-mdina',
  'myanmar-street-photography': 'yangon-street-photography',
  'visiting-a-tibetan-monastery': 'rongwo-monastery-tongren',
  'jiuquan-great-wall-zhangye-landform': 'great-wall-jiayuguan-zhangye-danxia',
};

const saved = JSON.parse(
  readFileSync(`${homedir()}/.config/emdash/auth.json`, 'utf8'),
)[URL_];
if (!saved) throw new Error(`Not signed in: npx emdash login --url ${URL_}`);
const client = new EmDashClient({
  baseUrl: URL_,
  token: saved.accessToken,
  refreshToken: saved.refreshToken,
});

let changed = 0;
for (const file of readdirSync(DIR).filter((f) => f.endsWith('.md') && f !== 'README.md')) {
  const name = file.replace('.md', '');
  const [head, story] = readFileSync(`${DIR}/${file}`, 'utf8').split('\n---\n');
  if (/\[YOU:/.test(story)) throw new Error(`${file} still has gaps to fill`);
  const excerpt = head
    .match(/\*\*Excerpt:\*\* (.*)/)[1]
    .replace(/ \(unchanged\)$/, '')
    .trim();

  const item = await client.get('posts', MOVED[name] ?? name);
  const old = item.data.body;
  const byKey = new Map(old.map((block) => [block._key, block]));
  const spareKeys = old.filter((b) => b._type === 'text').map((b) => b._key);

  const body = [];
  for (const part of story.split(/^(\[\[(?:photo|gallery) [0-9a-f]+[^\n]*\]\])$/m)) {
    const marker = part.match(/^\[\[(?:photo|gallery) ([0-9a-f]+)/);
    if (marker) {
      const block = byKey.get(marker[1]);
      if (!block) throw new Error(`${file}: no photo block ${marker[1]}`);
      body.push(block);
    } else if (part.trim()) {
      body.push({
        _type: 'text',
        _key: spareKeys.shift() ?? randomBytes(6).toString('hex'),
        content: `${part.trim()}\n`,
        _version: 1,
      });
    }
  }
  const photos = (blocks) => blocks.filter((b) => b._type !== 'text').map((b) => b._key).join();
  if (photos(body) !== photos(old)) throw new Error(`${file}: photos would change`);

  const text = (blocks) => blocks.filter((b) => b._type === 'text').map((b) => b.content.trim()).join('\n\n');
  if (text(body) === text(old) && item.data.excerpt === excerpt) continue;
  changed++;
  console.log(`${item.slug}: ${text(old).split(/\s+/).length} -> ${text(body).split(/\s+/).length} words`);
  if (!write) continue;
  await client.update('posts', item.id, { data: { body, excerpt }, _rev: item._rev });
  await client.publish('posts', item.id);
}
console.log(`\n${changed} ${write ? 'published' : 'to publish'}.`);
