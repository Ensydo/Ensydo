<script lang="ts">
  import {
    importKeep,
    keepPreview,
    type KeepInput,
    type KeepLeftWhy,
    type KeepMade,
    type KeepPreview,
  } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { getStarted } from '#lib/get-started.svelte.js';
  import { m } from '#lib/i18n.js';
  import { importProgress } from '#lib/import-progress.svelte.js';
  import { keepBegins, keepWasCutOff } from '#lib/keep-cut-off.js';
  import { keepFitting, readKeep, type KeepTakeout } from '#lib/keep-takeout.js';
  import { ui } from '#lib/ui.svelte.js';
  import { attachImported } from '#lib/waiting-files.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { FilePick } from '#lib/components/ui/file-pick/index.js';
  import ImportProgressBar from './ImportProgressBar.svelte';
  import { SettingsGroup, SettingsRow } from './settings/index.js';

  /**
   * Settings › Import › Google Keep (qBqE1nsP): the notes of a Google Takeout, counted first with
   * what stays out and why, then brought into lists of their own. It only adds.
   */
  const { data, nav } = getWorkspace();
  const testid = 'import-keep';

  let fileInput = $state<HTMLInputElement | null>(null);
  let takeout: KeepTakeout | null = null;
  let input: KeepInput | null = null;
  let preview = $state.raw<KeepPreview | null>(null);
  /** The preview's notes are in: what stayed out is still shown */
  let brought = $state(false);
  let reading = $state(false);
  let running = $state(false);
  let error = $state<string | null>(null);
  /** The app was closed in the middle of the last one: the same file brings the rest */
  let cutOff = $state(false);
  /** (Read again when the tab is back: another one may have ended or cut off its own.) */
  async function lookForCutOff() {
    const reader = data.reader();
    if (reader) cutOff = await keepWasCutOff(reader);
  }
  void lookForCutOff();
  const busy = $derived(reading || running || importProgress.current !== null);
  /** How its last import ended (kept while Settings is closed: import-progress) */
  const ended = $derived(importProgress.ended(testid));
  const count = $derived(preview ? preview.notes + preview.checklists : 0);

  /** The next step is another button: Bring them in, then Open the list */
  const quiet = $derived(ended ? !ended.error : count > 0);

  /** What was found, a row each for what there is */
  const rows = $derived(
    preview
      ? [
          { label: m.import_keep_notes(), n: preview.notes },
          { label: m.import_keep_checklists(), n: preview.checklists },
          { label: m.import_keep_archived(), n: preview.archived },
          { label: m.import_keep_labels(), n: preview.labels },
          { label: m.import_keep_pictures(), n: preview.pictures },
          { label: m.import_keep_files(), n: preview.files },
        ].filter((r) => r.n > 0)
      : [],
  );
  const whyLeft: Record<KeepLeftWhy, () => string> = {
    trashed: m.import_keep_left_trashed,
    empty: m.import_keep_left_empty,
    twice: m.import_keep_left_twice,
    broken: m.import_keep_left_broken,
    tooLong: m.import_keep_left_too_long,
    filesOff: m.import_keep_left_files_off,
    fileMissing: m.import_keep_left_file_missing,
    fileTooBig: m.import_keep_left_file_too_big,
    labels: m.import_keep_left_labels,
    colours: m.import_keep_left_colours,
    formatting: m.import_keep_left_formatting,
    people: m.import_keep_left_people,
    reminders: m.import_keep_left_reminders,
  };
  /** The first few by name, and that there are more */
  const names = (l: KeepPreview['left'][number]) =>
    l.names.join(', ') + (l.names.length && l.count > l.names.length ? ', …' : '');

  async function picked(e: Event) {
    const from = e.currentTarget as HTMLInputElement;
    const files = [...(from.files ?? [])];
    from.value = '';
    if (!files.length || busy) return;
    error = null;
    preview = takeout = input = null;
    brought = false;
    if (importProgress.ended(testid)) importProgress.outcome = null;
    reading = true;
    try {
      takeout = await readKeep(files);
      input = {
        files: takeout.files,
        entries: takeout.entries,
        words: {
          list: m.import_keep_list(),
          archive: m.import_keep_archive(),
          picture: m.import_keep_picture(),
        },
        maxFileBytes: app.me?.files?.maxFileBytes,
      };
      preview = keepPreview(input);
      const not = preview ? takeout.unread : files.map((f) => f.name);
      error = not.length ? not.map((name) => m.import_keep_not({ name })).join(' ') : null;
    } catch (err) {
      error = m.import_failed({ reason: err instanceof Error ? err.message : String(err) });
    } finally {
      reading = false;
    }
  }

  async function run() {
    const what = input;
    const from = takeout;
    const total = count;
    if (!what || !from || !data.reader() || busy) return;
    error = null;
    running = true;
    const engine = data.engine();
    let ends: Awaited<ReturnType<typeof keepBegins>> | undefined;
    let whole = false;
    try {
      // Long: many records. Refused (too large to sync): data.edit says so.
      const made = await data.edit(
        async () => {
          ends = await keepBegins(engine);
          return importProgress.run(total, (tell) => importKeep(engine, what, tell), 'notes');
        },
        { long: true },
      );
      if (!made) return;
      brought = true;
      const failed = await attach(made, from);
      // (Logged out meanwhile: the rest of its pictures didn't come.)
      whole = data.reader() === engine;
      const coming = made.attach.length - failed;
      const said = [
        m.import_keep_done({ count: made.notes }),
        made.already && m.import_keep_already({ count: made.already }),
        coming && m.import_keep_files_coming({ count: coming }),
        failed && m.import_keep_files_failed({ count: failed }),
      ];
      importProgress.outcome = {
        source: testid,
        done: said.filter(Boolean).join(' '),
        list: made.list,
      };
      getStarted.mark('import');
    } catch (err) {
      importProgress.outcome = {
        source: testid,
        error: m.import_failed({ reason: err instanceof Error ? err.message : String(err) }),
      };
    } finally {
      running = false;
      if (ends) {
        await ends(whole);
        await lookForCutOff();
      }
    }
  }

  function openList(id: string) {
    ui.settings = false;
    nav.show(id);
  }

  /** Puts the pictures on the notes, as many as the server has room for; returns how many not. */
  async function attach({ attach: all }: KeepMade, from: KeepTakeout): Promise<number> {
    const limits = app.me?.files;
    if (!limits || !all.length) return all.length;
    const fit = keepFitting(all, from.size, limits);
    const files = fit.map((a) => ({
      owner: { id: a.item, taskId: a.item, listId: a.list },
      addedAt: a.addedAt,
      open: () => from.open(a, limits.maxFileBytes),
    }));
    const failed = await importProgress.run(
      files.length,
      (tell) => attachImported(files, tell),
      'files',
    );
    return failed + all.length - fit.length;
  }
