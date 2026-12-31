<script lang="ts">
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { m } from '#lib/i18n.js';
  import { reauth } from '#lib/reauth.svelte.js';
  import ReauthForm from './ReauthForm.svelte';

  /**
   * "Confirm it's you" (reauth.svelte.ts): before adding a sign-in method or replacing the key
   * blob, when the session signed in more than 10 minutes ago: the password or one of the user's
   * passkeys.
   */
  let busy = $state(false);
</script>

<AlertDialog.Root
  open={reauth.asking}
  onOpenChange={(next) => {
    if (!next && !busy) reauth.done(false);
  }}
>
  <!-- Above Settings, which may be open when a change there asks. -->
  <AlertDialog.Content data-testid="reauth" class="z-(--z-toast)" overlayClass="z-(--z-toast)">
    <AlertDialog.Header>
      <AlertDialog.Title>{m.reauth_title()}</AlertDialog.Title>
      <AlertDialog.Description>{m.reauth_desc()}</AlertDialog.Description>
    </AlertDialog.Header>
    <ReauthForm bind:busy onconfirmed={() => reauth.done(true)} />
    <AlertDialog.Footer>
      <AlertDialog.Cancel disabled={busy}>{m.action_cancel()}</AlertDialog.Cancel>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
