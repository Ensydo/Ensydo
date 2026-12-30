<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { replaceState } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Select from '#lib/components/ui/select/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { drawDiagram, sanitizeSvg } from '#lib/diagram-render.js';
  import type { Recording } from '#lib/motion-lab/probe.js';
  import RecordingView from '#lib/motion-lab/RecordingView.svelte';
  import {
    ACTION_LABELS,
    ALL_SCENARIOS,
    VIEWPORTS,
    actionsFor,
    scenarioById,
    type MotionAction,
  } from '#lib/motion-lab/scenarios.js';
  import type { MotionStage } from '#lib/motion-lab/stage.js';
  import { STAGE_NAME } from '#lib/motion-lab/stage-env.js';

  /**
   * The motion lab (docs/motion.md): the real app on demo data in a frame (the
   * stage), with its animations slowed down, paused or stepped, the scenario's actions on buttons,
   * and the probe recording each action frame by frame.
   */

  const SPEEDS = [
    [1, '1×'],
    [0.5, '½'],
    [0.25, '¼'],
    [0.1, '1/10'],
    [0.05, '1/20'],
    [0.02, '1/50'],
  ] as const;
  const SPEED_KEY = 'motion-lab:speed';
  const THEME_KEY = 'motion-lab:theme';

  let scenarioId = $state(page.url.searchParams.get('scenario'));
  const scenario = $derived(scenarioById(scenarioId));
  const viewport = $derived(scenario.size ?? VIEWPORTS[scenario.viewport]);

  let speed = $state(1);
  let dark = $state(false);
  let record = $state(true);
  let paused = $state(false);
  let busy = $state(false);
  let stage = $state<MotionStage | null>(null);
  /** Why the stage didn't come up */
  let failed = $state<string | null>(null);
  let frame = $state<HTMLIFrameElement | null>(null);
  let holderWidth = $state(0);
  let loads = $state(0);
  let recordings = $state.raw<Recording[]>([]);
  let shown = $state(0);

  const scale = $derived(holderWidth ? Math.min(1, holderWidth / viewport.width) : 1);

  onMount(() => {
    // The app's outline from app.html, which only the app itself takes down.
    document.getElementById('boot-shell')?.remove();
    // For e2e/diagram-security.spec.ts, which needs any page with these two on it: the real path a
    // description's diagram is drawn by.
    Object.assign(window, { diagramProbe: { drawDiagram, sanitizeSvg } });
    try {
      speed = Number(localStorage.getItem(SPEED_KEY)) || 1;
      dark =
        (localStorage.getItem(THEME_KEY) ??
          (document.documentElement.classList.contains('dark') ? 'dark' : 'light')) === 'dark';
    } catch {
      // Defaults.
    }
    configure();
    loads++;
  });

  /** What the stage reads when it boots (stage-env.ts) */
  function configure() {
    window.motionLabConfig = {
      scenario: scenario.id,
      speed,
      theme: dark ? 'dark' : 'light',
    };
  }

  /** Boots the stage again: fresh demo data, the scenario's list and settings. */
  function reset() {
    stage = null;
    paused = false;
    configure();
    loads++;
  }

  /** The stage booted: its API, once the demo data shows. */
  async function attach() {
    const win = frame?.contentWindow;
    if (!win) return;
    failed = null;
    // A frame the browser refused (the server's frame-ancestors) is another origin's error page:
    // reading it throws.
    const read = () => {
      try {
        return win.motionStage ?? null;
      } catch {
        return undefined;
      }
    };
    const start = performance.now();
    let found = read();
    while (found === null && performance.now() - start < 20_000) {
      await new Promise((r) => setTimeout(r, 50));
      found = read();
    }
    if (!found) {
      failed =
        found === undefined
          ? 'The browser refused to show the app in this frame (the server forbids framing it).'
          : 'The app in the frame didn’t start within 20 seconds.';
      return;
    }
    await found.ready;
    found.setSpeed(speed);
    stage = found;
  }

  function setSpeed(next: number) {
    speed = next;
    try {
      localStorage.setItem(SPEED_KEY, String(next));
    } catch {
      // Not remembered.
    }
    configure();
    stage?.setSpeed(next);
  }

  function setDark(next: boolean) {
    dark = next;
    try {
      localStorage.setItem(THEME_KEY, next ? 'dark' : 'light');
    } catch {
      // Not remembered.
    }
    reset();
  }

  function pickScenario(id: string) {
    recordings = [];
    // In the address, so a reload or a shared link opens it again.
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved, with a query added
    replaceState(`${resolve('/dev/motion')}?scenario=${encodeURIComponent(id)}`, {});
    scenarioId = id;
    reset();
  }

  async function run(action: MotionAction) {
    if (!stage || busy) return;
    busy = true;
    try {
      if (paused) togglePause();
      if (record) stage.probe.start(ACTION_LABELS[action]);
      await stage.act(action);
      if (record) {
        const rec = await stage.probe.stop();
        recordings = [rec, ...recordings].slice(0, 12);
        shown = 0;
      } else await stage.settled();
    } finally {
      busy = false;
    }
  }

  async function runSequence() {
    for (const action of scenario.sequence) await run(action);
  }

  function togglePause() {
    if (!stage) return;
    paused = !paused;
    if (paused) stage.pause();
    else stage.resume();
  }

  const findingsCount = (r: Recording) => r.findings.length;
</script>

<svelte:head><title>Motion lab</title></svelte:head>

