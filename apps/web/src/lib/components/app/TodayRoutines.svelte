<script lang="ts">
  import { HeadingButton } from '#lib/components/ui/heading-button/index.js';
  import { RoutineCircleName, RoutineCircleNew } from '#lib/components/ui/routine-circle/index.js';
  import { app } from '#lib/app.svelte.js';
  import { fontOf } from '#lib/details-place.js';
  import { withTaps } from '#lib/habit-taps.svelte.js';
  import { habitIcon } from '#lib/habits.js';
  import { m } from '#lib/i18n.js';
  import { colorText } from '#lib/lists.js';
  import {
    circleName,
    circleLines,
    circlePitch,
    CIRCLE_GAP,
    leastPitch,
    steadyOrder,
  } from '#lib/routine-circles.js';
  import { doneOn, progressText, todayRoutines } from '#lib/routine-view.js';
  import { sideFade } from '#lib/scroll-fade.js';
  import type { Habit } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import HabitCheck from './HabitCheck.svelte';
  import ListIcon from './ListIcon.svelte';
  import MemberAvatar from './MemberAvatar.svelte';

  /**
   * The routines due today above Today's tasks, as the Android app shows them (g2TSR48S;
   * RoutineCircles.kt): circles in a row that scrolls sideways, each filling round its icon as the
   * day goes, its name under it. A circle's tap is its check, its name (or holding the circle)
   * opens its details, the heading opens all routines and the last circle makes a new one. They
   * keep their order while the view is open: one done doesn't move away under the finger. Today as
   * a board has them in a column of rows (ListHabits).
   */
  let { class: className = '' }: { class?: string } = $props();

  const ws = getWorkspace();
  const { data, habits: ui, nav, shell } = ws;
  /** The workspace's clock: a view opened yesterday checks in for today after midnight */
  const today = $derived(nav.today);
  /** The order they were shown in last */
  let shown: string[] = [];
  const routines = $derived.by(() => {
    const due = todayRoutines(
      data.view.habits.filter((h) => h.takesPart),
      today,
      app.personalSpace,
      ui.people,
    ).map((x) => x.habit);
    const order = steadyOrder(shown, due, ui.droppedBy);
    shown = order.map((h) => h.id);
    return order;
  });

  /** The row's width and its names' font: known as it's shown, before the first frame */
  let width = $state(0);
  let measure = $state.raw<(text: string) => number>(() => 0);
  const names: Attachment<HTMLElement> = (el) => {
    const read = () => {
      const { font } = getComputedStyle(el);
      const width = fontOf(font);
      measure = (text) => width(text);
    };
    untrack(read);
    // (Names measured before the font was in are laid out again with it.)
    let gone = false;
    if (document.fonts.status !== 'loaded')
      void document.fonts.ready.then(() => {
        if (!gone) read();
      });
    return () => (gone = true);
  };
  const nameOf = (h: Habit) => h.name || m.untitled();
  /** On phones the row reaches into the page's margins, so circles go off at the screen's edge */
  const inset = $derived(shell.phone ? 8 : 0);
  const pitch = $derived(
    circlePitch(
      width,
      routines.length + 1,
      leastPitch(routines.map(nameOf), measure),
      undefined,
      inset,
    ),
  );
  const cell = $derived(pitch - CIRCLE_GAP);
  /** The most lines a name takes: what follows comes up over the rest of the names' room. An amount
   * ("12 / 20 pages") takes two in its name's place, so nothing moves when it's said. */
  const lines = $derived(
    Math.max(
      1,
      ...routines.map((h) =>
        h.routine.amount.unit === 'times' ? circleLines(nameOf(h), cell, measure) : 2,
      ),
    ),
  );
  /** More than fit: with a mouse the row's scrollbar stands under them, and nothing comes over it */
  const scrolls = $derived(pitch * (routines.length + 1) - CIRCLE_GAP + inset * 2 > width);

  /** The routine just counted up says how far it is where its name was, for a moment */
  const SAID_MS = 2000;
  let said = $state<string | null>(null);
  let quiet: ReturnType<typeof setTimeout> | undefined;
  function tap(h: Habit) {
    const did = ui.tap(h, today);
    if (did) {
      said = h.id;
      clearTimeout(quiet);
      quiet = setTimeout(() => (said = null), SAID_MS);
    }
    return did;
  }
  $effect(() => () => clearTimeout(quiet));

  /** A click on the open one closes it again */
  const open = (h: Habit) => (ui.openId === h.id ? (ui.openId = null) : ui.show(h.id));
  /** A list's Together routine: who checked in today */
  const by = (h: Habit) =>
    h.listId && h.mode === 'together'
      ? Object.keys(h.byPerson).filter((id) => (h.byPerson[id]?.[today]?.count ?? 0) > 0)
      : [];
