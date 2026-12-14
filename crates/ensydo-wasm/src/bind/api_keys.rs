//! `api-keys.ts`, on `ensydo-kernel`'s `api_keys`. The flows call the engine (the WASM
//! `SyncEngine`, or any object with its `newApiKey` and `apiKeyName`) and the shell's `ApiKeysApi`
//! through JS, as the TS does.

use ensydo_kernel::api_keys::api_key_name;
use js_sys::{Array, Promise};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

use crate::convert::{call, get, object, promise};

/// Awaits `object[name](...args)`.
async fn await_call(object: &JsValue, name: &str, args: &[&JsValue]) -> Result<JsValue, JsValue> {
    JsFuture::from(Promise::resolve(&call(object, name, args)?)).await
}

/// `api-keys.ts` `addApiKey`: `{ id, apiKey }`.
#[wasm_bindgen(js_name = "api_keys__addApiKey")]
pub fn add_api_key(engine: JsValue, api: JsValue, name: &str) -> Promise {
    let name = api_key_name(name);
    promise(async move {
        let made = await_call(&engine, "newApiKey", &[&name.into()]).await?;
        let api_key = get(&made, "apiKey")?;
        // `{ apiKey, ...key }`: every other key, in its order.
        let key = js_sys::Object::new();
        for entry in js_sys::Object::entries(&made.clone().into()).iter() {
            let pair = Array::from(&entry);
            if pair.get(0).as_string().as_deref() != Some("apiKey") {
                js_sys::Reflect::set(&key, &pair.get(0), &pair.get(1))?;
            }
        }
        let key: JsValue = key.into();
        await_call(&api, "create", &[&key]).await?;
        object(&[("id", get(&key, "id")?), ("apiKey", api_key)])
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
