//! Reading a date out of words (`quickadd.ts`: `parseDate`, `parseDateWords`, `accept`,
//! `dotted`, `ownDay`, `dottedDate`, `dayPartAlone`, `weekAfterNext`, `clockTimes`).
#![expect(
    clippy::float_cmp,
    reason = "JS numbers: integral values compared exactly, as JS does"
)]

use super::chrono::{self, C, Reader};
use super::jsdate::pad2;
use super::jsre::re;
use super::rules::{DAY_ENDS, MONAT};
use super::text::{has_text, trim};
use super::{
    At, Due, Options, Reading, from, month_end, number, one_line, reading_of, slice, upto,
};

/// A date found in the text (`Found` in TS)
#[derive(Clone, Debug)]
pub(super) struct Read {
    pub(super) title: String,
    pub(super) when: Option<Due>,
    pub(super) matched: Option<String>,
    pub(super) evening: bool,
    pub(super) start: usize,
    pub(super) end: usize,
    /// Its words name a day, not just a time
    pub(super) day: bool,
    /// Its time is written as one
    pub(super) clock: bool,
    /// The a.m. time an hour without am/pm also stands for
    pub(super) morning: Option<String>,
    /// Its words stay in the title
    pub(super) stays: bool,
}

/// `whole ? title : !title`: the text must be all date, or must leave a title
fn leaves(title: &str, whole: bool) -> bool {
    if whole {
        title.is_empty()
    } else {
        !title.is_empty()
    }
}

/// `DAY_PARTS`: parts of the day said in words, and the time each stands for (in its keys' order)
const DAY_PARTS: &[(&str, &str)] = &[
    ("morning", "09:00"),
    ("noon", "12:00"),
    ("midday", "12:00"),
    ("afternoon", "14:00"),
    ("evening", "18:00"),
    ("tonight", "20:00"),
    ("night", "20:00"),
    ("früh", "09:00"),
    ("morgens", "09:00"),
    ("vormittag", "10:00"),
    ("vormittags", "10:00"),
    ("mittag", "12:00"),
    ("mittags", "12:00"),
    ("nachmittag", "14:00"),
    ("nachmittags", "14:00"),
    ("abend", "18:00"),
    ("abends", "18:00"),
    ("nacht", "20:00"),
    ("nachts", "20:00"),
];

fn day_part(w: &str) -> Option<&'static str> {
    let w = w.to_lowercase();
    DAY_PARTS.iter().find(|(k, _)| *k == w).map(|(_, t)| *t)
}

fn part() -> String {
    format!(
        "({})",
        DAY_PARTS
            .iter()
            .map(|(k, _)| *k)
            .collect::<Vec<_>>()
            .join("|")
    )
}

/// From when "in the evening" means tomorrow's
const LATE: &str = "22:00";

/// `dayPartAlone`: "call mom this evening": today (or tomorrow) at the part of the day's time
fn day_part_alone(text: &str, at: &At, whole: bool) -> Option<Read> {
    let found = re!(
        r"(?<![\p{L}])(?:(?:this|in the) (morning|afternoon|evening)|(tonight)|(morgens|vormittags|mittags|nachmittags|abends|nachts))(?![\p{L}])",
        "iu"
    )
    .exec(text)?;
    let word = found
        .get(text, 1)
        .or_else(|| found.get(text, 2))
        .or_else(|| found.get(text, 3))
        .unwrap_or("")
        .to_lowercase();
    let time = day_part(&word)?;
    let today = at.today();
    let now_at = at.clock();
    let this_evening = time <= now_at.as_str()
        && now_at.as_str() < LATE
        && (word == "evening" || word == "abends");
    let date = if time > now_at.as_str() || this_evening {
        today
    } else {
        at.add_days(&today, 1.0)
    };
    let (start, end) = (found.start(), found.end());
    let title = one_line(&format!("{}{}", upto(text, start), from(text, end)));
    if !leaves(&title, whole) {
        return None;
    }
    Some(Read {
        title,
        when: Some(Due {
            date,
            time: (!this_evening).then(|| time.to_owned()),
        }),
        matched: Some(found.text(text).to_owned()),
        evening: this_evening,
        start,
        end,
        day: false,
        clock: false,
        morning: None,
        stays: false,
    })
}

