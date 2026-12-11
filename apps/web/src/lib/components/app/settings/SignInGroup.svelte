<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { m } from '#lib/i18n.js';
  import ChangePassword from '../ChangePassword.svelte';
  import TwoStepSettings from '../TwoStepSettings.svelte';
  import EmailStatus from './EmailStatus.svelte';
  import SettingsGroup from './SettingsGroup.svelte';

  /**
   * Settings › Privacy & security › Sign-in (nLGOWYoo): one group with a
   * row per way in, each row's action opening in place: Email, Password and Two-step sign-in. Passkeys keep their own list above.
   */
  let { emailEditing = $bindable(false) }: { emailEditing?: boolean } = $props();
</script>

{#if app.me}
  <SettingsGroup title={m.sign_in_title()} id="sign-in-title" testid="sign-in">
    <EmailStatus bind:editing={emailEditing} />
    <ChangePassword />
    <TwoStepSettings />
  </SettingsGroup>
{/if}
