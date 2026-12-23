//! The reader, rules and zones on their own: RFC 5545's examples (3.8.5.3, as ical.js expands
//! them) and VTIMEZONE offsets against jiff's database.

use super::Work;
use super::ics::{self, Component, Value};
use super::recur::{Recur, Start, fields, wall};
use super::vtimezone::VTimezone;
use std::cell::Cell;

fn any_work() -> Work {
    Work(Cell::new(u64::MAX))
}

/// `YYYY-MM-DDTHH:MM:SS` as wall-clock seconds
fn at(s: &str) -> super::recur::WallSecs {
    let n = |r: std::ops::Range<usize>| s.get(r).unwrap().parse::<i64>().unwrap();
    wall(&ics::Time {
        year: n(0..4),
        month: n(5..7),
        day: n(8..10),
        hour: n(11..13),
        minute: n(14..16),
        second: n(17..19),
        is_date: false,
        utc: false,
    })
}

fn component(lines: &[&str]) -> Component {
    // As `parseCalendar` hands it over: line ends normalized
    let text = lines.join("\n");
    let mut top = ics::parse(&text).unwrap();
    assert_eq!(top.len(), 1);
    top.remove(0)
}

#[test]
fn reads_folded_lines_parameters_and_escapes() {
    let c = component(&[
        "BEGIN:VEVENT",
        "SUMMARY:One\\, two\\; three\\nfour",
        " and more",
        "ATTENDEE;CN=\"Doe; Jane: Dr.\";PARTSTAT=ACCEPTED:mailto:jane@example.com",
        "dtstart;tzid=Europe/Berlin:20260301T090000",
        "EXDATE:20260302T090000Z,20260303T090000Z",
        "DURATION:-P1DT2H",
        "END:VEVENT",
    ]);
    assert_eq!(c.name, "vevent");
    assert_eq!(
        c.text("summary").as_deref(),
        Some("One, two; three\nfourand more")
    );
    let attendee = c.prop("attendee").unwrap();
    assert_eq!(attendee.param("cn"), Some("Doe; Jane: Dr."));
    assert_eq!(attendee.param("partstat"), Some("ACCEPTED"));
    assert_eq!(attendee.first_str(), Some("mailto:jane@example.com"));
    let start = c.prop("dtstart").unwrap();
    assert_eq!(start.param("tzid"), Some("Europe/Berlin"));
    let Ok(Some(Value::Time(t))) = start.first() else {
        panic!("no start");
    };
    assert_eq!(
        (t.year, t.month, t.day, t.hour, t.is_date, t.utc),
        (2026, 3, 1, 9, false, false)
    );
    let exdates = c.prop("exdate").unwrap().all().unwrap();
    assert_eq!(exdates.len(), 2);
    assert!(matches!(exdates.first(), Some(Value::Time(t)) if t.utc && t.day == 2));
    assert!(matches!(
        c.prop("duration").unwrap().first(),
        Ok(Some(Value::Duration(-93_600)))
    ));
}

#[test]
fn reads_lf_files_and_nested_components() {
    let text = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nBEGIN:VALARM\nTRIGGER:-PT15M\nEND:VALARM\nEND:VEVENT\nEND:VCALENDAR\n";
    let top = ics::parse(text).unwrap();
    let cal = top.first().unwrap();
    let ev = cal.comps_named("vevent").next().unwrap();
    assert_eq!(ev.text("uid").as_deref(), Some("a"));
    assert_eq!(ev.comps_named("valarm").count(), 1);
}

#[test]
fn fails_where_ical_js_fails() {
    for text in [
        "BEGIN:VEVENT\nNO COLON\nEND:VEVENT",
        "BEGIN:VEVENT\nX;=1:v\nEND:VEVENT",
        "BEGIN:VEVENT\nX;A=\"open:v\nEND:VEVENT",
    ] {
        assert!(ics::parse(text).is_err(), "{text:?}");
    }
    for rule in [
        "FREQ=FORTNIGHTLY",
        "FREQ=WEEKLY;BYDAY=XX",
        "FREQ=WEEKLY;INTERVAL=x",
        "FREQ=WEEKLY;WKST=XY",
    ] {
        assert!(Recur::parse(rule).is_err(), "{rule}");
    }
}