/// `parseDate`: "tonight" and the like mean Today's "This Evening" part
pub(super) fn parse_date(text: &str, at: &At, locale: &Reading, whole: bool) -> Option<Read> {
    let d = parse_date_words(text, at, locale, whole)?;
    let evening_words = re!(
        r"(?<![\p{L}])(?:tonight|this evening|heute abends?)(?![\p{L}])",
        "iu"
    );
    if !d.matched.as_deref().is_some_and(|m| evening_words.test(m)) {
        return Some(d);
    }
    let time = if d.clock {
        d.when.as_ref().and_then(|w| w.time.clone())
    } else {
        None
    };
    Some(Read {
        when: Some(Due {
            date: at.today(),
            time,
        }),
        evening: true,
        day: true,
        ..d
    })
}

/// A word whose number isn't a date: "Release 1.2.", "Kapitel 3.4."
fn numbered(before: &str) -> bool {
    re!(
        r"(?<![\p{L}])(?:version|release|v|kapitel|chapter|abschnitt|section|punkt|schritt|step|teil|part|seite|page|nr\.?|no\.?|§)\s*$",
        "iu"
    )
    .test(before)
}

/// A day found by our own matchers (`Dotted`)
#[derive(Clone, Debug)]
struct Dotted {
    index: usize,
    end: usize,
    date: String,
    range: bool,
    strong: bool,
}

/// `dotted`: the first dotted date in `text`
fn dotted(text: &str, at: &At) -> Option<Dotted> {
    let z = at.z();
    for found in re!(
        r"(?<![\p{L}\p{N}.])(?:(?:am|den)\s+)?(\d{1,2})\.(\d{1,2})\.(?:(\d{4}|\d{2})(?![\p{L}\p{N}.]))?(?![\p{L}\p{N}])",
        "giu"
    )
    .match_all(text)
    {
        let day = number(found.get(text, 1).unwrap_or(""));
        let month = number(found.get(text, 2).unwrap_or(""));
        let year = found
            .get(text, 3)
            .filter(|y| !y.is_empty())
            .map(|y| number(y) + if y.len() == 2 { 2000.0 } else { 0.0 });
        if year.is_none() && numbered(upto(text, found.start())) {
            continue;
        }
        let on = |y: f64| at.ymd(y, month - 1.0, day);
        let mut d = on(year.unwrap_or_else(|| at.year()));
        if d.month(z) != month - 1.0 || d.date(z) != day {
            continue;
        }
        if year.is_none() && at.local(d) < at.today() {
            d = on(at.year() + 1.0);
        }
        let (mut index, mut end) = (found.start(), found.end());
        // A range starts on its first day: "24.12.-31.12.", "24.12. bis 31.12.", "24.-31.12."
        let until = re!(
            r"^\s*(?:[-–]|bis(?:\s+zum)?)\s*\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2})?(?![\p{L}\p{N}])",
            "iu"
        )
        .exec(from(text, end));
        let before = upto(text, index);
        let from_day = if until.is_some() {
            None
        } else {
            re!(r"(?<![\p{L}\p{N}.])(\d{1,2})\.\s*[-–]\s*$", "u").exec(before)
        };
        if let Some(u) = &until {
            end += u.end();
        }
        if let Some(f) = from_day {
            let first = at.ymd(
                d.year(z),
                month - 1.0,
                number(f.get(before, 1).unwrap_or("")),
            );
            if first.month(z) == month - 1.0 && first.time() < d.time() {
                d = first;
                index = f.start();
            }
        }
        return Some(Dotted {
            index,
            end,
            date: at.local(d),
            range: until.is_some() || index < found.start(),
            strong: true,
        });
    }
    None
}

/// A little word that says a date follows
fn date_ahead(before: &str) -> bool {
    re!(
        r"(?<![\p{L}])(?:on|by|until|till|due|from|before|am|bis|ab|vom|zum|vor|für)\s+$",
        "iu"
    )
    .test(before)
}

/// `nextDayOfMonth`: the day of the month `day` from today on
fn next_day_of_month(day: f64, at: &At) -> Option<String> {
    if !(1.0..=31.0).contains(&day) {
        return None;
    }
    let today = at.today();
    for i in 0..3 {
        let d = at.ymd(at.year(), at.month() + f64::from(i), day);
        let date = at.local(d);
        if d.date(at.z()) == day && date >= today {
            return Some(date);
        }
    }
    None
}

