<script lang="ts">
  import { onMount } from 'svelte';
  import { STAGE_NAME } from '#lib/motion-lab/stage-env.js';

  /**
   * The boot shell lab: the outline app.html shows on a desktop while the app starts (#boot-shell,
   * routes/layout.css), held still next to, over or in turn with the real app on demo data (the
   * motion stage's list), at 1280 × 800. The outline is the page's own HTML without its scripts but
   * the first (theme, sidebar width, folded), with `data-shell="app"` as for someone logged in.
   */
  const W = 1280;
  const H = 800;
  type Mode = 'side' | 'boot' | 'app' | 'overlay' | 'blink';
  const MODES: [Mode, string][] = [
    ['side', 'Side by side'],
    ['overlay', 'Overlay'],
    ['blink', 'Blink'],
    ['boot', 'Skeleton'],
    ['app', 'App'],
  ];

  let mode = $state<Mode>('side');
  let dark = $state(false);
  let folded = $state(false);
  let source = $state('');
  let blinkOn = $state(false);
  let stageW = $state(0);
  let appFrame = $state<HTMLIFrameElement>();
  let appKey = $state(0);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    fetch('/').then(async (res) => (source = await res.text()));
    const timer = setInterval(() => (blinkOn = !blinkOn), 900);
    return () => clearInterval(timer);
  });

  /** The page as it is before any script but its first one runs, its outline held */
  const bootDoc = $derived.by(() => {
    if (!source) return '';
    let first = true;
    const html = source
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, (tag) => {
        if (!first) return '';
        first = false;
        return tag;
      })
      .replace(/<link[^>]+rel="modulepreload"[^>]*>/g, '');
    return html;
  });

  /**
   * The outline's frame: shown as for someone logged in, the theme and sidebar as picked. Set from
   * here, not by a script in the frame: the page's CSP lets only the app's own inline script run.
   */
  let bootFrame = $state<HTMLIFrameElement>();
  function dressBoot() {
    const html = bootFrame?.contentDocument?.documentElement;
    if (!html) return;
    html.dataset.shell = 'app';
    html.classList.toggle('dark', dark);
    html.toggleAttribute('data-boot-folded', folded);
  }
  $effect(() => {
    void dark;
    void folded;
    dressBoot();
  });

  /** The real app's theme and sidebar, set inside its frame */
  function dress() {
    const win = appFrame?.contentWindow;
    const doc = appFrame?.contentDocument;
    if (!win || !doc) return;
    doc.documentElement.classList.toggle('dark', dark);
    const state = doc.querySelector<HTMLElement>('[data-slot=sidebar]')?.dataset.state;
    if (state && (state === 'collapsed') !== folded)
      doc.dispatchEvent(
        new (win as typeof window).KeyboardEvent('keydown', {
          key: '\\',
          code: 'Backslash',
          ctrlKey: true,
          bubbles: true,
        }),
      );
  }
  $effect(() => {
    void dark;
    void folded;
    dress();
  });
  function loaded() {
    // The stage builds its demo data first
    for (const ms of [300, 1200, 2500]) setTimeout(dress, ms);
  }

  const side = $derived(mode === 'side');
  const scale = $derived(stageW ? Math.min(1, (side ? (stageW - 12) / 2 : stageW) / W) : 0.5);
  const showBoot = $derived(mode !== 'app' && !(mode === 'blink' && !blinkOn));
</script>

<main class="mx-auto max-w-[1300px] space-y-4 p-4 sm:p-6">
  <div class="max-w-2xl space-y-2">
    <h1 class="text-xl font-semibold">Start skeleton</h1>
    <p class="text-sm text-muted-foreground">
      What a desktop shows while the app starts, for someone logged in on it, matched to the new
      shell: the sidebar on the desk, the list on its sheet. Next to the real app on demo data, over
      it at half strength, or in turn. Phones keep the icon splash.
    </p>
  </div>

  <div class="flex flex-wrap items-center gap-2 text-sm">
    {#each MODES as [id, label] (id)}
      <button
        class="rounded-full border px-3 py-1 {mode === id
          ? 'border-foreground bg-foreground text-background'
          : 'border-border'}"
        onclick={() => (mode = id)}>{label}</button
      >
    {/each}
    <span class="mx-1 h-5 w-px bg-border"></span>
    <label class="flex items-center gap-1.5"
      ><input type="checkbox" bind:checked={dark} /> Dark</label
    >
    <label class="flex items-center gap-1.5"
      ><input type="checkbox" bind:checked={folded} /> Sidebar folded</label
    >
    <button class="rounded-full border border-border px-3 py-1" onclick={() => appKey++}
      >Restart the app</button
    >
  </div>

  <div bind:clientWidth={stageW} class="flex gap-3">
    {#each side ? ['boot', 'app'] : ['stack'] as pane (pane)}
      <div
        class="relative shrink-0 overflow-hidden rounded-lg border border-border"
        style="width:{W * scale}px;height:{H * scale}px"
      >
        <div
          class="absolute top-0 left-0 origin-top-left"
          style="width:{W}px;height:{H}px;scale:{scale}"
        >
          {#if pane !== 'boot'}
            {#key appKey}
              <iframe
                bind:this={appFrame}
                onload={loaded}
                title="The app"
                name={STAGE_NAME}
                src="/?motion-stage&scenario=list"
                class="absolute inset-0 h-full w-full border-0"
              ></iframe>
            {/key}
          {/if}
          {#if pane === 'boot' || (pane === 'stack' && showBoot && bootDoc)}
            <iframe
              bind:this={bootFrame}
              onload={dressBoot}
              title="The skeleton"
              srcdoc={bootDoc}
              class="pointer-events-none absolute inset-0 h-full w-full border-0"
              style:opacity={mode === 'overlay' ? 0.5 : 1}
            ></iframe>
          {/if}
        </div>
      </div>
    {/each}
  </div>
  {#if side}
    <p class="text-xs text-muted-foreground">Left: the skeleton. Right: the app.</p>
  {/if}
</main>
