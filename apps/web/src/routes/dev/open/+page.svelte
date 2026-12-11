<script lang="ts">
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Slider } from '#lib/components/ui/slider/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import LabStage from '#lib/components/dev/LabStage.svelte';
  import { KEYBOARD_TOP, type MotionAction } from '#lib/motion-lab/scenarios.js';
  import { STAGE_NAME, type StageConfig } from '#lib/motion-lab/stage-env.js';
  import { FLOAT_TUNE, type FloatDrag, type FloatRaise, type FloatTune } from '#lib/float-card.js';
  import type { FloatDecider } from '#lib/float-swipe.js';

  /**
   * Tuning the card a task opens in (2c, lib/float-card.ts; https://app.ensydo.com/t/XojOEfcW,
   * trt0NprP) on the real app and demo data, phones and desktops: its swipes (live), pace, a
   * board's size and the desktop's look. Only the stage changes.
   */

  /** Each list on a phone and on a desktop */
  const LISTS = [
    ['Agents', 'path-agents-middle', 'path-agents-desktop'],
    ['Groceries', 'phone-list', 'long'],
    ['Sections', 'phone-sections', 'sections'],
    ['Board', 'phone-board', 'board'],
  ] as const;
  const KEY = 'open-lab:v3';

  let max = $state(true);
  let desktop = $state(false);
  /** Desktops: full screen is the side panel (else the whole list pane) */
  let sidePanel = $state(true);
  /** Desktops: the list dims or steps back behind the card, as on phones */
  let dim = $state(false);
  /** Desktops: how the card stands out without the list dimming (lib/float-card.ts) */
  let raise = $state<FloatRaise>('both');
  const RAISES = [
    { id: 'both', name: 'Both', note: 'A deeper shadow, and the other rows fade back.' },
    { id: 'shadow', name: 'Shadow', note: 'A deeper shadow; the list stays as it is.' },
    {
      id: 'quiet',
      name: 'Rows fade',
      note: 'The other rows fade back while it’s open; the one under the pointer comes forward, a click opens it.',
    },
    { id: 'none', name: 'Neither', note: 'The card’s plain shadow, as in round 1.' },
  ] as const satisfies readonly { id: FloatRaise; name: string; note: string }[];
  let list = $state(0);
  /** The swipes' distances and speeds: the stage takes them as they change */
  let tune = $state<FloatTune>({ ...FLOAT_TUNE });
  /** The card's last drag on the stage, as it goes */
  let drag = $state<FloatDrag | null>(null);
  let dark = $state(false);
  let slow = $state(false);
  let loads = $state(0);
  let busy = $state(false);
  let typing = $state(false);
  let frame = $state<HTMLIFrameElement | null>(null);
  const actions = $derived<[MotionAction, string][]>([
    ['open', 'Open'],
    desktop ? ['close-escape', 'Escape'] : ['close-back', 'Back'],
    ['close-outside', 'Tap outside'],
    ['switch', desktop ? 'Click another row' : 'Tap another row'],
  ]);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as {
        max?: boolean;
        desktop?: boolean;
        list?: number;
        sidePanel?: boolean;
        dim?: boolean;
        raise?: string;
        tune2?: Partial<FloatTune>;
      } | null;
      if (typeof saved?.max === 'boolean') max = saved.max;
      if (typeof saved?.desktop === 'boolean') desktop = saved.desktop;
      if (typeof saved?.sidePanel === 'boolean') sidePanel = saved.sidePanel;
      if (typeof saved?.dim === 'boolean') dim = saved.dim;
      if (RAISES.some((r) => r.id === saved?.raise)) raise = saved!.raise as FloatRaise;
      if (typeof saved?.list === 'number' && LISTS[saved.list]) list = saved.list;
      for (const k of Object.keys(FLOAT_TUNE) as (keyof FloatTune)[]) {
        const v = saved?.tune2?.[k];
        if (typeof v === typeof FLOAT_TUNE[k]) Object.assign(tune, { [k]: v });
      }
    } catch {
      // The defaults.
    }
    dark = document.documentElement.classList.contains('dark');
    reload();
  });

  const config = (): StageConfig => ({
    scenario: LISTS[list]![desktop ? 2 : 1],
    speed: slow ? 0.25 : 1,
    theme: dark ? 'dark' : 'light',
    open: 'lift',
    floatMax: max,
    floatPanel: sidePanel,
    floatDim: dim,
    floatRaise: raise,
    floatTune: { ...tune },
  });

  function save() {
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({ max, desktop, list, sidePanel, dim, raise, tune2: tune }),
      );
    } catch {
      // Not remembered.
    }
  }

  /** The stage again with the list, theme and settings: they're read as it starts. */
  function reload() {
    window.motionLabConfig = config();
    typing = false;
    save();
    // An action still waiting on the old stage never finishes: its window is gone.
    busy = false;
    loads++;
  }

  const stage = () => frame?.contentWindow?.motionStage;
  const stageDoc = () => frame?.contentDocument ?? null;

  async function act(action: MotionAction) {
    const s = stage();
    if (!s || busy) return;
    busy = true;
    const load = loads;
    try {
      if (typing && action !== 'keyboard-up') await keyboard(false);
      await s.act(action);
      await s.settled();
    } finally {
      if (loads === load) busy = false;
    }
  }

  /** Types in the open card: its title takes the focus, and the keyboard comes (it shrinks the
   * stage's window, as a phone's does). Or it goes again. */
  async function keyboard(up: boolean) {
    const s = stage();
    const doc = stageDoc();
    if (!s || !doc) return;
    if (up) {
      const title = doc.querySelector<HTMLElement>(
        '[data-float-card] [data-detail-title], main [data-testid=inline-detail] [data-detail-title], [data-testid=task-sheet] [data-detail-title]',
      );
      if (!title) return;
      title.focus();
    } else (doc.activeElement as HTMLElement | null)?.blur?.();
    typing = up;
    await s.act(up ? 'keyboard-up' : 'keyboard-down');
  }

  /** The open card full screen: its ⤢ where it has one (desktops), else as a finger does it on a
   * phone, a slow swipe up from its title (phones have no ⤢ since VBFnoNnj). */
  async function fullScreen() {
    const s = stage();
    const doc = stageDoc();
    const win = frame?.contentWindow as (Window & typeof globalThis) | null | undefined;
    if (!s || !doc || !win || busy) return;
    const card = [...doc.querySelectorAll<HTMLElement>('[data-float-card]')].find(
      (c) => c.dataset.closing === undefined,
    );
    if (!card || card.dataset.state === 'full') return;
    const expand = card.querySelector<HTMLElement>('[data-testid=detail-expand]');
    if (expand) return expand.click();
    const title = card.querySelector('[data-detail-title]');
    if (!title) return;
    busy = true;
    const load = loads;
    try {
      if (typing) await keyboard(false);
      await swipeUp(win, title, card);
      await s.settled();
    } finally {
      if (loads === load) busy = false;
    }
  }

  /** A slow swipe up from the title, in the stage's window: past where full screen is (its top
   * up to the screen's), 8 px a frame, no flick. Touch and pointer events, as the stage's own
   * drags (lib/motion-lab/stage.ts `drag`). */
  async function swipeUp(win: Window & typeof globalThis, title: Element, card: HTMLElement) {
    const r = title.getBoundingClientRect();
    const x = r.left + Math.min(40, r.width / 2);
    // (Its first line: a long title runs on below the card's grip, where a drag scrolls instead.)
    const y0 = Math.max(r.top, card.getBoundingClientRect().top) + Math.min(20, r.height / 2);
    const by = Math.max(200, card.getBoundingClientRect().top + 80);
    const el = win.document.elementFromPoint(x, y0);
    if (!el) return;
    // (A finger's, whatever the lab's own pointer: a mouse only drags the card by its grip.)
    const pointerType = 'touch';
    const send = (type: string, y: number) => {
      const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y };
      el.dispatchEvent(
        new win.PointerEvent(type, {
          ...base,
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          pointerId: 1,
          pointerType,
          isPrimary: true,
        }),
      );
      const t = new win.Touch({ identifier: 1, target: el, clientX: x, clientY: y });
      const on = type === 'pointerup' ? [] : [t];
      const touch = { down: 'touchstart', move: 'touchmove', up: 'touchend' }[type.slice(7)]!;
      el.dispatchEvent(
        new win.TouchEvent(touch, { ...base, touches: on, targetTouches: on, changedTouches: [t] }),
      );
    };
    const nextFrame = () => new Promise((done) => win.requestAnimationFrame(done));
    send('pointerdown', y0);
    for (let d = 2; d <= by; d += d < 8 ? 2 : 8) {
      await nextFrame();
      send('pointermove', y0 - d);
    }
    await nextFrame();
    send('pointerup', y0 - by);
  }

  /** The stage as a page of its own: the whole screen, a real keyboard and real swipes. */
  function openAlone() {
    const url = `/?motion-stage&lab=${encodeURIComponent(JSON.stringify(config()))}`;
    const w = window.open('', '_blank');
    if (!w) return;
    // The stage boots in a window of this name (stage-env.ts); it keeps it as it navigates.
    w.name = STAGE_NAME;
    w.location.href = url;
  }

  /** A tune changed: the stage's next drag goes by it (no new stage) */
  function setTune<K extends keyof FloatTune>(k: K, v: FloatTune[K]) {
    tune[k] = v;
    window.motionLabConfig = config();
    const root = frame?.contentDocument?.documentElement;
    if (root) root.dataset.floatTune = JSON.stringify(tune);
    save();
  }
  function resetTune() {
    for (const k of Object.keys(FLOAT_TUNE) as (keyof FloatTune)[]) setTune(k, FLOAT_TUNE[k]);
  }

  // The card's drags on the stage, for the readout (its window is new with each load).
  $effect(() => {
    const f = frame;
    if (!f) return;
    let win: Window | null = null;
    const on = (e: Event) => (drag = (e as CustomEvent<FloatDrag>).detail);
    const attach = () => {
      win?.removeEventListener('float-drag', on);
      win = f.contentWindow;
      win?.addEventListener('float-drag', on);
      drag = null;
    };
    attach();
    f.addEventListener('load', attach);
    return () => {
      f.removeEventListener('load', attach);
      win?.removeEventListener('float-drag', on);
    };
  });

  const LANDING: Record<FloatDrag['to'], string> = {
    full: 'full screen',
    panel: 'side panel',
    card: 'card',
    closed: 'closed',
  };
  /** The ways a swipe let go decides where the card goes (lib/float-swipe.ts) */
  const DECIDERS = [
    {
      id: 'share',
      name: 'Share of the way',
      note: 'Today’s swipe to close, as tuned in /dev/swipe: past a share of the way to the next state, or flicked faster than a speed once past a little of it.',
    },
    {
      id: 'momentum',
      name: 'Momentum (iOS)',
      note: 'Where the card would come to rest if it slid on and slowed down like a scrolled list, then the state nearest that (Apple, “Designing Fluid Interfaces”, WWDC 2018). One number: how quickly it slows down.',
    },
    {
      id: 'material',
      name: 'Android',
      note: 'Android’s bottom sheet (Material): any fling up goes full screen, a fling down makes it the card, held still the nearest. It closes when, looking 0.1 s ahead at its speed, it’s more than half its height below where it rests, and it was flung or let go below the screen’s middle.',
    },
    {
      id: 'vaul',
      name: 'vaul (web)',
      note: 'The drawer many web apps use: its speed is the whole drag’s average. Above 2 px/ms all the way, above 0.4 px/ms one state on, else the nearest. Down from the card it closes above 0.4 px/ms or past 25 % of its height.',
    },
  ] as const satisfies readonly { id: FloatDecider; name: string; note: string }[];
  const decider = $derived(DECIDERS.find((d) => d.id === tune.decide) ?? DECIDERS[0]);

  /** pct: a share, shown and slid in %; rate: per ms */
  type Unit = 'pct' | 'px' | 'pxms' | 's' | 'rate' | 'times';
  type Row = {
    k: keyof FloatTune;
    label: string;
    min: number;
    max: number;
    step: number;
    unit: Unit;
  };
  const row = (
    ...[k, label, min, max, step, unit]: [keyof FloatTune, string, number, number, number, Unit]
  ): Row => ({ k, label, min, max, step, unit });
  /** The sliders of the way it decides, then the one for all of them */
  const ROWS = $derived<Row[]>([
    ...(tune.decide === 'share'
      ? [
          row(
            'up',
            desktop && sidePanel
              ? 'Card ↑ to the side panel, of the way'
              : 'Card ↑ to full screen, of the way up',
            10,
            90,
            5,
            'pct',
          ),
          row('down', 'Card ↓ to closed, of its height', 10, 90, 5, 'pct'),
          row('minimize', 'Full screen ↓ to card, of the way to its place', 10, 90, 5, 'pct'),
          row('fullClose', 'Full screen ↓ to closed, of the screen', 30, 95, 5, 'pct'),
          row('flick', 'A flick from', 0.2, 3, 0.05, 'pxms'),
          row('flickMin', '…once past, of the way', 0, 50, 1, 'pct'),
          row('flickClose', 'Full screen flicked ↓ closes from', 0.5, 5, 0.1, 'pxms'),
        ]
      : []),
    ...(tune.decide === 'momentum'
      ? [row('rate', 'Slowing down: speed kept each ms', 0.95, 0.999, 0.001, 'rate')]
      : []),
    ...(tune.decide === 'material'
      ? [
          row('hideAt', 'Closes past, of its height below its place', 10, 90, 5, 'pct'),
          row('hideFriction', 'Looking ahead at its speed', 0, 0.5, 0.01, 's'),
        ]
      : []),
    ...(tune.decide === 'vaul'
      ? [
          row('vaulFlick', 'A flick from (the whole drag’s average)', 0.1, 2, 0.05, 'pxms'),
          row('vaulHard', 'All the way from', 0.5, 5, 0.1, 'pxms'),
          row('vaulClose', 'Card ↓ to closed, of its height', 5, 90, 5, 'pct'),
        ]
      : []),
    row('grab', 'Title band: ↑ there moves the card', 0, 200, 5, 'px'),
    row('pace', 'Its animations take, of the app’s durations', 0.5, 3, 0.1, 'times'),
    ...(LISTS[list]?.[0] === 'Board'
      ? [row('boardMin', 'On a board, at least, of the screen', 0, 50, 5, 'pct')]
      : []),
  ]);
  function shown(r: Row, v: number) {
    if (r.unit === 'pct') return `${Math.round(v * 100)} %`;
    if (r.unit === 'px') return `${v} px`;
    if (r.unit === 'pxms') return `${v.toFixed(2)} px/ms`;
    if (r.unit === 's') return `${v.toFixed(2)} s`;
    if (r.unit === 'times') return `${v.toFixed(1)}×`;
    return v.toFixed(3);
  }
  /** On the slider's scale (shares in %), and back (rounded: no 2.0000000000000004) */
  const onScale = (r: Row, v: number) => (r.unit === 'pct' ? Math.round(v * 100) : v);
  function fromScale(r: Row, n: number) {
    if (r.unit === 'pct') return Math.round(n) / 100;
    if (r.unit === 'px') return Math.round(n);
    if (r.unit === 'rate') return Math.round(n * 1000) / 1000;
    return Math.round(n * 100) / 100;
  }

  function setSlow(on: boolean) {
    slow = on;
    stage()?.setSpeed(on ? 0.25 : 1);
  }
