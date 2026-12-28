<script lang="ts">
  import { lineMotion } from '#lib/motion.svelte.js';
  import { TASK_CHECKBOX } from '#lib/checkbox.js';
  import { m } from '#lib/i18n.js';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import { cn } from '#lib/utils.js';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import X from '@lucide/svelte/icons/x';
  import { createSortable } from '@dnd-kit/svelte/sortable';
  import { checklistSensors } from '#lib/dnd.js';
  import { sortableTransition } from '#lib/drag-motion.svelte.js';
  import { swipeable } from '#lib/swipe.js';
  import { touchOnly } from '#lib/pointer.js';
  import type { ChecklistItem } from '#lib/checklist.js';
  import { oneLine } from '#lib/one-line.js';

  let {
    item,
    index,
    focus = false,
    onfocused,
    ontext,
    ontoggle,
    ondelete,
    onenter,
    onbackspace,
    onempty,
  }: {
    item: ChecklistItem;
    /** Its place among the open lines, for dragging; checked lines can't be dragged. */
    index: number;
    /** Focuses its text field (a line just added) */
    focus?: boolean;
    onfocused?: () => void;
    /** Saves its text (read when typing starts, so it goes to the task it was typed in) */
    ontext: (text: string) => void;
    ontoggle: (done: boolean) => void;
    /** The red x: deleted with Undo */
    ondelete: () => void;
    /** Enter: a new line below (or, in an empty one, on to adding at the end) */
    onenter: (empty: boolean) => void;
    /** Backspace in an empty line: it goes, the focus moves up */
    onbackspace: () => void;
    /** Left empty: it goes without a trace */
    onempty: () => void;
  } = $props();

  const sortable = createSortable({
    get transition() {
      return sortableTransition();
    },
    get id() {
      return item.id;
    },
    get index() {
      return index;
    },
    // Nor attached below: without a grip, dnd-kit made the whole line a disabled button, and a
    // screen reader called its box unavailable (wfgdxuBA).
    get disabled() {
      return !!item.done;
    },
    sensors: checklistSensors,
    type: 'checklist',
    accept: 'checklist',
  });

  /** Touch: swiped left, it's deleted (with Undo), as a task row can be. */
  const swipe = $state({ dx: 0, active: false, armed: false });
  let field = $state<HTMLTextAreaElement | null>(null);
  /**
   * Touch: the text takes no touches until the line is tapped, so holding it drags the line
   * instead of selecting a word; a tap puts the caret at its end.
   */
  function tapped(e: MouseEvent) {
    if (!touchOnly() || editing || !field) return;
    if ((e.target as Element).closest('button, a[href]')) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }

  const SAVE_DELAY_MS = 300;
  // A local draft while typing, so remote updates don't fight with it.
  let draft = $state('');
  let editing = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Typed and not saved yet: where it goes */
  let pending: ((text: string) => void) | null = null;
  /** Removed already (Backspace, the x): leaving it then changes nothing */
  let gone = false;
  $effect(() => {
    if (!editing) draft = item.text;
  });
  function flush() {
    clearTimeout(timer);
    pending?.(draft);
    pending = null;
  }
  $effect(() => () => flush());
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<li
  class={cn(
    // Its highlight (hover, swipe) reaches 0.375rem past the column on both sides, so the box
    // isn't on its edge; the row pads it back, the box stays in line.
    'group/check relative -mx-1.5 touch-pan-y rounded-control',
    // Touch: holding the line drags it, never selects its text (nor shows iOS's callout).
    'pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]',
    sortable.isDragging && 'opacity-40',
  )}
  data-testid="checklist-item"
  in:lineMotion|global={item.id}
  out:lineMotion|global={item.id}
  data-hold-drag
  onclick={tapped}
  {@attach !item.done && sortable.attach}
  {@attach swipeable({
    state: swipe,
    enabled: (dir) => dir === 'left' && !editing,
    onswipe: () => {
      pending = null;
      gone = true;
      clearTimeout(timer);
      ondelete();
    },
    paused: () => sortable.isDragging || editing,
  })}
