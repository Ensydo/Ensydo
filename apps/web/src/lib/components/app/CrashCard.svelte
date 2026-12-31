<script lang="ts">
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import X from '@lucide/svelte/icons/x';
  import { MediaQuery, SvelteSet } from 'svelte/reactivity';
  import { motionIn, motionOut } from '#lib/motion/runtime/transitions.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import { MOTION, reducedMotion } from '#lib/motion.svelte.js';
  import { askedReports, onBanner } from '#lib/asked-report.svelte.js';
  import { slowed } from '#lib/animation-speed.js';
  import { crash } from '#lib/crash.svelte.js';
  import { failed, feedback, type Notice } from '#lib/feedback.svelte.js';
  import { redact } from '@ensydo/kernel/redact';
  import { sendFeedback } from '#lib/send-feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import { reloadPage } from '#lib/native/platform.js';
  import { swipeAway } from '#lib/swipe-away.js';
  import { cn } from '#lib/utils.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import TimeLeft from './TimeLeft.svelte';
  import { PHONE } from '#lib/breakpoints.js';

  /**
   * The card for unexpected errors (lib/crash.svelte.ts): says nothing was lost, and offers Reload
   * only when a part of the app couldn't come back. In the root layout, outside every guarded part,
   * so it shows whatever failed. It takes the Undo card's shape and place (option A in
   * /dev/report-prompt, 8hkzzCvi): a round card, a red disc with the warning sign, the words on two
   * lines. On phones at the top of the screen, where the activity card shows (2026-12-04:
   * above + at the bottom it looked out of place, and the bottom's room is +'s, the
   * scroll button's and Undo's); swiped away up or sideways. On desktops the round pill at the
   * bottom of the main pane (UndoDock), above an Undo pill that shows; swiped away down or
   * sideways (lib/swipe-away.ts). Escape too.
   *
   * With diagnostics off it offers Send report (asked-report.svelte.ts), and it's the one place
   * that does, for a crash, an uncaught error and a problem banner alike: it goes by itself after
   * `REPORT_MS`, its time a ring running down round the disc (held while a finger, the pointer or
   * the keyboard is on it); going leaves that kind unasked. Only the Reload card stays until it's
   * answered.
   */
  const REPORT_MS = 10_000;
  const offer = $derived(askedReports.pending && !askedReports.sheet ? askedReports.pending : null);
  const ask = $derived(!!offer);
  /** Shown for a problem banner's offer: no crash of its own, so just "Something went wrong" */
  const banner = $derived(!crash.toast && onBanner(offer));
  /**
   * What failed (a change not saved …) shows here instead of a
   * banner (Notices), in its own words, its action and Send report (else Tell us) beside them; it
   * stays until it's answered, as the banner did. A crash goes first.
   */
  const notice = $derived<Notice | null>(
    !crash.toast ? (feedback.notices.findLast(failed) ?? null) : null,
  );
  const shown = $derived(crash.toast ?? (banner || notice ? { id: 0, reload: false } : null));
  const timed = $derived(ask && !!shown && !shown.reload && !notice);
  /** What holds its time: the pointer, a finger, focus, a swipe */
  const holds = new SvelteSet<string>();
  const held = $derived(holds.size > 0);
  const hold = (by: string, on: boolean) => (on ? holds.add(by) : holds.delete(by));
  $effect(() => {
    if (!crash.toast) return;
    // The offer's own time replaces the toast's; once it's answered, the toast's runs again.
    if (ask) crash.keep();
    else crash.rearm();
  });
  // A card that went from under the pointer sends no leave: the next one starts free.
  $effect(() => {
    void shown;
    void offer;
    holds.clear();
  });
  // The time: runs while nothing holds it, and carries over a hold; a new offer starts over.
  let spent = 0;
  let spentFor: unknown = null;
  $effect(() => {
    if (!timed || held) return;
    if (spentFor !== offer) {
      spentFor = offer;
      spent = 0;
    }
    const total = slowed(REPORT_MS);
    const from = performance.now();
    const timer = setTimeout(close, Math.max(0, total - spent));
    return () => {
      clearTimeout(timer);
      spent += performance.now() - from;
    };
  });

  const phone = new MediaQuery(PHONE, false);
  /** Desktops: the sidebar's right edge, so it's centred on the main pane, as Undo */
  let paneLeft = $state(0);
  $effect(() => {
    if (phone.current || !shown) return;
    const side = document.querySelector('[data-probe=sidebar]')?.getBoundingClientRect();
    paneLeft = side && side.width > 0 ? side.right : 0;
  });
  /** Desktops: an Undo pill shows in the same place: it sits right above it (its height + 8 px) */
  let lift = $state(0);
  $effect(() => {
    if (phone.current || !shown || !feedback.shown) {
      lift = 0;
      return;
    }
    const undo = document.querySelector<HTMLElement>('[data-testid=undo-dock] > [role=group]');
    lift = undo ? undo.offsetHeight + 8 : 0;
  });

  function close() {
    if (notice) {
      const n = notice;
      feedback.clear(n.key);
      n.onclose?.();
    } else crash.dismiss();
    askedReports.dismiss();
  }
  function sendReport(reload: boolean) {
    // The sheet takes the card's place (it would sit over it); a Reload card comes back. A
    // failure's card is answered by it (cleared after the sheet holds the report).
    askedReports.open();
    if (notice) feedback.clear(notice.key);
    else if (!reload) crash.dismiss();
  }
  /** Tell us: Send feedback with the problem attached (as the banner did) */
  const told = (n: Notice) =>
    redact([n.message, n.detail].filter(Boolean).join(' · ')).slice(0, 2000);
  /** A card's words: no full stop, as the Undo card's */
  const bare = (t: string) => t.replace(/\.$/, '');

  let card = $state<HTMLElement>();
  const swipe = swipeAway({
    el: () => card,
    off: () => (phone.current ? 'up' : 'down'),
    hold: (on) => hold('swipe', on),
    dismiss: close,
    key: 'crash',
  });
  /** It pops in a little smaller from its corner and fades, as the Undo card */
  const POP = {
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
    if (flung) return flung;
    return reducedMotion() ? { duration: 0 } : motionOut(node, { preset: POP });
  }
