<script lang="ts">
  import { untrack } from 'svelte';
  import { m } from '#lib/i18n.js';
  import * as api from '#lib/api.js';
  import { app } from '#lib/app.svelte.js';
  import { onlyLooks } from '#lib/areas.svelte.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import type { List } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * Leaving a shared list asks first (GDzc6Y7D): from the list menu and the share sheet. Its
   * owner by name when the server says who it is (offline: "Its owner").
   */
  const { lists } = getWorkspace();
  /** The last one asked about: its name stays while the dialog fades out */
  let shown = $state<List | null>(null);
  let owner = $state<string | null>(null);
  /**
   * (6p0xZrPZ) A list this user only watches: someone else's routine, Stop watching (kept with
   * `shown`: once left, the list's role is gone while the dialog fades out)
   */
  let watched = $state(false);
  $effect.pre(() => {
    const l = lists.leaving;
    if (!l) return;
    shown = l;
    watched = l.forRoutine && untrack(() => onlyLooks(l.id));
  });
  $effect(() => {
    const l = lists.leaving;
    owner = null;
    if (!l) return;
    void api
      .getMembers(l.id)
      .then((res) => {
        const o = res.members.find((u) => u.role === 'owner');
        if (o && lists.leaving === l) owner = app.nameOf(o.id, o.email) || null;
      })
      .catch(() => {});
  });
</script>

<AlertDialog.Root
  open={lists.leaving !== null}
  onOpenChange={(open) => {
    if (!open) lists.leaving = null;
  }}
>
  <AlertDialog.Content data-testid="leave-list-dialog">
    <AlertDialog.Header>
      <AlertDialog.Title
        >{(watched ? m.unwatch_title : m.leave_title)({
          name: shown?.name || m.untitled(),
        })}</AlertDialog.Title
      >
      <AlertDialog.Description>
        {#if watched || shown?.forRoutine}
          <!-- A routine's own list isn't a list to the user: it's the routine that goes -->
          {owner ? m.unwatch_desc({ owner }) : m.unwatch_desc_owner()}
        {:else}
          {owner ? m.leave_desc({ owner }) : m.leave_desc_owner()}
        {/if}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action
        variant="destructive"
        data-testid="leave-list-confirm"
        onclick={() => void lists.confirmLeave()}
      >
        {watched ? m.routine_unwatch() : shown?.forRoutine ? m.routine_leave() : m.share_leave()}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
