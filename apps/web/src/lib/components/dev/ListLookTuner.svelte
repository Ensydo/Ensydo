<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { placing, tunePlacing } from '#lib/details-place.js';
  import { isMotionStage } from '#lib/motion-lab/stage-env.js';
  import { chooseTheme } from '#lib/theme-choice.svelte.js';
  import {
    FLAG_KEY,
    GROUPS,
    KEYS,
    KNOBS,
    PRESETS,
    loadLook,
    loadSaved,
    lookCss,
    parseLook,
    parseSaved,
    saveLook,
    show,
    shipsOf,
    storeSaved,
    summary,
    tidy,
    valueOf,
    type Device,
    type Group,
    type Key,
    type Knob,
    type Look,
    type Saved,
    type Value,
  } from './list-look.js';

  /**
   * The list look tuner (/dev/list-look): a panel over the real app that changes how a list's rows
   * look, live: text, checkbox, room, which details show and how, headings, colours. Mounted on
   * its own by the root layout while localStorage `ensydo:list-look` is on. Presets are starting
   * points; the user saves their own looks (this browser) and copies them out.
   */

  const root = document.documentElement;
  const wide = matchMedia('(min-width: 768px)');
  const shippedPlacing = { ...placing };

  let look = $state<Look>(loadLook());
  let saved = $state<Saved[]>(loadSaved());
  /** Which preset or saved look the current one came from (null: tuned by hand) */
  let from = $state<string | null>(null);
  let edited = $state(false);
  let open = $state(true);
  let dark = $state(root.classList.contains('dark'));
  let device = $state<Device>(wide.matches ? 'desktop' : 'phone');
  /** Off: the app as it ships, to compare (the look stays) */
  let applied = $state(true);
  let name = $state('');
  let note = $state('');
  let pasting = $state(false);
  let pasted = $state('');
  let showText = $state(false);

  const tuned = $derived(tidy(look, device));
  const count = $derived(Object.keys(tuned).length);
  const text = $derived(
    `List look${from ? ` (from “${from}”${edited ? ', changed' : ''})` : ''}\n${summary(look, device)}\n\n${JSON.stringify(tuned)}`,
  );

  /** Tells the rows' tags how many there are, for "+N" and "N tags" (the look's tag limit) */
  function countTags() {
    for (const wrap of document.querySelectorAll<HTMLElement>(
      '[data-testid=task-meta] > span:has(> [data-testid=task-tag])',
    )) {
      const shown = wrap.querySelectorAll('[data-testid=task-tag]').length;
      const more = Number(
        wrap.querySelector('[data-testid=task-tags-more]')?.textContent?.replace(/\D/g, '') || 0,
      );
      const total = shown + more;
      if (total > 1) wrap.dataset.llMore = `+${total - 1}`;
      else delete wrap.dataset.llMore;
      wrap.dataset.llCount = total === 1 ? '1 tag' : `${total} tags`;
    }
  }

  /** The width of the space before a row's details, in the rows' font (`titleGap` makes up the rest) */
  function measureSpace() {
    const p = document.querySelector<HTMLElement>('[data-details-place]');
    const ctx = document.createElement('canvas').getContext('2d');
    if (!p || !ctx) return;
    ctx.font = getComputedStyle(p).font;
    root.style.setProperty('--ll-space', `${ctx.measureText(' ').width}px`);
  }

  onMount(() => {
    const style = document.createElement('style');
    style.dataset.listLook = '';
    document.head.append(style);
    const watch = new MutationObserver(() => (dark = root.classList.contains('dark')));
    watch.observe(root, { attributes: true, attributeFilter: ['class'] });
    const resized = () => (device = wide.matches ? 'desktop' : 'phone');
    wide.addEventListener('change', resized);
    let frame = 0;
    const later = (fn: () => void) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fn);
    };
    const rows = new MutationObserver(() => later(countTags));
    rows.observe(document.body, { childList: true, subtree: true });
    countTags();
    const stop = $effect.root(() => {
      $effect(() => {
        style.textContent = lookCss(look, device);
        saveLook($state.snapshot(tidy(look, device)));
        const phone = look.placingPhone as string | undefined;
        const where =
          device === 'phone' && phone && phone !== 'same'
            ? phone
            : (look.placing as string | undefined);
        const rules = applied
          ? {
              ...placingFor(where),
              iconsBeside: look.iconsBeside === 'yes',
              gap: typeof look.titleGap === 'number' ? look.titleGap : null,
            }
          : shippedPlacing;
        // Measured again with the new look in place (sizes and what shows changed)
        later(() => {
          countTags();
          measureSpace();
          tunePlacing(rules);
        });
      });
      $effect(() => {
        root.toggleAttribute('data-list-look', applied);
      });
      $effect(() => storeSaved($state.snapshot(saved)));
    });
    return () => {
      stop();
      watch.disconnect();
      rows.disconnect();
      wide.removeEventListener('change', resized);
      style.remove();
      root.removeAttribute('data-list-look');
      root.style.removeProperty('--ll-space');
      tunePlacing(shippedPlacing);
    };
  });

  /** The details' rules for a look's `placing` ('under': below even beside a short title) */
  const placingFor = (p: string | undefined): typeof placing =>
    !p
      ? shippedPlacing
      : p === 'under'
        ? { ...shippedPlacing, mode: 'below', maxBeside: 0, cutNarrow: 0, cutInline: false }
        : p === 'below'
          ? { ...shippedPlacing, mode: 'below', cutNarrow: 0, cutInline: false }
          : p === 'side' || p === 'truncate'
            ? // In the title's row whatever their number (else wide rows drop to a line of their own)
              { ...shippedPlacing, mode: p, maxBeside: 99 }
            : { ...shippedPlacing, mode: p as typeof placing.mode };

  const set = (k: Key, v: Value) => {
    look[k] = v;
    edited = true;
    applied = true;
  };
  const reset = (k: Key) => {
    delete look[k];
    edited = true;
  };
  const use = (l: Look, label: string) => {
    look = { ...l };
    from = label;
    edited = false;
    applied = true;
  };
  const same = (a: Look, b: Look) =>
    JSON.stringify(tidy(a, device)) === JSON.stringify(tidy(b, device));

  function save() {
    const n = name.trim() || `My look ${saved.length + 1}`;
    const entry = {
      name: n,
      look: tidy($state.snapshot(look), device),
      at: new Date().toISOString(),
    };
    const at = saved.findIndex((s) => s.name === n);
    if (at >= 0) saved[at] = entry;
    else saved.push(entry);
    from = n;
    edited = false;
    name = '';
    flash(`Saved “${n}” in this browser`);
  }
  function remove(i: number) {
    const [gone] = saved.splice(i, 1);
    if (gone && from === gone.name) from = null;
  }

  function flash(s: string) {
    note = s;
    setTimeout(() => note === s && (note = ''), 3000);
  }
  async function copy(s: string, what: string) {
    try {
      await navigator.clipboard.writeText(s);
      flash(`${what} copied`);
    } catch {
      flash('Copy failed: select the text below');
      showText = true;
    }
  }
  function load() {
    try {
      const raw = JSON.parse(pasted);
      const list = Array.isArray(raw) ? parseSaved(raw) : [];
      if (list.length) {
        for (const s of list) {
          const at = saved.findIndex((x) => x.name === s.name);
          if (at >= 0) saved[at] = s;
          else saved.push(s);
        }
        flash(`${list.length} look${list.length === 1 ? '' : 's'} added`);
      } else {
        use(parseLook(raw), 'pasted');
        flash('Look pasted');
      }
      pasting = false;
      pasted = '';
    } catch {
      flash('That isn’t a look (JSON)');
    }
  }

  function off() {
    if (isMotionStage()) {
      window.name = '';
      location.href = resolve('/dev/list-look');
      return;
    }
    localStorage.removeItem(FLAG_KEY);
    location.reload();
  }

  const byGroup = (g: Group) => KEYS.filter((k) => KNOBS[k].group === g);
  const tunedIn = (g: Group) => byGroup(g).filter((k) => tuned[k] !== undefined).length;

  /** Keep the app's own document listeners (shortcuts, outside clicks, drags) out of the panel */
  const keep = (e: Event) => e.stopPropagation();
