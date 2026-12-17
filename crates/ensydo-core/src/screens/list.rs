//! A list's screen (`apps/web` `model.svelte.ts` `groups`, `listGroups`, `listDone` and
//! `doneMode`; `SectionListView.svelte` `rowsOf`; `tasks.ts` `listRows`; `list-looks.ts`).

use ensydo_kernel::js::cmp_utf16;
use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::{self, Obj, list_progress, list_rows};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::{
    Dir, GroupKey, Grouping, LIST_GROUPINGS, SORTINGS, Sorting, ViewConfig, arrange, sort_tasks,
};
use super::browse::ListIcon;
use super::row::{Row, Rows};

/// A section of a list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    /// The section's id.
    pub id: String,
    /// Its name.
    pub name: String,
}

/// A row of a list (`tasks.ts` `ListRow`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListRow {
    /// The section's id; `None` for the pinned tasks and those without a section.
    pub section: Option<String>,
    /// Pinned.
    pub pinned: bool,
    /// 0 for a top-level task, 1 for its subtasks, and so on.
    pub depth: u32,
    /// A subtask shown in its own section, away from its parent: the parent's id.
    pub apart: Option<String>,
    /// The task.
    pub task: Row,
}

/// How this device shows a list (`list-looks.ts` `ListLook`, the parts a phone has): what the
/// shell keeps per list and sends in [`super::ScreenKey::List`]. Unset parts fall back as the
/// web's do.
#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListLook {
    /// View options chosen for this list on this device; else the list record's `view`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<ViewConfig>,
    /// This device's View options for lists that have none (`ensydo:list-defaults`); else by
    /// section, in the dragged order.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_view: Option<ViewConfig>,
    /// The Completed chip: completed tasks shown (off when unset).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_done: Option<bool>,
    /// Shown completed tasks go in a Completed section at the end (else among the open ones).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub done_section: Option<bool>,
    /// This device's choice for lists that haven't chosen `done_section` (the web's
    /// `ensydo:done-section`); else among the open ones.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_done_section: Option<bool>,
}

impl ListLook {
    /// Nothing chosen.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

/// How a list shows its completed tasks (`model.svelte.ts` `doneMode`): the Completed chip goes
/// round off, inline, section.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DoneMode {
    /// Not shown (nor done subtasks under their open parents).
    Off,
    /// Among the open ones, where they'd be.
    Inline,
    /// In a Completed section at the end ([`ListScreen::done`]).
    Section,
}

/// View options as they apply, and what the menu offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListOptions {
    /// The grouping. `section`: [`ListScreen::rows`]; any other: [`ListScreen::groups`].
    pub group: Grouping,
    /// The sorting (`manual`: tasks are dragged into place).
    pub sort: Sorting,
    /// Its direction.
    pub dir: Dir,
    /// How completed tasks show.
    pub done_mode: DoneMode,
    /// The groupings View options offer, in order.
    pub groupings: Vec<Grouping>,
    /// The sortings View options offer, in order.
    pub sortings: Vec<Sorting>,
}

/// A group of a list that isn't grouped by section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowGroup {
    /// Which (the shell words its heading; [`GroupKey::All`] has none).
    pub key: GroupKey,
    /// Its tasks, each followed by its subtasks.
    pub rows: Vec<ListRow>,
}

/// What a part's heading says (the shell words it).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum PartHead {
    /// The pinned tasks.
    Pinned,
    /// A section of the list.
    Section {
        /// The section's id.
        id: String,
        /// Its name.
        name: String,
        /// It's the list's first section: its ⋯ has no Move up.
        first: bool,
        /// It's the list's last: no Move down.
        last: bool,
    },
    /// A group of a grouping other than by section.
    Group {
        /// Which.
        key: GroupKey,
    },
    /// The completed tasks, as a section ([`DoneMode::Section`]).
    Completed,
}

/// A run of rows under one heading, as the page draws it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListPart {
    /// A key for it that stays while the list changes (`pinned`, `none`, `sec:<id>`, `grp:<n>`,
    /// `done`).
    pub key: String,
    /// Its heading; `None` for the tasks without a section, or grouping `none`.
    pub head: Option<PartHead>,
    /// Its rows, each task followed by its subtasks.
    pub rows: Vec<ListRow>,
    /// The heading's count: how many of its top-level tasks are open; for Completed, how many
    /// tasks it has.
    pub open: u32,
}

