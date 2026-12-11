<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { app } from '#lib/app.svelte.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';

  const n = $derived(app.logoutPending ?? 0);
</script>

<AlertDialog.Root
  open={app.logoutPending !== null}
  onOpenChange={(open) => {
    if (!open) app.logoutPending = null;
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{app.local ? m.local_delete_title() : m.logout_title()}</AlertDialog.Title>
      <AlertDialog.Description>
        {app.local ? m.local_delete_text() : m.logout_unsynced({ count: n })}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action
        variant="destructive"
        onclick={() => void (app.local ? app.deleteLocal(true) : app.logout(true))}
      >
        {app.local ? m.local_delete_action() : m.action_logout()}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
