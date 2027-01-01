/**
 * Names for photos that fly from one page to the next.
 *
 * When a link is followed, the browser pairs up elements that carry the same
 * `view-transition-name` on both pages and moves one into the other: a story's
 * photo on the homepage grows into the lead photo of its article, and a photo
 * in a story grows into its own page. An element takes part by having the
 * `vt-photo` class (or its own rule reading `--vt`) and this as its style.
 *
 * A name may only be used once on a page, or the browser drops the whole
 * transition, so a second request for the same name on a page gets nothing.
 */
const used = new WeakMap<object, Set<string>>();

export function flies(
  locals: object,
  kind: 'photo' | 'story',
  slug: string | undefined,
) {
  if (!slug) return undefined;

  const name = `${kind}-${slug.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const names = used.get(locals) ?? new Set<string>();
  used.set(locals, names);
  if (names.has(name)) return undefined;
  names.add(name);

  return `--vt: ${name};`;
}
