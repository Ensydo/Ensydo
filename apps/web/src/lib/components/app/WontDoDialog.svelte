<script lang="ts">
  import { m } from '#lib/i18n.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { repeatLabel } from '#lib/dates.js';
  import type { Task } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * Won't do on a repeating task: just this occurrence (it moves on to the next, the given-up one
   * logged as won't do) or the whole series (mOU9siuA).
   */
  const { act } = getWorkspace();
  /** The last one asked about: its title stays while the dialog fades out */
  let shown = $state<Task | null>(null);
  $effect.pre(() => {
    if (act.wontDoAsking) shown = act.wontDoAsking;
  });
  const answer = (series: boolean) => {
    const task = act.wontDoAsking;
    act.wontDoAsking = null;
    if (task) void act.wontDo(task, series);
  };
</script>

<AlertDialog.Root
  open={act.wontDoAsking !== null}
  onOpenChange={(open) => {
    if (!open) act.wontDoAsking = null;
  }}
>
  <AlertDialog.Content data-testid="wontdo-dialog">
    <AlertDialog.Header>
      <AlertDialog.Title>
        {m.wontdo_repeat_title({ title: shown?.title.trim() || m.untitled() })}
      </AlertDialog.Title>
      <AlertDialog.Description>
        {m.wontdo_repeat_desc({ repeat: shown?.repeat ? repeatLabel(shown.repeat) : '' })}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action variant="outline" data-testid="wontdo-once" onclick={() => answer(false)}>
        {m.wontdo_repeat_once()}
      </AlertDialog.Action>
      <AlertDialog.Action data-testid="wontdo-series" onclick={() => answer(true)}>
        {m.wontdo_repeat_series()}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
