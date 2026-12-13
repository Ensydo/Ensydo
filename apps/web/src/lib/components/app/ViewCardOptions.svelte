<script lang="ts">
  import { groupings, sortings } from '#lib/arrange.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ViewOptions from './ViewOptions.svelte';

  /**
   * The phone's View sheet for Tasks (ViewSheet: as
   * on desktop, without the keyboard shortcuts): the desktop header's View options
   * (ViewOptions) in place, with the props PageHeader gives them, without the key hints.
   * Desktop-only rows that do nothing on a phone (Width, tasks opening beside the list) are left
   * out; Tasks open is the phone's (in place or a sheet).
   */
  /** Only the choices or only the defaults line (ViewSheet shows that last) */
  const { part }: { part?: 'options' | 'defaults' } = $props();
  const { nav, model, shell } = getWorkspace();
  const list = $derived(nav.list);
  const board = $derived(nav.board);
  const config = $derived(model.config);
  /** An area's board: its columns are its lists, no grouping or Completed */
  const areaBoard = $derived(board && list?.kind === 'area');
</script>

{#if model.configurable}
  <div
    class="min-w-0"
    data-testid={part === 'defaults' ? 'view-card-defaults' : 'view-card-options'}
  >
    <ViewOptions
      inline
      {part}
      keys={false}
      config={model.boardGroup ? { ...config, group: model.boardGroup } : config}
      groups={areaBoard
        ? []
        : groupings(list ? (board ? 'board' : 'list') : board ? 'smart-board' : model.configKind)}
      sorts={sortings(list ? 'list' : model.configKind)}
      onconfig={model.setConfig}
      layout={nav.preset ?? nav.layout}
      onlayout={(l) => (nav.preset ? nav.choosePreset(l) : l !== 'notebook' && nav.chooseLayout(l))}
      notebookOption={!!nav.preset}
      boardDone={board && !areaBoard && list ? (config.done ?? 'column') : null}
      onboarddone={(done) => {
        model.setConfig({ done });
        // (Hidden: the Completed column goes, as its chip turns off, Nd78SGCk.)
        if (done === 'hidden') model.doneOpen.current = false;
      }}
      cardShows={board ? model.cardShows : null}
      oncardshows={(card) => model.setConfig({ card })}
      boardCards={board ? model.boardCards : null}
      onboardcards={(cards) => model.setConfig({ cards })}
      titleLines={config.lines ?? 2}
      ontitlelines={(lines) => model.setConfig({ lines })}
      description={!!config.notes}
      ondescription={nav.current === 'notes' ? undefined : (notes) => model.setConfig({ notes })}
      overdue={nav.current === 'today' && !board ? (config.overdue ?? 'default') : null}
      onoverdue={(o) => model.setConfig({ overdue: o === 'default' ? undefined : o })}
      defaults={list
        ? { changed: model.changed, onreset: model.resetLook, onuse: model.useForNewLists }
        : null}
      phoneDetails={prefs.phoneDetails.current}
      onphonedetails={(v) => {
        shell.expandedId = null;
        prefs.phoneDetails.current = v;
      }}
    />
  </div>
{/if}
