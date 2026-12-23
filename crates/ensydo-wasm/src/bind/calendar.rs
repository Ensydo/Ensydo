//! `calendar.ts`, on `ensydo-kernel`'s `calendar`. A file's TZIDs are read through `Intl`
//! (`host::named_zone`), floating times and all-day dates in the host's zone; `toIcs`'s `now`
//! defaults to the host's clock.
#![expect(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen takes JS values by value"
)]

use std::collections::BTreeMap;
use std::sync::Arc;

use ensydo_kernel::calendar::{self, CalendarOccurrence, IcsEvent, ParsedCalendar, ZoneHost};
use ensydo_kernel::quickadd::Zone;
use serde::Deserialize;
use wasm_bindgen::prelude::*;

use crate::convert::{error, from_js, int, to_js};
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
    let ParsedCalendar {
        name,
        color,
        occurrences,
    } = parsed;
    let out = to_js(&ParsedCalendar {
        name,
        color,
        occurrences: vec![],
    })?;
    js_sys::Reflect::set(&out, &"occurrences".into(), &shared(&occurrences)?.into())?;
    Ok(out)
}

/// The occurrences as JS objects. Those of one event hold the same values (strings, arrays and
/// objects, as in calendar.ts), so its texts and details are there once.
fn shared(list: &[CalendarOccurrence]) -> Result<js_sys::Array, JsValue> {
    let out = js_sys::Array::new();
    // The first occurrence of each event in JS
    let mut events: BTreeMap<*const calendar::CalendarEvent, js_sys::Object> = BTreeMap::new();
    for o in list {
        let event = Arc::as_ptr(&o.event);
        let Some(first) = events.get(&event) else {
            let js = js_sys::Object::from(to_js(o)?);
            out.push(&js);
            events.insert(event, js);
            continue;
        };
        let js = js_sys::Object::assign(&js_sys::Object::new(), first);
        for (name, value) in [
            ("key", JsValue::from_str(&o.key)),
            ("start", to_js(&o.start)?),
            ("end", to_js(&o.end)?),
        ] {
            js_sys::Reflect::set(&js, &name.into(), &value)?;
        }
        out.push(&js);
    }
    Ok(out)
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
