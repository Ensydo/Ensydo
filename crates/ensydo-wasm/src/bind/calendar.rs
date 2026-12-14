//! `calendar.ts`, on `ensydo-kernel`'s `calendar`. A file's TZIDs are read through `Intl`
//! (`host::named_zone`), floating times and all-day dates in the host's zone; `toIcs`'s `now`
//! defaults to the host's clock.
#![expect(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen takes JS values by value"
)]

use std::collections::BTreeMap;

use ensydo_kernel::calendar::{self, IcsEvent, ParsedCalendar, ZoneHost};
use ensydo_kernel::quickadd::Zone;
use serde::Deserialize;
use wasm_bindgen::prelude::*;

use crate::convert::{error, from_js, get, int, plain, to_js};
use crate::host;

/// The zones `Intl` knows, and the host's own
struct Intl;

impl ZoneHost for Intl {
    fn named(&self, name: &str) -> Option<Zone> {
        host::named_zone(name)
    }
    fn local(&self) -> Zone {
        host::zone()
    }
}

/// `{ from, to }`
#[derive(Deserialize)]
struct Window {
    from: f64,
    to: f64,
}

/// `{ maxOccurrences? }`
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Options {
    max_occurrences: Option<f64>,
}

/// `parseCalendar`
#[wasm_bindgen(js_name = "calendar__parseCalendar")]
pub fn parse_calendar(ics: &str, window: JsValue, opts: JsValue) -> Result<JsValue, JsValue> {
    let window: Window = from_js(window)?;
    let opts: Options = if opts.is_undefined() || opts.is_null() {
        Options::default()
    } else {
        from_js(opts)?
    };
    let max = match opts.max_occurrences {
        Some(m) => int(m)?,
        None => 5000,
    };
    let parsed = calendar::parse_calendar(ics, window.from, window.to, max, &Intl)
        .map_err(|e| error("CalendarParseError", &e.to_string()))?;
    let out = to_js(&parsed)?;
    share_details(&parsed, &get(&out, "occurrences")?)?;
    Ok(out)
}

/// What a series' occurrences share in calendar.ts, as the same JS values: the first
/// occurrence's, set on the others of its series
fn share_details(parsed: &ParsedCalendar, list: &JsValue) -> Result<(), JsValue> {
    const SHARED: [&str; 6] = [
        "declinedBy",
        "organizer",
        "attendees",
        "geo",
        "attachments",
        "alarms",
    ];
    let mut first: BTreeMap<usize, JsValue> = BTreeMap::new();
    for (i, o) in parsed.occurrences.iter().enumerate() {
        let index = u32::try_from(i).map_err(|_| plain("too many occurrences"))?;
        let js = js_sys::Reflect::get_u32(list, index)?;
        match first.get(&o.series) {
            Some(shared) => {
                for name in SHARED {
                    js_sys::Reflect::set(&js, &name.into(), &get(shared, name)?)?;
                }
            }
            None => {
                first.insert(o.series, js);
            }
        }
    }
    Ok(())
}

/// `toIcs`
#[wasm_bindgen(js_name = "calendar__toIcs")]
pub fn to_ics(events: JsValue, now: JsValue) -> Result<String, JsValue> {
    let events: Vec<IcsEvent> = from_js(events)?;
    let now = now.as_f64().unwrap_or_else(host::now);
    Ok(calendar::to_ics(&events, now))
}

/// `zonedTimeToEpoch`
#[wasm_bindgen(js_name = "calendar__zonedTimeToEpoch")]
pub fn zoned_time_to_epoch(
    year: f64,
    month: f64,
    day: f64,
    hour: f64,
    minute: f64,
    second: f64,
    zone: &str,
) -> Result<JsValue, JsValue> {
    Ok(calendar::zoned_time_to_epoch(
        &Intl,
        int(year)?,
        int(month)?,
        int(day)?,
        int(hour)?,
        int(minute)?,
        int(second)?,
        zone,
    )
    .map_or(JsValue::NULL, JsValue::from_f64))
}
