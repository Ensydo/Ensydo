<script lang="ts">
  import { appLeaves } from '#lib/motion/runtime/app-leaves.js';
  import Bell from '@lucide/svelte/icons/bell';
  import Monitor from '@lucide/svelte/icons/monitor';
  import Smartphone from '@lucide/svelte/icons/smartphone';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import X from '@lucide/svelte/icons/x';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import {
    motionIn,
    motionOutGlobal,
    preset,
    type Preset,
  } from '#lib/motion/runtime/transitions.js';
  import { ACTIVITY_MS, activityCards } from '#lib/activity-card.svelte.js';
  import { m } from '#lib/i18n.js';
  import { MOTION, reducedMotion } from '#lib/motion.svelte.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ListIcon from './ListIcon.svelte';
  import TimeLeft from './TimeLeft.svelte';
  import { swipeAway } from '#lib/swipe-away.js';
  import MemberAvatar from './MemberAvatar.svelte';
  import { RowIconButton } from '#lib/components/ui/row-icon-button/index.js';

  /**
   * What others just did, while the app is in view (lib/activity-card.svelte.ts): a card in the
   * top right corner on desktops (narrow, like the system's own), across the top on phones.
   * Who (their avatar), who did what, what it's about and in which list; or what the user just
   * changed on another device (its icon, a line per task: lib/own-edits.ts). A click opens the task
   * (or the list, its tasks lit). A bar along its bottom runs down its time, which stops while a
   * mouse moves on it, a finger swipes it or focus is in it (30 s at most: HOLD_MAX_MS); Escape,
   * ×, a tap (not a click) outside it or a swipe away (sideways or up; M83wwDip) closes it. Not a pointer that
   * was there when it came, nor a finger only resting on it (ozBp23XH): over a phone's header it
   * stayed for minutes and the menu button below couldn't be reached.
   */
  let { phone }: { phone: boolean } = $props();

  const { data, nav } = getWorkspace();
  const card = $derived(activityCards.shown);
  /**
   * What you changed on another device is usually expected: it comes as a capsule, one line at
   * the top (bJcSv1Do), and opens into the card when tapped. What others did
   * comes as the card.
   */
  let opened = $state<number | null>(null);
  const capsule = $derived(!!card?.device && opened !== card.id);
  const list = $derived(card ? data.view.lists.find((l) => l.id === card.to.listId) : undefined);

  // A tap anywhere else closes it, and goes on to what it was on. Not a mouse's click: on a
  // desktop it's in a corner, and its news would go with any click in the app (the card comes by
  // live sync while the user works).
  $effect(() => {
    if (!card) return;
    const outside = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || !wrap || wrap.contains(e.target as Node)) return;
      activityCards.dismiss();
    };
    addEventListener('pointerdown', outside, true);
    return () => removeEventListener('pointerdown', outside, true);
  });

  function open() {
    const to = card?.to;
    if (!to) return;
    activityCards.dismiss();
    const task = to.taskId && !to.others?.length ? data.view.tasks.get(to.taskId) : undefined;
    // Over Settings or a sheet, those close first.
    nav.fromOutside(() => (task ? nav.openFound(task) : nav.follow(to)));
  }

  /** Swiped away, sideways or up (lib/swipe-away.ts) */
  let wrap = $state<HTMLElement>();
  const swipe = swipeAway({
    el: () => wrap,
    off: 'up',
    hold: (on) => activityCards.hold('swipe', on),
    dismiss: () => activityCards.dismiss(),
    skip: '[data-testid=activity-close]',
    key: 'activity',
  });

  // The same pop as the Undo (UndoDock).
  const POP: Preset = {
    away: { ...REST, opacity: 0, sx: 0.92, sy: 0.92 },
    inMs: MOTION.pop,
    outMs: MOTION.popOut,
    curve: CURVES.out,
    outCurve: CURVES.out,
  };
  function popIn(node: Element) {
    return reducedMotion() ? { duration: 0 } : motionIn(node, { preset: POP });
  }
  function popOut(node: Element) {
    const flung = swipe.fling(node);
    if (flung && !appLeaves()) return flung;
    return reducedMotion() ? { duration: 0 } : motionOutGlobal(node, { preset: POP });
  }
</script>

