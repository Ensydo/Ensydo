//! What a user does with a routine beyond changing its fields: move it into a list, to another or
//! out of one, into a new list of its own (Share), its description typed in place; and the
//! categories the Routines page groups them by. The web app and the core's `routine` Events both
//! go through these, so which list goes to the trash with a move, the orders and what's left
//! unwritten are worked out here once, from what's stored when it happens.

use serde_json::{Value, json};

use super::gone::habit_here;
use super::habits::{create_habit_category, move_habit, update_habit, update_habit_typed};
use super::list_acts::{list_text, lists_view, place_among};
use super::lists::{create_list, delete_list};
use super::write::update_fields;
use super::{Result, fail, fields_of, iso_string, str_field, truthy, type_of};
use crate::js::cmp_text;
use crate::merge::Obj;
use crate::order::order_between;
use crate::sync::engine::SyncEngine;
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use crate::view::inbox::noted as inbox_noted;
use ensydo_types::protocol::SpaceRole;

/// Where a routine goes ([`move_routine`]).
pub struct Goes<'a> {
    /// The list; `None`: the user's own (Only me).
    pub list: Option<&'a str>,
    /// Whose check-ins count there (`together`, `each`).
    pub mode: &'a str,
    /// Where it was dropped there: this user's `order` and `category` of it (empty: as they are).
    pub place: &'a Obj,
    /// A list made for a routine will do too (else only one the user keeps tasks in).
    pub made_for_one: bool,
    /// Whether the list it was in is to stay, although it's empty now (asked once it's moved):
    /// something else is on its way into it.
    pub keep: &'a dyn Fn(&str) -> bool,
}

/// How a move went.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Moved {
    /// The routine's ID now.
    pub id: String,
    /// It went to another place (not only its mode or its place there changed).
    pub went: bool,
    /// The list made for it that it left empty: in the trash now.
    pub left: Option<String>,
}

/// Moves routine `id` (or what it was moved to meanwhile) at `now` (ms), with its place there in
/// the same write. A list made for it (`forRoutine`) that it leaves empty is in no sidebar to
/// delete it from: it goes to the trash, when it's the user's. If that fails, the move stands.
///
/// # Errors
/// `No habit …`; `No list …` for one that takes no routine: gone, archived, in the trash, an area,
/// the Inbox or one the user may only read; the engine's.
pub async fn move_routine<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    to: &Goes<'_>,
    now: f64,
) -> Result<Moved> {
    let id = &habit_here(engine, id).await?;
    let stored = engine.storage.get(id).await?;
    let is_habit = |r: &LocalRecord| r.payload.as_ref().is_some_and(|p| type_of(p) == "habit");
    let Some(stored) = stored.filter(is_habit) else {
        return Err(fail(format!("No habit {id}")));
    };
    let from = Some(stored.space_id.as_str()).filter(|s| *s != engine.personal_space());
    let went = to.list != from;
    if let Some(l) = to.list.filter(|_| went)
        && !takes_routine(engine, l, to.made_for_one).await?
    {
        return Err(fail(format!("No list {l}")));
    }
    let id = move_habit(engine, id, to.list, to.mode, to.place, now).await?;
    let mut left = None;
    if let Some(from) = from.filter(|_| went)
        && emptied(engine, from).await.unwrap_or(false)
        && !(to.keep)(from)
        && delete_list(engine, from, now).await.is_ok()
    {
        left = Some(from.to_owned());
    }
    Ok(Moved { id, went, left })
}

/// Whether a routine can go into list `id`: a live one that isn't an area or the Inbox and that
/// the user may write to; one made for a routine only with `made_for_one`. Reads that list alone,
/// unless it's marked as an Inbox: which of those is the user's, all of them say.
async fn takes_routine<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    made_for_one: bool,
) -> Result<bool> {
    let list = engine.storage.get(id).await?.and_then(|r| r.payload);
    let Some(list) = list.filter(|p| type_of(p) == "list") else {
        return Ok(false);
    };
    let f = fields_of(&list);
    let is = |k: &str| truthy(f.get(k));
    if is("deletedAt")
        || is("archivedAt")
        || str_field(f, "kind") == Some("area")
        || (is("forRoutine") && !made_for_one)
    {
        return Ok(false);
    }
    let spaces = engine.spaces().await?;
    let role = spaces.iter().find(|s| s.id == id).map(|s| s.role);
    if role == Some(SpaceRole::Viewer) || inbox_noted(&spaces) == Some(id) {
        return Ok(false);
    }
    Ok(!is("inbox") || lists_view(engine).await?.inbox.as_deref() != Some(id))
}

