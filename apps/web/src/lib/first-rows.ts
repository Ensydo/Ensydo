import { rootNumber } from './root-style';

/** Rows on the first screen where it can't be measured (screenRows) */
export const FIRST_ROWS = 25;
/** Rows past those that fit (screenRows), for rows a pixel shorter than reckoned */
const MARGIN = 5;

/**
 * Rows on the first screen, a few more than fit in a window `height` px tall at rows of `row`
 * px (the shortest a row can be): a board's column each, a list's sections all together. A
 * fixed 25 left a desktop's 1461 px window half empty, so the next section's header showed below
 * them and went down when the rest came in (CLS up to 0.46, BFgYhAQH).
 */
export function firstRowsFor(height: number, row: number): number {
  if (!(height > 0) || !(row > 0)) return FIRST_ROWS;
  return Math.ceil(height / row) + MARGIN;
}

/** firstRowsFor this window at its shortest row (layout.css: --row-line, --task-row-pt and --task-row-pb) */
export function screenRows(): number {
  if (typeof window === 'undefined') return FIRST_ROWS;
  if (screenCache) return screenCache;
  // (Kept by root-style.ts: read in a click that switches views, the root's style restyled the
  // whole old page before the new one was built.)
  const px = (name: string) => rootNumber(name) || 0;
  const rows = firstRowsFor(
    innerHeight,
    px('--row-line') + px('--task-row-pt') + px('--task-row-pb'),
  );
  if (typeof requestAnimationFrame !== 'function') return rows;
  screenCache = rows;
  // Kept until the next frame: each section of a list opening asked again, and between them its
  // rows had changed the page, so each read brought the styles up to date (~10 ms at 4× CPU,
  // Vdj17aCJ). A frame later the window or the density may have changed.
  requestAnimationFrame(() => (screenCache = 0));
  return screenCache;
}
let screenCache = 0;
/** Where this device keeps how its board cards are drawn (cardRows): `<height>,<top>` in px */
const CARD_KEY = 'ensydo:board-cards';
/** Of the drawn cards' heights, the one a quarter of them are shorter than (rememberCards) */
const CARD_QUANTILE = 0.25;
/** Cards past those that fit (cardRows) */
const CARD_MARGIN = 2;

/**
 * Cards on the first screen of a board's column: those that fit below where its cards start, at
 * the card height this device drew its last board at (rememberCards); else as many as list rows
 * (screenRows). A card is a list row's height at the least, but with a description, tags or a
 * date under its title it's twice that or more, and the cards start below the board's and the
 * column's headings: a window of list rows per column built ~3× the cards that fit, the biggest
 * long frames in the field (80TYXFAJ). Below a column's cards is nothing that moves when the rest come
 * in (ColumnBelow is empty), so cards shorter than reckoned leave a gap for a frame, no shift.
 */
export function cardRows(): number {
  const rows = screenRows();
  if (typeof window === 'undefined') return rows;
  let height = 0;
  let top = 0;
  try {
    [height = 0, top = 0] = (localStorage.getItem(CARD_KEY) ?? '').split(',').map(Number);
  } catch {
    // (Storage blocked: as list rows.)
  }
  if (!(height > 0) || !(top >= 0) || top >= innerHeight) return rows;
  return Math.min(rows, Math.ceil((innerHeight - top) / height) + CARD_MARGIN);
}

/**
 * Remembers how this board's cards are drawn (cardRows): a short one's height of those of `root`
 * drawn on the screen (CARD_QUANTILE, so the first screen is rarely short of cards) and where the
 * first ones start. Once a board has all its first rows.
 */
export function rememberCards(root: ParentNode) {
  const heights: number[] = [];
  let top = Infinity;
  // (Drawn ones only, `data-near` (lib/near.ts): one the browser hasn't drawn yet is a one-line
  // row's height, layout.css.)
  for (const card of root.querySelectorAll<HTMLElement>('[data-board-card][data-near]')) {
    const r = card.getBoundingClientRect();
    if (!(r.height > 0 && r.bottom > 0 && r.top < innerHeight)) continue;
    heights.push(r.height);
    top = Math.min(top, r.top);
  }
  if (heights.length < 8) return;
  heights.sort((a, b) => a - b);
  const h = Math.round(heights[Math.floor(heights.length * CARD_QUANTILE)]!);
  try {
    localStorage.setItem(CARD_KEY, `${h},${Math.max(0, Math.round(top))}`);
  } catch {
    // (Storage full or blocked: the next start reckons with list rows.)
  }
}

/**
 * A board on a phone opens on its first column, the next one peeking in beside it: only those
 * get first rows, the others (off the screen) come with the rest
 */
export const PHONE_FIRST_COLUMNS = 2;

/**
 * How many of a list's rows to build before the first screen is painted (data.firstRows). Lists
 * stacked down the page (`stacked`: one key each, e.g. a list's sections) share `rows` in the
 * order they ask, i.e. top to bottom; a board's columns, side by side, get as many each. A
 * board's columns on a phone (`phoneColumn`): only the first PHONE_FIRST_COLUMNS in the order
 * they ask, the rest none.
 */
export class FirstRows {
  readonly rows: number;
  /** Rows each of a board's columns gets (cardRows) */
  readonly columnRows: number;
  #left: number;
  #given = new WeakMap<object, number>();
  #columnsLeft: number;
  #columnGiven = new WeakMap<object, number>();
  /** Whether a list asked for more rows than it got */
  cut = false;

  /**
   * `rows`: on the first screen (screenRows), or those of the batches so far (restBatch);
   * `columns`: of a phone's board that get any; `columnRows`: each board column's (cardRows)
   */
  constructor(rows = FIRST_ROWS, columns = PHONE_FIRST_COLUMNS, columnRows = rows) {
    this.rows = rows;
    this.columnRows = columnRows;
    this.#left = rows;
    this.#columnsLeft = columns;
  }

  take<T>(rows: T[], stacked?: object, phoneColumn?: object): T[] {
    const out = this.#take(rows, stacked, phoneColumn);
    if (out.length < rows.length) this.cut = true;
    return out;
  }

  #take<T>(rows: T[], stacked?: object, phoneColumn?: object): T[] {
    if (phoneColumn) {
      // Left to right, as they ask.
      let n = this.#columnGiven.get(phoneColumn);
      if (n === undefined) {
        n = this.#columnsLeft > 0 ? this.columnRows : 0;
        this.#columnsLeft--;
        this.#columnGiven.set(phoneColumn, n);
      }
      return rows.slice(0, n);
    }
    if (!stacked) return rows.slice(0, this.columnRows);
    let n = this.#given.get(stacked);
    if (n === undefined) {
      n = Math.min(rows.length, this.#left);
      this.#left -= n;
      this.#given.set(stacked, n);
    }
    return rows.slice(0, n);
  }
}

/** Script time a batch of the rows after the first screen may take, ms (100 ms makes a long frame) */
export const BATCH_MS = 40;
/** Rows a batch builds at least */
const MIN_BATCH = 5;

/**
 * Rows of the next batch after the first screen (data.firstRows), from the last one's: `rows`
 * took `ms` of script. Building all the rest at once took 80–590 ms in one frame (115-row lists
 * on desktops, 40–90 on phones; the second biggest source of long frames, pqniCfLf); a batch
 * aims at BATCH_MS, growing at most 4× a step.
 */
export function restBatch(rows: number, ms: number): number {
  if (!(ms > 0)) return rows * 4;
  return Math.max(MIN_BATCH, Math.min(rows * 4, Math.round((rows * BATCH_MS) / ms)));
}
