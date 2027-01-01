/**
 * Small pieces of wording shared by the pages, so details read as English
 * and not as a row of values separated by dots.
 */

const list = new Intl.ListFormat('en-GB', {
  style: 'long',
  type: 'conjunction',
});

/** "Syria", "Syria and Lebanon", "China, Mongolia and Russia". */
export function listOf(names: string[]): string {
  return list.format(names.filter(Boolean));
}

/** Where and when a story is from: "Syria and Lebanon, 2025". */
export function placeAndYear(countries: string[], year?: string): string {
  return [listOf(countries), year].filter(Boolean).join(', ');
}

/** "1 photo", "8 photos". */
export function count(number: number, one: string, many = `${one}s`): string {
  return `${number} ${number === 1 ? one : many}`;
}