</script>

{#snippet knob(k: Key)}
  {@const kn = KNOBS[k] as Knob}
  {@const val = valueOf(look, k, device)}
  {@const isTuned = tuned[k] !== undefined}
  <div class="knob" class:tuned={isTuned} data-knob={k}>
    <span class="name" title={kn.hint}>{kn.label}</span>
    {#if kn.kind === 'range'}
      <input
        type="range"
        min={kn.min}
        max={kn.max}
        step={kn.step}
        value={val as number}
        aria-label={kn.label}
        oninput={(e) => set(k, Number(e.currentTarget.value))}
      />
      <span class="num">{show(k, val)}</span>
    {:else if kn.kind === 'switch'}
      <span class="grow"></span>
      <button
        type="button"
        role="switch"
        class="sw"
        aria-checked={val === true}
        aria-label={kn.label}
        onclick={() => set(k, !val)}><span></span></button
      >
    {:else}
      <div class="opts">
        {#each kn.options as [o, label] (o)}
          <button type="button" aria-pressed={val === o} onclick={() => set(k, o)}>{label}</button>
        {/each}
      </div>
    {/if}
    <button
      type="button"
      class="reset"
      title="Back to {show(k, shipsOf(k, device))}"
      aria-label="Reset {kn.label}"
      disabled={!isTuned}
      onclick={() => reset(k)}>↺</button
    >
  </div>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="tuner"
  class:open
  data-tuner-dark={dark}
  data-testid="list-look-tuner"
  onpointerdown={keep}
  onkeydown={keep}
  onkeyup={keep}
  onclick={keep}
  onwheel={keep}
  ontouchstart={keep}
>
  {#if !open}
    <button type="button" class="tab" onclick={() => (open = true)} aria-label="Open the list look"
      >Look{count ? ` · ${count}` : ''}</button
    >
  {:else}
    <header>
      <strong>List look</strong>
      <span class="from"
        >{from ? `${from}${edited ? ' (changed)' : ''}` : count ? 'Your own' : 'As it ships'}</span
      >
      <span class="grow"></span>
      <button type="button" onclick={() => (open = false)} title="Hide the panel">Hide</button>
    </header>
    <div class="bar">
      <button
        type="button"
        class="compare"
        aria-pressed={!applied}
        disabled={!count}
        onclick={() => (applied = !applied)}
        data-testid="list-look-compare">{applied ? 'Show as it ships' : 'Back to the look'}</button
      >
      <span class="grow"></span>
      <button type="button" aria-pressed={!dark} onclick={() => chooseTheme('light')}>Light</button>
      <button type="button" aria-pressed={dark} onclick={() => chooseTheme('dark')}>Dark</button>
    </div>

    <div class="scroll">
      <details open>
        <summary>Presets</summary>
        <div class="presets">
          <button type="button" aria-pressed={!count} onclick={() => use({}, 'As it ships')}
            >As it ships</button
          >
          {#each PRESETS as p (p.id)}
            <button
              type="button"
              aria-pressed={count > 0 && same(look, p.look)}
              title={p.desc}
              data-preset={p.id}
              onclick={() => use(p.look, p.name)}>{p.name}</button
            >
          {/each}
        </div>
        {#each PRESETS.filter((p) => from === p.name) as p (p.id)}
          <p class="hint flush"><b>{p.desc}</b>{p.why ? ` ${p.why}` : ''}</p>
        {/each}
      </details>

      <details open>
        <summary>My looks</summary>
        {#if saved.length}
          <ul class="mine">
            {#each saved as s, i (s.name)}
              <li>
                <button
                  type="button"
                  class="pick"
                  aria-pressed={from === s.name}
                  onclick={() => use(s.look, s.name)}>{s.name}</button
                >
                <button
                  type="button"
                  title="Save the current look under this name"
                  onclick={() => {
                    name = s.name;
                    save();
                  }}>Update</button
                >
                <button
                  type="button"
                  title="Delete"
                  aria-label="Delete {s.name}"
                  onclick={() => remove(i)}>✕</button
                >
              </li>
            {/each}
          </ul>
        {:else}
          <p class="hint flush">Nothing saved yet. Tune, then save it under a name.</p>
        {/if}
        <form
          class="save"
          onsubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input
            bind:value={name}
            placeholder={`My look ${saved.length + 1}`}
            aria-label="Name for this look"
            maxlength="60"
          />
          <button type="submit" class="primary" data-testid="list-look-save">Save</button>
        </form>
        <div class="presets">
          <button
            type="button"
            disabled={!saved.length}
            onclick={() => copy(JSON.stringify(saved, null, 1), 'All my looks')}
            >Copy all mine</button
          >
          <button type="button" onclick={() => (pasting = !pasting)}>Paste looks…</button>
        </div>
        {#if pasting}
          <textarea
            rows="4"
            bind:value={pasted}
            placeholder="Paste a look or a list of looks (JSON)"
            aria-label="Pasted looks"></textarea>
          <button type="button" class="primary" onclick={load}>Add</button>
        {/if}
        <p class="hint flush">
          Saved in this browser only. “Copy all mine” to keep them elsewhere or send them to Claude.
        </p>
      </details>

      {#each GROUPS as [g, label] (g)}
        <details open={g === 'details' || g === 'style'}>
          <summary
            >{label}{#if tunedIn(g)}<span class="dot"> • {tunedIn(g)}</span>{/if}</summary
          >
          {#each byGroup(g) as k (k)}{@render knob(k)}{/each}
        </details>
      {/each}

      {#if showText}
        <textarea readonly rows="10" value={text} onfocus={(e) => e.currentTarget.select()}
        ></textarea>
      {/if}
    </div>

    <footer>
      <button type="button" class="primary" onclick={() => copy(text, 'This look')}
        >Copy this look</button
      >
      <button type="button" onclick={() => (showText = !showText)}
        >{showText ? 'Hide' : 'Show'} text</button
      >
      <span class="grow"></span>
      {#if note}<span class="note" role="status">{note}</span>{/if}
      <button type="button" onclick={off} title="Back to the app as it ships">Turn off</button>
    </footer>
  {/if}
</div>

<style>
  /* The panel keeps its own plain look and size, so tuning the app never changes it */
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
    letter-spacing: 0;
    color: var(--t-fg);
  }
  .tuner[data-tuner-dark='true'] {
    --t-bg: #1c1c1e;
    --t-fg: #eee;
    --t-dim: #999;
    --t-line: #3a3a3c;
    --t-accent: #60a5fa;
  }
  .tuner :global(*) {
    font-family: inherit;
    font-feature-settings: normal;
  }
  .tuner:not(.open) {
    right: 0;
    top: 40%;
  }
  .tab {
    writing-mode: vertical-rl;
    padding: 10px 5px;
    border-radius: 8px 0 0 8px;
    background: var(--t-accent);
    color: #fff;
    opacity: 0.9;
    font-weight: 600;
    box-shadow: 0 2px 8px rgb(0 0 0 / 0.25);
    border: 0;
  }
  .tuner.open {
    display: flex;
    flex-direction: column;
    background: var(--t-bg);
    box-shadow:
      0 0 0 1px var(--t-line),
      0 12px 40px rgb(0 0 0 / 0.3);
    /* Phones: a sheet over the lower part, the list above it */
    left: 0;
    right: 0;
    bottom: 0;
    max-height: 46dvh;
    border-radius: 14px 14px 0 0;
    padding-bottom: env(safe-area-inset-bottom);
  }
  @media (min-width: 640px) {
    .tuner.open {
      left: auto;
      bottom: auto;
      top: 12px;
      right: 12px;
      width: 380px;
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
  .from {
    color: var(--t-dim);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  footer {
    flex-wrap: wrap;
    border-top: 1px solid var(--t-line);
  }
  .note {
    color: var(--t-dim);
    font-size: 12px;
  }
  .hint {
    margin: 4px 10px 6px;
    color: var(--t-dim);
    font-size: 12px;
  }
  .hint.flush {
    margin: 4px 0 2px;
  }
  .hint b {
    color: var(--t-fg);
    font-weight: 600;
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
    font: inherit;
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
    padding: 4px 0;
  }
  .dot {
    color: var(--t-accent);
    font-weight: 500;
  }
  .knob {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 6px;
    min-height: 30px;
    padding: 2px 0;
  }
  .name {
    width: 122px;
    flex-shrink: 0;
    font-size: 12px;
  }
  .knob.tuned .name::after {
    content: ' •';
    color: var(--t-accent);
  }
  .knob input[type='range'] {
    flex: 1;
    min-width: 60px;
    accent-color: var(--t-accent);
  }
  .num {
    width: 52px;
    text-align: right;
    font-variant-numeric: tabular-nums;
    font-size: 12px;
    color: var(--t-dim);
  }
  .knob.tuned .num {
    color: var(--t-fg);
  }
  .opts {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    flex: 1;
    min-width: 0;
  }
  .opts button {
    padding: 3px 7px;
    font-size: 12px;
  }
  .reset {
    border: 0;
    padding: 2px 4px;
    font-size: 15px;
    margin-left: auto;
  }
  .sw {
    width: 34px;
    height: 20px;
    padding: 2px;
    border-radius: 999px;
    background: var(--t-line);
    border: 0;
    display: flex;
  }
  .sw span {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.3);
    transition: transform 0.15s;
  }
  .sw[aria-checked='true'] {
    background: var(--t-accent);
  }
  .sw[aria-checked='true'] span {
    transform: translateX(14px);
  }
  .grow {
    flex: 1;
  }
  textarea {
    width: 100%;
    margin: 6px 0;
    font:
      11px/1.35 ui-monospace,
      monospace;
    background: transparent;
    color: inherit;
    border: 1px solid var(--t-line);
    border-radius: 6px;
    padding: 6px;
  }
  .bar {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 8px 10px 4px;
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
  .mine {
    list-style: none;
    margin: 4px 0;
    padding: 0;
    display: grid;
    gap: 4px;
  }
  .mine li {
    display: flex;
    gap: 4px;
  }
  .mine .pick {
    flex: 1;
    text-align: left;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .save {
    display: flex;
    gap: 6px;
    padding: 4px 0;
  }
  .save input {
    flex: 1;
    min-width: 0;
    font: inherit;
    font-size: 16px;
    padding: 4px 8px;
    border: 1px solid var(--t-line);
    border-radius: 6px;
    background: transparent;
    color: inherit;
  }
  @media (min-width: 640px) {
    .save input {
      font-size: 13px;
    }
  }
</style>
