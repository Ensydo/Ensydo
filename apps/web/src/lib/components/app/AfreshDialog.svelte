<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { m } from '#lib/i18n.js';

  /** Asks before data nothing can open any more goes, when it may hold unsynced changes. */
</script>

<AlertDialog.Root
  open={!!app.pendingAfresh}
  onOpenChange={(open) => {
    if (!open) app.answerAfresh(false);
  }}
>
  <AlertDialog.Content data-testid="afresh-ask">
    <AlertDialog.Header>
      <AlertDialog.Title>{m.afresh_title()}</AlertDialog.Title>
      <AlertDialog.Description>{m.afresh_text()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action
        variant="destructive"
        onclick={() => app.answerAfresh(true)}
        data-testid="afresh-ok"
      >
        {m.afresh_ok()}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
