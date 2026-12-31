<script lang="ts">
  import { routineDayState, routineStats } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { ChoiceCard } from '#lib/components/ui/choice-card/index.js';
  import { dayLabel } from '#lib/dates.js';
  import { weekStartsOn } from '#lib/format.svelte.js';
  import { withTaps } from '#lib/habit-taps.svelte.js';
  import { m } from '#lib/i18n.js';
  import { colorText } from '#lib/lists.js';
  import { tapChange, turnAfter } from '#lib/routine-view.js';
  import type { Habit } from '#lib/tasks.js';
  import { undoable } from '#lib/undo.js';
  import type { RoutineAsk } from '#lib/workspace/habits.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import BottomSheet from './BottomSheet.svelte';
  import MemberAvatar from './MemberAvatar.svelte';
  import RoutineAmount from './RoutineAmount.svelte';
  import SheetDone from './SheetDone.svelte';

  /**
   * What a routine's tap asks before it writes, and its Add sheet (HabitUi.ask, 4hmBGNL8): a
   * bottom sheet on phones, a dialog on desktop.
   * - Log a slip (Avoid): "Ends the 9-day run. You can undo it.", then an undo toast.
   * - Sam's turn. Who did it? (a chore on someone else's turn): Sam (ticked off for her, the
   *   turn moves on) or Me (it stays her turn); each says what happens to the turn.
   * - Who did it? (the toast's Change): the list's people; the user's check-in is logged for one.
   * - Add: any amount for the day (RoutineAmount).
   */
  const ws = getWorkspace();
  const ui = ws.habits;
  const phone = $derived(ws.shell.phone);
  const me = $derived(app.personalSpace ?? '');

  /** What was asked last, kept while the sheet slides away */
  let kept = $state<RoutineAsk | null>(null);
  /** What's asked */
  const shown = $derived(ui.ask ?? kept);
  $effect.pre(() => {
    if (ui.ask) kept = ui.ask;
  });
  const stored = $derived(shown ? (ui.find(shown.id) ?? null) : null);
  const habit = $derived(stored && withTaps(stored));
  const close = () => (ui.ask = null);

  const people = $derived((habit && ui.members(habit)) ?? []);
  const emailOf = (id: string) =>
    habit?.listId ? (app.membersOf(habit.listId).find((p) => p.id === id)?.email ?? null) : null;
  const nameOf = (id: string) => (id === me ? m.habit_you() : app.nameOf(id, emailOf(id)));

  const title = $derived.by(() => {
    if (!shown || !habit) return '';
    if (shown.kind === 'slip') return m.routine_card_slip_log();
    if (shown.kind === 'who') return m.routine_card_who_title({ name: nameOf(shown.turn ?? '') });
    if (shown.kind === 'change') return m.routine_card_who_did();
    return `${habit.name || m.untitled()} · ${dayLabel(shown.date, ws.nav.today)}`;
  });

  /** Log a slip: what it does to the run (ends it only when it goes over the limit) */
  const slipNote = $derived.by(() => {
    if (!habit || shown?.kind !== 'slip') return '';
    const today = ws.nav.today;
    const change = tapChange(habit, shown.date);
    const after: Habit = {
      ...habit,
      data: {
        ...habit.data,
        checkins: { ...habit.data.checkins, [shown.date]: { count: change.count, skipped: false } },
      },
    };
    const run = routineStats(habit.data, today, weekStartsOn()).streak ?? 0;
    const breaks = routineDayState(after.data, shown.date, today, weekStartsOn()) === 'over';
    return breaks && run > 0
      ? m.routine_card_slip_ends({ count: run })
      : m.routine_card_slip_undo();
  });

  function logSlip() {
    if (!habit || !shown) return;
    const { id, date } = shown;
    const was = habit.data.checkins[date];
    ui.checkin(id, date, tapChange(habit, date));
    close();
    undoable(m.routine_card_slip_logged(), () =>
      ui.checkin(id, date, { count: was?.count ?? 0, skipped: !!was?.skipped }),
    );
  }

  /** Who did it, on someone else's turn: `member` is credited (them: logged for them) */
  function didIt(member: string) {
    if (!habit || !shown) return;
    const change = tapChange(habit, shown.date);
    ui.checkin(shown.id, shown.date, { ...change, for: member === me ? null : member });
    close();
  }

  /** On someone else's turn: them (logged for them; says whose turn is next) or the user */
  const choices = $derived.by(() => {
    if (!habit || shown?.kind !== 'who') return [];
    const turn = shown.turn ?? '';
    const name = nameOf(turn);
    const next = turnAfter(habit, shown.date, turn, me, ui.members(habit));
    return [
      {
        id: turn,
        label: name,
        desc: !next
          ? m.routine_card_who_them_plain({ name })
          : next === me
            ? m.routine_card_who_them({ name })
            : m.routine_card_who_them_next({ name, next: nameOf(next) }),
      },
      { id: me, label: m.routine_card_who_me(), desc: m.routine_card_who_me_desc({ name }) },
    ];
  });

  /** The Change of "Done by you": whom the user's check-in of the day is credited to now */
  const credited = $derived(habit && shown ? (habit.byPerson[me]?.[shown.date]?.for ?? me) : me);
