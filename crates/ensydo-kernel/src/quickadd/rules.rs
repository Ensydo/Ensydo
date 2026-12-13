//! Repeat rules (`quickadd.ts`: `parseRepeat`, `firstDay`, `halfRead` and their word lists).
#![expect(
    clippy::float_cmp,
    reason = "JS numbers: integral values compared exactly, as JS does"
)]

use std::sync::LazyLock;

use super::jsre::{Re, re};
use super::text::has_text;
use super::words::Read;
use super::{At, Repeat, from, month_end, number, slice, small};

pub(super) const WEEKDAYS: [&str; 7] = [
    "sunday",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
];
pub(super) const WOCHENTAGE: [&str; 7] = [
    "sonntag",
    "montag",
    "dienstag",
    "mittwoch",
    "donnerstag",
    "freitag",
    "samstag",
];

/// Full names ("mondays" too) or short ones ("mon", "tues", "thurs")
pub(super) static DAY_NAME: LazyLock<String> = LazyLock::new(|| {
    format!(
        "(?:(?:{})s?|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)",
        WEEKDAYS.join("|")
    )
});
/// Full names or the short ones ("Mo", "Di", ...)
static TAG_NAME: LazyLock<String> =
    LazyLock::new(|| format!("(?:(?:{})s?|mo|di|mi|do|fr|sa|so)", WOCHENTAGE.join("|")));

/// English month names
const MONTH_EN: &str = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
/// German month names
pub(super) const MONAT: &str = "januar|jänner|jan|februar|feb|märz|mär|april|apr|mai|juni|jun|juli|jul|august|aug|september|sept?|oktober|okt|november|nov|dezember|dez";
const MONTH_STARTS: [&str; 12] = [
    "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
];
const MONAT_STARTS: [&str; 12] = [
    "jan", "feb", "mär", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "dez",
];

/// `monthOf`: 1–12 for a month's name in either language (0 for none)
fn month_of(name: &str) -> f64 {
    let n = name
        .to_lowercase()
        .replacen("jänner", "jan", 1)
        .replacen("märz", "mär", 1);
    let find = |starts: &[&str; 12]| starts.iter().position(|m| n.starts_with(m));
    let i = find(&MONTH_STARTS).or_else(|| find(&MONAT_STARTS));
    #[expect(clippy::cast_precision_loss, reason = "0..12")]
    i.map_or(0.0, |i| i as f64 + 1.0)
}

/// `NUMBER_WORDS`: "two", "zwei": up to twelve
const NUMBER_WORDS: [(&str, &str); 11] = [
    ("two", "zwei"),
    ("three", "drei"),
    ("four", "vier"),
    ("five", "fünf"),
    ("six", "sechs"),
    ("seven", "sieben"),
    ("eight", "acht"),
    ("nine", "neun"),
    ("ten", "zehn"),
    ("eleven", "elf"),
    ("twelve", "zwölf"),
];

static NUMBER_WORD: LazyLock<String> = LazyLock::new(|| {
    NUMBER_WORDS
        .iter()
        .flat_map(|(e, d)| [*e, *d])
        .collect::<Vec<_>>()
        .join("|")
});

fn number_word(w: &str) -> u16 {
    let w = w.to_lowercase();
    NUMBER_WORDS
        .iter()
        .zip(2u16..)
        .find(|((e, d), _)| *e == w || *d == w)
        .map_or(0, |(_, n)| n)
}

/// `NTH`: "zweite", "dritte", "vierte"
fn nth(w: &str) -> u16 {
    match w.to_lowercase().as_str() {
        "zweite" => 2,
        "dritte" => 3,
        "vierte" => 4,
        _ => 0,
    }
}

/// `UNITS`, `UNIT_DE`, `EINHEITEN`
fn unit(w: &str) -> &'static str {
    match w.to_lowercase().as_str() {
        "day" | "tag" | "tage" => "daily",
        "week" | "woche" | "wochen" => "weekly",
        "month" | "monat" | "monate" => "monthly",
        _ => "yearly",
    }
}

/// `PLURAL_DAYS`, in its keys' order
fn plural_days() -> Vec<(String, Vec<u8>)> {
    let mut out = Vec::new();
    for (i, d) in (0u8..).zip(WEEKDAYS) {
        out.push((format!("{d}s"), vec![i]));
    }
    for (i, d) in (0u8..).zip(WOCHENTAGE) {
        out.push((format!("{d}s"), vec![i]));
    }
    for w in ["weekdays", "werktags", "wochentags"] {
        out.push((w.to_owned(), vec![1, 2, 3, 4, 5]));
    }
    out
}

