<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { CardRow } from '#lib/components/ui/card-row/index.js';
  import { closeOnBack } from '#lib/back.svelte.js';
  import { readGoogleTasks } from '#lib/google-tasks.js';
  import { m } from '#lib/i18n.js';
  import SettingsBack from './SettingsBack.svelte';
  import { parseTickTick } from '#lib/ticktick.js';
  import FileImport from '../FileImport.svelte';
  import KeepImport from '../KeepImport.svelte';
  import PastedImport from '../PastedImport.svelte';
  import TodoistImport from '../TodoistImport.svelte';
  import { SettingsGroup } from './index.js';

  /**
   * Settings › Import: first the source, then its own page with only that source's controls and
   * the preview (tb2TSvmB), like Server › People's person page.
   */
  type Source = 'ticktick' | 'google' | 'keep' | 'todoist' | 'ics' | 'pasted';

  let source = $state<Source | null>(null);

  const sources = $derived<{ id: Source; name: string }[]>([
    { id: 'ticktick', name: 'TickTick' },
    { id: 'google', name: 'Google Tasks' },
    { id: 'keep', name: 'Google Keep' },
    { id: 'todoist', name: 'Todoist' },
    { id: 'ics', name: m.import_ics() },
    { id: 'pasted', name: m.import_pasted() },
  ]);

  // Phones: Back from a source goes back to the sources first.
  closeOnBack(
    () => source !== null,
    () => (source = null),
  );
</script>

{#if source}
  <div class="flex flex-col gap-6" data-testid="import-source-page">
    <SettingsBack
      label={m.settings_import()}
      onclick={() => (source = null)}
      testid="import-back"
    />
    {#if source === 'ticktick'}
      <FileImport
        title="TickTick"
        note={m.import_ticktick_desc()}
        choose={m.import_choose()}
        notIt={m.import_not_ticktick()}
        listsNote={m.import_ticktick_note()}
        accept=".csv,text/csv"
        read={async (file) => parseTickTick(await file.text())}
      />
    {:else if source === 'google'}
      <FileImport
        title="Google Tasks"
        note={m.import_google_desc()}
        choose={m.import_google_choose()}
        notIt={m.import_not_google()}
        accept=".zip,.json,application/zip,application/json"
        read={readGoogleTasks}
        testid="import-google"
      />
    {:else if source === 'keep'}
      <KeepImport />
    {:else if source === 'todoist'}
      <TodoistImport />
    {:else if source === 'ics'}
      <FileImport
        title={m.import_ics()}
        note={m.import_ics_desc()}
        choose={m.import_ics_choose()}
        notIt={(file, err) =>
          err instanceof Error && err.name === 'NoTasksError'
            ? m.import_ics_no_tasks({ name: file.name })
            : m.import_ics_invalid({ name: file.name })}
        accept=".ics,.ical,text/calendar"
        read={async (file) => (await import('#lib/vtodo.js')).readIcs(file)}
        multiple
        testid="import-ics"
      />
    {:else if source === 'pasted'}
      <PastedImport />
    {/if}
  </div>
{:else}
  <SettingsGroup testid="import-sources">
    <ul class="contents">
      {#each sources as s (s.id)}
        <li class="row-rule">
          <CardRow onclick={() => (source = s.id)} data-testid="import-source-{s.id}">
            <span class="min-w-0 flex-1 truncate text-sm">{s.name}</span>
            <ChevronRight class="text-muted-foreground size-4 shrink-0" />
          </CardRow>
        </li>
      {/each}
    </ul>
  </SettingsGroup>
{/if}
