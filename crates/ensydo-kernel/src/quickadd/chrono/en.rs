//! chrono-node's English readers (`locales/en`): `en.casual` (month first) and `en.GB` (day
//! first), their parsers, refiners and word lists (`constants.ts`).
#![expect(
    clippy::float_cmp,
    reason = "JS numbers: integral values compared exactly, as JS does"
)]

use std::sync::LazyLock;

use super::super::jsdate::JsDate;
use super::super::jsre::{Re, re};
use super::super::text::{parse_float, parse_int, trim, u16_len};
use super::common::{
    self, Iso, Modifier, Slash, TimeExpression, at_weekday, match_any, most_likely_ad_year,
    repeated_timeunit_pattern, year_closest_to_ref,
};
use super::{
    AM, C, Components, Context, Duration, Extracted, Found, Merging, PM, PMatch, Parser, Reference,
    Refiner, Unit, assign_similar_date,
};

const WEEKDAYS: &[(&str, f64)] = &[
    ("sunday", 0.0),
    ("sun", 0.0),
    ("sun.", 0.0),
    ("monday", 1.0),
    ("mon", 1.0),
    ("mon.", 1.0),
    ("tuesday", 2.0),
    ("tue", 2.0),
    ("tue.", 2.0),
    ("wednesday", 3.0),
    ("wed", 3.0),
    ("wed.", 3.0),
    ("thursday", 4.0),
    ("thurs", 4.0),
    ("thurs.", 4.0),
    ("thur", 4.0),
    ("thur.", 4.0),
    ("thu", 4.0),
    ("thu.", 4.0),
    ("friday", 5.0),
    ("fri", 5.0),
    ("fri.", 5.0),
    ("saturday", 6.0),
    ("sat", 6.0),
    ("sat.", 6.0),
];

const FULL_MONTHS: &[(&str, f64)] = &[
    ("january", 1.0),
    ("february", 2.0),
    ("march", 3.0),
    ("april", 4.0),
    ("may", 5.0),
    ("june", 6.0),
    ("july", 7.0),
    ("august", 8.0),
    ("september", 9.0),
    ("october", 10.0),
    ("november", 11.0),
    ("december", 12.0),
];

const SHORT_MONTHS: &[(&str, f64)] = &[
    ("jan", 1.0),
    ("jan.", 1.0),
    ("feb", 2.0),
    ("feb.", 2.0),
    ("mar", 3.0),
    ("mar.", 3.0),
    ("apr", 4.0),
    ("apr.", 4.0),
    ("jun", 6.0),
    ("jun.", 6.0),
    ("jul", 7.0),
    ("jul.", 7.0),
    ("aug", 8.0),
    ("aug.", 8.0),
    ("sep", 9.0),
    ("sep.", 9.0),
    ("sept", 9.0),
    ("sept.", 9.0),
    ("oct", 10.0),
    ("oct.", 10.0),
    ("nov", 11.0),
    ("nov.", 11.0),
    ("dec", 12.0),
    ("dec.", 12.0),
];

const INTEGER_WORDS: &[(&str, f64)] = &[
    ("one", 1.0),
    ("two", 2.0),
    ("three", 3.0),
    ("four", 4.0),
    ("five", 5.0),
    ("six", 6.0),
    ("seven", 7.0),
    ("eight", 8.0),
    ("nine", 9.0),
    ("ten", 10.0),
    ("eleven", 11.0),
    ("twelve", 12.0),
];

const ORDINAL_WORDS: &[(&str, f64)] = &[
    ("first", 1.0),
    ("second", 2.0),
    ("third", 3.0),
    ("fourth", 4.0),
    ("fifth", 5.0),
    ("sixth", 6.0),
    ("seventh", 7.0),
    ("eighth", 8.0),
    ("ninth", 9.0),
    ("tenth", 10.0),
    ("eleventh", 11.0),
    ("twelfth", 12.0),
    ("thirteenth", 13.0),
    ("fourteenth", 14.0),
    ("fifteenth", 15.0),
    ("sixteenth", 16.0),
    ("seventeenth", 17.0),
    ("eighteenth", 18.0),
    ("nineteenth", 19.0),
    ("twentieth", 20.0),
    ("twenty first", 21.0),
    ("twenty-first", 21.0),
    ("twenty second", 22.0),
    ("twenty-second", 22.0),
    ("twenty third", 23.0),
    ("twenty-third", 23.0),
    ("twenty fourth", 24.0),
    ("twenty-fourth", 24.0),
    ("twenty fifth", 25.0),
    ("twenty-fifth", 25.0),
    ("twenty sixth", 26.0),
    ("twenty-sixth", 26.0),
    ("twenty seventh", 27.0),
    ("twenty-seventh", 27.0),
    ("twenty eighth", 28.0),
    ("twenty-eighth", 28.0),
    ("twenty ninth", 29.0),
    ("twenty-ninth", 29.0),
    ("thirtieth", 30.0),
    ("thirty first", 31.0),
    ("thirty-first", 31.0),
];

