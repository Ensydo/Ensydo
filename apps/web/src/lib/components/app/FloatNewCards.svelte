<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { floatMax } from '#lib/float-card.js';
  import { floatAdded } from '#lib/float-new.svelte.js';
  import type { NewCard } from '#lib/workspace/add-bar.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import FloatTaskCard, { rowOf } from './FloatTaskCard.svelte';
  import NewTaskDraft from './NewTaskDraft.svelte';

  /**
   * A new task in place in a list, written in the open task's card over the list (FloatTaskCard;
   * L2LOsbUH), not in a card in the list: no row moves while it's written.
   * The list only keeps a mark where it goes (NewTaskCard). Added, the card stays until the task's
   * row has come (the rows below make its room then), and closes into it as an open task's card
   * does; given up, it fades away and nothing moves.
   */
  const { data, nav, model, act, addBar, shell } = getWorkspace();

  type Entry = {
    key: number;
    place: NewCard;
    listId: string;
    open: boolean;
    /** The task once added */
    added: string | null;
  };
  let cards = $state<Entry[]>([]);
  let drafts = $state<Record<number, typeof addBar.newCardEl>>({});

  // A new task's card in place (its mark in the list): its card over the list; another one, or
  // none, closes it (unless it was added: it closes once its row is there).
  $effect(() => {
    const c = addBar.newCard;
    // (Floating, no place of its own in view: over the page, at the top or in the middle.)
    const key = c && !c.expanded && !c.at ? c.key : null;
    untrack(() => {
      cards = cards.map((e) => (e.open && e.key !== key && !e.added ? { ...e, open: false } : e));
      if (key === null || cards.some((e) => e.key === key)) return;
      void tick().then(async () => {
        // (Its mark at the list's end glides the list to make the card's room first.)
        await (rowOf(`new-${key}`) as (HTMLElement & { ready?: Promise<void> }) | null)?.ready;
        const now = addBar.newCard;
        const listId = now?.listId ?? nav.list?.id ?? data.view.inbox?.id;
        if (now?.key !== key || !listId || (!now.floating && !rowOf(`new-${key}`))) return;
        // (Made floating while this waited, its place not in the list after all: this ran a second
        // time for the same card. Both came, and two with one key crashed the page; 0eO9TSnX.)
        if (cards.some((e) => e.key === key)) return;
        cards = [...cards, { key, place: now, listId, open: true, added: null }];
      });
    });
  });

  // The one being written is the one Enter, Escape and a tap beside it add.
  $effect(() => {
    const e = cards.find((x) => x.open && !x.added);
    const el = e && drafts[e.key];
    if (el) untrack(() => (addBar.newCardEl = el));
  });

  // Added: once its row has come, it closes into it.
  $effect(() => {
    for (const e of cards)
      if (e.open && e.added && data.view.tasks.has(e.added)) untrack(() => void landed(e.key));
  });
  async function landed(key: number) {
    await tick();
    const e = cards.find((x) => x.key === key);
    cards = cards.map((x) => (x.key === key ? { ...x, open: false } : x));
    // (Not when it was closed meanwhile, by Escape, a press beside it or another card: the chain
    // stops there. The next card opened all the same and stayed, empty; AGvzrtMO.)
    const goesOn = addBar.newCard?.key === key && addBar.chaining;
    if (addBar.newCard?.key === key) addBar.newCard = null;
    // (brA9mCfX, QAot4uCi) Shift+Enter added a task: the next one's card right below it, the two
    // handing over without motion and the list kept stepped back.
    if (again !== key || !e?.added) return;
    again = null;
    if (!goesOn) {
      going.delete(key);
      addBar.chaining = false;
      return;
    }
    addBar.openNewCard(
      {
        section: e.place.section,
        beside: { id: e.added, before: false },
        ...(e.place.pinned ? { pinned: e.place.pinned } : {}),
      },
      { ...(e.place.listId ? { listId: e.place.listId } : {}), instant: true },
    );
    const next = addBar.newCard?.key;
    if (next !== undefined) coming.add(next);
    addBar.chaining = false;
    // (No mark beside its row after all, a list sorted another way: no card can open there, so
    // none is left waiting with the list stepped back.)
    await tick();
    if (next !== undefined && addBar.newCard?.key === next && !rowOf(`new-${next}`))
      addBar.dropNewCard();
  }
  /** The card whose task Shift+Enter added (not Enter, not a click beside it) */
  let again: number | null = null;
  /** Cards that go (`going`) or come (`coming`) without motion: Shift+Enter's hand-over */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
  const going = new Set<number>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
  const coming = new Set<number>();
  function submit(e: Entry, next = false) {
    // (Only in a list's sections and Pinned, where a mark can stand beside the added row: not in a
    // view's groups or at its end.)
    const chain =
      next &&
      !shell.phone &&
      !e.place.kind &&
      !e.place.floating &&
      !e.place.group &&
      !e.place.atEnd;
    if (chain) {
      again = e.key;
      going.add(e.key);
      addBar.chaining = true;
    }
    if (drafts[e.key]?.submit()) return;
    // (Nothing to add: it closes as before.)
    again = null;
    going.delete(e.key);
    addBar.chaining = false;
  }

  function add(key: number, t: Parameters<typeof act.addTask>[0]) {
    // (Closing from the Enter on: the phone's shade goes now, MainPane.)
    addBar.newCardAdded = key;
    const saving = act.addTask(t, {
      into: (id) => {
        floatAdded.key = key;
        floatAdded.id = id;
        cards = cards.map((x) => (x.key === key ? { ...x, added: id } : x));
      },
    });
    // Not shown here after all (another list, a view it isn't in), or it failed: it goes.
    void saving
      .catch(() => undefined)
      .then(async () => {
        await tick();
        const e = cards.find((x) => x.key === key);
        if (!e?.open || (e.added && rowOf(e.added))) return;
        // (Shift+Enter's hand-over given up: the card goes as any other.)
        if (again === key) {
          again = null;
          going.delete(key);
          addBar.chaining = false;
        }
        cards = cards.map((x) => (x.key === key ? { ...x, open: false } : x));
        if (addBar.newCard?.key === key) addBar.newCard = null;
      });
    return saving;
  }