/// The user's role in list `id`: the owner of one no sync has told of (made here).
async fn role_in<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<SpaceRole> {
    let spaces = engine.spaces().await?;
    let space = spaces.iter().find(|s| s.id == id);
    Ok(space.map_or(SpaceRole::Owner, |s| s.role))
}

/// List `id` was made for a routine, it's the user's, and nothing is in it: no routine (archived
/// ones count) and no task, which would go to the trash with it.
async fn emptied<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<bool> {
    let list = engine.storage.get(id).await?.and_then(|r| r.payload);
    let made_for_one =
        list.is_some_and(|p| type_of(&p) == "list" && truthy(fields_of(&p).get("forRoutine")));
    if !made_for_one || role_in(engine, id).await? != SpaceRole::Owner {
        return Ok(false);
    }
    let records = engine.storage.by_space(id).await?;
    Ok(!records.iter().any(|r| match &r.payload {
        Some(p) => matches!(type_of(p), "habit" | "item") && !truthy(fields_of(p).get("deletedAt")),
        // (Not readable here: it may be a routine.)
        None => true,
    }))
}

/// Moves routine `id` into a new list of its own called `name`, after the user's other lists and
/// marked as made for it (`forRoutine`: never shown as a list), at `now` (ms): what Share does for
/// people no list of the user's has. Returns the list and the routine's ID now. When the routine
/// can't be moved, the list goes to the trash again, unless the routine is in it by then.
///
/// # Errors
/// As [`move_routine`].
pub async fn move_to_own_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    name: &str,
    mode: &str,
    now: f64,
) -> Result<(String, String)> {
    let view = lists_view(engine).await?;
    let inbox = |id: &str| {
        let list = view.all_lists.get(id);
        list.is_some_and(|l| truthy(l.fields.get("inbox")))
    };
    let last = view.lists.iter().rfind(|id| !inbox(id));
    let last = last.and_then(|id| list_text(&view, id, "order"));
    let mut values = one("name", json!(name));
    values.insert("order".into(), json!(between(last, None)?));
    values.insert("forRoutine".into(), json!(true));
    let list = create_list(engine, &values, None).await?;
    match move_habit(engine, id, Some(&list), mode, &Obj::new(), now).await {
        Ok(id) => Ok((list, id)),
        Err(e) => {
            // (Only when it's empty: a write that fails at the end of the move leaves the routine in
            // it. Best effort: the move's error is the one to tell.)
            if emptied(engine, &list).await.unwrap_or(false) {
                let _ = delete_list(engine, &list, now).await;
            }
            Err(e)
        }
    }
}

/// Sets routine `id`'s description to `text` on one line ([`one_line`]), typed over `was`: what
/// came into it since stays. Nothing is written when that's what it says already, or was typed
/// over. Returns whether it was written.
///
/// # Errors
/// The engine's.
pub async fn describe_routine<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    text: &str,
    was: Option<&str>,
) -> Result<bool> {
    let id = &habit_here(engine, id).await?;
    let text = one_line(text);
    let stored = engine.storage.get(id).await?.and_then(|r| r.payload);
    let now = stored
        .as_ref()
        .and_then(|p| str_field(fields_of(p), "description"))
        .unwrap_or_default();
    if now == text || was.is_some_and(|w| one_line(w) == text) {
        return Ok(false);
    }
    let changes = one("description", json!(text));
    match was {
        Some(was) => update_habit_typed(engine, id, &changes, was).await?,
        None => update_habit(engine, id, &changes).await?,
    }
    Ok(true)
}

