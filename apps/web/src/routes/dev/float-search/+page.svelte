<script lang="ts">
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import LabStage from '#lib/components/dev/LabStage.svelte';

  /**
   * The floating search lab (approach 1, with the spacing to play with): the real app on demo data on a phone, with the Slots bar and Floating
   * search developer flags on in the stage only. The spacing is CSS custom properties (`--fs-*`,
   * SearchRecents and FloatSearch) set live on the stage's page from the sliders.
   */

  const THEME_KEY = 'float-search-lab:theme';
  const TUNE_KEY = 'float-search-lab:tune';
  const TESTID = 'float-search-stage';

  type Knob = {
    key: string;
    label: string;
    min: number;
    max: number;
    step: number;
    def: number;
    unit: string;
  };
  const KNOBS: Knob[] = [
    { key: 'row', label: 'Row height', min: 28, max: 56, step: 1, def: 40, unit: 'px' },
    { key: 'group', label: 'Space between groups', min: 0, max: 28, step: 1, def: 8, unit: 'px' },
    { key: 'label', label: 'Label size', min: 10, max: 16, step: 0.25, def: 12.75, unit: 'px' },
    {
      key: 'label-top',
      label: 'Space above a label',
      min: 0,
      max: 14,
      step: 1,
      def: 2,
      unit: 'px',
    },
    {
      key: 'label-bottom',
      label: 'Space under a label',
      min: 0,
      max: 14,
      step: 1,
      def: 2,
      unit: 'px',
    },
    { key: 'chip', label: 'Search chip height', min: 24, max: 44, step: 1, def: 34, unit: 'px' },
    { key: 'field', label: 'Field height', min: 34, max: 60, step: 1, def: 47, unit: 'px' },
    {
      key: 'field-gap',
      label: 'Space above the field',
      min: 0,
      max: 24,
      step: 1,
      def: 6,
      unit: 'px',
    },
    { key: 'pad', label: 'Card padding', min: 2, max: 20, step: 1, def: 6, unit: 'px' },
    { key: 'radius', label: 'Floating corners', min: 8, max: 36, step: 1, def: 26, unit: 'px' },
    { key: 'lift', label: 'Gap above the keyboard', min: 0, max: 24, step: 1, def: 8, unit: 'px' },
    { key: 'ms', label: 'Ride-up time', min: 120, max: 500, step: 10, def: 280, unit: 'ms' },
    {
      key: 'delay',
      label: 'Wait before riding up',
      min: 0,
      max: 300,
      step: 10,
      def: 0,
      unit: 'ms',
    },
  ];
  const defaults = () => Object.fromEntries(KNOBS.map((k) => [k.key, k.def]));

  const LISTS = [
    ['phone-menus', 'Launch plan'],
    ['phone-list', 'Groceries'],
  ] as const;
  const TRY = [
    'First open two or three lists with Browse: they become your recent lists (the demo starts with none).',
    'Tap Go to (the bolt): its card on the bar, with recent searches, tasks and lists and the field by the thumb.',
    'Tap Search on the bar, or the field: the search comes loose and rides the keyboard; when the keyboard goes (Back, or a tap on the shade), it glides down into the bar and is gone.',
    'Type: results take the recents’ place. Enter opens the first; picking one remembers the search.',
    'Tap a recent search chip: it lifts straight to the keyboard with that search.',
    'Search for a place: "upc" finds Upcoming, "some" Someday, "cal" Calendar, "sett" Settings. Lists also by a section’s name, saved filters, tags ("#" optional), then tasks.',
    'Back (or a tap on the shade) closes it.',
  ];

  let dark = $state(false);
  let scenario = $state<string>('phone-menus');
  let loads = $state(0);
  let full = $state(false);
  /** The tuner over the full-screen phone */
  let tuneOpen = $state(false);
  let tune = $state<Record<string, number>>(defaults());
  let copied = $state(false);
  /** The page resizing for the keyboard (the default, as the app does elsewhere) or the keyboard over it */
  let kbResize = $state(true);
  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    try {
      dark =
        (localStorage.getItem(THEME_KEY) ??
          (document.documentElement.classList.contains('dark') ? 'dark' : 'light')) === 'dark';
      const saved = JSON.parse(localStorage.getItem(TUNE_KEY) ?? 'null') as Record<
        string,
        number
      > | null;
      if (saved) tune = { ...defaults(), ...saved };
      kbResize = localStorage.getItem('float-search-lab:keyboard') !== 'overlay';
    } catch {
      // Defaults.
    }
    reload();
    // The stage reloads now and then (a list or theme picked): its page gets the values again.
    const timer = setInterval(apply, 400);
    return () => clearInterval(timer);
  });

  /** The values on the stage's page, as `--fs-*` */
  function apply() {
    const frame = document.querySelector<HTMLIFrameElement>(`[data-testid="${TESTID}"]`);
    const root = frame?.contentDocument?.documentElement;
    if (!root) return;
    for (const k of KNOBS) root.style.setProperty(`--fs-${k.key}`, `${tune[k.key]}${k.unit}`);
  }
  $effect(() => {
    const t = JSON.stringify(tune);
    try {
      localStorage.setItem(TUNE_KEY, t);
      // The same values for the app itself on this address (FloatSearch reads them).
      localStorage.setItem(
        'float-search-lab:vars',
        JSON.stringify(
          Object.fromEntries(KNOBS.map((k) => [`--fs-${k.key}`, `${tune[k.key]}${k.unit}`])),
        ),
      );
    } catch {
      // Not kept.
    }
    apply();
  });

  function reload() {
    window.motionLabConfig = {
      scenario,
      speed: 1,
      theme: dark ? 'dark' : 'light',
      prefs: {
        'ensydo:recent-searches': JSON.stringify(['release', 'beta']),
        // (The stage starts on fresh storage: the keyboard setting goes in with the rest.)
        'float-search-lab:keyboard': kbResize ? '' : 'overlay',
      },
    };
    loads++;
  }

  function setResize(next: boolean) {
    kbResize = next;
    try {
      if (next) localStorage.removeItem('float-search-lab:keyboard');
      else localStorage.setItem('float-search-lab:keyboard', 'overlay');
    } catch {
      // (Not kept.)
    }
  }

  function setDark(next: boolean) {
    dark = next;
    try {
      localStorage.setItem(THEME_KEY, next ? 'dark' : 'light');
    } catch {
      // Not remembered.
    }
    reload();
  }

  async function copyValues() {
    const text = KNOBS.map((k) => `${k.label}: ${tune[k.key]}${k.unit}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      // No clipboard here.
    }
  }

  /**
   * The app itself on this address (its own data, local mode): no frame between
   * the page and the keyboard, so it behaves exactly as the app will.
   */
  function openApp() {
    try {
      if (!localStorage.getItem('ensydo:recent-searches'))
        localStorage.setItem('ensydo:recent-searches', JSON.stringify(['release', 'beta']));
    } catch {
      // (Settings › Developer has the switches.)
    }
    location.href = '/';
  }

  // (The page covered, not the browser's full screen: Brave drew whole black frames as the
  // keyboard resized a full-screen page.)
  function enterFull() {
    full = true;
    history.pushState({ floatSearchFull: true }, '');
  }
  function leaveFull() {
    if (!full) return;
    full = false;
    tuneOpen = false;
    if (history.state?.floatSearchFull) history.back();
  }
</script>

<svelte:head
  ><title>Floating search lab</title>{#if full}<style>
      html,
      body {
        overflow: hidden !important;
        overscroll-behavior: none;
      }
    </style>{/if}</svelte:head
>
<svelte:window
  onpopstate={() => {
    if (full) leaveFull();
  }}
/>

{#snippet tuner()}
  <div class="flex flex-col gap-3" data-testid="float-search-tuner">
    {#each KNOBS as k (k.key)}
      <label class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm">
        <span>{k.label}</span>
        <span class="text-muted-foreground tabular-nums">{tune[k.key]}{k.unit}</span>
        <input
          class="col-span-2 w-full accent-current"
          type="range"
          min={k.min}
          max={k.max}
          step={k.step}
          bind:value={tune[k.key]}
          id="fs-{k.key}"
        />
      </label>
    {/each}
    <div class="flex gap-2">
      <Button size="sm" variant="secondary" class="h-7" onclick={copyValues}
        >{copied ? 'Copied' : 'Copy values'}</Button
      >
      <Button size="sm" variant="ghost" class="h-7" onclick={() => (tune = defaults())}
        >Reset</Button
      >
    </div>
  </div>
{/snippet}

<div class="bg-background text-foreground flex min-h-dvh flex-col lg:h-dvh">
  <header class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
    <h1 class="text-base font-semibold">Floating search lab</h1>
    <div class="flex items-center gap-1" role="group" aria-label="List">
      {#each LISTS as [id, label] (id)}
        <Button
          size="sm"
          variant={scenario === id ? 'secondary' : 'ghost'}
          class="h-7 px-2"
          onclick={() => {
            scenario = id;
            reload();
          }}>{label}</Button
        >
      {/each}
    </div>
    <div class="flex items-center gap-2">
      <Switch id="float-search-dark" checked={dark} onCheckedChange={setDark} />
      <Label for="float-search-dark" class="text-xs">Dark</Label>
    </div>
    <div class="flex items-center gap-2">
      <Switch id="float-search-resize" checked={kbResize} onCheckedChange={setResize} />
      <Label for="float-search-resize" class="text-xs">Page resizes for the keyboard</Label>
    </div>
    <Button size="sm" class="ml-auto h-7" onclick={enterFull} data-testid="float-search-full"
      >Full screen</Button
    >
    <Button
      size="sm"
      variant="secondary"
      class="h-7"
      onclick={openApp}
      data-testid="float-search-app">Open the app itself</Button
    >
  </header>

  {#if full}
    <div class="fs-lab-top">
      <button type="button" aria-label="Leave full screen" onclick={leaveFull}>×</button>
      <button
        type="button"
        aria-label="Spacing"
        aria-pressed={tuneOpen}
        onclick={() => (tuneOpen = !tuneOpen)}>⚙</button
      >
    </div>
    {#if tuneOpen}
      <div class="fs-lab-panel bg-popover text-popover-foreground">{@render tuner()}</div>
    {/if}
  {/if}

  <div
    class="flex flex-1 flex-col gap-6 p-4 lg:min-h-0 lg:flex-row"
    data-float-search-full={full || undefined}
  >
    <LabStage {loads} testid={TESTID} />

    <aside class="flex min-w-0 flex-1 flex-col gap-6 pb-8 lg:max-w-md lg:overflow-y-auto">
      <section class="flex flex-col gap-2">
        <h2 class="text-sm font-semibold">Things to try</h2>
        <ol class="text-muted-foreground flex list-decimal flex-col gap-1.5 pl-5 text-sm">
          {#each TRY as line (line)}<li>{line}</li>{/each}
        </ol>
      </section>
      <section class="flex flex-col gap-3">
        <h2 class="text-sm font-semibold">Spacing</h2>
        {@render tuner()}
      </section>
      <p class="text-muted-foreground text-xs">
        The phone is the real app on demo data (no account, nothing kept) with the developer flags
        Slots bar and Floating search on. Full screen on a phone brings the real keyboard; the ⚙
        there opens these sliders over it. "Open the app itself" runs the app on this address, on
        its own empty data (Get started), with the flags on: no frame around it, so the keyboard
        behaves as it will in the app. Settings › Developer there switches them off again. With
        "Page resizes for the keyboard" off, the keyboard rides over the page instead, only there (a
        page in a frame, like this phone, can't have it overlay).
      </p>
    </aside>
  </div>
</div>

<style>
  [data-float-search-full] :global([data-testid='float-search-stage']) {
    position: fixed !important;
    inset: 0 !important;
    z-index: 100;
    width: 100vw !important;
    /* (Not 100dvh: Brave hides its bottom toolbar as the keyboard comes, and the frame ended
       above the keyboard, a white band under it.) */
    height: 100% !important;
    transform: none !important;
  }
  .fs-lab-top {
    position: fixed;
    z-index: 102;
    top: calc(env(safe-area-inset-top) + 6px);
    left: 50%;
    translate: -50% 0;
    display: flex;
    gap: 8px;
  }
  .fs-lab-top button {
    width: 28px;
    height: 28px;
    border-radius: 999px;
    background: rgb(0 0 0 / 0.45);
    color: #fff;
    font-size: 16px;
    line-height: 28px;
  }
  .fs-lab-panel {
    position: fixed;
    z-index: 101;
    top: calc(env(safe-area-inset-top) + 40px);
    left: 12px;
    right: 12px;
    max-height: 45dvh;
    overflow-y: auto;
    padding: 14px 16px;
    border-radius: 20px;
    box-shadow: var(--shadow-float);
  }
</style>
