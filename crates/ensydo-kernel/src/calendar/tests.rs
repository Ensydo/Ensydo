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
fn a_repeat_still_under_way_when_the_window_starts_is_there() {
    // Two weeks each quarter; the window opens on the twelfth day of the second time
    let (from, to) = (utc(2026, 4, 12, 0, 0), utc(2026, 4, 20, 0, 0));
    for (start, end, want) in [
        (
            "DTSTART;VALUE=DATE:20260101",
            "DTEND;VALUE=DATE:20260115",
            When::Date("2026-04-01".into()),
        ),
        (
            "DTSTART:20260101T090000Z",
            "DTEND:20260115T090000Z",
            When::Ms(utc(2026, 4, 1, 9, 0)),
        ),
    ] {
        let rule = "RRULE:FREQ=MONTHLY;INTERVAL=3";
        let text = ics(&["BEGIN:VEVENT", "UID:q", start, end, rule, "END:VEVENT"]);
        let parsed = parse_calendar(&text, from, to, 5000, &BERLIN).unwrap();
        let found: Vec<_> = parsed.occurrences.iter().map(|o| &o.start).collect();
        assert_eq!(found, [&want]);
    }
}

#[test]
fn a_repeat_goes_on_to_the_end_of_the_window_in_a_zone_ahead_of_utc() {
    let text = ics(&[
        "BEGIN:VEVENT",
        "UID:daily",
        "DTSTART:20260105T090000",
        "RRULE:FREQ=DAILY",
        "END:VEVENT",
    ]);
    // 9:00 in Berlin is 8:00 UTC: the window ends half an hour later
    let (from, to) = (utc(2026, 1, 6, 0, 0), utc(2026, 1, 7, 8, 30));
    let found = parse_calendar(&text, from, to, 5000, &BERLIN).unwrap();
    assert_eq!(found.occurrences.len(), 2);
}

#[test]
fn an_alarm_before_the_end_of_an_all_day_event_counts_from_its_end() {
    let text = ics(&[
        "BEGIN:VEVENT",
        "UID:fair",
        "DTSTART;VALUE=DATE:20260105",
        "DTEND;VALUE=DATE:20260107",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER;RELATED=END:-PT6H",
        "END:VALARM",
        "END:VEVENT",
    ]);
    let found = parse_calendar(&text, WIDE.0, WIDE.1, 5000, &BERLIN).unwrap();
    // Two days on, six hours before midnight: 18:00 of the second day
    assert_eq!(found.occurrences[0].alarms, [42 * 60]);
}