/// `TIME_UNIT_DICTIONARY` (its keys in their order)
const TIME_UNITS: &[(&str, Unit)] = &[
    ("s", Unit::Second),
    ("sec", Unit::Second),
    ("second", Unit::Second),
    ("seconds", Unit::Second),
    ("m", Unit::Minute),
    ("min", Unit::Minute),
    ("mins", Unit::Minute),
    ("minute", Unit::Minute),
    ("minutes", Unit::Minute),
    ("h", Unit::Hour),
    ("hr", Unit::Hour),
    ("hrs", Unit::Hour),
    ("hour", Unit::Hour),
    ("hours", Unit::Hour),
    ("d", Unit::Day),
    ("day", Unit::Day),
    ("days", Unit::Day),
    ("w", Unit::Week),
    ("week", Unit::Week),
    ("weeks", Unit::Week),
    ("mo", Unit::Month),
    ("mon", Unit::Month),
    ("mos", Unit::Month),
    ("month", Unit::Month),
    ("months", Unit::Month),
    ("qtr", Unit::Quarter),
    ("quarter", Unit::Quarter),
    ("quarters", Unit::Quarter),
    ("y", Unit::Year),
    ("yr", Unit::Year),
    ("year", Unit::Year),
    ("years", Unit::Year),
];

fn lookup<T: Copy>(dict: &[(&str, T)], word: &str) -> Option<T> {
    dict.iter().find(|(k, _)| *k == word).map(|&(_, v)| v)
}

