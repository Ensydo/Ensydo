//! `filters.ts`, on `ensydo-kernel`'s `filters`: picks are a JS `Map`; which tasks of the view
//! match is `Picks` over the kernel's `matchesFilter`.

#![expect(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen hands optional JS strings over as owned `Option<String>`"
)]

use ensydo_kernel::filters::{self as kernel, Pick};
use js_sys::{Array, Map};
use wasm_bindgen::prelude::*;

use super::picks::{From, PickState};
use crate::convert::{get, items, obj, string_of};

/// A JS `Map` of picks.
fn picks_in(map: &JsValue) -> Result<kernel::Picks, JsValue> {
    let mut out = kernel::Picks::new();
    for entry in items(map)? {
        let entry: Array = entry.dyn_into()?;
        let key = string_of(&entry.get(0))?;
        if let Some(p) = entry.get(1).as_string().as_deref().and_then(Pick::parse) {
            out.push((key, p));
        }
    }
    Ok(out)
}

/// Picks as a JS `Map`.
fn picks_out(picks: &[(String, Pick)]) -> Map {
    let m = Map::new();
    for (k, p) in picks {
        m.set(&k.into(), &p.as_str().into());
    }
    m
}

/// `filters.ts` `dateMatches`
#[wasm_bindgen(js_name = "filters__dateMatches")]
#[must_use]
pub fn date_matches(date: Option<String>, preset: &str, today: &str) -> bool {
    kernel::date_matches(date.as_deref(), preset, today)
}

/// `filters.ts` `hasRules`
#[wasm_bindgen(js_name = "filters__hasRules")]
pub fn has_rules(rules: &JsValue) -> Result<bool, JsValue> {
    Ok(kernel::has_rules(&obj(rules)?))
}

/// `filters.ts` `assigneeMatches`
#[wasm_bindgen(js_name = "filters__assigneeMatches")]
pub fn assignee_matches(assignee: Option<String>, picks: &JsValue) -> Result<bool, JsValue> {
    Ok(kernel::assignee_matches(
        assignee.as_deref(),
        &picks_in(picks)?,
    ))
}

/// `filters.ts` `parseAssignees`
#[wasm_bindgen(js_name = "filters__parseAssignees")]
pub fn parse_assignees(entries: &JsValue) -> Result<Map, JsValue> {
    let entries: Vec<String> = items(entries)?
        .iter()
        .map(string_of)
        .collect::<Result<_, _>>()?;
    Ok(picks_out(&kernel::parse_assignees(&entries)))
}

/// `filters.ts` `formatAssignees`
#[wasm_bindgen(js_name = "filters__formatAssignees")]
pub fn format_assignees(picks: &JsValue) -> Result<Array, JsValue> {
    Ok(kernel::format_assignees(&picks_in(picks)?)
        .into_iter()
        .map(JsValue::from)
        .collect())
}

/// `filters.ts` `cyclePick`
#[wasm_bindgen(js_name = "filters__cyclePick")]
#[must_use]
pub fn cycle_pick(p: Option<String>) -> JsValue {
    let p = p.as_deref().and_then(Pick::parse);
    kernel::cycle_pick(p).map_or(JsValue::UNDEFINED, |p| p.as_str().into())
}

/// `ctx.today` and `ctx.me`.
fn context(ctx: &JsValue) -> Result<(String, Option<String>), JsValue> {
    Ok((string_of(&get(ctx, "today")?)?, get(ctx, "me")?.as_string()))
}

/// `filters.ts` `matchesFilter`
#[wasm_bindgen(js_name = "filters__matchesFilter")]
pub fn matches_filter(task: &JsValue, rules: &JsValue, ctx: &JsValue) -> Result<bool, JsValue> {
    let (today, me) = context(ctx)?;
    Ok(kernel::matches_filter(
        &obj(task)?,
        &obj(rules)?,
        &today,
        me.as_deref(),
    ))
}

thread_local! {
    static FILTERED: std::cell::RefCell<PickState> = std::cell::RefCell::new(PickState::default());
}

/// `filters.ts` `filterTasks`
#[wasm_bindgen(js_name = "filters__filterTasks")]
pub fn filter_tasks(view: &JsValue, rules: &JsValue, ctx: &JsValue) -> Result<JsValue, JsValue> {
    let (today, me) = context(ctx)?;
    let r = obj(rules)?;
    // `JSON.stringify([rules, ctx.today, ctx.me ?? null])`
    let me_js = me.as_deref().map_or(JsValue::NULL, JsValue::from);
    let key = js_sys::JSON::stringify(&Array::of3(rules, &today.as_str().into(), &me_js))?;
    let key = String::from(key);
    let from = match kernel::status_from(&r) {
        "open" => From::Open,
        "all" => From::All,
        _ => From::Done,
    };
    let mut keep = |t: &JsValue, _l: &JsValue| -> Result<bool, JsValue> {
        Ok(kernel::matches_filter(&obj(t)?, &r, &today, me.as_deref()))
    };
    FILTERED.with(|p| p.borrow_mut().pick(view, &key, &mut keep, from, None, None))
}
