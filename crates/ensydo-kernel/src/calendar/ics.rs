//! The iCalendar reader `calendar.ts` relies on: ical.js 2.2's `ICAL.parse` (its line unfolding,
//! parameters, BEGIN/END stack and errors), and its value types as far as `calendar.ts` reads them
//! (text, date, date-time, duration, period, recur, float, utc-offset), in ical.js's strict mode.
//! Values are decorated when read (`getFirstValue`), so a broken one fails only what reads it, as
//! in ical.js. Fixtures: `fixtures/calendar.fixture.json`.
//!
//! Public for the core's import of task files (VTODOs: `vtodo.ts` `parseVtodo` reads them through
//! ical.js too): [`parse`] and what it gives, read only.

use std::collections::BTreeMap;

pub use super::recur::Recur;

/// `ICAL.parse.ParserError` (and anything else ical.js throws while parsing)
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseError;

/// A component: its name in lower case, its properties and subcomponents, in file order
#[derive(Debug, Clone, Default)]
pub struct Component {
    pub(super) name: String,
    pub(super) props: Vec<Property>,
    pub(super) comps: Vec<Component>,
}

/// A property as ical.js holds it after `ICAL.parse`
#[derive(Debug, Clone)]
pub struct Property {
    pub(super) name: String,
    /// Parameters by lower-case name, in first-seen order; a repeated one keeps the last value
    pub(super) params: Vec<(String, String)>,
    /// The value type (`date-time`, `text`, `unknown`, …), lower case
    pub(super) kind: String,
    /// The values (several for EXDATE/RDATE lists, GEO's parts), as `fromICAL` leaves them
    pub(super) values: Vec<Raw>,
}

/// One value as `fromICAL` leaves it, before `decorate`
#[derive(Debug, Clone)]
pub(super) enum Raw {
    Str(String),
    Float(f64),
    Recur(Box<Recur>),
}

/// `ICAL.Time` as `calendar.ts` reads it: the fields as written (ical.js doesn't normalize a
/// parsed time), and whether it's in UTC (a `Z`)
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Time {
    /// The year
    pub year: i64,
    /// The month, 1–12
    pub month: i64,
    /// The day of the month
    pub day: i64,
    /// The hour (0 for a date)
    pub hour: i64,
    /// The minute
    pub minute: i64,
    /// The second
    pub second: i64,
    /// A DATE value (no time)
    pub is_date: bool,
    /// In UTC (`Z`); otherwise floating or in its property's TZID
    pub utc: bool,
}

/// A decorated value
#[derive(Debug, Clone)]
pub enum Value {
    /// A date or date-time
    Time(Time),
    /// `ICAL.Duration#toSeconds()`
    Duration(i64),
    /// An RDATE period: its start
    Period(Time),
    /// A UTC offset in seconds (`tzoffsetto`), hours and minutes only
    Offset(i64),
    /// An RRULE
    Recur(Box<Recur>),
    /// A float
    Float(f64),
    /// Text (unescaped), uri, cal-address and unknown types: the string
    Str(String),
}

impl Property {
    /// `getParameter(name)`: a string, trimmed by the callers that need it
    pub fn param(&self, name: &str) -> Option<&str> {
        self.params
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    }

    /// `getFirstValue()`, decorated; `Err` where ical.js throws while decorating
    pub fn first(&self) -> Result<Option<Value>, ParseError> {
        match self.values.first() {
            None => Ok(None),
            Some(raw) => decorate(&self.kind, raw).map(Some),
        }
    }

    /// `getValues()`, decorated
    pub fn all(&self) -> Result<Vec<Value>, ParseError> {
        self.values
            .iter()
            .map(|raw| decorate(&self.kind, raw))
            .collect()
    }

    /// The first value as text: `String(getFirstValue())` for the string types, None for others
    pub fn first_str(&self) -> Option<&str> {
        match self.values.first()? {
            Raw::Str(s) => Some(s.as_str()),
            Raw::Float(_) | Raw::Recur(_) => None,
        }
    }