fn keys<T>(dict: &[(&'static str, T)]) -> Vec<&'static str> {
    dict.iter().map(|(k, _)| *k).collect()
}

fn month_of(word: &str) -> f64 {
    lookup(FULL_MONTHS, word)
        .or_else(|| lookup(SHORT_MONTHS, word))
        .unwrap_or(f64::NAN)
}

static MONTH_PATTERN: LazyLock<String> = LazyLock::new(|| {
    let mut k = keys(FULL_MONTHS);
    k.extend(keys(SHORT_MONTHS));
    match_any(&k)
});

static NUMBER_PATTERN: LazyLock<String> = LazyLock::new(|| {
    format!(
        "(?:{}|[0-9]+|[0-9]+\\.[0-9]+|half(?:\\s{{0,2}}an?)?|an?\\b(?:\\s{{0,2}}few)?|few|several|the|a?\\s{{0,2}}couple\\s{{0,2}}(?:of)?)",
        match_any(&keys(INTEGER_WORDS))
    )
});

static ORDINAL_PATTERN: LazyLock<String> = LazyLock::new(|| {
    format!(
        "(?:{}|[0-9]{{1,2}}(?:st|nd|rd|th)?)",
        match_any(&keys(ORDINAL_WORDS))
    )
});

const YEAR_PATTERN: &str = "(?:[1-9][0-9]{0,3}\\s{0,2}(?:BE|AD|BC|BCE|CE)|[1-9][0-9]{3}|[0-9]{2}(?!\\w|:\\d|\\s+(?:am|pm|o\\s*clock|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)))";

static SINGLE_TIME_UNIT: LazyLock<String> = LazyLock::new(|| {
    format!(
        "({})\\s{{0,3}}({})",
        *NUMBER_PATTERN,
        match_any(&keys(TIME_UNITS))
    )
});

static TIME_UNITS_PATTERN: LazyLock<String> = LazyLock::new(|| {
    repeated_timeunit_pattern(
        "(?:(?:about|around)\\s{0,3})?",
        &SINGLE_TIME_UNIT,
        "\\s{0,5},?(?:\\s*and)?\\s{0,5}",
    )
});

/// `parseNumberPattern`
fn parse_number(m: &str) -> f64 {
    let num = m.to_lowercase();
    if let Some(n) = lookup(INTEGER_WORDS, &num) {
        return n;
    }
    if num == "a" || num == "an" || num == "the" {
        return 1.0;
    }
    if num.contains("few") {
        return 3.0;
    }
    if num.contains("half") {
        return 0.5;
    }
    if num.contains("couple") {
        return 2.0;
    }
    if num.contains("several") {
        return 7.0;
    }
    parse_float(&num)
}

/// `parseOrdinalNumberPattern`
fn parse_ordinal(m: &str) -> f64 {
    let num = m.to_lowercase();
    if let Some(n) = lookup(ORDINAL_WORDS, &num) {
        return n;
    }
    parse_int(&re!("(?:st|nd|rd|th)$", "i").replace_first(&num, ""))
}

/// `parseYear`
fn parse_year(m: &str) -> f64 {
    if re!("BE", "i").test(m) {
        return parse_int(&re!("BE", "i").replace_first(m, "")) - 543.0;
    }
    if re!("BCE?", "i").test(m) {
        return -parse_int(&re!("BCE?", "i").replace_first(m, ""));
    }
    if re!("(AD|CE)", "i").test(m) {
        return parse_int(&re!("(AD|CE)", "i").replace_first(m, ""));
    }
    most_likely_ad_year(parse_int(m))
}

/// `parseDuration`: null (None) when no unit is read
fn parse_duration(text: &str) -> Option<Duration> {
    let single = re!(SINGLE_TIME_UNIT.as_str(), "i");
    let mut d = Duration::default();
    let mut any = false;
    let mut rest = text.to_owned();
    while let Some(m) = single.exec(&rest) {
        let whole = m.text(&rest);
        if !re!("^[a-zA-Z]+$").test(whole) {
            let num = parse_number(m.get(&rest, 1).unwrap_or(""));
            if let Some(unit) = lookup(TIME_UNITS, &m.get(&rest, 2).unwrap_or("").to_lowercase()) {
                d.set(unit, num);
                any = true;
            }
        }
        let len = whole.len();
        rest = trim(rest.get(len..).unwrap_or("")).to_owned();
    }
    any.then_some(d)
}

/// A pattern after the `(\W|^)` boundary `AbstractParserWithWordBoundaryChecking` puts first
macro_rules! bounded {
    ($inner:expr) => {
        re!(format!("(\\W|^){}", $inner), "i")
    };
}

/// `ENTimeExpressionParser`'s suffix words: "at night", "in the afternoon", "in the morning"
pub(super) fn time_suffix(c: &mut Components, whole: &str) {
    if whole.ends_with("night") {
        let hour = c.n(C::Hour);
        if (6.0..12.0).contains(&hour) {
            c.assign(C::Hour, hour + 12.0);
            c.assign(C::Meridiem, PM);
        } else if hour < 6.0 {
            c.assign(C::Meridiem, AM);
        }
    }
    if whole.ends_with("afternoon") {
        c.assign(C::Meridiem, PM);
        let hour = c.n(C::Hour);
        if (0.0..=6.0).contains(&hour) {
            c.assign(C::Hour, hour + 12.0);
        }
    }
    if whole.ends_with("morning") {
        c.assign(C::Meridiem, AM);
    }
    c.add_tag("parser/ENTimeExpressionParser");
}

fn primary() -> &'static Re {
    re!(
        common::primary_time_pattern(
            "(?:(?:at|from)\\s*)??",
            "(?:\\s*(?:o\\W*clock|at\\s*night|in\\s*the\\s*(?:morning|afternoon)))?(?!/)(?=\\W|$)"
        ),
        "i"
    )
}

fn following() -> &'static Re {
    re!(
        common::following_time_pattern(
            "\\s*(?:\\-|\\–|\\~|\\〜|to|until|through|till|\\?)\\s*",
            "(?!/)(?=\\W|$)"
        ),
        "i"
    )
}

static TIME_EXPRESSION: TimeExpression = TimeExpression {
    primary,
    following,
    german: false,
};

struct YearMonthDay;
impl Parser for YearMonthDay {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "([0-9]{{4}})[-\\.\\/\\s](?:({})|([0-9]{{1,2}}))[-\\.\\/\\s]([0-9]{{1,2}})(?=\\W|$)",
            *MONTH_PATTERN
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let year = parse_int(m.s(1));
        let mut day = parse_int(m.s(4));
        let mut month = match m.g(3).filter(|g| !g.is_empty()) {
            Some(g) => parse_int(g),
            None => month_of(&m.s(2).to_lowercase()),
        };
        if (month < 1.0 || month > 12.0) && (1.0..=12.0).contains(&day) {
            std::mem::swap(&mut month, &mut day);
        }
        if day < 1.0 || day > 31.0 {
            return None;
        }
        Some(Extracted::Components(ctx.components(&[
            (C::Day, day),
            (C::Month, month),
            (C::Year, year),
        ])))
    }
}

