//! task_event.rs against the web's `add-to-calendar.ts` (`fixtures/add-to-calendar.fixture.json`,
//! written by hand and checked by `apps/web/src/lib/add-to-calendar.test.ts` too): a dated task's
//! event (`taskEvent`) and its file's name (`icsName`).
#![cfg(test)]

use ensydo_kernel::calendar::{IcsTask, IcsWhen, ics_name, task_event};
use ensydo_kernel::dates::days_from_civil;
use ensydo_kernel::zone::Zone;
use serde_json::Value;

fn fixtures() -> Value {
    serde_json::from_str(include_str!("../fixtures/add-to-calendar.fixture.json")).unwrap()
}

/// UTC: the fixture's timed starts are local wall-clock times, in the zone the test runs in.
struct Utc;

impl Zone for Utc {
    fn local_date(&self, _ms: f64) -> String {
        String::new()
    }

    fn local_ms(&self, date: &str, time: &str) -> f64 {
        let d: Vec<i64> = date.split('-').map(|x| x.parse().unwrap()).collect();
        let t: Vec<i64> = time.split(':').map(|x| x.parse().unwrap()).collect();
        #[expect(clippy::cast_precision_loss, reason = "test dates")]
        let ms =
            (days_from_civil(d[0], d[1], d[2]) * 86_400_000 + (t[0] * 60 + t[1]) * 60_000) as f64;
        ms
    }

    fn local_time(&self, _ms: f64) -> String {
        String::new()
    }
}

// @feature:tasks.add-to-calendar
#[test]
fn a_task_is_the_event_the_web_makes_of_it() {
    for c in fixtures()["events"].as_array().unwrap() {
        let why = c["why"].as_str().unwrap();
        let task: IcsTask = serde_json::from_value(c["task"].clone()).unwrap();
        let got = task_event(&task, &Utc);
        let want = &c["event"];
        if want.is_null() {
            assert_eq!(got, None, "{why}");
            continue;
        }
        let e = got.unwrap_or_else(|| panic!("{why}: no event"));
        assert_eq!(e.uid, want["uid"].as_str().unwrap(), "{why}");
        assert_eq!(e.title, want["title"].as_str().unwrap(), "{why}");
        assert_eq!(
            e.description.as_deref(),
            want["description"].as_str(),
            "{why}"
        );
        assert_eq!(e.all_day, want["allDay"].as_bool().unwrap(), "{why}");
        let start = want["start"].as_str().unwrap();
        if e.all_day {
            assert_eq!(e.start, IcsWhen::Date(start.into()), "{why}");
            assert_eq!(
                e.end,
                IcsWhen::Date(want["end"].as_str().unwrap().into()),
                "{why}"
            );
        } else {
            let (date, time) = start.split_once('T').unwrap();
            let ms = Utc.local_ms(date, time);
            let minutes = want["minutes"].as_f64().unwrap();
            assert_eq!(e.start, IcsWhen::Ms(ms), "{why}");
            assert_eq!(e.end, IcsWhen::Ms(ms + minutes * 60_000.0), "{why}");
        }
    }
}

// @feature:tasks.add-to-calendar
#[test]
fn a_title_is_the_file_name_the_web_gives_it() {
    for c in fixtures()["names"].as_array().unwrap() {
        let title = c["title"].as_str().unwrap();
        assert_eq!(ics_name(title), c["name"].as_str().unwrap(), "{title:?}");
    }
}
