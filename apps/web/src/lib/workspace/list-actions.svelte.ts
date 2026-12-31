/* eslint-disable svelte/prefer-svelte-reactivity -- Maps, Sets and Dates here are built fresh and never mutated. */
import { markGroupFold } from '#lib/motion.svelte.js';
import { actionLabel } from '#lib/telemetry-span.js';
import { stored } from '#lib/stored.svelte.js';
import { SvelteMap } from 'svelte/reactivity';
import {
  cleanTagName,
  createFilter,
  createList,
  createListFrom,
  createArea,
  createSection,
  createTemplate,
  DEFAULT_AREA,
  reorder,
  restoreItem,
  SHARED_WITH_YOU,
  duplicateList as duplicateListIn,
  listContent,
  type ListTemplate,
  updateTemplate,
  deleteList,
  type FilterRules,
  listPayload,
  newIdNow,
  newRecord,
  orderBetween,
  purgeItems,
  purgeList,
  trashedOf,
  trashTree,
  renameColors,
  renameTags,
  sectionPayload,
  tagWithin,
  updateFilter,
  updateItems,
  updateList,
} from '@ensydo/kernel';
import type { ListChanges } from '#lib/lists.js';
import { m } from '#lib/i18n.js';
import {
  ensurePersonalArea,
  leaveList,
  nestList as nestInto,
  removeFromList,
  sublistsDeep,
} from '#lib/nesting.js';
import * as api from '#lib/api.js';
import { feedback } from '#lib/feedback.svelte.js';
import { app } from '#lib/app.svelte.js';
import { syncFlow } from '#lib/sync-flow.svelte.js';
import { findShowcase, showcaseLists } from '#lib/showcase.js';
import { touchOnly } from '#lib/pointer.js';
import { tips } from '#lib/tips.svelte.js';
import { getLocale } from '#lib/i18n.js';
import { localDate } from '#lib/dates.js';
import { lookOf } from './list-looks.js';
import { presetLook, presetOf } from './notebooks.js';
import { coloursBack, putBack, undoLists } from './put-back.js';
import { tagKey, type List, type SavedFilter, type Section } from '#lib/tasks.js';
import { deferred, undoable } from '#lib/undo.js';
import { part } from '#lib/lazy.svelte.js';
import { placeBetween } from '#lib/shopping.js';
import { shoppingPart } from '#lib/shopping-lists.svelte.js';
import type { Workspace } from './workspace.svelte.js';

/** The tour's few hundred texts and what makes it: most people add it once, if at all */
const showcasePart = part(() => import('#lib/showcase-add.js'));

/**
 * How a new list shows (1Gbh2nbZ; picked in the New list dialog since zmhqYSSn): a board's layout
 * goes in the record, as View options' does; a notebook is this device's look
 */
export type ListKind = 'list' | 'board' | 'notebook';

/** What can be done to lists, their sections and tags, and to the trash. */
export class ListActions {
  readonly #ws!: Workspace;