/// Line breaks and tabs become spaces, other control characters go; trimmed.
#[must_use]
pub fn one_line(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\r' || c == '\n' {
            // `\s*[\r\n]+\s*` → one space.
            while out.ends_with(char::is_whitespace) {
                out.pop();
            }
            while chars.peek().is_some_and(|c| c.is_whitespace()) {
                chars.next();
            }
            out.push(' ');
        } else if c == '\t' {
            out.push(' ');
        } else if !c.is_control() || u32::from(c) > 0x7f {
            out.push(c);
        }
    }
    out.trim().to_owned()
}

/// A category routines are grouped by, as stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Category {
    /// Its ID.
    pub id: String,
    /// Its name.
    pub name: String,
    /// Its order among them.
    pub order: String,
}

/// The user's live routine categories, in their order.
///
/// # Errors
/// The storage's.
pub async fn categories<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<Vec<Category>> {
    let own = engine.storage.by_space(engine.personal_space()).await?;
    let mut all: Vec<Category> = own
        .into_iter()
        .filter_map(|r| {
            let p = r.payload.filter(|p| type_of(p) == "habitCategory")?;
            let f = fields_of(&p);
            let text = |k: &str| str_field(f, k).unwrap_or_default().to_owned();
            (!truthy(f.get("deletedAt"))).then(|| Category {
                name: text("name"),
                order: text("order"),
                id: r.id,
            })
        })
        .collect();
    all.sort_by(|a, b| {
        cmp_text(Some(a.order.as_str()), Some(b.order.as_str())).then_with(|| a.id.cmp(&b.id))
    });
    Ok(all)
}

/// A new category called `name`, after the others. Returns its ID.
///
/// # Errors
/// An order that can't be worked with; the engine's.
pub async fn add_category<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    name: &str,
) -> Result<String> {
    let all = categories(engine).await?;
    let order = between(all.last().map(|c| c.order.as_str()), None)?;
    let mut values = one("name", json!(name));
    values.insert("order".into(), json!(order));
    create_habit_category(engine, &values).await
}

/// Renames category `id`: trimmed; one emptied keeps its name, and the name it has already is
/// nothing to write. Returns whether it was written.
///
/// # Errors
/// `No habitCategory …`; the engine's.
pub async fn rename_category<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    name: &str,
) -> Result<bool> {
    let name = name.trim();
    let stored = engine.storage.get(id).await?.and_then(|r| r.payload);
    let was = stored
        .as_ref()
        .and_then(|p| str_field(fields_of(p), "name"));
    if name.is_empty() || was == Some(name) {
        return Ok(false);
    }
    update_fields(engine, "habitCategory", id, one("name", json!(name))).await?;
    Ok(true)
}

/// Puts category `id` at place `to` among the categories `shown` (as on screen before the move, or
/// without it; `to` counts the others). Returns those written.
///
/// # Errors
/// As [`super::list_acts::place_list`].
pub async fn place_category<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    shown: &[String],
    id: &str,
    to: f64,
) -> Result<Vec<String>> {
    place_among(engine, "habitCategory", shown, id, to).await
}

/// Deletes category `id` at the time given (ms), or takes it back (`None`). Its routines keep
/// pointing at it, and show without one meanwhile.
///
/// # Errors
/// `No habitCategory …`; the engine's.
pub async fn category_gone<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    at: Option<f64>,
) -> Result<()> {
    let at = at.map(iso_string).transpose()?;
    update_fields(engine, "habitCategory", id, one("deletedAt", json!(at))).await
}

/// `{ [key]: value }`
fn one(key: &str, value: Value) -> Obj {
    let mut o = Obj::new();
    o.insert(key.into(), value);
    o
}

fn between(before: Option<&str>, after: Option<&str>) -> Result<String> {
    order_between(before, after).map_err(|e| fail(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::one_line;

    #[test]
    fn one_line_is_the_webs() {
        assert_eq!(one_line("  a \r\n\n  b\tc\u{7}d  "), "a b cd");
        assert_eq!(one_line("x\n"), "x");
    }
}