</script>

{#each cards as e (e.key)}
  {#snippet body(float: { expanded: boolean; toggle: () => void })}
    <NewTaskDraft
      bind:this={drafts[e.key]}
      lists={data.view.lists}
      tags={model.tagNames}
      listId={e.listId}
      place={e.place}
      kind={e.place.kind ?? 'task'}
      defaultDue={e.place.group ? e.place.group.due : model.defaultStart}
      inline
      rowTitle={!e.place.floating}
      touch={shell.phone}
      from={e.place.from}
      closing={!e.open}
      expanded={float.expanded}
      onexpand={shell.phone ? float.toggle : shell.wide ? () => addBar.expandNewCard() : undefined}
      onadd={(t) => add(e.key, t)}
      onsubmit={(next) => submit(e, next)}
      ondone={shell.phone ? () => drafts[e.key]?.submit() : undefined}
      oncancel={addBar.dropNewCard}
    />
  {/snippet}
  <FloatTaskCard
    newTask={{
      id: `new-${e.key}`,
      body,
      into: () => cards.find((x) => x.key === e.key)?.added ?? null,
      dismiss: () => {
        if (addBar.newCard?.key === e.key) addBar.closeNewCard();
      },
      centered: !!e.place.centered,
      floating: !!e.place.floating,
      instant: (how) => (how === 'open' ? coming : going).has(e.key),
    }}
    open={e.open}
    max={floatMax()}
    onclosed={() => {
      cards = cards.filter((x) => x.key !== e.key);
      delete drafts[e.key];
      going.delete(e.key);
      coming.delete(e.key);
      if (floatAdded.key === e.key) {
        floatAdded.key = null;
        floatAdded.id = null;
      }
    }}
  />
{/each}
