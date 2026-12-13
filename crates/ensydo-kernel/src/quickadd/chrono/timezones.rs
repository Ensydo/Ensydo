//! chrono-node's `timezone.ts`: the abbreviations it knows, with the daylight saving rules of the
//! ambiguous ones (CET, CT, ET, MT, PT).
#![expect(
    clippy::float_cmp,
    reason = "JS numbers: integral values compared exactly, as JS does"
)]

use super::super::jsdate::{JsDate, Zone};
use std::cmp::Ordering;

/// A zone with daylight saving: its two offsets (minutes) and when it starts and ends
struct DstRule {
    during: f64,
    non: f64,
    start: fn(&Zone, f64) -> JsDate,
    end: fn(&Zone, f64) -> JsDate,
}

enum Tz {
    Fixed(f64),
    Dst(fn() -> DstRule),
}

/// `getNthWeekdayOfMonth(year, month, weekday, n, hour)`
fn nth_weekday(z: &Zone, year: f64, month: f64, weekday: f64, n: u8, hour: f64) -> JsDate {
    let mut day = 0.0;
    let mut i = 0;
    while i < n {
        day += 1.0;
        if JsDate::local(z, year, month - 1.0, day, 0.0, 0.0, 0.0, 0.0).day(z) == weekday {
            i += 1;
        }
    }
    JsDate::local(z, year, month - 1.0, day, hour, 0.0, 0.0, 0.0)
}

/// `getLastWeekdayOfMonth(year, month, weekday, hour)`
fn last_weekday(z: &Zone, year: f64, month: f64, weekday: f64, hour: f64) -> JsDate {
    let one_indexed = if weekday == 0.0 { 7.0 } else { weekday };
    let mut date = JsDate::local(z, year, month, 1.0, 12.0, 0.0, 0.0, 0.0);
    let first_next = if date.day(z) == 0.0 { 7.0 } else { date.day(z) };
    let diff = if first_next == one_indexed {
        7.0
    } else if first_next < one_indexed {
        7.0 + first_next - one_indexed
    } else {
        first_next - one_indexed
    };
    date.set_date(z, date.date(z) - diff);
    JsDate::local(z, year, month - 1.0, date.date(z), hour, 0.0, 0.0, 0.0)
}

fn us_start(z: &Zone, year: f64) -> JsDate {
    nth_weekday(z, year, 3.0, 0.0, 2, 2.0)
}
fn us_end(z: &Zone, year: f64) -> JsDate {
    nth_weekday(z, year, 11.0, 0.0, 1, 2.0)
}
fn us(during: f64, non: f64) -> DstRule {
    DstRule {
        during,
        non,
        start: us_start,
        end: us_end,
    }
}

fn cet() -> DstRule {
    DstRule {
        during: 120.0,
        non: 60.0,
        start: |z, y| last_weekday(z, y, 3.0, 0.0, 2.0),
        end: |z, y| last_weekday(z, y, 10.0, 0.0, 3.0),
    }
}
fn ct() -> DstRule {
    us(-300.0, -360.0)
}
fn et() -> DstRule {
    us(-240.0, -300.0)
}
fn mt() -> DstRule {
    us(-360.0, -420.0)
}
fn pt() -> DstRule {
    us(-420.0, -480.0)
}

