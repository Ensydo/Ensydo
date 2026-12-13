//! chrono-node's shared parts: `common/parsers` (ISO, slashed dates, the time expression
//! parser both languages build on), `common/refiners`, `common/casualReferences.ts`,
//! `calculation/` and `utils/pattern.ts`.
#![expect(
    clippy::float_cmp,
    reason = "JS numbers: integral values compared exactly, as JS does"
)]

use super::super::jsdate::JsDate;
use super::super::jsre::{Re, re};
use super::super::text::{parse_int, trim, u16_len};
use super::{
    AM, C, Components, Context, Duration, Extracted, Found, Merging, PM, PMatch, Parser, Reference,
    add_duration, assign_similar_date, assign_similar_time, imply_similar_date, imply_similar_time,
};

/// `matchAnyPattern`: the words, longest first (a stable sort, as JS's), dots escaped
pub(super) fn match_any(words: &[&str]) -> String {
    let mut sorted: Vec<&str> = words.to_vec();
    sorted.sort_by_key(|w| std::cmp::Reverse(u16_len(w)));
    format!("(?:{})", sorted.join("|").replace('.', "\\."))
}

/// `repeatedTimeunitPattern`
pub(super) fn repeated_timeunit_pattern(prefix: &str, single: &str, connector: &str) -> String {
    // Its capture groups as non-capturing ones: "(" not followed by "?"
    let mut no_capture = String::new();
    let mut chars = single.chars().peekable();
    while let Some(c) = chars.next() {
        no_capture.push(c);
        if c == '(' && chars.peek() != Some(&'?') {
            no_capture.push_str("?:");
        }
    }
    format!("{prefix}{no_capture}(?:{connector}{no_capture}){{0,10}}")
}

/// `findMostLikelyADYear`
pub(super) fn most_likely_ad_year(year: f64) -> f64 {
    if year < 100.0 {
        if year > 50.0 {
            year + 1900.0
        } else {
            year + 2000.0
        }
    } else {
        year
    }
}

/// `findYearClosestToRef`
pub(super) fn year_closest_to_ref(
    ctx: &Context<'_>,
    ref_date: JsDate,
    day: f64,
    month: f64,
) -> f64 {
    let z = ctx.z();
    let mut date = ref_date;
    date.set_month(z, month - 1.0);
    date.set_date(z, day);
    let next = add_duration(date, &mut Duration::of(super::Unit::Year, 1.0), z);
    let last = add_duration(date, &mut Duration::of(super::Unit::Year, -1.0), z);
    let r = ref_date.time();
    if (next.time() - r).abs() < (date.time() - r).abs() {
        date = next;
    } else if (last.time() - r).abs() < (date.time() - r).abs() {
        date = last;
    }
    date.year(z)
}

// casualReferences.ts

pub(super) fn now(r: &Reference) -> Components {
    let mut c = Components::new(r, &[]);
    assign_similar_date(&mut c, r.instant);
    assign_similar_time(&mut c, r.instant);
    c.assign(C::TimezoneOffset, r.timezone_offset());
    c.add_tag("casualReference/now");
    c
}

pub(super) fn today(r: &Reference) -> Components {
    let mut c = Components::new(r, &[]);
    assign_similar_date(&mut c, r.instant);
    imply_similar_time(&mut c, r.instant);
    c.delete(&[C::Meridiem]);
    c.add_tag("casualReference/today");
    c
}

pub(super) fn the_day_after(r: &Reference, n: f64) -> Components {
    let mut c = Components::new(r, &[]);
    let mut d = r.instant;
    d.set_date(&r.zone, d.date(&r.zone) + n);
    assign_similar_date(&mut c, d);
    imply_similar_time(&mut c, d);
    c.delete(&[C::Meridiem]);
    c
}

pub(super) fn tonight(r: &Reference) -> Components {
    let mut c = Components::new(r, &[]);
    assign_similar_date(&mut c, r.instant);
    c.imply(C::Hour, 22.0);
    c.imply(C::Meridiem, PM);
    c.add_tag("casualReference/tonight");
    c
}

fn part(r: &Reference, meridiem: f64, hour: f64, tag: &'static str) -> Components {
    let mut c = Components::new(r, &[]);
    c.imply(C::Meridiem, meridiem);
    c.imply(C::Hour, hour);
    c.imply(C::Minute, 0.0);
    c.imply(C::Second, 0.0);
    c.imply(C::Millisecond, 0.0);
    c.add_tag(tag);
    c
}

