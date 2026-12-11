<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { app } from '#lib/app.svelte.js';
  import { getAuthMethods } from '#lib/api.js';
  import { billing } from '#lib/billing.svelte.js';
  import { funnel, openSyncFlow, syncOffered } from '#lib/sync-flow.svelte.js';
  import { isBundled } from '#lib/native/platform.js';
  import RestoreBackup from './RestoreBackup.svelte';
  import AuthFrame from './auth/AuthFrame.svelte';
  import AuthButton from './auth/AuthButton.svelte';
  import QuietLink from './auth/QuietLink.svelte';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';

  /**
   * The first start without an account (K2 of the start lab): one
   * big "Get started" sets the app up on this device only, a line under it says it's free, with
   * every feature, encrypted, here; the ways with an account are a row of quiet links ("Sync my
   * devices · Log in", or "Log in or sign up" where nothing is for sale), restoring a backup the
   * quietest link at the foot.
   */
  let restoring = $state(false);
  /** Logged out of a profile on this device: Get started continues it (and restoring a backup
   * is in its Settings, so no second profile is made beside it) */
  const left = app.hasLeftLocal;
  /** Get started was tapped: the profile is being made (a moment) */
  let starting = $state(false);
  /** This server takes new accounts (the web app; the app doesn't know its server yet) */
  let signup = $state(false);
  $effect(() => {
    void billing.load();
  });
  /** Sync is for sale and new accounts are taken: "Create an account" is the second way in */
  const offer = $derived(syncOffered() && signup);
  $effect(() => {
    if (offer) funnel('shown', { entry: 'start' });
  });
  function login() {
    app.message = null;
    app.screen = 'login';
  }
  // A lab's `?as=<name>` link signs in on the login screen (auth/lab-accounts.ts).
  if (import.meta.env.VITE_LAB_ACCOUNTS)
    void import('./auth/lab-accounts.js').then((lab) => {
      if (lab.labAccountInUrl()) login();
    });
  $effect(() => {
    if (isBundled) return;
    void getAuthMethods('')
      .then((got) => (signup = got.signup))
      .catch(() => {});
  });
</script>

{#if restoring}
  <AuthFrame
    title={m.backup_restore_title()}
    back={() => (restoring = false)}
    backTestid="restore-back"
  >
    <RestoreBackup mode="local" />
  </AuthFrame>
{:else}
  <AuthFrame hero title="Ensydo" sub={m.start_tagline()} testid="start-screen">
    {#snippet actions()}
      <AuthButton
        disabled={starting}
        onclick={() => {
          starting = true;
          void app.getStarted();
        }}
        data-testid="start-go">{left ? m.start_continue() : m.start_get_started()}</AuthButton
      >
      <!-- What Get started gives, in one line with a lock: free, all features, encrypted, local
           (the start lab's K3b). No price on the first screen. -->
      <p
        class="text-muted-foreground -mt-0.5 flex items-center justify-center gap-1.5 text-center text-xs"
        data-testid="start-fine"
      >
        <ShieldCheck class="size-3.5 shrink-0" />{m.start_caption()}
      </p>
      <!-- The ways with an account as one row of quiet links (K2): Sync my devices opens the
           sync flow's step 1 over a profile made here, Log in the login screen. -->
      <p class="mt-4 flex items-center justify-center gap-2.5">
        {#if offer}
          <QuietLink
            class="text-foreground! font-medium"
            disabled={starting}
            onclick={async () => {
              starting = true;
              await app.getStarted();
              // (A start that failed shows its error, not the flow.) Back on step 1 comes back
              // here, unless it continued a profile with tasks in it (`left`).
              if (app.local) openSyncFlow('start', { fromStart: !left });
            }}
            testid="start-create">{m.start_sync_link()}</QuietLink
          >
          <span class="text-muted-foreground text-sm" aria-hidden="true">·</span>
        {/if}
        <QuietLink class="text-foreground! font-medium" onclick={login} testid="start-login"
          >{!offer && signup ? m.start_have_account() : m.action_login()}</QuietLink
        >
      </p>
    {/snippet}
    {#snippet footer()}
      {#if !left}
        <QuietLink onclick={() => (restoring = true)} testid="start-restore"
          >{m.backup_restore()}</QuietLink
        >
      {/if}
    {/snippet}
  </AuthFrame>
{/if}
