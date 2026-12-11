<script lang="ts">
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import LabStage from '#lib/components/dev/LabStage.svelte';
  import type { FrameReport } from '#lib/motion-lab/frames.js';
  import type { MotionAction } from '#lib/motion-lab/scenarios.js';
  import type { MotionStage } from '#lib/motion-lab/stage.js';

  /**
   * Animations while other work runs (calm.ts, html[data-calm]): the real app on demo data, with
   * a sync landing during the motion or the editor not loaded yet, and every action's frames
   * measured. Current: as the app is; Calm: work that can wait, waits for the motion.
   */

  const KEY = 'calm-lab';
  type Variant = 'current' | 'calm';
  const VARIANTS: [Variant, string, string][] = [
    ['current', 'Not calm', 'Work runs whenever it comes, animations or not.'],
    [
      'calm',
      'Calm',
      'Work that can wait, waits until nothing moves: the editor’s code loads when the phone is idle, and a sync (and reading what it brought) waits for every animation, not only some. As the app is now.',
    ],
  ];
  const COLOURS: Record<Variant, string> = {
    current: 'var(--color-orange-500)',
    calm: 'var(--color-emerald-600)',
  };
  /** What can be tried: a scenario of the motion lab, and the actions that make one go */
  type Test = {
    id: string;
    label: string;
    scenario: string;
    actions: MotionAction[];
    cropAt?: number;
    once?: boolean;
  };
  const TESTS: Record<'phone' | 'desktop', Test[]> = {
    phone: [
      {
        id: 'open',
        label: 'Open and close a task',
        scenario: 'phone-list',
        actions: ['open', 'close-outside'],
        cropAt: 170,
      },
      {
        id: 'menu',
        label: 'The bar’s menu',
        scenario: 'phone-menus',
        actions: ['menu-places', 'menu-again'],
      },
      {
        id: 'check',
        label: 'Check off a task',
        scenario: 'phone-check',
        actions: ['check'],
        cropAt: 170,
        once: true,
      },
    ],
    desktop: [
      {
        id: 'open',
        label: 'Open and close a task',
        scenario: 'list',
        actions: ['open', 'close-escape'],
      },
      { id: 'check', label: 'Check off a task', scenario: 'check', actions: ['check'], once: true },
    ],
  };
  const NAMES: Partial<Record<MotionAction | 'tap', string>> = {
    open: 'Open',
    'close-outside': 'Close',
    'close-escape': 'Close',
    'menu-places': 'Menu open',
    'menu-again': 'Menu close',
    check: 'Check off',
    tap: 'Your tap',
  };
  /** Tasks a sync brings each time (written as a sync stores them, to another list) */
  const SYNC_COUNT = 30;

  let viewport = $state<'phone' | 'desktop'>('phone');
  let testId = $state('open');
  let variant = $state<Variant>('current');
  let sync = $state(true);
  /** A busy phone: the page's code blocked for a moment in the middle of every motion */
  let hog = $state(false);
  const HOG_AT_MS = 80;
  const HOG_MS = 300;
  /** Blocks the page's thread for `ms` (what a long task does: a sync's merge, a big render) */
  const block = (ms: number) => {
    const end = performance.now() + ms;
    while (performance.now() < end) {
      // Busy.
    }
  };
  let cold = $state(false);
  /** A task's details built ahead as the app starts (WarmCard; Calm only) */
  let warm = $state(true);
  /** A real account's amount of data, and a sync that goes through the app's real sync */
  let realistic = $state(true);
  /** The next sync, already pushed by the other device */
  let armed: Promise<void> = Promise.resolve();
  function arm() {
    if (stage && sync) armed = stage.prepareSync(SYNC_COUNT);
  }
  let rounds = $state(5);
  let loads = $state(0);
  let frame = $state<HTMLIFrameElement | null>(null);
  let stage = $state<MotionStage | null>(null);
  let busy = $state(false);
  /** Compare is playing: everything else waits */
  let comparing = $state(false);
  let status = $state('');

  type Result = FrameReport & {
    n: number;
    variant: Variant;
    action: string;
    sync: boolean;
    cold: boolean;
    hog: boolean;
  };
  let results = $state<Result[]>([]);
  let count = 0;

  const test = $derived(TESTS[viewport].find((t) => t.id === testId) ?? TESTS[viewport][0]!);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      if (saved.viewport === 'desktop' || saved.viewport === 'phone') viewport = saved.viewport;
      if (typeof saved.test === 'string') testId = saved.test;
      if (saved.variant === 'calm' || saved.variant === 'current') variant = saved.variant;
      if (typeof saved.sync === 'boolean') sync = saved.sync;
      if (typeof saved.cold === 'boolean') cold = saved.cold;
      if (typeof saved.warm === 'boolean') warm = saved.warm;
      if (typeof saved.hog === 'boolean') hog = saved.hog;
      if (VARIANTS.some(([v]) => v === saved.variant)) variant = saved.variant;
      if (typeof saved.realistic === 'boolean') realistic = saved.realistic;
    } catch {
      // Defaults.
    }
    reload();
  });

  function remember() {
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({
          viewport,
          test: testId,
          variant,
          sync,
          cold,
          warm,
          realistic,
          hog,
        }),
      );
    } catch {
      // Not remembered.
    }
  }
  /** A fresh stage (demo data, nothing loaded yet with `cold`); resolves once it's ready */
  let booted: (() => void) | null = null;
  function reload(v: Variant = variant) {
    stage = null;
    window.motionLabConfig = {
      scenario: test.scenario,
      speed: 1,
      calm: v !== 'current',
      coldEditor: cold,
      warm,
      realistic,
    };
    loads++;
    return new Promise<void>((resolve) => (booted = resolve));
  }
  async function attach() {
    apply();
    const win = frame?.contentWindow;
    for (let i = 0; i < 400 && !win?.motionStage; i++) await new Promise((r) => setTimeout(r, 50));
    const found = win?.motionStage;
    if (!found) return;
    await found.ready;
    stage = found;
    arm();
    listen(win!);
    booted?.();
    booted = null;
  }
  function apply(v: Variant = variant) {
    const root = frame?.contentDocument?.documentElement;
    if (!root) return;
    if (v !== 'current') root.dataset.calm = 'on';
    else delete root.dataset.calm;
  }
  /** Taps on the stage itself are measured too (from the finger lifting) */
  function listen(win: Window) {
    const measure = () => {
      if (busy || comparing || !stage) return;
      void run('tap', async () => {});
    };
    win.addEventListener('pointerup', measure, true);
    win.addEventListener('keydown', measure, true);
  }
  function pick(v: Variant) {
    variant = v;
    apply();
    remember();
  }
  function setViewport(v: 'phone' | 'desktop') {
    viewport = v;
    if (!TESTS[v].some((t) => t.id === testId)) testId = TESTS[v][0]!.id;
    remember();
    void reload();
  }
  function setTest(id: string) {
    testId = id;
    remember();
    void reload();
  }
  function setCold(next: boolean) {
    cold = next;
    remember();
    void reload();
  }
  function setWarm(next: boolean) {
    warm = next;
    remember();
    void reload();
  }
  function setHog(next: boolean) {
    hog = next;
    remember();
  }
  function setSync(next: boolean) {
    sync = next;
    remember();
    arm();
  }
  function setRealistic(next: boolean) {
    realistic = next;
    remember();
    void reload();
  }

  /** Measures `act` (with a sync landing meanwhile, if asked for) */
  async function run(action: string, act: () => Promise<void>, v: Variant = variant) {
    if (!stage) return;
    busy = true;
    try {
      // What the other device changed is on the server already: pulled as the action starts.
      if (sync) await armed;
      stage.frames.start();
      if (hog) setTimeout(() => block(HOG_MS), HOG_AT_MS);
      const landing = sync ? stage.syncBurst(SYNC_COUNT) : Promise.resolve();
      await act();
      const report = await stage.frames.stop();
      await landing;
      // A tap on nothing that moves: nothing to say.
      if (action === 'tap' && !report.frames) return;
      results = [...results, { ...report, n: ++count, variant: v, action, sync, cold, hog }];
    } finally {
      busy = false;
      arm();
    }
  }
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  async function play(v: Variant = variant) {
    for (const action of test.actions) {
      await run(action, () => stage!.act(action), v);
      await pause(400);
    }
  }
  async function once() {
    if (!stage || busy) return;
    if (cold) {
      status = 'Fresh start (editor not loaded)…';
      await reload();
      status = '';
    }
    await play();
  }
  /** Current and Calm in turn, `rounds` times each (a fresh stage each time when it must be) */
  async function compare() {
    if (!stage || busy || comparing) return;
    comparing = true;
    try {
      await compareRounds();
    } finally {
      comparing = false;
      status = '';
    }
  }
  async function compareRounds() {
    const fresh = cold || test.once;
    for (let r = 0; r < rounds; r++)
      for (const [v, label] of VARIANTS) {
        status = `${label}, round ${r + 1} of ${rounds}…`;
        if (fresh || r === 0) await reload(v);
        else apply(v);
        await pause(600);
        await play(v);
        // (The stage is kept busy by the loop: taps meanwhile aren't counted.)
      }
    apply();
    status = '';
  }

  const median = (xs: number[]) => {
    if (!xs.length) return 0;
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor((s.length - 1) / 2)]!;
  };
  const summary = $derived.by(() => {
    const groups: { action: string; v: Variant; list: Result[] }[] = [];
    for (const r of results) {
      if (r.action === 'tap') continue;
      let g = groups.find((x) => x.action === r.action && x.v === r.variant);
      if (!g) groups.push((g = { action: r.action, v: r.variant, list: [] }));
      g.list.push(r);
    }
    return groups.sort((a, b) => a.action.localeCompare(b.action) || a.v.localeCompare(b.v));
  });
  /** What this phone animates off the page's thread: boxes that keep moving while it's blocked */
  const PROBES = [
    ['transform', [{ transform: 'translateY(0)' }, { transform: 'translateY(40px)' }]],
    ['clip-path', [{ clipPath: 'inset(0 0 85% 0)' }, { clipPath: 'inset(0 0 0 0)' }]],
    ['opacity', [{ opacity: 1 }, { opacity: 0.1 }]],
    ['colour', [{ backgroundColor: 'rgb(220 38 38)' }, { backgroundColor: 'rgb(22 163 74)' }]],
    [
      'box-shadow',
      [{ boxShadow: '0 0 0 0 rgb(0 0 0 / 0.6)' }, { boxShadow: '0 0 0 14px rgb(0 0 0 / 0.6)' }],
    ],
  ] as const;
  function probe(node: HTMLElement, keyframes: readonly Keyframe[]) {
    const a = node.animate([...keyframes], {
      duration: 1200,
      iterations: Infinity,
      direction: 'alternate',
      easing: 'linear',
    });
    return { destroy: () => a.cancel() };
  }

  const label = (v: Variant) => VARIANTS.find(([x]) => x === v)?.[1] ?? v;
