//! The slice's pure logic, shared by both cores: what's left differs only in how effects and
//! continuations are written.

use serde_json::Value;

use crate::boundary::{Record, ViewItem};

/// How often a completion reads again after a compare-and-set conflict before it gives up.
pub const MAX_ATTEMPTS: u32 = 3;

/// The model both cores keep.
#[derive(Debug, Default)]
pub struct Model {
    /// The open list.
    pub space_id: Option<String>,
    /// Its items as last read or written.
    pub records: Vec<Record>,
    /// List reads in flight.
    pub loading: u32,
    /// The last error.
    pub error: Option<String>,
}

impl Model {
    /// Puts `record` in place of the one with its ID, if the list shows it.
    pub fn replace(&mut self, record: Record) {
        if let Some(slot) = self.records.iter_mut().find(|r| r.id == record.id) {
            *slot = record;
        }
    }
}

fn fields(r: &Record) -> Option<&serde_json::Map<String, Value>> {
    let p = r.payload.as_ref()?;
    if p.get("type")?.as_str()? != "item" {
        return None;
    }
    p.get("fields")?.as_object()
}

/// The items among `records`, sorted by their `order` key (byte order, as the TS sorts
/// fractional indexes).
pub fn items(records: Vec<Record>) -> Vec<Record> {
    let mut items: Vec<Record> = records
        .into_iter()
        .filter(|r| fields(r).is_some_and(|f| f.get("deletedAt").is_none_or(Value::is_null)))
        .collect();
    items.sort_by(|a, b| order(a).cmp(order(b)).then_with(|| a.id.cmp(&b.id)));
    items
}

fn order(r: &Record) -> &str {
    fields(r)
        .and_then(|f| f.get("order")?.as_str())
        .unwrap_or_default()
}

/// The view of the items.
pub fn view_items(records: &[Record]) -> Vec<ViewItem> {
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
/// Simplified `repo/items.ts` `completeItem` → `setFields` → `writeMany`: no repeat, no
/// `editedBy`, no history log, and `ts` is set for the field alone (the real stamping folds
/// times into `t`; that is the kernel port's).
pub fn complete(record: &Record, now: &str, stamp: &str) -> Option<Record> {
    let f = fields(record)?;
    if f.get("completedAt").is_some_and(|v| !v.is_null()) {
        return None;
    }
    let mut next = record.clone();
    let payload = next.payload.as_mut()?.as_object_mut()?;
    payload
        .get_mut("fields")?
        .as_object_mut()?
        .insert("completedAt".into(), Value::String(now.into()));
    let ts = payload
        .entry("ts")
        .or_insert_with(|| Value::Object(serde_json::Map::new()));
    ts.as_object_mut()?
        .insert("completedAt".into(), Value::String(stamp.into()));
    next.dirty = true;
    next.rev = record.rev.saturating_add(1);
    Some(next)
}
