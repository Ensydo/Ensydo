//! `match.ts`: how search matches words (case, accents and ß don't matter; ä/ö/ü also as
//! ae/oe/ue; a single character only at a word's start; one typo in words of 5+ letters when
//! nothing matches without). Folded texts are UTF-16 code units, as the TS's indexes are.

use std::sync::LazyLock;

use serde::Serialize;
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use crate::quickadd::text::is_space;

/// Text as UTF-16 code units
pub type Units = Vec<u16>;

/// A string's UTF-16 code units.
#[must_use]
pub fn units(s: &str) -> Units {
    s.encode_utf16().collect()
}

/// `LETTERS`: what folding leaves alone that should still match its plain letters.
pub(crate) fn letter(c: char) -> Option<&'static str> {
    Some(match c {
        'ß' => "ss",
        'æ' => "ae",
        'œ' => "oe",
        'ø' => "o",
        'ł' => "l",
        'đ' => "d",
        'ς' => "σ",
        _ => return None,
    })
}

const fn is_vowel(c: char) -> bool {
    matches!(c, 'a' | 'o' | 'u' | 'A' | 'O' | 'U')
}

/// `foldRunNow`: NFKD, umlauts as digraphs (with `digraphs`), lower case, marks dropped, the
/// `LETTERS` spelled out.
fn fold_run(run: &str, digraphs: bool) -> String {
    let d: String = run.nfkd().collect();
    let d = if digraphs {
        // `/([aou])̈/gi` → `$1e`
        let mut out = String::with_capacity(d.len());
        let mut chars = d.chars().peekable();
        while let Some(c) = chars.next() {
            out.push(c);
            if is_vowel(c) && chars.peek() == Some(&'\u{308}') {
                chars.next();
                out.push('e');
            }
        }
        out
    } else {
        d
    };
    let mut out = String::with_capacity(d.len());
    for c in d.to_lowercase().chars() {
        if is_combining_mark(c) {
            continue;
        }
        match letter(c) {
            Some(s) => out.push_str(s),
            None => out.push(c),
        }
    }
    out
}

/// `foldWith`: folds the runs of text that isn't ASCII, then lowers all of it.
fn fold_with(s: &str, digraphs: bool) -> String {
    if s.is_ascii() {
        return s.to_lowercase();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    // The code unit before a run: the last of the ASCII before it (runs are as long as they go).
    let mut before: Option<char> = None;
    while !rest.is_empty() {
        let ascii = rest.find(|c: char| !c.is_ascii()).unwrap_or(rest.len());
        let (head, tail) = rest.split_at(ascii);
        out.push_str(head);
        if let Some(c) = head.chars().next_back() {
            before = Some(c);
        }
        if tail.is_empty() {
            break;
        }
        let run_len = tail.find(|c: char| c.is_ascii()).unwrap_or(tail.len());
        let (run, after) = tail.split_at(run_len);
        match before.filter(|&c| digraphs && is_vowel(c)) {
            Some(v) => {
                // The vowel before goes along and comes off again (`.slice(1)`).
                let folded = fold_run(&format!("{v}{run}"), true);
                let mut u = folded.encode_utf16();
                u.next();
                out.push_str(&String::from_utf16_lossy(&u.collect::<Vec<_>>()));
            }
            None => out.push_str(&fold_run(run, digraphs)),
        }
        rest = after;
    }
    out.to_lowercase()
}

/// `fold`: lower case, without accents, ß as ss, ä as a.
#[must_use]
pub fn fold(s: &str) -> String {
    fold_with(s, false)
}

/// `foldUmlauts`: like [`fold`], with ä/ö/ü as ae/oe/ue.
#[must_use]
pub fn fold_umlauts(s: &str) -> String {
    fold_with(s, true)
}

/// `Word`: a query word, prepared.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Word {
    /// Folded
    pub plain: String,
    /// With the query's own umlauts as ae/oe/ue; `plain` when it has none
    pub umlauts: String,
    /// One typo allowed
    pub typo: bool,
    /// Found only where a word starts
    pub start: bool,
}

/// `queryWords`: the query's words, prepared for matching.
#[must_use]
pub fn query_words(query: &str) -> Vec<Word> {
    query
        .split(is_space)
        .filter(|w| !w.is_empty())
        .map(|w| {
            let plain = fold(w);
            Word {
                start: plain.chars().count() == 1,
                umlauts: fold_umlauts(w),
                typo: false,
                plain,
            }
        })
        .filter(|w| !w.plain.is_empty())
        .collect()
}

