<script lang="ts">
  import { onMount } from 'svelte';
  import { WrongRecoveryKeyError } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import LogoutDialog from '#lib/components/app/LogoutDialog.svelte';
  import PassphraseScreen from '#lib/components/app/PassphraseScreen.svelte';
  import { Button } from '#lib/components/ui/button/index.js';

  /**
   * The moved-device lab (P2OTtf8o): local mode's screen when this device's Keystore / keyring
   * can't open the key the tasks are kept with (moved to another phone, the keyring lost its
   * key). The real screen (PassphraseScreen) on the real app state, local and
   * moved; only the last step is the lab's: the demo key below "opens" it, any other is wrong.
   */

  const DEMO_KEY = 'RQ7M-2KXD-9VHT-4PNB-W3CJ-8FLA';
  let opened = $state<'opened' | 'started-over' | false>(false);
  let ready = $state(false);
  let dark = $state(false);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    dark = document.documentElement.classList.contains('dark');
    // The app's own state for this screen: a local profile, its key unopened here.
    const lab = app as unknown as {
      me: unknown;
      account: { localMoved: boolean };
      recover: (key: string, pass: string) => Promise<void>;
      logout: (force?: boolean) => Promise<boolean>;
      logoutPending: number | null;
    };
    lab.me = { id: 'lab', email: null, local: true };
    lab.account.localMoved = true;
    lab.recover = async (key) => {
      await new Promise((r) => setTimeout(r, 600));
      const typed = key
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
      if (typed !== DEMO_KEY.replace(/-/g, '')) throw new WrongRecoveryKeyError();
      opened = 'opened';
    };
    // Start over asks first (LogoutDialog, as in the app); the lab deletes nothing.
    lab.logout = async (force) => {
      if (!force) {
        lab.logoutPending = 1;
        return false;
      }
      lab.logoutPending = null;
      opened = 'started-over';
      return true;
    };
    ready = true;
  });

  function theme(next: boolean) {
    dark = next;
    document.documentElement.classList.toggle('dark', next);
  }
</script>

<svelte:head><title>Moved device lab</title></svelte:head>

{#if ready}
  {#if opened}
    <div class="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      {#if opened === 'opened'}
        <p class="text-lg font-medium">Opened: the app starts with your tasks.</p>
        <p class="text-muted-foreground max-w-sm text-sm">
          From now on this device's Keystore opens it again, without asking. (Lab: nothing was
          really opened.)
        </p>
      {:else}
        <p class="text-lg font-medium">Started over: the start screen, nothing kept.</p>
        <p class="text-muted-foreground max-w-sm text-sm">(Lab: nothing was deleted.)</p>
      {/if}
      <Button variant="outline" onclick={() => (opened = false)}>Back to the screen</Button>
    </div>
  {:else}
    <PassphraseScreen mode="recover" />
  {/if}
  <LogoutDialog />
{/if}

<aside
  class="bg-muted text-muted-foreground fixed inset-x-2 bottom-2 z-50 mx-auto flex max-w-sm flex-col gap-2 rounded-xl p-3 text-xs"
  data-testid="moved-lab-bar"
>
  <p>
    <strong class="text-foreground">Lab.</strong> Demo recovery key:
    <code class="text-foreground select-all">{DEMO_KEY}</code>. Any other shows the wrong-key line.
  </p>
  <div class="flex gap-2">
    <Button size="sm" variant={dark ? 'outline' : 'default'} onclick={() => theme(false)}
      >Light</Button
    >
    <Button size="sm" variant={dark ? 'default' : 'outline'} onclick={() => theme(true)}
      >Dark</Button
    >
  </div>
</aside>
