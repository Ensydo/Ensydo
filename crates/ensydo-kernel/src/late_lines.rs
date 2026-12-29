//! Checklist lines written while the checklist became text: into the notes, where the others went.

use indexmap::IndexMap;
use serde_json::{Map, Value, json};

use crate::diff3::checkbox;
use crate::merge::{MergeError, Obj, set_entry, set_fields};
use crate::repo::{iso_string, truthy};
use crate::sync::engine::{EngineError, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use crate::view::checklist_items;

/// A checklist's line that goes into the notes of a task whose checklist was turned into text.
pub(crate) struct Noted {
    /// What it said there; `None`: it isn't there yet.
    pub was: Option<String>,
    /// No other line of the checklist says that, deleted ones included.
    pub alone: bool,
    pub text: String,
    pub done: bool,
}

/// A line's text as its box in the notes has it: no line breaks, which would end the box.
pub(crate) fn boxed(text: &str) -> String {
    let text = text.replace(['\r', '\n', '\u{2028}', '\u{2029}'], " ");
    text.trim().to_owned()
}

/// The notes with `line`: in its box, else after everything. One ticked otherwise is its box only
/// when nothing else, box or line, has the same words: they can be somebody else's, and a line
/// that's there twice is better than theirs gone. A line that wasn't there never takes a box.
pub(crate) fn in_notes(notes: &str, line: &Noted) -> String {
    let mut lines: Vec<String> = notes.split('\n').map(str::to_owned).collect();
    let was = line.was.as_deref().filter(|was| !was.is_empty());
    let says = |l: &str, done: Option<bool>| {
        checkbox(l).is_some_and(|(d, t)| was == Some(t.trim()) && done.is_none_or(|done| done == d))
    };
    let at = lines.iter().position(|l| says(l, Some(line.done)));
    let at = at.or_else(|| {
        let mut any = (0..).zip(&lines).filter(|(_, l)| says(l, None));
        let only = any.next().filter(|_| line.alone && any.next().is_none());
        only.map(|(at, _)| at)
    });
    if let Some(old) = at.and_then(|at| lines.get_mut(at)) {
        let kept = old.len() - checkbox(old).map_or(0, |(_, t)| t.len());
        old.truncate(kept);
        old.push_str(&line.text);
        return lines.join("\n");
    }
    let notes = notes.trim_end();
    let apart = match notes.rsplit('\n').next() {
        None | Some("") => "",
        Some(last) if checkbox(last).is_some() => "\n",
        Some(_) => "\n\n",
    };
    let tick = if line.done { 'x' } else { ' ' };
    format!("{notes}{apart}- [{tick}] {}", line.text)
}

fn values(p: &Obj) -> Option<&Map<String, Value>> {
    (p.get("type").and_then(Value::as_str) == Some("item"))
        .then(|| p.get("fields")?.as_object())
        .flatten()
}

fn is_checklist(fields: &Obj) -> bool {
    fields.get("checklistMode").and_then(Value::as_bool) == Some(true)
}

/// What a version of a task has of a checklist's line.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Has {
    /// Nothing, or a line with nothing in it
    NoText,
    Deleted,
    Live,
}

fn line_of<'f>(fields: &'f Obj, id: &str) -> Option<&'f Value> {
    fields.get("checklist")?.get(id)?.get("fields")
}

fn words(line: Option<&Value>) -> String {
    boxed(line.and_then(|l| l.get("text")?.as_str()).unwrap_or(""))
}

fn has(fields: &Obj, id: &str) -> Has {
    let line = line_of(fields, id);
    if words(line).is_empty() {
        Has::NoText
    } else if truthy(line.and_then(|l| l.get("deletedAt"))) {
        Has::Deleted
    } else {
        Has::Live
    }
}

