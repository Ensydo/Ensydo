<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';

  // Older read-only links are `/v/<token>#<secret>`; they're `/s/<token>` now
  // (1i6f9mqd, "s" for share). In the app, not the server: an installed app's service worker
  // answers every navigation itself. The secret after the `#` comes along.
  onMount(() => {
    const to = resolve('/s/[token]', { token: page.params.token ?? '' });
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved, plus the secret
    void goto(`${to}${location.hash}`, { replaceState: true });
  });
</script>
