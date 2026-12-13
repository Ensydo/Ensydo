//! chrono-node's German reader (`locales/de`, `de.casual`): its parsers, refiners and word lists
//! (`constants.ts`).
#![expect(
    clippy::float_cmp,
    reason = "JS numbers: integral values compared exactly, as JS does"
)]

use std::sync::LazyLock;

use super::super::jsre::{Re, re};
use super::super::text::{parse_float, parse_int};
use super::common::{
    self, Iso, Modifier, Slash, TimeExpression, at_weekday, match_any, most_likely_ad_year,
    repeated_timeunit_pattern, year_closest_to_ref,
};
use super::{
    AM, C, Components, Context, Duration, Extracted, PM, PMatch, Parser, Refiner, Unit,
    add_duration, assign_similar_date, imply_similar_time,
};

const WEEKDAYS: &[(&str, f64)] = &[
    ("sonntag", 0.0),
    ("so", 0.0),
    ("montag", 1.0),
    ("mo", 1.0),
    ("dienstag", 2.0),
    ("di", 2.0),
    ("mittwoch", 3.0),
    ("mi", 3.0),
    ("donnerstag", 4.0),
    ("do", 4.0),
    ("freitag", 5.0),
    ("fr", 5.0),
    ("samstag", 6.0),
    ("sa", 6.0),
];

const MONTHS: &[(&str, f64)] = &[
    ("januar", 1.0),
    ("jänner", 1.0),
    ("janner", 1.0),
    ("jan", 1.0),
    ("jan.", 1.0),
    ("februar", 2.0),
    ("feber", 2.0),
    ("feb", 2.0),
    ("feb.", 2.0),
    ("märz", 3.0),
    ("maerz", 3.0),
    ("mär", 3.0),
    ("mär.", 3.0),
    ("mrz", 3.0),
    ("mrz.", 3.0),
    ("april", 4.0),
    ("apr", 4.0),
    ("apr.", 4.0),
    ("mai", 5.0),
    ("juni", 6.0),
    ("jun", 6.0),
    ("jun.", 6.0),
    ("juli", 7.0),
    ("jul", 7.0),
    ("jul.", 7.0),
    ("august", 8.0),
    ("aug", 8.0),
    ("aug.", 8.0),
    ("september", 9.0),
    ("sep", 9.0),
    ("sep.", 9.0),
    ("sept", 9.0),
    ("sept.", 9.0),
    ("oktober", 10.0),
    ("okt", 10.0),
    ("okt.", 10.0),
    ("november", 11.0),
    ("nov", 11.0),
    ("nov.", 11.0),
    ("dezember", 12.0),
    ("dez", 12.0),
    ("dez.", 12.0),
];

const INTEGER_WORDS: &[(&str, f64)] = &[
    ("eins", 1.0),
    ("eine", 1.0),
    ("einem", 1.0),
    ("einen", 1.0),
    ("einer", 1.0),
    ("zwei", 2.0),
    ("drei", 3.0),
    ("vier", 4.0),
    ("fünf", 5.0),
    ("fuenf", 5.0),
    ("sechs", 6.0),
    ("sieben", 7.0),
    ("acht", 8.0),
    ("neun", 9.0),
    ("zehn", 10.0),
    ("elf", 11.0),
    ("zwölf", 12.0),
    ("zwoelf", 12.0),
];

const TIME_UNITS: &[(&str, Unit)] = &[
    ("sek", Unit::Second),
    ("sekunde", Unit::Second),
    ("sekunden", Unit::Second),
    ("min", Unit::Minute),
    ("minute", Unit::Minute),
    ("minuten", Unit::Minute),
    ("h", Unit::Hour),
    ("std", Unit::Hour),
    ("stunde", Unit::Hour),
    ("stunden", Unit::Hour),
    ("tag", Unit::Day),
    ("tage", Unit::Day),
    ("tagen", Unit::Day),
    ("woche", Unit::Week),
    ("wochen", Unit::Week),
    ("monat", Unit::Month),
    ("monate", Unit::Month),
    ("monaten", Unit::Month),
    ("monats", Unit::Month),
    ("quartal", Unit::Quarter),
    ("quartals", Unit::Quarter),
    ("quartale", Unit::Quarter),
    ("quartalen", Unit::Quarter),
    ("a", Unit::Year),
    ("j", Unit::Year),
    ("jr", Unit::Year),
    ("jahr", Unit::Year),
    ("jahre", Unit::Year),
    ("jahren", Unit::Year),
    ("jahres", Unit::Year),
];

