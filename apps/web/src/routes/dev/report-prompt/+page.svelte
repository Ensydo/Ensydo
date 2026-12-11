<script lang="ts">
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import LabStage from '#lib/components/dev/LabStage.svelte';

  /**
   * The report prompt lab (8hkzzCvi): with Send diagnostics off, something going wrong asks once
   * "Send a report?" of that one error. The real app on demo data (the motion lab's stage); the
   * buttons make a real part crash, throw an error nobody catches, or fail a save, so the card
   * shows where it would in the app. Nothing is sent from the stage: it has no server.
   */

  const THEME_KEY = 'report-prompt-lab:theme';
  let dark = $state(false);
  let desktop = $state(false);
  let loads = $state(0);
  let frame = $state<HTMLIFrameElement | null>(null);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    try {
      dark = localStorage.getItem(THEME_KEY) === 'dark';
    } catch {
      // Light.
    }
    reload();
  });

  function reload() {
    window.motionLabConfig = {
      scenario: desktop ? 'list' : 'phone-list',
      speed: 1,
      theme: dark ? 'dark' : 'light',
      prefs: {},
    };
    loads++;
  }

  /** The stage's window, its "asked this session" forgotten so every try asks again */
  function stage() {
    const win = frame?.contentWindow as (Window & typeof globalThis) | null | undefined;
    win?.sessionStorage.removeItem('ensydo:report-asked');
    return win;
  }

  const TRIES = [
    {
      label: 'A part crashes',
      desc: 'The task list throws while it builds: the card with Send report.',
      run: () =>
        stage()?.dispatchEvent(
          new CustomEvent('ensydo:crash-test', { detail: { where: 'list', in: 'effect' } }),
        ),
    },
    {
      label: 'An error nobody catches',
      desc: 'A bug in a button’s code: the same toast.',
      run: () => {
        const win = stage();
        if (!win) return;
        const error = new win.TypeError("Cannot read properties of undefined (reading 'due')");
        win.dispatchEvent(new win.ErrorEvent('error', { error, message: error.message }));
      },
    },
    {
      label: 'A change isn’t saved',
      desc: 'The same card in its own words (“Your last change wasn’t saved”), with no banner; it stays until it’s answered.',
      run: () => stage()?.motionStage?.notSaved(),
    },
  ];

  function setDark(next: boolean) {
    dark = next;
    try {
      localStorage.setItem(THEME_KEY, next ? 'dark' : 'light');
    } catch {
      // Not remembered.
    }
    reload();
  }
</script>

<svelte:head><title>Report prompt lab</title></svelte:head>

<div class="bg-background text-foreground flex min-h-dvh flex-col lg:h-dvh">
  <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
    <h1 class="text-base font-semibold">Report prompt lab</h1>
    <div class="flex items-center gap-1" role="group" aria-label="Device">
      {#each [false, true] as d (d)}
        <Button
          size="sm"
          variant={desktop === d ? 'secondary' : 'ghost'}
          class="h-7 px-2"
          onclick={() => {
            desktop = d;
            reload();
          }}>{d ? 'Desktop' : 'Phone'}</Button
        >
      {/each}
    </div>
    <div class="flex items-center gap-2">
      <Switch id="report-prompt-dark" checked={dark} onCheckedChange={setDark} />
      <Label for="report-prompt-dark" class="text-xs">Dark</Label>
    </div>
    <Button size="sm" variant="ghost" class="ml-auto h-7" href="/">Back to the app</Button>
  </header>

  <div class="flex flex-1 flex-col gap-6 p-4 lg:min-h-0 lg:flex-row">
    {#key desktop}
      <LabStage
        {loads}
        bind:frame
        full
        viewport={desktop ? 'desktop' : 'phone'}
        testid="report-prompt-stage"
      />
    {/key}

    <aside class="flex min-w-0 flex-1 flex-col gap-4 pb-8 lg:overflow-y-auto">
      <section class="flex flex-col gap-2">
        <h2 class="text-sm font-semibold">Make something go wrong</h2>
        {#each TRIES as t (t.label)}
          <div class="flex flex-col gap-1">
            <Button size="sm" class="self-start" onclick={t.run}>{t.label}</Button>
            <p class="text-muted-foreground text-xs">{t.desc}</p>
          </div>
        {/each}
      </section>
      <section class="flex flex-col gap-2">
        <h2 class="text-sm font-semibold">Then</h2>
        <ol class="text-muted-foreground flex list-decimal flex-col gap-1.5 pl-5 text-sm">
          <li>
            A round card, at the top on phones (where the activity card shows), the pill at the
            bottom on desktops. It goes by itself after 10 s, its time a ring running down round the
            red disc. A finger or the pointer on it (or the keyboard in it) holds the time; swipe it
            away (up or sideways on phones, down or sideways on desktops). A failed save says what
            failed, has no timer and stays until it’s answered.
          </li>
          <li>
            Tap Send report: “Send a report?” opens (a sheet on phones, a dialog on desktops).
          </li>
          <li>Tap What’s in it: exactly what would be sent. No task details, ever.</li>
          <li>Send, Not now, or Don’t ask again (synced, for people who never want it).</li>
          <li>The same kind of error asks only once a session; at most three prompts a session.</li>
        </ol>
      </section>
      <p class="text-muted-foreground text-xs">
        The phone is the real app on demo data (no account, nothing kept) with Send diagnostics off.
        With diagnostics on, nothing asks: errors go out by themselves.
      </p>
    </aside>
  </div>
</div>