pub(super) fn evening(r: &Reference) -> Components {
    let mut c = Components::new(r, &[]);
    c.imply(C::Meridiem, PM);
    c.imply(C::Hour, 20.0);
    c.add_tag("casualReference/evening");
    c
}

pub(super) fn midnight(r: &Reference) -> Components {
    let mut c = Components::new(r, &[]);
    if r.instant.hours(&r.zone) > 2.0 {
        c.add_duration_as_implied(Duration::of(super::Unit::Day, 1.0));
    }
    c.assign(C::Hour, 0.0);
    c.imply(C::Minute, 0.0);
    c.imply(C::Second, 0.0);
    c.imply(C::Millisecond, 0.0);
    c.add_tag("casualReference/midnight");
    c
}

pub(super) fn morning(r: &Reference) -> Components {
    part(r, AM, 6.0, "casualReference/morning")
}

pub(super) fn afternoon(r: &Reference) -> Components {
    part(r, PM, 15.0, "casualReference/afternoon")
}

pub(super) fn noon(r: &Reference) -> Components {
    let mut c = Components::new(r, &[]);
    c.imply(C::Meridiem, AM);
    c.assign(C::Hour, 12.0);
    c.imply(C::Minute, 0.0);
    c.imply(C::Second, 0.0);
    c.imply(C::Millisecond, 0.0);
    c.add_tag("casualReference/noon");
    c
}

// calculation/weekdays.ts

/// A weekday's modifier: "this", "next", "last"
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Modifier {
    This,
    Next,
    Last,
}

pub(super) fn at_weekday(r: &Reference, weekday: f64, modifier: Option<Modifier>) -> Components {
    let days = days_to_weekday(r.instant.day(&r.zone), weekday, modifier);
    let mut c = Components::new(r, &[]);
    c.add_duration_as_implied(Duration::of(super::Unit::Day, days));
    c.assign(C::Weekday, weekday);
    c
}

fn days_to_weekday(ref_weekday: f64, weekday: f64, modifier: Option<Modifier>) -> f64 {
    match modifier {
        Some(Modifier::This) => days_forward(ref_weekday, weekday),
        Some(Modifier::Last) => days_backward(ref_weekday, weekday),
        Some(Modifier::Next) => {
            if ref_weekday == 0.0 {
                return if weekday == 0.0 { 7.0 } else { weekday };
            }
            if ref_weekday == 6.0 {
                if weekday == 6.0 {
                    return 7.0;
                }
                if weekday == 0.0 {
                    return 8.0;
                }
                return 1.0 + weekday;
            }
            if weekday < ref_weekday && weekday != 0.0 {
                days_forward(ref_weekday, weekday)
            } else {
                days_forward(ref_weekday, weekday) + 7.0
            }
        }
        None => {
            let back = days_backward(ref_weekday, weekday);
            let fwd = days_forward(ref_weekday, weekday);
            if fwd < -back { fwd } else { back }
        }
    }
}

pub(super) fn days_forward(ref_weekday: f64, weekday: f64) -> f64 {
    let n = weekday - ref_weekday;
    if n < 0.0 { n + 7.0 } else { n }
}

fn days_backward(ref_weekday: f64, weekday: f64) -> f64 {
    let n = weekday - ref_weekday;
    if n >= 0.0 { n - 7.0 } else { n }
}

// calculation/mergingCalculation.ts

pub(super) fn merge_date_time_result(date: &Found, time: &Found) -> Found {
    let mut result = date.clone();
    result.start = merge_date_time(&date.start, &time.start);
    if date.end.is_some() || time.end.is_some() {
        let end_date = date.end.as_ref().unwrap_or(&date.start);
        let end_time = time.end.as_ref().unwrap_or(&time.start);
        let mut end = merge_date_time(end_date, end_time);
        if date.end.is_none() && end.date().time() < result.start.date().time() {
            let z = end.zone().clone();
            let mut next = end.date();
            next.set_date(&z, next.date(&z) + 1.0);
            if end.is_certain(C::Day) {
                assign_similar_date(&mut end, next);
            } else {
                imply_similar_date(&mut end, next);
            }
        }
        result.end = Some(end);
    }
    result
}

