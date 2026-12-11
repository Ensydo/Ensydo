<script lang="ts">
  import { onMount } from 'svelte';
  import { app } from '#lib/app.svelte.js';
  import { confirmEmail, requestEmailCode } from '#lib/api.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { showEmailConfirm } from '#lib/email-confirm.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import CodeInput from './CodeInput.svelte';

  /**
   * Confirms the account's email with a code mailed to it (QTz8rUC7), where a link did before:
   * Settings › Email (from the Inbox banner too) and the share sheet's "Confirm your email
   * first". Opening it mails the code (a Confirm was pressed for it), then the six boxes; the
   * full code confirms by itself. A server without email sends none: it counts every address as
   * confirmed (confirmAllEmails at its start), so this only shows the rare answer.
   */
  let {
    codeSent = false,
    onsent,
    oncancel,
    onconfirmed,
  }: {
    /**
     * A code went out from here before (onsent): opened again, it shows the boxes instead of
     * mailing another one, so remounts don't spend the few codes an hour.
     */
    codeSent?: boolean;
    /** A code went out */
    onsent?: () => void;
    oncancel?: () => void;
    onconfirmed?: () => void;
  } = $props();

  const email = $derived(app.me?.email ?? '');
  let busy = $state(false);
  // svelte-ignore state_referenced_locally
  let sent = $state(codeSent);
  let code = $state('');
  let error = $state<string | null>(null);

  const messages: Partial<Record<string, () => string>> = {
    no_mail: m.email_confirm_no_mail,
    wrong_code: m.email_code_wrong,
    expired_code: m.email_code_expired,
    too_many_attempts: m.login_too_many,
    unreachable: m.settings_offline,
  };
  const say = (code: string) => (messages[code] ?? m.login_failed)();

  async function done() {
    feedback.note(m.email_verified());
    await app.refreshMe().catch(() => {});
    showEmailConfirm(app.me);
    onconfirmed?.();
  }

  async function send() {
    busy = true;
    error = null;
    try {
      const result = await requestEmailCode('confirm');
      if (result === 'sent') {
        sent = true;
        code = '';
        onsent?.();
      } else if (result === 'already_verified') await done();
      else error = say(result);
    } catch {
      error = m.settings_offline();
    } finally {
      busy = false;
    }
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    if (!sent) return send();
    busy = true;
    error = null;
    try {
      const result = await confirmEmail(code);
      if (result === null) await done();
      else {
        code = '';
        error = say(result);
      }
    } catch {
      error = m.settings_offline();
    } finally {
      busy = false;
    }
  }

  onMount(() => {
    if (!sent) void send();
  });
</script>

<form class="flex flex-col gap-3" onsubmit={submit} data-testid="email-confirm">
  {#if sent}
    <div class="flex flex-col gap-2">
      <Label for="email-confirm-code">{m.email_code_label()}</Label>
      <CodeInput
        id="email-confirm-code"
        bind:value={code}
        disabled={busy}
        autofocus
        testid="email-confirm-code"
      />
      <p class="text-muted-foreground text-xs">
        {m.email_code_sent({ email })}
        <button
          type="button"
          class="text-foreground underline underline-offset-2"
          disabled={busy}
          onclick={() => void send()}>{m.email_code_again()}</button
        >
      </p>
    </div>
  {:else}
    <p class="text-muted-foreground text-xs">{m.email_confirm_hint({ email })}</p>
  {/if}
  {#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
  <div class="flex justify-end gap-2">
    {#if oncancel}
      <Button type="button" variant="ghost" disabled={busy} onclick={oncancel}
        >{m.action_cancel()}</Button
      >
    {/if}
    <Button
      type="submit"
      disabled={busy || (sent && code.length !== 6)}
      data-testid="email-confirm-submit"
      >{sent ? m.email_confirm_action() : m.email_code_send()}</Button
    >
  </div>
</form>
