//! Against calendar.ts on ical.js: `fixtures/calendar.fixture.json`, written by
//! `packages/kernel/test/rust-calendar-fixtures.test.ts`; and the cases of `calendar.test.ts` that
//! read the host's zone, in Berlin and New York.

use super::*;
use crate::quickadd::tzdb;
use serde_json::{Value, json};

/// jiff's database, with `local` as the host's zone
struct Host(&'static str);

impl ZoneHost for Host {
    fn named(&self, name: &str) -> Option<Zone> {
        tzdb::get(name)
    }
    fn local(&self) -> Zone {
        tzdb::named(self.0)
    }
}

const BERLIN: Host = Host("Europe/Berlin");
const NEW_YORK: Host = Host("America/New_York");

#[expect(clippy::cast_precision_loss, reason = "test inputs are small")]
fn num(v: &Value) -> f64 {
    v.as_f64()
        .or_else(|| v.as_i64().map(|i| i as f64))
        .unwrap_or(f64::NAN)
}

fn read(host: &Host, f: &Value, window: &Value) -> Value {
    let window = f.get("window").unwrap_or(window);
    let max = f.get("max").and_then(Value::as_i64).unwrap_or(5000);
    let ics = f["ics"].as_str().unwrap();
    match parse_calendar(ics, num(&window["from"]), num(&window["to"]), max, host) {
        Ok(parsed) => json!({ "ok": serde_json::to_value(parsed).unwrap() }),
        Err(e) => json!({ "error": format!("CalendarParseError: {e}") }),
    }
}

fn brief(out: Value) -> Value {
    match out.get("ok") {
        Some(ok) => {
            let list: Vec<Value> = ok["occurrences"]
                .as_array()
                .unwrap()
                .iter()
                .map(|o| json!([o["key"], o["start"], o["end"]]))
                .collect();
            json!({ "ok": list })
        }
        None => out,
    }
}

fn host(zone: &str) -> Host {
    match zone {
        "Europe/Berlin" => BERLIN,
        "America/New_York" => NEW_YORK,
        _ => panic!("no host for {zone}"),
    }
}

fn fixture() -> Value {
    serde_json::from_str(include_str!("../../fixtures/calendar.fixture.json")).unwrap()
}

#[test]
fn files_match_calendar_ts() {
    let fx = fixture();
    for f in fx["files"].as_array().unwrap() {
        for (zone, want) in f["out"].as_object().unwrap() {
            let got = read(&host(zone), f, &fx["window"]);
            assert_eq!(&got, want, "{} in {zone}", f["name"]);
        }
    }
}

/// Where ical.js gets a rule wrong and the kernel keeps to RFC 5545 instead: rules no
/// calendar app writes for real events
fn ical_js_bug(name: &str) -> Option<&'static str> {
    let rule = name.split_once(": ").map_or(name, |(_, r)| r);
    if rule.contains("BYWEEKNO") {
        Some("ical.js ignores BYWEEKNO: every week matches")
    } else if rule.contains("FREQ=HOURLY") && rule.contains("BYHOUR") {
        Some("ical.js skips the matching hours of the first day")
    } else if rule.starts_with("date ") && rule.contains("BYHOUR") {
        Some("ical.js counts each BYHOUR of an all-day repeat toward COUNT")
    } else if rule.contains("BYMONTH=2;BYMONTHDAY=31") {
        Some("ical.js runs February 31 over into March")
    } else {
        None
    }
}

