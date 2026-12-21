<script lang="ts">
  import EmptyState from './EmptyState.svelte';
  import { m } from '#lib/i18n.js';
  import { localDate } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Kbd } from '#lib/components/ui/kbd/index.js';
  import { primeKeyboard } from '#lib/keyboard.svelte.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { cn } from '#lib/utils.js';
  import DoneTick from './DoneTick.svelte';
  import Plus from '@lucide/svelte/icons/plus';
  import { EMPTY } from '#lib/workspace/views.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /** An empty smart view's words (Today's "all done" too), as a list or as a board (Sk7dTdLv). */
  let { playDone = false }: { playDone?: boolean } = $props();
  const { data, nav, shell, addBar } = getWorkspace();
  const { current, tag, today, savedFilter } = $derived(nav);

  /** Something was checked off today: an empty Today is then all done, not just empty. */
  const doneToday = $derived(
    current === 'today' &&
      data.view.lists.some((l) =>
        l.done.some((t) => t.completedAt && localDate(new Date(t.completedAt)) === today),
      ),
  );

  /** Today's New task: a card at its top (a board: in the middle; phones: what their + gives). */
  function newTask() {
    if (!shell.phone) return nav.board ? addBar.addFromHeader() : addBar.openCardHere();
    primeKeyboard();
    if (prefs.phoneDetails.current === 'inline') return void addBar.openNewCardNear(null);
    shell.quickPlace = null;
    shell.quickList = null;
    shell.quickDue = undefined;
    shell.quickAdd = true;
  }
</script>

{#if current === 'today' && doneToday}
  <EmptyState text={m.empty_today_done()} data-testid="empty-today-done">
    {#snippet heading(text)}
      <div class="text-success flex flex-col items-center gap-2.5">
        <DoneTick play={playDone} />
        <p class={cn('text-row font-semibold', playDone && 'done-line')}>{text}</p>
      </div>
    {/snippet}
  </EmptyState>
{:else}
  <EmptyState
    text={(tag
      ? m.empty_tag
      : savedFilter
        ? m.empty_filter
        : (EMPTY[current ?? ''] ?? m.empty_all))()}
    data-testid="empty-view"
  >
    {#if current === 'today'}
      <!-- A new task due today, as + and N do here. -->
      <div
        class={shell.phone ? 'mt-2 flex w-full max-w-72 flex-col *:h-11 *:w-full *:text-row' : ''}
      >
        <Button size={shell.phone ? 'lg' : 'sm'} onclick={newTask} data-testid="empty-new-task">
          <Plus />{m.new_task()}
          <Kbd class="bg-primary-foreground/15 text-primary-foreground ms-1 pointer-coarse:hidden"
            >T</Kbd
          >
        </Button>
      </div>
    {/if}
  </EmptyState>
{/if}

<style>
  .done-line {
    animation: done-rise 300ms var(--ease-out) 260ms backwards;
  }
  @keyframes done-rise {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
</style>
