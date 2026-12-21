//! The parts of chrono-node 2.10.3 (`chrono-node/src`, MIT) that `quickadd.ts` uses: its English
//! casual and British readers (`en.casual`, `en.GB`) and its German casual one (`de.casual`),
//! ported parser by parser and refiner by refiner, with chrono's quirks (`results.ts`,
//! `chrono.ts`, `common/`, `calculation/`). Fixtures: `fixtures/chrono.fixture.json` (what
//! chrono-node finds in seeded phrases, in two zones), and `quickadd*.test.ts` through the WASM
//! shim once quick add is bound.
//!
//! Numbers are JS numbers (`f64`): a component may be NaN where JS's would be.
#![expect(
    clippy::float_cmp,
    reason = "JS numbers: integral values compared exactly, as JS does"
)]

mod common;
mod de;
mod en;
mod timezones;

use super::jsdate::{JsDate, Zone};
use super::jsre::Re;
use super::text::u16_len;

/// A date or time component (`types.ts` `Component`)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum C {
    /// year
    Year,
    /// month, 1–12
    Month,
    /// day of the month
    Day,
    /// weekday, 0 = Sunday
    Weekday,
    /// hour
    Hour,
    /// minute
    Minute,
    /// second
    Second,
    /// millisecond
    Millisecond,
    /// 0 = AM, 1 = PM
    Meridiem,
    /// minutes east of UTC
    TimezoneOffset,
}

const ALL: [C; 10] = [
    C::Year,
    C::Month,
    C::Day,
    C::Weekday,
    C::Hour,
    C::Minute,
    C::Second,
    C::Millisecond,
    C::Meridiem,
    C::TimezoneOffset,
];

const AM: f64 = 0.0;
const PM: f64 = 1.0;

/// `ReferenceWithTimezone`, made from a `Date` (no zone of its own: the host's)
#[derive(Clone, Debug)]
pub struct Reference {
    instant: JsDate,
    zone: Zone,
}

impl Reference {
    /// `ReferenceWithTimezone.fromDate`
    #[must_use]
    pub fn new(instant: JsDate, zone: Zone) -> Self {
        Self { instant, zone }
    }
    /// `getTimezoneOffset()`
    fn timezone_offset(&self) -> f64 {
        -self.instant.timezone_offset(&self.zone)
    }
}

/// `ParsingComponents`: what's known and what's implied
#[derive(Clone, Debug)]
pub struct Components {
    known: [Option<f64>; 10],
    implied: [Option<f64>; 10],
    tags: Vec<&'static str>,
    reference: Reference,
}

#[expect(
    clippy::indexing_slicing,
    reason = "`C` has 10 variants, `known` and `implied` 10 slots"
)]
impl Components {
    /// `new ParsingComponents(reference, known)`
    fn new(reference: &Reference, known: &[(C, f64)]) -> Self {
        let mut c = Self {
            known: [None; 10],
            implied: [None; 10],
            tags: Vec::new(),
            reference: reference.clone(),
        };
        for &(k, v) in known {
            c.known[k as usize] = Some(v);
        }
        let z = &reference.zone;
        let date = reference.instant;
        c.imply(C::Day, date.date(z));
        c.imply(C::Month, date.month(z) + 1.0);
        c.imply(C::Year, date.year(z));
        c.imply(C::Hour, 12.0);
        c.imply(C::Minute, 0.0);
        c.imply(C::Second, 0.0);
        c.imply(C::Millisecond, 0.0);
        c
    }

    fn zone(&self) -> &Zone {
        &self.reference.zone
    }

    /// `get`: the known value, else the implied one
    #[must_use]
    pub fn get(&self, c: C) -> Option<f64> {
        self.known[c as usize].or(self.implied[c as usize])
    }

    /// `get` where JS does arithmetic with it (null is 0)
    fn n(&self, c: C) -> f64 {
        self.get(c).unwrap_or(0.0)
    }

    /// `isCertain`
    #[must_use]
    pub fn is_certain(&self, c: C) -> bool {
        self.known[c as usize].is_some()
    }