    /// Whether the design set split the value into several (GEO's parts)
    pub fn is_multi(&self) -> bool {
        self.values.len() > 1
    }
}

impl Component {
    /// Its name, in lower case (`vcalendar`, `vtodo`, …)
    pub fn name(&self) -> &str {
        &self.name
    }

    /// `getFirstProperty(name)`
    pub fn prop(&self, name: &str) -> Option<&Property> {
        self.props.iter().find(|p| p.name == name)
    }

    /// `getAllProperties(name)`
    pub fn props_named<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Property> + 'a {
        self.props.iter().filter(move |p| p.name == name)
    }

    /// `getAllSubcomponents(name)`
    pub fn comps_named<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Component> + 'a {
        self.comps.iter().filter(move |c| c.name == name)
    }

    /// `hasProperty(name)`
    pub fn has(&self, name: &str) -> bool {
        self.prop(name).is_some()
    }

    /// `calendar.ts` `textProp`: the first value as a string, None when missing or empty
    pub fn text(&self, name: &str) -> Option<String> {
        let p = self.prop(name)?;
        let s = match p.first().ok()?? {
            Value::Str(s) => s,
            // A text property given another VALUE type: its string as written
            _ => p.first_str()?.to_owned(),
        };
        (!s.is_empty()).then_some(s)
    }

    /// `String(getFirstPropertyValue(name) ?? '')`
    pub fn string(&self, name: &str) -> String {
        self.text(name).unwrap_or_default()
    }
}

// ---- Lines ----

/// `ICAL.parse` of a whole file whose line ends are `\n`: the top-level components (`root`)
///
/// # Errors
/// Where ical.js throws: a line without a name or colon, BEGIN and END that don't match, a value
/// it can't read while parsing (an RRULE).
pub fn parse(input: &str) -> Result<Vec<Component>, ParseError> {
    let mut state = State {
        nodes: vec![Component::default()],
        parents: vec![0],
        depths: vec![0],
        stack: vec![Some(0)],
        current: Some(0),
    };
    for line in lines(input) {
        state.line(&line)?;
    }
    if state.stack.len() > 1 {
        return Err(ParseError);
    }
    Ok(state.into_root())
}

/// `parse._eachLine`: unfolded lines (the input's line ends are already `\n`)
fn lines(buffer: &str) -> Vec<String> {
    let mut out = Vec::new();
    let Some(mut last) = buffer.find(|c| c != ' ' && c != '\t') else {
        return out;
    };
    let mut line: Option<String> = None;
    loop {
        let (pos, end) = match buffer.get(last..).and_then(|rest| rest.find('\n')) {
            Some(i) => (last + i + 1, last + i),
            None => (buffer.len(), buffer.len()),
        };
        let piece = buffer.get(last..end).unwrap_or("");
        if piece.starts_with([' ', '\t']) {
            let cont = piece.get(1..).unwrap_or("");
            line.get_or_insert_with(String::new).push_str(cont);
        } else {
            if let Some(l) = line.take().filter(|l| !l.is_empty()) {
                out.push(l);
            }
            line = Some(piece.to_owned());
        }
        last = pos;
        if pos == buffer.len() {
            break;
        }
    }
    let rest = line.unwrap_or_default();
    let rest = rest.trim_matches(is_js_space);
    if !rest.is_empty() {
        out.push(rest.to_owned());
    }
    out
}

/// What `String.prototype.trim` removes and `\s` matches: JS's WhiteSpace and LineTerminator
pub(super) fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

/// Components nested deeper than this are left out (`State::into_root`)
const MAX_DEPTH: usize = 32;

/// The parser's state: components in an arena (0 is the root list), the BEGIN stack and the
/// component lines go to (`None` once an END popped past the root: ical.js then throws)
struct State {
    nodes: Vec<Component>,
    parents: Vec<usize>,
    /// Each component's depth (the root list's is 0)
    depths: Vec<usize>,
    stack: Vec<Option<usize>>,
    current: Option<usize>,
}