{#if card}
  <div
    role="status"
    data-reduce-to-fades
    class={cn(
      // Over the bottom bar (40), under sheets and dialogs (50)
      // eslint-disable-next-line ensydo-style/tokens -- between two layers on purpose
      'fixed z-[45]',
      // (10 px from the window's edges, as every island)
      phone
        ? capsule
          ? 'inset-x-2.5 top-[max(0.625rem,calc(env(safe-area-inset-top)+0.5rem))] mx-auto w-fit max-w-[calc(100vw-1.25rem)] origin-top'
          : 'inset-x-2.5 top-[max(0.625rem,calc(env(safe-area-inset-top)+0.5rem))] origin-top'
        : capsule
          ? 'top-2.5 right-2.5 max-w-[22rem] origin-top-right'
          : 'top-2.5 right-2.5 w-[22rem] max-w-[calc(100vw-1.25rem)] origin-top-right',
    )}
    in:popIn|global
    out:popOut|global
    bind:this={wrap}
    onpointerdown={swipe.down}
    onpointermove={swipe.move}
    onpointerup={swipe.up}
    onpointercancel={swipe.up}
    onclickcapture={swipe.click}
    data-feedback
    data-probe="activity-card"
    data-testid="activity-card"
  >
    <!-- svelte-ignore a11y_no_static_element_interactions (a mouse or focus on it only holds its
         time; Escape in it closes it) -->
    <div
      class={cn(
        'island-surface text-popover-foreground relative touch-none',
        capsule ? 'rounded-full' : 'rounded-sheet',
      )}
      onpointermove={(e) => e.pointerType === 'mouse' && activityCards.hold('pointer', true)}
      onpointerleave={() => activityCards.hold('pointer', false)}
      onfocusin={() => activityCards.hold('focus', true)}
      onfocusout={() => activityCards.hold('focus', false)}
      onkeydown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        activityCards.dismiss();
      }}
    >
      <span
        class={cn(
          'pointer-events-none absolute inset-0 overflow-hidden',
          capsule ? 'rounded-full' : 'rounded-sheet',
        )}
      >
        <!-- (Not on the capsule: its round ends would cut the bar.) -->
        {#key `${card.id}:${card.round}:${capsule}`}
          <TimeLeft
            class={capsule ? 'hidden' : 'text-muted-foreground'}
            shape="bar"
            duration={ACTIVITY_MS}
            elapsed={activityCards.elapsed()}
            held={activityCards.held}
          />
        {/key}
      </span>
      {#if capsule && card.device}
        {@const Icon =
          card.device === 'phone'
            ? Smartphone
            : card.device === 'terminal'
              ? SquareTerminal
              : Monitor}
        <button
          type="button"
          class={cn(
            'flex max-w-full min-w-0 items-center gap-2.5 rounded-full text-start',
            phone ? 'h-12 ps-2 pe-4 text-row' : 'h-10 ps-1.5 pe-3.5 text-sm',
          )}
          aria-label={card.title}
          aria-expanded="false"
          onclick={() => (opened = card.id)}
          in:motionIn={{ preset: preset('fade') }}
          data-testid="activity-capsule"
        >
          <span
            class={cn('island-disc text-primary-text', phone ? 'size-8' : 'size-7')}
            data-testid="activity-device"
            data-device={card.device}
          >
            <Icon class="size-4" />
          </span>
          <span class="truncate font-semibold" data-testid="activity-title">{card.title}</span>
          <ChevronDown class="text-muted-foreground size-4 shrink-0" />
        </button>
      {:else}
        {#key card.id}
          <button
            type="button"
            class={cn(
              'hover:bg-accent active:bg-accent flex w-full items-start gap-3 rounded-sheet text-start transition-colors',
              phone ? 'py-3 ps-3.5 pe-12' : 'py-2.5 ps-3 pe-10',
            )}
            aria-label={`${card.title}: ${card.body}`}
            onclick={open}
            in:motionIn={{ preset: preset('fade') }}
            data-testid="activity-open"
          >
            {#if card.device}
              {@const Icon =
                card.device === 'phone'
                  ? Smartphone
                  : card.device === 'terminal'
                    ? SquareTerminal
                    : Monitor}
              <span
                class={cn('island-disc text-primary-text mt-0.5', phone ? 'size-9' : 'size-8')}
                data-testid="activity-device"
                data-device={card.device}
              >
                <Icon class="size-4" />
              </span>
            {:else if card.by}
              <MemberAvatar
                userId={card.by.userId}
                email={card.by.email}
                class={phone ? 'mt-0.5 size-9' : 'mt-0.5 size-8'}
                fallbackClass="text-xs"
              />
            {:else}
              <span class={cn('island-disc text-primary-text mt-0.5', phone ? 'size-9' : 'size-8')}>
                <Bell class="size-4" />
              </span>
            {/if}
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span
                class={cn('truncate font-semibold', phone ? 'text-row' : 'text-sm')}
                data-testid="activity-title">{card.title}</span
              >
              {#if card.lines}
                <span
                  class={cn('flex flex-col gap-0.5', phone ? 'text-row' : 'text-sm')}
                  data-testid="activity-body"
                >
                  <!-- A task folded in later: its line fades in, the card grows at its bottom. -->
                  {#each card.lines as line, i (i)}
                    <span
                      class="text-muted-foreground line-clamp-2"
                      in:motionIn={{ preset: preset('fade') }}
                      data-testid="activity-line"
                    >
                      <span class="text-foreground font-medium">{line.subject}</span>
                      {line.detail}
                    </span>
                  {/each}
                </span>
              {:else}
                <span
                  class={cn('text-muted-foreground line-clamp-2', phone ? 'text-row' : 'text-sm')}
                  data-testid="activity-body">{card.body}</span
                >
              {/if}
              {#if list}
                <span
                  class="text-muted-foreground flex min-w-0 items-center gap-1.5 pt-0.5 text-xs"
                >
                  <ListIcon
                    {list}
                    class={cn('size-3.5', list.inbox && !list.color && 'text-inbox')}
                  />
                  <span class="truncate">{list.name || m.untitled()}</span>
                </span>
              {/if}
            </span>
          </button>
        {/key}
      {/if}
      <!-- (The capsule goes by a swipe, Escape or its time: no × in one line.) -->
      <RowIconButton
        hidden={capsule}
        look="close"
        touch={phone}
        class="absolute top-1.5 right-1.5"
        aria-label={m.notice_close()}
        onclick={() => activityCards.dismiss()}
        data-testid="activity-close"
      >
        <X class="size-4" />
      </RowIconButton>
    </div>
  </div>
{/if}
