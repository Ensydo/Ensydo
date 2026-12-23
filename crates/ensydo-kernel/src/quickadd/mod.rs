//! Quick add (the TS core's `quickadd.ts`): reads a start date, a repeat, a deadline, tags, a
//! priority and a list out of what's typed into quick add. Dates are read by a port of the parts
//! of chrono-node 2.10.3 the TS uses ([`chrono`]), with JS's regular expressions (`jsre`) and
//! JS `Date` in the host's time zone (`jsdate`, its offsets from the host through [`Offsets`]).
//!
//! Fixtures: the core's own tests, run against this port through the WASM shim
//! (`quickadd.test.ts`, `quickadd-titles.test.ts`, `quickadd.property.test.ts`).
//!
//! Places in a text are byte offsets inside; what leaves the module (spans) is in UTF-16 code
//! units, as TS has them. A character blanked out for reading (`masked`) becomes one `_` per
//! byte rather than one per UTF-16 unit, so places stay put.

pub mod chrono;
mod jsdate;
pub mod jsre;
mod marks;
mod rules;
pub(crate) mod text;
mod words;

use serde::Serialize;

use jsdate::pad2;
#[cfg(any(test, feature = "jiff-zone"))]
pub use jsdate::tzdb;
pub use jsdate::{JsDate, Offsets, Zone};
use jsre::re;
use text::{has_text, is_space, trim, trim_start, u16_len};

/// `ListName`: a list "~name" can name
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ListName {
    /// Its id
    pub id: String,
    /// Its name
    pub name: String,
}

/// `ReadingOptions`: how dates are read (see `quickadd.ts`)
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Reading {
    /// The app's language: "en", "de"; "en" when not given
    pub language: Option<String>,
    /// "10/12" is 10 December; default: all languages but English
    pub day_first: Option<bool>,
    /// Nothing shows what was read: forms that are often not a date stay text
    pub silent: Option<bool>,
    /// The text is all date (the When menu's field)
    pub all_date: Option<bool>,
}

impl Reading {
    /// A language alone (`'de'`)
    #[must_use]
    pub fn language(language: &str) -> Self {
        Self {
            language: Some(language.to_owned()),
            ..Self::default()
        }
    }
}

/// `Required<ReadingOptions>` (`readingOf`)
#[derive(Clone, Debug)]
struct Options {
    language: String,
    day_first: bool,
    silent: bool,
    all_date: bool,
}

fn reading_of(r: &Reading) -> Options {
    let language = r.language.clone().unwrap_or_else(|| "en".to_owned());
    Options {
        day_first: r.day_first.unwrap_or(language != "en"),
        silent: r.silent.unwrap_or(false),
        all_date: r.all_date.unwrap_or(false),
        language,
    }
}

/// `Due`: a local date and maybe a time
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Due {
    /// "2026-10-11"
    pub date: String,
    /// "15:00", or null
    pub time: Option<String>,
}

/// `Repeat` as quick add makes it
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Repeat {
    /// "daily", "weekly", "monthly", "yearly"
    pub freq: &'static str,
    /// Every this many
    pub interval: u16,
    /// Weekly: the weekdays, 0 = Sunday
    #[serde(skip_serializing_if = "Option::is_none")]
    pub days: Option<Vec<u8>>,
    /// "done": from the completion day
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<&'static str>,
    /// The day of the month to go back to
    #[serde(skip_serializing_if = "Option::is_none")]
    pub day: Option<u8>,
    /// On the month's last day
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last: Option<bool>,
}

impl Repeat {
    fn every(freq: &'static str, interval: u16) -> Self {
        Self {
            freq,
            interval,
            days: None,
            from: None,
            day: None,
            last: None,
        }
    }
    fn on_days(interval: u16, days: Vec<u8>) -> Self {
        Self {
            days: Some(days),
            ..Self::every("weekly", interval)
        }
    }
}