impl State {
    /// `parse._handleContentLine`
    fn line(&mut self, line: &str) -> Result<(), ParseError> {
        let value_pos = line.find(':');
        let mut param_pos = line.find(';');
        if let (Some(p), Some(v)) = (param_pos, value_pos)
            && p > v
        {
            param_pos = None;
        }
        let (name, params, value) = if let Some(pp) = param_pos {
            let name = line.get(..pp).unwrap_or("").to_lowercase();
            let (params, end) = parameters(line.get(pp..).unwrap_or(""))?;
            let from = pp + end;
            let rest = line.get(from..).ok_or(ParseError)?;
            let colon = rest.find(':').ok_or(ParseError)?;
            (name, params, rest.get(colon + 1..).unwrap_or("").to_owned())
        } else if let Some(vp) = value_pos {
            let name = line.get(..vp).unwrap_or("").to_lowercase();
            let value = line.get(vp + 1..).unwrap_or("");
            if name == "begin" {
                return self.begin(value);
            }
            if name == "end" {
                self.current = self.stack.pop().flatten();
                return Ok(());
            }
            (name, Vec::new(), value.to_owned())
        } else {
            return Err(ParseError);
        };
        let property = property(name, params, &value)?;
        match self.current {
            Some(i) if i != 0 => {
                self.nodes
                    .get_mut(i)
                    .ok_or(ParseError)?
                    .props
                    .push(property);
                Ok(())
            }
            // A property outside any component: ical.js pushes onto `root[1]` and throws
            _ => Err(ParseError),
        }
    }

    fn begin(&mut self, value: &str) -> Result<(), ParseError> {
        let current = self.current.ok_or(ParseError)?;
        let id = self.nodes.len();
        self.nodes.push(Component {
            name: value.to_lowercase(),
            ..Component::default()
        });
        // At the top level the component goes into the root list
        let parent = if self.stack.len() == 1 { 0 } else { current };
        if self.stack.is_empty() {
            return Err(ParseError);
        }
        self.parents.push(parent);
        let depth = self.depths.get(parent).copied().unwrap_or(0) + 1;
        self.depths.push(depth);
        self.stack.push(Some(current));
        self.current = Some(id);
        Ok(())
    }

    /// The root list, each component with its subcomponents in place. Components nested deeper
    /// than `MAX_DEPTH` are left out: a tree is dropped recursively, and calendar.ts reads
    /// three levels at most (a file that leaves out its ENDs nests every event)
    fn into_root(self) -> Vec<Component> {
        let State {
            nodes,
            parents,
            depths,
            ..
        } = self;
        let mut slots: Vec<Option<Component>> = nodes.into_iter().map(Some).collect();
        // Children come after their parents: fold them in from the back (so in reverse order),
        // each component's own children complete by the time it's reached
        for id in (1..slots.len()).rev() {
            let parent = parents.get(id).copied().unwrap_or(0);
            let deep = depths.get(id).is_none_or(|&d| d > MAX_DEPTH);
            let Some(mut child) = slots.get_mut(id).and_then(Option::take) else {
                continue;
            };
            child.comps.reverse();
            if !deep && let Some(Some(p)) = slots.get_mut(parent) {
                p.comps.push(child);
            }
        }
        if let Some(Some(root)) = slots.first_mut() {
            root.comps.reverse();
        }
        slots
            .into_iter()
            .next()
            .flatten()
            .map(|root| root.comps)
            .unwrap_or_default()
    }
}