</script>

{#if routines.length}
  <section
    class={className}
    data-testid="today-habits"
    data-flip="habits:today"
    data-add-drop="habits"
  >
    <h2 class="mt-5 flex px-2 pt-1 pb-0.5 pointer-coarse:mt-8" data-testid="habits-heading">
      <HeadingButton section onclick={() => nav.show('habits')} data-testid="today-routines-all">
        <span class="truncate">{m.list_habits()}</span>
        <ChevronRight class="text-muted-foreground size-section-icon shrink-0" aria-hidden="true" />
      </HeadingButton>
    </h2>
    <!-- Room above for the first ring's focus outline; on phones it scrolls under the screen's
         edges. The names' tap areas reach further down than their words: what follows comes up
         over that. -->
    <ul
      class="flex gap-0.5 overflow-x-auto overflow-y-hidden pt-1 text-xs max-md:scrollbar-none max-md:-mx-2 max-md:px-2"
      style:margin-bottom={scrolls && !shell.phone
        ? undefined
        : `min(0px, calc(0.75rem + ${lines}lh - var(--control-lg)))`}
      data-routine-row
      bind:clientWidth={width}
      {@attach names}
      {@attach shell.phone ? undefined : sideFade}
    >
      {#each routines as stored (stored.id)}
        {@const h = withTaps(stored)}
        {@const far = progressText(h, today)}
        {@const faces = by(h)}
        <li
          class={['flex shrink-0 flex-col items-center', colorText(h.color) || 'habit-neutral']}
          style:width="{cell}px"
          style:min-height="calc(3rem + max(var(--control-lg), 0.75rem + {lines}lh))"
          data-testid="list-habit"
          data-flip="habit:{h.id}"
          data-routine-id={h.id}
          data-done={doneOn(h, today) || undefined}
          data-steps-back
          data-open={ui.openId === h.id || undefined}
        >
          <span class="relative flex">
            <HabitCheck
              habit={stored}
              {today}
              size="ring"
              ontap={() => tap(h)}
              onhold={() => ui.show(h.id)}
              state={far}
            >
              <ListIcon list={habitIcon(h)} class="size-5" />
            </HabitCheck>
            <!-- Who checked in today, over the circle's lower right edge -->
            {#if faces.length}
              <span class="absolute -right-1 -bottom-0.5 flex -space-x-1">
                {#each faces.slice(0, 2) as id (id)}
                  <MemberAvatar
                    userId={id}
                    email={app.membersOf(h.listId ?? '').find((p) => p.id === id)?.email ?? null}
                    class="ring-background size-4 ring-2"
                  />
                {/each}
              </span>
            {/if}
          </span>
          <RoutineCircleName
            name={circleName(said === h.id && far ? far : nameOf(h), cell, measure)}
            open={ui.openId === h.id}
            aria-label={nameOf(h)}
            data-testid="list-habit-name"
            data-said={(said === h.id && !!far) || undefined}
            onclick={() => open(h)}
          />
        </li>
      {/each}
      <li class="flex shrink-0" style:width="{cell}px" data-flip="habit:new" data-routine-new>
        <RoutineCircleNew
          name={m.routine_circle_new()}
          aria-label={m.habit_new()}
          data-testid="list-habits-add"
          onclick={() => ui.create(null)}
        />
      </li>
    </ul>
  </section>
{/if}
