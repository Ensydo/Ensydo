<script lang="ts" module>
  import { tick } from 'svelte';
  import { HOLD_MAX_MS, animationsBusyFor, calm } from '#lib/calm.js';
  import { cardRows, screenRows } from '#lib/first-rows.js';
  import { motionBusyFor } from '#lib/motion-label.js';
  import { hiddenIds, wanted } from '#lib/rows-window.svelte.js';

  /**
   * Rows per chunk at most: a chunk is rendered (and its rows registered for dragging) or not at
   * all. Up to twice as many, a list renders them all.
   */
  export const CHUNK = 50;
  /**
   * Rows per chunk: about those on a screen (screenRows), so the first chunk fills the first
   * screen, and one coming in as the list scrolls is built in a frame a phone can take (50 rows
   * at once took 142 ms at the median, up to 543 ms on Android, 0oEBKe3X).
   */
  const screenChunk = (column: boolean) =>
    Math.min(CHUNK, Math.max(20, column ? cardRows() : screenRows()));

  /** A chunk waiting to be built (stage) */
  type Staged = { add: () => void; cancelled?: boolean };
  /** Chunks that came near out of sight, in the order they came, on the whole page */
  const staged: Staged[] = [];
  let staging = false;
  /**
   * Until when staged chunks wait for a motion playing (performance.now()): right after another
   * list opened, so they don't take the frames of its fade, as the rest of a short one's rows
   * don't (data.#rest, vfiGcwN6). One scrolled into sight comes at once all the same.
   */
  let holdUntil = 0;
  /**
   * Builds a chunk that came near out of sight (a screen ahead) in a frame of its own, one a frame
   * on the whole page: those that came together (the next chunk of each of a board's columns
   * right after the first screen) were built in one IntersectionObserver callback, ~a screen of
   * rows each in one long frame (80TYXFAJ). Chunks in sight come at once.
   */
  function stage(job: Staged) {
    staged.push(job);
    if (staging) return;
    staging = true;
    const next = () =>
      requestAnimationFrame(() =>
        setTimeout(() => {
          const left = holdUntil - performance.now();
          const busy = left > 0 ? (calm() ? animationsBusyFor() : motionBusyFor()) : 0;
          if (busy > 0) return void setTimeout(next, Math.min(busy, left));
          let job = staged.shift();
          while (job?.cancelled) job = staged.shift();
          if (!job) return void (staging = false);
          job.add();
          next();
        }),
      );
    next();
  }
  /**
   * Rows of chunks kept built past the margin, on the whole page, at most (desktop): scrolled back
   * to, they're there at once instead of an empty box built again (iUmzdQDR). A list of a few
   * hundred rows keeps all it showed; one of thousands keeps the first it scrolled past and drops
   * the rest, as on a phone, so the page (and dnd-kit's registry) doesn't grow with every row
   * seen.
   */
  const HOLD_ROWS = 600;
  let heldRows = 0;
  /** Row height to assume until some were measured, px */
  const ROW_ESTIMATE = 40;

  /** Each list's look for empty boxes in sight (buildInSight), on the whole page */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- called, never shown
  const looks = new Map<() => boolean, HTMLElement | Window>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- called, never shown
  const lookingAgain = new Set<HTMLElement | Window>();
  /**
   * Looks for empty boxes in sight again once those just found are built, still before the frame
   * is drawn: a chunk's rows are rarely as tall as its box was (rows of 33 px in a box of 40 px
   * each; a section's first chunk with none of its rows yet, data.firstRows), so building it brings
   * the next box up into sight, also another section's. Seen only by the observer, after the
   * frame, that one showed empty for a frame or two (xDzlhfj8). Each round builds a chunk or
   * more, so it ends. Only the lists in the same scroller: a board's other columns don't move, and
   * keep building a chunk a frame.
   */
  function lookAgain(scroller: HTMLElement | Window) {
    if (lookingAgain.has(scroller)) return;
    lookingAgain.add(scroller);
    void tick().then(() => {
      lookingAgain.delete(scroller);
      let built = false;
      for (const [look, its] of looks) if (its === scroller && look()) built = true;
      if (built) lookAgain(scroller);
    });
  }

  /** The nearest element around `el` that scrolls vertically (or none: the page). */
  function scrollerOf(el: HTMLElement): HTMLElement | null {
    for (let p = el.parentElement; p; p = p.parentElement)
      if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
    return null;
  }