/// `QuickAdd`: what quick add reads
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickAdd {
    /// The title without the date words
    pub title: String,
    /// The title the task gets (see `quickadd.ts`)
    pub text: String,
    /// The start date
    pub when: Option<Due>,
    /// The words read as the date
    #[serde(rename = "match")]
    pub matched: Option<String>,
    /// The repeat rule
    pub repeat: Option<Repeat>,
    /// Today's "This Evening" part
    pub evening: bool,
    /// From "#tag" words
    pub tags: Vec<String>,
    /// 0–3
    pub priority: u8,
    /// From "~Work"
    pub list_id: Option<String>,
    /// From "{fri}"
    pub deadline: Option<Due>,
}

/// `Span`: a marked part of what's typed, [start, end) in UTF-16 code units
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Span {
    /// Where it starts
    pub start: usize,
    /// Where it ends
    pub end: usize,
    /// A "{…}" deadline
    pub deadline: bool,
}

/// `parseWhenText`'s answer
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct WhenText {
    /// The start date
    pub when: Option<Due>,
    /// The repeat rule
    pub repeat: Option<Repeat>,
    /// The deadline
    pub deadline: Option<Due>,
    /// Today's "This Evening" part
    pub evening: bool,
}

/// `parseMarks`' answer
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Marks {
    /// The text without the marks
    pub rest: String,
    /// The tags
    pub tags: Vec<String>,
    /// 0–3
    pub priority: u8,
    /// The list
    pub list_id: Option<String>,
    /// The deadline
    pub deadline: Option<Due>,
    /// Where the deadline was typed
    pub deadline_span: Option<Span>,
}

/// `parseNoteMarks`' answer
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NoteMarks {
    /// The text without the marks
    pub rest: String,
    /// The tags
    pub tags: Vec<String>,
    /// The list
    pub list_id: Option<String>,
}

/// The time it is and the zone it's read in (`now: Date` in TS)
#[derive(Clone, Debug)]
struct At {
    now: JsDate,
    zone: Zone,
}

impl At {
    fn new(now_ms: f64, zone: &Zone) -> Self {
        Self {
            now: JsDate::from_time(now_ms),
            zone: zone.clone(),
        }
    }
    fn z(&self) -> &Zone {
        &self.zone
    }
    /// `localDate(now)`
    fn today(&self) -> String {
        self.now.local_date(&self.zone)
    }
    /// `localDate(d)`
    fn local(&self, d: JsDate) -> String {
        d.local_date(&self.zone)
    }
    /// `new Date(y, month, day)`
    fn ymd(&self, y: f64, month: f64, day: f64) -> JsDate {
        JsDate::ymd(&self.zone, y, month, day)
    }
    /// `clockAt(now)`: "09:30"
    fn clock(&self) -> String {
        format!(
            "{}:{}",
            pad2(self.now.hours(&self.zone)),
            pad2(self.now.minutes(&self.zone))
        )
    }
    fn year(&self) -> f64 {
        self.now.year(&self.zone)
    }
    fn month(&self) -> f64 {
        self.now.month(&self.zone)
    }
    fn date(&self) -> f64 {
        self.now.date(&self.zone)
    }
    fn weekday(&self) -> f64 {
        self.now.day(&self.zone)
    }
    /// `addDays(date, days)` (`dates.ts`)
    fn add_days(&self, date: &str, days: f64) -> String {
        let [y, m, d] = parts(date);
        self.local(self.ymd(y, m - 1.0, d + days))
    }
}

/// `date.split('-').map(Number)` of "2026-10-11"
fn parts(date: &str) -> [f64; 3] {
    let mut it = date
        .split('-')
        .map(|p| p.parse::<f64>().unwrap_or(f64::NAN));
    [
        it.next().unwrap_or(f64::NAN),
        it.next().unwrap_or(f64::NAN),
        it.next().unwrap_or(f64::NAN),
    ]
}

/// `monthEnd(date)` (`repeat.ts`): the last day of its month
fn month_end(date: &str) -> String {
    // Quick add asks only of the local dates it made itself
    crate::repeat::month_end(date).unwrap_or_else(|_| date.to_owned())
}

