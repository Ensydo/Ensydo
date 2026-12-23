//! `ticktick.ts` `parseTickTick`: a TickTick backup (Settings → Account → Generate backup: a CSV
//! file) read as lists, with their folders, sections, tasks, subtasks, notes and checklists.
//! Columns are found by their header, so an export with more or fewer columns still reads.
//! [`super::file`] brings the result in. Pure. Tests: `ticktick.test.ts`'s, below.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::LazyLock;

use ensydo_kernel::quickadd::Due;
use ensydo_kernel::quickadd::jsre::Re;
use ensydo_kernel::repeat::with_last;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::zone::Zone as _;
use serde_json::{Map, Value, json};

use super::file::FileError;
use super::pasted::js_trim;
use super::{ChecklistLine, ImportList, ImportTask, TaskKind};
use crate::screens::zone::Tz;

/// `parseCsv`: RFC 4180 CSV, quoted fields with commas, doubled quotes and line breaks.
#[must_use]
pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if quoted {
            if c == '"' && chars.peek() == Some(&'"') {
                field.push('"');
                chars.next();
            } else if c == '"' {
                quoted = false;
            } else {
                field.push(c);
            }
        } else if c == '"' && field.is_empty() {
            quoted = true;
        } else if c == ',' {
            row.push(std::mem::take(&mut field));
        } else if c == '\n' || c == '\r' {
            if c == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
        } else {
            field.push(c);
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows
}

/// JS's `Number(s)` of a cell: empty is 0, what isn't a number NaN.
pub(super) fn js_number(s: &str) -> f64 {
    let t = js_trim(s);
    if t.is_empty() {
        return 0.0;
    }
    let unsigned = t.trim_start_matches(['+', '-']);
    if unsigned.starts_with("Infinity") {
        return if t.starts_with('-') {
            f64::NEG_INFINITY
        } else {
            f64::INFINITY
        };
    }
    // Rust reads "inf" and "nan", JS doesn't.
    if unsigned
        .chars()
        .any(|c| c.is_ascii_alphabetic() && c != 'e' && c != 'E')
    {
        return f64::NAN;
    }
    t.parse().unwrap_or(f64::NAN)
}

/// `Number(s) || 0`.
fn number_or_zero(s: &str) -> f64 {
    let n = js_number(s);
    if n.is_nan() || n == 0.0 { 0.0 } else { n }
}

static OFFSET: LazyLock<Re> = LazyLock::new(|| Re::new(r"([+-]\d{2})(\d{2})$", ""));
static FIXED: LazyLock<Re> = LazyLock::new(|| Re::new(r"[zZ]|[+-]\d{2}:\d{2}$", ""));

/// `parseInstant`: ms since 1970 of "2024-03-01T23:00:00+0000", "2024-03-01 09:00:00" (UTC) or
/// "2024-03-01T09:00:00Z"; none for what isn't one.
#[must_use]
pub fn parse_instant(s: &str) -> Option<f64> {
    let t = js_trim(s);
    if t.is_empty() {
        return None;
    }
    let iso = t.replacen(' ', "T", 1);
    let iso = match OFFSET.exec(&iso) {
        Some(m) => format!(
            "{}{}:{}",
            iso.get(..m.start()).unwrap_or(""),
            m.get(&iso, 1).unwrap_or(""),
            m.get(&iso, 2).unwrap_or("")
        ),
        None => iso,
    };
    let iso = if FIXED.test(&iso) {
        iso
    } else {
        format!("{iso}Z")
    };
    let at: jiff::Timestamp = iso.parse().ok()?;
    #[expect(clippy::cast_precision_loss, reason = "ms since 1970 fit an f64")]
    Some(at.as_millisecond() as f64)
}

/// `localParts`: the local date and time of `at` in zone `name`, or `device`'s when it has none
/// or one the database doesn't know.
fn local_parts(at: f64, name: &str, device: &Tz) -> (String, String) {
    let named = if name.is_empty() { None } else { Tz::get(name) };
    let zone = named.as_ref().unwrap_or(device);
    (zone.local_date(at), zone.local_time(at))
}

