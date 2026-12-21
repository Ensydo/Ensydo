<script lang="ts">
  import { tick } from 'svelte';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { SectionIcon } from '#lib/section-icon.js';
  import { m } from '#lib/i18n.js';
  import { showsAreas, sidebarAreas } from '#lib/areas.svelte.js';
  import { EASE, MOTION, reducedMotion } from '#lib/motion.svelte.js';
  import { clipResize } from '#lib/chrome-motion.svelte.js';
  import { slowed } from '#lib/animation-speed.js';
  import { CURVES, REST, type Track } from '#lib/motion/runtime/plan.js';
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import { ownerOf, play } from '#lib/motion/runtime/play.js';
  import type { List } from '#lib/tasks.js';
  import { SHARED_WITH_YOU } from '@ensydo/kernel';
  import ListIcon from './ListIcon.svelte';
  import AreaIcon from './AreaIcon.svelte';
  import SheetMenuItem from './SheetMenuItem.svelte';
  import { Separator } from '#lib/components/ui/separator/index.js';
  import { afterFirstFrame } from '#lib/calm.js';

  /**
   * The phone's Move to (in a SheetMenu): the Inbox, then each area's lists under its name (once
   * there's more than one area, as in the sidebar); an area itself is no place for a task. A list
   * with sections opens in their place, sliding in from the right as the lists go to the left:
   * the list itself (no section) and its sections. Back slides them the other way. Above the
   * lists, the sections of the list the task is in, under a hairline: the nearest move is one tap.
   * `onpick(listId, section)`: section null is the list without a section.
   */
  let {
    lists,
    listId = null,
    section = null,
    current,
    onpick,
  }: {
    lists: List[];
    /** Where the task is now (checked; the way there too) */
    listId?: string | null;
    section?: string | null;
    /** The list whose sections come first (the tasks' own; for several, the one they share) */
    current?: string | null;
    onpick: (listId: string, section: string | null) => void;
  } = $props();

  const inbox = $derived(lists.find((l) => l.inbox));
  /** The areas with their lists, in the sidebar's order (never an area as a place) */
  const groups = $derived(sidebarAreas(lists));
  const headings = $derived(showsAreas(groups));
  /** The list whose sections come first: `current` if given, else the task's */
  const near = $derived(current === undefined ? listId : current);
  const nearSections = $derived(lists.find((l) => l.id === near)?.sections ?? []);
  /**
   * Opening, only the rows a screen can show are built in the tap; the rest after its first frame
   * (docs/development.md#a-tap-does-only-its-first-frame, eoAHOVCm: an account's every list was
   * built before the sheet moved). A row is at least 48 px, so these fill the sheet past its
   * max-height: its height, which it slides in by, is the same with the rest in.
   */
  let all = $state(false);
  void afterFirstFrame(() => (all = true));
  const firstRows = Math.ceil(innerHeight / 48);
  /** How many of each area's lists are shown (all of them once the first frame is drawn) */
  const shown = $derived.by(() => {
    if (all) return groups.map((g) => g.lists.length);
    let left = firstRows - nearSections.length - (inbox ? 1 : 0);
    return groups.map((g) => {
      const n = Math.max(0, Math.min(g.lists.length, left));
      left -= n;
      return n;
    });
  });
  /** The list opened into its sections (none: all the lists) */
  let opened = $state<string | null>(null);
  /** Which way the last step went: 1 into a list, -1 back out */
  let dir = $state(1);
  /** The list open now; one gone meanwhile (or an area) goes back to the lists */
  const here = $derived(
    opened ? lists.find((l) => l.id === opened && l.kind !== 'area') : undefined,
  );
  const opens = (l: List) => l.sections.length > 0;
  const into = (l: List) => step(1, l.id);
  const back = () => step(-1, null);

  /**
   * The level going is lifted out of the layout where it was,
   * so the sheet takes the new level's height at once; its top edge moves there by a clip (the
   * handle along), no height animated.
   */
  let levels = $state<HTMLElement>();
  async function step(d: number, next: string | null) {
    const box = levels;
    const before = box?.offsetHeight ?? 0;
    dir = d;
    opened = next;
    const surface = box?.closest<HTMLElement>('[data-sheet]');
    if (!box || !surface || reducedMotion()) return;
    await tick();
    clipResize(surface, box, before, {
      up: true,
      slide: true,
      options: { duration: MOTION.move, easing: EASE.out },
    });
  }
  /** As in the sidebar: the Inbox is blue unless it has a colour of its own. */
  const iconClass = (l: List) => (l.inbox && !l.color ? 'size-5 text-inbox' : 'size-5');
  /**
   * A level slides by its own width (nothing fades), both ways on one curve so the old and the new
   * move in step (`motionOut`'s ease-in would pull them apart).
   */
  const slideBy = (node: Element, from: number, out: boolean) => {
    if (reducedMotion())
      return out
        ? motionOut(node, { preset: preset('fade') })
        : motionIn(node, { preset: preset('fade') });
    const el = node as HTMLElement;
    const away = { ...REST, tx: from * el.offsetWidth };
    const track: Track = {
      key: 'move-level',
      kind: out ? 'leave' : 'enter',
      from: out ? REST : away,
      to: out ? away : REST,
      duration: MOTION.move,
      delay: 0,
      curve: CURVES.out,
    };
    // (Taken over: from where it's drawn.)
    const now = ownerOf(el)?.playing.drawn();
    if (now) track.from = now;
    play(el, track);
    return { duration: slowed(MOTION.move) };
  };
  const slide = (node: Element, { from }: { from: number }) => slideBy(node, from, false);
  /**
   * Going: it's lifted it out of the layout where it was: by its bottom, which stays where it
   * is while the sheet takes the new level's height (its top edge moves).
   */
  const slideOut = (node: Element, { from }: { from: number }) => {
    Object.assign((node as HTMLElement).style, { position: 'absolute', inset: 'auto 0 0 0' });
    return slideBy(node, from, true);
  };
