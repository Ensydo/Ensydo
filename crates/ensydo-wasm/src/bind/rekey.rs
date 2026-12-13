//! `rekey.ts`, and the ID shapes it reads from `protocol.ts`, on `ensydo-kernel`'s `rekey`.

use ensydo_kernel::merge::Obj;
use ensydo_kernel::rekey::{self as r, CanonicalId, ListIdKeys, ListKey, RekeyContext};
use wasm_bindgen::prelude::*;

use crate::convert::{call, get, json_in, key_error, opt_bytes, plain, promise, resolve};

/// `protocol.ts` `isLegacyDerivedId`
#[wasm_bindgen(js_name = "protocol__isLegacyDerivedId")]
pub fn is_legacy_derived_id(id: &str) -> bool {
    r::is_legacy_derived_id(id)
}

/// `protocol.ts` `isOldKeyedId`
#[wasm_bindgen(js_name = "protocol__isOldKeyedId")]
pub fn is_old_keyed_id(id: &str) -> bool {
    r::is_old_keyed_id(id)
}

/// `protocol.ts` `isOldDerivedId`
#[wasm_bindgen(js_name = "protocol__isOldDerivedId")]
pub fn is_old_derived_id(id: &str) -> bool {
    r::is_old_derived_id(id)
}

/// A record's payload, `None` for `null` or anything that isn't an object.
fn payload_of(record: &JsValue) -> Result<Option<Obj>, JsValue> {
    let p = get(record, "payload")?;
    if !p.is_object() {
        return Ok(None);
    }
    Ok(json_in(&p)?.as_object().cloned())
}

/// `mayNeedRekey({ id, payload })`
#[wasm_bindgen(js_name = "rekey__mayNeedRekey")]
pub fn may_need_rekey(record: &JsValue) -> Result<bool, JsValue> {
    let id = get(record, "id")?.as_string().unwrap_or_default();
    Ok(r::may_need_rekey(&id, payload_of(record)?.as_ref()))
}

/// `RekeyContext.listIdKey`, the JS callback.
struct JsListKeys(JsValue, std::cell::RefCell<Option<JsValue>>);

impl ListIdKeys for JsListKeys {
    async fn list_id_key(&self, list_id: &str) -> Option<ListKey> {
        // What the callback throws or rejects with goes to `canonical_id`'s caller (`failed`).
        let key = match call(&self.0, "listIdKey", &[&list_id.into()]) {
            Ok(p) => resolve(p).await,
            Err(e) => Err(e),
        };
        match key {
            Ok(key) => opt_bytes(&key).map(ListKey::new),
            Err(e) => {
                self.1.borrow_mut().get_or_insert(e);
                None
            }
        }
    }
}

/// `canonicalId(ctx, { spaceId, id, payload })`: the ID, `null` or `'drop'`.
#[wasm_bindgen(js_name = "rekey__canonicalId")]
pub fn canonical_id(ctx: JsValue, record: JsValue) -> js_sys::Promise {
    promise(async move {
        let text = |o: &JsValue, name: &str| -> Result<String, JsValue> {
            Ok(get(o, name)?.as_string().unwrap_or_default())
        };
        let personal_space = text(&ctx, "personalSpace")?;
        let id_key = opt_bytes(&get(&ctx, "idKey")?).ok_or_else(|| plain("no idKey"))?;
        let old_id_key = opt_bytes(&get(&ctx, "oldIdKey")?).ok_or_else(|| plain("no oldIdKey"))?;
        let epoch = get(&ctx, "epoch")?.as_string();
        let list_keys = JsListKeys(ctx.clone(), std::cell::RefCell::new(None));
        let rc = RekeyContext {
            personal_space: &personal_space,
            id_key: &id_key,
            old_id_key: &old_id_key,
            epoch: epoch.as_deref(),
            list_keys: &list_keys,
        };
        let space_id = text(&record, "spaceId")?;
        let id = text(&record, "id")?;
        let payload = payload_of(&record)?.unwrap_or_default();
        let result = r::canonical_id(&rc, &space_id, &id, &payload).await;
        if let Some(e) = list_keys.1.borrow_mut().take() {
            return Err(e);
        }
        Ok(match result.map_err(key_error)? {
            CanonicalId::NotRekeyed => JsValue::NULL,
            CanonicalId::Drop => "drop".into(),
            CanonicalId::To(id) => id.into(),
        })
    })
}