static TRIGGER: LazyLock<Re> = LazyLock::new(|| {
    Re::new(
        r"(-?)P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?",
        "",
    )
});

/// `parseTriggers`: "TRIGGER:-PT30M", "TRIGGER:P0DT9H0M0S" as minutes from the due time
/// (midnight if all day): at most 10, from a year before to a day after.
#[must_use]
pub fn parse_triggers(s: &str) -> Vec<i64> {
    let mut out: Vec<i64> = Vec::new();
    for m in TRIGGER.match_all(s) {
        let whole = m.text(s);
        if whole == "P" || whole == "-P" {
            continue;
        }
        let n = |i: usize| m.get(s, i).map_or(0.0, js_number);
        let minutes = (n(2) * 7.0 * 24.0 + n(3) * 24.0 + n(4)) * 60.0 + n(5);
        let value = if m.get(s, 1) == Some("-") {
            -minutes
        } else {
            minutes
        };
        if (-60.0 * 24.0 * 366.0..=60.0 * 24.0).contains(&value) {
            #[expect(
                clippy::cast_possible_truncation,
                reason = "a whole number of minutes within a year"
            )]
            let value = value as i64;
            if !out.contains(&value) {
                out.push(value);
            }
        }
    }
    out.truncate(10);
    out
}

const DAYS: [&str; 7] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/// A JS number as JSON: whole ones as integers (as `JSON.stringify` writes them).
fn js_json(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9.007_199_254_740_992e15 {
        #[expect(clippy::cast_possible_truncation, reason = "a whole number below 2^53")]
        let whole = n as i64;
        json!(whole)
    } else {
        json!(n)
    }
}

/// `parseRepeat`: "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE" as a repeat rule; none for what
/// can't repeat here. BYMONTHDAY=-1 is a monthly rule on the last day.
#[must_use]
pub fn parse_repeat(s: &str) -> Option<Value> {
    let t = js_trim(s);
    let rule = if t.len() >= 6 && t.get(..6).is_some_and(|h| h.eq_ignore_ascii_case("RRULE:")) {
        t.get(6..).unwrap_or("")
    } else {
        t
    };
    if rule.is_empty() {
        return None;
    }
    let mut parts: BTreeMap<&str, Option<&str>> = BTreeMap::new();
    for p in rule.split(';') {
        let mut kv = p.split('=');
        let key = kv.next().unwrap_or("");
        parts.insert(key, kv.next());
    }
    let part = |k: &str| parts.get(k).copied().flatten();
    let freq = match part("FREQ").unwrap_or("").to_uppercase().as_str() {
        "DAILY" => "daily",
        "WEEKLY" => "weekly",
        "MONTHLY" => "monthly",
        "YEARLY" => "yearly",
        _ => return None,
    };
    let interval = part("INTERVAL").map_or(1.0, js_number);
    let interval = if interval.is_nan() || interval == 0.0 {
        1.0
    } else {
        interval
    };
    let interval = interval.floor().clamp(1.0, 999.0);
    let days: Vec<usize> = part("BYDAY")
        .unwrap_or("")
        .split(',')
        .filter_map(|d| {
            let d: Vec<char> = js_trim(d).chars().collect();
            let last: String = d.iter().skip(d.len().saturating_sub(2)).collect();
            DAYS.iter().position(|x| *x == last.to_uppercase())
        })
        .collect();
    let mut out = Map::new();
    out.insert("freq".into(), json!(freq));
    out.insert("interval".into(), js_json(interval));
    if freq == "monthly" && part("BYMONTHDAY").map(js_trim) == Some("-1") {
        return Some(Value::Object(with_last(&out, true)));
    }
    if freq == "weekly" && !days.is_empty() {
        out.insert("days".into(), json!(days));
    }
    Some(Value::Object(out))
}

