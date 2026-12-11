<script lang="ts">
  import { onMount } from 'svelte';
  import Calendar from '@lucide/svelte/icons/calendar';
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import X from '@lucide/svelte/icons/x';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { drawDiagram, sanitizeSvg, type Drawn } from '#lib/diagram-render.js';
  import DiagramBlock from './DiagramBlock.svelte';
  import { SAMPLES } from './samples.js';

  /**
   * The diagram lab (Wg6OcCgl): how a ```mermaid block in a description looks and switches
   * between diagram and code, before it's built into the editor. A mockup of the task details,
   * phone and desktop, with real Mermaid drawing (strict, sanitised: lib/diagram-render.ts).
   */

  const VARIANTS = [
    {
      id: 'a',
      name: 'A · Edit button',
      note: 'The diagram, with a small Edit button in its corner (always on touch, on hover with a mouse). Edit shows the code with the diagram under it, following as you type; Done goes back.',
    },
    {
      id: 'b',
      name: 'B · Diagram · Code tabs',
      note: 'A thin strip on the block with two tabs. Always visible, one tap either way, but a bar on every diagram.',
    },
    {
      id: 'c',
      name: 'C · The caret decides',
      note: 'No control at all: tap the diagram and its code opens (diagram below, live); tap elsewhere and it closes. Like Obsidian. Cleanest, but nothing says it can be edited.',
    },
  ] as const;
  const WIDE = [
    {
      id: 'scroll',
      name: 'Scroll sideways',
      note: 'Readable size; a wide diagram scrolls inside its block. ⤢ shows it full screen.',
    },
    {
      id: 'fit',
      name: 'Fit, tap to enlarge',
      note: 'Shrunk to the card’s width (tiny text when wide); tap it for full size with zoom.',
    },
  ] as const;

  let variant = $state<'a' | 'b' | 'c'>('a');
  let wide = $state<'scroll' | 'fit'>('scroll');
  let device = $state<'phone' | 'desktop'>('phone');
  let dark = $state(false);
  let sample = $state(1);
  let sources = $state(SAMPLES.map((s) => s.source));
  let full = $state<Extract<Drawn, { svg: string }> | null>(null);
  let zoom = $state(1);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    // For e2e/diagram-security.spec.ts: the real drawing path, in a real browser.
    Object.assign(window, { diagramProbe: { drawDiagram, sanitizeSvg } });
    dark = document.documentElement.classList.contains('dark');
    device = matchMedia('(min-width: 1024px)').matches ? 'desktop' : 'phone';
  });

  const theme = $derived(dark ? 'dark' : 'light');

  function expand(d: Extract<Drawn, { svg: string }>) {
    full = d;
    // Phone: start at a readable size, not shrunk to the screen.
    zoom = 1;
  }
</script>

<svelte:head><title>Diagram lab</title></svelte:head>

