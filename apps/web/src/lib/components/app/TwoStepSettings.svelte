<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import { renderSVG } from 'uqr';
  import type { TwoStepInfo, TwoStepSetup } from '@ensydo/kernel';
  import * as api from '#lib/api.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { copyLink } from '#lib/copy.svelte.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { ReauthCancelled, withReauth } from '#lib/reauth.svelte.js';
  import CodeInput from './auth/CodeInput.svelte';
  import SettingsFold from './settings/SettingsFold.svelte';

  /**
   * Settings › Sign-in › Two-step sign-in (nLGOWYoo), a row of SignInGroup, password accounts
   * only: after the password, the login asks for a code from an authenticator app (or a backup
   * code). Set up here in place, like the password form: scan (or type) the key, type the first code, keep the
   * backup codes. Every step needs a fresh sign-in (ReauthDialog asks).
   */
  let info = $state<TwoStepInfo | null>(null);
  /** Setting up: the key to scan; then the backup codes to keep */
  let setup = $state<TwoStepSetup | null>(null);
  let codes = $state<string[] | null>(null);
  let code = $state('');
  let confirmOff = $state(false);
  /** Open with New backup codes and Turn off */
  let manage = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let copied = $state<'key' | 'codes' | null>(null);

  async function load() {
    try {
      info = await api.getTwoStep();
    } catch {
      error = m.settings_offline();
    }
  }
  $effect(() => void load());

  /** Runs a change that needs a fresh sign-in; false when it failed or was cancelled. */
  async function run(change: () => Promise<void>) {
    busy = true;
    error = null;
    try {
      await withReauth(change);
    } catch (err) {
      error = err instanceof ReauthCancelled ? m.reauth_cancelled() : m.settings_offline();
    } finally {
      busy = false;
    }
  }

  const start = () =>
    run(async () => {
      setup = await api.startTwoStep();
      code = '';
    });

  async function confirm(e: SubmitEvent) {
    e.preventDefault();
    await run(async () => {
      const done = await api.confirmTwoStep(code);
      if (done === 'wrong_code') {
        error = m.two_step_wrong_code();
        code = '';
      } else if (done === 'too_many_attempts') error = m.login_too_many();
      else {
        codes = done.codes;
        setup = null;
        await load();
      }
    });
  }

  const renew = () =>
    run(async () => {
      codes = await api.newBackupCodes();
      manage = false;
      await load();
    });

  const off = () =>
    run(async () => {
      await api.turnOffTwoStep();
      confirmOff = false;
      manage = false;
      await load();
    });

  async function copy(what: 'key' | 'codes', text: string) {
    if (await copyLink(text)) copied = what;
  }

  // Dark on white in both themes: phone cameras read that best (as DeviceLinkPanel).
  const qr = $derived(setup ? renderSVG(setup.uri, { border: 2 }) : null);
  /** The key in groups of four, easier to type */
  const shownKey = $derived(setup?.secret.replace(/(.{4})/g, '$1 ').trim() ?? '');
  const since = (iso: string) =>
    new Date(iso).toLocaleDateString(intlLocale(), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
</script>

<SettingsFold
  label={m.two_step()}
  desc={info?.on && !setup && !codes
    ? m.two_step_on_desc({ date: since(info.since!), count: info.backupCodes })
    : m.two_step_desc()}
  open={!!setup || !!codes || manage}
  testid="two-step"
>
  {#snippet details()}
    {#if !setup && !codes}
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
      {#if error && !manage}<span class="text-destructive text-meta" role="alert">{error}</span
        >{/if}
    {/if}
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
        onclick={() => void start()}
        data-testid="two-step-start">{m.two_step_set_up()}</Button
      >
    {/if}
  {/snippet}
  {#if codes}
    <div class="flex flex-col gap-3" data-testid="two-step-codes">
      <p class="flex items-center gap-1.5 text-sm font-medium">
        <ShieldCheck class="size-4 text-success" />{m.two_step_codes_title()}
      </p>
      <p class="text-muted-foreground text-meta">{m.two_step_codes_desc()}</p>
      <ol class="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-sm tracking-wide">
        {#each codes as c (c)}<li>{c}</li>{/each}
      </ol>
      <div class="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onclick={() => void copy('codes', codes!.join('\n'))}>
          {#if copied === 'codes'}<Check />{/if}{copied === 'codes'
            ? m.two_step_copied()
            : m.two_step_copy_codes()}
        </Button>
        <Button
          onclick={() => {
            codes = null;
            copied = null;
          }}
          data-testid="two-step-codes-done">{m.two_step_codes_kept()}</Button
        >
      </div>
    </div>
  {:else if setup}
    <div class="flex flex-col gap-3" data-testid="two-step-setup">
      <p class="text-sm">{m.two_step_scan()}</p>
      <div
        class="mx-auto aspect-square w-48 max-w-full overflow-hidden rounded-surface bg-white [&>svg]:size-full"
        data-testid="two-step-qr"
      >
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- uqr's SVG of the server's otpauth URI -->
        {#if qr}{@html qr}{/if}
      </div>
      <!-- On a phone the app is on this device: a tap opens it with the key. -->
      <Button variant="outline" href={setup.uri} class="self-center">{m.two_step_open_app()}</Button
      >
      <div class="flex flex-col gap-1">
        <p class="text-muted-foreground text-meta">{m.two_step_or_type()}</p>
        <div class="flex items-center gap-2">
          <code
            class="bg-muted min-w-0 flex-1 rounded-md px-2 py-1.5 font-mono text-sm break-all select-all"
            data-testid="two-step-key">{shownKey}</code
          >
          <Button size="sm" variant="outline" onclick={() => void copy('key', setup!.secret)}
            >{copied === 'key' ? m.two_step_copied() : m.two_step_copy()}</Button
          >
        </div>
      </div>
      <form class="flex flex-col gap-2" onsubmit={confirm}>
        <Label for="two-step-code">{m.two_step_first_code()}</Label>
        <CodeInput id="two-step-code" bind:value={code} disabled={busy} testid="two-step-code" />
        {#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
        <div class="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onclick={() => {
              setup = null;
              error = null;
            }}>{m.action_cancel()}</Button
          >
          <Button type="submit" disabled={busy || code.length !== 6}>{m.two_step_turn_on()}</Button>
        </div>
      </form>
    </div>
  {:else if manage}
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
          <Button variant="outline" disabled={busy} onclick={() => void renew()}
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
