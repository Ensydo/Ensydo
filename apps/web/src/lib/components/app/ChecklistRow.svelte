<script lang="ts">
  import { MOVE_KEYS, onMoveKey } from '#lib/move-key.js';
  import { named } from '#lib/named.js';
  import { lineMotion } from '#lib/motion.svelte.js';
  import { TASK_CHECKBOX } from '#lib/checkbox.js';
  import { m } from '#lib/i18n.js';
  import {
    ChecklistButton,
    ChecklistField,
    ChecklistText,
  } from '#lib/components/ui/checklist/index.js';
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
  import { holdUnsaved } from '#lib/unsaved.js';
  import { replaceLinkAgain, titleParts, type WrittenLink } from '#lib/links.js';
  import { tick } from 'svelte';
  import LineText from './LineText.svelte';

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
    onarrow,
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
    /** The red x or a swipe: deleted with Undo. `typing`: by touch, out of typing in it */
    ondelete: (typing?: boolean) => void;
    /** Enter: a new line below (or, in an empty one, on to adding at the end) */
    onenter: (empty: boolean) => void;
    /** Backspace in an empty line: it goes, the focus moves up */
    onbackspace: () => void;
    /** Left empty: it goes without a trace */
    onempty: () => void;
    /** Alt and an arrow key: one place up or down */
    onarrow?: (step: 1 | -1) => void;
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
  /** Its text as read, with its links (none to show: null) */
  let shown = $state<HTMLElement | null>(null);
  /**
   * A link in it is its own (LineText): neither ticks nor edits the line. Pressed beside one, the
   * line is edited.
   * Touch: the text takes no touches until the line is tapped, so holding it drags the line
   * instead of selecting a word; a tap puts the caret at its end.
   */
  function tapped(e: MouseEvent) {
    const on = e.target as Element;
    if (editing || !field || on.closest('button, a[href]')) return;
    const touch = touchOnly();
    if (!touch && !shown?.contains(on)) return;
    // (Some of it was selected with the mouse, to copy it.)
    const selected = getSelection();
    if (!touch && selected?.isCollapsed === false && shown?.contains(selected.anchorNode)) return;
    const at = touch ? null : writtenAt(e);
    field.focus();
    field.setSelectionRange(at ?? field.value.length, at ?? field.value.length);
  }

  /** Where in the text as it's written the shown one was clicked (null: past it, or not known) */
  function writtenAt(e: MouseEvent): number | null {
    const pos = document.caretPositionFromPoint?.(e.clientX, e.clientY);
    if (!shown || !pos || !shown.contains(pos.offsetNode)) return null;
    const range = document.createRange();
    range.setStart(shown, 0);
    range.setEnd(pos.offsetNode, pos.offset);
    // What's between the last link before it and the click is as it's written.
    const before = [...shown.querySelectorAll('a')].filter((a) => range.intersectsNode(a));
    const last = before.at(-1);
    const end = parts.filter((p) => p.href)[before.length - 1]?.to ?? 0;
    if (last?.contains(pos.offsetNode)) return end;
    if (last) range.setStartAfter(last);
    return end + range.toString().length;
  }

  const SAVE_DELAY_MS = 300;
  const PRESS_OVER_MS = 100;
  // A local draft while typing, so remote updates don't fight with it.
  let draft = $state('');
  let editing = $state(false);
  /**
   * Something was pressed while it's written in: it stays as it was written until that press is
   * over. With its links, or saying what it did until what was typed is stored, it can take fewer
   * lines, and what was pressed would move away from under the finger.
   */
  let pressed = $state(false);
  const parts = $derived(titleParts(draft));
  const hasLinks = $derived(parts.some((p) => p.href));
  /** A link is the last it says */
  const endsInLink = $derived(!!parts.findLast((p) => p.href || p.text.trim())?.href);
  const showsLinks = $derived(hasLinks && !editing && !pressed);
  $effect(() => {
    if (!editing) return;
    const press = () => {
      pressed = true;
      const over = () => {
        removeEventListener('pointerup', over, true);
        removeEventListener('pointercancel', over, true);
        // (Its click comes right after.)
        setTimeout(() => (pressed = false), PRESS_OVER_MS);
      };
      // (Captured: a drag's end goes no further than the document.)
      addEventListener('pointerup', over, true);
      addEventListener('pointercancel', over, true);
    };
    addEventListener('pointerdown', press, true);
    return () => removeEventListener('pointerdown', press, true);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Typed and not saved yet: where it goes */
  let pending: ((text: string) => void) | null = null;
  /** Removed already (Backspace, the x): leaving it then changes nothing */
  let gone = false;
  /** Being put elsewhere by a key, which takes the focus off it: not left, so an empty one stays */
  let moving = false;
  /** The x is pressed by a finger, not with a mouse */
  let touched = false;
  /**
   * What it said before a link's menu changed it, until the view has the change: the view comes again
   * with the old text meanwhile, and a second change made from that would undo the first.
   */
  const before: string[] = [];
  $effect(() => {
    const now = item.text;
    if (editing) before.length = 0;
    if (editing || pressed || before.includes(now)) return;
    before.length = 0;
    draft = now;
  });
  function flush() {
    clearTimeout(timer);
    pending?.(draft);
    pending = null;
  }
  /** A link's menu changed it or took it away (`href` left out): that much of the line, as it is now */
  function onrelink(link: WrittenLink, text: string, href?: string) {
    const next = replaceLinkAgain(draft, link, text, href);
    if (next === null || next === draft) return;
    before.push(draft);
    draft = next;
    ontext(next);
  }
  $effect(() => () => flush());
  // Typed right before the page goes: stored, or kept for the next start.
  $effect(() => holdUnsaved(flush));
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<li
  class={cn(
    // Its highlight (hover, swipe) reaches 0.375rem past the column on both sides, so the box
    // isn't on its edge; the row pads it back, the box stays in line.
    'group/check relative -mx-1.5 touch-pan-y rounded-control',
    // Touch: holding the line drags it, never selects its text (nor shows iOS's callout).
    'pointer-coarse:select-none pointer-coarse:touch-callout-none',
    sortable.isDragging && 'opacity-40',
  )}
  data-testid="checklist-item"
  data-line-id={item.id}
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
      // phones, the box a row's square (16 px; 19 on phones),
      // the text 15 px on both, as the description and comments.
      // A long line wraps (all of it shows): the box and buttons stay by its first line.
      'relative flex min-h-check-line items-start gap-[0.625rem] rounded-control ps-1.5 pe-2.5 md:min-h-8',
      swipe.dx ? 'bg-background' : 'hover:bg-accent/50',
      // Snapping back is a move.
      !swipe.active && 'transition-transform duration-(--motion-move) ease-(--ease-out)',
    )}
    style:transform={swipe.dx ? `translateX(${swipe.dx}px)` : undefined}
  >
    <!-- As a task row's box: its size and its square (was round and smaller). -->
    <Checkbox
      size="line"
      checked={!!item.done}
      onCheckedChange={(v) => {
        flush();
        ontoggle(v === true);
      }}
      aria-label={named(item.done ? m.mark_not_done() : m.mark_done(), item.text)}
      class={cn(TASK_CHECKBOX, 'mt-[0.53125rem] md:mt-[0.5rem]')}
    />
    {#if showsLinks}
      <ChecklistText bind:ref={shown} done={!!item.done} room={endsInLink}>
        <LineText text={draft} {onrelink} />
      </ChecklistText>
    {/if}
    <ChecklistField
      line
      done={!!item.done}
      covered={showsLinks}
      bind:ref={field}
      class={cn(!editing && 'pointer-coarse:pointer-events-none')}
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
        if (!draft.trim() && !gone && !moving) onempty();
      }}
      aria-keyshortcuts={onarrow ? MOVE_KEYS : undefined}
      onkeydown={(e) => {
        if (onarrow) {
          moving = true;
          void tick().then(() => (moving = false));
          if (onMoveKey(onarrow)(e)) return;
          moving = false;
        }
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
      }}
    />
    <!-- While typing in it (and on hover with a mouse): the x deletes it, with Undo. -->
    <ChecklistButton
      look="remove"
      aria-label={m.checklist_delete()}
      data-testid="checklist-delete"
      onpointerdown={(e) => (touched = e.pointerType !== 'mouse')}
      onmousedown={(e) => {
        // The x is there while the field has the focus: taking it, a tap hid the x before its click
        // (and would close the keyboard).
        if (touched) e.preventDefault();
      }}
      onclick={() => {
        pending = null;
        gone = true;
        clearTimeout(timer);
        ondelete(touched && editing);
      }}
    >
      <X class="size-control-icon" />
    </ChecklistButton>
    {#if !item.done}
      <!-- Mouse: the grip at the right, on hover (touch screens hold the line instead). -->
      <ChecklistButton look="grip" tabindex={-1} aria-label={m.drag_reorder()} data-grip>
        <GripVertical class="size-4" />
      </ChecklistButton>
    {/if}
  </div>
</li>
