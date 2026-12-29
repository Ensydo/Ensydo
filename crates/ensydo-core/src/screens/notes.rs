//! The Notes view (`apps/web` `model.svelte.ts` with `current === 'notes'`; `packages/kernel`
//! `tasks.ts` `noteTasks`; `arrange.ts` `arrangeNotes`, `defaultConfig('notes')`,
//! `groupings('notes')`, `sortings('notes')`; `notes.ts` `notePreview`): every open note of every
//! list that isn't archived, pinned ones first, then This week and Earlier by their last activity
//! unless View options group otherwise. Each row carries its note's first lines as plain text.
//!
//! The note being edited in place keeps its slot on the web while it's open (`heldActivity`): that
//! is the editor's to hold, the model places it where it now belongs.

use ensydo_kernel::tasks::{Obj, by_touched, is_note};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};

use super::Cx;
use super::arrange::{
    Dir, GroupKey, Grouping, Sorting, ViewConfig, arrange, as_read, hide_escapes, last_activity,
    plain_title, sort_tasks,
};
use super::list::{DoneMode, ListLook, ListOptions};
use super::list_chips::Chips;
use super::list_filter::{ListFilters, narrow, view_filters};
use super::row::{TaskRow, list_name, task_row};
use crate::ahead::{Ahead, labels_only};

const WEEK_MS: f64 = 7.0 * 86_400_000.0;

/// `defaultConfig('notes')`: by when they changed, the last changed first.
pub const NOTES_CONFIG: ViewConfig = ViewConfig {
    group: Grouping::Changed,
    sort: Sorting::Changed,
    dir: Dir::Asc,
    done: None,
    lines: None,
    notes: None,
    cards: None,
    card: None,
    overdue: None,
    picked: None,
};

/// `groupings('notes')`: dates are a task's.
pub const NOTES_GROUPINGS: [Grouping; 4] = [
    Grouping::Changed,
    Grouping::List,
    Grouping::Tag,
    Grouping::None,
];

/// `sortings('notes')`: no dates or dragged order.
pub const NOTES_SORTINGS: [Sorting; 3] = [Sorting::Changed, Sorting::Title, Sorting::Priority];

/// How many lines of a note a row of the Notes view shows (`TaskRow.svelte`'s `noteLines`).
pub const PREVIEW_LINES: usize = 3;

/// A note's row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteRow {
    /// The row.
    #[serde(flatten)]
    pub row: TaskRow,
    /// Its first lines as plain text ([`note_preview`]).
    pub preview: Vec<String>,
}

/// A group of the Notes view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotesGroup {
    /// Which: [`GroupKey::Pinned`], [`GroupKey::Week`], [`GroupKey::Earlier`], or as other views
    /// group.
    pub key: GroupKey,
    /// A list's group: the list's name.
    pub list_name: Option<String>,
    /// Its notes.
    pub rows: Vec<NoteRow>,
}

/// The Notes view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotesScreen {
    /// View options as they apply (no Completed: the view shows open notes only).
    pub options: ListOptions,
    /// The groups in order, empty ones left out.
    pub groups: Vec<NotesGroup>,
    /// When a note moves from This week to Earlier: send `tick` then.
    pub next_change_at: Option<i64>,
    /// What the filter bar offers (Assigned to and Tags), of the notes before the filter.
    #[serde(default)]
    pub filters: ListFilters,
}

/// Whether task `t` (as it was or is now) can be on Notes: a change to tasks that aren't notes,
/// before and after, leaves it as it was; filtered, a task inside a note can keep it.
pub(super) fn concerns(look: &ListLook, t: &Obj) -> bool {
    is_note(t) || look.filter.as_ref().is_some_and(|f| !f.is_empty())
}

