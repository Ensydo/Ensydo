//! Shopping lists: `ensydo-kernel`'s `repo::shopping`.

use std::rc::Rc;

use ensydo_kernel::repo::shopping;
use ensydo_kernel::shopping::Words;
use wasm_bindgen::prelude::*;

use super::repo::{on, run, strings_out, time_ms};
use super::sync::SyncEngineJs;
use crate::convert::{json_in, json_out};

/// `setShoppingWords(engine, words, german)`: the word list's text.
#[wasm_bindgen(js_name = "repo_shopping__setShoppingWords")]
pub fn set_shopping_words(engine: &SyncEngineJs, words: &str, german: bool) {
    engine
        .engine()
        .set_shopping_words(Rc::new(Words::parse(words)), german);
}

/// `sortShopping(engine, listId?)`
#[wasm_bindgen(js_name = "repo_shopping__sortShopping")]
pub fn sort_shopping(engine: &SyncEngineJs, list_id: Option<String>) -> js_sys::Promise {
    run(engine, |e| async move {
        let n = shopping::sort_shopping(&e, list_id.as_deref())
            .await
            .map_err(on(&e))?;
        #[expect(
            clippy::cast_precision_loss,
            reason = "a count of records, far below 2^53"
        )]
        Ok(JsValue::from(n as f64))
    })
}

/// `turnOnShopping(engine, listId)`: what it did, for `undoShoppingOn`.
#[wasm_bindgen(js_name = "repo_shopping__turnOnShopping")]
pub fn turn_on_shopping(engine: &SyncEngineJs, list_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let done = shopping::turn_on_shopping(&e, &list_id)
            .await
            .map_err(on(&e))?;
        Ok(json_out(&done).unwrap_or(JsValue::NULL))
    })
}

/// `undoShoppingOn(engine, listId, done, now?)`
#[wasm_bindgen(js_name = "repo_shopping__undoShoppingOn")]
pub fn undo_shopping_on(
    engine: &SyncEngineJs,
    list_id: String,
    done: &JsValue,
    now: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let (done, now) = (json_in(done)?, time_ms(now));
    Ok(run(engine, |e| async move {
        shopping::undo_shopping_on(&e, &list_id, &done, now)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `turnOffShopping(engine, listId)`
#[wasm_bindgen(js_name = "repo_shopping__turnOffShopping")]
pub fn turn_off_shopping(engine: &SyncEngineJs, list_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        shopping::turn_off_shopping(&e, &list_id)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `undoShoppingOff(engine, listId)`
#[wasm_bindgen(js_name = "repo_shopping__undoShoppingOff")]
pub fn undo_shopping_off(engine: &SyncEngineJs, list_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        shopping::undo_shopping_off(&e, &list_id)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `oftenBought(engine, listId)`
#[wasm_bindgen(js_name = "repo_shopping__oftenBought")]
pub fn often_bought(engine: &SyncEngineJs, list_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let titles = shopping::often_bought(&e, &list_id).await.map_err(on(&e))?;
        Ok(strings_out(&titles))
    })
}