fn merge_date_time(date: &Components, time: &Components) -> Components {
    let mut dt = date.clone();
    if time.is_certain(C::Hour) {
        dt.assign(C::Hour, time.n(C::Hour));
        dt.assign(C::Minute, time.n(C::Minute));
        if time.is_certain(C::Second) {
            dt.assign(C::Second, time.n(C::Second));
            if time.is_certain(C::Millisecond) {
                dt.assign(C::Millisecond, time.n(C::Millisecond));
            } else {
                dt.imply(C::Millisecond, time.n(C::Millisecond));
            }
        } else {
            dt.imply(C::Second, time.n(C::Second));
            dt.imply(C::Millisecond, time.n(C::Millisecond));
        }
    } else {
        dt.imply(C::Hour, time.n(C::Hour));
        dt.imply(C::Minute, time.n(C::Minute));
        dt.imply(C::Second, time.n(C::Second));
        dt.imply(C::Millisecond, time.n(C::Millisecond));
    }
    if time.is_certain(C::TimezoneOffset) {
        dt.assign(C::TimezoneOffset, time.n(C::TimezoneOffset));
    }
    let meaningful = date.get(C::Meridiem).is_some()
        && (date.is_certain(C::Meridiem)
            || date.tags.iter().any(|t| t.starts_with("casualReference/")));
    if time.is_certain(C::Meridiem) {
        dt.assign(C::Meridiem, time.n(C::Meridiem));
    } else if time.get(C::Meridiem).is_some() && !meaningful {
        dt.imply(C::Meridiem, time.n(C::Meridiem));
    }
    if dt.get(C::Meridiem) == Some(PM) && dt.n(C::Hour) < 12.0 {
        if time.is_certain(C::Hour) {
            dt.assign(C::Hour, dt.n(C::Hour) + 12.0);
        } else {
            dt.imply(C::Hour, dt.n(C::Hour) + 12.0);
        }
    }
    dt.add_tags(&date.tags.clone());
    dt.add_tags(&time.tags.clone());
    dt
}

// common/parsers

/// `ISOFormatParser`
pub(super) struct Iso;

impl Parser for Iso {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        re!(
            "(\\W|^)([0-9]{4})\\-([0-9]{1,2})\\-([0-9]{1,2})(?:T([0-9]{1,2}):([0-9]{1,2})(?::([0-9]{1,2})(?:\\.(\\d{1,4}))?)?(Z|([+-]\\d{2}):?(\\d{2})?)?)?(?=\\W|$)",
            "i"
        )
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let mut c = ctx.components(&[
            (C::Year, parse_int(m.s(1))),
            (C::Month, parse_int(m.s(2))),
            (C::Day, parse_int(m.s(3))),
        ]);
        if m.g(4).is_some() {
            c.assign(C::Hour, parse_int(m.s(4)));
            c.assign(C::Minute, parse_int(m.s(5)));
            if m.g(6).is_some() {
                c.assign(C::Second, parse_int(m.s(6)));
            }
            if m.g(7).is_some() {
                c.assign(C::Millisecond, parse_int(m.s(7)));
            }
            if m.g(8).is_some() {
                let mut offset = 0.0;
                if m.g(9).is_some_and(|g| !g.is_empty()) {
                    let hours = parse_int(m.s(9));
                    let minutes = if m.g(10).is_some() {
                        parse_int(m.s(10))
                    } else {
                        0.0
                    };
                    offset = hours * 60.0;
                    if offset < 0.0 {
                        offset -= minutes;
                    } else {
                        offset += minutes;
                    }
                }
                c.assign(C::TimezoneOffset, offset);
            }
        }
        c.add_tag("parser/ISOFormatParser");
        Some(Extracted::Components(c))
    }
}

/// `SlashDateFormatParser`
pub(super) struct Slash {
    pub(super) little_endian: bool,
}