/// `parse._parseParameters` over `line` (starting at its first `;`): the parameters and where
/// the last one ends, relative to `line`
fn parameters(line: &str) -> Result<(Vec<(String, String)>, usize), ParseError> {
    let b = line.as_bytes();
    let find = |c: u8, from: usize| -> Option<usize> {
        b.get(from..)?
            .iter()
            .position(|&x| x == c)
            .map(|i| i + from)
    };
    let mut out: Vec<(String, String)> = Vec::new();
    // Where each name is in `out`
    let mut places: BTreeMap<String, usize> = BTreeMap::new();
    // The next `:`, kept while it's still ahead (None: not looked for yet)
    let mut ahead: Option<Option<usize>> = None;
    let mut colon_from = |from: usize| match ahead {
        Some(at) if at.is_none_or(|at| at >= from) => at,
        _ => *ahead.insert(find(b':', from)),
    };
    let mut last_param = 0;
    let mut pos = 0;
    let mut end: Option<usize> = None;
    while let Some(eq) = find(b'=', pos + 1) {
        pos = eq;
        let name = line.get(last_param + 1..pos).ok_or(ParseError)?;
        if name.is_empty() {
            return Err(ParseError);
        }
        let name = name.to_lowercase();
        let mut stop = false;
        let raw = if b.get(pos + 1) == Some(&b'"') {
            let start = pos + 2;
            let mut close = find(b'"', start).ok_or(ParseError)?;
            // MEMBER and DELEGATED-*: `"a","b"` is one value
            if matches!(name.as_str(), "member" | "delegated-to" | "delegated-from") {
                while b.get(close + 1) == Some(&b',') && b.get(close + 2) == Some(&b'"') {
                    close = find(b'"', close + 3).ok_or(ParseError)?;
                }
            }
            let value = line.get(start..close).ok_or(ParseError)?;
            end = Some(close);
            match find(b';', close) {
                Some(next) if colon_from(close).is_none_or(|v| next < v) => {
                    last_param = next;
                    pos = next;
                }
                _ => stop = true,
            }
            value
        } else {
            let start = pos + 1;
            let next = find(b';', start);
            let colon = colon_from(start);
            let stop_at = match (next, colon) {
                (Some(n), Some(c)) if n > c => {
                    stop = true;
                    c
                }
                (None, c) => {
                    stop = true;
                    c.unwrap_or(line.len())
                }
                (Some(n), _) => {
                    last_param = n;
                    pos = n;
                    n
                }
            };
            end = Some(stop_at);
            line.get(start..stop_at).ok_or(ParseError)?
        };
        let value = unescape_text(&rfc6868(raw));
        if let Some(slot) = places.get(&name).and_then(|&at| out.get_mut(at)) {
            slot.1 = value;
        } else {
            places.insert(name.clone(), out.len());
            out.push((name, value));
        }
        if stop {
            break;
        }
    }
    end.map(|e| (out, e)).ok_or(ParseError)
}

/// `parse._rfc6868Escape`: `^'` `^n` `^^` in parameter values
fn rfc6868(s: &str) -> String {
    if !s.contains('^') {
        return s.to_owned();
    }
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        match (c, chars.peek()) {
            ('^', Some('\'')) => {
                chars.next();
                out.push('"');
            }
            ('^', Some('n')) => {
                chars.next();
                out.push('\n');
            }
            ('^', Some('^')) => {
                chars.next();
                out.push('^');
            }
            _ => out.push(c),
        }
    }
    out
}

/// The text type's `fromICAL`: `\\`, `\;`, `\,`, `\n`, `\N`
pub(super) fn unescape_text(s: &str) -> String {
    if !s.contains('\\') {
        return s.to_owned();
    }
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\'
            && let Some(&n) = chars.peek()
        {
            let to = match n {
                '\\' => Some('\\'),
                ';' => Some(';'),
                ',' => Some(','),
                'n' | 'N' => Some('\n'),
                _ => None,
            };
            if let Some(to) = to {
                chars.next();
                out.push(to);
                continue;
            }
        }
        out.push(c);
    }
    out
}

