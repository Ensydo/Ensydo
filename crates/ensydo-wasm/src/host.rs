//! What the TS core reads from its host (`packages/core/src/host.ts`) and the kernel takes as
//! inputs: the time and random bytes. The shim installs the core's host module (`installHost`), so a test's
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
    call1(name, &JsValue::UNDEFINED)
}

/// Calls the host module's function `name` with one argument.
fn call1(name: &str, arg: &JsValue) -> Option<JsValue> {
    HOST.with(|h| {
        let host = h.borrow();
        let f: js_sys::Function = js_sys::Reflect::get(host.as_ref()?, &name.into())
            .ok()?
            .dyn_into()
            .ok()?;
        f.call1(&JsValue::UNDEFINED, arg).ok()
    })
}

/// The host's random bytes (`randomBytes(n)`, which a test's `setHost` may seed), as the kernel's
/// [`Random`](ensydo_kernel::random::Random): what libsodium's `randombytes_buf` is in TS.
pub struct HostRandom;

impl ensydo_kernel::random::Random for HostRandom {
    fn fill(&mut self, dest: &mut [u8]) {
        let n = u32::try_from(dest.len()).unwrap_or(u32::MAX);
        let from_host = call1("randomBytes", &JsValue::from(n))
            .and_then(|b| b.dyn_into::<js_sys::Uint8Array>().ok())
            .filter(|b| b.length() == n);
        match from_host {
            Some(b) => b.copy_to(dest),
            // No host installed: the platform's source, as host.ts's own default.
            None => {
                for chunk in dest.chunks_mut(65_536) {
                    let view = js_sys::Uint8Array::new_with_length(
                        u32::try_from(chunk.len()).unwrap_or(65_536),
                    );
                    let crypto = js_sys::Reflect::get(&js_sys::global(), &"crypto".into());
                    if let Ok(crypto) = crypto {
                        let _ = crate::convert::call(&crypto, "getRandomValues", &[&view]);
                    }
                    view.copy_to(chunk);
                }
            }
        }
    }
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