</script>

{#snippet person(id: string)}
  <MemberAvatar userId={id} email={emailOf(id)} class="size-7 shrink-0" />
{/snippet}

{#snippet body()}
  {#if habit && shown}
    {#if shown.kind === 'slip'}
      <p class="text-muted-foreground text-sm" data-testid="routine-slip-note">{slipNote}</p>
      <div class="flex gap-2 max-sm:flex-col-reverse sm:justify-end">
        <Button variant="outline" size="lg" onclick={close}>{m.action_cancel()}</Button>
        <Button size="lg" data-testid="routine-slip-log" onclick={logSlip}>
          {m.routine_card_slip_log()}
        </Button>
      </div>
    {:else if shown.kind === 'who'}
      <div class="flex flex-col gap-2" role="group" aria-label={title}>
        {#each choices as choice (choice.id)}
          <ChoiceCard
            look="who"
            data-testid="routine-who-{choice.id === me ? 'me' : 'them'}"
            onclick={() => didIt(choice.id)}
          >
            {@render person(choice.id)}
            <span class="min-w-0 flex-1">
              <span class="text-foreground block text-base font-medium">{choice.label}</span>
              <span class="text-muted-foreground block text-xs leading-snug">{choice.desc}</span>
            </span>
          </ChoiceCard>
        {/each}
      </div>
    {:else if shown.kind === 'change'}
      <div class="flex flex-col gap-1" role="radiogroup" aria-label={title}>
        {#each people as id (id)}
          <ChoiceCard
            look="person"
            on={credited === id}
            role="radio"
            aria-checked={credited === id}
            data-testid="routine-credit"
            data-member={id}
            onclick={() => {
              if (shown) ui.credit(shown.id, shown.date, id);
              close();
            }}
          >
            {@render person(id)}
            <span class="text-foreground min-w-0 flex-1 truncate">{nameOf(id)}</span>
          </ChoiceCard>
        {/each}
      </div>
    {:else}
      <div class={colorText(habit.color) || 'habit-neutral'}>
        <RoutineAmount
          {habit}
          date={shown.date}
          open={!!ui.ask}
          onchange={(c) => shown && ui.checkin(shown.id, shown.date, c)}
        />
      </div>
    {/if}
  {/if}
{/snippet}

{#if phone}
  <BottomSheet
    bind:open={() => !!ui.ask, (o) => !o && close()}
    label={title}
    class="px-4 pt-1 pb-safe-bottom"
    testid="routine-ask"
    onclosed={() => {
      if (!ui.ask) kept = null;
    }}
  >
    <div class="flex flex-col gap-4 pb-4" data-kind={shown?.kind}>
      <div class="flex items-center gap-2">
        <h2 class="text-foreground min-w-0 flex-1 text-base font-semibold">{title}</h2>
        <!-- An amount may be one of several; the others close with their answer. -->
        {#if shown?.kind === 'add'}<SheetDone onclick={close} />{/if}
      </div>
      {@render body()}
    </div>
  </BottomSheet>
{:else}
  <Dialog.Root open={!!ui.ask} onOpenChange={(o) => !o && close()}>
    <Dialog.Content class="sm:max-w-sm" data-testid="routine-ask">
      <div class="flex min-w-0 flex-col gap-4" data-kind={shown?.kind}>
        <Dialog.Header>
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Description class="sr-only">{title}</Dialog.Description>
        </Dialog.Header>
        {@render body()}
      </div>
    </Dialog.Content>
  </Dialog.Root>
{/if}
