//! Port of the TS core's `repo/complete.ts`: completing and skipping a repeating task: the
//! next occurrence. Dates of the host's zone come from the shell ([`Zone`]). Tests:
//! `sync/engine.test.ts` on the shim.

use indexmap::IndexMap;
use serde_json::{Value, json};

use super::gone::{item_here, went};
use super::items::{authored_by, split_end, update_item};
use super::trash::take_back;
use super::write::{changed_by, fresh, key_id_for};
use super::{DAY_MS, Result, fail, fields_of, iso_string, parse_date, strict_ne, truthy, type_of};
use crate::keys::occurrence_record_id;
use crate::legacy_labels::old_occurrence_id;
use crate::merge::{Obj, set_entry, set_fields, time_of};
use crate::repeat::{Rule, advance, advance_past, join_repeat, split_repeat};
use crate::sync::engine::{EngineError, RecordRef, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use crate::zone::Zone;
use ensydo_types::payload::PAYLOAD_SCHEMA;

/// Where a task moves on to: its `start` (a `Due`) and the step (`date`, `repeat`).
struct On {
    start: Obj,
    date: String,
    repeat: Rule,
}

/// A JS number as JSON: integral ones as integers, as `JSON.stringify` writes them.
fn number(n: f64) -> Value {
    #[expect(
        clippy::cast_possible_truncation,
        reason = "only when integral and within ±2^53"
    )]
    if n.fract() == 0.0 && n.abs() < 9_007_199_254_740_992.0 {
        return Value::from(n as i64);
    }
    serde_json::Number::from_f64(n).map_or(Value::Null, Value::Number)
}

/// `shiftDay`: a date some days later (or earlier), as YYYY-MM-DD.
fn shift_day(date: &str, days: f64) -> Result<String> {
    let iso = iso_string(parse_date(date) + days * DAY_MS)?;
    Ok(iso.chars().take(10).collect())
}

fn repeat_error(e: &crate::repeat::RepeatError) -> EngineError {
    fail(e.to_string())
}

/// `start` and the joined rule of a task, if it has both.
fn start_and_rule(f: &Obj) -> Option<(Obj, Rule)> {
    let start = f
        .get("start")
        .and_then(Value::as_object)
        .filter(|_| truthy(f.get("start")))?;
    let rule = |k: &str| {
        f.get(k)
            .and_then(Value::as_object)
            .filter(|_| truthy(f.get(k)))
    };
    let repeat = join_repeat(rule("repeat"), rule("repeatEnd"))?;
    Some((start.clone(), repeat))
}

fn date_of(start: &Obj) -> String {
    start
        .get("date")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned()
}

/// `movesOn`: where a task completed at `now` (ms) moves on to (a repeating one with a date);
/// `None`: done for good.
fn moves_on(f: &Obj, now: f64, zone: &impl Zone) -> Result<Option<On>> {
    let Some((start, repeat)) = start_and_rule(f) else {
        return Ok(None);
    };
    let time = start.get("time").and_then(Value::as_str);
    let step =
        advance_past(&date_of(&start), time, &repeat, now, zone).map_err(|e| repeat_error(&e))?;
    Ok(step.map(|(date, repeat)| On {
        start,
        date,
        repeat,
    }))
}

/// `skipStep`
fn skip_step(f: &Obj, now: f64, zone: &impl Zone) -> Result<Option<On>> {
    let Some((start, repeat)) = start_and_rule(f) else {
        return Ok(None);
    };
    let step =
        advance(&date_of(&start), &repeat, &zone.local_date(now)).map_err(|e| repeat_error(&e))?;
    Ok(step.map(|(date, repeat)| On {
        start,
        date,
        repeat,
    }))
}

/// `doneChanges`: a task closed for good at `now`: done, or Won't do.
fn done_changes(now: f64, cancelled: bool) -> Result<Obj> {
    let mut c = Obj::new();
    c.insert("completedAt".into(), json!(iso_string(now)?));
    if cancelled {
        c.insert("cancelled".into(), json!(true));
    }
    Ok(c)
}