/// A list's screen, laid out as its View options say.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListScreen {
    /// The list's id.
    pub id: String,
    /// Its name (the Inbox's in the app's language).
    pub name: String,
    /// Its description, empty when it has none.
    pub description: String,
    /// It's the Inbox.
    pub inbox: bool,
    /// Its icon (Edit list's, and the header's).
    pub icon: ListIcon,
    /// Its colour's name (`red`), none for none.
    pub color: Option<String>,
    /// It's archived.
    pub archived: bool,
    /// It's in the trash.
    pub trashed: bool,
    /// View options as they apply.
    pub options: ListOptions,
    /// Its sections, in order.
    pub sections: Vec<Section>,
    /// Grouped by section: pinned tasks, then those without a section, then each section's;
    /// sorted within each as the options say; subtasks under their parent (completed ones too
    /// while completed tasks show); completed tasks among them when [`DoneMode::Inline`]. Empty
    /// for any other grouping.
    pub rows: Vec<ListRow>,
    /// Any other grouping: the groups in order, pinned first (`arrange`). Empty by section.
    pub groups: Vec<RowGroup>,
    /// The completed tasks, newest first, without done subtasks of open tasks (`listDone`),
    /// whatever the Completed chip: shown as the Completed section when [`DoneMode::Section`].
    pub done: Vec<Row>,
    /// Completed subtasks of open tasks: shown under their parents while completed tasks show,
    /// counted by the Completed chip.
    pub done_subtasks: u32,
    /// The share of its top-level tasks done, as thousandths (0 to 1000).
    pub progress: u32,
    /// What the page draws, in order: by section, Pinned, the tasks without a section and every
    /// section (empty ones too); any other grouping, its groups; then Completed when
    /// [`DoneMode::Section`] and there are completed tasks.
    pub parts: Vec<ListPart>,
}

pub(super) fn text(o: &Obj, key: &str) -> Option<String> {
    o.get(key).and_then(Value::as_str).map(str::to_owned)
}

/// Rows split into blocks: a top-level row and the rows of its subtasks under it.
pub(super) fn blocks(rows: Vec<ListRow>) -> Vec<Vec<ListRow>> {
    let mut out: Vec<Vec<ListRow>> = Vec::new();
    for r in rows {
        match out.last_mut() {
            Some(b) if r.depth > 0 => b.push(r),
            _ => out.push(vec![r]),
        }
    }
    out
}

/// A list record's sections, in order.
pub(super) fn sections_of(f: &Obj) -> Vec<Section> {
    f.get("sections")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .filter_map(|s| {
            Some(Section {
                id: text(s, "id")?,
                name: text(s, "name").unwrap_or_default(),
            })
        })
        .collect()
}

/// The screen of list `id` as `look` shows it, `None` when there's no such list.
///
/// The open tasks, with the completed subtasks of open parents while completed tasks show, are
/// laid out by `listRows`. By section, each part is then sorted as the options say (in manual
/// order the completed tasks shown inline go in by their place, `rowsOf`); otherwise the
/// top-level tasks are arranged into groups (`listGroups`), each with its subtasks under it.
/// `progress` is `listProgress` over all open and completed tasks, in thousandths.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, id: &str, look: &ListLook) -> Option<ListScreen> {
    build_with(
        &Rows::fresh(view, &cx.today, cx.me.as_deref()),
        view,
        cx,
        id,
        look,
    )
}

