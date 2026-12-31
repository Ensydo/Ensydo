<script lang="ts">
  import { Segment } from '#lib/components/ui/segment/index.js';
  import { segmentGlide } from '#lib/segment-glide.js';
  import { getStarted } from '#lib/get-started.svelte.js';
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { project } from '#lib/tasks.js';
  import type { TickTickList } from '#lib/ticktick.js';
  import {
    chosen,
    conflicts as findConflicts,
    folderKey,
    keyOf,
    importTickTick,
    splitEmoji,
    type Conflict,
    type ListChoice,
  } from '#lib/import.js';
  import { importProgress } from '#lib/import-progress.svelte.js';
  import ImportProgressBar from './ImportProgressBar.svelte';
  import ListIcon from './ListIcon.svelte';
  import { ensurePersonalArea } from '#lib/nesting.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { FilePick } from '#lib/components/ui/file-pick/index.js';
  import { SettingsGroup, SettingsRow } from './settings/index.js';

  /**
   * Settings → Import: a file from another app (a TickTick backup, a Google Takeout, .ics files) becomes
   * lists, sections and tasks, encrypted here before anything reaches the server. Lists already
   * here stay as they are; for names that clash, the user picks between adding to the list here
   * or keeping both. Every list of the file is shown with Keep · Omit · Archive (2Jv7PR9c: TickTick
   * exports no archived state), and a bar shows how far the import is (f6udftS8).
   */
  let {
    title,
    note,
    listsNote,
    choose,
    notIt,
    accept,
    read,
    multiple = false,
    testid = 'import',
  }: {
    title: string;
    note: string;
    /** Under the found lists, over the choice for each (what the file can't tell) */
    listsNote?: string;
    /** The button's label */
    choose: string;
    /** The error for a file that isn't one (or from what `read` threw for it) */
    notIt: string | ((file: File, err: unknown) => string);
    accept: string;
    /** Reads the file; throws if it isn't one */
    read: (file: File) => Promise<TickTickList[]>;
    /** Several files at once: their lists together, an error for each file that isn't one */
    multiple?: boolean;
    /** Prefix of the test IDs (`-file`, `-preview`, `-done`) */
    testid?: string;
  } = $props();

  const { data } = getWorkspace();

  let fileInput = $state<HTMLInputElement | null>(null);
  let lists = $state.raw<TickTickList[] | null>(null);
  let clashes = $state.raw<Conflict[]>([]);
  /** Per clashing name: merge into the list here (else a second list with that name) */
  let mergeChoice = $state<Record<string, boolean>>({});
  /** Per list of `lists` (by index): keep, omit or archive it */
  let listChoice = $state<ListChoice[]>([]);
  /** An import runs (this one, or one started before Settings was closed) */
  let running = $state(false);
  const busy = $derived(running || importProgress.current !== null);
  let error = $state<string | null>(null);
  /** How its last import ended (kept while Settings is closed: import-progress) */
  const ended = $derived(importProgress.ended(testid));

  const taskCount = $derived(lists?.reduce((n, l) => n + l.tasks.length, 0) ?? 0);
  /**
   * The names that clash, for the lists not left out (a folder's while any list of it isn't). An
   * archived list is always one of its own (importTickTick): no choice to add it to yours.
   */
  const shownClashes = $derived.by(() => {
    const left = chosen(lists ?? [], listChoice);
    return clashes.filter((c) =>
      left.some((l) =>
        c.kind === 'list'
          ? !l.archived && keyOf(l.name) === c.key
          : !!l.folder && folderKey(l.folder) === c.key,
      ),
    );
  });
  /** The lists by folder, in the file's order (no folder: "Lists") */
  const groups = $derived.by(() => {
    const out: { folder: string | null; rows: number[] }[] = [];
    for (const [i, l] of (lists ?? []).entries()) {
      const group = out.find((g) => g.folder === l.folder);
      if (group) group.rows.push(i);
      else out.push({ folder: l.folder, rows: [i] });
    }
    return out;
  });
  const choices: ListChoice[] = ['keep', 'omit', 'archive'];
  const choiceLabel = (c: ListChoice) =>
    c === 'keep'
      ? m.import_list_keep()
      : c === 'omit'
        ? m.import_list_omit()
        : m.import_list_archive();

  async function current() {
    return project(await data.engine().storage.all(), await data.engine().spaces());
  }

  async function picked(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files.length) return;
    error = null;
    if (importProgress.ended(testid)) importProgress.outcome = null;
    const found: TickTickList[] = [];
    const problems: string[] = [];
    for (const file of files) {
      try {
        found.push(...(await read(file)));
      } catch (err) {
        problems.push(typeof notIt === 'string' ? notIt : notIt(file, err));
      }
    }
    error = problems.length ? [...new Set(problems)].join(' ') : null;
    lists = found.length ? found : null;
    clashes = found.length ? findConflicts(found, await current()) : [];
    mergeChoice = Object.fromEntries(clashes.map((c) => [c.key, false]));
    // Keep everything, unless the file says a list is archived.
    listChoice = found.map((l) => (l.archived ? 'archive' : 'keep'));
  }

  async function run() {
    const found = lists && chosen(lists, listChoice);
    if (!found?.length || !data.reader() || busy) return;
    error = null;
    running = true;
    try {
      const merge = new Set(Object.keys(mergeChoice).filter((k) => mergeChoice[k]));
      // Long: many records. Refused (too large to sync): data.edit says so.
      const result = await data.edit(
        async () => {
          // "Personal" first, if the user has no area yet: a folder's new area doesn't take
          // their lists (as a new area doesn't: list-actions' newArea).
          if (found.some((l) => l.folder)) await ensurePersonalArea(data.engine());
          const view = await current();
          const total = found.reduce((n, l) => n + l.tasks.length, 0);
          return importProgress.run(total, (made) =>
            importTickTick(data.engine(), found, view, merge, made),
          );
        },
        { long: true },
      );
      if (!result) return;
      importProgress.outcome = {
        source: testid,
        done: m.import_done({ lists: result.lists, tasks: result.tasks }),
      };
      getStarted.mark('import');
      lists = null;
    } catch (err) {
      importProgress.outcome = {
        source: testid,
        error: m.import_failed({ reason: err instanceof Error ? err.message : String(err) }),
      };
    } finally {
      running = false;
    }
  }
