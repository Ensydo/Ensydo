<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Lock from '@lucide/svelte/icons/lock';
  import { app } from '#lib/app.svelte.js';
  import { requestEmailCode } from '#lib/api.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { unconfirmed } from '#lib/email-confirm.js';
  import { m } from '#lib/i18n.js';
  import { ui } from '#lib/ui.svelte.js';
  import PasswordInput from '../PasswordInput.svelte';
  import CodeInput from '../auth/CodeInput.svelte';
  import ConfirmEmail from '../auth/ConfirmEmail.svelte';
  import SettingsFold from './SettingsFold.svelte';

  /**
   * Settings › Sign-in › Email, a row of SignInGroup: the address, whether it's confirmed (task
   * SmU5qJFE, with Confirm while it isn't: a code, QTz8rUC7; the banner's Confirm opens it through
   * ui.emailConfirm), and (nLGOWYoo) Change, in place: the new address and
   * the password; once the server took the password, the address is locked and only the code
   * mailed to it is asked for (like sign-up).
   */
  let { editing = $bindable(false) }: { editing?: boolean } = $props();
  let busy = $state(false);
  let next = $state('');
  let password = $state('');
  /** The server said the password is right: it's not asked again */
  let passwordOk = $state(false);
  let code = $state('');
  /** The code went out to this address (locked from then on) */
  let sentTo = $state<string | null>(null);
  let error = $state<string | null>(null);
  /** Just changed: said under the row until the form opens again */
  let changed = $state(false);
  const email = $derived(app.me?.email ?? '');
  const canChange = $derived(!app.me?.agentOf);
  /** Confirm was pressed: the fold shows ConfirmEmail instead of the change form */
  let confirmOpen = $state(false);
  /**
   * A code went out from this row already: opening the form again (after Change, Cancel) shows
   * its boxes instead of mailing another.
   */
  let asked = $state(false);
  const confirming = $derived(confirmOpen && !editing && unconfirmed(app.me));
  // The banner's Confirm, once: the flag is taken, so reopening Settings sends nothing.
  $effect(() => {
    if (!ui.emailConfirm) return;
    ui.emailConfirm = false;
    confirmOpen = true;
  });

  function close() {
    editing = false;
    next = password = code = '';
    passwordOk = false;
    sentTo = null;
    error = null;
  }

  const messages: Partial<Record<string, () => string>> = {
    invalid_credentials: m.settings_password_wrong,
    email_taken: m.email_change_taken,
    same_email: m.email_change_same,
    wrong_code: m.email_code_wrong,
    expired_code: m.email_code_expired,
    too_many_attempts: m.login_too_many,
    unreachable: m.settings_offline,
  };
  const say = (code: string) => (messages[code] ?? m.login_failed)();

  /**
   * The password first (a wrong one keeps the form as it is), then the code to the new address;
   * without email on the server, the change right away.
   */
  async function sendCode() {
    const to = next.trim().toLowerCase();
    if (!passwordOk) {
      const wrong = await app.checkPassword(password);
      if (wrong) return void (error = say(wrong));
      passwordOk = true;
    }
    const sent = await requestEmailCode('change', to);
    if (sent === 'sent') {
      sentTo = to;
      code = '';
      return;
    }
    if (sent === 'no_mail') return change();
    error = say(sent);
  }

  async function change() {
    const result = await app.changeEmail(next, password, sentTo ? code : undefined);
    if (result === null) {
      close();
      changed = true;
      await app.refreshMe();
      return;
    }
    // The password changed meanwhile: ask for it again.
    if (result === 'invalid_credentials') {
      passwordOk = false;
      sentTo = null;
    }
    code = '';
    error = say(result);
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = null;
    try {
      if (!sentTo) await sendCode();
      else await change();
    } catch {
      error = m.settings_offline();
    } finally {
      busy = false;
    }
  }
</script>

