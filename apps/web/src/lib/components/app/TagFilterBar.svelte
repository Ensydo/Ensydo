<script lang="ts">
  import ArrowDownToLine from '@lucide/svelte/icons/arrow-down-to-line';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import UserRound from '@lucide/svelte/icons/user-round';
  import CircleDashed from '@lucide/svelte/icons/circle-dashed';
  import Tag from '@lucide/svelte/icons/tag';
  import { app } from '#lib/app.svelte.js';
  import { chip } from '#lib/chip.js';
  import { m } from '#lib/i18n.js';
  import { colorBg } from '#lib/lists.js';
  import { NOBODY, filterTags, type AssigneePick } from '@ensydo/kernel';
  import { tagKey } from '#lib/tasks.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';
  import { sideFade } from '#lib/scroll-fade.js';
  import { EASE, MOTION, markGroupFold, reducedMotion } from '#lib/motion.svelte.js';
  import { measureGlide } from '#lib/chrome-motion.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { listChrome } from '#lib/list-chrome.svelte.js';
  import FilterChipMenu from './FilterChipMenu.svelte';
  import KindFilterChip from './KindFilterChip.svelte';
  import { ITEM_KINDS } from '#lib/workspace/filter.svelte.js';
  import MemberAvatar from './MemberAvatar.svelte';
  import { viewInset } from '#lib/glass.js';

  /**
   * A row of chips above the tasks: who they're assigned to (one chip opening a menu, a sheet on
   * phones, to choose people, Unassigned too; while any task is assigned; choosing one again leaves
   * their tasks out instead, e.g. "Not you") and Tags, one chip the same way, offering the tags
   * the tasks in view have (11Kcm9fH: one chip per tag crowded the bar). Choosing some narrows the
   * view to the tasks with all of them (a parent tag takes its children); the page filter's
   * mechanism hides the rest. In a list or a board, Completed first: chosen, a list's
   * completed tasks show where they were, a board's Completed column unfolds. Hidden while
   * there's nothing to choose. In a list holding more than one kind of thing, Types after it: the
   * kinds it holds, to show only one or hide one (KindFilterChip). In a list it sits below the description and scrolls away with the
   * tasks (inline); elsewhere under the header.
   *
   * A chip that isn't chosen is plain text (no fill until hovered), and the row starts a chip's
   * padding to the left, so the first one's icon lines up with the header's. While anything is
   * chosen, Reset slides in at the start and lets it all go. Phones the same, bigger.
   *
   * Inline, it scrolls away with the list, also while anything is chosen: the header then shows
   * what's chosen once it's out of sight (listChrome.chipsAway; B6UPcQs4, no bars stuck on top of
   * each other).
   */
  let { inline = false }: { inline?: boolean } = $props();
  const { filter, model, nav, shell, data } = getWorkspace();

  // eslint-disable-next-line ensydo-style/tokens -- a letter inside a 16 px avatar
  const TINY_LETTER = 'text-[8px]';

  const chips = $derived.by(() => {
    const here = nav.tag ? tagKey(nav.tag) : null;
    const found = filterTags(model.filterable.map((t) => t.tags)).filter(
      (c) => tagKey(c.tag) !== here,
    );
    // A chosen tag stays, even when no task has it any more, so it can be let go.
    const missing = [...filter.tags, ...filter.excludedTags]
      .filter((t) => !found.some((c) => tagKey(c.tag) === tagKey(t)))
      .map((tag) => ({ tag, count: 0 }));
    return [...found, ...missing];
  });
  /** The tags as the Tags filter offers them, with how many tasks have each */
  const tagOptions = $derived(chips.map((c) => ({ id: c.tag, label: c.tag, count: c.count })));
  /** The tags as the Tags filter takes them: taken in, left out (a task needs every one taken in) */
  const tagChoice = {
    get: (tag: string) => filter.tagPick(tag),
    set: (tag: string, pick: AssigneePick) => filter.setTagPick(tag, pick),
    delete: (tag: string) => filter.setTagPick(tag, undefined),
    clear: () => {
      filter.tags = [];
      filter.excludedTags = [];
    },
  };
  /**
   * The list's completed tasks can be shown. On a board the chip unfolds its Completed column
   * (on or off, as the column's own header does); on one whose View hides that column, it shows
   * it while on (Nd78SGCk: the board had no way to see them at all).
   */
  /**
   * Its completed tasks, with those completed long ago that aren't read yet (cold), and the
   * completed subtasks of open tasks, here and in an area's lists: the chip shows those too, under
   * their parents (w09tM9XK)
   */
  const doneCount = $derived(
    nav.list
      ? model.listDone.length + model.doneSubtasks + (data.olderCount(nav.list.id) ?? 0)
      : (model.viewDone?.length ?? 0) +
          (nav.current === 'anytime' && !nav.tag && !nav.savedFilter
            ? (data.olderCount('') ?? 0)
            : 0),
  );
  /**
   * In a list or a board, and in the views of tasks that have completed ones of their own (Today,
   * Upcoming, Anytime, Someday, Assigned, a tag, a saved filter of open tasks; oA7g6iFw), the
   * same chip
   */
  /** A list's board: its Completed column unfolded or not (a smart view's board: in its columns) */
  const listBoard = $derived(nav.board && !!nav.list);
  const doneChip = $derived(
    (!!nav.list || !!model.viewDone) && (doneCount > 0 || model.doneOpen.current),
  );
  /** Who the tasks in view are assigned to (you first), with their emails for the avatars */
  const assignees = $derived.by(() => {
    const me = app.me?.id;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built fresh, never mutated after
    const found = new Map<string, string | null>();
    let nobody = false;
    const tasks = model.doneOpen.current
      ? [...model.filterable, ...(nav.list ? model.listDone : (model.viewDone ?? []))]
      : model.filterable;
    for (const t of tasks) {
      // Only members of its list: a task moved out of a shared one may still name someone.
      const who = app.assigneeOf(t);
      if (!who) nobody = true;
      else if (!found.has(who.id)) found.set(who.id, who.email);
    }
    // A chosen one stays, so it can be let go.
    for (const id of filter.assignees.keys())
      if (id === NOBODY) nobody = true;
      else if (!found.has(id)) found.set(id, null);
    if (!found.size) return [];
    const name = (id: string) =>
      id === me ? m.comment_you() : app.nameOf(id, found.get(id) ?? null) || m.comment_someone();
    const people = [...found.keys()]
      .map((id) => ({
        id,
        label: name(id),
        notLabel: id === me ? m.filter_not_you() : undefined,
        email: found.get(id) ?? null,
      }))
      .sort((a, b) => Number(b.id === me) - Number(a.id === me) || a.label.localeCompare(b.label));
    return nobody
      ? [
          ...people,
          {
            id: NOBODY,
            label: m.filter_assignee_none(),
            notLabel: m.filter_assignee_any(),
            email: null,
          },
        ]
      : people;
  });
  /**
   * A list's kinds with how many it holds of each (its open tasks and notes, its routines): the
   * Types chip, while it holds more than one. A hidden one stays, so it can be shown again, and the chip with it.
   */
  const kinds = $derived.by(() => {
    const list = nav.list;
    if (!list) return [];
    const count = { task: 0, note: 0, habit: 0 };
    for (const t of model.filterable) count[t.kind]++;
    for (const h of data.view.habits) if (h.listId === list.id) count.habit++;
    const found = ITEM_KINDS.map((kind) => ({ kind, count: count[kind] })).filter(
      (o) => o.count > 0 || filter.hiddenKinds.has(o.kind),
    );
    // One kind left with another hidden (its last task deleted): the chip stays to show it again.
    return found.length > 1 || filter.hiddenKinds.size ? found : [];
  });
  const filtered = $derived(
    filter.hiddenKinds.size > 0 ||
      filter.tags.length > 0 ||
      filter.excludedTags.length > 0 ||
      filter.assignees.size > 0 ||
      (doneChip && model.doneOpen.current),
  );

  /** A chip's look: plain until chosen. */
  const chipClass = (on: boolean) =>
    cn(
      chip(shell.phone),
      'focus-ring cursor-pointer',
      on ? 'bg-accent text-foreground' : 'text-muted-foreground bg-transparent',
    );

  /** Inline: tells the header whether the chips have scrolled out of sight at the list's top. */
  function away(el: HTMLElement) {
    const root = el.closest<HTMLElement>('.overflow-y-auto');
    if (!root) return;
    // Above where the view starts: under the glass header that's still inside the scroller
    // (lib/glass.ts), so its scrolling is watched too, not only its edge.
    const check = () => {
      frame = 0;
      listChrome.chipsAway =
        el.getBoundingClientRect().bottom <= root.getBoundingClientRect().top + viewInset(root);
    };
    let frame = 0;
    const onscroll = () => (frame ||= requestAnimationFrame(check));
    const io = new IntersectionObserver(check, { root });
    io.observe(el);
    root.addEventListener('scroll', onscroll, { passive: true });
    return () => {
      io.disconnect();
      root.removeEventListener('scroll', onscroll);
      cancelAnimationFrame(frame);
      listChrome.chipsAway = false;
    };
  }

  function reset() {
    filter.clearTags();
    // (Only folded, on a board: a list's choice of a Completed section stays.)
    if (doneChip) model.doneOpen.current = false;
  }

  /**
   * The reset lies over the start of the chips' strip, which
   * makes room for it while it's shown (so the strip itself stays where it is, and what's
   * scrolled in it isn't cut off); the chips take their new place at once and glide there, the
   * reset is uncovered from its left edge, or covered going (the CSS below).
   */
  let chipsEl = $state<HTMLElement>();
  let resetEl = $state<HTMLElement>();
  let glide: ReturnType<typeof measureGlide> | null = null;
  $effect.pre(() => {
    void filtered;
    glide = chipsEl ? measureGlide(chipsEl.children) : null;
  });
  $effect(() => {
    void filtered;
    const play = glide;
    glide = null;
    if (play && !reducedMotion()) play({ duration: MOTION.move, easing: EASE.out });
  });