static PLURAL_DAYS: LazyLock<Vec<(String, Vec<u8>)>> = LazyLock::new(plural_days);

const AT_END: &str = r"(?=\s*$|\s+(?:at|um|ab|from)?\s*\d)";

/// `DAILY_PARTS`: the time a daily part of the day stands for
fn daily_part(w: &str) -> &'static str {
    match w.to_lowercase().as_str() {
        "morning" | "morgen" => "09:00",
        "vormittag" => "10:00",
        "mittag" => "12:00",
        "afternoon" | "nachmittag" => "14:00",
        "evening" | "abend" => "18:00",
        _ => "20:00",
    }
}

/// `DAY_ENDS`: what may follow a bare day of the month for it to be one
pub(super) const DAY_ENDS: &str = r"(?=\s*(?:$|[,;:!?)])|\s+(?:at|by|on|for|about|with|to|and|or|before|after|from|until|till|um|und|ab|bis|für|wegen|mit)(?![\p{L}])|\s+\d)";

/// `dayList`: weekday numbers named in a list like "monday and friday"
fn day_list(text: &str, names: &[&str; 7]) -> Vec<u8> {
    let lower = text.to_lowercase();
    let mut out: Vec<u8> = Vec::new();
    for w in lower.split(|c: char| !matches!(c, 'a'..='z' | 'ä' | 'ö' | 'ü')) {
        let bare = w.strip_suffix('s').unwrap_or(w);
        let mut d = names.iter().position(|n| *n == bare);
        if d.is_none() && w.chars().count() >= 2 {
            d = names.iter().position(|n| n.starts_with(w));
        }
        if let Some(d) = d.and_then(|d| u8::try_from(d).ok())
            && !out.contains(&d)
        {
            out.push(d);
        }
    }
    out.sort_unstable();
    out
}

/// A rule's own first day
#[derive(Clone, Copy, Debug)]
pub(super) enum First {
    /// `onDayOfMonth(day)`
    DayOfMonth(f64),
    /// `onDayOfYear(day, month)`
    DayOfYear(f64, f64),
}

/// A rule's first day, and the day of the month it keeps to go back to
pub(super) struct Own {
    pub(super) date: String,
    pub(super) day: Option<u8>,
}

impl First {
    pub(super) fn first(self, today: &str, at: &At) -> Option<Own> {
        match self {
            Self::DayOfMonth(day) => {
                if !(1.0..=31.0).contains(&day) {
                    return None;
                }
                for i in 0..2 {
                    let first = at.ymd(at.year(), at.month() + i as f64, 1.0);
                    let end = month_end(&at.local(first));
                    let d = day.min(number(from(&end, 8)));
                    let date = at.local(at.ymd(first.year(at.z()), first.month(at.z()), d));
                    if date.as_str() >= today {
                        let keep = (d < day)
                            .then(|| small(day))
                            .and_then(|d| u8::try_from(d).ok());
                        return Some(Own { date, day: keep });
                    }
                }
                None
            }
            Self::DayOfYear(day, month) => {
                for y in [at.year(), at.year() + 1.0] {
                    let d = at.ymd(y, month - 1.0, day);
                    if d.month(at.z()) != month - 1.0 {
                        return None;
                    }
                    let date = at.local(d);
                    if date.as_str() >= today {
                        return Some(Own { date, day: None });
                    }
                }
                None
            }
        }
    }
}

/// A rule and, when its words say so, its first day and time
#[derive(Clone, Debug)]
pub(super) struct Rule {
    pub(super) repeat: Repeat,
    pub(super) first: Option<First>,
    pub(super) time: Option<&'static str>,
}

impl From<Repeat> for Rule {
    fn from(repeat: Repeat) -> Self {
        Self {
            repeat,
            first: None,
            time: None,
        }
    }
}

/// A rule found: where it stood
pub(super) struct Found {
    pub(super) rule: Rule,
    pub(super) start: usize,
    pub(super) end: usize,
}

type Groups<'t> = [Option<&'t str>];
type Make = fn(&Groups<'_>) -> Rule;

fn g<'t>(m: &Groups<'t>, i: usize) -> Option<&'t str> {
    m.get(i).copied().flatten()
}
fn s<'t>(m: &Groups<'t>, i: usize) -> &'t str {
    g(m, i).unwrap_or("")
}

