<script lang="ts">
  import FingerprintPattern from '@lucide/svelte/icons/fingerprint-pattern';
  import { app } from '#lib/app.svelte.js';
  import { m } from '#lib/i18n.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { donePasskeyStep, passkeyAddedNote, passkeyStepDue } from '#lib/passkey-offer.js';
  import { PasskeyCancelled, PasskeyFailed } from '#lib/passkeys.js';
  import AuthFrame from './auth/AuthFrame.svelte';
  import AuthButton from './auth/AuthButton.svelte';
  import ErrorLine from './auth/ErrorLine.svelte';
  import StateIcon from './auth/StateIcon.svelte';
  import WhyFold from './auth/WhyFold.svelte';

  /**
   * The step after a new account's recovery key (sign-in lab): a passkey, so a new
   * phone or computer logs in with a fingerprint, face or screen lock instead of the password. Optional ("Not now"; Settings › Sign-in & unlock has it for good). Over the app,
   * which is running underneath already: adding a passkey needs the account's keys.
   */
  let open = $state(passkeyStepDue() && !!app.me && !app.local);
  let busy = $state(false);
  let error = $state<string | null>(null);

  function close() {
    donePasskeyStep();
    open = false;
  }

  async function add() {
    busy = true;
    error = null;
    try {
      const passkey = await app.addPasskey();
      close();
      feedback.note(passkeyAddedNote(passkey));
    } catch (err) {
      if (err instanceof PasskeyCancelled) return;
      error =
        err instanceof PasskeyFailed && err.code === 'exists'
          ? m.passkeys_exists()
          : m.passkeys_failed();
    } finally {
      busy = false;
    }
  }
</script>

{#if open}
  <div
    class="bg-background fixed inset-0 z-(--z-overlay) overflow-y-auto"
    data-testid="passkey-step"
  >
    <AuthFrame title={m.passkey_step_title()} sub={m.passkey_step_desc_password()}>
      {#snippet icon()}<StateIcon icon={FingerprintPattern} />{/snippet}
      <WhyFold label={m.passkey_step_why()} testid="passkey-why">
        <p>{m.passkey_step_why_password()}</p>
        <p>{m.passkey_step_kept_password()}</p>
      </WhyFold>
      <ErrorLine message={error} />
      {#snippet actions()}
        <AuthButton disabled={busy} onclick={() => void add()} data-testid="passkey-step-add">
          <FingerprintPattern />{m.passkey_step_add()}
        </AuthButton>
        <AuthButton variant="ghost" disabled={busy} onclick={close} data-testid="passkey-step-skip"
          >{m.passkey_step_skip()}</AuthButton
        >
      {/snippet}
    </AuthFrame>
  </div>
{/if}
