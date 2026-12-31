//! The word list, read once into a sorted table.

use std::cell::LazyCell;
use std::collections::BTreeMap;
use std::rc::Rc;

use super::{GROUPS, group_of, letters, place_of, read, singulars};

/// A known word: its group, and whether what ends in it is there too (German compounds).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Known {
    group: &'static str,
    ends: bool,
}

/// The word list (`data/shopping-words.txt`), read.
#[derive(Debug, Clone)]
pub struct Words {
    known: BTreeMap<String, Known>,
}

/// What a list is sorted by. Asked through here, a build that never gets the words doesn't carry
/// the reading of them either.
pub trait Lookup: std::fmt::Debug {
    /// What a list remembers what was typed by ([`Thing::key`](super::Thing::key)).
    fn key(&self, typed: &str) -> Option<String>;
    /// Where what was typed goes ([`place_of`]).
    fn place(&self, typed: &str, learned: &dyn Fn(&str) -> Option<String>) -> Option<String>;
    /// The singulars a key may be of ([`singulars`]).
    fn singulars(&self, key: &str) -> Vec<String>;
}

/// The words as an engine has them.
pub type WordList = Rc<dyn Lookup>;

impl<F: FnOnce() -> Words> Lookup for LazyCell<Words, F> {
    fn key(&self, typed: &str) -> Option<String> {
        read(typed).key()
    }

    fn place(&self, typed: &str, learned: &dyn Fn(&str) -> Option<String>) -> Option<String> {
        place_of(&read(typed), self, learned)
    }

    fn singulars(&self, key: &str) -> Vec<String> {
        singulars(key)
    }
}

/// The word list `load` reads, once something first looks a word up in it: a start without a
/// shopping list doesn't pay for it.
#[must_use]
pub fn word_list(load: impl FnOnce() -> Words + 'static) -> WordList {
    Rc::new(LazyCell::new(load))
}

/// The letters a German word needs to place what ends in it, unless marked `~`.
const ENDING: usize = 4;

/// A word as the table has it: its letters and digits alone, so "TK-Pizza", "peanut butter" and
/// "Peanutbutter" are found as written together.
fn bare(word: &str) -> String {
    letters(word)
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

impl Words {
    /// Reads the list. A line or group it doesn't know is left out; the first place a word is
    /// given holds.
    #[must_use]
    pub fn parse(text: &str) -> Self {
        let mut known = BTreeMap::new();
        let mut at: Option<(&'static str, bool)> = None;
        for line in text.lines().map(str::trim) {
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            if let Some(head) = line.strip_prefix('@') {
                at = head.split_once(' ').and_then(|(key, language)| {
                    group_of(key).map(|(_, g)| (g.key, language == "de"))
                });
                continue;
            }
            let Some((group, german)) = at else { continue };
            for entry in line.split(',').map(str::trim) {
                let (only, short) = (entry.starts_with('='), entry.starts_with('~'));
                let word = bare(entry);
                if word.is_empty() {
                    continue;
                }
                let ends = german && !only && (short || word.chars().count() >= ENDING);
                known.entry(word).or_insert(Known { group, ends });
            }
        }
        Self { known }
    }

    /// How many words it has.
    #[must_use]
    pub fn len(&self) -> usize {
        self.known.len()
    }

    /// No words.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.known.is_empty()
    }

    /// The group of the word itself, one or several of it.
    pub(super) fn exact(&self, word: &str) -> Option<&'static str> {
        singulars(&bare(word))
            .iter()
            .find_map(|w| self.known.get(w))
            .map(|k| k.group)
    }

    /// The group of the longest known word that `word` (or its singular) ends in, with at least
    /// two letters before it.
    pub(super) fn compound(&self, word: &str) -> Option<&'static str> {
        let word = bare(word);
        let mut best: Option<(usize, &'static str)> = None;
        for w in singulars(&word) {
            for (at, _) in w.char_indices().skip(2) {
                let Some(end) = w.get(at..) else { continue };
                if best.is_some_and(|(len, _)| len >= end.len()) {
                    break;
                }
                if let Some(k) = self.known.get(end).filter(|k| k.ends) {
                    best = Some((end.len(), k.group));
                    break;
                }
            }
        }
        best.map(|(_, group)| group)
    }

    /// The group of the known words a small typing mistake away, when they agree: one letter
    /// wrong, missing, doubled or swapped from five letters on, two from eight. The first letter
    /// has to be right.
    pub(super) fn near(&self, word: &str) -> Option<&'static str> {
        let word: Vec<char> = bare(word).chars().collect();
        let most = match word.len() {
            0..=4 => return None,
            5..=7 => 1,
            _ => 2,
        };
        let first = word.first()?;
        let mut best = most + 1;
        // Which groups are that near, a bit each.
        let mut groups = 0_u32;
        for (w, k) in self.known.range(first.to_string()..) {
            if !w.starts_with(*first) {
                break;
            }
            // A short word is too close to too many others ("chair" is no chai).
            if w.len() < 5 {
                continue;
            }
            let d = distance(&word, w, best);
            if d > most || d > best {
                continue;
            }
            if d < best {
                (best, groups) = (d, 0);
            }
            groups |= group_of(k.group).map_or(0, |(i, _)| 1 << i);
        }
        if groups.count_ones() != 1 {
            return None;
        }
        GROUPS
            .get(usize::try_from(groups.trailing_zeros()).ok()?)
            .map(|g| g.key)
    }
}

/// How many letters are wrong, missing, too many or swapped between `a` and `b`; `limit` + 1
/// at once when their lengths alone are further apart.
fn distance(a: &[char], b: &str, limit: usize) -> usize {
    let b: Vec<char> = b.chars().collect();
    if a.len().abs_diff(b.len()) > limit {
        return limit + 1;
    }
    let mut before: Vec<usize> = Vec::new();
    let mut last: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.iter().enumerate() {
        let mut row = vec![i + 1];
        for (j, y) in b.iter().enumerate() {
            let at = |r: &[usize], k: usize| r.get(k).copied().unwrap_or(usize::MAX - 1);
            let mut d = (at(&last, j) + usize::from(x != y))
                .min(at(&last, j + 1) + 1)
                .min(at(&row, j) + 1);
            let swapped = i > 0 && j > 0 && a.get(i - 1) == Some(y) && b.get(j - 1) == Some(x);
            if swapped {
                d = d.min(at(&before, j - 1) + 1);
            }
            row.push(d);
        }
        before = std::mem::replace(&mut last, row);
    }
    last.last().copied().unwrap_or(limit + 1)
}