impl Parser for Slash {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        re!(
            "([^\\d]|^)([0-3]{0,1}[0-9]{1})[\\/\\.\\-]([0-3]{0,1}[0-9]{1})(?:[\\/\\.\\-]([0-9]{4}|[0-9]{2}))?(\\W|$)",
            "i"
        )
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        let index = m.index + m.s(1).len();
        let index_end = m.index + m.whole().len() - m.s(5).len();
        if index > 0 && re!("\\d/?$").test(ctx.text.get(..index).unwrap_or("")) {
            return None;
        }
        if index_end < ctx.text.len() && re!("^/?\\d").test(ctx.text.get(index_end..).unwrap_or(""))
        {
            return None;
        }
        let text = ctx.text.get(index..index_end).unwrap_or("");
        if re!("^\\d\\.\\d$").test(text) || re!("^\\d\\.\\d{1,2}\\.\\d{1,2}\\s*$").test(text) {
            return None;
        }
        if m.g(4).is_none_or(str::is_empty) && !text.contains('/') {
            return None;
        }
        let mut result = ctx.result(index, text);
        let (mg, dg) = if self.little_endian { (3, 2) } else { (2, 3) };
        let mut month = parse_int(m.s(mg));
        let mut day = parse_int(m.s(dg));
        if (month < 1.0 || month > 12.0) && month > 12.0 {
            if (1.0..=12.0).contains(&day) && month <= 31.0 {
                std::mem::swap(&mut day, &mut month);
            } else {
                return None;
            }
        }
        if day < 1.0 || day > 31.0 {
            return None;
        }
        result.start.assign(C::Day, day);
        result.start.assign(C::Month, month);
        if m.g(4).is_some_and(|g| !g.is_empty()) {
            result
                .start
                .assign(C::Year, most_likely_ad_year(parse_int(m.s(4))));
        } else {
            let year = year_closest_to_ref(ctx, ctx.ref_date(), day, month);
            result.start.imply(C::Year, year);
        }
        result.add_tag("parser/SlashDateFormatParser");
        Some(Extracted::Result(result))
    }
}

/// `AbstractTimeExpressionParser`, with what each language sets
pub(super) struct TimeExpression {
    /// The primary pattern, prefix and suffix included
    pub(super) primary: fn() -> &'static Re,
    /// The following pattern
    pub(super) following: fn() -> &'static Re,
    /// `DETimeExpressionParser` turns down "2026" alone
    pub(super) german: bool,
}

/// `primaryTimePattern`
pub(super) fn primary_time_pattern(prefix: &str, suffix: &str) -> String {
    format!(
        "(^|\\s|T|\\b){prefix}(\\d{{1,4}})(?:(?:\\.|:|：)(\\d{{1,2}})(?:(?::|：)(\\d{{2}})(?:\\.(\\d{{1,6}}))?)?)?(?:\\s*(a\\.m\\.|p\\.m\\.|am?|pm?))?{suffix}"
    )
}

/// `followingTimePatten`
pub(super) fn following_time_pattern(phase: &str, suffix: &str) -> String {
    format!(
        "^({phase})(\\d{{1,4}})(?:(?:\\.|\\:|\\：)(\\d{{1,2}})(?:(?:\\.|\\:|\\：)(\\d{{1,2}})(?:\\.(\\d{{1,6}}))?)?)?(?:\\s*(a\\.m\\.|p\\.m\\.|am?|pm?))?{suffix}"
    )
}

const HOUR: usize = 2;
const MINUTE: usize = 3;
const SECOND: usize = 4;
const MILLI: usize = 5;
const AMPM: usize = 6;

impl Parser for TimeExpression {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        (self.primary)()
    }

    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        let Some(start) = self.primary_components(ctx, m) else {
            if re!("^\\d{4}").test(m.whole()) {
                m.index += 4;
            } else {
                m.index += m.whole().len();
            }
            return None;
        };
        let index = m.index + m.s(1).len();
        let text = m.whole().get(m.s(1).len()..).unwrap_or("").to_owned();
        let mut result = ctx.result(index, &text);
        result.start = start;
        m.index += m.whole().len();
        let remaining = ctx.text.get(m.index..).unwrap_or("");
        let following = (self.following)().exec(remaining);
        let fm = following.map(|f| PMatch {
            index: 0,
            groups: (0..f.groups.len())
                .map(|i| f.get(remaining, i).map(str::to_owned))
                .collect(),
        });
        if let Some(f) = &fm
            && re!("^\\d{3,4}").test(&text)
        {
            if re!("^\\s*([+-])\\s*\\d{2,4}$").test(f.whole()) {
                return None;
            }
            if re!("^\\s*([+-])\\s*\\d{2}\\W\\d{2}").test(f.whole()) {
                return None;
            }
        }
        let Some(f) = fm.filter(|f| !re!("^\\s*([+-])\\s*\\d{3,4}$").test(f.whole())) else {
            return without_following(result).map(Extracted::Result);
        };
        result.end = following_components(ctx, &f, &mut result);
        if result.end.is_some() {
            result.text.push_str(f.whole());
        }
        with_following(result).map(Extracted::Result)
    }
}

