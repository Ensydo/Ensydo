<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { getAuthMethods } from '#lib/api.js';
  import { DEFAULT_SERVER, isBundled, serverUrl } from '#lib/native/platform.js';
  import { billing } from '#lib/billing.svelte.js';
  import { m } from '#lib/i18n.js';
  import { syncPerks, trialOffer } from '#lib/sync-perks.js';
  import { countsText, localCounts } from '#lib/local-tasks.js';
  import { reportError } from '#lib/report.js';
  import { entry, funnel, keepWhat, syncFlow, type Along } from '#lib/sync-flow.svelte.js';
  import { screenEntry } from '#lib/back.svelte.js';
  import AuthButton from './auth/AuthButton.svelte';
  import AuthFrame from './auth/AuthFrame.svelte';
  import ErrorLine from './auth/ErrorLine.svelte';
  import SyncPerks from './SyncPerks.svelte';
  import TrialPlans from './TrialPlans.svelte';
  import TrialChecks from './TrialChecks.svelte';

  /**
   * The sync flow's step 1 (T0GEFYhj): what syncing gives in three
   * rows, end-to-end encryption among them, and a button that says it starts the free trial, with
   * its end date and the price under it. Nothing has changed yet: Back leaves the device as it
   * was. The button keeps the local data as the backup that moves and opens the account (step 2).
   * The Play build names no price (hTzfvT2F): the trial costs nothing, paying comes by email.
   */
  $effect(() => void billing.load());
  // Step 2 opens on Create your account at once: the server's sign-up answer is asked now.
  $effect(() => {
    let at: string | null = '';
    if (isBundled)
      try {
        const typed = serverUrl() || DEFAULT_SERVER;
        at = new URL(/^https?:\/\//.test(typed) ? typed : `https://${typed}`).origin;
      } catch {
        at = null;
      }
    if (at !== null) void getAuthMethods(at).catch(() => {});
  });

  const offer = $derived(billing.offer ? trialOffer() : { go: m.sync_start(), note: null });

  let what = $state<Along | null>(null);
  // Counted once local mode is there (it may still be starting again: Back from step 2).
  const counted = $derived(app.local && app.me ? app.me.id : null);
  $effect(() => {
    if (!counted) return;
    void localCounts(counted)
      .then((c) => {
        const text = c && countsText(c);
        what = c && text ? { what: text, count: c.tasks + c.lists.length } : null;
      })
      .catch((err: unknown) => reportError('sync counts', err));
  });

  let busy = $state(false);
  let failed = $state(false);
  async function go() {
    busy = true;
    failed = false;
    try {
      // Local mode starting again behind it (Back from step 2): a moment, not a greyed button.
      while (!app.local) await new Promise((r) => setTimeout(r, 50));
      keepWhat(what);
      funnel('account', { entry: entry() ?? 'none' });
      // Step 1 stays (Preparing…) until the login replaces it: the app never shows between.
      await app.startSyncing();
      syncFlow.start = false;
    } catch (err) {
      reportError('start syncing', err);
      failed = true;
    } finally {
      busy = false;
    }
  }

  function back() {
    // From the start screen's Sync my devices: back there (the profile made for it goes).
    if (syncFlow.fromStart) void app.backToStart().finally(() => (syncFlow.start = false));
    else syncFlow.start = false;
  }
  // The browser's Back (Android's) is its Back, on every screen size (YFhqmyzw): step 1 has a
  // history entry of its own while it shows, else Back left the page it was opened over. Not
  // while the move is being prepared.
  screenEntry(
    () => 'step-1',
    () => {
      if (busy) return false;
      back();
    },
  );
</script>

<AuthFrame
  title={m.sync_flow_start_title()}
  {back}
  backTestid="sync-start-back"
  progress={{ step: 1, of: 3 }}
  testid="sync-start"
>
  <SyncPerks perks={syncPerks()} testid="sync-start-perks" />
  <ErrorLine message={failed ? m.backup_failed() : null} />
  {#snippet actions()}
    <TrialChecks />
    <AuthButton onclick={go} disabled={busy} data-testid="sync-start-go">
      {busy ? m.sync_start_preparing() : offer.go}
    </AuthButton>
    {#if offer.note}<p
        class="text-muted-foreground text-center text-xs text-balance"
        data-testid="sync-start-price"
      >
        {offer.note}
      </p>{/if}
    <TrialPlans />
  {/snippet}
</AuthFrame>