</script>

<svelte:head><title>Calm lab</title></svelte:head>

<div class="bg-background text-foreground flex min-h-dvh flex-col lg:h-dvh">
  <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
    <h1 class="text-base font-semibold">Calm lab</h1>
    <div class="flex items-center gap-1" role="group" aria-label="Screen">
      {#each [['phone', 'Phone'], ['desktop', 'Desktop']] as const as [v, l] (v)}
        <Button
          size="sm"
          variant={viewport === v ? 'default' : 'outline'}
          class="h-7 px-2.5"
          onclick={() => setViewport(v)}>{l}</Button
        >
      {/each}
    </div>
    <Button size="sm" variant="outline" class="h-7" onclick={() => void reload()}>Reset</Button>
    <Button size="sm" variant="ghost" class="ml-auto h-7" href="/">Back to the app</Button>
  </header>

  <div class="flex flex-1 flex-col gap-6 p-4 lg:min-h-0 lg:flex-row">
    <LabStage
      {loads}
      {viewport}
      crop={300}
      cropAt={test.cropAt}
      bind:frame
      onload={attach}
      testid="calm-stage"
    />

    <aside class="flex max-w-prose min-w-0 flex-col gap-3 overflow-y-auto pb-4 text-sm">
      <section class="flex flex-col gap-2 rounded-lg border p-3">
        <div class="flex flex-wrap gap-1" role="group" aria-label="Variant">
          {#each VARIANTS as [v, l] (v)}
            <Button
              size="sm"
              variant={variant === v ? 'default' : 'outline'}
              class="h-7 px-2.5"
              onclick={() => pick(v)}
              data-variant={v}
              ><span class="size-2 rounded-full" style:background={COLOURS[v]}></span>{l}</Button
            >
          {/each}
        </div>
        <p class="text-muted-foreground text-xs">
          {VARIANTS.find(([v]) => v === variant)?.[2]}
        </p>
        <div class="flex flex-col gap-2">
          <div class="flex items-center gap-2">
            <Switch id="calm-real" checked={realistic} onCheckedChange={setRealistic} />
            <Label for="calm-real" class="text-xs"
              >A real account’s size (~1,500 tasks) and a real sync from another device</Label
            >
          </div>
          <div class="flex items-center gap-2">
            <Switch id="calm-sync" checked={sync} onCheckedChange={setSync} />
            <Label for="calm-sync" class="text-xs"
              >A sync lands during each animation ({SYNC_COUNT} tasks)</Label
            >
          </div>
          <div class="flex items-center gap-2">
            <Switch id="calm-cold" checked={cold} onCheckedChange={setCold} />
            <Label for="calm-cold" class="text-xs"
              >The editor isn’t loaded yet (as right after the app starts)</Label
            >
          </div>
          <div class="flex items-center gap-2">
            <Switch id="calm-warm" checked={warm} onCheckedChange={setWarm} />
            <Label for="calm-warm" class="text-xs"
              >Calm builds a task’s details once, unseen, as the app starts (so the first opening is
              like the next ones)</Label
            >
          </div>
          <div class="flex items-center gap-2">
            <Switch id="calm-hog" checked={hog} onCheckedChange={setHog} />
            <Label for="calm-hog" class="text-xs"
              >A busy phone: the page’s code blocked for {HOG_MS} ms in the middle of every motion</Label
            >
          </div>
        </div>
      </section>

      <section class="flex flex-col gap-2 rounded-lg border p-3">
        <div class="flex flex-wrap gap-1" role="group" aria-label="What">
          {#each TESTS[viewport] as t (t.id)}
            <Button
              size="sm"
              variant={testId === t.id ? 'secondary' : 'ghost'}
              class="h-7 px-2.5"
              onclick={() => setTest(t.id)}>{t.label}</Button
            >
          {/each}
        </div>
        <div class="flex flex-wrap items-center gap-1">
          <Button size="sm" class="h-7" disabled={!stage || busy || comparing} onclick={once}
            >Play once</Button
          >
          <Button
            size="sm"
            variant="outline"
            class="h-7"
            disabled={!stage || busy || comparing}
            onclick={compare}
            data-testid="calm-compare"
            data-running={comparing ? '' : undefined}>Compare ×{rounds}</Button
          >
          {#each [3, 5, 10] as n (n)}
            <Button
              size="sm"
              variant={rounds === n ? 'secondary' : 'ghost'}
              class="h-7 px-2 tabular-nums"
              onclick={() => (rounds = n)}>{n}</Button
            >
          {/each}
          <Button size="sm" variant="ghost" class="h-7" onclick={() => (results = [])}>Clear</Button
          >
          <span class="text-muted-foreground text-xs">{stage ? status : 'Starting…'}</span>
        </div>
        <p class="text-muted-foreground text-xs">
          Tap the app yourself to feel it (each tap is measured too), or Play once. Compare plays it
          with Current and Calm in turn{cold || test.once
            ? ', starting the app fresh each time'
            : ''}.
          {#if test.once}Checking off uses the task up: Reset to do it again.{/if}
        </p>
      </section>

      <section class="flex flex-col gap-2 rounded-lg border p-3">
        <span class="font-medium">What this phone moves without the page</span>
        <div class="flex flex-wrap gap-4 pt-1">
          {#each PROBES as [name, keyframes] (name)}
            <div class="flex w-14 flex-col items-center gap-1">
              <div class="flex h-16 items-start">
                <div class="size-8 rounded bg-sky-600" use:probe={keyframes}></div>
              </div>
              <span class="text-muted-foreground text-[11px]">{name}</span>
            </div>
          {/each}
        </div>
        <div class="flex items-center gap-2">
          <Button size="sm" variant="outline" class="h-7" onclick={() => block(1500)}
            >Block the page for 1.5 s</Button
          >
        </div>
        <p class="text-muted-foreground text-xs">
          While the page is blocked, what keeps moving is drawn by the phone’s compositor; what
          stops needs the page’s code free. A card opening or closing uses transform, clip-path,
          opacity and colour.
        </p>
      </section>

      {#if summary.length}
        <section class="flex flex-col gap-2 rounded-lg border p-3" data-testid="calm-summary">
          <span class="font-medium">Typical (median)</span>
          <table class="text-xs tabular-nums">
            <thead class="text-muted-foreground">
              <tr>
                <th class="pr-3 text-left font-normal"></th>
                <th class="pr-3 text-left font-normal"></th>
                <th class="pr-3 text-right font-normal">Runs</th>
                <th class="pr-3 text-right font-normal">Start</th>
                <th class="pr-3 text-right font-normal">Dropped</th>
                <th class="pr-3 text-right font-normal">Worst</th>
                <th class="text-right font-normal">After</th>
              </tr>
            </thead>
            <tbody>
              {#each summary as g (g.action + g.v)}
                <tr>
                  <td class="pr-3">{NAMES[g.action as MotionAction] ?? g.action}</td>
                  <td class="pr-3 font-medium" style:color={COLOURS[g.v]}>{label(g.v)}</td>
                  <td class="pr-3 text-right">{g.list.length}</td>
                  <td class="pr-3 text-right">{median(g.list.map((r) => r.startMs))} ms</td>
                  <td class="pr-3 text-right">{median(g.list.map((r) => r.dropped))}</td>
                  <td class="pr-3 text-right">{median(g.list.map((r) => r.worstMs))} ms</td>
                  <td class="text-right">{median(g.list.map((r) => r.afterMs))} ms</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </section>
      {/if}

      {#if results.length}
        <section class="flex flex-col gap-2 rounded-lg border p-3">
          <span class="font-medium">Each run</span>
          <table class="text-xs tabular-nums">
            <thead class="text-muted-foreground">
              <tr>
                <th class="pr-2 text-left font-normal">#</th>
                <th class="pr-2 text-left font-normal"></th>
                <th class="pr-2 text-left font-normal"></th>
                <th class="pr-2 text-right font-normal">Start</th>
                <th class="pr-2 text-right font-normal">Frames</th>
                <th class="pr-2 text-right font-normal">Dropped</th>
                <th class="pr-2 text-right font-normal">Worst</th>
                <th class="text-right font-normal">After</th>
              </tr>
            </thead>
            <tbody>
              {#each [...results].reverse() as r (r.n)}
                <tr>
                  <td class="text-muted-foreground pr-2">{r.n}</td>
                  <td class="pr-2"
                    >{NAMES[r.action as MotionAction] ?? r.action}{r.sync ? ' · sync' : ''}{r.cold
                      ? ' · cold'
                      : ''}{r.hog ? ' · busy' : ''}</td
                  >
                  <td class="pr-2 font-medium" style:color={COLOURS[r.variant]}
                    >{label(r.variant)}</td
                  >
                  <td class="pr-2 text-right">{r.startMs}</td>
                  <td class="pr-2 text-right">{r.frames}</td>
                  <td class="pr-2 text-right" class:text-destructive={r.dropped > 2}>{r.dropped}</td
                  >
                  <td class="pr-2 text-right" class:text-destructive={r.worstMs > 3 * r.budgetMs}
                    >{r.worstMs}</td
                  >
                  <td class="text-right">{r.afterMs}</td>
                </tr>
              {/each}
            </tbody>
          </table>
          <p class="text-muted-foreground text-xs">
            Times in ms. <span class="font-medium">Start</span>: from the tap to the first frame
            where something moves (what the tap’s own work makes you wait).
            <span class="font-medium">Dropped</span>: screen refreshes missed while it moved ({results.at(
              -1,
            )?.budgetMs} ms each on this screen).
            <span class="font-medium">Worst</span>: the longest frame while it moved.
            <span class="font-medium">After</span>: the longest frame in the half second after it
            stopped, where Calm puts the work that waited (nothing moves then, so it isn’t seen).
          </p>
        </section>
      {/if}
    </aside>
  </div>
</div>
