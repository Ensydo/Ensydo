<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import type { Snippet } from 'svelte';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import { NOTE_MARK, TASK_CHECKBOX } from '#lib/checkbox.js';
  import { cn } from '#lib/utils.js';
  import { hidesElsewhere } from '#lib/add-rows.js';
  import NoteMark from './NoteMark.svelte';
  import Sprout from '@lucide/svelte/icons/sprout';
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import { tips } from '#lib/tips.svelte.js';
  import { addKey } from '#lib/add-key.svelte.js';
  import { Kbd } from '#lib/components/ui/kbd/index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * "Add a task" at the end of a list's part (desktop), very quiet: the + under the checkboxes, the
   * text under the titles, T beside it until that's been used a few times (lib/add-key). One shows at a time (layout.css [data-add-row]): the part under the
   * pointer's, else the one of the tasks without a section. It always keeps its room, so nothing
   * moves as it fades and slides in and out (layout.css); a short row (24px at any density), so the room it keeps under a
   * section isn't a gap. While something is dragged none shows, in the same room; nor while the
   * new task it opened is being written (`adding`, 9cy4QWb8: it stays hidden, in its room, rather
   * than going on below the card).
   */
  let {
    label,
    fallback = false,
    adding = false,
    text,
    testid = 'add-row',
    onopen,
  }: {
    /** For screen readers: where it adds ("Add a task to Groceries") */
    label?: string;
    /** Shown while the pointer is over no other part (the tasks without a section) */
    fallback?: boolean;
    /** A new task is being written in its part (in place, not over the page) */
    adding?: boolean;
    /** What it says, when it adds something else than a task (Routines: "Add a routine") */
    text?: string;
    /** Today's and a list's Routines: `habit-add-row` (not a task's Add a task, as tips anchor on) */
    testid?: string;
    /** `kind`: Note picked; a card opened at once takes it from addBar.withKind too */
    onopen: (kind?: 'note') => void;
  } = $props();

  const { drag, nav, addBar, data, filter, habits } = getWorkspace();
  /** (1Gbh2nbZ) A notebook and the Notes view add notes */
  const notes = $derived(nav.notesOnly);
  /**
   * (brA9mCfX) A task's add row: + then Task and Note, each its own button, and
   * Routine on the list's own row (`fallback`) while it has no routines: its first one starts here,
   * later ones in its Routines part.
   */
  const kinds = $derived(!text && !notes);
  const routineList = $derived.by(() => {
    const l = nav.list;
    if (!kinds || !fallback || !l || l.kind === 'area' || l.inbox || l.archivedAt) return null;
    if (filter.hiddenKinds.has('habit') || data.view.habits.some((h) => h.listId === l.id))
      return null;
    return l;
  });
  /**
   * The marks raised from the line's middle toward the words' capitals: 2 px put them right on the
   * capitals, which read as too high on Windows and Linux (2026-12-02); 1 px, a little
   * under them, on the lowercase letters' weight.
   */
  const LIFT = '-translate-y-px';
  function open(kind?: 'note') {
    // Added with the mouse: N does it from anywhere (tips.svelte.ts).
    tips.slow('add-key');
    addBar.withKind(kind, () => onopen(kind));
  }
</script>

{#if kinds}
  <!-- The row's attributes on a group of buttons: the same room, fading and hiding (layout.css) -->
  <div
    class="text-muted-foreground flex w-full items-center gap-0.5 text-sm"
    data-add-row
    data-kinds
    data-fallback={fallback || undefined}
    {@attach fallback && hidesElsewhere}
    data-dragging={drag.dragging || undefined}
    data-adding={adding || undefined}
    data-testid={testid}
  >
    <!-- + New ☐ Task: one button (2026-12-02), the + in the rows' checkbox column (17 px,
         9 px in) and "New" on their titles' line (11 px on), as TaskRow has them; then Note
         (and Routine) of their own. -->
    <button
      type="button"
      class="group/add hover:text-foreground hover:bg-fill-quiet focus-ring flex h-6 shrink-0 items-center rounded-md ps-[9px] pe-2.5 pt-0.5"
      aria-label={label ?? m.add_task()}
      data-testid="add-row-task"
      {...tip(m.new_task(), 'T')}
      onclick={() => open()}
    >
      <Plus class="size-[17px] {LIFT}" aria-hidden="true" />
      <span class="ms-[11px]">{m.sidebar_new()}</span>
      <!-- (As far from New as the buttons are from each other: pe-2.5, gap-0.5, ps-2.5) -->
      <span class="ms-[1.375rem] flex items-center gap-1.5"
        >{@render taskMark()}{m.add_kind_task()}</span
      >
      <!-- T beside it until it's been used a few times (lib/add-key) -->
      {#if addKey.hint}<Kbd
          class="text-subtle-foreground bg-fill-quiet ms-2 h-4.5 min-w-4.5 pointer-coarse:hidden"
          >T</Kbd
        >{/if}
    </button>
    {@render kind(m.add_kind_note(), 'N', noteMark, () => open('note'), 'add-row-note')}
    {#if routineList}{@const l = routineList}{@render kind(
        m.add_kind_habit(),
        undefined,
        routineMark,
        () => habits.create(l.id),
        'add-row-routine',
      )}{/if}
  </div>
{:else}
  <button
    type="button"
    class="text-muted-foreground hover:text-foreground focus-ring flex w-full items-center gap-3 rounded-md px-2 text-left text-sm"
    aria-label={label}
    data-add-row
    data-fallback={fallback || undefined}
    {@attach fallback && hidesElsewhere}
    data-dragging={drag.dragging || undefined}
    data-adding={adding || undefined}
    data-testid={testid}
    onclick={() => open()}
  >
    <span class="flex h-6 shrink-0 items-center"><Plus class="size-4" /></span>
    {text ?? (notes ? m.add_note() : m.add_task())}
    {#if addKey.hint && !text}<Kbd
        class="text-subtle-foreground bg-fill-quiet h-4.5 min-w-4.5 pointer-coarse:hidden"
        >{notes ? 'N' : 'T'}</Kbd
      >{/if}
  </button>
{/if}

{#snippet kind(
  name: string,
  key: string | undefined,
  icon: Snippet,
  onclick: () => void,
  testid: string,
)}
  <button
    type="button"
    class="group/add hover:text-foreground hover:bg-fill-quiet focus-ring flex h-6 items-center gap-1.5 rounded-md px-2.5 pt-0.5"
    data-testid={testid}
    {...tip(name, key)}
    {onclick}
  >
    {@render icon()}{name}
  </button>
{/snippet}

<!-- The rows' own marks (2026-12-02): an open task's checkbox, a note's page -->
{#snippet taskMark()}<TaskCheckbox
    mark
    checked={false}
    class={cn(TASK_CHECKBOX, 'size-3.5 group-hover/add:inset-ring-foreground', LIFT)}
  />{/snippet}
{#snippet noteMark()}<NoteMark class="size-3.5 group-hover/add:text-foreground {LIFT}" />{/snippet}
{#snippet routineMark()}<!-- (In the marks' colour, NOTE_MARK's: not brighter than the box and the page; all three
  light up with their word on hover) -->
  <Sprout
    class="size-3.5 {NOTE_MARK} group-hover/add:text-foreground {LIFT}"
    aria-hidden="true"
  />{/snippet}
