//! `history.ts`, on `ensydo-kernel`'s `history`: a task's and a list's log entries, when a
//! chunk of them is pushed, and reading them back (`historyEvents`, `HistoryIndex`).

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

use ensydo_kernel::history as h;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use crate::convert::{get, int, json_in, json_out};

fn obj(value: &JsValue) -> Result<Option<Obj>, JsValue> {
    if value.is_null() || value.is_undefined() {
        return Ok(None);
    }
    match json_in(value)? {
        Value::Object(o) => Ok(Some(o)),
        _ => Err(js_sys::TypeError::new("not a payload").into()),
    }
}

fn payload(value: &JsValue) -> Result<Obj, JsValue> {
    obj(value)?.ok_or_else(|| js_sys::TypeError::new("not a payload").into())
}

fn entries(value: &JsValue) -> Result<Vec<Value>, JsValue> {
    match json_in(value)? {
        Value::Array(a) => Ok(a),
        _ => Err(js_sys::TypeError::new("not a list of entries").into()),
    }
}

fn out(entries: Vec<Value>) -> Result<JsValue, JsValue> {
    json_out(&Value::Array(entries))
}

/// `itemEntries`
#[wasm_bindgen(js_name = "history__itemEntries")]
pub fn item_entries(
    id: &str,
    before: &JsValue,
    after: &JsValue,
    at: f64,
) -> Result<JsValue, JsValue> {
    out(h::item_entries(
        id,
        obj(before)?.as_ref(),
        &payload(after)?,
        int(at)?,
    ))
}

/// `listEntries`
#[wasm_bindgen(js_name = "history__listEntries")]
pub fn list_entries(
    id: &str,
    before: &JsValue,
    after: &JsValue,
    at: f64,
) -> Result<JsValue, JsValue> {
    out(h::list_entries(
        id,
        obj(before)?.as_ref(),
        &payload(after)?,
        int(at)?,
    ))
}

/// `withVia`: without a `via`, the same array back.
#[wasm_bindgen(js_name = "history__withVia")]
pub fn with_via(list: JsValue, via: &JsValue) -> Result<JsValue, JsValue> {
    let Some(via) = via.as_string().filter(|v| !v.is_empty()) else {
        return Ok(list);
    };
    out(h::with_via(entries(&list)?, Some(&via)))
}

/// `appendEntries`
#[wasm_bindgen(js_name = "history__appendEntries")]
pub fn append_entries(list: &JsValue, add: &JsValue) -> Result<JsValue, JsValue> {
    out(h::append_entries(&entries(list)?, &entries(add)?))
}

/// `chunkRipe`: `holdMs` defaults to `HISTORY_HOLD_MS`.
#[wasm_bindgen(js_name = "history__chunkRipe")]
pub fn chunk_ripe(p: &JsValue, now: f64, hold_ms: Option<f64>) -> Result<bool, JsValue> {
    let hold = match hold_ms {
        Some(ms) => int(ms)?,
        None => h::HISTORY_HOLD_MS,
    };
    Ok(h::chunk_ripe(&payload(p)?, int(now)?, hold))
}

/// `chunkOpen`
#[wasm_bindgen(js_name = "history__chunkOpen")]
pub fn chunk_open(p: &JsValue) -> Result<bool, JsValue> {
    Ok(h::chunk_open(&payload(p)?))
}

/// A record as reading history needs it (`id`, `spaceId`, `payload`); the rest left empty.
fn record_in(r: &JsValue) -> Result<LocalRecord, JsValue> {
    let text = |name: &str| -> Result<String, JsValue> {
        get(r, name)?.as_string().ok_or_else(|| {
            js_sys::TypeError::new(&format!("a record's {name} isn't a string")).into()
        })
    };
    Ok(LocalRecord {
        id: text("id")?,
        space_id: text("spaceId")?,
        key_id: String::new(),
        payload: obj(&get(r, "payload")?)?,
        seq: 0,
        dirty: false,
        rev: 0,
        synced: None,
        pending: None,
        sent: Vec::new(),
    })
}

/// Records from a JS iterable (an array, a Map's values).
fn records_in(records: &JsValue) -> Result<Vec<LocalRecord>, JsValue> {
    let Some(iter) = js_sys::try_iter(records)? else {
        return Err(js_sys::TypeError::new("records aren't iterable").into());
    };
    iter.map(|r| record_in(&r?)).collect()
}

/// What `opts.shared` threw, thrown once the kernel is done.
type Failed = Rc<RefCell<Option<JsValue>>>;

/// `HistoryOptions` from JS: `{ me, shared }`; what `shared` throws goes into `failed`.
fn options_in(opts: &JsValue, failed: &Failed) -> Result<h::HistoryOptions, JsValue> {
    let me = get(opts, "me")?.as_string().unwrap_or_default();
    let shared: js_sys::Function = get(opts, "shared")?
        .dyn_into()
        .map_err(|_| js_sys::TypeError::new("opts.shared isn't a function"))?;
    let failed = failed.clone();
    Ok(h::HistoryOptions {
        me,
        shared: Box::new(
            move |list| match shared.call1(&JsValue::UNDEFINED, &list.into()) {
                Ok(v) => v.is_truthy(),
                Err(e) => {
                    failed.borrow_mut().get_or_insert(e);
                    false
                }
            },
        ),
    })
}

