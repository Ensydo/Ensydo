<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { cn } from '#lib/utils.js';
  import { appVersion } from './version.svelte.js';

  /** The version under the sections. Five taps show or hide Developer (on this device). */
  let { class: cls, onhidden }: { class: string; onhidden?: () => void } = $props();

  let taps: number[] = [];
  function tap() {
    const now = Date.now();
    taps = [...taps.filter((t) => now - t < 2000), now];
    if (taps.length < 5) return;
    taps = [];
    prefs.devSettings.current = !prefs.devSettings.current;
    if (!prefs.devSettings.current) onhidden?.();
  }

  const web = $derived(
    __APP_TAG__
      ? `${__APP_TAG__} (${__APP_VERSION__})`
      : appVersion.served
        ? `${appVersion.served} (${__APP_VERSION__})`
        : __APP_VERSION__,
  );
</script>

<button
  type="button"
  class={cn('text-muted-foreground self-start text-xs', cls)}
  data-testid="app-version"
  onclick={tap}
>
  {m.app_version({ version: web })}
</button>
