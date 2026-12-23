<script lang="ts">
  import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Eye from '@lucide/svelte/icons/eye';
  import LinkOff from '@lucide/svelte/icons/link-2-off';
  import WifiOff from '@lucide/svelte/icons/wifi-off';
  import type { Task } from '@ensydo/kernel';
  import { onMount, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { timeAgo } from '#lib/devices.js';
  import { m } from '#lib/i18n.js';
  import { markdownLite } from '#lib/markdown-lite.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { tip } from '#lib/tip.js';
  import { COLUMN_WIDTH } from '#lib/workspace/board.svelte.js';
  import { SharedView } from '#lib/viewer/shared-view.svelte.js';
  import { cn } from '#lib/utils.js';
  import BottomSheet from '../app/BottomSheet.svelte';
  import ListIcon from '../app/ListIcon.svelte';
  import SectionHeader from '../app/SectionHeader.svelte';
  import TaskDetail from '../app/TaskDetail.svelte';
  import TaskRow from '../app/TaskRow.svelte';
  import { sharedPerson } from './people.js';
  import { glideX } from '#lib/chrome-motion.svelte.js';
  import { motionIn, motionOut } from '#lib/motion/runtime/transitions.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import { EASE, MOTION, reducedMotion } from '#lib/motion/tokens.js';

  /**
   * A list opened by its read-only link (`/s/<token>#<secret>`, task 1i6f9mqd): no account and
   * nothing stored (SharedView). Shown with the app's own parts, everything that changes
   * something left out: the list's header (its icon and name, View only, Open in Ensydo, which
   * works for whoever has the list in their account), the list as a list or a board as its owner
   * picked for the link (core view-links.ts `layout`), the app's rows and section headings, and
   * a task opened in the app's side panel (on phones its sheet) with TaskDetail `readonly`.
   * Names and files come from the link (app.guest). A link that was turned off or expired, one
   * cut short, and no connection each have their own screen.
   */
  let { token }: { token: string } = $props();

  // The page is made again for another token (the route keys it).
  // svelte-ignore state_referenced_locally
  const shared = new SharedView(token, location.hash);
  let width = $state(typeof innerWidth === 'number' ? innerWidth : 1024);
  const phone = $derived(width < 640);
  let openId = $state<string | null>(null);
  /** The time, a tick a minute, for "Updated …" */
  let now = $state(Date.now());
  /** Folded sections (by ID, '' for the tasks without one), as the app folds them */
  const folded = new SvelteSet<string>();
  /** Completed tasks shown (folded at first, as in the app) */
  let doneOpen = $state(false);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    void shared.start();
    const tick = setInterval(() => (now = Date.now()), 30_000);
    const online = () => {
      if (shared.state === 'offline') void shared.start();
    };
    addEventListener('online', online);
    return () => {
      clearInterval(tick);
      removeEventListener('online', online);
      shared.stop();
      app.guest = null;
    };
  });

  const view = $derived(shared.view);
  const list = $derived(view?.lists.find((l) => l.kind === 'list') ?? view?.lists[0] ?? null);
  // The app's rows and details take names and files from the link.
  $effect(() => {
    if (!list) return;
    const people = new Map(
      [...shared.people].map(([id, p]) => {
        const s = sharedPerson(id, p, m.shared_view_someone());
        return [id, { name: s.name, initials: s.initials, color: s.color }];
      }),
    );
    app.guest = { listId: list.id, people, file: (a) => shared.file(a) };
  });

  /** As the owner picked for the link, else as the list itself is laid out */
  const board = $derived((shared.layout ?? list?.layout) === 'board');
  const top = (tasks: Task[]) => tasks.filter((t) => !t.parent);
  /** Open tasks by section, those without one (or whose section is gone) first */
  const groups = $derived.by(() => {
    if (!list) return [];
    const open = top(list.open);
    const known = new Set(list.sections.map((s) => s.id));
    const loose = open.filter((t) => !t.section || !known.has(t.section));
    return [
      { id: '', section: null, tasks: loose },
      ...list.sections.map((s) => ({
        id: s.id,
        section: s,
        tasks: open.filter((t) => t.section === s.id),
      })),
    ];
  });
  /** A list shows its sections even when empty, as the app does; not "No section" when empty */
  const listGroups = $derived(groups.filter((g) => g.section || g.tasks.length));
  /** A board shows "No section" only with tasks in it, or when there are no sections at all */
  const columns = $derived(
    groups.filter((g) => g.section || g.tasks.length || !list?.sections.length),
  );
  const doneTasks = $derived(list ? top(list.done) : []);
  const subtasksOf = (id: string) => view?.subtasks.get(id) ?? [];
  const opened = $derived(openId ? (view?.tasks.get(openId) ?? null) : null);
  /** (`opened`, under another name where a snippet's own `opened` hides it) */
  const openedNow = $derived(opened);
  /** The rows' subtask counts (only shown: folding them is the app's) */
  const subtaskInfo = (t: Task) => {
    const subs = subtasksOf(t.id);
    return subs.length
      ? {
          done: subs.filter((s) => s.completedAt).length,
          total: subs.length,
          folded: false,
          ontoggle: () => {},
        }
      : undefined;
  };

  const ownerName = $derived(shared.owner ? shared.nameOf(shared.owner) : null);
  /** The list in the app: opens for whoever has it in their account (else the app says so) */
  const appHref = $derived(list && view ? `/l/${view.links.listCode(list.id)}` : '/');

  /**
   * Wider than a phone, the page is the app's desktop shell (redesign.css, G7HeCWpV): the list on
   * a sheet on the desk, 10 px in from the window's edges, and an open task in a sheet of its own
   * at the right, sliding in from the window's edge while the list's sheet ends an inset before it
   * on the same clock (as the app's panel: DetailCard). A list's column stays centred on its
   * sheet, gliding to its new middle as the panel comes and goes.
   */
  const desk = $derived(!phone);
  const panel = $derived(desk && !!opened);
  /** The open task, kept while its panel slides away */
  let kept: Task | null = null;
  const shownTask = $derived.by(() => (opened ? (kept = opened) : kept));
  let column = $state<HTMLElement | null>(null);
  let columnWas: number | null = null;
  $effect.pre(() => {
    void panel;
    columnWas = untrack(() => column?.getBoundingClientRect().left ?? null);
  });
  $effect(() => {
    void panel;
    const [el, was] = [untrack(() => column), columnWas];
    columnWas = null;
    if (el && was !== null && !reducedMotion())
      glideX(el, el, was, { duration: MOTION.panel, easing: EASE.inOut });
  });
  /** From the window's edge, an inset past it, to where the panel is */
  const slide = (node: Element) => {
    const el = node as HTMLElement;
    const away = innerWidth + 10 - el.getBoundingClientRect().left;
    return {
      preset: {
        away: { ...REST, tx: reducedMotion() ? 0 : away },
        inMs: reducedMotion() ? 0 : MOTION.panel,
        outMs: reducedMotion() ? 0 : MOTION.panel,
        curve: CURVES.inOut,
        outCurve: CURVES.inOut,
      },
    };
  };
  const panelIn = (node: Element) => motionIn(node, slide(node));
  const panelOut = (node: Element) => motionOut(node, slide(node));

  const GET_APP = 'https://ensydo.com/download/';
  const noop = () => {};
