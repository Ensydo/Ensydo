<script lang="ts">
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Separator } from '#lib/components/ui/separator/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import { cn, menuRow } from '#lib/utils.js';
  import { Inbox, Calendar, Tag, Settings, Check, Plus } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import { GROW_SHADOW_KEY, growShadowMode, type GrowShadow } from '#lib/motion/grow-shadow.js';

  /**
   * The style kit (docs/style.md, routes/kit.css): every token and recipe the app styles with,
   * light and dark side by side (the dark half is a `.dark` box, so its tokens switch inside it).
   * Look here before making something new; add what's missing to the kit, then here.
   */

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    // The page light, so the left half is light whatever the theme (the right half is a .dark box)
    const html = document.documentElement;
    const dark = html.classList.contains('dark');
    html.classList.remove('dark');
    return () => html.classList.toggle('dark', dark);
  });

  const texts = [
    ['text-tiny', '10', 'badges, kbd hints'],
    ['text-initials', '8', 'the letters in a row’s smallest avatar'],
    ['text-micro', '11', 'counts, labels in grids'],
    ['text-xs', '12', 'section labels, segmented controls'],
    ['text-meta', '13', 'menu rows (mouse), details beside a title'],
    ['text-sm', '14', 'body in dialogs and panels, buttons'],
    ['text-row', '15', 'phone sheet rows, touch menus'],
    ['text-base', '16', 'titles'],
    ['text-lg', '18', 'headings'],
    ['text-section', '19', 'section headings in a list'],
  ] as const;
  const colours = [
    ['bg-background', 'background'],
    ['bg-card', 'card'],
    ['bg-popover', 'popover'],
    ['bg-muted', 'muted'],
    ['bg-accent', 'accent'],
    ['bg-fill-quiet', 'fill-quiet'],
    ['bg-selection', 'selection'],
    ['bg-highlight', 'highlight'],
    ['bg-destructive-soft', 'destructive-soft'],
    ['bg-scrim', 'scrim'],
    ['bg-(--open-card)', 'open-card · an open task, frosted at --open-card-tint'],
    ['bg-(--recede-shade)', 'recede-shade · the page round an open task'],
    ['bg-primary', 'primary · actions'],
    ['bg-primary-hover', 'primary-hover'],
    ['bg-state', 'state · checked, picked, counts'],
    ['brand-mark', 'brand-mark · the gradient'],
    ['bg-border', 'border'],
    ['bg-sidebar', 'sidebar'],
  ] as const;
  const inks = [
    ['text-foreground', 'foreground'],
    ['text-muted-foreground', 'muted-foreground'],
    ['text-subtle-foreground', 'subtle-foreground'],
    ['text-other-month', 'other-month'],
    ['text-success', 'success'],
    ['text-warning', 'warning'],
    ['text-info', 'info'],
    ['text-destructive', 'destructive'],
    ['text-today', 'today'],
    ['text-inbox', 'inbox'],
    ['text-view-today', 'view-today'],
    ['text-view-upcoming', 'view-upcoming'],
    ['text-view-anytime', 'view-anytime'],
    ['text-view-someday', 'view-someday'],
    ['text-view-assigned', 'view-assigned'],
    ['text-view-start', 'view-start'],
    ['text-view-notes', 'view-notes'],
    ['text-habit-neutral', 'habit-neutral · a routine without a colour'],
  ] as const;
  const corners = [
    ['rounded-xs', 'xs · tiny marks'],
    ['rounded-sm', 'sm · small marks (not checkboxes)'],
    ['rounded-md', 'md · buttons, menu items'],
    ['rounded-pill', 'pill · chips, badges'],
    ['rounded-check', 'check · checkboxes and check-like squares'],
    ['rounded-tick', 'tick · a task’s checkbox, 32 % of its size'],
    ['rounded-control', 'control · fields, popovers, segmented'],
    ['rounded-surface', 'surface · dialogs, cards, menus'],
    ['rounded-sheet', 'sheet · sheets, toasts, Undo'],
    ['rounded-full', 'full · circles'],
    ['rounded-inherit', 'inherit · the box it covers'],
  ] as const;

  const measures = [
    ['max-h-menu, max-h-menu-full', '60vh, the screen less a rem · menus that scroll'],
    ['max-h-popover', '70vh · panels'],
    ['max-h-dialog, -dialog-tall, -dialog-full', '85, 90, 92dvh · dialogs and sheets'],
    ['h-dialog-steps', '35rem, at most 92dvh · a dialog of steps'],
    ['border-mark, ring-mark', '1.5 px · a line that marks something'],
    ['size-tick', '19 px · a row’s checkbox on phones'],
    ['min-h-check-line', '36 px · a checklist’s line on phones, at least'],
    ['--heading-room', '32 px · above every heading of Today but the first'],
    ['h-bar-thin', '3 px · thin bars'],
    ['leading-event, leading-event-phone, h-event-phone', '18, 15, 15 px · a calendar’s bars'],
    ['stroke-bold', '2.5 · the icon in a filled button'],
  ] as const;
  /** Paddings measured at run time (shown with --nav-room and the insets of this window) */
  const edges = [
    ['pt-safe-top', 'the notch'],
    ['pb-safe-bottom', 'the home bar'],
    ['pb-safe-5', 'the home bar + 5 steps'],
    ['pb-safe-or-4', 'the home bar, at least 4 steps'],
    ['pb-nav-room', 'a scroller’s end over the bottom bar'],
    ['ps-view-start', 'a view’s gutter + 1rem'],
    ['ps-view-rows-start', 'its rows, 0.5rem past the gutter'],
  ] as const;
  const layers = [
    ['--z-raised', '10', 'sticky headers, a dragged row'],
    ['--z-chrome', '20', 'header pill, bottom bar, fades'],
    ['--z-float', '30', 'task card, selection bar'],
    ['--z-dock', '40', 'Undo, activity card'],
    ['--z-overlay', '50', 'dialogs, sheets, menus, popovers'],
    ['--z-toast', '60', 'crash toast, sign in again, tips'],
    ['--z-editor', '100001', 'drawing and image editors'],
    ['--z-tip', '100002', 'tooltips, over everything'],
  ] as const;
  const motion = [
    ['--motion-fade', 'colour, opacity, small things leaving'],
    ['--motion-pop', 'menus, popovers, dialogs in'],
    ['--motion-move', 'rows, folds, chevrons'],
    ['--motion-sheet', 'bottom sheets, drill-ins'],
    ['--motion-morph', 'a card into its row'],
    ['--motion-panel', 'the sidebar'],
  ] as const;

  // The shadow while a task card grows out of its row (lib/motion/grow-shadow.ts), to compare
  let grow = $state<GrowShadow>('drop');
  onMount(() => (grow = growShadowMode()));
  function pickGrow(m: GrowShadow) {
    grow = m;
    try {
      localStorage.setItem(GROW_SHADOW_KEY, m);
    } catch {
      // Storage blocked: this page only
    }
  }
  const GROW = [
    ['drop', 'Exact stand-in', 'the same shadow while it grows, drawn as drop-shadows'],
    ['none', 'None, then fade', 'no shadow while it grows; the real one fades in'],
  ] as const;

  let view = $state('list');
  let viewLg = $state('week');
  let picked = $state(1);
  let on = $state(true);
  let moved = $state(false);