/// How the icalendar design set reads a property: its default type, and its list and
/// structure delimiters
fn design(name: &str) -> (&'static str, Option<char>, Option<char>) {
    match name {
        "action" | "calscale" | "class" | "comment" | "contact" | "description" | "location"
        | "method" | "prodid" | "related-to" | "status" | "summary" | "transp" | "tzid"
        | "tzname" | "version" | "uid" => ("text", None, None),
        "categories" | "resources" => ("text", Some(','), None),
        "request-status" => ("text", None, Some(';')),
        "url" | "attach" | "tzurl" => ("uri", None, None),
        "attendee" | "organizer" => ("cal-address", None, None),
        "completed" | "created" | "dtstamp" | "last-modified" | "dtend" | "dtstart" | "due"
        | "recurrence-id" => ("date-time", None, None),
        "exdate" | "rdate" => ("date-time", Some(','), None),
        "duration" | "trigger" => ("duration", None, None),
        "freebusy" => ("period", Some(','), None),
        "geo" => ("float", None, Some(';')),
        "percent-complete" | "priority" | "repeat" | "sequence" => ("integer", None, None),
        "exrule" | "rrule" => ("recur", None, None),
        "tzoffsetfrom" | "tzoffsetto" => ("utc-offset", None, None),
        _ => ("unknown", None, None),
    }
}

/// The rest of `_handleContentLine`: the value type, the value(s) through `fromICAL`
fn property(
    name: String,
    mut params: Vec<(String, String)>,
    value: &str,
) -> Result<Property, ParseError> {
    let (default, multi, structured) = design(&name);
    let mut kind = None;
    if name == "rdate" && !value.is_empty() {
        kind = Some(if value.contains('/') {
            "period"
        } else if value.contains('T') {
            "date-time"
        } else {
            "date"
        });
    }
    let kind = match (kind, params.iter().position(|(n, _)| n == "value")) {
        (Some(k), _) => k.to_owned(),
        (None, Some(i)) => params
            .get(i)
            .map(|(_, v)| v.to_lowercase())
            .unwrap_or_default(),
        (None, None) => default.to_owned(),
    };
    params.retain(|(n, _)| n != "value");
    let pieces = match multi.or(structured) {
        Some(delim) => split_unescaped(value, delim),
        None => vec![value],
    };
    let values = pieces
        .into_iter()
        .map(|v| from_ical(&kind, v))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Property {
        name,
        params,
        kind,
        values,
    })
}

/// `_parseMultiValue`'s split: at `delim`s not escaped by a backslash (`unescapedIndexOf`)
fn split_unescaped(s: &str, delim: char) -> Vec<&str> {
    let mut out = Vec::new();
    let mut last = 0;
    let mut from = 0;
    while let Some(i) = s.get(from..).and_then(|r| r.find(delim)).map(|i| i + from) {
        let escaped = i > 0 && s.as_bytes().get(i - 1) == Some(&b'\\');
        if escaped {
            from = i + 1;
            continue;
        }
        out.push(s.get(last..i).unwrap_or(""));
        last = i + delim.len_utf8();
        from = last;
    }
    out.push(s.get(last..).unwrap_or(""));
    out
}

/// A type's `fromICAL`
fn from_ical(kind: &str, v: &str) -> Result<Raw, ParseError> {
    Ok(match kind {
        "text" => Raw::Str(unescape_text(v)),
        "date" => Raw::Str(date_from_ical(v)),
        "date-time" => Raw::Str(date_time_from_ical(v)),
        "period" => {
            // `parts[1]` missing: ical.js throws reading it
            let (a, b) = v.split_once('/').ok_or(ParseError)?;
            let b = if is_duration(b) {
                b.to_owned()
            } else {
                date_time_from_ical(b)
            };
            Raw::Str(format!("{}/{b}", date_time_from_ical(a)))
        }
        "float" => Raw::Float({
            let f = parse_float(v);
            if f.is_nan() { 0.0 } else { f }
        }),
        "recur" => Raw::Recur(Box::new(Recur::parse(v).map_err(|_| ParseError)?)),
        _ => Raw::Str(v.to_owned()),
    })
}

/// JS `s.slice(a, b)` over a string of (mostly) ASCII: by chars, clamped
fn js_slice(s: &str, a: usize, b: usize) -> String {
    s.chars().skip(a).take(b.saturating_sub(a)).collect()
}

