<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { Slider } from '#lib/components/ui/slider/index.js';
  import LabStage from '#lib/components/dev/LabStage.svelte';
  import { STAGE_NAME, type StageConfig } from '#lib/motion-lab/stage-env.js';
  import {
    COLOURS,
    PLUS_STYLES,
    isPlusKey,
    type PlusKey,
    DEFAULTS,
    GROUPS,
    PRESETS,
    cssVars,
    isColour,
    parse,
    shown,
    summary,
    type Colour,
    type Preset,
    type Values,
  } from './knobs.js';

  /**
   * The Pill plus lab (qmIbds9u): the
   * phone bar with Inbox · Today · Search · Browse in the pill and + a round button to its right,
   * the open item's oval sliding between them, stretching on the way. The bar as it ships is "As built"; the sliders restyle it live through the CSS
   * variables MobileNav reads. The real app on demo data on a phone (the motion lab's stage).
   */
  const THEME_KEY = 'pill-plus-lab:theme';
  const LANG_KEY = 'pill-plus-lab:lang';
  const TRY = [
    'Tap Today, then Inbox: the tint slides from one to the other, its front edge first, so it stretches on the way and settles on the button.',
    'Tap Browse or Search: it slides there while the card opens, and back as it closes. Tap fast between places: a tap mid-slide goes on from where it is.',
    'Tap +: a new task, as on main. Hold it for a note or a habit; drag it into the list to drop a task where you let go.',
    'Hold Inbox, Today or Search: pick what that place opens (as on main).',
  ];

  let dark = $state(false);
  let german = $state(false);
  let loads = $state(0);
  const VALUES_KEY = 'pill-plus-lab:values';
  const COLOUR_KEY = 'pill-plus-lab:colour';
  let values = $state<Values>({ ...DEFAULTS });
  let colour = $state<Colour>('grey');
  const PLUS_KEY = 'pill-plus-lab:plus';
  let plus = $state<PlusKey>('glow');
  function pickPlus(k: PlusKey) {
    plus = k;
    values = { ...values, ...PLUS_STYLES[k].values };
  }
  let frame = $state<HTMLIFrameElement | null>(null);
  let copied = $state('');
  /** The stored sliders read (onMount): saving starts only then, so it doesn't overwrite them */
  let restored = $state(false);
  const changes = $derived(summary(values, colour, plus));
  /** The preset the sliders match, if any */
  const preset = $derived(
    PRESETS.find(
      (p) =>
        p.colour === colour &&
        (p.plus ?? 'solid') === plus &&
        Object.keys(DEFAULTS).every((k) => p.values[k] === values[k]),
    )?.name ?? null,
  );
  function pick(p: Preset) {
    values = { ...p.values };
    colour = p.colour;
    plus = p.plus ?? 'solid';
  }

  /** The sliders' variables on the stage's page: its bar changes at once */
  function apply() {
    const root = frame?.contentDocument?.documentElement;
    if (!root) return;
    for (const [k, v] of Object.entries(cssVars(values, colour, plus)))
      if (v) root.style.setProperty(k, v);
      else root.style.removeProperty(k);
    // (The pill takes its round ends from its height, the tint its place: tell them.)
    frame?.contentWindow?.dispatchEvent(new Event('resize'));
  }
  $effect(() => {
    const snapshot = JSON.stringify(values);
    const hl = colour;
    const style = plus;
    apply();
    if (!restored) return;
    try {
      localStorage.setItem(VALUES_KEY, snapshot);
      localStorage.setItem(COLOUR_KEY, hl);
      localStorage.setItem(PLUS_KEY, style);
    } catch {
      // Not remembered.
    }
  });
  function set(name: string, value: number) {
    values = { ...values, [name]: value };
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(changes);
      copied = 'Copied';
    } catch {
      copied = 'Copy failed: select the text below';
    }
    setTimeout(() => (copied = ''), 2000);
  }

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    if (window.name === STAGE_NAME) window.name = '';
    try {
      dark =
        (localStorage.getItem(THEME_KEY) ??
          (document.documentElement.classList.contains('dark') ? 'dark' : 'light')) === 'dark';
      german = localStorage.getItem(LANG_KEY) === 'de';
      const raw = localStorage.getItem(VALUES_KEY);
      if (raw) values = parse(raw);
      const hl = localStorage.getItem(COLOUR_KEY);
      if (isColour(hl)) colour = hl;
      const style = localStorage.getItem(PLUS_KEY);
      if (isPlusKey(style)) plus = style;
    } catch {
      // The page's theme, English.
    }
    restored = true;
    if (location.hash === '#alone') {
      becomeStage();
      return;
    }
    reload();
  });

  /** What the stage boots with (stage-env.ts): the flag in its own storage */
  function config(): StageConfig {
    return {
      scenario: 'phone-pill-plus',
      speed: 1,
      theme: dark ? 'dark' : 'light',
      prefs: {
        ...(german ? { 'ensydo:language': 'de' } : {}),
      },
    };
  }
  function reload() {
    window.motionLabConfig = config();
    loads++;
  }
  function keep(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Not remembered.
    }
  }
  function setDark(next: boolean) {
    dark = next;
    keep(THEME_KEY, next ? 'dark' : 'light');
    reload();
  }
  function setGerman(next: boolean) {
    german = next;
    keep(LANG_KEY, next ? 'de' : 'en');
    reload();
  }
  /** The stage alone, in this tab, at the screen's own size (on a phone: full screen) */
  /**
   * A new tab with the app alone, the sliders and the + style as they are now. The lab opens there
   * (#alone): it reads them as stored, names its tab as the stage and becomes it (a tab opened by
   * the stage's name would be the lab's own frame, which has it).
   */
  function openAlone() {
    window.open(`${location.pathname}#alone`, '_blank');
  }
  /** This tab becomes the stage: the app alone, with a stylesheet of the sliders on its page */
  function becomeStage() {
    const vars = Object.entries(cssVars(values, colour, plus))
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}: ${v};`)
      .join(' ');
    const lab: StageConfig = { ...config(), css: `:root { ${vars} }` };
    window.name = STAGE_NAME;
    location.replace(
      `${resolve('/[...path]', { path: '' })}?motion-stage&lab=${encodeURIComponent(JSON.stringify(lab))}`,
    );
  }
</script>

<svelte:head><title>Pill plus lab</title></svelte:head>

<div class="bg-background text-foreground flex min-h-dvh flex-col lg:h-dvh">
  <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
    <h1 class="text-base font-semibold">Pill plus lab</h1>
    <div class="flex items-center gap-2">
      <Switch id="pill-plus-dark" checked={dark} onCheckedChange={setDark} />
      <Label for="pill-plus-dark" class="text-xs">Dark</Label>
    </div>
    <div class="flex items-center gap-2">
      <Switch id="pill-plus-de" checked={german} onCheckedChange={setGerman} />
      <Label for="pill-plus-de" class="text-xs">Deutsch</Label>
    </div>
    <Button size="sm" class="ml-auto h-7" onclick={openAlone} data-testid="pill-plus-alone"
      >Open in a new tab</Button
    >
    <Button size="sm" variant="ghost" class="h-7" href="/">Back to the app</Button>
  </header>

  <div class="flex flex-1 flex-col gap-6 p-4 lg:min-h-0 lg:flex-row">
    <LabStage {loads} crop={330} bind:frame onload={apply} testid="pill-plus-stage" />

    <aside class="flex min-w-0 flex-1 flex-col gap-4 pb-8 lg:overflow-y-auto">
      <section class="flex flex-col gap-2" data-testid="pill-plus-knobs">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="text-sm font-semibold">Presets</h2>
          <div class="flex flex-wrap items-center gap-1" role="group" aria-label="Presets">
            {#each PRESETS as p (p.name)}
              <Button
                size="sm"
                variant={preset === p.name ? 'secondary' : 'ghost'}
                class="h-7 px-2"
                data-testid="pill-plus-preset"
                onclick={() => pick(p)}>{p.name}</Button
              >
            {/each}
          </div>
          <Button size="sm" variant="secondary" class="h-7" onclick={copy}
            >{copied || 'Copy changes'}</Button
          >
        </div>
        <div class="flex flex-col gap-1.5 text-xs" data-testid="pill-plus-styles">
          <span class="font-semibold">+ style</span>
          <div class="flex flex-wrap items-center gap-1" role="group" aria-label="+ style">
            {#each Object.entries(PLUS_STYLES) as [key, st] (key)}
              <Button
                size="sm"
                variant={plus === key ? 'secondary' : 'ghost'}
                class="h-7 px-2"
                data-testid="pill-plus-style-{key}"
                onclick={() => pickPlus(key as PlusKey)}>{st.label}</Button
              >
            {/each}
          </div>
          <span class="text-muted-foreground">{PLUS_STYLES[plus].desc}</span>
        </div>
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span>Highlight colour</span>
          <div class="flex items-center gap-1" role="group" aria-label="Highlight colour">
            {#each Object.entries(COLOURS) as [key, c] (key)}
              <Button
                size="sm"
                variant={colour === key ? 'secondary' : 'ghost'}
                class="h-7 px-2"
                data-testid="pill-plus-colour-{key}"
                onclick={() => (colour = key as Colour)}>{c.label}</Button
              >
            {/each}
          </div>
          <span class="text-muted-foreground">(its strength: “Strength” below)</span>
        </div>
        <div class="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {#each GROUPS as group (group.title)}
            <div class="flex flex-col gap-3">
              <h3 class="text-muted-foreground text-xs font-semibold">{group.title}</h3>
              {#each group.knobs as knob (knob.name)}
                <div class="flex flex-col gap-1.5">
                  <div class="flex items-baseline justify-between gap-2 text-xs">
                    <span>{knob.label}</span>
                    <span
                      class={values[knob.name] === knob.value
                        ? 'text-muted-foreground tabular-nums'
                        : 'font-semibold tabular-nums'}>{shown(knob, values[knob.name]!)}</span
                    >
                  </div>
                  <Slider
                    type="single"
                    value={values[knob.name]}
                    onValueChange={(v: number) => set(knob.name, v)}
                    min={knob.min}
                    max={knob.max}
                    step={knob.step}
                  />
                </div>
              {/each}
            </div>
          {/each}
        </div>
        <pre
          class="bg-muted text-muted-foreground mt-1 rounded-md p-2 text-xs whitespace-pre-wrap">{changes}</pre>
      </section>
      <section class="flex flex-col gap-2">
        <h2 class="text-sm font-semibold">Things to try</h2>
        <ol class="text-muted-foreground flex list-decimal flex-col gap-1.5 pl-5 text-sm">
          {#each TRY as line (line)}<li>{line}</li>{/each}
        </ol>
      </section>
      <p class="text-muted-foreground text-xs">
        The phone is the real app on demo data (no account, nothing kept). “As built” is the bar as
        it ships. Pull down works with a finger (a phone, or touch emulation). “Open in a new tab”
        opens the app alone in a new tab, at your screen’s size (on a phone, the whole screen), with
        the sliders and the + style as they are at that moment. Changed them? Open it again.
      </p>
    </aside>
  </div>
</div>
