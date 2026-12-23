//! A date typed into the When picker (`apps/web` `when-text.ts` `readWhen`, `DueEditor.svelte`'s
//! `readingLabel`): what the text reads as, by the kernel's port of quick add's `parseWhenText`,
//! and the facts of the line under the field. The `when` feature's `typed` edit writes the same
//! reading.

use ensydo_kernel::quickadd::{self, Due, parse_when_text};
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::row::{DateFact, fact_on};
use super::task::{RepeatFacts, repeat_facts};

/// What the shell sends: the field's text as typed so far.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhenTextInput {
    /// The text as typed.
    pub text: String,
    /// The time (ms).
    pub now: i64,
}

/// What typed text sets (`when-text.ts` `TypedWhen`).
#[derive(Debug, Clone, PartialEq)]
pub enum TypedWhen {
    /// "someday" / "irgendwann" (from 3 letters): no start, put off.
    Someday,
    /// Dates: a start (with This Evening and a repeat) and/or a deadline.
    Dates {
        /// The start.
        start: Option<Due>,
        /// Today's This Evening part ("tonight").
        evening: bool,
        /// The repeat rule, as the kernel serializes it.
        repeat: Option<Value>,
        /// The deadline ("{fri}").
        deadline: Option<Due>,
    },
}

/// The words someday is typed as, in each language.
const SOMEDAY: [&str; 2] = ["someday", "irgendwann"];

/// `readWhen`: what `text` reads as at `now` (ms) in `cx`; `None` while it isn't all date ("fri
/// 3pm please" sets nothing, rather than half).
#[must_use]
pub fn read_when(text: &str, now: i64, cx: &Cx) -> Option<TypedWhen> {
    let typed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if typed.is_empty() {
        return None;
    }
    let lower = typed.to_lowercase();
    if lower.chars().count() >= 3 && SOMEDAY.iter().any(|w| w.starts_with(&lower)) {
        return Some(TypedWhen::Someday);
    }
    #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
    let at = now as f64;
    let zone = quickadd::Zone::new(cx.tz.clone());
    let q = parse_when_text(&typed, at, &zone, &cx.reading())?;
    if q.when.is_none() && q.deadline.is_none() {
        return None;
    }
    Some(TypedWhen::Dates {
        start: q.when,
        evening: q.evening,
        repeat: q.repeat.and_then(|r| serde_json::to_value(r).ok()),
        deadline: q.deadline,
    })
}

/// The line under the field (`readingLabel`): the facts, which the shell words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhenReading {
    /// Someday ("Someday", with a sofa).
    pub someday: bool,
    /// The start, said as a day; `None` without one.
    pub start: Option<DateFact>,
    /// This Evening, in the start's place.
    pub evening: bool,
    /// The repeat, as the Repeat tile says it.
    pub repeat: Option<RepeatFacts>,
    /// The deadline, after a "⚑".
    pub deadline: Option<DateFact>,
    /// The deadline in its last week counts down: the days left ("3 days left").
    pub left: Option<i64>,
}

/// The reading of what's typed (`readWhen` and `readingLabel`); `None` while it isn't all date,
/// and the shell says "No date in that".
#[must_use]
pub fn reading(cx: &Cx, input: &WhenTextInput) -> Option<WhenReading> {
    #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
    let today = cx.tz.local_date(input.now as f64);
    Some(match read_when(&input.text, input.now, cx)? {
        TypedWhen::Someday => WhenReading {
            someday: true,
            start: None,
            evening: false,
            repeat: None,
            deadline: None,
            left: None,
        },
        TypedWhen::Dates {
            start,
            evening,
            repeat,
            deadline,
        } => {
            let deadline = deadline.and_then(|d| fact_on(&d.date, d.time, &today));
            WhenReading {
                someday: false,
                repeat: repeat
                    .as_ref()
                    .and_then(Value::as_object)
                    .zip(start.as_ref())
                    .map(|(rule, s)| repeat_facts(rule, &s.date, &today)),
                start: start.and_then(|s| fact_on(&s.date, s.time, &today)),
                evening,
                left: deadline
                    .as_ref()
                    .map(|d| d.days)
                    .filter(|d| (1..=7).contains(d)),
                deadline,
            }
        }
    })
}

#[cfg(test)]
mod tests {
    //! `apps/web/src/lib/when-text.test.ts`, on the same Thursday.

    use super::*;
    use crate::screens::Language;
    use crate::screens::zone::Tz;
    use serde_json::json;

