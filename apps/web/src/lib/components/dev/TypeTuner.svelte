<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { isMotionStage } from '#lib/motion-lab/stage-env.js';
  import { chooseTheme } from '#lib/theme-choice.svelte.js';
  import {
    FLAG,
    LABELS,
    PRESETS,
    blank,
    effective,
    load,
    overrideCss,
    presetFor,
    save,
    shipped,
    shippedRoot,
    show,
    summary,
    type Device,
    type Field,
    type Settings,
  } from './type-tune.js';

  /**
   * The text tuner (/dev/type-tune): a small panel over the real app that tunes font sizes,
   * weights, line heights and row spacing live. Mounted on its own (outside the app's tree) by
   * the root layout while localStorage `ensydo:type-tune` is on; values stay in localStorage too.
   */

  const root = document.documentElement;
  const wide = matchMedia('(min-width: 768px)');

  let tune = $state(load());
  let open = $state(true);
  let dark = $state(root.classList.contains('dark'));
  let device = $state<Device>(wide.matches ? 'desktop' : 'phone');
  let settings = $state<Settings>({ text: root.dataset.text, density: root.dataset.density });
  /** Off: the app as it ships, to compare (the values stay) */
  let applied = $state(true);
  let copied = $state('');
  let showText = $state(false);
  const text = $derived(`${summary(tune, settings)}\n\n${overrideCss(tune, settings)}`);
  const now = $derived(effective(tune[device], device, settings));
  const base = $derived(
    shipped(device, tune[device].root ?? shippedRoot(device, settings), settings),
  );

  onMount(() => {
    const style = document.createElement('style');
    style.dataset.tuneType = '';
    document.head.append(style);
    const watch = new MutationObserver(() => {
      dark = root.classList.contains('dark');
      settings = { text: root.dataset.text, density: root.dataset.density };
    });
    watch.observe(root, {
      attributes: true,
      attributeFilter: ['class', 'data-text', 'data-density'],
    });
    const resized = () => (device = wide.matches ? 'desktop' : 'phone');
    wide.addEventListener('change', resized);
    const stop = $effect.root(() => {
      $effect(() => {
        style.textContent = overrideCss(tune, settings);
        save($state.snapshot(tune));
      });
      $effect(() => {
        root.toggleAttribute('data-tune-type', applied);
      });
    });
    return () => {
      stop();
      watch.disconnect();
      wide.removeEventListener('change', resized);
      style.remove();
      root.removeAttribute('data-tune-type');
    };
  });

  const setField = (f: Field, v: number) => (tune[device][f] = v);
  const reset = (f: Field) => (tune[device][f] = null);
  const resetDevice = () => {
    if (confirm(`Reset every ${device} value to what ships?`)) tune[device] = blank();
  };
  const usePreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (p?.checkShape) tune.checkShape = p.checkShape;
    // A preset with phones' own values sets both devices
    if (p?.phone) for (const d of ['desktop', 'phone'] as const) tune[d] = presetFor(id, d);
    else tune[device] = presetFor(id, device);
    applied = true;
  };

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      copied = 'Copied';
    } catch {
      copied = 'Copy failed: select the text below';
      showText = true;
    }
    setTimeout(() => (copied = ''), 2500);
  }

  function off() {
    if (isMotionStage()) {
      // The demo: back to the tuner's page, out of the stage (the window keeps its name).
      window.name = '';
      location.href = resolve('/dev/type-tune');
      return;
    }
    localStorage.removeItem(FLAG);
    location.reload();
  }

  /** Keep the app's own document listeners (shortcuts, outside clicks, drags) out of the panel */
  const keep = (e: Event) => e.stopPropagation();
</script>