/// `nextChanges`: what takes a task to its next occurrence: the start date (and the deadline,
/// keeping its distance) and the rule moved on, its checklist unchecked (stamped by `next`).
fn next_changes(f: &Obj, on: &On, next: &mut dyn FnMut(&str) -> String) -> Result<Obj> {
    let deadline = f
        .get("deadline")
        .and_then(Value::as_object)
        .filter(|_| truthy(f.get("deadline")));
    // Math.round: halves round up.
    let days = ((parse_date(&on.date) - parse_date(&date_of(&on.start))) / DAY_MS + 0.5).floor();
    // The rule itself only when its day of month comes or goes, so most moves leave it alone.
    let (rule, end) = split_repeat(Some(&on.repeat));
    let mut start = on.start.clone();
    start.insert("date".into(), json!(on.date));
    let mut c = Obj::new();
    c.insert("start".into(), Value::Object(start));
    if let Some(deadline) = deadline {
        let mut d = deadline.clone();
        let date = d
            .get("date")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned();
        d.insert("date".into(), json!(shift_day(&date, days)?));
        c.insert("deadline".into(), Value::Object(d));
    }
    if on.repeat.contains_key("left") {
        c.insert("repeatEnd".into(), end.map_or(Value::Null, Value::Object));
    }
    c.insert("snoozedUntil".into(), Value::Null);
    // Moved on once more: a stale device's move from an earlier occurrence loses to this one.
    let occurrence = f.get("occurrence").and_then(Value::as_f64).unwrap_or(0.0);
    c.insert("occurrence".into(), number(occurrence + 1.0));
    let mut c = split_end(&c);
    if let Some(rule) = rule {
        let old_day = f
            .get("repeat")
            .and_then(Value::as_object)
            .and_then(|r| r.get("day"));
        if strict_ne(rule.get("day"), old_day) {
            c.insert("repeat".into(), Value::Object(rule));
        }
    }
    // The next occurrence starts with its checklist unchecked.
    let checklist = f
        .get("checklist")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let checked: Vec<(String, Obj)> = checklist
        .iter()
        .filter_map(|(id, l)| {
            let l = l.as_object()?;
            truthy(fields_of(l).get("done")).then(|| (id.clone(), l.clone()))
        })
        .collect();
    if !checked.is_empty() {
        let mut lines = checklist;
        for (id, l) in checked {
            let set = set_entry(&l, &[("done".to_owned(), Some(Value::Null))], next)?;
            lines.insert(id, Value::Object(set));
        }
        c.insert("checklist".into(), Value::Object(lines));
    }
    Ok(c)
}

/// `toNext`: the task at its next occurrence.
fn to_next(me: &str, cur: &Obj, on: &On, next: &mut dyn FnMut(&str) -> String) -> Result<Obj> {
    let changes = next_changes(fields_of(cur), on, next)?;
    changed_by(me, cur, &changes, next)
}

/// What a completed copy has as the task had it, so with the time it was written there.
/// (Not `createdBy`: its time says when the copy was made, `take_back_copy`.)
const FROM_THE_TASK: [&str; 10] = [
    "title",
    "body",
    "order",
    "deadline",
    "priority",
    "tags",
    "section",
    "assignee",
    "assignedBy",
    "checklistMode",
];

/// `completeItem`: marks a task done at `now` (ms). A repeating task with a due date moves to its
/// next occurrence instead, and a completed copy stays behind as the record of this one; returns
/// that copy's ID, else `None`. `cancelled`: closed as "Won't do".
///
/// # Errors
/// `No item …`; the engine's; a date that isn't one.
pub async fn complete_item<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    now: f64,
    cancelled: bool,
    zone: &impl Zone,
) -> Result<Option<String>> {
    let (_, copy) = complete_from(engine, id, now, cancelled, zone).await?;
    Ok(copy)
}