</script>

<svelte:window bind:innerWidth={width} />
<svelte:head>
  <title>{list?.name ? `${list.name} · Ensydo` : 'Ensydo'}</title>
</svelte:head>

{#snippet mark(size = 'size-6')}
  <img src="/favicon.svg" alt="" class={cn(size, 'shrink-0')} />
{/snippet}

{#snippet screen(Icon: typeof Eye, title: string, desc: string, retry: boolean)}
  <div class="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
    <span
      class="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-full"
      ><Icon class="size-5" /></span
    >
    <div class="flex max-w-sm flex-col gap-2">
      <h1 class="text-lg font-semibold" data-testid="shared-screen-title">{title}</h1>
      <p class="text-muted-foreground text-sm">{desc}</p>
    </div>
    {#if retry}
      <Button variant="outline" onclick={() => void shared.start()}>{m.shared_view_retry()}</Button>
    {/if}
    <a href={GET_APP} class="text-muted-foreground mt-6 flex items-center gap-2 text-sm"
      >{@render mark('size-5')}Ensydo</a
    >
  </div>
{/snippet}

<!-- A task's row, as the app shows it; a click opens it. Its subtasks under it. -->
{#snippet row(t: Task, card: boolean)}
  <TaskRow
    task={t}
    {card}
    readonly
    selected={openId === t.id}
    subtasks={subtaskInfo(t)}
    onselect={() => (openId = t.id)}
    ontoggle={noop}
  />
  {@const subs = subtasksOf(t.id)}
  {#if subs.length && !t.completedAt}
    <li class="list-none">
      <ul class={card ? 'ml-4' : 'ml-6'} data-testid="subtasks">
        {#each subs as s (s.id)}{@render row(s, card)}{/each}
      </ul>
    </li>
  {/if}
{/snippet}

{#snippet details(touch: boolean)}
  <!-- (Kept while the desktop's panel slides away; the phone's sheet shows what's open) -->
  {@const opened = touch ? openedNow : shownTask}
  {#if opened && list}
    <TaskDetail
      task={opened}
      lists={[list]}
      tags={[]}
      readonly
      {touch}
      subtasks={subtasksOf(opened.id)}
      parentTask={opened.parent ? (view?.tasks.get(opened.parent) ?? null) : null}
      onopen={(id) => (openId = id)}
      onclose={touch ? undefined : () => (openId = null)}
      ondone={touch ? () => (openId = null) : undefined}
      onchange={noop}
      onchecklist={noop}
      ontoggle={noop}
      ondelete={noop}
      onmove={noop}
    />
  {/if}
{/snippet}

{#snippet listBody()}
  {#if list}
    <div class="flex flex-col pb-6" data-testid="shared-list">
      {#each listGroups as g (g.id)}
        {@const isFolded = folded.has(g.id)}
        <section class="flow-root" data-testid="shared-section">
          {#if g.section}
            <SectionHeader
              section={g.section}
              count={g.tasks.length}
              collapsed={isFolded}
              tint={list.color}
              ontoggle={() => (isFolded ? folded.delete(g.id) : folded.add(g.id))}
            />
          {/if}
          {#if !isFolded}
            <ul>
              {#each g.tasks as t (t.id)}{@render row(t, false)}{/each}
            </ul>
          {/if}
        </section>
      {/each}
      {#if !listGroups.some((g) => g.tasks.length) && !doneTasks.length}
        <p class="text-muted-foreground px-2 py-8 text-sm">{m.shared_view_empty()}</p>
      {/if}
      {#if doneTasks.length}
        <section class="flow-root" data-testid="shared-done">
          <SectionHeader
            section={null}
            label={m.view_completed()}
            count={doneTasks.length}
            collapsed={!doneOpen}
            testid="done-section"
            ontoggle={() => (doneOpen = !doneOpen)}
          />
          {#if doneOpen}
            <ul>
              {#each doneTasks as t (t.id)}{@render row(t, false)}{/each}
            </ul>
          {/if}
        </section>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet boardBody()}
  {#if list}
    <!-- As the app's board (BoardView, BoardColumn): columns of cards, swiped through on phones. -->
    <div
      class="flex min-h-0 flex-1 snap-x snap-mandatory gap-3 overflow-x-auto px-3 pb-2 md:snap-none md:px-4"
      style:--col-w="{COLUMN_WIDTH}px"
      data-testid="board"
    >
      {#each columns as g (g.id)}
        <div
          class="flex max-h-full w-[85vw] shrink-0 snap-center flex-col self-start sm:w-(--col-w)"
        >
          <div
            class="relative flex min-h-0 flex-col rounded-control p-1"
            data-board-column
            data-testid="column"
            data-column-section={g.section?.id ?? ''}
          >
            {#if g.section}
              <SectionHeader
                section={g.section}
                count={g.tasks.length}
                collapsed={false}
                horizontal
                tint={list.color}
              />
            {:else}
              <SectionHeader
                section={null}
                label={list.sections.length ? m.no_section() : list.name || m.untitled()}
                count={g.tasks.length}
                collapsed={false}
                horizontal
                testid="no-section"
              />
            {/if}
            <ul
              class="-mx-1 -mt-1 min-h-0 overflow-x-hidden overflow-y-auto px-1 pt-1"
              data-column-scroll
              {@attach scrollFade}
            >
              {#each g.tasks as t (t.id)}{@render row(t, true)}{/each}
            </ul>
          </div>
        </div>
      {/each}
      {#if doneTasks.length}
        <div
          class="flex max-h-full w-[85vw] shrink-0 snap-center flex-col self-start sm:w-(--col-w)"
        >
          <div
            class="flex min-h-0 flex-col rounded-control p-1"
            data-board-column
            data-testid="completed-column"
          >
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground flex h-7 items-center gap-1.5 px-2 pb-1 text-left text-sm font-semibold"
              aria-expanded={doneOpen}
              onclick={() => (doneOpen = !doneOpen)}
            >
              <ChevronRight class="size-3.5 motion-chevron {doneOpen ? 'rotate-90' : ''}" />
              {m.view_completed()}
              <span class="text-xs font-normal">{doneTasks.length}</span>
            </button>
            {#if doneOpen}
              <ul
                class="-mx-1 -mt-1 min-h-0 overflow-y-auto px-1 pt-1"
                data-testid="completed-list"
                data-column-scroll
                {@attach scrollFade}
              >
                {#each doneTasks as t (t.id)}{@render row(t, true)}{/each}
              </ul>
            {/if}
          </div>
        </div>
      {/if}
    </div>
  {/if}
{/snippet}

<div
  class="bg-background text-foreground flex min-h-dvh flex-col"
  style:--shared-panel-w="400px"
  data-desk={desk || undefined}
  data-testid="shared-page"
  data-state={shared.state}
  data-layout={board ? 'board' : 'list'}
>
  {#if shared.state === 'incomplete'}
    {@render screen(
      LinkOff,
      m.shared_view_incomplete_title(),
      m.shared_view_incomplete_desc(),
      false,
    )}
  {:else if shared.state === 'gone'}
    {@render screen(LinkOff, m.shared_view_gone_title(), m.shared_view_gone_desc(), false)}
  {:else if shared.state === 'offline'}
    {@render screen(WifiOff, m.shared_view_offline_title(), m.shared_view_offline_desc(), true)}
  {:else if shared.state === 'ready' && list}
    {#if desk}<div
        class="shared-sheet"
        data-panel={panel || undefined}
        aria-hidden="true"
      ></div>{/if}
    <div
      class={cn('relative flex min-h-dvh flex-col', board && 'h-dvh')}
      data-sheet-content={desk || undefined}
      data-panel={panel || undefined}
      data-board={board || undefined}
    >
      <!-- A list's header and its tasks: a column, centred on the sheet on desktop -->
      <div
        bind:this={column}
        class={cn(
          'flex w-full flex-col',
          !board && 'flex-1',
          desk && !board && 'mx-auto max-w-3xl',
        )}
      >
        <!-- The list's header, as the app's (PageHeader): its icon and name, then View only and
           the way into the app. -->
        <header
          class={cn(
            'flex shrink-0 flex-col gap-1 px-4 pt-[max(env(safe-area-inset-top),0.75rem)] pb-2 md:px-6',
            desk && 'pt-7',
          )}
        >
          <div class="flex min-h-10 items-center gap-2">
            <ListIcon {list} class="size-6" />
            <h1
              class="min-w-0 flex-1 truncate text-2xl font-title title-xl"
              data-page-title
              data-testid="shared-list-name"
            >
              {list.name || m.untitled()}
            </h1>
            <span
              class="bg-muted text-muted-foreground flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium"
              data-testid="shared-view-only"><Eye class="size-3.5" />{m.sharelink_view_only()}</span
            >
            <Button
              variant="outline"
              size="sm"
              href={appHref}
              class="shrink-0"
              aria-label={m.shared_view_open_app()}
              {...tip(m.shared_view_open_app_hint())}
              data-testid="shared-open-app"
            >
              <ArrowUpRight />
              <span class="max-sm:hidden">{m.shared_view_open_app()}</span>
            </Button>
          </div>
          <span class="text-muted-foreground truncate text-sm" data-testid="shared-by"
            >{ownerName
              ? m.shared_view_shared_by({ name: ownerName })
              : m.shared_view_shared()}</span
          >
          {#if list.description.trim()}
            <div class="markdown-editor text-muted-foreground mt-1 min-w-0 text-sm">
              <!-- eslint-disable-next-line svelte/no-at-html-tags -- markdown-lite escapes everything -->
              <div class="tiptap">{@html markdownLite(list.description)}</div>
            </div>
          {/if}
        </header>

        {#if !board}
          <main class="w-full max-w-3xl flex-1 px-2 md:px-4">
            {@render listBody()}
          </main>
        {/if}
      </div>
      {#if board}{@render boardBody()}{/if}

      <footer
        class="text-muted-foreground flex w-full shrink-0 items-center gap-3 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),1rem)] text-sm md:px-6"
      >
        <a href={GET_APP} class="flex items-center gap-2" data-testid="shared-get-app"
          >{@render mark('size-5')}<span class="text-foreground font-medium">Ensydo</span></a
        >
        <a href={GET_APP} class="hover:text-foreground underline-offset-2 hover:underline"
          >{m.shared_view_get_app()}</a
        >
        {#if !phone && shared.updatedAt}
          <span class="ml-auto text-xs" data-testid="shared-updated"
            >{m.shared_view_updated({
              ago: timeAgo(new Date(Math.min(now, shared.updatedAt)).toISOString(), now),
            })}</span
          >
        {/if}
      </footer>
    </div>
    {#if !phone && opened}
      <!-- The app's side panel (DetailCard), the task only to read. -->
      <aside
        class="shared-panel bg-background fixed z-20 flex w-(--shared-panel-w) flex-col px-6 pt-5 pb-3"
        aria-label={shownTask?.title || m.untitled()}
        data-testid="detail-panel"
        in:panelIn
        out:panelOut
      >
        {#key shownTask?.id}
          <div class="h-full min-h-0">{@render details(false)}</div>
        {/key}
      </aside>
    {/if}

    {#if phone}
      <BottomSheet
        bind:open={() => !!opened, (o) => !o && (openId = null)}
        detents
        label={m.task_details()}
        class="px-4"
        testid="task-sheet"
      >
        {@render details(true)}
      </BottomSheet>
    {/if}
  {:else}
    <div class="flex min-h-dvh items-center justify-center" data-testid="shared-loading">
      <span class="animate-pulse">{@render mark('size-8')}</span>
    </div>
  {/if}
</div>

<style>
  /* The app's desktop shell (redesign.css): the desk, the list's sheet, the task panel's sheet */
  [data-desk] {
    --shared-inset: 10px;
    --shared-sheet-r: 0px;
    background: var(--rd-desk);
  }
  [data-desk]:has(:global([data-panel])) {
    --shared-sheet-r: calc(var(--shared-panel-w) + var(--shared-inset));
  }
  .shared-sheet {
    position: fixed;
    inset: var(--shared-inset);
    right: calc(var(--shared-inset) + var(--shared-sheet-r));
    border-radius: var(--radius-page);
    background: var(--background);
    box-shadow: var(--rd-sheet-ring);
    pointer-events: none;
    /* motion-exception: the sheet's edge beside the panel, as the app's (redesign.css); a clip would cut its ring */
    transition: right var(--motion-panel) var(--ease-in-out);
  }
  [data-sheet-content] {
    position: fixed;
    inset: var(--shared-inset);
    min-height: 0;
    overflow-y: auto;
    /* Room for the panel at once (the column glides to its new middle); what runs on under it (a
       board's columns) is cut to the sheet's rounded edge, gliding with it */
    padding-right: var(--shared-sheet-r);
    clip-path: inset(0 var(--shared-sheet-r) 0 0 round var(--radius-page));
    transition: clip-path var(--motion-panel) var(--ease-in-out);
  }
  :global(html[data-motion='reduced']) .shared-sheet,
  :global(html[data-motion='reduced']) [data-sheet-content] {
    transition: none;
  }
  [data-sheet-content][data-board] {
    height: auto;
    overflow-y: hidden;
  }
  .shared-panel {
    top: var(--shared-inset);
    right: var(--shared-inset);
    bottom: var(--shared-inset);
    border-radius: var(--radius-page);
    box-shadow: var(--rd-sheet-ring);
  }
</style>