/// What the box says of a deleted line `id` of the task's `side`, whose checklist became text;
/// `None`: the notes have no box that can be its own. A line somebody deleted before that has none,
/// but the same words can be in another's.
pub(crate) fn box_of(side: &Obj, id: &str) -> Option<String> {
    let was = words(line_of(side, id));
    let same = |other: &str| has(side, other) == Has::Deleted && words(line_of(side, other)) == was;
    let deleted = side.get("checklist")?.as_object()?.keys();
    (boxes_of(side, &was) >= deleted.filter(|other| same(other)).count()).then_some(was)
}

/// How many boxes in the notes of the task's `side` say `words`.
fn boxes_of(side: &Obj, words: &str) -> usize {
    let notes = side.get("body").and_then(Value::as_str).unwrap_or("");
    let boxes = notes.split('\n').filter_map(checkbox);
    boxes.filter(|(_, text)| text.trim() == words).count()
}

/// Whether no other line of the task's `side` has the words of its line `id`, deleted ones included.
pub(crate) fn alone(side: &Obj, id: &str) -> bool {
    let was = words(line_of(side, id));
    let lines = side.get("checklist").and_then(Value::as_object);
    lines.is_none_or(|lines| {
        lines
            .keys()
            .all(|other| other == id || words(line_of(side, other)) != was)
    })
}