/// `withTypos`: the words with a typo allowed where they're long enough.
#[must_use]
pub fn with_typos(words: &[Word]) -> Vec<Word> {
    words
        .iter()
        .map(|w| Word {
            typo: w.plain.chars().count() >= 5,
            ..w.clone()
        })
        .collect()
}

/// `typoWorthy`: a word of 5+ letters.
#[must_use]
pub fn typo_worthy(words: &[Word]) -> bool {
    with_typos(words).iter().any(|w| w.typo)
}

static WORD_CHAR: LazyLock<Option<fancy_regex::Regex>> =
    LazyLock::new(|| fancy_regex::Regex::new(r"^[\p{L}\p{N}]$").ok());

/// `isWordChar` of a code unit (`None`: past the end): a letter or digit; a lone surrogate isn't.
fn is_word_char(c: Option<u16>) -> bool {
    let Some(n) = c else { return false };
    if n < 128 {
        return u8::try_from(n).is_ok_and(|b| b.is_ascii_alphanumeric());
    }
    char::from_u32(u32::from(n)).is_some_and(|c| {
        WORD_CHAR
            .as_ref()
            .is_some_and(|re| re.is_match(c.encode_utf8(&mut [0; 4])).unwrap_or(false))
    })
}

/// The code unit at `i` (`text[i]`).
fn at(text: &[u16], i: usize) -> Option<u16> {
    text.get(i).copied()
}

/// `startsWord`: whether the folded text has a word starting at `i`.
#[must_use]
pub fn starts_word(text: &[u16], i: usize) -> bool {
    i == 0 || !is_word_char(i.checked_sub(1).and_then(|j| at(text, j)))
}

/// `text.indexOf(word, from)`
fn index_of(text: &[u16], word: &[u16], from: usize) -> Option<usize> {
    let from = from.min(text.len());
    if word.is_empty() {
        return Some(from);
    }
    text.get(from..)?
        .windows(word.len())
        .position(|w| w == word)
        .map(|i| i + from)
}

/// `find`: where `word` is in `text` from `from` on (only at word starts with `start`).
#[must_use]
pub fn find(text: &[u16], word: &[u16], start: bool, from: usize) -> Option<usize> {
    let mut found = index_of(text, word, from);
    if start {
        while let Some(i) = found {
            if starts_word(text, i) {
                break;
            }
            found = index_of(text, word, i + 1);
        }
    }
    found
}

/// `s.slice(i)`
fn rest(s: &[u16], i: usize) -> &[u16] {
    s.get(i..).unwrap_or(&[])
}

/// `oneEdit`: whether `a` and `b` are at most one edit apart (a letter changed, added or left
/// out, or two neighbours swapped).
#[must_use]
pub fn one_edit(a: &[u16], b: &[u16]) -> bool {
    if a == b {
        return true;
    }
    let (n, m) = (a.len(), b.len());
    if n.abs_diff(m) > 1 {
        return false;
    }
    let mut i = 0;
    while i < n && i < m && a.get(i) == b.get(i) {
        i += 1;
    }
    if n == m {
        if rest(a, i + 1) == rest(b, i + 1) {
            return true;
        }
        return a.get(i) == b.get(i + 1)
            && a.get(i + 1) == b.get(i)
            && rest(a, i + 2) == rest(b, i + 2);
    }
    if n > m {
        rest(a, i + 1) == rest(b, i)
    } else {
        rest(a, i) == rest(b, i + 1)
    }
}

/// `typoAt`: the length of the start of `text` at `at_` that's one edit from `w`, if any.
fn typo_at(text: &[u16], start: usize, w: &[u16]) -> Option<usize> {
    let mut end = start;
    while end < text.len() && is_word_char(at(text, end)) {
        end += 1;
    }
    let lens = [Some(w.len()), Some(w.len() + 1), w.len().checked_sub(1)];
    lens.into_iter().flatten().find(|&len| {
        len >= 1
            && start + len <= end
            && text
                .get(start..start + len)
                .is_some_and(|part| one_edit(w, part))
    })
}

