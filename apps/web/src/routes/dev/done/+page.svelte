<script lang="ts">
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Slider } from '#lib/components/ui/slider/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import LabStage from '#lib/components/dev/LabStage.svelte';
  import {
    COLORS,
    DEFAULTS,
    DONE_IN,
    DONE_KNOBS,
    DONE_OUT,
    FLASH,
    FLASH_KNOBS,
    PRESETS,
    apply as applyTo,
    changes,
    withPreset,
    type Choice,
    type Knob,
    type Values,
  } from '#lib/done-lab.js';

  /**
   * The check-off lab: the real app on demo data, phone or desktop, where checking off a task and
   * a row lit up again (its card closed, or just added) are restyled live (lib/done-lab.ts). Tick
   * a task in the app, or use the buttons; Reset brings the demo data back.
   */

  const KEY = 'done-lab:values';
  const VIEW_KEY = 'done-lab:view';
  const LISTS = [
    ['Groceries', 'phone-list', 'list'],
    ['Launch plan (sections)', 'phone-menus', 'sections'],
  ] as const;
  const SPEEDS = [1, 0.5, 0.25] as const;

  let values = $state<Values>({ ...DEFAULTS });
  let preset = $state<string | null>("App's");
  let device = $state<'phone' | 'desktop'>('phone');
  let list = $state(0);
  let dark = $state(false);
  let speed = $state(1);
  let loads = $state(0);
  let frame = $state<HTMLIFrameElement | null>(null);
  let copied = $state(false);

  const summary = $derived(changes(values));

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
      if (saved) {
        values = { ...DEFAULTS, ...saved.values };
        preset = saved.preset ?? null;
      }
      const view = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null');
      if (view) ({ device, list, dark } = view);
    } catch {
      // The app's.
    }
    if (!localStorage.getItem?.(VIEW_KEY)) {
      dark = matchMedia('(prefers-color-scheme: dark)').matches;
      device = matchMedia('(min-width: 1024px)').matches ? 'desktop' : 'phone';
    }
    reload();
  });

  function reload() {
    const [, phone, desktop] = LISTS[list]!;
    window.motionLabConfig = {
      scenario: device === 'phone' ? phone : desktop,
      speed,
      theme: dark ? 'dark' : 'light',
    };
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({ device, list, dark }));
    } catch {
      // Not remembered.
    }
    loads++;
  }

  /** The values on the stage's page: the next check-off or light shows them. */
  function apply() {
    const root = frame?.contentDocument?.documentElement;
    if (root) applyTo(root, values);
  }

  $effect(() => {
    void JSON.stringify(values);
    apply();
    try {
      localStorage.setItem(KEY, JSON.stringify({ values, preset }));
    } catch {
      // Not remembered.
    }
  });

  function pick(name: string) {
    values = withPreset(name);
    preset = name;
  }

  function set<K extends keyof Values>(key: K, value: Values[K]) {
    values = { ...values, [key]: value };
    preset = null;
  }

  function setSpeed(next: number) {
    speed = next;
    window.motionLabConfig = { ...window.motionLabConfig!, speed };
    try {
      frame?.contentWindow?.motionStage?.setSpeed(next);
    } catch {
      // The stage isn't up yet: it reads the speed when it boots.
    }
  }

  /** The first open task in sight in the stage (near the top: on a phone, that's what shows) */
  function rowInSight(open: boolean) {
    const doc = frame?.contentDocument;
    const win = frame?.contentWindow;
    if (!doc || !win) return null;
    const top = doc.querySelector('main')?.getBoundingClientRect().top ?? 0;
    return (
      [...doc.querySelectorAll<HTMLElement>('main [data-testid=task]:not([data-checking])')].find(
        (el) => {
          const r = el.getBoundingClientRect();
          const box = el.querySelector('[role=checkbox]');
          return (
            r.height > 0 &&
            r.top >= top + 40 &&
            r.bottom < win.innerHeight - 100 &&
            (!open || box?.getAttribute('aria-checked') === 'false')
          );
        },
      ) ?? null
    );
  }

  function checkOne() {
    rowInSight(true)?.querySelector<HTMLElement>('[role=checkbox]')?.click();
  }

  function flashOne() {
    frame?.contentWindow?.motionStage?.flash();
  }

  async function copy() {
    await navigator.clipboard.writeText(summary);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }

  const total = $derived(values.wash + values.hold + values.exit);
</script>

<svelte:head><title>Check-off lab</title></svelte:head>