/// `nextDayMonth`: the next "day.month" from today on
fn next_day_month(day: f64, month: f64, at: &At) -> Option<String> {
    for y in [at.year(), at.year() + 1.0] {
        let d = at.ymd(y, month - 1.0, day);
        if d.month(at.z()) != month - 1.0 || d.date(at.z()) != day {
            return None;
        }
        let date = at.local(d);
        if date >= at.today() {
            return Some(date);
        }
    }
    None
}

fn own(index: usize, end: usize, date: String) -> Dotted {
    Dotted {
        index,
        end,
        date,
        range: false,
        strong: false,
    }
}

/// `ownDay`: a day our own matchers find in forms chrono doesn't read
fn own_day(text: &str, at: &At, reading: &Options, whole: bool) -> Option<Dotted> {
    let at_end = |end: usize| whole || (!reading.silent && !has_text(from(text, end)));
    let ahead = |index: usize| date_ahead(upto(text, index));
    for f in re!(
        r"(?<![\p{L}\p{N}.])(\d{1,2})\.(\d{1,2})(?![\p{L}\p{N}.,:])",
        "gu"
    )
    .match_all(text)
    {
        let end = f.end();
        if numbered(upto(text, f.start())) {
            continue;
        }
        // A time may follow it: "am 12.10 um 15 Uhr"
        let time_after = re!(r"^\s+(?:um|at)\s+\d", "i").test(from(text, end));
        if !ahead(f.start()) && !at_end(end) && !(time_after && !reading.silent) {
            continue;
        }
        let day = number(f.get(text, 1).unwrap_or(""));
        let month = number(f.get(text, 2).unwrap_or(""));
        if let Some(date) = next_day_month(day, month, at) {
            return Some(own(f.start(), end, date));
        }
    }
    let ordinal = re!(
        format!(
            r"(?<![\p{{L}}\p{{N}}])(the\s+)?(\d{{1,2}})(?:st|nd|rd|th)(?![\p{{L}}\p{{N}}]){DAY_ENDS}"
        ),
        "giu"
    );
    for f in ordinal.match_all(text) {
        let end = f.end();
        if f.get(text, 1).is_none_or(str::is_empty) && !ahead(f.start()) && !at_end(end) {
            continue;
        }
        if let Some(date) = next_day_of_month(number(f.get(text, 2).unwrap_or("")), at) {
            return Some(own(f.start(), end, date));
        }
    }
    let am_day = re!(
        format!(
            r"(?<![\p{{L}}])(?:am|bis zum|zum|ab dem|vom)\s+(\d{{1,2}})\.(?![\p{{L}}\p{{N}}.]){DAY_ENDS}"
        ),
        "giu"
    );
    for f in am_day.match_all(text) {
        if let Some(date) = next_day_of_month(number(f.get(text, 1).unwrap_or("")), at) {
            return Some(own(f.start(), f.end(), date));
        }
    }
    if let Some(w) = re!(
        r"(?<![\p{L}])((?:am|übers|dieses|nächstes|kommendes|zum|bis zum)\s+)?wochenende(?![\p{L}])",
        "iu"
    )
    .exec(text)
        && (w.get(text, 1).is_some_and(|x| !x.is_empty()) || at_end(w.end()))
    {
        let date = at.add_days(&at.today(), (6.0 - at.weekday() + 7.0) % 7.0);
        return Some(own(w.start(), w.end(), date));
    }
    if let Some(e) = re!(
        r"(?<![\p{L}])((?:zum|am|bis zum|bis)\s+)?(?:monatsende|ende des monats|ende (?:dieses )?monats)(?![\p{L}])",
        "iu"
    )
    .exec(text)
        && (e.get(text, 1).is_some_and(|x| !x.is_empty())
            || trim(e.text(text)).chars().any(super::text::is_space)
            || at_end(e.end()))
    {
        return Some(own(e.start(), e.end(), month_end(&at.today())));
    }
    None
}

/// Stretches of the text that were rewritten
type Rewritten = Vec<(usize, usize)>;