/// `typoScan`: calls `found(start, length)` for each word start one edit from `w` (a place may
/// come twice) until it returns true; whether one did.
fn typo_scan(text: &[u16], w: &[u16], found: &mut dyn FnMut(usize, usize) -> bool) -> bool {
    let k = w.len() >> 1;
    let head = w.get(..k).unwrap_or(&[]);
    let tail = rest(w, k + 1);
    let mut i = index_of(text, head, 0);
    while let Some(j) = i {
        if starts_word(text, j)
            && let Some(len) = typo_at(text, j, w).filter(|&l| l > 0)
            && found(j, len)
        {
            return true;
        }
        i = index_of(text, head, j + 1);
    }
    let mut i = index_of(text, tail, 0);
    while let Some(j) = i {
        let mut start = j;
        while start > 0 && is_word_char(at(text, start - 1)) && j - start <= k + 1 {
            start -= 1;
        }
        // `i - at < k - 1` with JS numbers: k - 1 may be -1.
        let near = (j - start) + 1 < k;
        if !near
            && starts_word(text, start)
            && let Some(len) = typo_at(text, start, w).filter(|&l| l > 0)
            && found(start, len)
        {
            return true;
        }
        i = index_of(text, tail, j + 1);
    }
    false
}

/// `Folded`: a text folded both ways.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Folded {
    /// [`fold`] of it
    pub plain: Units,
    /// [`fold_umlauts`] of it; `None` when it has no umlauts (then the same as `plain`)
    pub umlauts: Option<Units>,
}

/// `folded`
#[must_use]
pub fn folded(text: &str) -> Folded {
    let plain = units(&fold(text));
    if text.is_ascii() {
        return Folded {
            plain,
            umlauts: None,
        };
    }
    let umlauts = units(&fold_umlauts(text));
    Folded {
        umlauts: (umlauts != plain).then_some(umlauts),
        plain,
    }
}

/// `Hit`: a place a word was found.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    /// In the umlaut fold
    pub in_umlauts: bool,
    /// Where (code units)
    pub at: usize,
    /// How long (code units)
    pub length: usize,
}

/// `hits`: every place `w` is in the text, at most `limit`: as typed in either fold, the query's
/// umlauts as ae/oe/ue in the plain one, then (with `w.typo`) one typo off.
#[must_use]
pub fn hits(t: &Folded, w: &Word, limit: f64) -> Vec<Hit> {
    let mut out = Vec::new();
    let w_plain = units(&w.plain);
    let w_umlauts = units(&w.umlauts);
    let all = |out: &mut Vec<Hit>, text: &[u16], word: &[u16], in_umlauts: bool| {
        let mut found = find(text, word, w.start, 0);
        #[expect(clippy::cast_precision_loss, reason = "a count of hits")]
        while let Some(i) = found.filter(|_| (out.len() as f64) < limit) {
            out.push(Hit {
                in_umlauts,
                at: i,
                length: word.len(),
            });
            found = find(text, word, w.start, i + 1);
        }
    };
    all(&mut out, &t.plain, &w_plain, false);
    let differ = w.umlauts != w.plain;
    if let Some(u) = &t.umlauts {
        all(
            &mut out,
            u,
            if differ { &w_umlauts } else { &w_plain },
            true,
        );
    }
    if differ {
        all(&mut out, &t.plain, &w_umlauts, false);
    }
    if w.typo {
        let n = out.len();
        // A Map: each place once, in the order first found, its last length.
        let mut seen: Vec<(usize, usize)> = Vec::new();
        typo_scan(&t.plain, &w_plain, &mut |at_, length| {
            match seen.iter_mut().find(|(a, _)| *a == at_) {
                Some(e) => e.1 = length,
                None => seen.push((at_, length)),
            }
            #[expect(clippy::cast_precision_loss, reason = "a count of hits")]
            let total = (n + seen.len()) as f64;
            total >= limit
        });
        out.extend(seen.into_iter().map(|(at_, length)| Hit {
            in_umlauts: false,
            at: at_,
            length,
        }));
    }
    out
}

/// `has`: whether the text has the word (see [`hits`]).
#[must_use]
pub fn has(t: &Folded, w: &Word) -> bool {
    let w_plain = units(&w.plain);
    if find(&t.plain, &w_plain, w.start, 0).is_some() {
        return true;
    }
    let w_umlauts = units(&w.umlauts);
    if let Some(u) = &t.umlauts
        && find(u, &w_umlauts, w.start, 0).is_some()
    {
        return true;
    }
    if w.umlauts != w.plain && find(&t.plain, &w_umlauts, w.start, 0).is_some() {
        return true;
    }
    w.typo && typo_scan(&t.plain, &w_plain, &mut |_, _| true)
}

