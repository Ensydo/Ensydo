<script lang="ts">
  import { page } from '$app/state';
  import SharedPage from '#lib/components/viewer/SharedPage.svelte';

  // A list's read-only link (`/s/<token>#<secret>`, task 1i6f9mqd): its own page, not the app's
  // (no account, no local database, nothing stored; the root layout starts no service worker).
</script>

{#key page.params.token}
  <SharedPage token={page.params.token ?? ''} />
{/key}