    fn imply(&mut self, c: C, v: f64) -> &mut Self {
        if self.known[c as usize].is_none() {
            self.implied[c as usize] = Some(v);
        }
        self
    }

    fn assign(&mut self, c: C, v: f64) -> &mut Self {
        self.known[c as usize] = Some(v);
        self.implied[c as usize] = None;
        self
    }

    fn delete(&mut self, cs: &[C]) {
        for &c in cs {
            self.known[c as usize] = None;
            self.implied[c as usize] = None;
        }
    }

    fn add_tag(&mut self, tag: &'static str) -> &mut Self {
        if !self.tags.contains(&tag) {
            self.tags.push(tag);
        }
        self
    }

    fn add_tags(&mut self, tags: &[&'static str]) {
        for t in tags {
            self.add_tag(t);
        }
    }

    fn has_tag(&self, tag: &str) -> bool {
        self.tags.contains(&tag)
    }

    fn certain(&self) -> Vec<C> {
        ALL.into_iter().filter(|&c| self.is_certain(c)).collect()
    }

    fn is_only_date(&self) -> bool {
        !self.is_certain(C::Hour) && !self.is_certain(C::Minute) && !self.is_certain(C::Second)
    }

    fn is_only_time(&self) -> bool {
        !self.is_certain(C::Weekday)
            && !self.is_certain(C::Day)
            && !self.is_certain(C::Month)
            && !self.is_certain(C::Year)
    }

    fn is_only_weekday(&self) -> bool {
        self.is_certain(C::Weekday) && !self.is_certain(C::Day) && !self.is_certain(C::Month)
    }

    fn is_date_with_unknown_year(&self) -> bool {
        self.is_certain(C::Month) && !self.is_certain(C::Year)
    }

    /// `isValidDate`: checked in UTC
    fn is_valid_date(&self) -> bool {
        let year = self.get(C::Year);
        let mut date = JsDate::from_time(JsDate::utc(
            self.n(C::Year),
            self.n(C::Month) - 1.0,
            self.n(C::Day),
            self.n(C::Hour),
            self.n(C::Minute),
            self.n(C::Second),
            self.n(C::Millisecond),
        ));
        date.set_utc_year(self.n(C::Year));
        let [y, m, d, h, mi, ..] = date.utc_fields();
        if Some(y) != year || !year.is_some_and(|v| v == y) {
            return false;
        }
        if self.get(C::Month).is_none_or(|v| m != v - 1.0) {
            return false;
        }
        if self.get(C::Day).is_none_or(|v| d != v) {
            return false;
        }
        if self.get(C::Hour).is_some_and(|v| h != v) {
            return false;
        }
        if self.get(C::Minute).is_some_and(|v| mi != v) {
            return false;
        }
        true
    }

    /// `date()`
    #[must_use]
    pub fn date(&self) -> JsDate {
        let Some(offset) = self.get(C::TimezoneOffset) else {
            return self.date_without_offset();
        };
        let mut date = JsDate::from_time(JsDate::utc(
            self.n(C::Year),
            self.n(C::Month) - 1.0,
            self.n(C::Day),
            self.n(C::Hour),
            self.n(C::Minute),
            self.n(C::Second),
            self.n(C::Millisecond),
        ));
        date.set_utc_year(self.n(C::Year));
        JsDate::from_time(date.time() - offset * 60_000.0)
    }

    fn date_without_offset(&self) -> JsDate {
        let z = self.zone();
        let mut date = JsDate::local(
            z,
            self.n(C::Year),
            self.n(C::Month) - 1.0,
            self.n(C::Day),
            self.n(C::Hour),
            self.n(C::Minute),
            self.n(C::Second),
            self.n(C::Millisecond),
        );
        date.set_year(z, self.n(C::Year));
        date
    }

    /// `addDurationAsImplied`
    fn add_duration_as_implied(&mut self, mut duration: Duration) -> &mut Self {
        let z = self.zone().clone();
        let date = add_duration(self.date_without_offset(), &mut duration, &z);
        if duration.day.is_some()
            || duration.week.is_some()
            || duration.month.is_some()
            || duration.year.is_some()
        {
            self.delete(&[C::Day, C::Weekday, C::Month, C::Year]);
            self.imply(C::Day, date.date(&z));
            self.imply(C::Weekday, date.day(&z));
            self.imply(C::Month, date.month(&z) + 1.0);
            self.imply(C::Year, date.year(&z));
        }
        if duration.second.is_some() || duration.minute.is_some() || duration.hour.is_some() {
            self.delete(&[C::Second, C::Minute, C::Hour]);
            self.imply(C::Second, date.seconds(&z));
            self.imply(C::Minute, date.minutes(&z));
            self.imply(C::Hour, date.hours(&z));
        }
        self
    }

    /// `createRelativeFromReference`
    fn relative(reference: &Reference, mut duration: Duration) -> Self {
        let z = &reference.zone;
        let date = add_duration(reference.instant, &mut duration, z);
        let mut c = Self::new(reference, &[]);
        c.add_tag("result/relativeDate");
        if duration.hour.is_some()
            || duration.minute.is_some()
            || duration.second.is_some()
            || duration.millisecond.is_some()
        {
            c.add_tag("result/relativeDateAndTime");
            assign_similar_time(&mut c, date);
            assign_similar_date(&mut c, date);
            c.assign(C::TimezoneOffset, reference.timezone_offset());
        } else {
            imply_similar_time(&mut c, date);
            c.imply(C::TimezoneOffset, reference.timezone_offset());
            if duration.day.is_some() {
                c.assign(C::Day, date.date(z));
                c.assign(C::Month, date.month(z) + 1.0);
                c.assign(C::Year, date.year(z));
                c.assign(C::Weekday, date.day(z));
            } else if duration.week.is_some() {
                c.assign(C::Day, date.date(z));
                c.assign(C::Month, date.month(z) + 1.0);
                c.assign(C::Year, date.year(z));
                c.imply(C::Weekday, date.day(z));
            } else {
                c.imply(C::Day, date.date(z));
                if duration.month.is_some() {
                    c.assign(C::Month, date.month(z) + 1.0);
                    c.assign(C::Year, date.year(z));
                } else {
                    c.imply(C::Month, date.month(z) + 1.0);
                    if duration.year.is_some() {
                        c.assign(C::Year, date.year(z));
                    } else {
                        c.imply(C::Year, date.year(z));
                    }
                }
            }
        }
        c
    }
}

/// `utils/dates.ts`
fn assign_similar_date(c: &mut Components, d: JsDate) {
    let z = c.zone().clone();
    c.assign(C::Day, d.date(&z));
    c.assign(C::Month, d.month(&z) + 1.0);
    c.assign(C::Year, d.year(&z));
}

fn assign_similar_time(c: &mut Components, d: JsDate) {
    let z = c.zone().clone();
    let h = d.hours(&z);
    c.assign(C::Hour, h);
    c.assign(C::Minute, d.minutes(&z));
    c.assign(C::Second, d.seconds(&z));
    c.assign(C::Millisecond, d.millis(&z));
    c.assign(C::Meridiem, if h < 12.0 { AM } else { PM });
}

fn imply_similar_date(c: &mut Components, d: JsDate) {
    let z = c.zone().clone();
    c.imply(C::Day, d.date(&z));
    c.imply(C::Month, d.month(&z) + 1.0);
    c.imply(C::Year, d.year(&z));
}

fn imply_similar_time(c: &mut Components, d: JsDate) {
    let z = c.zone().clone();
    let h = d.hours(&z);
    c.imply(C::Hour, h);
    c.imply(C::Minute, d.minutes(&z));
    c.imply(C::Second, d.seconds(&z));
    c.imply(C::Millisecond, d.millis(&z));
    c.imply(C::Meridiem, if h < 12.0 { AM } else { PM });
}

/// `calculation/duration.ts` `Duration`: the units given
#[derive(Clone, Copy, Debug, Default)]
pub struct Duration {
    year: Option<f64>,
    quarter: Option<f64>,
    month: Option<f64>,
    week: Option<f64>,
    day: Option<f64>,
    hour: Option<f64>,
    minute: Option<f64>,
    second: Option<f64>,
    millisecond: Option<f64>,
}

/// A time unit's name (`Timeunit`)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Unit {
    Second,
    Minute,
    Hour,
    Day,
    Week,
    Month,
    Quarter,
    Year,
}