</script>

<script lang="ts" generics="T extends { id: string }">
  import { untrack, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { SvelteSet } from 'svelte/reactivity';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * The rows of a list, rendered only near the screen once there are many: in chunks of a screen's
   * rows, each rendered while it's within a screen of the visible part and an empty box of its
   * last height otherwise. Opening a list of thousands of tasks builds only the first rows, and
   * dnd-kit registers only those (its registry slows down with every row it holds). Rows in
   * `keep` (the open task, the one dragged) and in `wanted` are always rendered.
   */
  let {
    items,
    row,
    keep = [],
    chunk: perChunk,
    idsOf = (item) => [item.id],
    column = false,
    whole = false,
    folded = false,
  }: {
    items: T[];
    /** One row (with what goes with it), and its index in `items` */
    row: Snippet<[T, number]>;
    keep?: (string | null | undefined)[];
    /** Items per chunk (default: about a screen's rows); up to two chunks' worth (default:
     * 2 × CHUNK), a list renders them all */
    chunk?: number;
    /** The task IDs an item stands for (a part of a day in the Completed tab: its tasks) */
    idsOf?: (item: T) => string[];
    /** A board's column, beside others (not one of the lists stacked down the page): it gets
     * its own first rows (data.firstRows) */
    column?: boolean;
    /** All rows at once, no first rows: a list down to the open task's row and the one it's in,
     * which would push it (or what's below it) down when the rest came in (8tOWbDF1) */
    whole?: boolean;
    /** The rows show nothing (a folded section, `row` renders none but a dragged one): a chunk's
     * box out of sight takes no room either. With a row's height each, a folded section of a
     * hundred tasks and more held thousands of empty px once it was a screen away, and a scroll
     * back up went through them, blank, the list jumping as they came near and shrank (ijRzpPng). */
    folded?: boolean;
  } = $props();

  const { data, filter, shell } = getWorkspace();
  // (Not reactive: a chunk's index stays the same rows while the list is shown.)
  // svelte-ignore state_referenced_locally
  const size = perChunk ?? screenChunk(column);
  // svelte-ignore state_referenced_locally
  const allUpTo = 2 * (perChunk ?? CHUNK);
  /**
   * The rows to build now of those given (all, or the first ones until the list is painted:
   * data.firstRows), down to any row in `keep` or `wanted` (the open task's row is there to close
   * into).
   */
  const stacked = {};
  function firstOf<R>(rows: R[], itemOf: (row: R) => T): R[] {
    if (whole) return rows;
    const first = data.firstRows(
      rows,
      column ? undefined : stacked,
      column && shell.phone ? stacked : undefined,
    );
    if (first.length === rows.length) return rows;
    const must = new Set([...keep, ...wanted].filter(Boolean));
    const last = must.size
      ? rows.findLastIndex((r) => idsOf(itemOf(r)).some((id) => must.has(id)))
      : -1;
    return last < first.length ? first : rows.slice(0, last + 1);
  }
  /** A short list shows its first rows first, then all. */
  const few = $derived(items.length <= allUpTo ? firstOf(items, (item) => item) : null);

  /**
   * Chunks of the rows the page filter doesn't hide (those hidden take no room), each row with
   * its index in `items`.
   */
  const chunks = $derived.by(() => {
    if (few) return [];
    const rows: { item: T; index: number }[] = [];
    items.forEach((item, index) => {
      if (!filter.hides(item.id)) rows.push({ item, index });
    });
    const out: { rows: typeof rows; items: T[] }[] = [];
    for (let start = 0; start < rows.length; start += size) {
      const part = rows.slice(start, start + size);
      out.push({ rows: part, items: part.map((r) => r.item) });
    }
    return out;
  });

  /** Chunks that hold a row in `keep` or `wanted` */
  const kept = $derived.by(() => {
    const ids = new Set([...keep, ...wanted].filter(Boolean));
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built fresh, never mutated after
    const at = new Set<number>();
    if (!ids.size) return at;
    chunks.forEach((c, i) => {
      if (c.items.some((t) => idsOf(t).some((id) => ids.has(id)))) at.add(i);
    });
    return at;
  });

  /** Chunks near the screen, as the observer last said */
  const near = new SvelteSet<number>([0]);
  /** Heights of chunks as last rendered, px (other rows in them once the filter changes) */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- read when a box is made, not tracked
  const heights = new Map<number, number>();
  $effect(() => {
    void filter.shown;
    heights.clear();
    // (Other rows in each chunk now: those kept past the margin go, or clearing a search would
    // build them all in one frame.)
    untrack(() => {
      for (const i of held.keys()) near.delete(i);
      release();
    });
  });
  /**
   * Chunks that came in out of sight (a screen ahead of the scroll): their rows are measured once
   * they're drawn, not as they come (`data-rows-late`, rowNotDrawn)
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- read as a chunk is rendered
  const late = new Set<number>();
  /** Whether an observed box is outside the scroller's own bounds (the margin of a screen off) */
  const outOfSight = (e: IntersectionObserverEntry) => {
    const root = e.rootBounds;
    if (!root) return false;
    const screen = root.height / 3;
    const r = e.boundingClientRect;
    return r.bottom <= root.top + screen || r.top >= root.bottom - screen;
  };
  /** Row height as last measured (not reactive: a box keeps its height until it's shown) */
  const measured = { row: ROW_ESTIMATE };

  const remember = (el: HTMLElement, index: number, rows: number) => {
    const h = el.offsetHeight;
    if (!h) return;
    heights.set(index, h);
    measured.row = h / rows;
  };

  /** The list is at its top, as last seen where its layout is up to date (a scroll, a report) */
  let atTop = true;
  const seeTop = () => {
    atTop = (scrolled instanceof HTMLElement ? scrolled.scrollTop : scrollY) < ROW_ESTIMATE;
  };

  let observer: IntersectionObserver | undefined;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- the observer's bookkeeping, not shown
  const watched = new Map<Element, { index: number; rows: number }>();
  /** Boxes the observer has reported once */
  const reported = new WeakSet<Element>();
  const ensureObserver = (el: HTMLElement) => {
    observer ??= new IntersectionObserver(
      (entries) => {
        seeTop();
        for (const e of entries) {
          const c = watched.get(e.target);
          if (!c) continue;
          // (Its first report, as it's laid out, whether it's near or not: one far down then and
          // flung into sight later isn't a first report and comes at once, iUmzdQDR.)
          const first = !reported.has(e.target);
          reported.add(e.target);
          if (e.isIntersecting) {
            unhold(c.index);
            if (near.has(c.index) || waiting.has(c.index)) continue;
            // (A box's first report, as it's laid out, is staged too: the rows above it may still
            // be one-line rows' height then, not drawn yet (content-visibility, layout.css), so a
            // screen ahead looked in sight, and each column's next chunk came in at once.)
            if (!first && !outOfSight(e)) {
              near.add(c.index);
              continue;
            }
            const index = c.index;
            const box = e.target;
            const job: Staged = {
              add: () => {
                waiting.delete(index);
                sight?.unobserve(box);
                late.add(index);
                near.add(index);
              },
            };
            waiting.set(index, job);
            stage(job);
            // Scrolled into sight while it waits (behind other sections' chunks): it comes then.
            if (first) asLaidOut.add(box);
            else asLaidOut.delete(box);
            ensureSight(box as HTMLElement).observe(box);
          } else {
            const job = waiting.get(c.index);
            if (job) job.cancelled = true;
            waiting.delete(c.index);
            sight?.unobserve(e.target);
            if (!near.has(c.index) || held.has(c.index)) continue;
            // (On a phone every chunk goes: its frames can't take a page that big.)
            if (!shell.phone && heldRows + c.rows <= HOLD_ROWS) {
              held.set(c.index, c.rows);
              heldRows += c.rows;
              continue;
            }
            remember(e.target as HTMLElement, c.index, c.rows);
            near.delete(c.index);
            late.delete(c.index);
          }
        }
      },
      // A screen above and below the visible part: rows are ready before they scroll in.
      { root: scrollerOf(el), rootMargin: '100% 0px' },
    );
    if (!scrolled) {
      scrolled = scrollerOf(el) ?? window;
      scrolled.addEventListener('scroll', onScroll, { passive: true });
      looks.set(buildInSight, scrolled);
    }
    return observer;
  };
  /**
   * Builds the empty boxes in the visible part as it scrolls, before the frame is drawn (scroll
   * events come first in a frame): an observer reports only after a frame was drawn, so a box a
   * quick swipe (over a screen a frame) brought from the margin, or from past it, into sight
   * showed empty for a frame or more, behind each observer's report (0RgR2UO2). Only the boxes'
   * positions are read; the observers still do everything else. A box not reported yet (just laid
   * out: the rows above it may still be one-line rows' height, so it can look in sight) waits for
   * its first report, as above. Returns whether it built any: then what's below them moved
   * (lookAgain).
   */
  let scrolled: HTMLElement | Window | undefined;
  const buildInSight = (): boolean => {
    let built = false;
    seeTop();
    const v =
      scrolled instanceof HTMLElement
        ? scrolled.getBoundingClientRect()
        : { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth };
    const bottom = scrolled instanceof HTMLElement ? v.top + scrolled.clientHeight : v.bottom;
    for (const [el, c] of watched) {
      if (near.has(c.index) || !reported.has(el) || !el.hasAttribute('data-rows-hidden')) continue;
      const r = el.getBoundingClientRect();
      if (
        !r.height ||
        r.bottom <= v.top ||
        r.top >= bottom ||
        r.right <= v.left ||
        r.left >= v.right
      )
        continue;
      const job = waiting.get(c.index);
      if (job) {
        job.cancelled = true;
        job.add();
      } else near.add(c.index);
      built = true;
    }
    return built;
  };
  const onScroll = () => {
    if (buildInSight() && scrolled) lookAgain(scrolled);
  };
  /**
   * Watches the boxes of chunks waiting for their frame (stage), with no margin: one that
   * scrolls into sight is built at once instead of after those queued before it on the page,
   * a chunk every ~2 frames (a fling through a list of many sections showed empty space for
   * 200–400 ms, iUmzdQDR). For a box queued from its first report, as it's laid out, its first
   * report here is skipped: a box a screen ahead can look in sight then (above).
   */
  let sight: IntersectionObserver | undefined;
  /** Boxes queued from their first report, whose first report in `sight` is skipped */
  const asLaidOut = new WeakSet<Element>();
  const ensureSight = (el: HTMLElement) => {
    sight ??= new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (asLaidOut.delete(e.target) || !e.isIntersecting) continue;
          const c = watched.get(e.target);
          const job = c && waiting.get(c.index);
          if (!job) continue;
          job.cancelled = true;
          job.add();
        }
      },
      { root: scrollerOf(el) },
    );
    return sight;
  };
  /** Chunks kept built past the margin (HOLD_ROWS), with their rows */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- the observer's bookkeeping, not shown
  const held = new Map<number, number>();
  const unhold = (i: number) => {
    const rows = held.get(i);
    if (rows === undefined) return;
    heldRows -= rows;
    held.delete(i);
  };
  const release = () => {
    for (const rows of held.values()) heldRows -= rows;
    held.clear();
  };
  /** Chunks that came near out of sight, waiting for their frame (stage) */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- the observer's bookkeeping, not shown
  const waiting = new Map<number, Staged>();
  /** Back to the first chunk; the others come as the observer says */
  const startOver = () => {
    for (const i of [...near]) if (i !== 0) near.delete(i);
    near.add(0);
    release();
    for (const job of waiting.values()) job.cancelled = true;
    waiting.clear();
    sight?.disconnect();
  };
  // Folded: back to the first chunk. Its boxes, of no height, were all near once it was (an
  // observer counts one touching its margin), and unfolding built every row in one frame.
  // (After `waiting`: folded from the start, it runs before what's declared below it.)
  $effect.pre(() => {
    if (!folded) return;
    untrack(startOver);
  });
  // Another list in the same place (a list's sections stay mounted as it changes): the chunks near
  // in the one before were all built in the tap that opened this one, 90 rows for a screen of 21.
  // Only at the top, where the first chunk fills the screen: scrolled down, the list keeps its
  // place, and without the chunks there it showed empty boxes until the observer had reported.
  let opening = untrack(() => data.openings);
  $effect.pre(() => {
    if (data.openings === opening) return;
    opening = data.openings;
    if (!atTop) return;
    untrack(() => {
      startOver();
      holdUntil = performance.now() + HOLD_MAX_MS;
      late.clear();
      heights.clear();
    });
  });
  $effect(() => () => {
    release();
    observer?.disconnect();
    sight?.disconnect();
    scrolled?.removeEventListener('scroll', onScroll);
    looks.delete(buildInSight);
    for (const job of waiting.values()) job.cancelled = true;
    waiting.clear();
  });

  const watch =
    (index: number, rows: number): Attachment<HTMLElement> =>
    (el) => {
      const o = ensureObserver(el);
      watched.set(el, { index, rows });
      o.observe(el);
      return () => {
        o.unobserve(el);
        sight?.unobserve(el);
        watched.delete(el);
      };
    };

  /** The first chunk's rows: its first ones until the list is painted, then all (firstOf) */
  const firstChunk = $derived(chunks[0] ? firstOf(chunks[0].rows, (r) => r.item) : []);

  const ids = (c: { items: T[] }) => c.items.flatMap(idsOf);
  /** Rows a chunk shows, for its height while it's a box (an item with no tasks: one row) */
  const rowsIn = (c: { items: T[] }) =>
    c.items.reduce((n, item) => n + Math.max(1, idsOf(item).length), 0);
  const hide =
    (c: { items: T[] }): Attachment<HTMLElement> =>
    (el) => {
      hiddenIds.set(el, ids(c));
      return () => hiddenIds.delete(el);
    };
</script>

{#if few}
  {#each few as item, index (item.id)}
    {@render row(item, index)}
  {/each}
{:else}
  {#each chunks as chunk, i (i)}
    {#if near.has(i) || kept.has(i)}
      <!-- (A block is only how it's drawn: its rows are the list's own.) -->
      <li
        role="none"
        class="list-none"
        data-rows-chunk={i}
        data-rows-late={late.has(i) || undefined}
        {@attach watch(i, rowsIn(chunk))}
      >
        <ul role="none">
          {#each i === 0 ? firstChunk : chunk.rows as { item, index } (item.id)}
            {@render row(item, index)}
          {/each}
        </ul>
      </li>
    {:else}
      <li
        class="list-none"
        aria-hidden="true"
        data-rows-hidden
        style:height="{folded ? 0 : (heights.get(i) ?? Math.round(measured.row * rowsIn(chunk)))}px"
        {@attach !folded && watch(i, rowsIn(chunk))}
        {@attach hide(chunk)}
      ></li>
    {/if}
  {/each}
{/if}
