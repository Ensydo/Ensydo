//! `tags.ts` (and `tasks.ts` `tagKey`): nested tags are a naming convention ("work/meeting" is
//! inside "work"), the tree derived from the names in use. Sorting by name is the host's
//! collation (`localeCompare`), handed in as `collate`.

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;
use serde_json::{Map, Value};
use unicode_normalization::char::{canonical_combining_class, compose, decompose_canonical};

use crate::quickadd::text::{is_space, trim};

/// `schema.ts` `MAX_TAG_LENGTH`, in UTF-16 code units
pub const MAX_TAG_LENGTH: usize = 64;

/// `schema.ts` `MAX_TAGS`: the most tags one task has.
pub const MAX_TAGS: usize = 20;

/// The host's `a.localeCompare(b)`.
pub type Collate<'a> = &'a dyn Fn(&str, &str) -> Ordering;

/// `tasks.ts` `tagKey`: tags as they're compared, "#Work" and "work" the same
/// (`normalize('NFC').toLowerCase()`).
#[must_use]
pub fn tag_key(tag: &str) -> String {
    nfc(tag).to_lowercase()
}

/// `s.normalize('NFC')`, from the crate's per-character tables (UAX #15: decompose, order the
/// marks, compose). Not its `.nfc()`: that iterator picks canonical or compatible while running,
/// so whatever compares tags would link the compatibility tables too.
fn nfc(s: &str) -> String {
    if s.is_ascii() {
        return s.to_owned();
    }
    // Each character with its combining class, a run of marks sorted by it.
    let mut parts: Vec<(char, u8)> = Vec::with_capacity(s.len());
    for c in s.chars() {
        decompose_canonical(c, |d| parts.push((d, canonical_combining_class(d))));
    }
    for run in parts.chunk_by_mut(|a, b| a.1 != 0 && b.1 != 0) {
        // Stable: marks of one class keep their order. Sorted, not inserted one by one: a stored
        // tag comes from other people's devices too, and can be long.
        run.sort_by_key(|&(_, class)| class);
    }
    let mut out: Vec<char> = Vec::with_capacity(parts.len());
    // Where the last starter is in `out`, and the class of what was kept after it.
    let mut starter: Option<usize> = None;
    let mut last = 0;
    for (c, class) in parts {
        if let Some(at) = starter {
            // Nothing between the two, or only marks of a lower class.
            let free = at + 1 == out.len() || last < class;
            if free
                && let Some(base) = out.get_mut(at)
                && let Some(joined) = compose(*base, c)
            {
                *base = joined;
                continue;
            }
        }
        if class == 0 {
            starter = Some(out.len());
        }
        last = class;
        out.push(c);
    }
    out.into_iter().collect()
}

/// The byte offset of the last `/`, as `lastIndexOf('/')`.
fn last_slash(tag: &str) -> Option<usize> {
    tag.rfind('/')
}

/// `parentTag`: "work/meeting/a" → "work/meeting"; none for a top-level tag (or one that starts
/// with its only "/").
#[must_use]
pub fn parent_tag(tag: &str) -> Option<&str> {
    last_slash(tag)
        .filter(|&at| at > 0)
        .and_then(|at| tag.get(..at))
}

/// `tagLabel`: the last part ("work/meeting" → "meeting").
#[must_use]
pub fn tag_label(tag: &str) -> &str {
    last_slash(tag).map_or(tag, |at| tag.get(at + 1..).unwrap_or_default())
}

/// `tagWithin`: the tag is `parent` or inside it (any depth), in any spelling.
#[must_use]
pub fn tag_within(tag: &str, parent: &str) -> bool {
    let key = tag_key(tag);
    let base = tag_key(parent);
    key == base
        || key
            .strip_prefix(&base)
            .is_some_and(|rest| rest.starts_with('/'))
}

/// `hasTagWithin`: the tags include `tag` or one inside it.
#[must_use]
pub fn has_tag_within(tags: &[String], tag: &str) -> bool {
    tags.iter().any(|t| tag_within(t, tag))
}

/// `matchesTagFilter`: every chosen tag (or one inside it) is there.
#[must_use]
pub fn matches_tag_filter(tags: &[String], chosen: &[String]) -> bool {
    chosen.iter().all(|c| has_tag_within(tags, c))
}

/// The first `n` UTF-16 code units of `s` (`slice(0, n)`). A pair cut in half is dropped: JS
/// keeps its lone first half, which a Rust string can't hold (on purpose, not U+FFFD in its place).
#[must_use]
pub fn first_units(s: &str, n: usize) -> String {
    let mut units: Vec<u16> = s.encode_utf16().take(n).collect();
    if units.last().is_some_and(|u| (0xD800..0xDC00).contains(u)) {
        units.pop();
    }
    String::from_utf16_lossy(&units)
}