/// `Number(s)` of digits
fn number(s: &str) -> f64 {
    let t = trim(s);
    if t.is_empty() {
        return 0.0;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// A whole number from 0 to 999 as the small integer it is
#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "callers clamp to 0..=999 first; NaN becomes 0"
)]
fn small(x: f64) -> u16 {
    x.clamp(0.0, 999.0) as u16
}

/// `oneLine`: runs of white space as one space, trimmed
fn one_line(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut space = false;
    for c in trim(text).chars() {
        if is_space(c) {
            space = true;
        } else {
            if space {
                out.push(' ');
                space = false;
            }
            out.push(c);
        }
    }
    out
}

/// The character starting at byte `i` (`text[i]`)
fn char_at(text: &str, i: usize) -> Option<char> {
    text.get(i..).and_then(|s| s.chars().next())
}

/// The character ending at byte `i` (`text[i - 1]`)
fn char_before(text: &str, i: usize) -> Option<char> {
    text.get(..i).and_then(|s| s.chars().next_back())
}

/// `text.slice(a, b)` in bytes, empty where it isn't a place in the text
fn slice(text: &str, a: usize, b: usize) -> &str {
    text.get(a..b.max(a)).unwrap_or("")
}

/// `text.slice(a)`
fn from(text: &str, a: usize) -> &str {
    text.get(a..).unwrap_or("")
}

/// `text.slice(0, b)`
fn upto(text: &str, b: usize) -> &str {
    text.get(..b).unwrap_or("")
}

/// The byte offset of the first `n` UTF-16 units of `text` (a place a JS index names)
fn byte_at_u16(text: &str, n: usize) -> usize {
    let mut units = 0;
    for (i, c) in text.char_indices() {
        if units >= n {
            return i;
        }
        units += c.len_utf16();
    }
    text.len()
}

/// `Mapped`: text with each byte's place in what was typed
#[derive(Clone, Debug)]
struct Mapped {
    text: String,
    at: Vec<usize>,
}

impl Mapped {
    fn new(text: &str) -> Self {
        Self {
            text: text.to_owned(),
            at: (0..text.len()).collect(),
        }
    }
    /// `m.at[i]` (`at.length` past the end, as `cut` uses it)
    fn at(&self, i: usize) -> usize {
        self.at.get(i).copied().unwrap_or(self.at.len())
    }
}

/// `cut`: replaces `text[start, end)` with `insert`, keeping track of where everything came from
fn cut(m: &Mapped, start: usize, end: usize, insert: &str) -> Mapped {
    let mut at: Vec<usize> = m.at.get(..start).unwrap_or(&[]).to_vec();
    let fill = m.at(start);
    at.extend(std::iter::repeat_n(fill, insert.len()));
    at.extend_from_slice(m.at.get(end..).unwrap_or(&[]));
    Mapped {
        text: format!("{}{insert}{}", upto(&m.text, start), from(&m.text, end)),
        at,
    }
}

/// [start, end) in `m.text` as a span of what was typed (`typed`)
fn typed(m: &Mapped, start: usize, end: usize) -> (usize, usize) {
    (m.at(start), m.at(end.wrapping_sub(1)).wrapping_add(1))
}

/// Places in what's typed: [start, end) byte ranges
type Off = Vec<(usize, usize)>;

fn overlaps(off: &[(usize, usize)], start: usize, end: usize) -> bool {
    off.iter().any(|&(s, e)| s < end && start < e)
}

/// `masked`: the text with the characters typed in `off` blanked out
fn masked(m: &Mapped, off: &[(usize, usize)]) -> String {
    if off.is_empty() {
        return m.text.clone();
    }
    let mut out = String::with_capacity(m.text.len());
    for (i, c) in m.text.char_indices() {
        let a = m.at(i);
        if overlaps(off, a, a + 1) {
            out.extend(std::iter::repeat_n('_', c.len_utf8()));
        } else {
            out.push(c);
        }
    }
    out
}

