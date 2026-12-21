<script lang="ts">
  import { addDays, linkCode, localDate, randomUuid } from '@ensydo/kernel';
  import { onMount } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import BookmarkCheck from '@lucide/svelte/icons/bookmark-check';
  import BookmarkPlus from '@lucide/svelte/icons/bookmark-plus';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import Settings from '@lucide/svelte/icons/settings-2';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import { TASK_CHECKBOX } from '#lib/checkbox.js';
  import { priority } from '#lib/priority.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { serverUrl, token } from '#lib/native/platform.js';
  import type { Snapshot } from '#lib/native/snapshot.js';
  import type { QueueEntry } from '#lib/native/bridge.js';
  import {
    CLIP_DEFAULTS,
    clipSettings,
    extension,
    onOpen,
    ONE_CLICK_CLOSE_MS,
    runBackgroundSoon,
    saveClipSettings,
    SNAPSHOT_KEY,
    type ClipPage,
    type ClipSettings,
    type ExtensionMessage,
  } from '#lib/native/extension.js';

  /**
   * The browser extension's popup (apps/extension): a big Save button at the top saves the page
   * as a task with the chosen defaults (Enter right after Alt+Shift+S does it too), below it are
   * today's tasks. With one-click on (settings.oneClick) opening it saves at once, and it closes
   * by itself a moment later unless it's used. Everything
   * here goes through the queue and the snapshot (native/extension.ts), so it shows at once and
   * never waits for crypto or the network: the background page applies and syncs.
   */

  type DueChoice = 'none' | 'today' | 'tomorrow' | 'week';

  /** The page saved in this popup */
  interface Clip {
    id: string;
    title: string;
    link: string;
    state: 'saved' | 'exists' | 'undone';
    due: DueChoice | null;
  }

  let snapshot = $state<Snapshot | null>(null);
  let settings = $state<ClipSettings>(CLIP_DEFAULTS);
  let loggedIn = $state(true);
  let tab = $state<{ tabId?: number; title: string; link: string } | null>(null);
  let clip = $state<Clip | null>(null);
  const done = new SvelteSet<string>();
  let draft = $state('');
  let added = $state(false);
  let showSettings = $state(false);
  let saveButton = $state<HTMLElement | null>(null);
  /** Closes the popup after a one-click save; cancelled once it's used */
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  const keepOpen = () => clearTimeout(closeTimer);

  // Enter saves straight after opening (the shortcut, then Enter).
  $effect(() => saveButton?.focus());

  const today = localDate();
  const dueOf: Record<DueChoice, string | null> = {
    none: null,
    today,
    tomorrow: addDays(today, 1),
    week: addDays(today, 7),
  };
  const dueChoices: { choice: DueChoice; label: () => string }[] = [
    { choice: 'today', label: m.clip_today },
    { choice: 'tomorrow', label: m.day_tomorrow },
    { choice: 'week', label: m.clip_next_week },
    { choice: 'none', label: m.clip_no_date },
  ];

  const lists = $derived(snapshot?.lists ?? []);
  /** A list's name, with its area where there are several ("Personal › Groceries") */
  const label = (l: { name: string; area?: string }) => (l.area ? `${l.area} › ${l.name}` : l.name);
  const listName = (id: string | null) => {
    const l = lists.find((l) => (id ? l.id === id : l.inbox));
    return l ? label(l) : m.list_inbox();
  };
  const rows = $derived(snapshot?.today ?? []);

  /** A queue entry made now */
  const entry = <T extends QueueEntry['type']>(
    type: T,
    rest: Omit<Extract<QueueEntry, { type: T }>, 'qid' | 'at' | 'type'>,
  ): QueueEntry => ({ qid: randomUuid(), at: Date.now(), type, ...rest }) as unknown as QueueEntry;

  /** Only web pages are saved; the new tab page or the browser's settings aren't. */
  const savable = (url: string | undefined) => !!url && /^https?:/.test(url);

  /**
   * Saved by the extension's background script (apps/extension/src/sw.ts): reading the page
   * (selection, article) takes a moment, and the popup may close before that.
   */
  async function save(badge = false) {
    if (!tab) return;
    const due = settings.due;
    const id = randomUuid();
    clip = { id, title: tab.title, link: tab.link, state: 'saved', due };
    const page: ClipPage = {
      ...tab,
      id,
      at: Date.now(),
      start: dueOf[due],
      list: settings.list,
      badge,
    };
    await chrome.runtime.sendMessage<ExtensionMessage>({ type: 'save', page }).catch(() => {});
  }

  async function setDue(choice: DueChoice) {
    if (!clip || clip.state === 'undone') return;
    clip.due = choice;
    await extension.enqueue(entry('edit', { itemId: clip.id, start: dueOf[choice] }));
  }

  async function undo() {
    if (!clip) return;
    clip.state = 'undone';
    await extension.enqueue(entry('trash', { itemId: clip.id }));
  }

  async function tick(id: string) {
    done.add(id);
    await extension.enqueue(entry('done', { itemId: id }));
  }

  async function add(e: SubmitEvent) {
    e.preventDefault();
    const title = draft.trim();
    if (!title) return;
    draft = '';
    // Read like the app's quick add: "#tag", "!high", "~list", dates.
    await extension.enqueue(
      entry('add', { title, ...(settings.list ? { list: settings.list } : {}) }),
    );
    added = true;
    setTimeout(() => (added = false), 1500);
  }

  function open(url: string) {
    void chrome.tabs.create({ url });
    window.close();
  }

  const openTask = (id: string) => open(`${serverUrl()}/t/${linkCode(id)}`);
  const openSetup = () => open(chrome.runtime.getURL('app.html?setup'));

  async function change(next: Partial<ClipSettings>) {
    settings = { ...settings, ...next };
    await saveClipSettings($state.snapshot(settings));
  }

  /** The tab the popup is for; `?tab=<id>` names another (apps/extension/dev/smoke.ts). */
  function activeTab(): Promise<chrome.tabs.Tab[]> {
    const id = Number(new URLSearchParams(location.search).get('tab'));
    if (id) return chrome.tabs.get(id).then((t) => [t]);
    return chrome.tabs.query({ active: true, currentWindow: true });
  }

  onMount(() => {
    loggedIn = !!token();
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (SNAPSHOT_KEY in changes) snapshot = (changes[SNAPSHOT_KEY]!.newValue as Snapshot) ?? null;
    };
    chrome.storage.onChanged.addListener(onChanged);
    void (async () => {
      const [snap, saved, [active]] = await Promise.all([
        extension.snapshot(),
        clipSettings(),
        activeTab(),
      ]);
      snapshot = snap;
      settings = saved;
      if (savable(active?.url))
        tab = { tabId: active!.id, title: active!.title ?? '', link: new URL(active!.url!).href };
      const known = tab ? snap?.links?.[tab.link] : undefined;
      const action = onOpen({ settings: saved, loggedIn, savable: !!tab, known: !!known });
      if (action === 'saved' && tab && known)
        clip = { id: known, title: tab.title, link: tab.link, state: 'exists', due: null };
      if (action === 'save') {
        // The icon shows the tick once the popup's gone.
        void save(true);
        // A popup of its own (not a tab: getCurrent finds none) closes itself, like a toast.
        if (!(await chrome.tabs.getCurrent()))
          closeTimer = setTimeout(() => window.close(), ONE_CLICK_CLOSE_MS);
      }
      if (!loggedIn) return;
      // Fresh from the server for next time (and this time, a moment later).
      void runBackgroundSoon();
    })();
    return () => {
      chrome.storage.onChanged.removeListener(onChanged);
      keepOpen();
    };
  });
