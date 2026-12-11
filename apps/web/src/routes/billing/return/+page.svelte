<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { Button } from '#lib/components/ui/button/index.js';
  import { getMe } from '#lib/api.js';
  import { m } from '#lib/i18n.js';

  /**
   * Where the payment page sends someone back to. Its redirect proves nothing, so this asks the
   * server for the plan until the provider's webhook has set it (a minute at most). In a browser
   * without the app's session (the Android app pays in the browser) it just says to go back.
   */
  let state = $state<'waiting' | 'done' | 'elsewhere' | 'slow'>('waiting');
  let timer: ReturnType<typeof setInterval> | undefined;

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    const until = Date.now() + 60_000;
    const check = async () => {
      const me = await getMe().catch(() => null);
      if (!me) state = 'elsewhere';
      else if (me.plan?.syncs) state = 'done';
      else if (Date.now() > until) state = 'slow';
      else return;
      clearInterval(timer);
    };
    void check();
    timer = setInterval(() => void check(), 2000);
  });
  onDestroy(() => clearInterval(timer));
</script>

<svelte:head><title>{m.billing_return_title()}</title></svelte:head>

<main
  class="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-5 py-10 text-center"
  data-testid="billing-return"
  data-state={state}
>
  {#if state === 'waiting'}
    <div
      class="border-muted border-t-foreground mx-auto size-6 rounded-full border-2 motion-safe:animate-spin"
      aria-hidden="true"
    ></div>
    <h1 class="text-lg font-semibold">{m.billing_return_title()}</h1>
    <p class="text-muted-foreground text-sm">{m.billing_return_desc()}</p>
  {:else if state === 'done'}
    <h1 class="text-lg font-semibold">{m.billing_return_done()}</h1>
    <p class="text-muted-foreground text-sm">{m.billing_return_done_desc()}</p>
  {:else if state === 'elsewhere'}
    <p class="text-sm">{m.billing_return_elsewhere()}</p>
  {:else}
    <p class="text-muted-foreground text-sm">{m.billing_return_slow()}</p>
  {/if}
  {#if state !== 'elsewhere'}
    <Button
      href={resolve('/[...path]', { path: '' })}
      variant={state === 'done' ? 'default' : 'outline'}>{m.billing_return_app()}</Button
    >
  {/if}
</main>
