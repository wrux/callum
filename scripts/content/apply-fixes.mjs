#!/usr/bin/env node
/**
 * Applies the spelling and grammar fixes listed in
 * docs/drafts/typos-and-thin-content.md to the stories in EmDash.
 *
 * For each story it reads the "Now | Change to" table, replaces each "Now"
 * text wherever it appears (title, excerpt, text, captions), and removes any
 * paragraph that appears a second time, word for word. Anything it cannot
 * find is listed and left alone.
 *
 *   node scripts/content/apply-fixes.mjs                 show what would change
 *   node scripts/content/apply-fixes.mjs --write          save to EmDash
 *   node scripts/content/apply-fixes.mjs --url=<site>     default: the preview address
 *
 * It uses the `emdash` command line tool, so sign in first with
 * `npx emdash login --url <site>`.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_ =
  process.argv.find((a) => a.startsWith('--url='))?.slice(6) ??
  'https://preview.callum.co.uk';
const write = process.argv.includes('--write');
const report = readFileSync(
  new URL('../../docs/drafts/typos-and-thin-content.md', import.meta.url),
  'utf8',
);
const tmp = mkdtempSync(join(tmpdir(), 'fixes-'));

const emdash = (...args) =>
  execFileSync('npx', ['emdash', ...args, '--url', URL_], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 5e7,
  });

// "## Title" then a line with `slug`, then "### Fixes" and its table.
const stories = [];
for (const section of report.split(/\n## /).slice(1)) {
  const slug = section.match(/^[^\n]*\n+`([a-z0-9-]+)`/)?.[1];
  const table = section.split('### Fixes')[1]?.split('\n### ')[0];
  if (!slug || !table) continue;
  const fixes = [];
  for (const line of table.split('\n')) {
    const cells = line.match(/^\| `(.+?)` \| `(.+?)` \|/);
    if (cells) fixes.push({ from: cells[1], to: cells[2] });
  }
  stories.push({ slug, fixes });
}

const textOf = (paragraph) =>
  (paragraph.children ?? [])
    .map((c) => c.text ?? '')
    .join('')
    .trim();

let total = 0;
const missing = [];
for (const { slug, fixes } of stories) {
  const item = JSON.parse(
    emdash('content', 'get', 'posts', slug, '--raw', '--json'),
  );
  const data = {
    title: item.data.title,
    excerpt: item.data.excerpt,
    body: item.data.body,
  };
  const used = new Map(fixes.map((f) => [f, 0]));

  const fix = (text) => {
    if (typeof text !== 'string') return text;
    // Longest first, so a short fix cannot spoil the text a longer one looks for.
    for (const f of [...fixes].sort((a, b) => b.from.length - a.from.length)) {
      const parts = text.split(f.from);
      if (parts.length > 1) {
        used.set(f, used.get(f) + parts.length - 1);
        text = parts.join(f.to);
      }
    }
    return text;
  };

  // Repeated paragraphs first, while the text still matches itself exactly.
  const seen = new Set();
  let removed = 0;
  for (const block of data.body) {
    if (block._type !== 'text') continue;
    block.content = (block.content ?? []).filter((paragraph) => {
      const text = textOf(paragraph);
      if (text.length < 60) return true;
      if (seen.has(text)) return ++removed && false;
      seen.add(text);
      return true;
    });
  }

  data.title = fix(data.title);
  data.excerpt = fix(data.excerpt);
  for (const block of data.body) {
    if (block.caption) block.caption = fix(block.caption);
    for (const entry of block.images ?? [])
      if (entry.caption) entry.caption = fix(entry.caption);
    for (const paragraph of block.content ?? [])
      for (const span of paragraph.children ?? []) span.text = fix(span.text);
  }
  // A text block left with nothing in it goes too.
  data.body = data.body.filter(
    (block) => block._type !== 'text' || block.content.length > 0,
  );

  const applied = [...used.values()].filter(Boolean).length;
  total += applied;
  for (const [f, count] of used) if (!count) missing.push(`${slug}: ${f.from}`);
  console.log(
    `${slug}: ${applied} of ${fixes.length} fixes found${removed ? `, ${removed} repeated paragraph(s) removed` : ''}`,
  );

  if (write && (applied || removed)) {
    const file = join(tmp, `${slug}.json`);
    writeFileSync(file, JSON.stringify(data));
    emdash(
      'content',
      'update',
      'posts',
      slug,
      '--file',
      file,
      '--rev',
      item._rev,
      '--json',
    );
  }
}

console.log(
  `\n${total} fixes ${write ? 'saved' : 'would be saved (run with --write)'}.`,
);
if (missing.length)
  console.log(
    `\nNot found, left alone (${missing.length}):\n  ${missing.join('\n  ')}`,
  );
