//! `pasted.ts` `parsePasted`: pasted text or Markdown read as tasks (Settings › Import), one per
//! line, for everything the named importers don't read (Apple Notes, Notion, Obsidian, emails,
//! Things' "copy as text"). Pure; [`super`] creates the result.
//!
//! - Indented lines (spaces, tabs) and nested list items are subtasks of the line above them.
//! - `- [ ]` / `- [x]` (and ☐ ☑ ✓ ✔ ✅) are open / done; bullets and numbering are dropped.
//! - `#`…`######` headings are sections. A first line that's the only top-level heading, above
//!   deeper ones ("# Trip" then "## Before"), names the list instead.
//! - Blank lines, rules (`---`) and lines with nothing but a bullet are skipped.
//! - Each title goes through quick add's parser: dates, #tags, !priority and {deadline} work.

use std::sync::LazyLock;

use ensydo_kernel::quickadd::jsre::Re;
use ensydo_kernel::quickadd::{self, Reading, parse_quick_add};
use ensydo_kernel::repo::iso_string;

use super::{ImportList, ImportTask};

static HEADING: LazyLock<Re> = LazyLock::new(|| Re::new(r"^(#{1,6})\s+(.*?)\s*#*\s*$", ""));
static RULE: LazyLock<Re> = LazyLock::new(|| Re::new(r"^([-*_])(\s*\1){2,}\s*$", ""));
/// A bullet or number at the start of a line, with what follows it.
static BULLET: LazyLock<Re> =
    LazyLock::new(|| Re::new(r"^(?:[-*+•◦▪▫‣–—·]|\d{1,3}[.)])(?:\s+|$)", ""));
static BOX: LazyLock<Re> =
    LazyLock::new(|| Re::new(r"^(?:\[([ xX✓✔-])\]|([☐□])|([☑☒✓✔✅]))\s*", ""));
/// "> " quotes (an email's reply).
static QUOTE: LazyLock<Re> = LazyLock::new(|| Re::new(r"^\s*(?:>\s?)+", ""));

/// What was read: the list (its name the title heading, else empty) and the title it suggests.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pasted {
    /// Its sections and tasks.
    pub list: ImportList,
    /// The list name the text suggests (its title heading), or none.
    pub title: Option<String>,
}

/// JS's `trim`: its white space and line terminators, the BOM too.
pub(super) fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}')
}

/// Columns a line's leading white space takes: tabs count 4.
fn indent_of(line: &str) -> usize {
    let mut n = 0;
    for c in line.chars() {
        match c {
            ' ' | '\u{A0}' => n += 1,
            '\t' => n += 4 - (n % 4),
            _ => break,
        }
    }
    n
}

/// A heading's level and its text, when `line` (trimmed) is one.
fn heading(line: &str) -> Option<(usize, String)> {
    let m = HEADING.exec(line)?;
    Some((
        m.get(line, 1)?.len(),
        m.get(line, 2).unwrap_or("").to_owned(),
    ))
}

