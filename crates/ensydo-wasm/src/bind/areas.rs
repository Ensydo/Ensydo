//! `areas.ts` on `ensydo-kernel`'s `areas`. Lists cross as the shell's own objects: the groups
//! hold the very objects they were handed, as TS's do. What `mine` or `shared` throws reaches
//! the caller as the same value.

use std::cell::RefCell;

use ensydo_kernel::areas::{self as kernel, AreaList, LabelGroup};
use js_sys::{Array, Function, Map};
use wasm_bindgen::prelude::*;

use crate::convert::{get, items, object};

/// JS truthiness of a property.
fn truthy(value: &JsValue, name: &str) -> Result<bool, JsValue> {
    Ok(get(value, name)?.is_truthy())
}

/// A string property, `''` for anything else.
fn text(value: &JsValue, name: &str) -> Result<String, JsValue> {
    Ok(get(value, name)?.as_string().unwrap_or_default())
}

/// What grouping reads of a list object.
fn list_in(value: &JsValue) -> Result<AreaList, JsValue> {
    Ok(AreaList {
        id: text(value, "id")?,
        name: text(value, "name")?,
        inbox: truthy(value, "inbox")?,
        order: text(value, "order")?,
        parent: get(value, "parent")?.as_string().filter(|p| !p.is_empty()),
        is_area: get(value, "kind")?.as_string().as_deref() == Some("area"),
        archived: truthy(value, "archivedAt")?,
        deleted: truthy(value, "deletedAt")?,
    })
}

/// A JS predicate on IDs; the first throw is kept, and later calls answer `false`. Without a
/// function: `fallback`, or, with none, the `TypeError` calling `undefined` throws.
pub(super) fn predicate<'a>(
    f: Option<&'a Function>,
    fallback: Option<bool>,
    thrown: &'a RefCell<Option<JsValue>>,
) -> impl FnMut(&str) -> bool + 'a {
    move |id| {
        if thrown.borrow().is_some() {
            return false;
        }
        let Some(f) = f else {
            if fallback.is_none() {
                *thrown.borrow_mut() =
                    Some(js_sys::TypeError::new("mine is not a function").into());
            }
            return fallback.unwrap_or(false);
        };
        match f.call1(&JsValue::UNDEFINED, &id.into()) {
            Ok(v) => v.is_truthy(),
            Err(e) => {
                *thrown.borrow_mut() = Some(e);
                false
            }
        }
    }
}

/// `areaGroups(lists, mine, shared = () => false)`
#[wasm_bindgen(js_name = "areas__areaGroups")]
pub fn area_groups(lists: &JsValue, mine: &JsValue, shared: &JsValue) -> Result<JsValue, JsValue> {
    let objects = items(lists)?;
    let read = objects.iter().map(list_in).collect::<Result<Vec<_>, _>>()?;
    let thrown = RefCell::new(None);
    let groups = kernel::area_groups(
        &read,
        &mut predicate(mine.dyn_ref::<Function>(), None, &thrown),
        &mut predicate(shared.dyn_ref::<Function>(), Some(false), &thrown),
    );
    if let Some(e) = thrown.into_inner() {
        return Err(e);
    }
    let at = |i: usize| objects.get(i).cloned().unwrap_or(JsValue::UNDEFINED);
    let out = Array::new();
    for g in groups {
        let lists = Array::new();
        for (i, name) in g.lists {
            lists.push(&object(&[("list", at(i)), ("name", name.into())])?);
        }
        out.push(&object(&[
            ("key", g.key.into()),
            ("area", g.area.map_or(JsValue::NULL, at)),
            ("legacy", g.legacy.into()),
            ("lists", lists.into()),
        ])?);
    }
    Ok(out.into())
}

/// `showsAreas(groups)`
#[wasm_bindgen(js_name = "areas__showsAreas")]
pub fn shows_areas(groups: &JsValue) -> Result<bool, JsValue> {
    Ok(kernel::shows_areas(&items(groups)?))
}

/// A group's lists as (ID, name as shown).
fn group_lists(group: &JsValue) -> Result<Vec<(String, String)>, JsValue> {
    items(&get(group, "lists")?)?
        .iter()
        .map(|x| Ok((text(&get(x, "list")?, "id")?, text(x, "name")?)))
        .collect()
}

/// `listLabels(groups)`: a `Map` of list ID to `{ area, name }`.
#[wasm_bindgen(js_name = "areas__listLabels")]
pub fn list_labels(groups: &JsValue) -> Result<JsValue, JsValue> {
    let read = items(groups)?
        .iter()
        .map(|g| {
            let area = get(g, "area")?;
            Ok(LabelGroup {
                key: text(g, "key")?,
                area_name: if area.is_truthy() {
                    Some(text(&area, "name")?)
                } else {
                    None
                },
                lists: group_lists(g)?,
            })
        })
        .collect::<Result<Vec<_>, JsValue>>()?;
    let out = Map::new();
    for (id, label) in kernel::list_labels(&read) {
        let area = label.area.map_or(JsValue::NULL, JsValue::from);
        out.set(
            &id.into(),
            &object(&[("area", area), ("name", label.name.into())])?,
        );
    }
    Ok(out.into())
}

/// `areaOf(groups, listId)`: the group itself, or `undefined`.
#[wasm_bindgen(js_name = "areas__areaOf")]
pub fn area_of(groups: &JsValue, list_id: &str) -> Result<JsValue, JsValue> {
    let groups = items(groups)?;
    let ids = groups
        .iter()
        .map(|g| Ok(group_lists(g)?.into_iter().map(|(id, _)| id).collect()))
        .collect::<Result<Vec<Vec<String>>, JsValue>>()?;
    Ok(kernel::area_of(&ids, list_id)
        .and_then(|i| groups.get(i).cloned())
        .unwrap_or(JsValue::UNDEFINED))
}