impl TimeExpression {
    fn primary_components(&self, ctx: &Context<'_>, m: &PMatch) -> Option<Components> {
        if self.german && re!("^\\s*\\d{4}\\s*$").test(m.whole()) {
            return None;
        }
        let mut c = ctx.components(&[]);
        let mut minute = 0.0;
        let mut meridiem = None;
        let mut hour = parse_int(m.s(HOUR));
        if hour > 100.0 {
            if m.s(HOUR).len() == 4 && m.g(MINUTE).is_none() && m.g(AMPM).is_none_or(str::is_empty)
            {
                return None;
            }
            if m.g(MINUTE).is_some() {
                return None;
            }
            minute = hour % 100.0;
            hour = (hour / 100.0).floor();
        }
        if hour > 24.0 {
            return None;
        }
        if let Some(mg) = m.g(MINUTE) {
            if mg.len() == 1 && m.g(AMPM).is_none_or(str::is_empty) {
                return None;
            }
            minute = parse_int(mg);
        }
        if minute >= 60.0 {
            return None;
        }
        if hour > 12.0 {
            meridiem = Some(PM);
        }
        if let Some(ampm) = m.g(AMPM) {
            if hour > 12.0 {
                return None;
            }
            let first = ampm.chars().next().map(|c| c.to_ascii_lowercase());
            if first == Some('a') {
                meridiem = Some(AM);
                if hour == 12.0 {
                    hour = 0.0;
                }
            }
            if first == Some('p') {
                meridiem = Some(PM);
                if hour != 12.0 {
                    hour += 12.0;
                }
            }
        }
        c.assign(C::Hour, hour);
        c.assign(C::Minute, minute);
        match meridiem {
            Some(v) => {
                c.assign(C::Meridiem, v);
            }
            None => {
                c.imply(C::Meridiem, if hour < 12.0 { AM } else { PM });
            }
        }
        if let Some(ms) = m.g(MILLI) {
            let ms = parse_int(ms.get(..3).unwrap_or(ms));
            if ms >= 1000.0 {
                return None;
            }
            c.assign(C::Millisecond, ms);
        }
        if let Some(s) = m.g(SECOND) {
            let s = parse_int(s);
            if s >= 60.0 {
                return None;
            }
            c.assign(C::Second, s);
        }
        if !self.german {
            super::en::time_suffix(&mut c, m.whole());
        }
        Some(c)
    }
}

/// `extractFollowingTimeComponents`
fn following_components(ctx: &Context<'_>, m: &PMatch, result: &mut Found) -> Option<Components> {
    let mut c = ctx.components(&[]);
    if let Some(ms) = m.g(MILLI) {
        let ms = parse_int(ms.get(..3).unwrap_or(ms));
        if ms >= 1000.0 {
            return None;
        }
        c.assign(C::Millisecond, ms);
    }
    if let Some(s) = m.g(SECOND) {
        let s = parse_int(s);
        if s >= 60.0 {
            return None;
        }
        c.assign(C::Second, s);
    }
    let mut hour = parse_int(m.s(HOUR));
    let mut minute = 0.0;
    let mut meridiem = -1.0;
    if let Some(mg) = m.g(MINUTE) {
        minute = parse_int(mg);
    } else if hour > 100.0 {
        minute = hour % 100.0;
        hour = (hour / 100.0).floor();
    }
    if minute >= 60.0 || hour > 24.0 {
        return None;
    }
    if hour >= 12.0 {
        meridiem = PM;
    }
    if let Some(ampm) = m.g(AMPM) {
        if hour > 12.0 {
            return None;
        }
        let first = ampm.chars().next().map(|c| c.to_ascii_lowercase());
        if first == Some('a') {
            meridiem = AM;
            if hour == 12.0 {
                hour = 0.0;
                if !c.is_certain(C::Day) {
                    c.add_duration_as_implied(Duration::of(super::Unit::Day, 1.0));
                }
            }
        }
        if first == Some('p') {
            meridiem = PM;
            if hour != 12.0 {
                hour += 12.0;
            }
        }
        if !result.start.is_certain(C::Meridiem) {
            if meridiem == AM {
                result.start.imply(C::Meridiem, AM);
                if result.start.get(C::Hour) == Some(12.0) {
                    result.start.assign(C::Hour, 0.0);
                }
            } else {
                result.start.imply(C::Meridiem, PM);
                if result.start.get(C::Hour) != Some(12.0) {
                    let h = result.start.n(C::Hour);
                    result.start.assign(C::Hour, h + 12.0);
                }
            }
        }
    }
    c.assign(C::Hour, hour);
    c.assign(C::Minute, minute);
    if meridiem >= 0.0 {
        c.assign(C::Meridiem, meridiem);
    } else {
        let start_pm = result.start.is_certain(C::Meridiem) && result.start.n(C::Hour) > 12.0;
        if start_pm {
            if result.start.n(C::Hour) - 12.0 > hour {
                c.imply(C::Meridiem, AM);
            } else if hour <= 12.0 {
                c.assign(C::Hour, hour + 12.0);
                c.assign(C::Meridiem, PM);
            }
        } else if hour > 12.0 {
            c.imply(C::Meridiem, PM);
        } else if hour <= 12.0 {
            c.imply(C::Meridiem, AM);
        }
    }
    if c.date().time() < result.start.date().time() {
        c.add_duration_as_implied(Duration::of(super::Unit::Day, 1.0));
    }
    Some(c)
}