{#if email && !app.me?.agentOf}
  <SettingsFold
    label={m.email_status()}
    desc={email}
    open={(canChange && editing) || confirming}
    testid="email-status"
  >
    {#snippet details()}
      {#if !editing}
        {#if changed}
          <span class="text-muted-foreground flex items-center gap-1.5 text-meta" role="status">
            <Check class="size-3.5 text-success" />{m.email_change_done({ email })}
          </span>
        {:else if unconfirmed(app.me)}
          <span class="text-meta text-warning">
            {m.email_not_confirmed()}
            {#if !confirming}
              <button
                type="button"
                class="text-foreground underline underline-offset-2"
                onclick={() => (confirmOpen = true)}
                data-testid="email-confirm-open">{m.email_confirm_action()}</button
              >
            {/if}
          </span>
        {:else}
          <span class="flex items-center gap-1 text-meta text-success"
            ><Check class="size-3.5" />{m.email_confirmed()}</span
          >
        {/if}
      {/if}
    {/snippet}
    {#snippet action()}
      {#if canChange}
        <Button
          size="sm"
          variant="outline"
          onclick={() => {
            changed = false;
            editing = true;
          }}
          data-testid="email-change-open">{m.action_change()}</Button
        >
      {/if}
    {/snippet}
    {#if confirming}
      <ConfirmEmail
        codeSent={asked}
        onsent={() => (asked = true)}
        oncancel={() => (confirmOpen = false)}
        onconfirmed={() => (confirmOpen = false)}
      />
    {:else}
      <form class="flex flex-col gap-3" onsubmit={submit} data-testid="email-change">
        {#if sentTo}
          <!-- The password was right and the code went out: the address is locked now. -->
          <div class="flex flex-col gap-2">
            <div class="flex items-baseline justify-between gap-2">
              <Label for="new-email">{m.email_change_new()}</Label>
              <button
                type="button"
                class="text-muted-foreground hover:text-foreground text-xs underline underline-offset-2"
                disabled={busy}
                onclick={() => {
                  sentTo = null;
                  code = '';
                  error = null;
                }}
                data-testid="email-change-other">{m.signup_other_email()}</button
              >
            </div>
            <p
              class="bg-muted text-muted-foreground flex min-h-control items-center gap-2 rounded-control px-3 py-2 text-sm break-all"
              data-testid="email-change-locked"
            >
              <span class="min-w-0 flex-1">{sentTo}</span><Lock class="size-4 shrink-0" />
            </p>
          </div>
          <div class="flex flex-col gap-2">
            <Label for="email-change-code">{m.email_code_label()}</Label>
            <CodeInput
              id="email-change-code"
              bind:value={code}
              disabled={busy}
              autofocus
              testid="email-change-code"
            />
            <p class="text-muted-foreground text-xs">
              {m.email_code_sent({ email: sentTo })}
              <button
                type="button"
                class="text-foreground underline underline-offset-2"
                disabled={busy}
                onclick={async () => {
                  busy = true;
                  error = null;
                  await sendCode().catch(() => (error = m.settings_offline()));
                  busy = false;
                }}>{m.email_code_again()}</button
              >
            </p>
          </div>
        {:else}
          <div class="flex flex-col gap-2">
            <Label for="new-email">{m.email_change_new()}</Label>
            <Input
              id="new-email"
              type="email"
              autocomplete="email"
              bind:value={next}
              disabled={busy}
              required
              data-testid="email-change-new"
            />
          </div>
          {#if !passwordOk}
            <div class="flex flex-col gap-2">
              <Label for="email-change-password">{m.login_password()}</Label>
              <PasswordInput
                id="email-change-password"
                autocomplete="current-password"
                bind:value={password}
                disabled={busy}
                required
              />
            </div>
          {/if}
          <p class="text-muted-foreground text-xs">{m.email_change_hint_code()}</p>
        {/if}
        {#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
        <div class="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={busy} onclick={close}
            >{m.action_cancel()}</Button
          >
          <Button
            type="submit"
            disabled={busy || !next || !password || (!!sentTo && code.length !== 6)}
            data-testid="email-change-submit"
            >{sentTo ? m.email_change() : m.email_code_send()}</Button
          >
        </div>
      </form>
    {/if}
  </SettingsFold>
{/if}