/// [`build`], with the rows from `rows`.
pub(super) fn build_with(
    rows: &Rows<'_>,
    view: &ViewData,
    cx: &Cx,
    id: &str,
    look: &ListLook,
) -> Option<ListScreen> {
    let list = view.all_lists.get(id)?;
    let f = &list.fields;
    let config = look
        .view
        .or_else(|| ViewConfig::of_record(f.get("view")))
        .or(look.default_view)
        .unwrap_or(ViewConfig::LIST);
    let done_mode = match (
        look.show_done.unwrap_or(false),
        look.done_section
            .or(look.default_done_section)
            .unwrap_or(false),
    ) {
        (false, _) => DoneMode::Off,
        (true, true) => DoneMode::Section,
        (true, false) => DoneMode::Inline,
    };
    let sections = sections_of(f);
    let open: Vec<&Obj> = list.open.iter().filter_map(|t| view.tasks.get(t)).collect();
    let done: Vec<&Obj> = list.done.iter().filter_map(|t| view.tasks.get(t)).collect();
    let parent_done = |t: &Obj| {
        text(t, "parent")
            .and_then(|p| view.tasks.get(&p))
            .is_some_and(|p| truthy(p.get("completedAt")))
    };
    let list_done: Vec<&Obj> = done
        .iter()
        .copied()
        .filter(|t| text(t, "parent").is_none() || parent_done(t))
        .collect();
    let done_sub: Vec<&Obj> = done
        .iter()
        .copied()
        .filter(|t| text(t, "parent").is_some() && !parent_done(t))
        .collect();
    let mut laid: Vec<&Obj> = open.clone();
    if done_mode != DoneMode::Off {
        laid.extend(done_sub.iter().copied());
    }
    let inline: &[&Obj] = if done_mode == DoneMode::Inline {
        &list_done
    } else {
        &[]
    };
    let row = |t: &Obj| rows.row(t);
    let to_row = |r: tasks::ListRow| -> Option<ListRow> {
        Some(ListRow {
            section: r.section,
            pinned: r.pinned,
            depth: r.depth,
            apart: r.apart,
            task: row(laid.get(r.task)?),
        })
    };
    let lone = |t: &Obj, section: Option<String>, pinned: bool| ListRow {
        section,
        pinned,
        depth: 0,
        apart: None,
        task: row(t),
    };
    let by_id = |id: &str| -> Option<&Obj> { view.tasks.get(id) };

    let (rows, groups) = if config.group == Grouping::Section {
        let section_ids: Vec<&str> = sections.iter().map(|s| s.id.as_str()).collect();
        let laid_rows: Vec<ListRow> = list_rows(&section_ids, &laid)
            .into_iter()
            .filter_map(to_row)
            .collect();
        let mut rows: Vec<ListRow> = Vec::new();
        let mut parts: Vec<(Option<String>, Vec<Vec<ListRow>>)> = std::iter::once(None)
            .chain(sections.iter().map(|s| Some(s.id.clone())))
            .map(|s| (s, Vec::new()))
            .collect();
        for b in blocks(laid_rows) {
            let Some(top) = b.first() else { continue };
            if top.pinned {
                rows.extend(b);
            } else if let Some(p) = parts.iter_mut().find(|p| p.0 == top.section) {
                p.1.push(b);
            }
        }
        for t in inline {
            let section = text(t, "section").filter(|s| section_ids.contains(&s.as_str()));
            if let Some(p) = parts.iter_mut().find(|p| p.0 == section) {
                p.1.push(vec![lone(t, section, false)]);
            }
        }
        for (_, mut part) in parts {
            if config.sort == Sorting::Manual {
                if !inline.is_empty() {
                    // `[...open, ...done].sort(by order)`: a stable sort by the order alone.
                    let order = |b: &Vec<ListRow>| {
                        b.first()
                            .and_then(|r| by_id(&r.task.id))
                            .and_then(|t| text(t, "order"))
                            .unwrap_or_default()
                    };
                    part.sort_by(|a, b| cmp_utf16(&order(a), &order(b)));
                }
            } else {
                let mut tops: Vec<&Obj> = part
                    .iter()
                    .filter_map(|b| b.first().and_then(|r| by_id(&r.task.id)))
                    .collect();
                sort_tasks(view, &mut tops, config.sort, config.dir, &cx.today);
                let at: std::collections::BTreeMap<&str, usize> = tops
                    .iter()
                    .enumerate()
                    .filter_map(|(i, t)| Some((t.get("id")?.as_str()?, i)))
                    .collect();
                part.sort_by_cached_key(|b| {
                    b.first()
                        .and_then(|r| at.get(r.task.id.as_str()).copied())
                        .unwrap_or(usize::MAX)
                });
            }
            rows.extend(part.into_iter().flatten());
        }
        (rows, Vec::new())
    } else {
        // Laid out without sections: a subtask stays under its parent whatever its section.
        let mut under: Vec<Vec<ListRow>> = blocks(
            list_rows(&[], &laid)
                .into_iter()
                .filter_map(to_row)
                .collect(),
        );
        let mut tops: Vec<&Obj> = open
            .iter()
            .copied()
            .filter(|t| text(t, "parent").is_none())
            .collect();
        tops.extend(inline.iter().copied());
        let groups = arrange(view, &tops, config, &cx.today)
            .into_iter()
            .map(|(key, tasks)| {
                let pinned = key == GroupKey::Pinned;
                let rows = tasks
                    .into_iter()
                    .flat_map(|t| {
                        let id = text(t, "id").unwrap_or_default();
                        let done = truthy(t.get("completedAt"));
                        let found = if done {
                            None
                        } else {
                            under
                                .iter_mut()
                                .find(|b| b.first().is_some_and(|r| r.task.id == id))
                        };
                        let mut b = match found {
                            Some(b) => std::mem::take(b),
                            None => vec![lone(t, None, false)],
                        };
                        for r in &mut b {
                            r.pinned = pinned;
                            r.apart = None;
                        }
                        b
                    })
                    .collect();
                RowGroup { key, rows }
            })
            .collect();
        (Vec::new(), groups)
    };
    let share = list_progress(&open, &done);
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "0..=1000"
    )]
    let progress = (share * 1000.0).round().clamp(0.0, 1000.0) as u32;
    let done: Vec<Row> = list_done.into_iter().map(row).collect();
    let parts = parts_of(config.group, done_mode, &sections, &rows, &groups, &done);
    Some(ListScreen {
        id: id.to_owned(),
        name: text(f, "name").unwrap_or_default(),
        description: text(f, "description").unwrap_or_default(),
        inbox: truthy(f.get("inbox")),
        icon: ListIcon::of(text(f, "icon").as_deref(), truthy(f.get("inbox"))),
        color: text(f, "color").filter(|c| !c.is_empty()),
        archived: truthy(f.get("archivedAt")),
        trashed: truthy(f.get("deletedAt")),
        options: ListOptions {
            group: config.group,
            sort: config.sort,
            dir: config.dir,
            done_mode,
            groupings: LIST_GROUPINGS.to_vec(),
            sortings: SORTINGS.to_vec(),
        },
        sections,
        rows,
        groups,
        done,
        done_subtasks: u32::try_from(done_sub.len()).unwrap_or(u32::MAX),
        progress,
        parts,
    })
}