/// TickTick's priorities are 0, 1, 3 and 5; ours 0–3.
fn priority(p: &str) -> u8 {
    let p = p.strip_prefix(['p', 'P']).unwrap_or(p);
    match p {
        "1" => 1,
        "3" => 2,
        "5" => 3,
        _ => 0,
    }
}

static ITEM: LazyLock<Re> =
    LazyLock::new(|| Re::new(r"^\s*(?:([▫▪])|[-*]\s+\[([ xX])\])\s?(.*)$", ""));

/// `splitItems`: checklist lines in TickTick's content ("▫open" and "▪done", or Markdown
/// checkboxes), and the rest as the notes.
fn split_items(content: &str) -> (String, Vec<ChecklistLine>) {
    let mut items = Vec::new();
    let mut rest: Vec<&str> = Vec::new();
    for line in content.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        match ITEM.exec(line) {
            Some(m) => items.push(ChecklistLine {
                text: js_trim(m.get(line, 3).unwrap_or("")).to_owned(),
                done: match m.get(line, 1) {
                    Some(mark) => mark == "▪",
                    None => m.get(line, 2) != Some(" "),
                },
            }),
            None => rest.push(line),
        }
    }
    (js_trim(&rest.join("\n")).to_owned(), items)
}

static PIN: LazyLock<Re> = LazyLock::new(|| Re::new(r"\bpin(ned)?\b", "i"));
static ARCHIVE: LazyLock<Re> = LazyLock::new(|| Re::new("archiv", "i"));
static NO: LazyLock<Re> = LazyLock::new(|| Re::new("^(0|-1|n|no|false|null)$", "i"));

/// `pinColumn`: any header naming a pin ("Pinned", "Is Pinned", "Pinned Time", …): TickTick's
/// aren't documented and change between versions.
fn pin_column(header: &[String]) -> Option<usize> {
    header.iter().position(|h| PIN.test(h))
}

/// `pinOf`: a pin cell as when it was pinned: a time, epoch ms (TickTick's own pinnedTime), or a
/// yes (`fallback`); nothing for "", "0", "N", "false", -1.
fn pin_of(value: &str, fallback: f64) -> Option<String> {
    let v = js_trim(value);
    if v.is_empty() || NO.test(v) {
        return None;
    }
    let at = if v.len() >= 12 && v.bytes().all(|b| b.is_ascii_digit()) {
        js_number(v)
    } else {
        parse_instant(v).unwrap_or(fallback)
    };
    iso_string(at).or_else(|_| iso_string(fallback)).ok()
}

/// `archiveColumn`: any header naming an archive ("Archived", "List Archived", …), not Status
/// (its 2, "Archived" in the legend, is a task's).
fn archive_column(header: &[String]) -> Option<usize> {
    header
        .iter()
        .position(|h| ARCHIVE.test(h) && !js_trim(h).eq_ignore_ascii_case("status"))
}

/// `isArchived`: a yes or a time ("", "0", "N", "false", -1: not archived).
fn is_archived(value: &str) -> bool {
    let v = js_trim(value);
    !v.is_empty() && !NO.test(v)
}

/// The first `units` UTF-16 units of `s` (JS's `slice(0, units)`).
pub(super) fn clip(s: &str, units: usize) -> String {
    String::from_utf16_lossy(&s.encode_utf16().take(units).collect::<Vec<_>>())
}