/// `YYYYMMDDTHHMMSS` → a start
fn start(at: &str, is_date: bool) -> Start {
    let n = |r: std::ops::Range<usize>| at.get(r).map_or(0, |s| s.parse::<i64>().unwrap());
    Start {
        year: n(0..4),
        month: n(4..6),
        day: n(6..8),
        hour: n(9..11),
        minute: n(11..13),
        second: n(13..15),
        is_date,
    }
}

/// The first `n` occurrences of `rule` from `at`, as `YYYYMMDDTHHMM` (DTSTART first, as a
/// series lists it, when the rule doesn't give it)
fn occurrences(rule: &str, at: &str, n: usize) -> Vec<String> {
    let r = Recur::parse(rule).unwrap();
    let until = r.until().unwrap().map(|u| wall(&u));
    let s = start(at, at.len() == 8);
    let first = wall(&ics::Time {
        year: s.year,
        month: s.month,
        day: s.day,
        hour: s.hour,
        minute: s.minute,
        second: s.second,
        is_date: s.is_date,
        utc: false,
    });
    let mut out = vec![first];
    let work = any_work();
    out.extend(r.iter(s, until, &work).filter(|&t| t != first).take(n));
    out.sort_unstable();
    out.into_iter()
        .take(n)
        .map(|t| {
            let (y, mo, d, h, mi, _) = fields(t);
            format!("{y:04}{mo:02}{d:02}T{h:02}{mi:02}")
        })
        .collect()
}

#[test]
fn expands_rfc_5545_examples() {
    let cases: [(&str, &str, &[&str]); 12] = [
        // Daily for 10 occurrences
        (
            "FREQ=DAILY;COUNT=3",
            "19970902T090000",
            &["19970902T0900", "19970903T0900", "19970904T0900"],
        ),
        // Every other day until a date
        (
            "FREQ=DAILY;INTERVAL=2;UNTIL=19970908T000000",
            "19970902T090000",
            &["19970902T0900", "19970904T0900", "19970906T0900"],
        ),
        // Weekly on Tuesday and Thursday for five weeks
        (
            "FREQ=WEEKLY;COUNT=4;WKST=SU;BYDAY=TU,TH",
            "19970902T090000",
            &[
                "19970902T0900",
                "19970904T0900",
                "19970909T0900",
                "19970911T0900",
            ],
        ),
        // Every other week on Monday, Wednesday and Friday
        (
            "FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=MO,WE,FR;COUNT=4",
            "19970901T090000",
            &[
                "19970901T0900",
                "19970903T0900",
                "19970905T0900",
                "19970915T0900",
            ],
        ),
        // Monthly on the first Friday
        (
            "FREQ=MONTHLY;COUNT=3;BYDAY=1FR",
            "19970905T090000",
            &["19970905T0900", "19971003T0900", "19971107T0900"],
        ),
        // Monthly on the second-to-last Monday
        (
            "FREQ=MONTHLY;COUNT=3;BYDAY=-2MO",
            "19970922T090000",
            &["19970922T0900", "19971020T0900", "19971117T0900"],
        ),
        // Monthly on the last Friday, as calendars write it
        (
            "FREQ=MONTHLY;BYDAY=-1FR",
            "20260130T100000",
            &["20260130T1000", "20260227T1000", "20260327T1000"],
        ),
        // The 31st skips the months without one
        (
            "FREQ=MONTHLY;BYMONTHDAY=31;COUNT=3",
            "20260131T100000",
            &["20260131T1000", "20260331T1000", "20260531T1000"],
        ),
        // The last work day of the month
        (
            "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3",
            "20260130T090000",
            &["20260130T0900", "20260227T0900", "20260331T0900"],
        ),
        // Yearly in June and July
        (
            "FREQ=YEARLY;COUNT=4;BYMONTH=6,7",
            "19970610T090000",
            &[
                "19970610T0900",
                "19970710T0900",
                "19980610T0900",
                "19980710T0900",
            ],
        ),
        // February 29th, every leap year
        (
            "FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=2",
            "20240229",
            &["20240229T0000", "20280229T0000", "20320229T0000"],
        ),
        // Every 20 minutes from 9:00 to 9:40
        (
            "FREQ=MINUTELY;INTERVAL=20;COUNT=3",
            "19970902T090000",
            &["19970902T0900", "19970902T0920", "19970902T0940"],
        ),
    ];
    for (rule, at, want) in cases {
        // Bounded rules give no more than listed
        let bounded = rule.contains("COUNT") || rule.contains("UNTIL");
        let n = want.len() + if bounded { 2 } else { 0 };
        assert_eq!(occurrences(rule, at, n), want, "{rule}");
    }
}