/// `/[\p{L}\p{N}]/u.test(c)` of a UTF-16 unit: a character above U+FFFF is two units, neither a
/// letter
fn in_word(c: Option<char>) -> bool {
    c.is_some_and(|c| c.len_utf16() == 1 && word_char(c))
}

/// `\p{L}` or `\p{N}` exactly (not every alphabetic char is a letter: marks are alphabetic too)
fn word_char(c: char) -> bool {
    let mut buf = [0; 4];
    re!(r"^[\p{L}\p{N}]$", "u").test(c.encode_utf8(&mut buf))
}

/// `ignored`: where the words are that the user chose to keep as text
fn ignored(input: &str, ignore: &[String]) -> Off {
    let mut out = Vec::new();
    let lower = input.to_lowercase();
    for phrase in ignore {
        let p = trim(phrase).to_lowercase();
        if p.is_empty() {
            continue;
        }
        let p_len = u16_len(&p);
        let mut at = lower.find(&p);
        while let Some(i) = at {
            let end = i + p.len();
            let skip = (in_word(char_before(&lower, i)) && in_word(p.chars().next()))
                || (in_word(char_at(&lower, end)) && in_word(p.chars().next_back()));
            if !skip {
                // A place in `lower` is the same UTF-16 index in what's typed
                let s16 = u16_len(upto(&lower, i));
                out.push((byte_at_u16(input, s16), byte_at_u16(input, s16 + p_len)));
            }
            let next = jsre::next_char(&lower, i);
            at = lower.get(next..).and_then(|r| r.find(&p)).map(|j| next + j);
        }
    }
    out
}

/// `stay`-aware spans of a reading, in bytes of what was typed
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct BSpan {
    start: usize,
    end: usize,
    deadline: bool,
}

impl BSpan {
    fn of((start, end): (usize, usize)) -> Self {
        Self {
            start,
            end,
            deadline: false,
        }
    }
}

/// What `parseDates` reads
#[derive(Clone, Debug, Default)]
struct Dates {
    title: String,
    when: Option<Due>,
    matched: Option<String>,
    repeat: Option<Repeat>,
    evening: bool,
    spans: Vec<BSpan>,
    stay: Vec<BSpan>,
}

/// `parseMarks`: takes tags, the priority, "~list" and a "{…}" deadline out of the text
#[must_use]
pub fn parse_marks(
    input: &str,
    lists: &[ListName],
    ignore: &[String],
    now_ms: f64,
    zone: &Zone,
    locale: &Reading,
) -> Marks {
    let at = At::new(now_ms, zone);
    let m = marks::marks(input, lists, &ignored(input, ignore), &at, locale, false);
    Marks {
        rest: m.mapped.text.clone(),
        tags: m.tags,
        priority: m.priority,
        list_id: m.list_id,
        deadline: m.deadline,
        deadline_span: m.deadline_span.map(|s| to_u16(input, s)),
    }
}

/// `parseNoteMarks`: only "#tags" and "~list" come out
#[must_use]
pub fn parse_note_marks(
    input: &str,
    lists: &[ListName],
    ignore: &[String],
    now_ms: f64,
    zone: &Zone,
) -> NoteMarks {
    let at = At::new(now_ms, zone);
    let m = marks::marks(
        input,
        lists,
        &ignored(input, ignore),
        &at,
        &Reading::language("en"),
        true,
    );
    NoteMarks {
        rest: m.mapped.text,
        tags: m.tags,
        list_id: m.list_id,
    }
}

/// `parseQuickAdd`: reads a start date and the marks from what's typed into quick add
#[must_use]
pub fn parse_quick_add(
    input: &str,
    now_ms: f64,
    zone: &Zone,
    locale: &Reading,
    lists: &[ListName],
    ignore: &[String],
) -> QuickAdd {
    parse(input, &At::new(now_ms, zone), locale, lists, ignore).0
}