</script>

{#snippet row(l: List, name: string)}
  <SheetMenuItem
    checked={!opens(l) && l.id === listId}
    testid={opens(l) ? 'move-list' : 'move-target'}
    onclick={() => (opens(l) ? into(l) : onpick(l.id, null))}
  >
    {#snippet icon()}<ListIcon list={l} class={iconClass(l)} />{/snippet}
    <span class="flex items-center gap-2">
      <span class="min-w-0 flex-1 truncate">{name || m.untitled()}</span>
      {#if opens(l)}
        {#if l.id === listId}<span class="bg-state size-1.5 shrink-0 rounded-full"></span>{/if}
        <ChevronRight class="size-4 shrink-0" />
      {/if}
    </span>
  </SheetMenuItem>
{/snippet}

<!-- The levels share one place: the old one slides out as the new one slides in. The box (which
     clipResize counter-slides) and each level stay on layers of their own for good
     (`will-change-transform`): layers made only for the slide went at its end, folded back into
     the sheet's, and a phone draws that frame blank (as the date sheet's Back did, aZ8gNxiF;
     MonerayY). -->
<div
  bind:this={levels}
  class="relative grid overflow-x-hidden will-change-transform *:will-change-transform"
  data-probe="move-levels"
>
  {#key here?.id ?? ''}
    <div
      class="col-start-1 row-start-1 flex min-w-0 flex-col"
      in:slide={{ from: dir }}
      out:slideOut={{ from: -dir }}
      data-testid="move-level"
    >
      {#if here}
        {@const l = here}
        <SheetMenuItem testid="move-back" onclick={back}>
          {#snippet icon()}<ChevronLeft />{/snippet}
          <span class="text-muted-foreground">{m.move_to()}</span>
        </SheetMenuItem>
        <SheetMenuItem
          checked={l.id === listId && (!section || !l.sections.some((s) => s.id === section))}
          testid="move-target"
          onclick={() => onpick(l.id, null)}
        >
          {#snippet icon()}<ListIcon list={l} class={iconClass(l)} />{/snippet}
          {l.name || m.untitled()}
        </SheetMenuItem>
        <h3 class="text-muted-foreground px-3 pt-2 pb-1 text-xs font-medium">{m.section()}</h3>
        {#each l.sections as s (s.id)}
          <SheetMenuItem
            checked={l.id === listId && s.id === section}
            testid="move-section"
            onclick={() => onpick(l.id, s.id)}
          >
            {#snippet icon()}<SectionIcon />{/snippet}
            {s.name || m.untitled()}
          </SheetMenuItem>
        {/each}
      {:else}
        {#if near && nearSections.length}
          {#each nearSections as s (s.id)}
            <SheetMenuItem
              checked={near === listId && s.id === section}
              testid="move-near"
              onclick={() => onpick(near, s.id)}
            >
              {#snippet icon()}<SectionIcon />{/snippet}
              {s.name || m.untitled()}
            </SheetMenuItem>
          {/each}
          <Separator
            class="mx-3 my-1.5 data-horizontal:w-auto first:hidden last:hidden [[role=separator]+&]:hidden"
          />
        {/if}
        {#if inbox}{@render row(inbox, inbox.name)}{/if}
        {#each groups as g, i (g.key)}
          {#if headings && shown[i]}
            <!-- With its icon in its colour, as wherever an area is named (docs/design.md) -->
            <h3
              class="text-muted-foreground flex min-w-0 items-center gap-2 px-3 pt-2 pb-1 text-xs font-medium"
              data-testid="move-area"
            >
              {#if g.area}<AreaIcon area={g.area} />{/if}
              <span class="truncate"
                >{g.area
                  ? g.area.name || m.untitled()
                  : g.key === SHARED_WITH_YOU
                    ? m.area_shared_with_you()
                    : m.area_default()}</span
              >
            </h3>
          {/if}
          {#each shown[i] === g.lists.length ? g.lists : g.lists.slice(0, shown[i]) as x (x.list.id)}{@render row(
              x.list,
              x.name,
            )}{/each}
        {/each}
      {/if}
    </div>
  {/key}
</div>
