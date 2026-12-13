//! `quickadd.ts`, on `ensydo-kernel`'s `quickadd`. Dates are read in the host's time zone
//! (`host.ts` `timeZone`); `now` defaults to the host's clock.
#![expect(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen takes JS values by value"
)]

use ensydo_kernel::quickadd::{self, ListName, Reading, Span};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

use crate::host;

/// `ListName`, from JS
#[derive(Deserialize)]
struct List {
    id: String,
    name: String,
}

/// `ReadingOptions`, from JS
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Options {
    language: Option<String>,
    day_first: Option<bool>,
    silent: Option<bool>,
    all_date: Option<bool>,
}

fn error(e: &serde_wasm_bindgen::Error) -> JsError {
    JsError::new(&e.to_string())
}

/// `now = currentDate()`: a Date's time, else the host's clock
fn now_of(now: &JsValue) -> f64 {
    if now.is_undefined() || now.is_null() {
        return host::now();
    }
    now.dyn_ref::<js_sys::Date>()
        .map(js_sys::Date::get_time)
        .or_else(|| now.as_f64())
        .unwrap_or(f64::NAN)
}

/// `Reading`: a language alone, or the options (`'en'` when not given)
fn reading_of(locale: &JsValue) -> Result<Reading, JsError> {
    if locale.is_undefined() || locale.is_null() {
        return Ok(Reading::language("en"));
    }
    if let Some(language) = locale.as_string() {
        return Ok(Reading::language(&language));
    }
    let o: Options = serde_wasm_bindgen::from_value(locale.clone()).map_err(|e| error(&e))?;
    Ok(Reading {
        language: o.language,
        day_first: o.day_first,
        silent: o.silent,
        all_date: o.all_date,
    })
}

fn lists_of(lists: &JsValue) -> Result<Vec<ListName>, JsError> {
    if lists.is_undefined() || lists.is_null() {
        return Ok(Vec::new());
    }
    let lists: Vec<List> = serde_wasm_bindgen::from_value(lists.clone()).map_err(|e| error(&e))?;
    Ok(lists
        .into_iter()
        .map(|l| ListName {
            id: l.id,
            name: l.name,
        })
        .collect())
}

fn strings_of(ignore: &JsValue) -> Result<Vec<String>, JsError> {
    if ignore.is_undefined() || ignore.is_null() {
        return Ok(Vec::new());
    }
    serde_wasm_bindgen::from_value(ignore.clone()).map_err(|e| error(&e))
}

/// A value as a plain JS object, with null where TS has null
fn to_js<T: Serialize>(value: &T) -> Result<JsValue, JsError> {
    value
        .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        .map_err(|e| error(&e))
}

/// `Span`: `[start, end]`, or `[start, end, 'deadline']`
#[expect(
    clippy::cast_precision_loss,
    reason = "UTF-16 places in a string, below 2^53"
)]
fn span_js(s: Span) -> JsValue {
    let a = js_sys::Array::new();
    a.push(&JsValue::from_f64(s.start as f64));
    a.push(&JsValue::from_f64(s.end as f64));
    if s.deadline {
        a.push(&"deadline".into());
    }
    a.into()
}

/// `parseQuickAdd`
#[wasm_bindgen(js_name = "quickadd__parseQuickAdd")]
pub fn parse_quick_add(
    input: &str,
    now: JsValue,
    locale: JsValue,
    lists: JsValue,
    ignore: JsValue,
) -> Result<JsValue, JsError> {
    let q = quickadd::parse_quick_add(
        input,
        now_of(&now),
        &host::zone(),
        &reading_of(&locale)?,
        &lists_of(&lists)?,
        &strings_of(&ignore)?,
    );
    to_js(&q)
}

/// `parseWhenText`
#[wasm_bindgen(js_name = "quickadd__parseWhenText")]
pub fn parse_when_text(text: &str, now: JsValue, locale: JsValue) -> Result<JsValue, JsError> {
    let w = quickadd::parse_when_text(text, now_of(&now), &host::zone(), &reading_of(&locale)?);
    match w {
        Some(w) => to_js(&w),
        None => Ok(JsValue::NULL),
    }
}

/// `dateSpans`
#[wasm_bindgen(js_name = "quickadd__dateSpans")]
pub fn date_spans(
    input: &str,
    now: JsValue,
    locale: JsValue,
    lists: JsValue,
    ignore: JsValue,
) -> Result<js_sys::Array, JsError> {
    let spans = quickadd::date_spans(
        input,
        now_of(&now),
        &host::zone(),
        &reading_of(&locale)?,
        &lists_of(&lists)?,
        &strings_of(&ignore)?,
    );
    Ok(spans.into_iter().map(span_js).collect())
}

/// `parseMarks`' answer, as a JS object
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MarksJs {
    rest: String,
    tags: Vec<String>,
    priority: u8,
    list_id: Option<String>,
    deadline: Option<quickadd::Due>,
}

/// `parseMarks`
#[wasm_bindgen(js_name = "quickadd__parseMarks")]
pub fn parse_marks(
    input: &str,
    lists: JsValue,
    ignore: JsValue,
    now: JsValue,
    locale: JsValue,
) -> Result<JsValue, JsError> {
    let m = quickadd::parse_marks(
        input,
        &lists_of(&lists)?,
        &strings_of(&ignore)?,
        now_of(&now),
        &host::zone(),
        &reading_of(&locale)?,
    );
    let out = to_js(&MarksJs {
        rest: m.rest,
        tags: m.tags,
        priority: m.priority,
        list_id: m.list_id,
        deadline: m.deadline,
    })?;
    let span = m.deadline_span.map_or(JsValue::NULL, span_js);
    js_sys::Reflect::set(&out, &"deadlineSpan".into(), &span)
        .map_err(|_| JsError::new("parseMarks: can't set deadlineSpan"))?;
    Ok(out)
}

/// `parseNoteMarks`' answer, as a JS object
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NoteMarksJs {
    rest: String,
    tags: Vec<String>,
    list_id: Option<String>,
}

/// `parseNoteMarks`
#[wasm_bindgen(js_name = "quickadd__parseNoteMarks")]
pub fn parse_note_marks(input: &str, lists: JsValue, ignore: JsValue) -> Result<JsValue, JsError> {
    let m = quickadd::parse_note_marks(
        input,
        &lists_of(&lists)?,
        &strings_of(&ignore)?,
        host::now(),
        &host::zone(),
    );
    to_js(&NoteMarksJs {
        rest: m.rest,
        tags: m.tags,
        list_id: m.list_id,
    })
}
