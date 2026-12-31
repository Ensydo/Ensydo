<script lang="ts">
  import { Segment } from '#lib/components/ui/segment/index.js';
  import { segmentGlide } from '#lib/segment-glide.js';
  import { getStarted } from '#lib/get-started.svelte.js';
  import { m } from '#lib/i18n.js';
  import { app } from '#lib/app.svelte.js';
  import { project } from '#lib/tasks.js';
  import { parseTodoist, readTodoist, TodoistAuthError, type TodoistList } from '#lib/todoist.js';
  import { importTodoist, todoistConflicts } from '#lib/todoist-import.js';
  import type { Conflict } from '#lib/import.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { importProgress } from '#lib/import-progress.svelte.js';
  import ImportProgressBar from './ImportProgressBar.svelte';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { SettingsGroup, SettingsRow } from './settings/index.js';

  /**
   * Settings → Import: a whole Todoist account, read by this browser straight from Todoist's API
   * with the API token the user pastes (todoist.ts). The token is only in this field until the
   * read is done, never stored or sent anywhere else; what's read is created and encrypted here.
   * Names that clash with lists here: add to the list here, or keep both (like TickTick's).
   */
  const { data } = getWorkspace();

  let token = $state('');
  let lists = $state.raw<TodoistList[] | null>(null);
  let clashes = $state.raw<Conflict[]>([]);
  /** Per clashing name: merge into the list here (else a second list with that name) */
  let mergeChoice = $state<Record<string, boolean>>({});
  let reading = $state(false);
  /** An import runs (this one, or one started before Settings was closed: import-progress) */
  let running = $state(false);
  const busy = $derived(running || importProgress.current !== null);
  let error = $state<string | null>(null);
  /** How its last import ended (kept while Settings is closed: import-progress) */
  const ended = $derived(importProgress.ended('import-todoist'));

  const taskCount = $derived(lists?.reduce((n, l) => n + l.tasks.length, 0) ?? 0);

  async function current() {
    return project(await data.engine().storage.all(), await data.engine().spaces());
  }

  async function read(e: SubmitEvent) {
    e.preventDefault();
    if (!token.trim() || reading) return;
    reading = true;
    error = null;
    if (importProgress.ended('import-todoist')) importProgress.outcome = null;
    lists = null;
    try {
      const fetched = await readTodoist(token);
      token = '';
      lists = parseTodoist(fetched);
      clashes = todoistConflicts(lists, await current());
      mergeChoice = Object.fromEntries(clashes.map((c) => [c.key, false]));
    } catch (err) {
      error =
        err instanceof TodoistAuthError
          ? m.import_todoist_token_refused()
          : m.import_todoist_unreachable({
              reason: err instanceof Error ? err.message : String(err),
            });
    } finally {
      reading = false;
    }
  }

  async function run() {
    const found = lists;
    if (!found || !data.reader() || busy) return;
    error = null;
    running = true;
    try {
      const merge = new Set(Object.keys(mergeChoice).filter((k) => mergeChoice[k]));
      // Long: many records. Refused (too large to sync): data.edit says so.
      const result = await data.edit(
        async () => {
          const view = await current();
          const total = found.reduce((n, l) => n + l.tasks.length, 0);
          return importProgress.run(total, (made) =>
            importTodoist(data.engine(), found, view, merge, app.me?.id ?? '', made),
          );
        },
        { long: true },
      );
      if (!result) return;
      importProgress.outcome = {
        source: 'import-todoist',
        done: m.import_done({ lists: result.lists, tasks: result.tasks }),
      };
      getStarted.mark('import');
      lists = null;
    } catch (err) {
      importProgress.outcome = {
        source: 'import-todoist',
        error: m.import_failed({ reason: err instanceof Error ? err.message : String(err) }),
      };
    } finally {
      running = false;
    }
  }
</script>

<SettingsGroup title="Todoist" note={m.import_todoist_desc()} testid="import-todoist">
  <SettingsRow>
    <form class="flex flex-wrap items-center gap-2" onsubmit={read}>
      <Input
        type="password"
        bind:value={token}
        autocomplete="off"
        spellcheck={false}
        placeholder={m.import_todoist_token()}
        aria-label={m.import_todoist_token()}
        class="min-w-0 flex-1 basis-48"
        data-testid="import-todoist-token"
      />
      <Button type="submit" disabled={!token.trim() || reading || busy}>
        {reading ? m.import_todoist_reading() : m.import_todoist_read()}
      </Button>
    </form>
  </SettingsRow>
</SettingsGroup>
{#if error ?? ended?.error}<p class="text-destructive text-sm max-sm:px-4" role="alert">
    {error ?? ended?.error}
  </p>{/if}
{#if ended?.done}
  <p class="text-sm max-sm:px-4" role="status" data-testid="import-todoist-done">{ended.done}</p>
{/if}
<ImportProgressBar testid="import-todoist-progress" />
{#if lists}
  <SettingsGroup testid="import-todoist-preview">
    <!-- What was found, and the button that brings it in (not a row of its own). -->
    <SettingsRow
      label={m.import_found({ lists: lists.length, tasks: taskCount })}
      desc={clashes.length ? m.import_clash_desc() : undefined}
      class="max-sm:flex-col max-sm:items-stretch max-sm:gap-3"
    >
      <Button size="sm" class="shrink-0 max-sm:w-full" onclick={() => void run()} disabled={busy}>
        {busy ? m.import_running() : m.import_start()}
      </Button>
    </SettingsRow>
    {#if clashes.length}
      <ul class="contents">
        {#each clashes as c (c.key)}
          <li
            class="flex min-h-13 flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm row-rule"
          >
            <span class="min-w-0 truncate font-medium">{c.name}</span>
            <div class="segmented" role="radiogroup" {@attach segmentGlide} aria-label={c.name}>
              {#each [false, true] as merge (merge)}
                <Segment
                  class="basis-auto"
                  role="radio"
                  aria-checked={mergeChoice[c.key] === merge}
                  onclick={() => (mergeChoice[c.key] = merge)}
                >
                  {merge ? m.import_merge() : m.import_keep_both()}
                </Segment>
              {/each}
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </SettingsGroup>
{/if}
