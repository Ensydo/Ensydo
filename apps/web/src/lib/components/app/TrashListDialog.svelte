<script lang="ts">
  import { m } from '#lib/i18n.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { sublistsDeep } from '#lib/nesting.js';
  import type { List } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * A list with lists inside, or an area, goes to the trash: them too, or do they stay (at the
   * top; an area's go to the user's first area)?
   */
  const { data, lists } = getWorkspace();
  /** The last one asked about: its name stays while the dialog fades out */
  let shown = $state<List | null>(null);
  $effect.pre(() => {
    if (lists.trashing) shown = lists.trashing;
  });
  const inside = $derived(shown ? sublistsDeep(data.view, shown.id) : []);
</script>

<AlertDialog.Root
  open={lists.trashing !== null}
  onOpenChange={(open) => {
    if (!open) lists.trashing = null;
  }}
>
  <AlertDialog.Content data-testid="trash-list-dialog">
    <AlertDialog.Header>
      <AlertDialog.Title>
        {m.trash_inside_title({ name: shown?.name || m.untitled() })}
      </AlertDialog.Title>
      <AlertDialog.Description>
        {(shown?.kind === 'area' ? m.area_trash_desc : m.trash_inside_desc)({
          names: inside.map((l) => l.name || m.untitled()).join(', '),
        })}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action
        variant="outline"
        data-testid="trash-keep-inside"
        onclick={() => void lists.confirmTrash(false)}
      >
        {m.trash_inside_keep()}
      </AlertDialog.Action>
      <AlertDialog.Action
        variant="destructive"
        data-testid="trash-with-inside"
        onclick={() => void lists.confirmTrash(true)}
      >
        {m.trash_inside_all()}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