fn lookup<T: Copy>(dict: &[(&str, T)], word: &str) -> Option<T> {
    dict.iter().find(|(k, _)| *k == word).map(|&(_, v)| v)
}

fn keys<T>(dict: &[(&'static str, T)]) -> Vec<&'static str> {
    dict.iter().map(|(k, _)| *k).collect()
}

static NUMBER_PATTERN: LazyLock<String> = LazyLock::new(|| {
    format!(
        "(?:{}|[0-9]+|[0-9]+\\.[0-9]+|halb?|halbe?|einigen?|wenigen?|mehreren?)",
        match_any(&keys(INTEGER_WORDS))
    )
});

const YEAR_PATTERN: &str = "(?:[0-9]{1,4}(?:\\s*[vn]\\.?\\s*(?:C(?:hr)?|(?:u\\.?|d\\.?(?:\\s*g\\.?)?)?\\s*Z)\\.?|\\s*(?:u\\.?|d\\.?(?:\\s*g\\.)?)\\s*Z\\.?)?)";

static SINGLE_TIME_UNIT: LazyLock<String> = LazyLock::new(|| {
    format!(
        "({})\\s{{0,5}}({})\\s{{0,5}}",
        *NUMBER_PATTERN,
        match_any(&keys(TIME_UNITS))
    )
});

static TIME_UNITS_PATTERN: LazyLock<String> =
    LazyLock::new(|| repeated_timeunit_pattern("", &SINGLE_TIME_UNIT, "\\s{0,5},?\\s{0,5}"));

/// `parseNumberPattern`
fn parse_number(m: &str) -> f64 {
    let num = m.to_lowercase();
    if let Some(n) = lookup(INTEGER_WORDS, &num) {
        return n;
    }
    if matches!(num.as_str(), "ein" | "einer" | "einem" | "einen" | "eine") {
        return 1.0;
    }
    if num.contains("wenigen") {
        return 2.0;
    }
    if num.contains("halb") {
        return 0.5;
    }
    if num.contains("einigen") {
        return 3.0;
    }
    if num.contains("mehreren") {
        return 7.0;
    }
    parse_float(&num)
}

/// `parseYear`
fn parse_year(m: &str) -> f64 {
    let digits = || parse_int(&re!("[^0-9]+", "gi").replace_all(m, |_| String::new()));
    if re!("v", "i").test(m) {
        return -digits();
    }
    if re!("n", "i").test(m) || re!("z", "i").test(m) {
        return digits();
    }
    most_likely_ad_year(parse_int(m))
}

/// `parseDuration`: always a duration, empty when nothing is read
fn parse_duration(text: &str) -> Duration {
    let single = re!(SINGLE_TIME_UNIT.as_str(), "i");
    let mut d = Duration::default();
    let mut rest = text.to_owned();
    while let Some(m) = single.exec(&rest) {
        let num = parse_number(m.get(&rest, 1).unwrap_or(""));
        if let Some(unit) = lookup(TIME_UNITS, &m.get(&rest, 2).unwrap_or("").to_lowercase()) {
            d.set(unit, num);
        }
        // `substring(match[0].length)`: from the start of what is left, wherever the match was
        let len = m.text(&rest).len();
        rest = rest.get(len..).unwrap_or("").to_owned();
    }
    d
}

macro_rules! bounded {
    ($inner:expr) => {
        re!(format!("(\\W|^){}", $inner), "i")
    };
}

struct TimeUnitRelative;
impl Parser for TimeUnitRelative {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "(?:\\s*((?:nächste|kommende|folgende|letzte|vergangene|vorige|vor(?:her|an)gegangene)(?:s|n|m|r)?|vor|in)\\s*)?({})?(?:\\s*(nächste|kommende|folgende|letzte|vergangene|vorige|vor(?:her|an)gegangene)(?:s|n|m|r)?)?\\s*({})(?=\\W|$)",
            *NUMBER_PATTERN,
            match_any(&keys(TIME_UNITS))
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let num = match m.g(2).filter(|g| !g.is_empty()) {
            Some(g) => parse_number(g),
            None => 1.0,
        };
        let unit = lookup(TIME_UNITS, &m.s(4).to_lowercase())?;
        let mut d = Duration::of(unit, num);
        let modifier = m
            .g(1)
            .filter(|g| !g.is_empty())
            .or_else(|| m.g(3).filter(|g| !g.is_empty()))
            .unwrap_or("")
            .to_lowercase();
        if modifier.is_empty() {
            return None;
        }
        if modifier.contains("vor") || modifier.contains("letzte") || modifier.contains("vergangen")
        {
            d = d.reversed();
        }
        Some(Extracted::Components(Components::relative(
            &ctx.reference,
            d,
        )))
    }
}

/// `DECasualTimeParser.extractTimeComponents`
fn time_components(mut c: Components, keyword: &str) -> Components {
    fn part(c: &mut Components, hour: f64, meridiem: f64, tag: &'static str) {
        c.imply(C::Hour, hour);
        c.imply(C::Minute, 0.0);
        c.imply(C::Second, 0.0);
        c.imply(C::Meridiem, meridiem);
        c.add_tag(tag);
    }
    match keyword {
        "morgen" => part(&mut c, 6.0, AM, "casualReference/morning"),
        "vormittag" => part(&mut c, 9.0, AM, "casualReference/morning"),
        "mittag" | "mittags" => part(&mut c, 12.0, AM, "casualReference/noon"),
        "nachmittag" => part(&mut c, 15.0, PM, "casualReference/afternoon"),
        "abend" => part(&mut c, 18.0, PM, "casualReference/evening"),
        "nacht" => part(&mut c, 22.0, PM, "casualReference/evening"),
        "mitternacht" => {
            if c.get(C::Hour).is_some_and(|h| h > 1.0) {
                c.add_duration_as_implied(Duration::of(Unit::Day, 1.0));
            }
            part(&mut c, 0.0, AM, "casualReference/midnight");
        }
        _ => {}
    }
    c
}

struct CasualDate;
impl Parser for CasualDate {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(
            "(jetzt|heute|morgen|übermorgen|uebermorgen|gestern|vorgestern|letzte\\s*nacht)(?:\\s*(morgen|vormittag|mittags?|nachmittag|abend|nacht|mitternacht))?(?=\\W|$)"
        )
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let z = ctx.z();
        let mut target = ctx.ref_date();
        let date_word = m.s(1).to_lowercase();
        let time_word = m.s(2).to_lowercase();
        let days = |n: f64| Duration::of(Unit::Day, n);
        let mut c = ctx.components(&[]);
        let mut move_by = |c: &mut Components, n: f64| {
            target = add_duration(target, &mut days(n), z);
            assign_similar_date(c, target);
            imply_similar_time(c, target);
        };
        match date_word.as_str() {
            "jetzt" => c = common::now(&ctx.reference),
            "heute" => c = common::today(&ctx.reference),
            "morgen" => move_by(&mut c, 1.0),
            "übermorgen" | "uebermorgen" => move_by(&mut c, 2.0),
            "gestern" => move_by(&mut c, -1.0),
            "vorgestern" => move_by(&mut c, -2.0),
            _ => {
                if re!("letzte\\s*nacht").test(&date_word) {
                    if target.hours(z) > 6.0 {
                        target = add_duration(target, &mut days(-1.0), z);
                    }
                    assign_similar_date(&mut c, target);
                    c.imply(C::Hour, 0.0);
                }
            }
        }
        if !time_word.is_empty() {
            c = time_components(c, &time_word);
        }
        Some(Extracted::Components(c))
    }
}

struct CasualTime;
impl Parser for CasualTime {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(
            "(diesen)?\\s*(morgen|vormittag|mittags?|nachmittag|abend|nacht|mitternacht)(?=\\W|$)"
        )
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let mut c = ctx.components(&[]);
        imply_similar_time(&mut c, ctx.ref_date());
        Some(Extracted::Components(time_components(
            c,
            &m.s(2).to_lowercase(),
        )))
    }
}

