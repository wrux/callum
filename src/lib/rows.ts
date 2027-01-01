/**
 * Lays a set of photos out in rows that each fill the full width.
 *
 * Every photo keeps its own shape and photos sharing a row come out the same
 * height. That happens when each photo's width is its share of the row's
 * combined aspect ratio, so all this has to decide is where the rows break.
 * It tries every way of breaking them and keeps the one whose rows come
 * closest to a target shape, which rules out a last row with one small photo
 * stranded in it: a lone photo simply gets a row, and the width, to itself.
 *
 * The breaks are chosen when the page is built, once for wide screens and
 * once for narrow ones, and handed to the CSS (`.photo-grid` in global.css)
 * as custom properties. No script runs in the browser.
 */

/** Where a photo sits: how many share its row, and its share of the width. */
type Place = { count: number; share: number };

const MAX_IN_ROW = 6;

function justify(ratios: number[], target: number): Place[] {
  const total = ratios.length;
  // best[i]: the lowest cost of laying out the first i photos, and where the
  // last of those rows starts.
  const best = [{ cost: 0, from: 0 }];

  for (let end = 1; end <= total; end++) {
    let choice = { cost: Infinity, from: end - 1 };
    let sum = 0;
    for (let from = end - 1; from >= Math.max(0, end - MAX_IN_ROW); from--) {
      sum += ratios[from];
      const cost = best[from].cost + ((sum - target) / target) ** 2;
      if (cost < choice.cost) choice = { cost, from };
    }
    best.push(choice);
  }

  const places: Place[] = [];
  for (let end = total; end > 0; end = best[end].from) {
    const from = best[end].from;
    const row = ratios.slice(from, end);
    const sum = row.reduce((a, b) => a + b, 0);
    places.unshift(
      ...row.map((ratio) => ({ count: row.length, share: ratio / sum })),
    );
  }
  return places;
}

export type RowShape = {
  /** The shape of a row on a narrow screen: its width over its height. */
  narrow: number;
  /** The same on a wide screen. `Infinity` keeps every photo in one row. */
  wide: number;
};

/** A few large photos to a row: for the photos inside a story. */
export const STORY_ROWS: RowShape = { narrow: 1.7, wide: 3.2 };
/** Photos placed side by side on purpose: one row when there is room. */
export const SIDE_BY_SIDE: RowShape = { narrow: 1.7, wide: Infinity };
/** Smaller photos, more to a row: for browsing a whole trip. */
export const BROWSE_ROWS: RowShape = { narrow: 2.4, wide: 4.6 };

/**
 * The inline style for each photo, in order. `ratios` are width over height.
 */
export function photoRows(ratios: number[], shape: RowShape): string[] {
  const oneRow = (): Place[] => {
    const sum = ratios.reduce((a, b) => a + b, 0);
    return ratios.map((ratio) => ({
      count: ratios.length,
      share: ratio / sum,
    }));
  };
  const place = (target: number) =>
    Number.isFinite(target) && ratios.length > 1
      ? justify(ratios, target)
      : oneRow();

  const wide = place(shape.wide);
  const narrow = place(shape.narrow);

  return ratios.map(
    (ratio, index) =>
      `--ratio: ${ratio.toFixed(4)}; ` +
      `--k-wide: ${wide[index].count}; --s-wide: ${wide[index].share.toFixed(5)}; ` +
      `--k-narrow: ${narrow[index].count}; --s-narrow: ${narrow[index].share.toFixed(5)};`,
  );
}
