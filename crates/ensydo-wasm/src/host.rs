//! What the TS core reads from its host (`packages/core/src/host.ts`) and the kernel takes as
//! inputs: the time. The shim installs the core's host module (`installHost`), so a test's
//! `setHost` reaches the Rust ports too.

use std::cell::RefCell;

use wasm_bindgen::prelude::*;

thread_local! {
    /// `packages/core/src/host.ts`, once installed.
    static HOST: RefCell<Option<JsValue>> = const { RefCell::new(None) };
}

/// Hands the kernel the core's host module (`packages/core/src/host.ts`): its `currentTime` is
/// the clock from then on. Without one, the clock is `Date.now()`.
#[wasm_bindgen(js_name = "installHost")]
pub fn install_host(host: JsValue) {
    HOST.with(|h| *h.borrow_mut() = Some(host));
}

/// Calls the host module's function `name` without arguments.
fn call(name: &str) -> Option<JsValue> {
    HOST.with(|h| {
        let host = h.borrow();
        let f: js_sys::Function = js_sys::Reflect::get(host.as_ref()?, &name.into())
            .ok()?
            .dyn_into()
            .ok()?;
        f.call0(&JsValue::UNDEFINED).ok()
    })
}

/// The largest integer a JS number holds exactly (`Number.MAX_SAFE_INTEGER`).
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

/// The host's clock in ms: `currentTime()`, else `Date.now()` (fake timers move both).
pub fn now() -> f64 {
    call("currentTime")
        .and_then(|t| t.as_f64())
        .unwrap_or_else(js_sys::Date::now)
}

/// A time in ms from JS as an integer; anything else (NaN, a fraction, past 2^53) is an error.
pub fn ms(value: f64) -> Result<i64, JsError> {
    if !value.is_finite() || value.abs() > MAX_SAFE || value.fract() != 0.0 {
        return Err(JsError::new(&format!("not a time in ms: {value}")));
    }
    #[expect(
        clippy::cast_possible_truncation,
        reason = "an integer within ±2^53, checked above"
    )]
    Ok(value as i64)
}

/// A time in ms from JS that can't be before 1970.
pub fn ms_u64(value: f64) -> Result<u64, JsError> {
    u64::try_from(ms(value)?).map_err(|_| JsError::new(&format!("not a time since 1970: {value}")))
}
