//! JavaScript regular expressions on `fancy-regex`: the TS patterns of `quickadd.ts` and
//! chrono-node, written as in TS and translated so they match what JS matches. JS's `\d`, `\w`,
//! `\b` and `\s` are ASCII (the last JS's own set of spaces), `.` stops at any line end; Rust's are
//! Unicode. Lookbehinds and lookaheads are as in JS.
//!
//! Offsets are byte offsets into the text searched (the callers keep UTF-16 where TS's numbers
//! leave the module).

use std::sync::{LazyLock, Mutex};

use fancy_regex::Regex;

/// JS's `\s`: its white space and line terminators.
const JS_SPACE: &str = "\\t\\n\\x0B\\x0C\\r \\x{A0}\\x{1680}\\x{2000}-\\x{200A}\\x{2028}\\x{2029}\\x{202F}\\x{205F}\\x{3000}\\x{FEFF}";
/// JS's `\w`
const WORD: &str = "A-Za-z0-9_";
/// JS's `\b`, between a `\w` and a `\W` (or the text's ends)
const BOUNDARY: &str = "(?:(?<=[A-Za-z0-9_])(?![A-Za-z0-9_])|(?<![A-Za-z0-9_])(?=[A-Za-z0-9_]))";
/// JS's `\B`
const NOT_BOUNDARY: &str =
    "(?:(?<=[A-Za-z0-9_])(?=[A-Za-z0-9_])|(?<![A-Za-z0-9_])(?![A-Za-z0-9_]))";

/// Patterns that didn't compile (a bug: tests check this stays empty).
static FAILED: LazyLock<Mutex<Vec<String>>> = LazyLock::new(|| Mutex::new(Vec::new()));

/// The patterns that failed to compile so far.
#[cfg(test)]
#[must_use]
pub fn failed() -> Vec<String> {
    FAILED.lock().map(|f| f.clone()).unwrap_or_default()
}

/// A JS regular expression, compiled once.
pub struct Re {
    re: Option<Regex>,
}

/// One match: the whole match and each group, as byte ranges in the text searched.
#[derive(Debug, Clone)]
pub struct Match {
    /// `[0]`: the whole match, then the groups (None when a group took no part).
    pub groups: Vec<Option<(usize, usize)>>,
}

impl Match {
    /// Where the match starts
    #[must_use]
    pub fn start(&self) -> usize {
        self.groups.first().copied().flatten().map_or(0, |g| g.0)
    }
    /// Where the match ends
    #[must_use]
    pub fn end(&self) -> usize {
        self.groups.first().copied().flatten().map_or(0, |g| g.1)
    }
    /// Group `i`'s text in `text` (the text searched), if it took part
    #[must_use]
    pub fn get<'t>(&self, text: &'t str, i: usize) -> Option<&'t str> {
        let (s, e) = self.groups.get(i).copied().flatten()?;
        text.get(s..e)
    }
    /// The whole match's text
    #[must_use]
    pub fn text<'t>(&self, text: &'t str) -> &'t str {
        self.get(text, 0).unwrap_or("")
    }
}

impl Re {
    /// `new RegExp(source, flags)`: `i` and `u` are read (`g` is how the caller iterates).
    #[must_use]
    pub fn new(source: &str, flags: &str) -> Self {
        // Without `u`, JS folds case by `toUpperCase` within a script only (ſ isn't s, the
        // Kelvin sign isn't k): each letter is spelled out with its JS variants instead of `(?i)`.
        let fold = flags.contains('i') && !flags.contains('u');
        let mut pattern = String::new();
        if flags.contains('i') && !fold {
            pattern.push_str("(?i)");
        }
        pattern.push_str(&translate(source, fold));
        match Regex::new(&pattern) {
            Ok(re) => Self { re: Some(re) },
            Err(e) => {
                if let Ok(mut f) = FAILED.lock() {
                    f.push(format!("{source}: {e}"));
                }
                Self { re: None }
            }
        }
    }

    /// `exec` from the text's start (`String.prototype.match` without `g`)
    #[must_use]
    pub fn exec(&self, text: &str) -> Option<Match> {
        self.exec_at(text, 0)
    }

    /// The first match at or after byte `pos` (lookbehinds see the text before it).
    #[must_use]
    pub fn exec_at(&self, text: &str, pos: usize) -> Option<Match> {
        let re = self.re.as_ref()?;
        if pos > text.len() {
            return None;
        }
        let caps = re.captures_from_pos(text, pos).ok()??;
        Some(Match {
            groups: (0..caps.len())
                .map(|i| caps.get(i).map(|m| (m.start(), m.end())))
                .collect(),
        })
    }