struct TimeUnitWithin;
impl Parser for TimeUnitWithin {
    fn pattern(&self, ctx: &Context<'_>) -> &'static Re {
        if ctx.forward_date {
            bounded!(format!(
                "(?:(?:within|in|for)\\s*)?(?:(?:about|around|roughly|approximately|just)\\s*(?:~\\s*)?)?({})(?=\\W|$)",
                *TIME_UNITS_PATTERN
            ))
        } else {
            bounded!(format!(
                "(?:within|in|for)\\s*(?:(?:about|around|roughly|approximately|just)\\s*(?:~\\s*)?)?({})(?=\\W|$)",
                *TIME_UNITS_PATTERN
            ))
        }
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        if re!("^for\\s*the\\s*\\w+", "i").test(m.whole()) {
            return None;
        }
        let d = parse_duration(m.s(1))?;
        Some(Extracted::Components(Components::relative(
            &ctx.reference,
            d,
        )))
    }
}

struct MonthNameLittleEndian;
impl Parser for MonthNameLittleEndian {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "(?:on\\s{{0,3}})?({ord})(?:\\s{{0,3}}(?:to|\\-|\\–|until|through|till)\\s{{0,3}}({ord}))?(?:-|/|\\s{{0,3}}(?:of)?\\s{{0,3}})({month})(?:(?:-|/|,?\\s{{0,3}})({year}(?!\\w)))?(?=\\W|$)",
            ord = *ORDINAL_PATTERN,
            month = *MONTH_PATTERN,
            year = YEAR_PATTERN
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let mut result = ctx.result(m.index, m.whole());
        let month = month_of(&m.s(3).to_lowercase());
        let day = parse_ordinal(m.s(1));
        if day > 31.0 {
            m.index += m.s(1).len();
            return None;
        }
        result.start.assign(C::Month, month);
        result.start.assign(C::Day, day);
        if let Some(y) = m.g(4).filter(|g| !g.is_empty()) {
            result.start.assign(C::Year, parse_year(y));
        } else {
            let y = year_closest_to_ref(ctx, ctx.ref_date(), day, month);
            result.start.imply(C::Year, y);
        }
        if let Some(to) = m.g(2).filter(|g| !g.is_empty()) {
            let mut end = result.start.clone();
            end.assign(C::Day, parse_ordinal(to));
            result.end = Some(end);
        }
        Some(Extracted::Result(result))
    }
}

struct MonthNameMiddleEndian {
    skip_year_like: bool,
}
impl Parser for MonthNameMiddleEndian {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "({month})(?:-|/|\\s*,?\\s*)({ord})(?!\\s*(?:am|pm))\\s*(?:(?:to|\\-)\\s*({ord})\\s*)?(?:(?:-|/|\\s*,\\s*|\\s+)({year}))?(?=\\W|$)(?!\\:\\d)",
            ord = *ORDINAL_PATTERN,
            month = *MONTH_PATTERN,
            year = YEAR_PATTERN
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let month = month_of(&m.s(1).to_lowercase());
        let day = parse_ordinal(m.s(2));
        if day > 31.0 {
            return None;
        }
        let to = m.g(3).filter(|g| !g.is_empty());
        let year = m.g(4).filter(|g| !g.is_empty());
        if self.skip_year_like && to.is_none() && year.is_none() && re!("^\\d{2}$").test(m.s(2)) {
            return None;
        }
        let mut c = ctx.components(&[(C::Day, day), (C::Month, month)]);
        c.add_tag("parser/ENMonthNameMiddleEndianParser");
        if let Some(y) = year {
            c.assign(C::Year, parse_year(y));
        } else {
            let y = year_closest_to_ref(ctx, ctx.ref_date(), day, month);
            c.imply(C::Year, y);
        }
        let Some(to) = to else {
            return Some(Extracted::Components(c));
        };
        let mut result = ctx.result(m.index, m.whole());
        let mut end = c.clone();
        end.assign(C::Day, parse_ordinal(to));
        result.start = c;
        result.end = Some(end);
        Some(Extracted::Result(result))
    }
}