{#snippet choices(title: string, items: Choice[], key: 'doneIn' | 'doneOut' | 'flash')}
  <div class="flex flex-col gap-2">
    <h3 class="text-muted-foreground text-xs font-medium">{title}</h3>
    <div class="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label={title}>
      {#each items as c (c.id)}
        <button
          type="button"
          role="radio"
          aria-checked={values[key] === c.id}
          class={[
            'flex flex-col gap-0.5 rounded-lg border p-2.5 text-left transition-colors',
            values[key] === c.id ? 'border-primary bg-primary/5' : 'hover:bg-accent',
          ]}
          onclick={() => set(key, c.id)}
          data-testid="done-choice"
        >
          <span class="text-sm font-medium">{c.name}</span>
          <span class="text-muted-foreground text-xs leading-snug">{c.note}</span>
        </button>
      {/each}
    </div>
  </div>
{/snippet}

{#snippet colors(key: 'doneColor' | 'flashColor')}
  <div class="flex flex-wrap items-center gap-1" role="radiogroup" aria-label="Colour">
    <span class="text-muted-foreground mr-1 text-xs font-medium">Colour</span>
    {#each COLORS as c (c.id)}
      <Button
        size="sm"
        variant={values[key] === c.id ? 'secondary' : 'ghost'}
        class="h-7 gap-1.5 px-2"
        role="radio"
        aria-checked={values[key] === c.id}
        onclick={() => set(key, c.id)}
      >
        <span class="size-3 rounded-full border" style:background={c.css}></span>{c.name}
      </Button>
    {/each}
  </div>
{/snippet}

{#snippet knobs(list: Knob[])}
  <div class="grid gap-x-6 gap-y-4 sm:grid-cols-2">
    {#each list as knob (knob.key)}
      <div class="flex flex-col gap-1.5">
        <div class="flex items-baseline justify-between text-xs">
          <span>{knob.label}</span>
          <span
            class={[
              'tabular-nums',
              values[knob.key] === DEFAULTS[knob.key]
                ? 'text-muted-foreground'
                : 'text-foreground font-semibold',
            ]}>{values[knob.key]} {knob.unit}</span
          >
        </div>
        <Slider
          type="single"
          value={values[knob.key]}
          onValueChange={(v: number) => set(knob.key, v)}
          min={knob.min}
          max={knob.max}
          step={knob.step}
          aria-label={knob.label}
        />
      </div>
    {/each}
  </div>
{/snippet}

<div class="bg-background text-foreground flex min-h-dvh flex-col lg:h-dvh">
  <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
    <h1 class="text-base font-semibold">Check-off lab</h1>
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
    <div class="flex items-center gap-1" role="group" aria-label="Speed">
      {#each SPEEDS as s (s)}
        <Button
          size="sm"
          variant={speed === s ? 'secondary' : 'ghost'}
          class="h-7 px-2 tabular-nums"
          onclick={() => setSpeed(s)}>{s}×</Button
        >
      {/each}
    </div>
    <div class="flex items-center gap-2">
      <Switch
        id="done-dark"
        checked={dark}
        onCheckedChange={(v) => {
          dark = v;
          reload();
        }}
      />
      <Label for="done-dark" class="text-xs">Dark</Label>
    </div>
    <Button size="sm" variant="ghost" class="ml-auto h-7" href="/">Back to the app</Button>
  </header>

  <div class={['flex flex-1 flex-col gap-6 p-4', device === 'phone' && 'lg:min-h-0 lg:flex-row']}>
    <LabStage
      {loads}
      viewport={device}
      crop={320}
      cropAt={0}
      bind:frame
      onload={apply}
      testid="done-stage"
    />

    <aside class="flex min-w-0 flex-1 flex-col gap-6 pb-8 lg:overflow-y-auto">
      <div class="flex flex-wrap items-center gap-2">
        <Button size="sm" class="h-8" onclick={checkOne} data-testid="done-check"
          >Check off a task</Button
        >
        <Button size="sm" variant="outline" class="h-8" onclick={flashOne} data-testid="done-flash"
          >Light up a row</Button
        >
        <Button size="sm" variant="ghost" class="h-8" onclick={reload}>Reset tasks</Button>
      </div>

      <div class="flex flex-wrap items-center gap-1" role="group" aria-label="Presets">
        <span class="text-muted-foreground mr-1 text-xs font-medium">Presets</span>
        {#each Object.keys(PRESETS) as name (name)}
          <Button
            size="sm"
            variant={preset === name ? 'default' : 'outline'}
            class="h-7 px-2"
            onclick={() => pick(name)}
            data-testid="done-preset">{name}</Button
          >
        {/each}
      </div>

      <section class="flex flex-col gap-4">
        <div class="flex items-baseline justify-between gap-2">
          <h2 class="text-sm font-semibold">Checking off</h2>
          <span class="text-muted-foreground text-xs tabular-nums"
            >moves to Completed after {total} ms</span
          >
        </div>
        {@render choices('Coming in', DONE_IN, 'doneIn')}
        {@render choices('Going', DONE_OUT, 'doneOut')}
        <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div class="flex items-center gap-2">
            <Switch id="done-pop" checked={values.pop} onCheckedChange={(v) => set('pop', v)} />
            <Label for="done-pop" class="text-xs">Checkbox bounces</Label>
          </div>
          {@render colors('doneColor')}
        </div>
        {@render knobs(DONE_KNOBS)}
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="text-sm font-semibold">Lighting up a row</h2>
        <p class="text-muted-foreground -mt-2 text-xs">
          When a task's card closes back into its row, or a task was just added: the row is lit so
          the eye finds it again. Open a task in the app and close it, add one, or use Light up a
          row.
        </p>
        {@render choices('Style', FLASH, 'flash')}
        {@render colors('flashColor')}
        {@render knobs(FLASH_KNOBS)}
      </section>

      <section class="flex flex-col gap-2">
        <div class="flex items-center gap-2">
          <h2 class="text-sm font-semibold">What changed</h2>
          <Button size="sm" variant="outline" class="h-7" onclick={copy}
            >{copied ? 'Copied' : 'Copy'}</Button
          >
          <Button size="sm" variant="ghost" class="h-7" onclick={() => pick("App's")}
            >Back to the app's</Button
          >
        </div>
        <pre
          class="bg-muted overflow-x-auto rounded-md p-3 text-xs"
          data-testid="done-summary">{summary}</pre>
        <p class="text-muted-foreground text-xs">
          The app here is the real one on demo data (no server). Your values stay in this browser;
          copy them into a task to have them built in.
        </p>
      </section>
    </aside>
  </div>
</div>