/// `parseTickTick`: the lists of a TickTick backup, in the order they first appear; `now` (ms)
/// for what it doesn't date (a task done without a time, a pin without one: a millisecond apart
/// in the backup's order), `device` the zone for tasks without one. Each list's tasks' `order`
/// is their place by TickTick's order (smaller first; ties in the backup's order).
///
/// # Errors
/// [`FileError::NotIt`] when it doesn't look like a TickTick backup.
pub fn parse_ticktick(text: &str, now: f64, device: &Tz) -> Result<Vec<ImportList>, FileError> {
    let rows = parse_csv(text.strip_prefix('\u{FEFF}').unwrap_or(text));
    let has = |r: &[String], name: &str| r.iter().any(|c| c == name);
    let at = rows
        .iter()
        .position(|r| has(r, "List Name") && has(r, "Title") && has(r, "Folder Name"))
        .ok_or(FileError::NotIt)?;
    let header = rows.get(at).ok_or(FileError::NotIt)?;
    let col = |name: &str| header.iter().position(|h| h == name);
    let pin = pin_column(header);
    let archive = archive_column(header);
    // Pins without a time keep the backup's order: one millisecond apart.
    let mut pinned = 0.0;
    let mut lists: Vec<ImportList> = Vec::new();
    // TickTick's order of each list's tasks, by list.
    let mut orders: Vec<Vec<f64>> = Vec::new();
    // Each list's section names, to look one up without walking the list's.
    let mut sections: Vec<BTreeSet<String>> = Vec::new();
    let mut by_key: BTreeMap<String, usize> = BTreeMap::new();
    let done_at = iso_string(now).unwrap_or_default();
    for r in rows.iter().skip(at + 1) {
        let raw = |name: &str| col(name).and_then(|i| r.get(i)).map_or("", String::as_str);
        let get = |name: &str| js_trim(raw(name));
        let cell = |i: Option<usize>| i.and_then(|i| r.get(i)).map_or("", String::as_str);
        let title = get("Title");
        let list_name = get("List Name");
        if list_name.is_empty() || (title.is_empty() && get("Content").is_empty()) {
            continue;
        }
        let folder = Some(get("Folder Name")).filter(|f| !f.is_empty());
        let list_key = format!("{}\u{0}{list_name}", folder.unwrap_or(""));
        let index = *by_key.entry(list_key.clone()).or_insert_with(|| {
            lists.push(ImportList {
                name: list_name.to_owned(),
                folder: folder.map(str::to_owned),
                ..ImportList::default()
            });
            orders.push(Vec::new());
            sections.push(BTreeSet::new());
            lists.len() - 1
        });
        let (Some(list), Some(order), Some(named)) = (
            lists.get_mut(index),
            orders.get_mut(index),
            sections.get_mut(index),
        ) else {
            continue;
        };
        if archive.is_some() && is_archived(cell(archive)) {
            list.archived = true;
        }
        let all_day = matches!(
            get("Is All Day").to_lowercase().as_str(),
            "true" | "y" | "yes" | "1"
        );
        let due_at = parse_instant(get("Due Date")).or_else(|| parse_instant(get("Start Date")));
        let due = due_at.map(|at| {
            let (date, time) = local_parts(at, get("Timezone"), device);
            Due {
                date,
                time: (!all_day).then_some(time),
            }
        });
        let note = get("Kind").to_uppercase() == "NOTE";
        let pinned_at = pin.and_then(|_| pin_of(cell(pin), now + pinned));
        if pinned_at.is_some() {
            pinned += 1.0;
        }
        let checklist = get("Is Check list").to_uppercase() == "Y" || get("Kind") == "CHECKLIST";
        let content = raw("Content");
        let split = checklist.then(|| split_items(content));
        let status = get("Status");
        let cancelled = !note && status == "-1";
        let done = !note && (status == "1" || status == "2" || cancelled);
        let section = Some(get("Column Name"))
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        if let Some(s) = &section
            && named.insert(s.clone())
        {
            list.sections.push(s.clone());
        }
        let task_id = get("taskId");
        let dated = due.is_some() && !note;
        list.tasks.push(ImportTask {
            key: if task_id.is_empty() {
                format!("{list_key}:{}", list.tasks.len())
            } else {
                task_id.to_owned()
            },
            parent_key: Some(get("parentId"))
                .filter(|p| !p.is_empty())
                .map(str::to_owned),
            kind: if note { TaskKind::Note } else { TaskKind::Task },
            title: if title.is_empty() {
                clip(content.split('\n').next().unwrap_or(""), 200)
            } else {
                title.to_owned()
            },
            body: match &split {
                Some((body, _)) => body.clone(),
                None => js_trim(content).to_owned(),
            },
            completed_at: done.then(|| {
                parse_instant(get("Completed Time"))
                    .and_then(|at| iso_string(at).ok())
                    .unwrap_or_else(|| done_at.clone())
            }),
            cancelled,
            reminders: if dated {
                parse_triggers(get("Reminder"))
            } else {
                Vec::new()
            },
            repeat: if dated {
                parse_repeat(get("Repeat"))
            } else {
                None
            },
            start: if note { None } else { due },
            priority: if note { 0 } else { priority(get("Priority")) },
            tags: get("Tags")
                .split(',')
                .map(|t| {
                    let t = js_trim(t);
                    t.strip_prefix('#').unwrap_or(t).to_owned()
                })
                .filter(|t| !t.is_empty())
                .collect(),
            section,
            checklist: split
                .map(|(_, items)| items)
                .filter(|items| !items.is_empty()),
            order: 0,
            pinned_at,
            ..ImportTask::default()
        });
        order.push(number_or_zero(get("Order")));
    }
    // Each task's place by TickTick's order (a stable sort, as the web's).
    for (list, order) in lists.iter_mut().zip(&orders) {
        let mut by: Vec<usize> = (0..order.len()).collect();
        by.sort_by(|a, b| {
            let o = |i: &usize| order.get(*i).copied().unwrap_or(0.0);
            o(a).total_cmp(&o(b))
        });
        for (place, i) in by.into_iter().enumerate() {
            if let Some(t) = list.tasks.get_mut(i) {
                t.order = place;
            }
        }
    }
    Ok(lists)
}