/// [`complete_item`], with the task's fields it completed it from.
pub(super) async fn complete_from<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    now: f64,
    cancelled: bool,
    zone: &impl Zone,
) -> Result<(Obj, Option<String>)> {
    let first = item_here(engine, id).await?;
    let f = first
        .payload
        .as_ref()
        .map(fields_of)
        .cloned()
        .unwrap_or_default();
    let Some(on) = moves_on(&f, now, zone)? else {
        update_item(engine, &first.id, done_changes(now, cancelled)?).await?;
        return Ok((f, None));
    };
    let mut record = first.clone();
    let mut looks = 0;
    loop {
        let done = move_on(engine, &record, &on, now, cancelled).await;
        if !went(&done, &mut looks) {
            return done.map(|copy| (f, Some(copy)));
        }
        // It went just before the write. Where it is now it may be moved on already (ticked on the
        // other device, then moved): not once more, the occurrence that was ticked is done.
        record = item_here(engine, id).await?;
        if moved_on(&first, &record) {
            let copy = done_there(engine, &[&first.id, &record.id], &first, &on).await?;
            return Ok((f, copy));
        }
    }
}

/// Whether the repeating task `first` was moved on, as it is `now`. (Moved on and put back: not.)
fn moved_on(first: &LocalRecord, now: &LocalRecord) -> bool {
    let of = |r: &LocalRecord| {
        let f = r.payload.as_ref().map(fields_of);
        let times = f.and_then(|f| f.get("occurrence")).and_then(Value::as_f64);
        let start = f.and_then(|f| f.get("start")).and_then(Value::as_object);
        (times.unwrap_or(0.0), start.map(date_of))
    };
    let ((before, was), (after, is)) = (of(first), of(now));
    after > before && is != was
}

/// The completed copy of the occurrence `on` of the task `first`, made under one of `ids`, if this
/// device has it.
async fn done_there<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    ids: &[&str],
    first: &LocalRecord,
    on: &On,
) -> Result<Option<String>> {
    let due = first
        .payload
        .as_ref()
        .map(|p| time_of(p, "start"))
        .unwrap_or_default();
    for id in ids {
        let copy = occurrence_record_id(id, &date_of(&on.start), &due)?;
        if engine.storage.get(&copy).await?.is_some() {
            return Ok(Some(copy));
        }
    }
    Ok(None)
}