struct Weekday;
impl Parser for Weekday {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "(?:(?:\\,|\\(|\\（)\\s*)?(?:on\\s*?)?(?:(this|last|past|next)\\s*)?({}|weekend|weekday)(?:\\s*(?:\\,|\\)|\\）))?(?:\\s*(?:of\\s*)?(this|last|past|next)\\s*week)?(?=\\W|$)",
            match_any(&keys(WEEKDAYS))
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let word = m
            .g(1)
            .filter(|g| !g.is_empty())
            .or_else(|| m.g(3).filter(|g| !g.is_empty()))
            .unwrap_or("")
            .to_lowercase();
        let modifier = match word.as_str() {
            "last" | "past" => Some(Modifier::Last),
            "next" => Some(Modifier::Next),
            "this" => Some(Modifier::This),
            _ => None,
        };
        let day_word = m.s(2).to_lowercase();
        let weekday = if let Some(w) = lookup(WEEKDAYS, &day_word) {
            w
        } else if day_word == "weekend" {
            if modifier == Some(Modifier::Last) {
                0.0
            } else {
                6.0
            }
        } else if day_word == "weekday" {
            let r = ctx.ref_date().day(ctx.z());
            if r == 0.0 || r == 6.0 {
                if modifier == Some(Modifier::Last) {
                    5.0
                } else {
                    1.0
                }
            } else {
                let w = r - 1.0;
                let w = if modifier == Some(Modifier::Last) {
                    w - 1.0
                } else {
                    w + 1.0
                };
                (w % 5.0) + 1.0
            }
        } else {
            return None;
        };
        Some(Extracted::Components(at_weekday(
            &ctx.reference,
            weekday,
            modifier,
        )))
    }
}

struct SlashMonth;
impl Parser for SlashMonth {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!("([0-9]|0[1-9]|1[012])/([0-9]{4})")
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        if re!("\\d\\/?$").test(ctx.text.get(..m.index).unwrap_or("")) {
            return None;
        }
        let mut c = ctx.components(&[]);
        c.imply(C::Day, 1.0);
        c.assign(C::Month, parse_int(m.s(1)));
        c.assign(C::Year, parse_int(m.s(2)));
        Some(Extracted::Components(c))
    }
}

struct TimeUnitAgo;
impl Parser for TimeUnitAgo {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "({})\\s{{0,5}}(?:ago|before|earlier)(?=\\W|$)",
            *TIME_UNITS_PATTERN
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let d = parse_duration(m.s(1))?;
        Some(Extracted::Components(Components::relative(
            &ctx.reference,
            d.reversed(),
        )))
    }
}

struct TimeUnitLater;
impl Parser for TimeUnitLater {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "({})\\s{{0,5}}(?:later|after|from now|henceforth|forward|out)(?=(?:\\W|$))",
            *TIME_UNITS_PATTERN
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let d = parse_duration(m.s(1))?;
        Some(Extracted::Components(Components::relative(
            &ctx.reference,
            d,
        )))
    }
}

struct YearMonthName;
impl Parser for YearMonthName {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "((?:[1-9][0-9]{{0,3}}\\s{{0,2}}(?:BE|AD|BC|BCE|CE)|[1-9][0-9]{{3}}))(?:\\s*[-.\\/,]?\\s*|\\s+of\\s+)({})(?=[^\\s\\w]|\\s+[^0-9]|\\s+$|$)",
            *MONTH_PATTERN
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let year = parse_year(m.s(1));
        let month = month_of(&m.s(2).to_lowercase());
        let mut result = ctx.result(m.index, m.whole());
        result.start.imply(C::Day, 1.0);
        result.start.assign(C::Month, month);
        result.start.assign(C::Year, year);
        result.start.add_tag("parser/ENYearMonthNameParser");
        Some(Extracted::Result(result))
    }
}

struct CasualDate;
impl Parser for CasualDate {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(
            "(now|today|tonight|tomorrow|overmorrow|tmr|tmrw|yesterday|last\\s*night)(?=\\W|$)"
        )
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let r = &ctx.reference;
        let lower = m.whole().to_lowercase();
        let mut c = match lower.as_str() {
            "now" => common::now(r),
            "today" => common::today(r),
            "yesterday" => {
                let mut c = common::the_day_after(r, -1.0);
                c.add_tag("casualReference/yesterday");
                c
            }
            "tomorrow" | "tmr" | "tmrw" => {
                let mut c = common::the_day_after(r, 1.0);
                c.add_tag("casualReference/tomorrow");
                c
            }
            "tonight" => common::tonight(r),
            "overmorrow" => common::the_day_after(r, 2.0),
            _ => {
                let mut c = ctx.components(&[]);
                if re!("last\\s*night").test(&lower) {
                    let z = ctx.z();
                    let mut target = ctx.ref_date();
                    if target.hours(z) > 6.0 {
                        target.set_date(z, target.date(z) - 1.0);
                    }
                    assign_similar_date(&mut c, target);
                    c.imply(C::Hour, 0.0);
                }
                c
            }
        };
        c.add_tag("parser/ENCasualDateParser");
        Some(Extracted::Components(c))
    }
}