#[test]
fn repeats_match_calendar_ts() {
    let fx = fixture();
    let mut wrong = Vec::new();
    for f in fx["repeats"].as_array().unwrap() {
        if ical_js_bug(f["name"].as_str().unwrap()).is_some() {
            continue;
        }
        for (zone, want) in f["out"].as_object().unwrap() {
            let got = brief(read(&host(zone), f, &fx["window"]));
            if &got != want {
                wrong.push(format!(
                    "{} in {zone}\n  want {want}\n  got  {got}",
                    f["name"]
                ));
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong:\n{}",
        wrong.len(),
        wrong.join("\n")
    );
}

#[test]
fn zoned_times_match_calendar_ts() {
    for case in fixture()["zoned"].as_array().unwrap() {
        let a = case["args"].as_array().unwrap();
        let n = |i: usize| a[i].as_i64().unwrap();
        let got = zoned_time_to_epoch(
            &BERLIN,
            n(0),
            n(1),
            n(2),
            n(3),
            n(4),
            n(5),
            a[6].as_str().unwrap(),
        );
        let want = case["out"].as_f64();
        assert_eq!(got, want, "{a:?}");
    }
}

#[test]
fn to_ics_matches_calendar_ts() {
    let fx = fixture();
    let case = &fx["toIcs"];
    let events: Vec<IcsEvent> = serde_json::from_value(case["events"].clone()).unwrap();
    assert_eq!(
        to_ics(&events, num(&case["now"])),
        case["out"].as_str().unwrap()
    );
}

#[test]
fn content_hash_matches_calendar_hash_ts() {
    for case in fixture()["hashes"].as_array().unwrap() {
        assert_eq!(
            content_hash(case["body"].as_str().unwrap()),
            case["out"].as_str().unwrap()
        );
    }
}

fn ics(lines: &[&str]) -> String {
    let mut all = vec!["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN"];
    all.extend_from_slice(lines);
    all.extend_from_slice(&["END:VCALENDAR", ""]);
    all.join("\r\n")
}

#[expect(clippy::cast_precision_loss, reason = "small test dates")]
fn utc(y: i64, m: i64, d: i64, h: i64, mi: i64) -> f64 {
    (days_from_civil(y, m, d) * 86_400_000 + h * 3_600_000 + mi * 60_000) as f64
}

const WIDE: (f64, f64) = (1_577_836_800_000.0, 1_893_456_000_000.0);

fn starts(host: &Host, text: &str) -> Vec<Value> {
    let parsed = parse_calendar(text, WIDE.0, WIDE.1, 5000, host).unwrap();
    parsed
        .occurrences
        .iter()
        .map(|o| match &o.start {
            When::Ms(ms) => json!(ms),
            When::Date(d) => json!(d),
        })
        .collect()
}

#[test]
fn floating_times_are_the_hosts() {
    let text = ics(&[
        "BEGIN:VEVENT",
        "UID:f",
        "DTSTART:20260329T023000",
        "END:VEVENT",
    ]);
    // 02:30 doesn't exist in Berlin that night: it moves forward to 03:30 CEST
    assert_eq!(starts(&BERLIN, &text), [json!(utc(2026, 3, 29, 1, 30))]);
    assert_eq!(starts(&NEW_YORK, &text), [json!(utc(2026, 3, 29, 6, 30))]);
}

#[test]
fn a_weekly_repeat_keeps_its_wall_time_over_the_change() {
    // 10:00 the Sunday before and the Sunday of each zone's spring change
    for (host, zone, day, before, after) in [
        (&BERLIN, "Europe/Berlin", 22, 9, 8),
        (&NEW_YORK, "America/New_York", 1, 15, 14),
    ] {
        let start = format!("DTSTART;TZID={zone}:202603{day:02}T100000");
        let text = ics(&[
            "BEGIN:VEVENT",
            "UID:w",
            &start,
            "RRULE:FREQ=WEEKLY;COUNT=2",
            "END:VEVENT",
        ]);
        assert_eq!(
            starts(host, &text),
            [
                json!(utc(2026, 3, day, before, 0)),
                json!(utc(2026, 3, day + 7, after, 0))
            ],
            "{zone}"
        );
    }
}

#[test]
fn all_day_dates_stay_dates_in_any_zone() {
    let text = ics(&[
        "BEGIN:VEVENT",
        "UID:d",
        "DTSTART;VALUE=DATE:20261025",
        "RRULE:FREQ=DAILY;COUNT=2",
        "END:VEVENT",
    ]);
    for host in [&BERLIN, &NEW_YORK] {
        assert_eq!(
            starts(host, &text),
            [json!("2026-10-25"), json!("2026-10-26")]
        );
    }
}

#[test]
fn unknown_zones_and_garbage() {
    assert_eq!(
        zoned_time_to_epoch(&BERLIN, 2026, 1, 1, 0, 0, 0, "Nowhere/Land"),
        None
    );
    assert_eq!(
        parse_calendar("BEGIN:VCARD\r\nEND:VCARD\r\n", 0.0, 1.0, 10, &BERLIN).unwrap_err(),
        CalendarParseError("Not an iCalendar file")
    );
    assert!(parse_calendar("\u{0}\u{1}garbage", 0.0, 1.0, 10, &BERLIN).is_err());
}

/// Files from arbitrary URLs: whatever they hold, reading them ends, soon, without a panic
mod hostile {
    use super::*;

    fn read(text: &str) -> Result<ParsedCalendar, CalendarParseError> {
        parse_calendar(text, WIDE.0, WIDE.1, 5000, &BERLIN)
    }

    #[test]
    fn deep_nesting() {
        let mut text = String::from("BEGIN:VCALENDAR\r\n");
        for _ in 0..200_000 {
            text.push_str("BEGIN:X\r\n");
        }
        for _ in 0..200_000 {
            text.push_str("END:X\r\n");
        }
        text.push_str("END:VCALENDAR\r\n");
        assert_eq!(read(&text).unwrap().occurrences.len(), 0);
    }

    #[test]
    fn events_without_their_ends_nest() {
        let mut lines = vec![];
        for i in 0..100_000 {
            lines.push(format!(
                "BEGIN:VEVENT\r\nUID:{i}\r\nDTSTART:20260601T100000Z"
            ));
        }
        let text = ics(&[&lines.join("\r\n")]);
        let _ = read(&text);
    }

    #[test]
    fn huge_numbers() {
        for rule in [
            "RRULE:FREQ=YEARLY;INTERVAL=1000000000000000",
            "RRULE:FREQ=HOURLY;INTERVAL=9000000000000000000",
            "RRULE:FREQ=DAILY;COUNT=99999999999999999999;BYMONTHDAY=99999999999999999999",
            "RRULE:FREQ=MONTHLY;BYDAY=99999999999999MO;BYSETPOS=-99999999999999",
            "DURATION:P9000000000000000W",
            "DTEND:99999999T999999Z",
        ] {
            let text = ics(&[
                "BEGIN:VEVENT",
                "UID:h",
                "DTSTART:20260601T100000Z",
                rule,
                "BEGIN:VALARM",
                "ACTION:DISPLAY",
                "TRIGGER:-P99999999999999999999W",
                "END:VALARM",
                "END:VEVENT",
            ]);
            let _ = read(&text);
        }
    }

    #[test]
    fn rules_that_never_match() {
        for rule in [
            "RRULE:FREQ=SECONDLY;INTERVAL=2;BYSECOND=1",
            "RRULE:FREQ=MINUTELY;INTERVAL=2;BYMINUTE=1",
        ] {
            let text = ics(&[
                "BEGIN:VEVENT",
                "UID:n",
                "DTSTART:20260601T100000Z",
                rule,
                "END:VEVENT",
            ]);
            assert_eq!(read(&text).unwrap().occurrences.len(), 1, "{rule}");
        }
    }

    #[test]
    fn a_vtimezone_that_changes_every_minute() {
        let text = ics(&[
            "BEGIN:VTIMEZONE",
            "TZID:Busy",
            "BEGIN:STANDARD",
            "DTSTART:16010101T000000",
            "TZOFFSETFROM:+0100",
            "TZOFFSETTO:+0200",
            "RRULE:FREQ=MINUTELY",
            "END:STANDARD",
            "END:VTIMEZONE",
            "BEGIN:VEVENT",
            "UID:b",
            "DTSTART;TZID=Busy:20260601T100000",
            "END:VEVENT",
        ]);
        assert_eq!(read(&text).unwrap().occurrences.len(), 1);
    }
}
