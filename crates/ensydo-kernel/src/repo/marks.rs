//! Port of the TS core's `repo/marks.ts`: per-user records in the personal space: read and
//! seen marks, devices, reminders seen, follows, notify levels and view types. Tests: `sync/engine.test.ts`
//! on the shim.

use serde_json::{Value, json};

use super::write::fresh;
use super::{Result, fail, fields_of, type_of};
use crate::js::{cmp_utf16, num_value, to_number};
use crate::keys::record_ids;
use crate::merge::{Obj, set_fields};
use crate::sync::engine::{RecordRef, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use ensydo_types::payload::PAYLOAD_SCHEMA;
use ensydo_types::payload::ViewType;

/// A record of the personal space, under the master key.
fn personal_ref<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: String,
) -> RecordRef {
    RecordRef {
        space_id: engine.personal_space().to_owned(),
        id,
        key_id: "master".into(),
    }
}

/// The payload of the personal record `id`, if there is one.
async fn known<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<Option<Obj>> {
    Ok(engine.personal_record(id).await?.and_then(|r| r.payload))
}

/// `{ type, schema, ...fresh(values, t, {}) }`
fn new_payload(kind: &str, values: &Obj, t: &str) -> Obj {
    let mut p = Obj::new();
    p.insert("type".into(), json!(kind));
    p.insert("schema".into(), json!(PAYLOAD_SCHEMA));
    p.extend(fresh(values, t, kind));
    p
}

/// A known payload of type `kind`, with its field `name`.
fn field_of<'p>(p: Option<&'p Obj>, kind: &str, name: &str) -> Option<&'p Value> {
    p.filter(|p| type_of(p) == kind)
        .and_then(|p| fields_of(p).get(name))
}

/// JS `a >= b` of two strings (`undefined` on the left: false).
fn str_ge(a: Option<&Value>, b: &str) -> bool {
    a.and_then(Value::as_str)
        .is_some_and(|a| cmp_utf16(a, b).is_ge())
}

/// JS `a >= b` with a number on the right (`undefined` on the left: false).
fn num_ge(a: Option<&Value>, b: f64) -> bool {
    a.is_some_and(|a| to_number(Some(a)) >= b)
}

/// Writes the personal record `id`: `update(cur)` for a `kind` record already there (`None`:
/// left as it is), else a new one with `values`.
async fn write_mark<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: String,
    kind: &str,
    values: &Obj,
    changes: &[(String, Option<Value>)],
    keep: impl Fn(&Obj) -> bool,
) -> Result<()> {
    let next = engine.edit_clock();
    engine
        .write(&personal_ref(engine, id), |cur| match cur {
            Some(c) if type_of(c) == kind => {
                if keep(c) {
                    Ok(c.clone())
                } else {
                    Ok(set_fields(c, changes, &mut |p| next(p))?)
                }
            }
            _ => Ok(new_payload(kind, values, &next(""))),
        })
        .await
}

/// `markRead`: notes that the user has read a task's comments up to `at` (an ISO time).
///
/// # Errors
/// The engine's.
pub async fn mark_read<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    item_id: &str,
    at: &str,
) -> Result<()> {
    let id = record_ids::read(engine.id_key().await?.as_slice(), item_id)?;
    // Already read that far: nothing to write (or sync).
    if str_ge(
        field_of(known(engine, &id).await?.as_ref(), "read", "at"),
        at,
    ) {
        return Ok(());
    }
    let values = obj(&[("item", json!(item_id)), ("at", json!(at))]);
    let changes = [("at".to_owned(), Some(json!(at)))];
    write_mark(engine, id, "read", &values, &changes, |_| false).await
}

/// Which of [`mark_spaces`]' records.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SpaceMark {
    /// `seen`: activity seen up to a sync position.
    Seen,
    /// `looked`: news looked at in Updates › For you.
    Looked,
}