/// `checkAndReturnWithoutFollowingPattern`
fn without_following(result: Found) -> Option<Found> {
    let t = result.text.as_str();
    if re!("^\\d$").test(t) || re!("^\\d\\d\\d+$").test(t) || re!("\\d[apAP]$").test(t) {
        return None;
    }
    if let Some(e) = re!("[^\\d:.](\\d[\\d.]+)$").exec(t) {
        let ending = e.get(t, 1).unwrap_or("");
        if ending.contains('.') && !re!("\\d(\\.\\d{2})+$").test(ending) {
            return None;
        }
        if parse_int(ending) > 24.0 {
            return None;
        }
    }
    Some(result)
}

/// `checkAndReturnWithFollowingPattern`
fn with_following(result: Found) -> Option<Found> {
    let t = result.text.as_str();
    if re!("^\\d+-\\d+$").test(t) {
        return None;
    }
    if let Some(e) = re!("[^\\d:.](\\d[\\d.]+)\\s*-\\s*(\\d[\\d.]+)$").exec(t) {
        let starting = e.get(t, 1).unwrap_or("");
        let ending = e.get(t, 2).unwrap_or("");
        if ending.contains('.') && !re!("\\d(\\.\\d{2})+$").test(ending) {
            return None;
        }
        if parse_int(ending) > 24.0 || parse_int(starting) > 24.0 {
            return None;
        }
    }
    Some(result)
}

// common/refiners

/// `OverlapRemovalRefiner`
pub(super) fn overlap_removal(results: Vec<Found>) -> Vec<Found> {
    if results.len() < 2 {
        return results;
    }
    let mut out = Vec::new();
    let mut it = results.into_iter();
    let Some(mut prev) = it.next() else {
        return out;
    };
    for r in it {
        if r.index >= prev.end_index() {
            out.push(prev);
            prev = r;
            continue;
        }
        if u16_len(&r.text) > u16_len(&prev.text) {
            prev = r;
        }
    }
    out.push(prev);
    out
}

/// `ExtractTimezoneOffsetRefiner`
pub(super) fn extract_timezone_offset(ctx: &Context<'_>, mut results: Vec<Found>) -> Vec<Found> {
    let re = re!(
        "^\\s*(?:\\(?(?:GMT|UTC)\\s?)?([+-])(\\d{1,2})(?::?(\\d{2}))?\\)?",
        "i"
    );
    for r in &mut results {
        if r.start.is_certain(C::TimezoneOffset) {
            continue;
        }
        let suffix = ctx.text.get(r.end_index()..).unwrap_or("");
        let Some(m) = re.exec(suffix) else { continue };
        let hours = parse_int(m.get(suffix, 2).unwrap_or(""));
        let minutes = parse_int(m.get(suffix, 3).filter(|s| !s.is_empty()).unwrap_or("0"));
        let mut offset = hours * 60.0 + minutes;
        if offset > 14.0 * 60.0 {
            continue;
        }
        if m.get(suffix, 1) == Some("-") {
            offset = -offset;
        }
        if let Some(e) = &mut r.end {
            e.assign(C::TimezoneOffset, offset);
        }
        r.start.assign(C::TimezoneOffset, offset);
        r.text.push_str(m.text(suffix));
    }
    results
}

