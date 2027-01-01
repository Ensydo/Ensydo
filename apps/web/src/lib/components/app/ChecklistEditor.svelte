<script lang="ts">
  import { announce } from '#lib/announce.js';
  import { refocusMoved } from '#lib/move-key.js';
  import { lightPlugins } from '#lib/dnd.js';
  import { untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { m } from '#lib/i18n.js';
  import { dragLabel } from '#lib/telemetry-span.js';
  import {
    foldBlock,
    LINE_PAUSE_MS,
    lineMotion,
    markLine,
    reducedMotion,
  } from '#lib/motion.svelte.js';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Plus from '@lucide/svelte/icons/plus';
  import { move as moveIds } from '@dnd-kit/helpers';
  import { DragDropProvider } from '@dnd-kit/svelte';
  import {
    newId,
    newIdNow,
    orderBetween,
    type ChecklistChange,
    type ChecklistValues,
  } from '@ensydo/kernel';
  import type { ChecklistItem } from '#lib/checklist.js';
  import { reorder } from '#lib/tasks.js';
  import { ChecklistButton, ChecklistField } from '#lib/components/ui/checklist/index.js';
  import ChecklistRow from './ChecklistRow.svelte';
  import { fieldsClearOfFade } from '#lib/scroll-within.js';
  import { oneLine } from '#lib/one-line.js';
  import { holdUnsaved } from '#lib/unsaved.js';

  let {
    taskId,
    formerIds = [],
    items,
    onchange,
    ondelete,
  }: {
    /** The task the lines are of */
    taskId: string;
    /** Its IDs in the lists it was in before (Task.formerIds) */
    formerIds?: string[];
    /** Open lines first, each by order (Task.checklist) */
    items: ChecklistItem[];
    /**
     * One change to a line: the core's (`checklist` Events, DR-2), and what it does to the lines
     * by ID (a new line with its order), for a draft's lines and what's shown before the view
     * has it. For the task they were changed in, also when the write comes later (a tick's
     * pause, typing's), after another task is shown.
     */
    onchange: (
      taskId: string,
      change: ChecklistChange,
      lines: Record<string, Partial<ChecklistValues>>,
    ) => Promise<unknown> | undefined;
    /** The red x: the caller deletes it and offers Undo. */
    ondelete: (item: ChecklistItem) => void;
  } = $props();

  /**
   * Lines just added, shown before the write comes back through the view, so the focus moves to
   * them at once (typing straight on mustn't land in the line above).
   */
  let added = $state<ChecklistItem[]>([]);
  /**
   * Where moved lines go, before the write comes back through the view: the next key press, or a
   * line added meanwhile, goes by the order shown. `writing`: until its own write is back. (A line
   * moved down and up again gets the order it had, which the view still has: let go by that, the
   * first move's write, still on its way, showed the line where it no longer was.)
   */
  const placed = new SvelteMap<string, { order: string; writing: boolean }>();
  const all = $derived.by(() => {
    const known = new Set(items.map((i) => i.id));
    const extra = added.filter((i) => !known.has(i.id));
    if (!extra.length && !placed.size) return items;
    return [...items, ...extra]
      .map((i) => (placed.has(i.id) ? { ...i, order: placed.get(i.id)!.order } : i))
      .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
  });
  $effect(() => {
    for (const [id, { order, writing }] of placed) {
      const i = items.find((x) => x.id === id);
      if ((!writing && i?.order === order) || (!i && added.every((x) => x.id !== id)))
        placed.delete(id);
    }
  });
  // Once there, they're the view's (which also knows when they're deleted again).
  $effect(() => {
    if (added.some((x) => items.some((i) => i.id === x.id)))
      added = added.filter((x) => items.every((i) => i.id !== x.id));
  });
  /**
   * Lines just ticked or unticked: shown so in their place for a moment, then they move (the
   * change is written then) and fold into the other part.
   */
  const ticked = new SvelteMap<string, boolean>();
  /** Their writes while they pause */
  let pausing: (() => void)[] = [];
  function toggle(item: ChecklistItem, d: boolean) {
    const id = taskId;
    const write = () => {
      clearTimeout(pause);
      pausing = pausing.filter((w) => w !== write);
      markLine(item.id);
      onchange(
        id,
        { op: 'tick', line: item.id, done: d },
        { [item.id]: { done: d ? new Date().toISOString() : null } },
      );
    };
    let pause: ReturnType<typeof setTimeout> | undefined;
    if (reducedMotion()) return write();
    ticked.set(item.id, d);
    pausing.push(write);
    pause = setTimeout(write, LINE_PAUSE_MS);
  }
  // Once the view has it, the line is the view's again.
  $effect(() => {
    for (const [id, d] of ticked) {
      const i = items.find((x) => x.id === id);
      if (!i || !!i.done === d) ticked.delete(id);
    }
  });
  /** A line as shown: ticked at once */
  const shown = (i: ChecklistItem): ChecklistItem =>
    ticked.has(i.id) ? { ...i, done: ticked.get(i.id) ? (i.done ?? 'now') : null } : i;
  const open = $derived(all.filter((i) => !i.done));
  const done = $derived(items.filter((i) => i.done));
  /** Completed lines shown: open at first (folded before) */
  let doneOpen = $state(true);
  let newText = $state('');
  /** A line to focus once it shows up (just added, or the one above a removed one) */
  let focusId = $state<string | null>(null);
  let addInput = $state<HTMLTextAreaElement | null>(null);

  /** IDs of the open lines while dragging, and until the new order is saved */
  let dragIds = $state<string[] | null>(null);
  let dragging = false;
  /** Puts an open line at `to` among them; false: it's there already */
  function moveLine(id: string, to: number): boolean {
    const updates = reorder(open, id, to);
    if (!updates.length) return false;
    const write = onchange(
      taskId,
      { op: 'move', line: id, to },
      Object.fromEntries(updates.map((u) => [u.id, { order: u.order }])),
    );
    const now = updates.map((u) => [u.id, { order: u.order, writing: !!write }] as const);
    for (const [line, place] of now) placed.set(line, place);
    // Back in the view (or not stored), unless the line has moved on since.
    const back = () => {
      for (const [line, place] of now) if (placed.get(line) === place) placed.delete(line);
    };
    // (Not stored: whoever writes it says so.)
    void write?.then(back, back);
    return true;
  }
  const shownOpen = $derived.by(() => {
    if (!dragIds) return open;
    const byId = new Map(open.map((i) => [i.id, i]));
    return dragIds.flatMap((id) => byId.get(id) ?? []);
  });
  $effect(() => {
    const now = open.map((i) => i.id).join();
    if (dragIds && !dragging && now === dragIds.join()) dragIds = null;
  });

  /** An ID ready for the next line, so adding one needn't wait */
  let spare: string | null = null;
  const refill = () => void newId().then((id) => (spare = id));
  refill();

  /**
   * The task shown and its last open line's place, as last seen. The field below is also left as
   * the details take it off the page, and the task may be gone from the props by then: what was
   * typed was lost with it (wfgdxuBA).
   */
  const at = untrack(() => ({ task: taskId, last: open.at(-1)?.order ?? null }));
  $effect(() => {
    const [task, last] = [taskId, open.at(-1)?.order ?? null];
    // Another task in the same details: what was typed is the one's it was typed for. (The same
    // one moved to another list, here or on another device, is typed on.)
    if (task !== at.task && !untrack(() => formerIds.includes(at.task))) {
      untrack(addTyped);
      // Its lines the view didn't have yet aren't this task's.
      added = [];
      placed.clear();
    }
    Object.assign(at, { task, last });
  });

  /** Adds a line after `after` (null: at the end of the open lines) and returns its ID. */
  async function add(text: string, after: ChecklistItem | null): Promise<string> {
    const { task, last } = at;
    const id = spare ?? newIdNow() ?? (await newId());
    spare = null;
    refill();
    const i = after ? open.findIndex((x) => x.id === after.id) : -1;
    const before = after ? (open[i]?.order ?? null) : last;
    const next = after ? (open[i + 1]?.order ?? null) : null;
    const order = orderBetween(before, next && next > (before ?? '') ? next : null);
    if (!next) at.last = order;
    if (task === at.task) added = [...added, { id, text, done: null, order }];
    onchange(
      task,
      { op: 'add', text, after: after?.id ?? null, line: id },
      { [id]: { text, order } },
    );
    return id;
  }

  /** Saves a line's text, to the task it's typed in (read as the typing starts: ChecklistRow). */
  function textOf(line: string) {
    const task = taskId;
    return (text: string) => onchange(task, { op: 'edit', line, text }, { [line]: { text } });
  }

  /** The line typed below: added on Enter, and when leaving it (it's kept, like a line's edit). */
  function addTyped() {
    const text = newText.trim();
    newText = '';
    if (text) void add(text, null);
  }

  // Ticked or typed right before the page goes: stored, or kept for the next start (kept-edits.ts).
  $effect(() =>
    holdUnsaved(() => {
      for (const write of pausing) write();
      addTyped();
    }),
  );

  /** The cursor goes on to the line above `item`, which goes; from the first to the add field. */
  function focusAbove(item: ChecklistItem) {
    const above = open[open.findIndex((x) => x.id === item.id) - 1];
    if (above) focusId = above.id;
    else addInput?.focus();
  }

  function removeLine(item: ChecklistItem) {
    onchange(
      at.task,
      { op: 'delete', line: item.id },
      { [item.id]: { deletedAt: new Date().toISOString() } },
    );
  }
</script>

<!-- (Clipped at its bottom while a line moves: lib/motion/folds clipLines; room for rings and
     the lines' highlight, ChecklistRow.) -->
<section
  class="flex flex-col clip-room"
  data-checklist
  aria-label={m.checklist()}
  data-testid="checklist"
  {@attach fieldsClearOfFade}
>
  <!-- Checked lines are sortables too (disabled): every row needs the provider. -->
  <DragDropProvider
    plugins={lightPlugins}
    onDragStart={() => {
      dragLabel('checklist-drag', true);
      dragging = true;
      dragIds = open.map((i) => i.id);
    }}
    onDragOver={(e) => {
      if (dragIds) dragIds = moveIds(dragIds, e);
    }}
    onDragEnd={(e) => {
      dragLabel(e.canceled ? 'drag-cancel' : 'drop', false);
      dragging = false;
      const id = e.operation.source?.id;
      if (e.canceled || !dragIds || typeof id !== 'string') {
        dragIds = null;
        return;
      }
      if (!moveLine(id, dragIds.indexOf(id))) dragIds = null;
    }}
  >
    <ul class="flex flex-col">
      {#each shownOpen as item, index (item.id)}
        <ChecklistRow
          item={shown(item)}
          {index}
          focus={focusId === item.id}
          onfocused={() => (focusId = null)}
          ontext={textOf(item.id)}
          ontoggle={(d) => toggle(item, d)}
          ondelete={(typing) => {
            if (typing) focusAbove(item);
            ondelete(item);
          }}
          onenter={(empty) => {
            if (empty) addInput?.focus();
            // Focused before the ID is back: typing on goes to the new line.
            else void add('', item).then((id) => (focusId = id));
          }}
          onempty={() => removeLine(item)}
          onarrow={(step) => {
            const to = open.findIndex((x) => x.id === item.id) + step;
            if (!open[to] || !moveLine(item.id, to)) return;
            announce(m.moved_place({ n: to + 1, count: open.length }));
            refocusMoved(`[data-line-id="${CSS.escape(item.id)}"] textarea`);
          }}
          onbackspace={() => {
            focusAbove(item);
            removeLine(item);
          }}
        />
      {/each}
    </ul>
    <form
      class="flex min-h-check-line items-start gap-[0.625rem] pe-1 md:min-h-8"
      onsubmit={(e) => {
        e.preventDefault();
        addTyped();
      }}
    >
      <Plus class="text-primary mt-[0.53125rem] size-tick shrink-0 md:mt-[0.5rem] md:size-4" />
      <!-- Wraps like a line (ChecklistRow); Enter adds it. -->
      <ChecklistField
        bind:ref={addInput}
        placeholder={m.checklist_add()}
        aria-label={m.checklist_add()}
        enterkeyhint="next"
        data-testid="checklist-add"
        bind:value={newText}
        oninput={() => {
          if (newText.includes('\n')) newText = oneLine(newText);
        }}
        onkeydown={(e) => {
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            addTyped();
          }
        }}
        onblur={addTyped}
      />
    </form>
    {#if done.length}
      <h3 class="mt-1" in:lineMotion out:lineMotion>
        <!-- The chevron in the column of the + and the boxes, its text where theirs starts; greyer
             than the lines and Add an item. -->
        <ChecklistButton
          look="fold"
          aria-expanded={doneOpen}
          data-testid="checklist-done"
          onclick={() => (doneOpen = !doneOpen)}
        >
          <span class="grid size-tick shrink-0 place-items-center md:size-4">
            <ChevronRight
              class="size-3.5 transition-transform duration-(--motion-move) ease-(--ease-out) {doneOpen
                ? 'rotate-90'
                : ''}"
            />
          </span>
          {m.checklist_completed({ count: done.length })}
        </ChecklistButton>
      </h3>
      {#if doneOpen}
        <ul class="flex flex-col" in:foldBlock out:foldBlock data-testid="checklist-done-list">
          {#each done as item (item.id)}
            <ChecklistRow
              item={shown(item)}
              index={-1}
              focus={focusId === item.id}
              onfocused={() => (focusId = null)}
              ontext={textOf(item.id)}
              ontoggle={(d) => toggle(item, d)}
              ondelete={() => ondelete(item)}
              onenter={() => addInput?.focus()}
              onbackspace={() => removeLine(item)}
              onempty={() => removeLine(item)}
            />
          {/each}
        </ul>
      {/if}
    {/if}
  </DragDropProvider>
</section>