/// `parseWhenText`: text that is all date; None while some of it isn't
#[must_use]
pub fn parse_when_text(text: &str, now_ms: f64, zone: &Zone, locale: &Reading) -> Option<WhenText> {
    let typed = one_line(text);
    if typed.is_empty() {
        return None;
    }
    let o = reading_of(locale);
    let all = Reading {
        language: Some(o.language),
        day_first: Some(o.day_first),
        silent: Some(o.silent),
        all_date: Some(true),
    };
    let q = parse_quick_add(&format!("x {typed}"), now_ms, zone, &all, &[], &[]);
    if q.title != "x" || !q.tags.is_empty() || q.priority != 0 {
        return None;
    }
    if q.when.is_none() && q.repeat.is_none() && q.deadline.is_none() && !q.evening {
        return None;
    }
    Some(WhenText {
        when: q.when,
        repeat: q.repeat,
        deadline: q.deadline,
        evening: q.evening,
    })
}

/// `dateSpans`: where the words are that set the date, the repeat or the list
#[must_use]
pub fn date_spans(
    input: &str,
    now_ms: f64,
    zone: &Zone,
    locale: &Reading,
    lists: &[ListName],
    ignore: &[String],
) -> Vec<Span> {
    parse(input, &At::new(now_ms, zone), locale, lists, ignore).1
}

/// A span in bytes of `input` as UTF-16 places
fn to_u16(input: &str, s: BSpan) -> Span {
    let pos = |b: usize| {
        let mut b = b.min(input.len());
        while !input.is_char_boundary(b) {
            b -= 1;
        }
        u16_len(upto(input, b))
    };
    Span {
        start: pos(s.start),
        end: pos(s.end),
        deadline: s.deadline,
    }
}

/// `parse`: the reading and its spans, the overlapping ones as one
fn parse(
    input: &str,
    at: &At,
    locale: &Reading,
    lists: &[ListName],
    ignore: &[String],
) -> (QuickAdd, Vec<Span>) {
    let (q, spans) = parse_all(input, at, locale, lists, ignore);
    let spans = joined(spans)
        .into_iter()
        .map(|s| to_u16(input, s))
        .collect();
    (q, spans)
}

/// `joined`: spans in order, the ones that overlap as one
fn joined(mut spans: Vec<BSpan>) -> Vec<BSpan> {
    spans.sort_by(|a, b| a.start.cmp(&b.start).then(b.end.cmp(&a.end)));
    let mut out: Vec<BSpan> = Vec::new();
    for span in spans {
        if let Some(last) = out.last_mut()
            && span.start < last.end
            && last.deadline == span.deadline
        {
            if span.end > last.end {
                last.end = span.end;
            }
        } else {
            out.push(span);
        }
    }
    out
}

/// `parseAll`
fn parse_all(
    input: &str,
    at: &At,
    locale: &Reading,
    lists: &[ListName],
    ignore: &[String],
) -> (QuickAdd, Vec<BSpan>) {
    let off = ignored(input, ignore);
    let m = marks::marks(input, lists, &off, at, locale, false);
    // Only marks, no title: keep the text as typed.
    if !has_text(&m.mapped.text) {
        let dates = parse_dates(&Mapped::new(input), at, locale, &off);
        let q = QuickAdd {
            title: dates.title,
            text: one_line(input),
            when: dates.when,
            matched: dates.matched,
            repeat: dates.repeat,
            evening: dates.evening,
            tags: Vec::new(),
            priority: 0,
            list_id: None,
            deadline: None,
        };
        return (q, dates.spans);
    }
    let dates = parse_dates(&m.mapped, at, locale, &off);
    let extra: Vec<BSpan> = [m.list_span.map(BSpan::of), m.deadline_span]
        .into_iter()
        .flatten()
        .collect();
    let peeled: Vec<BSpan> = dates
        .spans
        .iter()
        .filter(|s| !dates.stay.contains(s))
        .copied()
        .collect();
    let kept = without_dates(&m.mapped, &peeled);
    let text = if kept.is_empty() {
        one_line(&m.mapped.text)
    } else {
        kept
    };
    let spans = if extra.is_empty() {
        dates.spans.clone()
    } else {
        let mut all = apart(input, &dates.spans, &extra);
        all.extend(extra.iter().copied());
        all.sort_by_key(|s| s.start);
        all
    };
    let q = QuickAdd {
        title: dates.title,
        text,
        when: dates.when,
        matched: dates.matched,
        repeat: dates.repeat,
        evening: dates.evening,
        tags: m.tags,
        priority: m.priority,
        list_id: m.list_id,
        deadline: m.deadline,
    };
    (q, spans)
}