</script>

{#snippet heading(text: string)}
  <h2 class="section-label mt-8 mb-3">{text}</h2>
{/snippet}

{#snippet kit()}
  {@render heading('Text')}
  <div class="space-y-1.5">
    {#each texts as [cls, px, what] (cls)}
      <div class="flex items-baseline gap-3">
        <code class="text-subtle-foreground text-micro w-20 shrink-0">{cls}</code>
        <span class={cls}>Plan the week · {px} px</span>
        <span class="text-muted-foreground text-xs">{what}</span>
      </div>
    {/each}
    <p class="section-label pt-2">section-label</p>
  </div>

  {@render heading('Colours')}
  <div class="grid grid-cols-3 gap-2 sm:grid-cols-4">
    {#each colours as [cls, name] (cls)}
      <div class="flex flex-col gap-1">
        <div class={cn('ring-outline h-10 rounded-control ring-1', cls)}></div>
        <span class="text-micro text-muted-foreground">{name}</span>
      </div>
    {/each}
  </div>
  <div class="mt-3 flex flex-wrap gap-x-4 gap-y-1">
    {#each inks as [cls, name] (cls)}
      <span class={cn('text-sm font-medium', cls)}>{name}</span>
    {/each}
  </div>
  <div class="mt-3 flex flex-wrap gap-2">
    <span class="bg-success/10 text-success rounded-pill px-2 py-0.5 text-xs">Saved</span>
    <span class="bg-warning/10 text-warning rounded-pill px-2 py-0.5 text-xs">Not backed up</span>
    <span class="bg-info/10 text-info rounded-pill px-2 py-0.5 text-xs">Today</span>
    <span class="bg-destructive-soft text-destructive rounded-pill px-2 py-0.5 text-xs"
      >Overdue</span
    >
    <span class="text-sm"
      >A <mark class="bg-highlight text-foreground rounded-xs">search</mark> hit</span
    >
  </div>

  {@render heading('Corners')}
  <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
    {#each corners as [cls, what] (cls)}
      <div class="flex flex-col gap-1">
        <div class={cn('bg-fill-quiet ring-outline h-12 ring-1', cls)}></div>
        <span class="text-micro text-muted-foreground">{what}</span>
      </div>
    {/each}
  </div>

  {@render heading('Measures')}
  <div class="flex flex-col gap-1">
    {#each measures as [cls, what] (cls)}
      <p class="text-sm"><code class="text-xs">{cls}</code> · {what}</p>
    {/each}
  </div>

  {@render heading('Edges of the screen and page')}
  <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
    {#each edges as [cls, what] (cls)}
      <div class="flex flex-col gap-1">
        <div class={cn('bg-highlight ring-outline ring-1', cls)}>
          <div class="bg-card h-4"></div>
        </div>
        <span class="text-micro text-muted-foreground">{cls} · {what}</span>
      </div>
    {/each}
  </div>

  {@render heading('Shadows and surfaces')}
  <div class="grid grid-cols-2 gap-4">
    <div class="bg-card ring-outline rounded-surface p-3 ring-1">
      <p class="text-sm font-medium">Card in the page</p>
      <p class="text-muted-foreground text-xs">bg-card ring-1 ring-outline</p>
    </div>
    <div class="surface-float p-3">
      <p class="text-sm font-medium">surface-float</p>
      <p class="text-muted-foreground text-xs">menus, popovers, cards over the page</p>
    </div>
    <div class="bg-background rounded-control p-3 shadow-sm">
      <p class="text-sm font-medium">shadow-sm</p>
      <p class="text-muted-foreground text-xs">raised: a thumb, a chip</p>
    </div>
    <div class="bg-background rounded-sheet p-3 shadow-lg">
      <p class="text-sm font-medium">shadow-lg</p>
      <p class="text-muted-foreground text-xs">float: everything over the page</p>
    </div>
  </div>
  <div class="mt-4 flex items-center gap-3 text-sm">
    <span>Rows</span>
    <Separator orientation="vertical" class="h-4" />
    <span>Separator</span>
  </div>
  <Separator class="my-3" />

  {@render heading('Segmented controls')}
  <div class="space-y-3">
    <div class="segmented grid grid-cols-3" role="radiogroup" aria-label="View">
      {#each ['list', 'board', 'calendar'] as v (v)}
        <button
          type="button"
          role="radio"
          aria-checked={view === v}
          class="segment"
          onclick={() => (view = v)}>{v}</button
        >
      {/each}
    </div>
    <div class="segmented segmented-lg grid grid-cols-3" role="radiogroup" aria-label="Range">
      {#each ['day', 'week', 'month'] as v (v)}
        <button
          type="button"
          role="radio"
          aria-checked={viewLg === v}
          class="segment"
          onclick={() => (viewLg = v)}>{v}</button
        >
      {/each}
    </div>
    <p class="text-muted-foreground text-xs">
      segmented + segment; segmented-lg where it leads a page
    </p>
  </div>

  {@render heading('Control sizes (follow the pointer)')}
  <div class="flex flex-wrap items-end gap-2">
    {#each ['xs', 'sm', 'default', 'lg'] as const as size (size)}
      <Button variant="outline" {size}>{size}</Button>
    {/each}
    {#each ['icon-xs', 'icon-sm', 'icon', 'icon-lg', 'icon-bar'] as const as size (size)}
      <Button variant="outline" {size} aria-label={size}><Settings /></Button>
    {/each}
  </div>
  <p class="text-muted-foreground mt-2 text-xs">
    h-control-xs · -sm · h-control · -lg, size-control-bar: dense with a mouse, finger-sized on
    touch (kit.css "Control sizes")
  </p>

  {@render heading('Rows and states')}
  <div class="surface-float w-64 p-1">
    {#each [Inbox, Calendar, Tag, Settings] as Icon, i (i)}
      <button
        type="button"
        class={cn(menuRow(false), picked === i && 'bg-accent font-medium')}
        onclick={() => (picked = i)}
      >
        <Icon class={i === 0 ? 'text-inbox' : undefined} />
        {['Inbox', 'Upcoming', 'Tags', 'Settings'][i]}
        {#if picked === i}<Check class="ms-auto" />{/if}
      </button>
    {/each}
    <button type="button" class={menuRow(false)} disabled>Disabled row</button>
  </div>
  <div class="mt-3 w-72">
    {#each ['Inbox', 'Upcoming'] as label, i (label)}
      <button type="button" class={menuRow(true)}>
        {#if i === 0}<Inbox class="text-inbox" />{:else}<Calendar />{/if}
        {label}
      </button>
    {/each}
  </div>
  <p class="text-muted-foreground mt-2 text-xs">
    menuRow(false) with a mouse · menuRow(true) on phones · hover, active, selected, disabled, Tab
    for focus-ring
  </p>
  <div class="mt-3 flex items-center gap-3">
    <span tabindex="0" role="button" class="focus-ring rounded-md px-2 py-1 text-sm"
      >focus-ring</span
    >
    <Switch bind:checked={on} />
    <Checkbox checked />
  </div>

  {@render heading('Buttons')}
  <div class="flex flex-wrap items-center gap-2">
    <Button>Default</Button>
    <Button variant="secondary">Secondary</Button>
    <Button variant="outline">Outline</Button>
    <Button variant="ghost">Ghost</Button>
    <Button variant="destructive">Delete</Button>
    <Button size="sm">Small</Button>
    <Button size="icon" variant="ghost" aria-label="Add"><Plus /></Button>
    <Button size="icon-sm" variant="ghost" aria-label="Add"><Plus /></Button>
    <Button size="icon-xs" variant="ghost" aria-label="Add"><Plus /></Button>
    <Button disabled>Disabled</Button>
  </div>

  {@render heading('Layers')}
  <div class="space-y-1">
    {#each layers as [name, z, what] (name)}
      <div class="flex gap-3 text-xs">
        <code class="w-28 shrink-0">z-({name})</code>
        <span class="text-subtle-foreground w-12 shrink-0">{z}</span>
        <span class="text-muted-foreground">{what}</span>
      </div>
    {/each}
  </div>

  {@render heading('Motion')}
  <button
    type="button"
    class="text-muted-foreground mb-2 text-xs underline"
    onclick={() => (moved = !moved)}>Play</button
  >
  <div class="space-y-1.5">
    {#each motion as [name, what] (name)}
      <div class="flex items-center gap-3 text-xs">
        <code class="w-28 shrink-0">{name}</code>
        <div class="bg-fill-quiet relative h-3 w-32 shrink-0 rounded-full">
          <div
            class="bg-primary absolute top-0 left-0 size-3 rounded-full transition-transform ease-out"
            style:transition-duration="var({name})"
            style:transform={moved ? 'translateX(116px)' : 'none'}
          ></div>
        </div>
        <span class="text-muted-foreground">{what}</span>
      </div>
    {/each}
  </div>
{/snippet}

<div class="bg-background text-foreground min-h-dvh">
  <header class="mx-auto max-w-6xl px-4 pt-6 sm:px-6">
    <h1 class="text-lg font-semibold">Style kit</h1>
    <p class="text-muted-foreground max-w-prose text-sm">
      Every token and recipe the app styles with (docs/style.md, routes/kit.css), light and dark.
      Components use these names; the lint rule refuses hand-picked values.
    </p>
  </header>
  <section class="mx-auto max-w-6xl px-4 pt-6 sm:px-6" data-testid="grow-shadow">
    <h2 class="section-label mb-2">Shadow while a task opens</h2>
    <div class="segmented grid max-w-sm grid-cols-2" role="radiogroup" aria-label="Grow shadow">
      {#each GROW as [m, label] (m)}
        <button
          type="button"
          role="radio"
          aria-checked={grow === m}
          class="segment"
          onclick={() => pickGrow(m)}>{label}</button
        >
      {/each}
    </div>
    <p class="text-muted-foreground mt-2 text-sm">
      {GROW.find((g) => g[0] === grow)?.[2]}. Saved on this device; open a task in
      <a class="underline" href={resolve('/[...path]', { path: '' })}>the app</a> to see it (slow it down
      in your browser's dev tools, Animations, to compare frames).
    </p>
  </section>
  <div class="mx-auto grid max-w-6xl gap-4 px-4 pb-16 sm:px-6 lg:grid-cols-2">
    <section class="bg-background text-foreground min-w-0 py-2">
      {@render kit()}
    </section>
    <section
      class="dark bg-background text-foreground rounded-surface min-w-0 px-4 py-2 sm:px-6"
      style="color-scheme: dark"
    >
      {@render kit()}
    </section>
  </div>
</div>
