//! Port of `packages/core/src/nesting.ts`, its areas so far: `createArea` and
//! `ensurePersonalArea`. Tests: `backup.test.ts` on the shim.

use indexmap::IndexMap;
use serde_json::{Value, json};

use crate::js::truthy;
use crate::keys::record_ids;
use crate::legacy_labels::old_personal_area_ids;
use crate::merge::Obj;
use crate::order::order_between;
use crate::repo::lists::{create_list, update_list};
use crate::repo::{Result, fail};
use crate::sync::engine::SyncEngine;
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use crate::view::{Record, ViewOptions, project};
use ensydo_types::protocol::SpaceRole;

/// What an area is made with: `createArea`'s `values`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AreaValues {
    /// Its name.
    pub name: String,
    /// Its place among the lists.
    pub order: String,
    /// Its icon, if any.
    pub icon: Option<String>,
    /// Its colour, if any.
    pub color: Option<String>,
}

/// `createArea`: an area, a list record with `kind: 'area'` that holds lists and no tasks, with
/// its own space, key and owner like any list. `id`: a worked-out one, else a new one.
///
/// # Errors
/// The engine's.
pub async fn create_area<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    values: &AreaValues,
    id: Option<String>,
) -> Result<String> {
    let mut first = Obj::new();
    first.insert("name".into(), Value::from(values.name.clone()));
    first.insert("order".into(), Value::from(values.order.clone()));
    let area = create_list(engine, &first, id).await?;
    let mut then = Obj::new();
    then.insert("kind".into(), json!("area"));
    then.insert("icon".into(), json!(values.icon));
    then.insert("color".into(), json!(values.color));
    update_list(engine, &area, then).await?;
    Ok(area)
}

/// `ensurePersonalArea`: the user's own "Personal" area, made when they have no area of their own
/// that isn't shared, first among their lists. Its ID is worked out (`personalAreaId`), so
/// devices doing it at once make one; once made (or made before with todo's labels) it isn't
/// made again. Returns the area's ID and order, or `None`.
///
/// # Errors
/// The engine's.
pub async fn ensure_personal_area<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    name: &str,
) -> Result<Option<(String, String)>> {
    let spaces: IndexMap<String, (SpaceRole, u32)> = engine
        .spaces()
        .await?
        .into_iter()
        .map(|s| (s.id, (s.role, s.members)))
        .collect();
    let records = engine.storage.all().await?.into_iter().map(|r| Record {
        id: r.id,
        space_id: r.space_id,
        payload: r.payload,
    });
    let watched = IndexMap::new();
    let view = project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: None,
            watched: &watched,
        },
    );
    let fields = |id: &String| view.all_lists.get(id).map(|l| &l.fields);
    let own_area = view.lists.iter().any(|id| {
        let Some(f) = fields(id) else {
            return false;
        };
        let (role, members) = spaces
            .get(id)
            .map_or((SpaceRole::Owner, 1), |(role, members)| (*role, *members));
        f.get("kind").and_then(Value::as_str) == Some("area")
            && role == SpaceRole::Owner
            && members <= 1
    });
    if own_area {
        return Ok(None);
    }
    let personal = engine.personal_space().to_owned();
    let id = record_ids::personal_area(engine.id_key().await?.as_slice(), &personal)?;
    // (Or made before, with todo's labels: areas are spaces, their IDs never move.)
    let before = match engine.old_id_key()? {
        Some(key) => old_personal_area_ids(key.as_slice(), &personal)?.to_vec(),
        None => Vec::new(),
    };
    let made = view
        .lists
        .iter()
        .chain(&view.archived_lists)
        .chain(&view.trashed_lists)
        .any(|l| *l == id || before.contains(l));
    if made {
        return Ok(None);
    }
    let first = view
        .lists
        .iter()
        .filter_map(fields)
        .filter(|f| !truthy(f.get("inbox")))
        .filter_map(|f| f.get("order").and_then(Value::as_str))
        .min_by(|a, b| crate::js::cmp_utf16(a, b));
    let order = order_between(None, first).map_err(|e| fail(e.to_string()))?;
    // A house on teal, changed like any area's.
    let values = AreaValues {
        name: name.to_owned(),
        order: order.clone(),
        icon: Some("lucide:house".into()),
        color: Some("teal".into()),
    };
    create_area(engine, &values, Some(id.clone())).await?;
    Ok(Some((id, order)))
}