>
  {#if swipe.dx < 0}
    <div
      class={cn(
        'bg-destructive absolute inset-0 flex items-center justify-end rounded-control px-4 text-sm font-medium text-white transition-opacity',
        !swipe.armed && 'opacity-60',
      )}
      data-testid="checklist-swipe"
      aria-hidden="true"
    >
      {m.action_delete()}
    </div>
  {/if}
  <div
    class={cn(
      // Values from the tuning lab (TjCIRQjx), at Normal text size:
      // phones 14 px text, 36 px rows, 18 px round boxes, 10 px to the text; desktop 13.5, 30,
      // 15, 10. In rem (the root is 16 px), so text size scales them.
      // The text since: the description's size on both, 3IBVQu7r. Rows 34 px on desktops, 36 on
      // phones, the box a row's square (16 px; 19 on phones; /dev/type-tune),
      // the text 15 px on both, as the description and comments (/dev/list-look).
      // A long line wraps (all of it shows): the box and buttons stay by its first line.
      'relative flex min-h-[2.25rem] items-start gap-[0.625rem] rounded-control ps-1.5 pe-2.5 md:min-h-8',
      swipe.dx ? 'bg-background' : 'hover:bg-accent/50',
      // Snapping back is a move.
      !swipe.active && 'transition-transform duration-(--motion-move) ease-(--ease-out)',
    )}
    style:transform={swipe.dx ? `translateX(${swipe.dx}px)` : undefined}
  >
    <!-- As a task row's box: its size and its square (was round and smaller). -->
    <Checkbox
      checked={!!item.done}
      onCheckedChange={(v) => {
        flush();
        ontoggle(v === true);
      }}
      aria-label={item.done ? m.mark_not_done() : m.mark_done()}
      class={cn(TASK_CHECKBOX, 'mt-[0.53125rem] size-[1.1875rem] md:mt-[0.5rem] md:size-4')}
    />
    <!-- (Its text centred in a one-line row: (row − 1.2 lines) / 2 above and below.) -->
    <textarea
      bind:this={field}
      rows="1"
      class={cn(
        'peer/field placeholder:text-muted-foreground field-sizing-content min-w-0 flex-1 resize-none bg-transparent py-[0.5625rem] text-row leading-[1.2] font-normal wrap-anywhere outline-none md:py-2 md:text-check',
        !editing && 'pointer-coarse:pointer-events-none',
        // Done reads muted, like a finished task or subtask (one convention, D3Z5jj6w).
        // Open ones at 82 % ink: a step quieter than the title.
        item.done ? 'text-muted-foreground' : 'text-foreground',
      )}
      aria-label={m.checklist_item()}
      enterkeyhint="next"
      bind:value={draft}
      {@attach (el) => {
        if (focus) {
          el.focus();
          onfocused?.();
        }
      }}
      oninput={() => {
        // (One line: pasted line breaks become spaces.)
        if (draft.includes('\n')) draft = oneLine(draft);
        pending ??= ontext;
        clearTimeout(timer);
        timer = setTimeout(flush, SAVE_DELAY_MS);
      }}
      onfocus={() => (editing = true)}
      onblur={() => {
        editing = false;
        flush();
        if (!draft.trim() && !gone) onempty();
      }}
      onkeydown={(e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          flush();
          onenter(draft.trim() === '');
        } else if (e.key === 'Backspace' && draft === '') {
          e.preventDefault();
          pending = null;
          gone = true;
          onbackspace();
        }
      }}></textarea>
    <!-- While typing in it (and on hover with a mouse): the x deletes it, with Undo. -->
    <button
      type="button"
      class="focus-ring text-destructive hover:bg-destructive-soft hidden size-control-sm shrink-0 place-items-center rounded-md group-focus-within/check:grid group-hover/check:grid"
      aria-label={m.checklist_delete()}
      data-testid="checklist-delete"
      onclick={() => {
        pending = null;
        gone = true;
        clearTimeout(timer);
        ondelete();
      }}
    >
      <X class="size-control-icon" />
    </button>
    {#if !item.done}
      <!-- Mouse: the grip at the right, on hover (touch screens hold the line instead). -->
      <button
        type="button"
        class="focus-ring text-muted-foreground hover:text-foreground grid size-7 shrink-0 cursor-grab touch-none place-items-center rounded-md opacity-0 peer-focus/field:hidden group-hover/check:opacity-100 focus-visible:opacity-100 active:cursor-grabbing pointer-coarse:hidden"
        aria-label={m.drag_reorder()}
        data-grip
      >
        <GripVertical class="size-4" />
      </button>
    {/if}
  </div>
</li>