</script>

{@render bar()}

{#snippet bar()}
  {#if filter.available && (chips.length || doneChip || assignees.length || kinds.length)}
    <div
      class={cn(
        'relative flex shrink-0 items-center gap-1.5 pb-2',
        shell.phone ? '-ms-3' : '-ms-2.5',
        inline
          ? 'max-sm:ps-2 md:px-2 md:pt-2'
          : 'px-2 max-sm:ps-4 md:ps-[calc(var(--gs,var(--g,0rem))+1rem+var(--sb,0px))] md:pe-[calc(var(--ge,var(--g,0rem))+1rem+var(--sb,0px)+var(--r,0px))]',
      )}
      role="group"
      aria-label={m.tag_filter()}
      data-testid="tag-filter"
      data-steps-back
      {@attach inline ? away : undefined}
    >
      <button
        type="button"
        class={[
          'filter-reset text-muted-foreground hover:text-foreground focus-ring group inline-flex shrink-0 overflow-hidden rounded-pill opacity-0',
          filtered && 'opacity-100',
        ]}
        inert={!filtered}
        data-shown={filtered || undefined}
        data-probe="filter-reset"
        bind:this={resetEl}
        data-testid="filter-reset"
        onclick={reset}
      >
        <span
          class={[
            'group-hover:bg-accent inline-flex shrink-0 items-center gap-1.5 rounded-pill whitespace-nowrap',
            shell.phone ? 'h-8 px-3 text-sm' : 'h-6 px-2.5 text-xs',
          ]}
        >
          <RotateCcw class="size-3.5 shrink-0" aria-hidden="true" />{m.filter_reset()}
        </span>
      </button>
      <!-- (1px room around the chips for the chosen one's ring, kept out of their alignment.) -->
      <div
        bind:this={chipsEl}
        class="-mx-px flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto px-px py-0.5"
        data-probe="tag-chips"
        style:padding-inline-start={filtered
          ? // Its width as it is (a size binding would only follow a frame later).
            `${(resetEl?.offsetWidth ?? 0) + 7}px`
          : undefined}
        {@attach sideFade}
      >
        {#if doneChip}
          <!-- A board: its column unfolded or not. -->
          {@const mode = listBoard
            ? model.doneOpen.current
              ? 'inline'
              : 'off'
            : nav.board && model.doneMode === 'section'
              ? 'inline'
              : model.doneMode}
          {@const on = mode !== 'off'}
          <!-- Round and round: in their places, in a Completed section at the end, hidden. -->
          <button
            type="button"
            aria-pressed={on}
            class={chipClass(on)}
            data-testid="done-filter-chip"
            data-mode={mode}
            {...tip(
              mode === 'off'
                ? listBoard
                  ? m.done_filter_column()
                  : m.done_filter_show()
                : mode === 'inline' && !nav.board
                  ? m.done_filter_section()
                  : m.done_filter_hide(),
            )}
            onclick={() => {
              if (listBoard) model.doneOpen.current = !on;
              // (A smart view's board has no Completed section: in its columns or hidden.)
              else if (nav.board) model.showViewDone(!on);
              else {
                markGroupFold();
                model.doneMode = mode === 'off' ? 'inline' : mode === 'inline' ? 'section' : 'off';
              }
            }}
          >
            {#if mode === 'section'}
              <ArrowDownToLine class="size-3 shrink-0" aria-hidden="true" />
            {:else}
              <CircleCheck class="size-3 shrink-0" aria-hidden="true" />
            {/if}
            <span class="truncate">{m.view_completed()}</span>
            <span class="text-muted-foreground text-micro">{doneCount}</span>
          </button>
        {/if}
        {#if kinds.length}<KindFilterChip options={kinds} phone={shell.phone} />{/if}
        {#if assignees.length}
          <FilterChipMenu
            label={m.filter_assigned()}
            icon={UserRound}
            options={assignees}
            chosen={filter.assignees}
            phone={shell.phone}
            testid="assignee-filter"
            quiet
            onbeforechange={markGroupFold}
          >
            {#snippet optionIcon(id)}
              {#if id === NOBODY}
                <CircleDashed class="text-muted-foreground size-4" aria-hidden="true" />
              {:else}
                <MemberAvatar
                  userId={id}
                  email={assignees.find((a) => a.id === id)?.email ?? null}
                  class="size-4"
                  fallbackClass={TINY_LETTER}
                />
              {/if}
            {/snippet}
          </FilterChipMenu>
        {/if}
        {#if chips.length}
          <FilterChipMenu
            label={m.tags()}
            icon={Tag}
            options={tagOptions}
            chosen={tagChoice}
            phone={shell.phone}
            testid="tags-filter"
            quiet
            onbeforechange={markGroupFold}
          >
            {#snippet optionIcon(tag)}
              <span
                class="size-1.5 shrink-0 rounded-full {colorBg(app.tagColor(tag))}"
                aria-hidden="true"
              ></span>
            {/snippet}
          </FilterChipMenu>
        {/if}
      </div>
    </div>
  {/if}
{/snippet}

<style>
  /* Its full width at once, out of the layout while hidden; a clip from its left edge uncovers it,
     or covers it. */
  .filter-reset {
    position: absolute;
    z-index: 1;
    max-width: none;
    margin-inline-end: 0;
    clip-path: inset(0);
    transition:
      clip-path var(--motion-move) var(--ease-out),
      opacity var(--motion-fade) var(--ease-out);
  }
  .filter-reset:not([data-shown]) {
    clip-path: inset(0 100% 0 0);
  }
  :global(:where(html[data-motion='reduced'])) .filter-reset {
    transition: none;
  }
</style>