<div class="bg-background text-foreground min-h-dvh">
  <header
    class="bg-background sticky top-0 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2"
  >
    <h1 class="text-base font-semibold">Motion lab</h1>

    <Select.Root type="single" value={scenario.id} onValueChange={(v) => v && pickScenario(v)}>
      <Select.Trigger class="w-52" data-testid="motion-scenario">{scenario.title}</Select.Trigger>
      <Select.Content>
        {#each ALL_SCENARIOS as s (s.id)}
          <Select.Item value={s.id} label={s.title}>{s.title}</Select.Item>
        {/each}
      </Select.Content>
    </Select.Root>

    <div class="flex items-center gap-1" role="group" aria-label="Animation speed">
      <span class="text-muted-foreground mr-1 text-xs">Speed</span>
      {#each SPEEDS as [value, label] (value)}
        <Button
          size="sm"
          variant={speed === value ? 'default' : 'outline'}
          class="h-7 px-2 tabular-nums"
          onclick={() => setSpeed(value)}
          data-testid="motion-speed-{value}">{label}</Button
        >
      {/each}
    </div>

    <div class="flex items-center gap-1">
      <Button size="sm" variant="outline" class="h-7" onclick={togglePause} disabled={!stage}>
        {paused ? 'Resume' : 'Pause'}
      </Button>
      <Button
        size="sm"
        variant="outline"
        class="h-7"
        title="Moves paused animations on by one frame (16 ms of their time)"
        onclick={() => stage?.step(16)}
        disabled={!paused}>Step</Button
      >
      <Button size="sm" variant="outline" class="h-7" onclick={reset} data-testid="motion-reset"
        >Reset</Button
      >
    </div>

    <div class="flex items-center gap-4">
      <div class="flex items-center gap-2">
        <Switch id="motion-dark" checked={dark} onCheckedChange={setDark} />
        <Label for="motion-dark" class="text-xs">Dark</Label>
      </div>
      <div class="flex items-center gap-2">
        <Switch id="motion-record" bind:checked={record} />
        <Label for="motion-record" class="text-xs">Record</Label>
      </div>
    </div>

    <Button size="sm" variant="ghost" class="ml-auto h-7" href="/">Back to the app</Button>
  </header>

  <div class="flex flex-col gap-6 p-4 xl:flex-row xl:items-start">
    <div class="min-w-0 flex-1" bind:clientWidth={holderWidth} style:max-width="{viewport.width}px">
      <div
        class="relative overflow-hidden rounded-xl border shadow-sm"
        style:width="{viewport.width * scale}px"
        style:height="{viewport.height * scale}px"
      >
        {#key loads}
          {#if loads}
            <iframe
              bind:this={frame}
              name={STAGE_NAME}
              src="/?motion-stage"
              title="Stage"
              class="bg-background absolute top-0 left-0 origin-top-left border-0"
              style:width="{viewport.width}px"
              style:height="{viewport.height}px"
              style:transform="scale({scale})"
              onload={attach}
              data-testid="motion-stage"
            ></iframe>
          {/if}
        {/key}
        {#if !stage}
          <div
            class="bg-background/70 text-muted-foreground absolute inset-0 grid place-items-center text-sm"
          >
            {#if failed}
              <p class="max-w-sm p-4 text-center" data-testid="motion-stage-failed">
                {failed} Try Reset.
              </p>
            {:else}
              Setting the stage…
            {/if}
          </div>
        {/if}
      </div>
      <p class="text-muted-foreground mt-2 text-xs">
        {viewport.width}×{viewport.height}{scale < 1
          ? `, shown at ${Math.round(scale * 100)} %`
          : ''}. The stage is the real app on demo data: no server, its own database and settings.
      </p>
    </div>

    <aside class="flex w-full flex-col gap-5 xl:w-[640px] xl:shrink-0">
      <section class="flex flex-col gap-2">
        <h2 class="font-medium">{scenario.title}</h2>
        <p class="text-muted-foreground text-sm">{scenario.note}</p>
        <p class="text-muted-foreground text-sm">
          Task: <span class="text-foreground">{scenario.task}</span> · other row:
          <span class="text-foreground">{scenario.other}</span>
        </p>
        <div class="flex flex-wrap gap-2">
          {#each actionsFor(scenario.viewport) as action (action)}
            <Button
              size="sm"
              variant="outline"
              disabled={!stage || busy}
              onclick={() => run(action)}
              data-testid="motion-action-{action}">{ACTION_LABELS[action]}</Button
            >
          {/each}
          <Button size="sm" disabled={!stage || busy} onclick={runSequence}>
            Run the sequence
          </Button>
        </div>
        <p class="text-muted-foreground text-xs">
          Sequence: {scenario.sequence.map((a) => ACTION_LABELS[a]).join(' → ')}.
          {#if record && speed !== 1}
            Slowed down, code that waits on plain timers falls out of step: record at 1× for what
            people see.
          {/if}
        </p>
      </section>

      {#if recordings.length}
        <section class="flex flex-col gap-3" data-testid="motion-recordings">
          <div class="flex flex-wrap gap-1">
            {#each recordings as r, i (i)}
              <Button
                size="sm"
                variant={i === shown ? 'secondary' : 'ghost'}
                class="h-7 gap-1.5 px-2"
                onclick={() => (shown = i)}
              >
                {r.action}
                <span
                  class={[
                    'rounded px-1 text-xs',
                    findingsCount(r)
                      ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
                  ]}>{findingsCount(r) || '✓'}</span
                >
              </Button>
            {/each}
            <Button size="sm" variant="ghost" class="h-7" onclick={() => (recordings = [])}
              >Clear</Button
            >
          </div>
          {#if recordings[shown]}
            <RecordingView recording={recordings[shown]!} focus={[scenario.task, scenario.other]} />
          {/if}
        </section>
      {/if}
    </aside>
  </div>
</div>