/// `ExtractTimezoneAbbrRefiner`
pub(super) fn extract_timezone_abbr(ctx: &Context<'_>, mut results: Vec<Found>) -> Vec<Found> {
    let re = re!("^\\s*,?\\s*\\(?([A-Z]{2,4})\\)?(?=\\W|$)", "i");
    for r in &mut results {
        let suffix = ctx.text.get(r.end_index()..).unwrap_or("");
        let Some(m) = re.exec(suffix) else { continue };
        let written = m.get(suffix, 1).unwrap_or("");
        let abbr = written.to_uppercase();
        let date = r.start.date();
        let Some(offset) = super::timezones::offset(&abbr, date, ctx.z()) else {
            continue;
        };
        if let Some(current) = r.start.get(C::TimezoneOffset)
            && offset != current
        {
            if r.start.is_certain(C::TimezoneOffset) {
                continue;
            }
            if abbr != written {
                continue;
            }
        }
        if r.start.is_only_date() && abbr != written {
            continue;
        }
        r.text.push_str(m.text(suffix));
        if !r.start.is_certain(C::TimezoneOffset) {
            r.start.assign(C::TimezoneOffset, offset);
        }
        if let Some(e) = &mut r.end
            && !e.is_certain(C::TimezoneOffset)
        {
            e.assign(C::TimezoneOffset, offset);
        }
    }
    results
}

/// `MergeWeekdayComponentRefiner`
pub(super) struct MergeWeekday;

impl Merging for MergeWeekday {
    fn should_merge(&self, _: &Context<'_>, between: &str, cur: &Found, next: &Found) -> bool {
        cur.start.is_only_weekday()
            && !cur.start.is_certain(C::Hour)
            && next.start.is_certain(C::Day)
            && !next.start.has_tag("result/relativeDate")
            && re!("^,?\\s*$").test(between)
    }
    fn merge(&self, _: &Context<'_>, between: &str, cur: Found, next: Found) -> Found {
        let mut r = next.clone();
        r.index = cur.index;
        r.text = format!("{}{between}{}", cur.text, next.text);
        let weekday = cur.start.n(C::Weekday);
        r.start.assign(C::Weekday, weekday);
        if let Some(e) = &mut r.end {
            e.assign(C::Weekday, weekday);
        }
        r
    }
}

