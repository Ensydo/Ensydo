//! The template flows of [`super`] (FBi7xRUQ): the web's `workspace/list-actions.svelte.ts`
//! `saveTemplate` (a list's ⋯ Save as template), `renameTemplate` and `deleteTemplate`
//! (Settings › Templates), through the kernel's `create_template`, `update_template` and
//! `list_content`. A new list from a template (its Use, the Create list dialog's Template) is
//! [`super::Event::Create`] with `template`.

use ensydo_kernel::merge::Obj;
use ensydo_kernel::order::order_between;
use ensydo_kernel::repo::templates::{create_template, list_content, update_template};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::view::ViewData;
use serde_json::Value;

use super::{iso, one};
use crate::features::sync::Engine;
use crate::screens::arrange::ViewConfig;
use crate::screens::list::Layout;

/// The kernel's error as the lists' `Done` says it.
#[expect(clippy::needless_pass_by_value, reason = "`map_err` hands it over")]
fn err(e: ensydo_kernel::sync::engine::EngineError) -> String {
    e.to_string()
}

/// A new template's order (`saveTemplate`): after the last of the view's templates.
///
/// # Errors
/// `order_between`'s.
pub(super) fn next_order(view: &ViewData) -> Result<String, String> {
    let last = view
        .templates
        .last()
        .and_then(|t| t.get("order"))
        .and_then(Value::as_str);
    order_between(last, None).map_err(|e| e.to_string())
}

/// Template `id`'s stored fields; none for one that isn't there (or isn't a template).
pub(super) async fn fields(engine: &Engine, id: &str) -> Result<Option<Obj>, String> {
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(record.and_then(|r| {
        r.payload
            .filter(|p| p.get("type").and_then(Value::as_str) == Some("template"))
            .and_then(|p| p.get("fields").and_then(Value::as_object).cloned())
    }))
}

/// What a template's Save takes of the list besides its records: its name as the toast says it,
/// its icon and the look this device shows it with.
pub(super) struct Saved {
    /// The template's name, worded by the shell (the Inbox's, "Untitled").
    pub name: String,
    /// Its order ([`next_order`]).
    pub order: String,
    /// The day its dates are seen from (`list_content`'s base).
    pub today: String,
    /// The layout this device shows it as; none: the list record's.
    pub layout: Option<Layout>,
    /// The View options this device shows it with; none: the list record's.
    pub view: Option<ViewConfig>,
}

/// `saveTemplate`: list `id` as a template (`listContent` with this device's look over it: its
/// layout always, its View options when it has some). Returns the template's id.
///
/// # Errors
/// `No list …`; the engine's.
pub(super) async fn save(engine: &Engine, id: &str, s: Saved) -> Result<String, String> {
    let list = super::list_fields(engine, id)
        .await?
        .ok_or_else(|| format!("No list {id}"))?;
    let mut content = list_content(engine, id, &s.today).await.map_err(err)?;
    // (`lookOf`: `own?.layout ?? list.layout`, which is `list` unless the record says `board`)
    let layout = match s.layout {
        Some(l) => serde_json::to_value(l).map_err(|e| e.to_string())?,
        None if list.get("layout").and_then(Value::as_str) == Some("board") => "board".into(),
        None => "list".into(),
    };
    content.insert("layout".into(), layout);
    if let Some(view) = s.view {
        // (Which options this device picked is its own, not the template's.)
        let view = serde_json::to_value(ViewConfig {
            picked: None,
            ..view
        })
        .map_err(|e| e.to_string())?;
        content.insert("view".into(), view);
    }
    let mut values = Obj::new();
    values.insert("name".into(), Value::String(s.name));
    values.insert(
        "icon".into(),
        list.get("icon").cloned().unwrap_or(Value::Null),
    );
    values.insert("order".into(), Value::String(s.order));
    values.insert("content".into(), Value::Object(content));
    create_template(engine, &values).await.map_err(err)
}

/// `renameTemplate` (its field's Enter or blur): the name trimmed; an empty one, or the name it
/// has, writes nothing. Whether it wrote.
///
/// # Errors
/// `No template …`; the engine's.
pub(super) async fn rename(engine: &Engine, id: &str, name: &str) -> Result<bool, String> {
    let name = name.trim();
    let f = fields(engine, id)
        .await?
        .ok_or_else(|| format!("No template {id}"))?;
    if name.is_empty() || f.get("name").and_then(Value::as_str) == Some(name) {
        return Ok(false);
    }
    update_template(engine, id, one("name", Value::String(name.to_owned())))
        .await
        .map_err(err)?;
    Ok(true)
}

/// `deleteTemplate`, or an Undo's take back of a Save: template `id` out (`deletedAt`, purged
/// after 30 days). Its name, for the toast.
///
/// # Errors
/// `No template …`; the engine's.
pub(super) async fn delete(engine: &Engine, id: &str, now: i64) -> Result<String, String> {
    let f = fields(engine, id)
        .await?
        .ok_or_else(|| format!("No template {id}"))?;
    update_template(engine, id, one("deletedAt", Value::String(iso(now)?)))
        .await
        .map_err(err)?;
    Ok(super::name_of(&f))
}
