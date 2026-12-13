//! Spot checks of the port; the core's own tests run against it through the WASM shim.

use super::*;

fn berlin() -> Zone {
    tzdb::named("Europe/Berlin")
}

/// new Date(2026, 9, 11, 10, 0) in Berlin, a Sunday
const NOW: f64 = 1_791_705_600_000.0;

fn q(input: &str) -> QuickAdd {
    parse_quick_add(input, NOW, &berlin(), &Reading::language("en"), &[], &[])
}

fn due(date: &str, time: Option<&str>) -> Option<Due> {
    Some(Due {
        date: date.to_owned(),
        time: time.map(str::to_owned),
    })
}

#[test]
fn reads_a_date_and_a_time() {
    let r = q("dentist friday 3pm");
    assert_eq!(r.title, "dentist");
    assert_eq!(r.when, due("2026-10-16", Some("15:00")));
    assert_eq!(r.matched.as_deref(), Some("friday 3pm"));
}

#[test]
fn every_pattern_compiles() {
    for input in [
        "Call mom tomorrow 3pm #home !high ~Work {fri}",
        "Zahnarzt am 12.10. um 15 Uhr",
        "rent every month on the 15th",
        "jeden zweiten Montag Sport",
        "halb 3 Termin morgen",
        "Müll Do",
        "every dec 24 gifts",
        "24.12.-31.12. Urlaub",
        "the 24th at 3pm",
        "am Wochenende putzen",
        "Ende des Monats Abschluss",
        "übernächste Woche Zahnarzt",
        "call mom this evening",
        "x 😀 é tomorrow",
    ] {
        let _ = q(input);
        let _ = parse_quick_add(input, NOW, &berlin(), &Reading::language("de"), &[], &[]);
    }
    assert_eq!(jsre::failed(), Vec::<String>::new());
}

#[test]
fn spans_are_utf16() {
    let spans = date_spans("😀 tomorrow", NOW, &berlin(), &Reading::default(), &[], &[]);
    assert_eq!(
        spans,
        vec![Span {
            start: 3,
            end: 11,
            deadline: false
        }]
    );
}

/// What TS reads, where Unicode case folding would read more: without `u`, JS's `i` doesn't fold
/// ſ to s nor the Kelvin sign to k (the review of 82BgqYXG)
#[test]
fn case_folds_as_js() {
    for input in ["report every ſunday", "x every wee\u{212A}"] {
        let r = q(input);
        assert_eq!((r.repeat, r.when), (None, None), "{input}");
    }
    let de = parse_quick_add(
        "Bericht jeden Dienſtag",
        NOW,
        &berlin(),
        &Reading::language("de"),
        &[],
        &[],
    );
    assert_eq!((de.repeat, de.when), (None, None));
    let r = q("x tueſday");
    assert_eq!(r.title, "x ſday");
    assert_eq!(r.when, due("2026-10-13", None));
}