/// `clockTimes`: spoken German times as the clock time chrono reads, in as many bytes
fn clock_times(text: &str) -> (String, Rewritten) {
    let mut rewritten = Vec::new();
    let day_monat = re!(
        format!(r"(?<![\p{{N}}.])(\d{{1,2}}) (?=(?:{MONAT})\.?(?![\p{{L}}]))"),
        "giu"
    );
    let out = day_monat.replace_all(text, |m| format!("{}.", m.get(text, 1).unwrap_or("")));
    let spoken = re!(
        r"(?<![\p{L}])(halb|viertel nach|viertel vor|dreiviertel)\s+(\d{1,2})(?![\p{L}\p{N}:.])",
        "giu"
    );
    let out2 = spoken.replace_all(&out, |m| {
        let all = m.text(&out);
        let hour = number(m.get(&out, 2).unwrap_or(""));
        if !(1.0..=24.0).contains(&hour) {
            return all.to_owned();
        }
        let kind = m.get(&out, 1).unwrap_or("").to_lowercase();
        let (hh, mm) = match kind.as_str() {
            "viertel nach" => (hour, 15.0),
            "halb" => (hour - 1.0, 30.0),
            _ => (hour - 1.0, 45.0),
        };
        rewritten.push((m.start(), m.end()));
        let clock = format!(
            "{}:{}",
            super::jsdate::js_number(if hh == 0.0 { 12.0 } else { hh }),
            pad2(mm)
        );
        format!("{clock:<width$}", width = all.len())
    });
    (out2, rewritten)
}

/// `widen`: [from, end) grown to cover every rewritten stretch it touches
fn widen(mut a: usize, mut b: usize, rewritten: &[(usize, usize)]) -> (usize, usize) {
    for &(s, e) in rewritten {
        if s < b && a < e {
            a = a.min(s);
            b = b.max(e);
        }
    }
    (a, b)
}

fn next_period() -> &'static super::jsre::Re {
    re!(
        r"^(?:next|nächste[nrs]?|kommende[nrs]?)\s+(month|year|monat|jahr)$",
        "i"
    )
}

/// `shortDayFirst`: a short day name alone as the first word with more after it is text
fn short_day_first(text: &str, index: usize, words: &str) -> bool {
    re!(
        r"^(?:mo|di|mi|do|fr|sa|so|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)\.?$",
        "i"
    )
    .test(trim(words))
        && !has_text(upto(text, index))
        && has_text(from(text, index + words.len()))
}

fn german_short() -> &'static super::jsre::Re {
    re!(
        r"(?<![\p{L}\p{N}])(mo|di|mi|do|fr|sa|so)(?![\p{L}\p{N}])",
        "iu"
    )
}

/// `shortDayMeant`: whether a two-letter German day name in a find is meant as the day
fn short_day_meant(r: &chrono::Found, text: &str, reading: &Options, whole: bool) -> bool {
    let Some(found) = german_short().exec(&r.text) else {
        return true;
    };
    if !r.start.is_certain(C::Weekday) {
        return true;
    }
    if whole || (reading.all_date && reading.language == "de") {
        return true;
    }
    let rest = format!(
        "{}{}",
        upto(&r.text, found.start()),
        from(&r.text, found.end())
    );
    let more = re!(
        r"(?<![\p{L}])(?:am|bis|ab|für|vor|seit|zum)(?![\p{L}])",
        "giu"
    )
    .replace_all(&rest, |_| String::new());
    let more = re!(r"[\s,.]", "g").replace_all(&more, |_| String::new());
    if !more.is_empty() {
        return true;
    }
    let at = r.index + found.start();
    let word = found.get(&r.text, 1).unwrap_or("");
    let after = from(text, at + word.len());
    let capital = re!(r"^[A-ZÄÖÜ][a-zäöü]$").test(word);
    let ahead = re!(r"(?<![\p{L}])(am|bis|ab|für|vor|seit|zum)\s+$", "iu").exec(upto(text, at));
    if let Some(a) = ahead {
        let little = a.get(upto(text, at), 1).unwrap_or("").to_lowercase();
        if capital || little != "am" || !has_text(after) {
            return true;
        }
    }
    if !capital {
        return false;
    }
    if re!(r"^\.(?=\s|$)").test(after) {
        return true;
    }
    !has_text(after) && !reading.silent
}

