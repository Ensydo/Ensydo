//! What the TS core reads from its host and the kernel takes as inputs: the time.

use wasm_bindgen::JsError;

/// The largest integer a JS number holds exactly (`Number.MAX_SAFE_INTEGER`).
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

/// The host's clock in ms, as `Date.now()` (fake timers in a test move it too).
pub fn now() -> f64 {
    js_sys::Date::now()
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