/// `parsePasted`: `text` read at `now` (ms) in `zone`, each line's dates as `reading` reads them
/// (silently: forms that are often not a date stay text).
#[must_use]
pub fn parse_pasted(text: &str, now: f64, zone: &quickadd::Zone, reading: &Reading) -> Pasted {
    let silent = Reading {
        silent: Some(true),
        ..reading.clone()
    };
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = text.split('\n').collect();
    let headings: Vec<usize> = lines
        .iter()
        .filter(|l| indent_of(l) < 4)
        .filter_map(|l| heading(js_trim(l)).map(|h| h.0))
        .collect();
    let first_line = lines
        .iter()
        .map(|l| js_trim(l))
        .find(|l| !l.is_empty())
        .unwrap_or("");
    let first = heading(first_line);
    let top = first.as_ref().map_or(0, |f| f.0);
    // "# Trip" over "## Before"/"## There": the trip is the list, the rest its sections.
    let titled = first.is_some()
        && headings.iter().filter(|n| **n <= top).count() == 1
        && headings.len() > 1;
    let mut title = if titled { first.map(|f| f.1) } else { None };

    let mut sections: Vec<String> = Vec::new();
    let mut tasks: Vec<ImportTask> = Vec::new();
    let mut section: Option<String> = None;
    // The open parents: each line's indent and its task's key.
    let mut stack: Vec<(usize, String)> = Vec::new();
    let mut skipped_title = false;
    let done_at = iso_string(now).ok();

    for raw in lines {
        // "> " quotes (an email's reply) read like the lines they quote.
        let unquoted = QUOTE.replace_first(raw, "");
        let trimmed = js_trim(&unquoted);
        if trimmed.is_empty() || RULE.test(trimmed) {
            continue;
        }
        let indent = indent_of(&unquoted);
        let h = if indent < 4 { heading(trimmed) } else { None };
        if let Some((_, name)) = h {
            if titled && !skipped_title {
                skipped_title = true;
                continue;
            }
            section = Some(js_trim(&name).to_owned()).filter(|s| !s.is_empty());
            if let Some(s) = &section
                && !sections.contains(s)
            {
                sections.push(s.clone());
            }
            stack.clear();
            continue;
        }
        let mut line = BULLET.replace_first(trimmed, "");
        let mut done = false;
        if let Some(m) = BOX.exec(&line) {
            let mark = m.get(&line, 1);
            done = m.get(&line, 3).is_some() || mark.is_some_and(|b| b != " " && b != "-");
            line = line.get(m.end()..).unwrap_or("").to_owned();
        }
        let line = js_trim(&line);
        if line.is_empty() {
            continue;
        }
        while stack.last().is_some_and(|(i, _)| *i >= indent) {
            stack.pop();
        }
        let parent = stack.last().map(|(_, k)| k.clone());
        let key = tasks.len().to_string();
        let q = parse_quick_add(line, now, zone, &silent, &[], &[]);
        tasks.push(ImportTask {
            key: key.clone(),
            parent_key: parent,
            title: if q.text.is_empty() {
                line.to_owned()
            } else {
                q.text
            },
            body: String::new(),
            completed_at: if done { done_at.clone() } else { None },
            start: q.when,
            reminders: Vec::new(),
            repeat: q.repeat.and_then(|r| serde_json::to_value(r).ok()),
            priority: q.priority,
            tags: q.tags,
            section: section.clone(),
            order: tasks.len(),
            deadline: q.deadline,
            evening: q.evening,
            ..ImportTask::default()
        });
        stack.push((indent, key));
    }
    if title.as_deref().is_some_and(|t| js_trim(t).is_empty()) {
        title = None;
    }
    Pasted {
        list: ImportList {
            name: title.clone().unwrap_or_default(),
            sections,
            tasks,
            ..ImportList::default()
        },
        title,
    }
}

#[cfg(test)]
mod tests {
    //! The web's `pasted.test.ts`, with the same inputs.

    use super::*;
    use crate::screens::zone::Tz;

    /// 2026-10-11 10:00 UTC.
    const NOW: f64 = 1_791_712_800_000.0;

    fn parse(text: &str) -> Pasted {
        let zone = quickadd::Zone::new(Tz::utc());
        parse_pasted(text, NOW, &zone, &Reading::language("en"))
    }

    /// (title, parent, section, done) of each task.
    fn shape(text: &str) -> Vec<(String, Option<String>, Option<String>, bool)> {
        parse(text)
            .list
            .tasks
            .into_iter()
            .map(|t| (t.title, t.parent_key, t.section, t.completed_at.is_some()))
            .collect()
    }

    fn row(
        title: &str,
        parent: Option<&str>,
        section: Option<&str>,
        done: bool,
    ) -> (String, Option<String>, Option<String>, bool) {
        (
            title.into(),
            parent.map(Into::into),
            section.map(Into::into),
            done,
        )
    }

    /// Copied out of Obsidian (or Notion's "copy as Markdown"): title, sections, nested checkboxes.
    const OBSIDIAN: &str = "# Trip to Lisbon\n\n## Before\n- [ ] Book flights #travel\n- [x] Renew passport\n- [ ] Pack\n    - [ ] Adapter\n    - [ ] Sunscreen\n        - [ ] SPF 50\n\n## There\n1. Tram 28\n2. Pastéis de Belém tomorrow 3pm !high\n\n---\n";
    /// Apple Notes as plain text: no bullets, tabs for indentation, a blank line in between.
    const NOTES: &str =
        "Groceries\n\tMilk\n\tEggs\n\nCall the plumber\r\nWater the plants every monday\n";
    /// An email: quoted, with • bullets and two-space indentation.
    const EMAIL: &str = "> Hi, here's what's left:\n>\n> • Send the slides by friday\n>   • Ask Ben for the figures\n> • Book the room\n";

    #[test]
    fn reads_a_markdown_note_title_sections_checkboxes_and_nesting() {
        let p = parse(OBSIDIAN);
        assert_eq!(p.title.as_deref(), Some("Trip to Lisbon"));
        assert_eq!(p.list.name, "Trip to Lisbon");
        assert_eq!(p.list.sections, ["Before", "There"]);
        let b = Some("Before");
        assert_eq!(
            shape(OBSIDIAN),
            [
                row("Book flights", None, b, false),
                row("Renew passport", None, b, true),
                row("Pack", None, b, false),
                row("Adapter", Some("2"), b, false),
                row("Sunscreen", Some("2"), b, false),
                row("SPF 50", Some("4"), b, false),
                row("Tram 28", None, Some("There"), false),
                row("Pastéis de Belém", None, Some("There"), false),
            ]
        );
    }

