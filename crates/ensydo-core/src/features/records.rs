//! Pure helpers over task records that the slice's features share.

use ensydo_kernel::merge::Obj;
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::Value;

use crate::boundary::ViewItem;

/// `r` is a task (an item with a payload).
#[must_use]
pub fn is_task(r: &LocalRecord) -> bool {
    fields(r).is_some()
}

/// An item's `fields`, if `r` is an item.
fn fields(r: &LocalRecord) -> Option<&Obj> {
    let p = r.payload.as_ref()?;
    if p.get("type")?.as_str()? != "item" {
        return None;
    }
    p.get("fields")?.as_object()
}

fn order(r: &LocalRecord) -> &str {
    fields(r)
        .and_then(|f| f.get("order")?.as_str())
        .unwrap_or_default()
}

/// The tasks among `records` (items not deleted), sorted by their `order` key in byte order (as
/// the TS sorts fractional indexes), then by id.
#[must_use]
pub fn tasks(records: Vec<LocalRecord>) -> Vec<LocalRecord> {
    let mut tasks: Vec<LocalRecord> = records
        .into_iter()
        .filter(|r| fields(r).is_some_and(|f| f.get("deletedAt").is_none_or(Value::is_null)))
        .collect();
    tasks.sort_by(|a, b| order(a).cmp(order(b)).then_with(|| a.id.cmp(&b.id)));
    tasks
}

/// `read`, each record replaced by the one in `known` with its id where that one is newer
/// (a higher `rev`): a read that started before a write and is answered after it doesn't undo
/// the write in the view.
#[must_use]
pub fn newest(read: Vec<LocalRecord>, known: &[LocalRecord]) -> Vec<LocalRecord> {
    read.into_iter()
        .map(|r| match known.iter().find(|k| k.id == r.id) {
            Some(k) if k.rev > r.rev => k.clone(),
            _ => r,
        })
        .collect()
}

/// The view of tasks.
#[must_use]
pub fn view_items(records: &[LocalRecord]) -> Vec<ViewItem> {
    records
        .iter()
        .filter_map(|r| {
            let f = fields(r)?;
            Some(ViewItem {
                id: r.id.clone(),
                title: f
                    .get("title")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                done: f.get("completedAt").is_some_and(|v| !v.is_null()),
            })
        })
        .collect()
}

/// `record` completed at `now`, its `completedAt` stamped `stamp`, dirty and with `rev` bumped;
/// `None` if it isn't an item or is completed already.
///
/// A simplified `repo/items.ts` `completeItem` → `setFields` → `writeMany`: no repeat, no
/// `editedBy`, no history log, and the field's stamp goes into `ts` alone (the real stamping
/// comes with the kernel's `setFields`).
#[must_use]
pub fn complete(record: &LocalRecord, now: &str, stamp: &str) -> Option<LocalRecord> {
    let f = fields(record)?;
    if f.get("completedAt").is_some_and(|v| !v.is_null()) {
        return None;
    }
    let mut next = record.clone();
    let payload = next.payload.as_mut()?;
    payload
        .get_mut("fields")?
        .as_object_mut()?
        .insert("completedAt".into(), Value::String(now.into()));
    let ts = payload
        .entry("ts")
        .or_insert_with(|| Value::Object(Obj::new()));
    ts.as_object_mut()?
        .insert("completedAt".into(), Value::String(stamp.into()));
    next.dirty = true;
    next.rev = record.rev.saturating_add(1);
    Some(next)
}
