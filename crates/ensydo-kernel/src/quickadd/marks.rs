//! `marks` and `listAt` (`quickadd.ts`): "#tags", "!priority", "~list" and a "{…}" deadline.

use super::jsre::re;
use super::text::{is_space, trim};
use super::{
    At, BSpan, Due, ListName, Mapped, Reading, char_at, char_before, cut, from, overlaps, words,
};

/// What `marks` takes out
pub(super) struct Taken {
    pub(super) mapped: Mapped,
    pub(super) tags: Vec<String>,
    pub(super) priority: u8,
    pub(super) list_id: Option<String>,
    pub(super) list_span: Option<(usize, usize)>,
    pub(super) deadline: Option<Due>,
    pub(super) deadline_span: Option<BSpan>,
}

/// `PRIORITIES` (JS puts the keys that are numbers first)
const PRIORITIES: &[(&str, u8)] = &[
    ("1", 1),
    ("2", 2),
    ("3", 3),
    ("high", 3),
    ("hoch", 3),
    ("medium", 2),
    ("med", 2),
    ("mittel", 2),
    ("low", 1),
    ("niedrig", 1),
];

/// `listAt`: the list "~…" at `at` names, and its length after the "~"
fn list_at(text: &str, at: usize, lists: &[ListName]) -> Option<(String, usize)> {
    let rest = from(text, at);
    let after = rest.to_lowercase();
    let mut best: Option<(String, usize)> = None;
    for l in lists {
        let name = trim(&l.name).to_lowercase();
        if name.is_empty() || !after.starts_with(&name) {
            continue;
        }
        if char_at(&after, name.len()).is_some_and(|c| !is_space(c)) {
            continue;
        }
        if best.as_ref().is_none_or(|(_, len)| name.len() > *len) {
            best = Some((l.id.clone(), name.len()));
        }
    }
    let in_text = |len: usize| {
        // A length in the lower-cased text, as UTF-16 units of the text itself
        super::byte_at_u16(
            rest,
            super::text::u16_len(after.get(..len).unwrap_or(&after)),
        )
    };
    if let Some((id, len)) = best {
        return Some((id, in_text(len)));
    }
    let word = re!(r"^\S+").exec(&after)?.text(&after).to_owned();
    let l = lists
        .iter()
        .find(|l| trim(&l.name).to_lowercase().starts_with(&word))?;
    Some((l.id.clone(), in_text(word.len())))
}

/// `marks`: takes the marks out of `input`; `note`: only "#tags" and "~list"
pub(super) fn marks(
    input: &str,
    lists: &[ListName],
    off: &[(usize, usize)],
    at: &At,
    locale: &Reading,
    note: bool,
) -> Taken {
    let mut tags: Vec<String> = Vec::new();
    let mut priority = 0;
    let mut m = Mapped::new(input);
    // "{fri}": the first braces that hold a date and nothing else.
    let mut deadline = None;
    let mut deadline_span = None;
    if !note {
        let text = m.text.clone();
        for found in re!(r"\{([^{}\n]*)\}", "g").match_all(&text) {
            let (start, end) = (found.start(), found.end());
            if overlaps(off, start, end) {
                continue;
            }
            let inner = found.get(&text, 1).unwrap_or("");
            let Some(when) = words::parse_date(inner, at, locale, true).and_then(|d| d.when) else {
                continue;
            };
            deadline = Some(when);
            deadline_span = Some(BSpan {
                start,
                end,
                deadline: true,
            });
            // Between two words it leaves a space: "call{fri}back" is "call back".
            let before = char_before(&text, start).unwrap_or(' ');
            let after = char_at(&text, end).unwrap_or(' ');
            let between = !is_space(before)
                && !is_space(after)
                && !".,;:!?)]}»“”\"'".contains(after)
                && !"([{«„“\"'".contains(before);
            m = cut(&m, start, end, if between { " " } else { "" });
            break;
        }
    }
    // "~Work": the first one that names a list.
    let mut list_id = None;
    let mut list_span = None;
    if !lists.is_empty() {
        let text = m.text.clone();
        for found in re!(r"(^|\s)~", "g").match_all(&text) {
            let start = found.start() + found.get(&text, 1).map_or(0, str::len);
            let Some((id, len)) = list_at(&text, start + 1, lists) else {
                continue;
            };
            let end = start + 1 + len;
            let span = (m.at(start), m.at(end - 1) + 1);
            if overlaps(off, span.0, span.1) {
                continue;
            }
            list_id = Some(id);
            list_span = Some(span);
            m = cut(&m, start, end, "");
            break;
        }
    }
    let tag = re!(
        r"(^|\s)#(?!\d+(?![\p{L}\p{N}_\-/]))([\p{L}\p{N}_\-/]+)",
        "gu"
    );
    let prio = re!(
        format!(
            r"(^|\s)!({})(?=\s|$)",
            PRIORITIES
                .iter()
                .map(|(k, _)| *k)
                .collect::<Vec<_>>()
                .join("|")
        ),
        "giu"
    );
    for (re, is_tag) in [(tag, true), (prio, false)] {
        if note && !is_tag {
            continue;
        }
        let text = m.text.clone();
        let all = re.match_all(&text);
        for found in &all {
            let word = found.get(&text, 2).unwrap_or("");
            if is_tag {
                let lower = word.to_lowercase();
                if !tags.iter().any(|t| t.to_lowercase() == lower) {
                    tags.push(word.to_owned());
                }
            } else if let Some(&(_, p)) = PRIORITIES.iter().find(|(k, _)| *k == word.to_lowercase())
            {
                priority = priority.max(p);
            }
        }
        // Cut from the end, so earlier places stay where they are; the space before a mark stays.
        for found in all.iter().rev() {
            let lead = found.get(&text, 1).map_or(0, str::len);
            m = cut(&m, found.start() + lead, found.end(), "");
        }
    }
    Taken {
        mapped: m,
        tags,
        priority,
        list_id,
        list_span,
        deadline,
        deadline_span,
    }
}
