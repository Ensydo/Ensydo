<script lang="ts">
  import { onMount } from 'svelte';
  import TaskCheckbox from '#lib/components/app/TaskCheckbox.svelte';
  import { TASK_CHECKBOX } from '#lib/checkbox.js';

  /**
   * Phone sizes lab: a task row's text and checkbox on a phone, as numbers to try side by side,
   * with the box's hit area drawn, a tap test that counts misses per size, and how big a size is
   * on the glass. Lab only: nothing here changes the app (the real-app tuners are /dev/type-tune
   * and /dev/list-look).
   */

  interface Look {
    /** Title size, px */
    text: number;
    /** Line height, × text */
    line: number;
    /** Checkbox edge, px */
    box: number;
    /** Checkbox outline, px */
    ring: number;
    /** Space above and below a row, px */
    pad: number;
    /** Checkbox to title, px */
    gap: number;
    /** Hit area past the box: left/right, top/bottom, px */
    hitX: number;
    hitY: number;
    /** Dates and tags, px */
    meta: number;
  }

  // What phones had before (16 px root): text-row 15, ×1.4, size-4 box, 1.5 px inset
  // ring, --task-row-pt/-pb 6, gap-2.5, TASK_CHECKBOX's after: -10/-6, text-xs.
  const OLD: Look = {
    text: 15,
    line: 1.4,
    box: 16,
    ring: 1.5,
    pad: 6,
    gap: 10,
    hitX: 10,
    hitY: 6,
    meta: 12,
  };
  // What ships: ROW_TITLE, ROW_CHECKBOX, layout.css
  const NOW: Look = { ...OLD, text: 16, box: 19, pad: 7, gap: 11, hitY: 8, meta: 12.5 };
  const PRESETS: { id: string; name: string; note: string; look: Look }[] = [
    { id: 'old', name: 'Before', note: '15 px text, 16 px box (until 2026-11-15)', look: OLD },
    {
      id: 'now',
      name: 'As it ships',
      note: '16 px text, 19 px box (the pick, 2026-11-15)',
      look: NOW,
    },
    {
      id: 'b',
      name: 'One step up',
      note: '16 / 18: Android body text',
      look: { ...NOW, text: 16, box: 18, ring: 1.75, pad: 7, gap: 11, hitY: 8, meta: 12.5 },
    },
    {
      id: 'c',
      name: 'Two steps up',
      note: '17 / 20: iOS body text',
      look: { ...NOW, text: 17, box: 20, ring: 2, pad: 8, gap: 12, hitX: 12, hitY: 9, meta: 13 },
    },
    {
      id: 'd',
      name: 'Big box',
      note: '16 px text, 22 px box',
      look: { ...NOW, text: 16, box: 22, ring: 2, pad: 7, gap: 12, hitX: 12, hitY: 9, meta: 12.5 },
    },
  ];

  const KNOBS: { key: keyof Look; label: string; min: number; max: number; step: number }[] = [
    { key: 'text', label: 'Text', min: 13, max: 20, step: 0.5 },
    { key: 'box', label: 'Box', min: 12, max: 26, step: 1 },
    { key: 'ring', label: 'Outline', min: 1, max: 3, step: 0.25 },
    { key: 'line', label: 'Line ×', min: 1.2, max: 1.6, step: 0.05 },
    { key: 'pad', label: 'Row air', min: 2, max: 14, step: 1 },
    { key: 'gap', label: 'Box → text', min: 6, max: 18, step: 1 },
    { key: 'meta', label: 'Dates, tags', min: 10, max: 15, step: 0.5 },
    { key: 'hitX', label: 'Hit ↔', min: 0, max: 20, step: 1 },
    { key: 'hitY', label: 'Hit ↕', min: 0, max: 16, step: 1 },
  ];

  const ROWS: { title: string; meta?: string; tag?: string; done?: boolean; priority?: number }[] =
    [
      { title: 'Call the dentist', meta: 'Today', priority: 3 },
      { title: 'Buy oat milk, eggs and coffee beans for the weekend', tag: 'home' },
      { title: 'Renew passport', meta: 'Fri', tag: 'admin' },
      { title: 'Draft the quarterly report for Thursday’s team meeting', meta: 'Thu' },
      { title: 'Water the plants' },
      { title: 'Book train tickets to Hamburg', meta: '28 Nov', priority: 1 },
      { title: 'Pay the electricity bill', done: true },
    ];

  const KEY = 'ensydo:phone-size-lab';
  let mode = $state<'tune' | 'compare' | 'tap'>('tune');
  let look = $state<Look>({ ...NOW });
  let compare = $state<string[]>(['old', 'now', 'c']);
  let showHit = $state(false);
  let ticked = $state<Record<string, boolean>>({});
  let copied = $state(false);
  /** All knobs, or only text and box (the panel would cover half a phone) */
  let more = $state(false);

  /** One CSS px on the glass: Android's dp is 1/160 in, iOS's pt 1/163 in; phones round to these */
  const MM = 25.4 / 160;
  const mm = (px: number) => (px * MM).toFixed(1);
  const lineOf = (l: Look) => Math.round(l.text * l.line);
  const rowHeight = (l: Look) => lineOf(l) + 2 * l.pad;
  const hitW = (l: Look) => l.box + 2 * l.hitX;
  const hitH = (l: Look) => Math.min(l.box + 2 * l.hitY, rowHeight(l));

  let screen = $state({ w: 0, dpr: 1 });

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    screen = { w: window.innerWidth, dpr: window.devicePixelRatio };
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
      if (saved?.look) look = { ...NOW, ...saved.look };
      if (saved?.results) results = saved.results;
    } catch {
      /* nothing kept */
    }
  });

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ look, results }));
    } catch {
      /* private window */
    }
  }

  const vars = (l: Look) =>
    [
      `--t:${l.text}px`,
      `--line:${lineOf(l)}px`,
      `--box:${l.box}px`,
      `--ring:${l.ring}px`,
      `--pad:${l.pad}px`,
      `--gap:${l.gap}px`,
      `--hx:${l.hitX}px`,
      `--hy:${l.hitY}px`,
      `--meta:${l.meta}px`,
    ].join(';');

  function same(a: Look, b: Look) {
    return (Object.keys(a) as (keyof Look)[]).every((k) => a[k] === b[k]);
  }

  async function copy() {
    const text = `Phone rows: text ${look.text}px ×${look.line}, box ${look.box}px (outline ${look.ring}px), row air ${look.pad}px, box→text ${look.gap}px, dates/tags ${look.meta}px, hit area ${hitW(look)}×${hitH(look)}px`;
    await navigator.clipboard.writeText(text);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }

  // ---- Tap test: tick every box as fast as you can; a tap on the row outside the box's hit area
  // is a miss (in the app it would open the task instead).
  interface Result {
    label: string;
    box: number;
    text: number;
    hits: number;
    misses: number;
    /** Mean distance of hits from the box's centre, px */
    off: number;
    ms: number;
  }
  const TAP_ROWS = 12;
  let results = $state<Result[]>([]);
  let run = $state<{
    at: number;
    hits: number;
    misses: number;
    offs: number[];
    done: number[];
  } | null>(null);
  let tapOrder = $state<string[]>([]);

  const shuffle = () => {
    const words = [
      'Call Anna back',
      'Return the parcel',
      'Order a new kettle',
      'Fix the bike light',
      'Send the invoice',
      'Pick up dry cleaning',
      'Plan Sunday lunch',
      'Back up the laptop',
      'Reply to the landlord',
      'Check tyre pressure',
      'Print the boarding pass',
      'Buy a birthday card',
      'Clean the oven',
      'Cancel the gym trial',
    ];
    tapOrder = words.sort(() => Math.random() - 0.5).slice(0, TAP_ROWS);
  };

  function startTap() {
    shuffle();
    run = { at: 0, hits: 0, misses: 0, offs: [], done: [] };
  }

  function tapRow(e: PointerEvent, i: number) {
    if (!run || run.done.includes(i)) return;
    const box = (e.currentTarget as HTMLElement).querySelector('[data-slot=checkbox]')!;
    const r = box.getBoundingClientRect();
    const inX = e.clientX >= r.left - look.hitX && e.clientX <= r.right + look.hitX;
    const inY = e.clientY >= r.top - look.hitY && e.clientY <= r.bottom + look.hitY;
    if (!run.at) run.at = performance.now();
    if (inX && inY) {
      run.hits++;
      run.offs.push(
        Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)),
      );
      run.done = [...run.done, i];
      if (run.done.length === TAP_ROWS) finish();
    } else {
      run.misses++;
    }
  }

  function finish() {
    if (!run) return;
    const preset = PRESETS.find((p) => same(p.look, look));
    results = [
      {
        label: preset?.name ?? 'Your look',
        box: look.box,
        text: look.text,
        hits: run.hits,
        misses: run.misses,
        off: run.offs.reduce((a, b) => a + b, 0) / run.offs.length,
        ms: performance.now() - run.at,
      },
      ...results,
    ].slice(0, 20);
    run = null;
    save();
  }
