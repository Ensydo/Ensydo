<script lang="ts">
  import { getStarted } from '#lib/get-started.svelte.js';
  import { m } from '#lib/i18n.js';
  import { app } from '#lib/app.svelte.js';
  import { onlyLooks } from '#lib/areas.svelte.js';
  import { project } from '#lib/tasks.js';
  import { parsePasted } from '#lib/pasted.js';
  import { importPasted } from '#lib/import.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Textarea } from '#lib/components/ui/textarea/index.js';
  import { cn } from '#lib/utils.js';
  import { dueLabel } from '#lib/dates.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { SettingsGroup, SettingsRow, SettingsSelect } from './settings/index.js';

  /**
   * Settings → Import: pasted text or Markdown, one task per line (pasted.ts), for every app
   * without an importer of its own. A preview shows what becomes a section, task and subtask; it
   * goes into a new list or one here. Read and encrypted on this device, like any edit.
   */
  const { data } = getWorkspace();

  const NEW = 'new';
  let text = $state('');
  let target = $state(NEW);
  let name = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let done = $state<string | null>(null);

  const parsed = $derived(text.trim() ? parsePasted(text) : null);
  const count = $derived(parsed?.tasks.length ?? 0);
  /** Each task's depth, for the preview */
  const depth = $derived.by(() => {
    const d: Record<string, number> = {};
    for (const t of parsed?.tasks ?? []) d[t.key] = t.parentKey ? (d[t.parentKey] ?? 0) + 1 : 0;
    return d;
  });
  /** The preview's rows: a section's name above its first task */
  const rows = $derived(
    (parsed?.tasks ?? []).map((t, i, all) => ({
      task: t,
      section: t.section && t.section !== all[i - 1]?.section ? t.section : null,
    })),
  );
  const options = $derived([
    { value: NEW, label: m.new_list() },
    ...data.view.lists
      .filter((l) => !onlyLooks(l.id))
      .map((l) => ({ value: l.id, label: l.name || m.untitled() })),
  ]);
  const summary = $derived(
    count
      ? [
          m.import_pasted_found({ count }),
          parsed?.sections.length
            ? m.import_pasted_sections({ count: parsed.sections.length })
            : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : m.import_pasted_none(),
  );
  const listName = $derived(name.trim() || parsed?.title || m.import_pasted_default_name());

  async function run() {
    const found = parsed;
    const title = listName;
    if (!found || !count || !data.reader()) return;
    busy = true;
    error = null;
    try {
      // Long: many records. Refused (too large to sync): data.edit says so.
      const result = await data.edit(
        async () =>
          importPasted(
            data.engine(),
            { ...found, name: title },
            project(await data.engine().storage.all(), await data.engine().spaces()),
            target === NEW ? null : target,
            app.synced.defaultReminder.current,
          ),
        { long: true },
      );
      if (!result) return;
      done = m.import_pasted_done({
        count: result.tasks,
        list:
          target === NEW ? listName : (data.view.lists.find((l) => l.id === target)?.name ?? ''),
      });
      getStarted.mark('import');
      text = '';
      name = '';
    } catch (err) {
      error = m.import_failed({ reason: err instanceof Error ? err.message : String(err) });
    } finally {
      busy = false;
    }
  }
</script>

<SettingsGroup title={m.import_pasted()} note={m.import_pasted_desc()} testid="import-pasted">
  <SettingsRow>
    <Textarea
      bind:value={text}
      oninput={() => (done = null)}
      placeholder={m.import_pasted_placeholder()}
      aria-label={m.import_pasted()}
      code
      class="max-h-72"
      data-testid="import-pasted-text"
    />
  </SettingsRow>
</SettingsGroup>
{#if error}<p class="text-destructive text-sm max-sm:px-4" role="alert">{error}</p>{/if}
{#if done}
  <p class="text-sm max-sm:px-4" role="status" data-testid="import-pasted-done">{done}</p>
{/if}
{#if parsed}
  <SettingsGroup testid="import-pasted-preview">
    <!-- What was read, and the button that brings it in beside it. -->
    <SettingsRow label={summary}>
      {#if count}
        <Button
          size="sm"
          class="shrink-0"
          onclick={() => void run()}
          disabled={busy}
          data-testid="import-pasted-start"
        >
          {busy ? m.import_running() : m.import_pasted_start({ count })}
        </Button>
      {/if}
    </SettingsRow>
    {#if count}
      <SettingsRow class="py-0">
        <ul
          class="-mx-1 max-h-64 overflow-y-auto px-1 py-2 text-sm"
          data-testid="import-pasted-rows"
        >
          {#each rows as { task, section } (task.key)}
            {#if section}
              <li class="section-label pt-2 pb-0.5 first:pt-0">
                {section}
              </li>
            {/if}
            <li
              class={cn(
                'flex min-w-0 items-baseline gap-2 py-0.5',
                task.completedAt && 'text-muted-foreground line-through',
              )}
              style:padding-inline-start="{(depth[task.key] ?? 0) * 1.25}rem"
            >
              <span
                class={cn(
                  'border-muted-foreground/50 relative top-0.5 size-3 shrink-0 rounded-full border',
                  task.completedAt && 'bg-muted-foreground/40 border-transparent',
                )}
                aria-hidden="true"
              ></span>
              <span class="min-w-0 truncate">{task.title}</span>
              {#if task.start || task.tags.length || task.priority}
                <span class="text-muted-foreground shrink-0 text-xs">
                  {[
                    task.start ? dueLabel(task.start) : '',
                    ...task.tags.map((t) => `#${t}`),
                    task.priority ? '!'.repeat(task.priority) : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                </span>
              {/if}
            </li>
          {/each}
        </ul>
      </SettingsRow>
      <SettingsRow label={m.import_pasted_into()} for="import-pasted-target">
        <SettingsSelect
          id="import-pasted-target"
          value={target}
          {options}
          onchange={(v) => (target = v)}
          testid="import-pasted-target"
        />
      </SettingsRow>
      {#if target === NEW}
        <SettingsRow label={m.import_pasted_name()} for="import-pasted-name">
          <Input
            id="import-pasted-name"
            bind:value={name}
            placeholder={parsed.title || m.import_pasted_default_name()}
            class="max-w-[55%]"
            data-testid="import-pasted-name"
          />
        </SettingsRow>
      {/if}
    {/if}
  </SettingsGroup>
{/if}