/// `markSeen` / `markLooked` (`markSpaces`): notes that the user has seen activity (or looked at
/// the news) up to these sync positions (space → seq): only spaces where that's further than
/// known, so a mark that didn't move writes (and syncs) nothing.
///
/// # Errors
/// The engine's.
pub async fn mark_spaces<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    mark: SpaceMark,
    marks: &Obj,
) -> Result<()> {
    let kind = match mark {
        SpaceMark::Seen => "seen",
        SpaceMark::Looked => "looked",
    };
    let epoch = engine.epoch().await?;
    for (space, seq_value) in marks {
        let seq = to_number(Some(seq_value));
        // `!(seq > 0)`: NaN too.
        if space == engine.personal_space()
            || seq.partial_cmp(&0.0) != Some(core::cmp::Ordering::Greater)
        {
            continue;
        }
        let id_key = engine.id_key().await?;
        let id = match mark {
            SpaceMark::Seen => record_ids::seen(id_key.as_slice(), space, epoch.as_deref())?,
            SpaceMark::Looked => record_ids::looked(id_key.as_slice(), space, epoch.as_deref())?,
        };
        if num_ge(
            field_of(known(engine, &id).await?.as_ref(), kind, "seq"),
            seq,
        ) {
            continue;
        }
        let values = obj(&[("space", json!(space)), ("seq", seq_value.clone())]);
        let changes = [("seq".to_owned(), Some(seq_value.clone()))];
        write_mark(engine, id, kind, &values, &changes, |c| {
            num_ge(fields_of(c).get("seq"), seq)
        })
        .await?;
    }
    Ok(())
}

/// The first `n` UTF-16 code units of `s` (`s.slice(0, n)`); a surrogate pair cut in half keeps
/// its first half as U+FFFD, as a lone surrogate can't be a Rust string.
fn slice_utf16(s: &str, n: usize) -> String {
    let units: Vec<u16> = s.encode_utf16().take(n).collect();
    String::from_utf16_lossy(&units)
}

/// `registerDevice`: puts this device on the user's list of their own devices, its kind (`ua`)
/// cut to 32 UTF-16 units; written again only when the kind changes. True: written.
///
/// # Errors
/// The engine's.
pub async fn register_device<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kind: &str,
) -> Result<bool> {
    let ua = slice_utf16(kind, 32);
    let device = engine.device();
    let id = record_ids::device(engine.id_key().await?.as_slice(), &device)?;
    let same = |p: Option<&Obj>| field_of(p, "device", "ua").and_then(Value::as_str) == Some(&ua);
    if same(known(engine, &id).await?.as_ref()) {
        return Ok(false);
    }
    let values = obj(&[("device", json!(device)), ("ua", json!(ua))]);
    let changes = [("ua".to_owned(), Some(json!(ua)))];
    write_mark(engine, id, "device", &values, &changes, |c| same(Some(c))).await?;
    Ok(true)
}

/// `markReminderSeen`: notes that the user has seen a task's reminder due at `at` (ms), and any
/// before it.
///
/// # Errors
/// The engine's.
pub async fn mark_reminder_seen<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    item_id: &str,
    at: f64,
) -> Result<()> {
    let id = record_ids::reminder_seen(engine.id_key().await?.as_slice(), item_id)?;
    if num_ge(
        field_of(known(engine, &id).await?.as_ref(), "reminderSeen", "at"),
        at,
    ) {
        return Ok(());
    }
    let values = obj(&[("item", json!(item_id)), ("at", num_value(js_round(at)))]);
    let changes = [("at".to_owned(), Some(num_value(at)))];
    write_mark(engine, id, "reminderSeen", &values, &changes, |c| {
        num_ge(fields_of(c).get("at"), at)
    })
    .await
}

/// JS `Math.round`: halves round up (toward +∞).
fn js_round(x: f64) -> f64 {
    // Not `f64::round`, which takes -2.5 to -3 (JS: -2).
    let r = x.floor();
    if x - r >= 0.5 { r + 1.0 } else { r }
}

/// `setFollow`: follows a task (true) or not (false) on purpose, whatever the defaults say.
///
/// # Errors
/// The engine's.
pub async fn set_follow<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    item_id: &str,
    on: &Value,
) -> Result<()> {
    let id = record_ids::follow(engine.id_key().await?.as_slice(), item_id)?;
    let values = obj(&[("item", json!(item_id)), ("on", on.clone())]);
    let changes = [("on".to_owned(), Some(on.clone()))];
    write_mark(engine, id, "follow", &values, &changes, |_| false).await
}

/// `setNotifyLevel`: how much of a list's activity this user is notified of.
///
/// # Errors
/// The engine's.
pub async fn set_notify_level<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    level: &Value,
) -> Result<()> {
    let id = record_ids::notify(engine.id_key().await?.as_slice(), list_id)?;
    let values = obj(&[("list", json!(list_id)), ("level", level.clone())]);
    let changes = [("level".to_owned(), Some(level.clone()))];
    write_mark(engine, id, "notify", &values, &changes, |_| false).await
}

/// `setListLayout`: the view type (list, board, notebook) this user picked for a list, synced
/// between their own devices (`listLayout`, personal: each member of a shared list keeps their
/// own). Written only when a person picks; the newest pick wins.
///
/// # Errors
/// The engine's.
pub async fn set_list_layout<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    layout: ViewType,
) -> Result<()> {
    let id = record_ids::list_layout(engine.id_key().await?.as_slice(), list_id)?;
    let layout = json!(layout);
    let values = obj(&[("list", json!(list_id)), ("layout", layout.clone())]);
    let changes = [("layout".to_owned(), Some(layout))];
    write_mark(engine, id, "listLayout", &values, &changes, |_| false).await
}

