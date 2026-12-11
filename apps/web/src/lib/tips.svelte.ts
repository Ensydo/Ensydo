import { app } from './app.svelte';
import { m } from './i18n';
import { SWIPE_ACTIONS } from './swipe';
import { snooze } from './tip-snooze';

/**
 * One-time tips on the fast ways to do things (https://app.ensydo.com/t/LwYcbCn5):
 * a bubble next to the button shows once the slow way was used a few times, and never once the
 * fast way was. Not in the first session, at most one a day. A tip is seen once Got it was pressed
 * (or the fast way used); put away any other way it's snoozed and comes again on a later start, a
 * few times (lib/tip-snooze.ts). Whether tips show and which were seen are synced settings (`tips`,
 * `tipsSeen`); Settings › Help turns them off or resets them. The bubble is TipBubble.svelte (in
 * MainApp).
 */
export interface TipDef {
  /** What the bubble says */
  text: () => string;
  /** The element it points at (the first one in sight) */
  anchor: string;
  /** How often the slow way is used before it shows */
  after: number;
}

export const TIPS = {
  /** + tapped: it can be dragged into the list, to the spot */
  'add-drag': {
    // (A hold still opens the hold menu: the tip says so, FFDjCKKn.)
    text: () => m.tip_add_hold(),
    anchor: '[data-testid=fab-add]',
    after: 3,
  },
  /** A bar menu opened and an item tapped: press, slide up, let go */
  'bar-slide': {
    text: () => m.tip_bar_slide(),
    anchor: '[data-testid=fab-go]',
    after: 3,
  },
  /** Long-pressed to select: swipes do it faster (and what they do is in Settings) */
  swipe: {
    text: () => {
      const label = (a: string) => SWIPE_ACTIONS.find((s) => s.value === a)?.label() ?? '';
      const right = app.synced.swipeRight.current;
      const left = app.synced.swipeLeft.current;
      return m.tip_swipe({
        right: right === 'none' ? '–' : label(right),
        left: left === 'none' ? '–' : label(left),
      });
    },
    // Rows only: board cards don't swipe (sideways scrolls the columns, TaskRow)
    anchor: 'main [data-testid=task]:not([data-board-card])',
    after: 3,
  },
  /** A new task's date, priority, tags or list set by hand (in its card, or right after): marks in the title */
  'quick-add': {
    text: () => m.tip_quick_add(),
    anchor: '[data-testid=fab-add], main [data-testid=add-row]',
    after: 3,
  },
  /** Desktop: the same change made to one task after another (its menu): Ctrl/⌘- or Shift-click picks several */
  'pick-several': {
    text: () => m.tip_pick_several(),
    anchor: 'main [data-testid=task]',
    after: 2,
  },
  /** Desktop: a task added with the mouse: N */
  'add-key': {
    text: () => m.tip_add_key(),
    anchor: 'main [data-testid=add-row]',
    after: 4,
  },
  /** Phones: a long list with sections scrolled through a lot: the jump menu lists its sections */
  'go-sections': {
    text: () => m.tip_go_sections(),
    anchor: '[data-testid=jump-menu-button]',
    after: 3,
  },
  /** A list moved to another area with its menu: dragging it onto the area does it (xcSbqiuG) */
  'nest-drag': {
    text: () => m.tip_nest_drag(),
    anchor: '[data-sidebar=sidebar] [data-testid=list]:not([data-inbox])',
    after: 2,
  },
} satisfies Record<string, TipDef>;
export type TipId = keyof typeof TIPS;

/**
 * What a checklist and a subtask are (Qa09AQO3): the bubble the first time one is started, at
 * once (not after a few uses, and not held back by the one-a-day gap: it answers what was just
 * done). Seen once answered with Got it, snoozed when put away, as the other tips.
 */
export const EXPLAIN = ['explain-checklist', 'explain-subtask'] as const;
export type ExplainId = (typeof EXPLAIN)[number];
const explains = (id: string): id is ExplainId => (EXPLAIN as readonly string[]).includes(id);

/** Tips that aren't bubbles but belong to the same set (Reset tips brings them back too) */
export type InlineTipId = 'start-date' | 'showcase' | `offer-${string}` | ExplainId;

/** The first element of `sel` that's fully on screen and not hidden or inert */
export function inSight(sel: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) continue;
    if (el.closest('[inert], [aria-hidden=true]')) continue;
    if (
      el.checkVisibility &&
      !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
      continue;
    return el;
  }
  return null;
}

const COUNTS = 'ensydo:tip-counts';
const STARTS = 'ensydo:tip-starts';
const LAST = 'ensydo:tip-last';
const SNOOZED = 'ensydo:tip-snoozes';
const OLD_START_HINT = 'ensydo:start-hint-seen';
/** At most one bubble within this time */
const GAP_MS = 20 * 60 * 60 * 1000;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // No storage: counts start over next time.
  }
}

