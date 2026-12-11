<script lang="ts">
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import LabStage from '#lib/components/dev/LabStage.svelte';
  import type { placing } from '#lib/details-place.js';

  /**
   * The row details lab (eWoQgqwy): where a row's details (dates, tags, the marks for notes and
   * comments) go, beside the title or on a line of their own. The real app on demo data like the
   * Agents list; the rules are lib/details-place.ts `placing`, tuned on the stage at once
   * (`window.tunePlacing`). Title lines are the list's view option, so changing them reloads.
   */

  type Placing = typeof placing;
  const KEY = 'row-wrap-lab-2';
  /** The app's rules (details-place.ts `placing`) */
  const NOW: Placing = {
    mode: 'last-line',
    spare: 40,
    maxBeside: 3,
    share: 1 / 2,
    cutInline: true,
    cutMax: 160,
    cutNarrow: 80,
    iconsBeside: false,
    gap: 8,
  };
  /** The earlier rules (the Task Look Workbench) */
  const BEFORE: Placing = {
    ...NOW,
    mode: 'below',
    share: 1 / 3,
    cutInline: false,
    cutMax: 200,
    cutNarrow: 0,
  };

  const MODES = [
    {
      id: 'below',
      name: 'Beside a one-line title, else below (before)',
      note: 'Details go beside the title only when it is one line and they fit with the spare room left over; a wrapped or cut title puts them on a line of their own.',
    },
    {
      id: 'last-line',
      name: 'After the last line (now)',
      note: 'Also after a wrapped title’s last line, when that line has the room. Only a cut title (…) or a full last line puts them below.',
    },
    {
      id: 'truncate',
      name: 'Title cut to one line',
      note: 'Every row is one line: a long title ends in … and the details sit right after it. Rows never get taller, but long titles are hidden.',
    },
    {
      id: 'side',
      name: 'At the first line’s end',
      note: 'The details sit at the end of the title’s first line; the title wraps beside them, its lines a little shorter.',
    },
  ] as const;
  const SHARES = [
    [null, 'Off: each row for itself'],
    [0, 'Any row: all below'],
    [1 / 3, 'A third (before)'],
    [1 / 2, 'Half (now)'],
  ] as const;

  let rules = $state<Placing>({ ...NOW });
  let lines = $state(2);
  let device = $state<'phone' | 'desktop'>('phone');
  let dark = $state(true);
  let loads = $state(0);
  let frame = $state<HTMLIFrameElement | null>(null);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
      if (saved?.rules) rules = { ...NOW, ...saved.rules };
      if (typeof saved?.lines === 'number') lines = saved.lines;
    } catch {
      // The defaults.
    }
    device = matchMedia('(min-width: 1024px)').matches ? 'desktop' : 'phone';
    reload();
  });

  function reload() {
    window.motionLabConfig = {
      scenario: device === 'phone' ? 'phone-row-wrap' : 'row-wrap',
      speed: 1,
      theme: dark ? 'dark' : 'light',
      listView: { lines },
      placing: $state.snapshot(rules),
    };
    loads++;
  }

  /** The rules on the stage's rows, at once */
  function apply() {
    (frame?.contentWindow as Window | null)?.tunePlacing?.($state.snapshot(rules));
  }

  $effect(() => {
    const snapshot = JSON.stringify({ rules, lines });
    apply();
    try {
      localStorage.setItem(KEY, snapshot);
    } catch {
      // Not remembered.
    }
  });

  const inRow = $derived(rules.mode === 'truncate' || rules.mode === 'side');
</script>

<svelte:head><title>Row details lab</title></svelte:head>