/// The date type's `fromICAL` (strict): `20120901` → `2012-09-01`
pub(super) fn date_from_ical(v: &str) -> String {
    format!(
        "{}-{}-{}",
        js_slice(v, 0, 4),
        js_slice(v, 4, 6),
        js_slice(v, 6, 8)
    )
}

/// The date-time type's `fromICAL` (strict): `20120901T130000Z` → `2012-09-01T13:00:00Z`
pub(super) fn date_time_from_ical(v: &str) -> String {
    let mut out = format!(
        "{}-{}-{}T{}:{}:{}",
        js_slice(v, 0, 4),
        js_slice(v, 4, 6),
        js_slice(v, 6, 8),
        js_slice(v, 9, 11),
        js_slice(v, 11, 13),
        js_slice(v, 13, 15)
    );
    if v.chars().nth(15) == Some('Z') {
        out.push('Z');
    }
    out
}

/// A type's `decorate`
fn decorate(kind: &str, raw: &Raw) -> Result<Value, ParseError> {
    match raw {
        Raw::Float(f) => Ok(Value::Float(*f)),
        Raw::Recur(r) => Ok(Value::Recur(r.clone())),
        Raw::Str(s) => match kind {
            "date" => time_from_date_string(s).map(Value::Time),
            "date-time" => time_from_date_time_string(s).map(Value::Time),
            "duration" => duration_from_string(s).map(Value::Duration),
            "period" => {
                // `Period.fromJSON`: both ends are read, the value is its start
                let (start, end) = s.split_once('/').unwrap_or((s, ""));
                if is_duration(end) {
                    duration_from_string(end)?;
                } else {
                    time_from_date_time_string(end)?;
                }
                time_from_date_time_string(start).map(Value::Period)
            }
            "utc-offset" => Ok(Value::Offset(utc_offset(s))),
            _ => Ok(Value::Str(s.clone())),
        },
    }
}

/// `strictParseInt`: `parseInt(s, 10)`, throwing on NaN
pub(super) fn strict_int(s: &str) -> Result<i64, ParseError> {
    parse_int(s).ok_or(ParseError)
}

/// `parseInt(s, 10)`: leading whitespace, a sign, the digits that follow; None for NaN
pub(super) fn parse_int(s: &str) -> Option<i64> {
    let s = s.trim_start_matches(is_js_space);
    let (neg, digits) = match s.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, s.strip_prefix('+').unwrap_or(s)),
    };
    let end = digits
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(digits.len());
    let digits = digits.get(..end).filter(|d| !d.is_empty())?;
    // Larger numbers than any date or rule needs saturate, so the arithmetic on them can't
    // overflow (JS reads them as big floats)
    let n = digits
        .parse::<i64>()
        .map_or(INT_LIMIT, |n| n.min(INT_LIMIT));
    Some(if neg { -n } else { n })
}

/// Where `parse_int` saturates: about 1.1e12
const INT_LIMIT: i64 = 1 << 40;

/// `parseFloat(s)`: the longest decimal prefix; NaN when there's none
pub(super) fn parse_float(s: &str) -> f64 {
    let s = s.trim_start_matches(is_js_space);
    if s.starts_with("Infinity") || s.starts_with("+Infinity") {
        return f64::INFINITY;
    }
    if s.starts_with("-Infinity") {
        return f64::NEG_INFINITY;
    }
    let b = s.as_bytes();
    let mut i = 0;
    if matches!(b.first(), Some(b'+' | b'-')) {
        i += 1;
    }
    let digits_from = i;
    while b.get(i).is_some_and(u8::is_ascii_digit) {
        i += 1;
    }
    if b.get(i) == Some(&b'.') {
        i += 1;
        while b.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
    }
    if i == digits_from || s.get(digits_from..i) == Some(".") {
        return f64::NAN;
    }
    if matches!(b.get(i), Some(b'e' | b'E')) {
        let mut j = i + 1;
        if matches!(b.get(j), Some(b'+' | b'-')) {
            j += 1;
        }
        let from = j;
        while b.get(j).is_some_and(u8::is_ascii_digit) {
            j += 1;
        }
        if j > from {
            i = j;
        }
    }
    s.get(..i).and_then(|p| p.parse().ok()).unwrap_or(f64::NAN)
}

