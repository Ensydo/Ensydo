<script lang="ts">
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import type { TwoStepInfo } from '@ensydo/kernel';
  import * as api from '#lib/api.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { ReauthCancelled, withReauth } from '#lib/reauth.svelte.js';
  import { TwoStepFlow } from '#lib/two-step-flow.svelte.js';
  import SettingsFold from './settings/SettingsFold.svelte';
  import TwoStepDialog from './TwoStepDialog.svelte';

  /**
   * Settings › Sign-in › Two-step sign-in (nLGOWYoo), a row of SignInGroup, password accounts
   * only: after the password, the login asks for a code from an authenticator app (or a backup
   * code). Set up, and new backup codes, in a dialog of their own (TwoStepDialog, RIDkUjjh); Manage
   * and Turn off here in place. Every change needs a fresh sign-in (the dialog or ReauthDialog asks).
   */
  let info = $state<TwoStepInfo | null>(null);
  let confirmOff = $state(false);
  /** Open with New backup codes and Turn off */
  let manage = $state(false);
  let working = $state(false);
  let failed = $state<string | null>(null);
  const flow = new TwoStepFlow(
    { start: api.startTwoStep, confirm: api.confirmTwoStep, renew: api.newBackupCodes },
    () => {
      manage = false;
      void load();
    },
  );
  const busy = $derived(working || flow.busy);
  /** (The dialog says its own while it's open.) */
  const error = $derived(failed ?? (flow.open ? null : flow.error));

  async function load() {
    try {
      info = await api.getTwoStep();
    } catch {
      failed = m.settings_offline();
    }
  }
  $effect(() => void load());

  /** Runs a change that needs a fresh sign-in; false when it failed or was cancelled. */
  async function run(change: () => Promise<void>) {
    working = true;
    failed = flow.error = null;
    try {
      await withReauth(change);
    } catch (err) {
      failed = err instanceof ReauthCancelled ? m.reauth_cancelled() : m.settings_offline();
    } finally {
      working = false;
    }
  }

  function start(what: 'start' | 'renew') {
    failed = null;
    void flow[what]();
  }

  const off = () =>
    run(async () => {
      await api.turnOffTwoStep();
      confirmOff = false;
      manage = false;
      await load();
    });

  const since = (iso: string) =>
    new Date(iso).toLocaleDateString(intlLocale(), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
</script>

<SettingsFold
  label={m.two_step()}
  desc={info?.on
    ? m.two_step_on_desc({ date: since(info.since!), count: info.backupCodes })
    : m.two_step_desc()}
  open={manage}
  testid="two-step"
>
  {#snippet details()}
    {#if info?.on}
      <span class="flex items-center gap-1 text-meta text-success" data-testid="two-step-state"
        ><ShieldCheck class="size-3.5" />{m.two_step_method()} · {m.two_step_on_badge()}</span
      >
    {:else if info}
      <span class="text-muted-foreground text-meta" data-testid="two-step-state"
        >{m.two_step_method()} · {m.two_step_off()}</span
      >
    {:else if !error}
      <span class="text-muted-foreground text-meta">{m.loading()}</span>
    {/if}
    {#if error && !manage}<span class="text-destructive text-meta" role="alert">{error}</span>{/if}
  {/snippet}
  {#snippet action()}
    {#if info?.on}
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onclick={() => (manage = true)}
        data-testid="two-step-manage">{m.two_step_manage()}</Button
      >
    {:else if info}
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onclick={() => start('start')}
        data-testid="two-step-start">{m.two_step_set_up()}</Button
      >
    {/if}
  {/snippet}
  {#if manage}
    <div class="flex flex-col gap-3">
      {#if confirmOff}
        <p class="text-sm">{m.two_step_off_confirm()}</p>
        <div class="flex justify-end gap-2">
          <Button variant="ghost" disabled={busy} onclick={() => (confirmOff = false)}
            >{m.action_cancel()}</Button
          >
          <Button variant="destructive" disabled={busy} onclick={() => void off()}
            >{m.two_step_turn_off()}</Button
          >
        </div>
      {:else}
        <div class="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} onclick={() => (manage = false)}
            >{m.action_cancel()}</Button
          >
          <Button variant="outline" disabled={busy} onclick={() => start('renew')}
            >{m.two_step_new_codes()}</Button
          >
          <Button variant="outline" disabled={busy} onclick={() => (confirmOff = true)}
            >{m.two_step_turn_off()}</Button
          >
        </div>
      {/if}
      {#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
    </div>
  {/if}
</SettingsFold>

<TwoStepDialog {flow} />
