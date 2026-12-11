<script lang="ts">
  import { onMount } from 'svelte';
  import { chooseTheme } from '#lib/theme-choice.svelte.js';
  import { sidebarLimits } from '#lib/sidebar-width.js';
  import {
    ACCENTS,
    FLAG,
    LAYOUTS,
    LINE_RUNS,
    DARK_EDGES,
    SIDEBAR_EDGES,
    SIDEBAR_SURFACES,
    hexToOklch,
    applyLayout,
    LOOKS,
    SHADOWS,
    applyShadow,
    PAGE_PRESETS,
    changed,
    copyBlock,
    defaults,
    get,
    load,
    overrideCss,
    pageColour,
    save,
    set,
  } from './islands-tune.js';
  import type { DarkEdge, LineRun, Oklch, SidebarEdge } from './islands-tune.js';
  import './layout-tune.css';

  /**
   * The islands tuner (fqSwRzrC, /dev/islands-tune): a small panel over the real app that tunes
   * the islands' material live. Mounted on its own (outside the app's tree) by the root layout
   * while localStorage `ensydo:islands-tune` is on; values stay in localStorage too.
   */

  let tune = $state(load());
  let open = $state(true);
  let dark = $state(document.documentElement.classList.contains('dark'));
  let copied = $state('');
  let showCss = $state(false);
  const theme = $derived(dark ? 'dark' : 'light');
  const css = $derived(copyBlock(tune));

  onMount(() => {
    const root = document.documentElement;
    const style = document.createElement('style');
    style.dataset.tuneIslands = '';
    document.head.append(style);
    root.toggleAttribute('data-tune-islands', true);
    const watch = new MutationObserver(() => (dark = root.classList.contains('dark')));
    watch.observe(root, { attributes: true, attributeFilter: ['class'] });
    const stop = $effect.root(() => {
      $effect(() => {
        style.textContent = overrideCss(tune);
        if (tune.layout === 'islands') delete root.dataset.tuneLayout;
        else root.dataset.tuneLayout = tune.layout;
        root.dataset.tuneSideLine = tune.sideLine;
        root.dataset.tuneDarkEdge = tune.darkEdge;
        save($state.snapshot(tune));
      });
      $effect(() => {
        // (lib/islands.ts lays the list out again on a resize: it reads the tuned gaps then)
        void [tune.listGap, tune.listRoomy];
        requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
      });
      $effect(() => {
        // (The edge's drag and the arrow keys stop here; a width saved narrower shows at it)
        sidebarLimits.min = tune.sidebarMin;
      });
    });
    return () => {
      stop();
      watch.disconnect();
      style.remove();
      root.removeAttribute('data-tune-islands');
      sidebarLimits.min = defaults().sidebarMin;
      delete root.dataset.tuneSideLine;
      delete root.dataset.tuneDarkEdge;
      delete root.dataset.tuneLayout;
    };
  });

  const value = (path: string) => get(tune, path) as number;
  const fallback = (path: string) => get(defaults(), path);
  const isChanged = (path: string) =>
    JSON.stringify(get(tune, path)) !== JSON.stringify(fallback(path));
  const reset = (path: string) => set(tune, path, structuredClone(fallback(path)));
  let look = $state('');
  let shadowPick = $state<number | null>(null);
  function pickLook(l: (typeof LOOKS)[number]) {
    if (changed(tune).length && !look && !confirm(`Replace your values with ${l.name}?`)) return;
    // (A look is colours and shadows: the layout stays)
    const { layout } = tune;
    tune = l.make();
    tune.layout = layout;
    look = l.name;
  }
  /** The sidebar at the tuned narrowest, to see it (until its edge is dragged or the page reloads) */
  function tryMin() {
    const wrap = document.querySelector<HTMLElement>("[data-slot='sidebar-wrapper']");
    wrap?.style.setProperty('--sidebar-width', `${tune.sidebarMin}px`);
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }
  let surfacePick = $state('');
  const resetAll = () => {
    if (confirm('Reset every value to what ships?')) tune = defaults();
  };

  async function copy() {
    try {
      await navigator.clipboard.writeText(css);
      copied = 'Copied';
    } catch {
      copied = 'Copy failed: select the text below';
      showCss = true;
    }
    setTimeout(() => (copied = ''), 2500);
  }

  function off() {
    localStorage.removeItem(FLAG);
    location.reload();
  }

  const addShadow = () =>
    tune[theme].shadows.push({ x: 0, y: 4, blur: 12, spread: 0, color: '#000000', alpha: 0.1 });
  const removeShadow = (i: number) => tune[theme].shadows.splice(i, 1);

  /** An oklch colour as #rrggbb for the colour input (the browser converts it) */
  function hexOf(p: Oklch | null): string {
    const probe = p && document.createElement('canvas').getContext('2d');
    if (!p || !probe) return '#000000';
    probe.fillStyle = pageColour(p);
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    return `#${[r, g, b].map((v) => (v ?? 0).toString(16).padStart(2, '0')).join('')}`;
  }

  /** Keep the app's own document listeners (shortcuts, outside clicks, drags) out of the panel */
  const keep = (e: Event) => e.stopPropagation();