</script>

<svelte:document onvisibilitychange={() => !document.hidden && void lookForCutOff()} />

<FilePick
  bind:ref={fileInput}
  accept=".zip,.json,application/zip,application/json"
  multiple
  data-testid="{testid}-file"
  onchange={picked}
/>
<SettingsGroup
  title="Google Keep"
  note={cutOff && !busy && !preview && !ended ? m.import_keep_cut_off() : undefined}
>
  <SettingsRow label={m.import_file()} desc={m.import_keep_desc()} stacks>
    <Button
      size="sm"
      variant={quiet ? 'secondary' : 'default'}
      class="shrink-0 max-sm:w-full"
      onclick={() => fileInput?.click()}
      disabled={busy}
      aria-label={m.import_google_choose()}
      >{reading ? m.import_todoist_reading() : m.import_file_go()}</Button
    >
  </SettingsRow>
</SettingsGroup>
{#if error ?? ended?.error}<p class="text-destructive text-sm max-sm:px-4" role="alert">
    {error ?? ended?.error}
  </p>{/if}
{#if ended?.done}
  {@const list = ended.list}
  <div class="flex flex-col items-start gap-3 max-sm:px-4">
    <p class="text-sm" role="status" data-testid="{testid}-done">{ended.done}</p>
    {#if list && nav.shownLists.some((l) => l.id === list)}
      <Button size="sm" class="max-sm:w-full" onclick={() => openList(list)}>
        {m.import_keep_open()}
      </Button>
    {/if}
  </div>
{/if}
<ImportProgressBar testid="{testid}-progress" />
{#if preview && count && !brought}
  <SettingsGroup testid="{testid}-preview" note={m.import_keep_adds()}>
    <SettingsRow label={m.import_keep_found({ count })} stacks>
      <Button size="sm" class="shrink-0 max-sm:w-full" onclick={() => void run()} disabled={busy}>
        {running ? m.import_running() : m.import_keep_go()}
      </Button>
    </SettingsRow>
    <ul class="contents">
      {#each rows as r (r.label)}
        <SettingsRow el="li" label={r.label}>
          <span class="text-muted-foreground text-sm tabular-nums">{r.n}</span>
        </SettingsRow>
      {/each}
    </ul>
  </SettingsGroup>
{/if}
{#if preview?.left.length}
  <SettingsGroup title={m.import_keep_left()} testid="{testid}-left">
    <ul class="contents">
      {#each preview.left as l (l.why)}
        <SettingsRow el="li" label={whyLeft[l.why]()} desc={names(l)}>
          <span class="text-muted-foreground text-sm tabular-nums">{l.count}</span>
        </SettingsRow>
      {/each}
    </ul>
  </SettingsGroup>
{/if}
