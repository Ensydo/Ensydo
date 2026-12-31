//! What a tap on a routine writes (the kernel's `routine_taps`) against the web's
//! (`fixtures/routine-taps.fixture.json`, written by `apps/web/src/lib/rust-routine-taps-fixtures.test.ts`:
//! the real `tapChange`, `cycleDay`, `dayTap`, `tapPlan`, `turnAfter` and `addSteps`, and the
//! Svelte components' minus, skips and slip note).
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::cast_possible_truncation,
    reason = "tests; whole numbers as JS prints them"
)]

use ensydo_kernel::routine_taps::{
    DayTap, Plan, add_steps, cycle_day, day_tap, less, need_of, skip_day, skip_keeping, slip_ends,
    step, table_change, tap_change, tap_plan, turn_after,
};
use serde_json::{Value, json};

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/routine-taps.fixture.json")).unwrap()
}

/// A change as JSON, numbers as JS writes them.
fn js(v: impl serde::Serialize) -> Value {
    let v = serde_json::to_value(v).unwrap();
    fn whole(v: Value) -> Value {
        match v {
            Value::Number(n) => n
                .as_f64()
                .filter(|f| f.fract() == 0.0)
                .map_or(Value::Number(n), |f| json!(f as i64)),
            Value::Object(o) => Value::Object(o.into_iter().map(|(k, v)| (k, whole(v))).collect()),
            Value::Array(a) => Value::Array(a.into_iter().map(whole).collect()),
            other => other,
        }
    }
    whole(v)
}

#[test]
fn every_tap_writes_what_the_web_writes() {
    let fx = fixture();
    let today = fx["today"].as_str().unwrap();
    let ws = fx["weekStartsOn"].as_i64().unwrap();
    for c in fx["cases"].as_array().unwrap() {
        let h = c["habit"].as_object().unwrap();
        let date = c["date"].as_str().unwrap();
        let at = format!("{} on {date}", h["id"]);
        assert_eq!(js(tap_change(h, date)), c["tapChange"], "tapChange: {at}");
        assert_eq!(js(cycle_day(h, date)), c["cycleDay"], "cycleDay: {at}");
        let tap = match day_tap(h, date) {
            DayTap::Edit => json!("edit"),
            DayTap::Write { change } => js(change),
        };
        assert_eq!(tap, c["dayTap"], "dayTap: {at}");
        assert_eq!(js(table_change(h, date)), c["table"], "table: {at}");
        assert_eq!(
            json!(need_of(h, date)),
            json!(c["need"].as_f64().unwrap()),
            "need: {at}"
        );
        assert_eq!(js(add_steps(step(h))), c["steps"], "steps: {at}");
        assert_eq!(js(less(h, date)), c["less"], "less: {at}");
        assert_eq!(js(skip_keeping(h, date)), c["skip"], "skip: {at}");
        assert_eq!(js(skip_day(h, date)), c["skipDay"], "skipDay: {at}");
        let kind = h["routine"]["kind"].as_str().unwrap();
        let ends = (kind == "avoid")
            .then(|| slip_ends(h, date, today, ws))
            .flatten();
        assert_eq!(js(ends), c["slipEnds"], "slipEnds: {at}");
        for p in c["plans"].as_array().unwrap() {
            let people: Option<Vec<String>> = serde_json::from_value(p["people"].clone()).unwrap();
            let plan = tap_plan(h, date, "me", people.as_deref());
            let (web, next) = match &plan {
                Plan::AskSlip => (json!({ "ask": "slip" }), None),
                Plan::AskWho { turn } => (
                    json!({ "ask": "who", "turn": turn }),
                    turn_after(h, date, turn, "me", people.as_deref()),
                ),
                Plan::Write { change, toast } => {
                    (json!({ "write": js(change), "toast": toast }), None)
                }
            };
            assert_eq!(web, p["plan"], "tapPlan: {at} with {people:?}");
            assert_eq!(json!(next), p["next"], "turnAfter: {at} with {people:?}");
        }
    }
}

/// A day stored without a readable count counts as none: the tap writes one step, not the most
/// a day holds.
#[test]
fn a_day_without_a_count_is_an_empty_one() {
    for day in [json!({ "skipped": true }), json!({}), json!(null)] {
        let h = json!({
            "id": "h",
            "data": { "startDate": "2026-11-01", "checkins": { "2026-11-20": day } },
        });
        let change = js(tap_change(h.as_object().unwrap(), "2026-11-20"));
        assert_eq!(change["count"], json!(1), "{day}");
    }
}