{#snippet details(phone: boolean)}
  <div class={['flex flex-col gap-3', phone ? 'p-4' : 'p-6']}>
    <div class="flex items-start gap-3">
      <span class="border-muted-foreground/60 mt-1 size-5 shrink-0 rounded-md border-2"></span>
      <h2 class={['leading-snug font-semibold', phone ? 'text-lg' : 'text-xl']}>
        {SAMPLES[sample]!.title}
      </h2>
    </div>
    <div class="text-muted-foreground flex flex-wrap gap-1.5 text-xs">
      <span class="bg-muted flex items-center gap-1 rounded-full px-2 py-0.5"
        ><Calendar class="size-3" />Tomorrow</span
      >
      <span class="bg-muted rounded-full px-2 py-0.5">#planning</span>
    </div>
    <div class="text-[15px] leading-relaxed">
      <p>{SAMPLES[sample]!.before}</p>
      {#key `${variant}${wide}${sample}`}
        <DiagramBlock bind:source={sources[sample]!} {variant} {wide} {theme} onexpand={expand} />
      {/key}
      <p class="text-muted-foreground">{SAMPLES[sample]!.after}</p>
    </div>
  </div>
{/snippet}

<div class="bg-background text-foreground flex min-h-dvh flex-col">
  <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
    <h1 class="text-base font-semibold">Diagram lab</h1>
    <div class="flex items-center gap-1" role="group" aria-label="Device">
      {#each ['phone', 'desktop'] as const as d (d)}
        <Button
          size="sm"
          variant={device === d ? 'secondary' : 'ghost'}
          class="h-7 px-2 capitalize"
          onclick={() => (device = d)}>{d}</Button
        >
      {/each}
    </div>
    <div class="flex items-center gap-2">
      <Switch id="diagram-dark" checked={dark} onCheckedChange={(v) => (dark = v)} />
      <Label for="diagram-dark" class="text-xs">Dark</Label>
    </div>
    <Button size="sm" variant="ghost" class="ml-auto h-7" href="/">Back to the app</Button>
  </header>

  <div class="flex flex-1 flex-col gap-6 p-4 lg:flex-row lg:items-start">
    <!-- The mockup: the task's details, as a phone card or the desktop's detail pane. -->
    <!-- Phones: the mockup stays pinned on top while the choices scroll under it. -->
    <div
      class={[
        'bg-background sticky top-0 z-10 -mx-4 -mt-4 flex justify-center px-4 pt-4 pb-2 lg:top-4 lg:m-0 lg:p-0',
        device === 'desktop' && 'lg:flex-1',
      ]}
    >
      {#if device === 'phone'}
        <div
          class={[
            'bg-background text-foreground w-full max-w-[390px] overflow-hidden rounded-[28px] border shadow-sm',
            dark && 'dark',
          ]}
          style:height="min(760px, var(--stage-h))"
          data-testid="diagram-stage"
        >
          <div class="bg-muted/40 h-full overflow-y-auto pt-10">
            <div class="bg-card min-h-full rounded-t-3xl border-t shadow-lg">
              <div class="bg-muted-foreground/30 mx-auto mt-2 h-1 w-9 rounded-full"></div>
              {@render details(true)}
            </div>
          </div>
        </div>
      {:else}
        <div
          class={[
            'bg-background text-foreground flex w-full max-w-[1100px] overflow-hidden rounded-lg border shadow-sm',
            dark && 'dark',
          ]}
          style:height="min(720px, var(--stage-h))"
          data-testid="diagram-stage"
        >
          <div class="bg-sidebar hidden w-44 shrink-0 border-r p-3 sm:block">
            {#each [70, 55, 62, 48] as w, i (i)}
              <div class="bg-muted-foreground/15 my-2 h-3 rounded" style:width="{w}%"></div>
            {/each}
          </div>
          <div class="hidden w-72 shrink-0 border-r p-4 md:block">
            {#each SAMPLES as s, i (s.title)}
              <div
                class={[
                  'flex items-center gap-2 rounded-md px-2 py-2 text-sm',
                  i === sample && 'bg-accent',
                ]}
              >
                <span class="border-muted-foreground/60 size-4 rounded border-2"></span>{s.title}
              </div>
            {/each}
          </div>
          <div class="bg-card min-w-0 flex-1 overflow-y-auto">{@render details(false)}</div>
        </div>
      {/if}
    </div>

    <aside
      class={['flex min-w-0 flex-col gap-4 pb-8', device === 'desktop' ? 'lg:w-80' : 'flex-1']}
    >
      <section class="flex flex-col gap-2">
        <h2 class="text-sm font-semibold">1 · Switching between diagram and code</h2>
        <div class="grid gap-2 sm:grid-cols-3 lg:grid-cols-1" role="radiogroup" aria-label="Toggle">
          {#each VARIANTS as v (v.id)}
            <button
              type="button"
              role="radio"
              aria-checked={variant === v.id}
              class={[
                'flex flex-col gap-1 rounded-lg border p-3 text-left',
                variant === v.id ? 'border-primary bg-primary/5' : 'hover:bg-accent',
              ]}
              onclick={() => (variant = v.id)}
            >
              <span class="text-sm font-medium">{v.name}</span>
              <span class="text-muted-foreground text-xs">{v.note}</span>
            </button>
          {/each}
        </div>
      </section>
      <section class="flex flex-col gap-2">
        <h2 class="text-sm font-semibold">2 · A diagram wider than the card</h2>
        <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-1" role="radiogroup" aria-label="Wide">
          {#each WIDE as w (w.id)}
            <button
              type="button"
              role="radio"
              aria-checked={wide === w.id}
              class={[
                'flex flex-col gap-1 rounded-lg border p-3 text-left',
                wide === w.id ? 'border-primary bg-primary/5' : 'hover:bg-accent',
              ]}
              onclick={() => (wide = w.id)}
            >
              <span class="text-sm font-medium">{w.name}</span>
              <span class="text-muted-foreground text-xs">{w.note}</span>
            </button>
          {/each}
        </div>
      </section>
      <section class="flex flex-col gap-2">
        <h2 class="text-sm font-semibold">Diagram</h2>
        <div class="flex flex-wrap gap-1">
          {#each SAMPLES as s, i (s.title)}
            <Button
              size="sm"
              variant={sample === i ? 'secondary' : 'outline'}
              class="h-7"
              onclick={() => (sample = i)}>{s.label}</Button
            >
          {/each}
        </div>
      </section>
      <p class="text-muted-foreground text-xs">
        Real Mermaid 12, drawn offline from the app’s own files, in the app’s colours (light and
        dark), only once a diagram scrolls into view. Its place is kept while it draws, so the text
        below doesn’t jump. “Hostile” is a diagram a list member could write to break out (HTML,
        scripts, links, CSS on the app, a config that turns safety off): it draws as plain shapes.
        Edit the code to see it redraw. In the real editor, Markdown (CLI, other apps) keeps the
        plain <code>```mermaid</code> block.
      </p>
    </aside>
  </div>
</div>

{#if full}
  <div
    class={['bg-background text-foreground fixed inset-0 z-50 flex flex-col', dark && 'dark']}
    role="dialog"
    aria-label="Diagram"
  >
    <div class="flex items-center gap-1 border-b px-2 py-1.5">
      <Button size="icon" variant="ghost" aria-label="Close" onclick={() => (full = null)}
        ><X /></Button
      >
      <span class="text-sm font-medium">{SAMPLES[sample]!.title}</span>
      <div class="ml-auto flex items-center gap-1">
        <Button
          size="icon"
          variant="ghost"
          aria-label="Smaller"
          onclick={() => (zoom = Math.max(0.25, zoom / 1.25))}><Minus /></Button
        >
        <span class="w-12 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Bigger"
          onclick={() => (zoom = Math.min(4, zoom * 1.25))}><Plus /></Button
        >
      </div>
    </div>
    <div class="flex-1 overflow-auto p-4">
      <div class="full-diagram mx-auto" style:width="{full.width * zoom}px">
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitised in diagram-render.ts -->
        {@html full.svg}
      </div>
    </div>
  </div>
{/if}

<style>
  :global(:root) {
    --stage-h: 56dvh;
  }
  @media (min-width: 1024px) {
    :global(:root) {
      --stage-h: 85dvh;
    }
  }
  .full-diagram :global(svg) {
    max-width: none !important;
    width: 100%;
    height: auto;
  }
</style>
