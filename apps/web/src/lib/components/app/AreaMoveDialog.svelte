<script lang="ts">
  import { m } from '#lib/i18n.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * A list's move that changes who sees it (docs/decisions, q4): into a shared area
   * ("Share … ?"), or out of the shared area it's shared through ("Stop sharing … ?", or keep
   * it shared).
   */
  const { lists } = getWorkspace();
  /** The last one asked about: its words stay while the dialog fades out */
  let shown = $state(lists.areaMove);
  $effect.pre(() => {
    if (lists.areaMove) shown = lists.areaMove;
  });
  const names = $derived({
    list: shown?.list.name || m.untitled(),
    area: shown?.area.name || m.untitled(),
  });
</script>

<AlertDialog.Root
  open={lists.areaMove !== null}
  onOpenChange={(open) => {
    if (!open) void lists.confirmAreaMove(null);
  }}
>
  <AlertDialog.Content data-testid="area-move-dialog">
    <AlertDialog.Header>
      <AlertDialog.Title>
        {shown?.ask === 'share' ? m.area_share_title(names) : m.area_unshare_title(names)}
      </AlertDialog.Title>
      <AlertDialog.Description>
        {shown?.ask === 'share' ? m.area_share_body(names) : m.area_unshare_body(names)}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      {#if shown?.ask === 'share'}
        <AlertDialog.Action
          data-testid="area-move-share"
          onclick={() => void lists.confirmAreaMove('move')}
        >
          {m.area_share_confirm()}
        </AlertDialog.Action>
      {:else}
        <AlertDialog.Action
          variant="outline"
          data-testid="area-move-keep"
          onclick={() => void lists.confirmAreaMove('move')}
        >
          {m.area_unshare_keep()}
        </AlertDialog.Action>
        <AlertDialog.Action
          variant="destructive"
          data-testid="area-move-stop"
          onclick={() => void lists.confirmAreaMove('stop')}
        >
          {m.area_unshare_confirm()}
        </AlertDialog.Action>
      {/if}
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