  /** The list in the share dialog */
  sharing = $state<List | null>(null);
  /** Opens a list's Share dialog; without an account, Start syncing says what sharing needs */
  share = (list: List) => {
    if (app.local) syncFlow.needed = { kind: 'share', name: list.name || m.untitled() };
    else this.sharing = list;
  };
  /** The list in the edit dialog */
  editing = $state<List | null>(null);
  /** The edit dialog makes a new list */
  creating = $state(false);
  /** The edit dialog makes a new area (with `creating`) */
  creatingArea = $state(false);
  /** The area a new list goes into (the area's "New list here") */
  creatingIn = $state<string | null>(null);
  /** Where the New list dialog's Area starts: the area it was made from or the one shown */
  get newListArea(): string {
    return this.creatingIn ?? (this.#ws.nav.list?.kind === 'area' ? this.#ws.nav.list.id : '');
  }
  /** Collapsed sections and groups, per device. */
  readonly collapsed = stored<string[]>('ensydo:collapsed-sections', []);
  /** The saved filter in the edit dialog */
  editingFilter = $state<SavedFilter | null>(null);
  /** The filter dialog makes a new filter */
  creatingFilter = $state(false);
  /** The tag in the rename dialog */
  renamingTag = $state<string | null>(null);
  /** The section whose name is being edited */
  renamingSection = $state<string | null>(null);
  /** Trash entries about to be deleted for good, hidden while their Undo toast shows. */
  readonly #purging = new SvelteMap<string, symbol>();
  readonly trash = $derived({
    ...this.#view,
    trashedTasks: this.#view.trashedTasks.filter((t) => !this.#purging.has(t.id)),
    trashedLists: this.#view.trashedLists.filter((l) => !this.#purging.has(l.id)),
  });

  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  get #view() {
    return this.#ws.data.view;
  }
  get #edit() {
    return this.#ws.data.edit;
  }
  get #engine() {
    return this.#ws.data.engine;
  }

  toggleCollapsed = (key: string) => {
    actionLabel('fold-section');
    markGroupFold();
    this.collapsed.current = this.collapsed.current.includes(key)
      ? this.collapsed.current.filter((k) => k !== key)
      : [...this.collapsed.current, key];
  };

  /**
   * The list shown can get a new section: any but the Inbox (a place to sort from, not into) and
   * an area (it holds lists).
   */
  get canAddSection() {
    const list = this.#ws.nav.list;
    return !!list && !list.inbox && list.kind !== 'area';
  }

  /**
   * The view shows the list by its sections (a list grouped by section, a board's columns): a
   * new section goes at its end (the header's + menu, S).
   */
  get addsSection() {
    return this.canAddSection && this.#ws.model.bySection;
  }

  /**
   * A new section, its name to type: at the list's end, or beside the section `beside` (before it
   * with `dir` -1, after it with 1: a board column's ⋯, "Add section left/right", SMiPUTVI).
   */
  addSection = async (beside?: { section: Section; dir: -1 | 1 }) => {
    const list = this.#ws.nav.list;
    if (!list || !this.canAddSection) return;
    const engine = this.#engine;
    const all = list.sections;
    const i = beside ? all.findIndex((s) => s.id === beside.section.id) : -1;
    const [before, after] =
      i < 0
        ? [all.at(-1), undefined]
        : beside!.dir < 0
          ? [all[i - 1], all[i]]
          : [all[i], all[i + 1]];
    const values = {
      name: m.add_section(),
      order: orderBetween(before?.order ?? null, after?.order ?? null),
    };
    // Shown at once, under an ID chosen now, its name to type.
    const ahead = newIdNow();
    const asked = this.#edit(
      () => createSection(engine(), list.id, values, ahead ?? undefined),
      ahead
        ? {
            shows: [
              {
                record: newRecord(
                  { id: ahead, spaceId: list.id, keyId: '' },
                  sectionPayload(values, ''),
                ),
              },
            ],
          }
        : {},
    );
    if (ahead) this.renamingSection = ahead;
    const id = await asked;
    if (id && !ahead) this.renamingSection = id;
  };

  removeSection = async (section: Section) => {
    const { data } = this.#ws;
    // (core's deleteSection, shown at once)
    await data.updateSection(section.id, { deletedAt: new Date().toISOString() });
    undoable(m.toast_section_deleted(), () => data.updateSection(section.id, { deletedAt: null }), {
      short: m.undo_section_deleted(),
      line: m.undo_section_tasks_stay(),
    });
  };

  /** A list's menu: a shopping list (MwduwHc4) or an ordinary one again, with Undo */
  toggleShopping = async (list: List) => {
    const { toggleShopping } = await shoppingPart.load();
    await toggleShopping(this.#ws, list);
  };

  /** "Move up/down" (left/right on a board) in a section's menu. */
  moveSection = async (section: Section, dir: -1 | 1) => {
    // Past the next one shown: a shopping list's groups with nothing in them don't count.
    const { nav, model } = this.#ws;
    const shown = model.sections;
    const i = shown.findIndex((s) => s.id === section.id);
    const past = shown[i + dir]?.id;
    if (i < 0 || !past) return;
    const [before, after] = placeBetween(
      nav.list?.sections ?? [],
      section.id,
      dir < 0 ? undefined : past,
      past,
    );
    await this.#ws.data.updateSection(section.id, { order: orderBetween(before, after) });
  };

  /**
   * A new list at the end of the sidebar; from a template's sections and tasks with `template`;
   * in the area `into` when the New list dialog picked one (null: none).
   */
  newList = async ({
    name = '',
    template,
    kind: preset = 'list',
    into,
    ...looks
  }: ListChanges & { template?: string | null; kind?: ListKind; into?: string | null }) => {
    const engine = this.#engine;
    // (A new board's layout goes in its record, so it's a board on every device)
    const record = preset === 'board' ? { ...looks, layout: 'board' as const } : looks;
    const last = this.#view.lists.filter((l) => !l.inbox).at(-1)?.order ?? null;
    const from = template ? this.#view.templates.find((t) => t.id === template) : undefined;
    const shown = this.#ws.nav.shown;
    // Areas: into the area it was made from, or the one shown (else the first area takes it).
    const area = into !== undefined ? into : this.newListArea || null;
    const order = orderBetween(last, null);
    // A plain list (no template, no area to go in) shows at once, under an ID chosen now, and
    // opens. (A template's sections and tasks, and an area's placement, come with the read-back.)
    const ahead = from || area ? null : newIdNow();
    const asked = this.#edit(
      async () => {
        const id = from
          ? await createListFrom(engine(), { name: name || from.name, order }, from.content)
          : await createList(engine(), { name, order }, ahead ?? undefined);
        await updateList(engine(), id, record);
        if (area) await nestInto(this.#view, { id, name, parent: null, sharedParent: null }, area);
        return id;
      },
      ahead
        ? {
            shows: [
              {
                record: newRecord(
                  { id: ahead, spaceId: ahead, keyId: '' },
                  listPayload({ name, order, ...record }, ''),
                ),
              },
            ],
          }
        : {},
    );
    if (ahead && preset === 'notebook')
      this.#ws.nav.chooseLook(ahead, presetLook('notebook', undefined));
    if (ahead) this.#ws.nav.show(ahead);
    const id = await asked;
    if (id && !ahead && preset === 'notebook')
      this.#ws.nav.chooseLook(id, presetLook('notebook', undefined));
    // Made a notebook: one on the user's other devices too (6zRmgfRH).
    if (id && preset === 'notebook') this.#ws.nav.pickViewType(id, 'notebook');
    // Not when another view was picked while it was written: that click wins (ZBXezSXv).
    if (id && !ahead && this.#ws.nav.shown === shown) this.#ws.nav.show(id);
  };

  saveList = (
    id: string | null,
    changes: ListChanges,
    template?: string | null,
    kind?: ListKind,
    into?: string | null,
  ) => {
    if (id === null && this.creatingArea) void this.newArea(changes);
    else if (id === null) void this.newList({ ...changes, template, kind, into });
    else void this.#ws.data.updateList(id, changes);
  };

  /**
   * Duplicates a list right below it in the sidebar: its look, sections and open tasks (not what
   * was completed, comments, files or assignees), and shows the copy. The Undo says how many
   * tasks came along and what of that the original had stays there. Undo moves the copy to the
   * trash.
   */
  duplicateList = async (l: List) => {
    const engine = this.#engine;
    const siblings = this.#view.lists.filter((x) => !x.inbox && x.parent === l.parent);
    // The Inbox's copy is an ordinary list, at the end.
    const before = l.inbox ? (siblings.at(-1)?.order ?? null) : l.order;
    const after = l.inbox ? null : (siblings.find((x) => x.order > l.order)?.order ?? null);
    const original = l.inbox ? m.list_inbox() : l.name || m.untitled();
    const made = await this.#edit(() =>
      duplicateListIn(engine(), l.id, {
        name: m.list_copy_name({ name: original }),
        order: orderBetween(before, after),
      }),
    );
    if (!made) return;
    const { id, summary } = made;
    // The copy looks here as the original does (its record has the original's record's look).
    const own = this.#ws.nav.shownLooks[l.id];
    if (own) this.#ws.nav.chooseLook(id, own);
    // And on the user's other devices (6zRmgfRH): a view type other than the one its record
    // starts with (picked, or a notebook) is picked for the copy too.
    const type = presetOf(this.#ws.nav.shownLooks, l);
    if (type !== l.layout) this.#ws.nav.pickViewType(id, type);
    this.#ws.nav.show(id);
    const left = [
      summary.done && m.list_left_done(),
      summary.comments && m.list_left_comments(),
      summary.files && m.list_left_files(),
      summary.assigned && m.list_left_assignees(),
    ].filter((x) => typeof x === 'string');
    const items = new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(left);
    undoable(
      m.toast_list_duplicated({ count: summary.copied }),
      async () => {
        this.#ws.nav.show(l.id);
        await this.#edit(() => deleteList(engine(), id));
      },
      left.length
        ? {
            short: m.undo_duplicated(),
            detail: m.list_duplicated_left({
              items: items.charAt(0).toLocaleUpperCase(getLocale()) + items.slice(1),
            }),
          }
        : { short: m.undo_duplicated() },
    );
  };

  #look(l: List) {
    const { layout, view } = lookOf(this.#ws.nav.shownLooks, l);
    return { layout, ...(view ? { view } : {}) };
  }

  /** Saves a list as a template (its look, sections and open tasks), with Undo. */
  saveTemplate = async (l: List) => {
    const engine = this.#engine;
    const name = l.inbox ? m.list_inbox() : l.name || m.untitled();
    const last = this.#view.templates.at(-1)?.order ?? null;
    const id = await this.#edit(async () =>
      createTemplate(engine(), {
        name,
        icon: l.icon,
        order: orderBetween(last, null),
        // With the look the list has on this device, which the user sees and saves.
        content: { ...(await listContent(engine(), l.id)), ...this.#look(l) },
      }),
    );
    if (!id) return;
    undoable(
      m.toast_template_saved({ name }),
      () => this.#edit(() => updateTemplate(engine(), id, { deletedAt: new Date().toISOString() })),
      { short: m.undo_template_saved() },
    );
  };

  /** Removes a template (purged after 30 days), with Undo. */
  deleteTemplate = async (t: ListTemplate) => {
    const engine = this.#engine;
    await this.#edit(() => updateTemplate(engine(), t.id, { deletedAt: new Date().toISOString() }));
    undoable(
      m.toast_template_deleted({ name: t.name || m.untitled() }),
      () => this.#edit(() => updateTemplate(engine(), t.id, { deletedAt: null })),
      { short: m.undo_template_deleted() },
    );
  };

  renameTemplate = (t: ListTemplate, name: string) =>
    void this.#edit(() => updateTemplate(this.#engine(), t.id, { name }));

  /** An area about to be archived: AreaArchiveDialog asks what happens to its lists (q7). */
  archiving = $state<List | null>(null);

  archiveList = async (l: List, archived: boolean) => {
    if (archived && l.kind === 'area' && this.#view.lists.some((x) => x.parent === l.id)) {
      this.archiving = l;
      return;
    }
    await this.#archive(l, archived, []);
  };

  /** The answer to `archiving`: its lists go to the archive with it, or out of it first */
  confirmArchive = async (withLists: boolean) => {
    const l = this.archiving;
    this.archiving = null;
    if (!l) return;
    const lists = this.#view.lists.filter((x) => x.parent === l.id);
    if (!withLists)
      await this.#edit(async () => {
        for (const x of lists) await nestInto(this.#view, x, null);
      });
    await this.#archive(l, true, withLists ? lists : []);
  };

  /**
   * Archives a list (with `along`: an area's lists, archived at the same time), or takes it out;
   * an area taken out brings back the lists archived with it.
   */
  #archive = async (l: List, archived: boolean, along: List[]) => {
    const engine = this.#engine;
    const at = new Date().toISOString();
    const lists = archived
      ? [l, ...along]
      : [
          l,
          ...(l.kind === 'area' && l.archivedAt
            ? this.#view.archivedLists.filter(
                (x) => x.parent === l.id && x.archivedAt === l.archivedAt,
              )
            : []),
        ];
    const ids = lists.map((x) => x.id);
    const set = (id: string, on: boolean) =>
      updateList(engine(), id, { archivedAt: on ? at : null });
    await this.#edit(async () => {
      for (const id of ids) await set(id, archived);
    });
    const name = l.name || m.untitled();
    undoable(
      archived ? m.toast_list_archived({ name }) : m.toast_list_unarchived({ name }),
      () => this.#edit(() => undoLists(engine(), ids, (id) => set(id, !archived))),
      { short: archived ? m.undo_archived() : m.undo_unarchived() },
    );
  };

  /** A new area after the others, with its name, icon and colour, shown once it's made */
  newArea = async ({ name = '', icon, color }: ListChanges) => {
    const engine = this.#engine;
    const shown = this.#ws.nav.shown;
    const id = await this.#edit(async () => {
      // "Personal" first, if the user has no area yet: the new one doesn't take their lists.
      const personal = await ensurePersonalArea(engine());
      const orders = this.#view.lists.filter((l) => l.kind === 'area').map((l) => l.order);
      const last = [...orders, personal?.order ?? ''].sort().at(-1) || null;
      return createArea(engine(), { name, order: orderBetween(last, null), icon, color });
    });
    if (id && this.#ws.nav.shown === shown) this.#ws.nav.show(id);
  };

  /**
   * A list's move into or out of a shared area, waiting for its answer (AreaMoveDialog): into
   * one it's shared with the area's people ('share'); out of the area that shares it, it can stay
   * shared or stop ('unshare').
   */
  areaMove = $state<{
    list: List;
    place: string;
    lists: readonly List[];
    index: number;
    ask: 'share' | 'unshare';
    /** The shared area it goes into, or comes out of */
    area: List;
  } | null>(null);

  /**
   * Puts a list into an area (an area's ID, or DEFAULT_AREA / SHARED_WITH_YOU: no area), at
   * `index` among `lists`, the lists shown there now. A move that changes who sees the list asks
   * first (docs/decisions, q4).
   */
  moveToArea = async (l: List, place: string, lists: readonly List[], index: number) => {
    const parent = place === DEFAULT_AREA || place === SHARED_WITH_YOU ? null : place;
    const sharedArea = (id: string | null) => {
      const a = id ? this.#view.lists.find((x) => x.id === id && x.kind === 'area') : undefined;
      return a && (app.spaces.find((s) => s.id === a.id)?.members ?? 1) > 1 ? a : undefined;
    };
    const mine = (app.spaces.find((s) => s.id === l.id)?.role ?? 'owner') === 'owner';
    if (mine && l.parent !== parent) {
      const into = sharedArea(parent);
      if (into && l.sharedParent !== into.id) {
        this.areaMove = { list: l, place, lists, index, ask: 'share', area: into };
        return;
      }
      const from = l.sharedParent ? sharedArea(l.sharedParent) : undefined;
      if (from) {
        this.areaMove = { list: l, place, lists, index, ask: 'unshare', area: from };
        return;
      }
    }
    await this.#moveToArea(l, parent, lists, index);
  };

  /** The answer to `areaMove`: go ahead (sharing it, or keeping it shared), stop sharing, or not */
  confirmAreaMove = async (answer: 'move' | 'stop' | null) => {
    const move = this.areaMove;
    this.areaMove = null;
    if (!move || !answer) return;
    const parent =
      move.place === DEFAULT_AREA || move.place === SHARED_WITH_YOU ? null : move.place;
    await this.#moveToArea(move.list, parent, move.lists, move.index);
    if (answer !== 'stop') return;
    // Its people came with the area it left: they go (and the list gets a new key).
    const list = move.list;
    await this.#edit(async () => {
      const { members, invited } = await api.sharing.members(list.id);
      for (const p of [...members, ...invited])
        if (p.id !== app.me?.id) await removeFromList(this.#view, list, p.id);
    });
  };

  #moveToArea = async (l: List, parent: string | null, lists: readonly List[], index: number) => {
    const engine = this.#engine;
    const role = app.spaces.find((s) => s.id === l.id)?.role ?? 'owner';
    await this.#edit(async () => {
      if (l.parent !== parent) await nestInto(this.#view, l, parent);
      // Its place among them: only where this user can change the list (its order is everyone's).
      if (role !== 'owner' && role !== 'editor') return;
      for (const u of reorder(lists, l.id, index))
        await updateList(engine(), u.id, { order: u.order });
    });
  };

  /** An area (or a list from before areas with lists in it) moved to `index` among `areas` */
  moveArea = (area: List, areas: readonly List[], index: number) =>
    this.#edit(async () => {
      for (const u of reorder(areas, area.id, index))
        await updateList(this.#engine(), u.id, { order: u.order });
    });

  /**
   * Adds the showcase project (an area of lists covering the app's features, the Tour list with
   * the start tasks first), opens that list (no toast: the banner's "End the tour" removes it).
   */
  addShowcase = async () => {
    const addShowcase = await showcasePart.load();
    const engine = this.#engine;
    const view = this.#view;
    const made = await this.#edit(async () => {
      // "Personal" first, if the user has no area yet: the tour's area doesn't take their lists.
      const personal = await ensurePersonalArea(engine());
      const tops = view.lists.filter((l) => !l.inbox && !l.parent).map((l) => l.order);
      return addShowcase(engine(), {
        today: localDate(),
        author: app.me?.id ?? '',
        locale: getLocale(),
        keyboard: !touchOnly(),
        lastListOrder: [...tops, personal?.order ?? ''].sort().at(-1) || null,
        lastFilterOrder: view.filters.at(-1)?.order ?? null,
      });
    });
    if (!made) return;
    // Remembered (synced), so the project can remove itself with its filter; the Inbox's offer
    // is answered. Records of projects gone for good are dropped on the way.
    const known = new Set([...view.lists, ...view.trashedLists].map((l) => l.id));
    app.synced.showcases.current = {
      ...Object.fromEntries(
        Object.entries(app.synced.showcases.current).filter(([id]) => known.has(id)),
      ),
      [made.project]: { filter: made.filter },
    };
    tips.learned('showcase');
    const { show } = this.#ws.nav;
    show(made.project);
  };

  /** The showcase project `id` is, with its filter; null if it isn't one */
  showcaseOf = (id: string) => findShowcase(this.#view, app.synced.showcases.current, id);

  /**
   * Removes a showcase project in one go: its area, every list in it and its saved filter go to
   * the trash, with Undo (showcaseLists).
   */
  removeShowcase = async (l: List) => {
    const found = this.showcaseOf(l.id);
    if (!found) return;
    const engine = this.#engine;
    const { show } = this.#ws.nav;
    const ids = showcaseLists(this.#view.lists, l.id);
    show(this.#view.inbox?.id ?? '');
    const all = found.filter ? [...ids, found.filter] : ids;
    const set = (id: string, deletedAt: string | null) =>
      id === found.filter
        ? updateFilter(engine(), id, { deletedAt })
        : updateList(engine(), id, { deletedAt });
    const at = new Date().toISOString();
    await this.#edit(async () => {
      for (const id of all) await set(id, at);
    });
    undoable(
      m.toast_showcase_removed(),
      async () => {
        const back = await this.#edit(() => undoLists(engine(), all, (id) => set(id, null)));
        if (back?.includes(l.id)) show(l.id);
      },
      { short: m.undo_trashed() },
    );
  };

  /** A list with lists inside, about to go to the trash: its dialog asks about them. */
  trashing = $state<List | null>(null);

  /** Moves a list to the trash; one with lists inside asks first what happens to them. */
  trashList = async (l: List) => {
    if (sublistsDeep(this.#view, l.id).length) this.trashing = l;
    else await this.#trash(l, false);
  };

  /** The answer to `trashing`: the lists inside go too, or stay (at the top, back inside on Undo). */
  confirmTrash = async (withInside: boolean) => {
    const l = this.trashing;
    this.trashing = null;
    if (l) await this.#trash(l, withInside);
  };

  #trash = async (l: List, withInside: boolean) => {
    const engine = this.#engine;
    const { show } = this.#ws.nav;
    const ids = [l.id, ...(withInside ? sublistsDeep(this.#view, l.id).map((s) => s.id) : [])];
    // An area's lists that stay go out of it (to the first area); Undo doesn't bring them back.
    const out =
      l.kind === 'area' && !withInside ? this.#view.lists.filter((x) => x.parent === l.id) : [];
    show(this.#view.inbox?.id ?? '');
    await this.#edit(async () => {
      for (const x of out) await nestInto(this.#view, x, null);
      for (const id of ids) await deleteList(engine(), id);
    });
    undoable(
      (ids.length > 1 ? m.toast_list_trashed_inside : m.toast_list_trashed)({
        name: l.name || m.untitled(),
      }),
      async () => {
        const back = await this.#edit(() =>
          undoLists(engine(), ids, (id) => updateList(engine(), id, { deletedAt: null })),
        );
        if (back?.includes(l.id)) show(l.id);
      },
      { short: m.undo_trashed() },
    );
  };

  /**
   * Saves a filter from its dialog: a new one (id null), shown right away, or changes to one.
   * `was`: it as the dialog opened; only what differs from that is written.
   */
  saveFilter = (
    id: string | null,
    changes: { name: string; icon: string | null; rules: FilterRules },
    was?: { name: string; icon: string | null; rules: FilterRules },
  ) => {
    const engine = this.#engine;
    if (id) {
      void this.#edit(() => updateFilter(engine(), id, changes, was));
      return;
    }
    const last = this.#view.filters.at(-1)?.order ?? null;
    void this.#edit(() =>
      createFilter(engine(), { ...changes, order: orderBetween(last, null) }),
    ).then((created) => created && this.#ws.nav.show(`filter:${created}`));
  };

  /**
   * A saved filter's description, as written under its title (GiCPzQ4c). `was`: the text it was
   * typed over; what came into it since stays.
   */
  describeFilter = (id: string, description: string, was: string) => {
    const engine = this.#engine;
    void this.#edit(() => updateFilter(engine(), id, { description }, { description: was }));
  };

  /** Removes a saved filter (purged after 30 days), with Undo. */
  deleteFilter = async (f: SavedFilter) => {
    const engine = this.#engine;
    const { show, savedFilter } = this.#ws.nav;
    const shown = savedFilter?.id === f.id;
    if (shown) show(this.#view.inbox?.id ?? '');
    await this.#edit(() => updateFilter(engine(), f.id, { deletedAt: new Date().toISOString() }));
    undoable(
      m.toast_filter_deleted({ name: f.name || m.untitled() }),
      async () => {
        await this.#edit(() => updateFilter(engine(), f.id, { deletedAt: null }));
        if (shown) show(`filter:${f.id}`);
      },
      { short: m.undo_deleted() },
    );
  };

  /** Takes a tag off every task that has it, with Undo. */
  removeTag = async (name: string) => {
    const engine = this.#engine;
    const key = tagKey(name);
    // Tasks completed long ago too: the view hasn't read them.
    await this.#ws.data.loadCold('', 'tag-remove');
    const had = [...this.#view.tasks.values()].filter(
      (t) => !t.deletedAt && t.tags.some((x) => tagKey(x) === key),
    );
    const { tag } = this.#ws.nav;
    if (tag && tagKey(tag) === key) this.#ws.nav.show(this.#view.inbox?.id ?? '');
    // One write each way, not one edit per task.
    await this.#edit(() =>
      updateItems(
        engine(),
        had.map((t) => ({
          id: t.id,
          changes: { tags: t.tags.filter((x) => tagKey(x) !== key) },
        })),
      ),
    );
    const back = await putBack(
      engine(),
      had.map((t) => ({ id: t.id, changes: { tags: t.tags } })),
    );
    undoable(
      m.toast_tag_removed({ count: had.length }),
      () => this.#edit(async () => updateItems(engine(), await back())),
      { short: m.undo_tag_removed() },
    );
  };

  /**
   * Renames a tag and the tags inside it ("work" → "job" turns "work/a" into "job/a") on every
   * task, in one write, and moves their colours along. Onto a tag that exists, they merge. Undo.
   */
  renameTag = async (from: string, name: string) => {
    const to = cleanTagName(name);
    if (!to || to === from) return;
    const engine = this.#engine;
    // Tasks completed long ago too: the view hasn't read them, and they kept the old name.
    await this.#ws.data.loadCold('', 'tag-rename');
    const updates: { id: string; changes: { tags: string[] } }[] = [];
    const before: { id: string; changes: { tags: string[] } }[] = [];
    for (const t of this.#view.tasks.values()) {
      const tags = renameTags(t.tags, from, to);
      if (!tags) continue;
      updates.push({ id: t.id, changes: { tags } });
      before.push({ id: t.id, changes: { tags: t.tags } });
    }
    const colours = app.tagColors;
    const { tag } = this.#ws.nav;
    if (tag && tagWithin(tag, from))
      this.#ws.nav.show(`tag:${renameTags([tag], from, to)?.[0] ?? to}`);
    await this.#edit(async () => {
      if (updates.length) await updateItems(engine(), updates);
    });
    const renamed = renameColors(colours, from, to);
    app.setTagColors(renamed);
    const back = await putBack(engine(), before);
    undoable(
      m.toast_tag_renamed({ count: updates.length, name: to }),
      async () => {
        await this.#edit(async () => {
          if (before.length) await updateItems(engine(), await back());
        });
        app.setTagColors(coloursBack(colours, renamed, app.tagColors));
        if (tag && tagWithin(tag, from)) this.#ws.nav.show(`tag:${tag}`);
      },
      { short: m.undo_tag_renamed() },
    );
  };

  /**
   * Deletes trashed tasks and lists for good once the Undo toast has gone: those still in the trash
   * then, not one restored meanwhile, here (`restoreTask`, `restoreList`) or on another device.
   */
  purge = (message: string, tasks: string[], lists: string[]) => {
    const engine = this.#engine;
    const waiting = this.#hold([...tasks, ...lists]);
    deferred(
      message,
      async () => {
        try {
          await this.#edit(async () => {
            const still = async (kind: 'item' | 'list', ids: string[]) =>
              (await trashedOf(engine(), kind, ids)).filter(waiting.has);
            const gone = tasks.length ? await still('item', tasks) : [];
            if (gone.length) await purgeItems(engine(), gone);
            for (const id of lists)
              if ((await still('list', [id])).length) await purgeList(engine(), id);
          });
        } finally {
          waiting.end();
        }
      },
      waiting.end,
    );
  };

  /**
   * Hides `ids` from the trash until `end`. `has`: whether this is still what one waits for, not
   * once it was restored, also when it was trashed and asked for again since.
   */
  #hold = (ids: string[]) => {
    const mine = Symbol();
    for (const id of ids) this.#purging.set(id, mine);
    const has = (id: string) => this.#purging.get(id) === mine;
    const end = () => {
      for (const id of ids) if (has(id)) this.#purging.delete(id);
    };
    return { has, end };
  };

  /**
   * Takes a task out of the trash, and back from a Delete forever still waiting for its Undo, its
   * own or its list's (which would take it along): it stays, also when it's put in the trash again
   * before that toast goes. One whose list is in the trash too goes to the Inbox, says so and offers
   * to show it there (Y4PC6e3H); open, its card goes along. Undo puts it in the trash again.
   */
  restoreTask = async (id: string) => {
    const engine = this.#engine;
    this.#purging.delete(id);
    const view = this.#view;
    const list = view.tasks.get(id)?.listId;
    if (list) this.#purging.delete(list);
    let inbox: string | null = null;
    // In place, it shows at once. A move shows with its read-back: only the kernel knows the copy.
    const moves = view.trashedLists.some((l) => l.id === list);
    const at = await this.#ws.sel.alongMove(id, () =>
      this.#edit(
        async () => {
          const restored = await restoreItem(engine(), id);
          inbox = restored?.inbox ?? null;
          return restored?.id;
        },
        moves ? {} : { shows: [{ id, fields: { deletedAt: null } }] },
      ),
    );
    if (!at || !inbox) return;
    const to = { listId: inbox, taskId: at };
    // Phones, its card still open: an Undo would only show once that closes (c1iH8zyZ), and where
    // it went is said at once. The card has Delete, which takes it back.
    const { sheet, away } = feedback.phoneNav;
    if (sheet || away) return void feedback.note(m.toast_restored_to_inbox(), to);
    undoable(
      m.toast_restored_to_inbox(),
      // With its subtasks: one that came along out of the trash would be left loose in the Inbox.
      () => this.#edit(() => trashTree(engine(), at)),
      {
        short: m.undo_restored_to_inbox(),
        line: m.undo_list_deleted(),
        to,
      },
    );
  };
  /** `restoreTask`, for a list. */
  restoreList = (id: string) => {
    this.#purging.delete(id);
    return this.#ws.data.updateList(id, { deletedAt: null });
  };

  /** This user's role in a list (lists nobody shared count as their own). */
  #role = (listId: string) => app.spaces.find((s) => s.id === listId)?.role ?? 'owner';
  /** Only a list's owner can delete it for good (the server refuses it from the others). */
  ownsList = (l: Pick<List, 'id'>) => this.#role(l.id) === 'owner';
  /** Viewers can't delete a task for good. */
  canPurgeTask = (t: { listId: string }) => this.#role(t.listId) !== 'viewer';

  /** Leaves a list its owner trashed: the others can't delete it for good, so it goes this way. */
  leaveTrashed = (l: List) => {
    const waiting = this.#hold([l.id]);
    deferred(
      m.share_left(),
      async () => {
        try {
          await leaveList(this.#view, l);
          await app.syncNow();
        } catch {
          feedback.warn({ key: 'leave', message: m.settings_offline() });
        } finally {
          waiting.end();
        }
      },
      waiting.end,
    );
  };

  /** A shared list this user is about to leave: LeaveListDialog asks first (GDzc6Y7D). */
  leaving = $state<List | null>(null);

  /**
   * The answer to `leaving`: the Inbox first (the list goes away under what's shown), this user's
   * tasks there unassigned (the others see who let go of them, not a name nobody's behind), then
   * out of it and the lists shared inside it, with a calm note instead of the "isn't shared with
   * you" warning of a link.
   */
  confirmLeave = async () => {
    const l = this.leaving;
    this.leaving = null;
    if (!l) return;
    const me = app.me?.id;
    // (6p0xZrPZ) A routine this user only watches: off its Routines page, which stays shown; a
    // viewer writes nothing there (no tasks to let go of)
    const watched = app.spaces.find((s) => s.id === l.id)?.role === 'viewer';
    const ids = new Set([l.id, ...sublistsDeep(this.#view, l.id).map((s) => s.id)]);
    const mine =
      me && !watched
        ? [...this.#view.tasks.values()].filter((t) => ids.has(t.listId) && t.assignee === me)
        : [];
    // A list made for a routine (Leave routine) is no list shown either: the Routines page stays
    if (watched || l.forRoutine) this.#ws.habits.openId = null;
    else this.#ws.nav.show(this.#view.inbox?.id ?? '');
    try {
      if (mine.length) {
        await this.#edit(() =>
          updateItems(
            this.#engine(),
            mine.map((t) => ({ id: t.id, changes: { assignee: null } })),
          ),
        );
        // Written while still a member, or the server refuses it.
        await app.syncNow();
      }
      await leaveList(this.#view, l);
      feedback.note(
        (watched ? m.routine_unwatched : m.share_left_name)({ name: l.name || m.untitled() }),
      );
      await app.syncNow();
    } catch {
      feedback.warn({ key: 'leave', message: m.settings_offline() });
    }
  };

  /** Deletes what this user may delete for good; lists of others stay until they leave them. */
  emptyTrash = () => {
    this.purge(
      m.toast_trash_emptied(),
      this.trash.trashedTasks.filter(this.canPurgeTask).map((t) => t.id),
      this.trash.trashedLists.filter(this.ownsList).map((l) => l.id),
    );
  };
}