<div class="bg-background text-foreground flex min-h-dvh flex-col lg:h-dvh">
  <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
    <h1 class="text-base font-semibold">Row details lab</h1>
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
    <div class="flex items-center gap-2">
      <Switch
        id="row-wrap-dark"
        checked={dark}
        onCheckedChange={(v) => {
          dark = v;
          reload();
        }}
      />
      <Label for="row-wrap-dark" class="text-xs">Dark</Label>
    </div>
    <Button size="sm" variant="ghost" class="ml-auto h-7" href="/">Back to the app</Button>
  </header>

  <div class="flex flex-1 flex-col gap-6 p-4 lg:min-h-0 lg:flex-row">
    <LabStage
      {loads}
      viewport={device}
      crop={420}
      cropAt={60}
      bind:frame
      onload={apply}
      testid="row-wrap-stage"
    />

    <aside
      class={[
        'flex min-w-0 flex-col gap-5 pb-8 lg:overflow-y-auto',
        device === 'desktop' ? 'lg:w-80 lg:shrink-0' : 'flex-1',
      ]}
    >
      <section class="flex flex-col gap-2">
        <h2 class="text-sm font-semibold">Where the details go</h2>
        <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-1" role="radiogroup" aria-label="Mode">
          {#each MODES as m (m.id)}
            <button
              type="button"
              role="radio"
              aria-checked={rules.mode === m.id}
              class={[
                'flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors',
                rules.mode === m.id ? 'border-primary bg-primary/5' : 'hover:bg-accent',
              ]}
              onclick={() => (rules.mode = m.id)}
              data-testid="row-wrap-mode"
            >
              <span class="text-sm font-medium">{m.name}</span>
              <span class="text-muted-foreground text-xs">{m.note}</span>
            </button>
          {/each}
        </div>
      </section>

      <section class="flex flex-col gap-2" class:opacity-50={inRow}>
        <h2 class="text-sm font-semibold">Same for the whole section</h2>
        <p class="text-muted-foreground text-xs">
          Once this share of a section’s rows needs a line of its own, every row there gets one, so
          the section doesn’t zigzag. This is what put every row of your Todo section below.
        </p>
        <div class="flex flex-wrap gap-1" role="radiogroup" aria-label="Section rule">
          {#each SHARES as [value, label] (label)}
            <Button
              size="sm"
              role="radio"
              aria-checked={rules.share === value}
              variant={rules.share === value ? 'secondary' : 'outline'}
              class="h-7 px-2"
              disabled={inRow}
              onclick={() => (rules.share = value)}>{label}</Button
            >
          {/each}
        </div>
      </section>

      <section class="flex flex-col gap-2" class:opacity-50={inRow}>
        <Label for="row-wrap-spare" class="text-sm font-semibold">
          Room left over beside them: {rules.spare} px {rules.spare === 40 ? '(now)' : ''}
        </Label>
        <input
          id="row-wrap-spare"
          type="range"
          min="0"
          max="120"
          step="4"
          bind:value={rules.spare}
          disabled={inRow}
        />
      </section>

      <section class="flex flex-col gap-2">
        <Label for="row-wrap-max" class="text-sm font-semibold">
          Most details beside the title: {rules.maxBeside >= 9 ? 'any' : rules.maxBeside}
          {rules.maxBeside === 3 ? '(now)' : ''}
        </Label>
        <input
          id="row-wrap-max"
          type="range"
          min="1"
          max="9"
          step="1"
          bind:value={rules.maxBeside}
        />
      </section>

      <section class="flex flex-col gap-2" class:opacity-50={inRow || !lines}>
        <div class="flex items-center gap-2">
          <Switch
            id="row-wrap-cut"
            checked={rules.cutInline}
            disabled={inRow || !lines}
            onCheckedChange={(v) => (rules.cutInline = v)}
            data-testid="row-wrap-cut"
          />
          <Label for="row-wrap-cut" class="text-sm font-semibold">
            Cut titles: details after the cut line
          </Label>
        </div>
        <p class="text-muted-foreground text-xs">
          A title cut at its line limit (…) keeps its details right after the …, cut only as much
          earlier as they need: after the last letter that leaves them room. Wider details than the
          limit go below.
        </p>
        <Label for="row-wrap-cut-max" class="text-xs">
          Only when the details are at most {rules.cutMax} px wide {rules.cutMax === 160
            ? '(now)'
            : ''}
        </Label>
        <input
          id="row-wrap-cut-max"
          type="range"
          min="40"
          max="400"
          step="10"
          bind:value={rules.cutMax}
          disabled={inRow || !lines || !rules.cutInline}
        />
      </section>

      <section class="flex flex-col gap-2" class:opacity-50={inRow}>
        <Label for="row-wrap-narrow" class="text-sm font-semibold">
          Narrow details never wrap: {rules.cutNarrow ? `up to ${rules.cutNarrow} px` : 'off'}
          {rules.cutNarrow === 80 ? '(now)' : ''}
        </Label>
        <p class="text-muted-foreground text-xs">
          When a title fills its last line, details this narrow (one or two marks) don’t take a row
          of their own: they go after it without the spare room if they fit, else the title is cut
          (…) just enough to make room. Like “Motion: + drag across sections…”.
        </p>
        <input
          id="row-wrap-narrow"
          type="range"
          min="0"
          max="120"
          step="4"
          bind:value={rules.cutNarrow}
          disabled={inRow}
          data-testid="row-wrap-narrow"
        />
      </section>

      <section class="flex flex-col gap-2">
        <h2 class="text-sm font-semibold">Title cut after (view option)</h2>
        <div class="flex flex-wrap gap-1" role="radiogroup" aria-label="Title lines">
          {#each [1, 2, 3, 0] as n (n)}
            <Button
              size="sm"
              role="radio"
              aria-checked={lines === n}
              variant={lines === n ? 'secondary' : 'outline'}
              class="h-7 px-2"
              onclick={() => {
                lines = n;
                reload();
              }}>{n ? `${n} line${n > 1 ? 's' : ''}` : 'never'}{n === 2 ? ' (now)' : ''}</Button
            >
          {/each}
        </div>
      </section>

      <div class="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          class="h-7"
          onclick={() => {
            rules = { ...NOW };
            lines = 2;
            reload();
          }}>Back to now</Button
        >
        <Button
          size="sm"
          variant="outline"
          class="h-7"
          onclick={() => {
            rules = { ...BEFORE };
            lines = 2;
            reload();
          }}
          data-testid="row-wrap-before">Before (2026-10-28)</Button
        >
      </div>
      <p class="text-muted-foreground text-xs">
        The app here is the real one on demo data shaped like the Agents list (no server). Scroll
        down to the Ideas section for the long “research:” row. Open a row to see it grow into its
        card.
      </p>
    </aside>
  </div>
</div>