    /// `test`
    #[must_use]
    pub fn test(&self, text: &str) -> bool {
        self.exec(text).is_some()
    }

    /// `matchAll` (a `g` pattern): every match, an empty one moving on by a character.
    #[must_use]
    pub fn match_all(&self, text: &str) -> Vec<Match> {
        let mut out = Vec::new();
        let mut pos = 0;
        while let Some(m) = self.exec_at(text, pos) {
            pos = if m.end() == m.start() {
                next_char(text, m.end())
            } else {
                m.end()
            };
            out.push(m);
            if pos > text.len() {
                break;
            }
        }
        out
    }

    /// `replace` with a `g` pattern: each match replaced by what `with` makes of it.
    pub fn replace_all(&self, text: &str, mut with: impl FnMut(&Match) -> String) -> String {
        let mut out = String::new();
        let mut last = 0;
        for m in self.match_all(text) {
            out.push_str(text.get(last..m.start()).unwrap_or(""));
            out.push_str(&with(&m));
            last = m.end();
        }
        out.push_str(text.get(last..).unwrap_or(""));
        out
    }

    /// `replace` without `g`: the first match only.
    pub fn replace_first(&self, text: &str, with: &str) -> String {
        match self.exec(text) {
            Some(m) => format!(
                "{}{with}{}",
                text.get(..m.start()).unwrap_or(""),
                text.get(m.end()..).unwrap_or("")
            ),
            None => text.to_owned(),
        }
    }
}

/// The byte offset of the character after the one at `at` (`at + 1` in UTF-16 terms).
#[must_use]
pub fn next_char(text: &str, at: usize) -> usize {
    text.get(at..)
        .and_then(|rest| rest.chars().next())
        .map_or(at + 1, |c| at + c.len_utf8())
}

/// Builds a `static` [`Re`] once: `re!("\\d+", "i")`; the source may be any `&str` expression.
macro_rules! re {
    ($source:expr, $flags:expr) => {{
        static RE: ::std::sync::LazyLock<$crate::quickadd::jsre::Re> =
            ::std::sync::LazyLock::new(|| $crate::quickadd::jsre::Re::new(&$source, $flags));
        &*RE
    }};
    ($source:expr) => {
        re!($source, "")
    };
}
pub(crate) use re;

/// `Canonicalize(ch)` of a pattern without `u` (ECMA-262 22.2.2.7.3): `toUpperCase` when that is
/// one character, but never from beyond ASCII into it.
fn canonical(c: char) -> char {
    let mut upper = c.to_uppercase();
    match (upper.next(), upper.next()) {
        (Some(u), None) if c.is_ascii() || !u.is_ascii() => u,
        _ => c,
    }
}

/// The characters a JS `i` pattern without `u` matches for `c` (`c` first)
fn variants(c: char) -> Vec<char> {
    let canon = canonical(c);
    let mut out = vec![c];
    for x in [canon]
        .into_iter()
        .chain(canon.to_lowercase())
        .chain(c.to_lowercase())
    {
        if canonical(x) == canon && !out.contains(&x) {
            out.push(x);
        }
    }
    out
}

/// `c` for a Rust pattern, inside a class or out
fn push_literal(out: &mut String, c: char) {
    if c.is_ascii_punctuation() {
        out.push('\\');
    }
    out.push(c);
}