impl Duration {
    fn of(unit: Unit, n: f64) -> Self {
        let mut d = Self::default();
        d.set(unit, n);
        d
    }

    fn set(&mut self, unit: Unit, n: f64) {
        let slot = match unit {
            Unit::Second => &mut self.second,
            Unit::Minute => &mut self.minute,
            Unit::Hour => &mut self.hour,
            Unit::Day => &mut self.day,
            Unit::Week => &mut self.week,
            Unit::Month => &mut self.month,
            Unit::Quarter => &mut self.quarter,
            Unit::Year => &mut self.year,
        };
        *slot = Some(n);
    }

    /// `reverseDuration`
    fn reversed(self) -> Self {
        let r = |v: Option<f64>| v.map(|v| -v);
        Self {
            year: r(self.year),
            quarter: r(self.quarter),
            month: r(self.month),
            week: r(self.week),
            day: r(self.day),
            hour: r(self.hour),
            minute: r(self.minute),
            second: r(self.second),
            millisecond: r(self.millisecond),
        }
    }
}

/// `Math.round`
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `addDuration`: also writes the fractions it carries over into `duration`, as TS does.
fn add_duration(reference: JsDate, duration: &mut Duration, z: &Zone) -> JsDate {
    let mut date = reference;
    if let Some(year) = duration.year {
        let floor = year.floor();
        date.set_year(z, date.year(z) + floor);
        let rest = year - floor;
        if rest > 0.0 {
            duration.month = Some(duration.month.unwrap_or(0.0) + rest * 12.0);
        }
    }
    if let Some(q) = duration.quarter {
        let floor = q.floor();
        date.set_month(z, date.month(z) + floor * 3.0);
        let rest = q - floor;
        if rest > 0.0 {
            duration.month = Some(duration.month.unwrap_or(0.0) + rest * 3.0);
        }
    }
    if let Some(month) = duration.month {
        let floor = month.floor();
        date.set_month(z, date.month(z) + floor);
        let rest = month - floor;
        if rest > 0.0 {
            duration.week = Some(duration.week.unwrap_or(0.0) + rest * 4.0);
        }
    }
    if let Some(week) = duration.week {
        let floor = week.floor();
        date.set_date(z, date.date(z) + floor * 7.0);
        let rest = week - floor;
        if rest > 0.0 {
            duration.day = Some(duration.day.unwrap_or(0.0) + js_round(rest * 7.0));
        }
    }
    if let Some(day) = duration.day {
        let floor = day.floor();
        date.set_date(z, date.date(z) + floor);
        let rest = day - floor;
        if rest > 0.0 {
            duration.hour = Some(duration.hour.unwrap_or(0.0) + js_round(rest * 24.0));
        }
    }
    if let Some(hour) = duration.hour {
        let floor = hour.floor();
        date.set_hours(z, date.hours(z) + floor);
        let rest = hour - floor;
        if rest > 0.0 {
            duration.minute = Some(duration.minute.unwrap_or(0.0) + js_round(rest * 60.0));
        }
    }
    if let Some(minute) = duration.minute {
        let floor = minute.floor();
        date.set_minutes(z, date.minutes(z) + floor);
        let rest = minute - floor;
        if rest > 0.0 {
            duration.second = Some(duration.second.unwrap_or(0.0) + js_round(rest * 60.0));
        }
    }
    if let Some(second) = duration.second {
        let floor = second.floor();
        date.set_seconds(z, date.seconds(z) + floor);
        let rest = second - floor;
        if rest > 0.0 {
            duration.millisecond =
                Some(duration.millisecond.unwrap_or(0.0) + js_round(rest * 1000.0));
        }
    }
    if let Some(ms) = duration.millisecond {
        date.set_millis(z, date.millis(z) + ms.floor());
    }
    date
}