</script>

<main class="mx-auto max-w-xl {more ? 'pb-80' : 'pb-44'}" data-testid="phone-size-lab">
  <header class="space-y-2 px-4 pt-5">
    <h1 class="text-2xl font-bold">Phone sizes</h1>
    <p class="text-muted-foreground text-sm">
      A task row's text and checkbox on a phone. Open this on the phone itself: sizes here are the
      app's, so what you see is what the app would show.
    </p>
    <div class="bg-muted flex gap-1 rounded-lg p-1 text-sm" role="tablist">
      {#each [['tune', 'Tune'], ['compare', 'Compare'], ['tap', 'Tap test']] as const as [id, name] (id)}
        <button
          role="tab"
          aria-selected={mode === id}
          class="flex-1 rounded-md py-1.5 {mode === id
            ? 'bg-background font-medium shadow-sm'
            : ''}"
          onclick={() => (mode = id)}>{name}</button
        >
      {/each}
    </div>
    {#if screen.w}
      <p class="text-muted-foreground text-xs">
        This screen: {screen.w} px wide, {screen.dpr}× pixels. Most phones are 360–430 px wide.
      </p>
    {/if}
  </header>

  {#snippet list(l: Look, rows: typeof ROWS, heading = true)}
    <section class="lab-list px-2" style={vars(l)} class:show-hit={showHit}>
      {#if heading}
        <h2 class="px-2 pt-4 pb-1 text-base font-semibold">This week</h2>
      {/if}
      <ul>
        {#each rows as row (row.title)}
          {@const done = ticked[row.title] ?? !!row.done}
          <li class="lab-row">
            <span class="lab-check">
              <TaskCheckbox
                checked={done}
                onchange={(v: boolean) => (ticked[row.title] = v)}
                class={TASK_CHECKBOX}
                data-priority={row.priority}
                aria-label="Done"
              />
            </span>
            <div class="min-w-0 flex-1">
              <div class="lab-title" class:text-muted-foreground={done}>{row.title}</div>
              {#if row.meta || row.tag}
                <div class="lab-meta text-muted-foreground flex gap-2.5">
                  {#if row.meta}<span class:text-destructive={row.meta === 'Today'}>{row.meta}</span
                    >{/if}
                  {#if row.tag}<span>#{row.tag}</span>{/if}
                </div>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    </section>
  {/snippet}

  {#if mode === 'tune'}
    {@render list(look, ROWS)}
    <div class="text-muted-foreground space-y-1 px-4 pt-4 text-xs">
      <p>
        Text {look.text} px ≈ {mm(look.text)} mm · box {look.box} px ≈ {mm(look.box)} mm · row {rowHeight(
          look,
        )} px ≈ {mm(rowHeight(look))} mm
      </p>
      <p>
        Box hit area {hitW(look)} × {hitH(look)} px ≈ {mm(hitW(look))} × {mm(hitH(look))} mm. Guidelines
        ask 48 × 48 (Android) or 44 × 44 (iOS); a list's rows usually give the height and a wide area
        the width.
      </p>
    </div>
  {:else if mode === 'compare'}
    <div class="flex flex-wrap gap-1.5 px-4 pt-3">
      {#each PRESETS as p (p.id)}
        <button
          class="rounded-full border px-3 py-1 text-xs {compare.includes(p.id)
            ? 'bg-primary text-primary-foreground border-primary'
            : ''}"
          onclick={() =>
            (compare = compare.includes(p.id)
              ? compare.filter((x) => x !== p.id)
              : [...compare, p.id])}>{p.name}</button
        >
      {/each}
      <button
        class="rounded-full border px-3 py-1 text-xs {compare.includes('mine')
          ? 'bg-primary text-primary-foreground border-primary'
          : ''}"
        onclick={() =>
          (compare = compare.includes('mine')
            ? compare.filter((x) => x !== 'mine')
            : [...compare, 'mine'])}>Your look</button
      >
    </div>
    {#each compare as id (id)}
      {@const p = PRESETS.find((x) => x.id === id)}
      {@const l = p?.look ?? look}
      <div class="border-border mt-3 border-t pt-2">
        <p class="px-4 text-xs font-medium">
          {p?.name ?? 'Your look'}
          <span class="text-muted-foreground font-normal"
            >· {p?.note ?? `${look.text} px text, ${look.box} px box`}</span
          >
        </p>
        {@render list(l, ROWS.slice(0, 4), false)}
      </div>
    {/each}
  {:else}
    <div class="space-y-2 px-4 pt-3 text-sm">
      <p>
        Tick all {TAP_ROWS} boxes as fast as you can, one hand, thumb only, as on the bus. A tap beside
        the box's hit area counts as a miss (in the app it opens the task). Try each size a few times:
        the size where misses stop is big enough.
      </p>
      {#if !run}
        <button
          class="bg-primary text-primary-foreground rounded-md px-4 py-2"
          onclick={startTap}
          data-testid="tap-start">Start with {look.text} px / {look.box} px</button
        >
      {:else}
        <p class="text-muted-foreground text-xs">
          {run.done.length} / {TAP_ROWS} · misses {run.misses}
          <button class="ml-2 underline" onclick={() => (run = null)}>Stop</button>
        </p>
      {/if}
    </div>
    {#if run}
      <section class="lab-list px-2 pt-2" style={vars(look)} class:show-hit={showHit}>
        <ul>
          {#each tapOrder as title, i (title)}
            <li class="lab-row lab-tap" onpointerdown={(e) => tapRow(e, i)}>
              <span class="lab-check">
                <TaskCheckbox checked={run.done.includes(i)} mark class={TASK_CHECKBOX} />
              </span>
              <div class="lab-title min-w-0 flex-1">{title}</div>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    {#if results.length}
      <table class="mx-4 mt-4 w-[calc(100%-2rem)] text-left text-xs" data-testid="tap-results">
        <thead class="text-muted-foreground">
          <tr><th>Look</th><th>Box</th><th>Misses</th><th>Off centre</th><th>Time</th></tr>
        </thead>
        <tbody>
          {#each results as r, i (i)}
            <tr class="border-border border-t">
              <td class="py-1">{r.label}</td>
              <td>{r.text}/{r.box}</td>
              <td>{r.misses}</td>
              <td>{r.off.toFixed(1)} px</td>
              <td>{(r.ms / 1000).toFixed(1)} s</td>
            </tr>
          {/each}
        </tbody>
      </table>
      <button
        class="text-muted-foreground mx-4 mt-2 text-xs underline"
        onclick={() => {
          results = [];
          save();
        }}>Clear results</button
      >
    {/if}
  {/if}
</main>

<!-- The knobs: always at the bottom, under the thumb -->
<div
  class="bg-background border-border fixed inset-x-0 bottom-0 z-20 border-t"
  data-testid="phone-size-knobs"
  hidden={!!run}
>
  <div class="mx-auto max-w-xl space-y-2 px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
    <div class="flex flex-wrap items-center gap-1.5">
      {#each PRESETS as p (p.id)}
        <button
          class="rounded-full border px-2.5 py-0.5 text-xs {same(p.look, look)
            ? 'bg-primary text-primary-foreground border-primary'
            : ''}"
          onclick={() => {
            look = { ...p.look };
            save();
          }}>{p.name}</button
        >
      {/each}
    </div>
    <div class="grid grid-cols-[5.5rem_1fr_2.75rem] items-center gap-x-2 gap-y-0.5 text-xs">
      {#each more ? KNOBS : KNOBS.slice(0, 2) as k (k.key)}
        <label for="knob-{k.key}" class="text-muted-foreground">{k.label}</label>
        <input
          id="knob-{k.key}"
          type="range"
          min={k.min}
          max={k.max}
          step={k.step}
          bind:value={look[k.key]}
          onchange={save}
          class="accent-primary h-5 w-full"
        />
        <span class="text-right tabular-nums">{look[k.key]}</span>
      {/each}
    </div>
    <div class="flex items-center gap-3 text-xs">
      <label class="flex items-center gap-1.5"
        ><input type="checkbox" bind:checked={showHit} class="accent-primary" /> Show hit areas</label
      >
      <button class="underline" onclick={() => (more = !more)} data-testid="phone-size-more"
        >{more ? 'Fewer knobs' : 'More knobs'}</button
      >
      <button class="ml-auto underline" onclick={copy}>{copied ? 'Copied' : 'Copy values'}</button>
    </div>
  </div>
</div>

<style>
  .lab-row {
    position: relative;
    display: flex;
    align-items: flex-start;
    gap: var(--gap);
    padding: var(--pad) 0.5rem;
    border-radius: 0.375rem;
  }
  .lab-check {
    display: flex;
    height: var(--line);
    flex-shrink: 0;
    align-items: center;
    transform: translateY(-0.5px);
  }
  .lab-title {
    font-size: var(--t);
    line-height: var(--line);
  }
  .lab-meta {
    font-size: var(--meta);
    line-height: 1.4;
    padding-bottom: 0.125rem;
  }
  /* The real TaskCheckbox, its size and outline from the knobs (TASK_CHECKBOX's are fixed) */
  .lab-list :global([data-slot='checkbox']) {
    width: var(--box);
    height: var(--box);
    --tw-inset-ring-shadow: inset 0 0 0 var(--ring) var(--tw-inset-ring-color, currentcolor);
  }
  .lab-list :global([data-slot='checkbox'][data-checked]) {
    --tw-inset-ring-shadow: inset 0 0 0 0 transparent;
  }
  .lab-list :global([data-slot='checkbox'] svg) {
    width: calc(var(--box) * 0.75);
    height: calc(var(--box) * 0.75);
  }
  .lab-list :global([data-slot='checkbox']::after) {
    inset: calc(var(--hy) * -1) calc(var(--hx) * -1);
  }
  .show-hit :global([data-slot='checkbox']::after) {
    background: color-mix(in oklab, var(--primary) 18%, transparent);
    outline: 1px dashed color-mix(in oklab, var(--primary) 60%, transparent);
    border-radius: 0.25rem;
  }
  .lab-tap {
    touch-action: manipulation;
    user-select: none;
  }
</style>