struct CasualTime;
impl Parser for CasualTime {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!("(?:this)?\\s{0,3}(morning|afternoon|evening|night|midnight|midday|noon)(?=\\W|$)")
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let r = &ctx.reference;
        let mut c = match m.s(1).to_lowercase().as_str() {
            "afternoon" => common::afternoon(r),
            "evening" | "night" => common::evening(r),
            "midnight" => common::midnight(r),
            "morning" => common::morning(r),
            "noon" | "midday" => common::noon(r),
            _ => return None,
        };
        c.add_tag("parser/ENCasualTimeParser");
        Some(Extracted::Components(c))
    }
}

struct EndOfCurrentMonth;
impl Parser for EndOfCurrentMonth {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!("(?:last\\s+day|end)\\s+of\\s+(?:the\\s+)?month(?=\\W|$)")
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let z = ctx.z();
        let target = ctx.ref_date();
        let year = target.year(z);
        let month = target.month(z) + 1.0;
        let last = JsDate::ymd(z, year, month, 0.0).date(z);
        let mut c = ctx.components(&[]);
        c.assign(C::Day, last);
        c.assign(C::Month, month);
        c.assign(C::Year, year);
        c.add_tag("parser/ENEndOfCurrentMonthParser");
        Some(Extracted::Components(c))
    }
}

struct MonthName;
impl Parser for MonthName {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "((?:in)\\s*)?({})\\s*(?:(?:,|-|of)?\\s*({})?)?(?=[^\\s\\w]|\\s+[^0-9]|\\s+$|$)",
            *MONTH_PATTERN, YEAR_PATTERN
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let name = m.s(2).to_lowercase();
        if u16_len(m.whole()) <= 3 && lookup(FULL_MONTHS, &name).is_none() {
            return None;
        }
        let prefix = m.g(1).unwrap_or("").len();
        let mut result = ctx.result(
            m.index + prefix,
            ctx.text
                .get(m.index + prefix..m.index + m.whole().len())
                .unwrap_or(""),
        );
        result.start.imply(C::Day, 1.0);
        result.start.add_tag("parser/ENMonthNameParser");
        let month = month_of(&name);
        result.start.assign(C::Month, month);
        if let Some(y) = m.g(3).filter(|g| !g.is_empty()) {
            result.start.assign(C::Year, parse_year(y));
        } else {
            let y = year_closest_to_ref(ctx, ctx.ref_date(), 1.0, month);
            result.start.imply(C::Year, y);
        }
        Some(Extracted::Result(result))
    }
}

struct RelativeDateFormat;
impl Parser for RelativeDateFormat {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "(this|last|past|next|after\\s*this)\\s*({})(?=\\s*)(?=\\W|$)",
            match_any(&keys(TIME_UNITS))
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let modifier = m.s(1).to_lowercase();
        let unit_word = m.s(2).to_lowercase();
        let unit = lookup(TIME_UNITS, &unit_word)?;
        if modifier == "next" || modifier.starts_with("after") {
            return Some(Extracted::Components(Components::relative(
                &ctx.reference,
                Duration::of(unit, 1.0),
            )));
        }
        if modifier == "last" || modifier == "past" {
            return Some(Extracted::Components(Components::relative(
                &ctx.reference,
                Duration::of(unit, -1.0),
            )));
        }
        let z = ctx.z();
        let mut c = ctx.components(&[]);
        let mut date = ctx.ref_date();
        if unit_word.contains("week") {
            date.set_date(z, date.date(z) - date.day(z));
            c.imply(C::Day, date.date(z));
            c.imply(C::Month, date.month(z) + 1.0);
            c.imply(C::Year, date.year(z));
        } else if unit_word.contains("month") {
            date.set_date(z, 1.0);
            c.imply(C::Day, date.date(z));
            c.assign(C::Year, date.year(z));
            c.assign(C::Month, date.month(z) + 1.0);
        } else if unit_word.contains("year") {
            date.set_date(z, 1.0);
            date.set_month(z, 0.0);
            c.imply(C::Day, date.date(z));
            c.imply(C::Month, date.month(z) + 1.0);
            c.assign(C::Year, date.year(z));
        }
        Some(Extracted::Components(c))
    }
}

struct TimeUnitCasualRelative;
impl Parser for TimeUnitCasualRelative {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "(this|last|past|next|after|\\+|-)\\s*({})(?=\\W|$)",
            *TIME_UNITS_PATTERN
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let prefix = m.s(1).to_lowercase();
        let mut d = parse_duration(m.s(2))?;
        if matches!(prefix.as_str(), "last" | "past" | "-") {
            d = d.reversed();
        }
        Some(Extracted::Components(Components::relative(
            &ctx.reference,
            d,
        )))
    }
}

