//! What a user does with a list as a whole: archive it, move it to the trash and take either back,
//! give it another place in the sidebar, make an area. The web app and the core's `lists` Events
//! both go through these, so which lists go along, the orders and what an Undo writes are worked
//! out here once, from the lists as they're stored when it happens. A change to several lists is
//! one write: an app closed in the middle leaves all of them as they were.

use indexmap::IndexMap;
use serde_json::Value;

use super::write::{update_each, update_fields_many};
use super::{Result, fail, fields_of, iso_string, str_field, truthy, type_of};
use crate::js::cmp_utf16;
use crate::merge::Obj;
use crate::nesting::{
    AreaValues, create_area, ensure_personal_area, lists_view_records, nested_lists_of,
    sublists_deep,
};
use crate::order::order_between;
use crate::sync::engine::SyncEngine;
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use crate::tasks::reorder;
use crate::view::{Record, ViewData, ViewOptions, project};

/// Lists with the fields an Undo puts back, by ID.
pub type ListsBack = Vec<(String, Obj)>;

/// The lists as the screens' view has them, read from their own records and this user's
/// placements: no task is read.
///
/// # Errors
/// The storage's.
pub async fn lists_view<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<ViewData> {
    let records = lists_view_records(engine, false).await?;
    let owners = engine.list_owners().await?;
    Ok(project(
        records.into_iter().map(|r| Record {
            id: r.id,
            space_id: r.space_id,
            payload: r.payload,
        }),
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some(engine.personal_space()),
            watched: &IndexMap::new(),
            owners: &owners,
        },
    ))
}

/// A list's text field in the view (`None` for none, null or `''`).
#[must_use]
pub fn list_text<'a>(view: &'a ViewData, id: &str, key: &str) -> Option<&'a str> {
    view.all_lists
        .get(id)
        .and_then(|l| l.fields.get(key))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
}

/// Those of the lists `ids` that are right inside `area`.
fn right_inside<'a>(
    view: &'a ViewData,
    ids: &'a [String],
    area: &'a str,
) -> impl Iterator<Item = &'a String> {
    ids.iter()
        .filter(move |id| list_text(view, id, "parent") == Some(area))
}

/// `{ [key]: value }`
fn one(key: &str, value: Value) -> Obj {
    let mut o = Obj::new();
    o.insert(key.into(), value);
    o
}

/// Archives list `id` (`archived`) or takes it out of the archive, at `now` (ms). An area takes
/// the lists right inside it along: into the archive only `with_lists` (else the caller has let
/// them out of it first), out of it those archived with it, at the same moment.
///
/// Returns what [`put_back_lists`] needs for its Undo.
///
/// # Errors
/// `No list …`; the engine's. Nothing is written then.
pub async fn archive_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    archived: bool,
    with_lists: bool,
    now: f64,
) -> Result<ListsBack> {
    let mut ids = vec![id.to_owned()];
    // Only an area takes others along (a plain list needn't read them all).
    let area = |p: &Obj| str_field(fields_of(p), "kind") == Some("area");
    let own = engine.storage.get(id).await?.and_then(|r| r.payload);
    if (with_lists || !archived) && own.as_ref().is_some_and(area) {
        let view = lists_view(engine).await?;
        if list_text(&view, id, "kind") == Some("area") {
            if archived {
                ids.extend(right_inside(&view, &view.lists, id).cloned());
            } else if let Some(at) = list_text(&view, id, "archivedAt") {
                ids.extend(
                    right_inside(&view, &view.archived_lists, id)
                        .filter(|x| list_text(&view, x, "archivedAt") == Some(at))
                        .cloned(),
                );
            }
        }
    }
    let at = if archived {
        Value::String(iso_string(now)?)
    } else {
        Value::Null
    };
    let mut was: IndexMap<String, Obj> = IndexMap::new();
    update_each(engine, "list", &ids, &mut |id, fields| {
        let before = fields.get("archivedAt").cloned().unwrap_or(Value::Null);
        was.insert(id.to_owned(), one("archivedAt", before));
        one("archivedAt", at.clone())
    })
    .await?;
    Ok(was.into_iter().collect())
}

/// Moves list `id` to the trash at `now` (ms), `with_lists` those inside it, theirs and so on too.
/// (Without it, the caller has let an area's lists out of it first; a list's stay as they are.)
///
/// Returns what [`put_back_lists`] needs for its Undo, `id` first.
///
/// # Errors
/// As [`archive_list`].
pub async fn trash_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    with_lists: bool,
    now: f64,
) -> Result<ListsBack> {
    let mut ids = vec![id.to_owned()];
    if with_lists {
        let lists = nested_lists_of(&lists_view(engine).await?);
        ids.extend(sublists_deep(&lists, id).into_iter().map(|l| l.id.clone()));
    }
    trash_lists(engine, ids, now).await
}

/// Moves the lists `ids` to the trash at `now` (ms), all or none of them (the tour's end).
///
/// # Errors
/// As [`archive_list`].
pub async fn trash_lists<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    ids: Vec<String>,
    now: f64,
) -> Result<ListsBack> {
    let gone = one("deletedAt", Value::String(iso_string(now)?));
    let updates = ids.iter().map(|id| (id.clone(), gone.clone())).collect();
    update_fields_many(engine, "list", updates).await?;
    Ok(ids
        .into_iter()
        .map(|id| (id, one("deletedAt", Value::Null)))
        .collect())
}