fn yearly(first: First) -> Rule {
    Rule {
        repeat: Repeat::every("yearly", 1),
        first: Some(first),
        time: None,
    }
}
fn monthly_on(day: f64) -> Rule {
    Rule {
        repeat: Repeat::every("monthly", 1),
        first: Some(First::DayOfMonth(day)),
        time: None,
    }
}
fn month_last() -> Rule {
    // withLast({ freq: 'monthly', interval: 1 }, true)
    Rule::from(Repeat {
        last: Some(true),
        day: Some(31),
        ..Repeat::every("monthly", 1)
    })
}
fn clamp_interval(digits: &str) -> u16 {
    small(number(digits).clamp(1.0, 999.0))
}

/// The rules, in the order `parseRepeat` tries them
static RULES: LazyLock<Vec<(Re, Make)>> = LazyLock::new(|| {
    let day_name = DAY_NAME.as_str();
    let tag_name = TAG_NAME.as_str();
    let wochentage = WOCHENTAGE.join("|");
    let plural = PLURAL_DAYS
        .iter()
        .map(|(k, _)| k.as_str())
        .collect::<Vec<_>>()
        .join("|");
    let nw = NUMBER_WORD.as_str();
    let r = |source: String, flags: &str| Re::new(&source, flags);
    vec![
        (
            r(
                format!(
                    r"\b(?:every|each|(?:every|each) year on|yearly on|annually on) ({MONTH_EN})\.? (\d{{1,2}})(?:st|nd|rd|th)?\b"
                ),
                "i",
            ),
            |m| yearly(First::DayOfYear(number(s(m, 2)), month_of(s(m, 1)))),
        ),
        (
            r(
                format!(
                    r"\b(?:every|each|(?:every|each) year on|yearly on|annually on) (?:the )?(\d{{1,2}})(?:st|nd|rd|th)? (?:of )?({MONTH_EN})\b"
                ),
                "i",
            ),
            |m| yearly(First::DayOfYear(number(s(m, 1)), month_of(s(m, 2)))),
        ),
        (
            r(
                format!(r"\bjeden (\d{{1,2}})\.\s?(?:(\d{{1,2}})\.(?!\d)|({MONAT})(?![a-zäöü]))"),
                "i",
            ),
            |m| {
                let month = match g(m, 2).filter(|x| !x.is_empty()) {
                    Some(x) => number(x),
                    None => month_of(s(m, 3)),
                };
                yearly(First::DayOfYear(number(s(m, 1)), month))
            },
        ),
        (
            r(
                format!(
                    r"\b(?:every|each)(?: month(?: on)?)? (?:the )?(\d{{1,2}})(?:st|nd|rd|th)\b(?: of (?:the |every |each )?month\b)?{DAY_ENDS}"
                ),
                "i",
            ),
            |m| monthly_on(number(s(m, 1))),
        ),
        (
            r(
                r"\b(?:monthly|every month|each month) on the (\d{1,2})(?:st|nd|rd|th)?\b|\bon the (\d{1,2})(?:st|nd|rd|th)? of (?:every|each) month\b".to_owned(),
                "i",
            ),
            |m| monthly_on(number(g(m, 1).or(g(m, 2)).unwrap_or(""))),
        ),
        (
            r(
                r"(?<![a-zäöü])(?:(?:jeden monat|monatlich) am (\d{1,2})\.(?!\d)|am (\d{1,2})\. (?:jedes|eines jeden) monats(?![a-zäöü])|jeden (\d{1,2})\.(?!\s?\d))".to_owned(),
                "i",
            ),
            |m| monthly_on(number(g(m, 1).or(g(m, 2)).or(g(m, 3)).unwrap_or(""))),
        ),
        (
            r(format!(r"\bevery other ({day_name})\b"), "i"),
            |m| Rule::from(Repeat::on_days(2, day_list(s(m, 1), &WEEKDAYS))),
        ),
        (
            r(r"\bevery other (day|week|month|year)\b".to_owned(), "i"),
            |m| Rule::from(Repeat::every(unit(s(m, 1)), 2)),
        ),
        (
            r(r"\b(?:biweekly|fortnightly|every fortnight)\b".to_owned(), "i"),
            |_| Rule::from(Repeat::every("weekly", 2)),
        ),
        (
            r(format!(r"\bevery ({nw}) (day|week|month|year)s\b"), "i"),
            |m| Rule::from(Repeat::every(unit(s(m, 2)), number_word(s(m, 1)))),
        ),
        (
            r(
                format!(r"(?<![a-zäöü])alle ({nw}) (tage|wochen|monate|jahre)(?![a-zäöü])"),
                "i",
            ),
            |m| Rule::from(Repeat::every(unit(s(m, 2)), number_word(s(m, 1)))),
        ),
        (
            r(
                format!(
                    r"(?<![a-zäöü])jede[nms]? (zweite|dritte|vierte)[nms]? ({wochentage})(?![a-zäöü])"
                ),
                "i",
            ),
            |m| Rule::from(Repeat::on_days(nth(s(m, 1)), day_list(s(m, 2), &WOCHENTAGE))),
        ),
        (
            r(
                r"(?<![a-zäöü])jede[nms]? (zweite|dritte|vierte)[nms]? (tag|woche|monat|jahr)(?![a-zäöü])".to_owned(),
                "i",
            ),
            |m| Rule::from(Repeat::every(unit(s(m, 2)), nth(s(m, 1)))),
        ),
        (
            r(
                r"(?<![a-zäöü])(?:(?:every|each) (morning|afternoon|evening|night)|jeden (morgen|vormittag|mittag|nachmittag|abend))(?![a-zäöü])".to_owned(),
                "i",
            ),
            |m| Rule {
                repeat: Repeat::every("daily", 1),
                first: None,
                time: Some(daily_part(g(m, 1).or(g(m, 2)).unwrap_or(""))),
            },
        ),
        (
            r(
                format!(r"(?<![a-zäöü])(?:on )?({plural})(?![a-zäöü]){AT_END}"),
                "i",
            ),
            |m| {
                let w = s(m, 1).to_lowercase();
                let days = PLURAL_DAYS
                    .iter()
                    .find(|(k, _)| *k == w)
                    .map(|(_, d)| d.clone())
                    .unwrap_or_default();
                Rule::from(Repeat::on_days(1, days))
            },
        ),
        (
            r(
                r"\b(?:every (?:last day of (?:the )?month|month end)|(?:every month|monthly) on the last day|on the last day of (?:every|each) month)\b".to_owned(),
                "i",
            ),
            |_| month_last(),
        ),
        (
            r(
                r"\b(?:jeden monatsletzten|(?:jeden monat|monatlich) am (?:monatsletzten|letzten tag)|am letzten (?:tag )?jedes monats)(?![a-zäöü])".to_owned(),
                "i",
            ),
            |_| month_last(),
        ),
        (
            r(r"\b(?:every day|daily)\b".to_owned(), "i"),
            |_| Rule::from(Repeat::every("daily", 1)),
        ),
        (
            r(r"\bevery weekdays?\b".to_owned(), "i"),
            |_| Rule::from(Repeat::on_days(1, vec![1, 2, 3, 4, 5])),
        ),
        (
            r(
                format!(r"\bevery ({day_name}(?:(?:,\s*|\s+and\s+|\s+){day_name})*)\b"),
                "i",
            ),
            |m| Rule::from(Repeat::on_days(1, day_list(s(m, 1), &WEEKDAYS))),
        ),
        (
            r(r"\bevery (\d+) (day|week|month|year)s?\b".to_owned(), "i"),
            |m| Rule::from(Repeat::every(unit(s(m, 2)), clamp_interval(s(m, 1)))),
        ),
        (
            r(
                r"\b(?:every (day|week|month|year)|(daily|weekly|monthly|yearly|annually))\b"
                    .to_owned(),
                "i",
            ),
            |m| {
                let freq = match g(m, 1).filter(|x| !x.is_empty()) {
                    Some(u) => unit(u),
                    None => match s(m, 2).to_lowercase().as_str() {
                        "daily" => "daily",
                        "weekly" => "weekly",
                        "monthly" => "monthly",
                        _ => "yearly",
                    },
                };
                Rule::from(Repeat::every(freq, 1))
            },
        ),
        (
            r(r"\b(?:jeden tag|täglich)(?![a-zäöü])".to_owned(), "i"),
            |_| Rule::from(Repeat::every("daily", 1)),
        ),
        (
            r(r"\bjeden werktag\b".to_owned(), "i"),
            |_| Rule::from(Repeat::on_days(1, vec![1, 2, 3, 4, 5])),
        ),
        (
            r(
                format!(r"\bjeden ({tag_name}(?:(?:,\s*|\s+und\s+|\s+){tag_name})*)\b"),
                "i",
            ),
            |m| Rule::from(Repeat::on_days(1, day_list(s(m, 1), &WOCHENTAGE))),
        ),
        (
            r(r"\balle (\d+) (tage|wochen|monate|jahre)\b".to_owned(), "i"),
            |m| Rule::from(Repeat::every(unit(s(m, 2)), clamp_interval(s(m, 1)))),
        ),
        (
            r(r"\b(?:jede woche|wöchentlich)(?![a-zäöü])".to_owned(), "i"),
            |_| Rule::from(Repeat::every("weekly", 1)),
        ),
        (
            r(r"\b(?:jeden monat|monatlich)\b".to_owned(), "i"),
            |_| Rule::from(Repeat::every("monthly", 1)),
        ),
        (
            r(r"(?<![a-zäöü])(?:jedes jahr|jährlich)\b".to_owned(), "i"),
            |_| Rule::from(Repeat::every("yearly", 1)),
        ),
    ]
});

