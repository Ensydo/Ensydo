//! `hlc.ts`, on `ensydo-kernel`'s `hlc`.

use ensydo_kernel::hlc::{HlcError, HlcParts};
use serde::{Deserialize, Serialize};
use tsify::{Ts, Tsify};
use wasm_bindgen::prelude::*;

use crate::host;

/// `hlc.ts` `HlcParts`, as a JS object.
#[derive(Tsify, Serialize, Deserialize)]
pub struct Parts {
    wall: f64,
    counter: f64,
    device: String,
}

fn error(e: &HlcError) -> JsError {
    JsError::new(&e.to_string())
}

/// `formatHlc`
#[wasm_bindgen(js_name = "hlc__formatHlc")]
#[expect(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen takes JS values by value"
)]
pub fn format_hlc(parts: Ts<Parts>) -> Result<String, JsError> {
    let parts: Parts = parts.to_rust()?;
    Ok(ensydo_kernel::hlc::format_hlc(&HlcParts {
        wall: host::ms_u64(parts.wall)?,
        counter: host::ms_u64(parts.counter)?,
        device: parts.device,
    }))
}

/// `parseHlc`
#[wasm_bindgen(js_name = "hlc__parseHlc")]
pub fn parse_hlc(ts: &str) -> Result<Ts<Parts>, JsError> {
    let p = ensydo_kernel::hlc::parse_hlc(ts).map_err(|e| error(&e))?;
    #[expect(
        clippy::cast_precision_loss,
        reason = "at most 36^9 and 36^3, exact in an f64"
    )]
    Ok(Parts {
        wall: p.wall as f64,
        counter: p.counter as f64,
        device: p.device,
    }
    .into_ts()?)
}

/// `isHlc`: `now` defaults to the host's clock.
#[wasm_bindgen(js_name = "hlc__isHlc")]
pub fn is_hlc(ts: &JsValue, now: Option<f64>) -> Result<bool, JsError> {
    let now = host::ms(now.unwrap_or_else(host::now))?;
    Ok(ts
        .as_string()
        .is_some_and(|ts| ensydo_kernel::hlc::is_hlc(&ts, now)))
}

/// `compareHlc`
#[wasm_bindgen(js_name = "hlc__compareHlc")]
#[must_use]
pub fn compare_hlc(a: &str, b: &str) -> i8 {
    ensydo_kernel::hlc::compare_hlc(a, b)
}

/// `Hlc`: the clock is a JS function, the host's when none is given.
#[wasm_bindgen(js_name = "hlc__Hlc")]
pub struct Hlc {
    inner: ensydo_kernel::hlc::Hlc,
    clock: Option<js_sys::Function>,
}

#[wasm_bindgen(js_class = "hlc__Hlc")]
impl Hlc {
    /// `new Hlc(device, clock?)`
    #[wasm_bindgen(constructor)]
    pub fn new(device: &str, clock: Option<js_sys::Function>) -> Result<Self, JsError> {
        Ok(Self {
            inner: ensydo_kernel::hlc::Hlc::new(device).map_err(|e| error(&e))?,
            clock,
        })
    }

    /// The clock's time; what a clock throws is thrown on as it is.
    fn physical(&self) -> Result<u64, JsValue> {
        let t = match &self.clock {
            Some(clock) => clock
                .call0(&JsValue::UNDEFINED)?
                .as_f64()
                .ok_or_else(|| JsError::new("the clock returned no number"))?,
            None => host::now(),
        };
        Ok(host::ms_u64(t)?)
    }

    /// `Hlc.device`
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn device(&self) -> String {
        self.inner.device().to_owned()
    }

    /// `Hlc.now()`
    pub fn now(&mut self) -> Result<String, JsValue> {
        let t = self.physical()?;
        Ok(self.inner.now(t))
    }

    /// `Hlc.after(previous)`
    pub fn after(&mut self, previous: &str) -> Result<String, JsValue> {
        let t = self.physical()?;
        Ok(self.inner.after(previous, t).map_err(|e| error(&e))?)
    }

    /// `Hlc.latest()`
    #[must_use]
    pub fn latest(&self) -> Option<String> {
        self.inner.latest()
    }

    /// `Hlc.receive(remote)`
    pub fn receive(&mut self, remote: &str) -> Result<(), JsValue> {
        // As the TS: a bad timestamp throws before the clock is read.
        ensydo_kernel::hlc::parse_hlc(remote).map_err(|e| error(&e))?;
        let t = self.physical()?;
        Ok(self.inner.receive(remote, t).map_err(|e| error(&e))?)
    }
}
