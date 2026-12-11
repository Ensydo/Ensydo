<script lang="ts">
  import { m } from '#lib/i18n.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { sublistsDeep } from '#lib/nesting.js';
  import type { List } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /** An area goes to the archive: its lists with it, or do they stay (in the first area)? (q7) */
  const { data, lists } = getWorkspace();
  /** The last one asked about: its name stays while the dialog fades out */
  let shown = $state<List | null>(null);
  $effect.pre(() => {
    if (lists.archiving) shown = lists.archiving;
  });
  const inside = $derived(shown ? sublistsDeep(data.view, shown.id) : []);
</script>

<AlertDialog.Root
  open={lists.archiving !== null}
  onOpenChange={(open) => {
    if (!open) lists.archiving = null;
  }}
>
  <AlertDialog.Content data-testid="archive-area-dialog">
    <AlertDialog.Header>
      <AlertDialog.Title>
        {m.area_archive_title({ name: shown?.name || m.untitled() })}
      </AlertDialog.Title>
      <AlertDialog.Description>
        {m.area_archive_desc({ names: inside.map((l) => l.name || m.untitled()).join(', ') })}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action
        variant="outline"
        data-testid="archive-keep-lists"
        onclick={() => void lists.confirmArchive(false)}
      >
        {m.trash_inside_keep()}
      </AlertDialog.Action>
      <AlertDialog.Action
        data-testid="archive-with-lists"
        onclick={() => void lists.confirmArchive(true)}
      >
        {m.area_archive_all()}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