/// `TagSheet.svelte`'s `typed`: what's typed into the tag sheet as a tag, trimmed, without
/// leading "#", each run of spaces as "-", at most `MAX_TAG_LENGTH` (with JS's `trim` and `\s`,
/// so every app makes the same tag of it); empty if nothing is left.
#[must_use]
pub fn typed_tag(query: &str) -> String {
    let rest = trim(query).trim_start_matches('#');
    let mut out = String::new();
    let mut space = false;
    for c in rest.chars() {
        if is_space(c) {
            space = true;
            continue;
        }
        if space {
            out.push('-');
            space = false;
        }
        out.push(c);
    }
    first_units(&out, MAX_TAG_LENGTH)
}

/// `cleanTagName`: what's typed as a tag name, made valid (no "#", empty parts or spaces around
/// the slashes, at most 64 characters); empty if nothing is left.
#[must_use]
pub fn clean_tag_name(input: &str) -> String {
    // `/^\s*#+/`
    let rest = input.trim_start_matches(is_space);
    let rest = if rest.starts_with('#') {
        rest.trim_start_matches('#')
    } else {
        input
    };
    let joined = rest
        .split('/')
        .map(trim)
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("/");
    first_units(&joined, MAX_TAG_LENGTH)
        .trim_end_matches('/')
        .to_owned()
}

/// The tag among `tags` that renaming `tag` to what's typed (`input`) merges it with
/// (`TagRenameDialog.svelte` `merging`): another tag of that name, in any spelling.
#[must_use]
pub fn rename_merges<'t>(tag: &str, input: &str, tags: &'t [String]) -> Option<&'t String> {
    let to = tag_key(&clean_tag_name(input));
    if to.is_empty() || to == tag_key(tag) {
        return None;
    }
    tags.iter().find(|t| tag_key(t) == to)
}

/// A task's stored tags with each there once (in any spelling, the first stays), `None` when they
/// are already: the CLI and older versions could write one twice, and lists keyed by the tag break
/// on it.
#[must_use]
pub fn unique_tags(tags: &[Value]) -> Option<Vec<Value>> {
    if tags.len() < 2 {
        return None;
    }
    let mut seen = BTreeSet::new();
    let out: Vec<Value> = tags
        .iter()
        .filter(|t| t.as_str().is_none_or(|t| seen.insert(tag_key(t))))
        .cloned()
        .collect();
    (out.len() < tags.len()).then_some(out)
}

/// `renameTags`: the tags after `from` (and everything inside it) is renamed `to`; tags that
/// become the same are merged (the first stays). `None` if nothing changes.
#[must_use]
pub fn rename_tags(tags: &[String], from: &str, to: &str) -> Option<Vec<String>> {
    let key = tag_key(from);
    let base: Vec<&str> = key.split('/').collect();
    let mut changed = false;
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    for tag in tags {
        let parts: Vec<&str> = tag.split('/').collect();
        let mut next = tag.clone();
        if let Some(head) = parts.get(..base.len())
            && head.iter().zip(&base).all(|(part, b)| tag_key(part) == *b)
        {
            let mut all = vec![to];
            all.extend(parts.iter().skip(base.len()));
            next = all.join("/");
        }
        if next != *tag {
            changed = true;
        }
        if !seen.insert(tag_key(&next)) {
            changed = true;
            continue;
        }
        out.push(next);
    }
    changed.then_some(out)
}

/// `renameColors`: the colours picked (by tag key) after a rename. Those of the tag and the tags
/// inside it move to the new names; a colour the new name has already is kept.
#[must_use]
pub fn rename_colors(colors: &Map<String, Value>, from: &str, to: &str) -> Map<String, Value> {
    let base = tag_key(from);
    let target = tag_key(to);
    let mut out = Map::new();
    let mut moved = Map::new();
    for (key, color) in colors {
        if *key == base {
            moved.insert(target.clone(), color.clone());
        } else if let Some(rest) = key.strip_prefix(&base).filter(|r| r.starts_with('/')) {
            moved.insert(format!("{target}{rest}"), color.clone());
        } else {
            out.insert(key.clone(), color.clone());
        }
    }
    // `{ ...moved, ...out }`
    for (k, v) in out {
        moved.insert(k, v);
    }
    crate::js::js_order(&mut moved);
    moved
}

/// `TagNode`: a tag in the tree.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TagNode {
    /// The whole name, in the spelling found first
    pub tag: String,
    /// Its last part
    pub label: String,
    /// 0 at the top
    pub depth: u32,
    /// Open tasks with exactly this tag
    pub own: f64,
    /// Open tasks with this tag or one inside it
    pub open: f64,
    /// Nobody uses this tag itself; it's only the parent of those that are used
    pub implied: bool,
    /// The tags right inside it
    pub children: Vec<TagNode>,
}