/// The Notes view's model. `look.view` is this device's View options for it
/// (`ensydo:view-config`'s `notes`).
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, look: &ListLook) -> NotesScreen {
    let today = cx.today.as_str();
    let me = cx.me.as_deref();
    // `noteTasks`: the open notes of the lists that show, the last changed first.
    let mut notes: Vec<&Obj> = view
        .lists
        .iter()
        .filter_map(|id| view.all_lists.get(id))
        .flat_map(|l| l.open.iter().filter_map(|id| view.tasks.get(id)))
        .filter(|t| is_note(t))
        .collect();
    notes.sort_by(|a, b| by_touched(a, b));
    let chips = Chips::of_view(&notes, &[]);
    let filters = view_filters(view, cx, look.filter.as_ref(), &chips, None);
    narrow(view, cx, look.filter.as_ref(), &mut notes, &mut Vec::new());
    let config = look
        .view
        .map_or(NOTES_CONFIG, |v| v.over(NOTES_CONFIG, None));
    let mut next_change_at = None;
    let groups: Vec<(GroupKey, Vec<&Obj>)> = if config.group == Grouping::Changed {
        // `arrangeNotes`: Pinned, then This week and Earlier, each sorted as the view says.
        let sort = |ts: &mut Vec<&Obj>| sort_tasks(view, ts, config.sort, config.dir, today);
        let mut pinned: Vec<&Obj> = notes.iter().copied().filter(|t| is_pinned(t)).collect();
        let (mut week, mut earlier): (Vec<&Obj>, Vec<&Obj>) = notes
            .iter()
            .copied()
            .filter(|t| !is_pinned(t))
            .partition(|t| last_activity(t) >= cx.now - WEEK_MS);
        // The ms after the oldest of the week turns a week old, it's Earlier.
        #[expect(clippy::cast_possible_truncation, reason = "ms, < 2^53")]
        let leaves = week
            .iter()
            .map(|t| last_activity(t))
            .reduce(f64::min)
            .map(|at| (at + WEEK_MS).floor() as i64 + 1);
        next_change_at = leaves;
        sort(&mut pinned);
        sort(&mut week);
        sort(&mut earlier);
        let week = (GroupKey::Week, week);
        let earlier = (GroupKey::Earlier, earlier);
        let oldest_first = config.sort == Sorting::Changed && config.dir == Dir::Desc;
        let (a, b) = if oldest_first {
            (earlier, week)
        } else {
            (week, earlier)
        };
        [(GroupKey::Pinned, pinned), a, b]
            .into_iter()
            .filter(|(_, ts)| !ts.is_empty())
            .collect()
    } else {
        arrange(view, &notes, config, today)
    };
    let row = |t: &Obj| note_row(view, t, today, me);
    NotesScreen {
        options: ListOptions::of(
            config,
            DoneMode::Off,
            NOTES_GROUPINGS.to_vec(),
            NOTES_SORTINGS.to_vec(),
        ),
        groups: groups
            .into_iter()
            .map(|(key, ts)| NotesGroup {
                list_name: match &key {
                    GroupKey::List { id } => Some(list_name(view, id)),
                    _ => None,
                },
                key,
                rows: ts.into_iter().map(row).collect(),
            })
            .collect(),
        next_change_at,
        filters,
    }
}

/// Task `t`'s row on Notes.
pub(super) fn note_row(view: &ViewData, t: &Obj, today: &str, me: Option<&str>) -> NoteRow {
    NoteRow {
        row: task_row(view, t, today, me),
        preview: note_preview(
            t.get("body")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default(),
            PREVIEW_LINES,
        ),
    }
}

fn is_pinned(t: &Obj) -> bool {
    ensydo_kernel::js::truthy(t.get("pinnedAt"))
}

