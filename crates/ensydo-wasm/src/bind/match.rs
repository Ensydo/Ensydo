//! `match.ts`, on `ensydo-kernel`'s `matching`: folded texts and places are UTF-16 code units, as
//! JS's strings are.

use ensydo_kernel::matching::{self as kernel, Folded, Word, units};
use js_sys::Array;
use wasm_bindgen::prelude::*;

use crate::convert::{get, items, object};

/// A query word from JS (`{ plain, umlauts, typo, start }`).
pub fn word_in(w: &JsValue) -> Result<Word, JsValue> {
    let text =
        |k: &str| -> Result<String, JsValue> { Ok(get(w, k)?.as_string().unwrap_or_default()) };
    Ok(Word {
        plain: text("plain")?,
        umlauts: text("umlauts")?,
        typo: get(w, "typo")?.is_truthy(),
        start: get(w, "start")?.is_truthy(),
    })
}

/// Query words from JS.
pub fn words_in(words: &JsValue) -> Result<Vec<Word>, JsValue> {
    items(words)?.iter().map(word_in).collect()
}

/// A query word as JS has it.
pub fn word_out(w: &Word) -> Result<JsValue, JsValue> {
    object(&[
        ("plain", w.plain.as_str().into()),
        ("umlauts", w.umlauts.as_str().into()),
        ("typo", w.typo.into()),
        ("start", w.start.into()),
    ])
}

/// UTF-16 code units as a JS string.
fn js_text(u: &[u16]) -> JsValue {
    js_sys::JsString::from_char_code(u).into()
}

/// A `Folded` from JS (`{ plain, umlauts }`).
fn folded_in(t: &JsValue) -> Result<Folded, JsValue> {
    let plain = get(t, "plain")?.as_string().unwrap_or_default();
    let umlauts = get(t, "umlauts")?.as_string();
    Ok(Folded {
        plain: units(&plain),
        umlauts: umlauts.as_deref().map(units),
    })
}

/// `match.ts` `fold`
#[wasm_bindgen(js_name = "match__fold")]
#[must_use]
pub fn fold(s: &str) -> String {
    kernel::fold(s)
}

/// `match.ts` `foldUmlauts`
#[wasm_bindgen(js_name = "match__foldUmlauts")]
#[must_use]
pub fn fold_umlauts(s: &str) -> String {
    kernel::fold_umlauts(s)
}

/// `match.ts` `queryWords`
#[wasm_bindgen(js_name = "match__queryWords")]
pub fn query_words(query: &str) -> Result<Array, JsValue> {
    kernel::query_words(query).iter().map(word_out).collect()
}

/// `match.ts` `withTypos`
#[wasm_bindgen(js_name = "match__withTypos")]
pub fn with_typos(words: &JsValue) -> Result<Array, JsValue> {
    kernel::with_typos(&words_in(words)?)
        .iter()
        .map(word_out)
        .collect()
}

/// `match.ts` `oneEdit`
#[wasm_bindgen(js_name = "match__oneEdit")]
#[must_use]
pub fn one_edit(a: &str, b: &str) -> bool {
    kernel::one_edit(&units(a), &units(b))
}

/// `match.ts` `folded`
#[wasm_bindgen(js_name = "match__folded")]
pub fn folded(text: &str) -> Result<JsValue, JsValue> {
    let f = kernel::folded(text);
    object(&[
        ("plain", js_text(&f.plain)),
        (
            "umlauts",
            f.umlauts.as_deref().map_or(JsValue::NULL, js_text),
        ),
    ])
}

/// `match.ts` `countHits`
#[wasm_bindgen(js_name = "match__countHits")]
pub fn count_hits(
    t: &JsValue,
    words: &JsValue,
    cap: Option<f64>,
    from: Option<f64>,
    umlaut_from: Option<f64>,
) -> Result<f64, JsValue> {
    Ok(kernel::count_hits(
        &folded_in(t)?,
        &words_in(words)?,
        cap.unwrap_or(99.0),
        from.unwrap_or(0.0),
        umlaut_from.unwrap_or(0.0),
    ))
}

/// `match.ts` `hasAll`
#[wasm_bindgen(js_name = "match__hasAll")]
pub fn has_all(text: &str, words: &JsValue) -> Result<bool, JsValue> {
    Ok(kernel::has_all(text, &words_in(words)?))
}

/// `match.ts` `hasAny`
#[wasm_bindgen(js_name = "match__hasAny")]
pub fn has_any(text: &str, words: &JsValue) -> Result<bool, JsValue> {
    Ok(kernel::has_any(text, &words_in(words)?))
}

/// `match.ts` `ranges`
#[wasm_bindgen(js_name = "match__ranges")]
pub fn ranges(text: &str, words: &JsValue) -> Result<Array, JsValue> {
    Ok(kernel::ranges(text, &words_in(words)?)
        .into_iter()
        .map(|(a, b)| {
            #[expect(clippy::cast_precision_loss, reason = "places in a text")]
            let pair = Array::of2(&(a as f64).into(), &(b as f64).into());
            JsValue::from(pair)
        })
        .collect())
}