/// `countHits`: about how many places the words are in, from `from` on (`umlaut_from` in the
/// umlaut fold), at most `cap`.
#[must_use]
pub fn count_hits(t: &Folded, words: &[Word], cap: f64, from: f64, umlaut_from: f64) -> f64 {
    let mut spans: [Vec<(usize, usize)>; 2] = [Vec::new(), Vec::new()];
    for w in words {
        for h in hits(t, w, cap * 4.0) {
            #[expect(clippy::cast_precision_loss, reason = "a place in a text")]
            let place = h.at as f64;
            if place >= if h.in_umlauts { umlaut_from } else { from } {
                let list = if h.in_umlauts {
                    &mut spans[1]
                } else {
                    &mut spans[0]
                };
                list.push((h.at, h.at + h.length));
            }
        }
    }
    let merged = spans.map(|mut list| {
        list.sort_by_key(|s| s.0);
        let mut n: f64 = 0.0;
        let mut end: Option<usize> = None;
        for (a, b) in list {
            if end.is_none_or(|e| a >= e) {
                n += 1.0;
            }
            end = Some(end.map_or(b, |e| e.max(b)));
        }
        n
    });
    merged[0].max(merged[1]).min(cap)
}

/// `hasAll`: whether `text` has every word.
#[must_use]
pub fn has_all(text: &str, words: &[Word]) -> bool {
    let t = folded(text);
    words.iter().all(|w| has(&t, w))
}

/// `hasAny`: whether `text` has any of the words.
#[must_use]
pub fn has_any(text: &str, words: &[Word]) -> bool {
    let t = folded(text);
    words.iter().any(|w| has(&t, w))
}

/// `mapped`: the text folded one way with, per folded code unit, the code unit of `text` it came
/// from (one past the end last). Letter by letter, each with its marks.
fn mapped(text: &str, umlauts: bool) -> (Units, Vec<usize>) {
    let mut out = Vec::new();
    let mut from = Vec::new();
    // `/\P{M}\p{M}*|\p{M}+/gu`: a character with the marks after it, or marks alone.
    let mut index = 0;
    let mut seg = String::new();
    let mut seg_at = 0;
    let mut flush = |seg: &mut String, seg_at: usize| {
        if seg.is_empty() {
            return;
        }
        for u in fold_with(seg, umlauts).encode_utf16() {
            out.push(u);
            from.push(seg_at);
        }
        seg.clear();
    };
    for c in text.chars() {
        if !is_combining_mark(c) || seg.is_empty() {
            flush(&mut seg, seg_at);
            seg_at = index;
        }
        seg.push(c);
        index += c.len_utf16();
    }
    flush(&mut seg, seg_at);
    from.push(index);
    (out, from)
}

/// `ranges`: where the words are in `text`, as `[start, end)` code units of it, merged, in order.
#[must_use]
pub fn ranges(text: &str, words: &[Word]) -> Vec<(usize, usize)> {
    if words.is_empty() || text.is_empty() {
        return Vec::new();
    }
    let t = folded(text);
    let plain = mapped(text, false);
    let uml = t.umlauts.as_ref().map(|_| mapped(text, true));
    let mut found = Vec::new();
    for w in words {
        for h in hits(&t, w, f64::INFINITY) {
            let from = match (&uml, h.in_umlauts) {
                (Some(u), true) => &u.1,
                _ => &plain.1,
            };
            let mut end = h.at + h.length;
            while end + 1 < from.len() && end >= 1 && from.get(end) == from.get(end - 1) {
                end += 1;
            }
            if let (Some(&a), Some(&b)) = (from.get(h.at), from.get(end)) {
                found.push((a, b));
            }
        }
    }
    found.sort_by_key(|r| r.0);
    let mut merged: Vec<(usize, usize)> = Vec::new();
    for r in found {
        match merged.last_mut() {
            Some(last) if r.0 <= last.1 => last.1 = last.1.max(r.1),
            _ => merged.push(r),
        }
    }
    merged
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folds() {
        assert_eq!(fold("Straße Café"), "strasse cafe");
        assert_eq!(fold_umlauts("Müll"), "muell");
        assert_eq!(fold_umlauts("Mu\u{308}ll"), "muell");
        assert_eq!(fold("Müll"), "mull");
        assert_eq!(fold("ΣΑΣ"), "σασ");
    }

    #[test]
    fn finds() {
        let w = query_words("meetnig");
        let t = folded("the meeting");
        assert!(!has(&t, w.first().unwrap_or(&query_words("x")[0])));
        let typo = with_typos(&w);
        assert!(typo.iter().all(|w| has(&t, w)));
        assert!(one_edit(&units("meeting"), &units("meetnig")));
        assert!(!one_edit(&units("meeting"), &units("mteeign")));
        assert_eq!(
            ranges("Müll und Muell", &query_words("muell")),
            vec![(0, 4), (9, 14)]
        );
        assert_eq!(
            count_hits(
                &folded("port | port port"),
                &query_words("port"),
                99.0,
                5.0,
                0.0
            ),
            2.0
        );
    }
}