/// JS's `\s`.
fn ws(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

fn trim_ws(s: &str) -> &str {
    s.trim_matches(ws)
}

fn trim_start_ws(s: &str) -> &str {
    s.trim_start_matches(ws)
}

/// `/^\s*(---+|\*\*\*+|```.*)\s*$/`: a code fence or a rule, no text of its own.
fn fence_or_rule(line: &str) -> bool {
    let rest = trim_start_ws(line);
    if let Some(info) = rest.strip_prefix("```") {
        // `.*` stops at a line terminator; only spaces may follow it.
        return info
            .split_once(terminator)
            .is_none_or(|(_, after)| after.chars().all(ws));
    }
    ['-', '*'].into_iter().any(|mark| {
        let after = rest.trim_start_matches(mark);
        rest.len() - after.len() >= 3 && after.chars().all(ws)
    })
}

/// What JS's `.` doesn't match.
fn terminator(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// `/^\s*(#{1,6}\s+|>\s*)+/`: heading and quote marks.
fn strip_marks(line: &str) -> &str {
    let mut rest = trim_start_ws(line);
    let mut matched = false;
    loop {
        let after = rest.trim_start_matches('#');
        let hashes = rest.len() - after.len();
        if (1..=6).contains(&hashes) && after.starts_with(ws) {
            rest = trim_start_ws(after);
        } else if let Some(r) = rest.strip_prefix('>') {
            rest = trim_start_ws(r);
        } else {
            break;
        }
        matched = true;
    }
    if matched { rest } else { line }
}

/// `/^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/`: a list item's mark and its checkbox.
fn strip_item(line: &str) -> &str {
    let rest = trim_start_ws(line);
    let after_mark = rest.strip_prefix(['-', '*', '+']).or_else(|| {
        let after = rest.trim_start_matches(|c: char| c.is_ascii_digit());
        (after.len() < rest.len())
            .then(|| after.strip_prefix(['.', ')']))
            .flatten()
    });
    let Some(after_mark) = after_mark.filter(|r| r.starts_with(ws)) else {
        return line;
    };
    let rest = trim_start_ws(after_mark);
    ["[ ]", "[x]", "[X]"]
        .into_iter()
        .find_map(|b| rest.strip_prefix(b).filter(|r| r.starts_with(ws)))
        .map_or(rest, trim_start_ws)
}

/// `/(\*\*|__|\*|_|~~|`)(\S(?:.*?\S)?)\1/g` → the text between: emphasis and code ticks.
fn strip_emphasis(line: &str) -> String {
    const MARKS: [&str; 6] = ["**", "__", "*", "_", "~~", "`"];
    let mut closers: [Ahead; 6] = Default::default();
    let mut line_end = Ahead::default();
    let mut out = String::with_capacity(line.len());
    let mut i = 0;
    'scan: while let Some(c) = line.get(i..).and_then(|rest| rest.chars().next()) {
        for (mark, closer) in MARKS.iter().zip(&mut closers) {
            if !line.get(i..).is_some_and(|rest| rest.starts_with(mark)) {
                continue;
            }
            let body = i + mark.len();
            let first = line.get(body..).and_then(|rest| rest.chars().next());
            let Some(first) = first.filter(|&c| !ws(c)) else {
                continue;
            };
            // `(\S(?:.*?\S)?)\1`: the optional part is greedy, so the shortest text of two
            // characters or more that the mark closes within the line comes first, and the first
            // character alone only when none does.
            let alone = body + first.len_utf8();
            let end = line_end.char(line, body, terminator).unwrap_or(line.len());
            let close = closer
                .at(alone + 1, || next_closer(line, mark, alone + 1))
                .filter(|&close| close <= end)
                .or_else(|| line.get(alone..)?.starts_with(mark).then_some(alone));
            if let Some(close) = close {
                out.push_str(line.get(body..close).unwrap_or_default());
                i = close + mark.len();
                continue 'scan;
            }
        }
        out.push(c);
        i += c.len_utf8();
    }
    out
}

/// The first `mark` at `from` or after it with something other than a space before it.
fn next_closer(line: &str, mark: &str, from: usize) -> Option<usize> {
    let signs = line.as_bytes().windows(mark.len()).enumerate().skip(from);
    signs
        .filter(|(_, sign)| *sign == mark.as_bytes())
        .map(|(at, _)| at)
        .find(|&at| {
            let before = line.get(..at).and_then(|s| s.chars().next_back());
            before.is_some_and(|c| !ws(c))
        })
}

/// `notePreview(body, lines)`: the first lines of a note's Markdown as plain text, without
/// heading, list, quote and checkbox marks, emphasis and code ticks, links as their text; empty
/// lines, code fences and rules skipped.
#[must_use]
pub fn note_preview(body: &str, lines: usize) -> Vec<String> {
    let mut out = Vec::new();
    for raw in body.split('\n') {
        if out.len() >= lines {
            break;
        }
        if fence_or_rule(raw) {
            continue;
        }
        let line = strip_emphasis(&labels_only(
            strip_item(strip_marks(&hide_escapes(raw))),
            "![",
        ));
        let line = as_read(&plain_title(&line));
        let line = trim_ws(&line);
        if !line.is_empty() {
            out.push(line.to_owned());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `strip_emphasis`, looking for the end anew at every mark.
    fn plain_emphasis(line: &str) -> String {
        const MARKS: [&str; 6] = ["**", "__", "*", "_", "~~", "`"];
        let mut out = String::new();
        let mut rest = line;
        'scan: while !rest.is_empty() {
            for mark in MARKS {
                let Some(body) = rest.strip_prefix(mark) else {
                    continue;
                };
                if body.chars().next().is_none_or(ws) {
                    continue;
                }
                // `(\S(?:.*?\S)?)\1`: the optional part is greedy, so the shortest text of two
                // characters or more that the mark closes within the line comes first, and the first
                // character alone only when none does.
                let first_end = body.chars().next().map_or(0, char::len_utf8);
                let closed = |end: usize| {
                    body.split_at_checked(end)
                        .and_then(|(text, after)| Some((text, after.strip_prefix(mark)?)))
                };
                for (k, c) in body.char_indices().skip(1) {
                    if terminator(c) {
                        break;
                    }
                    if ws(c) {
                        continue;
                    }
                    if let Some((text, after)) = closed(k + c.len_utf8()) {
                        out.push_str(text);
                        rest = after;
                        continue 'scan;
                    }
                }
                if let Some((text, after)) = closed(first_end) {
                    out.push_str(text);
                    rest = after;
                    continue 'scan;
                }
            }
            let mut chars = rest.chars();
            if let Some(c) = chars.next() {
                out.push(c);
            }
            rest = chars.as_str();
        }
        out
    }

    #[test]
    fn emphasis_is_the_same_as_looking_ahead_at_every_mark() {
        let parts = [
            "*", "**", "_", "__", "~~", "~", "`", "a", "é", "😀", " ", "\r", "\u{a0}", "b c",
        ];
        for line in crate::ahead::texts(&parts, 60_000) {
            assert_eq!(strip_emphasis(&line), plain_emphasis(&line), "{line:?}");
        }
    }

    #[test]
    fn long_notes_are_previewed_in_linear_time() {
        for line in ["*a ", "_a ", "~~a ", "**a ", "![", "[", "`a "] {
            crate::ahead::assert_linear(
                |part| line.repeat(30_000 / part),
                |body| {
                    let _ = note_preview(body, 2);
                },
            );
        }
    }
}