/// `AbstractMergeDateTimeRefiner`, with the words it allows between
pub(super) struct MergeDateTime(pub(super) &'static Re);

impl Merging for MergeDateTime {
    fn should_merge(&self, _: &Context<'_>, between: &str, cur: &Found, next: &Found) -> bool {
        let date_then_time = cur.start.is_only_date() && next.start.is_only_time();
        let time_then_date = cur.start.is_only_time() && next.start.is_only_date();
        if time_then_date && trim(between) == ":" {
            return false;
        }
        (date_then_time || time_then_date) && self.0.test(between)
    }
    fn merge(&self, _: &Context<'_>, between: &str, cur: Found, next: Found) -> Found {
        let mut r = if cur.start.is_only_date() {
            merge_date_time_result(&cur, &next)
        } else {
            merge_date_time_result(&next, &cur)
        };
        r.index = cur.index;
        r.text = format!("{}{between}{}", cur.text, next.text);
        r
    }
}

/// `AbstractMergeDateRangeRefiner`, with the words it allows between
pub(super) struct MergeDateRange(pub(super) &'static Re);

impl Merging for MergeDateRange {
    fn should_merge(&self, _: &Context<'_>, between: &str, cur: &Found, next: &Found) -> bool {
        cur.end.is_none() && next.end.is_none() && self.0.test(between)
    }
    fn merge(&self, ctx: &Context<'_>, between: &str, from: Found, to: Found) -> Found {
        let z = ctx.z();
        let (mut from, mut to) = (from, to);
        if !from.start.is_only_weekday() && !to.start.is_only_weekday() {
            for key in to.start.certain() {
                if !from.start.is_certain(key) {
                    from.start.imply(key, to.start.n(key));
                }
            }
            for key in from.start.certain() {
                if !to.start.is_certain(key) {
                    to.start.imply(key, from.start.n(key));
                }
            }
        }
        if from.start.date().time() > to.start.date().time() {
            let mut from_date = from.start.date();
            let mut to_date = to.start.date();
            let day7 =
                |d: JsDate, n: f64| add_duration(d, &mut Duration::of(super::Unit::Day, n), z);
            let year1 =
                |d: JsDate, n: f64| add_duration(d, &mut Duration::of(super::Unit::Year, n), z);
            if to.start.is_only_weekday() && day7(to_date, 7.0).time() > from_date.time() {
                to_date = day7(to_date, 7.0);
                to.start.imply(C::Day, to_date.date(z));
                to.start.imply(C::Month, to_date.month(z) + 1.0);
                to.start.imply(C::Year, to_date.year(z));
            } else if from.start.is_only_weekday() && day7(from_date, -7.0).time() < to_date.time()
            {
                from_date = day7(from_date, -7.0);
                from.start.imply(C::Day, from_date.date(z));
                from.start.imply(C::Month, from_date.month(z) + 1.0);
                from.start.imply(C::Year, from_date.year(z));
            } else if to.start.is_date_with_unknown_year()
                && year1(to_date, 1.0).time() > from_date.time()
            {
                to_date = year1(to_date, 1.0);
                to.start.imply(C::Year, to_date.year(z));
            } else if from.start.is_date_with_unknown_year()
                && year1(from_date, -1.0).time() < to_date.time()
            {
                from_date = year1(from_date, -1.0);
                from.start.imply(C::Year, from_date.year(z));
            } else {
                std::mem::swap(&mut from, &mut to);
            }
        }
        let mut result = from.clone();
        result.end = Some(to.start.clone());
        result.index = from.index.min(to.index);
        result.text = if from.index < to.index {
            format!("{}{between}{}", from.text, to.text)
        } else {
            format!("{}{between}{}", to.text, from.text)
        };
        result
    }
}

/// `ForwardDateRefiner`
pub(super) fn forward_date(ctx: &Context<'_>, mut results: Vec<Found>) -> Vec<Found> {
    if !ctx.forward_date {
        return results;
    }
    let z = ctx.z();
    let ref_date = ctx.ref_date();
    for r in &mut results {
        if r.start.is_only_time() && ref_date.time() > r.start.date().time() {
            let mut following = ref_date;
            following.set_date(z, following.date(z) + 1.0);
            imply_similar_date(&mut r.start, following);
            if let Some(end) = &mut r.end
                && end.is_only_time()
            {
                imply_similar_date(end, following);
                if r.start.date().time() > end.date().time() {
                    following.set_date(z, following.date(z) + 1.0);
                    imply_similar_date(end, following);
                }
            }
        }
        if r.start.is_only_weekday() && ref_date.time() > r.start.date().time() {
            let mut days = days_forward(ref_date.day(z), r.start.n(C::Weekday));
            if days == 0.0 || days.is_nan() {
                days = 7.0;
            }
            let forwarded = add_duration(ref_date, &mut Duration::of(super::Unit::Day, days), z);
            imply_similar_date(&mut r.start, forwarded);
            let start = r.start.date().time();
            if let Some(end) = &mut r.end
                && start > end.date().time()
            {
                imply_similar_date(end, forwarded);
            }
        }
        if r.start.is_date_with_unknown_year() && ref_date.time() > r.start.date().time() {
            let mut i = 0;
            while i < 3 && ref_date.time() > r.start.date().time() {
                let y = r.start.n(C::Year);
                r.start.imply(C::Year, y + 1.0);
                if let Some(end) = &mut r.end
                    && !end.is_certain(C::Year)
                {
                    let y = end.n(C::Year);
                    end.imply(C::Year, y + 1.0);
                }
                i += 1;
            }
        }
    }
    results
}

/// `UnlikelyFormatFilter` (not strict)
pub(super) fn likely(r: &Found) -> bool {
    if re!("^\\d*(\\.\\d*)?$").test(&r.text.replacen(' ', "", 1)) {
        return false;
    }
    if !r.start.is_valid_date() {
        return false;
    }
    if let Some(e) = &r.end
        && !e.is_valid_date()
    {
        return false;
    }
    true
}
