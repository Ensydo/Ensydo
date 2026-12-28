<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { exportAll, exportName, saveExport, toJson } from '#lib/export.js';
  import { reportError } from '#lib/report.js';
  import { project } from '#lib/tasks.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { SettingsGroup, SettingsRow } from './settings/index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  const { data } = getWorkspace();

  /**
   * Settings → Export: everything as one JSON file, made here from the decrypted local data. The
   * file is not encrypted: the user keeps it safe.
   */
  let busy = $state(false);
  let failed = $state(false);

  async function run() {
    failed = false;
    const engine = data.reader();
    if (!engine) return;
    busy = true;
    try {
      const view = project(await engine.storage.all(), await engine.spaces());
      await saveExport('json', toJson(exportAll(view)), exportName('ensydo'));
    } catch (err) {
      reportError('export', err);
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

<SettingsGroup>
  <SettingsRow label={m.export_row()}>
    <Button
      variant="outline"
      size="sm"
      onclick={run}
      disabled={busy}
      aria-label={m.export_all()}
      data-testid="export-all">{m.export_go()}</Button
    >
  </SettingsRow>
</SettingsGroup>
{#if failed}<p class="text-destructive px-4 text-sm" role="alert">{m.export_failed()}</p>{/if}
