//! `api-keys.ts`, on `ensydo-kernel`'s `api_keys`. `addApiKey` is the kernel's flow on the WASM
//! `SyncEngine`; `apiKeys` calls the engine (or any object with its `apiKeyName`) and the shell's
//! `ApiKeysApi` through JS, as the TS does.

use js_sys::{Array, Promise};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

use super::account::with_engine;
use super::sync::SyncEngineJs;
use crate::convert::{call, get, object, promise};

/// Awaits `object[name](...args)`.
async fn await_call(object: &JsValue, name: &str, args: &[&JsValue]) -> Result<JsValue, JsValue> {
    JsFuture::from(Promise::resolve(&call(object, name, args)?)).await
}

/// `api-keys.ts` `addApiKey`: `{ id, apiKey }`, the kernel's [`add_api_key`] with the TS
/// `ApiKeysApi` (the account binding's [`JsApi`]).
#[wasm_bindgen(js_name = "api_keys__addApiKey")]
pub fn add_api_key(engine: &SyncEngineJs, api: JsValue, name: String) -> Promise {
    with_engine(engine, api, |e, api| async move {
        let (id, api_key) = ensydo_kernel::api_keys::add_api_key(&e, api.as_ref(), &name).await?;
        object(&[("id", id.into()), ("apiKey", api_key.as_str().into())])
            .map_err(|err| api.keep(err))
    })
}

/// `api-keys.ts` `apiKeys`: the user's keys with their names, oldest first.
#[wasm_bindgen(js_name = "api_keys__apiKeys")]
pub fn api_keys(engine: JsValue, api: JsValue) -> Promise {
    promise(async move {
        let list = Array::from(&await_call(&api, "list", &[]).await?);
        // `Promise.all`: every name asked for at once.
        let names = Array::new();
        for k in list.iter() {
            names.push(&Promise::resolve(&call(
                &engine,
                "apiKeyName",
                &[&get(&k, "id")?, &get(&k, "name")?],
            )?));
        }
        let names = Array::from(&JsFuture::from(Promise::all(&names)).await?);
        let out = Array::new();
        for (k, name) in list.iter().zip(names.iter()) {
            // `{ ...k, name }`
            let copy = js_sys::Object::assign(&js_sys::Object::new(), &k.clone().into());
            js_sys::Reflect::set(&copy, &"name".into(), &name)?;
            out.push(&copy);
        }
        Ok(out.into())
    })
}
