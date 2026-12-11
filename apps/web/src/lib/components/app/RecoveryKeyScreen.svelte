<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { app } from '#lib/app.svelte.js';
  import RecoveryKeyForm from './RecoveryKeyForm.svelte';
  import RestoreBackup from './RestoreBackup.svelte';
  import AuthFrame from './auth/AuthFrame.svelte';
  import AuthButton from './auth/AuthButton.svelte';
  import StateIcon from './auth/StateIcon.svelte';
  import CloudUpload from '@lucide/svelte/icons/cloud-upload';
  import { moveBackup } from '#lib/move.js';
  import { onDestroy, untrack } from 'svelte';
  import { billing } from '#lib/billing.svelte.js';
  import { reportError } from '#lib/report.js';
  import PlanPicker from './PlanPicker.svelte';
  import { playHere, type Bought } from '#lib/store/index.svelte.js';
  import { startTrial, syncFlow } from '#lib/sync-flow.svelte.js';

  /**
   * First-time setup's recovery key (app.pending), or local mode's data moving in instead (Start
   * syncing). Then, once the app has started from a move whose recovery key nobody saw, the
   * account's new one, shown once (app.unsavedRecoveryKey): the sync flow's last step.
   */
  const pending = app.pending;
  /** The move is in and the app started: the account's new recovery key, once */
  const keyLast = $derived(app.screen === 'ready' && !!app.unsavedRecoveryKey);
  /** Local mode's data moving in (Start syncing): offered first, instead of an empty account */
  let moving = $state.raw<Blob | null>(null);
  /**
   * The backup still being read: the move's progress already, never first-time setup's recovery
   * key, which the move replaces (read under load, it was the one saved and typed in, fyo3RSDk).
   */
  const readsBackup = !!(app.moving && app.pending);
  let reading = $state(readsBackup);
  if (readsBackup)
    void moveBackup()
      .then((b) => (moving = b))
      .catch((err: unknown) => reportError('move backup', err))
      .finally(() => (reading = false));
  /**
   * The move goes in with the local profile's keys, kept on this device (move.ts moveKeys):
   * nothing to do but wait. 'ask': they couldn't be had here, the recovery key opens it.
   */
  let auto = $state<'idle' | 'moving' | 'ask'>('idle');
  let fresh = $state(false);
  const account = app.me?.email ?? app.me?.id ?? '';
  /** The key to save, then typed in again on a screen of its own */
  let step = $state<'save' | 'confirm'>('save');
  const confirming = $derived(step === 'confirm' && (keyLast || !(moving && !fresh)));

  /**
   * Paid sync: a new account on a server with billing pays before the tasks move in (they'd stay
   * on this device otherwise). A free plan (an invitation with one) skips this.
   */
  /**
   * The sync flow (T0GEFYhj): a new account's free trial starts first; only without one (used
   * before, had a plan, the server gives none) the plan comes before the move.
   */
  let trial = $state<'idle' | 'starting' | 'none'>('idle');
  const trialPending = $derived(
    !!moving && !fresh && app.me?.plan !== undefined && !app.me.plan?.syncs && trial !== 'none',
  );
  $effect(() => {
    if (!trialPending || trial !== 'idle') return;
    untrack(() => {
      trial = 'starting';
      void startTrial()
        .then(async ({ plan }) => {
          await app.refreshMe();
          if (!plan?.syncs) trial = 'none';
        })
        .catch((err: unknown) => {
          reportError('start trial', err);
          trial = 'none';
        });
    });
  });
  const needsPlan = $derived(
    !!moving && !fresh && app.me?.plan !== undefined && !app.me.plan?.syncs && !trialPending,
  );
  if (app.moving) void billing.load();
  /** The Play build's store (`play-billing` flag, H4wPz55r): the plan bought in Play here */
  const play = $derived(playHere(() => app.me?.billingAccount));
  async function boughtInPlay(r: Bought) {
    if (r.kind === 'bought' || r.kind === 'paid-elsewhere') await app.refreshMe().catch(() => null);
  }

  let timer: ReturnType<typeof setInterval> | undefined;
  /** The payment page opened: ask for the plan until it syncs (10 minutes at most) */
  function waitForPlan() {
    clearInterval(timer);
    const until = Date.now() + 10 * 60_000;
    timer = setInterval(async () => {
      if (document.hidden) return;
      const me = await app.refreshMe().catch(() => null);
      if (me?.plan?.syncs || Date.now() > until) clearInterval(timer);
    }, 3000);
  }
  onDestroy(() => clearInterval(timer));
  /**
   * The Play build has no plan to pick here (hTzfvT2F): one chosen on the web is seen when the
   * app comes back to the front, and the move goes on.
   */
  $effect(() => {
    if (!needsPlan || billing.sells || play) return;
    const back = () => {
      if (!document.hidden) void app.refreshMe().catch(() => null);
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  });

  // Paid (or free) and the backup at hand: in it goes, asking nothing.
  $effect(() => {
    if (!moving || fresh || needsPlan || trialPending || auto !== 'idle') return;
    const blob = moving;
    untrack(() => {
      auto = 'moving';
      void app
        .moveIn(blob)
        .then((done) => {
          if (done === 'ask') auto = 'ask';
          // In: the flow ends with "Sync is on" (after the key, if one is shown).
          else if (done)
            syncFlow.done = {
              until: app.me?.plan?.trial ? (app.me.plan.until ?? null) : null,
            };
        })
        .catch((err: unknown) => {
          // Asked for the key after all, where the backup's own errors show.
          reportError('move in', err);
          auto = 'ask';
        });
    });
  });
</script>

{#if keyLast}
  {@const key = app.unsavedRecoveryKey ?? ''}
  <AuthFrame
    progress={{ step: 3, of: 3 }}
    title={confirming ? m.rk_confirm_title() : m.rk_title()}
    sub={confirming ? m.rk_confirm_desc() : m.rk_desc_password()}
    back={confirming ? () => (step = 'save') : null}
    backTestid="rk-back"
    fill
  >
    <RecoveryKeyForm
      recoveryKey={key}
      {account}
      submit={m.rk_finish()}
      onconfirm={async () => app.savedRecoveryKey()}
      bind:step
    >
      {#snippet children({ busy, step: at })}
        {#if at === 'save'}
          <AuthButton
            variant="ghost"
            disabled={busy}
            onclick={() => app.laterRecoveryKey()}
            data-testid="rk-later">{m.rk_later()}</AuthButton
          >
        {/if}
      {/snippet}
    </RecoveryKeyForm>
  </AuthFrame>
{:else if needsPlan}
  <!-- The Play build (hTzfvT2F): only that a plan is needed and where, no link to it. -->
  <AuthFrame
    title={billing.sells || play ? m.move_plan_title() : m.move_plan_title_play()}
    sub={billing.sells || play ? m.move_plan_desc() : m.move_plan_web()}
  >
    {#if billing.sells || play}
      <div class="flex flex-col gap-4" data-testid="move-plan">
        <PlanPicker
          onopened={waitForPlan}
          {play}
          plan={app.me?.plan ?? null}
          onbought={boughtInPlay}
        />
      </div>
    {/if}
    {#snippet actions()}
      <AuthButton variant="ghost" onclick={() => app.cancelMove()}>{m.move_back()}</AuthButton>
    {/snippet}
  </AuthFrame>
{:else if reading || (moving && !fresh)}
  {@const waiting = auto !== 'ask'}
  <AuthFrame
    title={waiting ? m.move_moving_title() : m.move_title()}
    sub={waiting ? m.move_moving_desc({ account }) : m.move_desc()}
  >
    {#snippet icon()}<StateIcon icon={CloudUpload} />{/snippet}
    <div class="flex flex-col gap-4" data-testid="move-in">
      {#if waiting}
        <div
          class="bg-muted h-2 overflow-hidden rounded-full"
          role="progressbar"
          aria-label={m.move_moving_title()}
          data-testid="move-progress"
        >
          <div
            class="bg-state h-full w-1/3 animate-[move-progress_1.4s_ease-in-out_infinite] rounded-full"
          ></div>
        </div>
      {:else}
        <RestoreBackup mode="new" preset={moving ?? undefined} />
      {/if}
    </div>
    {#snippet actions()}
      {#if !waiting}
        <AuthButton variant="ghost" onclick={() => (fresh = true)}
          >{m.move_start_empty()}</AuthButton
        >
      {/if}
    {/snippet}
  </AuthFrame>
{:else if pending}
  <AuthFrame
    title={confirming ? m.rk_confirm_title() : m.rk_title()}
    sub={confirming ? m.rk_confirm_desc() : m.rk_desc_password()}
    back={confirming ? () => (step = 'save') : null}
    backTestid="rk-back"
    fill
  >
    <RecoveryKeyForm
      recoveryKey={pending.recoveryKey}
      {account}
      submit={m.rk_finish()}
      onconfirm={() => app.confirmRecoveryKey()}
      bind:step
    />
  </AuthFrame>
{/if}

<style>
  @keyframes -global-move-progress {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(300%);
    }
  }
</style>