/// `Time.fromDateString` (`YYYY-MM-DD`)
fn time_from_date_string(s: &str) -> Result<Time, ParseError> {
    Ok(Time {
        year: strict_int(&js_slice(s, 0, 4))?,
        month: strict_int(&js_slice(s, 5, 7))?,
        day: strict_int(&js_slice(s, 8, 10))?,
        hour: 0,
        minute: 0,
        second: 0,
        is_date: true,
        utc: false,
    })
}

/// `Time.fromDateTimeString` (`YYYY-MM-DDTHH:MM:SS(Z)`)
fn time_from_date_time_string(s: &str) -> Result<Time, ParseError> {
    if s.chars().count() < 19 {
        return Err(ParseError);
    }
    Ok(Time {
        year: strict_int(&js_slice(s, 0, 4))?,
        month: strict_int(&js_slice(s, 5, 7))?,
        day: strict_int(&js_slice(s, 8, 10))?,
        hour: strict_int(&js_slice(s, 11, 13))?,
        minute: strict_int(&js_slice(s, 14, 16))?,
        second: strict_int(&js_slice(s, 17, 19))?,
        is_date: false,
        utc: s.ends_with('Z'),
    })
}

/// `Time.fromString`, as the recur type reads UNTIL
pub(super) fn time_from_string(s: &str) -> Result<Time, ParseError> {
    if s.chars().count() > 10 {
        time_from_date_time_string(s)
    } else {
        time_from_date_string(s)
    }
}

/// `Duration.isValueString`
fn is_duration(s: &str) -> bool {
    s.starts_with('P') || s.chars().nth(1) == Some('P')
}

/// `Duration.fromString(…).toSeconds()`
fn duration_from_string(s: &str) -> Result<i64, ParseError> {
    // weeks, days, hours, minutes, seconds; a unit given twice keeps the last
    let (mut negative, mut fields, mut chunks) = (false, [0_i64; 5], 0);
    let mut rest = s;
    while let Some(pos) = rest.find(['P', 'D', 'W', 'H', 'M', 'T', 'S']) {
        let letter = rest.get(pos..=pos).unwrap_or("");
        let number = rest.get(..pos).unwrap_or("");
        rest = rest.get(pos + 1..).unwrap_or("");
        let slot = match letter {
            "P" => {
                negative = number == "-";
                chunks += 1;
                continue;
            }
            "W" => 0,
            "D" => 1,
            "H" => 2,
            "M" => 3,
            "S" => 4,
            _ => continue,
        };
        if number.is_empty() {
            return Err(ParseError);
        }
        if let Some(f) = fields.get_mut(slot) {
            *f = parse_int(number).ok_or(ParseError)?;
        }
        chunks += 1;
    }
    if chunks < 2 {
        return Err(ParseError);
    }
    let [w, d, h, m, sec] = fields;
    // Each field is at most 2^40 (`parse_int`): the sum fits
    let total = sec + 60 * m + 3_600 * h + 86_400 * d + 7 * 86_400 * w;
    Ok(if negative { -total } else { total })
}

/// `UtcOffset.fromString` of `fromICAL`'s `±HH:MM(:SS)`, as seconds (hours and minutes)
fn utc_offset(raw: &str) -> i64 {
    // fromICAL: `+0100` → `+01:00`; fromString reads the sign, hours and minutes
    let sign = if raw.starts_with('-') { -1 } else { 1 };
    let h = parse_int(&js_slice(raw, 1, 3)).unwrap_or(0);
    let m = parse_int(&js_slice(raw, 3, 5)).unwrap_or(0);
    sign * (h * 3600 + m * 60)
}
