<script lang="ts">
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { BASE_OVERRIDE, modelBase } from '#lib/meaning/base.js';
  import { embedChannel, ok } from '#lib/meaning/meaning.svelte.js';
  import { MODEL, downloadSize } from '#lib/meaning/model.js';
  import { isDesktop, isNative } from '#lib/native/platform.js';
  import { QUERIES, PASSAGES } from './texts.js';

  /**
   * Search by meaning's model on this device (n232y15P): where it downloads from, the download,
   * and how fast it runs here, in this app's own page (in the Android app: the real WebView, on
   * one thread, as the app ships; 56yL9sRm measured Chrome, isolated, on four). `?base=<url>`
   * downloads from another place than the server names, on this device from then on, search too
   * (`?base=` alone: the server's again).
   */
  const embed = embedChannel((p) => (progress = p));
  let base = $state<string | null>(null);
  let have = $state<boolean | null>(null);
  let progress = $state({ done: 0, total: downloadSize() });
  let busy = $state('');
  let error = $state('');
  let result = $state<Record<string, string | number> | null>(null);

  const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
  const where = isNative ? 'Android app' : isDesktop ? 'desktop app' : 'browser';

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    const given = new URL(location.href).searchParams.get('base');
    try {
      if (given === '') localStorage.removeItem(BASE_OVERRIDE);
      else if (given) localStorage.setItem(BASE_OVERRIDE, given);
    } catch {
      // No storage: this page only
    }
    void (async () => {
      base = (await modelBase()) ?? null;
      have = !!ok(await embed.ask({ t: 'have' })).have;
    })().catch((e: unknown) => (error = String(e)));
    return () => embed.end();
  });

  async function step<T>(what: string, f: () => Promise<T>): Promise<T | undefined> {
    busy = what;
    error = '';
    try {
      return await f();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = '';
    }
  }

  const download = () =>
    step('Downloading', async () => {
      ok(await embed.ask({ t: 'download', base: base! }));
      have = true;
    });

  const forget = () =>
    step('Removing', async () => {
      embed.end();
      ok(await embed.ask({ t: 'forget' }));
      embed.end();
      have = false;
      result = null;
    });

  const pct = (xs: number[], p: number) => {
    const s = [...xs].sort((a, b) => a - b);
    return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! * 10) / 10;
  };

  const time = async (texts: string[]) => {
    const out: number[] = [];
    for (const t of texts) {
      const t0 = performance.now();
      ok(await embed.ask({ t: 'embed', texts: [t] }));
      out.push(performance.now() - t0);
    }
    return out;
  };

  const run = () =>
    step('Measuring', async () => {
      // A fresh worker: the load is measured cold (files from the cache, session built).
      embed.end();
      const load = ok(await embed.ask({ t: 'load' }));
      await time(QUERIES.slice(0, 3));
      const q = await time([...QUERIES, ...QUERIES]);
      const p = await time(PASSAGES);
      const total = p.reduce((a, b) => a + b, 0);
      result = {
        where,
        'cross-origin isolated': String(isolated),
        threads: load.threads ?? 1,
        'load (ms)': Math.round(load.ms ?? 0),
        'query p50 (ms)': pct(q, 50),
        'query p95 (ms)': pct(q, 95),
        'passage (~160 words) p50 (ms)': pct(p, 50),
        'passages / s': Math.round((p.length / total) * 1000 * 10) / 10,
        cores: navigator.hardwareConcurrency,
        agent: navigator.userAgent,
      };
    });
</script>

<svelte:head><title>Search by meaning · dev</title></svelte:head>

<main class="mx-auto flex max-w-2xl flex-col gap-4 p-4 text-sm" data-testid="meaning-lab">
  <h1 class="text-lg font-semibold">Search by meaning: the model on this device</h1>
  <p class="text-muted-foreground">
    {MODEL.name}, int8, {Math.round(downloadSize() / 1e6)} MB to download. Runs in a worker on ONNX Runtime's
    WASM backend, here in the {where}{isolated
      ? ''
      : ', on one thread (not cross-origin isolated)'}.
  </p>
  <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
    <dt class="text-muted-foreground">Downloads from</dt>
    <dd class="break-all" data-testid="meaning-base">
      {base ?? 'nowhere: this server offers no model'}
    </dd>
    <dt class="text-muted-foreground">On this device</dt>
    <dd data-testid="meaning-have">{have === null ? '…' : have ? 'yes' : 'no'}</dd>
  </dl>
  <div class="flex flex-wrap gap-2">
    <Button size="sm" disabled={!!busy || !base || have !== false} onclick={download}>
      Download now
    </Button>
    <Button size="sm" disabled={!!busy || !have} onclick={run} data-testid="meaning-run">
      Measure
    </Button>
    <Button size="sm" variant="outline" disabled={!!busy || !have} onclick={forget}>
      Remove the model
    </Button>
  </div>
  {#if busy}
    <p data-testid="meaning-busy">
      {busy}…
      {#if busy === 'Downloading'}
        {Math.floor((100 * progress.done) / (progress.total || 1))}%
      {/if}
    </p>
  {/if}
  {#if error}<p class="text-destructive" data-testid="meaning-error">{error}</p>{/if}
  {#if result}
    <table class="w-full" data-testid="meaning-result">
      <tbody>
        {#each Object.entries(result) as [k, v] (k)}
          <tr class="border-b">
            <td class="text-muted-foreground py-1 pr-4">{k}</td>
            <td class="py-1 break-all" data-testid="meaning-{k.split(' ')[0]}">{v}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</main>
