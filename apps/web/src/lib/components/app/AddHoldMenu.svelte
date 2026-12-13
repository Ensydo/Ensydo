<script lang="ts">
  import { askFlag } from '#lib/dev-flags.svelte.js';
  import { keyboardFocus } from '#lib/focus-modality.js';
  import { openAsk } from '#lib/ai/ask-ui.svelte.js';
  import { untrack, type Snippet } from 'svelte';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { reducedMotion, MOTION } from '#lib/motion.svelte.js';
  import { motionIn, motionOut } from '#lib/motion/runtime/transitions.js';
  import { CURVES, REST, type Frame, type Track } from '#lib/motion/runtime/plan.js';
  import { play } from '#lib/motion/runtime/play.js';
  import { slowed } from '#lib/animation-speed.js';
  import { tick as buzz } from '#lib/haptics.js';
  import { closeOnBack } from '#lib/back.svelte.js';
  import SheetMenu from './SheetMenu.svelte';
  import type { HoldSlide } from '#lib/mobile-nav/add-drag.svelte.js';
  import Ask from '@lucide/svelte/icons/message-circle-question-mark';

  /**
   * + held (FFDjCKKn; the user's look B, 2026-12-02: "B, but have Task in there too, and use the
   * real task checkbox and the real note icon we use in lists"; 2026-12-03: Section too, "order
   * from top to bottom: Section, Ask, Routine, Note, Task"): one island card in the bar's material
   * grows out of + with Task, Note, Routine, Ask and Section (where the list can get one) as rows, and
   * the bar's grey oval slides from row to row under the finger. The finger that held + slides onto
   * one and lets go; let go without sliding, it stays open for a tap. Every row is a plain button
   * too (a screen reader's long press, the keyboard: Arrow up on +), and the one under the finger
   * has the oval, so nothing depends on feeling a buzz.
   */
  type HoldKind = 'task' | 'note' | 'habit' | 'ask' | 'section';

  let {
    open = $bindable(false),
    plus,
    mark,
    label,
    closeLabel,
    kindLabel,
    hint,
    section,
    omit = [],
    onpick,
  }: {
    open?: boolean;
    /** The + it opens from */
    plus: HTMLElement | undefined;
    /** A kind's mark as list rows have it (the checkbox, the note's, the routine's, a section's) */
    mark: Snippet<['task' | 'note' | 'habit' | 'section']>;
    /** Its name (Add) and the scrim's (Close): the bar's strings, so they stay in its chunk (a string
     * both import is split into a chunk of its own, which the start then loads apart) */
    label: string;
    closeLabel: string;
    /** Task, Note, Routine (the start has them too: the header's Add menu, the sheet) */
    kindLabel: (kind: 'task' | 'note' | 'habit') => string;
    /** A first-run line at the card's top (that + can also be dragged), or none */
    hint: string | null;
    /** Section's name where the list shown can get a new section (as its sheet and the header's Add
     * offer one), else none: no row */
    section: string | null;
    /** Kinds left out here (Task where only notes are made, Routine in the Notes view) */
    omit?: HoldKind[];
    /** `at`: where the finger lifted on it (a slide's pick), else none */
    onpick: (kind: HoldKind, at?: { x: number; y: number }) => void;
  } = $props();

  // Nearest the thumb first: Task right above +, then Note, Routine, Ask, Section (listed top down
  // reversed).
  const kinds = $derived.by(() => {
    const all: { kind: HoldKind; label: string }[] = [
      { kind: 'task', label: kindLabel('task') },
      { kind: 'note', label: kindLabel('note') },
      { kind: 'habit', label: kindLabel('habit') },
      { kind: 'ask', label: m.add_kind_ask() },
      ...(section ? [{ kind: 'section' as const, label: section }] : []),
    ];
    return all.filter((k) => !omit.includes(k.kind));
  });

  /** Between the card and + */
  const GAP = 12;
  /** Where it stands: its right edge on the +'s, its bottom GAP above it; `s`: the +'s size */
  let at = $state({ right: 22, bottom: 96, s: 60 });
  /** The row under the finger while it slides (or focused from the keys) */
  let hot = $state<HoldKind | null>(null);
  let listEl = $state<HTMLElement>();

  function place() {
    // (Its place, not the button: held, that's lifted and a touch bigger.)
    const r = (plus?.parentElement ?? plus)?.getBoundingClientRect();
    if (!r) return;
    at = { right: innerWidth - r.right, bottom: innerHeight - r.top + GAP, s: r.width || 60 };
  }

  /** Opens it for the finger that held +: what that finger does next */
  export function slide(): HoldSlide {
    byKeys = false;
    place();
    hot = null;
    open = true;
    const start = plus?.getBoundingClientRect();
    /** The finger left +: letting go now picks, or closes over nothing */
    let left = false;
    return {
      move(e) {
        if (start && !inside(start, e.clientX, e.clientY, 8)) left = true;
        // (Still on +: nothing under it, however the card is drawn while it grows.)
        const now = left ? under(e.clientX, e.clientY) : null;
        if (now !== hot) {
          hot = now;
          if (now) buzz();
        }
      },
      up(e) {
        const pick = left ? under(e.clientX, e.clientY) : null;
        hot = null;
        if (pick) return choose(pick, { x: e.clientX, y: e.clientY });
        // Let go over +: it stays for a tap. Slid away to nothing: it closes.
        if (left) open = false;
        else nearest()?.focus({ preventScroll: true });
      },
      cancel() {
        hot = null;
        open = false;
      },
    };
  }

  /** + keys: Arrow up opens it (the keyboard's long press) */
  export function keys(e: KeyboardEvent) {
    if (e.key !== 'ArrowUp' || open) return;
    e.preventDefault();
    openForKeys();
  }

  /** +'s context menu (a screen reader's long press; a finger's opened it already) */
  export function context() {
    if (!open) openForKeys();
  }

  /** Opened without a finger on it (the keyboard, a screen reader): the first row focused */
  function openForKeys() {
    byKeys = true;
    place();
    hot = null;
    open = true;
    requestAnimationFrame(() => nearest()?.focus({ preventScroll: true }));
  }

  const rows = () => [...(listEl?.querySelectorAll<HTMLElement>('[data-hold-kind]') ?? [])];
  /** The row nearest the + (Task), first for the keys */
  const nearest = () => rows().at(-1);

  const inside = (r: DOMRect, x: number, y: number, pad: number) =>
    x > r.left - pad && x < r.right + pad && y > r.top - pad && y < r.bottom + pad;

  /**
   * The row at (x, y): by its height (the rows touch, so the gap is the card's padding), from a
   * thumb's width left of the card to the screen's edge, so a slide up and a little left finds it.
   * Where the rows rest, not where they're drawn: while the card grows out of + its rows are drawn
   * lower, over + itself.
   */
  function under(x: number, y: number): HoldKind | null {
    if (!listEl) return null;
    const top = innerHeight - at.bottom - listEl.offsetHeight;
    const left = innerWidth - at.right - listEl.offsetWidth;
    for (const b of rows()) {
      const rowTop = top + b.offsetTop;
      if (y > rowTop - 3 && y < rowTop + b.offsetHeight + 3 && x > left + b.offsetLeft - 48)
        return b.dataset.holdKind as HoldKind;
    }
    return null;
  }

  /** Opened from the keys or a screen reader: closing gives the focus back to + */
  let byKeys = false;
  function close() {
    open = false;
    if (byKeys) plus?.focus({ preventScroll: true });
  }

  /** Ask picked: Ask itself with Ask's flag on (cNWkU9Bm), else a stub that says what it
   * will be */
  let askOpen = $state(false);
  function choose(kind: HoldKind, at?: { x: number; y: number }) {
    open = false;
    if (kind === 'ask') {
      if (askFlag.on()) openAsk();
      else askOpen = true;
    }
    onpick(kind, at);
  }

  function rowKeys(e: KeyboardEvent) {
    const buttons = rows();
    const i = buttons.indexOf(document.activeElement as HTMLElement);
    // (Listed top to bottom as Section, Ask, Routine, Note, Task: up is the next one away from +.)
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = e.key === 'ArrowUp' ? i - 1 : i + 1;
      buttons[(next + buttons.length) % buttons.length]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      byKeys = true;
      close();
    } else if (e.key === 'Tab') {
      // (A menu is one stop: Tab leaves it, closed.)
      open = false;
    }
  }

  closeOnBack(
    () => open,
    () => (open = false),
  );

  /**
   * The oval: under the hot row, sliding from row to row as the bar's does between places; shown
   * where it is when it comes (no slide in from the last one).
   */
  let oval = $state<{ y: number; h: number; glide: boolean; shown: boolean } | null>(null);
  $effect(() => {
    const k = hot;
    const row = k ? rows().find((b) => b.dataset.holdKind === k) : undefined;
    const was = untrack(() => oval);
    // (Gone: it stays where it was, fading, and comes back without a slide.)
    oval = row
      ? {
          y: row.offsetTop,
          h: row.offsetHeight,
          glide: !!was?.shown && !reducedMotion(),
          shown: true,
        }
      : was && { ...was, glide: false, shown: false };
  });

  /**
   * The card grows out of + (as the bar's Search and Browse grow out of the pill): from a circle
   * the +'s size on the + to the card above it, fading in fast so the + isn't covered by a white
   * disc; shrinks back into it going. Reduced motion: a fade.
   */
  function grow(node: HTMLElement, dir: 'in' | 'out') {
    const reduced = reducedMotion();
    const { s } = at;
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    const away: Frame = reduced
      ? { ...REST, opacity: 0 }
      : {
          ...REST,
          opacity: 0,
          ty: GAP + s,
          clip: {
            top: Math.max(0, h - s),
            right: 0,
            bottom: 0,
            left: Math.max(0, w - s),
            r: s / 2,
          },
        };
    const ms = reduced ? MOTION.fade : dir === 'in' ? MOTION.panel : MOTION.sheetOut;
    const track: Track = {
      key: 'hold-menu',
      kind: dir === 'in' ? 'enter' : 'leave',
      from: dir === 'in' ? away : REST,
      to: dir === 'in' ? REST : away,
      duration: ms,
      delay: 0,
      curve: dir === 'in' ? CURVES.sheet : CURVES.in,
      // (In: seen at once; out: seen until it's nearly back in the +.)
      fade: reduced
        ? undefined
        : dir === 'in'
          ? { curve: CURVES.linear, duration: MOTION.fade / 2, delay: 0 }
          : { curve: CURVES.linear, duration: MOTION.fade / 2, delay: ms - MOTION.fade / 2 },
    };
    // (Taken over mid-motion, play() goes on from where it's drawn.) Going, it takes no taps.
    if (dir === 'out') node.inert = true;
    play(node, track);
    return { duration: slowed(ms) };
  }

  const scrimFade = {
    preset: {
      away: { ...REST, opacity: 0 },
      inMs: MOTION.move,
      outMs: MOTION.popOut,
      curve: CURVES.out,
    },
    reduced: false,
  };