/// `buildTagTree`: the tags in use (`(tag, open)`) as a tree, by name; a nested tag without its
/// parent in use gets it implied.
#[must_use]
pub fn build_tag_tree(tags: &[(String, f64)], collate: Collate<'_>) -> Vec<TagNode> {
    // Nodes in an arena, by key; children as indexes, in the order they were added.
    struct Node {
        tag: String,
        depth: u32,
        own: f64,
        implied: bool,
        children: Vec<usize>,
    }
    let mut nodes: Vec<Node> = Vec::new();
    let mut by_key: BTreeMap<String, usize> = BTreeMap::new();
    let mut roots: Vec<usize> = Vec::new();
    fn node(
        tag: &str,
        nodes: &mut Vec<Node>,
        by_key: &mut BTreeMap<String, usize>,
        roots: &mut Vec<usize>,
    ) -> usize {
        let key = tag_key(tag);
        if let Some(&n) = by_key.get(&key) {
            return n;
        }
        let parent = parent_tag(tag).map(|p| node(p, nodes, by_key, roots));
        let depth = parent.and_then(|p| nodes.get(p)).map_or(0, |p| p.depth + 1);
        let n = nodes.len();
        nodes.push(Node {
            tag: tag.to_owned(),
            depth,
            own: 0.0,
            implied: true,
            children: Vec::new(),
        });
        by_key.insert(key, n);
        match parent.and_then(|p| nodes.get_mut(p)) {
            Some(p) => p.children.push(n),
            None => roots.push(n),
        }
        n
    }
    for (tag, open) in tags {
        let n = node(tag, &mut nodes, &mut by_key, &mut roots);
        if let Some(n) = nodes.get_mut(n) {
            if n.implied {
                n.tag.clone_from(tag);
                n.implied = false;
            }
            n.own = *open;
        }
    }
    fn build(ids: &[usize], nodes: &[Node], collate: Collate<'_>) -> Vec<TagNode> {
        let mut out: Vec<TagNode> = ids
            .iter()
            .filter_map(|&i| nodes.get(i))
            .map(|n| {
                let children = build(&n.children, nodes, collate);
                TagNode {
                    tag: n.tag.clone(),
                    label: tag_label(&n.tag).to_owned(),
                    depth: n.depth,
                    own: n.own,
                    open: n.own + children.iter().map(|c| c.open).sum::<f64>(),
                    implied: n.implied,
                    children,
                }
            })
            .collect();
        crate::sorted::sort_shared(&mut out, |a, b| collate(&a.label, &b.label));
        out
    }
    build(&roots, &nodes, collate)
}

/// `visibleTagRows`: the tree as rows in reading order, without what's inside a folded tag (by
/// key). Over the host's own nodes: `tag` and `children` read one.
pub fn visible_tag_rows<N: Clone>(
    roots: &[N],
    folded: &dyn Fn(&str) -> bool,
    tag: &dyn Fn(&N) -> String,
    children: &dyn Fn(&N) -> Vec<N>,
) -> Vec<N> {
    fn walk<N: Clone>(
        list: &[N],
        rows: &mut Vec<N>,
        folded: &dyn Fn(&str) -> bool,
        tag: &dyn Fn(&N) -> String,
        children: &dyn Fn(&N) -> Vec<N>,
    ) {
        for n in list {
            rows.push(n.clone());
            if !folded(&tag_key(&tag(n))) {
                walk(&children(n), rows, folded, tag, children);
            }
        }
    }
    let mut rows = Vec::new();
    walk(roots, &mut rows, folded, tag, children);
    rows
}