#[test]
fn events_that_share_a_uid_each_get_a_key() {
    // Some calendars write one UID for all their events; the app's lists need a key for each
    let start = "DTSTART:20260101T090000Z";
    let events = ["UID:u#2", "UID:u", "UID:u", "UID:u"]
        .map(|uid| ["BEGIN:VEVENT", uid, start, "END:VEVENT"]);
    let parsed = parse_calendar(&ics(&events.concat()), WIDE.0, WIDE.1, 5000, &BERLIN).unwrap();
    let mut keys: Vec<_> = parsed.occurrences.iter().map(|o| &o.key).collect();
    keys.sort();
    assert_eq!(keys, ["u", "u#2", "u#3", "u#4"]);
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
fn a_repeat_ends_when_its_calendar_says() {
    let daily = |time: &str, until: &str| {
        let start = format!("DTSTART;TZID=America/New_York:20261019T{time}");
        let rule = format!("RRULE:FREQ=DAILY;UNTIL={until}");
        let text = ics(&["BEGIN:VEVENT", "UID:u", &start, &rule, "END:VEVENT"]);
        starts(&NEW_YORK, &text).len()
    };
    // A date: that whole day still counts, and midnight after it doesn't
    assert_eq!(daily("180000", "20261021"), 3);
    assert_eq!(daily("000000", "20261021"), 3);
    // A time in UTC (18:00 in New York is 22:00 there), and one in the event's own zone
    assert_eq!(daily("180000", "20261021T220000Z"), 3);
    assert_eq!(daily("180000", "20261021T215959Z"), 2);
    assert_eq!(daily("180000", "20261021T180000"), 3);
    assert_eq!(daily("180000", "20261021T175959"), 2);
}

#[test]
fn an_extra_date_in_utc_is_that_instant() {
    let text = ics(&[
        "BEGIN:VEVENT",
        "UID:r",
        "DTSTART;TZID=America/New_York:20261019T180000",
        "RDATE:20261021T120000Z",
        "END:VEVENT",
    ]);
    assert_eq!(
        starts(&NEW_YORK, &text),
        [
            json!(utc(2026, 10, 19, 22, 0)),
            json!(utc(2026, 10, 21, 12, 0))
        ]
    );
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
    fn an_event_keeps_a_hundred_alarms() {
        let alarms: String = (0..1_000)
            .map(|n| format!("BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT{n}M\r\nEND:VALARM\r\n"))
            .collect();
        let out = read(&format!(
            "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART:20261215T110000Z\r\n{alarms}END:VEVENT\r\nEND:VCALENDAR\r\n"
        ))
        .unwrap();
        assert_eq!(out.occurrences[0].alarms.len(), 100);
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
        let (found, spent) = read_with(&ics(&[&lines.join("\r\n")]), &BERLIN, MAX_WORK);
        let start = 1_782_892_800_000.0;
        assert_eq!(found[0].start, When::Ms(start));
        // Year by year it's hundreds of times as much
        assert!(spent < 60_000_000, "{spent}");
    }

    /// Reads a calendar with `units` of work: its occurrences, and the work that took
    fn read_with(text: &str, host: &dyn ZoneHost, units: u64) -> (Vec<CalendarOccurrence>, u64) {
        let work = Rc::new(Work::new(units));
        let found = parse_within(text, WIDE.0, WIDE.1, 5000, host, &work).unwrap();
        (found.occurrences, units - work.left.get())
    }

    /// The zones of `BERLIN`, each question they're asked counted
    struct Asked(Rc<Cell<u64>>);

    struct Counting(Zone, Rc<Cell<u64>>);

    impl crate::quickadd::Offsets for Counting {
        fn offset_ms(&self, t: f64) -> f64 {
            self.1.set(self.1.get() + 1);
            self.0.offset_at(t)
        }
    }

    impl ZoneHost for Asked {
        fn named(&self, name: &str) -> Option<Zone> {
            let zone = BERLIN.named(name)?;
            Some(Zone::new(Counting(zone, Rc::clone(&self.0))))
        }
        fn local(&self) -> Zone {
            Zone::new(Counting(BERLIN.local(), Rc::clone(&self.0)))
        }
    }

    fn event(lines: &[&str]) -> String {
        format!("BEGIN:VEVENT\r\n{}\r\nEND:VEVENT", lines.join("\r\n"))
    }

    #[test]
    fn events_all_over_a_few_years_ask_for_few_offsets() {
        // Every one in Berlin at a time of its own, over ten years
        let events: Vec<String> = (0..40_000)
            .map(|i| {
                let (y, m, d) = civil_from_days(days_from_civil(2020, 1, 1) + i % 3_650);
                let time = format!("{:02}{:02}{:02}", i % 24, i % 60, i / 3_650);
                let start = format!("DTSTART;TZID=Europe/Berlin:{y}{m:02}{d:02}T{time}");
                event(&[&format!("UID:{i}"), &start])
            })
            .collect();
        let events: Vec<&str> = events.iter().map(String::as_str).collect();
        let asked = Rc::new(Cell::new(0));
        let work = Rc::new(Work::new(MAX_WORK));
        let host = Asked(Rc::clone(&asked));
        let to = WIDE.1;
        let found = parse_within(&ics(&events), 0.0, to, 50_000, &host, &work).unwrap();
        assert_eq!(found.occurrences.len(), 40_000);
        // Two or so a day apart, and some twenty for each time the clocks change
        assert!((1_000..3_000).contains(&asked.get()), "{}", asked.get());
        assert!(work.left.get() > MAX_WORK / 2);
        for o in found.occurrences.iter().step_by(37) {
            let i: i64 = o.uid.parse().unwrap();
            let (y, m, d) = civil_from_days(days_from_civil(2020, 1, 1) + i % 3_650);
            let zone = tzdb::named("Europe/Berlin");
            let start = zone_ms(&zone, y, m, d, i % 24, i % 60, i / 3_650);
            assert_eq!(o.start, When::Ms(start), "{i}");
        }
    }

    #[test]
    fn one_file_asks_the_host_so_many_times_at_most() {
        // Days over three hundred years, in more zones than there is work for
        let mut events = vec![event(&[
            "UID:first",
            "DTSTART;TZID=Europe/Berlin:20260601T100000",
        ])];
        for zone in ["Asia/Tokyo", "America/New_York", "Europe/Paris"] {
            let days = (0..110_000).step_by(2).map(|i| {
                let (y, m, d) = civil_from_days(days_from_civil(1810, 1, 1) + i);
                format!("{y}{m:02}{d:02}T100000")
            });
            let days = days.collect::<Vec<_>>().join(",");
            let start = format!("DTSTART;TZID={zone}:20260601T100000");
            events.push(event(&[
                &format!("UID:{zone}"),
                &start,
                &format!("RDATE;TZID={zone}:{days}"),
            ]));
        }
        // Known already, UTC, and a day that would need another question
        for start in [
            ";TZID=Europe/Berlin:20260601T120000",
            ":20260601T130000Z",
            ";TZID=Europe/Berlin:20270601T100000",
        ] {
            events.push(event(&["UID:last", &format!("DTSTART{start}")]));
        }
        let events: Vec<&str> = events.iter().map(String::as_str).collect();
        let asked = Rc::new(Cell::new(0));
        let host = Asked(Rc::clone(&asked));
        let found = parse_calendar(&ics(&events), WIDE.0, WIDE.1, 50_000, &host).unwrap();
        assert!((40_000..50_000).contains(&asked.get()), "{}", asked.get());
        let last = found.occurrences.iter().filter(|o| o.uid == "last");
        let last: Vec<&When> = last.map(|o| &o.start).collect();
        let hours = |h: f64| When::Ms(1_780_308_000_000.0 + h * 3_600_000.0);
        assert_eq!(last, [&hours(0.0), &hours(3.0)]);
        let first = found.occurrences.iter().find(|o| o.uid == "first");
        assert_eq!(first.unwrap().start, hours(-2.0));
    }

    #[test]
    fn names_of_zones_count_as_work_and_are_asked_for_once() {
        let named = |name: &str| {
            let start = format!("DTSTART;TZID={name}:20260601T100000");
            event(&[&format!("UID:{name}"), &start])
        };
        let (_, one) = read_with(&ics(&[&named("Europe/Berlin")]), &BERLIN, MAX_WORK);
        let two = [named("Europe/Berlin"), named("x/EUROPE/berlin")];
        let (found, same) = read_with(&ics(&[&two[0], &two[1]]), &BERLIN, MAX_WORK);
        assert_eq!(found[0].start, found[1].start);
        // Only `x/EUROPE/berlin` itself is new
        assert_eq!(same, one + NAME_WORK);
    }

    #[test]
    fn a_time_that_cant_be_worked_out_is_left_out() {
        let zone = |id: &str| {
            let lines = [
                "BEGIN:VTIMEZONE",
                &format!("TZID:{id}"),
                "BEGIN:STANDARD",
                "DTSTART:19700101T000000",
                "TZOFFSETFROM:+0300",
                "TZOFFSETTO:+0300",
                "END:STANDARD",
                "BEGIN:STANDARD",
                "DTSTART:20250101T000000",
                "RRULE:FREQ=YEARLY",
                "TZOFFSETFROM:+0300",
                "TZOFFSETTO:+0500",
                "END:STANDARD",
                "END:VTIMEZONE",
            ];
            lines.join("\r\n")
        };
        let at = |uid: &str, zone: &str, day: &str| {
            let start = format!("DTSTART;TZID={zone}:{day}T100000");
            event(&[&format!("UID:{uid}"), &start])
        };
        let rule = [
            "UID:r",
            "DTSTART:20200101T000000Z",
            "RRULE:FREQ=MINUTELY;COUNT=1000",
        ];
        let text = ics(&[
            &zone("One"),
            &zone("Two"),
            &at("before", "One", "20260601"),
            &event(&rule),
            &at("known", "One", "20260602"),
            &at("later year", "One", "20280601"),
            &at("other zone", "Two", "20260601"),
            &at("unasked", "Asia/Tokyo", "20260601"),
            &at("floating", "", "20260601"),
        ]);
        let all = [
            "before",
            "floating",
            "known",
            "later year",
            "other zone",
            "unasked",
        ];
        // However much work there is, an event has its one time or isn't there
        let mut starts: BTreeMap<String, Vec<When>> = BTreeMap::new();
        for units in (0..1_500_000).step_by(5_000) {
            for o in read_with(&text, &BERLIN, units).0 {
                if o.uid != "r" {
                    starts.entry(o.uid.clone()).or_default().push(o.start);
                }
            }
        }
        assert!(starts.keys().eq(all.iter()));
        for (uid, starts) in &starts {
            assert!(starts.iter().all(|s| *s == starts[0]), "{uid}: {starts:?}");
        }
        assert!(starts["known"].len() > starts["other zone"].len());
    }

    #[test]
    fn a_rule_that_began_long_ago_starts_at_the_window() {
        let since = |year: &str| {
            let start = format!("DTSTART:{year}0101T100000Z");
            let text = ics(&[&event(&["UID:a", &start, "RRULE:FREQ=DAILY"])]);
            let (found, spent) = read_with(&text, &BERLIN, MAX_WORK);
            assert!(found.len() > 3_000, "{}", found.len());
            spent
        };
        let (old, new) = (since("1800"), since("2019"));
        assert!(old < new + new / 10, "{old} {new}");
    }

    #[test]
    fn onsets_at_the_same_time_count_as_work() {
        let onset = "BEGIN:STANDARD\r\nDTSTART:20260101T000000\r\nTZOFFSETFROM:+9900\r\n\
                     TZOFFSETTO:-9900\r\nEND:STANDARD\r\n";
        let zone = format!(
            "BEGIN:VTIMEZONE\r\nTZID:Own\r\n{}END:VTIMEZONE",
            onset.repeat(1_000)
        );
        let root = parse_text(&ics(&[&zone])).unwrap().unwrap();
        let zone = VTimezone::new(root.comps_named("vtimezone").next().unwrap().clone());
        let work = Work::new(MAX_WORK);
        // Between the time they happen and the one they show
        let at = days_from_civil(2026, 1, 1) * 86_400 - 150 * 3_600;
        zone.offset(at, 2026, &work).unwrap();
        let before = work.left.get();
        zone.offset(at, 2026, &work).unwrap();
        let spent = before - work.left.get();
        assert!(spent >= 900 * 3, "{spent}");
    }

    #[test]
    fn what_comes_after_a_full_result_isnt_kept() {
        let root = parse_text(&ics(&[&minutely("a", &[])])).unwrap().unwrap();
        let zones = Zones::new(&root, &BERLIN, Rc::new(Work::new(MAX_WORK)));
        let vevent = root.comps_named("vevent").next().unwrap();
        let mut event = raw_event(vevent).unwrap().unwrap();
        event.repeats = true;
        let mut kept = Kept {
            max: 1_000,
            found: Vec::new(),
            used: BTreeMap::new(),
            full: false,
        };
        for i in 0..10_000 {
            let at = Instance {
                date: (2026, 6, 1),
                start_ms: f64::from(i),
            };
            let o = event.found(0.0, &at, format!("a/{i}"), &zones).unwrap();
            kept.push(o, true);
            // Once it was cut to a thousand, it stays there
            let most = if i < 1_999 { 2_000 } else { 1_000 };
            assert!(kept.found.len() <= most && kept.used.len() <= most);
        }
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
        let zones = Zones::new(&root, &BERLIN, Rc::new(Work::new(MAX_WORK)));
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
        let zones = Zones::new(&root, &BERLIN, Rc::new(Work::new(200 * OCCURRENCE_WORK)));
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