/// `apart`: date spans without the marks typed inside them
fn apart(input: &str, dates: &[BSpan], marks: &[BSpan]) -> Vec<BSpan> {
    let mut out = dates.to_vec();
    for mark in marks {
        let (ms, me) = (mark.start, mark.end);
        out = out
            .into_iter()
            .flat_map(|span| {
                let (s, e) = (span.start, span.end);
                if me <= s || ms >= e {
                    return vec![span];
                }
                let mut left = ms;
                while left > s
                    && let Some(c) = char_before(input, left)
                    && is_space(c)
                {
                    left -= c.len_utf8();
                }
                let mut right = me;
                while right < e
                    && let Some(c) = char_at(input, right)
                    && is_space(c)
                {
                    right += c.len_utf8();
                }
                let mut parts = Vec::new();
                if left > s {
                    parts.push(BSpan::of((s, left)));
                }
                if right < e {
                    parts.push(BSpan::of((right, e)));
                }
                parts
            })
            .collect();
    }
    out
}

/// Little words a date at a title's end leaves behind
fn before_date() -> &'static jsre::Re {
    re!(
        r"(?:^|\s+)(?:on|by|at|for|until|till|before|due|from|am|um|bis|ab|zum|zur|für|vor|spätestens)$",
        "iu"
    )
}

/// `withoutDates`: `m.text` without the date and repeat words that stand at its start or end
fn without_dates(m: &Mapped, spans: &[BSpan]) -> String {
    let in_span = |i: usize| {
        let a = m.at(i);
        spans.iter().position(|s| a >= s.start && a < s.end)
    };
    let text = &m.text;
    let mut start = 0;
    let mut end = text.len();
    // Each side: skip spaces, then a whole span if one starts there; until a word that isn't one.
    loop {
        while start < end
            && let Some(c) = char_at(text, start)
            && is_space(c)
        {
            start += c.len_utf8();
        }
        let k = if start < end { in_span(start) } else { None };
        let Some(k) = k else { break };
        while start < end && in_span(start) == Some(k) {
            start = jsre::next_char(text, start);
        }
    }
    let mut peeled_end = false;
    loop {
        while end > start
            && let Some(c) = char_before(text, end)
            && is_space(c)
        {
            end -= c.len_utf8();
        }
        let k = if end > start { in_span(end - 1) } else { None };
        let Some(k) = k else { break };
        while end > start && in_span(end - 1) == Some(k) {
            end -= char_before(text, end).map_or(1, char::len_utf8);
        }
        peeled_end = true;
        // A little word between two of them goes with them ("jedes Jahr ab 24.12.")
        let rest = text::trim_end(slice(text, start, end));
        if let Some(little) = before_date().exec(rest)
            && little.start() > 0
            && in_span(start + little.start() - 1).is_some()
        {
            end = start + little.start();
        }
    }
    let mut kept = one_line(slice(text, start, end));
    if peeled_end {
        kept = before_date().replace_first(&kept, "");
    }
    // "On Friday call mom" is "Call mom": a title typed with a capital keeps it. Only a letter
    // that has one plain capital changes: "ß" or "ᾨ" would become two letters.
    if start > 0
        && let Some(first) = trim_start(text).chars().next()
        && first.len_utf16() == 1
        && first.to_lowercase().ne(std::iter::once(first))
        && let Some(c) = kept.chars().next()
        && c.len_utf16() == 1
        && c.to_uppercase().count() == 1
        && c.to_uppercase()
            .flat_map(char::to_lowercase)
            .eq(std::iter::once(c))
    {
        kept = format!(
            "{}{}",
            c.to_uppercase(),
            kept.get(c.len_utf8()..).unwrap_or("")
        );
    }
    kept
}

