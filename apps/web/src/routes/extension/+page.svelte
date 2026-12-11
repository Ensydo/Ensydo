<script lang="ts">
  import { resolve } from '$app/paths';
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { EXTENSION_FILES, STORE } from '#lib/extension-links.js';
  import { m } from '#lib/i18n.js';

  /**
   * The browser extension's page, to send people to (Apps & devices, Get started): the store
   * listing once there is one, until then the release's files with the steps to install them
   * (lib/extension-links.ts). This browser's first. Like /android, it doesn't start the app.
   */
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const firefox = /Firefox\//.test(ua);
  const phone = /Android|iPhone|iPad|iPod/.test(ua);
  const extensionsPage = /Edg\//.test(ua)
    ? 'edge://extensions'
    : typeof navigator !== 'undefined' && 'brave' in navigator
      ? 'brave://extensions'
      : 'chrome://extensions';

  onMount(() => document.getElementById('boot-shell')?.remove());
</script>

<svelte:head>
  <title>{m.ext_title()}</title>
</svelte:head>

{#snippet chromium()}
  <section class="flex flex-col gap-3" data-testid="extension-chromium">
    <h2 class="text-lg font-semibold">{m.ext_chromium()}</h2>
    {#if STORE.chrome}
      <Button href={STORE.chrome} size="lg" class="self-start" rel="noopener"
        >{m.ext_store_get({ browser: 'Chrome' })}</Button
      >
    {:else}
      <Button
        href={EXTENSION_FILES.chromium}
        size="lg"
        class="self-start"
        data-testid="extension-zip">{m.ext_download()}</Button
      >
      <ol class="text-muted-foreground list-decimal space-y-1.5 pl-5 text-sm">
        <li>{m.ext_chromium_step_unzip()}</li>
        <li>
          {m.ext_chromium_step_open({ page: extensionsPage })}
        </li>
        <li>{m.ext_chromium_step_load()}</li>
        <li>{m.ext_chromium_step_pin()}</li>
      </ol>
      <p class="text-muted-foreground text-sm">{m.ext_chromium_update()}</p>
    {/if}
  </section>
{/snippet}

{#snippet firefoxPart()}
  <section class="flex flex-col gap-3" data-testid="extension-firefox">
    <h2 class="text-lg font-semibold">{m.ext_firefox()}</h2>
    <Button
      href={STORE.firefox ?? EXTENSION_FILES.firefox}
      size="lg"
      class="self-start"
      rel="noopener"
      data-testid="extension-xpi"
      >{STORE.firefox ? m.ext_store_get({ browser: 'Firefox' }) : m.ext_download()}</Button
    >
    {#if !STORE.firefox}<p class="text-muted-foreground text-sm">{m.ext_firefox_steps()}</p>{/if}
  </section>
{/snippet}

<main
  class="mx-auto flex min-h-dvh max-w-xl flex-col gap-8 px-5 py-10 sm:px-8 sm:py-14"
  data-testid="extension-page"
>
  <header class="flex flex-col gap-2">
    <h1 class="text-2xl font-semibold">{m.ext_title()}</h1>
    <p class="text-muted-foreground">{m.ext_intro()}</p>
    {#if phone}
      <p class="text-sm">
        {m.ext_phone()}
        <a href={resolve('/android')} class="font-medium underline underline-offset-2"
          >{m.apps_android()}</a
        >
      </p>
    {/if}
  </header>

  {#if firefox}
    {@render firefoxPart()}
    {@render chromium()}
  {:else}
    {@render chromium()}
    {@render firefoxPart()}
  {/if}

  <a
    class="text-muted-foreground mt-4 text-sm underline underline-offset-2"
    href={resolve('/[...path]', { path: '' })}>{m.android_to_app()}</a
  >
</main>