class Tips {
  /**
   * The bubble shown: which tip (or Help card), at what. No anchor: a card's Try it found its
   * button nowhere on screen, so the bubble sits low in the middle.
   */
  current = $state<{
    id: string;
    anchor: HTMLElement | null;
    text: () => string;
    /** From a Help card's Try it (no No more tips: it was asked for) */
    tried?: boolean;
  } | null>(null);
  /** Tips whose slow way was used often enough: shown when the screen is calm (TipBubble) */
  due = $state<TipId[]>([]);
  /** This device's app starts (the first one shows no tips) */
  #starts = 0;
  #started = false;

  /** Counts this start once (MainApp, when the app is unlocked) */
  start() {
    if (this.#started) return;
    this.#started = true;
    this.#starts = read(STARTS, 0) + 1;
    write(STARTS, this.#starts);
    // The When menu's start-date line was put away on this device before it was a tip.
    if (read(OLD_START_HINT, false)) {
      this.learned('start-date');
      localStorage.removeItem(OLD_START_HINT);
    }
    // Due from an earlier start: still due.
    const counts = read<Record<string, number>>(COUNTS, {});
    this.due = (Object.keys(TIPS) as TipId[]).filter(
      (id) => !this.seen(id) && (counts[id] ?? 0) >= TIPS[id].after,
    );
  }

  get on() {
    return app.synced.tips.current;
  }
  set on(v: boolean) {
    app.synced.tips.current = v;
    if (!v) this.current = null;
  }

  seen(id: TipId | InlineTipId): boolean {
    return !!app.synced.tipsSeen.current[id];
  }

  /** The slow way was used once more */
  slow(id: TipId) {
    if (this.seen(id) || this.due.includes(id)) return;
    const counts = read<Record<string, number>>(COUNTS, {});
    counts[id] = (counts[id] ?? 0) + 1;
    write(COUNTS, counts);
    if (counts[id] >= TIPS[id].after) this.due = [...this.due, id];
  }

  /** The fast way was used (or an inline tip put away): it never shows */
  learned(id: TipId | InlineTipId) {
    if (this.current?.id === id) this.current = null;
    this.due = this.due.filter((d) => d !== id);
    if (this.seen(id)) return;
    app.synced.tipsSeen.current = {
      ...app.synced.tipsSeen.current,
      [id]: new Date().toISOString(),
    };
  }

  /** Whether a bubble may show now (apart from the screen being calm) */
  get allowed(): boolean {
    return this.on && this.#starts >= 2 && Date.now() - read(LAST, 0) >= GAP_MS;
  }

  /** Another bubble (a week-1 offer of the guide, guide.svelte.ts) took today's one */
  spend() {
    write(LAST, Date.now());
  }

  /** Shows a due tip at its anchor (seen once it's answered with Got it, see `ok`) */
  show(id: TipId, anchor: HTMLElement) {
    write(LAST, Date.now());
    this.due = this.due.filter((d) => d !== id);
    this.current = { id, anchor, text: TIPS[id].text };
  }

  /** Explanations put away this start: they come again on a later one, as a snoozed tip does */
  #putAway = new Set<string>();

  /**
   * A checklist or subtask just started (EXPLAIN): what it is, pointing at `anchor` (its field),
   * unless tips are off, it was seen or put away this start, or another bubble shows. Someone who
   * has used them before (`usedBefore`, asked once) never gets it: it's for the first time.
   */
  explain(
    id: ExplainId,
    anchor: HTMLElement | null,
    text: () => string,
    usedBefore: () => boolean,
  ) {
    if (!this.on || this.seen(id) || this.#putAway.has(id) || this.current) return;
    if (usedBefore()) return this.learned(id);
    write(LAST, Date.now());
    this.current = { id, anchor, text };
  }

  /** Got it: the tip shown is seen, on every device */
  ok() {
    const shown = this.current;
    this.current = null;
    if (shown) this.learned(shown.id as TipId);
  }

  /**
   * A Help card's Try it (Settings › Help, lib/help-cards.ts): once Settings has closed, the
   * bubble points at the real button. A tip about the same thing counts as learned; this doesn't
   * count against the one-a-day gap.
   */
  point(card: { id: string; anchor: string; text: () => string; tip?: TipId }) {
    if (card.tip) this.learned(card.tip);
    this.current = { id: card.id, anchor: inSight(card.anchor), text: card.text, tried: true };
  }

  /**
   * Put away without Got it (a tap elsewhere, Escape, its button gone): snoozed, so it comes again
   * on a later start; seen only after the last snooze. A Help card's Try it was asked for: nothing
   * to snooze.
   */
  hide() {
    const shown = this.current;
    this.current = null;
    if (!shown || shown.tried || !(shown.id in TIPS || explains(shown.id))) return;
    if (explains(shown.id)) this.#putAway.add(shown.id);
    const r = snooze(read<Record<string, number>>(SNOOZED, {}), shown.id);
    write(SNOOZED, r.counts);
    if (r.seen) this.learned(shown.id as TipId);
  }

  /** Settings › Help: every tip can show again (from the next start on, see `start`) */
  reset() {
    app.synced.tipsSeen.current = {};
    app.synced.tips.current = true;
    write(COUNTS, {});
    write(SNOOZED, {});
    write(LAST, 0);
    this.due = [];
    this.current = null;
  }
}

export const tips = new Tips();
