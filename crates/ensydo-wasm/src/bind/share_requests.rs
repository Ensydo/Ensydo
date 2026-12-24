//! `share-requests.ts` on `ensydo-kernel`'s `share_requests`. The `ShareRequestApi` is the
//! account binding's [`JsApi`](super::account): what it throws reaches the caller as it is.

use ensydo_kernel::share_requests;
use wasm_bindgen::prelude::*;

use super::account::{alone_with, now_in, request_in, share_in, with_engine};
use super::sync::SyncEngineJs;

/// `acceptShareRequest(api, engine, request, now?, trusted?)`
#[wasm_bindgen(js_name = "share_requests__acceptShareRequest")]
pub fn accept_share_request(
    api: JsValue,
    engine: &SyncEngineJs,
    request: &JsValue,
    now: &JsValue,
    trusted: Option<String>,
) -> js_sys::Promise {
    let request = request_in(request);
    let now = now_in(now);
    with_engine(engine, api, |e, api| async move {
        let request = request.map_err(|err| api.keep(err))?;
        let now = now.map_err(|err| api.keep(err))?;
        #[expect(clippy::cast_precision_loss, reason = "times in ms stay below 2^53")]
        let now = now as f64;
        Ok(share_requests::accept_share_request(
            api.as_ref(),
            &e,
            &request,
            now,
            trusted.as_deref(),
        )
        .await?
        .into())
    })
}

/// `declineShareRequest(api, request)`
#[wasm_bindgen(js_name = "share_requests__declineShareRequest")]
pub fn decline_share_request(api: JsValue, request: &JsValue) -> js_sys::Promise {
    let request = request_in(request);
    alone_with(api, |api| async move {
        let request = request.map_err(|err| api.keep(err))?;
        Ok(
            share_requests::decline_share_request(api.as_ref(), &request)
                .await?
                .into(),
        )
    })
}

/// `expectedInvite(engine, share, now?)`
#[wasm_bindgen(js_name = "share_requests__expectedInvite")]
pub fn expected_invite(engine: &SyncEngineJs, share: &JsValue, now: &JsValue) -> js_sys::Promise {
    let share = share_in(share);
    let now = now_in(now);
    with_engine(engine, JsValue::UNDEFINED, |e, api| async move {
        let share = share.map_err(|err| api.keep(err))?;
        let now = now.map_err(|err| api.keep(err))?;
        Ok(share_requests::expected_invite(&e, &share, now)
            .await?
            .into())
    })
}

/// `expectedDone(engine, listId, from)`
#[wasm_bindgen(js_name = "share_requests__expectedDone")]
pub fn expected_done(engine: &SyncEngineJs, list_id: String, from: String) -> js_sys::Promise {
    with_engine(engine, JsValue::UNDEFINED, |e, _| async move {
        share_requests::expected_done(&e, &list_id, &from).await?;
        Ok(JsValue::UNDEFINED)
    })
}