/// `ParsingResult`: a find, `index` and `text` in bytes of the text parsed
#[derive(Clone, Debug)]
pub struct Found {
    /// Where it starts
    pub index: usize,
    /// Its words
    pub text: String,
    /// What it says
    pub start: Components,
    end: Option<Components>,
}

impl Found {
    fn add_tag(&mut self, tag: &'static str) {
        self.start.add_tag(tag);
        if let Some(e) = &mut self.end {
            e.add_tag(tag);
        }
    }
    fn end_index(&self) -> usize {
        self.index + self.text.len()
    }
}

/// `ParsingContext`
struct Context<'a> {
    text: &'a str,
    reference: Reference,
    forward_date: bool,
}

impl Context<'_> {
    fn components(&self, known: &[(C, f64)]) -> Components {
        Components::new(&self.reference, known)
    }
    fn result(&self, index: usize, text: &str) -> Found {
        Found {
            index,
            text: text.to_owned(),
            start: self.components(&[]),
            end: None,
        }
    }
    fn z(&self) -> &Zone {
        &self.reference.zone
    }
    fn ref_date(&self) -> JsDate {
        self.reference.instant
    }
}

/// A regex match a parser extracts from: `index` in the text parsed, the groups as strings
/// (`RegExpMatchArray`; parsers move `index` on to skip ahead)
struct PMatch {
    index: usize,
    groups: Vec<Option<String>>,
}

