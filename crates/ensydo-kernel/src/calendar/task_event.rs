//! `add-to-calendar.ts` (apps/web) ported: a dated task as the event "Add to calendar" hands a
//! calendar app (`taskEvent`), and the file it goes in (`icsName`). The core (Android's card) makes
//! it here; the web still has its own TS copy, which is the reference until the web moves to this.
//! `fixtures/add-to-calendar.fixture.json` holds the cases both are checked against
//! (`tests/add_to_calendar.rs`, `add-to-calendar.test.ts`), so the two can't drift.

use unicode_normalization::UnicodeNormalization;

use super::{IcsEvent, IcsWhen, add_days, ics::is_js_space};
use crate::zone::Zone;

/// `TASK_MINUTES`: a timed task without a length goes in as half an hour.
pub const TASK_MINUTES: f64 = 30.0;

/// What [`task_event`] reads of a task (`Pick<Task, 'id' | 'title' | 'start' | 'duration'> & { body }`).
#[derive(Debug, Clone, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IcsTask {
    /// Its id: the event's UID is `<id>@ensydo`.
    pub id: String,
    /// Its title as it reads (`plainTitle`: links as their text).
    pub title: String,
    /// Its notes.
    #[serde(default)]
    pub body: Option<String>,
    /// Its start: a date, maybe a time.
    #[serde(default)]
    pub start: Option<IcsTaskStart>,
    /// How long it takes, in minutes.
    #[serde(default)]
    pub duration: Option<f64>,
}

/// A task's `start`.
#[derive(Debug, Clone, PartialEq, serde::Deserialize)]
pub struct IcsTaskStart {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// `HH:MM`, local.
    #[serde(default)]
    pub time: Option<String>,
}

/// `taskEvent`: a dated task as an event, its start (date and time) and its length; none without
/// a date. All day for a task without a time (as many days as its duration covers, at least one);
/// a timed one from its local time in `zone`, for its duration or [`TASK_MINUTES`].
#[must_use]
pub fn task_event(task: &IcsTask, zone: &dyn Zone) -> Option<IcsEvent> {
    let due = task.start.as_ref()?;
    let title = task.title.trim_matches(is_js_space).to_owned();
    let description = task
        .body
        .as_deref()
        .map(|b| b.trim_matches(is_js_space))
        .filter(|b| !b.is_empty())
        .map(str::to_owned);
    let uid = format!("{}@ensydo", task.id);
    let duration = task.duration.filter(|d| d.is_finite()).unwrap_or(0.0);
    let Some(time) = due.time.as_deref() else {
        let days = (duration / (24.0 * 60.0)).ceil().max(1.0);
        #[expect(clippy::cast_possible_truncation, reason = "a whole number of days")]
        let end = add_days(&due.date, days as i64);
        return Some(IcsEvent {
            uid,
            title,
            all_day: true,
            start: IcsWhen::Date(due.date.clone()),
            end: IcsWhen::Date(end),
            location: None,
            description,
            url: None,
        });
    };
    let start = zone.local_ms(&due.date, time);
    let minutes = if duration > 0.0 {
        duration
    } else {
        TASK_MINUTES
    };
    Some(IcsEvent {
        uid,
        title,
        all_day: false,
        start: IcsWhen::Ms(start),
        end: IcsWhen::Ms(start + minutes * 60_000.0),
        location: None,
        description,
        url: None,
    })
}

