//! Quick add's preview (`apps/web` `NewTaskDraft.svelte` over `quickadd.ts`): what the new-task
//! draft's chips show for the title being typed, read by the kernel's port of
//! the TS core's `quickadd.ts`.

use ensydo_kernel::quickadd::{
    self, Due, ListName, Span, date_spans, parse_marks, parse_note_marks, parse_quick_add,
};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};

use super::Cx;

/// What the shell sends: the title as typed so far.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickAddInput {
    /// The title as typed.
    pub text: String,
    /// Phrases the user unmarked (lower case): not read again (`ignore` of `parseQuickAdd`).
    pub ignored: Vec<String>,
    /// The time (ms).
    pub now: i64,
    /// The draft is a note: no dates, priority or deadline are read, only "#tag" and "~list".
    pub note: bool,
    /// A date was picked by hand (`picked` of `NewTaskDraft.svelte`): the title's date words stay
    /// its words; tags, the priority, "~list" and a "{fri}" deadline are still read.
    #[serde(default)]
    pub picked: bool,
}

/// What a date picked by hand sets, taken as a whole (`NewTaskDraft.svelte` `picked`). A deadline
/// or a length alone isn't one.
pub(crate) const PICKED_WHEN: [&str; 5] = ["start", "someday", "evening", "repeat", "reminders"];

/// Whether a date is among what's picked by hand on a new task's card ([`QuickAddInput::picked`]).
pub(crate) fn picked_when(picks: &ensydo_kernel::merge::Obj) -> bool {
    PICKED_WHEN.iter().any(|k| picks.contains_key(*k))
}

/// A local date and maybe a time (`Due` of `quickadd.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewDue {
    /// "2026-10-11".
    pub date: String,
    /// "15:00", or none.
    pub time: Option<String>,
}

/// A marked part of the title, [start, end) in UTF-16 code units (`Span` of `quickadd.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewSpan {
    /// Where it starts.
    pub start: usize,
    /// Where it ends.
    pub end: usize,
    /// A "{…}" deadline.
    pub deadline: bool,
}

/// Everything the draft's chips show for the title.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickAddPreview {
    /// The title without the date words.
    pub title: String,
    /// The title the task gets.
    pub text: String,
    /// The start date.
    pub start: Option<PreviewDue>,
    /// The deadline, from "{fri}".
    pub deadline: Option<PreviewDue>,
    /// The repeat rule, as the kernel serializes it.
    pub repeat: Option<serde_json::Value>,
    /// Today's "This Evening" part.
    pub evening: bool,
    /// 0–3.
    pub priority: u8,
    /// From "#tag" words.
    pub tags: Vec<String>,
    /// From "~list".
    pub list_id: Option<String>,
    /// The words read as the date.
    pub matched: Option<String>,
    /// The words to mark in the field, in UTF-16 code units.
    pub spans: Vec<PreviewSpan>,
}

fn span(s: Span) -> PreviewSpan {
    PreviewSpan {
        start: s.start,
        end: s.end,
        deadline: s.deadline,
    }
}

fn due(d: Due) -> PreviewDue {
    PreviewDue {
        date: d.date,
        time: d.time,
    }
}

/// `NOTE_PREFIX` of `workspace/views.ts` (`/^note:\s*/i`): "note: …" is a note, too.
pub(crate) fn has_note_prefix(text: &str) -> bool {
    text.get(..5)
        .is_some_and(|p| p.eq_ignore_ascii_case("note:"))
}

/// The lists "~name" can name, and a task can go into: not areas, not routines', nor ones the user
/// may only look at (`targets` of `NewTaskDraft.svelte`).
pub(crate) fn targets(view: &ViewData) -> Vec<ListName> {
    lists_where(view, |f| !f.contains_key("lookOnly"))
}

/// The lists tasks are read from (what Ask knows): the [`targets`], and those the user may only
/// look at.
pub(crate) fn readable(view: &ViewData) -> Vec<ListName> {
    lists_where(view, |_| true)
}

fn lists_where(view: &ViewData, keep: impl Fn(&Obj) -> bool) -> Vec<ListName> {
    view.lists
        .iter()
        .filter_map(|id| view.all_lists.get(id).map(|l| (id, &l.fields)))
        .filter(|(_, f)| {
            f.get("kind").and_then(serde_json::Value::as_str) != Some("area")
                && f.get("forRoutine").and_then(serde_json::Value::as_bool) != Some(true)
                && keep(f)
        })
        .map(|(id, f)| ListName {
            id: id.clone(),
            name: f
                .get("name")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .to_owned(),
        })
        .collect()
}

/// What `NewTaskDraft.svelte` works out of the title: `parseQuickAdd` and `dateSpans`, or for a
/// note (`kind` note or a "note:" prefix) only `parseNoteMarks`: its words stay, nothing marks.
#[must_use]
pub fn preview(view: &ViewData, cx: &Cx, input: &QuickAddInput) -> QuickAddPreview {
    preview_in(&targets(view), cx, input)
}

/// [`preview`] over the lists "~name" can name ([`targets`]).
pub(crate) fn preview_in(lists: &[ListName], cx: &Cx, input: &QuickAddInput) -> QuickAddPreview {
    #[expect(
        clippy::cast_precision_loss,
        reason = "ms of a date, far below 2^53; the kernel takes a JS number"
    )]
    let now = input.now as f64;
    let zone = quickadd::Zone::new(cx.tz.clone());
    if input.note || has_note_prefix(&input.text) {
        let m = parse_note_marks(&input.text, lists, &input.ignored, now, &zone);
        return QuickAddPreview {
            title: m.rest.clone(),
            text: m.rest,
            start: None,
            deadline: None,
            repeat: None,
            evening: false,
            priority: 0,
            tags: m.tags,
            list_id: m.list_id,
            matched: None,
            spans: Vec::new(),
        };
    }
    let locale = cx.reading();
    if input.picked {
        let m = parse_marks(&input.text, lists, &input.ignored, now, &zone, &locale);
        let words = m.rest.split_whitespace().collect::<Vec<_>>().join(" ");
        return QuickAddPreview {
            title: words.clone(),
            text: words,
            start: None,
            deadline: m.deadline.map(due),
            repeat: None,
            evening: false,
            priority: m.priority,
            tags: m.tags,
            list_id: m.list_id,
            matched: None,
            spans: m.deadline_span.into_iter().map(span).collect(),
        };
    }
    let q = parse_quick_add(&input.text, now, &zone, &locale, lists, &input.ignored);
    let spans = date_spans(&input.text, now, &zone, &locale, lists, &input.ignored)
        .into_iter()
        .map(span)
        .collect();
    QuickAddPreview {
        title: q.title,
        text: q.text,
        start: q.when.map(due),
        deadline: q.deadline.map(due),
        repeat: q.repeat.and_then(|r| serde_json::to_value(r).ok()),
        evening: q.evening,
        priority: q.priority,
        tags: q.tags,
        list_id: q.list_id,
        matched: q.matched,
        spans,
    }
}