</script>

{#snippet slider(path: string, label: string, min: number, max: number, step: number, unit = '')}
  <label class="row">
    <span class="name">{label}</span>
    <input
      type="range"
      {min}
      {max}
      {step}
      value={value(path)}
      oninput={(e) => set(tune, path, Number(e.currentTarget.value))}
    />
    <input
      type="number"
      class="num"
      {step}
      value={value(path)}
      oninput={(e) => {
        const n = e.currentTarget.valueAsNumber;
        if (!Number.isNaN(n)) set(tune, path, n);
      }}
    />
    <span class="unit">{unit}</span>
    <button
      type="button"
      class="reset"
      title="Reset"
      aria-label="Reset {label}"
      disabled={!isChanged(path)}
      onclick={() => reset(path)}>↺</button
    >
  </label>
{/snippet}

{#snippet colour(path: string, label: string)}
  <label class="row">
    <span class="name">{label}</span>
    <input
      type="color"
      value={get(tune, path) as string}
      oninput={(e) => set(tune, path, e.currentTarget.value)}
    />
    <span class="grow"></span>
    <button
      type="button"
      class="reset"
      title="Reset"
      aria-label="Reset {label}"
      disabled={!isChanged(path)}
      onclick={() => reset(path)}>↺</button
    >
  </label>
{/snippet}

{#snippet ownColour(path: string, label: string, start: number)}
  {@const c = get(tune, path) as Oklch | null}
  <label class="row">
    <span class="name">{label}</span>
    <input
      type="checkbox"
      checked={!!c}
      onchange={(e) => set(tune, path, e.currentTarget.checked ? { l: start, c: 0, h: 286 } : null)}
    />
    <span class="hint grow">{c ? pageColour(c) : 'as it ships'}</span>
  </label>
  {#if c}
    {@render slider(`${path}.l`, 'Lightness', 0, 1, 0.005)}
    {@render slider(`${path}.c`, 'Chroma', 0, 0.2, 0.001)}
    {@render slider(`${path}.h`, 'Hue', 0, 360, 1, '°')}
  {/if}
{/snippet}

{#snippet shadowRows(base: string, inset: 'top' | 'ring' | null)}
  {#if inset !== 'ring'}{@render slider(`${base}.y`, 'Y', -10, 60, 1, 'px')}{/if}
  {#if inset === null}
    {@render slider(`${base}.x`, 'X', -30, 30, 1, 'px')}
    {@render slider(`${base}.blur`, 'Blur', 0, 120, 1, 'px')}
    {@render slider(`${base}.spread`, 'Spread', -40, 40, 1, 'px')}
  {:else if inset === 'ring'}
    {@render slider(`${base}.spread`, 'Width', 0, 4, 0.5, 'px')}
  {/if}
  {@render colour(`${base}.color`, 'Colour')}
  {@render slider(`${base}.alpha`, 'Alpha', 0, 1, 0.01)}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="tuner"
  class:open
  data-tuner-dark={dark}
  onpointerdown={keep}
  onkeydown={keep}
  onkeyup={keep}
  onclick={keep}
  onwheel={keep}
  ontouchstart={keep}
>
  {#if !open}
    <button
      type="button"
      class="tab"
      onclick={() => (open = true)}
      aria-label="Open the islands tuner">Tune</button
    >
  {:else}
    <header>
      <strong>Islands tuner</strong>
      <span class="grow"></span>
      <button type="button" onclick={() => (open = false)} title="Hide the panel">Hide</button>
    </header>
    <div class="themes" role="group" aria-label="Theme">
      <button type="button" aria-pressed={!dark} onclick={() => chooseTheme('light')}>Light</button>
      <button type="button" aria-pressed={dark} onclick={() => chooseTheme('dark')}>Dark</button>
    </div>
    <p class="hint">Editing {theme} mode values. Switch the theme to edit the other.</p>

    <div class="scroll">
      <details>
        <summary>Layout (desktop)</summary>
        <div class="presets" role="group" aria-label="Layout">
          {#each LAYOUTS as l (l.id)}
            <button
              type="button"
              aria-pressed={tune.layout === l.id}
              title={l.note}
              data-testid="tune-layout-{l.id}"
              onclick={() => applyLayout(tune, l.id)}>{l.name}</button
            >
          {/each}
        </div>
        <p class="hint">{LAYOUTS.find((l) => l.id === tune.layout)?.note}</p>
        {#if tune.layout !== 'islands'}
          {#if tune.layout === 'air'}
            <label class="row">
              <span class="name">Sidebar line</span>
              <select
                value={tune.sideLine}
                data-testid="tune-side-line"
                onchange={(e) => (tune.sideLine = e.currentTarget.value as LineRun)}
              >
                {#each LINE_RUNS as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
              </select>
            </label>
          {/if}
          {#if tune.layout === 'sheets'}
            <label class="row">
              <span class="name">Sheet edges (dark)</span>
              <select
                value={tune.darkEdge}
                data-testid="tune-dark-edge"
                onchange={(e) => (tune.darkEdge = e.currentTarget.value as DarkEdge)}
              >
                {#each DARK_EDGES as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
              </select>
            </label>
          {/if}
        {/if}
      </details>

      <details>
        <summary>Look (both themes)</summary>
        <p class="hint">A whole look to start from; then tune anything below.</p>
        <div class="presets" role="group" aria-label="Looks">
          {#each LOOKS as l (l.name)}
            <button
              type="button"
              aria-pressed={look === l.name}
              title={l.note}
              data-testid="tune-look"
              onclick={() => pickLook(l)}>{l.name}</button
            >
          {/each}
        </div>
        {#if look}<p class="hint">{LOOKS.find((l) => l.name === look)?.note}</p>{/if}
      </details>

      <details>
        <summary>Shadow presets (both themes)</summary>
        <p class="hint">From Graphite's faint lift (1) to the shipped shadow (8).</p>
        <div class="presets" role="group" aria-label="Shadow presets">
          {#each SHADOWS as sp, i (sp.name)}
            <button
              type="button"
              aria-pressed={shadowPick === i}
              title={sp.note}
              data-testid="tune-shadow"
              onclick={() => {
                applyShadow(tune, i);
                shadowPick = i;
              }}>{sp.name}</button
            >
          {/each}
        </div>
        {#if shadowPick !== null}<p class="hint">{SHADOWS[shadowPick]?.note}</p>{/if}
      </details>

      <details open>
        <summary>Accent ({theme})</summary>
        <p class="hint">
          --primary: default buttons, checked boxes and switches, links and arrows, the badge on
          Updates (the phone's + and New task keep the brand gradient). "Yours" is the one picked in
          Settings.
        </p>
        <div class="presets" role="group" aria-label="Accent">
          {#each ACCENTS[theme] as a (a.name)}
            <button
              type="button"
              aria-pressed={JSON.stringify(tune[theme].accent) === JSON.stringify(a.accent)}
              data-testid="tune-accent"
              onclick={() => (tune[theme].accent = a.accent && { ...a.accent })}
              >{#if a.accent}<span class="swatch" style:background={pageColour(a.accent)}
                ></span>{/if}{a.name}</button
            >
          {/each}
        </div>
        {#if tune[theme].accent}
          {@render slider(`${theme}.accent.l`, 'Lightness', 0, 1, 0.005)}
          {@render slider(`${theme}.accent.c`, 'Chroma', 0, 0.37, 0.002)}
          {@render slider(`${theme}.accent.h`, 'Hue', 0, 360, 1, '°')}
          <label class="row">
            <span class="name">Hex</span>
            <input
              type="color"
              value={hexOf(tune[theme].accent)}
              oninput={(e) => (tune[theme].accent = hexToOklch(e.currentTarget.value))}
            />
            <span class="grow"></span>
          </label>
        {/if}
        <label class="row">
          <span class="name">Focus ring</span>
          <input
            type="checkbox"
            checked={tune.ringFollows}
            onchange={(e) => (tune.ringFollows = e.currentTarget.checked)}
          />
          <span class="hint grow">follows the accent (--ring); off: its grey</span>
        </label>
        {@render slider(`${theme}.accentTint`, 'Hover tint', 0, 40, 1, '%')}
        <p class="hint">
          The accent mixed into the hover/highlight grey (--accent: menu items, pressed buttons).
        </p>
        <div class="sample" aria-hidden="true">
          <span class="s-btn">Button</span>
          <span class="s-box"></span>
          <span class="s-switch"><span></span></span>
          <span class="s-plus">+</span>
          <span class="s-hover">Hover</span>
        </div>
      </details>

      <details open>
        <summary>Text and floating cards</summary>
        <label class="row">
          <span class="name">Text</span>
          <select
            value={tune.ink}
            onchange={(e) => (tune.ink = e.currentTarget.value as 'shipped' | 'navy')}
          >
            <option value="shipped">Near-black (as it ships)</option>
            <option value="navy">Navy ink, crisp white in dark</option>
          </select>
        </label>
        <label class="row">
          <span class="name">Floating cards</span>
          <input
            type="checkbox"
            checked={tune.floatFollows}
            onchange={(e) => (tune.floatFollows = e.currentTarget.checked)}
          />
          <span class="hint grow">Menus, popovers and floating cards take the islands' shadow</span>
        </label>
      </details>

      <details open>
        <summary>Sidebar colours ({theme})</summary>
        <p class="hint">
          Surface for both themes at once. Floating with a shadow, the page's own colour reads
          calmest; a different colour matters most when the sidebar is flush (Edge: None).
        </p>
        <div class="presets" role="group" aria-label="Sidebar surfaces">
          {#each SIDEBAR_SURFACES as s (s.name)}
            <button
              type="button"
              aria-pressed={surfacePick === s.name}
              data-testid="tune-sb-preset"
              onclick={() => {
                tune.light.sb.surface = s.light && { ...s.light };
                tune.dark.sb.surface = s.dark && { ...s.dark };
                surfacePick = s.name;
              }}>{s.name}</button
            >
          {/each}
        </div>
        <label class="row">
          <span class="name">Surface</span>
          <select
            value={tune[theme].sb.surface ? 'own' : 'island'}
            data-testid="tune-sb-surface"
            onchange={(e) =>
              (tune[theme].sb.surface = e.currentTarget.value === 'own' ? { l: 0, c: 0 } : null)}
          >
            <option value="island">The islands' grey (as it ships)</option>
            <option value="own">Its own: a step from the page</option>
          </select>
        </label>
        {#if tune[theme].sb.surface}
          {@render slider(`${theme}.sb.surface.l`, 'Lightness ±', -0.15, 0.15, 0.001)}
          {@render slider(`${theme}.sb.surface.c`, 'Colour +', -0.02, 0.06, 0.001)}
          <p class="hint">0 / 0 is the page's own colour (at the islands' opacity, Grey below).</p>
        {/if}
        {@render ownColour(`${theme}.sb.text`, 'Text', theme === 'dark' ? 0.92 : 0.145)}
        {@render ownColour(`${theme}.sb.muted`, 'Muted text', theme === 'dark' ? 0.7 : 0.556)}
        <fieldset>
          <legend>Selected and hovered row (--sidebar-accent)</legend>
          {@render slider(`${theme}.sb.selected.l`, 'Lightness ±', -0.2, 0.2, 0.001)}
          {@render slider(`${theme}.sb.selected.c`, 'Colour +', -0.02, 0.06, 0.001)}
          {@render slider(`${theme}.sb.selectedTint`, 'Accent in it', 0, 60, 1, '%')}
        </fieldset>
        <label class="row">
          <span class="name">Hover apart</span>
          <input
            type="checkbox"
            checked={!!tune[theme].sb.hover}
            data-testid="tune-sb-hover"
            onchange={(e) =>
              (tune[theme].sb.hover = e.currentTarget.checked
                ? { l: tune[theme].sb.selected.l / 2, c: tune[theme].sb.selected.c / 2 }
                : null)}
          />
          <span class="hint grow"
            >a row under the pointer: its own fill (ships at half the selected step); off: the
            selected one's</span
          >
        </label>
        {#if tune[theme].sb.hover}
          {@render slider(`${theme}.sb.hover.l`, 'Hover lightness ±', -0.2, 0.2, 0.001)}
          {@render slider(`${theme}.sb.hover.c`, 'Hover colour +', -0.02, 0.06, 0.001)}
        {/if}
        <label class="row">
          <span class="name">Edge</span>
          <select
            value={tune.sidebarEdge}
            data-testid="tune-sb-edge"
            onchange={(e) => (tune.sidebarEdge = e.currentTarget.value as SidebarEdge)}
          >
            {#each SIDEBAR_EDGES as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
          </select>
        </label>
        {#if tune.sidebarEdge === 'outline' || tune.sidebarEdge === 'both'}
          {@render slider(`${theme}.sb.line`, 'Outline', 0, 30, 0.5, '%')}
        {/if}
      </details>

      <details open>
        <summary>Sidebar spacing (desktop, both)</summary>
        {@render slider('sidebarSpace.x', 'Padding x', 0, 32, 1, 'px')}
        {@render slider('sidebarSpace.top', 'Padding top', 0, 40, 1, 'px')}
        {@render slider('sidebarSpace.bottom', 'Padding bottom', 0, 40, 1, 'px')}
        {@render slider('sidebarSpace.groupY', 'Group y', 0, 24, 1, 'px')}
        {@render slider('sidebarSpace.blockGap', 'Between blocks', 0, 40, 1, 'px')}
        {@render slider('sidebarSpace.rowH', 'Row height', 24, 48, 1, 'px')}
        {@render slider('sidebarSpace.rowX', 'Row padding x', 0, 24, 1, 'px')}
        {@render slider('sidebarSpace.rowGap', 'Between rows', 0, 12, 1, 'px')}
        {@render slider('sidebarSpace.toolH', 'Tool switcher height', 20, 44, 1, 'px')}
        {@render slider('sidebarMin', 'Narrowest', 200, 320, 1, 'px')}
        <div class="presets">
          <button type="button" data-testid="tune-sb-min" onclick={tryMin}>Show at narrowest</button
          >
        </div>
        <p class="hint">
          Narrowest: how far its edge drags (lib/sidebar-width.ts). The head's tools drop their
          icons, then get smaller, before anything is cut.
        </p>
      </details>

      <details>
        <summary>Surfaces ({theme})</summary>
        <label class="row">
          <span class="name">List pane</span>
          <input
            type="checkbox"
            checked={!!tune[theme].pane}
            data-testid="tune-pane"
            onchange={(e) =>
              (tune[theme].pane = e.currentTarget.checked
                ? { l: theme === 'dark' ? 0.03 : -0.015, c: 0 }
                : null)}
          />
          <span class="hint grow">its own background (desktop); off: on the page</span>
        </label>
        {#if tune[theme].pane}
          {@render slider(`${theme}.pane.l`, 'Lightness ±', -0.15, 0.15, 0.001)}
          {@render slider(`${theme}.pane.c`, 'Colour +', -0.02, 0.06, 0.001)}
        {/if}
        {@render slider('listGap', 'Sidebar ↔ list', 0, 96, 1, 'px')}
        {@render slider('listRoomy', '…with room', 0, 160, 1, 'px')}
        <p class="hint">
          Between the sidebar and the list's text (lib/islands.ts GAP, ROOMY_GAP): at least the
          first, up to the second where the window has the room.
        </p>
        <fieldset>
          <legend>Cards (--card)</legend>
          {@render slider(`${theme}.card.l`, 'Lightness ±', -0.15, 0.15, 0.001)}
          {@render slider(`${theme}.card.c`, 'Colour +', -0.02, 0.06, 0.001)}
        </fieldset>
        <fieldset>
          <legend>Menus and popovers (--popover)</legend>
          {@render slider(`${theme}.popover.l`, 'Lightness ±', -0.15, 0.15, 0.001)}
          {@render slider(`${theme}.popover.c`, 'Colour +', -0.02, 0.06, 0.001)}
        </fieldset>
      </details>

      <details open>
        <summary>Base colour ({theme})</summary>
        <p class="hint">
          The page; every background follows it (cards, menus, greys, the islands).
        </p>
        <div class="presets" role="group" aria-label="Base colour presets">
          {#each PAGE_PRESETS[theme] as p (p.name)}
            <button
              type="button"
              aria-pressed={JSON.stringify(tune[theme].page) === JSON.stringify(p.page)}
              onclick={() => (tune[theme].page = { ...p.page })}
              ><span class="swatch" style:background={pageColour(p.page)}></span>{p.name}</button
            >
          {/each}
        </div>
        {@render slider(
          `${theme}.page.l`,
          'Lightness',
          theme === 'dark' ? 0.1 : 0.9,
          theme === 'dark' ? 0.4 : 1,
          0.001,
        )}
        {@render slider(`${theme}.page.c`, 'Colour', 0, 0.04, 0.0005)}
        {@render slider(`${theme}.page.h`, 'Hue', 0, 360, 1, '°')}
      </details>

      <details>
        <summary>Grey ({theme})</summary>
        {@render slider(`${theme}.greyL`, 'Lightness ±', -0.15, 0.15, 0.001)}
        {@render slider(`${theme}.greyC`, 'Colour +', 0, 0.08, 0.001)}
        <label class="row">
          <span class="name">Page hue</span>
          <input
            type="checkbox"
            checked={tune[theme].greyH === null}
            onchange={(e) => (tune[theme].greyH = e.currentTarget.checked ? null : 250)}
          />
          <span class="grow"></span>
        </label>
        {#if tune[theme].greyH !== null}
          {@render slider(`${theme}.greyH`, 'Hue', 0, 360, 1, '°')}
        {/if}
        {@render slider(`${theme}.tint`, 'Opacity', 0, 100, 1, '%')}
      </details>

      <details>
        <summary>Glass ({theme})</summary>
      </details>

      <details>
        <summary>Shadow layers ({theme}: {tune[theme].shadows.length})</summary>
        {#each tune[theme].shadows as _, i (i)}
          <fieldset>
            <legend>
              Layer {i + 1}
              <button type="button" class="link" onclick={() => removeShadow(i)}>Remove</button>
            </legend>
            {@render shadowRows(`${theme}.shadows.${i}`, null)}
          </fieldset>
        {/each}
        <div class="actions">
          <button type="button" onclick={addShadow}>Add a layer</button>
          <button
            type="button"
            disabled={!isChanged(`${theme}.shadows`)}
            onclick={() => reset(`${theme}.shadows`)}>Reset layers</button
          >
        </div>
      </details>

      <details>
        <summary>Rim / borders ({theme})</summary>
        <fieldset>
          <legend>Top highlight (inside)</legend>
          {@render shadowRows(`${theme}.rimTop`, 'top')}
        </fieldset>
        <fieldset>
          <legend>Outline (inside)</legend>
          {@render shadowRows(`${theme}.rimRing`, 'ring')}
        </fieldset>
      </details>

      <details>
        <summary>Shape and spacing (both)</summary>
        {@render slider('radius', 'Corners', 0, 48, 1, 'px')}
        {@render slider('pillRadius', 'Pill corners', 0, 999, 1, 'px')}
        {@render slider('inset', 'From edges', 0, 40, 1, 'px')}
      </details>

      <details>
        <summary>Phone</summary>
        {@render slider('phonePill.edge', 'Pill top edge (light)', 0, 0.4, 0.01)}
        {@render slider('light.sheetScrim', 'Sheet shade (light)', 0, 1, 0.01)}
        {@render slider('dark.sheetScrim', 'Sheet shade (dark)', 0, 1, 0.01)}
      </details>

      <details>
        <summary>Motion</summary>
        {@render slider('duration', 'Header pill', 0, 1000, 10, 'ms')}
      </details>

      {#if showCss}
        <textarea readonly rows="10" value={css} onfocus={(e) => e.currentTarget.select()}
        ></textarea>
      {/if}
    </div>

    <footer>
      <button type="button" class="primary" onclick={copy}>{copied || 'Copy values'}</button>
      <button type="button" onclick={() => (showCss = !showCss)}
        >{showCss ? 'Hide' : 'Show'} CSS</button
      >
      <button type="button" onclick={resetAll}>Reset all</button>
      <button type="button" onclick={off} title="Back to the app as it ships">Turn off</button>
    </footer>
  {/if}
</div>

<style>
  /* The panel keeps its own plain look, so tuning the islands never changes it */
  .tuner {
    --t-bg: #fff;
    --t-fg: #111;
    --t-dim: #666;
    --t-line: #ddd;
    --t-accent: #2563eb;
    position: fixed;
    z-index: 2147483000;
    font:
      13px/1.3 system-ui,
      sans-serif;
    color: var(--t-fg);
  }
  .tuner[data-tuner-dark='true'] {
    --t-bg: #1c1c1e;
    --t-fg: #eee;
    --t-dim: #999;
    --t-line: #3a3a3c;
    --t-accent: #60a5fa;
  }
  .tuner:not(.open) {
    left: 0;
    top: 45%;
  }
  .tab {
    writing-mode: vertical-rl;
    padding: 10px 5px;
    border-radius: 0 8px 8px 0;
    background: var(--t-accent);
    color: #fff;
    opacity: 0.85;
    font-weight: 600;
    box-shadow: 0 2px 8px rgb(0 0 0 / 0.25);
  }
  .tuner.open {
    display: flex;
    flex-direction: column;
    background: var(--t-bg);
    box-shadow:
      0 0 0 1px var(--t-line),
      0 12px 40px rgb(0 0 0 / 0.3);
    /* Phones: a sheet over the lower half */
    left: 0;
    right: 0;
    bottom: 0;
    max-height: 50dvh;
    border-radius: 14px 14px 0 0;
    padding-bottom: env(safe-area-inset-bottom);
  }
  @media (min-width: 640px) {
    .tuner.open {
      left: auto;
      bottom: auto;
      top: 12px;
      right: 12px;
      width: 360px;
      max-height: calc(100dvh - 24px);
      border-radius: 12px;
    }
  }
  header,
  footer,
  .themes {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 8px 10px;
  }
  header {
    border-bottom: 1px solid var(--t-line);
  }
  footer {
    flex-wrap: wrap;
    border-top: 1px solid var(--t-line);
  }
  .themes {
    padding-bottom: 0;
  }
  .presets {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 2px 0 6px;
  }
  .presets button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .swatch {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1px rgb(127 127 127 / 0.5);
  }
  .hint {
    margin: 4px 10px 6px;
    color: var(--t-dim);
    font-size: 12px;
  }
  .scroll {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 10px 8px;
    min-height: 0;
    flex: 1;
  }
  button {
    border: 1px solid var(--t-line);
    border-radius: 6px;
    padding: 4px 8px;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  button[aria-pressed='true'],
  .primary {
    background: var(--t-accent);
    border-color: var(--t-accent);
    color: #fff;
  }
  .link {
    border: 0;
    padding: 0 4px;
    color: var(--t-accent);
    font-weight: normal;
  }
  details {
    border-bottom: 1px solid var(--t-line);
    padding: 6px 0;
  }
  summary {
    font-weight: 600;
    cursor: pointer;
    padding: 2px 0;
  }
  fieldset {
    border: 1px solid var(--t-line);
    border-radius: 8px;
    padding: 2px 8px 6px;
    margin: 6px 0;
  }
  legend {
    font-size: 12px;
    color: var(--t-dim);
    padding: 0 4px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 30px;
  }
  .name {
    width: 92px;
    flex-shrink: 0;
    font-size: 12px;
  }
  .row input[type='range'] {
    flex: 1;
    min-width: 60px;
    accent-color: var(--t-accent);
  }
  .num {
    width: 64px;
    padding: 2px 4px;
    border: 1px solid var(--t-line);
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font: inherit;
  }
  .unit {
    width: 18px;
    font-size: 11px;
    color: var(--t-dim);
  }
  .reset {
    border: 0;
    padding: 2px 4px;
    font-size: 15px;
  }
  .grow {
    flex: 1;
  }
  .actions {
    display: flex;
    gap: 6px;
    padding-top: 4px;
  }
  select {
    flex: 1;
    min-width: 0;
    padding: 3px 4px;
    border: 1px solid var(--t-line);
    border-radius: 4px;
    background: var(--t-bg);
    color: inherit;
    font: inherit;
  }
  input[type='color'] {
    width: 44px;
    height: 26px;
    border: 1px solid var(--t-line);
    border-radius: 4px;
    background: transparent;
    padding: 1px;
  }
  /* Samples in the app's own tokens: what the accent changes */
  .sample {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px;
    background: var(--background);
    color: var(--foreground);
    border-radius: 8px;
  }
  .s-btn {
    padding: 4px 10px;
    border-radius: 6px;
    background: var(--primary);
    color: var(--primary-foreground);
    box-shadow:
      0 0 0 2px var(--background),
      0 0 0 4px var(--ring);
  }
  .s-box {
    width: 16px;
    height: 16px;
    border-radius: 4px;
    background: var(--primary);
  }
  .s-switch {
    width: 30px;
    height: 18px;
    border-radius: 9px;
    background: var(--primary);
    display: flex;
    justify-content: flex-end;
    padding: 2px;
  }
  .s-switch span {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--primary-foreground);
  }
  .s-plus {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--primary);
    color: var(--primary-foreground);
    font-weight: 700;
  }
  .s-hover {
    padding: 2px 6px;
    border-radius: 5px;
    background: var(--accent);
    color: var(--accent-foreground);
  }
  textarea {
    width: 100%;
    margin-top: 8px;
    font:
      11px/1.35 ui-monospace,
      monospace;
    background: transparent;
    color: inherit;
    border: 1px solid var(--t-line);
    border-radius: 6px;
  }
</style>
