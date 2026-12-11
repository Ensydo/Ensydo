<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { afterClose } from '#lib/back.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { ui } from '#lib/ui.svelte.js';
  import { m } from '#lib/i18n.js';
  import BackupSettings from '../BackupSettings.svelte';
  import ExportData from '../ExportData.svelte';
  import { SettingsGroup, SettingsPart, SettingsRow } from './index.js';

  /**
   * Settings › Your data: Backup and Export were two pages with a button each; in
   * local mode Delete everything comes last (it was in Profile, cDIsqml6; an account's Delete
   * account stays at the end of Privacy & security).
   */

  /** Settings goes first: LogoutDialog's question would open beneath it. */
  function deleteEverything() {
    ui.settings = false;
    void afterClose(() => void app.deleteLocal());
  }
</script>

<SettingsPart title={m.settings_backup()} testid="data-backup">
  <BackupSettings />
</SettingsPart>
<SettingsPart title={m.settings_export()} desc={m.export_desc()} testid="data-export">
  <ExportData />
</SettingsPart>
{#if app.local}
  <SettingsPart
    title={m.local_delete_group()}
    desc={m.local_delete_group_desc()}
    testid="data-delete"
  >
    <SettingsGroup testid="local-delete">
      <SettingsRow label={m.local_delete_row()}>
        <Button
          variant="outline"
          size="sm"
          class="text-destructive shrink-0"
          onclick={deleteEverything}
          aria-label={m.local_delete_start()}
          data-testid="logout">{m.local_delete_go()}</Button
        >
      </SettingsRow>
    </SettingsGroup>
  </SettingsPart>
{/if}