    #[test]
    fn reads_each_line_like_quick_add() {
        let p = parse(OBSIDIAN);
        assert_eq!(p.list.tasks[0].tags, ["travel"]);
        assert_eq!(
            p.list.tasks[1].completed_at.as_deref(),
            Some("2026-10-11T10:00:00.000Z")
        );
        let pasteis = p.list.tasks.last().cloned().unwrap_or_else(|| panic!());
        assert_eq!(pasteis.priority, 3);
        let start = pasteis.start.unwrap_or_else(|| panic!());
        assert_eq!(
            (start.date.as_str(), start.time.as_deref()),
            ("2026-10-12", Some("15:00"))
        );
        let plants = parse(NOTES).list.tasks.pop().unwrap_or_else(|| panic!());
        assert_eq!(plants.title, "Water the plants");
        let repeat = plants.repeat.unwrap_or_else(|| panic!());
        assert_eq!(repeat["freq"], "weekly");
        assert_eq!(repeat["days"], serde_json::json!([1]));
    }

    #[test]
    fn reads_plain_text_with_tabs_and_blank_lines() {
        let p = parse(NOTES);
        assert_eq!(p.title, None);
        assert!(p.list.sections.is_empty());
        assert_eq!(
            shape(NOTES),
            [
                row("Groceries", None, None, false),
                row("Milk", Some("0"), None, false),
                row("Eggs", Some("0"), None, false),
                row("Call the plumber", None, None, false),
                row("Water the plants", None, None, false),
            ]
        );
    }

    #[test]
    fn reads_a_quoted_email_with_bullets() {
        let got: Vec<_> = shape(EMAIL).into_iter().map(|t| (t.0, t.1)).collect();
        assert_eq!(
            got,
            [
                ("Hi, here's what's left:".to_owned(), None),
                ("Send the slides".to_owned(), None),
                ("Ask Ben for the figures".to_owned(), Some("1".to_owned())),
                ("Book the room".to_owned(), None),
            ]
        );
        let start = parse(EMAIL).list.tasks[1].start.clone();
        assert_eq!(start.map(|s| s.date).as_deref(), Some("2026-10-16"));
    }

    #[test]
    fn keeps_every_heading_as_a_section_when_none_is_on_top() {
        let p = parse("# Work\n- a\n# Home\n- b");
        assert_eq!(p.title, None);
        assert_eq!(p.list.sections, ["Work", "Home"]);
        let sections: Vec<_> = p.list.tasks.into_iter().map(|t| t.section).collect();
        assert_eq!(sections, [Some("Work".into()), Some("Home".into())]);
    }

    #[test]
    fn a_lone_heading_is_a_section_and_a_heading_ends_the_subtasks_above() {
        let p = parse("## Today\n- a\n  - b\n## Later\n  - c");
        assert_eq!(p.title, None);
        let got: Vec<_> = p
            .list
            .tasks
            .into_iter()
            .map(|t| (t.title, t.parent_key, t.section))
            .collect();
        assert_eq!(
            got,
            [
                ("a".into(), None, Some("Today".into())),
                ("b".into(), Some("0".into()), Some("Today".into())),
                ("c".into(), None, Some("Later".into())),
            ]
        );
    }

    #[test]
    fn skips_empty_bullets_rules_and_empty_input_and_tag_lines_are_tasks() {
        assert!(parse("").list.tasks.is_empty());
        assert!(parse("-\n* \n- [ ]\n***\n").list.tasks.is_empty());
        let t = parse("#errand Buy stamps").list.tasks;
        assert_eq!(t.len(), 1);
        assert_eq!(t[0].title, "Buy stamps");
        assert_eq!(t[0].tags, ["errand"]);
    }

    #[test]
    fn reads_other_checkbox_marks_and_keeps_numbers_that_arent_numbering() {
        let done: Vec<bool> = shape("☐ open\n☑ done\n✅ also done\n[X] done too\n2024 taxes")
            .into_iter()
            .map(|t| t.3)
            .collect();
        assert_eq!(done, [false, true, true, true, false]);
        assert_eq!(parse("2024 taxes").list.tasks[0].title, "2024 taxes");
    }

    #[test]
    fn a_dedent_between_two_levels_goes_under_the_nearest_shallower_line() {
        let p = parse("a\n    b\n  c");
        let parents: Vec<_> = p.list.tasks.into_iter().map(|t| t.parent_key).collect();
        assert_eq!(parents, [None, Some("0".into()), Some("0".into())]);
    }
}
