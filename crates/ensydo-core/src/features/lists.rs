//! Making and changing lists (YAFjltcK): the web's `workspace/list-actions.svelte.ts`
//! `ListActions.newList` (a plain list or a board, at the end, no template or area), `saveList`
//! for one that exists (its name, icon and colour), `#archive` (a list, not an area) and
//! `#trash`, through the kernel's `create_list`, `update_list` and `delete_list`.
//!
//! Each runs as a task on the engine and ends in one [`SyncOp::Done`] for [`Call::Lists`] with the
//! records it wrote (the screens read those again) and, for [`Event::Create`], the new list's id
//! (the shell opens it), then a push soon when it wrote any.

use ensydo_kernel::js::truthy;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::order::order_between;
use ensydo_kernel::repo::lists::{create_list, delete_list, update_list};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::{self, Call, Engine};

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// New list: a list after the user's others (not the Inbox), with this name, icon and
    /// colour; a board's layout in its record (`newList`'s `preset === 'board'`).
    Create {
        /// The time (ms).
        now: i64,
        /// Its name; empty for none (the app shows "Untitled").
        name: String,
        /// Its icon as stored (`lucide:house`, `emoji:🏡`); none for the default.
        #[serde(default)]
        icon: Option<String>,
        /// Its colour's name (`red`); none for none.
        #[serde(default)]
        color: Option<String>,
        /// It shows as a board.
        #[serde(default)]
        board: bool,
    },
    /// Edit list's Save (`saveList` for a list that exists): what's given of its name, icon and
    /// colour (the web's dialog saves all three).
    Edit {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
        /// Its new name; none keeps it.
        #[serde(default)]
        name: Option<String>,
        /// Its icon as stored, `null` for the default; missing keeps it.
        #[serde(
            default,
            deserialize_with = "given",
            skip_serializing_if = "Option::is_none"
        )]
        icon: Option<Option<String>>,
        /// Its colour, `null` for none; missing keeps it.
        #[serde(
            default,
            deserialize_with = "given",
            skip_serializing_if = "Option::is_none"
        )]
        color: Option<Option<String>>,
    },
    /// Archive (`archived`) or take it out of the archive (`archiveList` on a list, not an area).
    Archive {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
        /// To the archive, or out of it.
        archived: bool,
    },
    /// Delete: the list with its tasks to the trash (`deleteList`).
    Trash {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
    },
    /// Restore from the trash (`updateList(…, { deletedAt: null })`, the Delete's Undo and the
    /// trash's Restore).
    Restore {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
    },
}

impl Event {
    fn now(&self) -> i64 {
        match self {
            Self::Create { now, .. }
            | Self::Edit { now, .. }
            | Self::Archive { now, .. }
            | Self::Trash { now, .. }
            | Self::Restore { now, .. } => *now,
        }
    }
}

/// Handles an [`Event`]: starts it on the engine.
pub fn update(host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    host.run_task(event.now(), fx, move |engine| async move {
        let mut made = None;
        let mut wrote = Vec::new();
        let done = match engine {
            Some(engine) => run(&engine, event, &mut made, &mut wrote).await,
            None => Err("the engine isn't open".to_owned()),
        };
        let pushes = !wrote.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Lists { made, ids: wrote },
            error: done.err(),
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

/// A field that's there, `null` too: `Some(None)` for `null`, apart from a missing one (`None`).
fn given<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(d).map(Some)
}

/// `value` as a JSON string, `null` for none.
fn or_null(value: Option<String>) -> Value {
    value.map_or(Value::Null, Value::String)
}

/// The engine task; `made` gets a new list's id, `wrote` the ids of the records written.
async fn run(
    engine: &Engine,
    event: Event,
    made: &mut Option<String>,
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    match event {
        Event::Create {
            name,
            icon,
            color,
            board,
            ..
        } => {
            let order = order_between(last_order(engine).await?.as_deref(), None)
                .map_err(|e| e.to_string())?;
            let mut values = Obj::new();
            values.insert("name".into(), Value::String(name));
            values.insert("order".into(), Value::String(order));
            let id = create_list(engine, &values, None).await.map_err(err)?;
            *made = Some(id.clone());
            wrote.push(id.clone());
            // Its looks, as `newList` writes them after the list (`updateList(…, record)`).
            let mut looks = Obj::new();
            looks.insert("color".into(), or_null(color));
            looks.insert("icon".into(), or_null(icon));
            if board {
                looks.insert("layout".into(), Value::String("board".into()));
            }
            update_list(engine, &id, looks).await.map_err(err)?;
        }
        Event::Edit {
            id,
            name,
            icon,
            color,
            ..
        } => {
            let mut changes = Obj::new();
            if let Some(name) = name {
                changes.insert("name".into(), Value::String(name));
            }
            if let Some(color) = color {
                changes.insert("color".into(), or_null(color));
            }
            if let Some(icon) = icon {
                changes.insert("icon".into(), or_null(icon));
            }
            update_list(engine, &id, changes).await.map_err(err)?;
            wrote.push(id);
        }
        Event::Archive { now, id, archived } => {
            let mut changes = Obj::new();
            let at = if archived {
                Value::String(iso(now)?)
            } else {
                Value::Null
            };
            changes.insert("archivedAt".into(), at);
            update_list(engine, &id, changes).await.map_err(err)?;
            wrote.push(id);
        }
        Event::Trash { now, id } => {
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            delete_list(engine, &id, now as f64).await.map_err(err)?;
            wrote.push(id);
        }
        Event::Restore { id, .. } => {
            let mut changes = Obj::new();
            changes.insert("deletedAt".into(), Value::Null);
            update_list(engine, &id, changes).await.map_err(err)?;
            wrote.push(id);
        }
    }
    Ok(())
}

/// `new Date(now).toISOString()`.
fn iso(now: i64) -> Result<String, String> {
    #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
    ensydo_kernel::repo::iso_string(now as f64).map_err(|e| e.to_string())
}

/// The order of the last of the user's lists that aren't the Inbox (`view.lists.filter((l) =>
/// !l.inbox).at(-1)?.order`): the view's lists are the live ones, archived ones apart.
async fn last_order(engine: &Engine) -> Result<Option<String>, String> {
    let records = engine
        .storage
        .list_records()
        .await
        .map_err(|e| e.to_string())?;
    Ok(records
        .iter()
        .filter_map(|r| {
            let p = r.payload.as_ref()?;
            if p.get("type")?.as_str()? != "list" {
                return None;
            }
            let f = p.get("fields")?.as_object()?;
            let live = !truthy(f.get("inbox"))
                && !truthy(f.get("deletedAt"))
                && !truthy(f.get("archivedAt"));
            live.then(|| f.get("order")?.as_str().map(str::to_owned))?
        })
        .max())
}