</script>

<svelte:window onkeydown={keepOpen} />

<div
  class="bg-background text-foreground flex w-[22rem] flex-col gap-3 p-3 text-sm"
  onpointermove={keepOpen}
  role="presentation"
>
  {#if !loggedIn}
    <div class="flex flex-col items-start gap-3 p-2">
      <p class="text-muted-foreground">{m.clip_login_text()}</p>
      <Button onclick={openSetup}>{m.clip_login()}</Button>
    </div>
  {:else}
    {#if clip}
      <section
        class="bg-muted/50 flex flex-col gap-2 rounded-control border p-3"
        aria-live="polite"
      >
        <div class="flex items-start gap-2">
          <BookmarkCheck
            class={cn(
              'mt-0.5 size-4 shrink-0',
              clip.state === 'undone' ? 'text-muted-foreground' : 'text-primary-text',
            )}
          />
          <div class="min-w-0 flex-1">
            <p class="font-medium">
              {clip.state === 'saved'
                ? m.clip_saved({ list: listName(settings.list) })
                : clip.state === 'exists'
                  ? m.clip_exists()
                  : m.clip_undone()}
            </p>
            <p class="text-muted-foreground truncate">{clip.title || clip.link}</p>
          </div>
          {#if clip.state !== 'undone'}
            <Button variant="ghost" size="sm" onclick={() => openTask(clip!.id)}
              >{m.clip_open()}</Button
            >
          {/if}
          {#if clip.state === 'saved'}
            <Button variant="ghost" size="sm" onclick={undo}>{m.clip_undo()}</Button>
          {:else if clip.state === 'undone'}
            <Button variant="ghost" size="sm" onclick={() => save()}>{m.clip_save_again()}</Button>
          {/if}
        </div>
        {#if clip.state !== 'undone'}
          <div class="flex flex-wrap gap-1">
            {#each dueChoices as { choice, label } (choice)}
              <Button
                variant={clip.due === choice ? 'default' : 'outline'}
                size="sm"
                class="rounded-pill px-2.5 text-xs"
                onclick={() => setDue(choice)}>{label()}</Button
              >
            {/each}
          </div>
        {/if}
      </section>
    {:else if tab}
      <Button
        bind:ref={saveButton}
        size="lg"
        class="h-auto w-full justify-start gap-3 px-3 py-2.5 text-left"
        onclick={() => save()}
      >
        <BookmarkPlus class="size-5" />
        <span class="flex min-w-0 flex-col">
          <span>{m.clip_save()}</span>
          <span class="truncate text-xs font-normal opacity-80">{tab.title || tab.link}</span>
        </span>
      </Button>
    {/if}

    {#if !snapshot}
      <Button variant="outline" onclick={openSetup}>{m.clip_finish_setup()}</Button>
    {:else}
      <section class="flex flex-col">
        <h2 class="text-muted-foreground px-1 pb-1 text-xs font-medium">{m.clip_today()}</h2>
        {#each rows as row (row.id)}
          {@const checked = done.has(row.id)}
          <div class="hover:bg-accent flex items-center gap-2.5 rounded-md px-1 py-1.5">
            <TaskCheckbox
              {checked}
              onchange={() => !checked && tick(row.id)}
              aria-label={m.mark_done()}
              class={cn(
                TASK_CHECKBOX,
                row.priority &&
                  !checked &&
                  `${priority(row.priority).border} ${priority(row.priority).fill}`,
              )}
              data-priority={row.priority || undefined}
            />
            <button
              type="button"
              class={cn(
                'min-w-0 flex-1 truncate text-left',
                checked && 'text-muted-foreground line-through',
              )}
              onclick={() => openTask(row.id)}>{row.title}</button
            >
            {#if row.due}
              <span
                class={cn(
                  'shrink-0 text-xs',
                  row.late ? 'text-destructive' : 'text-muted-foreground',
                )}>{row.due}</span
              >
            {/if}
          </div>
        {:else}
          <p class="text-muted-foreground px-1 py-2">{m.clip_today_empty()}</p>
        {/each}
      </section>

      <form onsubmit={add} class="flex items-center gap-2">
        <Input bind:value={draft} placeholder={m.clip_add_placeholder()} />
        {#if added}<span class="text-muted-foreground shrink-0 text-xs">{m.clip_added()}</span>{/if}
      </form>
    {/if}

    {#if showSettings}
      <section class="flex flex-col gap-3 border-t pt-3">
        <div class="flex flex-col gap-1.5">
          <span>{m.clip_default_date()}</span>
          <div class="flex flex-wrap gap-1">
            {#each dueChoices.filter((d) => d.choice !== 'week') as { choice, label } (choice)}
              <Button
                variant={settings.due === choice ? 'default' : 'outline'}
                size="sm"
                class="rounded-pill px-2.5 text-xs"
                onclick={() => change({ due: choice as ClipSettings['due'] })}>{label()}</Button
              >
            {/each}
          </div>
        </div>
        {#if lists.length > 1}
          <div class="flex flex-col gap-1.5">
            <span>{m.clip_default_list()}</span>
            <div class="flex flex-wrap gap-1">
              {#each lists as list (list.id)}
                {@const chosen = list.inbox ? !settings.list : settings.list === list.id}
                <Button
                  variant={chosen ? 'default' : 'outline'}
                  size="sm"
                  class="rounded-pill px-2.5 text-xs"
                  onclick={() => change({ list: list.inbox ? null : list.id })}
                  >{label(list)}</Button
                >
              {/each}
            </div>
          </div>
        {/if}
        <div class="flex items-center justify-between gap-3">
          <Label for="clip-content" class="font-normal">{m.clip_page_content()}</Label>
          <Switch
            id="clip-content"
            checked={settings.content}
            onCheckedChange={(content) => change({ content })}
          />
        </div>
        <div class="flex items-center justify-between gap-3">
          <Label for="clip-one-click" class="flex-col items-start gap-0.5 font-normal">
            <span>{m.clip_one_click()}</span>
            <span class="text-muted-foreground text-xs">{m.clip_one_click_hint()}</span>
          </Label>
          <Switch
            id="clip-one-click"
            checked={settings.oneClick}
            onCheckedChange={(oneClick) => change({ oneClick })}
          />
        </div>
      </section>
    {/if}

    <footer class="flex items-center justify-between border-t pt-2">
      <Button variant="ghost" size="sm" onclick={() => open(serverUrl())}>
        <ExternalLink class="size-4" />
        {m.clip_open_app()}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={m.clip_settings()}
        aria-pressed={showSettings}
        onclick={() => (showSettings = !showSettings)}
      >
        <Settings class="size-4" />
      </Button>
    </footer>
  {/if}
</div>