/// `parseDates`
fn parse_dates(m: &Mapped, at: &At, locale: &Reading, off: &[(usize, usize)]) -> Dates {
    let input = masked(m, off);
    let plain = Dates {
        title: one_line(&m.text),
        ..Dates::default()
    };
    if !has_text(&input) {
        return plain;
    }
    let rep = rules::parse_repeat(&input);
    let rest = match &rep {
        Some(r) => cut(m, r.start, r.end, " "),
        None => m.clone(),
    };
    let rest_masked = masked(&rest, off);
    let found = words::parse_date(&rest_masked, at, locale, false);
    // A repeat phrase read only in part stays text, with the date in it.
    if let Some((a, b)) =
        rules::half_read(&rest_masked, rep.as_ref().map(|r| r.start), found.as_ref())
    {
        let mut more = off.to_vec();
        more.push(typed(&rest, a, b));
        return parse_dates(m, at, locale, &more);
    }
    let dated = found.map(|mut f| {
        f.title = one_line(&format!(
            "{}{}",
            upto(&rest.text, f.start),
            from(&rest.text, f.end)
        ));
        f
    });
    let date_span: Vec<BSpan> = dated
        .as_ref()
        .map(|d| BSpan::of(typed(&rest, d.start, d.end)))
        .into_iter()
        .collect();
    let stay = if dated.as_ref().is_some_and(|d| d.stays) {
        date_span.clone()
    } else {
        Vec::new()
    };
    let Some(rep) = rep else {
        let Some(d) = dated else { return plain };
        return Dates {
            title: d.title,
            when: d.when,
            matched: d.matched,
            repeat: None,
            evening: d.evening,
            spans: date_span,
            stay,
        };
    };
    let title = one_line(dated.as_ref().map_or(&rest.text, |d| &d.title));
    if title.is_empty() {
        return plain;
    }
    let today = at.today();
    let own = rep.rule.first.and_then(|f| f.first(&today, at));
    if rep.rule.first.is_some() && own.is_none() {
        let mut more = off.to_vec();
        more.push(typed(m, rep.start, rep.end));
        return parse_dates(m, at, locale, &more);
    }
    let mut repeat = rep.rule.repeat.clone();
    if let Some(day) = own.as_ref().and_then(|o| o.day) {
        repeat.day = Some(day);
    }
    let snap = match &dated {
        None => true,
        Some(d) => {
            !d.day
                && (repeat.days.as_ref().is_some_and(|v| !v.is_empty())
                    || repeat.last.is_some()
                    || own.is_some()
                    || rep.rule.time.is_some())
        }
    };
    let time = (if snap {
        dated.as_ref().and_then(|d| d.morning.clone())
    } else {
        None
    })
    .or_else(|| {
        dated
            .as_ref()
            .and_then(|d| d.when.as_ref())
            .and_then(|w| w.time.clone())
    })
    .or_else(|| rep.rule.time.map(str::to_owned));
    let when = match (&own, snap, &dated) {
        (Some(o), _, _) => Due {
            date: o.date.clone(),
            time,
        },
        (None, true, _) | (None, false, None) => Due {
            date: rules::first_day(&repeat, &today, at, time.as_deref()),
            time,
        },
        (None, false, Some(d)) => {
            let w = d.when.clone().unwrap_or(Due {
                date: today.clone(),
                time: None,
            });
            Due {
                time: w.time.or(time),
                date: w.date,
            }
        }
    };
    let mut spans = vec![BSpan::of(typed(m, rep.start, rep.end))];
    spans.extend(date_span);
    spans.sort_by_key(|s| s.start);
    Dates {
        title,
        when: Some(when),
        matched: dated.as_ref().and_then(|d| d.matched.clone()),
        repeat: Some(repeat),
        evening: dated.as_ref().is_some_and(|d| d.evening),
        spans,
        stay,
    }
}

#[cfg(test)]
mod tests;