static ISO: Iso = Iso;
static SLASH_ME: Slash = Slash {
    little_endian: false,
};
static SLASH_LE: Slash = Slash {
    little_endian: true,
};
static MIDDLE_ME: MonthNameMiddleEndian = MonthNameMiddleEndian {
    skip_year_like: false,
};
static MIDDLE_LE: MonthNameMiddleEndian = MonthNameMiddleEndian {
    skip_year_like: true,
};

/// The parsers of `createCasualConfiguration(littleEndian)`, in order
pub(super) fn parsers(little_endian: bool) -> Vec<&'static dyn Parser> {
    vec![
        &YearMonthDay,
        &ISO,
        if little_endian { &SLASH_LE } else { &SLASH_ME },
        &TimeUnitWithin,
        &MonthNameLittleEndian,
        if little_endian {
            &MIDDLE_LE
        } else {
            &MIDDLE_ME
        },
        &Weekday,
        &SlashMonth,
        &TIME_EXPRESSION,
        &TimeUnitAgo,
        &TimeUnitLater,
        &YearMonthName,
        &CasualDate,
        &CasualTime,
        &EndOfCurrentMonth,
        &MonthName,
        &RelativeDateFormat,
        &TimeUnitCasualRelative,
    ]
}

/// The refiners of `createCasualConfiguration`, in order
pub(super) const REFINERS: &[Refiner] = &[
    Refiner::EnEndOfPeriod,
    Refiner::Overlap,
    Refiner::EnMergeRelativeAfterDate,
    Refiner::EnMergeRelativeFollowByDate,
    Refiner::Overlap,
    Refiner::TimezoneOffset,
    Refiner::MergeWeekday,
    Refiner::EnMergeDateTime,
    Refiner::TimezoneAbbr,
    Refiner::Overlap,
    Refiner::ForwardDate,
    Refiner::Unlikely,
    Refiner::EnMergeDateTime,
    Refiner::EnExtractYearSuffix,
    Refiner::EnMergeDateRange,
    Refiner::EnUnlikely,
];

// Refiners

fn modifier_offset(m: &str) -> f64 {
    match m {
        "next" => 1.0,
        "last" | "past" => -1.0,
        _ => 0.0,
    }
}

/// `ENEndOfPeriodRefiner`
pub(super) fn end_of_period(ctx: &Context<'_>, mut results: Vec<Found>) -> Vec<Found> {
    let z = ctx.z();
    for r in &mut results {
        let before = ctx.text.get(..r.index).unwrap_or("");
        let Some(prefix) = re!("\\b(?:last\\s+day|end)\\s+of\\s+(?:the\\s+)?$", "i").exec(before)
        else {
            continue;
        };
        let prefix = prefix.text(before).to_owned();
        let reference = ctx.ref_date();
        if let Some(rel) = re!("^(this|last|past|next)\\s*(week|month|year)$", "i").exec(&r.text) {
            let offset = modifier_offset(&rel.get(&r.text, 1).unwrap_or("").to_lowercase());
            let period = rel.get(&r.text, 2).unwrap_or("").to_lowercase();
            let last = match period.as_str() {
                "week" => {
                    let mut d = reference;
                    d.set_date(
                        z,
                        reference.date(z) + (6.0 - reference.day(z)) + offset * 7.0,
                    );
                    d
                }
                "month" => {
                    JsDate::ymd(z, reference.year(z), reference.month(z) + offset + 1.0, 0.0)
                }
                _ => JsDate::ymd(z, reference.year(z) + offset, 11.0, 31.0),
            };
            r.start.assign(C::Day, last.date(z));
            r.start.assign(C::Month, last.month(z) + 1.0);
            r.start.assign(C::Year, last.year(z));
            r.start.delete(&[C::Weekday]);
            r.start.imply(C::Weekday, last.day(z));
        } else if r.start.is_certain(C::Month) && !r.start.is_certain(C::Day) {
            let mut year = r.start.n(C::Year);
            let month = r.start.n(C::Month);
            let after = ctx.text.get(r.end_index()..).unwrap_or("");
            if let Some(s) = re!("^\\s+(this|last|past|next)\\s+year(?=\\W|$)", "i").exec(after) {
                let m = s.get(after, 1).unwrap_or("").to_lowercase();
                year = reference.year(z) + modifier_offset(&m);
                r.start.assign(C::Year, year);
                r.text.push_str(s.text(after));
            }
            if !r.start.is_certain(C::Year) {
                let last = JsDate::ymd(z, year, month, 0.0).date(z);
                year = year_closest_to_ref(ctx, reference, last, month);
                r.start.imply(C::Year, year);
            }
            r.start
                .assign(C::Day, JsDate::ymd(z, year, month, 0.0).date(z));
        } else {
            continue;
        }
        r.start.imply(C::Hour, 12.0);
        r.start.imply(C::Minute, 0.0);
        r.start.imply(C::Second, 0.0);
        r.start.imply(C::Millisecond, 0.0);
        if !r.start.is_certain(C::TimezoneOffset) {
            r.start.delete(&[C::TimezoneOffset]);
        }
        r.index -= prefix.len();
        r.text = format!("{prefix}{}", r.text);
        r.add_tag("refiner/ENEndOfPeriodRefiner");
    }
    results
}

