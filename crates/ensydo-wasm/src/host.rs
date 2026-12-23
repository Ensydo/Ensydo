//! What the kernel takes from its host (`packages/kernel/src/shell/host.ts`) as inputs: the time,
//! its zone and random bytes. @ensydo/kernel installs the host module (`installHost`), so a test's
//! `setHost` reaches the kernel.

use std::cell::RefCell;
use std::collections::BTreeMap;

use ensydo_kernel::quickadd::{Offsets, Zone};
use wasm_bindgen::prelude::*;

thread_local! {
    /// `packages/kernel/src/shell/host.ts`, once installed.
    static HOST: RefCell<Option<JsValue>> = const { RefCell::new(None) };
}

/// Hands the kernel the host module (`packages/kernel/src/shell/host.ts`): its `currentTime` is the
/// clock from then on. Without one, the clock is `Date.now()`.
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
                    let filled = js_sys::Reflect::get(&js_sys::global(), &"crypto".into())
                        .and_then(|c| crate::convert::call(&c, "getRandomValues", &[&view]));
                    if filled.is_err() {
                        wasm_bindgen::throw_str("no random source");
                    }
                    view.copy_to(chunk);
                }
            }
        }
    }
}

/// The host's IANA time zone: `timeZone()`, else the one `Intl` resolves (the process's).
pub fn time_zone() -> String {
    call("timeZone")
        .and_then(|z| z.as_string())
        .or_else(|| {
            let options =
                js_sys::Intl::DateTimeFormat::new(&js_sys::Array::new(), &js_sys::Object::new())
                    .resolved_options();
            js_sys::Reflect::get(&options, &"timeZone".into())
                .ok()?
                .as_string()
        })
        .unwrap_or_else(|| "UTC".to_owned())
}

thread_local! {
    /// The zone last asked for, by name: its formatter and the offsets read so far.
    static ZONE: RefCell<Option<(String, Zone)>> = const { RefCell::new(None) };
}

/// The host's time zone, its offsets read from `Intl` (no zone data in the WASM).
pub fn zone() -> Zone {
    let name = time_zone();
    ZONE.with(|z| {
        let mut z = z.borrow_mut();
        if let Some((n, zone)) = z.as_ref()
            && *n == name
        {
            return zone.clone();
        }
        let zone = Zone::new(IntlZone::new(&name));
        *z = Some((name, zone.clone()));
        zone
    })
}

thread_local! {
    /// Zones asked for by name in lower case (`named_zone`), None for names `Intl` doesn't know.
    static NAMED: RefCell<BTreeMap<String, Option<Zone>>> = const { RefCell::new(BTreeMap::new()) };
}

/// The IANA zone `name` as `Intl` knows it (any case), None when it doesn't: a calendar file's
/// TZID (`calendar.ts`).
pub fn named_zone(name: &str) -> Option<Zone> {
    let key = name.to_ascii_lowercase();
    NAMED.with(|n| {
        let mut named = n.borrow_mut();
        if let Some(zone) = named.get(&key) {
            return zone.clone();
        }
        let zone = IntlZone::formatter(name).map(|format| {
            Zone::new(IntlZone {
                format: Some(format),
                seen: RefCell::new(BTreeMap::new()),
            })
        });
        // A bound on what a long-lived page keeps: a calendar names a handful
        if named.len() > 256 {
            named.clear();
        }
        named.insert(key, zone.clone());
        zone
    })
}

/// A zone's offsets from an `Intl.DateTimeFormat` in it (UTC when the host doesn't know it),
/// each instant's read once.
struct IntlZone {
    format: Option<js_sys::Intl::DateTimeFormat>,
    /// Offsets read, by instant in whole seconds (an offset changes on a second at most)
    seen: RefCell<BTreeMap<i64, f64>>,
}

impl IntlZone {
    fn new(name: &str) -> Self {
        Self {
            format: Self::formatter(name).or_else(|| Self::formatter("UTC")),
            seen: RefCell::new(BTreeMap::new()),
        }
    }

    /// A formatter in `zone`, None when `Intl` doesn't know it
    fn formatter(zone: &str) -> Option<js_sys::Intl::DateTimeFormat> {
        let options = js_sys::Object::new();
        for (k, v) in [
            ("timeZone", zone),
            ("hourCycle", "h23"),
            ("era", "short"),
            ("year", "numeric"),
            ("month", "numeric"),
            ("day", "numeric"),
            ("hour", "numeric"),
            ("minute", "numeric"),
            ("second", "numeric"),
        ] {
            js_sys::Reflect::set(&options, &k.into(), &v.into()).ok()?;
        }
        let intl = js_sys::Reflect::get(&js_sys::global(), &"Intl".into()).ok()?;
        let ctor: js_sys::Function = js_sys::Reflect::get(&intl, &"DateTimeFormat".into())
            .ok()?
            .dyn_into()
            .ok()?;
        // `construct`, not `DateTimeFormat::new`: an unknown zone throws a RangeError.
        js_sys::Reflect::construct(&ctor, &js_sys::Array::of2(&"en-US".into(), &options))
            .ok()?
            .dyn_into()
            .ok()
    }
}

impl Offsets for IntlZone {
    fn offset_ms(&self, t: f64) -> f64 {
        #[expect(
            clippy::cast_possible_truncation,
            reason = "the kernel clamps `t` to ±8.64e15 ms"
        )]
        let second = (t / 1000.0).floor() as i64;
        if let Some(&o) = self.seen.borrow().get(&second) {
            return o;
        }
        let o = self.read(t);
        let mut seen = self.seen.borrow_mut();
        // A bound on what a long-lived zone keeps
        if seen.len() > 4096 {
            seen.clear();
        }
        seen.insert(second, o);
        o
    }
}

impl IntlZone {
    /// The offset at `t`, from the formatter
    fn read(&self, t: f64) -> f64 {
        let Some(format) = &self.format else {
            return 0.0;
        };
        let parts = format.format_to_parts(&js_sys::Date::new(&t.into()));
        let (mut f, mut bc) = ([0.0_f64; 6], false);
        for part in parts.iter() {
            let get = |k: &str| js_sys::Reflect::get(&part, &k.into()).ok()?.as_string();
            let (Some(kind), Some(value)) = (get("type"), get("value")) else {
                continue;
            };
            let slot = match kind.as_str() {
                "era" => {
                    bc = value.starts_with('B');
                    continue;
                }
                "year" => 0,
                "month" => 1,
                "day" => 2,
                "hour" => 3,
                "minute" => 4,
                "second" => 5,
                _ => continue,
            };
            if let (Some(v), Ok(n)) = (f.get_mut(slot), value.parse::<f64>()) {
                *v = n;
            }
        }
        let [y, mo, d, h, mi, s] = f;
        let y = if bc { 1.0 - y } else { y };
        let local =
            days_from_civil(y, mo, d) * 86_400_000.0 + ((h * 60.0 + mi) * 60.0 + s) * 1000.0;
        local - (t - t.rem_euclid(1000.0))
    }
}

/// Days since 1970-01-01 of a proleptic Gregorian date (month 1–12)
fn days_from_civil(y: f64, m: f64, d: f64) -> f64 {
    let y = if m <= 2.0 { y - 1.0 } else { y };
    let era = (y / 400.0).floor();
    let yoe = y - era * 400.0;
    let mp = (m + 9.0) % 12.0;
    let doy = ((153.0 * mp + 2.0) / 5.0).floor() + d - 1.0;
    let doe = yoe * 365.0 + (yoe / 4.0).floor() - (yoe / 100.0).floor() + doy;
    era * 146_097.0 + doe - 719_468.0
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
