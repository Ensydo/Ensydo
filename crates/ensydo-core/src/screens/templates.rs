//! Settings › Templates (`apps/web` `TemplateSettings.svelte` over `view.templates`, FBi7xRUQ):
//! the user's list templates in their order, each with its icon, colour and how many tasks it
//! makes. Facts only: the shell words the count and "Untitled", and saves, renames, deletes and
//! uses a template with the lists feature's `saveTemplate`, `renameTemplate`, `deleteTemplate`
//! and `create` (with `template`) events.

use ensydo_kernel::js::truthy;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::browse::ListIcon;

/// A template.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateRow {
    /// Its id.
    pub id: String,
    /// Its name as stored; empty: the shell's "Untitled".
    pub name: String,
    /// Its icon (`ListIcon.svelte`), `list` for none.
    pub icon: ListIcon,
    /// Its icon as stored (`lucide:plane`), for a list made from it; none for the default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stored_icon: Option<String>,
    /// Its colour as stored (`content.color`), `None` for none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// The tasks a list made from it gets, subtasks apart (`template_tasks`: those without a
    /// parent).
    pub tasks: u32,
}

/// Settings › Templates' model.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Templates {
    /// The templates, in the view's order (by `order`); none: the empty page's words.
    pub templates: Vec<TemplateRow>,
}

/// The model, from the view's live templates.
#[must_use]
pub fn build(view: &ViewData) -> Templates {
    let templates = view
        .templates
        .iter()
        .map(|t| {
            let text = |v: Option<&Value>| {
                v.and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
            };
            let content = t.get("content");
            let stored_icon = text(t.get("icon"));
            // (`t.content.tasks.filter((x) => !x.fields.parent).length`)
            let tasks = content
                .and_then(|c| c.get("tasks"))
                .and_then(Value::as_array)
                .map_or(0, |a| {
                    a.iter()
                        .filter(|x| !truthy(x.get("fields").and_then(|f| f.get("parent"))))
                        .count()
                });
            TemplateRow {
                id: text(t.get("id")).unwrap_or_default(),
                name: text(t.get("name")).unwrap_or_default(),
                icon: ListIcon::of(stored_icon.as_deref(), false),
                stored_icon,
                color: text(content.and_then(|c| c.get("color"))),
                tasks: u32::try_from(tasks).unwrap_or(u32::MAX),
            }
        })
        .collect();
    Templates { templates }
}