/// [`complete_item`] for a repeating task (`record`) that moves `on`. Returns the completed copy's ID. Fails with [`EngineError::Went`] when it went before the write.
async fn move_on<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    record: &LocalRecord,
    on: &On,
    now: f64,
    cancelled: bool,
) -> Result<String> {
    let id = record.id.as_str();
    let p = record.payload.clone().unwrap_or_default();
    let f = fields_of(&p).clone();
    let completed_at = iso_string(now)?;
    // The copy's ID is the occurrence's, so completions on two devices make one record. What it
    // takes from the task keeps the time it was written: else a copy with the title as it was, but
    // completed later, would win over one renamed before (AfgZ1ESQ). Its notes besides start from
    // what the task had synced (below), so that a line added to one copy stays (S1AkmHuz).
    let due = time_of(&p, "start");
    let date = date_of(&on.start);
    // (Or the one from todo's label, where this device has it already.)
    let old = old_occurrence_id(id, &date, &due)?;
    let copy = if engine.storage.get(&old).await?.is_some() {
        old
    } else {
        occurrence_record_id(id, &date, &due)?
    };
    let key_id = key_id_for(engine, &record.space_id).await?;
    let mut values = Obj::new();
    let mut put = |k: &str, v: Option<Value>| {
        if let Some(v) = v {
            values.insert(k.to_owned(), v);
        }
    };
    let field = |k: &str| f.get(k).cloned();
    put("kind", field("kind"));
    put("title", field("title"));
    put("body", field("body"));
    put("order", field("order"));
    put("completedAt", Some(json!(completed_at)));
    if cancelled {
        put("cancelled", Some(json!(true)));
    }
    put("start", Some(Value::Object(on.start.clone())));
    put("deadline", field("deadline"));
    put("priority", field("priority"));
    put("tags", field("tags"));
    put("section", field("section"));
    put("assignee", field("assignee"));
    // The record of this occurrence: made and assigned as the task was, completed by this user.
    put("createdBy", Some(field("createdBy").unwrap_or(Value::Null)));
    put(
        "assignedBy",
        Some(field("assignedBy").unwrap_or(Value::Null)),
    );
    put("checklistMode", field("checklistMode"));
    put("checklist", field("checklist"));
    let me = engine.personal_space().to_owned();
    let values = authored_by(&me, &values);
    let written: Vec<(&str, String)> = FROM_THE_TASK
        .iter()
        .map(|&k| (k, time_of(&p, k)))
        .filter(|(_, time)| !time.is_empty())
        .collect();
    let from: IndexMap<String, Obj> = (record.synced.iter())
        .map(|synced| (copy.clone(), synced.clone()))
        .collect();
    let next = engine.edit_clock();
    let space_id = record.space_id.clone();
    let refs = [
        RecordRef {
            space_id: space_id.clone(),
            id: copy.clone(),
            key_id: key_id.clone(),
        },
        RecordRef {
            space_id,
            id: id.to_owned(),
            key_id,
        },
    ];
    engine
        .write_copies(
            &refs,
            |cur, r| {
                let mut next = |p: &str| next(p);
                if r.id == copy {
                    // Already there: another device's completion of this occurrence.
                    if let Some(cur) = cur {
                        return Ok(cur.clone());
                    }
                    let mut out = Obj::new();
                    out.insert("type".into(), json!("item"));
                    out.insert("schema".into(), json!(PAYLOAD_SCHEMA));
                    let t = next("");
                    out.extend(fresh(&values, &t, "item"));
                    // Said too when it was emptied: else the other copy's old notes come back.
                    if let (Some(body), Some(Value::Object(fields))) =
                        (values.get("body"), out.get_mut("fields"))
                    {
                        fields.insert("body".into(), body.clone());
                    }
                    // And who made it, unknown too: its time says when the copy was made (`take_back`).
                    if let Some(Value::Object(fields)) = out.get_mut("fields") {
                        fields.entry("createdBy").or_insert(Value::Null);
                    }
                    let mut ts = Obj::new();
                    for (k, time) in &written {
                        if *time != t && fields_of(&out).contains_key(*k) {
                            ts.insert((*k).to_owned(), json!(time));
                        }
                    }
                    if !ts.is_empty() {
                        out.insert("ts".into(), Value::Object(ts));
                    }
                    return Ok(out);
                }
                let cur = cur
                    .filter(|c| type_of(c) == "item")
                    .ok_or_else(|| EngineError::Went(format!("No item {id}")))?;
                to_next(&me, cur, on, &mut next)
            },
            &from,
        )
        .await?;
    Ok(copy)
}

/// `completeChanges`: what completing a task at `now` changes on the task itself, for its
/// fields as they are; `copy`: a completed copy of this occurrence is made too.
///
/// # Errors
/// A date that isn't one.
pub fn complete_changes(
    fields: &Obj,
    now: f64,
    cancelled: bool,
    zone: &impl Zone,
) -> Result<(Obj, bool)> {
    Ok(match moves_on(fields, now, zone)? {
        Some(on) => (next_changes(fields, &on, &mut str::to_owned)?, true),
        None => (done_changes(now, cancelled)?, false),
    })
}

/// `skipChanges`: what skipping this occurrence at `now` changes; `None`: nothing, there's no
/// next one.
///
/// # Errors
/// A date that isn't one.
pub fn skip_changes(fields: &Obj, now: f64, zone: &impl Zone) -> Result<Option<Obj>> {
    match skip_step(fields, now, zone)? {
        Some(on) => Ok(Some(next_changes(fields, &on, &mut str::to_owned)?)),
        None => Ok(None),
    }
}

/// `undoComplete`: undo of completeItem's move to the next occurrence: puts back what the move
/// changed as `before` (the task's fields read before it was completed) had them, and drops the
/// completed `copy` ([`take_back_copy`]).
///
/// # Errors
/// `No item …`; the engine's.
pub async fn undo_complete<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    before: &Obj,
    copy: &str,
) -> Result<()> {
    let mut looks = 0;
    loop {
        let done = undo_complete_once(engine, id, before, copy).await;
        if !went(&done, &mut looks) {
            return done;
        }
    }
}