impl PMatch {
    fn g(&self, i: usize) -> Option<&str> {
        self.groups.get(i).and_then(|g| g.as_deref())
    }
    fn s(&self, i: usize) -> &str {
        self.g(i).unwrap_or("")
    }
    fn whole(&self) -> &str {
        self.s(0)
    }
}

/// What a parser's `extract` gives
#[expect(
    clippy::large_enum_variant,
    reason = "one per match, moved straight into a result"
)]
enum Extracted {
    Components(Components),
    Result(Found),
}

/// A parser: its pattern, how it reads a match
trait Parser: Sync {
    fn pattern(&self, ctx: &Context<'_>) -> &'static Re;
    fn extract(&self, ctx: &Context<'_>, m: &mut PMatch) -> Option<Extracted>;
}

/// `AbstractParserWithWordBoundaryChecking`'s `extract`: the left boundary `(\W|^)` taken off
fn strip_boundary(m: &mut PMatch) {
    let header_len = m.s(1).len();
    m.index += header_len;
    let whole = m.whole().get(header_len..).unwrap_or("").to_owned();
    if let Some(g) = m.groups.get_mut(0) {
        *g = Some(whole);
    }
    for i in 2..m.groups.len() {
        let v = m.groups.get(i).cloned().flatten();
        if let Some(g) = m.groups.get_mut(i - 1) {
            *g = v;
        }
    }
}

/// `Chrono.executeParser`: after each match, the search goes on in the text after it (or after
/// the match's first character, when the parser took nothing), as a new string: `^` and
/// lookbehinds see only that.
fn execute(ctx: &Context<'_>, parser: &dyn Parser) -> Vec<Found> {
    let mut results = Vec::new();
    let re = parser.pattern(ctx);
    let text = ctx.text;
    let mut pos = 0;
    loop {
        let rest = text.get(pos..).unwrap_or("");
        let Some(found) = re.exec(rest) else { break };
        let mut m = PMatch {
            index: pos + found.start(),
            groups: (0..found.groups.len())
                .map(|i| found.get(rest, i).map(str::to_owned))
                .collect(),
        };
        let next = match parser.extract(ctx, &mut m) {
            None => super::jsre::next_char(text, m.index).min(text.len()),
            Some(e) => {
                // the match as `extract` left it (the boundary parsers move it past `(\W|^)`)
                let r = match e {
                    Extracted::Result(r) => r,
                    Extracted::Components(c) => Found {
                        index: m.index,
                        text: m.whole().to_owned(),
                        start: c,
                        end: None,
                    },
                };
                let end = r.end_index().min(text.len());
                results.push(r);
                end
            }
        };
        // TS would search the same text again forever
        if next <= pos {
            break;
        }
        pos = next;
    }
    results
}

/// A merging refiner (`MergingRefiner`)
trait Merging {
    fn should_merge(&self, ctx: &Context<'_>, between: &str, cur: &Found, next: &Found) -> bool;
    fn merge(&self, ctx: &Context<'_>, between: &str, cur: Found, next: Found) -> Found;
}

fn merge_with(ctx: &Context<'_>, results: Vec<Found>, how: &dyn Merging) -> Vec<Found> {
    if results.len() < 2 {
        return results;
    }
    let mut merged = Vec::new();
    let mut it = results.into_iter();
    let Some(mut cur) = it.next() else {
        return merged;
    };
    for next in it {
        // `substring(end, next.index)`, which swaps its ends when the two overlap
        let (a, b) = (cur.end_index(), next.index);
        let between = ctx.text.get(a.min(b)..a.max(b)).unwrap_or("").to_owned();
        if how.should_merge(ctx, &between, &cur, &next) {
            cur = how.merge(ctx, &between, cur, next);
        } else {
            merged.push(cur);
            cur = next;
        }
    }
    merged.push(cur);
    merged
}

/// The refiners, in the order a reader runs them
#[derive(Clone, Copy)]
enum Refiner {
    Overlap,
    TimezoneOffset,
    TimezoneAbbr,
    MergeWeekday,
    ForwardDate,
    Unlikely,
    EnEndOfPeriod,
    EnMergeRelativeAfterDate,
    EnMergeRelativeFollowByDate,
    EnMergeDateTime,
    EnExtractYearSuffix,
    EnMergeDateRange,
    EnUnlikely,
    DeMergeDateRange,
    DeMergeDateTime,
}

fn refine(ctx: &Context<'_>, refiner: Refiner, results: Vec<Found>) -> Vec<Found> {
    match refiner {
        Refiner::Overlap => common::overlap_removal(results),
        Refiner::TimezoneOffset => common::extract_timezone_offset(ctx, results),
        Refiner::TimezoneAbbr => common::extract_timezone_abbr(ctx, results),
        Refiner::MergeWeekday => merge_with(ctx, results, &common::MergeWeekday),
        Refiner::ForwardDate => common::forward_date(ctx, results),
        Refiner::Unlikely => results.into_iter().filter(common::likely).collect(),
        Refiner::EnEndOfPeriod => en::end_of_period(ctx, results),
        Refiner::EnMergeRelativeAfterDate => merge_with(ctx, results, &en::MergeRelativeAfterDate),
        Refiner::EnMergeRelativeFollowByDate => {
            merge_with(ctx, results, &en::MergeRelativeFollowByDate)
        }
        Refiner::EnMergeDateTime => merge_with(
            ctx,
            results,
            &common::MergeDateTime(re!("^\\s*(T|at|after|before|on|of|,|-|\\.|∙|:)?\\s*$")),
        ),
        Refiner::EnExtractYearSuffix => en::extract_year_suffix(ctx, results),
        Refiner::EnMergeDateRange => merge_with(
            ctx,
            results,
            &common::MergeDateRange(re!("^\\s*(to|-|–|until|through|till)\\s*$", "i")),
        ),
        Refiner::EnUnlikely => results.into_iter().filter(|r| en::likely(ctx, r)).collect(),
        Refiner::DeMergeDateRange => merge_with(
            ctx,
            results,
            &common::MergeDateRange(re!("^\\s*(bis(?:\\s*(?:am|zum))?|-)\\s*$", "i")),
        ),
        Refiner::DeMergeDateTime => merge_with(
            ctx,
            results,
            &common::MergeDateTime(re!("^\\s*(T|um|am|,|-)?\\s*$")),
        ),
    }
}

use super::jsre::re;

/// One of chrono's readers
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reader {
    /// `en.casual`: month first
    EnCasual,
    /// `en.GB`: day first
    EnGb,
    /// `de.casual`
    DeCasual,
}

/// `chrono.parse(text, now, { forwardDate: true })` with one of the readers
#[must_use]
pub fn parse(reader: Reader, text: &str, now: JsDate, zone: &Zone) -> Vec<Found> {
    let ctx = Context {
        text,
        reference: Reference::new(now, zone.clone()),
        forward_date: true,
    };
    let (parsers, refiners): (Vec<&dyn Parser>, &[Refiner]) = match reader {
        Reader::EnCasual => (en::parsers(false), en::REFINERS),
        Reader::EnGb => (en::parsers(true), en::REFINERS),
        Reader::DeCasual => (de::parsers(), de::REFINERS),
    };
    let mut results = Vec::new();
    for p in parsers {
        results.extend(execute(&ctx, p));
    }
    results.sort_by_key(|r| r.index);
    for &r in refiners {
        results = refine(&ctx, r, results);
    }
    results
}

/// The UTF-16 length of a find's words (what TS compares)
#[must_use]
pub fn text_len(r: &Found) -> usize {
    u16_len(&r.text)
}

/// Against chrono-node: `fixtures/chrono.fixture.json`, written by
/// `packages/kernel/test/rust-chrono-fixtures.test.ts`.
#[cfg(test)]
mod fixtures {
    use super::*;
    use crate::quickadd::jsdate::tzdb;
    use serde_json::{Value, json};

    const KEYS: [(C, &str); 10] = [
        (C::Year, "year"),
        (C::Month, "month"),
        (C::Day, "day"),
        (C::Weekday, "weekday"),
        (C::Hour, "hour"),
        (C::Minute, "minute"),
        (C::Second, "second"),
        (C::Millisecond, "millisecond"),
        (C::Meridiem, "meridiem"),
        (C::TimezoneOffset, "timezoneOffset"),
    ];

    /// A number as `JSON.stringify` writes it: integers without a fraction, NaN as null
    #[expect(clippy::cast_possible_truncation, reason = "integral and within ±2^53")]
    fn num(v: f64) -> Value {
        if v.is_nan() {
            Value::Null
        } else if v.fract() == 0.0 && v.abs() < 9e15 {
            Value::from(v as i64)
        } else {
            Value::from(v)
        }
    }

    fn components(c: &Components) -> Value {
        let mut known = serde_json::Map::new();
        for (k, name) in KEYS {
            if c.is_certain(k)
                && let Some(v) = c.get(k)
            {
                known.insert(name.into(), num(v));
            }
        }
        json!({ "date": num(c.date().time()), "known": known })
    }

    fn found(text: &str, r: &Found) -> Value {
        json!({
            "index": u16_len(text.get(..r.index).unwrap_or("")),
            "text": r.text,
            "start": components(&r.start),
            "end": r.end.as_ref().map(components),
        })
    }

    #[test]
    fn finds_what_chrono_node_finds() {
        let fixture: Value =
            serde_json::from_str(include_str!("../../../fixtures/chrono.fixture.json")).unwrap();
        let mut checked = 0;
        for case in fixture["cases"].as_array().unwrap() {
            let zone = tzdb::named(case["zone"].as_str().unwrap());
            let now = case["now"]
                .as_str()
                .unwrap()
                .parse::<jiff::Timestamp>()
                .unwrap();
            #[expect(clippy::cast_precision_loss, reason = "ms of a date in 2027")]
            let now = JsDate::from_time(now.as_millisecond() as f64);
            for phrase in case["phrases"].as_array().unwrap() {
                let text = phrase["text"].as_str().unwrap();
                for (name, reader) in [
                    ("en", Reader::EnCasual),
                    ("gb", Reader::EnGb),
                    ("de", Reader::DeCasual),
                ] {
                    let ours: Vec<Value> = parse(reader, text, now, &zone)
                        .iter()
                        .map(|r| found(text, r))
                        .collect();
                    assert_eq!(
                        Value::from(ours),
                        phrase[name],
                        "{name} in {text:?} at {}",
                        case["zone"]
                    );
                    checked += 1;
                }
            }
        }
        assert!(checked > 2000, "{checked}");
    }
}