fn primary() -> &'static Re {
    re!(
        common::primary_time_pattern("(?:(?:um|von)\\s*)?", "(?!/)(?=\\W|$)"),
        "i"
    )
}

fn following() -> &'static Re {
    re!(
        common::following_time_pattern("\\s*(?:\\-|\\–|\\~|\\〜|bis)\\s*", "(?!/)(?=\\W|$)"),
        "i"
    )
}

static TIME_EXPRESSION: TimeExpression = TimeExpression {
    primary,
    following,
    german: true,
};

const SPECIFIC_PART: &str = "(\\d{1,2})(?:h|:)?(?:(\\d{1,2})(?:m|:)?)?(?:(\\d{1,2})(?:s)?)?(?:\\s*Uhr)?(?:\\s*(morgens|vormittags|nachmittags|abends|nachts|am\\s+(?:Morgen|Vormittag|Nachmittag|Abend)|in\\s+der\\s+Nacht))?(?=\\W|$)";

/// `DESpecificTimeExpressionParser`
struct SpecificTime;

impl SpecificTime {
    /// `extractTimeComponent`
    fn components(mut c: Components, m: &PMatch) -> Option<Components> {
        let mut hour = parse_int(m.s(2));
        let mut minute = 0.0;
        let mut meridiem = None;
        if let Some(g) = m.g(3) {
            minute = parse_int(g);
        }
        if minute >= 60.0 || hour > 24.0 {
            return None;
        }
        if hour >= 12.0 {
            meridiem = Some(PM);
        }
        if let Some(g) = m.g(5) {
            if hour > 12.0 {
                return None;
            }
            let ampm = g.to_lowercase();
            if re!("morgen|vormittag").test(&ampm) {
                meridiem = Some(AM);
                if hour == 12.0 {
                    hour = 0.0;
                }
            }
            if re!("nachmittag|abend").test(&ampm) {
                meridiem = Some(PM);
                if hour != 12.0 {
                    hour += 12.0;
                }
            }
            if ampm.contains("nacht") {
                if hour == 12.0 {
                    meridiem = Some(AM);
                    hour = 0.0;
                } else if hour < 6.0 {
                    meridiem = Some(AM);
                } else {
                    meridiem = Some(PM);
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
        if let Some(g) = m.g(4) {
            let second = parse_int(g);
            if second >= 60.0 {
                return None;
            }
            c.assign(C::Second, second);
        }
        Some(c)
    }
}

impl Parser for SpecificTime {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        re!(format!("(^|\\s|T)(?:(?:um|von)\\s*)?{SPECIFIC_PART}"), "i")
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        let lead = m.s(1).len();
        let mut result = ctx.result(m.index + lead, m.whole().get(lead..).unwrap_or(""));
        if re!("^\\d{4}$").test(&result.text) {
            m.index += m.whole().len();
            return None;
        }
        let Some(start) = Self::components(result.start.clone(), m) else {
            m.index += m.whole().len();
            return None;
        };
        result.start = start;
        let remaining = ctx.text.get(m.index + m.whole().len()..).unwrap_or("");
        let second = re!(
            format!("^\\s*(\\-|\\–|\\~|\\〜|bis(?:\\s+um)?|\\?)\\s*{SPECIFIC_PART}"),
            "i"
        );
        if let Some(s) = second.exec(remaining) {
            let sm = PMatch {
                index: 0,
                groups: (0..s.groups.len())
                    .map(|i| s.get(remaining, i).map(str::to_owned))
                    .collect(),
            };
            result.end = Self::components(result.start.clone(), &sm);
            if result.end.is_some() {
                result.text.push_str(sm.whole());
            }
        }
        Some(Extracted::Result(result))
    }
}

struct MonthNameLittleEndian;
impl Parser for MonthNameLittleEndian {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "(?:am\\s*?)?(?:den\\s*?)?([0-9]{{1,2}})\\.(?:\\s*(?:bis(?:\\s*(?:am|zum))?|\\-|\\–|\\s)\\s*([0-9]{{1,2}})\\.?)?\\s*({})(?:(?:-|/|,?\\s*)({}(?![^\\s]\\d)))?(?=\\W|$)",
            match_any(&keys(MONTHS)),
            YEAR_PATTERN
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let mut result = ctx.result(m.index, m.whole());
        let month = lookup(MONTHS, &m.s(3).to_lowercase()).unwrap_or(f64::NAN);
        let day = parse_int(m.s(1));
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
            end.assign(C::Day, parse_int(to));
            result.end = Some(end);
        }
        Some(Extracted::Result(result))
    }
}

