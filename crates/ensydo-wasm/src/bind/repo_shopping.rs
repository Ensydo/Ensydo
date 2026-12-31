//! Shopping lists: `ensydo-kernel`'s `repo::shopping`.

use ensydo_kernel::repo::shopping;
use ensydo_kernel::shopping::{Words, word_list};
use wasm_bindgen::prelude::*;

use super::repo::{on, run, strings_out, time_ms};
use super::sync::SyncEngineJs;
use crate::convert::{json_in, json_out};

/// `setShoppingWords(engine, words, german)`: the word list's text.
#[wasm_bindgen(js_name = "repo_shopping__setShoppingWords")]
pub fn set_shopping_words(engine: &SyncEngineJs, words: &str, german: bool) {
    let words = Words::parse(words);
    engine.engine().set_german(german);
    engine.engine().set_shopping_words(word_list(|| words));
}

/// `sortShopping(engine, listId?)`
#[wasm_bindgen(js_name = "repo_shopping__sortShopping")]
pub fn sort_shopping(engine: &SyncEngineJs, list_id: Option<String>) -> js_sys::Promise {
    run(engine, |e| async move {
        let n = match &list_id {
            Some(id) => shopping::sort_list(&e, id).await,
            None => shopping::sort_shopping(&e).await,
        }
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

/// `turnOffShopping(engine, listId, now?)`: what it did, for `undoShoppingOff`.
#[wasm_bindgen(js_name = "repo_shopping__turnOffShopping")]
pub fn turn_off_shopping(engine: &SyncEngineJs, list_id: String, now: &JsValue) -> js_sys::Promise {
    let now = time_ms(now);
    run(engine, |e| async move {
        let done = shopping::turn_off_shopping(&e, &list_id, now)
            .await
            .map_err(on(&e))?;
        Ok(json_out(&done).unwrap_or(JsValue::NULL))
    })
}

/// `undoShoppingOff(engine, listId, done)`
#[wasm_bindgen(js_name = "repo_shopping__undoShoppingOff")]
pub fn undo_shopping_off(
    engine: &SyncEngineJs,
    list_id: String,
    done: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let done = json_in(done)?;
    Ok(run(engine, |e| async move {
        shopping::undo_shopping_off(&e, &list_id, &done)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `oftenBought(engine, listId)`
#[wasm_bindgen(js_name = "repo_shopping__oftenBought")]
pub fn often_bought(engine: &SyncEngineJs, list_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let titles = shopping::often_bought(&e, &list_id).await.map_err(on(&e))?;
        Ok(strings_out(&titles))
    })
}

/// `buyAgain(engine, listId, title)`: the item's id.
#[wasm_bindgen(js_name = "repo_shopping__buyAgain")]
pub fn buy_again(engine: &SyncEngineJs, list_id: String, title: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let id = shopping::buy_again(&e, &list_id, &title)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::from(id))
    })
}
