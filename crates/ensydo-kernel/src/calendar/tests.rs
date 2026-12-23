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

    /// An event that repeats every minute from the window's start, with these lines
    fn minutely(uid: &str, lines: &[&str]) -> String {
        let uid = format!("UID:{uid}");
        let mut all = vec!["BEGIN:VEVENT", &uid, "DTSTART:20260601T100000Z"];
        all.push("RRULE:FREQ=MINUTELY");
        all.extend(lines);
        all.push("END:VEVENT");
        all.join("\r\n")
    }

    #[test]
    fn a_long_text_with_many_links_is_read_in_one_pass() {
        let text = format!(
            "DESCRIPTION:{} https://zoom.us/j/1",
            "http".repeat(1_000_000)
        );
        let (sender, receiver) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let event = ["BEGIN:VEVENT", "DTSTART:20260601T100000Z", &text];
            let _ = sender.send(read(&ics(&[&event.join("\r\n"), "END:VEVENT"])));
        });
        // The clock is an input elsewhere: a timeout on the answer measures here
        let read = receiver.recv_timeout(std::time::Duration::from_secs(10));
        let found = read.expect("too slow").unwrap().occurrences;
        assert_eq!(found[0].join_url.as_deref(), Some("https://zoom.us/j/1"));
    }

    #[test]
    fn repeats_share_their_texts_and_details() {
        let text = format!("DESCRIPTION:{}", "é".repeat(50_000));
        let guest = "ATTENDEE;CN=Ada;PARTSTAT=DECLINED:mailto:ada@example.com";
        let alarm = "BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT15M\r\nEND:VALARM";
        let found = read(&ics(&[&minutely("m", &[&text, guest, alarm])])).unwrap();
        assert_eq!(found.occurrences.len(), 5000);
        let first = &found.occurrences[0].event;
        assert_eq!(first.description.as_ref().map(String::len), Some(100_000));
        assert_eq!(first.declined_by, ["ada@example.com"]);
        assert_eq!((first.attendees.len(), &first.alarms), (1, &vec![-15]));
        for o in &found.occurrences {
            assert!(Arc::ptr_eq(&o.event, first));
        }
    }

    #[test]
    fn a_brief_event_keeps_everything_but_its_long_texts() {
        let guests: Vec<String> = (0..100)
            .map(|i| format!("ATTENDEE;PARTSTAT=DECLINED:mailto:{i}@example.com"))
            .collect();
        let long = format!("DESCRIPTION:{}", "é".repeat(50_000));
        let link = format!("URL:https://example.com/{}", "x".repeat(5_000));
        let lines = ["SUMMARY:Standup", "LOCATION:Room 1", &long, &link];
        let found = read(&ics(&[&minutely(
            "m",
            &[&lines[..], &[&guests.join("\r\n")]].concat(),
        )]));
        let event = &found.unwrap().occurrences[0].event;
        assert_eq!(event.declined_by.len(), 100);
        let brief = event.brief();
        assert!(event.text_len() > 100_000 && brief.text_len() < 1_000);
        assert_eq!(brief.description, Some("é".repeat(200)));
        let whole = CalendarEvent {
            description: event.description.clone(),
            url: event.url.clone(),
            ..brief
        };
        assert_eq!(whole, **event);
    }

    #[test]
    fn busy_weeks_keep_every_answer() {
        let days = ["MO", "TU", "WE", "TH", "FR"];
        let mut events = vec![];
        for i in 0..12 {
            let guests = (0..100).map(|g| {
                let answer = if g == 0 { "DECLINED" } else { "ACCEPTED" };
                format!(
                    "ATTENDEE;CN=\"Guest Number {g}\";ROLE=REQ-PARTICIPANT;PARTSTAT={answer}:\
                     mailto:guest.number.{g}@example.com\r\n"
                )
            });
            events.push(format!(
                "BEGIN:VEVENT\r\nUID:{i}\r\nDTSTART:20260601T{:02}0000Z\r\n\
                 RRULE:FREQ=WEEKLY;BYDAY={}\r\n{}END:VEVENT",
                8 + i,
                days.join(","),
                guests.collect::<String>()
            ));
        }
        let events: Vec<&str> = events.iter().map(String::as_str).collect();
        let found = read(&ics(&events)).unwrap();
        assert_eq!(found.occurrences.len(), 5000);
        for o in &found.occurrences {
            assert_eq!((o.declined_by.len(), o.attendees.len()), (1, 100));
        }
    }

    #[test]
    fn many_events_that_go_on_for_years_all_show() {
        let events: Vec<String> = (0..700)
            .map(|i| {
                format!(
                    "BEGIN:VEVENT\r\nUID:{i}\r\nDTSTART:20080101T{:02}{:02}00Z\r\n\
                     RRULE:FREQ=DAILY\r\nEND:VEVENT",
                    i / 60,
                    i % 60
                )
            })
            .collect();
        let events: Vec<&str> = events.iter().map(String::as_str).collect();
        let found = read(&ics(&events)).unwrap().occurrences;
        assert_eq!(found.len(), 5000);
        let uids: BTreeSet<&str> = found.iter().map(|o| o.uid.as_str()).collect();
        assert_eq!(uids.len(), 700);
    }

    #[test]
    fn long_uids_that_differ_in_one_line_stay_apart() {
        let uid = |stamp: &str| {
            let long = "u".repeat(2_000);
            format!("UID:{long}\\nDTSTAMP:{stamp}\\n{long}")
        };
        let event = |stamp| {
            let lines = ["BEGIN:VEVENT", &uid(stamp), "DTSTART:20260601T100000Z"];
            format!("{}\r\nEND:VEVENT", lines.join("\r\n"))
        };
        let found = read(&ics(&[
            &event("20260101T000000Z"),
            &event("20260102T000000Z"),
        ]));
        let found = found.unwrap().occurrences;
        assert_eq!(found.len(), 2);
        assert_ne!(found[0].uid, found[1].uid);
        assert!(found.iter().all(|o| o.key == o.uid && o.uid.len() < 100));
    }

    /// Reads a calendar on a thread; None when that takes more than ten seconds. (The clock is
    /// an input elsewhere: a timeout on the answer measures here)
    fn read_in_time(text: String) -> Option<ParsedCalendar> {
        let (sender, receiver) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = sender.send(read(&text));
        });
        let read = receiver.recv_timeout(std::time::Duration::from_secs(10));
        read.ok().map(Result::unwrap)
    }

    #[test]
    fn a_property_with_many_parameters_is_read_in_one_pass() {
        let many: String = (0..100_000).map(|i| format!(";a{i}=b")).collect();
        let event = format!("BEGIN:VEVENT\r\nDTSTART{many};TZID=UTC:20260601T100000");
        let found = read_in_time(ics(&[&event, "END:VEVENT"])).expect("too slow");
        let start = 1_780_308_000_000.0;
        assert_eq!(found.occurrences[0].start, When::Ms(start));
    }

    #[test]
    fn the_years_of_a_zone_are_worked_out_a_few_times_only() {
        let zone = [
            "BEGIN:VTIMEZONE",
            "TZID:Own",
            "BEGIN:STANDARD",
            "DTSTART:16011028T030000",
            "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
            "TZOFFSETFROM:+0200",
            "TZOFFSETTO:+0100",
            "END:STANDARD",
            "BEGIN:DAYLIGHT",
            "DTSTART:16010325T020000",
            "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
            "TZOFFSETFROM:+0100",
            "TZOFFSETTO:+0200",
            "END:DAYLIGHT",
            "END:VTIMEZONE",
        ];
        let mut lines = vec![zone.join("\r\n")];
        for year in 2026..9_000 {
            lines.push(format!(
                "BEGIN:VEVENT\r\nUID:{year}\r\nDTSTART;TZID=Own:{year}0701T100000\r\nEND:VEVENT"
            ));
        }
        let found = read_in_time(ics(&[&lines.join("\r\n")])).expect("too slow");
        let start = 1_782_892_800_000.0;
        assert_eq!(found.occurrences[0].start, When::Ms(start));
    }

    #[test]
    fn a_long_uid_isnt_in_every_key() {
        let found = read(&ics(&[&minutely(&"u".repeat(100_000), &[])])).unwrap();
        assert_eq!(found.occurrences.len(), 5000);
        assert!(found.occurrences.iter().all(|o| o.key.len() < 100));
    }

    #[test]
    fn many_repeats_keep_the_first_occurrences_only() {
        let zones_of = ics(&[]);
        let root = parse_text(&zones_of).unwrap().unwrap();
        let zones = Zones::new(&root, &BERLIN);
        let calendar = ics(&[&minutely("a", &[])]);
        let root = parse_text(&calendar).unwrap().unwrap();
        let mut event = raw_event(root.comps_named("vevent").next().unwrap())
            .unwrap()
            .unwrap();
        event.repeats = true;
        let mut kept = Kept {
            max: 1_000,
            found: Vec::new(),
            used: BTreeMap::new(),
            full: false,
        };
        // Latest first, so each one belongs to the first so far
        for i in (0..10_000).rev() {
            let at = Instance {
                date: (2026, 6, 1),
                start_ms: f64::from(i),
            };
            let o = event.found(0.0, &at, format!("a/{i}"), &zones).unwrap();
            kept.push(o, true);
            assert!(kept.found.len() < 2_000 && kept.used.len() < 2_000);
        }
        kept.sort();
        let last = &kept.found[999];
        assert_eq!(
            (last.start_ms, last.occurrence.key.as_str()),
            (999.0, "a/999")
        );
    }

    #[test]
    fn the_repeats_of_a_file_share_its_work() {
        let calendar = ics(&[&minutely("a", &[])]);
        let root = parse_text(&calendar).unwrap().unwrap();
        let mut zones = Zones::new(&root, &BERLIN);
        zones.work = Work(Cell::new(200 * OCCURRENCE_WORK));
        let event = raw_event(root.comps_named("vevent").next().unwrap())
            .unwrap()
            .unwrap();
        let window = Window {
            from: WIDE.0,
            to: WIDE.1,
        };
        let mut found = [0, 0];
        for n in &mut found {
            let mut count = |_: &Instance| {
                *n += 1;
                Ok(Next::Go)
            };
            expand(&event, &zones, window, &mut count).unwrap();
        }
        assert!((100..=200).contains(&found[0]), "{}", found[0]);
        // The event itself is always there
        assert_eq!(found[1], 1);
        assert!(zones.work.is_spent());
    }
}