struct Weekday;
impl Parser for Weekday {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "(?:(?:\\,|\\(|\\（)\\s*)?(?:a[mn]\\s*?)?(?:(diese[mn]|letzte[mn]|n(?:ä|ae)chste[mn])\\s*)?({})(?:\\s*(?:\\,|\\)|\\）))?(?:\\s*(diese|letzte|n(?:ä|ae)chste)\\s*woche)?(?=\\W|$)",
            match_any(&keys(WEEKDAYS))
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        let offset = lookup(WEEKDAYS, &m.s(2).to_lowercase()).unwrap_or(f64::NAN);
        let word = m
            .g(1)
            .filter(|g| !g.is_empty())
            .or_else(|| m.g(3).filter(|g| !g.is_empty()))
            .unwrap_or("")
            .to_lowercase();
        let modifier = if word.contains("letzte") {
            Some(Modifier::Last)
        } else if word.contains("chste") {
            Some(Modifier::Next)
        } else if word.contains("diese") {
            Some(Modifier::This)
        } else {
            None
        };
        Some(Extracted::Components(at_weekday(
            &ctx.reference,
            offset,
            modifier,
        )))
    }
}

struct TimeUnitWithin;
impl Parser for TimeUnitWithin {
    fn pattern(&self, _: &Context<'_>) -> &'static Re {
        bounded!(format!(
            "(?:in|für|während)\\s*({})(?=\\W|$)",
            *TIME_UNITS_PATTERN
        ))
    }
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted> {
        super::strip_boundary(m);
        Some(Extracted::Components(Components::relative(
            &ctx.reference,
            parse_duration(m.s(1)),
        )))
    }
}

static ISO: Iso = Iso;
static SLASH: Slash = Slash {
    little_endian: true,
};

/// The parsers of `createCasualConfiguration()`, in order
pub(super) fn parsers() -> Vec<&'static dyn Parser> {
    vec![
        &TimeUnitRelative,
        &CasualDate,
        &CasualTime,
        &ISO,
        &SLASH,
        &TIME_EXPRESSION,
        &SpecificTime,
        &MonthNameLittleEndian,
        &Weekday,
        &TimeUnitWithin,
    ]
}

/// The refiners of `createCasualConfiguration()`, in order (`includeCommonConfiguration`)
pub(super) const REFINERS: &[Refiner] = &[
    Refiner::Overlap,
    Refiner::TimezoneOffset,
    Refiner::MergeWeekday,
    Refiner::DeMergeDateRange,
    Refiner::DeMergeDateTime,
    Refiner::TimezoneAbbr,
    Refiner::Overlap,
    Refiner::ForwardDate,
    Refiner::Unlikely,
];
