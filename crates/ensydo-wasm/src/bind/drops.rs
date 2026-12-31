//! `drops.ts`, on `ensydo-kernel`'s `drops`: what letting go of dragged tasks changes, from the
//! tasks as the view has them.

use ensydo_kernel::drops::{self as kernel, Adopt, Dropped, Group, Part, Row};
use ensydo_kernel::merge::Obj;
use js_sys::Array;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::routines::picked;
use crate::convert::{fields_out, get, items, object, plain, string_of};

/// The fields of a task the group and date rules read.
const TASK: &[&str] = &["kind", "start", "deadline", "tags", "priority"];

fn text(o: &JsValue, key: &str) -> Result<Option<String>, JsValue> {
    Ok(get(o, key)?.as_string())
}

fn is(o: &JsValue, key: &str) -> Result<bool, JsValue> {
    Ok(get(o, key)?.is_truthy())
}

/// What a rule changes, and the day it says (absent: none).
fn planned(changes: &Obj, day: Option<Option<String>>) -> Result<JsValue, JsValue> {
    let changes = ("changes", fields_out(changes)?);
    match day {
        Some(day) => object(&[changes, ("day", day.map_or(JsValue::NULL, JsValue::from))]),
        None => object(&[changes]),
    }
}

/// `drops.ts` `dropTasks`
#[wasm_bindgen(js_name = "drops__dropTasks")]
pub fn drop_tasks(drop: &JsValue) -> Result<Array, JsValue> {
    let tasks = items(&get(drop, "tasks")?)?
        .iter()
        .map(|t| {
            Ok((
                string_of(&get(t, "id")?)?,
                picked(t, &["section", "pinnedAt", "completedAt"])?,
            ))
        })
        .collect::<Result<Vec<_>, JsValue>>()?;
    let rows = items(&get(drop, "rows")?)?
        .iter()
        .map(|r| {
            Ok(Row {
                id: string_of(&get(r, "id")?)?,
                order: text(r, "order")?.unwrap_or_default(),
                pinned_at: text(r, "pinnedAt")?,
            })
        })
        .collect::<Result<Vec<_>, JsValue>>()?;
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "an index"
    )]
    let to = get(drop, "to")?.as_f64().unwrap_or(0.0) as usize;
    kernel::drop_tasks(&Dropped {
        tasks: &tasks,
        rows: &rows,
        to,
        part: if is(drop, "pinned")? {
            Part::Pinned
        } else {
            Part::Section(text(drop, "section")?)
        },
        manual: is(drop, "manual")?,
        out: is(drop, "out")?,
        now: get(drop, "now")?.as_f64().unwrap_or(f64::NAN),
    })
    .map_err(plain)?
    .iter()
    .map(|(id, changes)| {
        object(&[
            ("id", id.as_str().into()),
            ("changes", fields_out(changes)?),
        ])
    })
    .collect()
}

/// `drops.ts` `dayChanges`
#[expect(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen takes an optional string owned"
)]
#[wasm_bindgen(js_name = "drops__dayChanges")]
pub fn day_changes(task: &JsValue, date: Option<String>) -> Result<JsValue, JsValue> {
    let task = picked(task, &["start", "deadline"])?;
    fields_out(&kernel::day_changes(&task, date.as_deref()))
}

/// `drops.ts` `groupFields`
#[wasm_bindgen(js_name = "drops__groupFields")]
pub fn group_fields(
    task: &JsValue,
    into: &JsValue,
    from: &JsValue,
    today: &str,
) -> Result<JsValue, JsValue> {
    let into_group = picked(into, &["evening", "day", "later", "priority", "tag"])?;
    let words = |v: &Value| v.as_str().map(str::to_owned);
    let has = |k: &str| into_group.get(k);
    let group = if has("evening").is_some() {
        Group::Evening
    } else if let Some(day) = has("day") {
        Group::Day(words(day))
    } else if has("later").is_some() {
        Group::Later
    } else if let Some(p) = has("priority").and_then(Value::as_u64) {
        Group::Priority(p)
    } else if let Some(tag) = has("tag") {
        Group::Tag(words(tag))
    } else {
        Group::Other
    };
    let from = (is(from, "evening")?, is(from, "overdue")?);
    let (changes, day) = kernel::group_changes(&picked(task, TASK)?, &group, from, today);
    planned(&changes, day)
}

/// `drops.ts` `adoptFields`
#[wasm_bindgen(js_name = "drops__adoptFields")]
pub fn adopt_fields(
    task: &JsValue,
    neighbour: &JsValue,
    by: &str,
    today: &str,
) -> Result<JsValue, JsValue> {
    let by = match by {
        "due" => Adopt::Due,
        "priority" => Adopt::Priority,
        _ => return Ok(JsValue::NULL),
    };
    let (task, neighbour) = (picked(task, TASK)?, picked(neighbour, TASK)?);
    match kernel::adopt_changes(&task, &neighbour, by, today) {
        Some((changes, day)) => planned(&changes, day),
        None => Ok(JsValue::NULL),
    }
}