</script>

{#if shown && !askedReports.sheet}
  {@const reload = shown.reload}
  {@const disc = phone.current ? 50 : 40}
  <div
    role="alert"
    class={cn(
      'crash-place pointer-events-none fixed z-(--z-toast) flex justify-center',
      phone.current ? 'crash-phone' : 'crash-desktop',
    )}
    style={phone.current ? undefined : `left: ${paneLeft + 16}px; translate: 0 ${-lift}px`}
    data-testid="crash-toast"
    data-notice={notice ? '' : undefined}
  >
    <!-- svelte-ignore a11y_no_static_element_interactions (a finger, the pointer or focus on it
         only holds its time; a swipe or Escape lets it go) -->
    <div
      bind:this={card}
      class={cn(
        'crash-card island-surface pointer-events-auto flex touch-none flex-wrap items-center',
        phone.current ? 'w-full' : 'max-w-full',
      )}
      in:popIn
      out:popOut
      onpointerenter={(e) => e.pointerType === 'mouse' && hold('pointer', true)}
      onpointerleave={() => hold('pointer', false)}
      onpointerdown={(e) => {
        if (e.pointerType !== 'mouse') hold('touch', true);
        swipe.down(e);
      }}
      onpointermove={swipe.move}
      onpointerup={(e) => {
        hold('touch', false);
        swipe.up(e);
      }}
      onpointercancel={(e) => {
        hold('touch', false);
        swipe.up(e);
      }}
      onclickcapture={swipe.click}
      onfocusin={() => hold('focus', true)}
      onfocusout={() => hold('focus', false)}
      onkeydown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        close();
      }}
    >
      <!-- The warning sign on its red disc; its time a ring round it, concentric (as Undo's) -->
      <span
        class="island-disc text-destructive relative shrink-0"
        style="width:{disc}px;height:{disc}px"
      >
        {#if timed}
          <span class="pointer-events-none absolute inset-0 opacity-50">
            {#key offer}<TimeLeft
                shape="ring"
                size={disc}
                duration={slowed(REPORT_MS)}
                elapsed={0}
                {held}
              />{/key}
          </span>
        {/if}
        <TriangleAlert class={phone.current ? 'size-5' : 'size-4.5'} />
      </span>
      <span class="crash-words flex min-w-0 flex-1 flex-col">
        <span
          class={cn(
            'line-clamp-2 font-semibold',
            phone.current ? 'text-row leading-tight' : 'text-sm',
          )}>{bare(notice ? notice.message : reload ? m.crash_stopped() : m.crash_happened())}</span
        >
        <!-- (A banner's problem may have lost a change: not for that one) -->
        {#if notice?.detail}<span
            class={cn(
              'text-muted-foreground line-clamp-2',
              phone.current ? 'text-meta leading-snug font-medium' : 'text-sm',
            )}>{notice.detail}</span
          >{:else if !banner && !notice}<span
            class={cn(
              'text-muted-foreground truncate',
              phone.current ? 'text-meta leading-snug font-medium' : 'text-sm',
            )}>{bare(m.crash_nothing_lost())}</span
          >{/if}
      </span>
      <!-- (Where the words would get too little room, the buttons wrap below them, to the right) -->
      <span class="ms-auto flex shrink-0 items-center gap-1.5">
        {#if notice?.action}
          {@const key = notice.key}
          {@const action = notice.action}
          <Button
            variant="soft"
            size={phone.current ? 'touch' : 'default'}
            class="crash-action"
            onclick={() => {
              feedback.clear(key);
              void action.run();
            }}>{action.label}</Button
          >
        {/if}
        {#if notice && !ask}
          {@const n = notice}
          <Button
            variant="soft"
            size={phone.current ? 'touch' : 'default'}
            class="crash-action"
            data-testid="notice-tell-us"
            onclick={() => sendFeedback.open(told(n))}>{m.notice_tell_us()}</Button
          >
        {/if}
        {#if ask}
          <Button
            variant="soft"
            size={phone.current ? 'touch' : 'default'}
            class={cn('crash-action', !phone.current && 'ms-3')}
            data-testid="crash-send-report"
            onclick={() => sendReport(reload)}>{m.report_send()}</Button
          >
        {/if}
        {#if reload}
          <Button
            variant="soft"
            size={phone.current ? 'touch' : 'default'}
            class="crash-action"
            onclick={() => reloadPage()}>{m.action_reload()}</Button
          >
        {/if}
        <!-- (Phones: swiped away instead, while the offer leaves no room) -->
        {#if !phone.current || !ask}
          <Button
            variant="muted"
            size={phone.current ? 'icon-round' : 'icon-lg-round'}
            class="crash-action"
            aria-label={m.notice_close()}
            onclick={close}
          >
            <X class="size-4.5" />
          </Button>
        {/if}
      </span>
    </div>
  </div>
{/if}

<style>
  /* Phones: across the top, 10 px from the screen's edges as every island (the activity card's
     place), the Undo card's height (66 px), an 8 px rim, the × concentric. Desktops: the Undo
     pill's place (UndoDock), 48 px tall. */
  .crash-phone {
    --card-h: 66px;
    --rim: 8px;
    inset-inline: 0.625rem;
    top: max(0.625rem, calc(env(safe-area-inset-top) + 0.5rem));
  }
  .crash-desktop {
    --card-h: 48px;
    --rim: 4px;
    right: 1rem;
    bottom: calc(var(--island-inset, 0px) + 16px);
  }
  .crash-card {
    min-height: var(--card-h);
    gap: 6px 10px;
    padding: var(--rim);
    border-radius: calc(var(--card-h) / 2);
  }
  .crash-words {
    flex-basis: 8rem;
  }
  .crash-phone .crash-card :global(.crash-action[data-size='icon-round']) {
    width: calc(var(--card-h) - 2 * var(--rim));
    height: calc(var(--card-h) - 2 * var(--rim));
  }
  /* A button with words at the card's round end: room for its corners */
  .crash-phone .crash-card :global(.crash-action:not([data-size='icon-round']):last-child) {
    margin-inline-end: 6px;
  }
</style>