/// [`undo_complete`], failing with [`EngineError::Went`] when the task went before the write.
async fn undo_complete_once<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    before: &Obj,
    copy: &str,
) -> Result<()> {
    let record = item_here(engine, id).await?;
    let id = record.id.as_str();
    let next = engine.edit_clock();
    // As the task's own values are written: whose tick or undo is the last decides both.
    let undone = next("");
    let me = engine.personal_space().to_owned();
    let r = RecordRef {
        key_id: key_id_for(engine, &record.space_id).await?,
        space_id: record.space_id.clone(),
        id: id.to_owned(),
    };
    engine
        .write(&r, |cur| {
            let mut next = |p: &str| next(p);
            let cur = cur
                .filter(|c| type_of(c) == "item")
                .ok_or_else(|| EngineError::Went(format!("No item {id}")))?;
            let mut asked = Obj::new();
            for k in ["start", "deadline", "repeat", "repeatEnd", "snoozedUntil"] {
                asked.insert(k.into(), before.get(k).cloned().unwrap_or(Value::Null));
            }
            let back = changed_by(&me, cur, &asked, &mut next)?;
            // The lines that were checked, checked again (unless deleted or checked since).
            let checklist = fields_of(&back)
                .get("checklist")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let line_done = |l: &Value| {
                l.as_object()
                    .and_then(|l| fields_of(l).get("done").cloned())
            };
            let ticked: Vec<(String, Value)> = before
                .get("checklist")
                .and_then(Value::as_object)
                .into_iter()
                .flatten()
                .filter_map(|(line_id, l)| {
                    let done = line_done(l).filter(|d| truthy(Some(d)))?;
                    let now = checklist.get(line_id).filter(|n| truthy(Some(n)))?;
                    (!truthy(line_done(now).as_ref())).then(|| (line_id.clone(), done))
                })
                .collect();
            if ticked.is_empty() {
                return Ok(back);
            }
            let mut lines = checklist.clone();
            for (line_id, done) in ticked {
                let Some(Value::Object(line)) = checklist.get(&line_id) else {
                    continue;
                };
                let set = set_entry(line, &[("done".to_owned(), Some(done))], &mut next)?;
                lines.insert(line_id, Value::Object(set));
            }
            Ok(set_fields(
                &back,
                &[("checklist".to_owned(), Some(Value::Object(lines)))],
                &mut next,
            )?)
        })
        .await?;
    take_back(engine, &[copy.to_owned()], Some(&undone)).await
}

/// `skipItem`: skips this occurrence of a repeating task: the due date moves to the next one
/// with no completed copy. False (nothing changed) when there is no next occurrence.
///
/// # Errors
/// `No item …`; the engine's.
pub async fn skip_item<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    now: f64,
    zone: &impl Zone,
) -> Result<bool> {
    let first = item_here(engine, id).await?;
    let f = first
        .payload
        .as_ref()
        .map(fields_of)
        .cloned()
        .unwrap_or_default();
    let Some(on) = skip_step(&f, now, zone)? else {
        return Ok(false);
    };
    let next = engine.edit_clock();
    let me = engine.personal_space().to_owned();
    let mut record = first.clone();
    let mut looks = 0;
    loop {
        let r = RecordRef {
            key_id: key_id_for(engine, &record.space_id).await?,
            space_id: record.space_id.clone(),
            id: record.id.clone(),
        };
        let done = engine
            .write(&r, |cur| {
                let mut next = |p: &str| next(p);
                let cur = cur
                    .filter(|c| type_of(c) == "item")
                    .ok_or_else(|| EngineError::Went(format!("No item {id}")))?;
                to_next(&me, cur, &on, &mut next)
            })
            .await;
        if !went(&done, &mut looks) {
            return done.map(|_| true);
        }
        // As in `complete_item`: moved on already where it is now, not once more.
        record = item_here(engine, id).await?;
        if moved_on(&first, &record) {
            return Ok(true);
        }
    }
}
