<script lang="ts">
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import LabStage from '#lib/components/dev/LabStage.svelte';

  /**
   * The slot bar lab (Ovy1Kd6n): the phone bar, Inbox · Today · + · Search · Browse. The real app on demo data on a phone (the motion lab's stage) with
   * the Slots bar developer flag on in the stage only (its own storage), so the app on this device
   * keeps its bar.
   */

  const THEME_KEY = 'slot-bar-lab:theme';
  const LISTS = [
    ['phone-menus', 'Launch plan'],
    ['phone-list', 'Groceries'],
  ] as const;
  const TRY = [
    'Tap a slot: one tap, you are there. On Today, tap its slot again for Upcoming (again: Today).',
    'Press a slot and slide right: the other places take the bar. Let go on one to open it.',
    'Hold a slot: a card of places. Slide onto one and let go (or let go, then tap) to change what it opens.',
    'Tap +: a new task, as before (hold or drag it as before too).',
    'Tap Search: the search bar on top, recent tasks, recent lists. Tap it again to type.',
    'Press Search and slide left: your recent lists take the bar. Let go on one to open it.',
    'Press Browse and slide left: the list’s sections (Launch plan has four, three fit): rest your thumb at either end and the rest scroll in.',
    'Tap Browse: the desktop’s sidebar at about half height, you on top, the tools at the bottom; New and Arrange are the last rows. Pull it up for the rest, down to close.',
  ];

  let dark = $state(false);
  let scenario = $state<string>('phone-menus');
  let loads = $state(0);
  /** The stage's phone over the whole screen, to try the bar for real */
  let full = $state(false);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    try {
      dark =
        (localStorage.getItem(THEME_KEY) ??
          (document.documentElement.classList.contains('dark') ? 'dark' : 'light')) === 'dark';
    } catch {
      // The page's theme.
    }
    reload();
  });

  /** What the stage reads when it boots (stage-env.ts): the flag in its own storage */
  function reload() {
    window.motionLabConfig = {
      scenario,
      speed: 1,
      theme: dark ? 'dark' : 'light',
      prefs: {},
    };
    loads++;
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

  async function enterFull() {
    full = true;
    history.pushState({ slotBarFull: true }, '');
    try {
      await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
    } catch {
      // (Not allowed here: the page's own full screen is enough)
    }
  }
  function leaveFull() {
    if (!full) return;
    full = false;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    if (history.state?.slotBarFull) history.back();
  }
</script>

<svelte:head><title>Slot bar lab</title></svelte:head>
<svelte:window
  onpopstate={() => {
    if (full) leaveFull();
  }}
/>
<svelte:document
  onfullscreenchange={() => {
    if (!document.fullscreenElement) leaveFull();
  }}
/>

<div class="bg-background text-foreground flex min-h-dvh flex-col lg:h-dvh">
  <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
    <h1 class="text-base font-semibold">Slot bar lab</h1>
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
      <Switch id="slot-bar-dark" checked={dark} onCheckedChange={setDark} />
      <Label for="slot-bar-dark" class="text-xs">Dark</Label>
    </div>
    <Button size="sm" class="ml-auto h-7" onclick={enterFull} data-testid="slot-bar-full"
      >Full screen</Button
    >
    <Button size="sm" variant="ghost" class="h-7" href="/">Back to the app</Button>
  </header>

  {#if full}
    <button
      type="button"
      class="slot-bar-exit"
      aria-label="Leave full screen"
      onclick={leaveFull}
      data-testid="slot-bar-exit">×</button
    >
  {/if}

  <div
    class="flex flex-1 flex-col gap-6 p-4 lg:min-h-0 lg:flex-row"
    data-slot-bar-full={full || undefined}
  >
    <LabStage {loads} crop={330} testid="slot-bar-stage" />

    <aside class="flex min-w-0 flex-1 flex-col gap-4 pb-8 lg:overflow-y-auto">
      <section class="flex flex-col gap-2">
        <h2 class="text-sm font-semibold">Things to try</h2>
        <ol class="text-muted-foreground flex list-decimal flex-col gap-1.5 pl-5 text-sm">
          {#each TRY as line (line)}<li>{line}</li>{/each}
        </ol>
      </section>
      <p class="text-muted-foreground text-xs">
        The phone is the real app on demo data (no account, nothing kept), with the developer flag
        Slots bar on. On your own data: Settings › Developer › Slots bar on dev.ensydo.com (this
        device only). Full screen works best on a phone.
      </p>
    </aside>
  </div>
</div>

<style>
  /* Full screen: the frame over everything at the screen's own size (not moved in the page,
     which would load it again) */
  [data-slot-bar-full] :global([data-testid='slot-bar-stage']) {
    position: fixed !important;
    inset: 0 !important;
    z-index: 100;
    width: 100vw !important;
    height: 100dvh !important;
    transform: none !important;
  }
  .slot-bar-exit {
    position: fixed;
    z-index: 101;
    top: calc(env(safe-area-inset-top) + 6px);
    left: 50%;
    translate: -50% 0;
    width: 28px;
    height: 28px;
    border-radius: 999px;
    background: rgb(0 0 0 / 0.45);
    color: #fff;
    font-size: 18px;
    line-height: 28px;
  }
</style>