{#snippet slider(f: Field, min: number, max: number, step: number)}
  <label class="row" class:tuned={tune[device][f] !== null}>
    <span class="name">{LABELS[f]}</span>
    <input
      type="range"
      {min}
      {max}
      {step}
      value={now[f]}
      oninput={(e) => setField(f, Number(e.currentTarget.value))}
    />
    <input
      type="number"
      class="num"
      {step}
      value={Math.round(now[f] * 100) / 100}
      oninput={(e) => {
        const n = e.currentTarget.valueAsNumber;
        if (!Number.isNaN(n)) setField(f, n);
      }}
    />
    <button
      type="button"
      class="reset"
      title="Back to {show(f, base[f])}"
      aria-label="Reset {LABELS[f]}"
      disabled={tune[device][f] === null}
      onclick={() => reset(f)}>↺</button
    >
  </label>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="tuner"
  class:open
  data-tuner-dark={dark}
  data-testid="type-tuner"
  onpointerdown={keep}
  onkeydown={keep}
  onkeyup={keep}
  onclick={keep}
  onwheel={keep}
  ontouchstart={keep}
>
  {#if !open}
    <button type="button" class="tab" onclick={() => (open = true)} aria-label="Open the text tuner"
      >Text</button
    >
  {:else}
    <header>
      <strong>Text tuner</strong>
      <span class="grow"></span>
      <button type="button" onclick={() => (open = false)} title="Hide the panel">Hide</button>
    </header>
    <div class="bar">
      <button
        type="button"
        class="compare"
        aria-pressed={!applied}
        onclick={() => (applied = !applied)}
        data-testid="type-tune-compare"
        >{applied ? 'Show as it ships' : 'As it ships: back to yours'}</button
      >
      <span class="grow"></span>
      <button type="button" aria-pressed={!dark} onclick={() => chooseTheme('light')}>Light</button>
      <button type="button" aria-pressed={dark} onclick={() => chooseTheme('dark')}>Dark</button>
    </div>
    <p class="hint">
      Editing <b>{device}</b> values ({device === 'desktop'
        ? 'window 768 px and wider; narrow it for phones'
        : 'under 768 px; widen the window for desktop'}). Values you haven't touched follow Root.
      Dots mark tuned values.
    </p>

    <div class="scroll">
      <details open>
        <summary>Starting points</summary>
        <div class="presets">
          {#each PRESETS as p (p.id)}
            <button type="button" title={p.desc} onclick={() => usePreset(p.id)}>{p.name}</button>
          {/each}
          <button type="button" onclick={resetDevice}>As it ships</button>
        </div>
        <p class="hint flush">Hover a button for what it changes. They only set {device} values.</p>
      </details>

      <details open>
        <summary>Font</summary>
        <div class="presets">
          <button
            type="button"
            aria-pressed={tune.font === 'inter'}
            onclick={() => (tune.font = 'inter')}>Inter (ships)</button
          >
          <button
            type="button"
            aria-pressed={tune.font === 'system'}
            onclick={() => (tune.font = 'system')}
            title="Segoe UI on Windows, SF on Apple, Roboto on Android: what TickTick uses"
            >System font</button
          >
        </div>
        {@render slider('root', 12, 22, 1)}
      </details>

      <details open>
        <summary>Headings</summary>
        {@render slider('listTitle', 14, 36, 0.5)}
        {@render slider('listTitleWeight', 400, 800, 100)}
        {@render slider('section', 11, 24, 0.5)}
        {@render slider('sectionWeight', 400, 800, 100)}
        {@render slider('sectionGap', 0, 48, 1)}
      </details>

      <details open>
        <summary>Task rows</summary>
        {@render slider('row', 11, 22, 0.5)}
        {@render slider('rowLine', 1, 2, 0.05)}
        {@render slider('rowPadTop', 0, 16, 1)}
        {@render slider('rowPadBottom', 0, 16, 1)}
        {@render slider('meta', 9, 17, 0.5)}
        <p class="hint flush">
          Row height now: {Math.round(now.row * now.rowLine) + 8 + now.rowPadTop + now.rowPadBottom} px
          (line {Math.round(now.row * now.rowLine)} + 8 + padding).
        </p>
      </details>

      <details open>
        <summary>Task panel</summary>
        {@render slider('detailTitle', 12, 30, 0.5)}
        {@render slider('detailTitleWeight', 400, 800, 100)}
        {@render slider('detailTitleLine', 1, 1.8, 0.05)}
        {@render slider('body', 11, 20, 0.5)}
        {@render slider('bodyLine', 1.1, 2.2, 0.05)}
        {#if device === 'desktop'}{@render slider('cardBleed', 0, 16, 1)}{/if}
      </details>

      <details open>
        <summary>Checklist</summary>
        <div class="presets">
          <button
            type="button"
            aria-pressed={tune.checkShape === 'row'}
            onclick={() => (tune.checkShape = 'row')}>Row's square (ships)</button
          >
          <button
            type="button"
            aria-pressed={tune.checkShape === 'round'}
            onclick={() => (tune.checkShape = 'round')}>Round</button
          >
        </div>
        {@render slider('checkText', 11, 20, 0.5)}
        {@render slider('checkBox', 12, 24, 0.5)}
        {@render slider('checkRow', 22, 44, 1)}
        <p class="hint flush">
          A row's title {show('row', now.row)}, its box {show('root', now.root)}; the open task's
          title {show('detailTitle', now.detailTitle)} (Task panel above).
        </p>
      </details>

      <details>
        <summary>Elsewhere</summary>
        {@render slider('sidebar', 11, 20, 0.5)}
        {@render slider('outline', 9, 17, 0.5)}
      </details>

      {#if showText}
        <textarea readonly rows="12" value={text} onfocus={(e) => e.currentTarget.select()}
        ></textarea>
      {/if}
    </div>

    <footer>
      <button type="button" class="primary" onclick={copy}>{copied || 'Copy values'}</button>
      <button type="button" onclick={() => (showText = !showText)}
        >{showText ? 'Hide' : 'Show'} values</button
      >
      <button type="button" onclick={off} title="Back to the app as it ships">Turn off</button>
    </footer>
  {/if}
</div>

<style>
  /* The panel keeps its own plain look and size, so tuning the app's text never changes it */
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
  footer {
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
  details {
    border-bottom: 1px solid var(--t-line);
    padding: 6px 0;
  }
  summary {
    font-weight: 600;
    cursor: pointer;
    padding: 2px 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 30px;
  }
  .name {
    width: 132px;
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
  .reset {
    border: 0;
    padding: 2px 4px;
    font-size: 15px;
  }
  .grow {
    flex: 1;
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
  .bar {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 8px 10px 0;
  }
  .compare[aria-pressed='true'] {
    background: #d97706;
    border-color: #d97706;
  }
  .presets {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 4px 0;
  }
  .hint.flush {
    margin: 2px 0 4px;
  }
  .row.tuned .name::after {
    content: ' •';
    color: var(--t-accent);
  }
</style>