/// A view type as the apps send it (`"list"`, `"board"` or `"notebook"`); anything else (null,
/// a missing value, another word) is refused, so no record ever holds one.
///
/// # Errors
/// `Not a view type: …` for anything else.
pub fn view_type(value: &Value) -> Result<ViewType> {
    serde_json::from_value(value.clone()).map_err(|_| fail(format!("Not a view type: {value}")))
}

/// The stamp of a view type carried over from before it synced (`moveListLayouts`): older than
/// any pick, so a real pick wins whenever it arrives, and this device's own, so two devices'
/// carried-over choices settle on one (by device ID) like any two edits.
#[must_use]
pub fn moved_layout_stamp(device: &str) -> String {
    crate::hlc::format_hlc(&crate::hlc::HlcParts {
        wall: 0,
        counter: 0,
        device: device.to_owned(),
    })
}

/// `moveListLayouts`: the view types this device picked before they synced (the app's own
/// saved choice, `(list, layout)`), written once after its first pull: each only for a list
/// that's here and has no `listLayout` record yet, not even one this app can't read (a newer
/// app's, held pending), checked again inside the write, so a pick that came in stays, stamped [`moved_layout_stamp`], so a pick made anywhere wins over it. Returns the
/// lists it wrote.
///
/// # Errors
/// The engine's.
pub async fn move_list_layouts<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    layouts: &[(String, ViewType)],
) -> Result<Vec<String>> {
    let id_key = engine.id_key().await?;
    let t = moved_layout_stamp(&engine.device());
    let mut wrote = Vec::new();
    for (list_id, layout) in layouts {
        // A list this account doesn't have (the choice was kept for another one on this device)
        // gets none.
        let here = engine
            .storage
            .get(list_id)
            .await?
            .is_some_and(|r| r.payload.as_ref().is_some_and(|p| type_of(p) == "list"));
        let id = record_ids::list_layout(id_key.as_slice(), list_id)?;
        if !here || engine.personal_record(&id).await?.is_some() {
            continue;
        }
        let values = obj(&[("list", json!(list_id)), ("layout", json!(layout))]);
        let mut created = false;
        engine
            .write(&personal_ref(engine, id), |cur| {
                created = cur.is_none();
                Ok(match cur {
                    Some(c) => c.clone(),
                    None => new_payload("listLayout", &values, &t),
                })
            })
            .await?;
        if created {
            wrote.push(list_id.clone());
        }
    }
    Ok(wrote)
}

fn obj(entries: &[(&str, Value)]) -> Obj {
    entries
        .iter()
        .map(|(k, v)| ((*k).to_owned(), v.clone()))
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use ensydo_types::payload::ViewType;

    use super::{js_round, num_ge, slice_utf16, str_ge, view_type};

    #[test]
    fn takes_only_view_types() {
        assert_eq!(view_type(&json!("board")).ok(), Some(ViewType::Board));
        assert_eq!(view_type(&json!("notebook")).ok(), Some(ViewType::Notebook));
        for other in [
            json!(null),
            json!("grid"),
            json!("Board"),
            json!(1),
            json!({}),
        ] {
            assert!(view_type(&other).is_err(), "{other}");
        }
    }

    #[test]
    fn rounds_as_math_round() {
        assert!((js_round(2.5) - 3.0).abs() < f64::EPSILON);
        assert!((js_round(-2.5) + 2.0).abs() < f64::EPSILON);
        assert!((js_round(-2.6) + 3.0).abs() < f64::EPSILON);
        assert!((js_round(1.4) - 1.0).abs() < f64::EPSILON);
    }

    #[test]
    fn slices_by_utf16_units() {
        assert_eq!(slice_utf16("abc", 2), "ab");
        assert_eq!(slice_utf16("a😀b", 3), "a😀");
        assert_eq!(slice_utf16("a😀b", 2), "a\u{fffd}");
    }

    #[test]
    fn compares_as_js() {
        assert!(str_ge(Some(&json!("2025-02-01")), "2025-01-31"));
        assert!(!str_ge(None, ""));
        assert!(!str_ge(Some(&json!(5)), "1"));
        assert!(num_ge(Some(&json!(5)), 5.0));
        assert!(!num_ge(None, 0.0));
        assert!(num_ge(Some(&json!(null)), 0.0));
    }
}
