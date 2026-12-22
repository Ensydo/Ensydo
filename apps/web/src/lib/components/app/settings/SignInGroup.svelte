<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import ChangePassword from '../ChangePassword.svelte';
  import TwoStepSettings from '../TwoStepSettings.svelte';
  import EmailStatus from './EmailStatus.svelte';
  import SettingsGroup from './SettingsGroup.svelte';

  /**
   * Settings › Privacy & security, first under "Login & unlock" (nLGOWYoo): one group with a
   * row per way in, each row's action opening in place: Email, Password and Two-step sign-in. Passkeys keep their own list above.
   */
  let { emailEditing = $bindable(false) }: { emailEditing?: boolean } = $props();
</script>

{#if app.me}
  <SettingsGroup testid="sign-in">
    <EmailStatus bind:editing={emailEditing} />
    <ChangePassword />
    <TwoStepSettings />
  </SettingsGroup>
{/if}