fn thrown(failed: &Failed) -> Result<(), JsValue> {
    failed.borrow_mut().take().map_or(Ok(()), Err)
}

/// `historyEvents(records, opts)`
#[wasm_bindgen(js_name = "history__historyEvents")]
pub fn history_events(records: &JsValue, opts: &JsValue) -> Result<JsValue, JsValue> {
    let failed = Failed::default();
    let events = h::history_events(records_in(records)?, options_in(opts, &failed)?);
    thrown(&failed)?;
    events_out(&events)
}

fn events_out(events: &[h::HistoryEvent]) -> Result<JsValue, JsValue> {
    json_out(&Value::Array(
        events.iter().cloned().map(Value::Object).collect(),
    ))
}

/// The state, or an error when `opts.shared` reaches into the index while it works (a panic
/// would end the WASM instance).
fn busy() -> JsValue {
    js_sys::Error::new("HistoryIndex is busy: opts.shared read it").into()
}

struct State {
    index: h::HistoryIndex,
    failed: Failed,
    /// `events` as handed out: the same array until something in it changes.
    events: Option<JsValue>,
    /// Each `of(item)` as handed out, the same way.
    of: BTreeMap<String, JsValue>,
}

/// `HistoryIndex`. `events` and each `of(item)` stay the same arrays until something in them
/// changes, as TS's. `reset` and `update` return an object on the same index (TS: `this`). What
/// `opts.shared` throws is thrown once the call is done (TS stops at it).
#[wasm_bindgen(js_name = "history__HistoryIndex")]
#[derive(Clone)]
pub struct HistoryIndex {
    state: Rc<RefCell<State>>,
}

#[wasm_bindgen(js_class = "history__HistoryIndex")]
impl HistoryIndex {
    /// `new HistoryIndex(opts)`
    #[wasm_bindgen(constructor)]
    pub fn new(opts: &JsValue) -> Result<HistoryIndex, JsValue> {
        let failed = Failed::default();
        let index = h::HistoryIndex::new(options_in(opts, &failed)?);
        Ok(HistoryIndex {
            state: Rc::new(RefCell::new(State {
                index,
                failed,
                events: None,
                of: BTreeMap::new(),
            })),
        })
    }

    /// `events`: every event, newest first.
    #[wasm_bindgen(getter)]
    pub fn events(&self) -> Result<JsValue, JsValue> {
        let mut s = self.state.try_borrow_mut().map_err(|_| busy())?;
        if let Some(events) = &s.events {
            return Ok(events.clone());
        }
        let events = events_out(s.index.events())?;
        s.events = Some(events.clone());
        Ok(events)
    }

    /// `of(item)`: a task's (or list's) events, newest first.
    pub fn of(&self, item: &str) -> Result<JsValue, JsValue> {
        let mut s = self.state.try_borrow_mut().map_err(|_| busy())?;
        if let Some(list) = s.of.get(item) {
            return Ok(list.clone());
        }
        let list = events_out(&s.index.of(item))?;
        s.of.insert(item.to_owned(), list.clone());
        Ok(list)
    }

    /// `reset(records)`: starts over with these records.
    pub fn reset(&self, records: &JsValue) -> Result<HistoryIndex, JsValue> {
        let records = records_in(records)?;
        let mut s = self.state.try_borrow_mut().map_err(|_| busy())?;
        s.index.reset(records);
        s.events = None;
        s.of.clear();
        thrown(&s.failed)?;
        Ok(self.clone())
    }

    /// `update(changed, removed = [])`: these records changed (or came), those went.
    pub fn update(&self, changed: &JsValue, removed: &JsValue) -> Result<HistoryIndex, JsValue> {
        let changed = records_in(changed)?;
        let removed: Vec<String> = if removed.is_undefined() {
            Vec::new()
        } else {
            let Some(iter) = js_sys::try_iter(removed)? else {
                return Err(js_sys::TypeError::new("removed isn't iterable").into());
            };
            iter.map(|id| Ok(id?.as_string().unwrap_or_default()))
                .collect::<Result<_, JsValue>>()?
        };
        let mut s = self.state.try_borrow_mut().map_err(|_| busy())?;
        match s.index.update(changed, &removed) {
            h::Updated::Nothing => {}
            h::Updated::Items(items) => {
                s.events = None;
                for item in items {
                    s.of.remove(&item);
                }
            }
            h::Updated::All => {
                s.events = None;
                s.of.clear();
            }
        }
        thrown(&s.failed)?;
        Ok(self.clone())
    }

    /// `built`: records whose events were worked out, all told (tests set it back to 0).
    #[wasm_bindgen(getter)]
    pub fn built(&self) -> f64 {
        self.state.try_borrow().map_or(f64::NAN, |s| s.index.built)
    }

    /// `built = n`
    #[wasm_bindgen(setter)]
    pub fn set_built(&self, n: f64) -> Result<(), JsValue> {
        self.state.try_borrow_mut().map_err(|_| busy())?.index.built = n;
        Ok(())
    }
}