/// `accept`: whether one of chrono's finds counts as the task's date
fn accept(
    r: &chrono::Found,
    text: &str,
    german: bool,
    slashes: bool,
    reading: &Options,
    whole: bool,
) -> bool {
    let words = trim(&r.text);
    let s = &r.start;
    // "next month", not "next year's budget"
    if next_period().test(words) {
        return !re!(r"^['’]s(?![\p{L}])", "u").test(from(text, r.index + r.text.len()));
    }
    if !(s.is_certain(C::Day) || s.is_certain(C::Weekday) || s.is_certain(C::Hour)) {
        return false;
    }
    if re!(r"^\d+$").test(words) || re!(r"^(right\s+)?now$|^jetzt$", "i").test(words) {
        return false;
    }
    if short_day_first(text, r.index, &r.text) {
        return false;
    }
    // "Guten Morgen", "am Morgen": the morning, not tomorrow
    if german
        && re!(r"^morgen$", "i").test(words)
        && re!(
            r"(?<![\p{L}])(?:guten|schönen|am|jeden|den|diesen|der|des|dem)\s+$",
            "iu"
        )
        .test(upto(text, r.index))
    {
        return false;
    }
    // "Stretch 5 min", "Study 2h", "Meeting 9-10"; "15h" is 15 Uhr
    let clock_h = german && re!(r"^(?:1[3-9]|2[0-3])\s?h$", "i").test(words);
    let duration = re!(
        r"^\d+(?:[.,]\d+)?\s*(?:h|hrs?|hours?|m|mins?|minutes?|s|secs?|seconds?|d|days?|w|wks?|weeks?|mo|months?|y|yrs?|years?|std|stunden?|minuten?|sek|sekunden?|tage?n?|wochen?|monate?n?|jahre?n?)\.?$",
        "i"
    );
    if (duration.test(words) && !clock_h) || re!(r"^\d{1,2}\s*[-–]\s*\d{1,2}$").test(words) {
        return false;
    }
    if let Some(slashed) = re!(r"(?<!\d)\d{1,2}\/\d{1,2}(?!\d)").exec(words) {
        if !slashes {
            return false;
        }
        if !s.is_certain(C::Year) {
            if reading.silent || slashed.text(words) == "24/7" {
                return false;
            }
            let before = upto(text, r.index);
            let after = from(text, r.index + r.text.len());
            if has_text(before) && has_text(after) && !date_ahead(before) {
                return false;
            }
        }
    }
    !german || short_day_meant(r, text, reading, whole)
}

/// `rank`: "next month" only when no other date is there
fn rank(r: &chrono::Found) -> u8 {
    u8::from(!next_period().test(trim(&r.text)))
}

