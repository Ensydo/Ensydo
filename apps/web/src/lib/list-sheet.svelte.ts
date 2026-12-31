/**
 * Phones: the header's ⋯ (in the title row;
 * lab /dev/view-card round 3, ⋯ Summaries): everything about the list shown itself,
 * the View sheet keeping only how you look at it. Each action calls what the list's ⋯ menu
 * (ListMenuItems) and the header's Add items call. A tag's and a saved filter's own items too.
 */
import type { Component } from 'svelte';
import { m } from '#lib/i18n.js';
import { app } from '#lib/app.svelte.js';
import { syncFlow } from '#lib/sync-flow.svelte.js';
import { copyLink } from '#lib/copy.svelte.js';
import { shareUrl } from '#lib/routes.js';
import { slowed } from '#lib/animation-speed.js';
import { feedback } from '#lib/feedback.svelte.js';
import { reportError } from '#lib/report.js';
import { openAfterClose } from '#lib/back.svelte.js';
import { exportName, exportOneList, saveExport, toCsv, toJson, wholeList } from '#lib/export.js';
import { DEFAULT_AREA, setNotifyLevel, type NotifyLevel } from '@ensydo/kernel';
import { watchesList } from '#lib/areas.svelte.js';
import { SectionIcon } from '#lib/section-icon.js';
import type { getWorkspace } from '#lib/workspace/workspace.svelte.js';
import Layers from '@lucide/svelte/icons/layers';
import LayoutTemplate from '@lucide/svelte/icons/layout-template';
import ShoppingCart from '@lucide/svelte/icons/shopping-cart';
import UserPlus from '@lucide/svelte/icons/user-plus';
import Pencil from '@lucide/svelte/icons/pencil';
import NotebookText from '@lucide/svelte/icons/notebook-text';
import Link2 from '@lucide/svelte/icons/link-2';
import Bell from '@lucide/svelte/icons/bell';
import FolderInput from '@lucide/svelte/icons/folder-input';
import Copy from '@lucide/svelte/icons/copy';
import FileDown from '@lucide/svelte/icons/file-down';
import Archive from '@lucide/svelte/icons/archive';
import Trash2 from '@lucide/svelte/icons/trash-2';
import LogOut from '@lucide/svelte/icons/log-out';
import X from '@lucide/svelte/icons/x';
import StickyNote from '@lucide/svelte/icons/sticky-note';
import Repeat from '@lucide/svelte/icons/repeat';

export type Icon = Component<{ class?: string }>;
export type Choice = { value: string; label: string; icon?: Icon };
/** top: about the list (a row each); add; copies (Copy & export); end: archive, delete, leave */
export type ActionGroup = 'top' | 'add' | 'copies' | 'end';
export type Action = {
  id: string;
  label: string;
  icon: Icon;
  group: ActionGroup;
  danger?: boolean;
  /** Its state in a line under it (who it's shared with, the description, the link) */
  line?: string;
  /** A choice of a few, its value shown (Notifications, Move to) */
  pick?: { value: string; short: string; choices: Choice[]; set: (v: string) => void };
  /** Stays in the sheet (copying the link says Copied) */
  stay?: boolean;
  run?: () => void;
};

type Ws = ReturnType<typeof getWorkspace>;