/// `ENExtractYearSuffixRefiner`
pub(super) fn extract_year_suffix(ctx: &Context<'_>, mut results: Vec<Found>) -> Vec<Found> {
    let re = re!(format!("^\\s*({YEAR_PATTERN})"), "i");
    for r in &mut results {
        if !r.start.is_date_with_unknown_year() {
            continue;
        }
        let suffix = ctx.text.get(r.end_index()..).unwrap_or("");
        let Some(m) = re.exec(suffix) else { continue };
        if u16_len(trim(m.text(suffix))) <= 3 {
            continue;
        }
        let year = parse_year(m.get(suffix, 1).unwrap_or(""));
        if let Some(e) = &mut r.end {
            e.assign(C::Year, year);
        }
        r.start.assign(C::Year, year);
        r.text.push_str(m.text(suffix));
    }
    results
}

/// `ENMergeRelativeAfterDateRefiner`
pub(super) struct MergeRelativeAfterDate;

impl Merging for MergeRelativeAfterDate {
    fn should_merge(&self, _: &Context<'_>, between: &str, _: &Found, next: &Found) -> bool {
        re!("^\\s*$", "i").test(between) && re!("^[+-]", "i").test(&next.text)
    }
    fn merge(&self, ctx: &Context<'_>, between: &str, cur: Found, next: Found) -> Found {
        let mut units = parse_duration(&next.text);
        if re!("^-", "i").test(&next.text) {
            units = Some(units.map(Duration::reversed).unwrap_or_default());
        }
        let reference = Reference::new(cur.start.date(), ctx.z().clone());
        let start = Components::relative(&reference, units.unwrap_or_default());
        Found {
            index: cur.index,
            text: format!("{}{between}{}", cur.text, next.text),
            start,
            end: None,
        }
    }
}

/// `ENMergeRelativeFollowByDateRefiner`
pub(super) struct MergeRelativeFollowByDate;

fn implied_earlier(r: &Found) -> bool {
    re!("\\s+(before|from)$", "i").test(&r.text)
}
fn implied_later(r: &Found) -> bool {
    re!("\\s+(after|since)$", "i").test(&r.text)
}

impl Merging for MergeRelativeFollowByDate {
    fn should_merge(&self, _: &Context<'_>, between: &str, cur: &Found, next: &Found) -> bool {
        if !re!("^\\s*$", "i").test(between) {
            return false;
        }
        if !implied_earlier(cur) && !implied_later(cur) {
            return false;
        }
        let truthy = |v: Option<f64>| v.is_some_and(|v| v != 0.0 && !v.is_nan());
        truthy(next.start.get(C::Day))
            && truthy(next.start.get(C::Month))
            && truthy(next.start.get(C::Year))
    }
    fn merge(&self, ctx: &Context<'_>, between: &str, cur: Found, next: Found) -> Found {
        let mut d = parse_duration(&cur.text);
        if implied_earlier(&cur) {
            d = Some(d.map(Duration::reversed).unwrap_or_default());
        }
        let reference = Reference::new(next.start.date(), ctx.z().clone());
        let start = Components::relative(&reference, d.unwrap_or_default());
        Found {
            index: cur.index,
            text: format!("{}{between}{}", cur.text, next.text),
            start,
            end: None,
        }
    }
}

/// `ENUnlikelyFormatFilter`
pub(super) fn likely(ctx: &Context<'_>, r: &Found) -> bool {
    let text = trim(&r.text);
    if text == trim(ctx.text) {
        return true;
    }
    let lower = text.to_lowercase();
    if lower == "may" {
        let before = trim(ctx.text.get(..r.index).unwrap_or(""));
        if !re!("\\b(in)$", "i").test(before) {
            return false;
        }
    }
    !lower.ends_with("the second")
}
