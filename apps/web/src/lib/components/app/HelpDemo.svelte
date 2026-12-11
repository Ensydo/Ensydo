<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Plus from '@lucide/svelte/icons/plus';
  import ListChecks from '@lucide/svelte/icons/list-checks';
  import MousePointer2 from '@lucide/svelte/icons/mouse-pointer-2';
  import { m } from '#lib/i18n.js';
  import { reducedMotion } from '#lib/motion.svelte.js';

  /**
   * A Help card's demo (lib/help-cards.ts): a little scene of grey bars that loops every 4 s in
   * CSS, no words but the typed title. It plays only while in sight, and stands still with reduced
   * motion (a still of the moment it shows the result).
   */
  let { kind }: { kind: string } = $props();

  let playing = $state(false);
  const still = reducedMotion();

  function inView(el: HTMLElement) {
    const io = new IntersectionObserver(([e]) => (playing = !!e?.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }

  const typed = $derived(m.help_demo_quick_add());
  // eslint-disable-next-line ensydo-style/tokens -- a size inside a fixed-size demo scene
  const qaSize = 'text-[9px]';
</script>

{#snippet row(cls = '', style = '')}
  <div class="demo-row {cls}" {style}><span></span><i></i></div>
{/snippet}

<div
  class="bg-muted relative h-28 w-full overflow-hidden rounded-surface"
  class:still
  data-playing={playing || undefined}
  aria-hidden="true"
  data-clips
  data-drawing
  {@attach inView}
>
  <div
    class={[
      'stage absolute top-0 left-1/2 h-28 -translate-x-1/2',
      kind === 'quick-add' ? 'w-full max-w-[260px]' : 'w-[200px]',
    ]}
  >
    {#if kind === 'add-drag'}
      {@render row('', 'top:12px')}
      {@render row('ad-push', 'top:32px')}
      {@render row('ad-push', 'top:52px')}
      {@render row('ad-ghost', 'top:32px')}
      <div class="demo-fab" style="left:160px;top:76px"><Plus class="size-4" /></div>
      <div class="demo-finger ad-finger" style="left:166px;top:82px"></div>
    {:else if kind === 'bar-slide'}
      {@render row('', 'top:12px')}
      {@render row('', 'top:32px')}
      <div class="demo-pill" style="left:46px;top:82px">
        <span></span><span></span><span></span>
      </div>
      <div class="demo-menu bs-menu" style="left:96px;top:10px">
        {#each [0, 1, 2] as i (i)}
          <div class="bs-item bs-item-{i}">
            <span></span>
          </div>
        {/each}
      </div>
      <div class="demo-finger bs-finger" style="left:136px;top:88px"></div>
    {:else if kind === 'swipe'}
      <div class="sw-under absolute h-6 rounded-control" style="left:12px;right:12px;top:30px">
        <!-- The defaults (U7GCY2G4): right marks it done, left selects it -->
        <span class="sw-right bg-success text-white"><Check class="size-3.5" /></span>
        <span class="sw-left bg-primary text-primary-foreground"
          ><ListChecks class="size-3.5" /></span
        >
      </div>
      {@render row('sw-row tall', 'top:30px')}
      {@render row('', 'top:62px')}
      <div class="demo-finger sw-finger" style="left:60px;top:36px"></div>
    {:else if kind === 'long-press'}
      {@render row('lp-a', 'top:10px')}
      {@render row('', 'top:30px')}
      {@render row('lp-b', 'top:50px')}
      <div class="lp-ring" style="left:44px;top:11px"></div>
      <div class="demo-finger lp-finger" style="left:50px;top:17px"></div>
      <div class="demo-pill lp-bar" style="left:46px;top:82px">
        <span></span><span></span><span></span>
      </div>
    {:else if kind === 'quick-add'}
      <div
        class="bg-background absolute inset-x-2 top-5 flex h-8 items-center justify-end overflow-hidden rounded-control border px-2 shadow-xs"
      >
        <!-- Too long for the field: it runs off on the left, so the end being typed stays in sight. -->
        <span
          class="qa-type me-auto shrink-0 overflow-hidden font-mono whitespace-nowrap {qaSize}"
          style="--n:{typed.length}">{typed}</span
        >
      </div>
      <div class="absolute inset-x-2 top-16 flex flex-wrap gap-1.5">
        <span class="qa-chip qa-c0">{m.help_demo_date()}</span>
        <span class="qa-chip qa-c1">{m.help_demo_tag()}</span>
        <span class="qa-chip qa-c2 text-destructive">{m.help_demo_priority()}</span>
      </div>
    {:else if kind === 'keys'}
      {@render row('', 'top:12px')}
      {@render row('ky-new', 'top:32px')}
      {@render row('ky-push', 'top:32px')}
      {@render row('ky-push', 'top:52px')}
      <MousePointer2 class="text-foreground absolute size-4" style="left:120px;top:18px" />
      <kbd class="ky-key" style="left:84px;top:80px">T</kbd>
    {:else if kind === 'pick-several'}
      {@render row('ps-a', 'top:8px')}
      {@render row('', 'top:28px')}
      {@render row('ps-b', 'top:48px')}
      {@render row('', 'top:68px')}
      <span class="ps-cursor absolute" style="left:120px;top:14px"
        ><MousePointer2 class="text-foreground size-4" /></span
      >
      <kbd class="ps-key" style="left:150px;top:88px">Ctrl</kbd>
    {:else if kind === 'nest'}
      <div class="absolute inset-y-2 left-6 w-[150px] rounded-control">
        {#each [0, 1, 2] as i (i)}
          <div class="ne-list ne-{i}" style="top:{8 + i * 22}px">
            <b></b><span></span>
          </div>
        {/each}
        <span class="ne-cursor absolute" style="left:70px;top:58px"
          ><MousePointer2 class="text-foreground size-4" /></span
        >
      </div>
    {/if}
  </div>
</div>

<style>
  /* Every scene loops in 4 s; it waits while out of sight. */
  .stage :global(*) {
    animation-duration: 4s;
    animation-iteration-count: infinite;
    animation-timing-function: cubic-bezier(0.4, 0, 0.2, 1);
    animation-play-state: paused;
  }
  [data-playing] .stage :global(*) {
    animation-play-state: running;
  }
  .still .stage :global(*) {
    animation-delay: -2.4s !important;
    animation-play-state: paused !important;
  }

  .demo-row {
    position: absolute;
    left: 12px;
    right: 12px;
    height: 14px;
    border-radius: 5px;
    background: var(--background);
    box-shadow: 0 0 0 1px color-mix(in oklab, var(--foreground) 8%, transparent);
    display: flex;
    align-items: center;
    gap: 6px;
    padding-left: 5px;
  }
  .demo-row.tall {
    height: 24px;
    border-radius: 8px;
  }
  .demo-row span {
    width: 7px;
    height: 7px;
    border-radius: 99px;
    box-shadow: inset 0 0 0 1.5px color-mix(in oklab, var(--foreground) 35%, transparent);
  }
  .demo-row i {
    width: 45%;
    height: 4px;
    border-radius: 99px;
    background: color-mix(in oklab, var(--foreground) 18%, transparent);
  }
  .demo-finger {
    position: absolute;
    width: 18px;
    height: 18px;
    margin: -9px 0 0 -9px;
    border-radius: 99px;
    background: color-mix(in oklab, var(--foreground) 22%, transparent);
    box-shadow: 0 0 0 2px color-mix(in oklab, var(--background) 70%, transparent);
    opacity: 0;
  }
  .demo-fab {
    position: absolute;
    width: 28px;
    height: 28px;
    border-radius: 99px;
    display: grid;
    place-items: center;
    background: var(--brand-gradient);
    color: var(--brand-on);
  }
  .demo-pill {
    position: absolute;
    width: 108px;
    height: 22px;
    border-radius: 99px;
    background: var(--background);
    box-shadow: var(--shadow-float);
    display: flex;
    justify-content: space-around;
    align-items: center;
  }
  .demo-pill span {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: color-mix(in oklab, var(--foreground) 30%, transparent);
  }
  .demo-menu {
    position: absolute;
    width: 86px;
    padding: 4px;
    border-radius: 10px;
    background: var(--popover);
    box-shadow: var(--shadow-float);
    transform-origin: 40px 100%;
  }
  /* The pill and its menu drawn as the app's surfaces: the islands' material */
  :global(html[data-islands]) :is(.demo-pill, .demo-menu) {
    background: var(--island-bg);
    box-shadow: var(--island-rim), var(--island-shadow);
  }
  .bs-item {
    height: 18px;
    border-radius: 6px;
    display: flex;
    align-items: center;
    padding-left: 6px;
  }
  .bs-item span {
    width: 55%;
    height: 4px;
    border-radius: 99px;
    background: color-mix(in oklab, var(--foreground) 25%, transparent);
  }

  /* Drag + into place: + is held, a new row travels up into the gap between the first two. */
  .ad-finger {
    animation-name: ad-finger;
  }
  @keyframes ad-finger {
    0%,
    5% {
      opacity: 0;
      transform: none;
    }
    12% {
      opacity: 1;
      transform: scale(0.85);
    }
    20% {
      transform: scale(0.85);
    }
    48% {
      opacity: 1;
      transform: translate(-56px, -50px) scale(0.85);
    }
    56%,
    100% {
      opacity: 0;
      transform: translate(-56px, -50px);
    }
  }
  .ad-ghost {
    opacity: 0;
    animation-name: ad-ghost;
  }
  @keyframes ad-ghost {
    0%,
    18% {
      opacity: 0;
      transform: translate(70px, 50px) scale(0.2, 1);
    }
    24% {
      opacity: 1;
      transform: translate(60px, 44px) scale(0.35, 1);
      box-shadow: var(--shadow-float);
    }
    48% {
      opacity: 1;
      transform: none;
      box-shadow: var(--shadow-float);
    }
    56%,
    88% {
      opacity: 1;
      transform: none;
      box-shadow: 0 0 0 1.5px var(--state);
    }
    96%,
    100% {
      opacity: 0;
      transform: none;
    }
  }
  .ad-push {
    animation-name: ad-push;
  }
  @keyframes ad-push {
    0%,
    30% {
      transform: none;
    }
    46%,
    88% {
      transform: translateY(20px);
    }
    98%,
    100% {
      transform: none;
    }
  }

  /* Slide on the bar: press the button, the menu pops, slide up through it, let go on the top item. */
  .bs-finger {
    animation-name: bs-finger;
  }
  @keyframes bs-finger {
    0%,
    6% {
      opacity: 0;
      transform: none;
    }
    12%,
    22% {
      opacity: 1;
      transform: scale(0.85);
    }
    55% {
      opacity: 1;
      transform: translateY(-64px) scale(0.85);
    }
    62%,
    100% {
      opacity: 0;
      transform: translateY(-64px);
    }
  }
  .bs-menu {
    opacity: 0;
    animation-name: bs-menu;
  }
  @keyframes bs-menu {
    0%,
    14% {
      opacity: 0;
      transform: scale(0.85);
    }
    22%,
    58% {
      opacity: 1;
      transform: none;
    }
    66%,
    100% {
      opacity: 0;
      transform: scale(0.95);
    }
  }
  .bs-item-2 {
    animation-name: bs-hl-2;
  }
  .bs-item-1 {
    animation-name: bs-hl-1;
  }
  .bs-item-0 {
    animation-name: bs-hl-0;
  }
  @keyframes bs-hl-2 {
    0%,
    27%,
    37%,
    100% {
      background: transparent;
    }
    29%,
    35% {
      background: var(--accent);
    }
  }
  @keyframes bs-hl-1 {
    0%,
    37%,
    46%,
    100% {
      background: transparent;
    }
    39%,
    44% {
      background: var(--accent);
    }
  }
  @keyframes bs-hl-0 {
    0%,
    47%,
    66%,
    100% {
      background: transparent;
    }
    50%,
    62% {
      background: var(--accent);
    }
  }

  /* Swipe: right shows the right action, left the left one. */
  .sw-under span {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 50%;
    display: flex;
    align-items: center;
    padding: 0 8px;
    border-radius: 8px;
    opacity: 0;
  }
  .sw-right {
    left: 0;
    animation-name: sw-right;
  }
  .sw-left {
    right: 0;
    justify-content: flex-end;
    animation-name: sw-left;
  }
  @keyframes sw-right {
    0%,
    10%,
    46%,
    100% {
      opacity: 0;
    }
    14%,
    40% {
      opacity: 1;
    }
  }
  @keyframes sw-left {
    0%,
    56%,
    92%,
    100% {
      opacity: 0;
    }
    60%,
    86% {
      opacity: 1;
    }
  }
  .sw-row {
    animation-name: sw-row;
  }
  .sw-finger {
    animation-name: sw-finger;
  }
  @keyframes sw-row {
    0%,
    10% {
      transform: none;
    }
    28%,
    36% {
      transform: translateX(64px);
    }
    46%,
    56% {
      transform: none;
    }
    74%,
    82% {
      transform: translateX(-64px);
    }
    92%,
    100% {
      transform: none;
    }
  }
  @keyframes sw-finger {
    0%,
    6% {
      opacity: 0;
      transform: none;
    }
    10% {
      opacity: 1;
      transform: none;
    }
    28% {
      opacity: 1;
      transform: translateX(64px);
    }
    34%,
    50% {
      opacity: 0;
      transform: translateX(64px);
    }
    52% {
      opacity: 0;
      transform: translateX(80px);
    }
    56% {
      opacity: 1;
      transform: translateX(80px);
    }
    74% {
      opacity: 1;
      transform: translateX(16px);
    }
    80%,
    100% {
      opacity: 0;
      transform: translateX(16px);
    }
  }

  /* Long-press: hold the first row until it's picked, tap the third, the bar comes. */
  .lp-finger {
    animation-name: lp-finger;
  }
  @keyframes lp-finger {
    0%,
    4% {
      opacity: 0;
      transform: none;
    }
    8%,
    32% {
      opacity: 1;
      transform: scale(0.85);
    }
    40% {
      opacity: 0.6;
      transform: none;
    }
    50% {
      opacity: 1;
      transform: translateY(40px);
    }
    54% {
      opacity: 1;
      transform: translateY(40px) scale(0.85);
    }
    60%,
    100% {
      opacity: 0;
      transform: translateY(40px);
    }
  }
  .lp-ring {
    position: absolute;
    width: 12px;
    height: 12px;
    border-radius: 99px;
    border: 2px solid var(--state);
    opacity: 0;
    animation-name: lp-ring;
  }
  @keyframes lp-ring {
    0%,
    8% {
      opacity: 0;
      transform: scale(0.5);
    }
    12% {
      opacity: 0.8;
    }
    30% {
      opacity: 0;
      transform: scale(2.6);
    }
    100% {
      opacity: 0;
      transform: scale(2.6);
    }
  }
  .lp-a {
    animation-name: lp-a;
  }
  .lp-b {
    animation-name: lp-b;
  }
  @keyframes lp-a {
    0%,
    29%,
    96%,
    100% {
      background: var(--background);
    }
    32%,
    90% {
      background: color-mix(in oklab, var(--state) 18%, var(--background));
    }
  }
  @keyframes lp-b {
    0%,
    53%,
    96%,
    100% {
      background: var(--background);
    }
    56%,
    90% {
      background: color-mix(in oklab, var(--state) 18%, var(--background));
    }
  }
  .lp-bar {
    animation-name: lp-bar;
  }
  @keyframes lp-bar {
    0%,
    30%,
    96%,
    100% {
      opacity: 0;
      transform: translateY(12px);
    }
    38%,
    90% {
      opacity: 1;
      transform: none;
    }
  }

  /* Quick add: the title is typed, then what was read from it pops up. */
  .qa-type {
    display: inline-block;
    width: 0;
    border-right: 1.5px solid var(--state);
    animation-name: qa-type;
    animation-timing-function: steps(var(--n));
  }
  @keyframes qa-type {
    0%,
    5% {
      width: 0;
    }
    50%,
    100% {
      width: calc(var(--n) * 1ch + 1px);
    }
  }
  .qa-chip {
    font-size: 10px;
    line-height: 1;
    padding: 4px 7px;
    border-radius: 99px;
    background: var(--background);
    box-shadow: 0 0 0 1px color-mix(in oklab, var(--foreground) 12%, transparent);
    opacity: 0;
  }
  .qa-c0 {
    animation-name: qa-c0;
  }
  .qa-c1 {
    animation-name: qa-c1;
  }
  .qa-c2 {
    animation-name: qa-c2;
  }
  @keyframes qa-c0 {
    0%,
    54% {
      opacity: 0;
      transform: scale(0.8);
    }
    60%,
    94% {
      opacity: 1;
      transform: none;
    }
    100% {
      opacity: 0;
    }
  }
  @keyframes qa-c1 {
    0%,
    60% {
      opacity: 0;
      transform: scale(0.8);
    }
    66%,
    94% {
      opacity: 1;
      transform: none;
    }
    100% {
      opacity: 0;
    }
  }
  @keyframes qa-c2 {
    0%,
    66% {
      opacity: 0;
      transform: scale(0.8);
    }
    72%,
    94% {
      opacity: 1;
      transform: none;
    }
    100% {
      opacity: 0;
    }
  }

  /* T: a new row opens under the pointer's task. */
  .ky-key,
  .ps-key {
    position: absolute;
    min-width: 22px;
    padding: 2px 6px;
    font:
      600 11px/1.3 ui-sans-serif,
      system-ui,
      sans-serif;
    text-align: center;
    border-radius: 5px;
    background: var(--background);
    box-shadow:
      0 0 0 1px color-mix(in oklab, var(--foreground) 15%, transparent),
      0 2px 0 color-mix(in oklab, var(--foreground) 15%, transparent);
  }
  .ky-key {
    animation-name: ky-key;
  }
  @keyframes ky-key {
    0%,
    18%,
    28%,
    100% {
      transform: none;
    }
    22% {
      transform: translateY(2px);
      box-shadow: 0 0 0 1px color-mix(in oklab, var(--foreground) 15%, transparent);
    }
  }
  .ky-push {
    animation-name: ky-push;
  }
  @keyframes ky-push {
    0%,
    22% {
      transform: none;
    }
    34%,
    88% {
      transform: translateY(20px);
    }
    98%,
    100% {
      transform: none;
    }
  }
  .ky-new {
    opacity: 0;
    box-shadow: 0 0 0 1.5px var(--state);
    animation-name: ky-new;
  }
  .ky-new :global(i) {
    width: 1.5px;
    background: var(--state);
  }
  @keyframes ky-new {
    0%,
    26% {
      opacity: 0;
    }
    36%,
    88% {
      opacity: 1;
    }
    96%,
    100% {
      opacity: 0;
    }
  }

  /* Ctrl-click: the first row is clicked, then Ctrl held and the third clicked too. */
  .ps-cursor {
    animation-name: ps-cursor;
  }
  @keyframes ps-cursor {
    0%,
    30% {
      transform: none;
    }
    46%,
    90% {
      transform: translateY(40px);
    }
    100% {
      transform: none;
    }
  }
  .ps-key {
    opacity: 0;
    animation-name: ps-key;
  }
  @keyframes ps-key {
    0%,
    30%,
    66%,
    100% {
      opacity: 0;
    }
    36%,
    60% {
      opacity: 1;
    }
  }
  .ps-a {
    animation-name: ps-a;
  }
  .ps-b {
    animation-name: ps-b;
  }
  @keyframes ps-a {
    0%,
    14%,
    94%,
    100% {
      background: var(--background);
    }
    18%,
    90% {
      background: color-mix(in oklab, var(--state) 18%, var(--background));
    }
  }
  @keyframes ps-b {
    0%,
    50%,
    94%,
    100% {
      background: var(--background);
    }
    54%,
    90% {
      background: color-mix(in oklab, var(--state) 18%, var(--background));
    }
  }

  /* Nest: the third list is dragged onto the first and lands inside it. */
  .ne-list {
    position: absolute;
    left: 0;
    right: 0;
    height: 18px;
    border-radius: 6px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding-left: 6px;
  }
  .ne-list b {
    width: 8px;
    height: 8px;
    border-radius: 3px;
    background: color-mix(in oklab, var(--foreground) 35%, transparent);
  }
  .ne-list span {
    width: 50%;
    height: 4px;
    border-radius: 99px;
    background: color-mix(in oklab, var(--foreground) 22%, transparent);
  }
  .ne-0 {
    animation-name: ne-0;
  }
  @keyframes ne-0 {
    0%,
    34%,
    54%,
    100% {
      background: transparent;
    }
    40%,
    50% {
      background: color-mix(in oklab, var(--state) 18%, transparent);
    }
  }
  .ne-1 {
    animation-name: ne-1;
  }
  @keyframes ne-1 {
    0%,
    52% {
      transform: none;
    }
    62%,
    88% {
      transform: translateY(22px);
    }
    98%,
    100% {
      transform: none;
    }
  }
  .ne-2 {
    animation-name: ne-2;
  }
  @keyframes ne-2 {
    0%,
    10% {
      transform: none;
      background: transparent;
    }
    16% {
      transform: scale(1.03);
      background: var(--background);
      box-shadow: var(--shadow-float);
    }
    44% {
      transform: translate(10px, -40px) scale(1.03);
      background: var(--background);
      box-shadow: var(--shadow-float);
    }
    58%,
    88% {
      transform: translate(14px, -22px);
      background: transparent;
      box-shadow: none;
    }
    98%,
    100% {
      transform: none;
    }
  }
  .ne-cursor {
    animation-name: ne-cursor;
  }
  @keyframes ne-cursor {
    0%,
    16% {
      transform: none;
    }
    44%,
    52% {
      transform: translate(10px, -40px);
    }
    62% {
      transform: translate(30px, -30px);
    }
    100% {
      transform: none;
    }
  }
</style>