</script>

{#if open}
  <!-- A tap beside it closes it -->
  <button
    type="button"
    class="bg-scrim/60 fixed inset-0 z-(--z-dock)"
    aria-label={closeLabel}
    tabindex={-1}
    data-testid="hold-menu-scrim"
    onclick={close}
    in:motionIn={scrimFade}
    out:motionOut={scrimFade}
  ></button>
  <div
    bind:this={listEl}
    class="hold-island surface-float fixed z-(--z-overlay) flex w-52 flex-col p-(--hold-pad)"
    style:right="{at.right}px"
    style:bottom="{at.bottom}px"
    role="menu"
    tabindex={-1}
    aria-label={label}
    aria-describedby={hint ? 'hold-menu-hint' : undefined}
    data-testid="hold-menu"
    onkeydown={rowKeys}
    in:grow={'in'}
    out:grow={'out'}
  >
    <div
      class={cn(
        'hold-oval hold-inner pointer-events-none absolute inset-x-(--hold-pad) top-0',
        oval?.glide && 'hold-oval-glide',
      )}
      style:height="{oval?.h ?? 0}px"
      style:translate="0 {oval?.y ?? 0}px"
      style:opacity={oval?.shown ? 1 : 0}
      aria-hidden="true"
    ></div>
    {#if hint}
      <p
        role="none"
        id="hold-menu-hint"
        class="text-muted-foreground relative px-3.5 pt-2 pb-1 text-meta"
        data-testid="add-drag-hint"
      >
        {hint}
      </p>
    {/if}
    {#each [...kinds].reverse() as k (k.kind)}
      {@const lit = hot === k.kind}
      <button
        type="button"
        role="menuitem"
        tabindex={-1}
        class="hold-inner relative flex h-12 w-full items-center gap-3 px-4 text-left font-semibold"
        data-hold-kind={k.kind}
        data-on={lit || undefined}
        data-testid="hold-{k.kind}"
        onclick={() => choose(k.kind)}
        onfocus={(e) => {
          // (The keys' place gets the oval too; a finger's let go focuses Task without it.)
          if (keyboardFocus(e.currentTarget as HTMLElement)) hot = k.kind;
        }}
        onblur={() => {
          if (hot === k.kind) hot = null;
        }}
      >
        <!-- The list's own marks (the bar's drop outline has them too): the checkbox, the note's
             mark, the routine's, a section's; Ask's bubble as big. All in the words' colour
             (2026-12-02), as the desktop's New ▾ has them -->
        <span class="hold-mark grid size-5 shrink-0 place-items-center" aria-hidden="true">
          {#if k.kind === 'ask'}
            <Ask class="size-4 max-md:size-[1.1875rem]" />
          {:else}
            {@render mark(k.kind)}
          {/if}
        </span>
        {k.label}
      </button>
    {/each}
  </div>
{/if}

<SheetMenu bind:open={askOpen} title={m.add_kind_ask()} testid="hold-ask-soon">
  <p class="text-muted-foreground text-row px-3 pb-3">{m.add_hold_ask_soon()}</p>
</SheetMenu>

<style>
  /* The bar's open card: its corners, and the plain popover it opens to (MobileNav's
     .pill-surface-clip with [data-card]) */
  .hold-island {
    --hold-radius: 26px;
    --hold-pad: 5px;
    border-radius: var(--hold-radius);
  }
  /* A row and the oval: concentric with the card (its radius less its padding;
     2026-12-02: rounder, to match the popup's corners) */
  .hold-inner {
    border-radius: calc(var(--hold-radius) - var(--hold-pad));
  }
  /* The checkbox's line and the note's mark in the text's colour, as Routine's and Ask's are
     (a list row draws them faint) */
  .hold-mark :global([data-slot='checkbox']) {
    --tw-inset-ring-color: currentColor;
  }
  .hold-mark :global([data-slot='note-mark']) {
    color: currentColor;
  }
  /* The bar's grey oval (MobileNav's nav[data-pill-plus] .pill-here-glide) */
  .hold-oval {
    background: color-mix(in oklab, var(--foreground) 5%, var(--popover));
    transition: opacity var(--motion-fade) linear;
  }
  :global(.dark) .hold-oval {
    background: color-mix(in oklab, var(--foreground) 10%, var(--popover));
  }
  .hold-oval-glide {
    transition:
      translate var(--motion-move) var(--ease-out),
      opacity var(--motion-fade) linear;
  }
</style>