#[cfg(test)]
mod tests {
    //! The web's `ticktick.test.ts`, with the same backups.

    use super::*;
    use ensydo_types::payload::Repeat;

    /// 2026-12-16 12:00 UTC.
    const NOW: f64 = 1_797_422_400_000.0;

    fn backup() -> String {
        [
            r#""Date: 2026-10-14+0000""#,
            r#""Version: 7.1""#,
            r#""Status: "#,
            "0 Normal",
            "1 Completed",
            r#"2 Archived""#,
            r#""Folder Name","List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","Is Floating","Column Name","Column Order","View Mode","taskId","parentId""#,
            r#""Home","Groceries","Milk","TEXT","shop, weekly","Oat, please","N","","2026-10-20T07:30:00+0000","TRIGGER:-PT30M","","5","0","2026-10-01T10:00:00+0000","","-100","Europe/Berlin","false","false","To buy","1","kanban","t1","""#,
            r#""Home","Groceries","Bread","TEXT","","","N","","2026-10-20T22:00:00+0000","TRIGGER:P0DT9H0M0S","RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH","1","2","2026-10-01T10:00:00+0000","2026-10-02T08:00:00+0000","200","Europe/Berlin","true","false","Bought","2","kanban","t2","""#,
            "\"\",\"Work\",\"Party\",\"CHECKLIST\",\"\",\"Bring:\n▫cake\n▪plates\",\"Y\",\"\",\"\",\"\",\"\",\"0\",\"0\",\"\",\"\",\"5\",\"UTC\",\"false\",\"false\",\"\",\"\",\"list\",\"t3\",\"\"",
            r#""","Work","Ask about ""snacks""","TEXT","","","N","","","","","3","0","","","6","UTC","false","false","","","list","t4","t3""#,
        ]
        .join("\n")
    }

    fn parse(text: &str) -> Vec<ImportList> {
        parse_ticktick(text, NOW, &Tz::utc()).unwrap_or_default()
    }

    fn due(date: &str, time: Option<&str>) -> Option<Due> {
        Some(Due {
            date: date.into(),
            time: time.map(Into::into),
        })
    }

    #[test]
    fn reads_csv_with_quotes_commas_and_line_breaks() {
        assert_eq!(
            parse_csv("a,\"b, c\",\"d \"\"e\"\"\nf\"\r\n1,2,3"),
            [vec!["a", "b, c", "d \"e\"\nf"], vec!["1", "2", "3"]]
        );
    }

