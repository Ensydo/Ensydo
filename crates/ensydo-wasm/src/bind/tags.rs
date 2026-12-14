//! `tags.ts`, on `ensydo-kernel`'s `tags`: names sort by the host's collation; `visibleTagRows`
//! gives back the nodes it was handed.

use ensydo_kernel::tags as kernel;
use js_sys::Array;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use crate::convert::{collate, get, items, json_in, json_out, object, to_js};

/// A JS array of strings.
fn strings(value: &JsValue) -> Result<Vec<String>, JsValue> {
    Ok(items(value)?
        .iter()
        .filter_map(JsValue::as_string)
        .collect())
}

/// `tags.ts` `parentTag`
#[wasm_bindgen(js_name = "tags__parentTag")]
#[must_use]
pub fn parent_tag(tag: &str) -> JsValue {
    kernel::parent_tag(tag).map_or(JsValue::NULL, JsValue::from)
}

/// `tags.ts` `tagLabel`
#[wasm_bindgen(js_name = "tags__tagLabel")]
#[must_use]
pub fn tag_label(tag: &str) -> String {
    kernel::tag_label(tag).to_owned()
}

/// `tags.ts` `tagWithin`
#[wasm_bindgen(js_name = "tags__tagWithin")]
#[must_use]
pub fn tag_within(tag: &str, parent: &str) -> bool {
    kernel::tag_within(tag, parent)
}

/// `tags.ts` `hasTagWithin`
#[wasm_bindgen(js_name = "tags__hasTagWithin")]
pub fn has_tag_within(tags: &JsValue, tag: &str) -> Result<bool, JsValue> {
    Ok(kernel::has_tag_within(&strings(tags)?, tag))
}

/// `tags.ts` `cleanTagName`
#[wasm_bindgen(js_name = "tags__cleanTagName")]
#[must_use]
pub fn clean_tag_name(input: &str) -> String {
    kernel::clean_tag_name(input)
}

/// `tags.ts` `renameTags`
#[wasm_bindgen(js_name = "tags__renameTags")]
pub fn rename_tags(tags: &JsValue, from: &str, to: &str) -> Result<JsValue, JsValue> {
    Ok(match kernel::rename_tags(&strings(tags)?, from, to) {
        None => JsValue::NULL,
        Some(out) => out.into_iter().map(JsValue::from).collect::<Array>().into(),
    })
}

/// `tags.ts` `renameColors`
#[wasm_bindgen(js_name = "tags__renameColors")]
pub fn rename_colors(colors: &JsValue, from: &str, to: &str) -> Result<JsValue, JsValue> {
    let colors = match json_in(colors)? {
        Value::Object(m) => m,
        _ => serde_json::Map::new(),
    };
    json_out(&Value::Object(kernel::rename_colors(&colors, from, to)))
}

/// `tags.ts` `buildTagTree`
#[wasm_bindgen(js_name = "tags__buildTagTree")]
pub fn build_tag_tree(tags: &JsValue) -> Result<JsValue, JsValue> {
    let tags: Vec<(String, f64)> = items(tags)?
        .iter()
        .map(|t| {
            Ok((
                get(t, "tag")?.as_string().unwrap_or_default(),
                get(t, "open")?.as_f64().unwrap_or(f64::NAN),
            ))
        })
        .collect::<Result<_, JsValue>>()?;
    to_js(&kernel::build_tag_tree(&tags, &collate))
}

/// `tags.ts` `visibleTagRows`
#[wasm_bindgen(js_name = "tags__visibleTagRows")]
pub fn visible_tag_rows(roots: &JsValue, folded: &JsValue) -> Result<Array, JsValue> {
    let folded = strings(folded)?;
    let tag = |n: &JsValue| {
        get(n, "tag")
            .ok()
            .and_then(|t| t.as_string())
            .unwrap_or_default()
    };
    let children = |n: &JsValue| {
        get(n, "children")
            .ok()
            .and_then(|c| items(&c).ok())
            .unwrap_or_default()
    };
    let is_folded = |key: &str| folded.iter().any(|f| f == key);
    Ok(
        kernel::visible_tag_rows(&items(roots)?, &is_folded, &tag, &children)
            .into_iter()
            .collect(),
    )
}

/// `tags.ts` `filterTags`
#[wasm_bindgen(js_name = "tags__filterTags")]
pub fn filter_tags(task_tags: &JsValue) -> Result<Array, JsValue> {
    let all: Vec<Vec<String>> = items(task_tags)?
        .iter()
        .map(strings)
        .collect::<Result<_, _>>()?;
    kernel::filter_tags(&all, &collate)
        .into_iter()
        .map(|(tag, count)| object(&[("tag", tag.into()), ("count", count.into())]))
        .collect()
}

/// `tags.ts` `matchesTagFilter`
#[wasm_bindgen(js_name = "tags__matchesTagFilter")]
pub fn matches_tag_filter(tags: &JsValue, chosen: &JsValue) -> Result<bool, JsValue> {
    Ok(kernel::matches_tag_filter(
        &strings(tags)?,
        &strings(chosen)?,
    ))
}
