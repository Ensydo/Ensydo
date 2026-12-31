<script lang="ts" module>
  import { draggableAttrs } from '#lib/dnd.js';

  /**
   * Rows whose sortable isn't made yet (by their element), and what makes it. A press or focus on
   * one makes its own at once (flushSync), before the event reaches the row: dnd-kit's sensors
   * listen on the row itself. The others wait for idle time as before, unless a drag starts: it
   * needs them as places to drop, so they're all made then. (Making them all at the first press
   * was ~55 ms per list at 4x CPU in the click that opened a task: jdiErjNs.)
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  const waiting = new Map<Element, () => void>();
  let listening = false;
  function listen() {
    if (listening || typeof document === 'undefined') return;
    listening = true;
    const wake = (e: Event) => {
      if (!waiting.size) return;
      const t = e.target;
      const row = t instanceof Element ? t.closest('[data-testid=task]') : null;
      const fn = row && waiting.get(row);
      if (!fn) return;
      fn();
      flushSync();
    };
    for (const type of ['pointerdown', 'focusin'])
      document.addEventListener(type, wake, { capture: true });
  }
  /** Makes every waiting row's sortable now (a drag starting) */
  function wakeAll() {
    if (!waiting.size) return;
    for (const fn of [...waiting.values()]) fn();
    flushSync();
  }
  /** Drag managers whose drag start makes the waiting rows (`wakeAll`) */
  const hooked = new WeakSet<object>();
  /**
   * Rows waiting for idle time, in the order they came. One idle callback makes as many as its
   * idle period leaves room for, then asks for the next: other idle work (the warm card,
   * WarmCard.svelte) gets its turn between, not after every row of a list.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  const queue = new Set<() => void>();
  let asked = false;
  function ask() {
    if (asked || !queue.size) return;
    asked = true;
    const run = (deadline?: IdleDeadline) => {
      asked = false;
      // (No idle time came within the timeout, a busy page: a few at a time all the same.)
      let left = !deadline || deadline.didTimeout ? 8 : Infinity;
      for (const fn of queue) {
        queue.delete(fn);
        fn();
        flushSync();
        if (--left <= 0 || (deadline && !deadline.didTimeout && deadline.timeRemaining() < 4))
          break;
      }
      ask();
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 1000 });
    else setTimeout(run, 50);
  }
  /** Runs `fn` after the frame, in idle time (`queue`); returns what drops it */
  function later(fn: () => void): () => void {
    queue.add(fn);
    ask();
    return () => queue.delete(fn);
  }
</script>

<script lang="ts">
  import type { createSortable } from '@dnd-kit/svelte/sortable';
  import { getDragDropManager } from '@dnd-kit/svelte';
  import { flushSync, onMount, untrack, type ComponentProps } from 'svelte';
  import SortableBinding from './SortableBinding.svelte';
  import TaskRow from './TaskRow.svelte';
  import { m } from '#lib/i18n.js';

  /**
   * A TaskRow dragged as a whole, inside a DragDropProvider.
   *
   * Its dnd-kit sortable is made after the frame the row came in (SortableBinding): one per row
   * registering with the drag manager was ~55 ms of the task that opened a list at 4× CPU, for
   * rows nobody had touched yet (Vdj17aCJ; AGENTS.md, as little as possible on the main thread).
   * A press or focus before that makes them at once (`waiting`), and so does a row that comes
   * while something is dragged (it's a place to drop, or the dragged task's new row).
   */
  let {
    index,
    group = '',
    flip = false,
    ...rest
  }: Omit<ComponentProps<typeof TaskRow>, 'sortable'> & {
    index: number;
    /** The section it's in ('' for none); tasks can be dragged between sections. */
    group?: string;
    /**
     * Drag's group mode moves the rows making room itself (FLIP, `Drag.#setIds`), as a group
     * growing moves rows whose place didn't change: no transition of dnd-kit's then.
     */
    flip?: boolean;
  } = $props();

  const manager = getDragDropManager();
  let live = $state(untrack(() => !manager?.dragOperation.status.idle));
  // (Raw: a deep $state proxy read the sortable's getters once, so `isDragging` never changed.)
  let sortable = $state.raw<ReturnType<typeof createSortable> | null>(null);
  const wake = () => (live = true);
  /** The row's element, once it's there (the key it waits under) */
  let node: Element | null = null;
  onMount(() => {
    if (live) return;
    listen();
    if (manager && !hooked.has(manager)) {
      hooked.add(manager);
      manager.monitor.addEventListener('beforedragstart', wakeAll);
    }
    if (node) waiting.set(node, wake);
    const cancel = later(() => {
      if (node) waiting.delete(node);
      live = true;
    });
    return () => {
      cancel();
      if (node) waiting.delete(node);
    };
  });
  $effect(() => {
    if (live && node) waiting.delete(node);
  });
  const attrs = draggableAttrs(() => {});
  /** In a list only to look at (TZUZD20X) it's no row to drag, nor a place to drop */
  const fixed = $derived(!!rest.task.lookOnly);
</script>

{#if fixed}
  <TaskRow {...rest} dragDisabled={m.drag_reason_look()} />
{:else}
  {@render draggable()}
{/if}

{#snippet draggable()}
  {#if live}
    <SortableBinding id={rest.task.id} {index} {group} {flip} onready={(s) => (sortable = s)} />
  {/if}
  <TaskRow
    {...rest}
    sortable={{
      attach: (el) => {
        attrs(el);
        if (node !== el) {
          if (node) waiting.delete(node);
          node = el;
          if (!untrack(() => live)) waiting.set(el, wake);
        }
        return sortable?.attach(el);
      },
      get isDragging() {
        return sortable?.isDragging ?? false;
      },
      get isDropping() {
        return sortable?.isDropping ?? false;
      },
      moved: () => {
        const t = sortable?.sortable.manager?.dragOperation.transform;
        return t ? Math.hypot(t.x, t.y) : 0;
      },
      // A long press held still opens the task's menu: then it isn't a drag.
      cancel: () => {
        if (sortable?.isDragging) sortable.sortable.manager?.actions.stop({ canceled: true });
      },
    }}
  />
{/snippet}
