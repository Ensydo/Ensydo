<script lang="ts">
  import AuthButton from './AuthButton.svelte';
  import { LAB_ACCOUNTS } from './lab-accounts.js';

  /** One tap per test account of this lab, above the login form (loaded only in a lab's build). */
  let { busy, onpick }: { busy: boolean; onpick: (name: string) => void } = $props();
</script>

<div class="flex flex-col gap-1.5" data-testid="lab-logins">
  <p class="text-muted-foreground text-center text-xs">Lab accounts</p>
  <div class="flex gap-2">
    {#each LAB_ACCOUNTS as name (name)}
      <AuthButton
        variant="secondary"
        class="flex-1"
        disabled={busy}
        onclick={() => onpick(name)}
        data-testid="lab-login">{name}</AuthButton
      >
    {/each}
  </div>
</div>
