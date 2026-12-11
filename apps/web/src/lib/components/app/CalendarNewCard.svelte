<script lang="ts">
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { markFolding } from '#lib/motion.svelte.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import NewTaskDraft from './NewTaskDraft.svelte';

  /**
   * The calendar's new task (desktop): an empty hour or day clicked, or hours dragged over. The
   * new task's card floats beside its ghost there (`addBar.newCardAnchor`, CalendarPage), with
   * the day, time and length filled in; its enlarge button moves it into the side panel (and the
   * calendar opens tasks there from then on, as minimize goes back). A click beside it adds what's
   * written.
   */
  const { data, model, act, addBar } = getWorkspace();

  const card = $derived(addBar.newCard?.at && !addBar.newCard.expanded ? addBar.newCard : null);
  const listId = $derived(card?.listId ?? data.view.inbox?.id ?? null);

  // Its size as a board's card has it (the same, kept on the device), and as small as a few lines
  // of details at the least (vIohy5ee); its right and bottom edges resize it.
  const MIN = 320;
  const MAX = 640;
  const TALL_MIN = 224;
  const clampW = (w: number) => Math.round(Math.min(MAX, Math.max(MIN, w)));
  let draggedW = $state<number | null>(null);
  let draggedH = $state<number | null>(null);
  const width = $derived(clampW(draggedW ?? prefs.boardCardWidth.current));
  const tall = $derived(draggedH ?? prefs.boardCardHeight.current);
  let el = $state<HTMLElement | null>(null);
  function resize(e: PointerEvent, edge: 'end' | 'bottom') {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const [x0, y0] = [e.clientX, e.clientY];
    const [w0, h0] = [width, el?.offsetHeight ?? TALL_MIN];
    const move = (ev: PointerEvent) => {
      if (edge === 'end') draggedW = clampW(w0 + ev.clientX - x0);
      else draggedH = Math.round(Math.max(TALL_MIN, h0 + ev.clientY - y0));
    };
    const done = () => {
      if (draggedW !== null) prefs.boardCardWidth.current = draggedW;
      if (draggedH !== null) prefs.boardCardHeight.current = draggedH;
      draggedW = draggedH = null;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', done);
      handle.removeEventListener('pointercancel', done);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', done);
    handle.addEventListener('pointercancel', done);
  }
</script>

<Popover.Root
  open={!!card}
  onOpenChange={(open) => {
    if (!open && card) addBar.closeNewCard();
  }}
>
  {#if card && listId}
    <Popover.Content
      customAnchor={addBar.newCardAnchor}
      side="right"
      align="start"
      sideOffset={8}
      collisionPadding={12}
      bind:ref={el}
      class="relative flex max-h-[calc(100dvh-1.5rem)] min-h-56 w-auto flex-col overflow-x-hidden rounded-surface py-3 pr-2 pl-3"
      style="width: {width}px; {tall ? `height: ${Math.max(TALL_MIN, tall)}px` : ''}"
      data-testid="calendar-new-card"
    >
      {#key card.key}
        <NewTaskDraft
          bind:this={addBar.newCardEl}
          lists={data.view.lists}
          tags={model.tagNames}
          {listId}
          place={card}
          kind={card.kind ?? 'task'}
          defaultDue={card.group?.due ?? null}
          defaultDuration={card.at?.duration ?? null}
          showPlace
          inline
          from={card.from}
          onexpand={() => {
            prefs.calendarDetails.current = 'panel';
            addBar.expandNewCard();
          }}
          onadd={(t) => {
            const saving = act.addTask(t);
            markFolding('new');
            addBar.newCard = null;
            return saving;
          }}
          onsubmit={() => addBar.newCardEl?.submit()}
          oncancel={addBar.dropNewCard}
          onclose={addBar.dropNewCard}
          closeButton
          needsTitle
        />
      {/key}
      <!-- Its edges resize it, as a board's card (FloatTaskCard): the right one its width, the
           bottom one its height; a double click goes back to the size it had at first -->
      {#each ['end', 'bottom'] as const as edge (edge)}
        <div
          class={[
            'group/grip absolute z-30 flex touch-none items-center justify-center',
            edge === 'bottom'
              ? 'inset-x-8 bottom-0 h-2 cursor-row-resize'
              : 'inset-y-6 end-0 w-3 cursor-col-resize',
          ]}
          role="separator"
          aria-orientation={edge === 'bottom' ? 'horizontal' : 'vertical'}
          data-testid="calendar-new-card-resize-{edge}"
          onpointerdown={(e) => resize(e, edge)}
          ondblclick={() => {
            if (edge === 'end') prefs.boardCardWidth.current = MIN;
            else prefs.boardCardHeight.current = null;
          }}
        >
          <span
            class={[
              'rounded-full transition-colors',
              edge === 'bottom' ? 'h-1 w-10' : 'h-10 w-1',
              (edge === 'bottom' ? draggedH : draggedW) !== null
                ? 'bg-ring'
                : 'group-hover/grip:bg-ring/70 bg-transparent',
            ]}
          ></span>
        </div>
      {/each}
    </Popover.Content>
  {/if}
</Popover.Root>

<style>
  /* Its details fill it, its buttons at its bottom, however tall it is (as a board's card,
     FloatTaskCard) */
  :global([data-testid='calendar-new-card'] [data-testid='task-detail']),
  :global([data-testid='calendar-new-card'] [data-testid='inline-scroll']),
  :global([data-testid='calendar-new-card'] [data-inline-scroll-wrap]) {
    flex: 1 1 auto;
  }
  /* Its bottom row in the card's colour (a popover's, as an event's card): it had the page's */
  :global([data-testid='calendar-new-card'] [data-detail-foot]) {
    background: var(--island-bg, var(--popover));
  }
</style>