/// A JS pattern's source as a Rust one, matching the same. `fold`: case-insensitive the way JS
/// is without `u`.
fn translate(source: &str, fold: bool) -> String {
    let mut out = String::with_capacity(source.len() * 2);
    let mut chars = source.chars().peekable();
    let mut in_class = false;
    while let Some(c) = chars.next() {
        match c {
            '\\' => {
                let Some(n) = chars.next() else {
                    out.push_str("\\\\");
                    break;
                };
                match (n, in_class) {
                    ('d', false) => out.push_str("[0-9]"),
                    ('d', true) => out.push_str("0-9"),
                    ('D', _) => out.push_str("[^0-9]"),
                    ('w', false) => {
                        out.push('[');
                        out.push_str(WORD);
                        out.push(']');
                    }
                    ('w', true) => out.push_str(WORD),
                    // A class inside a class where it is in one
                    ('W', _) => {
                        out.push_str("[^");
                        out.push_str(WORD);
                        out.push(']');
                    }
                    ('s', false) => {
                        out.push('[');
                        out.push_str(JS_SPACE);
                        out.push(']');
                    }
                    ('s', true) => out.push_str(JS_SPACE),
                    ('S', _) => {
                        out.push_str("[^");
                        out.push_str(JS_SPACE);
                        out.push(']');
                    }
                    ('b', false) => out.push_str(BOUNDARY),
                    ('b', true) => out.push_str("\\x08"),
                    ('B', false) => out.push_str(NOT_BOUNDARY),
                    ('v', _) => out.push_str("\\x0B"),
                    ('n' | 't' | 'r' | 'f', _) => {
                        out.push('\\');
                        out.push(n);
                    }
                    ('p' | 'P', _) => {
                        out.push('\\');
                        out.push(n);
                        for p in chars.by_ref() {
                            out.push(p);
                            if p == '}' {
                                break;
                            }
                        }
                    }
                    ('u', _) => {
                        let hex: String = (0..4).filter_map(|_| chars.next()).collect();
                        out.push_str("\\x{");
                        out.push_str(&hex);
                        out.push('}');
                    }
                    (n, _) if n.is_ascii_alphanumeric() => {
                        out.push('\\');
                        out.push(n);
                    }
                    (n, _) if n.is_ascii() => {
                        out.push('\\');
                        out.push(n);
                    }
                    (n, _) => out.push(n),
                }
            }
            '[' if !in_class => {
                in_class = true;
                out.push('[');
                if chars.peek() == Some(&'^') {
                    chars.next();
                    out.push('^');
                }
            }
            '[' | '&' | '~' if in_class => {
                out.push('\\');
                out.push(c);
            }
            ']' if in_class => {
                in_class = false;
                out.push(']');
            }
            '.' if !in_class => out.push_str("[^\\n\\r\\x{2028}\\x{2029}]"),
            c if fold && in_class => {
                // A range `c-d`, or `c` alone, and every case variant of what it holds
                let mut range = (c, c);
                let mut ahead = chars.clone();
                if ahead.next() == Some('-')
                    && let Some(d) = ahead.next()
                    && d != ']'
                    && d != '\\'
                    && d >= c
                {
                    chars = ahead;
                    range = (c, d);
                }
                let (a, b) = range;
                out.push(a);
                if b != a {
                    out.push('-');
                    out.push(b);
                }
                if u32::from(b) - u32::from(a) <= 0x400 {
                    for x in a..=b {
                        for v in variants(x).into_iter().skip(1) {
                            if !(a..=b).contains(&v) {
                                push_literal(&mut out, v);
                            }
                        }
                    }
                }
            }
            c if fold && variants(c).len() > 1 => {
                out.push('[');
                for v in variants(c) {
                    push_literal(&mut out, v);
                }
                out.push(']');
            }
            _ => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_as_js() {
        // \b and \w are ASCII: "ä" isn't a word character
        assert!(Re::new("\\btag", "i").test("ätag"));
        assert!(!Re::new("\\btag", "i").test("atag"));
        assert!(Re::new("\\d", "").test("5"));
        assert!(!Re::new("\\d", "").test("٥"));
        assert!(Re::new("^\\s$", "").test("\u{FEFF}"));
        assert!(!Re::new("^\\s$", "").test("\u{85}"));
        assert!(!Re::new("^.$", "").test("\r"));
        assert!(Re::new("[\\s\\w]", "").test("_"));
        assert!(Re::new("\\–", "").test("–"));
        assert!(Re::new("(?<![\\p{L}])x", "iu").test("1x"));
        let all = Re::new("a*", "").match_all("baa");
        assert_eq!(
            all.iter().map(|m| (m.start(), m.end())).collect::<Vec<_>>(),
            [(0, 0), (1, 3), (3, 3)]
        );
        // Case folds as JS's does without `u`: not ſ to s, nor the Kelvin sign to k
        assert!(Re::new("^sunday$", "i").test("SUNDAY"));
        assert!(!Re::new("sunday", "i").test("ſunday"));
        assert!(!Re::new("week", "i").test("wee\u{212A}"));
        assert!(Re::new("^[a-zäöü]+$", "i").test("ÄRGER"));
        assert!(!Re::new("^[a-z]$", "i").test("ſ"));
        assert!(Re::new("^[^a-z]$", "i").test("ſ"));
        assert!(!Re::new("^[^a-z]$", "i").test("Q"));
        // ſ isn't a word character to \b
        assert!(Re::new("tue\\b", "i").test("tueſday"));
        // With `u`, Unicode's folding: ſ is s
        assert!(Re::new("sunday", "iu").test("ſunday"));
        // \D, \W, \S in a class
        assert!(Re::new("^[\\D\\d]$", "").test("x"));
        assert!(!Re::new("^[\\W]$", "").test("a"));
        assert!(Re::new("^[\\S]$", "").test("ä"));
        assert!(failed().is_empty(), "{:?}", failed());
    }
}