#[test]
fn dtstart_counts_toward_count_in_daily_rules() {
    // DTSTART is a Sunday, outside the rule: it's the first of the three
    assert_eq!(
        occurrences("FREQ=DAILY;BYDAY=MO;COUNT=3", "20260301T090000", 9),
        ["20260301T0900", "20260302T0900", "20260309T0900"]
    );
}

#[test]
fn rules_that_never_match_end() {
    assert!(occurrences("FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30", "20260101T000000", 5).len() == 1);
    // Out of range: ical.js rejects the rule
    assert!(Recur::parse("FREQ=MONTHLY;BYMONTHDAY=32").is_err());
}

const BERLIN: &[&str] = &[
    "BEGIN:VTIMEZONE",
    "TZID:Europe/Berlin",
    "BEGIN:DAYLIGHT",
    "TZOFFSETFROM:+0100",
    "TZOFFSETTO:+0200",
    "DTSTART:19700329T020000",
    "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
    "END:DAYLIGHT",
    "BEGIN:STANDARD",
    "TZOFFSETFROM:+0200",
    "TZOFFSETTO:+0100",
    "DTSTART:19701025T030000",
    "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
    "END:STANDARD",
    "END:VTIMEZONE",
];

#[test]
fn vtimezone_offsets_match_the_zone_database() {
    let work = any_work();
    let tz = VTimezone::new(component(BERLIN));
    let berlin = jiff::tz::TimeZone::get("Europe/Berlin").unwrap();
    let mut checked = 0;
    // Every 7 hours through 2020–2030: walk wall-clock times, skip the hours a change touches
    let from = at("2020-01-01T00:00:00");
    let to = at("2030-01-01T00:00:00");
    let mut t = from;
    while t < to {
        let (y, ..) = fields(t);
        let offset = tz.offset(t, y, &work).unwrap();
        let instant = jiff::Timestamp::from_second(t - offset).unwrap();
        let (_, mo, d, h, ..) = fields(t);
        let near_change = (mo == 3 || mo == 10) && d >= 25 && (1..=3).contains(&h);
        if !near_change {
            let want = i64::from(berlin.to_offset(instant).seconds());
            assert_eq!(offset, want, "{:?}", fields(t));
            checked += 1;
        }
        t += 7 * 3_600;
    }
    assert!(checked > 12_000);
}

#[test]
fn vtimezone_gaps_and_overlaps_as_ical_js() {
    let work = any_work();
    let tz = VTimezone::new(component(BERLIN));
    // 02:30 on the spring night doesn't exist: the new offset
    assert_eq!(tz.offset(at("2026-03-29T02:30:00"), 2026, &work), Ok(7_200));
    // 02:30 on the autumn night happens twice: standard time
    assert_eq!(tz.offset(at("2026-10-25T02:30:00"), 2026, &work), Ok(3_600));
    assert_eq!(tz.offset(at("2026-10-25T01:59:59"), 2026, &work), Ok(7_200));
    assert_eq!(tz.offset(at("2026-10-25T03:00:00"), 2026, &work), Ok(3_600));
    // Before its first change: no offset
    assert_eq!(tz.offset(at("1960-06-01T12:00:00"), 1960, &work), Ok(0));
}