/// After merging two versions of a task, `a` and `b`, one of which had its checklist turned into
/// text: a line of the other's that didn't go into the notes then goes there now, as a box, and is
/// deleted like the others; else nobody sees it until the checklist is turned on again
/// (kzi5E7I1). That's one the text's version didn't have, had with nothing in it yet (Enter makes
/// the line, its words come later), or had deleted, when the other brought it back since: by hand,
/// or with all of them, by turning the text into a checklist again.
///
/// Only the device that receives the other's version merges, and what it sends has the line, with
/// its words, deleted: it's there once. A line the text's version has with the same words stays as
/// it is: several devices have that one, and each would write it. One whose words the other changed
/// since goes there as well, next to its old box: that box may be somebody else's by now, who typed
/// the same words. Nothing changes in a
/// task that was no checklist on either. `now`: an ISO time and the clock, asked only when there is such a line.
///
/// # Errors
/// A malformed payload; what `now` fails with.
pub fn late_lines<N: FnMut(&str) -> String, E: From<MergeError>>(
    merged: Obj,
    a: &Obj,
    b: &Obj,
    now: impl FnOnce() -> Result<(String, N), E>,
) -> Result<Obj, E> {
    let (Some(m), Some(a), Some(b)) = (values(&merged), values(a), values(b)) else {
        return Ok(merged);
    };
    let (text_side, list_side) = match (is_checklist(a), is_checklist(b)) {
        (false, true) => (a, b),
        (true, false) => (b, a),
        _ => return Ok(merged),
    };
    if is_checklist(m) {
        return Ok(merged);
    }
    let Some(entries) = m.get("checklist").and_then(Value::as_object) else {
        return Ok(merged);
    };
    // In their order, the deleted ones too: turning it into text deleted an empty line as well.
    let shown: Map<String, Value> = entries
        .iter()
        .map(|(id, entry)| {
            let mut entry = entry.clone();
            if let Some(Value::Object(fields)) = entry.get_mut("fields") {
                fields.shift_remove("deletedAt");
            }
            (id.clone(), entry)
        })
        .collect();
    let mut body = m
        .get("body")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned();
    let mut late: Vec<String> = Vec::new();
    // By what they say, the boxes the text's version has and the merged notes don't.
    let mut gone: IndexMap<String, usize> = IndexMap::new();
    for line in checklist_items(Some(&shown)) {
        let Some(id) = line.get("id").and_then(Value::as_str) else {
            continue;
        };
        let text = words(Some(&line));
        if text.is_empty() || has(list_side, id) != Has::Live {
            continue;
        }
        let is_late = match has(text_side, id) {
            Has::NoText => true,
            // Brought back, or with other words, which the merge took: they're the newer ones.
            // Or its box was in the notes until the other took it out, turning the text into a
            // checklist again.
            Has::Deleted => {
                has(m, id) == Has::Live
                    || (text == words(line_of(list_side, id))
                        && text != words(line_of(text_side, id)))
                    || {
                        let left = gone.entry(text.clone()).or_insert_with(|| {
                            boxes_of(text_side, &text).saturating_sub(boxes_of(m, &text))
                        });
                        let is_gone = *left > 0;
                        *left = left.saturating_sub(1);
                        is_gone
                    }
            }
            Has::Live => false,
        };
        if !is_late {
            continue;
        }
        let done = truthy(line.get("done"));
        body = in_notes(
            &body,
            &Noted {
                was: None,
                alone: false,
                text,
                done,
            },
        );
        late.push(id.to_owned());
    }
    if late.is_empty() {
        return Ok(merged);
    }
    let (at, mut next) = now()?;
    let mut entries = entries.clone();
    for id in late {
        if let Some(Value::Object(entry)) = entries.get_mut(&id) {
            *entry = set_entry(
                entry,
                &[("deletedAt".to_owned(), Some(json!(at)))],
                &mut next,
            )?;
        }
    }
    let changes = [
        ("checklist".to_owned(), Some(Value::Object(entries))),
        ("body".to_owned(), Some(json!(body))),
    ];
    Ok(set_fields(&merged, &changes, &mut next)?)
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// [`late_lines`], as an edit made here now.
    pub(crate) fn late_lines(&self, merged: Obj, a: &Obj, b: &Obj) -> Result<Obj, EngineError> {
        late_lines(merged, a, b, || {
            #[expect(
                clippy::cast_precision_loss,
                reason = "ms since 1970 fit an f64 exactly"
            )]
            let at = iso_string(self.wall() as f64)?;
            Ok((at, self.edit_clock()))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A task's payload: its notes, whether it's a checklist, and its lines, each with its text,
    /// when it was ticked and whether it's deleted.
    fn task(body: &str, on: Option<bool>, lines: &[(&str, &str, Value, bool)]) -> Obj {
        let t = "00000000100aadev1";
        let checklist: Map<String, Value> = lines
            .iter()
            .map(|(id, text, done, deleted)| {
                let deleted = deleted.then_some("2026-12-29T10:00:00.000Z");
                let fields =
                    json!({ "text": text, "order": id, "done": done, "deletedAt": deleted });
                ((*id).to_owned(), json!({ "t": t, "fields": fields }))
            })
            .collect();
        let mut fields = json!({ "title": "Shop", "body": body, "checklist": checklist });
        if let Some(on) = on {
            fields["checklistMode"] = json!(on);
        }
        let p = json!({ "type": "item", "schema": 1, "t": t, "fields": fields });
        p.as_object().cloned().unwrap()
    }

    /// The notes after it and the lines still there; `None`: nothing changed, and no time was asked.
    fn after(merged: &Obj, a: &Obj, b: &Obj) -> Option<(String, Vec<String>)> {
        let mut asked = false;
        let next = late_lines::<_, MergeError>(merged.clone(), a, b, || {
            asked = true;
            let clock = |_: &str| "00000000200aadev1".to_owned();
            Ok(("2026-12-29T11:00:00.000Z".to_owned(), clock))
        })
        .unwrap();
        assert_eq!(asked, &next != merged);
        asked.then(|| {
            let f = values(&next).unwrap();
            let left = checklist_items(f.get("checklist").and_then(Value::as_object));
            let id = |l: &Value| l.get("id").and_then(Value::as_str).unwrap().to_owned();
            (
                f["body"].as_str().unwrap().to_owned(),
                left.iter().map(id).collect(),
            )
        })
    }

    #[test]
    fn a_line_the_texts_version_did_not_have_goes_into_the_notes_whichever_side_it_came_from() {
        let no = Value::Null;
        let text = task(
            "- [ ] milk",
            Some(false),
            &[("1", "milk", no.clone(), true)],
        );
        let done = json!("2026-12-29T09:00:00.000Z");
        let list = task(
            "",
            Some(true),
            &[
                ("1", "milk", no.clone(), false),
                ("3", "two\nlines", no.clone(), false),
                ("2", "eggs", done.clone(), false),
            ],
        );
        let merged = task(
            "- [ ] milk",
            Some(false),
            &[
                ("1", "milk", no.clone(), true),
                ("3", "two\nlines", no, false),
                ("2", "eggs", done, false),
            ],
        );
        let notes = "- [ ] milk\n- [ ] two lines\n- [x] eggs";
        for (a, b) in [(&text, &list), (&list, &text)] {
            assert_eq!(after(&merged, a, b), Some((notes.to_owned(), vec![])));
        }
    }

    #[test]
    fn words_typed_into_an_empty_line_and_a_line_brought_back_are_late_too() {
        let no = Value::Null;
        for (text, deleted) in [("", false), ("", true), ("milk", true)] {
            let here = task("", Some(false), &[("1", text, no.clone(), deleted)]);
            let there = task("", Some(true), &[("1", "milk", no.clone(), false)]);
            let merged = task("", Some(false), &[("1", "milk", no.clone(), false)]);
            let notes = Some(("- [ ] milk".to_owned(), vec![]));
            assert_eq!(after(&merged, &here, &there), notes, "{text:?} {deleted}");
        }
    }

    #[test]
    fn words_changed_in_a_line_that_became_text_go_next_to_its_box() {
        let no = Value::Null;
        let there = |text| task("", Some(true), &[("1", text, no.clone(), false)]);
        let here = |body, more: &[(&str, &str, Value, bool)]| {
            let mut lines = vec![("1", "milk", no.clone(), true)];
            lines.extend_from_slice(more);
            task(body, Some(false), &lines)
        };
        let merged = |body, more: &[(&str, &str, Value, bool)]| {
            let mut lines = vec![("1", "milk 2 l", no.clone(), true)];
            lines.extend_from_slice(more);
            task(body, Some(false), &lines)
        };
        let to = |notes: &str| Some((notes.to_owned(), Vec::new()));
        let body = "Shop\n\n- [ ] milk\n- [ ] eggs";
        assert_eq!(
            after(&merged(body, &[]), &here(body, &[]), &there("milk 2 l")),
            to("Shop\n\n- [ ] milk\n- [ ] eggs\n- [ ] milk 2 l")
        );
        // Taken out of the notes since: they're not lost.
        assert_eq!(
            after(&merged("", &[]), &here("", &[]), &there("milk 2 l")),
            to("- [ ] milk 2 l")
        );
        // The one that made it text had the newer words: they're in the notes already.
        assert_eq!(
            after(&here(body, &[]), &here(body, &[]), &there("mil")),
            None
        );
    }

    #[test]
    fn nothing_changes_for_a_line_both_have_an_empty_one_or_where_no_checklist_became_text() {
        let no = Value::Null;
        let live = |on| task("", on, &[("1", "milk", no.clone(), false)]);
        let none = |on| task("", on, &[]);
        let (on, off) = (Some(true), Some(false));
        assert_eq!(after(&live(off), &live(off), &live(on)), None);
        assert_eq!(after(&live(off), &none(off), &live(off)), None);
        assert_eq!(after(&live(None), &none(None), &live(None)), None);
        assert_eq!(after(&live(on), &none(off), &live(on)), None);
        let empty = |on| task("", on, &[("1", " ", no.clone(), false)]);
        assert_eq!(after(&empty(off), &none(off), &empty(on)), None);
        // Deleted since by the one that made it text: it stays deleted.
        let gone = task("", off, &[("1", "milk", no.clone(), true)]);
        assert_eq!(after(&gone, &gone, &live(on)), None);
    }
}
