//! Checklist lines written while the checklist became text: into the notes, where the others went.

use serde_json::{Map, Value, json};

use crate::diff3::checkbox;
use crate::merge::{MergeError, Obj, set_entry, set_fields};
use crate::view::checklist_items;

/// A checklist's line that goes into the notes of a task whose checklist was turned into text.
pub(crate) struct Noted {
    /// What it said there; `None`: it isn't there yet.
    pub was: Option<String>,
    pub text: String,
    pub done: bool,
}

/// A line's text as its box in the notes has it: no line breaks, which would end the box.
pub(crate) fn boxed(text: &str) -> String {
    let text = text.replace(['\r', '\n', '\u{2028}', '\u{2029}'], " ");
    text.trim().to_owned()
}

/// The notes with `line`: in its box, of several saying the same rather one ticked as it is, else
/// after everything. A line that wasn't there never takes another's box: the same words can be
/// somebody else's line.
pub(crate) fn in_notes(notes: &str, line: &Noted) -> String {
    let mut lines: Vec<String> = notes.split('\n').map(str::to_owned).collect();
    let was = line.was.as_deref().filter(|was| !was.is_empty());
    let says = |l: &str, done: Option<bool>| {
        checkbox(l).is_some_and(|(d, t)| was == Some(t.trim()) && done.is_none_or(|done| done == d))
    };
    let at = lines.iter().position(|l| says(l, Some(line.done)));
    let at = at.or_else(|| lines.iter().position(|l| says(l, None)));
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

/// After merging two versions of a task, `a` and `b`: a line one of them has, that the other hadn't
/// heard of when its checklist was turned into text, goes into the notes as a box and is deleted
/// like the others; else nobody sees it until the checklist is turned on again (kzi5E7I1). Only the
/// device that receives the other's version merges, and what it sends has the line deleted, so it's
/// there once. A line the text's version has as well stays as it is: several devices have that one,
/// and each would write it. So does one of a task that was no checklist on either.
/// `now`: an ISO time and the clock, asked only when there is such a line.
///
/// # Errors
/// A malformed payload.
pub(crate) fn late_lines<N: FnMut(&str) -> String>(
    merged: Obj,
    a: &Obj,
    b: &Obj,
    now: impl FnOnce() -> (String, N),
) -> Result<Obj, MergeError> {
    let (Some(m), Some(a), Some(b)) = (values(&merged), values(a), values(b)) else {
        return Ok(merged);
    };
    if is_checklist(m) {
        return Ok(merged);
    }
    let Some(entries) = m.get("checklist").and_then(Value::as_object) else {
        return Ok(merged);
    };
    // One was text without the line, the other still a checklist with it.
    let has = |p: &Obj, id: &str| {
        p.get("checklist")
            .and_then(Value::as_object)
            .is_some_and(|lines| lines.contains_key(id))
    };
    let (text_side, list_side) = match (is_checklist(a), is_checklist(b)) {
        (false, true) => (a, b),
        (true, false) => (b, a),
        _ => return Ok(merged),
    };
    let mut body = m
        .get("body")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned();
    let mut late: Vec<String> = Vec::new();
    for line in checklist_items(Some(entries)) {
        let Some(id) = line.get("id").and_then(Value::as_str) else {
            continue;
        };
        let text = boxed(line.get("text").and_then(Value::as_str).unwrap_or(""));
        if text.is_empty() || has(text_side, id) || !has(list_side, id) {
            continue;
        }
        let done = line.get("done").is_some_and(|d| !d.is_null());
        body = in_notes(
            &body,
            &Noted {
                was: None,
                text,
                done,
            },
        );
        late.push(id.to_owned());
    }
    if late.is_empty() {
        return Ok(merged);
    }
    let (at, mut next) = now();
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
    set_fields(&merged, &changes, &mut next)
}