/// `parseRepeat`: "every day", "weekly", "every 2 weeks", "jeden Montag", ...
pub(super) fn parse_repeat(text: &str) -> Option<Found> {
    for (re, make) in RULES.iter() {
        let Some(m) = re.exec(text) else { continue };
        let groups: Vec<Option<&str>> = (0..m.groups.len()).map(|i| m.get(text, i)).collect();
        let mut rule = make(&groups);
        let start = m.start();
        let mut end = m.end();
        // "every 3 days after completion" / "alle 3 Tage nach Erledigung"
        if let Some(mode) =
            re!(r"^\s+(?:after completion|nach erledigung)(?![a-zäöü])", "i").exec(from(text, end))
        {
            end += mode.end();
            rule.repeat.from = Some("done");
        }
        return Some(Found { rule, start, end });
    }
    None
}

/// `firstDay`: the first day from `today` on that a weekly rule with named days (or a monthly one
/// on the last day) falls
pub(super) fn first_day(repeat: &Repeat, today: &str, at: &At, time: Option<&str>) -> String {
    let past = time.is_some_and(|t| t <= at.clock().as_str());
    if repeat.freq == "monthly" && repeat.last == Some(true) {
        let base = if past && month_end(today) == today {
            at.add_days(today, 1.0)
        } else {
            today.to_owned()
        };
        return month_end(&base);
    }
    if repeat.freq == "daily" && past {
        return at.add_days(today, 1.0);
    }
    let days = match &repeat.days {
        Some(d) if repeat.freq == "weekly" && !d.is_empty() => d,
        _ => return today.to_owned(),
    };
    for i in u8::from(past)..8 {
        let d = at.ymd(at.year(), at.month(), at.date() + f64::from(i));
        let wd = d.day(at.z());
        if days.iter().any(|&x| f64::from(x) == wd) {
            return at.add_days(today, f64::from(i));
        }
    }
    today.to_owned()
}