</script>

<FilePick bind:ref={fileInput} {accept} {multiple} data-testid="{testid}-file" onchange={picked} />
<!-- The file and what it is in one row, its button beside it (not a lone button in a card). -->
<SettingsGroup {title}>
  <SettingsRow
    label={m.import_file()}
    desc={note}
    class="max-sm:flex-col max-sm:items-stretch max-sm:gap-3"
  >
    <!-- The screen's one action: the accent -->
    <Button
      size="sm"
      class="shrink-0 max-sm:w-full"
      onclick={() => fileInput?.click()}
      disabled={busy}
      aria-label={choose}>{m.import_file_go()}</Button
    >
  </SettingsRow>
</SettingsGroup>
{#if error ?? ended?.error}<p class="text-destructive text-sm max-sm:px-4" role="alert">
    {error ?? ended?.error}
  </p>{/if}
{#if ended?.done}<p class="text-sm max-sm:px-4" role="status" data-testid="{testid}-done">
    {ended.done}
  </p>{/if}
<ImportProgressBar testid="{testid}-progress" />
{#if lists}
  <SettingsGroup testid="{testid}-preview" note={listsNote}>
    <!-- What was found, and the button that brings it in (not a row of its own). -->
    <SettingsRow
      label={m.import_found({ lists: lists.length, tasks: taskCount })}
      desc={shownClashes.length ? m.import_clash_desc() : undefined}
      class="max-sm:flex-col max-sm:items-stretch max-sm:gap-3"
    >
      <Button
        size="sm"
        class="shrink-0 max-sm:w-full"
        onclick={() => void run()}
        disabled={busy || listChoice.every((c) => c === 'omit')}
      >
        {busy ? m.import_running() : m.import_start()}
      </Button>
    </SettingsRow>
    {#if shownClashes.length}
      <ul class="contents">
        {#each shownClashes as c (c.key)}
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
                  disabled={busy}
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
  <!-- Every list of the file, by folder, each with Keep · Omit · Archive (2Jv7PR9c). -->
  {#each groups as g (g.folder ?? '')}
    <SettingsGroup title={g.folder ?? m.import_lists()} testid="{testid}-lists">
      <ul class="contents">
        {#each g.rows as i (i)}
          {@const l = lists[i]!}
          {@const shown = splitEmoji(l.name)}
          <li
            class="flex min-h-13 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 text-sm row-rule"
            data-testid="{testid}-list"
          >
            <span class="flex min-w-0 items-center gap-2">
              {#if shown.icon}<ListIcon
                  list={{ icon: shown.icon, color: null, inbox: false }}
                />{/if}
              <span class="flex min-w-0 flex-col">
                <span class="truncate font-medium" data-testid="{testid}-list-name"
                  >{shown.name}</span
                >
                <span class="text-muted-foreground text-meta"
                  >{m.import_list_tasks({ tasks: l.tasks.length })}</span
                >
              </span>
            </span>
            <div class="segmented" role="radiogroup" {@attach segmentGlide} aria-label={shown.name}>
              {#each choices as c (c)}
                <Segment
                  role="radio"
                  aria-checked={listChoice[i] === c}
                  disabled={busy}
                  onclick={() => (listChoice[i] = c)}
                >
                  {choiceLabel(c)}
                </Segment>
              {/each}
            </div>
          </li>
        {/each}
      </ul>
    </SettingsGroup>
  {/each}
{/if}
