<script lang="ts">
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import LabStage from '#lib/components/dev/LabStage.svelte';

  /**
   * The scroll edge lab: what shows at the top of a list once it's scrolled, now that the rows
   * there no longer fade (lib/scroll-fade.ts scrollEdge). The real app on demo data, phone or
   * desktop; each style is `html[data-scroll-edge]` on the stage's page (layout.css).
   */

  const STYLE_KEY = 'edge-lab:style';
  const STYLES = [
    {
      id: 'very-short',
      name: 'Very short fade',
      note: 'The default now: the rows fade into the background over only 8 px right under the edge.',
    },
    {
      id: 'column-shadow',
      name: 'Soft shadow, task width',
      note: 'A short shadow as wide as the tasks, fading out just inside their edges. Slides under the section strip when it sticks. The default until 2026-10-20.',
    },
    {
      id: 'column-line',
      name: 'Hairline, task width',
      note: 'A 1 px line from the icon to the end of the tasks, never across the margins. The section strip has the same line, so when it sticks, this one slides down onto it.',
    },
    {
      id: 'pane-shadow',
      name: 'Soft shadow, whole pane',
      note: 'The same shadow across the whole pane, margins included. The default until 2026-10-19.',
    },
    {
      id: 'line',
      name: 'Hairline',
      note: 'A 1 px line under the top edge across the whole pane, only while scrolled.',
    },
    {
      id: 'short',
      name: 'Short fade',
      note: 'The old fade, but 12 px instead of 48: only the sliver right under the edge fades.',
    },
    {
      id: 'none',
      name: 'Nothing',
      note: 'Rows are cut off at the edge. A half-cut row already says there is more.',
    },
    {
      id: 'fade',
      name: 'Before (48 px fade)',
      note: 'How it was: the rows fade over 3rem under the edge, also ones still being read.',
    },
  ] as const;
  const LISTS = [
    ['Groceries', 'phone-list', 'list'],
    ['Launch plan (sections)', 'phone-menus', 'sections'],
  ] as const;

  let style = $state<string>('very-short');
  let device = $state<'phone' | 'desktop'>('phone');
  let list = $state(0);
  let dark = $state(false);
  let loads = $state(0);
  let frame = $state<HTMLIFrameElement | null>(null);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    try {
      const saved = localStorage.getItem(STYLE_KEY);
      // (A style that was renamed or dropped: the default.)
      style = STYLES.some((s) => s.id === saved) ? saved! : 'very-short';
    } catch {
      // The default.
    }
    dark = document.documentElement.classList.contains('dark');
    device = matchMedia('(min-width: 1024px)').matches ? 'desktop' : 'phone';
    reload();
  });

  function reload() {
    const [, phone, desktop] = LISTS[list]!;
    window.motionLabConfig = {
      scenario: device === 'phone' ? phone : desktop,
      speed: 1,
      theme: dark ? 'dark' : 'light',
    };
    loads++;
  }

  /** The style on the stage's page: the edge there changes at once. */
  function apply() {
    const root = frame?.contentDocument?.documentElement;
    if (root) root.dataset.scrollEdge = style;
  }

  $effect(() => {
    void style;
    apply();
    try {
      localStorage.setItem(STYLE_KEY, style);
    } catch {
      // Not remembered.
    }
  });

  /** Scrolls the stage's list a little, so the edge shows. */
  function scrollABit() {
    const list = frame?.contentDocument?.querySelector<HTMLElement>('main [data-fade]');
    list?.scrollBy({ top: list.scrollTop > 40 ? -list.scrollTop : 140, behavior: 'smooth' });
  }
</script>

<svelte:head><title>Scroll edge lab</title></svelte:head>

<div class="bg-background text-foreground flex min-h-dvh flex-col lg:h-dvh">
  <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
    <h1 class="text-base font-semibold">Scroll edge lab</h1>
    <div class="flex items-center gap-1" role="group" aria-label="Device">
      {#each ['phone', 'desktop'] as const as d (d)}
        <Button
          size="sm"
          variant={device === d ? 'secondary' : 'ghost'}
          class="h-7 px-2 capitalize"
          onclick={() => {
            device = d;
            reload();
          }}>{d}</Button
        >
      {/each}
    </div>
    <div class="flex items-center gap-1" role="group" aria-label="List">
      {#each LISTS as [label], i (label)}
        <Button
          size="sm"
          variant={list === i ? 'secondary' : 'ghost'}
          class="h-7 px-2"
          onclick={() => {
            list = i;
            reload();
          }}>{label}</Button
        >
      {/each}
    </div>
    <div class="flex items-center gap-2">
      <Switch
        id="edge-dark"
        checked={dark}
        onCheckedChange={(v) => {
          dark = v;
          reload();
        }}
      />
      <Label for="edge-dark" class="text-xs">Dark</Label>
    </div>
    <Button size="sm" variant="ghost" class="ml-auto h-7" href="/">Back to the app</Button>
  </header>

  <!-- On a wide screen the choices sit beside the stage, phone or desktop, and scroll on their own. -->
  <div class="flex flex-1 flex-col gap-6 p-4 lg:min-h-0 lg:flex-row">
    <LabStage
      {loads}
      viewport={device}
      crop={300}
      cropAt={0}
      bind:frame
      onload={apply}
      testid="edge-stage"
    />

    <aside
      class={[
        'flex min-w-0 flex-col gap-4 pb-8 lg:overflow-y-auto',
        device === 'desktop' ? 'lg:w-80 lg:shrink-0' : 'flex-1',
      ]}
    >
      <div class="flex flex-wrap items-center gap-2">
        <h2 class="text-sm font-semibold">At the top of a scrolled list</h2>
        <Button size="sm" variant="outline" class="h-7" onclick={scrollABit}>Scroll</Button>
      </div>
      <div
        class={[
          'grid gap-2',
          device === 'phone' ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-1',
        ]}
        role="radiogroup"
        aria-label="Style"
      >
        {#each STYLES as s (s.id)}
          <button
            type="button"
            role="radio"
            aria-checked={style === s.id}
            class={[
              'flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors',
              style === s.id ? 'border-primary bg-primary/5' : 'hover:bg-accent',
            ]}
            onclick={() => (style = s.id)}
            data-testid="edge-style"
          >
            <span class="text-sm font-medium">{s.name}</span>
            <span class="text-muted-foreground text-xs">{s.note}</span>
          </button>
        {/each}
      </div>
      <p class="text-muted-foreground text-xs">
        The app here is the real one on demo data (no server). Scroll the list in it, or use Scroll.
        The bottom of lists keeps its fade; only the top changes. On a desktop list with sections,
        the edge slides down under the section strip when it sticks, and back up when it lets go.
      </p>
    </aside>
  </div>
</div>
