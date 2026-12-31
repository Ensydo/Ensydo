<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { importProgress } from '#lib/import-progress.svelte.js';
  import { Progress } from '#lib/components/ui/progress/index.js';
  import { SettingsGroup, SettingsRow } from './settings/index.js';

  /** How far the running import is (f6udftS8), on every import page while one runs. */
  let { testid }: { testid: string } = $props();

  const label = (p: NonNullable<typeof importProgress.current>) =>
    p.unit === 'notes'
      ? m.import_keep_progress(p)
      : p.unit === 'files'
        ? m.import_keep_files_progress(p)
        : m.import_progress(p);
</script>

{#if importProgress.current}
  {@const p = importProgress.current}
  <SettingsGroup {testid}>
    <SettingsRow>
      <div class="flex items-baseline justify-between gap-3 text-sm">
        <span class="font-medium">{m.import_running()}</span>
        <span class="text-muted-foreground text-meta tabular-nums">{label(p)}</span>
      </div>
      <Progress value={p.done} max={Math.max(p.total, 1)} quiet aria-label={m.import_running()} />
    </SettingsRow>
  </SettingsGroup>
{/if}