/// The Undo of [`archive_list`], [`trash_list`] and [`trash_lists`]: `back` written again, in one
/// go. The lists written are added to `wrote`, on an error too: some may be back by then.
///
/// # Errors
/// `No list …` for one that isn't here any more; those that are here are put back first (the Undo
/// can be tried again). One gone just as they're written stops them all. The engine's.
pub async fn put_back_lists<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    back: ListsBack,
    wrote: &mut Vec<String>,
) -> Result<()> {
    let ids: Vec<String> = back.iter().map(|(id, _)| id.clone()).collect();
    let records = engine.storage.get_many(&ids).await?;
    let mut there = Vec::with_capacity(back.len());
    let mut gone = None;
    for ((id, was), record) in back.into_iter().zip(records) {
        if (record.and_then(|r| r.payload)).is_some_and(|p| type_of(&p) == "list") {
            there.push((id, was));
        } else {
            gone.get_or_insert(id);
        }
    }
    if !there.is_empty() {
        let ids: Vec<String> = there.iter().map(|(id, _)| id.clone()).collect();
        update_fields_many(engine, "list", there).await?;
        wrote.extend(ids);
    }
    gone.map_or(Ok(()), |id| Err(fail(format!("No list {id}"))))
}

/// Puts list `id` at place `to` among the lists `shown` (as they're on screen before the move, in
/// that order, or without `id`; where it is among them already, nothing is written): new orders for as many of them as it takes, in one write. One that's
/// gone for good since doesn't count. Returns the lists written.
///
/// # Errors
/// An order that can't be worked with; `No list …` for `id`; the engine's.
pub async fn place_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    shown: &[String],
    id: &str,
    to: f64,
) -> Result<Vec<String>> {
    place_among(engine, "list", shown, id, to).await
}

/// [`place_list`] for any records of one `kind` with an `order`.
pub(super) async fn place_among<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kind: &str,
    shown: &[String],
    id: &str,
    to: f64,
) -> Result<Vec<String>> {
    let mut there: Vec<(&str, String)> = Vec::with_capacity(shown.len());
    let mut to = to;
    let mut at = 0.0;
    let place = to;
    let records = engine.storage.get_many(shown).await?;
    for (x, record) in shown.iter().zip(records) {
        let payload = record
            .and_then(|r| r.payload)
            .filter(|p| type_of(p) == kind);
        if let Some(p) = payload {
            let order = str_field(fields_of(&p), "order").unwrap_or("");
            there.push((x, order.to_owned()));
        } else if x != id && at < place {
            to -= 1.0;
        }
        // (`to` counts the others only.)
        if x != id {
            at += 1.0;
        }
    }
    let orders: Vec<(&str, &str)> = there.iter().map(|(x, o)| (*x, o.as_str())).collect();
    let updates: Vec<(String, Obj)> = reorder(&orders, id, to)
        .map_err(|e| fail(e.to_string()))?
        .into_iter()
        .map(|(x, order)| (x, one("order", Value::String(order))))
        .collect();
    let ids = updates.iter().map(|(x, _)| x.clone()).collect();
    if !updates.is_empty() {
        update_fields_many(engine, kind, updates).await?;
    }
    Ok(ids)
}

/// A new area after the others. The user's "Personal" one first (`personal`: its name in their
/// language) if they have no area of their own yet, so the new one doesn't take their lists.
///
/// Returns the new one. The areas made are added to `wrote`, "Personal" also when the new one then
/// fails.
///
/// # Errors
/// The engine's.
pub async fn new_area<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    name: String,
    (icon, color): (Option<String>, Option<String>),
    personal: &str,
    wrote: &mut Vec<String>,
) -> Result<String> {
    let view = lists_view(engine).await?;
    let mut orders: Vec<String> = view
        .lists
        .iter()
        .filter(|id| list_text(&view, id, "kind") == Some("area"))
        .filter_map(|id| list_text(&view, id, "order").map(str::to_owned))
        .collect();
    if let Some((id, order)) = ensure_personal_area(engine, personal, Some(view)).await? {
        wrote.push(id);
        orders.push(order);
    }
    let last = orders.iter().max_by(|a, b| cmp_utf16(a, b));
    let order = order_between(last.map(String::as_str), None).map_err(|e| fail(e.to_string()))?;
    let area = AreaValues {
        name,
        order,
        icon,
        color,
    };
    let id = create_area(engine, &area, None).await?;
    wrote.push(id.clone());
    Ok(id)
}

/// The order of a copy of list `id`: between it and the next of the live lists beside it (none:
/// at their end); the Inbox's copy goes after the last of them.
///
/// # Errors
/// `No list …`; an order that can't be worked with.
pub(super) async fn order_of_copy<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<String> {
    let view = lists_view(engine).await?;
    let inbox = |id: &str| {
        let list = view.all_lists.get(id);
        list.is_some_and(|l| truthy(l.fields.get("inbox")))
    };
    if !view.all_lists.contains_key(id) {
        return Err(fail(format!("No list {id}")));
    }
    let parent = list_text(&view, id, "parent");
    // (the view's lists are in their order)
    let mut beside = view
        .lists
        .iter()
        .filter(|x| !inbox(x) && list_text(&view, x, "parent") == parent)
        .filter_map(|x| list_text(&view, x, "order"));
    let (before, after) = if inbox(id) {
        (beside.next_back(), None)
    } else {
        let own = list_text(&view, id, "order");
        let next = own.and_then(|own| beside.find(|o| cmp_utf16(o, own).is_gt()));
        (own, next)
    };
    order_between(before, after).map_err(|e| fail(e.to_string()))
}
