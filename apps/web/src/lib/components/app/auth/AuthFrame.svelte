<script module lang="ts">
  /** The hero's entrance plays once per cold start of the app, not again when the screen comes back */
  let heroPlayed = false;
  /** The last screen before the app was left by Back: the next comes in from the left */
  let backwards = false;
  /** A screen before the app was already shown: the next one slides in (the first one doesn't) */
  let shown = false;
  /** The last card's height (wider screens): the next card grows or shrinks from it */
  let lastHeight = 0;

  /**
   * The next screen comes in from this side: `start` as after Back. For a switch between two
   * screens in place (Log in | Create account, rAfrtr8h): the one whose tab is further left comes
   * in from the left.
   */
  export function comingFrom(side: 'start' | 'end') {
    backwards = side === 'start';
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { untrack } from 'svelte';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import { m } from '#lib/i18n.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import Mark from './Mark.svelte';
  import StartMark from './StartMark.svelte';
  import Engraving from '../Engraving.svelte';
  import { MOTION, EASE, reducedMotion } from '#lib/motion.svelte.js';
  import { motionIn, type Preset } from '#lib/motion/runtime/transitions.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import { animateLayout } from '#lib/motion/runtime/self-check.js';
  import { slowed } from '#lib/animation-speed.js';

  /**
   * The frame of every screen before the app (sign-in lab): one layout for all.
   * Phones: the page itself, a 56 px bar with Back at the top left, the title always at the same
   * height, the actions at the bottom in reach of a thumb. Wider screens: the same parts in a card
   * on a tinted page, the actions right under the form. `hero` is the start screen's welcome.
   */
  let {
    title,
    sub,
    back,
    backTestid,
    hero = false,
    icon,
    testid = 'auth-card',
    children,
    actions,
    footer,
    overlay,
    onsubmit,
    fill = false,
    progress,
  }: {
    title: string;
    sub?: Snippet | string | null;
    /** Back, at the top left */
    back?: (() => void) | null;
    backTestid?: string;
    hero?: boolean;
    /** Instead of the app's mark: the state's own icon (StateIcon) */
    icon?: Snippet;
    testid?: string;
    children?: Snippet;
    /** The screen's buttons: at the bottom on phones */
    actions?: Snippet;
    /** Quiet links under the buttons */
    footer?: Snippet;
    /** Outside the card (dialogs, sheets) */
    overlay?: Snippet;
    /** The fields and the buttons are one form */
    onsubmit?: (e: SubmitEvent) => void;
    /** The content brings its own buttons at its end (RecoveryKeyForm): it fills a phone's height */
    fill?: boolean;
    /** A flow's steps (the sync flow, T0GEFYhj): one bar across the top, this one filled up to */
    progress?: { step: number; of: number } | null;
  } = $props();

  /** Once per cold start, never with reduced motion (then everything is simply there) */
  const isHero = untrack(() => hero);
  const play = isHero && !heroPlayed && !reducedMotion();
  // eslint-disable-next-line no-useless-assignment -- read by the next mount
  if (isHero) heroPlayed = true;

  /**
   * The screens' motion: the next screen (on wider screens the card's content)
   * slides in like a native app's, from the right, or from the left after Back; never the first.
   * Starts a third visible, so no frame is empty between two screens. Reduced motion: a fade.
   */
  const slide = shown;
  // eslint-disable-next-line no-useless-assignment -- read by the next mount
  shown = true;
  const from = backwards ? -1 : 1;
  // eslint-disable-next-line no-useless-assignment -- read by the next mount
  backwards = false;
  const slideIn: Preset = {
    away: { ...REST, tx: from * 40, opacity: 0.35 },
    inMs: MOTION.sheet,
    outMs: 0,
    curve: CURVES.sheet,
  };

  /**
   * The card's height between screens (wider screens): it starts at the last card's and eases to
   * its own while its content slides in. The card is centred, so its top moves by half the change:
   * its content is held where it ends up (moved against it on the same curve), so it slides
   * straight sideways, never on a slant. Reduced motion: the card is simply its new size.
   */
  function morph(card: HTMLElement) {
    const was = lastHeight;
    const to = card.offsetHeight;
    lastHeight = to;
    let resizing: Animation | null = null;
    if (
      slide &&
      was &&
      Math.abs(to - was) > 1 &&
      !reducedMotion() &&
      matchMedia('(min-width: 640px)').matches
    ) {
      card.style.overflow = 'clip';
      resizing = animateLayout(
        card,
        [{ height: `${was}px` }, { height: `${to}px` }],
        { duration: slowed(MOTION.sheet), easing: EASE.sheet },
        // (A clip can't grow a box past its size or cut its shadow; a scale stretches what's in it.)
        "a centred card with a shadow growing or shrinking to the next screen's height",
      );
      // The same thread and clock as the height above (a transform would run on the compositor,
      // which keeps going while a stalled main thread holds the card: the content bobbed).
      animateLayout(
        card.firstElementChild as HTMLElement,
        [{ top: `${(was - to) / 2}px` }, { top: '0px' }],
        { duration: slowed(MOTION.sheet), easing: EASE.sheet },
        'the sign-in card content held level while the card changes height, on one thread with the card',
      );
      resizing.finished.then(
        () => (card.style.overflow = ''),
        () => {},
      );
    }
    // Its height as it changes on the screen (an error line coming): the next card starts there.
    const ro = new ResizeObserver(() => {
      if (resizing?.playState !== 'running') lastHeight = card.offsetHeight;
    });
    ro.observe(card);
    return () => {
      ro.disconnect();
      // Left mid-way: the next card starts from the height on the screen.
      if (resizing?.playState === 'running') lastHeight = card.getBoundingClientRect().height;
    };
  }
  const goBack = $derived(
    back
      ? () => {
          backwards = true;
          back();
        }
      : back,
  );
</script>

{#snippet body()}
  {#if progress}
    <div class="flex flex-col gap-1.5 pt-3" data-testid="flow-progress">
      <div
        class="flex gap-1"
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={progress.of}
        aria-valuenow={progress.step}
        aria-label={m.sync_flow_step({ n: progress.step, of: progress.of })}
      >
        {#each { length: progress.of }, i (i)}
          <div
            class={['h-1 flex-1 rounded-full', i < progress.step ? 'bg-state' : 'bg-muted']}
          ></div>
        {/each}
      </div>
      <p class="text-muted-foreground text-xs" data-testid="flow-step">
        {progress.step === progress.of
          ? m.sync_flow_last_step()
          : m.sync_flow_step({ n: progress.step, of: progress.of })}
      </p>
    </div>
  {/if}
  <div class="flex h-14 shrink-0 items-center sm:h-10">
    {#if back}
      <Button
        variant="ghost"
        size="icon-bar"
        class="text-muted-foreground -ms-3 sm:-ms-2"
        aria-label={m.action_back()}
        onclick={goBack}
        data-testid={backTestid}
      >
        <ChevronLeft class="size-6 sm:size-5" />
      </Button>
    {/if}
  </div>

  {#if hero}
    <div
      class="flex flex-col items-center text-center max-sm:flex-1 max-sm:justify-center sm:pt-2 sm:pb-8"
      data-play={play ? '' : undefined}
    >
      <div class="hero-icon mb-3.5"><StartMark size={84} {play} /></div>
      <h1 class="hero-name mb-2.5 text-3xl leading-[1.1] font-title title-xl">{title}</h1>
      {#if typeof sub === 'string'}
        <p
          class="hero-line max-w-[25ch] text-lg leading-[1.45] font-[450] tracking-[-0.01em] text-balance"
        >
          {sub}
        </p>
      {:else if sub}
        {@render sub()}
      {/if}
    </div>
  {:else}
    <div class="flex flex-col gap-2 pt-2">
      <div class="mb-3 flex">
        {#if icon}{@render icon()}{:else}<Mark size={44} />{/if}
      </div>
      <h1 class="text-2xl font-title title-xl text-balance">{title}</h1>
      {#if typeof sub === 'string'}
        <p class="text-muted-foreground text-row text-pretty" data-testid="auth-sub">
          {sub}
        </p>
      {:else if sub}
        <div class="text-muted-foreground text-row text-pretty" data-testid="auth-sub">
          {@render sub()}
        </div>
      {/if}
    </div>
    {#if children}
      <div class={['mt-7 flex flex-col gap-5', fill && 'max-sm:flex-1']}>{@render children()}</div>
    {/if}
    <!-- Phones: pushes the actions down to the thumb. -->
    {#if !fill}<div class="min-h-8 max-sm:flex-1"></div>{/if}
  {/if}

  {#if actions}
    <div class={['flex flex-col gap-2.5', hero && 'hero-bottom']} data-play={play ? '' : undefined}>
      {@render actions()}
    </div>
  {/if}
  {#if footer}
    <div
      class={[
        'text-muted-foreground mt-3 flex flex-wrap items-center justify-center gap-x-5 text-center text-sm',
        hero && 'hero-bottom',
      ]}
      data-play={play ? '' : undefined}
    >
      {@render footer()}
    </div>
  {/if}
{/snippet}

<!-- Wider screens: the card is an island on the app's page, the sidebar's material (its colour,
     corners, rim and shadow: islands.css), so the screens before the app look like the app. -->
<div
  class="auth-page relative flex min-h-dvh flex-col overflow-x-clip sm:items-center sm:justify-center sm:overflow-clip sm:p-6 sm:pt-[max(1.5rem,env(safe-area-inset-top))] sm:pb-[max(1.5rem,env(safe-area-inset-bottom))]"
>
  <!-- The mark blind-stamped into the page's bottom right corner, partly off it; on phones
       into the top right, away from the buttons -->
  <Engraving
    size={440}
    surface="var(--auth-page)"
    class="fixed! -end-24 -bottom-28 max-sm:hidden"
  />
  <Engraving size={240} surface="var(--auth-page)" class="fixed! -end-16 -top-10 sm:hidden" />
  <svelte:element
    this={onsubmit ? 'form' : 'div'}
    class="flex w-full flex-1 flex-col pt-[env(safe-area-inset-top)] pb-[max(1.25rem,env(safe-area-inset-bottom))] relative max-sm:pl-[max(1.5rem,env(safe-area-inset-left))] max-sm:pr-[max(1.5rem,env(safe-area-inset-right))] sm:max-w-[26rem] sm:flex-none sm:overflow-x-clip sm:rounded-(--island-r) sm:bg-(--auth-card) sm:px-8 sm:pt-6 sm:pb-8 sm:shadow-[var(--island-rim),var(--island-shadow)]"
    data-testid={testid}
    {onsubmit}
    {@attach morph}
  >
    <!-- Held level while the card changes height (morph), and in it what slides -->
    <div class="relative flex flex-1 flex-col">
      {#if slide}
        <div class="flex flex-1 flex-col" in:motionIn|global={{ preset: slideIn }}>
          {@render body()}
        </div>
      {:else}
        <div class="flex flex-1 flex-col">{@render body()}</div>
      {/if}
    </div>
  </svelte:element>
</div>
{@render overlay?.()}

<style>
  /* The page and the card: on wider screens the card a shade lighter than the
     page in dark (a shadow barely shows there), a white card on a lightly tinted page in light.
     Phones: the page itself, no card. */
  .auth-page {
    --auth-page: var(--background);
    --auth-card: var(--island-bg);
    background: var(--auth-page);
  }
  @media (min-width: 640px) {
    :global(html:not(.dark)) .auth-page {
      --auth-page: color-mix(in oklab, var(--muted) 60%, var(--background));
      --auth-card: var(--background);
    }
    :global(html.dark) .auth-page {
      --auth-card: color-mix(in oklab, var(--background), white 2.5%);
    }
  }
  /* The start screen's entrance (once per cold start, never with reduced motion): the icon settles
     from 16 px above while its tick draws (StartMark), the name and the line rise, the buttons
     fade in; under 1 s in all (17Oj2x7D). Without data-play nothing is hidden. */
  [data-play] .hero-icon {
    animation: hero-settle 520ms var(--ease-sheet) both;
  }
  [data-play] .hero-name {
    animation: hero-rise 320ms var(--ease-out) 520ms both;
  }
  [data-play] .hero-line {
    animation: hero-rise 320ms var(--ease-out) 590ms both;
  }
  [data-play].hero-bottom {
    animation: hero-fade 300ms var(--ease-out) 700ms both;
  }
  @keyframes hero-settle {
    from {
      opacity: 0;
      transform: translateY(-16px) scale(0.92);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
  @keyframes hero-rise {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
  @keyframes hero-fade {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
</style>