    #[test]
    fn reads_reminders_and_repeats() {
        assert_eq!(parse_triggers("TRIGGER:-PT30M,TRIGGER:PT0S"), [-30, 0]);
        assert_eq!(parse_triggers("TRIGGER:P0DT9H0M0S"), [540]);
        assert_eq!(parse_triggers("TRIGGER:-P1DT15H0M0S"), [-2340]);
        assert_eq!(
            parse_repeat("RRULE:FREQ=DAILY;INTERVAL=3"),
            Some(json!({ "freq": "daily", "interval": 3 }))
        );
        assert_eq!(
            parse_repeat("FREQ=WEEKLY;BYDAY=SU,SA"),
            Some(json!({ "freq": "weekly", "interval": 1, "days": [0, 6] }))
        );
        assert_eq!(
            parse_repeat("RRULE:FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=-1"),
            Some(json!({ "freq": "monthly", "interval": 1, "day": 31, "last": true }))
        );
        assert_eq!(parse_repeat("RRULE:FREQ=HOURLY"), None);
    }

    /// Another device refuses a task whose repeat isn't in whole steps.
    #[test]
    fn a_repeat_is_always_one_a_task_can_have() {
        for (interval, whole) in [("1.5", 1), ("2.9", 2), ("0.5", 1), ("-3", 1), ("1e9", 999)] {
            let rule = parse_repeat(&format!("FREQ=DAILY;INTERVAL={interval}")).unwrap();
            let read: Repeat = serde_json::from_value(rule).unwrap();
            assert_eq!(read.interval, whole, "{interval}");
        }
    }

    #[test]
    fn reads_lists_folders_sections_tasks_and_subtasks_from_a_backup() {
        let lists = parse(&backup());
        let shape: Vec<(Option<&str>, &str, Vec<&str>)> = lists
            .iter()
            .map(|l| {
                (
                    l.folder.as_deref(),
                    l.name.as_str(),
                    l.sections.iter().map(String::as_str).collect(),
                )
            })
            .collect();
        assert_eq!(
            shape,
            [
                (Some("Home"), "Groceries", vec!["To buy", "Bought"]),
                (None, "Work", vec![]),
            ]
        );
        let (milk, bread) = (&lists[0].tasks[0], &lists[0].tasks[1]);
        assert_eq!(milk.title, "Milk");
        assert_eq!(milk.body, "Oat, please");
        assert_eq!(milk.tags, ["shop", "weekly"]);
        assert_eq!(milk.priority, 3);
        // 7:30 UTC is 9:30 in Berlin.
        assert_eq!(milk.start, due("2026-10-20", Some("09:30")));
        assert_eq!(milk.reminders, [-30]);
        assert_eq!(milk.completed_at, None);
        assert_eq!(milk.section.as_deref(), Some("To buy"));
        // TickTick's -100 is before 200: first.
        assert_eq!((milk.order, bread.order), (0, 1));
        assert_eq!(bread.priority, 1);
        // All day: midnight in Berlin, the day after in UTC terms.
        assert_eq!(bread.start, due("2026-10-21", None));
        assert_eq!(bread.reminders, [540]);
        assert_eq!(
            bread.repeat,
            Some(json!({ "freq": "weekly", "interval": 2, "days": [1, 4] }))
        );
        assert_eq!(
            bread.completed_at.as_deref(),
            Some("2026-10-02T08:00:00.000Z")
        );
        let (party, ask) = (&lists[1].tasks[0], &lists[1].tasks[1]);
        assert_eq!(party.body, "Bring:");
        assert_eq!(
            party.checklist,
            Some(vec![
                ChecklistLine {
                    text: "cake".into(),
                    done: false
                },
                ChecklistLine {
                    text: "plates".into(),
                    done: true
                },
            ])
        );
        assert_eq!(ask.title, "Ask about \"snacks\"");
        assert_eq!(ask.parent_key.as_deref(), Some("t3"));
        assert_eq!(ask.priority, 2);
    }