/// `filterTags`: the chips for a filter bar, `(tag, count)`: the tags on the tasks with how many
/// of the tasks each covers (a parent counts its children's), by name.
#[must_use]
pub fn filter_tags(task_tags: &[Vec<String>], collate: Collate<'_>) -> Vec<(String, f64)> {
    let mut found: Vec<(String, f64)> = Vec::new();
    let mut by_key: BTreeMap<String, usize> = BTreeMap::new();
    for tags in task_tags {
        let mut keys = BTreeSet::new();
        for tag in tags {
            let mut at = Some(tag.as_str()).filter(|t| !t.is_empty());
            while let Some(t) = at {
                let key = tag_key(t);
                if keys.insert(key.clone()) {
                    let i = *by_key.entry(key).or_insert_with(|| {
                        found.push((t.to_owned(), 0.0));
                        found.len() - 1
                    });
                    if let Some(e) = found.get_mut(i) {
                        e.1 += 1.0;
                    }
                }
                at = parent_tag(t);
            }
        }
    }
    crate::sorted::sort_shared(&mut found, |a, b| collate(&a.0, &b.0));
    found
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use unicode_normalization::UnicodeNormalization as _;

    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|&x| x.to_owned()).collect()
    }

    #[test]
    fn a_pair_cut_at_the_limit_is_dropped() {
        let long = format!("{}\u{1F600}", "a".repeat(63));
        assert_eq!(clean_tag_name(&long), "a".repeat(63));
    }

    // @feature:tags.view
    #[test]
    fn a_rename_merges_with_another_tag_of_that_name() {
        let tags = s(&["Work", "home", "work/meeting"]);
        let merges = |tag, to| rename_merges(tag, to, &tags).map(String::as_str);
        assert_eq!(merges("home", "#work"), Some("Work"));
        assert_eq!(merges("home", " work / Meeting "), Some("work/meeting"));
        // Its own name in another spelling, a new one, and nothing.
        assert_eq!(merges("Work", "WORK"), None);
        assert_eq!(merges("home", "garden"), None);
        assert_eq!(merges("home", " # "), None);
    }

    /// Every character alone, after a letter with a mark, and before one.
    #[test]
    fn nfc_is_the_crates_for_every_character() {
        for c in '\0'..=char::MAX {
            for s in [
                format!("{c}"),
                format!("e{c}\u{301}"),
                format!("e\u{323}{c}\u{327}x"),
                format!("\u{1100}{c}\u{11A8}"),
            ] {
                assert_eq!(nfc(&s), s.nfc().collect::<String>(), "{s:?}");
            }
        }
    }

    /// Two long runs of marks out of order: sorted, not moved one by one (seconds, quadratic).
    #[test]
    fn nfc_takes_a_long_run_of_marks() {
        let s = "\u{301}".repeat(200_000) + &"\u{323}".repeat(200_000);
        assert_eq!(nfc(&s), s.nfc().collect::<String>());
    }

    /// Letters, marks, Hangul and anything else in any order (a fixed sequence, so a failure
    /// repeats).
    #[test]
    fn nfc_is_the_crates_in_any_order() {
        const RANGES: [(u32, u32); 7] = [
            (0x41, 0x7A),
            (0x300, 0x36F),
            (0x300, 0x36F),
            (0x1100, 0x11FF),
            (0xAC00, 0xAC40),
            (0x590, 0xDFF),
            (0, 0x10_FFFF),
        ];
        let mut seed: u64 = 1;
        let mut next = |below: u32| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            u32::try_from(seed % u64::from(below)).unwrap_or_default()
        };
        for _ in 0..200_000 {
            let s: String = (0..=next(12))
                .filter_map(|_| {
                    let (from, to) = *RANGES.get(next(7) as usize)?;
                    char::from_u32(from + next(to - from + 1))
                })
                .collect();
            assert_eq!(nfc(&s), s.nfc().collect::<String>(), "{s:?}");
        }
    }

    #[test]
    fn names() {
        assert_eq!(tag_key("#Work"), "#work");
        assert_eq!(tag_key("Cafe\u{301}"), "café");
        assert_eq!(parent_tag("work/meeting/a"), Some("work/meeting"));
        assert_eq!(parent_tag("/a"), None);
        assert_eq!(tag_label("work/meeting"), "meeting");
        assert!(tag_within("Work/Meeting", "work"));
        assert!(!tag_within("workshop", "work"));
        assert_eq!(clean_tag_name("  ##work / meeting// "), "work/meeting");
        assert_eq!(clean_tag_name("a#b"), "a#b");
        assert_eq!(clean_tag_name(&"x".repeat(70)).len(), 64);
        assert_eq!(
            rename_tags(&s(&["Work/a", "home", "work"]), "work", "job"),
            Some(s(&["job/a", "home", "job"]))
        );
        assert_eq!(rename_tags(&s(&["home"]), "work", "job"), None);
        assert_eq!(
            rename_tags(&s(&["job", "work"]), "work", "job"),
            Some(s(&["job"]))
        );
        let colors = json!({"home": "red", "work/a": "blue", "work": "green"});
        let out = rename_colors(colors.as_object().unwrap_or(&Map::new()), "work", "job");
        assert_eq!(
            Value::Object(out),
            json!({"job/a": "blue", "job": "green", "home": "red"})
        );
    }

    #[test]
    fn trees() {
        let cmp = |a: &str, b: &str| a.cmp(b);
        let tree = build_tag_tree(&[("b/x".into(), 2.0), ("a".into(), 1.0)], &cmp);
        assert_eq!(tree.len(), 2);
        assert_eq!(tree.first().map(|n| n.tag.as_str()), Some("a"));
        let b = tree.get(1).cloned();
        assert_eq!(b.as_ref().map(|n| (n.implied, n.open)), Some((true, 2.0)));
        let chips = filter_tags(&[s(&["w/m", "w"]), s(&["w/x"])], &cmp);
        assert_eq!(
            chips,
            vec![("w".into(), 2.0), ("w/m".into(), 1.0), ("w/x".into(), 1.0)]
        );
    }
}