/// `parseDateWords`
#[expect(
    clippy::too_many_lines,
    reason = "one function in TS, kept as one to compare"
)]
fn parse_date_words(text: &str, at: &At, locale: &Reading, whole: bool) -> Option<Read> {
    let reading = reading_of(locale);
    let z = at.z();
    let (spoken, rewritten) = clock_times(text);
    let dot = dotted(text, at).or_else(|| own_day(text, at, &reading, whole));
    let scan = match &dot {
        Some(d) => format!(
            "{}{}{}",
            upto(&spoken, d.index),
            "_".repeat(d.end.saturating_sub(d.index)),
            from(&spoken, d.end)
        ),
        None => spoken.clone(),
    };
    let english: Vec<(Reader, bool)> = if reading.day_first {
        vec![(Reader::EnCasual, false), (Reader::EnGb, true)]
    } else {
        vec![(Reader::EnCasual, true)]
    };
    let german = (Reader::DeCasual, false);
    let mut readers = Vec::new();
    if reading.language == "de" {
        readers.push(german);
        readers.extend(english);
    } else {
        readers.extend(english);
        readers.push(german);
    }
    let mut result: Option<chrono::Found> = None;
    for (reader, slashes) in readers {
        let mut best: Option<chrono::Found> = None;
        for r in chrono::parse(reader, &scan, at.now, z) {
            if !accept(
                &r,
                &scan,
                reader == Reader::DeCasual,
                slashes,
                &reading,
                whole,
            ) {
                continue;
            }
            if best.as_ref().is_none_or(|b| rank(&r) > rank(b)) {
                best = Some(r);
            }
        }
        let Some(r) = best else { continue };
        let better = match &result {
            None => true,
            Some(b) => {
                rank(&r) > rank(b)
                    || (rank(&r) == rank(b) && chrono::text_len(&r) > chrono::text_len(b))
            }
        };
        if better {
            result = Some(r);
        }
    }
    let day_found = result
        .as_ref()
        .is_some_and(|r| r.start.is_certain(C::Day) || r.start.is_certain(C::Weekday));
    if let Some(d) = &dot
        && (d.strong || !day_found || result.as_ref().is_some_and(|r| rank(r) == 0))
    {
        let r = result.as_ref().filter(|r| rank(r) != 0);
        return dotted_date(text, d, r, whole, &rewritten);
    }
    let Some(result) = result else {
        return week_after_next(text, at, whole).or_else(|| day_part_alone(text, at, whole));
    };
    let start = &result.start;
    let period_words = trim(&result.text).to_owned();
    let period = next_period().exec(&period_words);
    let day = start.is_certain(C::Day) || start.is_certain(C::Weekday) || period.is_some();
    let mut date = at.local(start.date());
    if let Some(p) = &period {
        let unit = p.get(&period_words, 1).unwrap_or("").to_lowercase();
        let year = unit.starts_with('y') || unit == "jahr";
        let month = if year {
            0.0
        } else {
            start.get(C::Month).unwrap_or(f64::NAN) - 1.0
        };
        date = at.local(at.ymd(start.get(C::Year).unwrap_or(f64::NAN), month, 1.0));
    }
    let (mut from_at, mut end) = widen(result.index, result.index + result.text.len(), &rewritten);
    let today = at.today();
    if start.is_certain(C::Weekday) {
        // "übernächsten Montag" is a week after the next one, "vergangenen" and "last friday"
        // the one before; "kommenden" just belongs to it.
        let before = upto(text, from_at);
        let lead = re!(
            r"(?<![\p{L}])(übernächste[nrs]?|kommende[nrs]?|vergangene[nrs]?)\s+$",
            "iu"
        )
        .exec(before);
        let word = lead
            .as_ref()
            .and_then(|l| l.get(before, 1))
            .unwrap_or("")
            .to_lowercase();
        if let Some(l) = &lead {
            from_at = l.start();
        }
        if word.starts_with("über") {
            date = at.add_days(&date, 7.0);
        }
        if (word.starts_with("verg") || re!(r"^(?:last|letzte[nrs]?)\s", "i").test(&result.text))
            && date >= today
        {
            date = at.add_days(&date, -7.0);
        }
    }
    if day && !start.is_certain(C::Hour) {
        let after = from(text, end);
        if let Some(weeks) = re!(
            r"^\s+in\s+(einer|a|\d{1,2})\s+(?:wochen?|weeks?)(?![\p{L}])",
            "iu"
        )
        .exec(after)
        {
            let n = number(weeks.get(after, 1).unwrap_or(""));
            let n = if n.is_nan() || n == 0.0 { 1.0 } else { n };
            date = at.add_days(&date, 7.0 * n);
            end += weeks.end();
        }
    }
    // "Mo.": the dot is the short day's
    if re!(r"(?<![\p{L}\p{N}])(?:mo|di|mi|do|fr|sa|so)$", "iu").test(&result.text)
        && re!(r"^\.(?=\s|$)").test(from(text, end))
    {
        end += 1;
    }
    let clock = start.is_certain(C::Hour) && period.is_none();
    let hour = start.get(C::Hour).unwrap_or(0.0);
    let minute = start.get(C::Minute).unwrap_or(0.0);
    let mut time = clock.then(|| format!("{}:{}", pad2(hour), pad2(minute)));
    let mut morning = None;
    // "call mom at 5" without am/pm: whichever of 5:00 and 17:00 comes next
    if let Some(t) = &time
        && (1.0..=11.0).contains(&hour)
        && !start.is_certain(C::Meridiem)
        && !re!(r"(?<![\d.:])0\d(?:[:.]\d\d|\s*uhr)", "i").test(slice(text, from_at, end))
        && (!day || date == today)
    {
        let now_at = at.clock();
        let pm = format!("{}:{}", pad2(hour + 12.0), pad2(minute));
        if t.as_str() <= now_at.as_str() && pm.as_str() > now_at.as_str() {
            morning = Some(t.clone());
            date.clone_from(&today);
            time = Some(pm);
        }
    }
    // "tomorrow morning", "morgen früh": the part of the day's time
    if time.is_none() {
        let part_in = re!(format!(r"(?<![\p{{L}}]){}(?![\p{{L}}])", part()), "iu");
        let part_after = re!(format!(r"^\s+{}(?![\p{{L}}])", part()), "iu");
        let inside = part_in.exec(&result.text);
        let tail = from(text, end).to_owned();
        let after = if inside.is_some() {
            None
        } else {
            part_after.exec(&tail)
        };
        let word = inside
            .as_ref()
            .and_then(|m| m.get(&result.text, 1))
            .or_else(|| after.as_ref().and_then(|m| m.get(&tail, 1)));
        if let Some(w) = word {
            time = day_part(w).map(str::to_owned);
        }
        if let Some(a) = &after {
            end += a.end();
        }
    }
    let title = one_line(&format!("{}{}", upto(text, from_at), from(text, end)));
    if !leaves(&title, whole) {
        return None;
    }
    Some(Read {
        title,
        when: Some(Due { date, time }),
        matched: Some(slice(text, from_at, end).to_owned()),
        evening: false,
        start: from_at,
        end,
        day,
        clock,
        morning,
        stays: false,
    })
}