/// `icsName`: a file name from a title, what's safe on every system (at most 60 characters), or
/// `event`; with `.ics` after it.
#[must_use]
pub fn ics_name(title: &str) -> String {
    let unsafe_char = |c: char| {
        matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c <= '\u{1f}'
    };
    let mut spaced = String::new();
    let mut gap = false;
    for c in title.nfkc() {
        // `/[\\/:*?"<>|\x00-\x1f]+/g` → ' ', then `/\s+/g` → ' '
        if unsafe_char(c) || is_js_space(c) {
            gap = true;
            continue;
        }
        if gap {
            spaced.push(' ');
            gap = false;
        }
        spaced.push(c);
    }
    if gap {
        spaced.push(' ');
    }
    let trimmed = spaced.trim_matches(is_js_space);
    // `.slice(0, 60)`: UTF-16 units. Where an emoji's two straddle the 60th, JS keeps a lone
    // surrogate; a String can't, so it stops before the emoji (the fixture's note).
    let mut base = String::new();
    let mut units = 0;
    for c in trimmed.chars() {
        units += c.len_utf16();
        if units > 60 {
            break;
        }
        base.push(c);
    }
    let base = base.trim_matches(is_js_space);
    format!("{}.ics", if base.is_empty() { "event" } else { base })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::calendar::to_ics;

    /// Berlin in winter (UTC+1): local times are an hour ahead of UTC.
    struct Berlin;

    impl Zone for Berlin {
        fn local_date(&self, _ms: f64) -> String {
            String::new()
        }

        fn local_ms(&self, date: &str, time: &str) -> f64 {
            let d: Vec<i64> = date.split('-').map(|x| x.parse().unwrap()).collect();
            let t: Vec<i64> = time.split(':').map(|x| x.parse().unwrap()).collect();
            #[expect(clippy::cast_precision_loss, reason = "test dates")]
            let ms = (crate::dates::days_from_civil(d[0], d[1], d[2]) * 86_400_000
                + (t[0] * 60 + t[1] - 60) * 60_000) as f64;
            ms
        }

        fn local_time(&self, _ms: f64) -> String {
            String::new()
        }
    }

    fn task(start: Option<(&str, Option<&str>)>, duration: Option<f64>) -> IcsTask {
        IcsTask {
            id: "t1".into(),
            title: "  Pay rent ".into(),
            body: Some(" \n".into()),
            start: start.map(|(d, t)| IcsTaskStart {
                date: d.into(),
                time: t.map(str::to_owned),
            }),
            duration,
        }
    }

    #[test]
    fn an_undated_task_is_no_event() {
        assert_eq!(task_event(&task(None, None), &Berlin), None);
    }

    #[test]
    fn a_task_without_a_time_is_all_day_for_the_days_it_takes() {
        let e = task_event(&task(Some(("2026-12-31", None)), None), &Berlin).unwrap();
        assert_eq!(e.uid, "t1@ensydo");
        assert_eq!(e.title, "Pay rent");
        assert_eq!(e.description, None);
        assert!(e.all_day);
        assert_eq!(e.start, IcsWhen::Date("2026-12-31".into()));
        assert_eq!(e.end, IcsWhen::Date("2027-01-01".into()));
        // Two days and a bit: three days.
        let e = task_event(
            &task(Some(("2026-12-31", None)), Some(2.0 * 1440.0 + 1.0)),
            &Berlin,
        )
        .unwrap();
        assert_eq!(e.end, IcsWhen::Date("2027-01-03".into()));
    }

    #[test]
    fn a_timed_task_starts_at_its_local_time_for_its_duration_or_half_an_hour() {
        let e = task_event(&task(Some(("2026-12-22", Some("09:30"))), None), &Berlin).unwrap();
        assert!(!e.all_day);
        // 08:30 UTC
        assert_eq!(e.start, IcsWhen::Ms(1_797_928_200_000.0));
        assert_eq!(e.end, IcsWhen::Ms(1_797_930_000_000.0));
        let e = task_event(
            &task(Some(("2026-12-22", Some("09:30"))), Some(90.0)),
            &Berlin,
        )
        .unwrap();
        assert_eq!(e.end, IcsWhen::Ms(1_797_928_200_000.0 + 90.0 * 60_000.0));
        let ics = to_ics(&[e], 0.0);
        assert!(ics.contains("DTSTART:20261222T083000Z\r\n"), "{ics}");
        assert!(ics.contains("SUMMARY:Pay rent\r\n"), "{ics}");
    }

    #[test]
    fn file_names_are_safe_everywhere() {
        assert_eq!(ics_name("Pay rent"), "Pay rent.ics");
        assert_eq!(ics_name("a/b:c*?  d\u{7}e"), "a b c d e.ics");
        assert_eq!(ics_name("  ///  "), "event.ics");
        assert_eq!(ics_name("ﬁle"), "file.ics");
        assert_eq!(ics_name(&"x".repeat(70)), format!("{}.ics", "x".repeat(60)));
    }
}