/// `RULE_GOES_ON`: more to a repeat rule than it read
static RULE_GOES_ON: LazyLock<[Re; 3]> = LazyLock::new(|| {
    [
        Re::new(
            &format!(
                r"^(?:\s*,\s*|\s+(?:and|on)\s+)(?:the\s+(?:\d{{1,2}}(?:st|nd|rd|th)?|first|second|third|fourth|last)|\d{{1,2}}(?:st|nd|rd|th)|(?:the\s+)?weekends?|{})(?![\p{{L}}\p{{N}}])",
                DAY_NAME.as_str()
            ),
            "iu",
        ),
        Re::new(
            &format!(
                r"^(?:\s*,\s*|\s+(?:und|am|an)\s+)(?:den\s+)?(?:\d{{1,2}}\.(?!\d)|ersten|letzten|wochenenden?|(?:{})e?n?s?)(?![\p{{L}}\p{{N}}])",
                WOCHENTAGE.join("|")
            ),
            "iu",
        ),
        Re::new(
            r"^\s+am\s+(?:mo|di|mi|do|fr|sa|so)\.?(?![\p{L}\p{N}])",
            "iu",
        ),
    ]
});

/// `halfRead`: where a repeat phrase was read only in part
pub(super) fn half_read(
    text: &str,
    rep_at: Option<usize>,
    found: Option<&Read>,
) -> Option<(usize, usize)> {
    if let Some(rep_at) = rep_at {
        let mut end = rep_at + 1;
        // The date right after the rule belongs to it ("every 2 weeks on mon")
        if let Some(f) = found
            && f.start >= end
            && !has_text(slice(text, end, f.start))
        {
            end = f.end;
        }
        let rest = from(text, end);
        if let Some(more) = RULE_GOES_ON.iter().find_map(|re| re.exec(rest)) {
            return Some((rep_at, end + more.end()));
        }
    }
    let f = found?;
    let before = re!(
        r"(?<![\p{L}\p{N}])(?:(?:every|each|jede[nmrs]?)(?:\s+(?:other|second|third|fourth|\d{1,2}(?:st|nd|rd|th|\.)?|zweite[nmrs]?|dritte[nmrs]?|vierte[nmrs]?))?|alle\s+(?:zwei|drei|vier|fünf|sechs))\s+$",
        "iu"
    )
    .exec(super::upto(text, f.start))?;
    Some((before.start(), f.end))
}