    #[test]
    fn reads_notes_and_pinned_tasks() {
        let lists = parse(
            &[
                r#""Folder Name","List Name","Title","Kind","Content","Due Date","Priority","Status","Order","Timezone","Pinned","taskId""#,
                r#""","Ideas","Trip","NOTE","Rome or Lisbon?","2026-10-20T07:30:00+0000","5","2","1","UTC","2026-10-03T10:00:00+0000","n1""#,
                r#""","Ideas","Call","TEXT","","","0","0","2","UTC","Y","n2""#,
                r#""","Ideas","Later","TEXT","","","0","0","3","UTC","1696327200000","n3""#,
                r#""","Ideas","Plain","TEXT","","","0","0","4","UTC","N","n4""#,
            ]
            .join("\n"),
        );
        let t = &lists[0].tasks;
        let (trip, call, later, plain) = (&t[0], &t[1], &t[2], &t[3]);
        // A note has no date, priority or completion here.
        assert_eq!(trip.kind, TaskKind::Note);
        assert_eq!(trip.body, "Rome or Lisbon?");
        assert_eq!(trip.start, None);
        assert_eq!(trip.priority, 0);
        assert_eq!(trip.completed_at, None);
        assert!(!trip.cancelled);
        assert_eq!(trip.pinned_at.as_deref(), Some("2026-10-03T10:00:00.000Z"));
        assert_eq!(call.kind, TaskKind::Task);
        assert!(call.pinned_at.is_some());
        assert_eq!(later.pinned_at.as_deref(), Some("2023-10-03T10:00:00.000Z"));
        assert_eq!(plain.pinned_at, None);
        // Without a pin column nothing is pinned.
        let pins: Vec<_> = parse(&backup())
            .iter()
            .flat_map(|l| l.tasks.iter().map(|t| t.pinned_at.clone()))
            .collect();
        assert_eq!(pins, [None, None, None, None]);
    }

    #[test]
    fn reads_which_lists_are_archived_if_the_backup_says() {
        let lists = parse(
            &[
                r#""Folder Name","List Name","Title","Status","List Archived","taskId""#,
                r#""Travel","Rome 2019","Book hotel","2","Y","a1""#,
                r#""Travel","Lisbon","Pack","0","N","a2""#,
                r#""","Old","Thing","0","2024-01-05T10:00:00+0000","a3""#,
            ]
            .join("\n"),
        );
        let shape: Vec<_> = lists
            .iter()
            .map(|l| (l.folder.as_deref(), l.name.as_str(), l.archived))
            .collect();
        assert_eq!(
            shape,
            [
                (Some("Travel"), "Rome 2019", true),
                (Some("Travel"), "Lisbon", false),
                (None, "Old", true),
            ]
        );
        // Status 2 is a task's ("Archived" in the legend), not its list's.
        let archived: Vec<bool> = parse(&backup()).iter().map(|l| l.archived).collect();
        assert_eq!(archived, [false, false]);
    }

    #[test]
    fn reads_wont_do_as_cancelled_and_done() {
        let lists = parse(
            &[
                r#""Folder Name","List Name","Title","Status","Completed Time","taskId""#,
                r#""","Work","Skip it","-1","2026-10-02T08:00:00+0000","w1""#,
                r#""","Work","Undated","1","","w2""#,
            ]
            .join("\n"),
        );
        let (skip, undated) = (&lists[0].tasks[0], &lists[0].tasks[1]);
        assert!(skip.cancelled);
        assert_eq!(
            skip.completed_at.as_deref(),
            Some("2026-10-02T08:00:00.000Z")
        );
        // Done without a time: done now.
        assert!(!undated.cancelled);
        assert_eq!(
            undated.completed_at.as_deref(),
            Some("2026-12-16T12:00:00.000Z")
        );
    }

    #[test]
    fn refuses_what_is_not_a_ticktick_backup() {
        assert_eq!(
            parse_ticktick("a,b\n1,2", NOW, &Tz::utc()),
            Err(FileError::NotIt)
        );
    }
}