</script>

<svelte:head><title>Open a task lab</title></svelte:head>

<div class="bg-background text-foreground flex min-h-dvh flex-col lg:h-dvh">
  <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
    <h1 class="text-base font-semibold">Open a task</h1>
    <p class="text-muted-foreground text-sm">
      The card a task opens in, over its row: its swipes, pace and looks, phones and desktops.
    </p>
  </header>
  <div class="flex min-h-0 flex-1 flex-col lg:flex-row">
    <!-- The whole phone, also on a phone: the card is about what's around it. -->
    <LabStage
      {loads}
      bind:frame
      viewport={desktop ? 'desktop' : 'phone'}
      full
      testid="open-lab-stage"
    >
      {#snippet under(scale: number)}
        {#if typing && !desktop}
          <!-- Where the stage's window ends while its keyboard is up (KEYBOARD_TOP) -->
          <div
            class="absolute inset-x-0 bottom-0 grid grid-cols-10 content-start gap-1 bg-[#d4d6dc] p-1.5 dark:bg-[#2b2b2f]"
            style:top="{KEYBOARD_TOP * scale}px"
            aria-hidden="true"
          >
            {#each { length: 30 } as _, i (i)}
              <span
                class="h-[calc(var(--k)*42px)] rounded bg-white/90 dark:bg-white/15"
                style:--k={scale}
              ></span>
            {/each}
          </div>
        {/if}
      {/snippet}
    </LabStage>
    <div class="flex flex-col gap-5 overflow-y-auto p-4 lg:w-96">
      <section class="flex flex-col gap-2" aria-label="How it opens">
        <h2 class="text-sm font-medium">How it opens</h2>
        <div class="flex items-start gap-2 pt-1">
          <Switch
            id="open-max"
            checked={max}
            onCheckedChange={(on) => {
              max = on;
              reload();
            }}
          />
          <Label for="open-max" class="flex-col items-start gap-0.5 leading-snug">
            <span>At most half the screen (phones 60%), swipes</span>
            <span class="text-muted-foreground text-xs font-normal"
              >It opens no taller than half the screen (60% on phones); its text scrolls inside (see
              Swipes). Swipe it up: full screen. Down: closed. Full screen, down: a card again. Off:
              as tall as there’s room; a swipe up (or a desktop’s ⤢) still goes full screen.</span
            >
          </Label>
        </div>
      </section>
      <section class="flex flex-col gap-2" aria-label="Screen">
        <h2 class="text-sm font-medium">Screen</h2>
        <div class="flex flex-wrap gap-1" role="group" aria-label="Screen">
          {#each [false, true] as d (d)}
            <Button
              size="sm"
              variant={desktop === d ? 'secondary' : 'ghost'}
              aria-pressed={desktop === d}
              data-testid="open-lab-{d ? 'desktop' : 'phone'}"
              onclick={() => {
                desktop = d;
                reload();
              }}>{d ? 'Desktop' : 'Phone'}</Button
            >
          {/each}
          <Button size="sm" variant="outline" onclick={openAlone} data-testid="open-lab-alone"
            >Open on its own ↗</Button
          >
        </div>
        <p class="text-muted-foreground text-xs">
          On its own: the stage as a page of its own, with your phone’s real keyboard and swipes.
        </p>
        {#if desktop}
          <div class="flex items-start gap-2 pt-1">
            <Switch
              id="open-panel"
              checked={sidePanel}
              onCheckedChange={(on) => {
                sidePanel = on;
                reload();
              }}
            />
            <Label for="open-panel" class="flex-col items-start gap-0.5 leading-snug">
              <span>Full screen is the side panel</span>
              <span class="text-muted-foreground text-xs font-normal"
                >⤢ (or a drag up on its grip) moves the card into the side panel at the right, the
                list making room. Off: the card fills the list pane.</span
              >
            </Label>
          </div>
          <div class="flex items-start gap-2">
            <Switch
              id="open-dim"
              checked={dim}
              onCheckedChange={(on) => {
                dim = on;
                reload();
              }}
            />
            <Label for="open-dim" class="flex-col items-start gap-0.5 leading-snug">
              <span>The list dims behind it</span>
              <span class="text-muted-foreground text-xs font-normal"
                >As on phones, the list steps back under a scrim. Off: the list stays as it is.</span
              >
            </Label>
          </div>
          {#if !dim}
            <div class="flex flex-col gap-1">
              <span class="text-sm">It stands out by</span>
              <div class="flex flex-wrap gap-1" role="group" aria-label="It stands out by">
                {#each RAISES as r (r.id)}
                  <Button
                    size="sm"
                    variant={raise === r.id ? 'secondary' : 'ghost'}
                    aria-pressed={raise === r.id}
                    data-testid="open-lab-raise-{r.id}"
                    onclick={() => {
                      raise = r.id;
                      reload();
                    }}>{r.name}</Button
                  >
                {/each}
              </div>
              <p class="text-muted-foreground text-xs">
                {RAISES.find((r) => r.id === raise)?.note}
              </p>
            </div>
          {/if}
        {/if}
      </section>
      <section class="flex flex-col gap-2" aria-label="Try it">
        <h2 class="text-sm font-medium">Try it</h2>
        <p class="text-muted-foreground text-sm">
          Tap a task in the {desktop ? 'window' : 'phone'}, or use these (they tap for you).
        </p>
        <div class="flex flex-wrap gap-1">
          {#each actions as [action, label] (action)}
            <Button size="sm" variant="outline" disabled={busy} onclick={() => act(action)}
              >{label}</Button
            >
          {/each}
          <Button size="sm" variant="outline" disabled={busy} onclick={fullScreen}
            >Full screen ⤢</Button
          >
          {#if !desktop}
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              data-testid="open-lab-keyboard"
              onclick={() => keyboard(!typing)}
              >{typing ? 'Keyboard away' : 'Type (keyboard)'}</Button
            >
          {/if}
        </div>
      </section>
      <section class="flex flex-col gap-3" aria-label="Swipes" data-testid="open-lab-swipes">
        <div class="flex items-baseline justify-between gap-2">
          <h2 class="text-sm font-medium">Swipes</h2>
          <Button size="sm" variant="ghost" onclick={resetTune}>Reset</Button>
        </div>
        {#if !desktop}
          <h3 class="text-sm font-medium">Decides by</h3>
        {/if}
        <div class="flex flex-wrap gap-1" role="group" aria-label="Decides by">
          {#each DECIDERS as d (d.id)}
            <Button
              size="sm"
              variant={tune.decide === d.id ? 'secondary' : 'ghost'}
              aria-pressed={tune.decide === d.id}
              data-testid="open-lab-decide-{d.id}"
              onclick={() => {
                setTune('decide', d.id);
                drag = null;
              }}>{d.name}</Button
            >
          {/each}
        </div>
        <p class="text-muted-foreground text-sm" data-testid="open-lab-decide-note">
          {decider.note}
        </p>
        <p
          class="bg-muted/60 min-h-9 rounded-md px-2.5 py-2 text-sm tabular-nums"
          data-testid="open-lab-drag"
          aria-live="polite"
        >
          {#if drag}
            {drag.done ? 'Let go: ' : ''}{drag.from === 'full' ? 'Full screen' : 'Card'}
            {drag.dy < 0 ? '↑' : '↓'}
            {Math.abs(drag.dy)} px{drag.done ? ` · ${Math.abs(drag.v).toFixed(2)} px/ms` : ''} →
            <strong>{LANDING[drag.to]}</strong>
            {#if drag.why}<span class="text-muted-foreground">({drag.why})</span>{/if}
          {:else}
            <span class="text-muted-foreground">Drag the card: where it lands shows here.</span>
          {/if}
        </p>
        {#each ROWS as r (r.k)}
          {@const value = tune[r.k] as number}
          <div class="flex flex-col gap-2">
            <div class="flex items-baseline justify-between gap-2 text-sm">
              <span>{r.label}</span>
              <span
                class={[
                  'shrink-0 tabular-nums',
                  value === FLOAT_TUNE[r.k] ? 'text-muted-foreground' : 'font-semibold',
                ]}>{shown(r, value)}</span
              >
            </div>
            <Slider
              type="single"
              value={onScale(r, value)}
              onValueChange={(n: number) => setTune(r.k, fromScale(r, n))}
              min={r.min}
              max={r.max}
              step={r.step}
              aria-label={r.label}
            />
            {#if r.k === 'rate'}
              <p class="text-muted-foreground text-xs">
                A 1 px/ms flick carries it on {Math.round(value / (1 - value))} px. iOS scrolls with 0.998,
                its fast scrolling with 0.99.
              </p>
            {/if}
          </div>
        {/each}
        <div class="flex items-start gap-2">
          <Switch
            id="open-up-enlarges"
            checked={tune.upEnlarges}
            onCheckedChange={(on) => setTune('upEnlarges', on)}
          />
          <Label for="open-up-enlarges" class="flex-col items-start gap-0.5 leading-snug">
            <span>Up anywhere enlarges</span>
            <span class="text-muted-foreground text-xs font-normal"
              >A swipe up anywhere on the card makes it full screen first, its text too (Android’s
              and iOS’s sheets); the text scrolls once it’s full screen. Down still scrolls the text
              until it’s at its top.</span
            >
          </Label>
        </div>
        <div class="flex items-start gap-2">
          <Switch
            id="open-up-momentum"
            checked={tune.upMomentum}
            disabled={!tune.upEnlarges}
            onCheckedChange={(on) => setTune('upMomentum', on)}
          />
          <Label for="open-up-momentum" class="flex-col items-start gap-0.5 leading-snug">
            <span>…and keeps the fling</span>
            <span class="text-muted-foreground text-xs font-normal"
              >Swiped on up past full screen, the text scrolls under the same finger; let go
              mid-flick, it goes on scrolling and slows down, as a list does.</span
            >
          </Label>
        </div>
        <div class="flex items-start gap-2">
          <Switch
            id="open-scroll-first"
            checked={tune.scrollFirst}
            onCheckedChange={(on) => setTune('scrollFirst', on)}
          />
          <Label for="open-scroll-first" class="flex-col items-start gap-0.5 leading-snug">
            <span>Its text scrolls first</span>
            <span class="text-muted-foreground text-xs font-normal"
              >In the half-size card a swipe on the text scrolls it. The card moves when the text is
              at its top (↓) or its end (↑), from the title band (↑) or from its bottom row. Off:
              the card moves wherever it’s swiped; its text scrolls only full screen.</span
            >
          </Label>
        </div>
        <div class="flex items-start gap-2">
          <Switch
            id="open-buzz"
            checked={tune.buzz}
            onCheckedChange={(on) => setTune('buzz', on)}
          />
          <Label for="open-buzz" class="flex-col items-start gap-0.5 leading-snug">
            <span>Vibrate at each threshold</span>
            <span class="text-muted-foreground text-xs font-normal"
              >A short tick as a drag crosses one (the app’s, as today’s swipe to close). Android
              only: iPhones don’t let web pages vibrate.</span
            >
          </Label>
        </div>
        <p class="text-muted-foreground text-xs">
          Distances count from where the drag starts. Changes apply to the next drag, no reload.
        </p>
      </section>
      <section class="flex flex-col gap-2" aria-label="List">
        <h2 class="text-sm font-medium">List</h2>
        <div class="flex flex-wrap gap-1" role="group" aria-label="List">
          {#each LISTS as [label], i (label)}
            <Button
              size="sm"
              variant={list === i ? 'secondary' : 'ghost'}
              onclick={() => {
                list = i;
                reload();
              }}>{label}</Button
            >
          {/each}
        </div>
      </section>
      <section class="flex flex-col gap-3">
        <div class="flex items-center gap-2">
          <Switch id="open-slow" checked={slow} onCheckedChange={(on) => setSlow(on)} />
          <Label for="open-slow">Slow motion (¼)</Label>
        </div>
        <div class="flex items-center gap-2">
          <Switch
            id="open-dark"
            checked={dark}
            onCheckedChange={(on) => {
              dark = on;
              reload();
            }}
          />
          <Label for="open-dark">Dark</Label>
        </div>
      </section>
    </div>
  </div>
</div>