/// `TIMEZONE_ABBR_MAP`
const MAP: &[(&str, Tz)] = &[
    ("ACDT", Tz::Fixed(630.0)),
    ("ACST", Tz::Fixed(570.0)),
    ("ADT", Tz::Fixed(-180.0)),
    ("AEDT", Tz::Fixed(660.0)),
    ("AEST", Tz::Fixed(600.0)),
    ("AFT", Tz::Fixed(270.0)),
    ("AKDT", Tz::Fixed(-480.0)),
    ("AKST", Tz::Fixed(-540.0)),
    ("ALMT", Tz::Fixed(360.0)),
    ("AMST", Tz::Fixed(-180.0)),
    ("AMT", Tz::Fixed(-240.0)),
    ("ANAST", Tz::Fixed(720.0)),
    ("ANAT", Tz::Fixed(720.0)),
    ("AQTT", Tz::Fixed(300.0)),
    ("ART", Tz::Fixed(-180.0)),
    ("AST", Tz::Fixed(-240.0)),
    ("AWDT", Tz::Fixed(540.0)),
    ("AWST", Tz::Fixed(480.0)),
    ("AZOST", Tz::Fixed(0.0)),
    ("AZOT", Tz::Fixed(-60.0)),
    ("AZST", Tz::Fixed(300.0)),
    ("AZT", Tz::Fixed(240.0)),
    ("BNT", Tz::Fixed(480.0)),
    ("BOT", Tz::Fixed(-240.0)),
    ("BRST", Tz::Fixed(-120.0)),
    ("BRT", Tz::Fixed(-180.0)),
    ("BST", Tz::Fixed(60.0)),
    ("BTT", Tz::Fixed(360.0)),
    ("CAST", Tz::Fixed(480.0)),
    ("CAT", Tz::Fixed(120.0)),
    ("CCT", Tz::Fixed(390.0)),
    ("CDT", Tz::Fixed(-300.0)),
    ("CEST", Tz::Fixed(120.0)),
    ("CET", Tz::Dst(cet)),
    ("CHADT", Tz::Fixed(825.0)),
    ("CHAST", Tz::Fixed(765.0)),
    ("CKT", Tz::Fixed(-600.0)),
    ("CLST", Tz::Fixed(-180.0)),
    ("CLT", Tz::Fixed(-240.0)),
    ("COT", Tz::Fixed(-300.0)),
    ("CST", Tz::Fixed(-360.0)),
    ("CT", Tz::Dst(ct)),
    ("CVT", Tz::Fixed(-60.0)),
    ("CXT", Tz::Fixed(420.0)),
    ("ChST", Tz::Fixed(600.0)),
    ("DAVT", Tz::Fixed(420.0)),
    ("EASST", Tz::Fixed(-300.0)),
    ("EAST", Tz::Fixed(-360.0)),
    ("EAT", Tz::Fixed(180.0)),
    ("ECT", Tz::Fixed(-300.0)),
    ("EDT", Tz::Fixed(-240.0)),
    ("EEST", Tz::Fixed(180.0)),
    ("EET", Tz::Fixed(120.0)),
    ("EGST", Tz::Fixed(0.0)),
    ("EGT", Tz::Fixed(-60.0)),
    ("EST", Tz::Fixed(-300.0)),
    ("ET", Tz::Dst(et)),
    ("FJST", Tz::Fixed(780.0)),
    ("FJT", Tz::Fixed(720.0)),
    ("FKST", Tz::Fixed(-180.0)),
    ("FKT", Tz::Fixed(-240.0)),
    ("FNT", Tz::Fixed(-120.0)),
    ("GALT", Tz::Fixed(-360.0)),
    ("GAMT", Tz::Fixed(-540.0)),
    ("GET", Tz::Fixed(240.0)),
    ("GFT", Tz::Fixed(-180.0)),
    ("GILT", Tz::Fixed(720.0)),
    ("GMT", Tz::Fixed(0.0)),
    ("GST", Tz::Fixed(240.0)),
    ("GYT", Tz::Fixed(-240.0)),
    ("HAA", Tz::Fixed(-180.0)),
    ("HAC", Tz::Fixed(-300.0)),
    ("HADT", Tz::Fixed(-540.0)),
    ("HAE", Tz::Fixed(-240.0)),
    ("HAP", Tz::Fixed(-420.0)),
    ("HAR", Tz::Fixed(-360.0)),
    ("HAST", Tz::Fixed(-600.0)),
    ("HAT", Tz::Fixed(-90.0)),
    ("HAY", Tz::Fixed(-480.0)),
    ("HKT", Tz::Fixed(480.0)),
    ("HLV", Tz::Fixed(-210.0)),
    ("HNA", Tz::Fixed(-240.0)),
    ("HNC", Tz::Fixed(-360.0)),
    ("HNE", Tz::Fixed(-300.0)),
    ("HNP", Tz::Fixed(-480.0)),
    ("HNR", Tz::Fixed(-420.0)),
    ("HNT", Tz::Fixed(-150.0)),
    ("HNY", Tz::Fixed(-540.0)),
    ("HOVT", Tz::Fixed(420.0)),
    ("ICT", Tz::Fixed(420.0)),
    ("IDT", Tz::Fixed(180.0)),
    ("IOT", Tz::Fixed(360.0)),
    ("IRDT", Tz::Fixed(270.0)),
    ("IRKST", Tz::Fixed(540.0)),
    ("IRKT", Tz::Fixed(540.0)),
    ("IRST", Tz::Fixed(210.0)),
    ("IST", Tz::Fixed(330.0)),
    ("JST", Tz::Fixed(540.0)),
    ("KGT", Tz::Fixed(360.0)),
    ("KRAST", Tz::Fixed(480.0)),
    ("KRAT", Tz::Fixed(480.0)),
    ("KST", Tz::Fixed(540.0)),
    ("KUYT", Tz::Fixed(240.0)),
    ("LHDT", Tz::Fixed(660.0)),
    ("LHST", Tz::Fixed(630.0)),
    ("LINT", Tz::Fixed(840.0)),
    ("MAGST", Tz::Fixed(720.0)),
    ("MAGT", Tz::Fixed(720.0)),
    ("MART", Tz::Fixed(-510.0)),
    ("MAWT", Tz::Fixed(300.0)),
    ("MDT", Tz::Fixed(-360.0)),
    ("MESZ", Tz::Fixed(120.0)),
    ("MEZ", Tz::Fixed(60.0)),
    ("MHT", Tz::Fixed(720.0)),
    ("MMT", Tz::Fixed(390.0)),
    ("MSD", Tz::Fixed(240.0)),
    ("MSK", Tz::Fixed(180.0)),
    ("MST", Tz::Fixed(-420.0)),
    ("MT", Tz::Dst(mt)),
    ("MUT", Tz::Fixed(240.0)),
    ("MVT", Tz::Fixed(300.0)),
    ("MYT", Tz::Fixed(480.0)),
    ("NCT", Tz::Fixed(660.0)),
    ("NDT", Tz::Fixed(-90.0)),
    ("NFT", Tz::Fixed(690.0)),
    ("NOVST", Tz::Fixed(420.0)),
    ("NOVT", Tz::Fixed(360.0)),
    ("NPT", Tz::Fixed(345.0)),
    ("NST", Tz::Fixed(-150.0)),
    ("NUT", Tz::Fixed(-660.0)),
    ("NZDT", Tz::Fixed(780.0)),
    ("NZST", Tz::Fixed(720.0)),
    ("OMSST", Tz::Fixed(420.0)),
    ("OMST", Tz::Fixed(420.0)),
    ("PDT", Tz::Fixed(-420.0)),
    ("PET", Tz::Fixed(-300.0)),
    ("PETST", Tz::Fixed(720.0)),
    ("PETT", Tz::Fixed(720.0)),
    ("PGT", Tz::Fixed(600.0)),
    ("PHOT", Tz::Fixed(780.0)),
    ("PHT", Tz::Fixed(480.0)),
    ("PKT", Tz::Fixed(300.0)),
    ("PMDT", Tz::Fixed(-120.0)),
    ("PMST", Tz::Fixed(-180.0)),
    ("PONT", Tz::Fixed(660.0)),
    ("PST", Tz::Fixed(-480.0)),
    ("PT", Tz::Dst(pt)),
    ("PWT", Tz::Fixed(540.0)),
    ("PYST", Tz::Fixed(-180.0)),
    ("PYT", Tz::Fixed(-240.0)),
    ("RET", Tz::Fixed(240.0)),
    ("SAMT", Tz::Fixed(240.0)),
    ("SAST", Tz::Fixed(120.0)),
    ("SBT", Tz::Fixed(660.0)),
    ("SCT", Tz::Fixed(240.0)),
    ("SGT", Tz::Fixed(480.0)),
    ("SRT", Tz::Fixed(-180.0)),
    ("SST", Tz::Fixed(-660.0)),
    ("TAHT", Tz::Fixed(-600.0)),
    ("TFT", Tz::Fixed(300.0)),
    ("TJT", Tz::Fixed(300.0)),
    ("TKT", Tz::Fixed(780.0)),
    ("TLT", Tz::Fixed(540.0)),
    ("TMT", Tz::Fixed(300.0)),
    ("TVT", Tz::Fixed(720.0)),
    ("ULAT", Tz::Fixed(480.0)),
    ("UTC", Tz::Fixed(0.0)),
    ("UYST", Tz::Fixed(-120.0)),
    ("UYT", Tz::Fixed(-180.0)),
    ("UZT", Tz::Fixed(300.0)),
    ("VET", Tz::Fixed(-210.0)),
    ("VLAST", Tz::Fixed(660.0)),
    ("VLAT", Tz::Fixed(660.0)),
    ("VUT", Tz::Fixed(660.0)),
    ("WAST", Tz::Fixed(120.0)),
    ("WAT", Tz::Fixed(60.0)),
    ("WEST", Tz::Fixed(60.0)),
    ("WESZ", Tz::Fixed(60.0)),
    ("WET", Tz::Fixed(0.0)),
    ("WEZ", Tz::Fixed(0.0)),
    ("WFT", Tz::Fixed(720.0)),
    ("WGST", Tz::Fixed(-120.0)),
    ("WGT", Tz::Fixed(-180.0)),
    ("WIB", Tz::Fixed(420.0)),
    ("WIT", Tz::Fixed(540.0)),
    ("WITA", Tz::Fixed(480.0)),
    ("WST", Tz::Fixed(780.0)),
    ("WT", Tz::Fixed(0.0)),
    ("YAKST", Tz::Fixed(600.0)),
    ("YAKT", Tz::Fixed(600.0)),
    ("YAPT", Tz::Fixed(600.0)),
    ("YEKST", Tz::Fixed(360.0)),
    ("YEKT", Tz::Fixed(360.0)),
];