/// `weekAfterNext`: "Zahnarzt übernächste Woche": two weeks from today
fn week_after_next(text: &str, at: &At, whole: bool) -> Option<Read> {
    let found = re!(r"(?<![\p{L}])übernächste[nr]?\s+woche(?![\p{L}])", "iu").exec(text)?;
    let (start, end) = (found.start(), found.end());
    let title = one_line(&format!("{}{}", upto(text, start), from(text, end)));
    if !leaves(&title, whole) {
        return None;
    }
    Some(Read {
        title,
        when: Some(Due {
            date: at.add_days(&at.today(), 14.0),
            time: None,
        }),
        matched: Some(found.text(text).to_owned()),
        evening: false,
        start,
        end,
        day: true,
        clock: false,
        morning: None,
        stays: false,
    })
}

/// `dottedDate`: a dotted date as the task's date, with the time written right next to it
fn dotted_date(
    text: &str,
    dot: &Dotted,
    result: Option<&chrono::Found>,
    whole: bool,
    rewritten: &[(usize, usize)],
) -> Option<Read> {
    let (mut start, mut end) = (dot.index, dot.end);
    let mut time = None;
    if let Some(r) = result
        && r.start.is_certain(C::Hour)
        && !r.start.is_certain(C::Day)
        && !r.start.is_certain(C::Weekday)
    {
        let (r_from, last) = widen(r.index, r.index + r.text.len(), rewritten);
        let between = if r_from >= end {
            Some(slice(text, end, r_from))
        } else if last <= start {
            Some(slice(text, last, start))
        } else {
            None
        };
        if between.is_some_and(|b| re!(r"^\s*,?\s*$").test(b)) {
            time = Some(format!(
                "{}:{}",
                pad2(r.start.get(C::Hour).unwrap_or(0.0)),
                pad2(r.start.get(C::Minute).unwrap_or(0.0))
            ));
            start = start.min(r_from);
            end = end.max(last);
        }
    }
    let clock = time.is_some();
    if time.is_none() {
        let tail = from(text, end).to_owned();
        if let Some(after) = re!(format!(r"^\s+{}(?![\p{{L}}])", part()), "iu").exec(&tail) {
            time = after.get(&tail, 1).and_then(day_part).map(str::to_owned);
            end += after.end();
        }
    }
    let title = one_line(&format!("{}{}", upto(text, start), from(text, end)));
    if !leaves(&title, whole) {
        return None;
    }
    Some(Read {
        title,
        when: Some(Due {
            date: dot.date.clone(),
            time,
        }),
        matched: Some(slice(text, start, end).to_owned()),
        evening: false,
        start,
        end,
        day: true,
        clock,
        morning: None,
        stays: dot.range,
    })
}