/** The shown list's (tag's, saved filter's) actions, live */
export function listSheet(ws: Ws) {
  const { nav, lists, shell, addBar, habits, data } = ws;
  let copiedNow = $state(false);
  /** Runs once the sheet has closed and its Back is through (as menus' items do) */
  const later = (run: () => void) => () => void openAfterClose(run);

  async function exportAs(kind: 'json' | 'csv') {
    const list = nav.list;
    if (!list) return;
    try {
      const engine = data.reader();
      const whole = engine ? await wholeList(engine.storage, list) : list;
      const text = kind === 'json' ? toJson(exportOneList(whole)) : toCsv(whole);
      await saveExport(kind, text, exportName(list.name));
    } catch (err) {
      reportError('export', err);
      feedback.warn({ key: 'export', message: m.export_failed() });
    }
  }

  const actions = $derived.by<Action[]>(() => {
    const out: Action[] = [];
    const list = nav.list;
    const tag = nav.tag;
    const saved = nav.savedFilter;
    if (list) {
      const space = app.spaces.find((s) => s.id === list.id);
      const members = space?.members ?? 1;
      const owner = (space?.role ?? 'owner') === 'owner';
      if (!list.inbox)
        out.push({
          id: 'share',
          group: 'top',
          label: m.share_list().replace(/…$/, ''),
          icon: UserPlus,
          line: app.local
            ? undefined
            : members > 1
              ? m.list_sheet_shared_with({ n: String(members - 1) })
              : m.list_sheet_only_you(),
          run: later(() => {
            if (app.local) syncFlow.needed = { kind: 'share', name: list.name || m.untitled() };
            else lists.sharing = list;
          }),
        });
      out.push({
        id: 'edit',
        group: 'top',
        label: m.action_edit().replace(/…$/, ''),
        icon: Pencil,
        line: m.list_sheet_edit_what(),
        run: later(() => (lists.editing = list)),
      });
      const description = (list.description ?? '').trim().split('\n')[0] ?? '';
      out.push({
        id: 'notes',
        group: 'top',
        label: list.description ? m.list_notes_edit() : m.list_notes_add(),
        icon: NotebookText,
        line: description || m.list_sheet_no_description(),
        run: () => setTimeout(() => shell.focusListDescription?.(), slowed(200)),
      });
      // What's added goes under its group of the shop (MwduwHc4).
      if (
        !list.inbox &&
        list.kind !== 'area' &&
        !list.archivedAt &&
        !nav.isNotebook(list.id) &&
        !watchesList(list.id)
      )
        out.push({
          id: 'shopping',
          group: 'top',
          label: m.shopping_list(),
          icon: ShoppingCart,
          line: list.shopping ? m.settings_value_on() : m.settings_value_off(),
          run: () => void lists.toggleShopping(list),
        });
      const url = shareUrl(data.view.links, list.id);
      out.push({
        id: 'link',
        group: 'top',
        label: copiedNow ? m.link_copied_short() : m.copy_link(),
        icon: Link2,
        line: url.replace(/^https?:\/\//, ''),
        stay: true,
        run: () => {
          void copyLink(url);
          copiedNow = true;
          setTimeout(() => (copiedNow = false), 1500);
        },
      });
      const all = data.view.lists.filter((l) => !l.inbox);
      if (!list.inbox && list.kind !== 'area') {
        const areas = all.filter((l) => l.kind === 'area');
        if (areas.length) {
          const here = list.parent && all.some((l) => l.id === list.parent) ? list.parent : '';
          out.push({
            id: 'move',
            group: 'top',
            label: m.area_move_to(),
            icon: FolderInput,
            pick: {
              value: here,
              short: here ? all.find((l) => l.id === here)?.name || m.untitled() : m.area_default(),
              choices: [
                ...(owner ? [{ value: '', label: m.area_default(), icon: Layers }] : []),
                ...areas.map((a) => ({ value: a.id, label: a.name || m.untitled() })),
              ],
              set: (v) => {
                if (v === here) return;
                // At the end of that area's lists ("Personal": the loose ones).
                const there = data.view.lists
                  .filter((x) => (v ? x.parent === v : !x.inbox && x.kind !== 'area' && !x.parent))
                  .sort((x, y) => (x.order < y.order ? -1 : 1));
                lists.moveToArea(list, v || DEFAULT_AREA, there, there.length);
              },
            },
          });
        }
      }
      if (members > 1) {
        const level = data.view.notifyLevels.get(list.id) ?? 'default';
        const NOTIFY: Choice[] = [
          { value: 'default', label: m.list_notify_default() },
          { value: 'all', label: m.list_notify_all() },
          { value: 'mine', label: m.list_notify_mine() },
          { value: 'off', label: m.list_notify_off() },
        ];
        out.push({
          id: 'notify',
          group: 'top',
          label: m.list_notify(),
          icon: Bell,
          pick: {
            value: level,
            short: NOTIFY.find((n) => n.value === level)?.label ?? '',
            choices: NOTIFY,
            set: (v) => {
              const id = list.id;
              void data.edit(() => setNotifyLevel(data.engine(), id, v as NotifyLevel));
            },
          },
        });
      }
      if (list.kind !== 'area') {
        if (!list.archivedAt)
          out.push({
            id: 'duplicate',
            group: 'copies',
            label: m.duplicate(),
            icon: Copy,
            run: () => void lists.duplicateList(list),
          });
        out.push({
          id: 'template',
          group: 'copies',
          label: m.save_as_template(),
          icon: LayoutTemplate,
          run: () => void lists.saveTemplate(list),
        });
        out.push({
          id: 'export-json',
          group: 'copies',
          label: m.export_json_as(),
          icon: FileDown,
          run: () => void exportAs('json'),
        });
        out.push({
          id: 'export-csv',
          group: 'copies',
          label: m.export_csv_as(),
          icon: FileDown,
          run: () => void exportAs('csv'),
        });
      }
      if (!list.inbox && owner) {
        out.push({
          id: 'archive',
          group: 'end',
          label: list.archivedAt ? m.unarchive_list() : m.archive_list(),
          icon: Archive,
          run: () => lists.archiveList(list, !list.archivedAt),
        });
        out.push({
          id: 'delete',
          group: 'end',
          label: m.action_delete(),
          icon: Trash2,
          danger: true,
          run: later(() => lists.trashList(list)),
        });
      }
      if (!list.inbox && !owner && !app.local)
        out.push({
          id: 'leave',
          group: 'end',
          label: m.share_leave_more().replace(/…$/, ''),
          icon: LogOut,
          danger: true,
          run: later(() => (lists.leaving = list)),
        });
    } else if (tag) {
      out.push({
        id: 'rename',
        group: 'top',
        label: m.rename_tag(),
        icon: Pencil,
        run: later(() => (lists.renamingTag = tag)),
      });
      out.push({
        id: 'delete',
        group: 'end',
        label: m.delete_tag(),
        icon: X,
        danger: true,
        run: () => void lists.removeTag(tag),
      });
    } else if (saved) {
      out.push({
        id: 'edit',
        group: 'top',
        label: m.action_edit().replace(/…$/, ''),
        icon: Pencil,
        run: later(() => (lists.editingFilter = saved)),
      });
      // Its description, as a list's (GiCPzQ4c)
      const description = (saved.description ?? '').trim().split('\n')[0] ?? '';
      out.push({
        id: 'notes',
        group: 'top',
        label: saved.description ? m.list_notes_edit() : m.list_notes_add(),
        icon: NotebookText,
        line: description || m.list_sheet_no_description(),
        run: () => setTimeout(() => shell.focusListDescription?.(), slowed(200)),
      });
      out.push({
        id: 'delete',
        group: 'end',
        label: m.action_delete(),
        icon: Trash2,
        danger: true,
        run: () => void lists.deleteFilter(saved),
      });
    }
    return out;
  });

  /** Add, besides a task (that's the bar's +): where the header's Add offered them */
  function adds(where: { adds: boolean }): Action[] {
    if (!where.adds) return [];
    const out: Action[] = [
      {
        id: 'add-note',
        group: 'add',
        label: m.add_kind_note(),
        icon: StickyNote,
        run: later(() => addBar.addFromHeader('note')),
      },
      {
        id: 'add-habit',
        group: 'add',
        label: m.add_kind_habit(),
        icon: Repeat,
        run: later(() => habits.create(nav.list?.id)),
      },
    ];
    if (lists.addsSection)
      out.push({
        id: 'add-section',
        group: 'add',
        label: m.add_kind_section(),
        icon: SectionIcon,
        run: later(() => void lists.addSection()),
      });
    return out;
  }

  return {
    get actions() {
      return actions;
    },
    adds,
  };
}