/// How many of `rows`' top-level tasks are open.
fn open_of(rows: &[ListRow]) -> u32 {
    u32::try_from(rows.iter().filter(|r| r.depth == 0 && !r.task.done).count()).unwrap_or(u32::MAX)
}

/// The screen's [`ListPart`]s from its rows, groups and completed tasks.
fn parts_of(
    group: Grouping,
    done_mode: DoneMode,
    sections: &[Section],
    rows: &[ListRow],
    groups: &[RowGroup],
    done: &[Row],
) -> Vec<ListPart> {
    let part = |key: String, head: Option<PartHead>, rows: Vec<ListRow>| ListPart {
        key,
        head,
        open: open_of(&rows),
        rows,
    };
    let mut out = Vec::new();
    if group == Grouping::Section {
        // Pinned, the tasks without a section, each section: a subtask under its parent goes
        // where its parent is, one apart from it where its own section is.
        let mut pinned = Vec::new();
        let mut loose = Vec::new();
        let mut by_section: Vec<Vec<ListRow>> = vec![Vec::new(); sections.len()];
        #[derive(Clone, Copy)]
        enum At {
            Pinned,
            Loose,
            Section(usize),
        }
        let mut at = At::Loose;
        for r in rows {
            if r.depth == 0 || r.apart.is_some() {
                at = if r.pinned {
                    At::Pinned
                } else {
                    r.section
                        .as_deref()
                        .and_then(|id| sections.iter().position(|s| s.id == id))
                        .map_or(At::Loose, At::Section)
                };
            }
            let to = match at {
                At::Pinned => &mut pinned,
                At::Section(i) => by_section.get_mut(i).unwrap_or(&mut loose),
                At::Loose => &mut loose,
            };
            to.push(r.clone());
        }
        if !pinned.is_empty() {
            out.push(part("pinned".into(), Some(PartHead::Pinned), pinned));
        }
        if !loose.is_empty() {
            out.push(part("none".into(), None, loose));
        }
        let n = sections.len();
        for (i, (s, rows)) in sections.iter().zip(by_section).enumerate() {
            let head = PartHead::Section {
                id: s.id.clone(),
                name: s.name.clone(),
                first: i == 0,
                last: i + 1 == n,
            };
            out.push(part(format!("sec:{}", s.id), Some(head), rows));
        }
    } else {
        for (i, g) in groups.iter().enumerate() {
            let head = match &g.key {
                GroupKey::Pinned => Some(PartHead::Pinned),
                GroupKey::All => None,
                key => Some(PartHead::Group { key: key.clone() }),
            };
            out.push(part(format!("grp:{i}"), head, g.rows.clone()));
        }
    }
    if done_mode == DoneMode::Section && !done.is_empty() {
        let rows = done
            .iter()
            .map(|t| ListRow {
                section: None,
                pinned: false,
                depth: 0,
                apart: None,
                task: t.clone(),
            })
            .collect::<Vec<_>>();
        out.push(ListPart {
            key: "done".into(),
            head: Some(PartHead::Completed),
            open: u32::try_from(rows.len()).unwrap_or(u32::MAX),
            rows,
        });
    }
    out
}