/// `toTimezoneOffset(abbr, date)`: the offset in minutes the abbreviation names at `date`
pub(super) fn offset(abbr: &str, date: JsDate, z: &Zone) -> Option<f64> {
    let (_, tz) = MAP.iter().find(|(k, _)| *k == abbr)?;
    match tz {
        Tz::Fixed(o) => Some(*o),
        Tz::Dst(rule) => {
            let rule = rule();
            let year = date.year(z);
            let t = date.time();
            // `date > start && !(date > end)`: NaN compares false
            Some(
                if t > (rule.start)(z, year).time()
                    && t.partial_cmp(&(rule.end)(z, year).time()) != Some(Ordering::Greater)
                {
                    rule.during
                } else {
                    rule.non
                },
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dst_rules_follow_the_date() {
        let z = crate::quickadd::jsdate::tzdb::named("Europe/Berlin");
        let summer = JsDate::local(&z, 2026.0, 6.0, 1.0, 12.0, 0.0, 0.0, 0.0);
        let winter = JsDate::local(&z, 2026.0, 0.0, 1.0, 12.0, 0.0, 0.0, 0.0);
        assert_eq!(offset("CET", summer, &z), Some(120.0));
        assert_eq!(offset("CET", winter, &z), Some(60.0));
        assert_eq!(offset("PT", summer, &z), Some(-420.0));
        assert_eq!(offset("PT", winter, &z), Some(-480.0));
        assert_eq!(offset("UTC", winter, &z), Some(0.0));
        assert_eq!(offset("XYZ", winter, &z), None);
        // the mixed-case key, never found by the upper-cased lookup
        assert_eq!(offset("CHST", winter, &z), None);
    }
}