    /// 2026-10-29T10:00 UTC, a Thursday.
    const NOW: i64 = 1_793_268_000_000;

    fn cx(language: &str) -> Cx {
        let tz = Tz::utc();
        #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
        let now = NOW as f64;
        Cx {
            now,
            today: tz.local_date(now),
            tz,
            me: None,
            inbox_name: String::new(),
            language: Language {
                language: language.into(),
                day_first: language == "de",
            },
            week_start: 1,
            email: None,
            people: std::sync::Arc::default(),
            emails: std::sync::Arc::default(),
        }
    }

    fn read(text: &str, language: &str) -> Option<TypedWhen> {
        read_when(text, NOW, &cx(language))
    }

    fn due(date: &str, time: Option<&str>) -> Option<Due> {
        Some(Due {
            date: date.into(),
            time: time.map(Into::into),
        })
    }

    fn dates(t: Option<TypedWhen>) -> (Option<Due>, bool, Option<Value>, Option<Due>) {
        match t {
            Some(TypedWhen::Dates {
                start,
                evening,
                repeat,
                deadline,
            }) => (start, evening, repeat, deadline),
            other => panic!("not dates: {other:?}"),
        }
    }

    #[test]
    fn reads_a_start_with_its_time() {
        assert_eq!(
            read("fri 3pm", "en"),
            Some(TypedWhen::Dates {
                start: due("2026-10-30", Some("15:00")),
                evening: false,
                repeat: None,
                deadline: None,
            })
        );
        assert_eq!(
            dates(read("  morgen   9 uhr ", "de")).0,
            due("2026-10-30", Some("09:00"))
        );
    }

    #[test]
    fn reads_the_evening_a_repeat_and_a_deadline_in_braces() {
        let (start, evening, _, _) = dates(read("tonight", "en"));
        assert_eq!((start, evening), (due("2026-10-29", None), true));
        let (start, _, repeat, _) = dates(read("every monday", "en"));
        assert_eq!(start, due("2026-11-02", None));
        let repeat = repeat.expect("a repeat");
        assert_eq!(
            (&repeat["freq"], &repeat["interval"], &repeat["days"]),
            (&json!("weekly"), &json!(1), &json!([1]))
        );
        assert_eq!(
            dates(read("jeden Montag", "de")).2.expect("a repeat")["freq"],
            json!("weekly")
        );
        let (start, _, _, deadline) = dates(read("tomorrow {next fri 5pm}", "en"));
        assert_eq!(start, due("2026-10-30", None));
        assert_eq!(deadline, due("2026-11-06", Some("17:00")));
        // A deadline alone leaves the start as it is.
        let (start, _, _, deadline) = dates(read("{fri}", "en"));
        assert_eq!((start, deadline), (None, due("2026-10-30", None)));
    }

    #[test]
    fn reads_someday_from_three_letters_on_in_both_languages() {
        assert_eq!(read("some", "en"), Some(TypedWhen::Someday));
        assert_eq!(read("Irgendw", "de"), Some(TypedWhen::Someday));
        assert_eq!(read("so", "en"), None);
    }

    #[test]
    fn sets_nothing_for_text_that_is_not_all_date() {
        assert_eq!(read("", "en"), None);
        assert_eq!(read("asdf", "en"), None);
        assert_eq!(read("fri 3pm please", "en"), None);
    }

    #[test]
    fn the_reading_says_the_start_the_repeat_and_the_deadline() {
        let input = |text: &str| WhenTextInput {
            text: text.into(),
            now: NOW,
        };
        let r = reading(&cx("en"), &input("every monday {fri}")).expect("a reading");
        assert!(!r.someday && !r.evening);
        assert_eq!(r.start.as_ref().map(|s| s.days), Some(4));
        assert_eq!(r.repeat.as_ref().map(|f| f.freq.as_str()), Some("weekly"));
        assert_eq!(r.deadline.as_ref().map(|d| d.days), Some(1));
        assert_eq!(r.left, Some(1));
        let tonight = reading(&cx("en"), &input("tonight")).expect("a reading");
        assert!(tonight.evening);
        assert_eq!(tonight.start.map(|s| s.days), Some(0));
        let someday = reading(&cx("en"), &input("someday")).expect("a reading");
        assert!(someday.someday && someday.start.is_none());
        assert_eq!(reading(&cx("en"), &input("asdf")), None);
    }
}
