<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { m } from '#lib/i18n.js';

  // Where Support Ensydo goes by default (SUPPORT_URL): a placeholder until support is set up.
  onMount(() => document.getElementById('boot-shell')?.remove());
</script>

<svelte:head><title>{m.support_page_title()}</title></svelte:head>

<main
  class="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-5 py-10"
  data-testid="support-page"
>
  <h1 class="text-2xl font-semibold">{m.support_page_title()}</h1>
  <p class="text-muted-foreground">{m.support_page_desc()}</p>
  <a
    class="text-muted-foreground text-sm underline underline-offset-2"
    href={resolve('/[...path]', { path: '' })}>{m.privacy_to_app()}</a
  >
</main>
